// Phone location sharing (lib/location/location.ts), opt-in: SEEYOURAI_LOCATION=on.
// While it is off, none of these paths is ours: they fall through to the rest of the
// router and answer exactly as a path that does not exist.
//
//   POST /api/location           a fix from the phone (the companion app's own request)
//   GET  /api/location           the newest fix by ts; ?deviceId= or ?name= for one device or person
//   GET  /api/location/history   the log in the order the fixes were taken: ?since= and ?until=
//                                (epoch ms or an ISO date), ?sample=day|hour|none (one fix per
//                                device per UTC day or hour, the most accurate), ?limit= (the
//                                newest N), ?max= (thin to about N points), ?deviceId=, ?name=.
//                                With none of since, until, sample and max: the newest 1000.
//   GET  /api/location/devices   everyone who has reported, newest first
//   GET  /location               a map of the log
//
// Only POST may come in on the location token (lib/access/gate); reading takes full access.

import { readBodyUpTo } from '../lib/core/read-body.ts'
import {
  deviceRoster, filterFixes, historyWindow, locationSettings, newestFix, readHistory, readLatest, saveFix, toFix, tokenMatches,
  type HistoryQuery,
} from '../lib/location/location.ts'
import { homeOf, NO_STORE, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

/** A fix is a few hundred bytes. */
const MAX_BODY = 16 * 1024

const READ_PATHS = new Set(['/api/location', '/api/location/history', '/api/location/devices', '/location', '/location/'])
const isOurs = (p: string) => p === '/api/location' || p.startsWith('/api/location/') || p === '/location' || p === '/location/'

export async function locationRoutes(req: Request, url: URL, ctx: RouteCtx, o: { seeyouraiHome?: string }): Promise<Response | null> {
  if (!isOurs(url.pathname)) return null
  const home = homeOf(o)
  const settings = await locationSettings(home)
  if (!settings.on) return null

  if (url.pathname === '/api/location' && req.method === 'POST') {
    let body: unknown
    try {
      body = JSON.parse(new TextDecoder().decode(await readBodyUpTo(req, MAX_BODY, () => new Error('too big'))))
    } catch (e) {
      return e instanceof Error && e.message === 'too big' ? no('a location fix is at most 16 KB', 413) : no('expected a JSON body', 400)
    }
    // With a token set, a post carries it: in the header or ?token= (what the gate takes),
    // or in the body, as the companion app also sends it. The gate has checked it already
    // when the token is what let this request in.
    if (settings.token && ctx.via !== 'token') {
      const inBody = body && typeof body === 'object' ? (body as { token?: unknown }).token : undefined
      const given = req.headers.get('x-location-token') ?? url.searchParams.get('token') ?? (typeof inBody === 'string' ? inBody : '')
      if (!tokenMatches(given, settings.token)) return no('bad or missing location token', 401)
    }
    const fix = toFix(body)
    if ('error' in fix) return no(fix.error, 400)
    await saveFix(home, fix)
    return Response.json({ ok: true, device: fix.device }, nostore)
  }

  if (!READ_PATHS.has(url.pathname)) return null
  // Reading where people have been is for someone with the whole dashboard.
  const denied = requireFull(ctx.access)
  if (denied) return denied
  if (req.method !== 'GET' && req.method !== 'HEAD') return no('GET or POST only', 405)

  if (url.pathname === '/api/location') {
    const deviceId = url.searchParams.get('deviceId')
    const name = url.searchParams.get('name')
    if (deviceId || name) {
      const latest = newestFix(filterFixes(await readHistory(home), deviceId, name))
      return latest ? Response.json(latest, nostore) : no('no fix for that device/name yet', 404)
    }
    // The newest by when it was taken; latest.json (the last to arrive) only if the log is gone.
    const newest = newestFix(await readHistory(home))
    if (newest) return Response.json(newest, nostore)
    const saved = await readLatest(home)
    return saved
      ? new Response(saved, { headers: { 'content-type': 'application/json', ...NO_STORE } })
      : no('no location fix recorded yet', 404)
  }
  if (url.pathname === '/api/location/history') {
    const q = historyQuery(url.searchParams)
    if ('error' in q) return no(q.error, 400)
    const fixes = filterFixes(await readHistory(home), url.searchParams.get('deviceId'), url.searchParams.get('name'))
    return Response.json(historyWindow(fixes, q), nostore)
  }
  if (url.pathname === '/api/location/devices') {
    return Response.json({ devices: deviceRoster(await readHistory(home)) }, nostore)
  }
  if (url.pathname === '/location' || url.pathname === '/location/') {
    return new Response(LOCATION_MAP_HTML, { headers: { 'content-type': 'text/html; charset=utf-8', ...NO_STORE } })
  }
  return null
}

/** A time, as epoch ms or anything Date.parse reads; '' or absent = null. */
function timeParam(v: string | null): number | null | undefined {
  if (v === null || v.trim() === '') return null
  const n = /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : Date.parse(v)
  return Number.isFinite(n) ? n : undefined
}

/** The history query from the URL, or what is wrong with it. */
export function historyQuery(p: URLSearchParams): HistoryQuery | { error: string } {
  const since = timeParam(p.get('since'))
  const until = timeParam(p.get('until'))
  if (since === undefined || until === undefined) return { error: 'since and until are epoch milliseconds or an ISO date' }
  const count = (name: string, lo: number, hi: number): number | null | undefined => {
    const v = p.get(name)
    if (v === null || v === '') return null
    const n = Number(v)
    return Number.isInteger(n) && n >= lo ? Math.min(n, hi) : undefined
  }
  const max = count('max', 2, 50_000)
  let limit = count('limit', 1, 1_000_000)
  if (max === undefined || limit === undefined) return { error: 'limit is a whole number of at least 1, max of at least 2' }
  const sample = p.get('sample') || 'none'
  if (sample !== 'none' && sample !== 'hour' && sample !== 'day') return { error: 'sample is day, hour or none' }
  // What older callers got before there was a window: the newest 1000.
  if (limit === null && since === null && until === null && max === null && sample === 'none') limit = 1000
  return { since, until, limit, sample, max }
}

/** Where the empty map points: docs/LOCATION.md. */
export const LOCATION_DOCS = 'https://github.com/seeyourai/seeyourai/blob/main/docs/LOCATION.md'

/** The map's ranges: how far back, and how it is sampled (the server picks one fix per bucket). */
export const MAP_RANGES = [
  { id: '24h', label: '24h', ms: 86_400_000, sample: 'none' },
  { id: '7d', label: '7d', ms: 7 * 86_400_000, sample: 'none' },
  { id: '30d', label: '30d', ms: 30 * 86_400_000, sample: 'hour' },
  { id: 'all', label: 'All', ms: null, sample: 'hour' },
] as const

// Leaflet and the map tiles load from a CDN, in the browser. The client script uses string
// concatenation, not template literals, because it sits inside one. Keep it a cooked
// literal, not String.raw: Bun emits non-ASCII as \u escapes, which raw would serve verbatim.
//
// However long the range: one line per device, a marker on at most MARKERS of its points
// (and always on its newest), drawn on one canvas.
export const LOCATION_MAP_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<title>See Your AI · Location</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>
  :root { color-scheme: dark; }
  html,body { margin:0; height:100%; background:#0b0d12; color:#e7e9ee; font-family:-apple-system,system-ui,Segoe UI,Roboto,sans-serif; }
  #map { position:absolute; inset:0; }
  #panel { position:absolute; z-index:1000; top:10px; left:10px; right:10px; display:flex; flex-wrap:wrap; gap:10px; align-items:center;
           background:rgba(16,18,26,.86); backdrop-filter:blur(8px); border:1px solid #232838; border-radius:12px; padding:10px 14px; }
  #panel a { color:#9aa3b2; text-decoration:none; font-size:13px; }
  #panel .title { font-weight:700; font-size:15px; }
  #panel .meta { font-size:12px; color:#9aa3b2; margin-left:auto; text-align:right; white-space:nowrap; }
  #sub { font-size:12px; color:#9aa3b2; margin-top:2px; }
  #ranges { display:flex; gap:4px; }
  #ranges button { background:#161a24; color:#c9ced8; border:1px solid #2a3042; border-radius:8px; padding:4px 10px; font-size:13px; cursor:pointer; }
  #ranges button.on { background:#2a3042; color:#fff; border-color:#4a5372; }
  .err { color:#ff8080; }
  #empty { display:none; position:absolute; inset:0; z-index:900; align-items:center; justify-content:center; background:rgba(11,13,18,.82); }
  #empty div { max-width:340px; margin:0 20px; padding:22px; text-align:center; background:#10121a; border:1px solid #232838; border-radius:14px; line-height:1.5; }
  #empty b { display:block; font-size:17px; margin-bottom:6px; }
  #empty a { color:#8fb4ff; }
  .leaflet-popup-content { font-size:13px; line-height:1.4; }
</style>
</head>
<body>
<div id="panel">
  <a href="/" title="Back to the dashboard">&larr;</a>
  <div>
    <div class="title">See Your AI · Location</div>
    <div id="sub">loading…</div>
  </div>
  <div id="ranges" role="group" aria-label="Time range"></div>
  <div class="meta" id="meta"></div>
</div>
<div id="map"></div>
<div id="empty"><div><b>No location yet</b>If you're interested in this, pair your mobile app: it sends its location here, and it stays on this machine. <a href="${LOCATION_DOCS}" target="_blank" rel="noopener">How it works</a></div></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
(function(){
  var RANGES = ${JSON.stringify(MAP_RANGES)};
  var REFRESH_MS = 30000;
  var MARKERS = 150;
  var MAX_POINTS = 20000;
  var range = 'all';
  try { var saved = localStorage.getItem('seeyourai.location.range'); if (saved && RANGES.some(function(r){return r.id===saved;})) range = saved; } catch (e) {}
  var map = L.map('map', { zoomControl:true, preferCanvas:true }).setView([20,0], 2);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom:19, attribution:'&copy; OpenStreetMap contributors' }).addTo(map);
  var layer = L.layerGroup().addTo(map);
  var fitFor = null;
  var seq = 0;

  function fmtAgo(ms){ var s=Math.round((Date.now()-ms)/1000); if(s<60)return s+'s ago'; var m=Math.round(s/60); if(m<60)return m+'m ago'; var h=Math.round(m/60); if(h<48)return h+'h ago'; return Math.round(h/24)+'d ago'; }
  function esc(s){ return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];}); }
  function idKey(f){ return f.deviceId || f.name || f.device || 'unknown'; }
  function who(f){ return (f.name ? f.name : 'Unknown') + (f.device ? ' - ' + f.device : ''); }
  function colorFor(key){
    var h=0; key=String(key||''); for(var i=0;i<key.length;i++){ h=(h*31+key.charCodeAt(i))>>>0; }
    return 'hsl('+(h%360)+',70%,60%)';
  }
  function popup(f){
    var t = new Date(f.ts).toLocaleString();
    return '<b>'+esc(who(f))+'</b><br>'+esc(t)+'<br>'+f.lat.toFixed(5)+', '+f.lng.toFixed(5)
      + (typeof f.accuracy==='number'?'<br>&plusmn;'+Math.round(f.accuracy)+' m':'')
      + (typeof f.battery==='number'?' &middot; '+Math.round(f.battery)+'%':'')
      + (f.source?'<br><span style="color:#9aa3b2">via '+esc(f.source)+'</span>':'');
  }
  function showEmpty(on){ document.getElementById('empty').style.display = on ? 'flex' : 'none'; }
  function drawRanges(){
    var box = document.getElementById('ranges');
    box.innerHTML = '';
    RANGES.forEach(function(r){
      var b = document.createElement('button');
      b.textContent = r.label;
      b.className = r.id === range ? 'on' : '';
      b.setAttribute('aria-pressed', r.id === range ? 'true' : 'false');
      b.onclick = function(){ range = r.id; try { localStorage.setItem('seeyourai.location.range', range); } catch (e) {} drawRanges(); load(); };
      box.appendChild(b);
    });
  }
  function render(d){
    var fixes = d.fixes;
    layer.clearLayers();
    var groups = {};
    var pts = [];
    for (var i=0;i<fixes.length;i++){
      var f=fixes[i]; if(typeof f.lat!=='number'||typeof f.lng!=='number')continue;
      var key = idKey(f);
      (groups[key] = groups[key] || []).push(f);
      pts.push([f.lat,f.lng]);
    }
    for (var k in groups){
      var g = groups[k], col = colorFor(k);
      if (g.length > 1) L.polyline(g.map(function(f){return [f.lat,f.lng];}), {color: col, weight:2, opacity:0.6}).addTo(layer);
      var every = Math.max(1, Math.ceil(g.length / MARKERS));
      for (var j=0;j<g.length;j++){
        var last = (j===g.length-1);
        if (!last && j % every !== 0) continue;
        L.circleMarker([g[j].lat,g[j].lng], {
          radius: last?9:4, color: last?'#ffffff':col, weight: last?3:1,
          fillColor: col, fillOpacity: last?0.95:0.6
        }).bindPopup(popup(g[j])).addTo(layer);
      }
    }
    // On a new range, zoom out to EVERY point in it, trips far from home included; never
    // centre on the newest fix. A refresh of the same range leaves the view alone.
    if (pts.length && fitFor !== range){
      if(pts.length===1){ map.setView(pts[0],14); } else { map.fitBounds(L.latLngBounds(pts),{paddingTopLeft:[40,120], paddingBottomRight:[40,40]}); }
      fitFor = range;
    }
    var newest = fixes[fixes.length-1];
    var shown = fixes.length+' fix'+(fixes.length===1?'':'es');
    if (d.total > fixes.length) shown += ' of '+d.total+(d.sample && d.sample!=='none' ? ' (one per '+d.sample+')' : '')+(d.thinned ? ', thinned' : '');
    document.getElementById('sub').textContent = shown+(newest?' - '+who(newest):'');
    document.getElementById('meta').textContent = newest? ('last '+fmtAgo(newest.ts)) : '';
  }
  function load(){
    var r = RANGES.filter(function(x){return x.id===range;})[0];
    var q = '?sample='+r.sample+'&max='+MAX_POINTS+(r.ms ? '&since='+(Date.now()-r.ms) : '');
    var mine = ++seq;
    fetch('/api/location/history'+q,{cache:'no-store'}).then(function(res){return res.json();}).then(function(d){
      if (mine !== seq) return;
      if(!d||!d.fixes){ document.getElementById('sub').innerHTML='<span class="err">no data</span>'; return; }
      showEmpty(false);
      if (d.total === 0) {
        // Nothing in this range: is there nothing at all? Then say how to get some.
        if (range === 'all') showEmpty(true);
        else fetch('/api/location/history?since=0&limit=1',{cache:'no-store'}).then(function(res){return res.json();}).then(function(a){ if (mine === seq && a && a.total === 0) showEmpty(true); }).catch(function(){});
      }
      if(d.fixes.length===0){ layer.clearLayers(); document.getElementById('sub').textContent = range === 'all' ? 'No location yet' : 'No location fixes in this range'; document.getElementById('meta').textContent=''; return; }
      render(d);
    }).catch(function(e){ if (mine === seq) document.getElementById('sub').innerHTML='<span class="err">error: '+esc(e.message)+'</span>'; });
  }
  drawRanges(); load(); setInterval(load, REFRESH_MS);
})();
</script>
</body>
</html>`
