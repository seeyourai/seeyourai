"""Resident Kokoro TTS worker for seeyourai (driven by src/lib/voice/voice.ts).

Run with the Kokoro venv's python (kokoro-onnx is NOT a harness dependency):

    ~/.local/share/kokoro/venv/bin/python -I -u kokoro-worker.py \
        --model kokoro-v1.0.int8.onnx --voices voices-v1.0.bin --idle-exit 900

WHY RESIDENT: importing kokoro-onnx + onnxruntime costs ~1.6 s and loading the
model ~0.3 s; a warm render of an 8 s reply is ~1 s. A process per request would
triple every reply's latency. So the daemon starts ONE of these lazily, keeps it
while replies are being spoken, and stops it after an idle spell (it holds
~600 MB, which matters on a small host).

PROTOCOL (JSON lines). The real stdout is reserved for it; fd 1 is pointed at
stderr before anything is imported, so a library that prints cannot corrupt a
reply.
    worker → {"ready": true, "pid": N, "load_ms": N, "voices": [...]}
    daemon → {"id": N, "text": "...", "voice": "af_heart", "speed": 1.0,
              "lang": "en-us", "out": "/abs/path/raw.wav"}
    worker → {"id": N, "ok": true, "sr": 24000, "ms": N, "seconds": F}
           | {"id": N, "ok": false, "error": "..."}

It exits on its own — no orphan survives the daemon — when:
  * stdin reaches EOF (the daemon closed it, or died: the pipe closes with it),
  * its parent changes (reparented to launchd = the daemon is gone),
  * nothing was asked of it for --idle-exit seconds (a backstop; the daemon
    normally stops it first).
"""

import argparse
import json
import os
import re
import sys
import threading
import time
import wave

# Claim the protocol channel before anything can write to it.
_proto = os.fdopen(os.dup(1), "w", buffering=1, encoding="utf-8")
os.dup2(2, 1)
sys.stdout = sys.stderr

_last_activity = time.monotonic()

# MEMORY: kokoro-onnx batches at 510 phonemes, and the model's peak RSS follows
# the batch length: one call or long chunks peak far higher than short chunks,
# which cost only slightly
# more render time. And the RSS does not come back down until the process
# exits. So text is rendered in short chunks, cut at sentence, then clause,
# then word boundaries, and joined with the pauses kokoro itself would use.
CHUNK_CHARS = 200
SENTENCE_PAUSE = 0.25
CLAUSE_PAUSE = 0.1


def chunk_text(text, limit=CHUNK_CHARS):
    """[(chunk, pause_after_seconds)], every chunk at most `limit` chars (bar one over-long word)."""
    pieces = []
    for sent in re.split(r"(?<=[.!?])\s+", text.strip()):
        if len(sent) <= limit:
            pieces.append(sent)
            continue
        for clause in re.split(r"(?<=[,;:])\s+", sent):
            while len(clause) > limit:
                cut = clause.rfind(" ", 0, limit)
                cut = cut if cut > 0 else limit
                pieces.append(clause[:cut])
                clause = clause[cut:].lstrip()
            if clause:
                pieces.append(clause)
    # Re-pack neighbours so short sentences are still rendered together.
    out = []
    for p in (p for p in pieces if p.strip()):
        if out and len(out[-1]) + 1 + len(p) <= limit:
            out[-1] = out[-1] + " " + p
        else:
            out.append(p)

    def pause(chunk):
        end = chunk.rstrip()[-1:]
        return SENTENCE_PAUSE if end in ".!?" else CLAUSE_PAUSE if end in ",;:" else 0.0

    return [(c, pause(c)) for c in out[:-1]] + [(out[-1], 0.0)] if out else []


def send(msg):
    _proto.write(json.dumps(msg) + "\n")
    _proto.flush()


def watchdog(parent, idle_exit):
    while True:
        time.sleep(2)
        if os.getppid() != parent:
            os._exit(0)
        if idle_exit > 0 and time.monotonic() - _last_activity > idle_exit:
            sys.stderr.write("kokoro-worker: idle backstop reached, exiting\n")
            os._exit(0)


def main():
    global _last_activity
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--voices", required=True)
    ap.add_argument("--idle-exit", type=float, default=0)
    a = ap.parse_args()

    threading.Thread(target=watchdog, args=(os.getppid(), a.idle_exit), daemon=True).start()

    t0 = time.monotonic()
    import numpy as np
    from kokoro_onnx import Kokoro

    k = Kokoro(a.model, a.voices)
    known = set(k.get_voices())
    send({"ready": True, "pid": os.getpid(), "load_ms": round((time.monotonic() - t0) * 1000), "voices": sorted(known)})

    while True:
        line = sys.stdin.readline()
        if not line:
            return  # EOF: the daemon is done with us
        _last_activity = time.monotonic()
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("id")
            text = str(req["text"])
            voice = str(req["voice"])
            out = str(req["out"])
            if voice not in known:
                raise ValueError(f"unknown voice {voice!r}")
            if not os.path.isabs(out):
                raise ValueError("out must be an absolute path")
            speed = min(2.0, max(0.5, float(req.get("speed", 1.0))))
            lang = str(req.get("lang", "en-us"))
            t = time.monotonic()
            parts, sr = [], 24000
            for chunk, gap in chunk_text(text):
                samples, sr = k.create(chunk, voice=voice, speed=speed, lang=lang)
                parts.append(samples)
                if gap:
                    parts.append(np.zeros(int(sr * gap / speed), dtype=np.float32))
            if not parts:
                raise ValueError("nothing to say")
            pcm = (np.clip(np.concatenate(parts), -1.0, 1.0) * 32767.0).astype("<i2")
            with wave.open(out, "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(int(sr))
                w.writeframes(pcm.tobytes())
            send({"id": rid, "ok": True, "sr": int(sr), "ms": round((time.monotonic() - t) * 1000),
                  "seconds": round(len(pcm) / float(sr), 2)})
        except Exception as e:  # one bad request must not kill the resident worker
            send({"id": rid, "ok": False, "error": f"{type(e).__name__}: {e}"[:300]})
        _last_activity = time.monotonic()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
