// seeyourai: a Buzz agent kind that talks to a seeyourai agent on this computer, by text. The
// seeyourai agent keeps its own memory, schedules and Claude Code session in seeyourai. A plugin
// can't open local connections, so the `bridge` host process (`seeyourai internal buzz-bridge`,
// declared in manifest.json, which seeyourai writes next to this file) carries messages between
// Buzz and the agents. One Buzz agent per seeyourai agent, in each Buzz community.
export const inject = ["agents", "host"];

function lineReader(onMessage) {
  let buf = "";
  return (data) => {
    buf += data;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      try {
        onMessage(JSON.parse(line));
      } catch {
        // not JSON: ignore
      }
    }
  };
}

const TYPE = "seeyourai.buzz/seeyourai";
const hexOfId = (id) => /^(?:agent|bot)_([0-9a-f]+)$/.exec(id || "")?.[1];
const SYNC_MS = 2 * 60_000;
/** After a sync that failed (e.g. "Connect to a community first"): tried again after these, then every RETRY_EVERY_MS. */
export const RETRY_STEPS_MS = [5_000, 15_000, 60_000];
export const RETRY_EVERY_MS = 30_000;
/** While a sync keeps failing, a change in the agents (a community joined) retries at once, but not more often than this. */
export const KICK_MIN_MS = 3_000;

/**
 * Runs `run` (a sync that answers true when it worked) now and keeps it going: after a success again
 * in `okMs`; after a failure on a short backoff (5 s, 15 s, 60 s, then every 30 s). `kick()` runs it
 * at once and starts the backoff over (a community connected). `later(fn, ms)` returns a handle and
 * `clear(handle)` cancels it, so a test uses a fake clock.
 *
 * @param {() => Promise<boolean>} run
 * @param {{ later?: (fn: () => void, ms: number) => any, clear?: (h: any) => void, okMs?: number, alive?: () => boolean }} [opts]
 */
export function createSyncRetry(run, { later = (fn, ms) => setTimeout(fn, ms), clear = (h) => clearTimeout(h), okMs = SYNC_MS, alive = () => true } = {}) {
  let timer = null;
  let failures = 0;
  const stop = () => { if (timer !== null) { clear(timer); timer = null; } };
  async function tick() {
    stop();
    if (!alive()) return;
    let ok = false;
    try { ok = await run(); } catch { ok = false; }
    if (!alive()) return;
    failures = ok ? 0 : failures + 1;
    const ms = ok ? okMs : (RETRY_STEPS_MS[failures - 1] ?? RETRY_EVERY_MS);
    stop();
    timer = later(() => void tick(), ms);
    if (timer && typeof timer === "object" && typeof timer.unref === "function") timer.unref();
  }
  return {
    start: () => tick(),
    kick: () => { failures = 0; return tick(); },
    stop,
    /** For tests: how many failures in a row. */
    failures: () => failures,
  };
}

/** The seeyourai agent a Buzz agent talks to: its harness ID when the plugin made it, else its name. */
const targetOf = (config, name) =>
  (config && typeof config.harnessId === "string" && config.harnessId) || name || "";

// ---------- what the plugin reads about a message ----------
// Everything here is read as the agent (delivery.agent.query reads that agent's own community,
// selected or not). Ids are the identity; names are labels others wrote and may change. A fact that
// could not be read in time is left out, never guessed: place, visibility and members say "unknown".
export const CONTEXT_MS = 2000;
export const FACT_TTL_MS = 60_000;
const MAX_MEMBERS = 10;
const MAX_HISTORY = 12;
const MAX_HISTORY_TEXT = 1000;
const HISTORY_KINDS = [9, 40002, 40008, 45003];
const ROOT_KINDS = [...HISTORY_KINDS, 45001];
const HEX64 = /^[0-9a-f]{64}$/;
const UNSAFE_NAME = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
/** The first `max` characters, never ending in half an emoji. */
const cutTo = (s, max) => s.slice(0, max).replace(/[\ud800-\udbff]$/, "");

const tagOf = (event, name) => (event.tags ?? []).find((t) => t[0] === name)?.[1];
const hostOf = (relay) => { try { return new URL(relay).host; } catch { return ""; } };
/** One spelling of a community's address: `wss://host[:port]`, no path or trailing slash, so two spellings still match. */
export const originOf = (relay) => {
  try { const u = new URL(String(relay ?? "")); return u.host ? `${u.protocol}//${u.host}` : ""; } catch { return ""; }
};

/** A name that is safe to show: a name with a control or bidi character is dropped, not repaired. */
export function cleanName(...candidates) {
  for (const c of candidates) {
    if (typeof c !== "string") continue;
    const t = c.trim();
    if (t && !UNSAFE_NAME.test(t)) return cutTo(t, 80);
  }
  return "";
}

/**
 * Buzz's `relayed-from` rule: an event the owner's account posted for another agent is that
 * agent's text. It counts only for a kind 9 event with exactly one valid tag naming an agent that
 * is not the owner. An owner event with any other relayed-from tag makes no claim and is not the owner.
 */
export function senderOf(event, owner) {
  const tags = (event.tags ?? []).filter((t) => t[0] === "relayed-from");
  const fromOwner = Boolean(owner) && event.pubkey === owner;
  if (!tags.length) return { owner: fromOwner, relayedFrom: "" };
  if (!fromOwner) return { owner: false, relayedFrom: "" }; // only the owner's account can relay
  const ok = (event.kind ?? 9) === 9 && tags.length === 1 && HEX64.test(tags[0][1] ?? "") && tags[0][1] !== owner;
  return { owner: false, relayedFrom: ok ? tags[0][1] : "" };
}

function trim(map, max) {
  while (map.size > max) map.delete(map.keys().next().value);
}

/**
 * Reads context for one message. `after(fn, ms)` is the timer and `now()` the clock, so a test needs no
 * waiting. Channel facts and names are kept for a minute, so a rename shows up soon; what was already
 * sent of a thread is remembered here only (after a restart it is sent again, which is fine).
 *
 * @param {{ now?: () => number, after?: (fn: () => void, ms: number) => any, limitMs?: number }} [opts]
 * @returns {{ read: (delivery: any, event: any, root: string, mayReadOthers?: () => Promise<boolean>) => Promise<any> }}
 */
export function createContextReader({ now = Date.now, after = (fn, ms) => setTimeout(fn, ms), limitMs = CONTEXT_MS } = {}) {
  const facts = new Map(); // community|channel -> {at, meta, members}
  const names = new Map(); // community|pubkey -> {at, name}
  const sent = new Map(); // community|channel|root -> {ids: sent, hidden: those of them sent without their text}

  const fresh = (e) => e && now() - e.at < FACT_TTL_MS;

  async function readFacts(agent, relay, channel, st) {
    const key = `${relay}|${channel}`;
    const hit = facts.get(key);
    if (fresh(hit)) { st.facts = hit; return; }
    const events = await agent.query([
      { kinds: [39000], "#d": [channel], limit: 1 },
      { kinds: [39002], "#d": [channel], limit: 1 },
    ]);
    if (!Array.isArray(events)) throw new Error("no answer");
    const newest = (kind) => events.filter((e) => e.kind === kind).sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
    const meta = newest(39000);
    const mem = newest(39002);
    const f = { at: now(), meta: undefined, members: undefined };
    if (meta) f.meta = { name: cleanName(tagOf(meta, "name")), type: String(tagOf(meta, "t") ?? ""), private: (meta.tags ?? []).some((t) => t[0] === "private") };
    if (mem) f.members = [...new Set((mem.tags ?? []).filter((t) => t[0] === "p" && HEX64.test(t[1] ?? "")).map((t) => t[1]))];
    facts.set(key, f);
    trim(facts, 500);
    st.facts = f;
  }

  /** How many pictures an event holds: imeta tags plus image links in the part of its text that is sent. Counted only; nothing is fetched. */
  function imagesIn(e) {
    const tags = (e.tags ?? []).filter((t) => Array.isArray(t) && t[0] === "imeta").length;
    const links = (String(e.content ?? "").slice(0, MAX_HISTORY_TEXT).match(/https?:\/\/\S+\.(?:png|jpe?g|gif|webp)\b/gi) ?? []).length;
    return Math.min(tags + links, 20);
  }

  async function readHistory(agent, channel, root, event, st) {
    const events = await agent.query([
      { kinds: HISTORY_KINDS, "#h": [channel], "#e": [root], limit: 60 },
      { ids: [root], kinds: ROOT_KINDS, limit: 1 },
    ]);
    if (!Array.isArray(events)) throw new Error("no answer");
    const seen = new Set();
    st.history = events
      .filter((e) => e && typeof e.id === "string" && HEX64.test(e.pubkey ?? "") && tagOf(e, "h") === channel && e.id !== event.id && (e.created_at ?? 0) <= (event.created_at ?? Infinity))
      .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
      .sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0));
  }

  async function readNames(agent, relay, pubkeys, st) {
    const want = [...new Set(pubkeys.filter((k) => HEX64.test(k ?? "")))].slice(0, 40);
    const need = want.filter((k) => !fresh(names.get(`${relay}|${k}`)));
    if (need.length) {
      const events = await agent.query([{ kinds: [0], authors: need, limit: need.length * 3 }]);
      if (!Array.isArray(events)) throw new Error("no answer");
      const newest = new Map();
      for (const e of events) if (need.includes(e.pubkey) && (!newest.has(e.pubkey) || e.created_at > newest.get(e.pubkey).created_at)) newest.set(e.pubkey, e);
      for (const k of need) {
        let name = "";
        try { const c = JSON.parse(newest.get(k)?.content || "{}"); name = cleanName(c.display_name, c.name); } catch { /* no name */ }
        names.set(`${relay}|${k}`, { at: now(), name });
      }
      trim(names, 2000);
    }
    for (const k of want) st.names.set(k, names.get(`${relay}|${k}`)?.name || "");
  }

  /**
   * The fields to add to the message for `event`. Never throws, and never waits longer than limitMs.
   * `mayReadOthers` asks the installed bridge whether what others wrote may be sent; anything but a
   * `true` in time means their text, names and picture counts stay here.
   */
  async function read(delivery, event, root, mayReadOthers = async () => false) {
    const agent = delivery.agent;
    const relay = originOf(agent?.relay);
    const channel = delivery.place?.channel ?? tagOf(event, "h") ?? "";
    const inThread = Boolean(root) && root !== event.id;
    const who = senderOf(event, agent?.owner);
    const st = { facts: undefined, history: undefined, historyFailed: false, others: false, names: new Map() };
    const out = { ...(relay ? { community: relay } : {}), ...(hostOf(relay) ? { community_name: hostOf(relay) } : {}), pubkey: event.pubkey, ...(who.relayedFrom ? { relayed_from: who.relayedFrom } : {}) };
    const asked = inThread ? mayReadOthers().then((yes) => { st.others = yes === true; }).catch(() => {}) : undefined;
    const work = (async () => {
      const reads = [readFacts(agent, relay, channel, st).catch(() => {})];
      if (inThread) {
        reads.push(readHistory(agent, channel, root, event, st).catch(() => { st.historyFailed = true; }));
      }
      await Promise.all(reads);
      const f = st.facts;
      const people = [event.pubkey, who.relayedFrom, ...((f?.members?.length ?? 99) <= MAX_MEMBERS ? (f?.members ?? []) : []), ...(st.history ?? []).slice(-MAX_HISTORY * 2).map((e) => e.pubkey)];
      await readNames(agent, relay, people, st).catch(() => {});
      await asked;
    })().catch(() => {});
    let timer;
    await Promise.race([work, new Promise((done) => { timer = after(done, limitMs); })]);
    if (timer && typeof timer === "object" && typeof timer.unref === "function") timer.unref();
    // From here on, only what was read before the limit: a read that finishes later only fills the caches.
    const f = st.facts;
    // Outside the earlier messages, only the owner's name leaves the plugin; everyone else is a key.
    const name = (k) => (k === agent?.owner ? st.names.get(k) || "" : "");
    out.place = !f?.meta ? "unknown" : f.meta.type === "dm" ? "dm" : inThread ? "thread" : "channel";
    out.visibility = !f?.meta ? "unknown" : f.meta.private || f.meta.type === "dm" ? "private" : "public";
    out.members = f?.members ? f.members.length : "unknown";
    if (f?.meta?.name) out.channel_name = f.meta.name;
    if (f?.members && f.members.length > 0 && f.members.length <= MAX_MEMBERS) out.member_list = f.members.map((k) => ({ pubkey: k, ...(name(k) ? { name: name(k) } : {}) }));
    if (name(event.pubkey)) out.name = name(event.pubkey);
    if (inThread) {
      const key = `${relay}|${channel}|${root}`;
      const { ids: done, hidden } = sent.get(key) ?? { ids: new Set(), hidden: new Set() };
      const others = st.others;
      if (!st.history) out.history_status = "unread";
      else {
        // The agent's own replies are shown once, for a session that starts in the middle of a thread.
        const first = !sent.has(key);
        // One sent without its text is sent once more when reading others is turned on in the middle of a thread.
        const fresh2 = st.history.filter((e) => (others && hidden.has(e.id)) || (!done.has(e.id) && (first || e.pubkey !== agent.pubkey)));
        const shown = fresh2.slice(-MAX_HISTORY);
        const mine = (e) => e.pubkey === agent.pubkey || senderOf(e, agent.owner).owner;
        if (shown.length) {
          // An earlier event the owner's account relayed for another agent is that agent's text, with no
          // owner name (senderOf decides, as for the new message). `relayed` and `you` come from keys,
          // never from a name. Others' text, names and picture counts go only when the bridge said yes; the
          // bridge checks the setting again, and so does the channel server.
          out.history = shown.map((e) => {
            const name = e.pubkey !== agent.pubkey && (mine(e) || (others && e.pubkey !== agent.owner)) ? st.names.get(e.pubkey) : "";
            return {
              id: e.id, pubkey: e.pubkey,
              ...(e.pubkey === agent.pubkey ? { you: true } : {}),
              ...(!mine(e) && e.pubkey === agent.owner ? { relayed: true } : {}),
              ...(name ? { name } : {}),
              created_at: e.created_at,
              text: mine(e) || others ? cutTo(String(e.content ?? ""), MAX_HISTORY_TEXT + 1) : "",
              ...(others ? { images: imagesIn(e) } : {}),
            };
          });
          if (fresh2.length > shown.length) out.history_total = fresh2.length;
        }
        for (const e of shown) {
          done.add(e.id);
          if (others) hidden.delete(e.id);
          else if (!mine(e)) hidden.add(e.id);
        }
        done.add(event.id);
        sent.set(key, { ids: done, hidden });
        trim(sent, 300);
        if (done.size > 1000) for (const k of [...done].slice(0, done.size - 1000)) { done.delete(k); hidden.delete(k); }
      }
    }
    return out;
  }

  return { read };
}

/**
 * The Buzz agents (of this plugin's type) running here for a seeyourai agent, in every community the
 * user joined: `snapshot().agents` is only the selected community's, `running` is all of them.
 * With a community only that one matches; without one, exactly one match is used and otherwise
 * nothing is (the caller says why): a reply is never sent to a community it was not meant for.
 */
export function pickAgent(snapshot, hexOfId, id, community) {
  const list = (snapshot.running ?? snapshot.agents ?? []).filter((a) => a.type === TYPE && !a.deleting && hexOfId(a.config?.harnessId) === hexOfId(id));
  const relayOf = (a) => a.relay ?? a.community ?? "";
  if (community) return { matches: list.filter((a) => originOf(relayOf(a)) === originOf(community)), reason: "" };
  if (list.length === 1) return { matches: list, reason: "" };
  return { matches: [], reason: list.length ? `${list.length} communities have this agent and the reply names none` : "no Buzz agent for it here" };
}

export const POST_RETRIES = 6;
export const POST_RETRY_MS = 10_000;

/**
 * Posts what an agent replied, in the community it names. One that cannot be sent yet is kept and retried.
 *
 * @param {any} ctx
 * @param {(...a: any[]) => void} warn
 * @param {(fn: () => void, ms: number) => any} [later]
 * @param {() => boolean} [alive]
 */
export function makePoster(ctx, warn, later = (fn, ms) => setTimeout(fn, ms), alive = () => true) {
  async function post(m, attempt = 0) {
    const { matches, reason } = pickAgent(ctx.agents.snapshot(), hexOfId, m.id, m.community || "");
    if (!m.community && reason) return warn(`post: dropped a reply for ${m.id}: ${reason}; pass the community from the message`);
    const handle = matches.length ? ctx.agents.handle(matches[0].key) : undefined;
    if (!handle?.publish) {
      if (attempt >= POST_RETRIES) return warn(`post: gave up on a reply for ${m.id} in ${m.community || "its community"}: not reachable after ${attempt} tries`);
      if (attempt === 0) warn(`post: ${m.community || m.id} is not reachable now; the reply is kept and tried again`);
      if (alive()) later(() => void post(m, attempt + 1).catch((e) => warn("post:", e instanceof Error ? e.message : e)), POST_RETRY_MS);
      return;
    }
    const tags = [["h", m.channel]];
    if (m.thread) {
      tags.push(["e", m.thread, "", "root"]);
      if (m.reply_to && m.reply_to !== m.thread) tags.push(["e", m.reply_to, "", "reply"]);
    }
    await handle.publish({ kind: 9, content: m.text, tags });
  }
  return post;
}

export function apply(ctx) {
  // Warnings also go to the bridge's log ($SEEYOURAI_HOME/buzz/bridge.log): Buzz keeps no log a
  // person can read.
  const warn = (...args) => {
    console.warn("[seeyourai]", ...args);
    const text = args.map((a) => (a instanceof Error ? a.message : String(a))).join(" ");
    void ctx.host.spawn("bridge", { args: ["log"] }).then((b) => b.end(text)).catch(() => {});
  };

  // Says which copy of the plugin Buzz runs: Buzz keeps its own, refreshed only by Update.
  warn("started (syncs names and pictures)");

  /** Runs the bridge once with `args` and parses what it prints. With `limitMs`, one that hangs is stopped. */
  async function bridgeJson(args, limitMs = 0) {
    let out = "";
    let err = "";
    const bridge = await ctx.host.spawn("bridge", {
      args,
      onStdout: (data) => (out += data),
      onStderr: (data) => (err += data),
    });
    const timer = limitMs ? setTimeout(() => { void Promise.resolve(bridge.kill?.()).catch(() => {}); }, limitMs) : undefined;
    let code;
    try {
      await bridge.end();
      code = await bridge.exited;
    } finally { clearTimeout(timer); }
    if (code !== 0) throw new Error(err.trim() || `the bridge stopped (${code})`);
    return JSON.parse(out.trim() || "null");
  }

  /** The seeyourai agents Buzz may reach, from the bridge: [{id: "agent_…", username, name, pictureKey}]. */
  async function harnessAgents() {
    const list = await bridgeJson(["agents"]);
    return Array.isArray(list) ? list.filter((a) => a && typeof a.id === "string" && a.name) : [];
  }

  // One Buzz agent per seeyourai agent, in the selected community. Made once, with the harness ID in
  // its config; after that its name and picture follow seeyourai's whenever those change (an edit
  // in Buzz is kept until then). An agent
  // whose seeyourai agent is gone is left alone: deleting is the owner's call.
  let syncing = false;
  const namesLogged = new Map();
  /** Answers true when the sync worked (or one is already running), false when it should be tried again soon. */
  async function sync() {
    if (syncing || !active) return true;
    const snap = ctx.agents.snapshot();
    if (snap.status !== "ready") { warn(`sync: agents are ${snap.status}`); return false; }
    syncing = true;
    let ok = true;
    try {
      const wanted = await harnessAgents();
      const mine = ctx.agents.snapshot().agents.filter((a) => a.type === TYPE && !a.deleting);
      const hexOf = (id) => /^(?:agent|bot)_([0-9a-f]+)$/.exec(id || "")?.[1];
      const have = new Set(mine.map((a) => hexOf(a.config?.harnessId)).filter(Boolean));
      for (const a of wanted) {
        if (have.has(hexOf(a.id))) continue;
        // An agent made by hand under the seeyourai agent's name gets the ID, instead of a second agent.
        const norm = (n) => String(n || "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|-+$/g, "");
        const byName = mine.find((m) => !hexOf(m.config?.harnessId) && [norm(a.name), a.username].includes(norm(m.name)));
        if (byName) await ctx.agents.save(byName.key, { config: { ...(byName.config ?? {}), harnessId: a.id } });
        else await ctx.agents.create({ type: TYPE, name: a.name, config: { harnessId: a.id } });
        have.add(hexOf(a.id));
      }
      const find = (a) => ctx.agents.snapshot().agents.find((m) => m.type === TYPE && !m.deleting && hexOf(m.config?.harnessId) === hexOf(a.id));
      // Names follow seeyourai the same way: when an agent's display name there changes, the Buzz
      // agent takes it. A name set in Buzz stays until seeyourai's changes.
      for (const a of wanted) {
        const agent = find(a);
        // A Buzz name that differs from seeyourai's is logged once per change, so the log shows
        // what Buzz holds (a plugin can't be inspected any other way).
        const seen = `${agent?.name}|${agent?.config?.syncedName}`;
        if (agent && agent.name !== a.name && namesLogged.get(a.id) !== seen) {
          namesLogged.set(a.id, seen);
          warn(`name: Buzz has "${agent.name}", seeyourai has "${a.name}", last synced "${agent.config?.syncedName ?? ""}"`);
        }
        if (!agent || agent.config?.syncedName === a.name) continue;
        try {
          // The name is saved on its own, and recorded as synced only once Buzz shows it: a save
          // with both writes the config before renaming, so a rename that fails would still be
          // recorded, and never tried again.
          if (agent.name !== a.name) {
            await ctx.agents.save(agent.key, { name: a.name });
            const now = find(a);
            if (now?.name !== a.name) { warn(`name for ${a.name}: Buzz still shows "${now?.name}"; trying again next sync`); continue; }
            warn(`renamed "${agent.name}" to "${a.name}"`);
          }
          const now = find(a) ?? agent;
          await ctx.agents.save(now.key, { config: { ...(now.config ?? {}), syncedName: a.name } });
        } catch (e) {
          warn(`name for ${a.name}:`, e instanceof Error ? e.message : e);
        }
      }
      // Pictures follow seeyourai: when an agent's picture there changes (its key), it is drawn,
      // uploaded as the agent, and set. A picture chosen in Buzz stays until seeyourai's changes.
      for (const a of wanted) {
        if (!a.pictureKey) continue;
        const agent = find(a);
        if (!agent || agent.config?.pictureKey === a.pictureKey) continue;
        const handle = ctx.agents.handle(agent.key);
        if (!handle?.upload) { warn(`picture for ${a.name}: no agent handle yet (${handle ? "no upload" : "none"})`); continue; }
        try {
          const pic = await bridgeJson(["picture", a.id]);
          const { url } = await handle.upload(pic.data, pic.mime);
          // As with names: the picture first, then its key, so a picture that fails is tried again.
          await ctx.agents.save(agent.key, { picture: url });
          const now = find(a) ?? agent;
          await ctx.agents.save(now.key, { config: { ...(now.config ?? {}), pictureKey: pic.key } });
        } catch (e) {
          warn(`picture for ${a.name}:`, e instanceof Error ? e.message : e);
        }
      }
    } catch (e) {
      ok = false;
      warn("sync:", e instanceof Error ? e.message : e);
    } finally {
      syncing = false;
    }
    return ok;
  }
  // Everything started here is owned by ctx.effect, so an updated or disabled copy of the plugin
  // stops; one left running keeps acting through a context Buzz has retired.
  let active = true;
  ctx.effect(() => () => { active = false; });
  // Sync now; if it fails (no community connected yet, the bridge not found) try again on a short
  // backoff, and at once when the agents become ready (a community connected).
  const syncer = createSyncRetry(sync, { alive: () => active });
  ctx.effect(() => () => syncer.stop());
  let wasReady = false;
  let lastKick = 0;
  ctx.effect(() => ctx.agents.subscribe(() => {
    const ready = ctx.agents.snapshot().status === "ready";
    // Buzz tells us of every change in its agents; a join is one. While a sync is failing (no
    // community yet) a change retries at once, so the agent appears as soon as a community is joined.
    const t = Date.now();
    if ((ready && !wasReady) || (ready && syncer.failures() > 0 && t - lastKick >= KICK_MIN_MS)) { lastKick = t; void syncer.kick(); }
    wasReady = ready;
  }));
  void syncer.start();

  // What agents post with their Buzz channel's `reply` (channel.ts), from the bridge's listener:
  // posted here as that agent. Restarted if it stops, while Buzz runs.
  const post = makePoster(ctx, warn, undefined, () => active);
  let listening = false;
  let listener = null;
  ctx.effect(() => () => { void listener?.kill().catch(() => {}); });
  async function listen() {
    if (listening || !active) return;
    listening = true;
    let notInstalled = false;
    try {
      const bridge = listener = await ctx.host.spawn("bridge", {
        args: ["listen"],
        onStdout: lineReader((m) => {
          if (m.t === "post") void post(m).catch((e) => warn("post:", e instanceof Error ? e.message : e));
        }),
        onStderr: (data) => { if (/isn't installed on this computer/.test(String(data))) notInstalled = true; warn(data); },
      });
      await bridge.exited;
    } catch (e) {
      warn("listen:", e instanceof Error ? e.message : e);
    } finally {
      listening = false;
      listener = null;
      // Not installed: the launcher said so already; look again slowly.
      if (active) setTimeout(() => void listen(), notInstalled ? 60_000 : 5000);
    }
  }
  void listen();

  const reader = createContextReader();
  /** Asked for each thread message, so an update, a downgrade or a changed setting counts at once. An older bridge fails. */
  const mayReadOthers = async (target) => (await bridgeJson(["reads-others", target], CONTEXT_MS))?.readOthers === true;

  /** A typed message goes to the seeyourai agent; its reply is posted back where the message was. */
  async function run(delivery) {
    const event = delivery.trigger?.event;
    const text = (event?.content ?? "")
      .replace(/^(\s*(@\S+|nostr:npub1\w+))+\s*/, "")
      .trim();
    if (!event || !text) return;
    delivery.acknowledged?.();
    let reply = "";
    // The owner is decided by the key alone (never a name), and a message the owner's account relayed
    // for another agent is that agent's text.
    const who = senderOf(event, delivery.agent?.owner);
    // Only the owner is answered. The bridge drops a message without owner=true too, for an older plugin.
    if (!who.owner) return;
    const from = who.owner ? "the owner" : who.relayedFrom ? `relayed for agent ${who.relayedFrom.slice(0, 12)}, not the owner` : `community member ${event.pubkey.slice(0, 12)}, not the owner`;
    const channel = delivery.place?.channel ?? event.tags.find((t) => t[0] === "h")?.[1] ?? "";
    // Buzz's own placement decides; the tags are read only when it gave none.
    const root = delivery.place ? (delivery.place.root ?? "") : (event.tags.find((t) => t[0] === "e" && t[3] === "root")?.[1] ?? "");
    const thread = root && root !== event.id ? root : "";
    const context = await reader.read(delivery, event, root, () => mayReadOthers(targetOf(delivery.config, delivery.agent?.name)));
    const message = { text, channel, thread, message_id: event.id, from, owner: who.owner, ts: new Date().toISOString(), ...context };
    // With the agent's Buzz channel live, the bridge hands the message there and prints nothing:
    // the agent answers through the channel. Else it prints the web chat's reply, posted below.
    const bridge = await ctx.host.spawn("bridge", {
      args: ["say", targetOf(delivery.config, delivery.agent?.name), "--json"],
      onStdout: (data) => (reply += data),
      onStderr: (data) => warn(data),
    });
    await bridge.end(JSON.stringify(message));
    const code = await bridge.exited;
    reply = reply.trim();
    if (code !== 0) throw new Error(reply || `The seeyourai bridge stopped (${code})`);
    if (!reply) return;
    const tags = [["h", channel]];
    if (root) {
      if (root !== event.id) tags.push(["e", root, "", "root"]);
      tags.push(["e", event.id, "", "reply"]);
    }
    tags.push(["p", event.pubkey]);
    await delivery.agent.publish({ kind: 9, content: reply, tags });
  }

  ctx.agents.register({
    id: "seeyourai",
    title: "See Your AI",
    description: "Talks to one seeyourai agent on this computer (one Buzz agent each, made by this plugin).",
    defaults: () => ({ config: {} }),
    run,
  });
}
