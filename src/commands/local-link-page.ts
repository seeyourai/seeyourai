// The page the one-time link opens (GET /auth/local/<token>), for the browser on this Mac. Plain
// HTML with a little script, no dashboard code: it must work before anything is signed in. It shows
// the code the terminal printed, so the person can see the two match, and nothing happens until they
// press the button.

import { brandName as defaultBrandName } from '../lib/core/brand.ts'

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const STYLE = `body{font:16px/1.5 system-ui,sans-serif;max-width:30rem;margin:12vh auto;padding:0 1rem;color:#1b1f24}
h1{font-size:1.3rem}.code{font:700 2rem ui-monospace,monospace;letter-spacing:.15em;padding:.6rem 1rem;background:#eef1f5;border-radius:.5rem;display:inline-block}
button{font:inherit;padding:.7rem 1.1rem;border-radius:.5rem;border:0;background:#2563eb;color:#fff;cursor:pointer}button[disabled]{opacity:.5}
.ok{color:#146c2e}.err{color:#b42318}.muted{color:#5b6573;font-size:.9rem}`

export function localLinkPage(link: { code: string; token: string } | null, usedAt: string | null = null, brandName = defaultBrandName()): string {
  if (!link) {
    if (usedAt) return `<!doctype html><meta charset="utf-8"><title>${esc(brandName)}</title><style>${STYLE}</style><h1>This link was already used at ${esc(usedAt)}</h1><p>If that was not you, revoke it on the Access page of the dashboard (it is listed under your signed-in devices), and run <code>seeyourai auth logout-all</code> in a terminal on this Mac.</p>`
    return `<!doctype html><meta charset="utf-8"><title>${esc(brandName)}</title><style>${STYLE}</style><h1>This link has been used or has expired</h1><p>It was good for 2 minutes, once. If you are already signed in to the dashboard here, you do not need a link: open Settings, Sign-in &amp; devices and press <b>Add a passkey</b>. Otherwise, in a terminal on this Mac, run <code>seeyourai auth browser</code> for a new link.</p>`
  }
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in this Mac's browser</title><style>${STYLE}</style>
<h1>Set up sign-in for this Mac's browser</h1>
<p>Your terminal shows this code. Continue only if they are the same.</p>
<p class="code" id="code">${esc(link.code)}</p>
<p><button id="go">It matches: sign in here</button></p>
<p id="next" hidden>You are signed in on this Mac. Add a passkey so this browser can sign in with Touch ID next time.</p>
<p><button id="pk" hidden>Add a passkey (Touch ID)</button></p>
<p id="msg" role="status"></p>
<p class="muted">This works only in the browser on this Mac, at localhost, and only once.</p>
<script>
const token=${JSON.stringify(link.token)}
const $=id=>document.getElementById(id), say=(t,c)=>{$('msg').textContent=t;$('msg').className=c||''}
const b64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0))
const b64u=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')
const post=async(p,b)=>{const r=await fetch(p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b||{})});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'failed ('+r.status+')');if(typeof d.windowKey==='string'){try{localStorage.setItem('sya-window-key',d.windowKey)}catch(e){}}return d}
$('go').onclick=async()=>{$('go').disabled=true;try{await post('/auth/local/'+token+'/signin');$('go').hidden=true;$('next').hidden=false;$('pk').hidden=false;say('Signed in.','ok')}catch(e){say(e.message,'err');$('go').disabled=false}}
$('pk').onclick=async()=>{$('pk').disabled=true;try{
const o=await post('/auth/local/passkey/begin')
const c=await navigator.credentials.create({publicKey:{challenge:b64(o.challenge),rp:{id:o.rpId,name:o.rpName},user:{id:b64(o.userId),name:o.userName,displayName:'This Mac'},pubKeyCredParams:o.algorithms.map(a=>({type:'public-key',alg:a})),excludeCredentials:o.excludeCredentials.map(id=>({type:'public-key',id:b64(id)})),authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'preferred',userVerification:'required'}}})
const r=c.response
await post('/auth/local/passkey/finish',{id:b64u(c.rawId),publicKey:b64u(r.getPublicKey()),algorithm:r.getPublicKeyAlgorithm(),challenge:o.challenge,authenticatorData:b64u(r.getAuthenticatorData()),clientDataJSON:b64u(r.clientDataJSON)})
$('pk').hidden=true;$('next').hidden=true;say('Done. This browser can now sign in here with Touch ID. You can close this tab.','ok')
}catch(e){say(e.name==='NotAllowedError'?'Cancelled or timed out.':e.message,'err');$('pk').disabled=false}}
</script>`
}
