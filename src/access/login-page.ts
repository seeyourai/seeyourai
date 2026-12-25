// The login / enrollment page.
//
// Deliberately a single self-contained HTML string with vanilla JS, not part of
// the React bundle: this page must render when the app bundle is unreachable,
// unbuilt, or behind the very lock it is trying to open. It is also the one page
// a stranger could see, so it carries no fleet data — no bot names, no counts,
// nothing but the means to prove who you are — or to ask the owner to let this
// browser in (device approval, see access/device-requests).

/** HTML-escape. The owner name is already reduced to [A-Za-z0-9 '-], so this is depth. */
import { readFileSync } from 'node:fs'
import { assets } from '../lib/core/assets.ts'
import { safeNext } from './safe-next.ts'
import { DEFAULT_BRAND_ID, type BrandPublic } from '../lib/core/brand.ts'
import { brandName as defaultBrandName } from '../lib/core/brand.ts'

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

let qrJsCache: string | null = null
function qrScript(): string {
  if (qrJsCache !== null) return qrJsCache
  const src = readFileSync(assets().path('src/ui/qr.ts'), 'utf8')
  qrJsCache = new Bun.Transpiler({ loader: 'ts', minifyWhitespace: true })
    .transformSync(src)
    .replace(/\bexport\s+/g, '')
    .replace(/<\//g, '<\\/')
  return qrJsCache
}

const HEX = /^#[0-9a-fA-F]{3,8}$/

export interface LoginPageOpts {
  ownerName?: string | null
  brandName?: string
  brand?: Pick<BrandPublic, 'id' | 'name' | 'accent' | 'primary'>
  /**
   * This computer works for another one, whose dashboard manages it. `href`: that dashboard (null = said without a link).
   * `first`: it has nothing of its own to sign in for, so that is the page's main thing and signing in here comes after, smaller.
   */
  worker?: { words: string; href: string | null; first: boolean }
  /** Nobody signed in here could approve a browser from a phone: asking is answered at the computer's own terminal. */
  noApprover?: boolean
}

export function loginPage(opts: LoginPageOpts = {}): string {
  const b = opts.brand
  const custom = !!b && b.id !== DEFAULT_BRAND_ID
  const brandName = esc(b?.name ?? opts.brandName ?? defaultBrandName())
  const hex = (v: string, d: string) => (HEX.test(v) ? v : d)
  // Another pack: its colours over the page's, and its icon.svg as an <img> (the same file the favicon
  // uses; in an <img> an SVG cannot run script), never inlined into the page.
  const brandCss = custom
    ? `\n  button { background: ${hex(b!.accent.from, '#f97316')}; color: #fff; }\n  button.secondary { background: transparent; color: #aaa; }\n  input:focus { outline-color: ${hex(b!.accent.to, '#ec4899')}; }`
    : ''
  const mark = custom
    ? `<img class="mark" src="/icon.svg" alt="" width="56" height="56">`
    : `<svg class="mark" viewBox="0 0 64 64" aria-hidden="true">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ff7a59"/><stop offset="1" stop-color="#ff3d81"/>
    </linearGradient></defs>
    <circle cx="32" cy="32" r="30" fill="url(#g)"/>
    <ellipse cx="32" cy="32" rx="19" ry="12" fill="none" stroke="#fff" stroke-width="3.5"/>
    <circle cx="32" cy="32" r="5.5" fill="#fff"/>
  </svg>`
  const owner = opts.ownerName ? esc(opts.ownerName) : null
  const askLabel = owner ? `Ask ${owner} for access` : 'Ask the owner for access'
  const w = opts.worker
  const open = (cls: string) => (w?.href ? `<a class="${cls}" href="${esc(w.href)}" rel="noreferrer">Open the main dashboard</a>` : '')
  const workerFirst = w?.first ? `
  <div class="worker">
    <p>${esc(w.words)}</p>
    ${open('go')}
  </div>
  <h2 class="here">Or sign in to this worker itself</h2>` : ''
  const workerLine = w && !w.first ? `
  <p class="sub also">This computer is also a worker for another one. ${open('')}</p>` : ''
  const itself = w ? 'the worker' : `the computer that runs ${brandName}`
  const askTitle = opts.noApprover ? 'Let this browser in' : 'Approve from your phone'
  const askText = opts.noApprover
    ? `No phone is signed in here that could approve it. Ask, then approve it in a terminal on ${itself}.`
    : 'Cannot sign in? Ask for this browser to be let in.'
  // For the script: a JSON string literal, with < escaped so it can never close the tag.
  const ownerJs = JSON.stringify(opts.ownerName ?? '').replace(/</g, '\\u003c')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${brandName} — sign in</title>
<link rel="icon" href="/icon.svg">
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: var(--vvh, 100dvh); display: grid; place-items: center;
    padding: calc(24px + env(safe-area-inset-top, 0px)) calc(24px + env(safe-area-inset-right, 0px)) calc(24px + env(safe-area-inset-bottom, 0px)) calc(24px + env(safe-area-inset-left, 0px));
    background: #0a0a0a; color: #e8e8e8;
    font: 15px/1.5 ui-sans-serif, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  main { width: 100%; max-width: 380px; }
  main.wide { max-width: 380px; }
  .panels { display: block; }
  .mark { width: 56px; height: 56px; margin: 0 auto 20px; display: block; }
  h1 { font-size: 20px; font-weight: 600; text-align: center; margin: 0 0 6px; }
  p.sub { text-align: center; color: #888; margin: 0 0 24px; font-size: 14px; }
  button {
    width: 100%; padding: 13px 16px; border-radius: 10px; border: 0; cursor: pointer;
    font: inherit; font-weight: 600; background: #e8e8e8; color: #0a0a0a;
  }
  button:disabled { opacity: .5; cursor: default; }
  button.secondary { background: transparent; color: #aaa; border: 1px solid #2a2a2a; font-weight: 500; }
  input {
    width: 100%; padding: 13px 16px; border-radius: 10px; border: 1px solid #2a2a2a;
    background: #131313; color: #e8e8e8; font: inherit; margin-bottom: 10px;
  }
  input:focus { outline: 2px solid #3a3a3a; outline-offset: -1px; }
  .row { margin-bottom: 10px; }
  .msg { margin-top: 16px; padding: 12px 14px; border-radius: 10px; font-size: 14px; display: none; }
  .msg.err { display: block; background: #2a1414; color: #ff9b9b; border: 1px solid #4a1f1f; }
  .msg.ok  { display: block; background: #0f2418; color: #7ee2a8; border: 1px solid #1d4430; }
  .alt { margin-top: 22px; text-align: center; }
  p.sub a { color: #aaa; cursor: pointer; border-bottom: 1px solid #333; }
  .alt a { color: #777; font-size: 13px; text-decoration: none; border-bottom: 1px solid #333; cursor: pointer; }
  .hide { display: none !important; }
  label { display: block; font-size: 13px; color: #aaa; margin-bottom: 6px; }
  input.pin { font-size: 22px; letter-spacing: .3em; text-align: center; }
  #pinbox .alt { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px 18px; }
  code { background: #131313; padding: 2px 6px; border-radius: 5px; font-size: 13px; }
  form { margin: 0; }
  .ask { margin-top: 24px; padding-top: 22px; border-top: 1px solid #1e1e1e; }
  .ask h2 { font-size: 15px; font-weight: 600; text-align: center; margin: 0 0 4px; color: #e8e8e8; }
  .ask p { color: #888; font-size: 13px; margin: 0 0 12px; text-align: center; }
  .qr-wrap { display: flex; justify-content: center; margin: 12px 0 10px; }
  .qr-wrap svg { display: block; border-radius: 8px; background: #fff; }
  .code { font: 600 28px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .18em; text-align: center; margin: 4px 0 8px; color: #fff; }
  @media (min-width: 720px) {
    main.wide { max-width: 760px; }
    main.wide .panels { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; align-items: start; }
    main.wide .ask {
      margin-top: 0; padding: 20px; border-top: 0;
      background: #131313; border: 1px solid #222; border-radius: 12px;
    }
  }
  .ask p code { white-space: nowrap; }
  .worker { text-align: center; margin: 18px 0 0; }
  .worker p { font-size: 17px; margin: 0 0 18px; }
  .worker .go { display: block; padding: 13px 16px; border-radius: 10px; font-weight: 600; text-decoration: none; background: #e8e8e8; color: #0a0a0a; }
  .here { font-size: 13px; font-weight: 500; text-align: center; color: #aaa; margin: 32px 0 2px; padding-top: 22px; border-top: 1px solid #1e1e1e; }
  p.also { margin: 28px 0 0; font-size: 13px; }
  p.also a { text-decoration: none; white-space: nowrap; }
  main.worker-first .sub { font-size: 13px; margin-bottom: 14px; }
  main.worker-first .panels { max-width: 300px; margin: 0 auto; font-size: 13px; }
  main.worker-first .panels button { padding: 9px 14px; background: transparent; color: #ccc; border: 1px solid #2a2a2a; font-weight: 500; }
  main.worker-first .panels input { padding: 9px 14px; }
  main.worker-first .ask { margin-top: 18px; padding-top: 0; border-top: 0; }
  main.worker-first .ask h2 { font-size: 13px; }${brandCss}${w && custom ? `\n  .worker .go { background: ${hex(b!.accent.from, '#f97316')}; color: #fff; }` : ''}
</style>
</head>
<body>
<main id="main"${w?.first ? ' class="worker-first"' : ''}>
  ${mark}
  <h1>${brandName}</h1>${workerFirst}
  <p class="sub" id="sub">Checking…</p>

  <div class="panels">
    <div class="auth-col">
      <div id="pinbox" class="hide">
        <form id="pinForm">
          <label for="pin">PIN</label>
          <div class="row"><input id="pin" class="pin" type="password" inputmode="numeric" maxlength="12" autocomplete="off" aria-describedby="sub"></div>
          <button id="pinBtn" type="submit">Sign in</button>
        </form>
        <div class="alt">
          <a id="pinToPasskey" class="hide" role="button" tabindex="0">Use a passkey</a>
          <a id="pinToPassword" class="hide" role="button" tabindex="0">Use the password</a>
          <a id="pinForgot" role="button" tabindex="0">Forgot the PIN?</a>
        </div>
        <p id="passkeyNote" class="sub hide" style="margin:14px 0 0;font-size:13px"></p>
        <p id="forgot" class="sub hide" style="margin:14px 0 0;font-size:13px">On the machine that runs ${brandName}, open a terminal and run <code>seeyourai auth pin</code> to choose a new one.</p>
      </div>

      <div id="signin" class="hide">
        <button id="passkeyBtn">Unlock with passkey</button>
        <div class="alt">
          <a id="signinToPin" class="hide" role="button" tabindex="0">Use the PIN</a>
          <a id="showPassword">Use the password</a>
        </div>
      </div>

      <div id="firstpin" class="hide">
        <p class="sub" style="font-size:14px">In a terminal on the computer that runs ${brandName}, run</p>
        <p class="sub" style="margin-top:8px;font-size:15px"><code id="firstPinCmd">seeyourai auth pin</code>
          <a id="copyFirstPin" role="button" tabindex="0">copy</a></p>
        <p class="sub" style="margin-top:16px;font-size:13px">and choose a PIN of 6 or more digits. This page then moves on by itself.</p>
      </div>

      <div id="enroll" class="hide">
        <div class="row"><input id="code" inputmode="numeric" autocomplete="one-time-code"
          placeholder="9-digit code from your terminal"></div>
        <button id="enrollBtn">Register this device</button>
        <p class="sub" style="margin-top:16px;font-size:13px">
          The code comes from the computer that runs ${brandName}. In a terminal there, run
          <code id="enrollCmd">seeyourai auth enroll</code>
          <a id="copyEnrollCmd" role="button" tabindex="0">copy</a>
          and type what it prints.
        </p>
        <p class="sub" style="margin-top:8px;font-size:13px">
          A code works once and runs out after a few minutes. If it did, run the same command for a new one.
          Or set a PIN there with <code>seeyourai auth pin</code>.
        </p>
      </div>

      <div id="pwbox" class="hide">
        <form id="pwForm">
          <div class="row"><input id="pw" type="password" autocomplete="current-password" placeholder="Password"></div>
          <button id="pwBtn" type="submit">Sign in</button>
        </form>
        <div class="alt"><a id="showRecovery">Lost your device? Use a recovery code</a></div>
      </div>

      <div id="recbox" class="hide">
        <form id="recForm">
          <div class="row"><input id="rec" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autocomplete="off"></div>
          <button id="recBtn" type="submit">Recover access</button>
        </form>
      </div>

      <div id="msg" class="msg"></div>
    </div>

    <div class="qr-col">
      <div id="askbox" class="ask hide">
        <h2>${askTitle}</h2>
        <p>${askText}</p>
        <form id="askForm">
          <div class="row"><input id="askName" maxlength="30" autocomplete="nickname" placeholder="Your name (optional)"></div>
          <button id="askBtn" class="secondary" type="submit">${askLabel}</button>
        </form>
      </div>

      <div id="waitbox" class="ask hide">
        <h2>${askTitle}</h2>
        <p id="waitText">${opts.noApprover ? `In a terminal on ${itself}, run <code id="waitCmd"></code>` : 'Scan with a signed-in phone'}</p>
        <div class="qr-wrap" id="waitQr"></div>
        <div class="code" id="waitCode"></div>
        <p id="waitHint"></p>
        <button id="cancelAsk" class="secondary" type="button">Cancel</button>
      </div>
    </div>
  </div>${workerLine}
</main>
<script>
${qrScript()}
const $ = (id) => document.getElementById(id);
// Where to land after signing in (?next=/terminal?bot=x): this origin only.
const safeNext = ${safeNext.toString()};
const nextPath = () => safeNext(new URLSearchParams(location.search).get('next'), location.origin);
const msg = (text, kind) => { const m = $('msg'); m.textContent = text; m.className = 'msg ' + kind; };
const show = (...ids) => { for (const id of ['pinbox','signin','firstpin','enroll','pwbox','recbox']) $(id).classList.toggle('hide', !ids.includes(id)); };
const OWNER = ${ownerJs};
const WORKER_FIRST = ${w?.first === true}; // signing in here is not the main thing: no wide layout, and no field takes the focus
const NO_APPROVER = ${opts.noApprover === true};
const ownerSays = OWNER ? OWNER + ' said no.' : 'The owner said no.';

// base64url <-> bytes. WebAuthn speaks base64url on the wire; the browser API
// speaks ArrayBuffers.
const b64uToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/') + '='.repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));
const bytesToB64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');

const post = async (url, body) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('request failed: ' + r.status));
  // At the computer a sign-in returns the window key: this origin keeps it (access/window-key).
  if (typeof data.windowKey === 'string') { try { localStorage.setItem('sya-window-key', data.windowKey); } catch (e) {} }
  return data;
};

// A name the operator will recognise in \`seeyourai auth status\`. The browser
// never tells us the device model, so this is a decent guess from the UA.
function deviceLabel() {
  const ua = navigator.userAgent;
  const m = ua.match(/\\(([^)]+)\\)/);
  const platform = (navigator.userAgentData && navigator.userAgentData.platform) || (m && m[1]) || 'device';
  return String(platform).split(';')[0].trim().slice(0, 40) || 'device';
}

let state = null;
async function init() {
  try {
    state = await fetch('/auth/state').then(r => r.json());
  } catch { msg('Cannot reach the server.', 'err'); return; }

  // ?confirm=1: this browser is signed in, but too long ago (or too low) for the page it asked for: sign in again here.
  const confirming = new URLSearchParams(location.search).get('confirm') === '1';
  if (state.authenticated && !confirming) { location.href = nextPath(); return; }
  if (confirming && state.authenticated) msg("Confirm it's you: sign in again to carry on.", 'ok');
  // Anyone who can see this page may ask the owner instead. Opening the page files nothing: only a press
  // on the ask button does. A request already waiting is shown again.
  if (state.configured) {
    if (!WORKER_FIRST) $('main').classList.add('wide');
    const pending = loadAsk();
    if (pending) { showWait(pending); poll(pending); }
    else showAsk(true);
  }

  const canPin = state.hasPin && state.pinAllowed !== false;
  const canPw = state.hasPassword && state.passwordAllowed !== false;
  const hasPasskeys = state.passkeys > 0;
  // At localhost only this Mac's own passkeys work; the name-based ones do not.
  const onLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const passkeyHere = onLoopback ? !!state.localPasskey : hasPasskeys;
  // A passkey (fingerprint) that can be used here comes first; the PIN stays one tap away.
  if (passkeyHere && state.passkeyCapable && (canPin || canPw)) {
    $('sub').textContent = 'Unlock to continue';
    $('signinToPin').classList.toggle('hide', !canPin);
    $('showPassword').classList.toggle('hide', !canPw);
    show('signin');
    return;
  }
  if (canPin) {
    $('sub').textContent = 'Enter the PIN once on this device';
    $('pinToPasskey').classList.toggle('hide', !(state.passkeyCapable && hasPasskeys));
    if (hasPasskeys && !state.passkeyCapable) {
      // Never hide a saved passkey silently: say why it is not offered here, and where it works.
      const note = $('passkeyNote');
      note.textContent = "Your passkey works at this computer's name, not at this address. ";
      if (typeof state.passkeyUrl === 'string' && state.passkeyUrl.startsWith('https://')) {
        const a = document.createElement('a');
        a.href = state.passkeyUrl + location.pathname + location.search;
        a.textContent = 'Open it by its name';
        a.style.color = '#aaa';
        note.appendChild(a);
      } else {
        note.textContent = 'Open the dashboard by its name to use your passkey.';
      }
      note.classList.remove('hide');
    }
    $('pinToPassword').classList.toggle('hide', !canPw);
    show('pinbox');
    if (!WORKER_FIRST) $('pin').focus();
    return;
  }

  // A new install, at the computer itself: an enrollment code is refused at localhost, so a PIN is the way in.
  if (!state.configured && onLoopback) {
    $('sub').textContent = 'Choose a PIN to get started';
    show('firstpin');
    // One request at a time, so a slow answer never starts the page twice.
    const look = async () => {
      const now = await fetch('/auth/state').then(r => r.json()).catch(() => null);
      if (now && now.configured) void init(); else setTimeout(look, 2000);
    };
    setTimeout(look, 2000);
    return;
  }
  if (!state.configured && !state.passkeyCapable) {
    $('sub').textContent = 'No way to sign in is set up yet';
    msg('On the computer this dashboard runs on, in a terminal, run: seeyourai auth pin. Then sign in here with that PIN.', '');
    return;
  }
  if (!state.passkeyCapable) {
    if (canPw) {
      $('sub').textContent = 'Passkeys unavailable here';
      msg(state.passkeyBlockedReason || 'This address cannot host a passkey.', 'err');
      show('pwbox');
    } else {
      $('sub').textContent = 'Pair this device to sign in';
      msg('Passkeys need a hostname (not an IP address), and PIN/password sign-in is only on the host computer. Ask for access to get a code to scan with a signed-in phone.', '');
      show();
    }
    return;
  }
  if (state.configured) {
    if (state.passkeys > 0) {
      $('sub').textContent = 'Unlock to continue';
      $('showPassword').classList.toggle('hide', !canPw);
      show('signin');
    } else if (canPw) {
      $('sub').textContent = 'Sign in with your password';
      show('pwbox');
    } else {
      $('sub').textContent = 'Pair this device to sign in';
      msg('PIN and password sign-in are only on the host computer. Ask for access to get a code to scan with a signed-in phone.', '');
      show();
    }
  } else { $('sub').textContent = 'Register your first device'; show('enroll'); }
}

$('passkeyBtn').onclick = async () => {
  const btn = $('passkeyBtn'); btn.disabled = true;
  try {
    const opt = await post('/auth/login/begin');
    const cred = await navigator.credentials.get({ publicKey: {
      challenge: b64uToBytes(opt.challenge),
      rpId: opt.rpId,
      userVerification: 'required',
      allowCredentials: opt.allowCredentials.map(id => ({ type: 'public-key', id: b64uToBytes(id) })),
    }});
    await post('/auth/login/finish', {
      id: bytesToB64u(cred.rawId),
      challenge: opt.challenge,
      clientDataJSON: bytesToB64u(cred.response.clientDataJSON),
      authenticatorData: bytesToB64u(cred.response.authenticatorData),
      signature: bytesToB64u(cred.response.signature),
    });
    stopPolling(); saveAsk(null);
    msg('Unlocked.', 'ok');
    location.href = nextPath();
  } catch (e) {
    msg(e.name === 'NotAllowedError' ? 'Cancelled or timed out.' : e.message, 'err');
    btn.disabled = false;
  }
};

for (const [link, cmd] of [['copyEnrollCmd', 'enrollCmd'], ['copyFirstPin', 'firstPinCmd']]) $(link).onclick = async () => {
  try { await navigator.clipboard.writeText($(cmd).textContent); $(link).textContent = 'copied'; } catch { $(link).textContent = 'select it to copy'; }
};
$('enrollBtn').onclick = async () => {
  const btn = $('enrollBtn'); btn.disabled = true;
  try {
    const opt = await post('/auth/register/begin', { code: $('code').value.replace(/\\D/g,'') });
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: b64uToBytes(opt.challenge),
      rp: { id: opt.rpId, name: opt.rpName },
      user: { id: b64uToBytes(opt.userId), name: opt.userName, displayName: opt.userName },
      pubKeyCredParams: opt.algorithms.map(alg => ({ type: 'public-key', alg })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      excludeCredentials: opt.excludeCredentials.map(id => ({ type: 'public-key', id: b64uToBytes(id) })),
      attestation: 'none',
      timeout: 120000,
    }});
    // Taking the key straight from the browser is what lets the server skip
    // parsing CBOR/COSE attestation entirely.
    const spki = cred.response.getPublicKey && cred.response.getPublicKey();
    if (!spki) throw new Error('This browser is too old to register a passkey here.');
    await post('/auth/register/finish', {
      id: bytesToB64u(cred.rawId),
      publicKey: bytesToB64u(spki),
      algorithm: cred.response.getPublicKeyAlgorithm(),
      challenge: opt.challenge,
      label: deviceLabel(),
      clientDataJSON: bytesToB64u(cred.response.clientDataJSON),
    });
    msg('Registered. Signing you in…', 'ok');
    setTimeout(() => location.href = nextPath(), 700);
  } catch (e) {
    msg(e.name === 'NotAllowedError' ? 'Cancelled or timed out.' : e.message, 'err');
    btn.disabled = false;
  }
};

const onTap = (id, go) => { $(id).onclick = go; $(id).onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; };
$('pinForm').onsubmit = async (ev) => {
  ev.preventDefault();
  const btn = $('pinBtn'); btn.disabled = true;
  try { await post('/auth/pin', { pin: $('pin').value.replace(/[\\s-]/g, '') }); stopPolling(); saveAsk(null); location.href = nextPath(); }
  catch (e) { msg(e.message, 'err'); btn.disabled = false; $('pin').select(); }
};
onTap('signinToPin', () => { msg('', ''); $('sub').textContent = 'Enter the PIN once on this device'; show('pinbox'); $('pin').focus(); });
onTap('pinToPasskey', () => { msg('', ''); $('sub').textContent = 'Unlock to continue'; show('signin'); });
onTap('pinToPassword', () => { msg('', ''); $('sub').textContent = 'Sign in with your password'; show('pwbox'); $('pw').focus(); });
onTap('pinForgot', () => $('forgot').classList.toggle('hide'));

// Forms, so Enter in the field submits exactly like the button.
$('pwForm').onsubmit = async (ev) => {
  ev.preventDefault();
  try { await post('/auth/password', { password: $('pw').value }); stopPolling(); saveAsk(null); location.href = nextPath(); }
  catch (e) { msg(e.message, 'err'); }
};
$('recForm').onsubmit = async (ev) => {
  ev.preventDefault();
  try { await post('/auth/password', { recovery: $('rec').value }); stopPolling(); saveAsk(null); location.href = nextPath(); }
  catch (e) { msg(e.message, 'err'); }
};

// --- ask the owner (device approval + QR pairing) --------------------------
// The request's secret lives only in this browser (localStorage, so a reload
// keeps waiting). It is what proves, after approval, that the session goes to
// THIS browser — not to whatever else shares its address. The QR URL carries
// ONLY the public request id, never the secret.
const STORE_KEY = 'sya_device_request';
const loadAsk = () => { try { const v = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); return v && v.id && v.secret && v.expiresAt > Date.now() ? v : null; } catch { return null; } };
const saveAsk = (v) => { try { v ? localStorage.setItem(STORE_KEY, JSON.stringify(v)) : localStorage.removeItem(STORE_KEY); } catch {} };
let pollTimer = null;
const stopPolling = () => { if (pollTimer) clearTimeout(pollTimer); pollTimer = null; };
const approveUrl = (id) => {
  const base = location.pathname.replace(/\\/login\\/?$/, '');
  return location.origin + base + '/approve?id=' + encodeURIComponent(id);
};
const renderQr = (url) => {
  const wrap = $('waitQr');
  wrap.innerHTML = '';
  try {
    const m = qrMatrix(url);
    const n = m.length + 8;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 ' + n + ' ' + n);
    svg.setAttribute('width', '172');
    svg.setAttribute('height', '172');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR code to approve this browser');
    svg.setAttribute('shape-rendering', 'crispEdges');
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', String(n));
    bg.setAttribute('height', String(n));
    bg.setAttribute('fill', '#fff');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', qrPath(m));
    path.setAttribute('fill', '#000');
    svg.appendChild(bg);
    svg.appendChild(path);
    wrap.appendChild(svg);
  } catch {}
};
const showAsk = (on) => {
  $('askbox').classList.toggle('hide', !on);
};
const showWait = (req) => {
  // The code is one the computer made; the command is copied by hand, so only its own characters go in.
  if (NO_APPROVER) $('waitCmd').textContent = 'seeyourai auth devices approve ' + String(req.code).replace(/[^A-Z0-9]/g, '');
  else renderQr(approveUrl(req.id));
  $('waitCode').textContent = req.code;
  $('waitHint').textContent = NO_APPROVER ? 'This page then moves on by itself. Expires in 15 minutes.' : 'Check the code matches. Expires in 15 minutes.';
  $('waitbox').classList.remove('hide');
  showAsk(false);
};
const endWait = (text, kind) => {
  stopPolling(); saveAsk(null);
  $('waitbox').classList.add('hide'); showAsk(true);
  if (text) msg(text, kind);
};
async function poll(req) {
  let delay = 3000;
  try {
    const r = await fetch('/api/devices/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: req.id, secret: req.secret }) });
    const d = await r.json().catch(() => ({}));
    if (r.status === 429) delay = Math.max(3000, (d.retryAfterSec || 10) * 1000);
    else if (r.status === 404) return endWait('That request is no longer known here — ask again.', 'err');
    else if (d.status === 'approved') { stopPolling(); saveAsk(null); msg('Approved. ' + (d.note || ''), 'ok'); setTimeout(() => { location.href = nextPath(); }, 600); return; }
    else if (d.status === 'denied') return endWait(ownerSays, 'err');
    else if (d.status === 'expired') return endWait('This request timed out — ask again.', 'err');
    else if (d.status === 'claimed') return endWait('That approval was already used — ask again.', 'err');
  } catch { delay = 6000; }
  if (req.expiresAt <= Date.now()) return endWait('This request timed out — ask again.', 'err');
  pollTimer = setTimeout(() => poll(req), delay);
}
async function requestAccess(name) {
  const r = await fetch('/api/devices/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || ('request failed: ' + r.status));
  if (d.secret) {
    const req = { id: d.id, secret: d.secret, code: d.code, expiresAt: d.expiresAt };
    saveAsk(req); showWait(req); msg('', ''); poll(req);
    return true;
  }
  const mine = loadAsk();
  if (mine && mine.id === d.id) { showWait(mine); poll(mine); return true; }
  return false;
}
$('askForm').onsubmit = async (ev) => {
  ev.preventDefault();
  const btn = $('askBtn'); btn.disabled = true;
  try {
    const ok = await requestAccess($('askName').value);
    if (!ok) msg('A request from this network address is already waiting. Wait for it, or ask again once it expires.', 'err');
  } catch (e) { msg(e.message, 'err'); }
  btn.disabled = false;
};
$('cancelAsk').onclick = () => endWait('', '');
$('showPassword').onclick = () => { show('pwbox'); $('sub').textContent = 'Sign in with your password'; };
$('showRecovery').onclick = () => { show('recbox'); $('sub').textContent = 'Recover access'; };

function fitVvh() {
  const vv = window.visualViewport;
  const h = vv && Math.abs(vv.scale - 1) < 0.01 ? Math.round(vv.height) : window.innerHeight;
  document.documentElement.style.setProperty('--vvh', h + 'px');
}
fitVvh();
window.visualViewport?.addEventListener('resize', fitVvh);
window.addEventListener('resize', fitVvh);

init();
</script>
</body>
</html>`
}
