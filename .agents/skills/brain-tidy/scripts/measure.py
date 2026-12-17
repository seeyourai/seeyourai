#!/usr/bin/env python3
"""Measure an agent's start-of-session load (read only).

Usage: python3 measure.py <agent-folder> [<agent-folder> ...]

Start load = instructions file (CLAUDE.md, else AGENTS.md) + every @-import (recursive)
+ .claude/rules/*.md + skill descriptions. Prints one row per agent:
agent, start_kb, core_index_bytes, index_lines, fact_lines_over_200_chars, colour.
Trigger lines (pointing at an index-*.md) are not counted as over-long: they carry keywords on purpose.
"""
import os
import re
import sys

IMPORT = re.compile(r'(?:^|\s)@([~./\w-][^\s`)]*\.md)')


def load_bytes(path, seen):
    path = os.path.realpath(path)
    if path in seen or not os.path.isfile(path):
        return 0
    seen.add(path)
    text = open(path, encoding="utf-8", errors="replace").read()
    total = len(text.encode())
    in_code = False
    for line in text.splitlines():
        if line.strip().startswith("```"):
            in_code = not in_code
        elif not in_code:
            for m in IMPORT.finditer(line):
                rel = os.path.expanduser(m.group(1))
                total += load_bytes(os.path.join(os.path.dirname(path), rel), seen)
    return total


def skill_description_bytes(agent):
    for base in (".claude/skills", ".agents/skills"):  # usually one links to the other: count once
        root = os.path.join(agent, base)
        if not os.path.isdir(root):
            continue
        total = 0
        for name in sorted(os.listdir(root)):
            f = os.path.join(root, name, "SKILL.md")
            if os.path.isfile(f):
                parts = open(f, encoding="utf-8", errors="replace").read().split("---")
                if len(parts) > 2:
                    total += len(parts[1].encode())
        return total
    return 0


def index_stats(agent):
    mem = os.path.join(agent, "memory")
    core = os.path.join(mem, "MEMORY.md")
    core_bytes = os.path.getsize(core) if os.path.isfile(core) else 0
    lines = over = 0
    if os.path.isdir(mem):
        for f in os.listdir(mem):
            if f == "MEMORY.md" or (f.startswith("index-") and f.endswith(".md")):
                for line in open(os.path.join(mem, f), encoding="utf-8", errors="replace"):
                    lines += 1
                    if line.lstrip().startswith("- [") and "index-" not in line:
                        over += len(line.rstrip("\n")) > 200
    return core_bytes, lines, over


def main(agents):
    for a in agents:
        instr = next((p for p in (os.path.join(a, "CLAUDE.md"), os.path.join(a, "AGENTS.md")) if os.path.isfile(p)), None)
        if not instr:
            print(f"{a}\tno CLAUDE.md or AGENTS.md", file=sys.stderr)
            continue
        seen = set()
        total = load_bytes(instr, seen)
        rules = os.path.join(a, ".claude", "rules")
        if os.path.isdir(rules):
            for f in sorted(os.listdir(rules)):
                if f.endswith(".md"):
                    total += load_bytes(os.path.join(rules, f), seen)
        total += skill_description_bytes(a)
        kb = round(total / 1024)
        core, lines, over = index_stats(a)
        colour = "red" if kb > 50 or core > 25000 else "yellow" if kb > 20 or core > 6000 or over else "green"
        print("\t".join(map(str, (a, kb, core, lines, over, colour))))


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1:])
