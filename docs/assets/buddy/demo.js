var wo=1;var Xs=[{vrm:"hips"},{vrm:"spine"},{vrm:"chest"},{vrm:"neck"},{vrm:"head"},{vrm:"leftShoulder"},{vrm:"rightShoulder"},{vrm:"leftUpperArm"},{vrm:"rightUpperArm"},{vrm:"leftLowerArm"},{vrm:"rightLowerArm"},{vrm:"leftHand"},{vrm:"rightHand"},{vrm:"leftUpperLeg"},{vrm:"rightUpperLeg"},{vrm:"leftLowerLeg"},{vrm:"rightLowerLeg"},{vrm:"leftFoot"},{vrm:"rightFoot"}];var Ao=[{name:"neutral",label:"Neutral",vrm:"preset"},{name:"happy",label:"Happy",vrm:"preset"},{name:"angry",label:"Grumpy",vrm:"preset"},{name:"sad",label:"Sad",vrm:"preset"},{name:"relaxed",label:"Calm",vrm:"preset"},{name:"surprised",label:"Surprised",vrm:"preset"},{name:"laughing",label:"Laughing",vrm:"custom"},{name:"love",label:"Love",vrm:"custom"},{name:"thinking",label:"Thinking",vrm:"custom",posture:"think"},{name:"sleepy",label:"Sleepy",vrm:"custom"},{name:"silly",label:"Silly",vrm:"custom"},{name:"shy",label:"Shy",vrm:"custom",posture:"shy"},{name:"cool",label:"Cool",vrm:"custom"},{name:"wink",label:"Wink",vrm:"custom"}],Ro=Ao.map((e)=>e.name),hh={neutral:{preset:"neutral",intensity:0},happy:{preset:"happy",intensity:1},angry:{preset:"angry",intensity:1},sad:{preset:"sad",intensity:1},relaxed:{preset:"relaxed",intensity:1},surprised:{preset:"surprised",intensity:1},laughing:{preset:"happy",intensity:1,plus:"aa"},love:{preset:"happy",intensity:0.8},thinking:{preset:"neutral",intensity:0,plus:"lookUp"},sleepy:{preset:"relaxed",intensity:1},silly:{preset:"happy",intensity:0.7,plus:"oh"},shy:{preset:"relaxed",intensity:0.5,plus:"lookDown"},cool:{preset:"relaxed",intensity:0.4},wink:{preset:"happy",intensity:0.7,plus:"blinkLeft"}},dl=[{name:"rest",vrm:"neutral",open:0,sounds:"silence, m b p"},{name:"aa",vrm:"aa",open:1,sounds:'a as in "father"'},{name:"ih",vrm:"ih",open:0.35,sounds:'i as in "sit"'},{name:"ee",vrm:"ee",open:0.3,sounds:'e as in "see"'},{name:"oh",vrm:"oh",open:0.8,sounds:'o as in "go"'},{name:"ou",vrm:"ou",open:0.85,sounds:'u as in "you", w'}],Rr=dl.map((e)=>e.name);var Vg=[{name:"wiggle",kind:"procedural",does:"a quick side-to-side shimmy of the whole body"},{name:"tilt",kind:"procedural",does:"the head and body lean to one side and back, curious"},{name:"nod",kind:"procedural",does:'a small forward dip and back up, "yes"'},{name:"bounce",kind:"procedural",does:"a springy hop in place without leaving the ground"},{name:"sway",kind:"procedural",does:"a slow rock from side to side, relaxed"},{name:"twirl",kind:"procedural",does:"one full turn on the spot"},{name:"hop",kind:"clip",does:"a real jump: crouch, leave the ground, land",fallback:"bounce"},{name:"cheer",kind:"clip",does:"arms up in victory",fallback:"bounce"},{name:"peek",kind:"clip",does:"bend forward to look at something low",fallback:"tilt"}],qs=Vg.map((e)=>e.name);var Gg=[{name:"rest",does:"upright and loose"},{name:"attend",does:'head a little forward and tilted, facing the person: "I am listening"'},{name:"think",does:"head up and turned aside; a hand to the chin if the body can"},{name:"talk",does:"facing the person, small head movements with the speech"},{name:"shy",does:"head down and turned away, shoulders in"},{name:"oops",does:"a small shrink: shoulders up, head back a little"}],Cr=Gg.map((e)=>e.name),Wg=[{name:"idle",does:"nothing under way"},{name:"opening",does:"the microphone is being opened"},{name:"listening",does:"waiting for the person to speak"},{name:"hearing",does:"a voice is heard right now, while listening"},{name:"understanding",does:"what was said is being transcribed and sent"},{name:"thinking",does:"the agent has the question and is working on an answer"},{name:"speaking",does:"the answer is being said aloud"},{name:"error",does:"something went wrong (not heard, failed, timed out)"}],Pr=Wg.map((e)=>e.name);var dh=(e)=>typeof e==="string"&&Ro.includes(e),fh=(e)=>typeof e==="string"&&Rr.includes(e),ph=(e)=>typeof e==="string"&&qs.includes(e),mh=(e)=>typeof e==="string"&&Pr.includes(e),gh=(e)=>typeof e==="string"&&Cr.includes(e),_h=(e)=>e==="user"||e==="away"||typeof e==="object"&&e!==null&&typeof e.x==="number"&&typeof e.y==="number"&&Number.isFinite(e.x)&&Number.isFinite(e.y);var Lr=Object.freeze({v:wo,phase:"idle",feeling:null,intensity:null,viseme:"rest",weight:0,open:0,heard:0,gaze:null,blink:"auto",posture:null,emote:null,visible:!0,paused:!1}),Xg=(e)=>e<0?0:e>1?1:e,fl=(e)=>typeof e==="number"&&Number.isFinite(e)?Xg(e):void 0;function xh(e){let t=[],n={};if(typeof e!=="object"||e===null||Array.isArray(e))return{update:n,problems:["an update is a JSON object"]};let i=e,s=(r)=>t.push(`${r}: ${JSON.stringify(i[r])} is not allowed`);for(let r of Object.keys(i)){let o=i[r];switch(r){case"v":if(typeof o==="number"&&Number.isInteger(o))n.v=o;else s(r);break;case"phase":if(mh(o))n.phase=o;else s(r);break;case"feeling":if(o===null||dh(o))n.feeling=o;else s(r);break;case"intensity":if(o===null)n.intensity=null;else{let a=fl(o);if(a===void 0)s(r);else n.intensity=a}break;case"viseme":if(fh(o))n.viseme=o;else s(r);break;case"weight":case"open":case"heard":{let a=fl(o);if(a===void 0)s(r);else n[r]=a;break}case"gaze":if(o===null)n.gaze=null;else if(_h(o))n.gaze=typeof o==="string"?o:{x:Math.max(-1,Math.min(1,o.x)),y:Math.max(-1,Math.min(1,o.y))};else s(r);break;case"blink":if(o==="auto")n.blink="auto";else{let a=fl(o);if(a===void 0)s(r);else n.blink=a}break;case"posture":if(o===null||gh(o))n.posture=o;else s(r);break;case"emote":{let a=o;if(a===null)n.emote=null;else if(typeof a==="object"&&ph(a.name)&&typeof a.seq==="number"&&Number.isFinite(a.seq))n.emote={name:a.name,seq:a.seq};else s(r);break}case"visible":case"paused":if(typeof o==="boolean")n[r]=o;else s(r);break;default:t.push(`${r}: not a buddy field`)}}if(n.v!==void 0&&n.v>wo)t.push(`v ${n.v} is newer than this package (${wo}): unknown fields were dropped`);return{update:n,problems:t}}function Co(e,t){let n={...e};for(let i of Object.keys(t)){let s=t[i];if(s!==void 0)n[i]=s}return n}var Ir={type:"number",minimum:0,maximum:1},qg={oneOf:[{enum:["user","away"]},{type:"object",required:["x","y"],additionalProperties:!1,properties:{x:{type:"number",minimum:-1,maximum:1},y:{type:"number",minimum:-1,maximum:1}}}]},UT={$schema:"https://json-schema.org/draft/2020-12/schema",$id:"buddy-update.schema.json",title:"Buddy update",description:"One update to a buddy. Every field optional; a field left out keeps its last value; null returns to the phase default.",type:"object",additionalProperties:!1,properties:{v:{type:"integer",minimum:1},phase:{enum:[...Pr]},feeling:{enum:[...Ro,null]},intensity:{oneOf:[Ir,{type:"null"}]},viseme:{enum:[...Rr]},weight:Ir,open:Ir,heard:Ir,gaze:{oneOf:[qg,{type:"null"}]},blink:{oneOf:[{const:"auto"},Ir]},posture:{enum:[...Cr,null]},emote:{oneOf:[{type:"null"},{type:"object",required:["name","seq"],additionalProperties:!1,properties:{name:{enum:[...qs]},seq:{type:"number"}}}]},visible:{type:"boolean"},paused:{type:"boolean"}}},DT={$schema:"https://json-schema.org/draft/2020-12/schema",$id:"buddy-manifest.schema.json",title:"Buddy manifest",description:"Which buddy a page shows. avatar null = no buddy (the page keeps its own look).",type:"object",required:["standard","avatar"],properties:{standard:{type:"integer",minimum:1},name:{type:"string"},license:{type:"string"},author:{type:"string"},avatar:{oneOf:[{type:"null"},{type:"object",required:["format","url"],properties:{format:{const:"vrm"},url:{type:"string",minLength:1},feelings:{type:"array",items:{enum:[...Ro]}},moves:{type:"object",propertyNames:{enum:["idle","walk","pose","sit",...qs]},additionalProperties:{type:"string"}}}}]}}};function yh(e){if(!(e>0.12))return 0;return Math.min(1,Math.sqrt((e-0.12)/0.88))}function vh(e,t){let n=Math.floor(t*1000/e.windowMs);return n>=0&&n<e.envelope.length?e.envelope[n]:0}function Mh(e,t){return t*1000>=e.windowMs*e.envelope.length}function Sh(e){let t=e/1000;return Math.max(0,Math.sin(t*25)*0.5+Math.sin(t*7.3)*0.25+0.15)}function Eh(e,t,n){let i=e+(t-e)*(1-Math.exp(-Math.max(0,n)/25));return i<0.002?0:i}var bh=(e)=>Math.round(e*1000)/1000;function Th(e={}){let t=e.now??(typeof performance<"u"?()=>performance.now():()=>Date.now()),n=e.fadeMs??250,i=e.holdMs===void 0?2500:e.holdMs,s=e.fakeMouth??!0,r={...Lr},o={...Lr},a=null,l=null,c=!1,u=0,h=0,d=-1/0,f=0,p=null,_=0,m=new Set,g=(v)=>{o=Co(o,v)};function M(v){if(!a)return{feeling:o.feeling,intensity:o.intensity};let S=v-a.start,x;if(a.out!==null){if(x=Math.max(0,1-(v-a.out)/n)*Math.min(1,(a.out-a.start)/n),x<=0)return a=null,{feeling:null,intensity:null}}else if(x=Math.min(1,S/n),a.holdMs!==null&&S>=n+a.holdMs)a.out=v;return{feeling:a.name,intensity:bh(a.peak*x)}}function b(v){if(l){let S=l.clock?l.clock():(v-l.start)/1000;if(!l.clock&&Mh(l.e,S))l=null;else return vh(l.e,S)}if(v-d<250)return h;if(s&&o.phase==="speaking"&&!c)return Sh(v-u);return 0}let y={get state(){return r},subscribe(v){return m.add(v),()=>{m.delete(v)}},phase(v){if(v!==o.phase){if(l=null,v==="speaking")c=!1,u=t()}g({phase:v})},feel(v,S={}){if(v==="neutral"){y.clearFeeling();return}a={name:v,peak:Math.max(0,Math.min(1,S.intensity??1)),start:t(),holdMs:S.holdMs===void 0?i:S.holdMs,out:null}},clearFeeling(){if(a&&a.out===null)a.out=t();g({feeling:null,intensity:null})},envelope(v,S){if(!(v.windowMs>0)||!v.envelope.length)return;l={e:v,start:t(),clock:S??null},c=!0},loudness(v){d=t(),h=Math.max(0,Math.min(1,v))},viseme(v,S=1){g({viseme:v,weight:Math.max(0,Math.min(1,S))})},heard(v){g({heard:Math.max(0,Math.min(1,v))})},gaze(v){g({gaze:v})},posture(v){g({posture:v})},blink(v){g({blink:v})},emote(v){g({emote:{name:v,seq:++_}})},visible(v){g({visible:v})},paused(v){g({paused:v})},tick(){let v=t(),S=p===null?1/0:v-p;p=v,f=Eh(f,yh(b(v)),S);let x=M(v),E={...o,feeling:x.feeling,intensity:x.intensity,open:bh(f)},R={};for(let U of Object.keys(E))if(JSON.stringify(E[U])!==JSON.stringify(r[U]))R[U]=E[U];if(r=E,!Object.keys(R).length)return null;for(let U of[...m])try{U(R)}catch{}return R}};return y}function Yg([e,t,n]){let i=Math.cbrt(0.4122214708*e+0.5363325363*t+0.0514459929*n),s=Math.cbrt(0.2119034982*e+0.6806995451*t+0.1073969566*n),r=Math.cbrt(0.0883024619*e+0.2817188376*t+0.6299787005*n),o=0.2104542553*i+0.793617785*s-0.0040720468*r,a=1.9779984951*i-2.428592205*s+0.4505937099*r,l=0.0259040371*i+0.7827717662*s-0.808675766*r,c=Math.atan2(l,a)*180/Math.PI;return{l:o,c:Math.hypot(a,l),h:c<0?c+360:c}}function pl({l:e,c:t,h:n}){let i=t*Math.cos(n*Math.PI/180),s=t*Math.sin(n*Math.PI/180),r=(e+0.3963377774*i+0.2158037573*s)**3,o=(e-0.1055613458*i-0.0638541728*s)**3,a=(e-0.0894841775*i-1.291485548*s)**3;return[4.0767416621*r-3.3077115913*o+0.2309699292*a,-1.2684380046*r+2.6097574011*o-0.3413193965*a,-0.0041960863*r-0.7034186147*o+1.707614701*a]}var wh=(e)=>e.every((t)=>t>=-0.0001&&t<=1.0001),Ah=(e)=>Math.min(1,Math.max(0,e));function Zg(e){let t=pl(e);if(!wh(t)){let n=0,i=e.c;for(let s=0;s<24;s++){let r=(n+i)/2;if(wh(pl({...e,c:r})))n=r;else i=r}t=pl({...e,c:n})}return t.map(Ah)}function Po(e,t){let n=Yg(e);if(n.c<0.06||t%360===0)return e;return Zg({...n,h:((n.h+t)%360+360)%360})}var $g=(e)=>e<=0.04045?e/12.92:((e+0.055)/1.055)**2.4,jg=(e)=>e<=0.0031308?e*12.92:1.055*e**0.4166666666666667-0.055;function Kg(e){let t=e.trim().replace(/^#/,"");if(t.length===3)t=t.replace(/./g,(n)=>n+n);if(!/^[0-9a-f]{6}$/i.test(t))throw Error(`not a colour: ${e}`);return[0,2,4].map((n)=>$g(parseInt(t.slice(n,n+2),16)/255))}function Jg(e){return`#${e.map((t)=>Math.round(jg(Ah(t))*255).toString(16).padStart(2,"0")).join("")}`}var ml=(e,t)=>Jg(Po(Kg(e),t));function Rh(e){if(e.disposed||e.hidden||e.offscreen||e.paused)return{run:!1};if(!e.calm)return{run:!0,every:1};if(e.idleMs>=20000){if(e.inCall)return{run:!0,every:6};if(!e.blinking)return{run:!1}}return{run:!0,every:5}}var Qg={body:["hips","spine","chest","neck","head"],frontLeft:["leftShoulder","leftUpperArm","leftLowerArm","leftHand"],frontRight:["rightShoulder","rightUpperArm","rightLowerArm","rightHand"],hindLeft:["leftUpperLeg","leftLowerLeg","leftFoot"],hindRight:["rightUpperLeg","rightLowerLeg","rightFoot"]},GT=Object.values(Qg).flat();function Ch(e){return e.extensions?.VRMC_vrm?.extras?.buddyProfile==="quadruped"}function Ph(e){let t=new DataView(e.buffer,e.byteOffset,e.byteLength);if(t.getUint32(0,!0)!==1179937895)throw Error("not a GLB file");let n=t.getUint32(12,!0);if(t.getUint32(16,!0)!==1313821514)throw Error("first GLB chunk is not JSON");return JSON.parse(new TextDecoder().decode(e.subarray(20,20+n)))}var e0=[{side:"left",end:"hind",at:0},{side:"left",end:"front",at:0.25},{side:"right",end:"hind",at:0.5},{side:"right",end:"front",at:0.75}];var t0=(e)=>e-Math.floor(e),n0=(e)=>e*e*(3-2*e);function kn(e,t=0,n=0){let i=Math.cos(e/2),s=Math.sin(e/2),r=Math.cos(t/2),o=Math.sin(t/2),a=Math.cos(n/2),l=Math.sin(n/2);return[s*r*a+i*o*l,i*o*a-s*r*l,i*r*l+s*o*a,i*r*a-s*o*l]}function Ih(e,t={}){let n=Math.max(0,Math.min(1,t.amount??1)),i=t.rate??1.6,s=(t.swing??0.38)*n,r=e*i,o={},a=0;for(let c of e0){let u=t0(r-c.at),h,d=0;if(u<0.6)h=-s+2*s*u/0.6;else{let f=(u-0.6)/0.4;h=s-2*s*n0(f),d=Math.sin(Math.PI*f)*n}if(a+=Math.max(0,Math.cos(h))/4,c.end==="front")o[`${c.side}Shoulder`]=kn(h*0.25),o[`${c.side}UpperArm`]=kn(h*0.75-d*0.35),o[`${c.side}LowerArm`]=kn(d*1.3),o[`${c.side}Hand`]=kn(d*0.8);else o[`${c.side}UpperLeg`]=kn(h-d*0.25),o[`${c.side}LowerLeg`]=kn(d*1.25),o[`${c.side}Foot`]=kn(-d*0.6)}let l=r*Math.PI*2;return o.hips=kn(0,Math.sin(l)*0.05*n,Math.sin(l)*0.04*n),o.spine=kn(0,-Math.sin(l)*0.06*n,0),o.chest=kn(Math.sin(l*2)*0.02*n,-Math.sin(l)*0.04*n,-Math.sin(l)*0.03*n),o.neck=kn(-Math.sin(l*2)*0.03*n,Math.sin(l)*0.05*n,0),o.head=kn(Math.sin(l*2+0.6)*0.03*n,Math.sin(l)*0.04*n,0),{rotations:o,hipsLift:(a-1)*1+Math.sin(l*2)*0.01*n}}var Kn="187",$i={LEFT:0,MIDDLE:1,RIGHT:2,ROTATE:0,DOLLY:1,PAN:2},ji={ROTATE:0,PAN:1,DOLLY_PAN:2,DOLLY_ROTATE:3},vd=0,Vl=1,Md=2;var Xr=1,Sd=2,ur=3,Ki=0,pn=1,Kt=2,Ts=0,qr=1,Gl=2,Wl=3,Xl=4,Ed=5;var hr=100,bd=101,Td=102,wd=103,Ad=104,Rd=200,Cd=201,Pd=202,Id=203,Ld=204,Nd=205,Ud=206,Dd=207,Od=208,Fd=209,Bd=210,kd=211,Hd=212,zd=213,Vd=214,Gd=0,Wd=1,Xd=2,ql=3,qd=4,Yd=5,Zd=6,$d=7,jd=0,Kd=1,Jd=2,li=0,Yl=1,Zl=2,$l=3,jl=4,Kl=5,Jl=6,Ql=7;var Yr=301,dr=302,sa=303,ra=304,Ji=1000,Qi=1001,fr=1002,Cn=1003,pr=1004;var Ri=1005;var rn=1006,es=1007;var Pn=1008;var Jn=1009,Qd=1010,ef=1011,Zr=1012,ec=1013,ts=1014,Ci=1015,ci=1016,tc=1017,nc=1018,ws=1020,tf=35902,nf=35899,sf=1021,rf=1022,Qn=1023,mr=1026,ns=1027,of=1028,ic=1029,As=1030,sc=1031;var rc=1033,oa=33776,aa=33777,la=33778,ca=33779,oc=35840,ac=35841,lc=35842,cc=35843,uc=36196,hc=37492,dc=37496,fc=37488,pc=37489,ua=37490,mc=37491,gc=37808,_c=37809,xc=37810,yc=37811,vc=37812,Mc=37813,Sc=37814,Ec=37815,bc=37816,Tc=37817,wc=37818,Ac=37819,Rc=37820,Cc=37821,Pc=36492,Ic=36494,Lc=36495,Nc=36283,Uc=36284,ha=36285,Dc=36286;var $r=2300,gr=2301;var Oc=0,jr=1,_r=2;var Kr=0,af=1,Pi="",In="srgb",Ln="srgb-linear",Fc="linear",Ut="srgb";var lf=512,cf=513,uf=514,Bc=515,hf=516,df=517,kc=518,Hc=519;var zc=35048;var Vc="300 es",Gc=2000;function i0(e){for(let t=e.length-1;t>=0;--t)if(e[t]>=65535)return!0;return!1}function s0(e){return ArrayBuffer.isView(e)&&!(e instanceof DataView)}function lr(e){return document.createElementNS("http://www.w3.org/1999/xhtml",e)}function ff(){let e=lr("canvas");return e.style.display="block",e}var Lh={},cr=null;function Wr(...e){let t="THREE."+e.shift();if(cr)cr("log",t,...e);else console.log(t,...e)}function pf(e){let t=e[0];if(typeof t==="string"&&t.startsWith("TSL:")){let n=e[1];if(n&&n.isStackTrace)e[0]+=" "+n.getLocation();else e[1]='Stack trace not available. Enable "THREE.Node.captureStackTrace" to capture stack traces.'}return e}function Be(...e){e=pf(e);let t="THREE."+e.shift();if(cr)cr("warn",t,...e);else{let n=e[0];if(n&&n.isStackTrace)console.warn(n.getError(t));else console.warn(t,...e)}}function Ze(...e){e=pf(e);let t="THREE."+e.shift();if(cr)cr("error",t,...e);else{let n=e[0];if(n&&n.isStackTrace)console.error(n.getError(t));else console.error(t,...e)}}function Ss(...e){let t=e.join(" ");if(t in Lh)return;Lh[t]=!0,Be(...e)}function mf(e,t,n){return new Promise(function(i,s){function r(){switch(e.clientWaitSync(t,e.SYNC_FLUSH_COMMANDS_BIT,0)){case e.WAIT_FAILED:s();break;case e.TIMEOUT_EXPIRED:setTimeout(r,n);break;default:i()}}setTimeout(r,n)})}var gf={[0]:0,[2]:6,[4]:4,[3]:5,[1]:1,[6]:2,[7]:7,[5]:3};class ui{addEventListener(e,t){if(this._listeners===void 0)this._listeners={};let n=this._listeners;if(n[e]===void 0)n[e]=[];if(n[e].indexOf(t)===-1)n[e].push(t)}hasEventListener(e,t){let n=this._listeners;if(n===void 0)return!1;return n[e]!==void 0&&n[e].indexOf(t)!==-1}removeEventListener(e,t){let n=this._listeners;if(n===void 0)return;let i=n[e];if(i!==void 0){let s=i.indexOf(t);if(s!==-1)i.splice(s,1)}}dispatchEvent(e){let t=this._listeners;if(t===void 0)return;let n=t[e.type];if(n!==void 0){e.target=this;let i=n.slice(0);for(let s=0,r=i.length;s<r;s++)i[s].call(this,e);e.target=null}}}var hn=["00","01","02","03","04","05","06","07","08","09","0a","0b","0c","0d","0e","0f","10","11","12","13","14","15","16","17","18","19","1a","1b","1c","1d","1e","1f","20","21","22","23","24","25","26","27","28","29","2a","2b","2c","2d","2e","2f","30","31","32","33","34","35","36","37","38","39","3a","3b","3c","3d","3e","3f","40","41","42","43","44","45","46","47","48","49","4a","4b","4c","4d","4e","4f","50","51","52","53","54","55","56","57","58","59","5a","5b","5c","5d","5e","5f","60","61","62","63","64","65","66","67","68","69","6a","6b","6c","6d","6e","6f","70","71","72","73","74","75","76","77","78","79","7a","7b","7c","7d","7e","7f","80","81","82","83","84","85","86","87","88","89","8a","8b","8c","8d","8e","8f","90","91","92","93","94","95","96","97","98","99","9a","9b","9c","9d","9e","9f","a0","a1","a2","a3","a4","a5","a6","a7","a8","a9","aa","ab","ac","ad","ae","af","b0","b1","b2","b3","b4","b5","b6","b7","b8","b9","ba","bb","bc","bd","be","bf","c0","c1","c2","c3","c4","c5","c6","c7","c8","c9","ca","cb","cc","cd","ce","cf","d0","d1","d2","d3","d4","d5","d6","d7","d8","d9","da","db","dc","dd","de","df","e0","e1","e2","e3","e4","e5","e6","e7","e8","e9","ea","eb","ec","ed","ee","ef","f0","f1","f2","f3","f4","f5","f6","f7","f8","f9","fa","fb","fc","fd","fe","ff"],Nh=1234567,Vr=Math.PI/180,Es=180/Math.PI;function hi(){let e=Math.random()*4294967295|0,t=Math.random()*4294967295|0,n=Math.random()*4294967295|0,i=Math.random()*4294967295|0;return(hn[e&255]+hn[e>>8&255]+hn[e>>16&255]+hn[e>>24&255]+"-"+hn[t&255]+hn[t>>8&255]+"-"+hn[t>>16&15|64]+hn[t>>24&255]+"-"+hn[n&63|128]+hn[n>>8&255]+"-"+hn[n>>16&255]+hn[n>>24&255]+hn[i&255]+hn[i>>8&255]+hn[i>>16&255]+hn[i>>24&255]).toLowerCase()}function rt(e,t,n){return Math.max(t,Math.min(n,e))}function Wc(e,t){return(e%t+t)%t}function r0(e,t,n,i,s){return i+(e-t)*(s-i)/(n-t)}function o0(e,t,n){if(e!==t)return(n-e)/(t-e);else return 0}function Gr(e,t,n){return(1-n)*e+n*t}function a0(e,t,n,i){return Gr(e,t,1-Math.exp(-n*i))}function l0(e,t=1){return t-Math.abs(Wc(e,t*2)-t)}function c0(e,t,n){if(e<=t)return 0;if(e>=n)return 1;return e=(e-t)/(n-t),e*e*(3-2*e)}function u0(e,t,n){if(e<=t)return 0;if(e>=n)return 1;return e=(e-t)/(n-t),e*e*e*(e*(e*6-15)+10)}function h0(e,t){return e+Math.floor(Math.random()*(t-e+1))}function d0(e,t){return e+Math.random()*(t-e)}function f0(e){return e*(0.5-Math.random())}function p0(e){if(e!==void 0)Nh=e;let t=Nh+=1831565813;return t=Math.imul(t^t>>>15,t|1),t^=t+Math.imul(t^t>>>7,t|61),((t^t>>>14)>>>0)/4294967296}function m0(e){return e*Vr}function g0(e){return e*Es}function _0(e){return e>0&&Number.isInteger(e)&&2**Math.round(Math.log2(e))===e}function x0(e){return Math.pow(2,Math.ceil(Math.log(e)/Math.LN2))}function Xc(e){return Math.pow(2,Math.floor(Math.log(e)/Math.LN2))}function y0(e,t,n,i,s){let{cos:r,sin:o}=Math,a=r(n/2),l=o(n/2),c=r((t+i)/2),u=o((t+i)/2),h=r((t-i)/2),d=o((t-i)/2),f=r((i-t)/2),p=o((i-t)/2);switch(s){case"XYX":e.set(a*u,l*h,l*d,a*c);break;case"YZY":e.set(l*d,a*u,l*h,a*c);break;case"ZXZ":e.set(l*h,l*d,a*u,a*c);break;case"XZX":e.set(a*u,l*p,l*f,a*c);break;case"YXY":e.set(l*f,a*u,l*p,a*c);break;case"ZYZ":e.set(l*p,l*f,a*u,a*c);break;default:Be("MathUtils: .setQuaternionFromProperEuler() encountered an unknown order: "+s)}}function da(e){switch(e.constructor){case Uint32Array:return 4294967295;case Uint16Array:return 65535;case Uint8Array:case Uint8ClampedArray:return 255;case Int32Array:return 2147483647;case Int16Array:return 32767;case Int8Array:return 127;default:return}}function qc(e,t){if(t.constructor===Float32Array)return e;let n=da(t);if(n===void 0)throw Error("THREE.MathUtils: Invalid component type.");return Math.max(e/n,-1)}function Yc(e,t){if(t.constructor===Float32Array)return e;let n=da(t);if(n===void 0)throw Error("THREE.MathUtils: Invalid component type.");return Math.round(e*n)}var Ve={DEG2RAD:Vr,RAD2DEG:Es,generateUUID:hi,clamp:rt,euclideanModulo:Wc,mapLinear:r0,inverseLerp:o0,lerp:Gr,damp:a0,pingpong:l0,smoothstep:c0,smootherstep:u0,randInt:h0,randFloat:d0,randFloatSpread:f0,seededRandom:p0,degToRad:m0,radToDeg:g0,isPowerOfTwo:_0,ceilPowerOfTwo:x0,floorPowerOfTwo:Xc,setQuaternionFromProperEuler:y0,normalize:Yc,denormalize:qc};class De{static{this.prototype.isVector2=!0}constructor(e=0,t=0){this.x=e,this.y=t}get width(){return this.x}set width(e){this.x=e}get height(){return this.y}set height(e){this.y=e}set(e,t){return this.x=e,this.y=t,this}setScalar(e){return this.x=e,this.y=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;default:throw Error("THREE.Vector2: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;default:throw Error("THREE.Vector2: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y)}copy(e){return this.x=e.x,this.y=e.y,this}add(e){return this.x+=e.x,this.y+=e.y,this}addScalar(e){return this.x+=e,this.y+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this}subScalar(e){return this.x-=e,this.y-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this}multiply(e){return this.x*=e.x,this.y*=e.y,this}multiplyScalar(e){return this.x*=e,this.y*=e,this}divide(e){return this.x/=e.x,this.y/=e.y,this}divideScalar(e){return this.multiplyScalar(1/e)}applyMatrix3(e){let t=this.x,n=this.y,i=e.elements;return this.x=i[0]*t+i[3]*n+i[6],this.y=i[1]*t+i[4]*n+i[7],this}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this}clamp(e,t){return this.x=rt(this.x,e.x,t.x),this.y=rt(this.y,e.y,t.y),this}clampScalar(e,t){return this.x=rt(this.x,e,t),this.y=rt(this.y,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(rt(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this}negate(){return this.x=-this.x,this.y=-this.y,this}dot(e){return this.x*e.x+this.y*e.y}cross(e){return this.x*e.y-this.y*e.x}lengthSq(){return this.x*this.x+this.y*this.y}length(){return Math.sqrt(this.x*this.x+this.y*this.y)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)}normalize(){return this.divideScalar(this.length()||1)}angle(){return Math.atan2(-this.y,-this.x)+Math.PI}angleTo(e){let t=Math.sqrt(this.lengthSq()*e.lengthSq());if(t===0)return Math.PI/2;let n=this.dot(e)/t;return Math.acos(rt(n,-1,1))}distanceTo(e){return Math.sqrt(this.distanceToSquared(e))}distanceToSquared(e){let t=this.x-e.x,n=this.y-e.y;return t*t+n*n}manhattanDistanceTo(e){return Math.abs(this.x-e.x)+Math.abs(this.y-e.y)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this}equals(e){return e.x===this.x&&e.y===this.y}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this}rotateAround(e,t){let n=Math.cos(t),i=Math.sin(t),s=this.x-e.x,r=this.y-e.y;return this.x=s*n-r*i+e.x,this.y=s*i+r*n+e.y,this}random(){return this.x=Math.random(),this.y=Math.random(),this}*[Symbol.iterator](){yield this.x,yield this.y}}class ye{constructor(e=0,t=0,n=0,i=1){this.isQuaternion=!0,this._x=e,this._y=t,this._z=n,this._w=i}static slerpFlat(e,t,n,i,s,r,o){let a=n[i+0],l=n[i+1],c=n[i+2],u=n[i+3],h=s[r+0],d=s[r+1],f=s[r+2],p=s[r+3];if(u!==p||a!==h||l!==d||c!==f){let _=a*h+l*d+c*f+u*p;if(_<0)h=-h,d=-d,f=-f,p=-p,_=-_;let m=1-o;if(_<0.9995){let g=Math.acos(_),M=Math.sin(g);m=Math.sin(m*g)/M,o=Math.sin(o*g)/M,a=a*m+h*o,l=l*m+d*o,c=c*m+f*o,u=u*m+p*o}else{a=a*m+h*o,l=l*m+d*o,c=c*m+f*o,u=u*m+p*o;let g=1/Math.sqrt(a*a+l*l+c*c+u*u);a*=g,l*=g,c*=g,u*=g}}e[t]=a,e[t+1]=l,e[t+2]=c,e[t+3]=u}static multiplyQuaternionsFlat(e,t,n,i,s,r){let o=n[i],a=n[i+1],l=n[i+2],c=n[i+3],u=s[r],h=s[r+1],d=s[r+2],f=s[r+3];return e[t]=o*f+c*u+a*d-l*h,e[t+1]=a*f+c*h+l*u-o*d,e[t+2]=l*f+c*d+o*h-a*u,e[t+3]=c*f-o*u-a*h-l*d,e}get x(){return this._x}set x(e){this._x=e,this._onChangeCallback()}get y(){return this._y}set y(e){this._y=e,this._onChangeCallback()}get z(){return this._z}set z(e){this._z=e,this._onChangeCallback()}get w(){return this._w}set w(e){this._w=e,this._onChangeCallback()}set(e,t,n,i){return this._x=e,this._y=t,this._z=n,this._w=i,this._onChangeCallback(),this}clone(){return new this.constructor(this._x,this._y,this._z,this._w)}copy(e){return this._x=e.x,this._y=e.y,this._z=e.z,this._w=e.w,this._onChangeCallback(),this}setFromEuler(e,t=!0){let{_x:n,_y:i,_z:s,_order:r}=e,{cos:o,sin:a}=Math,l=o(n/2),c=o(i/2),u=o(s/2),h=a(n/2),d=a(i/2),f=a(s/2);switch(r){case"XYZ":this._x=h*c*u+l*d*f,this._y=l*d*u-h*c*f,this._z=l*c*f+h*d*u,this._w=l*c*u-h*d*f;break;case"YXZ":this._x=h*c*u+l*d*f,this._y=l*d*u-h*c*f,this._z=l*c*f-h*d*u,this._w=l*c*u+h*d*f;break;case"ZXY":this._x=h*c*u-l*d*f,this._y=l*d*u+h*c*f,this._z=l*c*f+h*d*u,this._w=l*c*u-h*d*f;break;case"ZYX":this._x=h*c*u-l*d*f,this._y=l*d*u+h*c*f,this._z=l*c*f-h*d*u,this._w=l*c*u+h*d*f;break;case"YZX":this._x=h*c*u+l*d*f,this._y=l*d*u+h*c*f,this._z=l*c*f-h*d*u,this._w=l*c*u-h*d*f;break;case"XZY":this._x=h*c*u-l*d*f,this._y=l*d*u-h*c*f,this._z=l*c*f+h*d*u,this._w=l*c*u+h*d*f;break;default:Be("Quaternion: .setFromEuler() encountered an unknown order: "+r)}if(t===!0)this._onChangeCallback();return this}setFromAxisAngle(e,t){let n=t/2,i=Math.sin(n);return this._x=e.x*i,this._y=e.y*i,this._z=e.z*i,this._w=Math.cos(n),this._onChangeCallback(),this}setFromRotationMatrix(e){let t=e.elements,n=t[0],i=t[4],s=t[8],r=t[1],o=t[5],a=t[9],l=t[2],c=t[6],u=t[10],h=n+o+u;if(h>0){let d=0.5/Math.sqrt(h+1);this._w=0.25/d,this._x=(c-a)*d,this._y=(s-l)*d,this._z=(r-i)*d}else if(n>o&&n>u){let d=2*Math.sqrt(1+n-o-u);this._w=(c-a)/d,this._x=0.25*d,this._y=(i+r)/d,this._z=(s+l)/d}else if(o>u){let d=2*Math.sqrt(1+o-n-u);this._w=(s-l)/d,this._x=(i+r)/d,this._y=0.25*d,this._z=(a+c)/d}else{let d=2*Math.sqrt(1+u-n-o);this._w=(r-i)/d,this._x=(s+l)/d,this._y=(a+c)/d,this._z=0.25*d}return this._onChangeCallback(),this}setFromUnitVectors(e,t){let n=e.dot(t)+1;if(n<0.00000001)if(n=0,Math.abs(e.x)>Math.abs(e.z))this._x=-e.y,this._y=e.x,this._z=0,this._w=n;else this._x=0,this._y=-e.z,this._z=e.y,this._w=n;else this._x=e.y*t.z-e.z*t.y,this._y=e.z*t.x-e.x*t.z,this._z=e.x*t.y-e.y*t.x,this._w=n;return this.normalize()}angleTo(e){return 2*Math.acos(Math.abs(rt(this.dot(e),-1,1)))}rotateTowards(e,t){let n=this.angleTo(e);if(n===0)return this;let i=Math.min(1,t/n);return this.slerp(e,i),this}identity(){return this.set(0,0,0,1)}invert(){return this.conjugate()}conjugate(){return this._x*=-1,this._y*=-1,this._z*=-1,this._onChangeCallback(),this}dot(e){return this._x*e._x+this._y*e._y+this._z*e._z+this._w*e._w}lengthSq(){return this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w}length(){return Math.sqrt(this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w)}normalize(){let e=this.length();if(e===0)this._x=0,this._y=0,this._z=0,this._w=1;else e=1/e,this._x=this._x*e,this._y=this._y*e,this._z=this._z*e,this._w=this._w*e;return this._onChangeCallback(),this}multiply(e){return this.multiplyQuaternions(this,e)}premultiply(e){return this.multiplyQuaternions(e,this)}multiplyQuaternions(e,t){let{_x:n,_y:i,_z:s,_w:r}=e,{_x:o,_y:a,_z:l,_w:c}=t;return this._x=n*c+r*o+i*l-s*a,this._y=i*c+r*a+s*o-n*l,this._z=s*c+r*l+n*a-i*o,this._w=r*c-n*o-i*a-s*l,this._onChangeCallback(),this}slerp(e,t){let{_x:n,_y:i,_z:s,_w:r}=e,o=this.dot(e);if(o<0)n=-n,i=-i,s=-s,r=-r,o=-o;let a=1-t;if(o<0.9995){let l=Math.acos(o),c=Math.sin(l);a=Math.sin(a*l)/c,t=Math.sin(t*l)/c,this._x=this._x*a+n*t,this._y=this._y*a+i*t,this._z=this._z*a+s*t,this._w=this._w*a+r*t,this._onChangeCallback()}else this._x=this._x*a+n*t,this._y=this._y*a+i*t,this._z=this._z*a+s*t,this._w=this._w*a+r*t,this.normalize();return this}slerpQuaternions(e,t,n){return this.copy(e).slerp(t,n)}random(){let e=2*Math.PI*Math.random(),t=2*Math.PI*Math.random(),n=Math.random(),i=Math.sqrt(1-n),s=Math.sqrt(n);return this.set(i*Math.sin(e),i*Math.cos(e),s*Math.sin(t),s*Math.cos(t))}equals(e){return e._x===this._x&&e._y===this._y&&e._z===this._z&&e._w===this._w}fromArray(e,t=0){return this._x=e[t],this._y=e[t+1],this._z=e[t+2],this._w=e[t+3],this._onChangeCallback(),this}toArray(e=[],t=0){return e[t]=this._x,e[t+1]=this._y,e[t+2]=this._z,e[t+3]=this._w,e}fromBufferAttribute(e,t){return this._x=e.getX(t),this._y=e.getY(t),this._z=e.getZ(t),this._w=e.getW(t),this._onChangeCallback(),this}toJSON(){return this.toArray()}_onChange(e){return this._onChangeCallback=e,this}_onChangeCallback(){}*[Symbol.iterator](){yield this._x,yield this._y,yield this._z,yield this._w}}class A{static{this.prototype.isVector3=!0}constructor(e=0,t=0,n=0){this.x=e,this.y=t,this.z=n}set(e,t,n){if(n===void 0)n=this.z;return this.x=e,this.y=t,this.z=n,this}setScalar(e){return this.x=e,this.y=e,this.z=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setZ(e){return this.z=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;case 2:this.z=t;break;default:throw Error("THREE.Vector3: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;case 2:return this.z;default:throw Error("THREE.Vector3: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y,this.z)}copy(e){return this.x=e.x,this.y=e.y,this.z=e.z,this}add(e){return this.x+=e.x,this.y+=e.y,this.z+=e.z,this}addScalar(e){return this.x+=e,this.y+=e,this.z+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this.z=e.z+t.z,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this.z+=e.z*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this.z-=e.z,this}subScalar(e){return this.x-=e,this.y-=e,this.z-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this.z=e.z-t.z,this}multiply(e){return this.x*=e.x,this.y*=e.y,this.z*=e.z,this}multiplyScalar(e){return this.x*=e,this.y*=e,this.z*=e,this}multiplyVectors(e,t){return this.x=e.x*t.x,this.y=e.y*t.y,this.z=e.z*t.z,this}applyEuler(e){return this.applyQuaternion(Uh.setFromEuler(e))}applyAxisAngle(e,t){return this.applyQuaternion(Uh.setFromAxisAngle(e,t))}applyMatrix3(e){let t=this.x,n=this.y,i=this.z,s=e.elements;return this.x=s[0]*t+s[3]*n+s[6]*i,this.y=s[1]*t+s[4]*n+s[7]*i,this.z=s[2]*t+s[5]*n+s[8]*i,this}applyNormalMatrix(e){return this.applyMatrix3(e).normalize()}applyMatrix4(e){let t=this.x,n=this.y,i=this.z,s=e.elements,r=1/(s[3]*t+s[7]*n+s[11]*i+s[15]);return this.x=(s[0]*t+s[4]*n+s[8]*i+s[12])*r,this.y=(s[1]*t+s[5]*n+s[9]*i+s[13])*r,this.z=(s[2]*t+s[6]*n+s[10]*i+s[14])*r,this}applyQuaternion(e){let t=this.x,n=this.y,i=this.z,{x:s,y:r,z:o,w:a}=e,l=2*(r*i-o*n),c=2*(o*t-s*i),u=2*(s*n-r*t);return this.x=t+a*l+r*u-o*c,this.y=n+a*c+o*l-s*u,this.z=i+a*u+s*c-r*l,this}project(e){return this.applyMatrix4(e.matrixWorldInverse).applyMatrix4(e.projectionMatrix)}unproject(e){return this.applyMatrix4(e.projectionMatrixInverse).applyMatrix4(e.matrixWorld)}transformDirection(e){let t=this.x,n=this.y,i=this.z,s=e.elements;return this.x=s[0]*t+s[4]*n+s[8]*i,this.y=s[1]*t+s[5]*n+s[9]*i,this.z=s[2]*t+s[6]*n+s[10]*i,this.normalize()}divide(e){return this.x/=e.x,this.y/=e.y,this.z/=e.z,this}divideScalar(e){return this.multiplyScalar(1/e)}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this.z=Math.min(this.z,e.z),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this.z=Math.max(this.z,e.z),this}clamp(e,t){return this.x=rt(this.x,e.x,t.x),this.y=rt(this.y,e.y,t.y),this.z=rt(this.z,e.z,t.z),this}clampScalar(e,t){return this.x=rt(this.x,e,t),this.y=rt(this.y,e,t),this.z=rt(this.z,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(rt(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this.z=Math.floor(this.z),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this.z=Math.ceil(this.z),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this.z=Math.round(this.z),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this.z=Math.trunc(this.z),this}negate(){return this.x=-this.x,this.y=-this.y,this.z=-this.z,this}dot(e){return this.x*e.x+this.y*e.y+this.z*e.z}lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z}length(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z)}normalize(){return this.divideScalar(this.length()||1)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this.z+=(e.z-this.z)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this.z=e.z+(t.z-e.z)*n,this}cross(e){return this.crossVectors(this,e)}crossVectors(e,t){let{x:n,y:i,z:s}=e,{x:r,y:o,z:a}=t;return this.x=i*a-s*o,this.y=s*r-n*a,this.z=n*o-i*r,this}projectOnVector(e){let t=e.lengthSq();if(t===0)return this.set(0,0,0);let n=e.dot(this)/t;return this.copy(e).multiplyScalar(n)}projectOnPlane(e){return gl.copy(this).projectOnVector(e),this.sub(gl)}reflect(e){return this.sub(gl.copy(e).multiplyScalar(2*this.dot(e)))}angleTo(e){let t=Math.sqrt(this.lengthSq()*e.lengthSq());if(t===0)return Math.PI/2;let n=this.dot(e)/t;return Math.acos(rt(n,-1,1))}distanceTo(e){return Math.sqrt(this.distanceToSquared(e))}distanceToSquared(e){let t=this.x-e.x,n=this.y-e.y,i=this.z-e.z;return t*t+n*n+i*i}manhattanDistanceTo(e){return Math.abs(this.x-e.x)+Math.abs(this.y-e.y)+Math.abs(this.z-e.z)}setFromSpherical(e){return this.setFromSphericalCoords(e.radius,e.phi,e.theta)}setFromSphericalCoords(e,t,n){let i=Math.sin(t)*e;return this.x=i*Math.sin(n),this.y=Math.cos(t)*e,this.z=i*Math.cos(n),this}setFromCylindrical(e){return this.setFromCylindricalCoords(e.radius,e.theta,e.y)}setFromCylindricalCoords(e,t,n){return this.x=e*Math.sin(t),this.y=n,this.z=e*Math.cos(t),this}setFromMatrixPosition(e){let t=e.elements;return this.x=t[12],this.y=t[13],this.z=t[14],this}setFromMatrixScale(e){let t=this.setFromMatrixColumn(e,0).length(),n=this.setFromMatrixColumn(e,1).length(),i=this.setFromMatrixColumn(e,2).length();return this.x=t,this.y=n,this.z=i,this}setFromMatrixColumn(e,t){return this.fromArray(e.elements,t*4)}setFromMatrix3Column(e,t){return this.fromArray(e.elements,t*3)}setFromEuler(e){return this.x=e._x,this.y=e._y,this.z=e._z,this}setFromColor(e){return this.x=e.r,this.y=e.g,this.z=e.b,this}equals(e){return e.x===this.x&&e.y===this.y&&e.z===this.z}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this.z=e[t+2],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e[t+2]=this.z,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this.z=e.getZ(t),this}random(){return this.x=Math.random(),this.y=Math.random(),this.z=Math.random(),this}randomDirection(){let e=Math.random()*Math.PI*2,t=Math.random()*2-1,n=Math.sqrt(1-t*t);return this.x=n*Math.cos(e),this.y=t,this.z=n*Math.sin(e),this}*[Symbol.iterator](){yield this.x,yield this.y,yield this.z}}var gl=new A,Uh=new ye;class He{static{this.prototype.isMatrix3=!0}constructor(e,t,n,i,s,r,o,a,l){if(this.elements=[1,0,0,0,1,0,0,0,1],e!==void 0)this.set(e,t,n,i,s,r,o,a,l)}set(e,t,n,i,s,r,o,a,l){let c=this.elements;return c[0]=e,c[1]=i,c[2]=o,c[3]=t,c[4]=s,c[5]=a,c[6]=n,c[7]=r,c[8]=l,this}identity(){return this.set(1,0,0,0,1,0,0,0,1),this}copy(e){let t=this.elements,n=e.elements;return t[0]=n[0],t[1]=n[1],t[2]=n[2],t[3]=n[3],t[4]=n[4],t[5]=n[5],t[6]=n[6],t[7]=n[7],t[8]=n[8],this}extractBasis(e,t,n){return e.setFromMatrix3Column(this,0),t.setFromMatrix3Column(this,1),n.setFromMatrix3Column(this,2),this}setFromMatrix4(e){let t=e.elements;return this.set(t[0],t[4],t[8],t[1],t[5],t[9],t[2],t[6],t[10]),this}multiply(e){return this.multiplyMatrices(this,e)}premultiply(e){return this.multiplyMatrices(e,this)}multiplyMatrices(e,t){let n=e.elements,i=t.elements,s=this.elements,r=n[0],o=n[3],a=n[6],l=n[1],c=n[4],u=n[7],h=n[2],d=n[5],f=n[8],p=i[0],_=i[3],m=i[6],g=i[1],M=i[4],b=i[7],y=i[2],v=i[5],S=i[8];return s[0]=r*p+o*g+a*y,s[3]=r*_+o*M+a*v,s[6]=r*m+o*b+a*S,s[1]=l*p+c*g+u*y,s[4]=l*_+c*M+u*v,s[7]=l*m+c*b+u*S,s[2]=h*p+d*g+f*y,s[5]=h*_+d*M+f*v,s[8]=h*m+d*b+f*S,this}multiplyScalar(e){let t=this.elements;return t[0]*=e,t[3]*=e,t[6]*=e,t[1]*=e,t[4]*=e,t[7]*=e,t[2]*=e,t[5]*=e,t[8]*=e,this}determinant(){let e=this.elements,t=e[0],n=e[1],i=e[2],s=e[3],r=e[4],o=e[5],a=e[6],l=e[7],c=e[8];return t*r*c-t*o*l-n*s*c+n*o*a+i*s*l-i*r*a}invert(){let e=this.elements,t=e[0],n=e[1],i=e[2],s=e[3],r=e[4],o=e[5],a=e[6],l=e[7],c=e[8],u=c*r-o*l,h=o*a-c*s,d=l*s-r*a,f=t*u+n*h+i*d;if(f===0)return this.set(0,0,0,0,0,0,0,0,0);let p=1/f;return e[0]=u*p,e[1]=(i*l-c*n)*p,e[2]=(o*n-i*r)*p,e[3]=h*p,e[4]=(c*t-i*a)*p,e[5]=(i*s-o*t)*p,e[6]=d*p,e[7]=(n*a-l*t)*p,e[8]=(r*t-n*s)*p,this}transpose(){let e,t=this.elements;return e=t[1],t[1]=t[3],t[3]=e,e=t[2],t[2]=t[6],t[6]=e,e=t[5],t[5]=t[7],t[7]=e,this}getNormalMatrix(e){return this.setFromMatrix4(e).invert().transpose()}transposeIntoArray(e){let t=this.elements;return e[0]=t[0],e[1]=t[3],e[2]=t[6],e[3]=t[1],e[4]=t[4],e[5]=t[7],e[6]=t[2],e[7]=t[5],e[8]=t[8],this}setUvTransform(e,t,n,i,s,r,o){let a=Math.cos(s),l=Math.sin(s);return this.set(n*a,n*l,-n*(a*r+l*o)+r+e,-i*l,i*a,-i*(-l*r+a*o)+o+t,0,0,1),this}scale(e,t){return Ss("Matrix3: .scale() is deprecated. Use .makeScale() instead."),this.premultiply(_l.makeScale(e,t)),this}rotate(e){return Ss("Matrix3: .rotate() is deprecated. Use .makeRotation() instead."),this.premultiply(_l.makeRotation(-e)),this}translate(e,t){return Ss("Matrix3: .translate() is deprecated. Use .makeTranslation() instead."),this.premultiply(_l.makeTranslation(e,t)),this}makeTranslation(e,t){if(e.isVector2)this.set(1,0,e.x,0,1,e.y,0,0,1);else this.set(1,0,e,0,1,t,0,0,1);return this}makeRotation(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,-n,0,n,t,0,0,0,1),this}makeScale(e,t){return this.set(e,0,0,0,t,0,0,0,1),this}equals(e){let t=this.elements,n=e.elements;for(let i=0;i<9;i++)if(t[i]!==n[i])return!1;return!0}fromArray(e,t=0){for(let n=0;n<9;n++)this.elements[n]=e[n+t];return this}toArray(e=[],t=0){let n=this.elements;return e[t]=n[0],e[t+1]=n[1],e[t+2]=n[2],e[t+3]=n[3],e[t+4]=n[4],e[t+5]=n[5],e[t+6]=n[6],e[t+7]=n[7],e[t+8]=n[8],e}clone(){return new this.constructor().fromArray(this.elements)}}var _l=new He,Dh=new He().set(0.4123908,0.3575843,0.1804808,0.212639,0.7151687,0.0721923,0.0193308,0.1191948,0.9505322),Oh=new He().set(3.2409699,-1.5373832,-0.4986108,-0.9692436,1.8759675,0.0415551,0.0556301,-0.203977,1.0569715);function v0(){let e={enabled:!0,workingColorSpace:"srgb-linear",spaces:{},convert:function(s,r,o){if(this.enabled===!1||r===o||!r||!o)return s;if(this.spaces[r].transfer==="srgb")s.r=Ai(s.r),s.g=Ai(s.g),s.b=Ai(s.b);if(this.spaces[r].primaries!==this.spaces[o].primaries)s.applyMatrix3(this.spaces[r].toXYZ),s.applyMatrix3(this.spaces[o].fromXYZ);if(this.spaces[o].transfer==="srgb")s.r=ar(s.r),s.g=ar(s.g),s.b=ar(s.b);return s},workingToColorSpace:function(s,r){return this.convert(s,this.workingColorSpace,r)},colorSpaceToWorking:function(s,r){return this.convert(s,r,this.workingColorSpace)},getPrimaries:function(s){return this.spaces[s].primaries},getTransfer:function(s){if(s==="")return"linear";return this.spaces[s].transfer},getToneMappingMode:function(s){return this.spaces[s].outputColorSpaceConfig.toneMappingMode||"standard"},getLuminanceCoefficients:function(s,r=this.workingColorSpace){return s.fromArray(this.spaces[r].luminanceCoefficients)},define:function(s){Object.assign(this.spaces,s)},_getMatrix:function(s,r,o){return s.copy(this.spaces[o].fromXYZ).multiply(this.spaces[r].toXYZ)},_getDrawingBufferColorSpace:function(s){return this.spaces[s].outputColorSpaceConfig.drawingBufferColorSpace},_getUnpackColorSpace:function(s=this.workingColorSpace){return this.spaces[s].workingColorSpaceConfig.unpackColorSpace}},t=[0.64,0.33,0.3,0.6,0.15,0.06],n=[0.2126,0.7152,0.0722],i=[0.3127,0.329];return e.define({["srgb-linear"]:{primaries:t,whitePoint:i,transfer:"linear",toXYZ:Dh,fromXYZ:Oh,luminanceCoefficients:n,workingColorSpaceConfig:{unpackColorSpace:"srgb"},outputColorSpaceConfig:{drawingBufferColorSpace:"srgb"}},["srgb"]:{primaries:t,whitePoint:i,transfer:"srgb",toXYZ:Dh,fromXYZ:Oh,luminanceCoefficients:n,outputColorSpaceConfig:{drawingBufferColorSpace:"srgb"}}}),e}var st=v0();function Ai(e){return e<0.04045?e*0.0773993808:Math.pow(e*0.9478672986+0.0521327014,2.4)}function ar(e){return e<0.0031308?e*12.92:1.055*Math.pow(e,0.41666)-0.055}var Ys;class Jr{static getDataURL(e,t="image/png"){if(/^data:/i.test(e.src))return e.src;if(typeof HTMLCanvasElement>"u")return e.src;let n;if(e instanceof HTMLCanvasElement)n=e;else{if(Ys===void 0)Ys=lr("canvas");Ys.width=e.width,Ys.height=e.height;let i=Ys.getContext("2d");if(e instanceof ImageData)i.putImageData(e,0,0);else i.drawImage(e,0,0,e.width,e.height);n=Ys}return n.toDataURL(t)}static sRGBToLinear(e){if(typeof HTMLImageElement<"u"&&e instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&e instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&e instanceof ImageBitmap){let t=lr("canvas");t.width=e.width,t.height=e.height;let n=t.getContext("2d");n.drawImage(e,0,0,e.width,e.height);let i=n.getImageData(0,0,e.width,e.height),s=i.data;for(let r=0;r<s.length;r++)s[r]=Ai(s[r]/255)*255;return n.putImageData(i,0,0),t}else if(e.data){let t=e.data.slice(0);for(let n=0;n<t.length;n++)if(t instanceof Uint8Array||t instanceof Uint8ClampedArray)t[n]=Math.floor(Ai(t[n]/255)*255);else t[n]=Ai(t[n]);return{data:t,width:e.width,height:e.height}}else return Be("ImageUtils.sRGBToLinear(): Unsupported image type. No color space conversion applied."),e}}var M0=0;class is{constructor(e=null){this.isTextureSource=!0,Object.defineProperty(this,"id",{value:M0++}),this.uuid=hi(),this.data=e,this.dataReady=!0,this.version=0}getSize(e){let t=this.data;if(typeof HTMLVideoElement<"u"&&t instanceof HTMLVideoElement)e.set(t.videoWidth,t.videoHeight,0);else if(typeof VideoFrame<"u"&&t instanceof VideoFrame)e.set(t.displayWidth,t.displayHeight,0);else if(t!==null)e.set(t.width||0,t.height||0,t.depth||0);else e.set(0,0,0);return e}set needsUpdate(e){if(e===!0)this.version++}toJSON(e){let t=e===void 0||typeof e==="string";if(!t&&e.images[this.uuid]!==void 0)return e.images[this.uuid];let n={uuid:this.uuid,url:""},i=this.data;if(i!==null){let s;if(Array.isArray(i)){s=[];for(let r=0,o=i.length;r<o;r++)if(i[r].isDataTexture)s.push(xl(i[r].image));else s.push(xl(i[r]))}else s=xl(i);n.url=s}if(!t)e.images[this.uuid]=n;return n}}function xl(e){if(typeof HTMLImageElement<"u"&&e instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&e instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&e instanceof ImageBitmap)return Jr.getDataURL(e);else if(e.data)return{data:Array.from(e.data),width:e.width,height:e.height,type:e.data.constructor.name};else return Be("Texture: Unable to serialize Texture."),{}}var S0=0,yl=new A;class Yt extends ui{constructor(e=Yt.DEFAULT_IMAGE,t=Yt.DEFAULT_MAPPING,n=1001,i=1001,s=1006,r=1008,o=1023,a=1009,l=Yt.DEFAULT_ANISOTROPY,c=""){super();this.isTexture=!0,Object.defineProperty(this,"id",{value:S0++}),this.uuid=hi(),this.name="",this.source=new is(e),this.mipmaps=[],this.mapping=t,this.channel=0,this.wrapS=n,this.wrapT=i,this.magFilter=s,this.minFilter=r,this.anisotropy=l,this.format=o,this.internalFormat=null,this.type=a,this.offset=new De(0,0),this.repeat=new De(1,1),this.center=new De(0,0),this.rotation=0,this.matrixAutoUpdate=!0,this.matrix=new He,this.generateMipmaps=!0,this.mipmapsAutoUpdate=!0,this.premultiplyAlpha=!1,this.flipY=!0,this.unpackAlignment=4,this.colorSpace=c,this.userData={},this.updateRanges=[],this.version=0,this.onUpdate=null,this.renderTarget=null,this.isRenderTargetTexture=!1,this.isArrayTexture=e&&e.depth&&e.depth>1?!0:!1,this.pmremVersion=0,this.isPMREMTexture=!1,this.normalized=!1}get width(){return this.source.getSize(yl).x}get height(){return this.source.getSize(yl).y}get depth(){return this.source.getSize(yl).z}get image(){return this.source.data}set image(e){this.source.data=e}updateMatrix(){this.matrix.setUvTransform(this.offset.x,this.offset.y,this.repeat.x,this.repeat.y,this.rotation,this.center.x,this.center.y)}addUpdateRange(e,t){this.updateRanges.push({start:e,count:t})}clearUpdateRanges(){this.updateRanges.length=0}clone(){return new this.constructor().copy(this)}copy(e){return this.name=e.name,this.source=e.source,this.mipmaps=e.mipmaps.slice(0),this.mapping=e.mapping,this.channel=e.channel,this.wrapS=e.wrapS,this.wrapT=e.wrapT,this.magFilter=e.magFilter,this.minFilter=e.minFilter,this.anisotropy=e.anisotropy,this.format=e.format,this.internalFormat=e.internalFormat,this.type=e.type,this.normalized=e.normalized,this.offset.copy(e.offset),this.repeat.copy(e.repeat),this.center.copy(e.center),this.rotation=e.rotation,this.matrixAutoUpdate=e.matrixAutoUpdate,this.matrix.copy(e.matrix),this.generateMipmaps=e.generateMipmaps,this.mipmapsAutoUpdate=e.mipmapsAutoUpdate,this.premultiplyAlpha=e.premultiplyAlpha,this.flipY=e.flipY,this.unpackAlignment=e.unpackAlignment,this.colorSpace=e.colorSpace,this.renderTarget=e.renderTarget,this.isRenderTargetTexture=e.isRenderTargetTexture,this.isPMREMTexture=e.isPMREMTexture,this.isArrayTexture=e.isArrayTexture,this.userData=JSON.parse(JSON.stringify(e.userData)),this.needsUpdate=!0,this}setValues(e){for(let t in e){let n=e[t];if(n===void 0){Be(`Texture.setValues(): parameter '${t}' has value of undefined.`);continue}let i=this[t];if(i===void 0){Be(`Texture.setValues(): property '${t}' does not exist.`);continue}if(i&&n&&(i.isVector2&&n.isVector2))i.copy(n);else if(i&&n&&(i.isVector3&&n.isVector3))i.copy(n);else if(i&&n&&(i.isMatrix3&&n.isMatrix3))i.copy(n);else this[t]=n}}toJSON(e){let t=e===void 0||typeof e==="string";if(!t&&e.textures[this.uuid]!==void 0)return e.textures[this.uuid];let n={metadata:{version:4.7,type:"Texture",generator:"Texture.toJSON"},uuid:this.uuid,name:this.name,image:this.source.toJSON(e).uuid,mapping:this.mapping,channel:this.channel,repeat:[this.repeat.x,this.repeat.y],offset:[this.offset.x,this.offset.y],center:[this.center.x,this.center.y],rotation:this.rotation,wrap:[this.wrapS,this.wrapT],format:this.format,internalFormat:this.internalFormat,type:this.type,normalized:this.normalized,colorSpace:this.colorSpace,minFilter:this.minFilter,magFilter:this.magFilter,anisotropy:this.anisotropy,flipY:this.flipY,generateMipmaps:this.generateMipmaps,mipmapsAutoUpdate:this.mipmapsAutoUpdate,premultiplyAlpha:this.premultiplyAlpha,unpackAlignment:this.unpackAlignment};if(Object.keys(this.userData).length>0)n.userData=this.userData;if(!t)e.textures[this.uuid]=n;return n}dispose(){this.dispatchEvent({type:"dispose"})}transformUv(e){if(this.mapping!==300)return e;if(e.applyMatrix3(this.matrix),e.x<0||e.x>1)switch(this.wrapS){case 1000:e.x=e.x-Math.floor(e.x);break;case 1001:e.x=e.x<0?0:1;break;case 1002:if(Math.abs(Math.floor(e.x)%2)===1)e.x=Math.ceil(e.x)-e.x;else e.x=e.x-Math.floor(e.x);break}if(e.y<0||e.y>1)switch(this.wrapT){case 1000:e.y=e.y-Math.floor(e.y);break;case 1001:e.y=e.y<0?0:1;break;case 1002:if(Math.abs(Math.floor(e.y)%2)===1)e.y=Math.ceil(e.y)-e.y;else e.y=e.y-Math.floor(e.y);break}if(this.flipY)e.y=1-e.y;return e}set needsUpdate(e){if(e===!0)this.version++,this.source.needsUpdate=!0}set needsPMREMUpdate(e){if(e===!0)this.pmremVersion++}}Yt.DEFAULT_IMAGE=null;Yt.DEFAULT_MAPPING=300;Yt.DEFAULT_ANISOTROPY=1;class Pt{static{this.prototype.isVector4=!0}constructor(e=0,t=0,n=0,i=1){this.x=e,this.y=t,this.z=n,this.w=i}get width(){return this.z}set width(e){this.z=e}get height(){return this.w}set height(e){this.w=e}set(e,t,n,i){return this.x=e,this.y=t,this.z=n,this.w=i,this}setScalar(e){return this.x=e,this.y=e,this.z=e,this.w=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setZ(e){return this.z=e,this}setW(e){return this.w=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;case 2:this.z=t;break;case 3:this.w=t;break;default:throw Error("THREE.Vector4: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;case 2:return this.z;case 3:return this.w;default:throw Error("THREE.Vector4: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y,this.z,this.w)}copy(e){return this.x=e.x,this.y=e.y,this.z=e.z,this.w=e.w!==void 0?e.w:1,this}add(e){return this.x+=e.x,this.y+=e.y,this.z+=e.z,this.w+=e.w,this}addScalar(e){return this.x+=e,this.y+=e,this.z+=e,this.w+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this.z=e.z+t.z,this.w=e.w+t.w,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this.z+=e.z*t,this.w+=e.w*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this.z-=e.z,this.w-=e.w,this}subScalar(e){return this.x-=e,this.y-=e,this.z-=e,this.w-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this.z=e.z-t.z,this.w=e.w-t.w,this}multiply(e){return this.x*=e.x,this.y*=e.y,this.z*=e.z,this.w*=e.w,this}multiplyScalar(e){return this.x*=e,this.y*=e,this.z*=e,this.w*=e,this}applyMatrix4(e){let t=this.x,n=this.y,i=this.z,s=this.w,r=e.elements;return this.x=r[0]*t+r[4]*n+r[8]*i+r[12]*s,this.y=r[1]*t+r[5]*n+r[9]*i+r[13]*s,this.z=r[2]*t+r[6]*n+r[10]*i+r[14]*s,this.w=r[3]*t+r[7]*n+r[11]*i+r[15]*s,this}divide(e){return this.x/=e.x,this.y/=e.y,this.z/=e.z,this.w/=e.w,this}divideScalar(e){return this.multiplyScalar(1/e)}setAxisAngleFromQuaternion(e){this.w=2*Math.acos(e.w);let t=Math.sqrt(1-e.w*e.w);if(t<0.0001)this.x=1,this.y=0,this.z=0;else this.x=e.x/t,this.y=e.y/t,this.z=e.z/t;return this}setAxisAngleFromRotationMatrix(e){let t,n,i,s,r=0.01,o=0.1,a=e.elements,l=a[0],c=a[4],u=a[8],h=a[1],d=a[5],f=a[9],p=a[2],_=a[6],m=a[10];if(Math.abs(c-h)<0.01&&Math.abs(u-p)<0.01&&Math.abs(f-_)<0.01){if(Math.abs(c+h)<0.1&&Math.abs(u+p)<0.1&&Math.abs(f+_)<0.1&&Math.abs(l+d+m-3)<0.1)return this.set(1,0,0,0),this;t=Math.PI;let M=(l+1)/2,b=(d+1)/2,y=(m+1)/2,v=(c+h)/4,S=(u+p)/4,x=(f+_)/4;if(M>b&&M>y)if(M<0.01)n=0,i=0.707106781,s=0.707106781;else n=Math.sqrt(M),i=v/n,s=S/n;else if(b>y)if(b<0.01)n=0.707106781,i=0,s=0.707106781;else i=Math.sqrt(b),n=v/i,s=x/i;else if(y<0.01)n=0.707106781,i=0.707106781,s=0;else s=Math.sqrt(y),n=S/s,i=x/s;return this.set(n,i,s,t),this}let g=Math.sqrt((_-f)*(_-f)+(u-p)*(u-p)+(h-c)*(h-c));if(Math.abs(g)<0.001)g=1;return this.x=(_-f)/g,this.y=(u-p)/g,this.z=(h-c)/g,this.w=Math.acos((l+d+m-1)/2),this}setFromMatrixPosition(e){let t=e.elements;return this.x=t[12],this.y=t[13],this.z=t[14],this.w=t[15],this}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this.z=Math.min(this.z,e.z),this.w=Math.min(this.w,e.w),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this.z=Math.max(this.z,e.z),this.w=Math.max(this.w,e.w),this}clamp(e,t){return this.x=rt(this.x,e.x,t.x),this.y=rt(this.y,e.y,t.y),this.z=rt(this.z,e.z,t.z),this.w=rt(this.w,e.w,t.w),this}clampScalar(e,t){return this.x=rt(this.x,e,t),this.y=rt(this.y,e,t),this.z=rt(this.z,e,t),this.w=rt(this.w,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(rt(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this.z=Math.floor(this.z),this.w=Math.floor(this.w),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this.z=Math.ceil(this.z),this.w=Math.ceil(this.w),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this.z=Math.round(this.z),this.w=Math.round(this.w),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this.z=Math.trunc(this.z),this.w=Math.trunc(this.w),this}negate(){return this.x=-this.x,this.y=-this.y,this.z=-this.z,this.w=-this.w,this}dot(e){return this.x*e.x+this.y*e.y+this.z*e.z+this.w*e.w}lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z+this.w*this.w}length(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z+this.w*this.w)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z)+Math.abs(this.w)}normalize(){return this.divideScalar(this.length()||1)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this.z+=(e.z-this.z)*t,this.w+=(e.w-this.w)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this.z=e.z+(t.z-e.z)*n,this.w=e.w+(t.w-e.w)*n,this}equals(e){return e.x===this.x&&e.y===this.y&&e.z===this.z&&e.w===this.w}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this.z=e[t+2],this.w=e[t+3],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e[t+2]=this.z,e[t+3]=this.w,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this.z=e.getZ(t),this.w=e.getW(t),this}random(){return this.x=Math.random(),this.y=Math.random(),this.z=Math.random(),this.w=Math.random(),this}*[Symbol.iterator](){yield this.x,yield this.y,yield this.z,yield this.w}}class Zc extends ui{constructor(e=1,t=1,n={}){super();n=Object.assign({generateMipmaps:!1,internalFormat:null,minFilter:1006,depthBuffer:!0,stencilBuffer:!1,resolveColorBuffer:!0,resolveDepthBuffer:!0,resolveStencilBuffer:!0,storeMultisampledColorBuffer:!0,storeMultisampledDepthBuffer:!0,storeMultisampledStencilBuffer:!0,depthTexture:null,samples:0,count:1,depth:1,multiview:!1,useArrayDepthTexture:!1},n),this.isRenderTarget=!0,this.width=e,this.height=t,this.depth=n.depth,this.scissor=new Pt(0,0,e,t),this.scissorTest=!1,this.viewport=new Pt(0,0,e,t),this.textures=[];let i=n.count;for(let s=0;s<i;s++)this.textures[s]=new Yt({width:e,height:t,depth:n.depth}),this.textures[s].isRenderTargetTexture=!0,this.textures[s].renderTarget=this;this._setTextureOptions(n),this.depthBuffer=n.depthBuffer,this.stencilBuffer=n.stencilBuffer,this.resolveColorBuffer=n.resolveColorBuffer,this.resolveDepthBuffer=n.resolveDepthBuffer,this.resolveStencilBuffer=n.resolveStencilBuffer,this.storeMultisampledColorBuffer=n.storeMultisampledColorBuffer,this.storeMultisampledDepthBuffer=n.storeMultisampledDepthBuffer,this.storeMultisampledStencilBuffer=n.storeMultisampledStencilBuffer,this._depthTexture=null,this.depthTexture=n.depthTexture,this.samples=n.samples,this.multiview=n.multiview,this.useArrayDepthTexture=n.useArrayDepthTexture}_setTextureOptions(e={}){let t={minFilter:1006,generateMipmaps:!1,flipY:!1,internalFormat:null};if(e.mapping!==void 0)t.mapping=e.mapping;if(e.wrapS!==void 0)t.wrapS=e.wrapS;if(e.wrapT!==void 0)t.wrapT=e.wrapT;if(e.wrapR!==void 0)t.wrapR=e.wrapR;if(e.magFilter!==void 0)t.magFilter=e.magFilter;if(e.minFilter!==void 0)t.minFilter=e.minFilter;if(e.format!==void 0)t.format=e.format;if(e.type!==void 0)t.type=e.type;if(e.anisotropy!==void 0)t.anisotropy=e.anisotropy;if(e.colorSpace!==void 0)t.colorSpace=e.colorSpace;if(e.flipY!==void 0)t.flipY=e.flipY;if(e.generateMipmaps!==void 0)t.generateMipmaps=e.generateMipmaps;if(e.mipmapsAutoUpdate!==void 0)t.mipmapsAutoUpdate=e.mipmapsAutoUpdate;if(e.internalFormat!==void 0)t.internalFormat=e.internalFormat;for(let n=0;n<this.textures.length;n++)this.textures[n].setValues(t)}get texture(){return this.textures[0]}set texture(e){this.textures[0]=e}set depthTexture(e){if(this._depthTexture!==null&&this._depthTexture.renderTarget===this)this._depthTexture.renderTarget=null;if(e!==null&&e.renderTarget===null)e.renderTarget=this;this._depthTexture=e}get depthTexture(){return this._depthTexture}setSize(e,t,n=1){if(this.width!==e||this.height!==t||this.depth!==n){this.width=e,this.height=t,this.depth=n;for(let i=0,s=this.textures.length;i<s;i++)if(this.textures[i].image.width=e,this.textures[i].image.height=t,this.textures[i].image.depth=n,this.textures[i].isData3DTexture!==!0)this.textures[i].isArrayTexture=this.textures[i].image.depth>1;this.dispose()}this.viewport.set(0,0,e,t),this.scissor.set(0,0,e,t)}clone(){return new this.constructor().copy(this)}copy(e){this.width=e.width,this.height=e.height,this.depth=e.depth,this.scissor.copy(e.scissor),this.scissorTest=e.scissorTest,this.viewport.copy(e.viewport),this.textures.length=0;for(let t=0,n=e.textures.length;t<n;t++){this.textures[t]=e.textures[t].clone(),this.textures[t].isRenderTargetTexture=!0,this.textures[t].renderTarget=this;let i=Object.assign({},e.textures[t].image);this.textures[t].source=new is(i)}if(this.depthBuffer=e.depthBuffer,this.stencilBuffer=e.stencilBuffer,this.resolveColorBuffer=e.resolveColorBuffer,this.resolveDepthBuffer=e.resolveDepthBuffer,this.resolveStencilBuffer=e.resolveStencilBuffer,this.storeMultisampledColorBuffer=e.storeMultisampledColorBuffer,this.storeMultisampledDepthBuffer=e.storeMultisampledDepthBuffer,this.storeMultisampledStencilBuffer=e.storeMultisampledStencilBuffer,e.depthTexture!==null)if(e.depthTexture.renderTarget===e){let t=e.depthTexture.clone();t.renderTarget=null,this.depthTexture=t}else this.depthTexture=e.depthTexture;else this.depthTexture=null;return this.samples=e.samples,this.multiview=e.multiview,this.useArrayDepthTexture=e.useArrayDepthTexture,this}dispose(){this.dispatchEvent({type:"dispose"})}}class Vn extends Zc{constructor(e=1,t=1,n={}){super(e,t,n);this.isWebGLRenderTarget=!0}}class fa extends Yt{constructor(e=null,t=1,n=1,i=1){super(null);this.isDataArrayTexture=!0,this.image={data:e,width:t,height:n,depth:i},this.magFilter=1003,this.minFilter=1003,this.wrapR=1001,this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1,this.layerUpdates=new Set}copy(e){return super.copy(e),this.wrapR=e.wrapR,this}addLayerUpdate(e){this.layerUpdates.add(e)}clearLayerUpdates(){this.layerUpdates.clear()}}class $c extends Yt{constructor(e=null,t=1,n=1,i=1){super(null);this.isData3DTexture=!0,this.image={data:e,width:t,height:n,depth:i},this.magFilter=1003,this.minFilter=1003,this.wrapR=1001,this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1}copy(e){return super.copy(e),this.wrapR=e.wrapR,this}}class Re{static{this.prototype.isMatrix4=!0}constructor(e,t,n,i,s,r,o,a,l,c,u,h,d,f,p,_){if(this.elements=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],e!==void 0)this.set(e,t,n,i,s,r,o,a,l,c,u,h,d,f,p,_)}set(e,t,n,i,s,r,o,a,l,c,u,h,d,f,p,_){let m=this.elements;return m[0]=e,m[4]=t,m[8]=n,m[12]=i,m[1]=s,m[5]=r,m[9]=o,m[13]=a,m[2]=l,m[6]=c,m[10]=u,m[14]=h,m[3]=d,m[7]=f,m[11]=p,m[15]=_,this}identity(){return this.set(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1),this}clone(){return new Re().fromArray(this.elements)}copy(e){let t=this.elements,n=e.elements;return t[0]=n[0],t[1]=n[1],t[2]=n[2],t[3]=n[3],t[4]=n[4],t[5]=n[5],t[6]=n[6],t[7]=n[7],t[8]=n[8],t[9]=n[9],t[10]=n[10],t[11]=n[11],t[12]=n[12],t[13]=n[13],t[14]=n[14],t[15]=n[15],this}copyPosition(e){let t=this.elements,n=e.elements;return t[12]=n[12],t[13]=n[13],t[14]=n[14],this}setFromMatrix3(e){let t=e.elements;return this.set(t[0],t[3],t[6],0,t[1],t[4],t[7],0,t[2],t[5],t[8],0,0,0,0,1),this}extractBasis(e,t,n){if(this.determinantAffine()===0)return e.set(1,0,0),t.set(0,1,0),n.set(0,0,1),this;return e.setFromMatrixColumn(this,0),t.setFromMatrixColumn(this,1),n.setFromMatrixColumn(this,2),this}makeBasis(e,t,n){return this.set(e.x,t.x,n.x,0,e.y,t.y,n.y,0,e.z,t.z,n.z,0,0,0,0,1),this}extractRotation(e){if(e.determinantAffine()===0)return this.identity();let t=this.elements,n=e.elements,i=1/Zs.setFromMatrixColumn(e,0).length(),s=1/Zs.setFromMatrixColumn(e,1).length(),r=1/Zs.setFromMatrixColumn(e,2).length();return t[0]=n[0]*i,t[1]=n[1]*i,t[2]=n[2]*i,t[3]=0,t[4]=n[4]*s,t[5]=n[5]*s,t[6]=n[6]*s,t[7]=0,t[8]=n[8]*r,t[9]=n[9]*r,t[10]=n[10]*r,t[11]=0,t[12]=0,t[13]=0,t[14]=0,t[15]=1,this}makeRotationFromEuler(e){let t=this.elements,{x:n,y:i,z:s}=e,r=Math.cos(n),o=Math.sin(n),a=Math.cos(i),l=Math.sin(i),c=Math.cos(s),u=Math.sin(s);if(e.order==="XYZ"){let h=r*c,d=r*u,f=o*c,p=o*u;t[0]=a*c,t[4]=-a*u,t[8]=l,t[1]=d+f*l,t[5]=h-p*l,t[9]=-o*a,t[2]=p-h*l,t[6]=f+d*l,t[10]=r*a}else if(e.order==="YXZ"){let h=a*c,d=a*u,f=l*c,p=l*u;t[0]=h+p*o,t[4]=f*o-d,t[8]=r*l,t[1]=r*u,t[5]=r*c,t[9]=-o,t[2]=d*o-f,t[6]=p+h*o,t[10]=r*a}else if(e.order==="ZXY"){let h=a*c,d=a*u,f=l*c,p=l*u;t[0]=h-p*o,t[4]=-r*u,t[8]=f+d*o,t[1]=d+f*o,t[5]=r*c,t[9]=p-h*o,t[2]=-r*l,t[6]=o,t[10]=r*a}else if(e.order==="ZYX"){let h=r*c,d=r*u,f=o*c,p=o*u;t[0]=a*c,t[4]=f*l-d,t[8]=h*l+p,t[1]=a*u,t[5]=p*l+h,t[9]=d*l-f,t[2]=-l,t[6]=o*a,t[10]=r*a}else if(e.order==="YZX"){let h=r*a,d=r*l,f=o*a,p=o*l;t[0]=a*c,t[4]=p-h*u,t[8]=f*u+d,t[1]=u,t[5]=r*c,t[9]=-o*c,t[2]=-l*c,t[6]=d*u+f,t[10]=h-p*u}else if(e.order==="XZY"){let h=r*a,d=r*l,f=o*a,p=o*l;t[0]=a*c,t[4]=-u,t[8]=l*c,t[1]=h*u+p,t[5]=r*c,t[9]=d*u-f,t[2]=f*u-d,t[6]=o*c,t[10]=p*u+h}return t[3]=0,t[7]=0,t[11]=0,t[12]=0,t[13]=0,t[14]=0,t[15]=1,this}makeRotationFromQuaternion(e){return this.compose(E0,e,b0)}lookAt(e,t,n){let i=this.elements;if(An.subVectors(e,t),An.lengthSq()===0)An.z=1;if(An.normalize(),Vi.crossVectors(n,An),Vi.lengthSq()===0){if(Math.abs(n.z)===1)An.x+=0.0001;else An.z+=0.0001;An.normalize(),Vi.crossVectors(n,An)}return Vi.normalize(),Io.crossVectors(An,Vi),i[0]=Vi.x,i[4]=Io.x,i[8]=An.x,i[1]=Vi.y,i[5]=Io.y,i[9]=An.y,i[2]=Vi.z,i[6]=Io.z,i[10]=An.z,this}multiply(e){return this.multiplyMatrices(this,e)}premultiply(e){return this.multiplyMatrices(e,this)}multiplyMatrices(e,t){let n=e.elements,i=t.elements,s=this.elements,r=n[0],o=n[4],a=n[8],l=n[12],c=n[1],u=n[5],h=n[9],d=n[13],f=n[2],p=n[6],_=n[10],m=n[14],g=n[3],M=n[7],b=n[11],y=n[15],v=i[0],S=i[4],x=i[8],E=i[12],R=i[1],U=i[5],P=i[9],B=i[13],J=i[2],I=i[6],ee=i[10],K=i[14],O=i[3],ae=i[7],X=i[11],G=i[15];return s[0]=r*v+o*R+a*J+l*O,s[4]=r*S+o*U+a*I+l*ae,s[8]=r*x+o*P+a*ee+l*X,s[12]=r*E+o*B+a*K+l*G,s[1]=c*v+u*R+h*J+d*O,s[5]=c*S+u*U+h*I+d*ae,s[9]=c*x+u*P+h*ee+d*X,s[13]=c*E+u*B+h*K+d*G,s[2]=f*v+p*R+_*J+m*O,s[6]=f*S+p*U+_*I+m*ae,s[10]=f*x+p*P+_*ee+m*X,s[14]=f*E+p*B+_*K+m*G,s[3]=g*v+M*R+b*J+y*O,s[7]=g*S+M*U+b*I+y*ae,s[11]=g*x+M*P+b*ee+y*X,s[15]=g*E+M*B+b*K+y*G,this}multiplyScalar(e){let t=this.elements;return t[0]*=e,t[4]*=e,t[8]*=e,t[12]*=e,t[1]*=e,t[5]*=e,t[9]*=e,t[13]*=e,t[2]*=e,t[6]*=e,t[10]*=e,t[14]*=e,t[3]*=e,t[7]*=e,t[11]*=e,t[15]*=e,this}determinant(){let e=this.elements,t=e[0],n=e[4],i=e[8],s=e[12],r=e[1],o=e[5],a=e[9],l=e[13],c=e[2],u=e[6],h=e[10],d=e[14],f=e[3],p=e[7],_=e[11],m=e[15],g=a*d-l*h,M=o*d-l*u,b=o*h-a*u,y=r*d-l*c,v=r*h-a*c,S=r*u-o*c;return t*(p*g-_*M+m*b)-n*(f*g-_*y+m*v)+i*(f*M-p*y+m*S)-s*(f*b-p*v+_*S)}determinantAffine(){let e=this.elements,t=e[0],n=e[4],i=e[8],s=e[1],r=e[5],o=e[9],a=e[2],l=e[6],c=e[10];return t*(r*c-o*l)-n*(s*c-o*a)+i*(s*l-r*a)}transpose(){let e=this.elements,t;return t=e[1],e[1]=e[4],e[4]=t,t=e[2],e[2]=e[8],e[8]=t,t=e[6],e[6]=e[9],e[9]=t,t=e[3],e[3]=e[12],e[12]=t,t=e[7],e[7]=e[13],e[13]=t,t=e[11],e[11]=e[14],e[14]=t,this}setPosition(e,t,n){let i=this.elements;if(e.isVector3)i[12]=e.x,i[13]=e.y,i[14]=e.z;else i[12]=e,i[13]=t,i[14]=n;return this}invert(){let e=this.elements,t=e[0],n=e[1],i=e[2],s=e[3],r=e[4],o=e[5],a=e[6],l=e[7],c=e[8],u=e[9],h=e[10],d=e[11],f=e[12],p=e[13],_=e[14],m=e[15],g=t*o-n*r,M=t*a-i*r,b=t*l-s*r,y=n*a-i*o,v=n*l-s*o,S=i*l-s*a,x=c*p-u*f,E=c*_-h*f,R=c*m-d*f,U=u*_-h*p,P=u*m-d*p,B=h*m-d*_,J=g*B-M*P+b*U+y*R-v*E+S*x;if(J===0)return this.set(0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0);let I=1/J;return e[0]=(o*B-a*P+l*U)*I,e[1]=(i*P-n*B-s*U)*I,e[2]=(p*S-_*v+m*y)*I,e[3]=(h*v-u*S-d*y)*I,e[4]=(a*R-r*B-l*E)*I,e[5]=(t*B-i*R+s*E)*I,e[6]=(_*b-f*S-m*M)*I,e[7]=(c*S-h*b+d*M)*I,e[8]=(r*P-o*R+l*x)*I,e[9]=(n*R-t*P-s*x)*I,e[10]=(f*v-p*b+m*g)*I,e[11]=(u*b-c*v-d*g)*I,e[12]=(o*E-r*U-a*x)*I,e[13]=(t*U-n*E+i*x)*I,e[14]=(p*M-f*y-_*g)*I,e[15]=(c*y-u*M+h*g)*I,this}scale(e){let t=this.elements,{x:n,y:i,z:s}=e;return t[0]*=n,t[4]*=i,t[8]*=s,t[1]*=n,t[5]*=i,t[9]*=s,t[2]*=n,t[6]*=i,t[10]*=s,t[3]*=n,t[7]*=i,t[11]*=s,this}getMaxScaleOnAxis(){let e=this.elements,t=e[0]*e[0]+e[1]*e[1]+e[2]*e[2],n=e[4]*e[4]+e[5]*e[5]+e[6]*e[6],i=e[8]*e[8]+e[9]*e[9]+e[10]*e[10];return Math.sqrt(Math.max(t,n,i))}makeTranslation(e,t,n){if(e.isVector3)this.set(1,0,0,e.x,0,1,0,e.y,0,0,1,e.z,0,0,0,1);else this.set(1,0,0,e,0,1,0,t,0,0,1,n,0,0,0,1);return this}makeRotationX(e){let t=Math.cos(e),n=Math.sin(e);return this.set(1,0,0,0,0,t,-n,0,0,n,t,0,0,0,0,1),this}makeRotationY(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,0,n,0,0,1,0,0,-n,0,t,0,0,0,0,1),this}makeRotationZ(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,-n,0,0,n,t,0,0,0,0,1,0,0,0,0,1),this}makeRotationAxis(e,t){let n=Math.cos(t),i=Math.sin(t),s=1-n,{x:r,y:o,z:a}=e,l=s*r,c=s*o;return this.set(l*r+n,l*o-i*a,l*a+i*o,0,l*o+i*a,c*o+n,c*a-i*r,0,l*a-i*o,c*a+i*r,s*a*a+n,0,0,0,0,1),this}makeScale(e,t,n){return this.set(e,0,0,0,0,t,0,0,0,0,n,0,0,0,0,1),this}makeShear(e,t,n,i,s,r){return this.set(1,n,s,0,e,1,r,0,t,i,1,0,0,0,0,1),this}compose(e,t,n){let i=this.elements,{_x:s,_y:r,_z:o,_w:a}=t,l=s+s,c=r+r,u=o+o,h=s*l,d=s*c,f=s*u,p=r*c,_=r*u,m=o*u,g=a*l,M=a*c,b=a*u,{x:y,y:v,z:S}=n;return i[0]=(1-(p+m))*y,i[1]=(d+b)*y,i[2]=(f-M)*y,i[3]=0,i[4]=(d-b)*v,i[5]=(1-(h+m))*v,i[6]=(_+g)*v,i[7]=0,i[8]=(f+M)*S,i[9]=(_-g)*S,i[10]=(1-(h+p))*S,i[11]=0,i[12]=e.x,i[13]=e.y,i[14]=e.z,i[15]=1,this}decompose(e,t,n){let i=this.elements;e.x=i[12],e.y=i[13],e.z=i[14];let s=this.determinantAffine();if(s===0)return n.set(1,1,1),t.identity(),this;let r=Zs.set(i[0],i[1],i[2]).length(),o=Zs.set(i[4],i[5],i[6]).length(),a=Zs.set(i[8],i[9],i[10]).length();if(s<0)r=-r;Zn.copy(this);let l=1/r,c=1/o,u=1/a;return Zn.elements[0]*=l,Zn.elements[1]*=l,Zn.elements[2]*=l,Zn.elements[4]*=c,Zn.elements[5]*=c,Zn.elements[6]*=c,Zn.elements[8]*=u,Zn.elements[9]*=u,Zn.elements[10]*=u,t.setFromRotationMatrix(Zn),n.x=r,n.y=o,n.z=a,this}makePerspective(e,t,n,i,s,r,o=2000,a=!1){let l=this.elements,c=2*s/(t-e),u=2*s/(n-i),h=(t+e)/(t-e),d=(n+i)/(n-i),f,p;if(a)f=s/(r-s),p=r*s/(r-s);else if(o===2000)f=-(r+s)/(r-s),p=-2*r*s/(r-s);else if(o===2001)f=-r/(r-s),p=-r*s/(r-s);else throw Error("THREE.Matrix4.makePerspective(): Invalid coordinate system: "+o);return l[0]=c,l[4]=0,l[8]=h,l[12]=0,l[1]=0,l[5]=u,l[9]=d,l[13]=0,l[2]=0,l[6]=0,l[10]=f,l[14]=p,l[3]=0,l[7]=0,l[11]=-1,l[15]=0,this}makeOrthographic(e,t,n,i,s,r,o=2000,a=!1){let l=this.elements,c=2/(t-e),u=2/(n-i),h=-(t+e)/(t-e),d=-(n+i)/(n-i),f,p;if(a)f=1/(r-s),p=r/(r-s);else if(o===2000)f=-2/(r-s),p=-(r+s)/(r-s);else if(o===2001)f=-1/(r-s),p=-s/(r-s);else throw Error("THREE.Matrix4.makeOrthographic(): Invalid coordinate system: "+o);return l[0]=c,l[4]=0,l[8]=0,l[12]=h,l[1]=0,l[5]=u,l[9]=0,l[13]=d,l[2]=0,l[6]=0,l[10]=f,l[14]=p,l[3]=0,l[7]=0,l[11]=0,l[15]=1,this}equals(e){let t=this.elements,n=e.elements;for(let i=0;i<16;i++)if(t[i]!==n[i])return!1;return!0}fromArray(e,t=0){for(let n=0;n<16;n++)this.elements[n]=e[n+t];return this}toArray(e=[],t=0){let n=this.elements;return e[t]=n[0],e[t+1]=n[1],e[t+2]=n[2],e[t+3]=n[3],e[t+4]=n[4],e[t+5]=n[5],e[t+6]=n[6],e[t+7]=n[7],e[t+8]=n[8],e[t+9]=n[9],e[t+10]=n[10],e[t+11]=n[11],e[t+12]=n[12],e[t+13]=n[13],e[t+14]=n[14],e[t+15]=n[15],e}}var Zs=new A,Zn=new Re,E0=new A(0,0,0),b0=new A(1,1,1),Vi=new A,Io=new A,An=new A,Fh=new Re,Bh=new ye;class fn{constructor(e=0,t=0,n=0,i=fn.DEFAULT_ORDER){this.isEuler=!0,this._x=e,this._y=t,this._z=n,this._order=i}get x(){return this._x}set x(e){this._x=e,this._onChangeCallback()}get y(){return this._y}set y(e){this._y=e,this._onChangeCallback()}get z(){return this._z}set z(e){this._z=e,this._onChangeCallback()}get order(){return this._order}set order(e){this._order=e,this._onChangeCallback()}set(e,t,n,i=this._order){return this._x=e,this._y=t,this._z=n,this._order=i,this._onChangeCallback(),this}clone(){return new this.constructor(this._x,this._y,this._z,this._order)}copy(e){return this._x=e._x,this._y=e._y,this._z=e._z,this._order=e._order,this._onChangeCallback(),this}setFromRotationMatrix(e,t=this._order,n=!0){let i=e.elements,s=i[0],r=i[4],o=i[8],a=i[1],l=i[5],c=i[9],u=i[2],h=i[6],d=i[10];switch(t){case"XYZ":if(this._y=Math.asin(rt(o,-1,1)),Math.abs(o)<0.9999999)this._x=Math.atan2(-c,d),this._z=Math.atan2(-r,s);else this._x=Math.atan2(h,l),this._z=0;break;case"YXZ":if(this._x=Math.asin(-rt(c,-1,1)),Math.abs(c)<0.9999999)this._y=Math.atan2(o,d),this._z=Math.atan2(a,l);else this._y=Math.atan2(-u,s),this._z=0;break;case"ZXY":if(this._x=Math.asin(rt(h,-1,1)),Math.abs(h)<0.9999999)this._y=Math.atan2(-u,d),this._z=Math.atan2(-r,l);else this._y=0,this._z=Math.atan2(a,s);break;case"ZYX":if(this._y=Math.asin(-rt(u,-1,1)),Math.abs(u)<0.9999999)this._x=Math.atan2(h,d),this._z=Math.atan2(a,s);else this._x=0,this._z=Math.atan2(-r,l);break;case"YZX":if(this._z=Math.asin(rt(a,-1,1)),Math.abs(a)<0.9999999)this._x=Math.atan2(-c,l),this._y=Math.atan2(-u,s);else this._x=0,this._y=Math.atan2(o,d);break;case"XZY":if(this._z=Math.asin(-rt(r,-1,1)),Math.abs(r)<0.9999999)this._x=Math.atan2(h,l),this._y=Math.atan2(o,s);else this._x=Math.atan2(-c,d),this._y=0;break;default:Be("Euler: .setFromRotationMatrix() encountered an unknown order: "+t)}if(this._order=t,n===!0)this._onChangeCallback();return this}setFromQuaternion(e,t,n){return Fh.makeRotationFromQuaternion(e),this.setFromRotationMatrix(Fh,t,n)}setFromVector3(e,t=this._order){return this.set(e.x,e.y,e.z,t)}reorder(e){return Bh.setFromEuler(this),this.setFromQuaternion(Bh,e)}equals(e){return e._x===this._x&&e._y===this._y&&e._z===this._z&&e._order===this._order}fromArray(e){if(this._x=e[0],this._y=e[1],this._z=e[2],e[3]!==void 0)this._order=e[3];return this._onChangeCallback(),this}toArray(e=[],t=0){return e[t]=this._x,e[t+1]=this._y,e[t+2]=this._z,e[t+3]=this._order,e}_onChange(e){return this._onChangeCallback=e,this}_onChangeCallback(){}*[Symbol.iterator](){yield this._x,yield this._y,yield this._z,yield this._order}}fn.DEFAULT_ORDER="XYZ";class Qr{constructor(){this.mask=1}set(e){this.mask=(1<<e|0)>>>0}enable(e){this.mask|=1<<e|0}enableAll(){this.mask=-1}toggle(e){this.mask^=1<<e|0}disable(e){this.mask&=~(1<<e|0)}disableAll(){this.mask=0}test(e){return(this.mask&e.mask)!==0}isEnabled(e){return(this.mask&(1<<e|0))!==0}}var T0=0,kh=new A,$s=new ye,Mi=new Re,Lo=new A,Nr=new A,w0=new A,A0=new ye,Hh=new A(1,0,0),zh=new A(0,1,0),Vh=new A(0,0,1),Gh={type:"added"},R0={type:"removed"},js={type:"childadded",child:null},vl={type:"childremoved",child:null};class ot extends ui{constructor(){super();this.isObject3D=!0,Object.defineProperty(this,"id",{value:T0++}),this.uuid=hi(),this.name="",this.type="Object3D",this.parent=null,this.children=[],this.up=ot.DEFAULT_UP.clone();let e=new A,t=new fn,n=new ye,i=new A(1,1,1);function s(){n.setFromEuler(t,!1)}function r(){t.setFromQuaternion(n,void 0,!1)}t._onChange(s),n._onChange(r),Object.defineProperties(this,{position:{configurable:!0,enumerable:!0,value:e},rotation:{configurable:!0,enumerable:!0,value:t},quaternion:{configurable:!0,enumerable:!0,value:n},scale:{configurable:!0,enumerable:!0,value:i},modelViewMatrix:{value:new Re},normalMatrix:{value:new He}}),this.matrix=new Re,this.matrixWorld=new Re,this.matrixAutoUpdate=ot.DEFAULT_MATRIX_AUTO_UPDATE,this.matrixWorldAutoUpdate=ot.DEFAULT_MATRIX_WORLD_AUTO_UPDATE,this.matrixWorldNeedsUpdate=!1,this.layers=new Qr,this.visible=!0,this.castShadow=!1,this.receiveShadow=!1,this.frustumCulled=!0,this.renderOrder=0,this.animations=[],this.customDepthMaterial=void 0,this.customDistanceMaterial=void 0,this.static=!1,this.userData={},this.pivot=null}onBeforeShadow(){}onAfterShadow(){}onBeforeRender(){}onAfterRender(){}applyMatrix4(e){if(this.matrixAutoUpdate)this.updateMatrix();if(this.matrix.premultiply(e),this.matrix.decompose(this.position,this.quaternion,this.scale),this.pivot!==null)this.position.copy(this.pivot).applyMatrix4(this.matrix).sub(this.pivot)}applyQuaternion(e){return this.quaternion.premultiply(e),this}setRotationFromAxisAngle(e,t){this.quaternion.setFromAxisAngle(e,t)}setRotationFromEuler(e){this.quaternion.setFromEuler(e,!0)}setRotationFromMatrix(e){this.quaternion.setFromRotationMatrix(e)}setRotationFromQuaternion(e){this.quaternion.copy(e)}rotateOnAxis(e,t){return $s.setFromAxisAngle(e,t),this.quaternion.multiply($s),this}rotateOnWorldAxis(e,t){return $s.setFromAxisAngle(e,t),this.quaternion.premultiply($s),this}rotateX(e){return this.rotateOnAxis(Hh,e)}rotateY(e){return this.rotateOnAxis(zh,e)}rotateZ(e){return this.rotateOnAxis(Vh,e)}translateOnAxis(e,t){return kh.copy(e).applyQuaternion(this.quaternion),this.position.add(kh.multiplyScalar(t)),this}translateX(e){return this.translateOnAxis(Hh,e)}translateY(e){return this.translateOnAxis(zh,e)}translateZ(e){return this.translateOnAxis(Vh,e)}localToWorld(e){return this.updateWorldMatrix(!0,!1),e.applyMatrix4(this.matrixWorld)}worldToLocal(e){return this.updateWorldMatrix(!0,!1),e.applyMatrix4(Mi.copy(this.matrixWorld).invert())}lookAt(e,t,n){if(e.isVector3)Lo.copy(e);else Lo.set(e,t,n);let i=this.parent;if(this.updateWorldMatrix(!0,!1),Nr.setFromMatrixPosition(this.matrixWorld),this.isCamera||this.isLight)Mi.lookAt(Nr,Lo,this.up);else Mi.lookAt(Lo,Nr,this.up);if(this.quaternion.setFromRotationMatrix(Mi),i)Mi.extractRotation(i.matrixWorld),$s.setFromRotationMatrix(Mi),this.quaternion.premultiply($s.invert())}add(e){if(arguments.length>1){for(let t=0;t<arguments.length;t++)this.add(arguments[t]);return this}if(e===this)return Ze("Object3D.add: object can't be added as a child of itself.",e),this;if(e&&e.isObject3D)e.removeFromParent(),e.parent=this,this.children.push(e),e.dispatchEvent(Gh),js.child=e,this.dispatchEvent(js),js.child=null;else Ze("Object3D.add: object not an instance of THREE.Object3D.",e);return this}remove(e){if(arguments.length>1){for(let n=0;n<arguments.length;n++)this.remove(arguments[n]);return this}let t=this.children.indexOf(e);if(t!==-1)e.parent=null,this.children.splice(t,1),e.dispatchEvent(R0),vl.child=e,this.dispatchEvent(vl),vl.child=null;return this}removeFromParent(){let e=this.parent;if(e!==null)e.remove(this);return this}clear(){return this.remove(...this.children)}attach(e){if(this.updateWorldMatrix(!0,!1),Mi.copy(this.matrixWorld).invert(),e.parent!==null)e.parent.updateWorldMatrix(!0,!1),Mi.multiply(e.parent.matrixWorld);return e.applyMatrix4(Mi),e.removeFromParent(),e.parent=this,this.children.push(e),e.updateWorldMatrix(!1,!0),e.dispatchEvent(Gh),js.child=e,this.dispatchEvent(js),js.child=null,this}getObjectById(e){return this.getObjectByProperty("id",e)}getObjectByName(e){return this.getObjectByProperty("name",e)}getObjectByProperty(e,t){if(this[e]===t)return this;for(let n=0,i=this.children.length;n<i;n++){let r=this.children[n].getObjectByProperty(e,t);if(r!==void 0)return r}return}getObjectsByProperty(e,t,n=[]){if(this[e]===t)n.push(this);let i=this.children;for(let s=0,r=i.length;s<r;s++)i[s].getObjectsByProperty(e,t,n);return n}getWorldPosition(e){return this.updateWorldMatrix(!0,!1),e.setFromMatrixPosition(this.matrixWorld)}getWorldQuaternion(e){return this.updateWorldMatrix(!0,!1),this.matrixWorld.decompose(Nr,e,w0),e}getWorldScale(e){return this.updateWorldMatrix(!0,!1),this.matrixWorld.decompose(Nr,A0,e),e}getWorldDirection(e){this.updateWorldMatrix(!0,!1);let t=this.matrixWorld.elements;return e.set(t[8],t[9],t[10]).normalize()}raycast(){}intersectsFrustum(){return!0}traverse(e){e(this);let t=this.children;for(let n=0,i=t.length;n<i;n++)t[n].traverse(e)}traverseVisible(e){if(this.visible===!1)return;e(this);let t=this.children;for(let n=0,i=t.length;n<i;n++)t[n].traverseVisible(e)}traverseAncestors(e){let t=this.parent;if(t!==null)e(t),t.traverseAncestors(e)}updateMatrix(){this.matrix.compose(this.position,this.quaternion,this.scale);let e=this.pivot;if(e!==null){let{x:t,y:n,z:i}=e,s=this.matrix.elements;s[12]+=t-s[0]*t-s[4]*n-s[8]*i,s[13]+=n-s[1]*t-s[5]*n-s[9]*i,s[14]+=i-s[2]*t-s[6]*n-s[10]*i}this.matrixWorldNeedsUpdate=!0}updateMatrixWorld(e){if(this.matrixAutoUpdate)this.updateMatrix();if(this.matrixWorldNeedsUpdate||e){if(this.matrixWorldAutoUpdate===!0)if(this.parent===null)this.matrixWorld.copy(this.matrix);else this.matrixWorld.multiplyMatrices(this.parent.matrixWorld,this.matrix);this.matrixWorldNeedsUpdate=!1,e=!0}let t=this.children;for(let n=0,i=t.length;n<i;n++)t[n].updateMatrixWorld(e)}updateWorldMatrix(e,t,n=!1){let i=this.parent;if(e===!0&&i!==null)i.updateWorldMatrix(!0,!1);if(this.matrixAutoUpdate)this.updateMatrix();if(this.matrixWorldNeedsUpdate||n){if(this.matrixWorldAutoUpdate===!0)if(this.parent===null)this.matrixWorld.copy(this.matrix);else this.matrixWorld.multiplyMatrices(this.parent.matrixWorld,this.matrix);this.matrixWorldNeedsUpdate=!1,n=!0}if(t===!0){let s=this.children;for(let r=0,o=s.length;r<o;r++)s[r].updateWorldMatrix(!1,!0,n)}}toJSON(e){let t=e===void 0||typeof e==="string",n={};if(t)e={geometries:{},materials:{},textures:{},images:{},shapes:{},skeletons:{},animations:{},nodes:{}},n.metadata={version:4.7,type:"Object",generator:"Object3D.toJSON"};let i={};if(i.uuid=this.uuid,i.type=this.type,i.name=this.name,i.castShadow=this.castShadow,i.receiveShadow=this.receiveShadow,i.visible=this.visible,i.frustumCulled=this.frustumCulled,i.renderOrder=this.renderOrder,i.static=this.static,i.matrixAutoUpdate=this.matrixAutoUpdate,Object.keys(this.userData).length>0)i.userData=this.userData;if(i.layers=this.layers.mask,i.matrix=this.matrix.toArray(),i.up=this.up.toArray(),this.pivot!==null)i.pivot=this.pivot.toArray();if(this.morphTargetDictionary!==void 0)i.morphTargetDictionary=Object.assign({},this.morphTargetDictionary);if(this.morphTargetInfluences!==void 0)i.morphTargetInfluences=this.morphTargetInfluences.slice();if(this.isInstancedMesh){if(i.type="InstancedMesh",i.count=this.count,i.instanceMatrix=this.instanceMatrix.toJSON(),this.instanceColor!==null)i.instanceColor=this.instanceColor.toJSON()}if(this.isBatchedMesh){if(i.type="BatchedMesh",i.perObjectFrustumCulled=this.perObjectFrustumCulled,i.sortObjects=this.sortObjects,i.drawRanges=this._drawRanges,i.reservedRanges=this._reservedRanges,i.geometryInfo=this._geometryInfo.map((o)=>({...o,boundingBox:o.boundingBox?o.boundingBox.toJSON():void 0,boundingSphere:o.boundingSphere?o.boundingSphere.toJSON():void 0})),i.instanceInfo=this._instanceInfo.map((o)=>({...o})),i.availableInstanceIds=this._availableInstanceIds.slice(),i.availableGeometryIds=this._availableGeometryIds.slice(),i.nextIndexStart=this._nextIndexStart,i.nextVertexStart=this._nextVertexStart,i.geometryCount=this._geometryCount,i.maxInstanceCount=this._maxInstanceCount,i.maxVertexCount=this._maxVertexCount,i.maxIndexCount=this._maxIndexCount,i.geometryInitialized=this._geometryInitialized,i.matricesTexture=this._matricesTexture.toJSON(e),i.indirectTexture=this._indirectTexture.toJSON(e),this._colorsTexture!==null)i.colorsTexture=this._colorsTexture.toJSON(e);if(this.boundingSphere!==null)i.boundingSphere=this.boundingSphere.toJSON();if(this.boundingBox!==null)i.boundingBox=this.boundingBox.toJSON()}function s(o,a){if(o[a.uuid]===void 0)o[a.uuid]=a.toJSON(e);return a.uuid}if(this.isScene){if(this.background){if(this.background.isColor)i.background=this.background.toJSON();else if(this.background.isTexture)i.background=this.background.toJSON(e).uuid}if(this.environment&&this.environment.isTexture&&this.environment.isRenderTargetTexture!==!0)i.environment=this.environment.toJSON(e).uuid}else if(this.isMesh||this.isLine||this.isPoints){i.geometry=s(e.geometries,this.geometry);let o=this.geometry.parameters;if(o!==void 0&&o.shapes!==void 0){let a=o.shapes;if(Array.isArray(a))for(let l=0,c=a.length;l<c;l++){let u=a[l];s(e.shapes,u)}else s(e.shapes,a)}}if(this.isSkinnedMesh){if(i.bindMode=this.bindMode,i.bindMatrix=this.bindMatrix.toArray(),this.skeleton!==void 0)s(e.skeletons,this.skeleton),i.skeleton=this.skeleton.uuid}if(this.material!==void 0)if(Array.isArray(this.material)){let o=[];for(let a=0,l=this.material.length;a<l;a++)o.push(s(e.materials,this.material[a]));i.material=o}else i.material=s(e.materials,this.material);if(this.children.length>0){i.children=[];for(let o=0;o<this.children.length;o++)i.children.push(this.children[o].toJSON(e).object)}if(this.animations.length>0){i.animations=[];for(let o=0;o<this.animations.length;o++){let a=this.animations[o];i.animations.push(s(e.animations,a))}}if(t){let o=r(e.geometries),a=r(e.materials),l=r(e.textures),c=r(e.images),u=r(e.shapes),h=r(e.skeletons),d=r(e.animations),f=r(e.nodes);if(o.length>0)n.geometries=o;if(a.length>0)n.materials=a;if(l.length>0)n.textures=l;if(c.length>0)n.images=c;if(u.length>0)n.shapes=u;if(h.length>0)n.skeletons=h;if(d.length>0)n.animations=d;if(f.length>0)n.nodes=f}return n.object=i,n;function r(o){let a=[];for(let l in o){let c=o[l];delete c.metadata,a.push(c)}return a}}clone(e){return new this.constructor().copy(this,e)}copy(e,t=!0){if(this.name=e.name,this.up.copy(e.up),this.position.copy(e.position),this.rotation.order=e.rotation.order,this.quaternion.copy(e.quaternion),this.scale.copy(e.scale),this.pivot=e.pivot!==null?e.pivot.clone():null,this.matrix.copy(e.matrix),this.matrixWorld.copy(e.matrixWorld),this.matrixAutoUpdate=e.matrixAutoUpdate,this.matrixWorldAutoUpdate=e.matrixWorldAutoUpdate,this.matrixWorldNeedsUpdate=e.matrixWorldNeedsUpdate,this.layers.mask=e.layers.mask,this.visible=e.visible,this.castShadow=e.castShadow,this.receiveShadow=e.receiveShadow,this.frustumCulled=e.frustumCulled,this.renderOrder=e.renderOrder,this.static=e.static,this.animations=e.animations.slice(),this.userData=JSON.parse(JSON.stringify(e.userData)),t===!0)for(let n=0;n<e.children.length;n++){let i=e.children[n];this.add(i.clone())}return this}dispose(){this.dispatchEvent({type:"dispose"})}}ot.DEFAULT_UP=new A(0,1,0);ot.DEFAULT_MATRIX_AUTO_UPDATE=!0;ot.DEFAULT_MATRIX_WORLD_AUTO_UPDATE=!0;class wt extends ot{constructor(){super();this.isGroup=!0,this.type="Group"}}var C0={type:"move"};class eo{constructor(){this._targetRay=null,this._grip=null,this._hand=null}getHandSpace(){if(this._hand===null)this._hand=new wt,this._hand.matrixAutoUpdate=!1,this._hand.visible=!1,this._hand.joints={},this._hand.inputState={pinching:!1};return this._hand}getTargetRaySpace(){if(this._targetRay===null)this._targetRay=new wt,this._targetRay.matrixAutoUpdate=!1,this._targetRay.visible=!1,this._targetRay.hasLinearVelocity=!1,this._targetRay.linearVelocity=new A,this._targetRay.hasAngularVelocity=!1,this._targetRay.angularVelocity=new A;return this._targetRay}getGripSpace(){if(this._grip===null)this._grip=new wt,this._grip.matrixAutoUpdate=!1,this._grip.visible=!1,this._grip.hasLinearVelocity=!1,this._grip.linearVelocity=new A,this._grip.hasAngularVelocity=!1,this._grip.angularVelocity=new A,this._grip.eventsEnabled=!1;return this._grip}dispatchEvent(e){if(this._targetRay!==null)this._targetRay.dispatchEvent(e);if(this._grip!==null)this._grip.dispatchEvent(e);if(this._hand!==null)this._hand.dispatchEvent(e);return this}connect(e){if(e&&e.hand){let t=this._hand;if(t)for(let n of e.hand.values())this._getHandJoint(t,n)}return this.dispatchEvent({type:"connected",data:e}),this}disconnect(e){if(this.dispatchEvent({type:"disconnected",data:e}),this._targetRay!==null)this._targetRay.visible=!1;if(this._grip!==null)this._grip.visible=!1;if(this._hand!==null)this._hand.visible=!1;return this}update(e,t,n){let i=null,s=null,r=null,o=this._targetRay,a=this._grip,l=this._hand;if(e&&t.session.visibilityState!=="visible-blurred"){if(l&&e.hand){r=!0;for(let p of e.hand.values()){let _=t.getJointPose(p,n),m=this._getHandJoint(l,p);if(_!==null)m.matrix.fromArray(_.transform.matrix),m.matrix.decompose(m.position,m.quaternion,m.scale),m.matrixWorldNeedsUpdate=!0,m.jointRadius=_.radius;m.visible=_!==null}let c=l.joints["index-finger-tip"],u=l.joints["thumb-tip"],h=c.position.distanceTo(u.position),d=0.02,f=0.005;if(l.inputState.pinching&&h>d+f)l.inputState.pinching=!1,this.dispatchEvent({type:"pinchend",handedness:e.handedness,target:this});else if(!l.inputState.pinching&&h<=d-f)l.inputState.pinching=!0,this.dispatchEvent({type:"pinchstart",handedness:e.handedness,target:this})}else if(a!==null&&e.gripSpace){if(s=t.getPose(e.gripSpace,n),s!==null){if(a.matrix.fromArray(s.transform.matrix),a.matrix.decompose(a.position,a.quaternion,a.scale),a.matrixWorldNeedsUpdate=!0,s.linearVelocity)a.hasLinearVelocity=!0,a.linearVelocity.copy(s.linearVelocity);else a.hasLinearVelocity=!1;if(s.angularVelocity)a.hasAngularVelocity=!0,a.angularVelocity.copy(s.angularVelocity);else a.hasAngularVelocity=!1;if(a.eventsEnabled)a.dispatchEvent({type:"gripUpdated",data:e,target:this})}}if(o!==null){if(i=t.getPose(e.targetRaySpace,n),i===null&&s!==null)i=s;if(i!==null){if(o.matrix.fromArray(i.transform.matrix),o.matrix.decompose(o.position,o.quaternion,o.scale),o.matrixWorldNeedsUpdate=!0,i.linearVelocity)o.hasLinearVelocity=!0,o.linearVelocity.copy(i.linearVelocity);else o.hasLinearVelocity=!1;if(i.angularVelocity)o.hasAngularVelocity=!0,o.angularVelocity.copy(i.angularVelocity);else o.hasAngularVelocity=!1;this.dispatchEvent(C0)}}}if(o!==null)o.visible=i!==null;if(a!==null)a.visible=s!==null;if(l!==null)l.visible=r!==null;return this}_getHandJoint(e,t){if(e.joints[t.jointName]===void 0){let n=new wt;n.matrixAutoUpdate=!1,n.visible=!1,e.joints[t.jointName]=n,e.add(n)}return e.joints[t.jointName]}}var _f={aliceblue:15792383,antiquewhite:16444375,aqua:65535,aquamarine:8388564,azure:15794175,beige:16119260,bisque:16770244,black:0,blanchedalmond:16772045,blue:255,blueviolet:9055202,brown:10824234,burlywood:14596231,cadetblue:6266528,chartreuse:8388352,chocolate:13789470,coral:16744272,cornflowerblue:6591981,cornsilk:16775388,crimson:14423100,cyan:65535,darkblue:139,darkcyan:35723,darkgoldenrod:12092939,darkgray:11119017,darkgreen:25600,darkgrey:11119017,darkkhaki:12433259,darkmagenta:9109643,darkolivegreen:5597999,darkorange:16747520,darkorchid:10040012,darkred:9109504,darksalmon:15308410,darkseagreen:9419919,darkslateblue:4734347,darkslategray:3100495,darkslategrey:3100495,darkturquoise:52945,darkviolet:9699539,deeppink:16716947,deepskyblue:49151,dimgray:6908265,dimgrey:6908265,dodgerblue:2003199,firebrick:11674146,floralwhite:16775920,forestgreen:2263842,fuchsia:16711935,gainsboro:14474460,ghostwhite:16316671,gold:16766720,goldenrod:14329120,gray:8421504,green:32768,greenyellow:11403055,grey:8421504,honeydew:15794160,hotpink:16738740,indianred:13458524,indigo:4915330,ivory:16777200,khaki:15787660,lavender:15132410,lavenderblush:16773365,lawngreen:8190976,lemonchiffon:16775885,lightblue:11393254,lightcoral:15761536,lightcyan:14745599,lightgoldenrodyellow:16448210,lightgray:13882323,lightgreen:9498256,lightgrey:13882323,lightpink:16758465,lightsalmon:16752762,lightseagreen:2142890,lightskyblue:8900346,lightslategray:7833753,lightslategrey:7833753,lightsteelblue:11584734,lightyellow:16777184,lime:65280,limegreen:3329330,linen:16445670,magenta:16711935,maroon:8388608,mediumaquamarine:6737322,mediumblue:205,mediumorchid:12211667,mediumpurple:9662683,mediumseagreen:3978097,mediumslateblue:8087790,mediumspringgreen:64154,mediumturquoise:4772300,mediumvioletred:13047173,midnightblue:1644912,mintcream:16121850,mistyrose:16770273,moccasin:16770229,navajowhite:16768685,navy:128,oldlace:16643558,olive:8421376,olivedrab:7048739,orange:16753920,orangered:16729344,orchid:14315734,palegoldenrod:15657130,palegreen:10025880,paleturquoise:11529966,palevioletred:14381203,papayawhip:16773077,peachpuff:16767673,peru:13468991,pink:16761035,plum:14524637,powderblue:11591910,purple:8388736,rebeccapurple:6697881,red:16711680,rosybrown:12357519,royalblue:4286945,saddlebrown:9127187,salmon:16416882,sandybrown:16032864,seagreen:3050327,seashell:16774638,sienna:10506797,silver:12632256,skyblue:8900331,slateblue:6970061,slategray:7372944,slategrey:7372944,snow:16775930,springgreen:65407,steelblue:4620980,tan:13808780,teal:32896,thistle:14204888,tomato:16737095,turquoise:4251856,violet:15631086,wheat:16113331,white:16777215,whitesmoke:16119285,yellow:16776960,yellowgreen:10145074},Gi={h:0,s:0,l:0},No={h:0,s:0,l:0};function Ml(e,t,n){if(n<0)n+=1;if(n>1)n-=1;if(n<0.16666666666666666)return e+(t-e)*6*n;if(n<0.5)return t;if(n<0.6666666666666666)return e+(t-e)*6*(0.6666666666666666-n);return e}class Se{constructor(e,t,n){return this.isColor=!0,this.r=1,this.g=1,this.b=1,this.set(e,t,n)}set(e,t,n){if(t===void 0&&n===void 0){let i=e;if(i&&i.isColor)this.copy(i);else if(typeof i==="number")this.setHex(i);else if(typeof i==="string")this.setStyle(i)}else this.setRGB(e,t,n);return this}setScalar(e){return this.r=e,this.g=e,this.b=e,this}setHex(e,t="srgb"){return e=Math.floor(e),this.r=(e>>16&255)/255,this.g=(e>>8&255)/255,this.b=(e&255)/255,st.colorSpaceToWorking(this,t),this}setRGB(e,t,n,i=st.workingColorSpace){return this.r=e,this.g=t,this.b=n,st.colorSpaceToWorking(this,i),this}setHSL(e,t,n,i=st.workingColorSpace){if(e=Wc(e,1),t=rt(t,0,1),n=rt(n,0,1),t===0)this.r=this.g=this.b=n;else{let s=n<=0.5?n*(1+t):n+t-n*t,r=2*n-s;this.r=Ml(r,s,e+0.3333333333333333),this.g=Ml(r,s,e),this.b=Ml(r,s,e-0.3333333333333333)}return st.colorSpaceToWorking(this,i),this}setStyle(e,t="srgb"){function n(s){if(s===void 0)return;if(parseFloat(s)<1)Be("Color: Alpha component of "+e+" will be ignored.")}let i;if(i=/^(\w+)\(([^\)]*)\)/.exec(e)){let s,r=i[1],o=i[2];switch(r){case"rgb":case"rgba":if(s=/^\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(o))return n(s[4]),this.setRGB(Math.min(255,parseInt(s[1],10))/255,Math.min(255,parseInt(s[2],10))/255,Math.min(255,parseInt(s[3],10))/255,t);if(s=/^\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(o))return n(s[4]),this.setRGB(Math.min(100,parseFloat(s[1]))/100,Math.min(100,parseFloat(s[2]))/100,Math.min(100,parseFloat(s[3]))/100,t);break;case"hsl":case"hsla":if(s=/^\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(o))return n(s[4]),this.setHSL(parseFloat(s[1])/360,parseFloat(s[2])/100,parseFloat(s[3])/100,t);break;default:Be("Color: Unknown color model "+e)}}else if(i=/^\#([A-Fa-f\d]+)$/.exec(e)){let s=i[1],r=s.length;if(r===3)return this.setRGB(parseInt(s.charAt(0),16)/15,parseInt(s.charAt(1),16)/15,parseInt(s.charAt(2),16)/15,t);else if(r===6)return this.setHex(parseInt(s,16),t);else Be("Color: Invalid hex color "+e)}else if(e&&e.length>0)return this.setColorName(e,t);return this}setColorName(e,t="srgb"){let n=_f[e.toLowerCase()];if(n!==void 0)this.setHex(n,t);else Be("Color: Unknown color "+e);return this}clone(){return new this.constructor(this.r,this.g,this.b)}copy(e){return this.r=e.r,this.g=e.g,this.b=e.b,this}copySRGBToLinear(e){return this.r=Ai(e.r),this.g=Ai(e.g),this.b=Ai(e.b),this}copyLinearToSRGB(e){return this.r=ar(e.r),this.g=ar(e.g),this.b=ar(e.b),this}convertSRGBToLinear(){return this.copySRGBToLinear(this),this}convertLinearToSRGB(){return this.copyLinearToSRGB(this),this}getHex(e="srgb"){return st.workingToColorSpace(dn.copy(this),e),Math.round(rt(dn.r*255,0,255))*65536+Math.round(rt(dn.g*255,0,255))*256+Math.round(rt(dn.b*255,0,255))}getHexString(e="srgb"){return("000000"+this.getHex(e).toString(16)).slice(-6)}getHSL(e,t=st.workingColorSpace){st.workingToColorSpace(dn.copy(this),t);let{r:n,g:i,b:s}=dn,r=Math.max(n,i,s),o=Math.min(n,i,s),a,l,c=(o+r)/2;if(o===r)a=0,l=0;else{let u=r-o;switch(l=c<=0.5?u/(r+o):u/(2-r-o),r){case n:a=(i-s)/u+(i<s?6:0);break;case i:a=(s-n)/u+2;break;case s:a=(n-i)/u+4;break}a/=6}return e.h=a,e.s=l,e.l=c,e}getRGB(e,t=st.workingColorSpace){return st.workingToColorSpace(dn.copy(this),t),e.r=dn.r,e.g=dn.g,e.b=dn.b,e}getStyle(e="srgb"){st.workingToColorSpace(dn.copy(this),e);let{r:t,g:n,b:i}=dn;if(e!=="srgb")return`color(${e} ${t.toFixed(3)} ${n.toFixed(3)} ${i.toFixed(3)})`;return`rgb(${Math.round(t*255)},${Math.round(n*255)},${Math.round(i*255)})`}offsetHSL(e,t,n){return this.getHSL(Gi),this.setHSL(Gi.h+e,Gi.s+t,Gi.l+n)}add(e){return this.r+=e.r,this.g+=e.g,this.b+=e.b,this}addColors(e,t){return this.r=e.r+t.r,this.g=e.g+t.g,this.b=e.b+t.b,this}addScalar(e){return this.r+=e,this.g+=e,this.b+=e,this}sub(e){return this.r=Math.max(0,this.r-e.r),this.g=Math.max(0,this.g-e.g),this.b=Math.max(0,this.b-e.b),this}multiply(e){return this.r*=e.r,this.g*=e.g,this.b*=e.b,this}multiplyScalar(e){return this.r*=e,this.g*=e,this.b*=e,this}lerp(e,t){return this.r+=(e.r-this.r)*t,this.g+=(e.g-this.g)*t,this.b+=(e.b-this.b)*t,this}lerpColors(e,t,n){return this.r=e.r+(t.r-e.r)*n,this.g=e.g+(t.g-e.g)*n,this.b=e.b+(t.b-e.b)*n,this}lerpHSL(e,t){this.getHSL(Gi),e.getHSL(No);let n=Gr(Gi.h,No.h,t),i=Gr(Gi.s,No.s,t),s=Gr(Gi.l,No.l,t);return this.setHSL(n,i,s),this}setFromVector3(e){return this.r=e.x,this.g=e.y,this.b=e.z,this}applyMatrix3(e){let t=this.r,n=this.g,i=this.b,s=e.elements;return this.r=s[0]*t+s[3]*n+s[6]*i,this.g=s[1]*t+s[4]*n+s[7]*i,this.b=s[2]*t+s[5]*n+s[8]*i,this}equals(e){return e.r===this.r&&e.g===this.g&&e.b===this.b}fromArray(e,t=0){return this.r=e[t],this.g=e[t+1],this.b=e[t+2],this}toArray(e=[],t=0){return e[t]=this.r,e[t+1]=this.g,e[t+2]=this.b,e}fromBufferAttribute(e,t){return this.r=e.getX(t),this.g=e.getY(t),this.b=e.getZ(t),this}toJSON(){return this.getHex()}*[Symbol.iterator](){yield this.r,yield this.g,yield this.b}}var dn=new Se;Se.NAMES=_f;class ei extends ot{constructor(){super();if(this.isScene=!0,this.type="Scene",this.background=null,this.environment=null,this.fog=null,this.backgroundBlurriness=0,this.backgroundIntensity=1,this.backgroundRotation=new fn,this.environmentIntensity=1,this.environmentRotation=new fn,this.overrideMaterial=null,typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}copy(e,t){return super.copy(e,t),this.background=e.background!==null?e.background.clone():null,this.environment=e.environment!==null?e.environment.clone():null,this.fog=e.fog!==null?e.fog.clone():null,this.backgroundBlurriness=e.backgroundBlurriness,this.backgroundIntensity=e.backgroundIntensity,this.backgroundRotation.copy(e.backgroundRotation),this.environmentIntensity=e.environmentIntensity,this.environmentRotation.copy(e.environmentRotation),this.overrideMaterial=e.overrideMaterial!==null?e.overrideMaterial.clone():null,this.matrixAutoUpdate=e.matrixAutoUpdate,this}toJSON(e){let t=super.toJSON(e);if(this.fog!==null)t.object.fog=this.fog.toJSON();return t.object.backgroundBlurriness=this.backgroundBlurriness,t.object.backgroundIntensity=this.backgroundIntensity,t.object.backgroundRotation=this.backgroundRotation.toArray(),t.object.environmentIntensity=this.environmentIntensity,t.object.environmentRotation=this.environmentRotation.toArray(),t}}var $n=new A,Si=new A,Sl=new A,Ei=new A,Ks=new A,Js=new A,Wh=new A,El=new A,bl=new A,Tl=new A,wl=new Pt,Al=new Pt,Rl=new Pt;class zn{constructor(e=new A,t=new A,n=new A){this.a=e,this.b=t,this.c=n}static getNormal(e,t,n,i){i.subVectors(n,t),$n.subVectors(e,t),i.cross($n);let s=i.lengthSq();if(s>0)return i.multiplyScalar(1/Math.sqrt(s));return i.set(0,0,0)}static getBarycoord(e,t,n,i,s){$n.subVectors(i,t),Si.subVectors(n,t),Sl.subVectors(e,t);let r=$n.dot($n),o=$n.dot(Si),a=$n.dot(Sl),l=Si.dot(Si),c=Si.dot(Sl),u=r*l-o*o;if(u===0)return s.set(0,0,0),null;let h=1/u,d=(l*a-o*c)*h,f=(r*c-o*a)*h;return s.set(1-d-f,f,d)}static containsPoint(e,t,n,i){if(this.getBarycoord(e,t,n,i,Ei)===null)return!1;return Ei.x>=0&&Ei.y>=0&&Ei.x+Ei.y<=1}static getInterpolation(e,t,n,i,s,r,o,a){if(this.getBarycoord(e,t,n,i,Ei)===null){if(a.x=0,a.y=0,"z"in a)a.z=0;if("w"in a)a.w=0;return null}return a.setScalar(0),a.addScaledVector(s,Ei.x),a.addScaledVector(r,Ei.y),a.addScaledVector(o,Ei.z),a}static getInterpolatedAttribute(e,t,n,i,s,r){return wl.setScalar(0),Al.setScalar(0),Rl.setScalar(0),wl.fromBufferAttribute(e,t),Al.fromBufferAttribute(e,n),Rl.fromBufferAttribute(e,i),r.setScalar(0),r.addScaledVector(wl,s.x),r.addScaledVector(Al,s.y),r.addScaledVector(Rl,s.z),r}static isFrontFacing(e,t,n,i){return $n.subVectors(n,t),Si.subVectors(e,t),$n.cross(Si).dot(i)<0}set(e,t,n){return this.a.copy(e),this.b.copy(t),this.c.copy(n),this}setFromPointsAndIndices(e,t,n,i){return this.a.copy(e[t]),this.b.copy(e[n]),this.c.copy(e[i]),this}setFromAttributeAndIndices(e,t,n,i){return this.a.fromBufferAttribute(e,t),this.b.fromBufferAttribute(e,n),this.c.fromBufferAttribute(e,i),this}clone(){return new this.constructor().copy(this)}copy(e){return this.a.copy(e.a),this.b.copy(e.b),this.c.copy(e.c),this}getArea(){return $n.subVectors(this.c,this.b),Si.subVectors(this.a,this.b),$n.cross(Si).length()*0.5}getMidpoint(e){return e.addVectors(this.a,this.b).add(this.c).multiplyScalar(0.3333333333333333)}getNormal(e){return zn.getNormal(this.a,this.b,this.c,e)}getPlane(e){return e.setFromCoplanarPoints(this.a,this.b,this.c)}getBarycoord(e,t){return zn.getBarycoord(e,this.a,this.b,this.c,t)}getInterpolation(e,t,n,i,s){return zn.getInterpolation(e,this.a,this.b,this.c,t,n,i,s)}containsPoint(e){return zn.containsPoint(e,this.a,this.b,this.c)}isFrontFacing(e){return zn.isFrontFacing(this.a,this.b,this.c,e)}intersectsBox(e){return e.intersectsTriangle(this)}closestPointToPoint(e,t){let n=this.a,i=this.b,s=this.c,r,o;Ks.subVectors(i,n),Js.subVectors(s,n),El.subVectors(e,n);let a=Ks.dot(El),l=Js.dot(El);if(a<=0&&l<=0)return t.copy(n);bl.subVectors(e,i);let c=Ks.dot(bl),u=Js.dot(bl);if(c>=0&&u<=c)return t.copy(i);let h=a*u-c*l;if(h<=0&&a>=0&&c<=0&&a-c>0)return r=a/(a-c),t.copy(n).addScaledVector(Ks,r);Tl.subVectors(e,s);let d=Ks.dot(Tl),f=Js.dot(Tl);if(f>=0&&d<=f)return t.copy(s);let p=d*l-a*f;if(p<=0&&l>=0&&f<=0)return o=l/(l-f),t.copy(n).addScaledVector(Js,o);let _=c*f-d*u;if(_<=0&&u-c>=0&&d-f>=0)return Wh.subVectors(s,i),o=(u-c)/(u-c+(d-f)),t.copy(i).addScaledVector(Wh,o);let m=1/(_+p+h);return r=p*m,o=h*m,t.copy(n).addScaledVector(Ks,r).addScaledVector(Js,o)}equals(e){return e.a.equals(this.a)&&e.b.equals(this.b)&&e.c.equals(this.c)}}class En{constructor(e=new A(1/0,1/0,1/0),t=new A(-1/0,-1/0,-1/0)){this.isBox3=!0,this.min=e,this.max=t}set(e,t){return this.min.copy(e),this.max.copy(t),this}setFromArray(e){this.makeEmpty();for(let t=0,n=e.length;t<n;t+=3)this.expandByPoint(jn.fromArray(e,t));return this}setFromBufferAttribute(e){this.makeEmpty();for(let t=0,n=e.count;t<n;t++)this.expandByPoint(jn.fromBufferAttribute(e,t));return this}setFromPoints(e){this.makeEmpty();for(let t=0,n=e.length;t<n;t++)this.expandByPoint(e[t]);return this}setFromCenterAndSize(e,t){let n=jn.copy(t).multiplyScalar(0.5);return this.min.copy(e).sub(n),this.max.copy(e).add(n),this}setFromObject(e,t=!1){return this.makeEmpty(),this.expandByObject(e,t)}clone(){return new this.constructor().copy(this)}copy(e){return this.min.copy(e.min),this.max.copy(e.max),this}makeEmpty(){return this.min.x=this.min.y=this.min.z=1/0,this.max.x=this.max.y=this.max.z=-1/0,this}isEmpty(){return this.max.x<this.min.x||this.max.y<this.min.y||this.max.z<this.min.z}getCenter(e){return this.isEmpty()?e.set(0,0,0):e.addVectors(this.min,this.max).multiplyScalar(0.5)}getSize(e){return this.isEmpty()?e.set(0,0,0):e.subVectors(this.max,this.min)}expandByPoint(e){return this.min.min(e),this.max.max(e),this}expandByVector(e){return this.min.sub(e),this.max.add(e),this}expandByScalar(e){return this.min.addScalar(-e),this.max.addScalar(e),this}expandByObject(e,t=!1){e.updateWorldMatrix(!1,!1);let n=e.geometry;if(n!==void 0){let s=n.getAttribute("position");if(t===!0&&s!==void 0&&e.isInstancedMesh!==!0&&e.isBatchedMesh!==!0)for(let r=0,o=s.count;r<o;r++){if(e.isMesh===!0)e.getVertexPosition(r,jn);else jn.fromBufferAttribute(s,r);jn.applyMatrix4(e.matrixWorld),this.expandByPoint(jn)}else{if(e.boundingBox!==void 0){if(e.boundingBox===null)e.computeBoundingBox();Uo.copy(e.boundingBox)}else{if(n.boundingBox===null)n.computeBoundingBox();Uo.copy(n.boundingBox)}Uo.applyMatrix4(e.matrixWorld),this.union(Uo)}}let i=e.children;for(let s=0,r=i.length;s<r;s++)this.expandByObject(i[s],t);return this}containsPoint(e){return e.x>=this.min.x&&e.x<=this.max.x&&e.y>=this.min.y&&e.y<=this.max.y&&e.z>=this.min.z&&e.z<=this.max.z}containsBox(e){return this.min.x<=e.min.x&&e.max.x<=this.max.x&&this.min.y<=e.min.y&&e.max.y<=this.max.y&&this.min.z<=e.min.z&&e.max.z<=this.max.z}getParameter(e,t){return t.set((e.x-this.min.x)/(this.max.x-this.min.x),(e.y-this.min.y)/(this.max.y-this.min.y),(e.z-this.min.z)/(this.max.z-this.min.z))}intersectsBox(e){return e.max.x>=this.min.x&&e.min.x<=this.max.x&&e.max.y>=this.min.y&&e.min.y<=this.max.y&&e.max.z>=this.min.z&&e.min.z<=this.max.z}intersectsSphere(e){return this.clampPoint(e.center,jn),jn.distanceToSquared(e.center)<=e.radius*e.radius}intersectsPlane(e){let t,n;if(e.normal.x>0)t=e.normal.x*this.min.x,n=e.normal.x*this.max.x;else t=e.normal.x*this.max.x,n=e.normal.x*this.min.x;if(e.normal.y>0)t+=e.normal.y*this.min.y,n+=e.normal.y*this.max.y;else t+=e.normal.y*this.max.y,n+=e.normal.y*this.min.y;if(e.normal.z>0)t+=e.normal.z*this.min.z,n+=e.normal.z*this.max.z;else t+=e.normal.z*this.max.z,n+=e.normal.z*this.min.z;return t<=-e.constant&&n>=-e.constant}intersectsTriangle(e){if(this.isEmpty())return!1;this.getCenter(Ur),Do.subVectors(this.max,Ur),Qs.subVectors(e.a,Ur),er.subVectors(e.b,Ur),tr.subVectors(e.c,Ur),Wi.subVectors(er,Qs),Xi.subVectors(tr,er),xs.subVectors(Qs,tr);let t=[0,-Wi.z,Wi.y,0,-Xi.z,Xi.y,0,-xs.z,xs.y,Wi.z,0,-Wi.x,Xi.z,0,-Xi.x,xs.z,0,-xs.x,-Wi.y,Wi.x,0,-Xi.y,Xi.x,0,-xs.y,xs.x,0];if(!Cl(t,Qs,er,tr,Do))return!1;if(t=[1,0,0,0,1,0,0,0,1],!Cl(t,Qs,er,tr,Do))return!1;return Oo.crossVectors(Wi,Xi),t=[Oo.x,Oo.y,Oo.z],Cl(t,Qs,er,tr,Do)}clampPoint(e,t){return t.copy(e).clamp(this.min,this.max)}distanceToPoint(e){return this.clampPoint(e,jn).distanceTo(e)}getBoundingSphere(e){if(this.isEmpty())e.makeEmpty();else this.getCenter(e.center),e.radius=this.getSize(jn).length()*0.5;return e}intersect(e){if(this.min.max(e.min),this.max.min(e.max),this.isEmpty())this.makeEmpty();return this}union(e){return this.min.min(e.min),this.max.max(e.max),this}applyMatrix4(e){if(this.isEmpty())return this;return bi[0].set(this.min.x,this.min.y,this.min.z).applyMatrix4(e),bi[1].set(this.min.x,this.min.y,this.max.z).applyMatrix4(e),bi[2].set(this.min.x,this.max.y,this.min.z).applyMatrix4(e),bi[3].set(this.min.x,this.max.y,this.max.z).applyMatrix4(e),bi[4].set(this.max.x,this.min.y,this.min.z).applyMatrix4(e),bi[5].set(this.max.x,this.min.y,this.max.z).applyMatrix4(e),bi[6].set(this.max.x,this.max.y,this.min.z).applyMatrix4(e),bi[7].set(this.max.x,this.max.y,this.max.z).applyMatrix4(e),this.setFromPoints(bi),this}translate(e){return this.min.add(e),this.max.add(e),this}equals(e){return e.min.equals(this.min)&&e.max.equals(this.max)}toJSON(){return{min:this.min.toArray(),max:this.max.toArray()}}fromJSON(e){return this.min.fromArray(e.min),this.max.fromArray(e.max),this}}var bi=[new A,new A,new A,new A,new A,new A,new A,new A],jn=new A,Uo=new En,Qs=new A,er=new A,tr=new A,Wi=new A,Xi=new A,xs=new A,Ur=new A,Do=new A,Oo=new A,ys=new A;function Cl(e,t,n,i,s){for(let r=0,o=e.length-3;r<=o;r+=3){ys.fromArray(e,r);let a=s.x*Math.abs(ys.x)+s.y*Math.abs(ys.y)+s.z*Math.abs(ys.z),l=t.dot(ys),c=n.dot(ys),u=i.dot(ys);if(Math.max(-Math.max(l,c,u),Math.min(l,c,u))>a)return!1}return!0}var $t=new A,Fo=new De,P0=0;class Oe extends ui{constructor(e,t,n=!1){super();if(Array.isArray(e))throw TypeError("THREE.BufferAttribute: array should be a Typed Array.");this.isBufferAttribute=!0,Object.defineProperty(this,"id",{value:P0++}),this.name="",this.array=e,this.itemSize=t,this.count=e!==void 0?e.length/t:0,this.normalized=n,this.usage=35044,this.updateRanges=[],this.gpuType=1015,this.version=0,this._normalizationScale=e!==void 0?da(e):void 0}onUploadCallback(){}set needsUpdate(e){if(e===!0)this.version++}setUsage(e){return this.usage=e,this}addUpdateRange(e,t){this.updateRanges.push({start:e,count:t})}clearUpdateRanges(){this.updateRanges.length=0}copy(e){return this.name=e.name,this.array=new e.array.constructor(e.array),this.itemSize=e.itemSize,this.count=e.count,this.normalized=e.normalized,this.usage=e.usage,this.gpuType=e.gpuType,this._normalizationScale=e._normalizationScale,this}copyAt(e,t,n){e*=this.itemSize,n*=t.itemSize;for(let i=0,s=this.itemSize;i<s;i++)this.array[e+i]=t.array[n+i];return this}copyArray(e){return this.array.set(e),this}applyMatrix3(e){if(this.itemSize===2)for(let t=0,n=this.count;t<n;t++)Fo.fromBufferAttribute(this,t),Fo.applyMatrix3(e),this.setXY(t,Fo.x,Fo.y);else if(this.itemSize===3)for(let t=0,n=this.count;t<n;t++)$t.fromBufferAttribute(this,t),$t.applyMatrix3(e),this.setXYZ(t,$t.x,$t.y,$t.z);return this}applyMatrix4(e){for(let t=0,n=this.count;t<n;t++)$t.fromBufferAttribute(this,t),$t.applyMatrix4(e),this.setXYZ(t,$t.x,$t.y,$t.z);return this}applyNormalMatrix(e){for(let t=0,n=this.count;t<n;t++)$t.fromBufferAttribute(this,t),$t.applyNormalMatrix(e),this.setXYZ(t,$t.x,$t.y,$t.z);return this}transformDirection(e){for(let t=0,n=this.count;t<n;t++)$t.fromBufferAttribute(this,t),$t.transformDirection(e),this.setXYZ(t,$t.x,$t.y,$t.z);return this}set(e,t=0){return this.array.set(e,t),this}getComponent(e,t){let n=this.array[e*this.itemSize+t];if(this.normalized)n=this._denormalize(n);return n}setComponent(e,t,n){if(this.normalized)n=this._normalize(n);return this.array[e*this.itemSize+t]=n,this}getX(e){let t=this.array[e*this.itemSize];if(this.normalized)t=this._denormalize(t);return t}setX(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize]=t,this}getY(e){let t=this.array[e*this.itemSize+1];if(this.normalized)t=this._denormalize(t);return t}setY(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize+1]=t,this}getZ(e){let t=this.array[e*this.itemSize+2];if(this.normalized)t=this._denormalize(t);return t}setZ(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize+2]=t,this}getW(e){let t=this.array[e*this.itemSize+3];if(this.normalized)t=this._denormalize(t);return t}setW(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize+3]=t,this}setXY(e,t,n){if(e*=this.itemSize,this.normalized)t=this._normalize(t),n=this._normalize(n);return this.array[e+0]=t,this.array[e+1]=n,this}setXYZ(e,t,n,i){if(e*=this.itemSize,this.normalized)t=this._normalize(t),n=this._normalize(n),i=this._normalize(i);return this.array[e+0]=t,this.array[e+1]=n,this.array[e+2]=i,this}setXYZW(e,t,n,i,s){if(e*=this.itemSize,this.normalized)t=this._normalize(t),n=this._normalize(n),i=this._normalize(i),s=this._normalize(s);return this.array[e+0]=t,this.array[e+1]=n,this.array[e+2]=i,this.array[e+3]=s,this}onUpload(e){return this.onUploadCallback=e,this}clone(){return new this.constructor(this.array,this.itemSize).copy(this)}toJSON(){let e={itemSize:this.itemSize,type:this.array.constructor.name,array:Array.from(this.array),normalized:this.normalized};return e.name=this.name,e.usage=this.usage,e.gpuType=this.gpuType,e}dispose(){this.dispatchEvent({type:"dispose"})}_denormalize(e){let t=this._normalizationScale;return t!==void 0?Math.max(e/t,-1):qc(e,this.array)}_normalize(e){let t=this._normalizationScale;return t!==void 0?Math.round(e*t):Yc(e,this.array)}}class pa extends Oe{constructor(e,t,n){super(new Uint16Array(e),t,n)}}class ma extends Oe{constructor(e,t,n){super(new Uint32Array(e),t,n)}}class yt extends Oe{constructor(e,t,n){super(new Float32Array(e),t,n)}}var I0=new En,Dr=new A,Pl=new A;class Nn{constructor(e=new A,t=-1){this.isSphere=!0,this.center=e,this.radius=t}set(e,t){return this.center.copy(e),this.radius=t,this}setFromPoints(e,t){let n=this.center;if(t!==void 0)n.copy(t);else I0.setFromPoints(e).getCenter(n);let i=0;for(let s=0,r=e.length;s<r;s++)i=Math.max(i,n.distanceToSquared(e[s]));return this.radius=Math.sqrt(i),this}copy(e){return this.center.copy(e.center),this.radius=e.radius,this}isEmpty(){return this.radius<0}makeEmpty(){return this.center.set(0,0,0),this.radius=-1,this}containsPoint(e){return e.distanceToSquared(this.center)<=this.radius*this.radius}distanceToPoint(e){return e.distanceTo(this.center)-this.radius}intersectsSphere(e){let t=this.radius+e.radius;return e.center.distanceToSquared(this.center)<=t*t}intersectsBox(e){return e.intersectsSphere(this)}intersectsPlane(e){return Math.abs(e.distanceToPoint(this.center))<=this.radius}clampPoint(e,t){let n=this.center.distanceToSquared(e);if(t.copy(e),n>this.radius*this.radius)t.sub(this.center).normalize(),t.multiplyScalar(this.radius).add(this.center);return t}getBoundingBox(e){if(this.isEmpty())return e.makeEmpty(),e;return e.set(this.center,this.center),e.expandByScalar(this.radius),e}applyMatrix4(e){return this.center.applyMatrix4(e),this.radius=this.radius*e.getMaxScaleOnAxis(),this}translate(e){return this.center.add(e),this}expandByPoint(e){if(this.isEmpty())return this.center.copy(e),this.radius=0,this;Dr.subVectors(e,this.center);let t=Dr.lengthSq();if(t>this.radius*this.radius){let n=Math.sqrt(t),i=(n-this.radius)*0.5;this.center.addScaledVector(Dr,i/n),this.radius+=i}return this}union(e){if(e.isEmpty())return this;if(this.isEmpty())return this.copy(e),this;if(this.center.equals(e.center)===!0)this.radius=Math.max(this.radius,e.radius);else Pl.subVectors(e.center,this.center).setLength(e.radius),this.expandByPoint(Dr.copy(e.center).add(Pl)),this.expandByPoint(Dr.copy(e.center).sub(Pl));return this}equals(e){return e.center.equals(this.center)&&e.radius===this.radius}clone(){return new this.constructor().copy(this)}toJSON(){return{radius:this.radius,center:this.center.toArray()}}fromJSON(e){return this.radius=e.radius,this.center.fromArray(e.center),this}}var L0=0,Hn=new Re,Il=new ot,nr=new A,Rn=new En,Or=new En,nn=new A;class Ke extends ui{constructor(){super();this.isBufferGeometry=!0,Object.defineProperty(this,"id",{value:L0++}),this.uuid=hi(),this.name="",this.type="BufferGeometry",this.index=null,this.indirect=null,this.indirectOffset=0,this.attributes={},this.morphAttributes={},this.morphTargetsRelative=!1,this.groups=[],this.boundingBox=null,this.boundingSphere=null,this.drawRange={start:0,count:1/0},this.userData={},this._transformed=!1}getIndex(){return this.index}setIndex(e){if(Array.isArray(e))this.index=new((i0(e))?ma:pa)(e,1);else this.index=e;return this}setIndirect(e,t=0){return this.indirect=e,this.indirectOffset=t,this}getIndirect(){return this.indirect}getAttribute(e){return this.attributes[e]}setAttribute(e,t){return this.attributes[e]=t,this}deleteAttribute(e){return delete this.attributes[e],this}hasAttribute(e){return this.attributes[e]!==void 0}addGroup(e,t,n=0){this.groups.push({start:e,count:t,materialIndex:n})}clearGroups(){this.groups=[]}setDrawRange(e,t){this.drawRange.start=e,this.drawRange.count=t}applyMatrix4(e){let t=this.attributes.position;if(t!==void 0)t.applyMatrix4(e),t.needsUpdate=!0;let n=this.attributes.normal;if(n!==void 0){let s=new He().getNormalMatrix(e);n.applyNormalMatrix(s),n.needsUpdate=!0}let i=this.attributes.tangent;if(i!==void 0)i.transformDirection(e),i.needsUpdate=!0;if(this.boundingBox!==null)this.computeBoundingBox();if(this.boundingSphere!==null)this.computeBoundingSphere();return this._transformed=!0,this}applyQuaternion(e){return Hn.makeRotationFromQuaternion(e),this.applyMatrix4(Hn),this}rotateX(e){return Hn.makeRotationX(e),this.applyMatrix4(Hn),this}rotateY(e){return Hn.makeRotationY(e),this.applyMatrix4(Hn),this}rotateZ(e){return Hn.makeRotationZ(e),this.applyMatrix4(Hn),this}translate(e,t,n){return Hn.makeTranslation(e,t,n),this.applyMatrix4(Hn),this}scale(e,t,n){return Hn.makeScale(e,t,n),this.applyMatrix4(Hn),this}lookAt(e){return Il.lookAt(e),Il.updateMatrix(),this.applyMatrix4(Il.matrix),this}center(){return this.computeBoundingBox(),this.boundingBox.getCenter(nr).negate(),this.translate(nr.x,nr.y,nr.z),this}setFromPoints(e){let t=this.getAttribute("position");if(t===void 0){let n=[];for(let i=0,s=e.length;i<s;i++){let r=e[i];n.push(r.x,r.y,r.z||0)}this.setAttribute("position",new yt(n,3))}else{let n=Math.min(e.length,t.count);for(let i=0;i<n;i++){let s=e[i];t.setXYZ(i,s.x,s.y,s.z||0)}if(e.length>t.count)Be("BufferGeometry: Buffer size too small for points data. Use .dispose() and create a new geometry.");t.needsUpdate=!0}return this}computeBoundingBox(){if(this.boundingBox===null)this.boundingBox=new En;let e=this.attributes.position,t=this.morphAttributes.position;if(e&&e.isGLBufferAttribute){Ze("BufferGeometry.computeBoundingBox(): GLBufferAttribute requires a manual bounding box.",this),this.boundingBox.set(new A(-1/0,-1/0,-1/0),new A(1/0,1/0,1/0));return}if(e!==void 0){if(this.boundingBox.setFromBufferAttribute(e),t)for(let n=0,i=t.length;n<i;n++){let s=t[n];if(Rn.setFromBufferAttribute(s),this.morphTargetsRelative)nn.addVectors(this.boundingBox.min,Rn.min),this.boundingBox.expandByPoint(nn),nn.addVectors(this.boundingBox.max,Rn.max),this.boundingBox.expandByPoint(nn);else this.boundingBox.expandByPoint(Rn.min),this.boundingBox.expandByPoint(Rn.max)}}else this.boundingBox.makeEmpty();if(isNaN(this.boundingBox.min.x)||isNaN(this.boundingBox.min.y)||isNaN(this.boundingBox.min.z))Ze('BufferGeometry.computeBoundingBox(): Computed min/max have NaN values. The "position" attribute is likely to have NaN values.',this)}computeBoundingSphere(){if(this.boundingSphere===null)this.boundingSphere=new Nn;let e=this.attributes.position,t=this.morphAttributes.position;if(e&&e.isGLBufferAttribute){Ze("BufferGeometry.computeBoundingSphere(): GLBufferAttribute requires a manual bounding sphere.",this),this.boundingSphere.set(new A,1/0);return}if(e){let n=this.boundingSphere.center;if(Rn.setFromBufferAttribute(e),t)for(let s=0,r=t.length;s<r;s++){let o=t[s];if(Or.setFromBufferAttribute(o),this.morphTargetsRelative)nn.addVectors(Rn.min,Or.min),Rn.expandByPoint(nn),nn.addVectors(Rn.max,Or.max),Rn.expandByPoint(nn);else Rn.expandByPoint(Or.min),Rn.expandByPoint(Or.max)}Rn.getCenter(n);let i=0;for(let s=0,r=e.count;s<r;s++)nn.fromBufferAttribute(e,s),i=Math.max(i,n.distanceToSquared(nn));if(t)for(let s=0,r=t.length;s<r;s++){let o=t[s],a=this.morphTargetsRelative;for(let l=0,c=o.count;l<c;l++){if(nn.fromBufferAttribute(o,l),a)nr.fromBufferAttribute(e,l),nn.add(nr);i=Math.max(i,n.distanceToSquared(nn))}}if(this.boundingSphere.radius=Math.sqrt(i),isNaN(this.boundingSphere.radius))Ze('BufferGeometry.computeBoundingSphere(): Computed radius is NaN. The "position" attribute is likely to have NaN values.',this)}}computeTangents(){let e=this.index,t=this.attributes;if(e===null||t.position===void 0||t.normal===void 0||t.uv===void 0){Ze("BufferGeometry: .computeTangents() failed. Missing required attributes (index, position, normal or uv)");return}let{position:n,normal:i,uv:s}=t,r=this.getAttribute("tangent");if(r===void 0||r.count!==n.count)r=new Oe(new Float32Array(4*n.count),4),this.setAttribute("tangent",r);let o=[],a=[],l=new Uint8Array(n.count);for(let E=0;E<n.count;E++)o[E]=new A,a[E]=new A;let c=new A,u=new A,h=new A,d=new De,f=new De,p=new De,_=new A,m=new A;function g(E,R,U){l[E]=l[R]=l[U]=1,c.fromBufferAttribute(n,E),u.fromBufferAttribute(n,R),h.fromBufferAttribute(n,U),d.fromBufferAttribute(s,E),f.fromBufferAttribute(s,R),p.fromBufferAttribute(s,U),u.sub(c),h.sub(c),f.sub(d),p.sub(d);let P=1/(f.x*p.y-p.x*f.y);if(!isFinite(P))return;_.copy(u).multiplyScalar(p.y).addScaledVector(h,-f.y).multiplyScalar(P),m.copy(h).multiplyScalar(f.x).addScaledVector(u,-p.x).multiplyScalar(P),o[E].add(_),o[R].add(_),o[U].add(_),a[E].add(m),a[R].add(m),a[U].add(m)}let M=this.groups;if(M.length===0)M=[{start:0,count:e.count}];for(let E=0,R=M.length;E<R;++E){let U=M[E],{start:P,count:B}=U;for(let J=P,I=P+B;J<I;J+=3)g(e.getX(J+0),e.getX(J+1),e.getX(J+2))}let b=new A,y=new A,v=new A,S=new A;function x(E){v.fromBufferAttribute(i,E),S.copy(v);let R=o[E];b.copy(R),b.sub(v.multiplyScalar(v.dot(R))).normalize(),y.crossVectors(S,R);let P=y.dot(a[E])<0?-1:1;r.setXYZW(E,b.x,b.y,b.z,P)}for(let E=0,R=n.count;E<R;++E)if(l[E])x(E);this._transformed=!0}computeVertexNormals(){let e=this.index,t=this.getAttribute("position");if(t!==void 0){let n=this.getAttribute("normal");if(n===void 0||n.count!==t.count)n=new Oe(new Float32Array(t.count*3),3),this.setAttribute("normal",n);else for(let h=0,d=n.count;h<d;h++)n.setXYZ(h,0,0,0);let i=new A,s=new A,r=new A,o=new A,a=new A,l=new A,c=new A,u=new A;if(e)for(let h=0,d=e.count;h<d;h+=3){let f=e.getX(h+0),p=e.getX(h+1),_=e.getX(h+2);i.fromBufferAttribute(t,f),s.fromBufferAttribute(t,p),r.fromBufferAttribute(t,_),c.subVectors(r,s),u.subVectors(i,s),c.cross(u),o.fromBufferAttribute(n,f),a.fromBufferAttribute(n,p),l.fromBufferAttribute(n,_),o.add(c),a.add(c),l.add(c),n.setXYZ(f,o.x,o.y,o.z),n.setXYZ(p,a.x,a.y,a.z),n.setXYZ(_,l.x,l.y,l.z)}else for(let h=0,d=t.count;h<d;h+=3)i.fromBufferAttribute(t,h+0),s.fromBufferAttribute(t,h+1),r.fromBufferAttribute(t,h+2),c.subVectors(r,s),u.subVectors(i,s),c.cross(u),n.setXYZ(h+0,c.x,c.y,c.z),n.setXYZ(h+1,c.x,c.y,c.z),n.setXYZ(h+2,c.x,c.y,c.z);this.normalizeNormals(),n.needsUpdate=!0}}normalizeNormals(){let e=this.attributes.normal;for(let t=0,n=e.count;t<n;t++)nn.fromBufferAttribute(e,t),nn.normalize(),e.setXYZ(t,nn.x,nn.y,nn.z)}toNonIndexed(){function e(o,a){let{array:l,itemSize:c,normalized:u}=o,h=new l.constructor(a.length*c),d=0,f=0;for(let p=0,_=a.length;p<_;p++){if(o.isInterleavedBufferAttribute)d=a[p]*o.data.stride+o.offset;else d=a[p]*c;for(let m=0;m<c;m++)h[f++]=l[d++]}return new Oe(h,c,u)}if(this.index===null)return Be("BufferGeometry.toNonIndexed(): BufferGeometry is already non-indexed."),this;let t=new Ke,n=this.index.array,i=this.attributes;for(let o in i){let a=i[o],l=e(a,n);t.setAttribute(o,l)}let s=this.morphAttributes;for(let o in s){let a=[],l=s[o];for(let c=0,u=l.length;c<u;c++){let h=l[c],d=e(h,n);a.push(d)}t.morphAttributes[o]=a}t.morphTargetsRelative=this.morphTargetsRelative;let r=this.groups;for(let o=0,a=r.length;o<a;o++){let l=r[o];t.addGroup(l.start,l.count,l.materialIndex)}return t}toJSON(){let e={metadata:{version:4.7,type:"BufferGeometry",generator:"BufferGeometry.toJSON"}};if(e.uuid=this.uuid,e.type=this.parameters!==void 0&&this._transformed===!0?"BufferGeometry":this.type,e.name=this.name,Object.keys(this.userData).length>0)e.userData=this.userData;if(this.parameters!==void 0&&this._transformed!==!0){let a=this.parameters;for(let l in a)if(a[l]!==void 0)e[l]=a[l];return e}e.data={attributes:{}};let t=this.index;if(t!==null)e.data.index={type:t.array.constructor.name,array:Array.prototype.slice.call(t.array)};let n=this.attributes;for(let a in n){let l=n[a];e.data.attributes[a]=l.toJSON(e.data)}let i={},s=!1;for(let a in this.morphAttributes){let l=this.morphAttributes[a],c=[];for(let u=0,h=l.length;u<h;u++){let d=l[u];c.push(d.toJSON(e.data))}if(c.length>0)i[a]=c,s=!0}if(s)e.data.morphAttributes=i,e.data.morphTargetsRelative=this.morphTargetsRelative;let r=this.groups;if(r.length>0)e.data.groups=JSON.parse(JSON.stringify(r));let o=this.boundingSphere;if(o!==null)e.data.boundingSphere=o.toJSON();return e}clone(){return new this.constructor().copy(this)}copy(e){this.index=null,this.attributes={},this.morphAttributes={},this.groups=[],this.boundingBox=null,this.boundingSphere=null;let t={};this.name=e.name;let n=e.index;if(n!==null)this.setIndex(n.clone());let i=e.attributes;for(let l in i){let c=i[l];this.setAttribute(l,c.clone(t))}let s=e.morphAttributes;for(let l in s){let c=[],u=s[l];for(let h=0,d=u.length;h<d;h++)c.push(u[h].clone(t));this.morphAttributes[l]=c}this.morphTargetsRelative=e.morphTargetsRelative;let r=e.groups;for(let l=0,c=r.length;l<c;l++){let u=r[l];this.addGroup(u.start,u.count,u.materialIndex)}let o=e.boundingBox;if(o!==null)this.boundingBox=o.clone();let a=e.boundingSphere;if(a!==null)this.boundingSphere=a.clone();return this.drawRange.start=e.drawRange.start,this.drawRange.count=e.drawRange.count,this.userData=e.userData,this._transformed=e._transformed,this}dispose(){this.dispatchEvent({type:"dispose"})}}class ss{constructor(e,t){this.isInterleavedBuffer=!0,this.array=e,this.stride=t,this.count=e!==void 0?e.length/t:0,this.usage=35044,this.updateRanges=[],this.version=0,this.uuid=hi()}onUploadCallback(){}set needsUpdate(e){if(e===!0)this.version++}setUsage(e){return this.usage=e,this}addUpdateRange(e,t){this.updateRanges.push({start:e,count:t})}clearUpdateRanges(){this.updateRanges.length=0}copy(e){return this.array=new e.array.constructor(e.array),this.count=e.count,this.stride=e.stride,this.usage=e.usage,this}copyAt(e,t,n){e*=this.stride,n*=t.stride;for(let i=0,s=this.stride;i<s;i++)this.array[e+i]=t.array[n+i];return this}set(e,t=0){return this.array.set(e,t),this}clone(e){if(e.arrayBuffers===void 0)e.arrayBuffers={};let t=Xh(this.array);if(e.arrayBuffers[t]===void 0)e.arrayBuffers[t]=this.array.slice(0).buffer;let n=new this.array.constructor(e.arrayBuffers[t]),i=new this.constructor(n,this.stride);return i.setUsage(this.usage),i}onUpload(e){return this.onUploadCallback=e,this}toJSON(e){if(e.arrayBuffers===void 0)e.arrayBuffers={};let t=Xh(this.array);if(e.arrayBuffers[t]===void 0)e.arrayBuffers[t]=Array.from(new Uint32Array(this.array.slice(0).buffer));let n={uuid:this.uuid,buffer:t,type:this.array.constructor.name,stride:this.stride};return n.usage=this.usage,n}}function Xh(e){if(e.buffer._uuid===void 0)e.buffer._uuid=hi();if(e.byteOffset===0&&e.byteLength===e.buffer.byteLength)return e.buffer._uuid;return e.buffer._uuid+":"+e.byteOffset+":"+e.byteLength}var yn=new A;class Ii{constructor(e,t,n,i=!1){this.isInterleavedBufferAttribute=!0,this.name="",this.data=e,this.itemSize=t,this.offset=n,this.normalized=i,this._normalizationScale=e!==void 0?da(e.array):void 0}get count(){return this.data.count}get array(){return this.data.array}set needsUpdate(e){this.data.needsUpdate=e}applyMatrix4(e){for(let t=0,n=this.data.count;t<n;t++)yn.fromBufferAttribute(this,t),yn.applyMatrix4(e),this.setXYZ(t,yn.x,yn.y,yn.z);return this}applyNormalMatrix(e){for(let t=0,n=this.count;t<n;t++)yn.fromBufferAttribute(this,t),yn.applyNormalMatrix(e),this.setXYZ(t,yn.x,yn.y,yn.z);return this}transformDirection(e){for(let t=0,n=this.count;t<n;t++)yn.fromBufferAttribute(this,t),yn.transformDirection(e),this.setXYZ(t,yn.x,yn.y,yn.z);return this}getComponent(e,t){let n=this.array[e*this.data.stride+this.offset+t];if(this.normalized)n=this._denormalize(n);return n}setComponent(e,t,n){if(this.normalized)n=this._normalize(n);return this.data.array[e*this.data.stride+this.offset+t]=n,this}setX(e,t){if(this.normalized)t=this._normalize(t);return this.data.array[e*this.data.stride+this.offset]=t,this}setY(e,t){if(this.normalized)t=this._normalize(t);return this.data.array[e*this.data.stride+this.offset+1]=t,this}setZ(e,t){if(this.normalized)t=this._normalize(t);return this.data.array[e*this.data.stride+this.offset+2]=t,this}setW(e,t){if(this.normalized)t=this._normalize(t);return this.data.array[e*this.data.stride+this.offset+3]=t,this}getX(e){let t=this.data.array[e*this.data.stride+this.offset];if(this.normalized)t=this._denormalize(t);return t}getY(e){let t=this.data.array[e*this.data.stride+this.offset+1];if(this.normalized)t=this._denormalize(t);return t}getZ(e){let t=this.data.array[e*this.data.stride+this.offset+2];if(this.normalized)t=this._denormalize(t);return t}getW(e){let t=this.data.array[e*this.data.stride+this.offset+3];if(this.normalized)t=this._denormalize(t);return t}setXY(e,t,n){if(e=e*this.data.stride+this.offset,this.normalized)t=this._normalize(t),n=this._normalize(n);return this.data.array[e+0]=t,this.data.array[e+1]=n,this}setXYZ(e,t,n,i){if(e=e*this.data.stride+this.offset,this.normalized)t=this._normalize(t),n=this._normalize(n),i=this._normalize(i);return this.data.array[e+0]=t,this.data.array[e+1]=n,this.data.array[e+2]=i,this}setXYZW(e,t,n,i,s){if(e=e*this.data.stride+this.offset,this.normalized)t=this._normalize(t),n=this._normalize(n),i=this._normalize(i),s=this._normalize(s);return this.data.array[e+0]=t,this.data.array[e+1]=n,this.data.array[e+2]=i,this.data.array[e+3]=s,this}clone(e){if(e===void 0){Wr("InterleavedBufferAttribute.clone(): Cloning an interleaved buffer attribute will de-interleave buffer data.");let t=[];for(let n=0;n<this.count;n++){let i=n*this.data.stride+this.offset;for(let s=0;s<this.itemSize;s++)t.push(this.data.array[i+s])}return new Oe(new this.array.constructor(t),this.itemSize,this.normalized)}else{if(e.interleavedBuffers===void 0)e.interleavedBuffers={};if(e.interleavedBuffers[this.data.uuid]===void 0)e.interleavedBuffers[this.data.uuid]=this.data.clone(e);return new Ii(e.interleavedBuffers[this.data.uuid],this.itemSize,this.offset,this.normalized)}}toJSON(e){if(e===void 0){Wr("InterleavedBufferAttribute.toJSON(): Serializing an interleaved buffer attribute will de-interleave buffer data.");let t=[];for(let n=0;n<this.count;n++){let i=n*this.data.stride+this.offset;for(let s=0;s<this.itemSize;s++)t.push(this.data.array[i+s])}return{itemSize:this.itemSize,type:this.array.constructor.name,array:t,normalized:this.normalized}}else{if(e.interleavedBuffers===void 0)e.interleavedBuffers={};if(e.interleavedBuffers[this.data.uuid]===void 0)e.interleavedBuffers[this.data.uuid]=this.data.toJSON(e);return{isInterleavedBufferAttribute:!0,itemSize:this.itemSize,data:this.data.uuid,offset:this.offset,normalized:this.normalized}}}_denormalize(e){let t=this._normalizationScale;return t!==void 0?Math.max(e/t,-1):qc(e,this.data.array)}_normalize(e){let t=this._normalizationScale;return t!==void 0?Math.round(e*t):Yc(e,this.data.array)}}var Ll=new A,N0=new A,U0=new He;class Sn{constructor(e=new A(1,0,0),t=0){this.isPlane=!0,this.normal=e,this.constant=t}set(e,t){return this.normal.copy(e),this.constant=t,this}setComponents(e,t,n,i){return this.normal.set(e,t,n),this.constant=i,this}setFromNormalAndCoplanarPoint(e,t){return this.normal.copy(e),this.constant=-t.dot(this.normal),this}setFromCoplanarPoints(e,t,n){let i=Ll.subVectors(n,t).cross(N0.subVectors(e,t)).normalize();return this.setFromNormalAndCoplanarPoint(i,e),this}copy(e){return this.normal.copy(e.normal),this.constant=e.constant,this}normalize(){let e=1/this.normal.length();return this.normal.multiplyScalar(e),this.constant*=e,this}negate(){return this.constant*=-1,this.normal.negate(),this}distanceToPoint(e){return this.normal.dot(e)+this.constant}distanceToSphere(e){return this.distanceToPoint(e.center)-e.radius}projectPoint(e,t){return t.copy(e).addScaledVector(this.normal,-this.distanceToPoint(e))}intersectLine(e,t,n=!0){let i=e.delta(Ll),s=this.normal.dot(i);if(s===0){if(this.distanceToPoint(e.start)===0)return t.copy(e.start);return null}let r=-(e.start.dot(this.normal)+this.constant)/s;if(n===!0&&(r<0||r>1))return null;return t.copy(e.start).addScaledVector(i,r)}intersectsLine(e){let t=this.distanceToPoint(e.start),n=this.distanceToPoint(e.end);return t<0&&n>0||n<0&&t>0}intersectsBox(e){return e.intersectsPlane(this)}intersectsSphere(e){return e.intersectsPlane(this)}coplanarPoint(e){return e.copy(this.normal).multiplyScalar(-this.constant)}applyMatrix4(e,t){let n=t||U0.getNormalMatrix(e),i=this.coplanarPoint(Ll).applyMatrix4(e),s=this.normal.applyMatrix3(n).normalize();return this.constant=-i.dot(s),this}translate(e){return this.constant-=e.dot(this.normal),this}equals(e){return e.normal.equals(this.normal)&&e.constant===this.constant}clone(){return new this.constructor().copy(this)}toJSON(){return{normal:this.normal.toArray(),constant:this.constant}}fromJSON(e){return this.normal.fromArray(e.normal),this.constant=e.constant,this}}var D0=0;class vn extends ui{constructor(){super();this.isMaterial=!0,Object.defineProperty(this,"id",{value:D0++}),this.uuid=hi(),this.name="",this.type="Material",this.blending=1,this.side=0,this.vertexColors=!1,this.opacity=1,this.transparent=!1,this.alphaHash=!1,this.blendSrc=204,this.blendDst=205,this.blendEquation=100,this.blendSrcAlpha=null,this.blendDstAlpha=null,this.blendEquationAlpha=null,this.blendColor=new Se(0,0,0),this.blendAlpha=0,this.depthFunc=3,this.depthTest=!0,this.depthWrite=!0,this.stencilWriteMask=255,this.stencilFunc=519,this.stencilRef=0,this.stencilFuncMask=255,this.stencilFail=7680,this.stencilZFail=7680,this.stencilZPass=7680,this.stencilWrite=!1,this.clippingPlanes=null,this.clipIntersection=!1,this.clipShadows=!1,this.shadowSide=null,this.colorWrite=!0,this.precision=null,this.polygonOffset=!1,this.polygonOffsetFactor=0,this.polygonOffsetUnits=0,this.dithering=!1,this.alphaToCoverage=!1,this.premultipliedAlpha=!1,this.forceSinglePass=!1,this.allowOverride=!0,this.visible=!0,this.toneMapped=!0,this.userData={},this.version=0,this._alphaTest=0}get alphaTest(){return this._alphaTest}set alphaTest(e){if(this._alphaTest>0!==e>0)this.version++;this._alphaTest=e}onBeforeRender(){}onBeforeCompile(){}customProgramCacheKey(){return this.onBeforeCompile.toString()}setValues(e){if(e===void 0)return;for(let t in e){let n=e[t];if(n===void 0){Be(`Material: parameter '${t}' has value of undefined.`);continue}let i=this[t];if(i===void 0){Be(`Material: '${t}' is not a property of THREE.${this.type}.`);continue}if(i&&i.isColor)i.set(n);else if(i&&i.isVector2&&(n&&n.isVector2)||i&&i.isEuler&&(n&&n.isEuler)||i&&i.isVector3&&(n&&n.isVector3))i.copy(n);else this[t]=n}}toJSON(e){let t=e===void 0||typeof e==="string";if(t)e={textures:{},images:{}};let n={metadata:{version:4.7,type:"Material",generator:"Material.toJSON"}};if(n.uuid=this.uuid,n.type=this.type,n.blending=this.blending,n.side=this.side,n.shadowSide=this.shadowSide,n.vertexColors=this.vertexColors,n.opacity=this.opacity,n.transparent=this.transparent,n.blendSrc=this.blendSrc,n.blendDst=this.blendDst,n.blendEquation=this.blendEquation,n.blendSrcAlpha=this.blendSrcAlpha,n.blendDstAlpha=this.blendDstAlpha,n.blendEquationAlpha=this.blendEquationAlpha,n.blendColor=this.blendColor.getHex(),n.blendAlpha=this.blendAlpha,n.depthFunc=this.depthFunc,n.depthTest=this.depthTest,n.depthWrite=this.depthWrite,n.colorWrite=this.colorWrite,n.clipIntersection=this.clipIntersection,n.clipShadows=this.clipShadows,n.stencilWriteMask=this.stencilWriteMask,n.stencilFunc=this.stencilFunc,n.stencilRef=this.stencilRef,n.stencilFuncMask=this.stencilFuncMask,n.stencilFail=this.stencilFail,n.stencilZFail=this.stencilZFail,n.stencilZPass=this.stencilZPass,n.stencilWrite=this.stencilWrite,n.polygonOffset=this.polygonOffset,n.polygonOffsetFactor=this.polygonOffsetFactor,n.polygonOffsetUnits=this.polygonOffsetUnits,n.dithering=this.dithering,n.alphaTest=this.alphaTest,n.alphaHash=this.alphaHash,n.alphaToCoverage=this.alphaToCoverage,n.premultipliedAlpha=this.premultipliedAlpha,n.forceSinglePass=this.forceSinglePass,n.allowOverride=this.allowOverride,n.visible=this.visible,n.toneMapped=this.toneMapped,n.name=this.name,this.color&&this.color.isColor)n.color=this.color.getHex();if(this.roughness!==void 0)n.roughness=this.roughness;if(this.metalness!==void 0)n.metalness=this.metalness;if(this.sheen!==void 0)n.sheen=this.sheen;if(this.sheenColor&&this.sheenColor.isColor)n.sheenColor=this.sheenColor.getHex();if(this.sheenRoughness!==void 0)n.sheenRoughness=this.sheenRoughness;if(this.emissive&&this.emissive.isColor)n.emissive=this.emissive.getHex();if(this.emissiveIntensity!==void 0)n.emissiveIntensity=this.emissiveIntensity;if(this.specular&&this.specular.isColor)n.specular=this.specular.getHex();if(this.specularIntensity!==void 0)n.specularIntensity=this.specularIntensity;if(this.specularColor&&this.specularColor.isColor)n.specularColor=this.specularColor.getHex();if(this.shininess!==void 0)n.shininess=this.shininess;if(this.clearcoat!==void 0)n.clearcoat=this.clearcoat;if(this.clearcoatRoughness!==void 0)n.clearcoatRoughness=this.clearcoatRoughness;if(this.diffuseRoughness!==void 0)n.diffuseRoughness=this.diffuseRoughness;if(this.diffuseRoughnessMap&&this.diffuseRoughnessMap.isTexture)n.diffuseRoughnessMap=this.diffuseRoughnessMap.toJSON(e).uuid;if(this.clearcoatMap&&this.clearcoatMap.isTexture)n.clearcoatMap=this.clearcoatMap.toJSON(e).uuid;if(this.clearcoatRoughnessMap&&this.clearcoatRoughnessMap.isTexture)n.clearcoatRoughnessMap=this.clearcoatRoughnessMap.toJSON(e).uuid;if(this.clearcoatNormalMap&&this.clearcoatNormalMap.isTexture)n.clearcoatNormalMap=this.clearcoatNormalMap.toJSON(e).uuid,n.clearcoatNormalScale=this.clearcoatNormalScale.toArray();if(this.sheenColorMap&&this.sheenColorMap.isTexture)n.sheenColorMap=this.sheenColorMap.toJSON(e).uuid;if(this.sheenRoughnessMap&&this.sheenRoughnessMap.isTexture)n.sheenRoughnessMap=this.sheenRoughnessMap.toJSON(e).uuid;if(this.dispersion!==void 0)n.dispersion=this.dispersion;if(this.retroreflectivity!==void 0)n.retroreflectivity=this.retroreflectivity;if(this.iridescence!==void 0)n.iridescence=this.iridescence;if(this.iridescenceIOR!==void 0)n.iridescenceIOR=this.iridescenceIOR;if(this.iridescenceThicknessMinimum!==void 0)n.iridescenceThicknessMinimum=this.iridescenceThicknessMinimum;if(this.iridescenceThicknessMaximum!==void 0)n.iridescenceThicknessMaximum=this.iridescenceThicknessMaximum;if(this.iridescenceMap&&this.iridescenceMap.isTexture)n.iridescenceMap=this.iridescenceMap.toJSON(e).uuid;if(this.iridescenceThicknessMap&&this.iridescenceThicknessMap.isTexture)n.iridescenceThicknessMap=this.iridescenceThicknessMap.toJSON(e).uuid;if(this.anisotropy!==void 0)n.anisotropy=this.anisotropy;if(this.anisotropyRotation!==void 0)n.anisotropyRotation=this.anisotropyRotation;if(this.anisotropyMap&&this.anisotropyMap.isTexture)n.anisotropyMap=this.anisotropyMap.toJSON(e).uuid;if(this.map&&this.map.isTexture)n.map=this.map.toJSON(e).uuid;if(this.matcap&&this.matcap.isTexture)n.matcap=this.matcap.toJSON(e).uuid;if(this.alphaMap&&this.alphaMap.isTexture)n.alphaMap=this.alphaMap.toJSON(e).uuid;if(this.lightMap&&this.lightMap.isTexture)n.lightMap=this.lightMap.toJSON(e).uuid,n.lightMapIntensity=this.lightMapIntensity;if(this.aoMap&&this.aoMap.isTexture)n.aoMap=this.aoMap.toJSON(e).uuid,n.aoMapIntensity=this.aoMapIntensity;if(this.bumpMap&&this.bumpMap.isTexture)n.bumpMap=this.bumpMap.toJSON(e).uuid,n.bumpScale=this.bumpScale;if(this.normalMap&&this.normalMap.isTexture)n.normalMap=this.normalMap.toJSON(e).uuid,n.normalMapType=this.normalMapType,n.normalScale=this.normalScale.toArray();if(this.displacementMap&&this.displacementMap.isTexture)n.displacementMap=this.displacementMap.toJSON(e).uuid,n.displacementScale=this.displacementScale,n.displacementBias=this.displacementBias;if(this.roughnessMap&&this.roughnessMap.isTexture)n.roughnessMap=this.roughnessMap.toJSON(e).uuid;if(this.metalnessMap&&this.metalnessMap.isTexture)n.metalnessMap=this.metalnessMap.toJSON(e).uuid;if(this.emissiveMap&&this.emissiveMap.isTexture)n.emissiveMap=this.emissiveMap.toJSON(e).uuid;if(this.specularMap&&this.specularMap.isTexture)n.specularMap=this.specularMap.toJSON(e).uuid;if(this.specularIntensityMap&&this.specularIntensityMap.isTexture)n.specularIntensityMap=this.specularIntensityMap.toJSON(e).uuid;if(this.specularColorMap&&this.specularColorMap.isTexture)n.specularColorMap=this.specularColorMap.toJSON(e).uuid;if(this.envMap&&this.envMap.isTexture){if(n.envMap=this.envMap.toJSON(e).uuid,this.combine!==void 0)n.combine=this.combine}if(this.envMapRotation!==void 0)n.envMapRotation=this.envMapRotation.toArray();if(this.envMapIntensity!==void 0)n.envMapIntensity=this.envMapIntensity;if(this.reflectivity!==void 0)n.reflectivity=this.reflectivity;if(this.refractionRatio!==void 0)n.refractionRatio=this.refractionRatio;if(this.gradientMap&&this.gradientMap.isTexture)n.gradientMap=this.gradientMap.toJSON(e).uuid;if(this.transmission!==void 0)n.transmission=this.transmission;if(this.transmissionMap&&this.transmissionMap.isTexture)n.transmissionMap=this.transmissionMap.toJSON(e).uuid;if(this.thickness!==void 0)n.thickness=this.thickness;if(this.thicknessMap&&this.thicknessMap.isTexture)n.thicknessMap=this.thicknessMap.toJSON(e).uuid;if(this.attenuationDistance!==void 0)n.attenuationDistance=this.attenuationDistance;if(this.attenuationColor!==void 0)n.attenuationColor=this.attenuationColor.getHex();if(this.size!==void 0)n.size=this.size;if(this.sizeAttenuation!==void 0)n.sizeAttenuation=this.sizeAttenuation;if(Array.isArray(this.clippingPlanes)&&this.clippingPlanes.length>0)n.clippingPlanes=this.clippingPlanes.map((s)=>s.toJSON());if(this.rotation!==void 0)n.rotation=this.rotation;if(this.depthPacking!==void 0)n.depthPacking=this.depthPacking;if(this.linewidth!==void 0)n.linewidth=this.linewidth;if(this.linecap!==void 0)n.linecap=this.linecap;if(this.linejoin!==void 0)n.linejoin=this.linejoin;if(this.dashSize!==void 0)n.dashSize=this.dashSize;if(this.gapSize!==void 0)n.gapSize=this.gapSize;if(this.scale!==void 0)n.scale=this.scale;if(this.wireframe!==void 0)n.wireframe=this.wireframe;if(this.wireframeLinewidth!==void 0)n.wireframeLinewidth=this.wireframeLinewidth;if(this.wireframeLinecap!==void 0)n.wireframeLinecap=this.wireframeLinecap;if(this.wireframeLinejoin!==void 0)n.wireframeLinejoin=this.wireframeLinejoin;if(this.flatShading!==void 0)n.flatShading=this.flatShading;if(this.fog!==void 0)n.fog=this.fog;if(Object.keys(this.userData).length>0)n.userData=this.userData;function i(s){let r=[];for(let o in s){let a=s[o];delete a.metadata,r.push(a)}return r}if(t){let s=i(e.textures),r=i(e.images);if(s.length>0)n.textures=s;if(r.length>0)n.images=r}return n}fromJSON(e,t){if(e.uuid!==void 0)this.uuid=e.uuid;if(e.name!==void 0)this.name=e.name;if(e.color!==void 0&&this.color!==void 0)this.color.setHex(e.color);if(e.roughness!==void 0)this.roughness=e.roughness;if(e.metalness!==void 0)this.metalness=e.metalness;if(e.sheen!==void 0)this.sheen=e.sheen;if(e.sheenColor!==void 0)this.sheenColor=new Se().setHex(e.sheenColor);if(e.sheenRoughness!==void 0)this.sheenRoughness=e.sheenRoughness;if(e.emissive!==void 0&&this.emissive!==void 0)this.emissive.setHex(e.emissive);if(e.specular!==void 0&&this.specular!==void 0)this.specular.setHex(e.specular);if(e.specularIntensity!==void 0)this.specularIntensity=e.specularIntensity;if(e.specularColor!==void 0&&this.specularColor!==void 0)this.specularColor.setHex(e.specularColor);if(e.shininess!==void 0)this.shininess=e.shininess;if(e.clearcoat!==void 0)this.clearcoat=e.clearcoat;if(e.clearcoatRoughness!==void 0)this.clearcoatRoughness=e.clearcoatRoughness;if(e.diffuseRoughness!==void 0)this.diffuseRoughness=e.diffuseRoughness;if(e.dispersion!==void 0)this.dispersion=e.dispersion;if(e.retroreflectivity!==void 0)this.retroreflectivity=e.retroreflectivity;if(e.iridescence!==void 0)this.iridescence=e.iridescence;if(e.iridescenceIOR!==void 0)this.iridescenceIOR=e.iridescenceIOR;if(e.iridescenceThicknessMinimum!==void 0)this.iridescenceThicknessMinimum=e.iridescenceThicknessMinimum;if(e.iridescenceThicknessMaximum!==void 0)this.iridescenceThicknessMaximum=e.iridescenceThicknessMaximum;if(e.iridescenceThicknessRange!==void 0)this.iridescenceThicknessMinimum=e.iridescenceThicknessRange[0],this.iridescenceThicknessMaximum=e.iridescenceThicknessRange[1];if(e.transmission!==void 0)this.transmission=e.transmission;if(e.thickness!==void 0)this.thickness=e.thickness;if(e.attenuationDistance!==void 0)this.attenuationDistance=e.attenuationDistance;if(e.attenuationColor!==void 0&&this.attenuationColor!==void 0)this.attenuationColor.setHex(e.attenuationColor);if(e.anisotropy!==void 0)this.anisotropy=e.anisotropy;if(e.anisotropyRotation!==void 0)this.anisotropyRotation=e.anisotropyRotation;if(e.fog!==void 0)this.fog=e.fog;if(e.flatShading!==void 0)this.flatShading=e.flatShading;if(e.blending!==void 0)this.blending=e.blending;if(e.combine!==void 0)this.combine=e.combine;if(e.side!==void 0)this.side=e.side;if(e.shadowSide!==void 0)this.shadowSide=e.shadowSide;if(e.opacity!==void 0)this.opacity=e.opacity;if(e.transparent!==void 0)this.transparent=e.transparent;if(e.alphaTest!==void 0)this.alphaTest=e.alphaTest;if(e.alphaHash!==void 0)this.alphaHash=e.alphaHash;if(e.depthFunc!==void 0)this.depthFunc=e.depthFunc;if(e.depthTest!==void 0)this.depthTest=e.depthTest;if(e.depthWrite!==void 0)this.depthWrite=e.depthWrite;if(e.colorWrite!==void 0)this.colorWrite=e.colorWrite;if(e.clippingPlanes!==void 0)this.clippingPlanes=e.clippingPlanes.map((n)=>new Sn().fromJSON(n));if(e.clipIntersection!==void 0)this.clipIntersection=e.clipIntersection;if(e.clipShadows!==void 0)this.clipShadows=e.clipShadows;if(e.depthPacking!==void 0)this.depthPacking=e.depthPacking;if(e.blendSrc!==void 0)this.blendSrc=e.blendSrc;if(e.blendDst!==void 0)this.blendDst=e.blendDst;if(e.blendEquation!==void 0)this.blendEquation=e.blendEquation;if(e.blendSrcAlpha!==void 0)this.blendSrcAlpha=e.blendSrcAlpha;if(e.blendDstAlpha!==void 0)this.blendDstAlpha=e.blendDstAlpha;if(e.blendEquationAlpha!==void 0)this.blendEquationAlpha=e.blendEquationAlpha;if(e.blendColor!==void 0&&this.blendColor!==void 0)this.blendColor.setHex(e.blendColor);if(e.blendAlpha!==void 0)this.blendAlpha=e.blendAlpha;if(e.stencilWriteMask!==void 0)this.stencilWriteMask=e.stencilWriteMask;if(e.stencilFunc!==void 0)this.stencilFunc=e.stencilFunc;if(e.stencilRef!==void 0)this.stencilRef=e.stencilRef;if(e.stencilFuncMask!==void 0)this.stencilFuncMask=e.stencilFuncMask;if(e.stencilFail!==void 0)this.stencilFail=e.stencilFail;if(e.stencilZFail!==void 0)this.stencilZFail=e.stencilZFail;if(e.stencilZPass!==void 0)this.stencilZPass=e.stencilZPass;if(e.stencilWrite!==void 0)this.stencilWrite=e.stencilWrite;if(e.wireframe!==void 0)this.wireframe=e.wireframe;if(e.wireframeLinewidth!==void 0)this.wireframeLinewidth=e.wireframeLinewidth;if(e.wireframeLinecap!==void 0)this.wireframeLinecap=e.wireframeLinecap;if(e.wireframeLinejoin!==void 0)this.wireframeLinejoin=e.wireframeLinejoin;if(e.rotation!==void 0)this.rotation=e.rotation;if(e.linewidth!==void 0)this.linewidth=e.linewidth;if(e.linecap!==void 0)this.linecap=e.linecap;if(e.linejoin!==void 0)this.linejoin=e.linejoin;if(e.dashSize!==void 0)this.dashSize=e.dashSize;if(e.gapSize!==void 0)this.gapSize=e.gapSize;if(e.scale!==void 0)this.scale=e.scale;if(e.polygonOffset!==void 0)this.polygonOffset=e.polygonOffset;if(e.polygonOffsetFactor!==void 0)this.polygonOffsetFactor=e.polygonOffsetFactor;if(e.polygonOffsetUnits!==void 0)this.polygonOffsetUnits=e.polygonOffsetUnits;if(e.dithering!==void 0)this.dithering=e.dithering;if(e.alphaToCoverage!==void 0)this.alphaToCoverage=e.alphaToCoverage;if(e.premultipliedAlpha!==void 0)this.premultipliedAlpha=e.premultipliedAlpha;if(e.forceSinglePass!==void 0)this.forceSinglePass=e.forceSinglePass;if(e.allowOverride!==void 0)this.allowOverride=e.allowOverride;if(e.visible!==void 0)this.visible=e.visible;if(e.toneMapped!==void 0)this.toneMapped=e.toneMapped;if(e.userData!==void 0)this.userData=e.userData;if(e.vertexColors!==void 0)if(typeof e.vertexColors==="number")this.vertexColors=e.vertexColors>0;else this.vertexColors=e.vertexColors;if(e.size!==void 0)this.size=e.size;if(e.sizeAttenuation!==void 0)this.sizeAttenuation=e.sizeAttenuation;if(e.map!==void 0)this.map=t[e.map]||null;if(e.matcap!==void 0)this.matcap=t[e.matcap]||null;if(e.alphaMap!==void 0)this.alphaMap=t[e.alphaMap]||null;if(e.bumpMap!==void 0)this.bumpMap=t[e.bumpMap]||null;if(e.bumpScale!==void 0)this.bumpScale=e.bumpScale;if(e.normalMap!==void 0)this.normalMap=t[e.normalMap]||null;if(e.normalMapType!==void 0)this.normalMapType=e.normalMapType;if(e.normalScale!==void 0){let n=e.normalScale;if(Array.isArray(n)===!1)n=[n,n];this.normalScale=new De().fromArray(n)}if(e.displacementMap!==void 0)this.displacementMap=t[e.displacementMap]||null;if(e.displacementScale!==void 0)this.displacementScale=e.displacementScale;if(e.displacementBias!==void 0)this.displacementBias=e.displacementBias;if(e.roughnessMap!==void 0)this.roughnessMap=t[e.roughnessMap]||null;if(e.metalnessMap!==void 0)this.metalnessMap=t[e.metalnessMap]||null;if(e.emissiveMap!==void 0)this.emissiveMap=t[e.emissiveMap]||null;if(e.emissiveIntensity!==void 0)this.emissiveIntensity=e.emissiveIntensity;if(e.specularMap!==void 0)this.specularMap=t[e.specularMap]||null;if(e.specularIntensityMap!==void 0)this.specularIntensityMap=t[e.specularIntensityMap]||null;if(e.specularColorMap!==void 0)this.specularColorMap=t[e.specularColorMap]||null;if(e.envMap!==void 0)this.envMap=t[e.envMap]||null;if(e.envMapRotation!==void 0)this.envMapRotation.fromArray(e.envMapRotation);if(e.envMapIntensity!==void 0)this.envMapIntensity=e.envMapIntensity;if(e.reflectivity!==void 0)this.reflectivity=e.reflectivity;if(e.refractionRatio!==void 0)this.refractionRatio=e.refractionRatio;if(e.lightMap!==void 0)this.lightMap=t[e.lightMap]||null;if(e.lightMapIntensity!==void 0)this.lightMapIntensity=e.lightMapIntensity;if(e.aoMap!==void 0)this.aoMap=t[e.aoMap]||null;if(e.aoMapIntensity!==void 0)this.aoMapIntensity=e.aoMapIntensity;if(e.gradientMap!==void 0)this.gradientMap=t[e.gradientMap]||null;if(e.clearcoatMap!==void 0)this.clearcoatMap=t[e.clearcoatMap]||null;if(e.clearcoatRoughnessMap!==void 0)this.clearcoatRoughnessMap=t[e.clearcoatRoughnessMap]||null;if(e.clearcoatNormalMap!==void 0)this.clearcoatNormalMap=t[e.clearcoatNormalMap]||null;if(e.clearcoatNormalScale!==void 0)this.clearcoatNormalScale=new De().fromArray(e.clearcoatNormalScale);if(e.diffuseRoughnessMap!==void 0)this.diffuseRoughnessMap=t[e.diffuseRoughnessMap]||null;if(e.iridescenceMap!==void 0)this.iridescenceMap=t[e.iridescenceMap]||null;if(e.iridescenceThicknessMap!==void 0)this.iridescenceThicknessMap=t[e.iridescenceThicknessMap]||null;if(e.transmissionMap!==void 0)this.transmissionMap=t[e.transmissionMap]||null;if(e.thicknessMap!==void 0)this.thicknessMap=t[e.thicknessMap]||null;if(e.anisotropyMap!==void 0)this.anisotropyMap=t[e.anisotropyMap]||null;if(e.sheenColorMap!==void 0)this.sheenColorMap=t[e.sheenColorMap]||null;if(e.sheenRoughnessMap!==void 0)this.sheenRoughnessMap=t[e.sheenRoughnessMap]||null;return this}clone(){return new this.constructor().copy(this)}copy(e){this.name=e.name,this.blending=e.blending,this.side=e.side,this.vertexColors=e.vertexColors,this.opacity=e.opacity,this.transparent=e.transparent,this.blendSrc=e.blendSrc,this.blendDst=e.blendDst,this.blendEquation=e.blendEquation,this.blendSrcAlpha=e.blendSrcAlpha,this.blendDstAlpha=e.blendDstAlpha,this.blendEquationAlpha=e.blendEquationAlpha,this.blendColor.copy(e.blendColor),this.blendAlpha=e.blendAlpha,this.depthFunc=e.depthFunc,this.depthTest=e.depthTest,this.depthWrite=e.depthWrite,this.stencilWriteMask=e.stencilWriteMask,this.stencilFunc=e.stencilFunc,this.stencilRef=e.stencilRef,this.stencilFuncMask=e.stencilFuncMask,this.stencilFail=e.stencilFail,this.stencilZFail=e.stencilZFail,this.stencilZPass=e.stencilZPass,this.stencilWrite=e.stencilWrite;let t=e.clippingPlanes,n=null;if(t!==null){let i=t.length;n=Array(i);for(let s=0;s!==i;++s)n[s]=t[s].clone()}return this.clippingPlanes=n,this.clipIntersection=e.clipIntersection,this.clipShadows=e.clipShadows,this.shadowSide=e.shadowSide,this.colorWrite=e.colorWrite,this.precision=e.precision,this.polygonOffset=e.polygonOffset,this.polygonOffsetFactor=e.polygonOffsetFactor,this.polygonOffsetUnits=e.polygonOffsetUnits,this.dithering=e.dithering,this.alphaTest=e.alphaTest,this.alphaHash=e.alphaHash,this.alphaToCoverage=e.alphaToCoverage,this.premultipliedAlpha=e.premultipliedAlpha,this.forceSinglePass=e.forceSinglePass,this.allowOverride=e.allowOverride,this.visible=e.visible,this.toneMapped=e.toneMapped,this.userData=JSON.parse(JSON.stringify(e.userData)),this}dispose(){this.dispatchEvent({type:"dispose"})}set needsUpdate(e){if(e===!0)this.version++}}var Ti=new A,Nl=new A,Bo=new A,ko=new A;class Li{constructor(e=new A,t=new A(0,0,-1)){this.origin=e,this.direction=t}set(e,t){return this.origin.copy(e),this.direction.copy(t),this}copy(e){return this.origin.copy(e.origin),this.direction.copy(e.direction),this}at(e,t){return t.copy(this.origin).addScaledVector(this.direction,e)}lookAt(e){return this.direction.copy(e).sub(this.origin).normalize(),this}recast(e){return this.origin.copy(this.at(e,Ti)),this}closestPointToPoint(e,t){t.subVectors(e,this.origin);let n=t.dot(this.direction);if(n<0)return t.copy(this.origin);return t.copy(this.origin).addScaledVector(this.direction,n)}distanceToPoint(e){return Math.sqrt(this.distanceSqToPoint(e))}distanceSqToPoint(e){let t=Ti.subVectors(e,this.origin).dot(this.direction);if(t<0)return this.origin.distanceToSquared(e);return Ti.copy(this.origin).addScaledVector(this.direction,t),Ti.distanceToSquared(e)}distanceSqToSegment(e,t,n,i){Nl.copy(e).add(t).multiplyScalar(0.5),Bo.copy(t).sub(e).normalize(),ko.copy(this.origin).sub(Nl);let s=e.distanceTo(t)*0.5,r=-this.direction.dot(Bo),o=ko.dot(this.direction),a=-ko.dot(Bo),l=ko.lengthSq(),c=Math.abs(1-r*r),u,h,d,f;if(c>0)if(u=r*a-o,h=r*o-a,f=s*c,u>=0)if(h>=-f)if(h<=f){let p=1/c;u*=p,h*=p,d=u*(u+r*h+2*o)+h*(r*u+h+2*a)+l}else h=s,u=Math.max(0,-(r*h+o)),d=-u*u+h*(h+2*a)+l;else h=-s,u=Math.max(0,-(r*h+o)),d=-u*u+h*(h+2*a)+l;else if(h<=-f)u=Math.max(0,-(-r*s+o)),h=u>0?-s:Math.min(Math.max(-s,-a),s),d=-u*u+h*(h+2*a)+l;else if(h<=f)u=0,h=Math.min(Math.max(-s,-a),s),d=h*(h+2*a)+l;else u=Math.max(0,-(r*s+o)),h=u>0?s:Math.min(Math.max(-s,-a),s),d=-u*u+h*(h+2*a)+l;else h=r>0?-s:s,u=Math.max(0,-(r*h+o)),d=-u*u+h*(h+2*a)+l;if(n)n.copy(this.origin).addScaledVector(this.direction,u);if(i)i.copy(Nl).addScaledVector(Bo,h);return d}intersectSphere(e,t){if(e.radius<0)return null;Ti.subVectors(e.center,this.origin);let n=Ti.dot(this.direction),i=Ti.dot(Ti)-n*n,s=e.radius*e.radius;if(i>s)return null;let r=Math.sqrt(s-i),o=n-r,a=n+r;if(a<0)return null;if(o<0)return this.at(a,t);return this.at(o,t)}intersectsSphere(e){if(e.radius<0)return!1;return this.distanceSqToPoint(e.center)<=e.radius*e.radius}distanceToPlane(e){let t=e.normal.dot(this.direction);if(t===0){if(e.distanceToPoint(this.origin)===0)return 0;return null}let n=-(this.origin.dot(e.normal)+e.constant)/t;return n>=0?n:null}intersectPlane(e,t){let n=this.distanceToPlane(e);if(n===null)return null;return this.at(n,t)}intersectsPlane(e){let t=e.distanceToPoint(this.origin);if(t===0)return!0;if(e.normal.dot(this.direction)*t<0)return!0;return!1}intersectBox(e,t){let n,i,s,r,o,a,l=1/this.direction.x,c=1/this.direction.y,u=1/this.direction.z,h=this.origin;if(l>=0)n=(e.min.x-h.x)*l,i=(e.max.x-h.x)*l;else n=(e.max.x-h.x)*l,i=(e.min.x-h.x)*l;if(c>=0)s=(e.min.y-h.y)*c,r=(e.max.y-h.y)*c;else s=(e.max.y-h.y)*c,r=(e.min.y-h.y)*c;if(n>r||s>i)return null;if(s>n||isNaN(n))n=s;if(r<i||isNaN(i))i=r;if(u>=0)o=(e.min.z-h.z)*u,a=(e.max.z-h.z)*u;else o=(e.max.z-h.z)*u,a=(e.min.z-h.z)*u;if(n>a||o>i)return null;if(o>n||n!==n)n=o;if(a<i||i!==i)i=a;if(i<0)return null;return this.at(n>=0?n:i,t)}intersectsBox(e){return this.intersectBox(e,Ti)!==null}intersectTriangle(e,t,n,i,s){let r=this.origin,o=this.direction,{x:a,y:l,z:c}=o,u=e.x-r.x,h=e.y-r.y,d=e.z-r.z,f=t.x-r.x,p=t.y-r.y,_=t.z-r.z,m=n.x-r.x,g=n.y-r.y,M=n.z-r.z,b=Math.abs(a),y=Math.abs(l),v=Math.abs(c),S,x,E,R,U,P,B,J,I,ee,K,O;if(b>=y&&b>=v)if(E=a,P=u,I=f,O=m,a>=0)S=l,x=c,R=h,U=d,B=p,J=_,ee=g,K=M;else S=c,x=l,R=d,U=h,B=_,J=p,ee=M,K=g;else if(y>=v)if(E=l,P=h,I=p,O=g,l>=0)S=c,x=a,R=d,U=u,B=_,J=f,ee=M,K=m;else S=a,x=c,R=u,U=d,B=f,J=_,ee=m,K=M;else if(E=c,P=d,I=_,O=M,c>=0)S=a,x=l,R=u,U=h,B=f,J=p,ee=m,K=g;else S=l,x=a,R=h,U=u,B=p,J=f,ee=g,K=m;if(E===0)return null;let ae=S/E,X=x/E,G=1/E,ie=R-ae*P,be=U-X*P,te=B-ae*I,re=J-X*I,ue=ee-ae*O,Ce=K-X*O,Ne=ue*re-Ce*te,Te=ie*Ce-be*ue,lt=te*be-re*ie;if(i){if(Ne<0||Te<0||lt<0)return null}else if((Ne<0||Te<0||lt<0)&&(Ne>0||Te>0||lt>0))return null;let Qe=Ne+Te+lt;if(Qe===0)return null;let Xe=G*(Ne*P+Te*I+lt*O);if(Qe>0?Xe<0:Xe>0)return null;return this.at(Xe/Qe,s)}applyMatrix4(e){return this.origin.applyMatrix4(e),this.direction.transformDirection(e),this}equals(e){return e.origin.equals(this.origin)&&e.direction.equals(this.direction)}clone(){return new this.constructor().copy(this)}}class jt extends vn{constructor(e){super();this.isMeshBasicMaterial=!0,this.type="MeshBasicMaterial",this.color=new Se(16777215),this.map=null,this.lightMap=null,this.lightMapIntensity=1,this.aoMap=null,this.aoMapIntensity=1,this.specularMap=null,this.alphaMap=null,this.envMap=null,this.envMapRotation=new fn,this.combine=0,this.reflectivity=1,this.refractionRatio=0.98,this.wireframe=!1,this.wireframeLinewidth=1,this.wireframeLinecap="round",this.wireframeLinejoin="round",this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.color.copy(e.color),this.map=e.map,this.lightMap=e.lightMap,this.lightMapIntensity=e.lightMapIntensity,this.aoMap=e.aoMap,this.aoMapIntensity=e.aoMapIntensity,this.specularMap=e.specularMap,this.alphaMap=e.alphaMap,this.envMap=e.envMap,this.envMapRotation.copy(e.envMapRotation),this.combine=e.combine,this.reflectivity=e.reflectivity,this.refractionRatio=e.refractionRatio,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.wireframeLinecap=e.wireframeLinecap,this.wireframeLinejoin=e.wireframeLinejoin,this.fog=e.fog,this}}var qh=new Re,vs=new Li,Ho=new Nn,Yh=new A,zo=new A,Vo=new A,Go=new A,Ul=new A,Wo=new A,Zh=new A,Xo=new A;class Rt extends ot{constructor(e=new Ke,t=new jt){super();this.isMesh=!0,this.type="Mesh",this.geometry=e,this.material=t,this.morphTargetDictionary=void 0,this.morphTargetInfluences=void 0,this.count=1,this.updateMorphTargets()}copy(e,t){if(super.copy(e,t),e.morphTargetInfluences!==void 0)this.morphTargetInfluences=e.morphTargetInfluences.slice();else this.morphTargetInfluences=void 0;if(e.morphTargetDictionary!==void 0)this.morphTargetDictionary=Object.assign({},e.morphTargetDictionary);else this.morphTargetDictionary=void 0;return this.material=Array.isArray(e.material)?e.material.slice():e.material,this.geometry=e.geometry,this}updateMorphTargets(){let t=this.geometry.morphAttributes,n=Object.keys(t);if(n.length>0){let i=t[n[0]];if(i!==void 0){this.morphTargetInfluences=[],this.morphTargetDictionary={};for(let s=0,r=i.length;s<r;s++){let o=i[s].name||String(s);this.morphTargetInfluences.push(0),this.morphTargetDictionary[o]=s}}}}getVertexPosition(e,t){let n=this.geometry,i=n.attributes.position,s=n.morphAttributes.position,r=n.morphTargetsRelative;t.fromBufferAttribute(i,e);let o=this.morphTargetInfluences;if(s&&o){Wo.set(0,0,0);for(let a=0,l=s.length;a<l;a++){let c=o[a],u=s[a];if(c===0)continue;if(Ul.fromBufferAttribute(u,e),r)Wo.addScaledVector(Ul,c);else Wo.addScaledVector(Ul.sub(t),c)}t.add(Wo)}return t}intersectsFrustum(e){return e.intersectsObject(this)}raycast(e,t){let n=this.geometry,i=this.material,s=this.matrixWorld;if(i===void 0)return;if(n.boundingSphere===null)n.computeBoundingSphere();if(Ho.copy(n.boundingSphere),Ho.applyMatrix4(s),vs.copy(e.ray).recast(e.near),Ho.containsPoint(vs.origin)===!1){if(vs.intersectSphere(Ho,Yh)===null)return;if(vs.origin.distanceToSquared(Yh)>(e.far-e.near)**2)return}if(qh.copy(s).invert(),vs.copy(e.ray).applyMatrix4(qh),n.boundingBox!==null){if(vs.intersectsBox(n.boundingBox)===!1)return}this._computeIntersections(e,t,vs)}_computeIntersections(e,t,n){let i,s=this.geometry,r=this.material,o=s.index,a=s.attributes.position,l=s.attributes.uv,c=s.attributes.uv1,u=s.attributes.normal,{groups:h,drawRange:d}=s;if(o!==null)if(Array.isArray(r))for(let f=0,p=h.length;f<p;f++){let _=h[f],m=r[_.materialIndex],g=Math.max(_.start,d.start),M=Math.min(o.count,Math.min(_.start+_.count,d.start+d.count));for(let b=g,y=M;b<y;b+=3){let v=o.getX(b),S=o.getX(b+1),x=o.getX(b+2);if(i=qo(this,m,e,n,l,c,u,v,S,x),i)i.faceIndex=Math.floor(b/3),i.face.materialIndex=_.materialIndex,t.push(i)}}else{let f=Math.max(0,d.start),p=Math.min(o.count,d.start+d.count);for(let _=f,m=p;_<m;_+=3){let g=o.getX(_),M=o.getX(_+1),b=o.getX(_+2);if(i=qo(this,r,e,n,l,c,u,g,M,b),i)i.faceIndex=Math.floor(_/3),t.push(i)}}else if(a!==void 0)if(Array.isArray(r))for(let f=0,p=h.length;f<p;f++){let _=h[f],m=r[_.materialIndex],g=Math.max(_.start,d.start),M=Math.min(a.count,Math.min(_.start+_.count,d.start+d.count));for(let b=g,y=M;b<y;b+=3){let v=b,S=b+1,x=b+2;if(i=qo(this,m,e,n,l,c,u,v,S,x),i)i.faceIndex=Math.floor(b/3),i.face.materialIndex=_.materialIndex,t.push(i)}}else{let f=Math.max(0,d.start),p=Math.min(a.count,d.start+d.count);for(let _=f,m=p;_<m;_+=3){let g=_,M=_+1,b=_+2;if(i=qo(this,r,e,n,l,c,u,g,M,b),i)i.faceIndex=Math.floor(_/3),t.push(i)}}}}function O0(e,t,n,i,s,r,o,a){let l;if(t.side===1)l=i.intersectTriangle(o,r,s,!0,a);else l=i.intersectTriangle(s,r,o,t.side===0,a);if(l===null)return null;Xo.copy(a),Xo.applyMatrix4(e.matrixWorld);let c=n.ray.origin.distanceTo(Xo);if(c<n.near||c>n.far)return null;return{distance:c,point:Xo.clone(),object:e}}function qo(e,t,n,i,s,r,o,a,l,c){e.getVertexPosition(a,zo),e.getVertexPosition(l,Vo),e.getVertexPosition(c,Go);let u=O0(e,t,n,i,zo,Vo,Go,Zh);if(u){let h=new A;if(zn.getBarycoord(Zh,zo,Vo,Go,h),s)u.uv=zn.getInterpolatedAttribute(s,a,l,c,h,new De);if(r)u.uv1=zn.getInterpolatedAttribute(r,a,l,c,h,new De);if(o){if(u.normal=zn.getInterpolatedAttribute(o,a,l,c,h,new A),u.normal.dot(i.direction)>0)u.normal.multiplyScalar(-1)}let d={a,b:l,c,normal:new A,materialIndex:0};zn.getNormal(zo,Vo,Go,d.normal),u.face=d,u.barycoord=h}return u}var Fr=new Pt,$h=new Pt,jh=new Pt,F0=new Pt,Kh=new Re,Yo=new A,Dl=new Nn,Jh=new Re,Ol=new Li;class xr extends Rt{constructor(e,t){super(e,t);this.isSkinnedMesh=!0,this.type="SkinnedMesh",this.bindMode="attached",this.bindMatrix=new Re,this.bindMatrixInverse=new Re,this.boundingBox=null,this.boundingSphere=null}computeBoundingBox(){let e=this.geometry;if(this.boundingBox===null)this.boundingBox=new En;this.boundingBox.makeEmpty();let t=e.getAttribute("position");for(let n=0;n<t.count;n++)this.getVertexPosition(n,Yo),this.boundingBox.expandByPoint(Yo)}computeBoundingSphere(){let e=this.geometry;if(this.boundingSphere===null)this.boundingSphere=new Nn;this.boundingSphere.makeEmpty();let t=e.getAttribute("position");for(let n=0;n<t.count;n++)this.getVertexPosition(n,Yo),this.boundingSphere.expandByPoint(Yo)}copy(e,t){return super.copy(e,t),this.bindMode=e.bindMode,this.bindMatrix.copy(e.bindMatrix),this.bindMatrixInverse.copy(e.bindMatrixInverse),this.skeleton=e.skeleton,this.boundingBox=e.boundingBox!==null?e.boundingBox.clone():null,this.boundingSphere=e.boundingSphere!==null?e.boundingSphere.clone():null,this}raycast(e,t){let n=this.material,i=this.matrixWorld;if(n===void 0)return;if(this.boundingSphere===null)this.computeBoundingSphere();if(Dl.copy(this.boundingSphere),Dl.applyMatrix4(i),e.ray.intersectsSphere(Dl)===!1)return;if(Jh.copy(i).invert(),Ol.copy(e.ray).applyMatrix4(Jh),this.boundingBox!==null){if(Ol.intersectsBox(this.boundingBox)===!1)return}this._computeIntersections(e,t,Ol)}getVertexPosition(e,t){return super.getVertexPosition(e,t),this.applyBoneTransform(e,t),t}bind(e,t){if(this.skeleton=e,t===void 0)this.updateMatrixWorld(!0),this.skeleton.calculateInverses(),t=this.matrixWorld;this.bindMatrix.copy(t),this.bindMatrixInverse.copy(t).invert()}pose(){this.skeleton.pose()}normalizeSkinWeights(){let e=new Pt,t=this.geometry.attributes.skinWeight;for(let n=0,i=t.count;n<i;n++){e.fromBufferAttribute(t,n);let s=1/e.manhattanLength();if(s!==1/0)e.multiplyScalar(s);else e.set(1,0,0,0);t.setXYZW(n,e.x,e.y,e.z,e.w)}}updateMatrixWorld(e){if(super.updateMatrixWorld(e),this.bindMode==="attached")this.bindMatrixInverse.copy(this.matrixWorld).invert();else if(this.bindMode==="detached")this.bindMatrixInverse.copy(this.bindMatrix).invert();else Be("SkinnedMesh: Unrecognized bindMode: "+this.bindMode)}applyBoneTransform(e,t){let n=this.skeleton,i=this.geometry;if($h.fromBufferAttribute(i.attributes.skinIndex,e),jh.fromBufferAttribute(i.attributes.skinWeight,e),t.isVector4)Fr.copy(t),t.set(0,0,0,0);else Fr.set(t.x,t.y,t.z,1),t.set(0,0,0);Fr.applyMatrix4(this.bindMatrix);for(let s=0;s<4;s++){let r=jh.getComponent(s);if(r!==0){let o=$h.getComponent(s);Kh.multiplyMatrices(n.bones[o].matrixWorld,n.boneInverses[o]),t.addScaledVector(F0.copy(Fr).applyMatrix4(Kh),r)}}if(t.isVector4)t.w=Fr.w;return t.applyMatrix4(this.bindMatrixInverse)}}class to extends ot{constructor(){super();this.isBone=!0,this.type="Bone"}}class no extends Yt{constructor(e=null,t=1,n=1,i,s,r,o,a,l=1003,c=1003,u,h){super(null,r,o,a,l,c,i,s,u,h);this.isDataTexture=!0,this.image={data:e,width:t,height:n},this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1}}var Qh=new Re,B0=new Re;class ti{constructor(e=[],t=[]){this.uuid=hi(),this.bones=e.slice(0),this.boneInverses=t,this.boneMatrices=null,this.previousBoneMatrices=null,this.boneTexture=null,this.previousBoneTexture=null,this.init()}init(){let e=this.bones,t=this.boneInverses;if(this.boneMatrices=new Float32Array(e.length*16),t.length===0)this.calculateInverses();else if(e.length!==t.length){Be("Skeleton: Number of inverse bone matrices does not match amount of bones."),this.boneInverses=[];for(let n=0,i=this.bones.length;n<i;n++)this.boneInverses.push(new Re)}}calculateInverses(){this.boneInverses.length=0;for(let e=0,t=this.bones.length;e<t;e++){let n=new Re;if(this.bones[e])n.copy(this.bones[e].matrixWorld).invert();this.boneInverses.push(n)}}pose(){for(let e=0,t=this.bones.length;e<t;e++){let n=this.bones[e];if(n)n.matrixWorld.copy(this.boneInverses[e]).invert()}for(let e=0,t=this.bones.length;e<t;e++){let n=this.bones[e];if(n){if(n.parent&&n.parent.isBone)n.matrix.copy(n.parent.matrixWorld).invert(),n.matrix.multiply(n.matrixWorld);else n.matrix.copy(n.matrixWorld);n.matrix.decompose(n.position,n.quaternion,n.scale)}}}update(){let e=this.bones,t=this.boneInverses,n=this.boneMatrices,i=this.boneTexture;for(let s=0,r=e.length;s<r;s++){let o=e[s]?e[s].matrixWorld:B0;Qh.multiplyMatrices(o,t[s]),Qh.toArray(n,s*16)}if(i!==null)i.needsUpdate=!0}clone(){return new ti(this.bones,this.boneInverses)}computeBoneTexture(){let e=Math.sqrt(this.bones.length*4);e=Math.ceil(e/4)*4,e=Math.max(e,4);let t=new Float32Array(e*e*4);t.set(this.boneMatrices);let n=new no(t,e,e,1023,1015);return n.needsUpdate=!0,this.boneMatrices=t,this.boneTexture=n,this}getBoneByName(e){for(let t=0,n=this.bones.length;t<n;t++){let i=this.bones[t];if(i.name===e)return i}return}dispose(){if(this.boneTexture!==null)this.boneTexture.dispose(),this.boneTexture=null;if(this.previousBoneTexture!==null)this.previousBoneTexture.dispose(),this.previousBoneTexture=null}fromJSON(e,t){this.uuid=e.uuid;for(let n=0,i=e.bones.length;n<i;n++){let s=e.bones[n],r=t[s];if(r===void 0)Be("Skeleton: No bone found with UUID:",s),r=new to;this.bones.push(r),this.boneInverses.push(new Re().fromArray(e.boneInverses[n]))}return this.init(),this}toJSON(){let e={metadata:{version:4.7,type:"Skeleton",generator:"Skeleton.toJSON"},bones:[],boneInverses:[]};e.uuid=this.uuid;let t=this.bones,n=this.boneInverses;for(let i=0,s=t.length;i<s;i++){let r=t[i];e.bones.push(r.uuid);let o=n[i];e.boneInverses.push(o.toArray())}return e}}class Zi extends Oe{constructor(e,t,n,i=1){super(e,t,n);this.isInstancedBufferAttribute=!0,this.meshPerAttribute=i}copy(e){return super.copy(e),this.meshPerAttribute=e.meshPerAttribute,this}toJSON(){let e=super.toJSON();return e.meshPerAttribute=this.meshPerAttribute,e.isInstancedBufferAttribute=!0,e}}var ir=new Re,ed=new Re,Zo=[],td=new En,k0=new Re,Br=new Rt,kr=new Nn;class ga extends Rt{constructor(e,t,n){super(e,t);this.isInstancedMesh=!0,this.instanceMatrix=new Zi(new Float32Array(n*16),16),this.instanceColor=null,this.morphTexture=null,this.count=n,this.boundingBox=null,this.boundingSphere=null;for(let i=0;i<n;i++)this.setMatrixAt(i,k0)}computeBoundingBox(){let e=this.geometry,t=this.count;if(this.boundingBox===null)this.boundingBox=new En;if(e.boundingBox===null)e.computeBoundingBox();this.boundingBox.makeEmpty();for(let n=0;n<t;n++)this.getMatrixAt(n,ir),td.copy(e.boundingBox).applyMatrix4(ir),this.boundingBox.union(td)}computeBoundingSphere(){let e=this.geometry,t=this.count;if(this.boundingSphere===null)this.boundingSphere=new Nn;if(e.boundingSphere===null)e.computeBoundingSphere();this.boundingSphere.makeEmpty();for(let n=0;n<t;n++)this.getMatrixAt(n,ir),kr.copy(e.boundingSphere).applyMatrix4(ir),this.boundingSphere.union(kr)}copy(e,t){return super.copy(e,t),this.instanceMatrix.copy(e.instanceMatrix),this.morphTexture=e.morphTexture!==null?e.morphTexture.clone():null,this.instanceColor=e.instanceColor!==null?e.instanceColor.clone():null,this.count=e.count,this.boundingBox=e.boundingBox!==null?e.boundingBox.clone():null,this.boundingSphere=e.boundingSphere!==null?e.boundingSphere.clone():null,this}getColorAt(e,t){if(this.instanceColor===null)return t.setRGB(1,1,1);else return t.fromArray(this.instanceColor.array,e*3)}getMatrixAt(e,t){return t.fromArray(this.instanceMatrix.array,e*16)}getMorphAt(e,t){let n=t.morphTargetInfluences,i=this.morphTexture.source.data.data,s=n.length+1,r=e*s+1;for(let o=0;o<n.length;o++)n[o]=i[r+o]}raycast(e,t){let n=this.matrixWorld,i=this.count;if(Br.geometry=this.geometry,Br.material=this.material,Br.material===void 0)return;if(this.boundingSphere===null)this.computeBoundingSphere();if(kr.copy(this.boundingSphere),kr.applyMatrix4(n),e.ray.intersectsSphere(kr)===!1)return;for(let s=0;s<i;s++){this.getMatrixAt(s,ir),ed.multiplyMatrices(n,ir),Br.matrixWorld=ed,Br.raycast(e,Zo);for(let r=0,o=Zo.length;r<o;r++){let a=Zo[r];a.instanceId=s,a.object=this,t.push(a)}Zo.length=0}}setColorAt(e,t){if(this.instanceColor===null)this.instanceColor=new Zi(new Float32Array(this.instanceMatrix.count*3).fill(1),3);return t.toArray(this.instanceColor.array,e*3),this}setMatrixAt(e,t){return t.toArray(this.instanceMatrix.array,e*16),this}setMorphAt(e,t){let n=t.morphTargetInfluences,i=n.length+1;if(this.morphTexture===null)this.morphTexture=new no(new Float32Array(i*this.count),i,this.count,1028,1015);let s=this.morphTexture.source.data.data,r=0;for(let l=0;l<n.length;l++)r+=n[l];let o=this.geometry.morphTargetsRelative?1:1-r,a=i*e;return s[a]=o,s.set(n,a+1),this}updateMorphTargets(){}dispose(){if(super.dispose(),this.instanceMatrix.dispose(),this.instanceColor!==null)this.instanceColor.dispose();if(this.morphTexture!==null)this.morphTexture.dispose(),this.morphTexture=null}}var Ms=new Nn,H0=new De(0.5,0.5),$o=new A;class bs{constructor(e=new Sn,t=new Sn,n=new Sn,i=new Sn,s=new Sn,r=new Sn){this.planes=[e,t,n,i,s,r]}set(e,t,n,i,s,r){let o=this.planes;return o[0].copy(e),o[1].copy(t),o[2].copy(n),o[3].copy(i),o[4].copy(s),o[5].copy(r),this}copy(e){let t=this.planes;for(let n=0;n<6;n++)t[n].copy(e.planes[n]);return this}setFromProjectionMatrix(e,t=2000,n=!1){let i=this.planes,s=e.elements,r=s[0],o=s[1],a=s[2],l=s[3],c=s[4],u=s[5],h=s[6],d=s[7],f=s[8],p=s[9],_=s[10],m=s[11],g=s[12],M=s[13],b=s[14],y=s[15];if(i[0].setComponents(l-r,d-c,m-f,y-g).normalize(),i[1].setComponents(l+r,d+c,m+f,y+g).normalize(),i[2].setComponents(l+o,d+u,m+p,y+M).normalize(),i[3].setComponents(l-o,d-u,m-p,y-M).normalize(),n)i[4].setComponents(a,h,_,b).normalize(),i[5].setComponents(l-a,d-h,m-_,y-b).normalize();else if(i[4].setComponents(l-a,d-h,m-_,y-b).normalize(),t===2000)i[5].setComponents(l+a,d+h,m+_,y+b).normalize();else if(t===2001)i[5].setComponents(a,h,_,b).normalize();else throw Error("THREE.Frustum.setFromProjectionMatrix(): Invalid coordinate system: "+t);return this}intersectsObject(e){if(e.boundingSphere!==void 0){if(e.boundingSphere===null)e.computeBoundingSphere();Ms.copy(e.boundingSphere).applyMatrix4(e.matrixWorld)}else{let t=e.geometry;if(t.boundingSphere===null)t.computeBoundingSphere();Ms.copy(t.boundingSphere).applyMatrix4(e.matrixWorld)}return this.intersectsSphere(Ms)}intersectsSprite(e){Ms.center.set(0,0,0);let t=H0.distanceTo(e.center);return Ms.radius=0.7071067811865476+t,Ms.applyMatrix4(e.matrixWorld),this.intersectsSphere(Ms)}intersectsSphere(e){let t=this.planes,n=e.center,i=-e.radius;for(let s=0;s<6;s++)if(t[s].distanceToPoint(n)<i)return!1;return!0}intersectsBox(e){let t=this.planes;for(let n=0;n<6;n++){let i=t[n];if($o.x=i.normal.x>0?e.max.x:e.min.x,$o.y=i.normal.y>0?e.max.y:e.min.y,$o.z=i.normal.z>0?e.max.z:e.min.z,i.distanceToPoint($o)<0)return!1}return!0}containsPoint(e){let t=this.planes;for(let n=0;n<6;n++)if(t[n].distanceToPoint(e)<0)return!1;return!0}clone(){return new this.constructor().copy(this)}}var nd=new Re;class _a{constructor(){this.coordinateSystem=2000,this._frustums=[],this._count=0}setFromArrayCamera(e){let t=e.cameras,n=this._frustums;for(let i=0;i<t.length;i++){let s=t[i];if(nd.multiplyMatrices(s.projectionMatrix,s.matrixWorldInverse),n[i]===void 0)n[i]=new bs;n[i].setFromProjectionMatrix(nd,s.coordinateSystem,s.reversedDepth)}return this._count=t.length,this}getFrustum(e){return this._frustums[e]}intersectsObject(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsObject(e))return!0;return!1}intersectsSprite(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsSprite(e))return!0;return!1}intersectsSphere(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsSphere(e))return!0;return!1}intersectsBox(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsBox(e))return!0;return!1}containsPoint(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].containsPoint(e))return!0;return!1}copy(e){this.coordinateSystem=e.coordinateSystem;let t=this._frustums,n=e._frustums;for(let i=0;i<e._count;i++){if(t[i]===void 0)t[i]=new bs;t[i].copy(n[i])}return this._count=e._count,this}clone(){return new _a().copy(this)}}class mn extends vn{constructor(e){super();this.isLineBasicMaterial=!0,this.type="LineBasicMaterial",this.color=new Se(16777215),this.map=null,this.linewidth=1,this.linecap="round",this.linejoin="round",this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.color.copy(e.color),this.map=e.map,this.linewidth=e.linewidth,this.linecap=e.linecap,this.linejoin=e.linejoin,this.fog=e.fog,this}}var na=new A,ia=new A,id=new Re,Hr=new Li,jo=new Nn,Fl=new A,sd=new A;class rs extends ot{constructor(e=new Ke,t=new mn){super();this.isLine=!0,this.type="Line",this.geometry=e,this.material=t,this.morphTargetDictionary=void 0,this.morphTargetInfluences=void 0,this.updateMorphTargets()}copy(e,t){if(super.copy(e,t),e.morphTargetInfluences!==void 0)this.morphTargetInfluences=e.morphTargetInfluences.slice();else this.morphTargetInfluences=void 0;if(e.morphTargetDictionary!==void 0)this.morphTargetDictionary=Object.assign({},e.morphTargetDictionary);else this.morphTargetDictionary=void 0;return this.material=Array.isArray(e.material)?e.material.slice():e.material,this.geometry=e.geometry,this}computeLineDistances(){let e=this.geometry;if(e.index===null){let t=e.attributes.position,n=[0];for(let i=1,s=t.count;i<s;i++)na.fromBufferAttribute(t,i-1),ia.fromBufferAttribute(t,i),n[i]=n[i-1],n[i]+=na.distanceTo(ia);e.setAttribute("lineDistance",new yt(n,1))}else Be("Line.computeLineDistances(): Computation only possible with non-indexed BufferGeometry.");return this}intersectsFrustum(e){return e.intersectsObject(this)}raycast(e,t){let n=this.geometry,i=this.matrixWorld,s=e.params.Line.threshold,r=n.drawRange;if(n.boundingSphere===null)n.computeBoundingSphere();if(jo.copy(n.boundingSphere),jo.applyMatrix4(i),jo.radius+=s,e.ray.intersectsSphere(jo)===!1)return;id.copy(i).invert(),Hr.copy(e.ray).applyMatrix4(id);let o=s/((this.scale.x+this.scale.y+this.scale.z)/3),a=o*o,l=this.isLineSegments?2:1,c=n.index,h=n.attributes.position;if(c!==null){let d=Math.max(0,r.start),f=Math.min(c.count,r.start+r.count);for(let p=d,_=f-1;p<_;p+=l){let m=c.getX(p),g=c.getX(p+1),M=Ko(this,e,Hr,a,m,g,p);if(M)t.push(M)}if(this.isLineLoop){let p=c.getX(f-1),_=c.getX(d),m=Ko(this,e,Hr,a,p,_,f-1);if(m)t.push(m)}}else{let d=Math.max(0,r.start),f=Math.min(h.count,r.start+r.count);for(let p=d,_=f-1;p<_;p+=l){let m=Ko(this,e,Hr,a,p,p+1,p);if(m)t.push(m)}if(this.isLineLoop){let p=Ko(this,e,Hr,a,f-1,d,f-1);if(p)t.push(p)}}}updateMorphTargets(){let t=this.geometry.morphAttributes,n=Object.keys(t);if(n.length>0){let i=t[n[0]];if(i!==void 0){this.morphTargetInfluences=[],this.morphTargetDictionary={};for(let s=0,r=i.length;s<r;s++){let o=i[s].name||String(s);this.morphTargetInfluences.push(0),this.morphTargetDictionary[o]=s}}}}}function Ko(e,t,n,i,s,r,o){let a=e.geometry.attributes.position;if(na.fromBufferAttribute(a,s),ia.fromBufferAttribute(a,r),n.distanceSqToSegment(na,ia,Fl,sd)>i)return;Fl.applyMatrix4(e.matrixWorld);let c=t.ray.origin.distanceTo(Fl);if(c<t.near||c>t.far)return;return{distance:c,point:sd.clone().applyMatrix4(e.matrixWorld),index:o,face:null,faceIndex:null,barycoord:null,object:e}}var rd=new A,od=new A;class Un extends rs{constructor(e,t){super(e,t);this.isLineSegments=!0,this.type="LineSegments"}computeLineDistances(){let e=this.geometry;if(e.index===null){let t=e.attributes.position,n=[];for(let i=0,s=t.count;i<s;i+=2)rd.fromBufferAttribute(t,i),od.fromBufferAttribute(t,i+1),n[i]=i===0?0:n[i-1],n[i+1]=n[i]+rd.distanceTo(od);e.setAttribute("lineDistance",new yt(n,1))}else Be("LineSegments.computeLineDistances(): Computation only possible with non-indexed BufferGeometry.");return this}}class xa extends rs{constructor(e,t){super(e,t);this.isLineLoop=!0,this.type="LineLoop"}}class io extends vn{constructor(e){super();this.isPointsMaterial=!0,this.type="PointsMaterial",this.color=new Se(16777215),this.map=null,this.alphaMap=null,this.size=1,this.sizeAttenuation=!0,this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.color.copy(e.color),this.map=e.map,this.alphaMap=e.alphaMap,this.size=e.size,this.sizeAttenuation=e.sizeAttenuation,this.fog=e.fog,this}}var ad=new Re,Hl=new Li,Jo=new Nn,Qo=new A;class ya extends ot{constructor(e=new Ke,t=new io){super();this.isPoints=!0,this.type="Points",this.geometry=e,this.material=t,this.morphTargetDictionary=void 0,this.morphTargetInfluences=void 0,this.updateMorphTargets()}copy(e,t){if(super.copy(e,t),e.morphTargetInfluences!==void 0)this.morphTargetInfluences=e.morphTargetInfluences.slice();else this.morphTargetInfluences=void 0;if(e.morphTargetDictionary!==void 0)this.morphTargetDictionary=Object.assign({},e.morphTargetDictionary);else this.morphTargetDictionary=void 0;return this.material=Array.isArray(e.material)?e.material.slice():e.material,this.geometry=e.geometry,this}intersectsFrustum(e){return e.intersectsObject(this)}raycast(e,t){let n=this.geometry,i=this.matrixWorld,s=e.params.Points.threshold,r=n.drawRange;if(n.boundingSphere===null)n.computeBoundingSphere();if(Jo.copy(n.boundingSphere),Jo.applyMatrix4(i),Jo.radius+=s,e.ray.intersectsSphere(Jo)===!1)return;ad.copy(i).invert(),Hl.copy(e.ray).applyMatrix4(ad);let o=s/((this.scale.x+this.scale.y+this.scale.z)/3),a=o*o,l=n.index,u=n.attributes.position;if(l!==null){let h=Math.max(0,r.start),d=Math.min(l.count,r.start+r.count);for(let f=h,p=d;f<p;f++){let _=l.getX(f);Qo.fromBufferAttribute(u,_),ld(Qo,_,a,i,e,t,this)}}else{let h=Math.max(0,r.start),d=Math.min(u.count,r.start+r.count);for(let f=h,p=d;f<p;f++)Qo.fromBufferAttribute(u,f),ld(Qo,f,a,i,e,t,this)}}updateMorphTargets(){let t=this.geometry.morphAttributes,n=Object.keys(t);if(n.length>0){let i=t[n[0]];if(i!==void 0){this.morphTargetInfluences=[],this.morphTargetDictionary={};for(let s=0,r=i.length;s<r;s++){let o=i[s].name||String(s);this.morphTargetInfluences.push(0),this.morphTargetDictionary[o]=s}}}}}function ld(e,t,n,i,s,r,o){let a=Hl.distanceSqToPoint(e);if(a<n){let l=new A;Hl.closestPointToPoint(e,l),l.applyMatrix4(i);let c=s.ray.origin.distanceTo(l);if(c<s.near||c>s.far)return;r.push({distance:c,distanceToRay:Math.sqrt(a),point:l,index:t,face:null,faceIndex:null,barycoord:null,object:o})}}class Rs extends Yt{constructor(e=[],t,n,i,s,r,o,a,l,c,u,h){super(null,r,o,a,l,c,i,s,u,h);this.isCompressedTexture=!0,this.image={width:t,height:n},this.mipmaps=e,this.flipY=!1,this.generateMipmaps=!1}}class va extends Yt{constructor(e=[],t=301,n,i,s,r,o,a,l,c){super(e,t,n,i,s,r,o,a,l,c);this.isCubeTexture=!0,this.flipY=!1}get images(){return this.image}set images(e){this.image=e}}class Ma extends Yt{constructor(e,t,n,i,s,r,o,a,l){super(e,t,n,i,s,r,o,a,l);this.isCanvasTexture=!0,this.needsUpdate=!0}}class os extends Yt{constructor(e,t,n=1014,i,s,r,o=1003,a=1003,l,c=1026,u=1){if(c!==1026&&c!==1027)throw Error("THREE.DepthTexture: format must be either THREE.DepthFormat or THREE.DepthStencilFormat");let h={width:e,height:t,depth:u};super(h,i,s,r,o,a,c,n,l);this.isDepthTexture=!0,this.flipY=!1,this.generateMipmaps=!1,this.compareFunction=null}copy(e){return super.copy(e),this.source=new is(Object.assign({},e.image)),this.compareFunction=e.compareFunction,this}toJSON(e){let t=super.toJSON(e);return t.compareFunction=this.compareFunction,t}}class Sa extends os{constructor(e,t=1014,n=301,i,s,r=1003,o=1003,a,l=1026){let c={width:e,height:e,depth:1},u=[c,c,c,c,c,c];super(e,e,t,n,i,s,r,o,a,l);this.image=u,this.isCubeDepthTexture=!0,this.isCubeTexture=!0}get images(){return this.image}set images(e){this.image=e}}class Ea extends Yt{constructor(e=null){super();this.sourceTexture=e,this.isExternalTexture=!0}copy(e){return super.copy(e),this.sourceTexture=e.sourceTexture,this}}class yr extends Ke{constructor(e=1,t=1,n=1,i=1,s=1,r=1){super();this.type="BoxGeometry",this.parameters={width:e,height:t,depth:n,widthSegments:i,heightSegments:s,depthSegments:r};let o=this;i=Math.floor(i),s=Math.floor(s),r=Math.floor(r);let a=[],l=[],c=[],u=[],h=0,d=0;f("z","y","x",-1,-1,n,t,e,r,s,0),f("z","y","x",1,-1,n,t,-e,r,s,1),f("x","z","y",1,1,e,n,t,i,r,2),f("x","z","y",1,-1,e,n,-t,i,r,3),f("x","y","z",1,-1,e,t,n,i,s,4),f("x","y","z",-1,-1,e,t,-n,i,s,5),this.setIndex(a),this.setAttribute("position",new yt(l,3)),this.setAttribute("normal",new yt(c,3)),this.setAttribute("uv",new yt(u,2));function f(p,_,m,g,M,b,y,v,S,x,E){let R=b/S,U=y/x,P=b/2,B=y/2,J=v/2,I=S+1,ee=x+1,K=0,O=0,ae=new A;for(let X=0;X<ee;X++){let G=X*U-B;for(let ie=0;ie<I;ie++){let be=ie*R-P;ae[p]=be*g,ae[_]=G*M,ae[m]=J,l.push(ae.x,ae.y,ae.z),ae[p]=0,ae[_]=0,ae[m]=v>0?1:-1,c.push(ae.x,ae.y,ae.z),u.push(ie/S),u.push(1-X/x),K+=1}}for(let X=0;X<x;X++)for(let G=0;G<S;G++){let ie=h+G+I*X,be=h+G+I*(X+1),te=h+(G+1)+I*(X+1),re=h+(G+1)+I*X;a.push(ie,be,re),a.push(be,te,re),O+=6}o.addGroup(d,O,E),d+=O,h+=K}}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new yr(e.width,e.height,e.depth,e.widthSegments,e.heightSegments,e.depthSegments)}}class Cs extends Ke{constructor(e=1,t=1,n=4,i=8,s=1){super();this.type="CapsuleGeometry",this.parameters={radius:e,height:t,capSegments:n,radialSegments:i,heightSegments:s},t=Math.max(0,t),n=Math.max(1,Math.floor(n)),i=Math.max(3,Math.floor(i)),s=Math.max(1,Math.floor(s));let r=[],o=[],a=[],l=[],c=t/2,u=Math.PI/2*e,h=t,d=2*u+h,f=n*2+s,p=i+1,_=new A,m=new A;for(let g=0;g<=f;g++){let M=0,b=0,y=0,v=0;if(g<=n){let E=g/n,R=E*Math.PI/2;b=-c-e*Math.cos(R),y=e*Math.sin(R),v=-e*Math.cos(R),M=E*u}else if(g<=n+s){let E=(g-n)/s;b=-c+E*t,y=e,v=0,M=u+E*h}else{let E=(g-n-s)/n,R=E*Math.PI/2;b=c+e*Math.sin(R),y=e*Math.cos(R),v=e*Math.sin(R),M=u+h+E*u}let S=Math.max(0,Math.min(1,M/d)),x=0;if(g===0)x=0.5/i;else if(g===f)x=-0.5/i;for(let E=0;E<=i;E++){let R=E/i,U=R*Math.PI*2,P=Math.sin(U),B=Math.cos(U);m.x=-y*B,m.y=b,m.z=y*P,o.push(m.x,m.y,m.z),_.set(-y*B,v,y*P),_.normalize(),a.push(_.x,_.y,_.z),l.push(R+x,S)}if(g>0){let E=(g-1)*p;for(let R=0;R<i;R++){let U=E+R,P=E+R+1,B=g*p+R,J=g*p+R+1;r.push(U,P,B),r.push(P,J,B)}}}this.setIndex(r),this.setAttribute("position",new yt(o,3)),this.setAttribute("normal",new yt(a,3)),this.setAttribute("uv",new yt(l,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new Cs(e.radius,e.height,e.capSegments,e.radialSegments,e.heightSegments)}}class so extends Ke{constructor(e=1,t=1,n=1,i=1){super();this.type="PlaneGeometry",this.parameters={width:e,height:t,widthSegments:n,heightSegments:i};let s=e/2,r=t/2,o=Math.floor(n),a=Math.floor(i),l=o+1,c=a+1,u=e/o,h=t/a,d=[],f=[],p=[],_=[];for(let m=0;m<c;m++){let g=m*h-r;for(let M=0;M<l;M++){let b=M*u-s;f.push(b,-g,0),p.push(0,0,1),_.push(M/o),_.push(1-m/a)}}for(let m=0;m<a;m++)for(let g=0;g<o;g++){let M=g+l*m,b=g+l*(m+1),y=g+1+l*(m+1),v=g+1+l*m;d.push(M,b,v),d.push(b,y,v)}this.setIndex(d),this.setAttribute("position",new yt(f,3)),this.setAttribute("normal",new yt(p,3)),this.setAttribute("uv",new yt(_,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new so(e.width,e.height,e.widthSegments,e.heightSegments)}}class Ni extends Ke{constructor(e=1,t=32,n=16,i=0,s=Math.PI*2,r=0,o=Math.PI){super();this.type="SphereGeometry",this.parameters={radius:e,widthSegments:t,heightSegments:n,phiStart:i,phiLength:s,thetaStart:r,thetaLength:o},t=Math.max(3,Math.floor(t)),n=Math.max(2,Math.floor(n));let a=Math.min(r+o,Math.PI),l=0,c=[],u=new A,h=new A,d=[],f=[],p=[],_=[];for(let m=0;m<=n;m++){let g=[],M=m/n,b=r+M*o,y=e*Math.cos(b),v=Math.sqrt(e*e-y*y),S=0;if(m===0&&r===0)S=0.5/t;else if(m===n&&a===Math.PI)S=-0.5/t;for(let x=0;x<=t;x++){let E=x/t,R=i+E*s;u.x=-v*Math.cos(R),u.y=y,u.z=v*Math.sin(R),f.push(u.x,u.y,u.z),h.copy(u).normalize(),p.push(h.x,h.y,h.z),_.push(E+S,1-M),g.push(l++)}c.push(g)}for(let m=0;m<n;m++)for(let g=0;g<t;g++){let M=c[m][g+1],b=c[m][g],y=c[m+1][g],v=c[m+1][g+1];if(m!==0||r>0)d.push(M,b,v);if(m!==n-1||a<Math.PI)d.push(b,y,v)}this.setIndex(d),this.setAttribute("position",new yt(f,3)),this.setAttribute("normal",new yt(p,3)),this.setAttribute("uv",new yt(_,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new Ni(e.radius,e.widthSegments,e.heightSegments,e.phiStart,e.phiLength,e.thetaStart,e.thetaLength)}}class ro extends Ke{constructor(e=1,t=0.4,n=12,i=48,s=Math.PI*2,r=0,o=Math.PI*2){super();this.type="TorusGeometry",this.parameters={radius:e,tube:t,radialSegments:n,tubularSegments:i,arc:s,thetaStart:r,thetaLength:o},n=Math.floor(n),i=Math.floor(i);let a=[],l=[],c=[],u=[],h=new A,d=new A,f=new A;for(let p=0;p<=n;p++){let _=r+p/n*o;for(let m=0;m<=i;m++){let g=m/i*s;d.x=(e+t*Math.cos(_))*Math.cos(g),d.y=(e+t*Math.cos(_))*Math.sin(g),d.z=t*Math.sin(_),l.push(d.x,d.y,d.z),h.x=e*Math.cos(g),h.y=e*Math.sin(g),f.subVectors(d,h).normalize(),c.push(f.x,f.y,f.z),u.push(m/i),u.push(p/n)}}for(let p=1;p<=n;p++)for(let _=1;_<=i;_++){let m=(i+1)*p+_-1,g=(i+1)*(p-1)+_-1,M=(i+1)*(p-1)+_,b=(i+1)*p+_;a.push(m,g,b),a.push(g,M,b)}this.setIndex(a),this.setAttribute("position",new yt(l,3)),this.setAttribute("normal",new yt(c,3)),this.setAttribute("uv",new yt(u,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new ro(e.radius,e.tube,e.radialSegments,e.tubularSegments,e.arc,e.thetaStart,e.thetaLength)}}function Ps(e){let t={};for(let n in e){t[n]={};for(let i in e[n]){let s=e[n][i];if(cd(s))if(s.isRenderTargetTexture)Be("UniformsUtils: Textures of render targets cannot be cloned via cloneUniforms() or mergeUniforms()."),t[n][i]=null;else t[n][i]=s.clone();else if(Array.isArray(s))if(cd(s[0])){let r=[];for(let o=0,a=s.length;o<a;o++)r[o]=s[o].clone();t[n][i]=r}else t[n][i]=s.slice();else t[n][i]=s}}return t}function gn(e){let t={};for(let n=0;n<e.length;n++){let i=Ps(e[n]);for(let s in i)t[s]=i[s]}return t}function cd(e){return e&&(e.isColor||e.isMatrix3||e.isMatrix4||e.isVector2||e.isVector3||e.isVector4||e.isTexture||e.isQuaternion)}function z0(e){let t=[];for(let n=0;n<e.length;n++)t.push(e[n].clone());return t}function jc(e){let t=e.getRenderTarget();if(t===null)return e.outputColorSpace;if(t.isXRRenderTarget===!0)return t.texture.colorSpace;return st.workingColorSpace}var ba={clone:Ps,merge:gn},V0=`void main() {
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`,G0=`void main() {
	gl_FragColor = vec4( 1.0, 0.0, 0.0, 1.0 );
}`;class ni extends vn{constructor(e){super();if(this.isShaderMaterial=!0,this.type="ShaderMaterial",this.defines={},this.uniforms={},this.uniformsGroups=[],this.vertexShader=V0,this.fragmentShader=G0,this.linewidth=1,this.wireframe=!1,this.wireframeLinewidth=1,this.fog=!1,this.lights=!1,this.clipping=!1,this.forceSinglePass=!0,this.extensions={clipCullDistance:!1,multiDraw:!1},this.defaultAttributeValues={color:[1,1,1],uv:[0,0],uv1:[0,0]},this.index0AttributeName=void 0,this.uniformsNeedUpdate=!1,this.glslVersion=null,e!==void 0)this.setValues(e)}copy(e){return super.copy(e),this.fragmentShader=e.fragmentShader,this.vertexShader=e.vertexShader,this.uniforms=Ps(e.uniforms),this.uniformsGroups=z0(e.uniformsGroups),this.defines=Object.assign({},e.defines),this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.fog=e.fog,this.lights=e.lights,this.clipping=e.clipping,this.extensions=Object.assign({},e.extensions),this.glslVersion=e.glslVersion,this.defaultAttributeValues=Object.assign({},e.defaultAttributeValues),this.index0AttributeName=e.index0AttributeName,this.uniformsNeedUpdate=e.uniformsNeedUpdate,this}toJSON(e){let t=super.toJSON(e);t.glslVersion=this.glslVersion,t.uniforms={};for(let i in this.uniforms){let r=this.uniforms[i].value;if(r&&r.isTexture)t.uniforms[i]={type:"t",value:r.toJSON(e).uuid};else if(r&&r.isColor)t.uniforms[i]={type:"c",value:r.getHex()};else if(r&&r.isVector2)t.uniforms[i]={type:"v2",value:r.toArray()};else if(r&&r.isVector3)t.uniforms[i]={type:"v3",value:r.toArray()};else if(r&&r.isVector4)t.uniforms[i]={type:"v4",value:r.toArray()};else if(r&&r.isMatrix3)t.uniforms[i]={type:"m3",value:r.toArray()};else if(r&&r.isMatrix4)t.uniforms[i]={type:"m4",value:r.toArray()};else t.uniforms[i]={value:r}}if(Object.keys(this.defines).length>0)t.defines=this.defines;t.vertexShader=this.vertexShader,t.fragmentShader=this.fragmentShader,t.lights=this.lights,t.clipping=this.clipping;let n={};for(let i in this.extensions)if(this.extensions[i]===!0)n[i]=!0;if(Object.keys(n).length>0)t.extensions=n;return t}fromJSON(e,t){if(super.fromJSON(e,t),e.uniforms!==void 0)for(let n in e.uniforms){let i=e.uniforms[n];switch(this.uniforms[n]={},i.type){case"t":this.uniforms[n].value=t[i.value]||null;break;case"c":this.uniforms[n].value=new Se().setHex(i.value);break;case"v2":this.uniforms[n].value=new De().fromArray(i.value);break;case"v3":this.uniforms[n].value=new A().fromArray(i.value);break;case"v4":this.uniforms[n].value=new Pt().fromArray(i.value);break;case"m3":this.uniforms[n].value=new He().fromArray(i.value);break;case"m4":this.uniforms[n].value=new Re().fromArray(i.value);break;default:this.uniforms[n].value=i.value}}if(e.defines!==void 0)this.defines=e.defines;if(e.vertexShader!==void 0)this.vertexShader=e.vertexShader;if(e.fragmentShader!==void 0)this.fragmentShader=e.fragmentShader;if(e.glslVersion!==void 0)this.glslVersion=e.glslVersion;if(e.extensions!==void 0)for(let n in e.extensions)this.extensions[n]=e.extensions[n];if(e.lights!==void 0)this.lights=e.lights;if(e.clipping!==void 0)this.clipping=e.clipping;return this}}class Kc extends ni{constructor(e){super(e);this.isRawShaderMaterial=!0,this.type="RawShaderMaterial"}}class Dn extends vn{constructor(e){super();this.isMeshStandardMaterial=!0,this.type="MeshStandardMaterial",this.defines={STANDARD:""},this.color=new Se(16777215),this.roughness=1,this.metalness=0,this.map=null,this.lightMap=null,this.lightMapIntensity=1,this.aoMap=null,this.aoMapIntensity=1,this.emissive=new Se(0),this.emissiveIntensity=1,this.emissiveMap=null,this.bumpMap=null,this.bumpScale=1,this.normalMap=null,this.normalMapType=0,this.normalScale=new De(1,1),this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.roughnessMap=null,this.metalnessMap=null,this.alphaMap=null,this.envMap=null,this.envMapRotation=new fn,this.envMapIntensity=1,this.wireframe=!1,this.wireframeLinewidth=1,this.wireframeLinecap="round",this.wireframeLinejoin="round",this.flatShading=!1,this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.defines={STANDARD:""},this.color.copy(e.color),this.roughness=e.roughness,this.metalness=e.metalness,this.map=e.map,this.lightMap=e.lightMap,this.lightMapIntensity=e.lightMapIntensity,this.aoMap=e.aoMap,this.aoMapIntensity=e.aoMapIntensity,this.emissive.copy(e.emissive),this.emissiveMap=e.emissiveMap,this.emissiveIntensity=e.emissiveIntensity,this.bumpMap=e.bumpMap,this.bumpScale=e.bumpScale,this.normalMap=e.normalMap,this.normalMapType=e.normalMapType,this.normalScale.copy(e.normalScale),this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this.roughnessMap=e.roughnessMap,this.metalnessMap=e.metalnessMap,this.alphaMap=e.alphaMap,this.envMap=e.envMap,this.envMapRotation.copy(e.envMapRotation),this.envMapIntensity=e.envMapIntensity,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.wireframeLinecap=e.wireframeLinecap,this.wireframeLinejoin=e.wireframeLinejoin,this.flatShading=e.flatShading,this.fog=e.fog,this}}class bn extends Dn{constructor(e){super();this.isMeshPhysicalMaterial=!0,this.defines={STANDARD:"",PHYSICAL:""},this.type="MeshPhysicalMaterial",this.anisotropyRotation=0,this.anisotropyMap=null,this.clearcoatMap=null,this.clearcoatRoughness=0,this.clearcoatRoughnessMap=null,this.clearcoatNormalScale=new De(1,1),this.clearcoatNormalMap=null,this.diffuseRoughnessMap=null,this.ior=1.5,Object.defineProperty(this,"reflectivity",{get:function(){return rt(2.5*(this.ior-1)/(this.ior+1),0,1)},set:function(t){this.ior=(1+0.4*t)/(1-0.4*t)}}),this.iridescenceMap=null,this.iridescenceIOR=1.3,this.iridescenceThicknessMinimum=100,this.iridescenceThicknessMaximum=400,this.iridescenceThicknessMap=null,this.sheenColor=new Se(0),this.sheenColorMap=null,this.sheenRoughness=1,this.sheenRoughnessMap=null,this.transmissionMap=null,this.thickness=0,this.thicknessMap=null,this.attenuationDistance=1/0,this.attenuationColor=new Se(1,1,1),this.specularIntensity=1,this.specularIntensityMap=null,this.specularColor=new Se(1,1,1),this.specularColorMap=null,this._anisotropy=0,this._clearcoat=0,this._diffuseRoughness=0,this._dispersion=0,this._iridescence=0,this._retroreflectivity=0,this._sheen=0,this._transmission=0,this.setValues(e)}get anisotropy(){return this._anisotropy}set anisotropy(e){if(this._anisotropy>0!==e>0)this.version++;this._anisotropy=e}get clearcoat(){return this._clearcoat}set clearcoat(e){if(this._clearcoat>0!==e>0)this.version++;this._clearcoat=e}get diffuseRoughness(){return this._diffuseRoughness}set diffuseRoughness(e){if(this._diffuseRoughness>0!==e>0)this.version++;this._diffuseRoughness=e}get iridescence(){return this._iridescence}set iridescence(e){if(this._iridescence>0!==e>0)this.version++;this._iridescence=e}get dispersion(){return this._dispersion}set dispersion(e){if(this._dispersion>0!==e>0)this.version++;this._dispersion=e}get retroreflectivity(){return this._retroreflectivity}set retroreflectivity(e){if(this._retroreflectivity>0!==e>0)this.version++;this._retroreflectivity=e}get sheen(){return this._sheen}set sheen(e){if(this._sheen>0!==e>0)this.version++;this._sheen=e}get transmission(){return this._transmission}set transmission(e){if(this._transmission>0!==e>0)this.version++;this._transmission=e}get iridescenceThicknessRange(){return Ss('MeshPhysicalMaterial: The "iridescenceThicknessRange" property has been replaced by "iridescenceThicknessMinimum" and "iridescenceThicknessMaximum".'),[this.iridescenceThicknessMinimum,this.iridescenceThicknessMaximum]}set iridescenceThicknessRange(e){Ss('MeshPhysicalMaterial: The "iridescenceThicknessRange" property has been replaced by "iridescenceThicknessMinimum" and "iridescenceThicknessMaximum".'),this.iridescenceThicknessMinimum=e[0],this.iridescenceThicknessMaximum=e[1]}copy(e){return super.copy(e),this.defines={STANDARD:"",PHYSICAL:""},this.anisotropy=e.anisotropy,this.anisotropyRotation=e.anisotropyRotation,this.anisotropyMap=e.anisotropyMap,this.clearcoat=e.clearcoat,this.clearcoatMap=e.clearcoatMap,this.clearcoatRoughness=e.clearcoatRoughness,this.clearcoatRoughnessMap=e.clearcoatRoughnessMap,this.clearcoatNormalMap=e.clearcoatNormalMap,this.clearcoatNormalScale.copy(e.clearcoatNormalScale),this.diffuseRoughness=e.diffuseRoughness,this.diffuseRoughnessMap=e.diffuseRoughnessMap,this.dispersion=e.dispersion,this.ior=e.ior,this.iridescence=e.iridescence,this.iridescenceMap=e.iridescenceMap,this.iridescenceIOR=e.iridescenceIOR,this.iridescenceThicknessMinimum=e.iridescenceThicknessMinimum,this.iridescenceThicknessMaximum=e.iridescenceThicknessMaximum,this.iridescenceThicknessMap=e.iridescenceThicknessMap,this.retroreflectivity=e.retroreflectivity,this.sheen=e.sheen,this.sheenColor.copy(e.sheenColor),this.sheenColorMap=e.sheenColorMap,this.sheenRoughness=e.sheenRoughness,this.sheenRoughnessMap=e.sheenRoughnessMap,this.transmission=e.transmission,this.transmissionMap=e.transmissionMap,this.thickness=e.thickness,this.thicknessMap=e.thicknessMap,this.attenuationDistance=e.attenuationDistance,this.attenuationColor.copy(e.attenuationColor),this.specularIntensity=e.specularIntensity,this.specularIntensityMap=e.specularIntensityMap,this.specularColor.copy(e.specularColor),this.specularColorMap=e.specularColorMap,this}}class Jc extends vn{constructor(e){super();this.isMeshDepthMaterial=!0,this.type="MeshDepthMaterial",this.depthPacking=3200,this.map=null,this.alphaMap=null,this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.wireframe=!1,this.wireframeLinewidth=1,this.setValues(e)}copy(e){return super.copy(e),this.depthPacking=e.depthPacking,this.map=e.map,this.alphaMap=e.alphaMap,this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this}}class Qc extends vn{constructor(e){super();this.isMeshDistanceMaterial=!0,this.type="MeshDistanceMaterial",this.map=null,this.alphaMap=null,this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.setValues(e)}copy(e){return super.copy(e),this.map=e.map,this.alphaMap=e.alphaMap,this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this}}function Yi(e,t){if(!e||e.constructor===t)return e;if(typeof t.BYTES_PER_ELEMENT==="number")return new t(e);return Array.prototype.slice.call(e)}function zr(e){return e!==void 0&&e.inTangents!==void 0&&e.outTangents!==void 0}function W0(e){function t(s,r){return e[s]-e[r]}let n=e.length,i=Array(n);for(let s=0;s!==n;++s)i[s]=s;return i.sort(t),i}function ud(e,t,n){let i=e.length,s=new e.constructor(i);for(let r=0,o=0;o!==i;++r){let a=n[r]*t;for(let l=0;l!==t;++l)s[o++]=e[a+l]}return s}function X0(e,t,n,i){let s=1,r=e[0];while(r!==void 0&&r[i]===void 0)r=e[s++];if(r===void 0)return;let o=r[i];if(o===void 0)return;if(Array.isArray(o))do{if(o=r[i],o!==void 0)t.push(r.time),n.push(...o);r=e[s++]}while(r!==void 0);else if(o.toArray!==void 0)do{if(o=r[i],o!==void 0)t.push(r.time),o.toArray(n,n.length);r=e[s++]}while(r!==void 0);else do{if(o=r[i],o!==void 0)t.push(r.time),n.push(o);r=e[s++]}while(r!==void 0)}class Ui{constructor(e,t,n,i){this.parameterPositions=e,this._cachedIndex=0,this.resultBuffer=i!==void 0?i:new t.constructor(n),this.sampleValues=t,this.valueSize=n,this.settings=null,this.DefaultSettings_={}}evaluate(e){let t=this.parameterPositions,n=this._cachedIndex,i=t[n],s=t[n-1];n:{e:{let r;t:{i:if(!(e<i)){for(let o=n+2;;){if(i===void 0){if(e<s)break i;return n=t.length,this._cachedIndex=n,this.copySampleValue_(n-1)}if(n===o)break;if(s=i,i=t[++n],e<i)break e}r=t.length;break t}if(!(e>=s)){let o=t[1];if(e<o)n=2,s=o;for(let a=n-2;;){if(s===void 0)return this._cachedIndex=0,this.copySampleValue_(0);if(n===a)break;if(i=s,s=t[--n-1],e>=s)break e}r=n,n=0;break t}break n}while(n<r){let o=n+r>>>1;if(e<t[o])r=o;else n=o+1}if(i=t[n],s=t[n-1],s===void 0)return this._cachedIndex=0,this.copySampleValue_(0);if(i===void 0)return n=t.length,this._cachedIndex=n,this.copySampleValue_(n-1)}this._cachedIndex=n,this.intervalChanged_(n,s,i)}return this.interpolate_(n,s,e,i)}getSettings_(){return this.settings||this.DefaultSettings_}copySampleValue_(e){let t=this.resultBuffer,n=this.sampleValues,i=this.valueSize,s=e*i;for(let r=0;r!==i;++r)t[r]=n[s+r];return t}interpolate_(){throw Error("THREE.Interpolant: Call to abstract method.")}intervalChanged_(){}}class eu extends Ui{constructor(e,t,n,i){super(e,t,n,i);this._weightPrev=-0,this._offsetPrev=-0,this._weightNext=-0,this._offsetNext=-0,this.DefaultSettings_={endingStart:2400,endingEnd:2400}}intervalChanged_(e,t,n){let i=this.parameterPositions,s=e-2,r=e+1,o=i[s],a=i[r];if(o===void 0)switch(this.getSettings_().endingStart){case 2401:s=e,o=2*t-n;break;case 2402:s=i.length-2,o=t+i[s]-i[s+1];break;default:s=e,o=n}if(a===void 0)switch(this.getSettings_().endingEnd){case 2401:r=e,a=2*n-t;break;case 2402:r=1,a=n+i[1]-i[0];break;default:r=e-1,a=t}let l=(n-t)*0.5,c=this.valueSize;this._weightPrev=l/(t-o),this._weightNext=l/(a-n),this._offsetPrev=s*c,this._offsetNext=r*c}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,o=this.valueSize,a=e*o,l=a-o,c=this._offsetPrev,u=this._offsetNext,h=this._weightPrev,d=this._weightNext,f=(n-t)/(i-t),p=f*f,_=p*f,m=-h*_+2*h*p-h*f,g=(1+h)*_+(-1.5-2*h)*p+(-0.5+h)*f+1,M=(-1-d)*_+(1.5+d)*p+0.5*f,b=d*_-d*p;for(let y=0;y!==o;++y)s[y]=m*r[c+y]+g*r[l+y]+M*r[a+y]+b*r[u+y];return s}}class tu extends Ui{constructor(e,t,n,i){super(e,t,n,i)}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,o=this.valueSize,a=e*o,l=a-o,c=(n-t)/(i-t),u=1-c;for(let h=0;h!==o;++h)s[h]=r[l+h]*u+r[a+h]*c;return s}}class nu extends Ui{constructor(e,t,n,i){super(e,t,n,i)}interpolate_(e){return this.copySampleValue_(e-1)}}class iu extends Ui{interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,o=this.valueSize,a=e*o,l=a-o,c=this.inTangents,u=this.outTangents;if(!c||!u){let f=(n-t)/(i-t),p=1-f;for(let _=0;_!==o;++_)s[_]=r[l+_]*p+r[a+_]*f;return s}let h=o*2,d=e-1;for(let f=0;f!==o;++f){let p=r[l+f],_=r[a+f],m=d*h+f*2,g=u[m],M=u[m+1],b=e*h+f*2,y=c[b],v=c[b+1],S=Y0(n,t,g,y,i);s[f]=xf(S,p,M,v,_)}return s}}function xf(e,t,n,i,s){let r=1-e;return r*r*r*t+3*r*r*e*n+3*r*e*e*i+e*e*e*s}function q0(e,t,n,i,s){let r=1-e;return 3*r*r*(n-t)+6*r*e*(i-n)+3*e*e*(s-i)}function Y0(e,t,n,i,s){let r=(e-t)/(s-t);for(let o=0;o<8;o++){let a=xf(r,t,n,i,s)-e;if(Math.abs(a)<0.0000000001)break;let l=q0(r,t,n,i,s);if(Math.abs(l)<0.0000000001)break;r=Math.max(0,Math.min(1,r-a/l))}return r}class On{constructor(e,t,n,i){if(e===void 0)throw Error("THREE.KeyframeTrack: track name is undefined");if(t===void 0||t.length===0)throw Error("THREE.KeyframeTrack: no keyframes in track named "+e);this.name=e,this.times=Yi(t,this.TimeBufferType),this.values=Yi(n,this.ValueBufferType),this.setInterpolation(i||this.DefaultInterpolation)}static toJSON(e){let t=e.constructor,n;if(t.toJSON!==this.toJSON)n=t.toJSON(e);else{n={name:e.name,times:Yi(e.times,Array),values:Yi(e.values,Array)};let i=e.getInterpolation();if(i!==e.DefaultInterpolation)n.interpolation=i;if(zr(e.settings))n.settings={inTangents:Yi(e.settings.inTangents,Array),outTangents:Yi(e.settings.outTangents,Array)}}return n.type=e.ValueTypeName,n}InterpolantFactoryMethodDiscrete(e){return new nu(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodLinear(e){return new tu(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodSmooth(e){return new eu(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodBezier(e){let t=new iu(this.times,this.values,this.getValueSize(),e);if(this.settings)t.inTangents=this.settings.inTangents,t.outTangents=this.settings.outTangents;return t}setInterpolation(e){let t;switch(e){case 2300:t=this.InterpolantFactoryMethodDiscrete;break;case 2301:t=this.InterpolantFactoryMethodLinear;break;case 2302:t=this.InterpolantFactoryMethodSmooth;break;case 2303:t=this.InterpolantFactoryMethodBezier;break}if(t===void 0){let n="unsupported interpolation for "+this.ValueTypeName+" keyframe track named "+this.name;if(this.createInterpolant===void 0)if(e!==this.DefaultInterpolation)this.setInterpolation(this.DefaultInterpolation);else throw Error(n);return Be("KeyframeTrack:",n),this}return this.createInterpolant=t,this}getInterpolation(){switch(this.createInterpolant){case this.InterpolantFactoryMethodDiscrete:return 2300;case this.InterpolantFactoryMethodLinear:return 2301;case this.InterpolantFactoryMethodSmooth:return 2302;case this.InterpolantFactoryMethodBezier:return 2303}}getValueSize(){return this.values.length/this.times.length}shift(e){if(e!==0){let t=this.times;for(let n=0,i=t.length;n!==i;++n)t[n]+=e;if(zr(this.settings))hd(this.settings.inTangents,e),hd(this.settings.outTangents,e)}return this}scale(e){if(e!==1){let t=this.times;for(let n=0,i=t.length;n!==i;++n)t[n]*=e;if(zr(this.settings))dd(this.settings.inTangents,e),dd(this.settings.outTangents,e)}return this}trim(e,t){let n=this.times,i=n.length,s=0,r=i-1;while(s!==i&&n[s]<e)++s;while(r!==-1&&n[r]>t)--r;if(++r,s!==0||r!==i){if(s>=r)r=Math.max(r,1),s=r-1;let o=this.getValueSize();this.times=n.slice(s,r),this.values=this.values.slice(s*o,r*o)}return this}validate(){let e=!0,t=this.getValueSize();if(t-Math.floor(t)!==0)Ze("KeyframeTrack: Invalid value size in track.",this),e=!1;let n=this.times,i=this.values,s=n.length;if(s===0)Ze("KeyframeTrack: Track is empty.",this),e=!1;let r=null;for(let o=0;o!==s;o++){let a=n[o];if(typeof a==="number"&&isNaN(a)){Ze("KeyframeTrack: Time is not a valid number.",this,o,a),e=!1;break}if(r!==null&&r>a){Ze("KeyframeTrack: Out of order keys.",this,o,a,r),e=!1;break}r=a}if(i!==void 0){if(s0(i))for(let o=0,a=i.length;o!==a;++o){let l=i[o];if(isNaN(l)){Ze("KeyframeTrack: Value is not a valid number.",this,o,l),e=!1;break}}}return e}optimize(){let e=this.times.slice(),t=this.values.slice(),n=this.getValueSize(),i=this.getInterpolation()===2302,s=e.length-1,r=1;for(let o=1;o<s;++o){let a=!1,l=e[o],c=e[o+1];if(l!==c&&(o!==1||l!==e[0]))if(!i){let u=o*n,h=u-n,d=u+n;for(let f=0;f!==n;++f){let p=t[u+f];if(p!==t[h+f]||p!==t[d+f]){a=!0;break}}}else a=!0;if(a){if(o!==r){e[r]=e[o];let u=o*n,h=r*n;for(let d=0;d!==n;++d)t[h+d]=t[u+d]}++r}}if(s>0){e[r]=e[s];for(let o=s*n,a=r*n,l=0;l!==n;++l)t[a+l]=t[o+l];++r}if(r!==e.length)this.times=e.slice(0,r),this.values=t.slice(0,r*n);else this.times=e,this.values=t;return this}clone(){let e=this.times.slice(),t=this.values.slice(),i=new this.constructor(this.name,e,t);if(i.createInterpolant=this.createInterpolant,zr(this.settings))i.settings={inTangents:this.settings.inTangents.slice(),outTangents:this.settings.outTangents.slice()};return i}}function hd(e,t){for(let n=0,i=e.length;n!==i;n+=2)e[n]+=t}function dd(e,t){for(let n=0,i=e.length;n!==i;n+=2)e[n]*=t}On.prototype.ValueTypeName="";On.prototype.TimeBufferType=Float32Array;On.prototype.ValueBufferType=Float32Array;On.prototype.DefaultInterpolation=2301;class as extends On{constructor(e,t,n){super(e,t,n)}}as.prototype.ValueTypeName="bool";as.prototype.ValueBufferType=Array;as.prototype.DefaultInterpolation=2300;as.prototype.InterpolantFactoryMethodLinear=void 0;as.prototype.InterpolantFactoryMethodSmooth=void 0;class Ta extends On{constructor(e,t,n,i){super(e,t,n,i)}}Ta.prototype.ValueTypeName="color";class ls extends On{constructor(e,t,n,i){super(e,t,n,i)}}ls.prototype.ValueTypeName="number";class su extends Ui{constructor(e,t,n,i){super(e,t,n,i)}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,o=this.valueSize,a=(n-t)/(i-t),l=e*o;for(let c=l+o;l!==c;l+=4)ye.slerpFlat(s,0,r,l-o,r,l,a);return s}}class cs extends On{constructor(e,t,n,i){super(e,t,n,i)}InterpolantFactoryMethodLinear(e){return new su(this.times,this.values,this.getValueSize(),e)}}cs.prototype.ValueTypeName="quaternion";cs.prototype.InterpolantFactoryMethodSmooth=void 0;class us extends On{constructor(e,t,n){super(e,t,n)}}us.prototype.ValueTypeName="string";us.prototype.ValueBufferType=Array;us.prototype.DefaultInterpolation=2300;us.prototype.InterpolantFactoryMethodLinear=void 0;us.prototype.InterpolantFactoryMethodSmooth=void 0;class Is extends On{constructor(e,t,n,i){super(e,t,n,i)}}Is.prototype.ValueTypeName="vector";class wa{constructor(e="",t=-1,n=[],i=2500){if(this.name=e,this.tracks=n,this.duration=t,this.blendMode=i,this.uuid=hi(),this.userData={},this.duration<0)this.resetDuration()}static parse(e){let t=[],n=e.tracks,i=1/(e.fps||1);for(let r=0,o=n.length;r!==o;++r)t.push($0(n[r]).scale(i));let s=new this(e.name,e.duration,t,e.blendMode);return s.uuid=e.uuid,s.userData=JSON.parse(e.userData||"{}"),s}static toJSON(e){let t=[],n=e.tracks,i={name:e.name,duration:e.duration,tracks:t,uuid:e.uuid,blendMode:e.blendMode,userData:JSON.stringify(e.userData)};for(let s=0,r=n.length;s!==r;++s)t.push(On.toJSON(n[s]));return i}static CreateFromMorphTargetSequence(e,t,n,i){let s=t.length,r=[];for(let o=0;o<s;o++){let a=[],l=[];a.push((o+s-1)%s,o,(o+1)%s),l.push(0,1,0);let c=W0(a);if(a=ud(a,1,c),l=ud(l,1,c),!i&&a[0]===0)a.push(s),l.push(l[0]);r.push(new ls(".morphTargetInfluences["+t[o].name+"]",a,l).scale(1/n))}return new this(e,-1,r)}static findByName(e,t){let n=e;if(!Array.isArray(e)){let i=e;n=i.geometry&&i.geometry.animations||i.animations}for(let i=0;i<n.length;i++)if(n[i].name===t)return n[i];return null}static CreateClipsFromMorphTargetSequences(e,t,n){let i={},s=/^([\w-]*?)([\d]+)$/;for(let o=0,a=e.length;o<a;o++){let l=e[o],c=l.name.match(s);if(c&&c.length>1){let u=c[1],h=i[u];if(!h)i[u]=h=[];h.push(l)}}let r=[];for(let o in i)r.push(this.CreateFromMorphTargetSequence(o,i[o],t,n));return r}resetDuration(){let e=this.tracks,t=0;for(let n=0,i=e.length;n!==i;++n){let s=this.tracks[n];t=Math.max(t,s.times[s.times.length-1])}return this.duration=t,this}trim(){for(let e=0;e<this.tracks.length;e++)this.tracks[e].trim(0,this.duration);return this}validate(){let e=!0;for(let t=0;t<this.tracks.length;t++)e=e&&this.tracks[t].validate();return e}optimize(){for(let e=0;e<this.tracks.length;e++)this.tracks[e].optimize();return this}clone(){let e=[];for(let n=0;n<this.tracks.length;n++)e.push(this.tracks[n].clone());let t=new this.constructor(this.name,this.duration,e,this.blendMode);return t.userData=JSON.parse(JSON.stringify(this.userData)),t}toJSON(){return this.constructor.toJSON(this)}}function Z0(e){switch(e.toLowerCase()){case"scalar":case"double":case"float":case"number":case"integer":return ls;case"vector":case"vector2":case"vector3":case"vector4":return Is;case"color":return Ta;case"quaternion":return cs;case"bool":case"boolean":return as;case"string":return us}throw Error("THREE.KeyframeTrack: Unsupported typeName: "+e)}function $0(e){if(e.type===void 0)throw Error("THREE.KeyframeTrack: track type undefined, can not parse");let t=Z0(e.type);if(e.times===void 0){let i=[],s=[];X0(e.keys,i,s,"value"),e.times=i,e.values=s}let n;if(t.parse!==void 0)n=t.parse(e);else n=new t(e.name,e.times,e.values,e.interpolation);if(zr(e.settings))n.settings={inTangents:Yi(e.settings.inTangents,Float32Array),outTangents:Yi(e.settings.outTangents,Float32Array)};return n}var ai={enabled:!1,files:{},add:function(e,t){if(this.enabled===!1)return;if(fd(e))return;this.files[e]=t},get:function(e){if(this.enabled===!1)return;if(fd(e))return;return this.files[e]},remove:function(e){delete this.files[e]},clear:function(){this.files={}}};function fd(e){try{let t=e.slice(e.indexOf(":")+1);return new URL(t).protocol==="blob:"}catch(t){return!1}}class ru{constructor(e,t,n){let i=this,s=!1,r=0,o=0,a=void 0,l=[];this.onStart=void 0,this.onLoad=e,this.onProgress=t,this.onError=n,this._abortController=null,this.itemStart=function(c){if(o++,s===!1){if(i.onStart!==void 0)i.onStart(c,r,o)}s=!0},this.itemEnd=function(c){if(r++,i.onProgress!==void 0)i.onProgress(c,r,o);if(r===o){if(s=!1,i.onLoad!==void 0)i.onLoad()}},this.itemError=function(c){if(i.onError!==void 0)i.onError(c)},this.resolveURL=function(c){if(c=c.normalize("NFC"),a)return a(c);return c},this.setURLModifier=function(c){return a=c,this},this.addHandler=function(c,u){return l.push(c,u),this},this.removeHandler=function(c){let u=l.indexOf(c);if(u!==-1)l.splice(u,2);return this},this.getHandler=function(c){for(let u=0,h=l.length;u<h;u+=2){let d=l[u],f=l[u+1];if(d.global)d.lastIndex=0;if(d.test(c))return f}return null},this.abort=function(){return this.abortController.abort(),this._abortController=null,this}}get abortController(){if(!this._abortController)this._abortController=new AbortController;return this._abortController}}var yf=new ru;class Di{constructor(e){if(this.manager=e!==void 0?e:yf,this.crossOrigin="anonymous",this.withCredentials=!1,this.path="",this.resourcePath="",this.requestHeader={},this.priority="auto",this.cache="default",typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}load(){}loadAsync(e,t){let n=this;return new Promise(function(i,s){n.load(e,i,t,s)})}parse(){}setCrossOrigin(e){return this.crossOrigin=e,this}setWithCredentials(e){return this.withCredentials=e,this}setPath(e){return this.path=e,this}setResourcePath(e){return this.resourcePath=e,this}setRequestHeader(e){return this.requestHeader=e,this}setPriority(e){return this.priority=e,this}setCache(e){return this.cache=e,this}abort(){return this}}Di.DEFAULT_MATERIAL_NAME="__DEFAULT";var wi={};class vf extends Error{constructor(e,t){super(e);this.response=t}}class oo extends Di{constructor(e){super(e);this.mimeType="",this.responseType="",this._abortController=new AbortController}load(e,t,n,i){if(e===void 0)e="";if(this.path!==void 0)e=this.path+e;e=this.manager.resolveURL(e);let s=ai.get(`file:${e}`);if(s!==void 0){this.manager.itemStart(e),setTimeout(()=>{if(t)t(s);this.manager.itemEnd(e)},0);return}if(wi[e]!==void 0){wi[e].push({onLoad:t,onProgress:n,onError:i});return}wi[e]=[],wi[e].push({onLoad:t,onProgress:n,onError:i});let r=new Request(e,{headers:new Headers(this.requestHeader),credentials:this.withCredentials?"include":"same-origin",priority:this.priority,cache:this.cache,signal:typeof AbortSignal.any==="function"?AbortSignal.any([this._abortController.signal,this.manager.abortController.signal]):this._abortController.signal}),o=this.mimeType,a=this.responseType;fetch(r).then((l)=>{if(l.status===200||l.status===0){if(l.status===0)Be("FileLoader: HTTP Status 0 received.");if(typeof ReadableStream>"u"||l.body===void 0||l.body.getReader===void 0)return l;let c=wi[e],u=l.body.getReader(),h=l.headers.get("X-File-Size")||l.headers.get("Content-Length"),d=h?parseInt(h):0,f=d!==0,p=0,_=new ReadableStream({start(m){g();function g(){u.read().then(({done:M,value:b})=>{if(M)m.close();else{p+=b.byteLength;let y=new ProgressEvent("progress",{lengthComputable:f,loaded:p,total:d});for(let v=0,S=c.length;v<S;v++){let x=c[v];if(x.onProgress)x.onProgress(y)}m.enqueue(b),g()}},(M)=>{m.error(M)})}}});return new Response(_)}else throw new vf(`fetch for "${l.url}" responded with ${l.status}: ${l.statusText}`,l)}).then((l)=>{switch(a){case"arraybuffer":return l.arrayBuffer();case"blob":return l.blob();case"document":return l.text().then((c)=>new DOMParser().parseFromString(c,o));case"json":return l.json();default:if(o==="")return l.text();else{let u=/charset="?([^;"\s]*)"?/i.exec(o),h=u&&u[1]?u[1].toLowerCase():void 0,d=new TextDecoder(h);return l.arrayBuffer().then((f)=>d.decode(f))}}}).then((l)=>{ai.add(`file:${e}`,l);let c=wi[e];delete wi[e];for(let u=0,h=c.length;u<h;u++){let d=c[u];if(d.onLoad)d.onLoad(l)}}).catch((l)=>{let c=wi[e];if(c===void 0)throw this.manager.itemError(e),l;delete wi[e];for(let u=0,h=c.length;u<h;u++){let d=c[u];if(d.onError)d.onError(l)}this.manager.itemError(e)}).finally(()=>{this.manager.itemEnd(e)}),this.manager.itemStart(e)}setResponseType(e){return this.responseType=e,this}setMimeType(e){return this.mimeType=e,this}abort(){return this._abortController.abort(),this._abortController=new AbortController,this}}var sr=new WeakMap;class ao extends Di{constructor(e){super(e)}load(e,t,n,i){if(this.path!==void 0)e=this.path+e;e=this.manager.resolveURL(e);let s=this,r=ai.get(`image:${e}`);if(r!==void 0){if(r.complete===!0)s.manager.itemStart(e),setTimeout(function(){if(t)t(r);s.manager.itemEnd(e)},0);else{let u=sr.get(r);if(u===void 0)u=[],sr.set(r,u);u.push({onLoad:t,onError:i})}return r}let o=lr("img");function a(){if(c(),t)t(this);let u=sr.get(this)||[];for(let h=0;h<u.length;h++){let d=u[h];if(d.onLoad)d.onLoad(this)}sr.delete(this),s.manager.itemEnd(e)}function l(u){if(c(),i)i(u);ai.remove(`image:${e}`);let h=sr.get(this)||[];for(let d=0;d<h.length;d++){let f=h[d];if(f.onError)f.onError(u)}sr.delete(this),s.manager.itemError(e),s.manager.itemEnd(e)}function c(){o.removeEventListener("load",a,!1),o.removeEventListener("error",l,!1)}if(o.addEventListener("load",a,!1),o.addEventListener("error",l,!1),e.slice(0,5)!=="data:"){if(this.crossOrigin!==void 0)o.crossOrigin=this.crossOrigin}return ai.add(`image:${e}`,o),s.manager.itemStart(e),o.fetchPriority=this.priority,o.src=e,o}}class Aa extends Di{constructor(e){super(e)}load(e,t,n,i){let s=new Yt,r=new ao(this.manager);return r.setPriority(this.priority),r.setCache(this.cache),r.setCrossOrigin(this.crossOrigin),r.setPath(this.path),r.load(e,function(o){if(s.image=o,s.needsUpdate=!0,t!==void 0)t(s)},n,i),s}}class Ls extends ot{static registerNode(e){this.prototype._lightNode=e}constructor(e,t=1){super();this.isLight=!0,this.type="Light",this.color=new Se(e),this.intensity=t}copy(e,t){return super.copy(e,t),this.color.copy(e.color),this.intensity=e.intensity,this}toJSON(e){let t=super.toJSON(e);return t.object.color=this.color.getHex(),t.object.intensity=this.intensity,t}}class Ra extends Ls{constructor(e,t,n){super(e,n);this.isHemisphereLight=!0,this.type="HemisphereLight",this.position.copy(ot.DEFAULT_UP),this.updateMatrix(),this.groundColor=new Se(t)}copy(e,t){return super.copy(e,t),this.groundColor.copy(e.groundColor),this}toJSON(e){let t=super.toJSON(e);return t.object.groundColor=this.groundColor.getHex(),t}}var Bl=new Re,pd=new A,md=new A;class lo{constructor(e){this.camera=e,this.intensity=1,this.bias=0,this.biasNode=null,this.normalBias=0,this.radius=1,this.blurSamples=8,this.mapSize=new De(512,512),this.mapType=1009,this.map=null,this.mapPass=null,this.matrix=new Re,this.autoUpdate=!0,this.needsUpdate=!1,this._frustum=new bs,this._frameExtents=new De(1,1),this._viewportCount=1,this._viewports=[new Pt(0,0,1,1)]}getViewportCount(){return this._viewportCount}getCamera(){return this.camera}getFrustum(){return this._frustum}updateMatrices(e){let t=this.camera;pd.setFromMatrixPosition(e.matrixWorld),t.position.copy(pd),md.setFromMatrixPosition(e.target.matrixWorld),t.lookAt(md),t.updateMatrixWorld(),this._updateMatrix(t,this.matrix,this._frustum)}_updateMatrix(e,t,n,i){Bl.multiplyMatrices(e.projectionMatrix,e.matrixWorldInverse),n.setFromProjectionMatrix(Bl,e.coordinateSystem,e.reversedDepth);let s=this._frameExtents,r=i?i.z/s.x:1,o=i?i.w/s.y:1,a=i?i.x/s.x:0,l=i?i.y/s.y:0;if(e.coordinateSystem===2001||e.reversedDepth)t.set(0.5*r,0,0,0.5*r+a,0,0.5*o,0,0.5*o+l,0,0,1,0,0,0,0,1);else t.set(0.5*r,0,0,0.5*r+a,0,0.5*o,0,0.5*o+l,0,0,0.5,0.5,0,0,0,1);t.multiply(Bl)}getViewport(e){return this._viewports[e]}getFrameExtents(){return this._frameExtents}dispose(){if(this.map)this.map.dispose();if(this.mapPass)this.mapPass.dispose()}copy(e){return this.camera=e.camera.clone(),this.intensity=e.intensity,this.bias=e.bias,this.radius=e.radius,this.autoUpdate=e.autoUpdate,this.needsUpdate=e.needsUpdate,this.normalBias=e.normalBias,this.blurSamples=e.blurSamples,this.mapSize.copy(e.mapSize),this.mapType=e.mapType,this.biasNode=e.biasNode,this}clone(){return new this.constructor().copy(this)}toJSON(){let e={};return e.intensity=this.intensity,e.bias=this.bias,e.normalBias=this.normalBias,e.radius=this.radius,e.blurSamples=this.blurSamples,e.mapSize=this.mapSize.toArray(),e.mapType=this.mapType,e.camera=this.camera.toJSON(!1).object,delete e.camera.matrix,e}}var ea=new A,ta=new ye,oi=new A;class Ca extends ot{constructor(){super();this.isCamera=!0,this.type="Camera",this.matrixWorldInverse=new Re,this.projectionMatrix=new Re,this.projectionMatrixInverse=new Re,this.coordinateSystem=2000,this._reversedDepth=!1}get reversedDepth(){return this._reversedDepth}copy(e,t){return super.copy(e,t),this.matrixWorldInverse.copy(e.matrixWorldInverse),this.projectionMatrix.copy(e.projectionMatrix),this.projectionMatrixInverse.copy(e.projectionMatrixInverse),this.coordinateSystem=e.coordinateSystem,this}getWorldDirection(e){return super.getWorldDirection(e).negate()}updateMatrixWorld(e){if(super.updateMatrixWorld(e),this.matrixWorld.decompose(ea,ta,oi),oi.x===1&&oi.y===1&&oi.z===1)this.matrixWorldInverse.copy(this.matrixWorld).invert();else this.matrixWorldInverse.compose(ea,ta,oi.set(1,1,1)).invert()}updateWorldMatrix(e,t,n=!1){if(super.updateWorldMatrix(e,t,n),this.matrixWorld.decompose(ea,ta,oi),oi.x===1&&oi.y===1&&oi.z===1)this.matrixWorldInverse.copy(this.matrixWorld).invert();else this.matrixWorldInverse.compose(ea,ta,oi.set(1,1,1)).invert()}clone(){return new this.constructor().copy(this)}}var qi=new A,gd=new De,_d=new De;class sn extends Ca{constructor(e=50,t=1,n=0.1,i=2000){super();this.isPerspectiveCamera=!0,this.type="PerspectiveCamera",this.fov=e,this.zoom=1,this.near=n,this.far=i,this.focus=10,this.aspect=t,this.view=null,this.filmGauge=35,this.filmOffset=0,this.updateProjectionMatrix()}copy(e,t){return super.copy(e,t),this.fov=e.fov,this.zoom=e.zoom,this.near=e.near,this.far=e.far,this.focus=e.focus,this.aspect=e.aspect,this.view=e.view===null?null:Object.assign({},e.view),this.filmGauge=e.filmGauge,this.filmOffset=e.filmOffset,this}setFocalLength(e){let t=0.5*this.getFilmHeight()/e;this.fov=Es*2*Math.atan(t),this.updateProjectionMatrix()}getFocalLength(){let e=Math.tan(Vr*0.5*this.fov);return 0.5*this.getFilmHeight()/e}getEffectiveFOV(){return Es*2*Math.atan(Math.tan(Vr*0.5*this.fov)/this.zoom)}getFilmWidth(){return this.filmGauge*Math.min(this.aspect,1)}getFilmHeight(){return this.filmGauge/Math.max(this.aspect,1)}getViewBounds(e,t,n){qi.set(-1,-1,0.5).applyMatrix4(this.projectionMatrixInverse),t.set(qi.x,qi.y).multiplyScalar(-e/qi.z),qi.set(1,1,0.5).applyMatrix4(this.projectionMatrixInverse),n.set(qi.x,qi.y).multiplyScalar(-e/qi.z)}getViewSize(e,t){return this.getViewBounds(e,gd,_d),t.subVectors(_d,gd)}setViewOffset(e,t,n,i,s,r){if(this.aspect=e/t,this.view===null)this.view={enabled:!0,fullWidth:1,fullHeight:1,offsetX:0,offsetY:0,width:1,height:1};this.view.enabled=!0,this.view.fullWidth=e,this.view.fullHeight=t,this.view.offsetX=n,this.view.offsetY=i,this.view.width=s,this.view.height=r,this.updateProjectionMatrix()}clearViewOffset(){if(this.view!==null)this.view.enabled=!1;this.updateProjectionMatrix()}updateProjectionMatrix(){let e=this.near,t=e*Math.tan(Vr*0.5*this.fov)/this.zoom,n=2*t,i=this.aspect*n,s=-0.5*i,r=this.view;if(this.view!==null&&this.view.enabled){let{fullWidth:a,fullHeight:l}=r;s+=r.offsetX*i/a,t-=r.offsetY*n/l,i*=r.width/a,n*=r.height/l}let o=this.filmOffset;if(o!==0)s+=e*o/this.getFilmWidth();this.projectionMatrix.makePerspective(s,s+i,t,t-n,e,this.far,this.coordinateSystem,this.reversedDepth),this.projectionMatrixInverse.copy(this.projectionMatrix).invert()}toJSON(e){let t=super.toJSON(e);if(t.object.fov=this.fov,t.object.zoom=this.zoom,t.object.near=this.near,t.object.far=this.far,t.object.focus=this.focus,t.object.aspect=this.aspect,this.view!==null)t.object.view=Object.assign({},this.view);return t.object.filmGauge=this.filmGauge,t.object.filmOffset=this.filmOffset,t}}class Mf extends lo{constructor(){super(new sn(50,1,0.5,500));this.isSpotLightShadow=!0,this.focus=1,this.aspect=1}updateMatrices(e){let t=this.camera,n=Es*2*e.angle*this.focus,i=this.mapSize.width/this.mapSize.height*this.aspect,s=e.distance||t.far;if(n!==t.fov||i!==t.aspect||s!==t.far)t.fov=n,t.aspect=i,t.far=s,t.updateProjectionMatrix();super.updateMatrices(e)}copy(e){return super.copy(e),this.focus=e.focus,this.aspect=e.aspect,this}toJSON(){let e=super.toJSON();return e.focus=this.focus,e.aspect=this.aspect,e}}class Pa extends Ls{constructor(e,t,n=0,i=Math.PI/3,s=0,r=2){super(e,t);this.isSpotLight=!0,this.type="SpotLight",this.position.copy(ot.DEFAULT_UP),this.updateMatrix(),this.target=new ot,this.distance=n,this.angle=i,this.penumbra=s,this.decay=r,this.map=null,this.shadow=new Mf}get power(){return this.intensity*Math.PI}set power(e){this.intensity=e/Math.PI}dispose(){super.dispose(),this.shadow.dispose()}copy(e,t){return super.copy(e,t),this.distance=e.distance,this.angle=e.angle,this.penumbra=e.penumbra,this.decay=e.decay,this.target=e.target.clone(),this.map=e.map,this.shadow=e.shadow.clone(),this}toJSON(e){let t=super.toJSON(e);if(t.object.distance=this.distance,t.object.angle=this.angle,t.object.decay=this.decay,t.object.penumbra=this.penumbra,t.object.target=this.target.uuid,this.map&&this.map.isTexture)t.object.map=this.map.toJSON(e).uuid;return t.object.shadow=this.shadow.toJSON(),t}}class Sf extends lo{constructor(){super(new sn(90,1,0.5,500));this.isPointLightShadow=!0}}class Ia extends Ls{constructor(e,t,n=0,i=2){super(e,t);this.isPointLight=!0,this.type="PointLight",this.distance=n,this.decay=i,this.shadow=new Sf}get power(){return this.intensity*4*Math.PI}set power(e){this.intensity=e/(4*Math.PI)}dispose(){super.dispose(),this.shadow.dispose()}copy(e,t){return super.copy(e,t),this.distance=e.distance,this.decay=e.decay,this.shadow=e.shadow.clone(),this}toJSON(e){let t=super.toJSON(e);return t.object.distance=this.distance,t.object.decay=this.decay,t.object.shadow=this.shadow.toJSON(),t}}class vr extends Ca{constructor(e=-1,t=1,n=1,i=-1,s=0.1,r=2000){super();this.isOrthographicCamera=!0,this.type="OrthographicCamera",this.zoom=1,this.view=null,this.left=e,this.right=t,this.top=n,this.bottom=i,this.near=s,this.far=r,this.updateProjectionMatrix()}copy(e,t){return super.copy(e,t),this.left=e.left,this.right=e.right,this.top=e.top,this.bottom=e.bottom,this.near=e.near,this.far=e.far,this.zoom=e.zoom,this.view=e.view===null?null:Object.assign({},e.view),this}setViewOffset(e,t,n,i,s,r){if(this.view===null)this.view={enabled:!0,fullWidth:1,fullHeight:1,offsetX:0,offsetY:0,width:1,height:1};this.view.enabled=!0,this.view.fullWidth=e,this.view.fullHeight=t,this.view.offsetX=n,this.view.offsetY=i,this.view.width=s,this.view.height=r,this.updateProjectionMatrix()}clearViewOffset(){if(this.view!==null)this.view.enabled=!1;this.updateProjectionMatrix()}updateProjectionMatrix(){let e=(this.right-this.left)/(2*this.zoom),t=(this.top-this.bottom)/(2*this.zoom),n=(this.right+this.left)/2,i=(this.top+this.bottom)/2,s=n-e,r=n+e,o=i+t,a=i-t;if(this.view!==null&&this.view.enabled){let l=(this.right-this.left)/this.view.fullWidth/this.zoom,c=(this.top-this.bottom)/this.view.fullHeight/this.zoom;s+=l*this.view.offsetX,r=s+l*this.view.width,o-=c*this.view.offsetY,a=o-c*this.view.height}this.projectionMatrix.makeOrthographic(s,r,o,a,this.near,this.far,this.coordinateSystem,this.reversedDepth),this.projectionMatrixInverse.copy(this.projectionMatrix).invert()}toJSON(e){let t=super.toJSON(e);if(t.object.zoom=this.zoom,t.object.left=this.left,t.object.right=this.right,t.object.top=this.top,t.object.bottom=this.bottom,t.object.near=this.near,t.object.far=this.far,this.view!==null)t.object.view=Object.assign({},this.view);return t}}class Ef extends lo{constructor(){super(new vr(-5,5,5,-5,0.5,500));this.isDirectionalLightShadow=!0}}class Mr extends Ls{constructor(e,t){super(e,t);this.isDirectionalLight=!0,this.type="DirectionalLight",this.position.copy(ot.DEFAULT_UP),this.updateMatrix(),this.target=new ot,this.shadow=new Ef}dispose(){super.dispose(),this.shadow.dispose()}copy(e){return super.copy(e),this.target=e.target.clone(),this.shadow=e.shadow.clone(),this}toJSON(e){let t=super.toJSON(e);return t.object.shadow=this.shadow.toJSON(),t.object.target=this.target.uuid,t}}class La extends Ls{constructor(e,t){super(e,t);this.isAmbientLight=!0,this.type="AmbientLight"}}class hs{static extractUrlBase(e){let t=e.lastIndexOf("/");if(t===-1)return"./";return e.slice(0,t+1)}static resolveURL(e,t){if(typeof e!=="string"||e==="")return"";if(/^https?:\/\//i.test(t)&&/^\//.test(e))t=t.replace(/(^https?:\/\/[^\/]+).*/i,"$1");if(/^(https?:)?\/\//i.test(e))return e;if(/^data:.*,.*$/i.test(e))return e;if(/^blob:.*$/i.test(e))return e;return t+e}}var kl=new WeakMap;class Na extends Di{constructor(e){super(e);if(this.isImageBitmapLoader=!0,typeof createImageBitmap>"u")Be("ImageBitmapLoader: createImageBitmap() not supported.");if(typeof fetch>"u")Be("ImageBitmapLoader: fetch() not supported.");this.options={premultiplyAlpha:"none"},this._abortController=new AbortController}setOptions(e){return this.options=e,this}load(e,t,n,i){if(e===void 0)e="";if(this.path!==void 0)e=this.path+e;e=this.manager.resolveURL(e);let s=this,r=ai.get(`image-bitmap:${e}`);if(r!==void 0){if(s.manager.itemStart(e),r.then){r.then((l)=>{if(kl.has(r)===!0){if(i)i(kl.get(r));s.manager.itemError(e),s.manager.itemEnd(e)}else{if(t)t(l);s.manager.itemEnd(e)}});return}setTimeout(function(){if(t)t(r);s.manager.itemEnd(e)},0);return}let o={};o.credentials=this.withCredentials||this.crossOrigin!=="anonymous"?"include":"same-origin",o.headers=this.requestHeader,o.priority=this.priority,o.cache=this.cache,o.signal=typeof AbortSignal.any==="function"?AbortSignal.any([this._abortController.signal,this.manager.abortController.signal]):this._abortController.signal;let a=fetch(e,o).then(function(l){return l.blob()}).then(function(l){return createImageBitmap(l,Object.assign({},s.options,{colorSpaceConversion:"none"}))}).then(function(l){if(ai.add(`image-bitmap:${e}`,l),t)t(l);return s.manager.itemEnd(e),l}).catch(function(l){if(i)i(l);kl.set(a,l),ai.remove(`image-bitmap:${e}`),s.manager.itemError(e),s.manager.itemEnd(e)});ai.add(`image-bitmap:${e}`,a),s.manager.itemStart(e)}abort(){return this._abortController.abort(),this._abortController=new AbortController,this}}var rr=-90,or=1;class co extends ot{constructor(e,t,n){super();this.type="CubeCamera",this.renderTarget=n,this.coordinateSystem=null,this.activeMipmapLevel=0;let i=new sn(rr,or,e,t);i.layers=this.layers,this.add(i);let s=new sn(rr,or,e,t);s.layers=this.layers,this.add(s);let r=new sn(rr,or,e,t);r.layers=this.layers,this.add(r);let o=new sn(rr,or,e,t);o.layers=this.layers,this.add(o);let a=new sn(rr,or,e,t);a.layers=this.layers,this.add(a);let l=new sn(rr,or,e,t);l.layers=this.layers,this.add(l)}updateCoordinateSystem(){let e=this.coordinateSystem,t=this.children.concat(),[n,i,s,r,o,a]=t;for(let l of t)this.remove(l);if(e===2000)n.up.set(0,1,0),n.lookAt(1,0,0),i.up.set(0,1,0),i.lookAt(-1,0,0),s.up.set(0,0,-1),s.lookAt(0,1,0),r.up.set(0,0,1),r.lookAt(0,-1,0),o.up.set(0,1,0),o.lookAt(0,0,1),a.up.set(0,1,0),a.lookAt(0,0,-1);else if(e===2001)n.up.set(0,-1,0),n.lookAt(-1,0,0),i.up.set(0,-1,0),i.lookAt(1,0,0),s.up.set(0,0,1),s.lookAt(0,1,0),r.up.set(0,0,-1),r.lookAt(0,-1,0),o.up.set(0,-1,0),o.lookAt(0,0,1),a.up.set(0,-1,0),a.lookAt(0,0,-1);else throw Error("THREE.CubeCamera.updateCoordinateSystem(): Invalid coordinate system: "+e);for(let l of t)this.add(l),l.updateMatrixWorld()}update(e,t){if(this.parent===null)this.updateMatrixWorld();let{renderTarget:n,activeMipmapLevel:i}=this;if(this.coordinateSystem!==e.coordinateSystem)this.coordinateSystem=e.coordinateSystem,this.updateCoordinateSystem();let[s,r,o,a,l,c]=this.children,u=e.getRenderTarget(),h=e.getActiveCubeFace(),d=e.getActiveMipmapLevel(),f=e.xr.enabled;e.xr.enabled=!1;let p=n.texture.mipmapsAutoUpdate;n.texture.mipmapsAutoUpdate=!1;let _=!1;if(e.isWebGLRenderer===!0)_=e.state.buffers.depth.getReversed();else _=e.reversedDepthBuffer;if(e.setRenderTarget(n,0,i),_&&e.autoClear===!1)e.clearDepth();if(e.render(t,s),e.setRenderTarget(n,1,i),_&&e.autoClear===!1)e.clearDepth();if(e.render(t,r),e.setRenderTarget(n,2,i),_&&e.autoClear===!1)e.clearDepth();if(e.render(t,o),e.setRenderTarget(n,3,i),_&&e.autoClear===!1)e.clearDepth();if(e.render(t,a),e.setRenderTarget(n,4,i),_&&e.autoClear===!1)e.clearDepth();if(e.render(t,l),n.texture.mipmapsAutoUpdate=p,e.setRenderTarget(n,5,i),_&&e.autoClear===!1)e.clearDepth();e.render(t,c),e.setRenderTarget(u,h,d),e.xr.enabled=f,n.texture.needsPMREMUpdate=!0}}class ou extends sn{constructor(e=[]){super();this.isArrayCamera=!0,this.isMultiViewCamera=!1,this.cameras=e,this.perCameraFrustumCulled=!1}}var au="\\[\\]\\.:\\/",j0=new RegExp("["+au+"]","g"),lu="[^"+au+"]",K0="[^"+au.replace("\\.","")+"]",J0=/((?:WC+[\/:])*)/.source.replace("WC",lu),Q0=/(WCOD+)?/.source.replace("WCOD",K0),e_=/(?:\.(WC+)(?:\[(.+)\])?)?/.source.replace("WC",lu),t_=/\.(WC+)(?:\[(.+)\])?/.source.replace("WC",lu),n_=new RegExp("^"+J0+Q0+e_+t_+"$"),i_=["material","materials","bones","map"];class bf{constructor(e,t,n){let i=n||pt.parseTrackName(t);this._targetGroup=e,this._bindings=e.subscribe_(t,i)}getValue(e,t){this.bind();let n=this._targetGroup.nCachedObjects_,i=this._bindings[n];if(i!==void 0)i.getValue(e,t)}setValue(e,t){let n=this._bindings;for(let i=this._targetGroup.nCachedObjects_,s=n.length;i!==s;++i)n[i].setValue(e,t)}bind(){let e=this._bindings;for(let t=this._targetGroup.nCachedObjects_,n=e.length;t!==n;++t)e[t].bind()}unbind(){let e=this._bindings;for(let t=this._targetGroup.nCachedObjects_,n=e.length;t!==n;++t)e[t].unbind()}}class pt{constructor(e,t,n){this.path=t,this.parsedPath=n||pt.parseTrackName(t),this.node=pt.findNode(e,this.parsedPath.nodeName),this.rootNode=e,this.getValue=this._getValue_unbound,this.setValue=this._setValue_unbound}static create(e,t,n){if(!(e&&e.isAnimationObjectGroup))return new pt(e,t,n);else return new pt.Composite(e,t,n)}static sanitizeNodeName(e){return e.replace(/\s/g,"_").replace(j0,"")}static parseTrackName(e){let t=n_.exec(e);if(t===null)throw Error("THREE.PropertyBinding: Cannot parse trackName: "+e);let n={nodeName:t[2],objectName:t[3],objectIndex:t[4],propertyName:t[5],propertyIndex:t[6]},i=n.nodeName&&n.nodeName.lastIndexOf(".");if(i!==void 0&&i!==-1){let s=n.nodeName.substring(i+1);if(i_.indexOf(s)!==-1)n.nodeName=n.nodeName.substring(0,i),n.objectName=s}if(n.propertyName===null||n.propertyName.length===0)throw Error("THREE.PropertyBinding: can not parse propertyName from trackName: "+e);return n}static findNode(e,t){if(t===void 0||t===""||t==="."||t===-1||t===e.name||t===e.uuid)return e;if(e.skeleton){let n=e.skeleton.getBoneByName(t);if(n!==void 0)return n}if(e.children){let n=function(s){for(let r=0;r<s.length;r++){let o=s[r];if(o.name===t||o.uuid===t)return o;let a=n(o.children);if(a)return a}return null},i=n(e.children);if(i)return i}return null}_getValue_unavailable(){}_setValue_unavailable(){}_getValue_direct(e,t){e[t]=this.targetObject[this.propertyName]}_getValue_array(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)e[t++]=n[i]}_getValue_arrayElement(e,t){e[t]=this.resolvedProperty[this.propertyIndex]}_getValue_toArray(e,t){this.resolvedProperty.toArray(e,t)}_setValue_direct(e,t){this.targetObject[this.propertyName]=e[t]}_setValue_direct_setNeedsUpdate(e,t){this.targetObject[this.propertyName]=e[t],this.targetObject.needsUpdate=!0}_setValue_direct_setMatrixWorldNeedsUpdate(e,t){this.targetObject[this.propertyName]=e[t],this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_array(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)n[i]=e[t++]}_setValue_array_setNeedsUpdate(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)n[i]=e[t++];this.targetObject.needsUpdate=!0}_setValue_array_setMatrixWorldNeedsUpdate(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)n[i]=e[t++];this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_arrayElement(e,t){this.resolvedProperty[this.propertyIndex]=e[t]}_setValue_arrayElement_setNeedsUpdate(e,t){this.resolvedProperty[this.propertyIndex]=e[t],this.targetObject.needsUpdate=!0}_setValue_arrayElement_setMatrixWorldNeedsUpdate(e,t){this.resolvedProperty[this.propertyIndex]=e[t],this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_fromArray(e,t){this.resolvedProperty.fromArray(e,t)}_setValue_fromArray_setNeedsUpdate(e,t){this.resolvedProperty.fromArray(e,t),this.targetObject.needsUpdate=!0}_setValue_fromArray_setMatrixWorldNeedsUpdate(e,t){this.resolvedProperty.fromArray(e,t),this.targetObject.matrixWorldNeedsUpdate=!0}_getValue_unbound(e,t){this.bind(),this.getValue(e,t)}_setValue_unbound(e,t){this.bind(),this.setValue(e,t)}bind(){let e=this.node,t=this.parsedPath,{objectName:n,propertyName:i,propertyIndex:s}=t;if(!e)e=pt.findNode(this.rootNode,t.nodeName),this.node=e;if(this.getValue=this._getValue_unavailable,this.setValue=this._setValue_unavailable,!e){Be("PropertyBinding: No target node found for track: "+this.path+".");return}if(n){let l=t.objectIndex;switch(n){case"materials":if(!e.material){Ze("PropertyBinding: Can not bind to material as node does not have a material.",this);return}if(!e.material.materials){Ze("PropertyBinding: Can not bind to material.materials as node.material does not have a materials array.",this);return}e=e.material.materials;break;case"bones":if(!e.skeleton){Ze("PropertyBinding: Can not bind to bones as node does not have a skeleton.",this);return}e=e.skeleton.bones;for(let c=0;c<e.length;c++)if(e[c].name===l){l=c;break}break;case"map":if("map"in e){e=e.map;break}if(!e.material){Ze("PropertyBinding: Can not bind to material as node does not have a material.",this);return}if(!e.material.map){Ze("PropertyBinding: Can not bind to material.map as node.material does not have a map.",this);return}e=e.material.map;break;default:if(e[n]===void 0){Ze("PropertyBinding: Can not bind to objectName of node undefined.",this);return}e=e[n]}if(l!==void 0){if(e[l]===void 0){Ze("PropertyBinding: Trying to bind to objectIndex of objectName, but is undefined.",this,e);return}e=e[l]}}let r=e[i];if(r===void 0){let l=t.nodeName;Ze("PropertyBinding: Trying to update property for track: "+l+"."+i+" but it wasn't found.",e);return}let o=this.Versioning.None;if(this.targetObject=e,e.isMaterial===!0)o=this.Versioning.NeedsUpdate;else if(e.isObject3D===!0)o=this.Versioning.MatrixWorldNeedsUpdate;let a=this.BindingType.Direct;if(s!==void 0){if(i==="morphTargetInfluences"){if(!e.geometry){Ze("PropertyBinding: Can not bind to morphTargetInfluences because node does not have a geometry.",this);return}if(!e.geometry.morphAttributes){Ze("PropertyBinding: Can not bind to morphTargetInfluences because node does not have a geometry.morphAttributes.",this);return}if(e.morphTargetDictionary[s]!==void 0)s=e.morphTargetDictionary[s]}a=this.BindingType.ArrayElement,this.resolvedProperty=r,this.propertyIndex=s}else if(r.fromArray!==void 0&&r.toArray!==void 0)a=this.BindingType.HasFromToArray,this.resolvedProperty=r;else if(Array.isArray(r))a=this.BindingType.EntireArray,this.resolvedProperty=r;else this.propertyName=i;this.getValue=this.GetterByBindingType[a],this.setValue=this.SetterByBindingTypeAndVersioning[a][o]}unbind(){this.node=null,this.getValue=this._getValue_unbound,this.setValue=this._setValue_unbound}}pt.Composite=bf;pt.prototype.BindingType={Direct:0,EntireArray:1,ArrayElement:2,HasFromToArray:3};pt.prototype.Versioning={None:0,NeedsUpdate:1,MatrixWorldNeedsUpdate:2};pt.prototype.GetterByBindingType=[pt.prototype._getValue_direct,pt.prototype._getValue_array,pt.prototype._getValue_arrayElement,pt.prototype._getValue_toArray];pt.prototype.SetterByBindingTypeAndVersioning=[[pt.prototype._setValue_direct,pt.prototype._setValue_direct_setNeedsUpdate,pt.prototype._setValue_direct_setMatrixWorldNeedsUpdate],[pt.prototype._setValue_array,pt.prototype._setValue_array_setNeedsUpdate,pt.prototype._setValue_array_setMatrixWorldNeedsUpdate],[pt.prototype._setValue_arrayElement,pt.prototype._setValue_arrayElement_setNeedsUpdate,pt.prototype._setValue_arrayElement_setMatrixWorldNeedsUpdate],[pt.prototype._setValue_fromArray,pt.prototype._setValue_fromArray_setNeedsUpdate,pt.prototype._setValue_fromArray_setMatrixWorldNeedsUpdate]];var qT=new Float32Array(1);class uo{constructor(e,t,n,i,s,r=!1){this.isGLBufferAttribute=!0,this.name="",this.buffer=e,this.type=t,this.itemSize=n,this.elementSize=i,this.count=s,this.normalized=r,this.version=0}set needsUpdate(e){if(e===!0)this.version++}setBuffer(e){return this.buffer=e,this}setType(e,t){return this.type=e,this.elementSize=t,this}setItemSize(e){return this.itemSize=e,this}setCount(e){return this.count=e,this}}var xd=new Re;class Ua{constructor(e,t,n=0,i=1/0){this.ray=new Li(e,t),this.near=n,this.far=i,this.camera=null,this.layers=new Qr,this.params={Mesh:{},Line:{threshold:1},LOD:{},Points:{threshold:1},Sprite:{}}}set(e,t){this.ray.set(e,t)}setFromCamera(e,t){if(t.isPerspectiveCamera)this.ray.origin.setFromMatrixPosition(t.matrixWorld),this.ray.direction.set(e.x,e.y,0.5).unproject(t).sub(this.ray.origin).normalize(),this.camera=t;else if(t.isOrthographicCamera)this.ray.origin.set(e.x,e.y,t.projectionMatrix.elements[14]).unproject(t),this.ray.direction.set(0,0,-1).transformDirection(t.matrixWorld),this.camera=t;else Ze("Raycaster: Unsupported camera type: "+t.type)}setFromXRController(e){return xd.identity().extractRotation(e.matrixWorld),this.ray.origin.setFromMatrixPosition(e.matrixWorld),this.ray.direction.set(0,0,-1).applyMatrix4(xd),this}intersectObject(e,t=!0,n=[]){return zl(e,this,n,t),n.sort(yd),n}intersectObjects(e,t=!0,n=[]){for(let i=0,s=e.length;i<s;i++)zl(e[i],this,n,t);return n.sort(yd),n}}function yd(e,t){return e.distance-t.distance}function zl(e,t,n,i){let s=!0;if(e.layers.test(t.layers)){if(e.raycast(t,n)===!1)s=!1}if(s===!0&&i===!0){let r=e.children;for(let o=0,a=r.length;o<a;o++)zl(r[o],t,n,!0)}}class ho{constructor(e=1,t=0,n=0){this.radius=e,this.phi=t,this.theta=n}set(e,t,n){return this.radius=e,this.phi=t,this.theta=n,this}copy(e){return this.radius=e.radius,this.phi=e.phi,this.theta=e.theta,this}makeSafe(){return this.phi=rt(this.phi,0.000001,Math.PI-0.000001),this}setFromVector3(e){return this.setFromCartesianCoords(e.x,e.y,e.z)}setFromCartesianCoords(e,t,n){if(this.radius=Math.sqrt(e*e+t*t+n*n),this.radius===0)this.theta=0,this.phi=0;else this.theta=Math.atan2(e,n),this.phi=Math.acos(rt(t/this.radius,-1,1));return this}clone(){return new this.constructor().copy(this)}}class Tf{static{this.prototype.isMatrix2=!0}constructor(e,t,n,i){if(this.elements=[1,0,0,1],e!==void 0)this.set(e,t,n,i)}identity(){return this.set(1,0,0,1),this}fromArray(e,t=0){for(let n=0;n<4;n++)this.elements[n]=e[n+t];return this}set(e,t,n,i){let s=this.elements;return s[0]=e,s[2]=t,s[1]=n,s[3]=i,this}}class Da extends Un{constructor(e=1){let t=[0,0,0,e,0,0,0,0,0,0,e,0,0,0,0,0,0,e],n=[1,0,0,1,0.6,0,0,1,0,0.6,1,0,0,0,1,0,0.6,1],i=new Ke;i.setAttribute("position",new yt(t,3)),i.setAttribute("color",new yt(n,3));let s=new mn({vertexColors:!0,toneMapped:!1});super(i,s);this.type="AxesHelper"}setColors(e,t,n){let i=new Se,s=this.geometry.attributes.color.array;return i.set(e),i.toArray(s,0),i.toArray(s,3),i.set(t),i.toArray(s,6),i.toArray(s,9),i.set(n),i.toArray(s,12),i.toArray(s,15),this.geometry.attributes.color.needsUpdate=!0,this}dispose(){super.dispose(),this.geometry.dispose(),this.material.dispose()}}class Oa extends ui{constructor(e,t=null){super();this.object=e,this.domElement=t,this.enabled=!0,this.state=-1,this.keys={},this.mouseButtons={LEFT:null,MIDDLE:null,RIGHT:null},this.touches={ONE:null,TWO:null}}connect(e){if(this.domElement!==null)this.disconnect();this.domElement=e}disconnect(){}dispose(){}update(){}}function cu(e,t,n,i){let s=s_(i);switch(n){case 1021:return e*t;case 1028:return e*t/s.components*s.byteLength;case 1029:return e*t/s.components*s.byteLength;case 1030:return e*t*2/s.components*s.byteLength;case 1031:return e*t*2/s.components*s.byteLength;case 1022:return e*t*3/s.components*s.byteLength;case 1023:return e*t*4/s.components*s.byteLength;case 1033:return e*t*4/s.components*s.byteLength;case 33776:case 33777:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*8;case 33778:case 33779:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*16;case 35841:case 35843:return Math.max(e,16)*Math.max(t,8)/4;case 35840:case 35842:return Math.max(e,8)*Math.max(t,8)/2;case 36196:case 37492:case 37488:case 37489:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*8;case 37496:case 37490:case 37491:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*16;case 37808:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*16;case 37809:return Math.floor((e+4)/5)*Math.floor((t+3)/4)*16;case 37810:return Math.floor((e+4)/5)*Math.floor((t+4)/5)*16;case 37811:return Math.floor((e+5)/6)*Math.floor((t+4)/5)*16;case 37812:return Math.floor((e+5)/6)*Math.floor((t+5)/6)*16;case 37813:return Math.floor((e+7)/8)*Math.floor((t+4)/5)*16;case 37814:return Math.floor((e+7)/8)*Math.floor((t+5)/6)*16;case 37815:return Math.floor((e+7)/8)*Math.floor((t+7)/8)*16;case 37816:return Math.floor((e+9)/10)*Math.floor((t+4)/5)*16;case 37817:return Math.floor((e+9)/10)*Math.floor((t+5)/6)*16;case 37818:return Math.floor((e+9)/10)*Math.floor((t+7)/8)*16;case 37819:return Math.floor((e+9)/10)*Math.floor((t+9)/10)*16;case 37820:return Math.floor((e+11)/12)*Math.floor((t+9)/10)*16;case 37821:return Math.floor((e+11)/12)*Math.floor((t+11)/12)*16;case 36492:case 36494:case 36495:return Math.ceil(e/4)*Math.ceil(t/4)*16;case 36283:case 36284:return Math.ceil(e/4)*Math.ceil(t/4)*8;case 36285:case 36286:return Math.ceil(e/4)*Math.ceil(t/4)*16}throw Error(`Unable to determine texture byte length for ${n} format.`)}function s_(e){switch(e){case 1009:case 1010:return{byteLength:1,components:1};case 1012:case 1011:case 1016:return{byteLength:2,components:1};case 1017:case 1018:return{byteLength:2,components:4};case 1014:case 1013:case 1015:return{byteLength:4,components:1};case 35902:case 35899:return{byteLength:4,components:3}}throw Error(`THREE.TextureUtils: Unknown texture type ${e}.`)}if(typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("register",{detail:{revision:"187"}}));if(typeof window<"u")if(window.__THREE__)Be("WARNING: Multiple instances of Three.js being imported.");else window.__THREE__="187";function Yf(){let e=null,t=!1,n=null,i=null;function s(r,o){i=e.requestAnimationFrame(s),n(r,o)}return{start:function(){if(t===!0)return;if(n===null)return;if(e===null)return;i=e.requestAnimationFrame(s),t=!0},stop:function(){if(e!==null)e.cancelAnimationFrame(i);t=!1},setAnimationLoop:function(r){n=r},setContext:function(r){e=r}}}function r_(e){let t=new WeakMap;function n(a,l){let{array:c,usage:u}=a,h=c.byteLength,d=e.createBuffer();e.bindBuffer(l,d),e.bufferData(l,c,u),a.onUploadCallback();let f;if(c instanceof Float32Array)f=e.FLOAT;else if(typeof Float16Array<"u"&&c instanceof Float16Array)f=e.HALF_FLOAT;else if(c instanceof Uint16Array)if(a.isFloat16BufferAttribute)f=e.HALF_FLOAT;else f=e.UNSIGNED_SHORT;else if(c instanceof Int16Array)f=e.SHORT;else if(c instanceof Uint32Array)f=e.UNSIGNED_INT;else if(c instanceof Int32Array)f=e.INT;else if(c instanceof Int8Array)f=e.BYTE;else if(c instanceof Uint8Array)f=e.UNSIGNED_BYTE;else if(c instanceof Uint8ClampedArray)f=e.UNSIGNED_BYTE;else throw Error("THREE.WebGLAttributes: Unsupported buffer data format: "+c);return{buffer:d,type:f,bytesPerElement:c.BYTES_PER_ELEMENT,version:a.version,size:h}}function i(a,l,c){let{array:u,updateRanges:h}=l;if(e.bindBuffer(c,a),h.length===0)e.bufferSubData(c,0,u);else{h.sort((f,p)=>f.start-p.start);let d=0;for(let f=1;f<h.length;f++){let p=h[d],_=h[f];if(_.start<=p.start+p.count+1)p.count=Math.max(p.count,_.start+_.count-p.start);else++d,h[d]=_}h.length=d+1;for(let f=0,p=h.length;f<p;f++){let _=h[f];e.bufferSubData(c,_.start*u.BYTES_PER_ELEMENT,u,_.start,_.count)}l.clearUpdateRanges()}l.onUploadCallback()}function s(a){if(a.isInterleavedBufferAttribute)a=a.data;return t.get(a)}function r(a){if(a.isInterleavedBufferAttribute)a=a.data;let l=t.get(a);if(l)e.deleteBuffer(l.buffer),t.delete(a)}function o(a,l){if(a.isInterleavedBufferAttribute)a=a.data;if(a.isGLBufferAttribute){let u=t.get(a);if(!u||u.version<a.version)t.set(a,{buffer:a.buffer,type:a.type,bytesPerElement:a.elementSize,version:a.version});return}let c=t.get(a);if(c===void 0)t.set(a,n(a,l));else if(c.version<a.version){if(c.size!==a.array.byteLength)throw Error("THREE.WebGLAttributes: The size of the buffer attribute's array buffer does not match the original size. Resizing buffer attributes is not supported.");i(c.buffer,a,l),c.version=a.version}}return{get:s,remove:r,update:o}}var o_=`#ifdef USE_ALPHAHASH
	if ( diffuseColor.a < getAlphaHashThreshold( vPosition ) ) discard;
#endif`,a_=`#ifdef USE_ALPHAHASH
	const float ALPHA_HASH_SCALE = 0.05;
	float hash2D( vec2 value ) {
		return fract( 1.0e4 * sin( 17.0 * value.x + 0.1 * value.y ) * ( 0.1 + abs( sin( 13.0 * value.y + value.x ) ) ) );
	}
	float hash3D( vec3 value ) {
		return hash2D( vec2( hash2D( value.xy ), value.z ) );
	}
	float getAlphaHashThreshold( vec3 position ) {
		float maxDeriv = max(
			length( dFdx( position.xyz ) ),
			length( dFdy( position.xyz ) )
		);
		float pixScale = 1.0 / ( ALPHA_HASH_SCALE * maxDeriv );
		vec2 pixScales = vec2(
			exp2( floor( log2( pixScale ) ) ),
			exp2( ceil( log2( pixScale ) ) )
		);
		vec2 alpha = vec2(
			hash3D( floor( pixScales.x * position.xyz ) ),
			hash3D( floor( pixScales.y * position.xyz ) )
		);
		float lerpFactor = fract( log2( pixScale ) );
		float x = ( 1.0 - lerpFactor ) * alpha.x + lerpFactor * alpha.y;
		float a = min( lerpFactor, 1.0 - lerpFactor );
		vec3 cases = vec3(
			x * x / ( 2.0 * a * ( 1.0 - a ) ),
			( x - 0.5 * a ) / ( 1.0 - a ),
			1.0 - ( ( 1.0 - x ) * ( 1.0 - x ) / ( 2.0 * a * ( 1.0 - a ) ) )
		);
		float threshold = ( x < ( 1.0 - a ) )
			? ( ( x < a ) ? cases.x : cases.y )
			: cases.z;
		return clamp( threshold , 1.0e-6, 1.0 );
	}
#endif`,l_=`#ifdef USE_ALPHAMAP
	diffuseColor.a *= texture2D( alphaMap, vAlphaMapUv ).g;
#endif`,c_=`#ifdef USE_ALPHAMAP
	uniform sampler2D alphaMap;
#endif`,u_=`#ifdef USE_ALPHATEST
	#ifdef ALPHA_TO_COVERAGE
	diffuseColor.a = smoothstep( alphaTest, alphaTest + fwidth( diffuseColor.a ), diffuseColor.a );
	if ( diffuseColor.a == 0.0 ) discard;
	#else
	if ( diffuseColor.a < alphaTest ) discard;
	#endif
#endif`,h_=`#ifdef USE_ALPHATEST
	uniform float alphaTest;
#endif`,d_=`#ifdef USE_AOMAP
	float ambientOcclusion = ( texture2D( aoMap, vAoMapUv ).r - 1.0 ) * aoMapIntensity + 1.0;
	reflectedLight.indirectDiffuse *= ambientOcclusion;
	#if defined( USE_CLEARCOAT ) 
		clearcoatSpecularIndirect *= ambientOcclusion;
	#endif
	#if defined( USE_SHEEN ) 
		sheenSpecularIndirect *= ambientOcclusion;
	#endif
	#if defined( USE_ENVMAP ) && defined( STANDARD )
		float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
		reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
	#endif
#endif`,f_=`#ifdef USE_AOMAP
	uniform sampler2D aoMap;
	uniform float aoMapIntensity;
#endif`,p_=`#ifdef USE_BATCHING
	#if ! defined( GL_ANGLE_multi_draw )
	#define gl_DrawID _gl_DrawID
	uniform int _gl_DrawID;
	#endif
	uniform highp sampler2D batchingTexture;
	uniform highp usampler2D batchingIdTexture;
	mat4 getBatchingMatrix( const in float i ) {
		int size = textureSize( batchingTexture, 0 ).x;
		int j = int( i ) * 4;
		int x = j % size;
		int y = j / size;
		vec4 v1 = texelFetch( batchingTexture, ivec2( x, y ), 0 );
		vec4 v2 = texelFetch( batchingTexture, ivec2( x + 1, y ), 0 );
		vec4 v3 = texelFetch( batchingTexture, ivec2( x + 2, y ), 0 );
		vec4 v4 = texelFetch( batchingTexture, ivec2( x + 3, y ), 0 );
		return mat4( v1, v2, v3, v4 );
	}
	float getIndirectIndex( const in int i ) {
		int size = textureSize( batchingIdTexture, 0 ).x;
		int x = i % size;
		int y = i / size;
		return float( texelFetch( batchingIdTexture, ivec2( x, y ), 0 ).r );
	}
#endif
#ifdef USE_BATCHING_COLOR
	uniform sampler2D batchingColorTexture;
	vec4 getBatchingColor( const in float i ) {
		int size = textureSize( batchingColorTexture, 0 ).x;
		int j = int( i );
		int x = j % size;
		int y = j / size;
		return texelFetch( batchingColorTexture, ivec2( x, y ), 0 );
	}
#endif`,m_=`#ifdef USE_BATCHING
	mat4 batchingMatrix = getBatchingMatrix( getIndirectIndex( gl_DrawID ) );
#endif`,g_=`vec3 transformed = vec3( position );
#ifdef USE_ALPHAHASH
	vPosition = vec3( position );
#endif`,__=`vec3 objectNormal = vec3( normal );
#ifdef USE_TANGENT
	vec3 objectTangent = vec3( tangent.xyz );
#endif`,x_=`float G_BlinnPhong_Implicit( ) {
	return 0.25;
}
float D_BlinnPhong( const in float shininess, const in float dotNH ) {
	return RECIPROCAL_PI * ( shininess * 0.5 + 1.0 ) * pow( dotNH, shininess );
}
vec3 BRDF_BlinnPhong( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in vec3 specularColor, const in float shininess ) {
	vec3 halfDir = normalize( lightDir + viewDir );
	float dotNH = saturate( dot( normal, halfDir ) );
	float dotVH = saturate( dot( viewDir, halfDir ) );
	vec3 F = F_Schlick( specularColor, 1.0, dotVH );
	float G = G_BlinnPhong_Implicit( );
	float D = D_BlinnPhong( shininess, dotNH );
	return F * ( G * D );
} // validated`,y_=`#ifdef USE_IRIDESCENCE
	const mat3 XYZ_TO_REC709 = mat3(
		 3.2404542, -0.9692660,  0.0556434,
		-1.5371385,  1.8760108, -0.2040259,
		-0.4985314,  0.0415560,  1.0572252
	);
	vec3 Fresnel0ToIor( vec3 fresnel0 ) {
		vec3 sqrtF0 = sqrt( fresnel0 );
		return ( vec3( 1.0 ) + sqrtF0 ) / ( vec3( 1.0 ) - sqrtF0 );
	}
	vec3 IorToFresnel0( vec3 transmittedIor, float incidentIor ) {
		return pow2( ( transmittedIor - vec3( incidentIor ) ) / ( transmittedIor + vec3( incidentIor ) ) );
	}
	float IorToFresnel0( float transmittedIor, float incidentIor ) {
		return pow2( ( transmittedIor - incidentIor ) / ( transmittedIor + incidentIor ));
	}
	vec3 evalSensitivity( float OPD, vec3 shift ) {
		float phase = 2.0 * PI * OPD * 1.0e-9;
		vec3 val = vec3( 5.4856e-13, 4.4201e-13, 5.2481e-13 );
		vec3 pos = vec3( 1.6810e+06, 1.7953e+06, 2.2084e+06 );
		vec3 var = vec3( 4.3278e+09, 9.3046e+09, 6.6121e+09 );
		vec3 xyz = val * sqrt( 2.0 * PI * var ) * cos( pos * phase + shift ) * exp( - pow2( phase ) * var );
		xyz.x += 9.7470e-14 * sqrt( 2.0 * PI * 4.5282e+09 ) * cos( 2.2399e+06 * phase + shift[ 0 ] ) * exp( - 4.5282e+09 * pow2( phase ) );
		xyz /= 1.0685e-7;
		vec3 rgb = XYZ_TO_REC709 * xyz;
		return rgb;
	}
	vec3 evalIridescence( float outsideIOR, float eta2, float cosTheta1, float thinFilmThickness, vec3 baseF0 ) {
		vec3 I;
		float iridescenceIOR = mix( outsideIOR, eta2, smoothstep( 0.0, 0.03, thinFilmThickness ) );
		float sinTheta2Sq = pow2( outsideIOR / iridescenceIOR ) * ( 1.0 - pow2( cosTheta1 ) );
		float cosTheta2Sq = 1.0 - sinTheta2Sq;
		if ( cosTheta2Sq < 0.0 ) {
			return vec3( 1.0 );
		}
		float cosTheta2 = sqrt( cosTheta2Sq );
		float R0 = IorToFresnel0( iridescenceIOR, outsideIOR );
		float R12 = F_Schlick( R0, 1.0, cosTheta1 );
		float T121 = 1.0 - R12;
		float phi12 = 0.0;
		if ( iridescenceIOR < outsideIOR ) phi12 = PI;
		float phi21 = PI - phi12;
		vec3 baseIOR = Fresnel0ToIor( clamp( baseF0, 0.0, 0.9999 ) );		vec3 R1 = IorToFresnel0( baseIOR, iridescenceIOR );
		vec3 R23 = F_Schlick( R1, 1.0, cosTheta2 );
		vec3 phi23 = vec3( 0.0 );
		if ( baseIOR[ 0 ] < iridescenceIOR ) phi23[ 0 ] = PI;
		if ( baseIOR[ 1 ] < iridescenceIOR ) phi23[ 1 ] = PI;
		if ( baseIOR[ 2 ] < iridescenceIOR ) phi23[ 2 ] = PI;
		float OPD = 2.0 * iridescenceIOR * thinFilmThickness * cosTheta2;
		vec3 phi = vec3( phi21 ) + phi23;
		vec3 R123 = clamp( R12 * R23, 1e-5, 0.9999 );
		vec3 r123 = sqrt( R123 );
		vec3 Rs = pow2( T121 ) * R23 / ( vec3( 1.0 ) - R123 );
		vec3 C0 = R12 + Rs;
		I = C0;
		vec3 Cm = Rs - T121;
		for ( int m = 1; m <= 2; ++ m ) {
			Cm *= r123;
			vec3 Sm = 2.0 * evalSensitivity( float( m ) * OPD, float( m ) * phi );
			I += Cm * Sm;
		}
		return max( I, vec3( 0.0 ) );
	}
#endif`,v_=`#ifdef USE_BUMPMAP
	uniform sampler2D bumpMap;
	uniform float bumpScale;
	vec2 dHdxy_fwd() {
		vec2 dSTdx = dFdx( vBumpMapUv );
		vec2 dSTdy = dFdy( vBumpMapUv );
		float Hll = bumpScale * texture2D( bumpMap, vBumpMapUv ).x;
		float dBx = bumpScale * texture2D( bumpMap, vBumpMapUv + dSTdx ).x - Hll;
		float dBy = bumpScale * texture2D( bumpMap, vBumpMapUv + dSTdy ).x - Hll;
		return vec2( dBx, dBy );
	}
	vec3 perturbNormalArb( vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection ) {
		vec3 vSigmaX = normalize( dFdx( surf_pos.xyz ) );
		vec3 vSigmaY = normalize( dFdy( surf_pos.xyz ) );
		vec3 vN = surf_norm;
		vec3 R1 = cross( vSigmaY, vN );
		vec3 R2 = cross( vN, vSigmaX );
		float fDet = dot( vSigmaX, R1 ) * faceDirection;
		vec3 vGrad = sign( fDet ) * ( dHdxy.x * R1 + dHdxy.y * R2 );
		return normalize( abs( fDet ) * surf_norm - vGrad );
	}
#endif`,M_=`#if NUM_CLIPPING_PLANES > 0
	vec4 plane;
	#ifdef ALPHA_TO_COVERAGE
		float distanceToPlane, distanceGradient;
		float clipOpacity = 1.0;
		#pragma unroll_loop_start
		for ( int i = 0; i < UNION_CLIPPING_PLANES; i ++ ) {
			plane = clippingPlanes[ i ];
			distanceToPlane = - dot( vClipPosition, plane.xyz ) + plane.w;
			distanceGradient = fwidth( distanceToPlane ) / 2.0;
			clipOpacity *= smoothstep( - distanceGradient, distanceGradient, distanceToPlane );
			if ( clipOpacity == 0.0 ) discard;
		}
		#pragma unroll_loop_end
		#if UNION_CLIPPING_PLANES < NUM_CLIPPING_PLANES
			float unionClipOpacity = 1.0;
			#pragma unroll_loop_start
			for ( int i = UNION_CLIPPING_PLANES; i < NUM_CLIPPING_PLANES; i ++ ) {
				plane = clippingPlanes[ i ];
				distanceToPlane = - dot( vClipPosition, plane.xyz ) + plane.w;
				distanceGradient = fwidth( distanceToPlane ) / 2.0;
				unionClipOpacity *= 1.0 - smoothstep( - distanceGradient, distanceGradient, distanceToPlane );
			}
			#pragma unroll_loop_end
			clipOpacity *= 1.0 - unionClipOpacity;
		#endif
		diffuseColor.a *= clipOpacity;
		if ( diffuseColor.a == 0.0 ) discard;
	#else
		#pragma unroll_loop_start
		for ( int i = 0; i < UNION_CLIPPING_PLANES; i ++ ) {
			plane = clippingPlanes[ i ];
			if ( dot( vClipPosition, plane.xyz ) > plane.w ) discard;
		}
		#pragma unroll_loop_end
		#if UNION_CLIPPING_PLANES < NUM_CLIPPING_PLANES
			bool clipped = true;
			#pragma unroll_loop_start
			for ( int i = UNION_CLIPPING_PLANES; i < NUM_CLIPPING_PLANES; i ++ ) {
				plane = clippingPlanes[ i ];
				clipped = ( dot( vClipPosition, plane.xyz ) > plane.w ) && clipped;
			}
			#pragma unroll_loop_end
			if ( clipped ) discard;
		#endif
	#endif
#endif`,S_=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
	uniform vec4 clippingPlanes[ NUM_CLIPPING_PLANES ];
#endif`,E_=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
#endif`,b_=`#if NUM_CLIPPING_PLANES > 0
	vClipPosition = - mvPosition.xyz;
#endif`,T_=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	diffuseColor *= vColor;
#endif`,w_=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	varying vec4 vColor;
#endif`,A_=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	varying vec4 vColor;
#endif`,R_=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	vColor = vec4( 1.0 );
#endif
#ifdef USE_COLOR_ALPHA
	vColor *= color;
#elif defined( USE_COLOR )
	vColor.rgb *= color;
#endif
#ifdef USE_INSTANCING_COLOR
	vColor.rgb *= instanceColor.rgb;
#endif
#ifdef USE_BATCHING_COLOR
	vColor *= getBatchingColor( getIndirectIndex( gl_DrawID ) );
#endif`,C_=`#define PI 3.141592653589793
#define PI2 6.283185307179586
#define PI_HALF 1.5707963267948966
#define RECIPROCAL_PI 0.3183098861837907
#define RECIPROCAL_PI2 0.15915494309189535
#define EPSILON 1e-6
#ifndef saturate
#define saturate( a ) clamp( a, 0.0, 1.0 )
#endif
#define whiteComplement( a ) ( 1.0 - saturate( a ) )
float pow2( const in float x ) { return x*x; }
vec3 pow2( const in vec3 x ) { return x*x; }
float pow3( const in float x ) { return x*x*x; }
float pow4( const in float x ) { float x2 = x*x; return x2*x2; }
float max3( const in vec3 v ) { return max( max( v.x, v.y ), v.z ); }
float average( const in vec3 v ) { return dot( v, vec3( 0.3333333 ) ); }
highp float rand( const in vec2 uv ) {
	const highp float a = 12.9898, b = 78.233, c = 43758.5453;
	highp float dt = dot( uv.xy, vec2( a,b ) ), sn = mod( dt, PI );
	return fract( sin( sn ) * c );
}
#ifdef HIGH_PRECISION
	float precisionSafeLength( vec3 v ) { return length( v ); }
#else
	float precisionSafeLength( vec3 v ) {
		float maxComponent = max3( abs( v ) );
		return length( v / maxComponent ) * maxComponent;
	}
#endif
struct IncidentLight {
	vec3 color;
	vec3 direction;
	bool visible;
};
struct ReflectedLight {
	vec3 directDiffuse;
	vec3 directSpecular;
	vec3 indirectDiffuse;
	vec3 indirectSpecular;
};
#ifdef USE_ALPHAHASH
	varying vec3 vPosition;
#endif
vec3 transformDirection( in vec3 dir, in mat4 matrix ) {
	return normalize( ( matrix * vec4( dir, 0.0 ) ).xyz );
}
#define inverseTransformDirection transformDirectionByInverseViewMatrix
vec3 transformNormalByInverseViewMatrix( in vec3 normal, in mat4 viewMatrix ) {
	return normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
}
vec3 transformDirectionByInverseViewMatrix( in vec3 dir, in mat4 viewMatrix ) {
	return normalize( ( vec4( dir, 0.0 ) * viewMatrix ).xyz );
}
bool isPerspectiveMatrix( mat4 m ) {
	return m[ 2 ][ 3 ] == - 1.0;
}
vec2 equirectUv( in vec3 dir ) {
	float u = atan( dir.z, dir.x ) * RECIPROCAL_PI2 + 0.5;
	float v = asin( clamp( dir.y, - 1.0, 1.0 ) ) * RECIPROCAL_PI + 0.5;
	return vec2( u, v );
}
vec3 BRDF_Lambert( const in vec3 diffuseColor ) {
	return RECIPROCAL_PI * diffuseColor;
}
vec3 F_Schlick( const in vec3 f0, const in float f90, const in float dotVH ) {
	float fresnel = exp2( ( - 5.55473 * dotVH - 6.98316 ) * dotVH );
	return f0 * ( 1.0 - fresnel ) + ( f90 * fresnel );
}
float F_Schlick( const in float f0, const in float f90, const in float dotVH ) {
	float fresnel = exp2( ( - 5.55473 * dotVH - 6.98316 ) * dotVH );
	return f0 * ( 1.0 - fresnel ) + ( f90 * fresnel );
} // validated`,P_=`vec3 transformedNormal = objectNormal;
#ifdef USE_TANGENT
	vec3 transformedTangent = objectTangent;
#endif
#ifdef USE_BATCHING
	mat3 bm = mat3( batchingMatrix );
	transformedNormal /= vec3( dot( bm[ 0 ], bm[ 0 ] ), dot( bm[ 1 ], bm[ 1 ] ), dot( bm[ 2 ], bm[ 2 ] ) );
	transformedNormal = bm * transformedNormal;
	#ifdef USE_TANGENT
		transformedTangent = bm * transformedTangent;
	#endif
#endif
#ifdef USE_INSTANCING
	mat3 im = mat3( instanceMatrix );
	transformedNormal /= vec3( dot( im[ 0 ], im[ 0 ] ), dot( im[ 1 ], im[ 1 ] ), dot( im[ 2 ], im[ 2 ] ) );
	transformedNormal = im * transformedNormal;
	#ifdef USE_TANGENT
		transformedTangent = im * transformedTangent;
	#endif
#endif
transformedNormal = normalMatrix * transformedNormal;
#ifdef FLIP_SIDED
	transformedNormal = - transformedNormal;
#endif
#ifdef USE_TANGENT
	transformedTangent = ( modelViewMatrix * vec4( transformedTangent, 0.0 ) ).xyz;
#endif`,I_=`#ifdef USE_DISPLACEMENTMAP
	uniform sampler2D displacementMap;
	uniform float displacementScale;
	uniform float displacementBias;
#endif`,L_=`#ifdef USE_DISPLACEMENTMAP
	transformed += normalize( objectNormal ) * ( texture2D( displacementMap, vDisplacementMapUv ).x * displacementScale + displacementBias );
#endif`,N_=`#ifdef USE_EMISSIVEMAP
	vec4 emissiveColor = texture2D( emissiveMap, vEmissiveMapUv );
	#ifdef DECODE_VIDEO_TEXTURE_EMISSIVE
		emissiveColor = sRGBTransferEOTF( emissiveColor );
	#endif
	totalEmissiveRadiance *= emissiveColor.rgb;
#endif`,U_=`#ifdef USE_EMISSIVEMAP
	uniform sampler2D emissiveMap;
#endif`,D_="gl_FragColor = linearToOutputTexel( gl_FragColor );",O_=`vec4 LinearTransferOETF( in vec4 value ) {
	return value;
}
vec4 sRGBTransferEOTF( in vec4 value ) {
	return vec4( mix( pow( value.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), value.rgb * 0.0773993808, vec3( lessThanEqual( value.rgb, vec3( 0.04045 ) ) ) ), value.a );
}
vec4 sRGBTransferOETF( in vec4 value ) {
	return vec4( mix( pow( value.rgb, vec3( 0.41666 ) ) * 1.055 - vec3( 0.055 ), value.rgb * 12.92, vec3( lessThanEqual( value.rgb, vec3( 0.0031308 ) ) ) ), value.a );
}`,F_=`#ifdef USE_ENVMAP
	#ifdef ENV_WORLDPOS
		vec3 cameraToFrag;
		if ( isOrthographic ) {
			cameraToFrag = normalize( vec3( - viewMatrix[ 0 ][ 2 ], - viewMatrix[ 1 ][ 2 ], - viewMatrix[ 2 ][ 2 ] ) );
		} else {
			cameraToFrag = normalize( vWorldPosition - cameraPosition );
		}
		vec3 worldNormal = transformNormalByInverseViewMatrix( normal, viewMatrix );
		#ifdef ENVMAP_MODE_REFLECTION
			vec3 reflectVec = reflect( cameraToFrag, worldNormal );
		#else
			vec3 reflectVec = refract( cameraToFrag, worldNormal, refractionRatio );
		#endif
	#else
		vec3 reflectVec = vReflect;
	#endif
	#ifdef ENVMAP_TYPE_CUBE
		vec4 envColor = textureCube( envMap, envMapRotation * reflectVec );
		#ifdef ENVMAP_BLENDING_MULTIPLY
			outgoingLight = mix( outgoingLight, outgoingLight * envColor.xyz, specularStrength * reflectivity );
		#elif defined( ENVMAP_BLENDING_MIX )
			outgoingLight = mix( outgoingLight, envColor.xyz, specularStrength * reflectivity );
		#elif defined( ENVMAP_BLENDING_ADD )
			outgoingLight += envColor.xyz * specularStrength * reflectivity;
		#endif
	#endif
#endif`,B_=`#ifdef USE_ENVMAP
	uniform float envMapIntensity;
	uniform mat3 envMapRotation;
	uniform samplerCube envMap;
	#ifdef ENVMAP_TYPE_PMREM
		float roughnessToMip( const in float roughness ) {
			float r = clamp( roughness, 0.0, 1.0 );
			return ENVMAP_MAX_LOD * r * ( 2.0 - r );
		}
	#endif
#endif`,k_=`#ifdef USE_ENVMAP
	uniform float reflectivity;
	#if defined( USE_BUMPMAP ) || defined( USE_NORMALMAP ) || defined( PHONG ) || defined( LAMBERT )
		#define ENV_WORLDPOS
	#endif
	#ifdef ENV_WORLDPOS
		varying vec3 vWorldPosition;
		uniform float refractionRatio;
	#else
		varying vec3 vReflect;
	#endif
#endif`,H_=`#ifdef USE_ENVMAP
	#if defined( USE_BUMPMAP ) || defined( USE_NORMALMAP ) || defined( PHONG ) || defined( LAMBERT )
		#define ENV_WORLDPOS
	#endif
	#ifdef ENV_WORLDPOS
		
		varying vec3 vWorldPosition;
	#else
		varying vec3 vReflect;
		uniform float refractionRatio;
	#endif
#endif`,z_=`#ifdef USE_ENVMAP
	#ifdef ENV_WORLDPOS
		vWorldPosition = worldPosition.xyz;
	#else
		vec3 cameraToVertex;
		if ( isOrthographic ) {
			cameraToVertex = normalize( vec3( - viewMatrix[ 0 ][ 2 ], - viewMatrix[ 1 ][ 2 ], - viewMatrix[ 2 ][ 2 ] ) );
		} else {
			cameraToVertex = normalize( worldPosition.xyz - cameraPosition );
		}
		vec3 worldNormal = transformNormalByInverseViewMatrix( transformedNormal, viewMatrix );
		#ifdef ENVMAP_MODE_REFLECTION
			vReflect = reflect( cameraToVertex, worldNormal );
		#else
			vReflect = refract( cameraToVertex, worldNormal, refractionRatio );
		#endif
	#endif
#endif`,V_=`#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
#endif`,G_=`#ifdef USE_FOG
	varying float vFogDepth;
#endif`,W_=`#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`,X_=`#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`,q_=`#ifdef USE_GRADIENTMAP
	uniform sampler2D gradientMap;
#endif
vec3 getGradientIrradiance( vec3 normal, vec3 lightDirection ) {
	float dotNL = dot( normal, lightDirection );
	vec2 coord = vec2( dotNL * 0.5 + 0.5, 0.0 );
	#ifdef USE_GRADIENTMAP
		return vec3( texture2D( gradientMap, coord ).r );
	#else
		vec2 fw = fwidth( coord ) * 0.5;
		return mix( vec3( 0.7 ), vec3( 1.0 ), smoothstep( 0.7 - fw.x, 0.7 + fw.x, coord.x ) );
	#endif
}`,Y_=`#ifdef USE_LIGHTMAP
	uniform sampler2D lightMap;
	uniform float lightMapIntensity;
#endif`,Z_=`LambertMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularStrength = specularStrength;`,$_=`varying vec3 vViewPosition;
struct LambertMaterial {
	vec3 diffuseColor;
	float specularStrength;
};
void RE_Direct_Lambert( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	vec3 irradiance = dotNL * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
void RE_IndirectDiffuse_Lambert( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#define RE_Direct				RE_Direct_Lambert
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Lambert`,j_=`uniform bool receiveShadow;
uniform vec3 ambientLightColor;
#if defined( USE_LIGHT_PROBES )
	uniform vec3 lightProbe[ 9 ];
#endif
vec3 shGetIrradianceAt( in vec3 normal, in vec3 shCoefficients[ 9 ] ) {
	float x = normal.x, y = normal.y, z = normal.z;
	vec3 result = shCoefficients[ 0 ] * 0.886227;
	result += shCoefficients[ 1 ] * 2.0 * 0.511664 * y;
	result += shCoefficients[ 2 ] * 2.0 * 0.511664 * z;
	result += shCoefficients[ 3 ] * 2.0 * 0.511664 * x;
	result += shCoefficients[ 4 ] * 2.0 * 0.429043 * x * y;
	result += shCoefficients[ 5 ] * 2.0 * 0.429043 * y * z;
	result += shCoefficients[ 6 ] * ( 0.743125 * z * z - 0.247708 );
	result += shCoefficients[ 7 ] * 2.0 * 0.429043 * x * z;
	result += shCoefficients[ 8 ] * 0.429043 * ( x * x - y * y );
	return result;
}
vec3 getLightProbeIrradiance( const in vec3 lightProbe[ 9 ], const in vec3 normal ) {
	vec3 worldNormal = transformNormalByInverseViewMatrix( normal, viewMatrix );
	vec3 irradiance = shGetIrradianceAt( worldNormal, lightProbe );
	return irradiance;
}
vec3 getAmbientLightIrradiance( const in vec3 ambientLightColor ) {
	vec3 irradiance = ambientLightColor;
	return irradiance;
}
float getDistanceAttenuation( const in float lightDistance, const in float cutoffDistance, const in float decayExponent ) {
	float distanceFalloff = 1.0 / max( pow( lightDistance, decayExponent ), 0.01 );
	if ( cutoffDistance > 0.0 ) {
		distanceFalloff *= pow2( saturate( 1.0 - pow4( lightDistance / cutoffDistance ) ) );
	}
	return distanceFalloff;
}
float getSpotAttenuation( const in float coneCosine, const in float penumbraCosine, const in float angleCosine ) {
	return smoothstep( coneCosine, penumbraCosine, angleCosine );
}
#if NUM_SUN_LIGHTS > 0
	struct SunLight {
		vec3 direction;
		vec3 color;
	};
	uniform SunLight sunLights[ NUM_SUN_LIGHTS ];
	void getSunLightInfo( const in SunLight sunLight, out IncidentLight light ) {
		light.color = sunLight.color;
		light.direction = sunLight.direction;
		light.visible = true;
	}
#endif
#if NUM_DIR_LIGHTS > 0
	struct DirectionalLight {
		vec3 direction;
		vec3 color;
	};
	uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
	void getDirectionalLightInfo( const in DirectionalLight directionalLight, out IncidentLight light ) {
		light.color = directionalLight.color;
		light.direction = directionalLight.direction;
		light.visible = true;
	}
#endif
#if NUM_POINT_LIGHTS > 0
	struct PointLight {
		vec3 position;
		vec3 color;
		float distance;
		float decay;
	};
	uniform PointLight pointLights[ NUM_POINT_LIGHTS ];
	void getPointLightInfo( const in PointLight pointLight, const in vec3 geometryPosition, out IncidentLight light ) {
		vec3 lVector = pointLight.position - geometryPosition;
		light.direction = normalize( lVector );
		float lightDistance = length( lVector );
		light.color = pointLight.color;
		light.color *= getDistanceAttenuation( lightDistance, pointLight.distance, pointLight.decay );
		light.visible = ( light.color != vec3( 0.0 ) );
	}
#endif
#if NUM_SPOT_LIGHTS > 0
	struct SpotLight {
		vec3 position;
		vec3 direction;
		vec3 color;
		float distance;
		float decay;
		float coneCos;
		float penumbraCos;
	};
	uniform SpotLight spotLights[ NUM_SPOT_LIGHTS ];
	void getSpotLightInfo( const in SpotLight spotLight, const in vec3 geometryPosition, out IncidentLight light ) {
		vec3 lVector = spotLight.position - geometryPosition;
		light.direction = normalize( lVector );
		float angleCos = dot( light.direction, spotLight.direction );
		float spotAttenuation = getSpotAttenuation( spotLight.coneCos, spotLight.penumbraCos, angleCos );
		if ( spotAttenuation > 0.0 ) {
			float lightDistance = length( lVector );
			light.color = spotLight.color * spotAttenuation;
			light.color *= getDistanceAttenuation( lightDistance, spotLight.distance, spotLight.decay );
			light.visible = ( light.color != vec3( 0.0 ) );
		} else {
			light.color = vec3( 0.0 );
			light.visible = false;
		}
	}
#endif
#if NUM_RECT_AREA_LIGHTS > 0
	struct RectAreaLight {
		vec3 color;
		vec3 position;
		vec3 halfWidth;
		vec3 halfHeight;
	};
	uniform sampler2D ltc_1;	uniform sampler2D ltc_2;
	uniform RectAreaLight rectAreaLights[ NUM_RECT_AREA_LIGHTS ];
#endif
#if NUM_HEMI_LIGHTS > 0
	struct HemisphereLight {
		vec3 direction;
		vec3 skyColor;
		vec3 groundColor;
	};
	uniform HemisphereLight hemisphereLights[ NUM_HEMI_LIGHTS ];
	vec3 getHemisphereLightIrradiance( const in HemisphereLight hemiLight, const in vec3 normal ) {
		float dotNL = dot( normal, hemiLight.direction );
		float hemiDiffuseWeight = 0.5 * dotNL + 0.5;
		vec3 irradiance = mix( hemiLight.groundColor, hemiLight.skyColor, hemiDiffuseWeight );
		return irradiance;
	}
#endif
#include <lightprobes_pars_fragment>`,K_=`#ifdef USE_ENVMAP
	vec3 getIBLIrradiance( const in vec3 normal ) {
		#ifdef ENVMAP_TYPE_PMREM
			vec3 worldNormal = transformNormalByInverseViewMatrix( normal, viewMatrix );
			vec4 envMapColor = textureLod( envMap, envMapRotation * worldNormal, ENVMAP_MAX_LOD );
			return PI * envMapColor.rgb * envMapIntensity;
		#else
			return vec3( 0.0 );
		#endif
	}
	vec3 getIBLRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
		#ifdef ENVMAP_TYPE_PMREM
			vec3 reflectVec = reflect( - viewDir, normal );
			reflectVec = normalize( mix( reflectVec, normal, pow4( roughness ) ) );
			reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );
			vec4 envMapColor = textureLod( envMap, envMapRotation * reflectVec, roughnessToMip( roughness ) );
			return envMapColor.rgb * envMapIntensity;
		#else
			return vec3( 0.0 );
		#endif
	}
	#ifdef USE_RETROREFLECTION
		vec3 getIBLRetroRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
			#ifdef ENVMAP_TYPE_PMREM
				vec3 retroVec = normalize( mix( viewDir, normal, pow4( roughness ) ) );
				retroVec = transformDirectionByInverseViewMatrix( retroVec, viewMatrix );
				vec4 envMapColor = textureLod( envMap, envMapRotation * retroVec, roughnessToMip( roughness ) );
				return envMapColor.rgb * envMapIntensity;
			#else
				return vec3( 0.0 );
			#endif
		}
	#endif
	#ifdef USE_ANISOTROPY
		vec3 getIBLAnisotropyRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness, const in vec3 bitangent, const in float anisotropy ) {
			#ifdef ENVMAP_TYPE_PMREM
				vec3 bentNormal = cross( bitangent, viewDir );
				bentNormal = normalize( cross( bentNormal, bitangent ) );
				bentNormal = normalize( mix( bentNormal, normal, pow2( pow2( 1.0 - anisotropy * ( 1.0 - roughness ) ) ) ) );
				return getIBLRadiance( viewDir, bentNormal, roughness );
			#else
				return vec3( 0.0 );
			#endif
		}
		#ifdef USE_RETROREFLECTION
			vec3 getIBLAnisotropyRetroRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness, const in vec3 bitangent, const in float anisotropy ) {
				#ifdef ENVMAP_TYPE_PMREM
					vec3 bentNormal = cross( bitangent, viewDir );
					bentNormal = normalize( cross( bentNormal, bitangent ) );
					bentNormal = normalize( mix( bentNormal, normal, pow2( pow2( 1.0 - anisotropy * ( 1.0 - roughness ) ) ) ) );
					return getIBLRetroRadiance( viewDir, bentNormal, roughness );
				#else
					return vec3( 0.0 );
				#endif
			}
		#endif
	#endif
#endif`,J_=`ToonMaterial material;
material.diffuseColor = diffuseColor.rgb;`,Q_=`varying vec3 vViewPosition;
struct ToonMaterial {
	vec3 diffuseColor;
};
void RE_Direct_Toon( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
	vec3 irradiance = getGradientIrradiance( geometryNormal, directLight.direction ) * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
void RE_IndirectDiffuse_Toon( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#define RE_Direct				RE_Direct_Toon
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Toon`,ex=`BlinnPhongMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularColor = specular;
material.specularShininess = shininess;
material.specularStrength = specularStrength;`,tx=`varying vec3 vViewPosition;
struct BlinnPhongMaterial {
	vec3 diffuseColor;
	vec3 specularColor;
	float specularShininess;
	float specularStrength;
};
void RE_Direct_BlinnPhong( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in BlinnPhongMaterial material, inout ReflectedLight reflectedLight ) {
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	vec3 irradiance = dotNL * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
	reflectedLight.directSpecular += irradiance * BRDF_BlinnPhong( directLight.direction, geometryViewDir, geometryNormal, material.specularColor, material.specularShininess ) * material.specularStrength;
}
void RE_IndirectDiffuse_BlinnPhong( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in BlinnPhongMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#define RE_Direct				RE_Direct_BlinnPhong
#define RE_IndirectDiffuse		RE_IndirectDiffuse_BlinnPhong`,nx=`PhysicalMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.diffuseContribution = diffuseColor.rgb * ( 1.0 - metalnessFactor );
material.metalness = metalnessFactor;
vec3 dxy = max( abs( dFdx( nonPerturbedNormal ) ), abs( dFdy( nonPerturbedNormal ) ) );
float geometryRoughness = max( max( dxy.x, dxy.y ), dxy.z );
material.roughness = max( roughnessFactor, 0.045 );
material.roughness += geometryRoughness;
material.roughness = min( material.roughness, 1.0 );
#ifdef USE_DIFFUSE_ROUGHNESS
	float diffuseRoughnessFactor = diffuseRoughness;
	#ifdef USE_DIFFUSE_ROUGHNESSMAP
		diffuseRoughnessFactor *= texture2D( diffuseRoughnessMap, vDiffuseRoughnessMapUv ).r;
	#endif
	material.diffuseRoughness = saturate( diffuseRoughnessFactor );
#endif
#ifdef IOR
	material.ior = ior;
	#ifdef USE_SPECULAR
		float specularIntensityFactor = specularIntensity;
		vec3 specularColorFactor = specularColor;
		#ifdef USE_SPECULAR_COLORMAP
			specularColorFactor *= texture2D( specularColorMap, vSpecularColorMapUv ).rgb;
		#endif
		#ifdef USE_SPECULAR_INTENSITYMAP
			specularIntensityFactor *= texture2D( specularIntensityMap, vSpecularIntensityMapUv ).a;
		#endif
		material.specularF90 = mix( specularIntensityFactor, 1.0, metalnessFactor );
	#else
		float specularIntensityFactor = 1.0;
		vec3 specularColorFactor = vec3( 1.0 );
		material.specularF90 = 1.0;
	#endif
	material.specularColor = min( pow2( ( material.ior - 1.0 ) / ( material.ior + 1.0 ) ) * specularColorFactor, vec3( 1.0 ) ) * specularIntensityFactor;
	material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );
#else
	material.specularColor = vec3( 0.04 );
	material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );
	material.specularF90 = 1.0;
#endif
#ifdef USE_CLEARCOAT
	material.clearcoat = clearcoat;
	material.clearcoatRoughness = clearcoatRoughness;
	material.clearcoatF0 = vec3( 0.04 );
	material.clearcoatF90 = 1.0;
	#ifdef USE_CLEARCOATMAP
		material.clearcoat *= texture2D( clearcoatMap, vClearcoatMapUv ).x;
	#endif
	#ifdef USE_CLEARCOAT_ROUGHNESSMAP
		material.clearcoatRoughness *= texture2D( clearcoatRoughnessMap, vClearcoatRoughnessMapUv ).y;
	#endif
	material.clearcoat = saturate( material.clearcoat );	material.clearcoatRoughness = max( material.clearcoatRoughness, 0.045 );
	material.clearcoatRoughness += geometryRoughness;
	material.clearcoatRoughness = min( material.clearcoatRoughness, 1.0 );
#endif
#ifdef USE_DISPERSION
	material.dispersion = dispersion;
#endif
#ifdef USE_RETROREFLECTION
	material.retroreflectivity = retroreflectivity;
#endif
#ifdef USE_IRIDESCENCE
	material.iridescence = iridescence;
	material.iridescenceIOR = iridescenceIOR;
	#ifdef USE_IRIDESCENCEMAP
		material.iridescence *= texture2D( iridescenceMap, vIridescenceMapUv ).r;
	#endif
	#ifdef USE_IRIDESCENCE_THICKNESSMAP
		material.iridescenceThickness = (iridescenceThicknessMaximum - iridescenceThicknessMinimum) * texture2D( iridescenceThicknessMap, vIridescenceThicknessMapUv ).g + iridescenceThicknessMinimum;
	#else
		material.iridescenceThickness = iridescenceThicknessMaximum;
	#endif
#endif
#ifdef USE_SHEEN
	material.sheenColor = sheenColor;
	#ifdef USE_SHEEN_COLORMAP
		material.sheenColor *= texture2D( sheenColorMap, vSheenColorMapUv ).rgb;
	#endif
	material.sheenRoughness = clamp( sheenRoughness, 0.0001, 1.0 );
	#ifdef USE_SHEEN_ROUGHNESSMAP
		material.sheenRoughness *= texture2D( sheenRoughnessMap, vSheenRoughnessMapUv ).a;
	#endif
#endif
#ifdef USE_ANISOTROPY
	#ifdef USE_ANISOTROPYMAP
		mat2 anisotropyMat = mat2( anisotropyVector.x, anisotropyVector.y, - anisotropyVector.y, anisotropyVector.x );
		vec3 anisotropyPolar = texture2D( anisotropyMap, vAnisotropyMapUv ).rgb;
		vec2 anisotropyV = anisotropyMat * normalize( 2.0 * anisotropyPolar.rg - vec2( 1.0 ) ) * anisotropyPolar.b;
	#else
		vec2 anisotropyV = anisotropyVector;
	#endif
	material.anisotropy = length( anisotropyV );
	if( material.anisotropy == 0.0 ) {
		anisotropyV = vec2( 1.0, 0.0 );
	} else {
		anisotropyV /= material.anisotropy;
		material.anisotropy = saturate( material.anisotropy );
	}
	material.alphaT = mix( pow2( material.roughness ), 1.0, pow2( material.anisotropy ) );
	material.anisotropyT = tbn[ 0 ] * anisotropyV.x + tbn[ 1 ] * anisotropyV.y;
	material.anisotropyB = tbn[ 1 ] * anisotropyV.x - tbn[ 0 ] * anisotropyV.y;
#endif`,ix=`uniform sampler2D dfgLUT;
struct PhysicalMaterial {
	vec3 diffuseColor;
	vec3 diffuseContribution;
	vec3 specularColor;
	vec3 specularColorBlended;
	float roughness;
	float metalness;
	float specularF90;
	float dispersion;
	vec2 dfg;
	vec3 multiScatteringCompensation;
	#ifdef USE_DIFFUSE_ROUGHNESS
		float diffuseRoughness;
	#endif
	#ifdef USE_RETROREFLECTION
		float retroreflectivity;
	#endif
	#ifdef USE_CLEARCOAT
		float clearcoat;
		float clearcoatRoughness;
		vec3 clearcoatF0;
		float clearcoatF90;
	#endif
	#ifdef USE_IRIDESCENCE
		float iridescence;
		float iridescenceIOR;
		float iridescenceThickness;
		vec3 iridescenceFresnel;
		vec3 iridescenceF0Dielectric;
		vec3 iridescenceF0Metallic;
	#endif
	#ifdef USE_SHEEN
		vec3 sheenColor;
		float sheenRoughness;
	#endif
	#ifdef IOR
		float ior;
	#endif
	#ifdef USE_TRANSMISSION
		float transmission;
		float transmissionAlpha;
		float thickness;
		float attenuationDistance;
		vec3 attenuationColor;
	#endif
	#ifdef USE_ANISOTROPY
		float anisotropy;
		float alphaT;
		vec3 anisotropyT;
		vec3 anisotropyB;
	#endif
};
vec3 clearcoatSpecularDirect = vec3( 0.0 );
vec3 clearcoatSpecularIndirect = vec3( 0.0 );
vec3 sheenSpecularDirect = vec3( 0.0 );
vec3 sheenSpecularIndirect = vec3(0.0 );
vec3 Schlick_to_F0( const in vec3 f, const in float f90, const in float dotVH ) {
    float x = clamp( 1.0 - dotVH, 0.0, 1.0 );
    float x2 = x * x;
    float x5 = clamp( x * x2 * x2, 0.0, 0.9999 );
    return ( f - vec3( f90 ) * x5 ) / ( 1.0 - x5 );
}
#ifdef USE_DIFFUSE_ROUGHNESS
	const float EON_EPSILON = 1e-7;
	float FON_DirectionalAlbedo( const in float mu, const in float roughness, const in float A ) {
		float muComp = 1.0 - mu;
		float gOverPi = muComp * ( 0.0571085289 + muComp * ( 0.491881867 + muComp * ( - 0.332181442 + muComp * 0.0714429953 ) ) );
		return A * ( 1.0 + roughness * gOverPi );
	}
	vec3 BRDF_EON( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in vec3 diffuseColor, const in float roughness ) {
		vec3 rho = saturate( diffuseColor );
		if ( roughness <= EON_EPSILON ) return BRDF_Lambert( rho );
		float dotNL = saturate( dot( normal, lightDir ) );
		float dotNV = saturate( dot( normal, viewDir ) );
		float s = dot( lightDir, viewDir ) - dotNL * dotNV;
		float sOverT = ( s > 0.0 ) ? s / max( max( dotNL, dotNV ), EON_EPSILON ) : s;
		float A = 1.0 / ( 1.0 + ( 0.5 - 2.0 / ( 3.0 * PI ) ) * roughness );
		vec3 singleScatter = rho * RECIPROCAL_PI * A * ( 1.0 + roughness * sOverT );
		float averageAlbedo = A * ( 1.0 + ( 2.0 / 3.0 - 28.0 / ( 15.0 * PI ) ) * roughness );
		float albedoV = FON_DirectionalAlbedo( dotNV, roughness, A );
		float albedoL = FON_DirectionalAlbedo( dotNL, roughness, A );
		vec3 rhoMultiScatter = rho * rho * averageAlbedo / max( vec3( EON_EPSILON ), vec3( 1.0 ) - rho * ( 1.0 - averageAlbedo ) );
		vec3 multiScatter = rhoMultiScatter * RECIPROCAL_PI
			* max( EON_EPSILON, 1.0 - albedoV )
			* max( EON_EPSILON, 1.0 - albedoL )
			/ max( EON_EPSILON, 1.0 - averageAlbedo );
		return singleScatter + multiScatter;
	}
	vec3 EON_DirectionalAlbedo( const in vec3 diffuseColor, const in float roughness, const in float dotNV ) {
		vec3 rho = saturate( diffuseColor );
		if ( roughness <= EON_EPSILON ) return rho;
		float A = 1.0 / ( 1.0 + ( 0.5 - 2.0 / ( 3.0 * PI ) ) * roughness );
		float directionalAlbedo = FON_DirectionalAlbedo( dotNV, roughness, A );
		float averageAlbedo = A * ( 1.0 + ( 2.0 / 3.0 - 28.0 / ( 15.0 * PI ) ) * roughness );
		vec3 rhoMultiScatter = rho * rho * averageAlbedo / max( vec3( EON_EPSILON ), vec3( 1.0 ) - rho * ( 1.0 - averageAlbedo ) );
		return rho * directionalAlbedo + rhoMultiScatter * ( 1.0 - directionalAlbedo );
	}
#endif
float V_GGX_SmithCorrelated( const in float alpha, const in float dotNL, const in float dotNV ) {
	float a2 = pow2( alpha );
	float gv = dotNL * sqrt( a2 + ( 1.0 - a2 ) * pow2( dotNV ) );
	float gl = dotNV * sqrt( a2 + ( 1.0 - a2 ) * pow2( dotNL ) );
	return 0.5 / max( gv + gl, EPSILON );
}
float D_GGX( const in float alpha, const in float dotNH ) {
	float a2 = pow2( alpha );
	float denom = pow2( dotNH ) * ( a2 - 1.0 ) + 1.0;
	return RECIPROCAL_PI * a2 / pow2( denom );
}
#ifdef USE_ANISOTROPY
	float V_GGX_SmithCorrelated_Anisotropic( const in float alphaT, const in float alphaB, const in float dotTV, const in float dotBV, const in float dotTL, const in float dotBL, const in float dotNV, const in float dotNL ) {
		float gv = dotNL * length( vec3( alphaT * dotTV, alphaB * dotBV, dotNV ) );
		float gl = dotNV * length( vec3( alphaT * dotTL, alphaB * dotBL, dotNL ) );
		return 0.5 / max( gv + gl, EPSILON );
	}
	float D_GGX_Anisotropic( const in float alphaT, const in float alphaB, const in float dotNH, const in float dotTH, const in float dotBH ) {
		float a2 = alphaT * alphaB;
		highp vec3 v = vec3( alphaB * dotTH, alphaT * dotBH, a2 * dotNH );
		highp float v2 = dot( v, v );
		float w2 = a2 / v2;
		return RECIPROCAL_PI * a2 * pow2 ( w2 );
	}
#endif
#ifdef USE_CLEARCOAT
	vec3 BRDF_GGX_Clearcoat( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in PhysicalMaterial material) {
		vec3 f0 = material.clearcoatF0;
		float f90 = material.clearcoatF90;
		float roughness = max( material.clearcoatRoughness, 0.045 );
		float alpha = pow2( roughness );
		vec3 halfDir = normalize( lightDir + viewDir );
		float dotNL = saturate( dot( normal, lightDir ) );
		float dotNV = saturate( dot( normal, viewDir ) );
		float dotNH = saturate( dot( normal, halfDir ) );
		float dotVH = saturate( dot( viewDir, halfDir ) );
		vec3 F = F_Schlick( f0, f90, dotVH );
		float V = V_GGX_SmithCorrelated( alpha, dotNL, dotNV );
		float D = D_GGX( alpha, dotNH );
		return F * ( V * D );
	}
#endif
vec3 BRDF_GGX( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, const in PhysicalMaterial material ) {
	vec3 f0 = material.specularColorBlended;
	float f90 = material.specularF90;
	float roughness = max( material.roughness, 0.045 );
	float alpha = pow2( roughness );
	vec3 halfDir = normalize( lightDir + viewDir );
	float dotNL = saturate( dot( normal, lightDir ) );
	float dotNV = saturate( dot( normal, viewDir ) );
	float dotNH = saturate( dot( normal, halfDir ) );
	float dotVH = saturate( dot( viewDir, halfDir ) );
	vec3 F = F_Schlick( f0, f90, dotVH );
	#ifdef USE_IRIDESCENCE
		F = mix( F, material.iridescenceFresnel, material.iridescence );
	#endif
	#ifdef USE_ANISOTROPY
		float dotTL = dot( material.anisotropyT, lightDir );
		float dotTV = dot( material.anisotropyT, viewDir );
		float dotTH = dot( material.anisotropyT, halfDir );
		float dotBL = dot( material.anisotropyB, lightDir );
		float dotBV = dot( material.anisotropyB, viewDir );
		float dotBH = dot( material.anisotropyB, halfDir );
		float alphaT = max( material.alphaT, alpha );
		float V = V_GGX_SmithCorrelated_Anisotropic( alphaT, alpha, dotTV, dotBV, dotTL, dotBL, dotNV, dotNL );
		float D = D_GGX_Anisotropic( alphaT, alpha, dotNH, dotTH, dotBH );
	#else
		float V = V_GGX_SmithCorrelated( alpha, dotNL, dotNV );
		float D = D_GGX( alpha, dotNH );
	#endif
	return F * ( V * D );
}
vec2 LTC_Uv( const in vec3 N, const in vec3 V, const in float roughness ) {
	const float LUT_SIZE = 64.0;
	const float LUT_SCALE = ( LUT_SIZE - 1.0 ) / LUT_SIZE;
	const float LUT_BIAS = 0.5 / LUT_SIZE;
	float dotNV = saturate( dot( N, V ) );
	vec2 uv = vec2( roughness, sqrt( 1.0 - dotNV ) );
	uv = uv * LUT_SCALE + LUT_BIAS;
	return uv;
}
float LTC_ClippedSphereFormFactor( const in vec3 f ) {
	float l = length( f );
	return max( ( l * l + f.z ) / ( l + 1.0 ), 0.0 );
}
vec3 LTC_EdgeVectorFormFactor( const in vec3 v1, const in vec3 v2 ) {
	float x = dot( v1, v2 );
	float y = abs( x );
	float a = 0.8543985 + ( 0.4965155 + 0.0145206 * y ) * y;
	float b = 3.4175940 + ( 4.1616724 + y ) * y;
	float v = a / b;
	float theta_sintheta = ( x > 0.0 ) ? v : 0.5 * inversesqrt( max( 1.0 - x * x, 1e-7 ) ) - v;
	return cross( v1, v2 ) * theta_sintheta;
}
vec3 LTC_Evaluate( const in vec3 N, const in vec3 V, const in vec3 P, const in mat3 mInv, const in vec3 rectCoords[ 4 ] ) {
	vec3 v1 = rectCoords[ 1 ] - rectCoords[ 0 ];
	vec3 v2 = rectCoords[ 3 ] - rectCoords[ 0 ];
	vec3 lightNormal = cross( v1, v2 );
	if( dot( lightNormal, P - rectCoords[ 0 ] ) < 0.0 ) return vec3( 0.0 );
	vec3 T1, T2;
	T1 = normalize( V - N * dot( V, N ) );
	T2 = - cross( N, T1 );
	mat3 mat = mInv * transpose( mat3( T1, T2, N ) );
	vec3 coords[ 4 ];
	coords[ 0 ] = mat * ( rectCoords[ 0 ] - P );
	coords[ 1 ] = mat * ( rectCoords[ 1 ] - P );
	coords[ 2 ] = mat * ( rectCoords[ 2 ] - P );
	coords[ 3 ] = mat * ( rectCoords[ 3 ] - P );
	coords[ 0 ] = normalize( coords[ 0 ] );
	coords[ 1 ] = normalize( coords[ 1 ] );
	coords[ 2 ] = normalize( coords[ 2 ] );
	coords[ 3 ] = normalize( coords[ 3 ] );
	vec3 vectorFormFactor = vec3( 0.0 );
	vectorFormFactor += LTC_EdgeVectorFormFactor( coords[ 0 ], coords[ 1 ] );
	vectorFormFactor += LTC_EdgeVectorFormFactor( coords[ 1 ], coords[ 2 ] );
	vectorFormFactor += LTC_EdgeVectorFormFactor( coords[ 2 ], coords[ 3 ] );
	vectorFormFactor += LTC_EdgeVectorFormFactor( coords[ 3 ], coords[ 0 ] );
	float result = LTC_ClippedSphereFormFactor( vectorFormFactor );
	return vec3( result );
}
#if defined( USE_SHEEN )
float D_Charlie( float roughness, float dotNH ) {
	float alpha = pow2( roughness );
	float invAlpha = 1.0 / alpha;
	float cos2h = dotNH * dotNH;
	float sin2h = max( 1.0 - cos2h, 0.0078125 );
	return ( 2.0 + invAlpha ) * pow( sin2h, invAlpha * 0.5 ) / ( 2.0 * PI );
}
float V_Neubelt( float dotNV, float dotNL ) {
	return saturate( 1.0 / ( 4.0 * ( dotNL + dotNV - dotNL * dotNV ) ) );
}
vec3 BRDF_Sheen( const in vec3 lightDir, const in vec3 viewDir, const in vec3 normal, vec3 sheenColor, const in float sheenRoughness ) {
	vec3 halfDir = normalize( lightDir + viewDir );
	float dotNL = saturate( dot( normal, lightDir ) );
	float dotNV = saturate( dot( normal, viewDir ) );
	float dotNH = saturate( dot( normal, halfDir ) );
	float D = D_Charlie( sheenRoughness, dotNH );
	float V = V_Neubelt( dotNV, dotNL );
	return sheenColor * ( D * V );
}
#endif
float IBLSheenBRDF( const in vec3 normal, const in vec3 viewDir, const in float roughness ) {
	float dotNV = saturate( dot( normal, viewDir ) );
	float r2 = roughness * roughness;
	float rInv = 1.0 / ( roughness + 0.1 );
	float a = -1.9362 + 1.0678 * roughness + 0.4573 * r2 - 0.8469 * rInv;
	float b = -0.6014 + 0.5538 * roughness - 0.4670 * r2 - 0.1255 * rInv;
	float DG = exp( a * dotNV + b );
	return saturate( DG );
}
vec3 EnvironmentBRDF( const in vec3 normal, const in vec3 viewDir, const in vec3 specularColor, const in float specularF90, const in float roughness ) {
	float dotNV = saturate( dot( normal, viewDir ) );
	vec2 fab = texture2D( dfgLUT, vec2( roughness, dotNV ) ).rg;
	return specularColor * fab.x + specularF90 * fab.y;
}
#ifdef USE_IRIDESCENCE
void computeMultiscatteringIridescence( const in vec2 fab, const in vec3 specularColor, const in float specularF90, const in float iridescence, const in vec3 iridescenceF0, inout vec3 singleScatter, inout vec3 multiScatter ) {
#else
void computeMultiscattering( const in vec2 fab, const in vec3 specularColor, const in float specularF90, inout vec3 singleScatter, inout vec3 multiScatter ) {
#endif
	#ifdef USE_IRIDESCENCE
		vec3 Fr = mix( specularColor, iridescenceF0, iridescence );
	#else
		vec3 Fr = specularColor;
	#endif
	vec3 FssEss = Fr * fab.x + specularF90 * fab.y;
	float Ess = fab.x + fab.y;
	float Ems = 1.0 - Ess;
	vec3 Favg = Fr + ( 1.0 - Fr ) * 0.047619;	vec3 Fms = FssEss * Favg / ( 1.0 - Ems * Favg );
	singleScatter += FssEss;
	multiScatter += Fms * Ems;
}
#if NUM_RECT_AREA_LIGHTS > 0
	void RE_Direct_RectArea_Physical( const in RectAreaLight rectAreaLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
		vec3 normal = geometryNormal;
		vec3 viewDir = geometryViewDir;
		vec3 position = geometryPosition;
		vec3 lightPos = rectAreaLight.position;
		vec3 halfWidth = rectAreaLight.halfWidth;
		vec3 halfHeight = rectAreaLight.halfHeight;
		vec3 lightColor = rectAreaLight.color;
		float roughness = material.roughness;
		vec3 rectCoords[ 4 ];
		rectCoords[ 0 ] = lightPos + halfWidth - halfHeight;		rectCoords[ 1 ] = lightPos - halfWidth - halfHeight;
		rectCoords[ 2 ] = lightPos - halfWidth + halfHeight;
		rectCoords[ 3 ] = lightPos + halfWidth + halfHeight;
		vec2 uv = LTC_Uv( normal, viewDir, roughness );
		vec4 t1 = texture2D( ltc_1, uv );
		vec4 t2 = texture2D( ltc_2, uv );
		mat3 mInv = mat3(
			vec3( t1.x, 0, t1.y ),
			vec3(    0, 1,    0 ),
			vec3( t1.z, 0, t1.w )
		);
		vec3 fresnel = ( material.specularColorBlended * t2.x + ( material.specularF90 - material.specularColorBlended ) * t2.y );
		reflectedLight.directSpecular += lightColor * fresnel * LTC_Evaluate( normal, viewDir, position, mInv, rectCoords );
		reflectedLight.directDiffuse += lightColor * material.diffuseContribution * LTC_Evaluate( normal, viewDir, position, mat3( 1.0 ), rectCoords );
		#ifdef USE_CLEARCOAT
			vec3 Ncc = geometryClearcoatNormal;
			vec2 uvClearcoat = LTC_Uv( Ncc, viewDir, material.clearcoatRoughness );
			vec4 t1Clearcoat = texture2D( ltc_1, uvClearcoat );
			vec4 t2Clearcoat = texture2D( ltc_2, uvClearcoat );
			mat3 mInvClearcoat = mat3(
				vec3( t1Clearcoat.x, 0, t1Clearcoat.y ),
				vec3(             0, 1,             0 ),
				vec3( t1Clearcoat.z, 0, t1Clearcoat.w )
			);
			vec3 fresnelClearcoat = material.clearcoatF0 * t2Clearcoat.x + ( material.clearcoatF90 - material.clearcoatF0 ) * t2Clearcoat.y;
			clearcoatSpecularDirect += lightColor * fresnelClearcoat * LTC_Evaluate( Ncc, viewDir, position, mInvClearcoat, rectCoords );
		#endif
	}
#endif
void RE_Direct_Physical( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	vec3 irradiance = dotNL * directLight.color;
	#ifdef USE_CLEARCOAT
		float dotNLcc = saturate( dot( geometryClearcoatNormal, directLight.direction ) );
		vec3 ccIrradiance = dotNLcc * directLight.color;
		clearcoatSpecularDirect += ccIrradiance * BRDF_GGX_Clearcoat( directLight.direction, geometryViewDir, geometryClearcoatNormal, material );
	#endif
	#ifdef USE_SHEEN
 
 		sheenSpecularDirect += irradiance * BRDF_Sheen( directLight.direction, geometryViewDir, geometryNormal, material.sheenColor, material.sheenRoughness );
 
 		float sheenAlbedoV = IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness );
 		float sheenAlbedoL = IBLSheenBRDF( geometryNormal, directLight.direction, material.sheenRoughness );
 
 		float sheenEnergyComp = 1.0 - max3( material.sheenColor ) * max( sheenAlbedoV, sheenAlbedoL );
 
 		irradiance *= sheenEnergyComp;
 
 	#endif
	vec3 specularBRDF = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
	#ifdef USE_RETROREFLECTION
		vec3 retroViewDir = reflect( - geometryViewDir, geometryNormal );
		vec3 retroSpecularBRDF = BRDF_GGX( directLight.direction, retroViewDir, geometryNormal, material );
		specularBRDF = mix( specularBRDF, retroSpecularBRDF, saturate( material.retroreflectivity ) );
	#endif
	reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;
	vec3 halfDir = normalize( directLight.direction + geometryViewDir );
	float dotVH = saturate( dot( geometryViewDir, halfDir ) );
	vec3 F = F_Schlick( material.specularColor, material.specularF90, dotVH );
	#ifdef USE_RETROREFLECTION
		vec3 retroHalfDir = normalize( directLight.direction + retroViewDir );
		float dotRetroVH = saturate( dot( retroViewDir, retroHalfDir ) );
		vec3 retroF = F_Schlick( material.specularColor, material.specularF90, dotRetroVH );
		F = mix( F, retroF, saturate( material.retroreflectivity ) );
	#endif
	#ifdef USE_DIFFUSE_ROUGHNESS
		vec3 diffuseBRDF = BRDF_EON( directLight.direction, geometryViewDir, geometryNormal, material.diffuseColor, material.diffuseRoughness ) * ( 1.0 - material.metalness );
	#else
		vec3 diffuseBRDF = BRDF_Lambert( material.diffuseContribution );
	#endif
	reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );
}
void RE_IndirectDiffuse_Physical( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	vec3 singleScattering = vec3( 0.0 );
	vec3 multiScattering = vec3( 0.0 );
	#ifdef USE_IRIDESCENCE
		computeMultiscatteringIridescence( material.dfg, material.specularColor, material.specularF90, material.iridescence, material.iridescenceF0Dielectric, singleScattering, multiScattering );
	#else
		computeMultiscattering( material.dfg, material.specularColor, material.specularF90, singleScattering, multiScattering );
	#endif
	#ifdef USE_DIFFUSE_ROUGHNESS
		float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
		vec3 diffuseAlbedo = EON_DirectionalAlbedo( material.diffuseColor, material.diffuseRoughness, dotNV ) * ( 1.0 - material.metalness );
		vec3 diffuse = irradiance * RECIPROCAL_PI * diffuseAlbedo * ( 1.0 - singleScattering - multiScattering );
	#else
		vec3 diffuse = irradiance * BRDF_Lambert( material.diffuseContribution ) * ( 1.0 - singleScattering - multiScattering );
	#endif
	#ifdef USE_SHEEN
		float sheenAlbedo = IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness );
		sheenSpecularIndirect += irradiance * material.sheenColor * sheenAlbedo * RECIPROCAL_PI;
		float sheenEnergyComp = 1.0 - max3( material.sheenColor ) * sheenAlbedo;
		diffuse *= sheenEnergyComp;
	#endif
	reflectedLight.indirectDiffuse += diffuse;
}
void RE_IndirectSpecular_Physical( const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	#ifdef USE_CLEARCOAT
		clearcoatSpecularIndirect += clearcoatRadiance * EnvironmentBRDF( geometryClearcoatNormal, geometryViewDir, material.clearcoatF0, material.clearcoatF90, material.clearcoatRoughness );
	#endif
	#ifdef USE_SHEEN
		sheenSpecularIndirect += irradiance * material.sheenColor * IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness ) * RECIPROCAL_PI;
 	#endif
	vec3 singleScatteringDielectric = vec3( 0.0 );
	vec3 multiScatteringDielectric = vec3( 0.0 );
	vec3 singleScatteringMetallic = vec3( 0.0 );
	vec3 multiScatteringMetallic = vec3( 0.0 );
	#ifdef USE_IRIDESCENCE
		computeMultiscatteringIridescence( material.dfg, material.specularColor, material.specularF90, material.iridescence, material.iridescenceF0Dielectric, singleScatteringDielectric, multiScatteringDielectric );
		computeMultiscatteringIridescence( material.dfg, material.diffuseColor, material.specularF90, material.iridescence, material.iridescenceF0Metallic, singleScatteringMetallic, multiScatteringMetallic );
	#else
		computeMultiscattering( material.dfg, material.specularColor, material.specularF90, singleScatteringDielectric, multiScatteringDielectric );
		computeMultiscattering( material.dfg, material.diffuseColor, material.specularF90, singleScatteringMetallic, multiScatteringMetallic );
	#endif
	vec3 singleScattering = mix( singleScatteringDielectric, singleScatteringMetallic, material.metalness );
	vec3 multiScattering = mix( multiScatteringDielectric, multiScatteringMetallic, material.metalness );
	vec3 totalScatteringDielectric = singleScatteringDielectric + multiScatteringDielectric;
	#ifdef USE_DIFFUSE_ROUGHNESS
		float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
		vec3 diffuse = EON_DirectionalAlbedo( material.diffuseColor, material.diffuseRoughness, dotNV ) * ( 1.0 - material.metalness ) * ( 1.0 - totalScatteringDielectric );
	#else
		vec3 diffuse = material.diffuseContribution * ( 1.0 - totalScatteringDielectric );
	#endif
	vec3 cosineWeightedIrradiance = irradiance * RECIPROCAL_PI;
	vec3 indirectSpecular = radiance * singleScattering;
	indirectSpecular += multiScattering * cosineWeightedIrradiance;
	vec3 indirectDiffuse = diffuse * cosineWeightedIrradiance;
	#ifdef USE_SHEEN
		float sheenAlbedo = IBLSheenBRDF( geometryNormal, geometryViewDir, material.sheenRoughness );
		float sheenEnergyComp = 1.0 - max3( material.sheenColor ) * sheenAlbedo;
		indirectSpecular *= sheenEnergyComp;
		indirectDiffuse *= sheenEnergyComp;
	#endif
	reflectedLight.indirectSpecular += indirectSpecular;
	reflectedLight.indirectDiffuse += indirectDiffuse;
}
#define RE_Direct				RE_Direct_Physical
#define RE_Direct_RectArea		RE_Direct_RectArea_Physical
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Physical
#define RE_IndirectSpecular		RE_IndirectSpecular_Physical
float computeSpecularOcclusion( const in float dotNV, const in float ambientOcclusion, const in float roughness ) {
	return saturate( pow( dotNV + ambientOcclusion, exp2( - 16.0 * roughness - 1.0 ) ) - 1.0 + ambientOcclusion );
}`,sx=`
vec3 geometryPosition = - vViewPosition;
vec3 geometryNormal = normal;
vec3 geometryViewDir = ( isOrthographic ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition );
vec3 geometryClearcoatNormal = vec3( 0.0 );
#ifdef USE_CLEARCOAT
	geometryClearcoatNormal = clearcoatNormal;
#endif
#ifdef USE_IRIDESCENCE
	float dotNVi = saturate( dot( normal, geometryViewDir ) );
	if ( material.iridescenceThickness == 0.0 ) {
		material.iridescence = 0.0;
	} else {
		material.iridescence = saturate( material.iridescence );
	}
	if ( material.iridescence > 0.0 ) {
		vec3 iridescenceFresnelDielectric = evalIridescence( 1.0, material.iridescenceIOR, dotNVi, material.iridescenceThickness, material.specularColor );
		vec3 iridescenceFresnelMetallic = evalIridescence( 1.0, material.iridescenceIOR, dotNVi, material.iridescenceThickness, material.diffuseColor );
		material.iridescenceFresnel = mix( iridescenceFresnelDielectric, iridescenceFresnelMetallic, material.metalness );
		material.iridescenceF0Dielectric = Schlick_to_F0( iridescenceFresnelDielectric, 1.0, dotNVi );
		material.iridescenceF0Metallic = Schlick_to_F0( iridescenceFresnelMetallic, 1.0, dotNVi );
	}
#endif
#ifdef STANDARD
	float dotNVms = saturate( dot( geometryNormal, geometryViewDir ) );
	material.dfg = texture2D( dfgLUT, vec2( material.roughness, dotNVms ) ).rg;
	#if ( NUM_SUN_LIGHTS > 0 || NUM_DIR_LIGHTS > 0 || NUM_POINT_LIGHTS > 0 || NUM_SPOT_LIGHTS > 0 )
		float EssMs = material.dfg.x + material.dfg.y;
		material.multiScatteringCompensation = 1.0 + material.specularColorBlended * ( 1.0 / EssMs - 1.0 );
	#endif
#endif
IncidentLight directLight;
#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )
	PointLight pointLight;
	#if defined( USE_SHADOWMAP ) && NUM_POINT_LIGHT_SHADOWS > 0
	PointLightShadow pointLightShadow;
	#endif
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
		pointLight = pointLights[ i ];
		getPointLightInfo( pointLight, geometryPosition, directLight );
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_POINT_LIGHT_SHADOWS ) && ( defined( SHADOWMAP_TYPE_PCF ) || defined( SHADOWMAP_TYPE_BASIC ) )
		pointLightShadow = pointLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getPointShadow( pointShadowMap[ i ], pointLightShadow.shadowMapSize, pointLightShadow.shadowIntensity, pointLightShadow.shadowBias, pointLightShadow.shadowRadius, vPointShadowCoord[ i ], pointLightShadow.shadowCameraNear, pointLightShadow.shadowCameraFar ) : 1.0;
		#endif
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )
	SpotLight spotLight;
	vec4 spotColor;
	vec3 spotLightCoord;
	bool inSpotLightMap;
	#if defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_SHADOWS > 0
	SpotLightShadow spotLightShadow;
	#endif
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {
		spotLight = spotLights[ i ];
		getSpotLightInfo( spotLight, geometryPosition, directLight );
		#if ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS )
		#define SPOT_LIGHT_MAP_INDEX UNROLLED_LOOP_INDEX
		#elif ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
		#define SPOT_LIGHT_MAP_INDEX NUM_SPOT_LIGHT_MAPS
		#else
		#define SPOT_LIGHT_MAP_INDEX ( UNROLLED_LOOP_INDEX - NUM_SPOT_LIGHT_SHADOWS + NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS )
		#endif
		#if ( SPOT_LIGHT_MAP_INDEX < NUM_SPOT_LIGHT_MAPS )
			spotLightCoord = vSpotLightCoord[ i ].xyz / vSpotLightCoord[ i ].w;
			inSpotLightMap = all( lessThan( abs( spotLightCoord * 2. - 1. ), vec3( 1.0 ) ) );
			spotColor = texture2D( spotLightMap[ SPOT_LIGHT_MAP_INDEX ], spotLightCoord.xy );
			directLight.color = inSpotLightMap ? directLight.color * spotColor.rgb : directLight.color;
		#endif
		#undef SPOT_LIGHT_MAP_INDEX
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
		spotLightShadow = spotLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowIntensity, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] ) : 1.0;
		#endif
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_SUN_LIGHTS > 0 ) && defined( RE_Direct )
	SunLight sunLight;
	#if defined( USE_SHADOWMAP ) && NUM_SUN_LIGHT_SHADOWS > 0
	SunLightShadow sunLightShadow;
	#endif
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SUN_LIGHTS; i ++ ) {
		sunLight = sunLights[ i ];
		getSunLightInfo( sunLight, directLight );
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SUN_LIGHT_SHADOWS )
		sunLightShadow = sunLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getSunShadow( sunShadowMap[ i ], sunLightShadow, UNROLLED_LOOP_INDEX ) : 1.0;
		#endif
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
	DirectionalLight directionalLight;
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	DirectionalLightShadow directionalLightShadow;
	#endif
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
		directionalLight = directionalLights[ i ];
		getDirectionalLightInfo( directionalLight, directLight );
		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		directionalLightShadow = directionalLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )
	RectAreaLight rectAreaLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_RECT_AREA_LIGHTS; i ++ ) {
		rectAreaLight = rectAreaLights[ i ];
		RE_Direct_RectArea( rectAreaLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if defined( RE_IndirectDiffuse )
	vec3 iblIrradiance = vec3( 0.0 );
	vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );
	#if defined( USE_LIGHT_PROBES )
		irradiance += getLightProbeIrradiance( lightProbe, geometryNormal );
	#endif
	#if ( NUM_HEMI_LIGHTS > 0 )
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {
			irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );
		}
		#pragma unroll_loop_end
	#endif
	#if NUM_LIGHT_PROBE_GRIDS > 0
		vec3 probeWorldPos = ( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
		vec3 probeWorldNormal = transformNormalByInverseViewMatrix( geometryNormal, viewMatrix );
		int probeGrid = - 1;
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_LIGHT_PROBE_GRIDS; i ++ ) {
			if ( isInsideLightProbeGrid( probeWorldPos, probeWorldNormal, probesMin[ i ], probesMax[ i ], probesResolution[ i ] ) ) probeGrid = UNROLLED_LOOP_INDEX;
		}
		#pragma unroll_loop_end
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_LIGHT_PROBE_GRIDS; i ++ ) {
			if ( probeGrid == UNROLLED_LOOP_INDEX ) irradiance += getLightProbeGridIrradiance( probesSH[ i ], probesMin[ i ], probesMax[ i ], probesResolution[ i ], probeWorldPos, probeWorldNormal );
		}
		#pragma unroll_loop_end
	#endif
#endif
#if defined( RE_IndirectSpecular )
	vec3 radiance = vec3( 0.0 );
	vec3 clearcoatRadiance = vec3( 0.0 );
#endif`,rx=`#if defined( RE_IndirectDiffuse )
	#ifdef USE_LIGHTMAP
		vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );
		vec3 lightMapIrradiance = lightMapTexel.rgb * lightMapIntensity;
		irradiance += lightMapIrradiance;
	#endif
	#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
		#if defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG )
			iblIrradiance += getIBLIrradiance( geometryNormal );
		#endif
	#endif
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	#ifdef USE_ANISOTROPY
		vec3 iblRadiance = getIBLAnisotropyRadiance( geometryViewDir, geometryNormal, material.roughness, material.anisotropyB, material.anisotropy );
	#else
		vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
	#endif
	#ifdef USE_RETROREFLECTION
		#ifdef USE_ANISOTROPY
			vec3 retroIBLRadiance = getIBLAnisotropyRetroRadiance( geometryViewDir, geometryNormal, material.roughness, material.anisotropyB, material.anisotropy );
		#else
			vec3 retroIBLRadiance = getIBLRetroRadiance( geometryViewDir, geometryNormal, material.roughness );
		#endif
		iblRadiance = mix( iblRadiance, retroIBLRadiance, saturate( material.retroreflectivity ) );
	#endif
	radiance += iblRadiance;
	#ifdef USE_CLEARCOAT
		clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );
	#endif
#endif`,ox=`#if defined( RE_IndirectDiffuse )
	#if defined( LAMBERT ) || defined( PHONG )
		irradiance += iblIrradiance;
	#endif
	RE_IndirectDiffuse( irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif
#if defined( RE_IndirectSpecular )
	RE_IndirectSpecular( radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif`,ax=`#if NUM_LIGHT_PROBE_GRIDS > 0
uniform highp sampler3D probesSH[ NUM_LIGHT_PROBE_GRIDS ];
uniform vec3 probesMin[ NUM_LIGHT_PROBE_GRIDS ];
uniform vec3 probesMax[ NUM_LIGHT_PROBE_GRIDS ];
uniform vec3 probesResolution[ NUM_LIGHT_PROBE_GRIDS ];
bool isInsideLightProbeGrid( vec3 worldPos, vec3 worldNormal, vec3 probesMin, vec3 probesMax, vec3 probesResolution ) {
	vec3 spacing = ( probesMax - probesMin ) / probesResolution;
	vec3 samplePos = worldPos + worldNormal * spacing * 0.5;
	vec3 margin = spacing * 0.01;
	return all( greaterThanEqual( samplePos, probesMin - margin ) ) && all( lessThanEqual( samplePos, probesMax + margin ) );
}
vec3 getLightProbeGridIrradiance( highp sampler3D probesSH, vec3 probesMin, vec3 probesMax, vec3 probesResolution, vec3 worldPos, vec3 worldNormal ) {
	vec3 res = probesResolution;
	vec3 gridRange = probesMax - probesMin;
	vec3 probeSpacing = gridRange / res;
	vec3 samplePos = worldPos + worldNormal * probeSpacing * 0.5;
	vec3 uvw = clamp( ( samplePos - probesMin ) / gridRange, 0.5 / res, 1.0 - 0.5 / res );
	float nz          = res.z;
	float paddedSlices = nz + 2.0;
	float atlasDepth  = 7.0 * paddedSlices;
	float uvZBase     = uvw.z * nz + 1.0;
	vec4 s0 = texture( probesSH, vec3( uvw.xy, ( uvZBase                       ) / atlasDepth ) );
	vec4 s1 = texture( probesSH, vec3( uvw.xy, ( uvZBase +       paddedSlices   ) / atlasDepth ) );
	vec4 s2 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 2.0 * paddedSlices   ) / atlasDepth ) );
	vec4 s3 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 3.0 * paddedSlices   ) / atlasDepth ) );
	vec4 s4 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 4.0 * paddedSlices   ) / atlasDepth ) );
	vec4 s5 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 5.0 * paddedSlices   ) / atlasDepth ) );
	vec4 s6 = texture( probesSH, vec3( uvw.xy, ( uvZBase + 6.0 * paddedSlices   ) / atlasDepth ) );
	vec3 c0 = s0.xyz;
	vec3 c1 = vec3( s0.w, s1.xy );
	vec3 c2 = vec3( s1.zw, s2.x );
	vec3 c3 = s2.yzw;
	vec3 c4 = s3.xyz;
	vec3 c5 = vec3( s3.w, s4.xy );
	vec3 c6 = vec3( s4.zw, s5.x );
	vec3 c7 = s5.yzw;
	vec3 c8 = s6.xyz;
	float x = worldNormal.x, y = worldNormal.y, z = worldNormal.z;
	vec3 result = c0 * 0.886227;
	result += c1 * 2.0 * 0.511664 * y;
	result += c2 * 2.0 * 0.511664 * z;
	result += c3 * 2.0 * 0.511664 * x;
	result += c4 * 2.0 * 0.429043 * x * y;
	result += c5 * 2.0 * 0.429043 * y * z;
	result += c6 * ( 0.743125 * z * z - 0.247708 );
	result += c7 * 2.0 * 0.429043 * x * z;
	result += c8 * 0.429043 * ( x * x - y * y );
	return max( result, vec3( 0.0 ) );
}
#endif`,lx=`#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
	gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2( vFragDepth ) * logDepthBufFC * 0.5;
#endif`,cx=`#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
	uniform float logDepthBufFC;
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,ux=`#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,hx=`#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
	vFragDepth = 1.0 + gl_Position.w;
	vIsPerspective = float( isPerspectiveMatrix( projectionMatrix ) );
#endif`,dx=`#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	#ifdef DECODE_VIDEO_TEXTURE
		sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
	#endif
	diffuseColor *= sampledDiffuseColor;
#endif`,fx=`#ifdef USE_MAP
	uniform sampler2D map;
#endif`,px=`#if defined( USE_MAP ) || defined( USE_ALPHAMAP )
	#if defined( USE_POINTS_UV )
		vec2 uv = vUv;
	#else
		vec2 uv = ( uvTransform * vec3( gl_PointCoord.x, 1.0 - gl_PointCoord.y, 1 ) ).xy;
	#endif
#endif
#ifdef USE_MAP
	diffuseColor *= texture2D( map, uv );
#endif
#ifdef USE_ALPHAMAP
	diffuseColor.a *= texture2D( alphaMap, uv ).g;
#endif`,mx=`#if defined( USE_POINTS_UV )
	varying vec2 vUv;
#else
	#if defined( USE_MAP ) || defined( USE_ALPHAMAP )
		uniform mat3 uvTransform;
	#endif
#endif
#ifdef USE_MAP
	uniform sampler2D map;
#endif
#ifdef USE_ALPHAMAP
	uniform sampler2D alphaMap;
#endif`,gx=`float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
	vec4 texelMetalness = texture2D( metalnessMap, vMetalnessMapUv );
	metalnessFactor *= texelMetalness.b;
#endif`,_x=`#ifdef USE_METALNESSMAP
	uniform sampler2D metalnessMap;
#endif`,xx=`#ifdef USE_INSTANCING_MORPH
	float morphTargetInfluences[ MORPHTARGETS_COUNT ];
	float morphTargetBaseInfluence = texelFetch( morphTexture, ivec2( 0, gl_InstanceID ), 0 ).r;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		morphTargetInfluences[i] =  texelFetch( morphTexture, ivec2( i + 1, gl_InstanceID ), 0 ).r;
	}
#endif`,yx=`#if defined( USE_MORPHCOLORS )
	#if defined( USE_COLOR_ALPHA )
		vColor *= morphTargetBaseInfluence;
	#elif defined( USE_COLOR )
		vColor.rgb *= morphTargetBaseInfluence;
	#endif
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		#if defined( USE_COLOR_ALPHA )
			if ( morphTargetInfluences[ i ] != 0.0 ) vColor += getMorph( gl_VertexID, i, 2 ) * morphTargetInfluences[ i ];
		#elif defined( USE_COLOR )
			if ( morphTargetInfluences[ i ] != 0.0 ) vColor.rgb += getMorph( gl_VertexID, i, 2 ).rgb * morphTargetInfluences[ i ];
		#endif
	}
#endif`,vx=`#ifdef USE_MORPHNORMALS
	objectNormal *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) objectNormal += getMorph( gl_VertexID, i, 1 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,Mx=`#ifdef USE_MORPHTARGETS
	#ifndef USE_INSTANCING_MORPH
		uniform float morphTargetBaseInfluence;
		uniform float morphTargetInfluences[ MORPHTARGETS_COUNT ];
	#endif
	uniform sampler2DArray morphTargetsTexture;
	uniform ivec2 morphTargetsTextureSize;
	vec4 getMorph( const in int vertexIndex, const in int morphTargetIndex, const in int offset ) {
		int texelIndex = vertexIndex * MORPHTARGETS_TEXTURE_STRIDE + offset;
		int y = texelIndex / morphTargetsTextureSize.x;
		int x = texelIndex - y * morphTargetsTextureSize.x;
		ivec3 morphUV = ivec3( x, y, morphTargetIndex );
		return texelFetch( morphTargetsTexture, morphUV, 0 );
	}
#endif`,Sx=`#ifdef USE_MORPHTARGETS
	transformed *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) transformed += getMorph( gl_VertexID, i, 0 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,Ex=`float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;
#ifdef FLAT_SHADED
	vec3 fdx = dFdx( vViewPosition );
	vec3 fdy = dFdy( vViewPosition );
	vec3 normal = normalize( cross( fdx, fdy ) );
#else
	vec3 normal = normalize( vNormal );
	#ifdef DOUBLE_SIDED
		normal *= faceDirection;
	#endif
#endif
#if defined( USE_NORMALMAP_TANGENTSPACE ) || defined( USE_CLEARCOAT_NORMALMAP ) || defined( USE_ANISOTROPY )
	#ifdef USE_TANGENT
		mat3 tbn = mat3( normalize( vTangent ), normalize( vBitangent ), normal );
	#else
		mat3 tbn = getTangentFrame( - vViewPosition, normal,
		#if defined( USE_NORMALMAP )
			vNormalMapUv
		#elif defined( USE_CLEARCOAT_NORMALMAP )
			vClearcoatNormalMapUv
		#else
			vUv
		#endif
		);
	#endif
	#ifdef DOUBLE_SIDED
		tbn[0] *= faceDirection;
		tbn[1] *= faceDirection;
	#endif
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	#ifdef USE_TANGENT
		mat3 tbn2 = mat3( normalize( vTangent ), normalize( vBitangent ), normal );
	#else
		mat3 tbn2 = getTangentFrame( - vViewPosition, normal, vClearcoatNormalMapUv );
	#endif
	#ifdef DOUBLE_SIDED
		tbn2[0] *= faceDirection;
		tbn2[1] *= faceDirection;
	#endif
#endif
vec3 nonPerturbedNormal = normal;`,bx=`#ifdef USE_NORMALMAP_OBJECTSPACE
	normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
	#ifdef FLIP_SIDED
		normal = - normal;
	#endif
	#ifdef DOUBLE_SIDED
		normal = normal * faceDirection;
	#endif
	normal = normalize( normalMatrix * normal );
#elif defined( USE_NORMALMAP_TANGENTSPACE )
	vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
	#if defined( USE_PACKED_NORMALMAP )
		mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );
	#endif
	mapN.xy *= normalScale;
	normal = normalize( tbn * mapN );
#elif defined( USE_BUMPMAP )
	normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
#endif`,Tx=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,wx=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,Ax=`#ifndef FLAT_SHADED
	vNormal = normalize( transformedNormal );
	#ifdef USE_TANGENT
		vTangent = normalize( transformedTangent );
		vBitangent = normalize( cross( vNormal, vTangent ) * tangent.w );
		#ifdef FLIP_SIDED
			vBitangent = - vBitangent;
		#endif
	#endif
#endif`,Rx=`#ifdef USE_NORMALMAP
	uniform sampler2D normalMap;
	uniform vec2 normalScale;
#endif
#ifdef USE_NORMALMAP_OBJECTSPACE
	uniform mat3 normalMatrix;
#endif
#if ! defined ( USE_TANGENT ) && ( defined ( USE_NORMALMAP_TANGENTSPACE ) || defined ( USE_CLEARCOAT_NORMALMAP ) || defined( USE_ANISOTROPY ) )
	mat3 getTangentFrame( vec3 eye_pos, vec3 surf_norm, vec2 uv ) {
		vec3 q0 = dFdx( eye_pos.xyz );
		vec3 q1 = dFdy( eye_pos.xyz );
		vec2 st0 = dFdx( uv.st );
		vec2 st1 = dFdy( uv.st );
		vec3 N = surf_norm;
		vec3 q1perp = cross( q1, N );
		vec3 q0perp = cross( N, q0 );
		vec3 T = q1perp * st0.x + q0perp * st1.x;
		vec3 B = q1perp * st0.y + q0perp * st1.y;
		float det = max( dot( T, T ), dot( B, B ) );
		float scale = ( det == 0.0 ) ? 0.0 : inversesqrt( det );
		return mat3( T * scale, B * scale, N );
	}
#endif`,Cx=`#ifdef USE_CLEARCOAT
	vec3 clearcoatNormal = nonPerturbedNormal;
#endif`,Px=`#ifdef USE_CLEARCOAT_NORMALMAP
	vec3 clearcoatMapN = texture2D( clearcoatNormalMap, vClearcoatNormalMapUv ).xyz * 2.0 - 1.0;
	clearcoatMapN.xy *= clearcoatNormalScale;
	clearcoatNormal = normalize( tbn2 * clearcoatMapN );
#endif`,Ix=`#ifdef USE_CLEARCOATMAP
	uniform sampler2D clearcoatMap;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	uniform sampler2D clearcoatNormalMap;
	uniform vec2 clearcoatNormalScale;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	uniform sampler2D clearcoatRoughnessMap;
#endif`,Lx=`#ifdef USE_IRIDESCENCEMAP
	uniform sampler2D iridescenceMap;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	uniform sampler2D iridescenceThicknessMap;
#endif`,Nx=`#ifdef OPAQUE
diffuseColor.a = 1.0;
#endif
#ifdef USE_TRANSMISSION
diffuseColor.a *= material.transmissionAlpha;
#endif
gl_FragColor = vec4( outgoingLight, diffuseColor.a );`,Ux=`vec3 packNormalToRGB( const in vec3 normal ) {
	return normalize( normal ) * 0.5 + 0.5;
}
vec3 unpackRGBToNormal( const in vec3 rgb ) {
	return 2.0 * rgb.xyz - 1.0;
}
const float PackUpscale = 256. / 255.;const float UnpackDownscale = 255. / 256.;const float ShiftRight8 = 1. / 256.;
const float Inv255 = 1. / 255.;
const vec4 PackFactors = vec4( 1.0, 256.0, 256.0 * 256.0, 256.0 * 256.0 * 256.0 );
const vec2 UnpackFactors2 = vec2( UnpackDownscale, 1.0 / PackFactors.g );
const vec3 UnpackFactors3 = vec3( UnpackDownscale / PackFactors.rg, 1.0 / PackFactors.b );
const vec4 UnpackFactors4 = vec4( UnpackDownscale / PackFactors.rgb, 1.0 / PackFactors.a );
vec4 packDepthToRGBA( const in float v ) {
	if( v <= 0.0 )
		return vec4( 0., 0., 0., 0. );
	if( v >= 1.0 )
		return vec4( 1., 1., 1., 1. );
	float vuf;
	float af = modf( v * PackFactors.a, vuf );
	float bf = modf( vuf * ShiftRight8, vuf );
	float gf = modf( vuf * ShiftRight8, vuf );
	return vec4( vuf * Inv255, gf * PackUpscale, bf * PackUpscale, af );
}
vec3 packDepthToRGB( const in float v ) {
	if( v <= 0.0 )
		return vec3( 0., 0., 0. );
	if( v >= 1.0 )
		return vec3( 1., 1., 1. );
	float vuf;
	float bf = modf( v * PackFactors.b, vuf );
	float gf = modf( vuf * ShiftRight8, vuf );
	return vec3( vuf * Inv255, gf * PackUpscale, bf );
}
vec2 packDepthToRG( const in float v ) {
	if( v <= 0.0 )
		return vec2( 0., 0. );
	if( v >= 1.0 )
		return vec2( 1., 1. );
	float vuf;
	float gf = modf( v * 256., vuf );
	return vec2( vuf * Inv255, gf );
}
float unpackRGBAToDepth( const in vec4 v ) {
	return dot( v, UnpackFactors4 );
}
float unpackRGBToDepth( const in vec3 v ) {
	return dot( v, UnpackFactors3 );
}
float unpackRGToDepth( const in vec2 v ) {
	return v.r * UnpackFactors2.r + v.g * UnpackFactors2.g;
}
vec4 pack2HalfToRGBA( const in vec2 v ) {
	vec4 r = vec4( v.x, fract( v.x * 255.0 ), v.y, fract( v.y * 255.0 ) );
	return vec4( r.x - r.y / 255.0, r.y, r.z - r.w / 255.0, r.w );
}
vec2 unpackRGBATo2Half( const in vec4 v ) {
	return vec2( v.x + ( v.y / 255.0 ), v.z + ( v.w / 255.0 ) );
}
float viewZToOrthographicDepth( const in float viewZ, const in float near, const in float far ) {
	return ( viewZ + near ) / ( near - far );
}
float orthographicDepthToViewZ( const in float depth, const in float near, const in float far ) {
	#ifdef USE_REVERSED_DEPTH_BUFFER
	
		return depth * ( far - near ) - far;
	#else
		return depth * ( near - far ) - near;
	#endif
}
float viewZToPerspectiveDepth( const in float viewZ, const in float near, const in float far ) {
	return ( ( near + viewZ ) * far ) / ( ( far - near ) * viewZ );
}
float perspectiveDepthToViewZ( const in float depth, const in float near, const in float far ) {
	
	#ifdef USE_REVERSED_DEPTH_BUFFER
		return ( near * far ) / ( ( near - far ) * depth - near );
	#else
		return ( near * far ) / ( ( far - near ) * depth - far );
	#endif
}`,Dx=`#ifdef PREMULTIPLIED_ALPHA
	gl_FragColor.rgb *= gl_FragColor.a;
#endif`,Ox=`vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
	mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`,Fx=`#ifdef DITHERING
	gl_FragColor.rgb = dithering( gl_FragColor.rgb );
#endif`,Bx=`#ifdef DITHERING
	vec3 dithering( vec3 color ) {
		float grid_position = rand( gl_FragCoord.xy );
		vec3 dither_shift_RGB = vec3( 0.25 / 255.0, -0.25 / 255.0, 0.25 / 255.0 );
		dither_shift_RGB = mix( 2.0 * dither_shift_RGB, -2.0 * dither_shift_RGB, grid_position );
		return color + dither_shift_RGB;
	}
#endif`,kx=`float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
	vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
	roughnessFactor *= texelRoughness.g;
#endif`,Hx=`#ifdef USE_ROUGHNESSMAP
	uniform sampler2D roughnessMap;
#endif`,zx=`#if NUM_SPOT_LIGHT_COORDS > 0
	varying vec4 vSpotLightCoord[ NUM_SPOT_LIGHT_COORDS ];
#endif
#if NUM_SPOT_LIGHT_MAPS > 0
	uniform sampler2D spotLightMap[ NUM_SPOT_LIGHT_MAPS ];
#endif
#ifdef USE_SHADOWMAP
	#if NUM_SUN_LIGHT_SHADOWS > 0
		#define SUN_LIGHT_CASCADES 2
		#if defined( SHADOWMAP_TYPE_PCF )
			uniform sampler2DShadow sunShadowMap[ NUM_SUN_LIGHT_SHADOWS ];
		#else
			uniform sampler2D sunShadowMap[ NUM_SUN_LIGHT_SHADOWS ];
		#endif
		uniform mat4 sunShadowMatrix[ NUM_SUN_LIGHT_SHADOWS * SUN_LIGHT_CASCADES ];
		uniform vec4 sunShadowCascade[ NUM_SUN_LIGHT_SHADOWS * SUN_LIGHT_CASCADES ];
		varying vec4 vSunShadowWorldPosition;
		varying vec3 vSunShadowWorldNormal;
		struct SunLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform SunLightShadow sunLightShadows[ NUM_SUN_LIGHT_SHADOWS ];
	#endif
	#if NUM_DIR_LIGHT_SHADOWS > 0
		#if defined( SHADOWMAP_TYPE_PCF )
			uniform sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
		#else
			uniform sampler2D directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
		#endif
		varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];
		struct DirectionalLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform DirectionalLightShadow directionalLightShadows[ NUM_DIR_LIGHT_SHADOWS ];
	#endif
	#if NUM_SPOT_LIGHT_SHADOWS > 0
		#if defined( SHADOWMAP_TYPE_PCF )
			uniform sampler2DShadow spotShadowMap[ NUM_SPOT_LIGHT_SHADOWS ];
		#else
			uniform sampler2D spotShadowMap[ NUM_SPOT_LIGHT_SHADOWS ];
		#endif
		struct SpotLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform SpotLightShadow spotLightShadows[ NUM_SPOT_LIGHT_SHADOWS ];
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
		#if defined( SHADOWMAP_TYPE_PCF )
			uniform samplerCubeShadow pointShadowMap[ NUM_POINT_LIGHT_SHADOWS ];
		#elif defined( SHADOWMAP_TYPE_BASIC )
			uniform samplerCube pointShadowMap[ NUM_POINT_LIGHT_SHADOWS ];
		#endif
		varying vec4 vPointShadowCoord[ NUM_POINT_LIGHT_SHADOWS ];
		struct PointLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
			float shadowCameraNear;
			float shadowCameraFar;
		};
		uniform PointLightShadow pointLightShadows[ NUM_POINT_LIGHT_SHADOWS ];
	#endif
	#if defined( SHADOWMAP_TYPE_PCF )
		float interleavedGradientNoise( vec2 position ) {
			return fract( 52.9829189 * fract( dot( position, vec2( 0.06711056, 0.00583715 ) ) ) );
		}
		vec2 vogelDiskSample( int sampleIndex, int samplesCount, float phi ) {
			const float goldenAngle = 2.399963229728653;
			float r = sqrt( ( float( sampleIndex ) + 0.5 ) / float( samplesCount ) );
			float theta = float( sampleIndex ) * goldenAngle + phi;
			return vec2( cos( theta ), sin( theta ) ) * r;
		}
	#endif
	#if defined( SHADOWMAP_TYPE_PCF )
		float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				shadowCoord.z -= shadowBias;
			#else
				shadowCoord.z += shadowBias;
			#endif
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			bool frustumTest = inFrustum && shadowCoord.z <= 1.0;
			if ( frustumTest ) {
				vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
				vec2 radius = shadowRadius * texelSize;
				float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
				shadow = (
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 0, 5, phi ) * radius, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 1, 5, phi ) * radius, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 2, 5, phi ) * radius, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 3, 5, phi ) * radius, shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 4, 5, phi ) * radius, shadowCoord.z ) )
				) * 0.2;
			}
			return mix( 1.0, shadow, shadowIntensity );
		}
	#elif defined( SHADOWMAP_TYPE_VSM )
		float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				shadowCoord.z -= shadowBias;
			#else
				shadowCoord.z += shadowBias;
			#endif
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			bool frustumTest = inFrustum && shadowCoord.z <= 1.0;
			if ( frustumTest ) {
				vec2 distribution = texture2D( shadowMap, shadowCoord.xy ).rg;
				float mean = distribution.x;
				float variance = distribution.y * distribution.y;
				#ifdef USE_REVERSED_DEPTH_BUFFER
					float hard_shadow = step( mean, shadowCoord.z );
				#else
					float hard_shadow = step( shadowCoord.z, mean );
				#endif
				
				if ( hard_shadow == 1.0 ) {
					shadow = 1.0;
				} else {
					variance = max( variance, 0.0000001 );
					float d = shadowCoord.z - mean;
					float p_max = variance / ( variance + d * d );
					p_max = clamp( ( p_max - 0.3 ) / 0.65, 0.0, 1.0 );
					shadow = max( hard_shadow, p_max );
				}
			}
			return mix( 1.0, shadow, shadowIntensity );
		}
	#else
		float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				shadowCoord.z -= shadowBias;
			#else
				shadowCoord.z += shadowBias;
			#endif
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			bool frustumTest = inFrustum && shadowCoord.z <= 1.0;
			if ( frustumTest ) {
				float depth = texture2D( shadowMap, shadowCoord.xy ).r;
				#ifdef USE_REVERSED_DEPTH_BUFFER
					shadow = step( depth, shadowCoord.z );
				#else
					shadow = step( shadowCoord.z, depth );
				#endif
			}
			return mix( 1.0, shadow, shadowIntensity );
		}
	#endif
	#if NUM_SUN_LIGHT_SHADOWS > 0
		float getSunShadow(
			#if defined( SHADOWMAP_TYPE_PCF )
				sampler2DShadow shadowMap,
			#else
				sampler2D shadowMap,
			#endif
			SunLightShadow sunLightShadow,
			int shadowIndex
		) {
			vec4 shadowWorldPosition = vec4( vSunShadowWorldPosition.xyz + vSunShadowWorldNormal * sunLightShadow.shadowNormalBias, 1.0 );
			float viewDepth = vSunShadowWorldPosition.w;
			int cascadeOffset = shadowIndex * SUN_LIGHT_CASCADES;
			float shadow = 1.0;
			for ( int i = SUN_LIGHT_CASCADES - 1; i >= 0; i -- ) {
				vec4 cascade = sunShadowCascade[ cascadeOffset + i ];
				if ( viewDepth >= cascade.x && viewDepth < cascade.y ) {
					float cascadeShadow = getShadow(
						shadowMap,
						sunLightShadow.shadowMapSize,
						sunLightShadow.shadowIntensity,
						sunLightShadow.shadowBias,
						sunLightShadow.shadowRadius,
						sunShadowMatrix[ cascadeOffset + i ] * shadowWorldPosition
					);
					shadow = mix( cascadeShadow, shadow, smoothstep( cascade.z, cascade.y, viewDepth ) );
				}
			}
			return shadow;
		}
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
	#if defined( SHADOWMAP_TYPE_PCF )
	float getPointShadow( samplerCubeShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord, float shadowCameraNear, float shadowCameraFar ) {
		float shadow = 1.0;
		vec3 lightToPosition = shadowCoord.xyz;
		vec3 bd3D = normalize( lightToPosition );
		vec3 absVec = abs( lightToPosition );
		float viewSpaceZ = max( max( absVec.x, absVec.y ), absVec.z );
		if ( viewSpaceZ - shadowCameraFar <= 0.0 && viewSpaceZ - shadowCameraNear >= 0.0 ) {
			float lightDistance = length( lightToPosition );
			float depthRange = shadowCameraFar - shadowCameraNear;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				float depthA = - shadowCameraNear / depthRange - shadowBias;
				float depthB = shadowCameraNear * shadowCameraFar / ( depthRange * lightDistance );
			#else
				float depthA = shadowCameraFar / depthRange + shadowBias;
				float depthB = - shadowCameraNear * shadowCameraFar / ( depthRange * lightDistance );
			#endif
			float texelSize = shadowRadius / shadowMapSize.x;
			vec3 absDir = abs( bd3D );
			vec3 tangent = absDir.x > absDir.z ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 );
			tangent = normalize( cross( bd3D, tangent ) );
			vec3 bitangent = cross( bd3D, tangent );
			float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
			shadow = 0.0;
			for ( int i = 0; i < 5; i ++ ) {
				vec2 offset = vogelDiskSample( i, 5, phi );
				vec3 direction = bd3D + ( tangent * offset.x + bitangent * offset.y ) * texelSize;
				vec3 absDirection = abs( direction );
				float dp = depthA + depthB / max( max( absDirection.x, absDirection.y ), absDirection.z );
				shadow += texture( shadowMap, vec4( direction, dp ) );
			}
			shadow *= 0.2;
		}
		return mix( 1.0, shadow, shadowIntensity );
	}
	#elif defined( SHADOWMAP_TYPE_BASIC )
	float getPointShadow( samplerCube shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord, float shadowCameraNear, float shadowCameraFar ) {
		float shadow = 1.0;
		vec3 lightToPosition = shadowCoord.xyz;
		vec3 absVec = abs( lightToPosition );
		float viewSpaceZ = max( max( absVec.x, absVec.y ), absVec.z );
		if ( viewSpaceZ - shadowCameraFar <= 0.0 && viewSpaceZ - shadowCameraNear >= 0.0 ) {
			float dp = ( shadowCameraFar * ( viewSpaceZ - shadowCameraNear ) ) / ( viewSpaceZ * ( shadowCameraFar - shadowCameraNear ) );
			dp += shadowBias;
			vec3 bd3D = normalize( lightToPosition );
			float depth = textureCube( shadowMap, bd3D ).r;
			#ifdef USE_REVERSED_DEPTH_BUFFER
				depth = 1.0 - depth;
			#endif
			shadow = step( dp, depth );
		}
		return mix( 1.0, shadow, shadowIntensity );
	}
	#endif
	#endif
#endif`,Vx=`#if NUM_SPOT_LIGHT_COORDS > 0
	uniform mat4 spotLightMatrix[ NUM_SPOT_LIGHT_COORDS ];
	varying vec4 vSpotLightCoord[ NUM_SPOT_LIGHT_COORDS ];
#endif
#ifdef USE_SHADOWMAP
	#if NUM_SUN_LIGHT_SHADOWS > 0
		varying vec4 vSunShadowWorldPosition;
		varying vec3 vSunShadowWorldNormal;
	#endif
	#if NUM_DIR_LIGHT_SHADOWS > 0
		uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
		varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];
		struct DirectionalLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform DirectionalLightShadow directionalLightShadows[ NUM_DIR_LIGHT_SHADOWS ];
	#endif
	#if NUM_SPOT_LIGHT_SHADOWS > 0
		struct SpotLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
		};
		uniform SpotLightShadow spotLightShadows[ NUM_SPOT_LIGHT_SHADOWS ];
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
		uniform mat4 pointShadowMatrix[ NUM_POINT_LIGHT_SHADOWS ];
		varying vec4 vPointShadowCoord[ NUM_POINT_LIGHT_SHADOWS ];
		struct PointLightShadow {
			float shadowIntensity;
			float shadowBias;
			float shadowNormalBias;
			float shadowRadius;
			vec2 shadowMapSize;
			float shadowCameraNear;
			float shadowCameraFar;
		};
		uniform PointLightShadow pointLightShadows[ NUM_POINT_LIGHT_SHADOWS ];
	#endif
#endif`,Gx=`#if ( defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 0 || NUM_SUN_LIGHT_SHADOWS > 0 || NUM_POINT_LIGHT_SHADOWS > 0 ) ) || ( NUM_SPOT_LIGHT_COORDS > 0 )
	#ifdef HAS_NORMAL
		vec3 shadowWorldNormal = transformNormalByInverseViewMatrix( transformedNormal, viewMatrix );
	#else
		vec3 shadowWorldNormal = vec3( 0.0 );
	#endif
	vec4 shadowWorldPosition;
#endif
#if defined( USE_SHADOWMAP )
	#if NUM_SUN_LIGHT_SHADOWS > 0
		vSunShadowWorldPosition = vec4( worldPosition.xyz, - mvPosition.z );
		vSunShadowWorldNormal = shadowWorldNormal;
	#endif
	#if NUM_DIR_LIGHT_SHADOWS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
			shadowWorldPosition = worldPosition + vec4( shadowWorldNormal * directionalLightShadows[ i ].shadowNormalBias, 0 );
			vDirectionalShadowCoord[ i ] = directionalShadowMatrix[ i ] * shadowWorldPosition;
		}
		#pragma unroll_loop_end
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0
		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
			shadowWorldPosition = worldPosition + vec4( shadowWorldNormal * pointLightShadows[ i ].shadowNormalBias, 0 );
			vPointShadowCoord[ i ] = pointShadowMatrix[ i ] * shadowWorldPosition;
		}
		#pragma unroll_loop_end
	#endif
#endif
#if NUM_SPOT_LIGHT_COORDS > 0
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SPOT_LIGHT_COORDS; i ++ ) {
		shadowWorldPosition = worldPosition;
		#if ( defined( USE_SHADOWMAP ) && UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
			shadowWorldPosition.xyz += shadowWorldNormal * spotLightShadows[ i ].shadowNormalBias;
		#endif
		vSpotLightCoord[ i ] = spotLightMatrix[ i ] * shadowWorldPosition;
	}
	#pragma unroll_loop_end
#endif`,Wx=`float getShadowMask() {
	float shadow = 1.0;
	#ifdef USE_SHADOWMAP
	#if NUM_SUN_LIGHT_SHADOWS > 0
	SunLightShadow sunLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SUN_LIGHT_SHADOWS; i ++ ) {
		sunLight = sunLightShadows[ i ];
		shadow *= receiveShadow ? getSunShadow( sunShadowMap[ i ], sunLight, UNROLLED_LOOP_INDEX ) : 1.0;
	}
	#pragma unroll_loop_end
	#endif
	#if NUM_DIR_LIGHT_SHADOWS > 0
	DirectionalLightShadow directionalLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
		directionalLight = directionalLightShadows[ i ];
		shadow *= receiveShadow ? getShadow( directionalShadowMap[ i ], directionalLight.shadowMapSize, directionalLight.shadowIntensity, directionalLight.shadowBias, directionalLight.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
	}
	#pragma unroll_loop_end
	#endif
	#if NUM_SPOT_LIGHT_SHADOWS > 0
	SpotLightShadow spotLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SPOT_LIGHT_SHADOWS; i ++ ) {
		spotLight = spotLightShadows[ i ];
		shadow *= receiveShadow ? getShadow( spotShadowMap[ i ], spotLight.shadowMapSize, spotLight.shadowIntensity, spotLight.shadowBias, spotLight.shadowRadius, vSpotLightCoord[ i ] ) : 1.0;
	}
	#pragma unroll_loop_end
	#endif
	#if NUM_POINT_LIGHT_SHADOWS > 0 && ( defined( SHADOWMAP_TYPE_PCF ) || defined( SHADOWMAP_TYPE_BASIC ) )
	PointLightShadow pointLight;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
		pointLight = pointLightShadows[ i ];
		shadow *= receiveShadow ? getPointShadow( pointShadowMap[ i ], pointLight.shadowMapSize, pointLight.shadowIntensity, pointLight.shadowBias, pointLight.shadowRadius, vPointShadowCoord[ i ], pointLight.shadowCameraNear, pointLight.shadowCameraFar ) : 1.0;
	}
	#pragma unroll_loop_end
	#endif
	#endif
	return shadow;
}`,Xx=`#ifdef USE_SKINNING
	mat4 boneMatX = getBoneMatrix( skinIndex.x );
	mat4 boneMatY = getBoneMatrix( skinIndex.y );
	mat4 boneMatZ = getBoneMatrix( skinIndex.z );
	mat4 boneMatW = getBoneMatrix( skinIndex.w );
#endif`,qx=`#ifdef USE_SKINNING
	uniform mat4 bindMatrix;
	uniform mat4 bindMatrixInverse;
	uniform highp sampler2D boneTexture;
	mat4 getBoneMatrix( const in float i ) {
		int size = textureSize( boneTexture, 0 ).x;
		int j = int( i ) * 4;
		int x = j % size;
		int y = j / size;
		vec4 v1 = texelFetch( boneTexture, ivec2( x, y ), 0 );
		vec4 v2 = texelFetch( boneTexture, ivec2( x + 1, y ), 0 );
		vec4 v3 = texelFetch( boneTexture, ivec2( x + 2, y ), 0 );
		vec4 v4 = texelFetch( boneTexture, ivec2( x + 3, y ), 0 );
		return mat4( v1, v2, v3, v4 );
	}
#endif`,Yx=`#ifdef USE_SKINNING
	vec4 skinVertex = bindMatrix * vec4( transformed, 1.0 );
	vec4 skinned = vec4( 0.0 );
	skinned += boneMatX * skinVertex * skinWeight.x;
	skinned += boneMatY * skinVertex * skinWeight.y;
	skinned += boneMatZ * skinVertex * skinWeight.z;
	skinned += boneMatW * skinVertex * skinWeight.w;
	transformed = ( bindMatrixInverse * skinned ).xyz;
#endif`,Zx=`#ifdef USE_SKINNING
	mat4 skinMatrix = mat4( 0.0 );
	skinMatrix += skinWeight.x * boneMatX;
	skinMatrix += skinWeight.y * boneMatY;
	skinMatrix += skinWeight.z * boneMatZ;
	skinMatrix += skinWeight.w * boneMatW;
	skinMatrix = bindMatrixInverse * skinMatrix * bindMatrix;
	objectNormal = vec4( skinMatrix * vec4( objectNormal, 0.0 ) ).xyz;
	#ifdef USE_TANGENT
		objectTangent = vec4( skinMatrix * vec4( objectTangent, 0.0 ) ).xyz;
	#endif
#endif`,$x=`float specularStrength;
#ifdef USE_SPECULARMAP
	vec4 texelSpecular = texture2D( specularMap, vSpecularMapUv );
	specularStrength = texelSpecular.r;
#else
	specularStrength = 1.0;
#endif`,jx=`#ifdef USE_SPECULARMAP
	uniform sampler2D specularMap;
#endif`,Kx=`#if defined( TONE_MAPPING )
	gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif`,Jx=`#ifndef saturate
#define saturate( a ) clamp( a, 0.0, 1.0 )
#endif
uniform float toneMappingExposure;
vec3 LinearToneMapping( vec3 color ) {
	return saturate( toneMappingExposure * color );
}
vec3 ReinhardToneMapping( vec3 color ) {
	color *= toneMappingExposure;
	return saturate( color / ( vec3( 1.0 ) + color ) );
}
vec3 CineonToneMapping( vec3 color ) {
	color *= toneMappingExposure;
	color = max( vec3( 0.0 ), color - 0.004 );
	return pow( ( color * ( 6.2 * color + 0.5 ) ) / ( color * ( 6.2 * color + 1.7 ) + 0.06 ), vec3( 2.2 ) );
}
vec3 RRTAndODTFit( vec3 v ) {
	vec3 a = v * ( v + 0.0245786 ) - 0.000090537;
	vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
	return a / b;
}
vec3 ACESFilmicToneMapping( vec3 color ) {
	const mat3 ACESInputMat = mat3(
		vec3( 0.59719, 0.07600, 0.02840 ),		vec3( 0.35458, 0.90834, 0.13383 ),
		vec3( 0.04823, 0.01566, 0.83777 )
	);
	const mat3 ACESOutputMat = mat3(
		vec3(  1.60475, -0.10208, -0.00327 ),		vec3( -0.53108,  1.10813, -0.07276 ),
		vec3( -0.07367, -0.00605,  1.07602 )
	);
	color *= toneMappingExposure / 0.6;
	color = ACESInputMat * color;
	color = RRTAndODTFit( color );
	color = ACESOutputMat * color;
	return saturate( color );
}
const mat3 LINEAR_REC2020_TO_LINEAR_SRGB = mat3(
	vec3( 1.6605, - 0.1246, - 0.0182 ),
	vec3( - 0.5876, 1.1329, - 0.1006 ),
	vec3( - 0.0728, - 0.0083, 1.1187 )
);
const mat3 LINEAR_SRGB_TO_LINEAR_REC2020 = mat3(
	vec3( 0.6274, 0.0691, 0.0164 ),
	vec3( 0.3293, 0.9195, 0.0880 ),
	vec3( 0.0433, 0.0113, 0.8956 )
);
vec3 agxDefaultContrastApprox( vec3 x ) {
	vec3 x2 = x * x;
	vec3 x4 = x2 * x2;
	return + 15.5 * x4 * x2
		- 40.14 * x4 * x
		+ 31.96 * x4
		- 6.868 * x2 * x
		+ 0.4298 * x2
		+ 0.1191 * x
		- 0.00232;
}
vec3 AgXToneMapping( vec3 color ) {
	const mat3 AgXInsetMatrix = mat3(
		vec3( 0.856627153315983, 0.137318972929847, 0.11189821299995 ),
		vec3( 0.0951212405381588, 0.761241990602591, 0.0767994186031903 ),
		vec3( 0.0482516061458583, 0.101439036467562, 0.811302368396859 )
	);
	const mat3 AgXOutsetMatrix = mat3(
		vec3( 1.1271005818144368, - 0.1413297634984383, - 0.14132976349843826 ),
		vec3( - 0.11060664309660323, 1.157823702216272, - 0.11060664309660294 ),
		vec3( - 0.016493938717834573, - 0.016493938717834257, 1.2519364065950405 )
	);
	const float AgxMinEv = - 12.47393;	const float AgxMaxEv = 4.026069;
	color *= toneMappingExposure;
	color = LINEAR_SRGB_TO_LINEAR_REC2020 * color;
	color = AgXInsetMatrix * color;
	color = max( color, 1e-10 );	color = log2( color );
	color = ( color - AgxMinEv ) / ( AgxMaxEv - AgxMinEv );
	color = clamp( color, 0.0, 1.0 );
	color = agxDefaultContrastApprox( color );
	color = AgXOutsetMatrix * color;
	color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
	color = LINEAR_REC2020_TO_LINEAR_SRGB * color;
	color = clamp( color, 0.0, 1.0 );
	return color;
}
vec3 NeutralToneMapping( vec3 color ) {
	const float StartCompression = 0.8 - 0.04;
	const float Desaturation = 0.15;
	color *= toneMappingExposure;
	float x = min( color.r, min( color.g, color.b ) );
	float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
	color -= offset;
	float peak = max( color.r, max( color.g, color.b ) );
	if ( peak < StartCompression ) return color;
	float d = 1. - StartCompression;
	float newPeak = 1. - d * d / ( peak + d - StartCompression );
	color *= newPeak / peak;
	float g = 1. - 1. / ( Desaturation * ( peak - newPeak ) + 1. );
	return mix( color, vec3( newPeak ), g );
}
vec3 CustomToneMapping( vec3 color ) { return color; }`,Qx=`#ifdef USE_TRANSMISSION
	material.transmission = transmission;
	material.transmissionAlpha = 1.0;
	material.thickness = thickness;
	material.attenuationDistance = attenuationDistance;
	material.attenuationColor = attenuationColor;
	#ifdef USE_TRANSMISSIONMAP
		material.transmission *= texture2D( transmissionMap, vTransmissionMapUv ).r;
	#endif
	#ifdef USE_THICKNESSMAP
		material.thickness *= texture2D( thicknessMap, vThicknessMapUv ).g;
	#endif
	vec3 pos = vWorldPosition;
	vec3 v = normalize( cameraPosition - pos );
	vec3 n = transformNormalByInverseViewMatrix( normal, viewMatrix );
	vec4 transmitted = getIBLVolumeRefraction(
		n, v, material.roughness, material.diffuseContribution, material.specularColorBlended, material.specularF90,
		pos, modelMatrix, viewMatrix, projectionMatrix, material.dispersion, material.ior, material.thickness,
		material.attenuationColor, material.attenuationDistance );
	material.transmissionAlpha = mix( material.transmissionAlpha, transmitted.a, material.transmission );
	totalDiffuse = mix( totalDiffuse, transmitted.rgb, material.transmission );
#endif`,ey=`#ifdef USE_TRANSMISSION
	uniform float transmission;
	uniform float thickness;
	uniform float attenuationDistance;
	uniform vec3 attenuationColor;
	#ifdef USE_TRANSMISSIONMAP
		uniform sampler2D transmissionMap;
	#endif
	#ifdef USE_THICKNESSMAP
		uniform sampler2D thicknessMap;
	#endif
	uniform vec2 transmissionSamplerSize;
	uniform sampler2D transmissionSamplerMap;
	uniform mat4 modelMatrix;
	uniform mat4 projectionMatrix;
	varying vec3 vWorldPosition;
	float w0( float a ) {
		return ( 1.0 / 6.0 ) * ( a * ( a * ( - a + 3.0 ) - 3.0 ) + 1.0 );
	}
	float w1( float a ) {
		return ( 1.0 / 6.0 ) * ( a *  a * ( 3.0 * a - 6.0 ) + 4.0 );
	}
	float w2( float a ){
		return ( 1.0 / 6.0 ) * ( a * ( a * ( - 3.0 * a + 3.0 ) + 3.0 ) + 1.0 );
	}
	float w3( float a ) {
		return ( 1.0 / 6.0 ) * ( a * a * a );
	}
	float g0( float a ) {
		return w0( a ) + w1( a );
	}
	float g1( float a ) {
		return w2( a ) + w3( a );
	}
	float h0( float a ) {
		return - 1.0 + w1( a ) / ( w0( a ) + w1( a ) );
	}
	float h1( float a ) {
		return 1.0 + w3( a ) / ( w2( a ) + w3( a ) );
	}
	vec4 bicubic( sampler2D tex, vec2 uv, vec4 texelSize, float lod ) {
		uv = uv * texelSize.zw + 0.5;
		vec2 iuv = floor( uv );
		vec2 fuv = fract( uv );
		float g0x = g0( fuv.x );
		float g1x = g1( fuv.x );
		float h0x = h0( fuv.x );
		float h1x = h1( fuv.x );
		float h0y = h0( fuv.y );
		float h1y = h1( fuv.y );
		vec2 p0 = ( vec2( iuv.x + h0x, iuv.y + h0y ) - 0.5 ) * texelSize.xy;
		vec2 p1 = ( vec2( iuv.x + h1x, iuv.y + h0y ) - 0.5 ) * texelSize.xy;
		vec2 p2 = ( vec2( iuv.x + h0x, iuv.y + h1y ) - 0.5 ) * texelSize.xy;
		vec2 p3 = ( vec2( iuv.x + h1x, iuv.y + h1y ) - 0.5 ) * texelSize.xy;
		return g0( fuv.y ) * ( g0x * textureLod( tex, p0, lod ) + g1x * textureLod( tex, p1, lod ) ) +
			g1( fuv.y ) * ( g0x * textureLod( tex, p2, lod ) + g1x * textureLod( tex, p3, lod ) );
	}
	vec4 textureBicubic( sampler2D sampler, vec2 uv, float lod ) {
		vec2 fLodSize = vec2( textureSize( sampler, int( lod ) ) );
		vec2 cLodSize = vec2( textureSize( sampler, int( lod + 1.0 ) ) );
		vec2 fLodSizeInv = 1.0 / fLodSize;
		vec2 cLodSizeInv = 1.0 / cLodSize;
		vec4 fSample = bicubic( sampler, uv, vec4( fLodSizeInv, fLodSize ), floor( lod ) );
		vec4 cSample = bicubic( sampler, uv, vec4( cLodSizeInv, cLodSize ), ceil( lod ) );
		return mix( fSample, cSample, fract( lod ) );
	}
	vec3 getVolumeTransmissionRay( const in vec3 n, const in vec3 v, const in float thickness, const in float ior, const in mat4 modelMatrix ) {
		vec3 refractionVector = refract( - v, normalize( n ), 1.0 / ior );
		vec3 modelScale;
		modelScale.x = length( vec3( modelMatrix[ 0 ].xyz ) );
		modelScale.y = length( vec3( modelMatrix[ 1 ].xyz ) );
		modelScale.z = length( vec3( modelMatrix[ 2 ].xyz ) );
		return normalize( refractionVector ) * thickness * modelScale;
	}
	float applyIorToRoughness( const in float roughness, const in float ior ) {
		return roughness * clamp( ior * 2.0 - 2.0, 0.0, 1.0 );
	}
	vec4 getTransmissionSample( const in vec2 fragCoord, const in float roughness, const in float ior ) {
		float lod = log2( transmissionSamplerSize.x ) * applyIorToRoughness( roughness, ior );
		return textureBicubic( transmissionSamplerMap, fragCoord.xy, lod );
	}
	vec3 volumeAttenuation( const in float transmissionDistance, const in vec3 attenuationColor, const in float attenuationDistance ) {
		if ( isinf( attenuationDistance ) ) {
			return vec3( 1.0 );
		} else {
			vec3 attenuationCoefficient = -log( attenuationColor ) / attenuationDistance;
			vec3 transmittance = exp( - attenuationCoefficient * transmissionDistance );			return transmittance;
		}
	}
	vec4 getIBLVolumeRefraction( const in vec3 n, const in vec3 v, const in float roughness, const in vec3 diffuseColor,
		const in vec3 specularColor, const in float specularF90, const in vec3 position, const in mat4 modelMatrix,
		const in mat4 viewMatrix, const in mat4 projMatrix, const in float dispersion, const in float ior, const in float thickness,
		const in vec3 attenuationColor, const in float attenuationDistance ) {
		vec4 transmittedLight;
		vec3 transmittance;
		#ifdef USE_DISPERSION
			float halfSpread = ( ior - 1.0 ) * 0.025 * dispersion;
			vec3 iors = vec3( ior - halfSpread, ior, ior + halfSpread );
			for ( int i = 0; i < 3; i ++ ) {
				vec3 transmissionRay = getVolumeTransmissionRay( n, v, thickness, iors[ i ], modelMatrix );
				vec3 refractedRayExit = position + transmissionRay;
				vec4 ndcPos = projMatrix * viewMatrix * vec4( refractedRayExit, 1.0 );
				vec2 refractionCoords = ndcPos.xy / ndcPos.w;
				refractionCoords += 1.0;
				refractionCoords /= 2.0;
				vec4 transmissionSample = getTransmissionSample( refractionCoords, roughness, iors[ i ] );
				transmittedLight[ i ] = transmissionSample[ i ];
				transmittedLight.a += transmissionSample.a;
				transmittance[ i ] = diffuseColor[ i ] * volumeAttenuation( length( transmissionRay ), attenuationColor, attenuationDistance )[ i ];
			}
			transmittedLight.a /= 3.0;
		#else
			vec3 transmissionRay = getVolumeTransmissionRay( n, v, thickness, ior, modelMatrix );
			vec3 refractedRayExit = position + transmissionRay;
			vec4 ndcPos = projMatrix * viewMatrix * vec4( refractedRayExit, 1.0 );
			vec2 refractionCoords = ndcPos.xy / ndcPos.w;
			refractionCoords += 1.0;
			refractionCoords /= 2.0;
			transmittedLight = getTransmissionSample( refractionCoords, roughness, ior );
			transmittance = diffuseColor * volumeAttenuation( length( transmissionRay ), attenuationColor, attenuationDistance );
		#endif
		vec3 attenuatedColor = transmittance * transmittedLight.rgb;
		vec3 F = EnvironmentBRDF( n, v, specularColor, specularF90, roughness );
		float transmittanceFactor = ( transmittance.r + transmittance.g + transmittance.b ) / 3.0;
		return vec4( ( 1.0 - F ) * attenuatedColor, 1.0 - ( 1.0 - transmittedLight.a ) * transmittanceFactor );
	}
#endif`,ty=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
	varying vec2 vUv;
#endif
#ifdef USE_MAP
	varying vec2 vMapUv;
#endif
#ifdef USE_ALPHAMAP
	varying vec2 vAlphaMapUv;
#endif
#ifdef USE_LIGHTMAP
	varying vec2 vLightMapUv;
#endif
#ifdef USE_AOMAP
	varying vec2 vAoMapUv;
#endif
#ifdef USE_BUMPMAP
	varying vec2 vBumpMapUv;
#endif
#ifdef USE_NORMALMAP
	varying vec2 vNormalMapUv;
#endif
#ifdef USE_EMISSIVEMAP
	varying vec2 vEmissiveMapUv;
#endif
#ifdef USE_METALNESSMAP
	varying vec2 vMetalnessMapUv;
#endif
#ifdef USE_ROUGHNESSMAP
	varying vec2 vRoughnessMapUv;
#endif
#ifdef USE_DIFFUSE_ROUGHNESSMAP
	varying vec2 vDiffuseRoughnessMapUv;
#endif
#ifdef USE_ANISOTROPYMAP
	varying vec2 vAnisotropyMapUv;
#endif
#ifdef USE_CLEARCOATMAP
	varying vec2 vClearcoatMapUv;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	varying vec2 vClearcoatNormalMapUv;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	varying vec2 vClearcoatRoughnessMapUv;
#endif
#ifdef USE_IRIDESCENCEMAP
	varying vec2 vIridescenceMapUv;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	varying vec2 vIridescenceThicknessMapUv;
#endif
#ifdef USE_SHEEN_COLORMAP
	varying vec2 vSheenColorMapUv;
#endif
#ifdef USE_SHEEN_ROUGHNESSMAP
	varying vec2 vSheenRoughnessMapUv;
#endif
#ifdef USE_SPECULARMAP
	varying vec2 vSpecularMapUv;
#endif
#ifdef USE_SPECULAR_COLORMAP
	varying vec2 vSpecularColorMapUv;
#endif
#ifdef USE_SPECULAR_INTENSITYMAP
	varying vec2 vSpecularIntensityMapUv;
#endif
#ifdef USE_TRANSMISSIONMAP
	uniform mat3 transmissionMapTransform;
	varying vec2 vTransmissionMapUv;
#endif
#ifdef USE_THICKNESSMAP
	uniform mat3 thicknessMapTransform;
	varying vec2 vThicknessMapUv;
#endif`,ny=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
	varying vec2 vUv;
#endif
#ifdef USE_MAP
	uniform mat3 mapTransform;
	varying vec2 vMapUv;
#endif
#ifdef USE_ALPHAMAP
	uniform mat3 alphaMapTransform;
	varying vec2 vAlphaMapUv;
#endif
#ifdef USE_LIGHTMAP
	uniform mat3 lightMapTransform;
	varying vec2 vLightMapUv;
#endif
#ifdef USE_AOMAP
	uniform mat3 aoMapTransform;
	varying vec2 vAoMapUv;
#endif
#ifdef USE_BUMPMAP
	uniform mat3 bumpMapTransform;
	varying vec2 vBumpMapUv;
#endif
#ifdef USE_NORMALMAP
	uniform mat3 normalMapTransform;
	varying vec2 vNormalMapUv;
#endif
#ifdef USE_DISPLACEMENTMAP
	uniform mat3 displacementMapTransform;
	varying vec2 vDisplacementMapUv;
#endif
#ifdef USE_EMISSIVEMAP
	uniform mat3 emissiveMapTransform;
	varying vec2 vEmissiveMapUv;
#endif
#ifdef USE_METALNESSMAP
	uniform mat3 metalnessMapTransform;
	varying vec2 vMetalnessMapUv;
#endif
#ifdef USE_ROUGHNESSMAP
	uniform mat3 roughnessMapTransform;
	varying vec2 vRoughnessMapUv;
#endif
#ifdef USE_DIFFUSE_ROUGHNESSMAP
	uniform mat3 diffuseRoughnessMapTransform;
	varying vec2 vDiffuseRoughnessMapUv;
#endif
#ifdef USE_ANISOTROPYMAP
	uniform mat3 anisotropyMapTransform;
	varying vec2 vAnisotropyMapUv;
#endif
#ifdef USE_CLEARCOATMAP
	uniform mat3 clearcoatMapTransform;
	varying vec2 vClearcoatMapUv;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	uniform mat3 clearcoatNormalMapTransform;
	varying vec2 vClearcoatNormalMapUv;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	uniform mat3 clearcoatRoughnessMapTransform;
	varying vec2 vClearcoatRoughnessMapUv;
#endif
#ifdef USE_SHEEN_COLORMAP
	uniform mat3 sheenColorMapTransform;
	varying vec2 vSheenColorMapUv;
#endif
#ifdef USE_SHEEN_ROUGHNESSMAP
	uniform mat3 sheenRoughnessMapTransform;
	varying vec2 vSheenRoughnessMapUv;
#endif
#ifdef USE_IRIDESCENCEMAP
	uniform mat3 iridescenceMapTransform;
	varying vec2 vIridescenceMapUv;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	uniform mat3 iridescenceThicknessMapTransform;
	varying vec2 vIridescenceThicknessMapUv;
#endif
#ifdef USE_SPECULARMAP
	uniform mat3 specularMapTransform;
	varying vec2 vSpecularMapUv;
#endif
#ifdef USE_SPECULAR_COLORMAP
	uniform mat3 specularColorMapTransform;
	varying vec2 vSpecularColorMapUv;
#endif
#ifdef USE_SPECULAR_INTENSITYMAP
	uniform mat3 specularIntensityMapTransform;
	varying vec2 vSpecularIntensityMapUv;
#endif
#ifdef USE_TRANSMISSIONMAP
	uniform mat3 transmissionMapTransform;
	varying vec2 vTransmissionMapUv;
#endif
#ifdef USE_THICKNESSMAP
	uniform mat3 thicknessMapTransform;
	varying vec2 vThicknessMapUv;
#endif`,iy=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
	vUv = vec3( uv, 1 ).xy;
#endif
#ifdef USE_MAP
	vMapUv = ( mapTransform * vec3( MAP_UV, 1 ) ).xy;
#endif
#ifdef USE_ALPHAMAP
	vAlphaMapUv = ( alphaMapTransform * vec3( ALPHAMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_LIGHTMAP
	vLightMapUv = ( lightMapTransform * vec3( LIGHTMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_AOMAP
	vAoMapUv = ( aoMapTransform * vec3( AOMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_BUMPMAP
	vBumpMapUv = ( bumpMapTransform * vec3( BUMPMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_NORMALMAP
	vNormalMapUv = ( normalMapTransform * vec3( NORMALMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_DISPLACEMENTMAP
	vDisplacementMapUv = ( displacementMapTransform * vec3( DISPLACEMENTMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_EMISSIVEMAP
	vEmissiveMapUv = ( emissiveMapTransform * vec3( EMISSIVEMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_METALNESSMAP
	vMetalnessMapUv = ( metalnessMapTransform * vec3( METALNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_ROUGHNESSMAP
	vRoughnessMapUv = ( roughnessMapTransform * vec3( ROUGHNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_DIFFUSE_ROUGHNESSMAP
	vDiffuseRoughnessMapUv = ( diffuseRoughnessMapTransform * vec3( DIFFUSE_ROUGHNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_ANISOTROPYMAP
	vAnisotropyMapUv = ( anisotropyMapTransform * vec3( ANISOTROPYMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_CLEARCOATMAP
	vClearcoatMapUv = ( clearcoatMapTransform * vec3( CLEARCOATMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	vClearcoatNormalMapUv = ( clearcoatNormalMapTransform * vec3( CLEARCOAT_NORMALMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	vClearcoatRoughnessMapUv = ( clearcoatRoughnessMapTransform * vec3( CLEARCOAT_ROUGHNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_IRIDESCENCEMAP
	vIridescenceMapUv = ( iridescenceMapTransform * vec3( IRIDESCENCEMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	vIridescenceThicknessMapUv = ( iridescenceThicknessMapTransform * vec3( IRIDESCENCE_THICKNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SHEEN_COLORMAP
	vSheenColorMapUv = ( sheenColorMapTransform * vec3( SHEEN_COLORMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SHEEN_ROUGHNESSMAP
	vSheenRoughnessMapUv = ( sheenRoughnessMapTransform * vec3( SHEEN_ROUGHNESSMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SPECULARMAP
	vSpecularMapUv = ( specularMapTransform * vec3( SPECULARMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SPECULAR_COLORMAP
	vSpecularColorMapUv = ( specularColorMapTransform * vec3( SPECULAR_COLORMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_SPECULAR_INTENSITYMAP
	vSpecularIntensityMapUv = ( specularIntensityMapTransform * vec3( SPECULAR_INTENSITYMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_TRANSMISSIONMAP
	vTransmissionMapUv = ( transmissionMapTransform * vec3( TRANSMISSIONMAP_UV, 1 ) ).xy;
#endif
#ifdef USE_THICKNESSMAP
	vThicknessMapUv = ( thicknessMapTransform * vec3( THICKNESSMAP_UV, 1 ) ).xy;
#endif`;var sy=`#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
	vec4 worldPosition = vec4( transformed, 1.0 );
	#ifdef USE_BATCHING
		worldPosition = batchingMatrix * worldPosition;
	#endif
	#ifdef USE_INSTANCING
		worldPosition = instanceMatrix * worldPosition;
	#endif
	worldPosition = modelMatrix * worldPosition;
#endif`,ry=`varying vec2 vUv;
uniform mat3 uvTransform;
void main() {
	vUv = ( uvTransform * vec3( uv, 1 ) ).xy;
	gl_Position = vec4( position.xy, 1.0, 1.0 );
}`,oy=`uniform sampler2D t2D;
uniform float backgroundIntensity;
varying vec2 vUv;
void main() {
	vec4 texColor = texture2D( t2D, vUv );
	#ifdef DECODE_VIDEO_TEXTURE
		texColor = vec4( mix( pow( texColor.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), texColor.rgb * 0.0773993808, vec3( lessThanEqual( texColor.rgb, vec3( 0.04045 ) ) ) ), texColor.w );
	#endif
	texColor.rgb *= backgroundIntensity;
	gl_FragColor = texColor;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,ay=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,ly=`uniform float backgroundBlurriness;
uniform float backgroundIntensity;
uniform mat3 backgroundRotation;
varying vec3 vWorldDirection;
#include <envmap_common_pars_fragment>
void main() {
	#ifdef ENVMAP_TYPE_PMREM
		vec4 texColor = textureLod( envMap, backgroundRotation * vWorldDirection, roughnessToMip( backgroundBlurriness ) );
	#else
		vec4 texColor = textureCube( envMap, backgroundRotation * vWorldDirection );
	#endif
	texColor.rgb *= backgroundIntensity;
	gl_FragColor = texColor;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,cy=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,uy=`uniform samplerCube tCube;
uniform float tFlip;
uniform float opacity;
varying vec3 vWorldDirection;
void main() {
	vec4 texColor = textureCube( tCube, vec3( tFlip * vWorldDirection.x, vWorldDirection.yz ) );
	gl_FragColor = texColor;
	gl_FragColor.a *= opacity;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,hy=`#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
varying vec2 vHighPrecisionZW;
void main() {
	#include <uv_vertex>
	#include <batching_vertex>
	#include <skinbase_vertex>
	#include <morphinstance_vertex>
	#ifdef USE_DISPLACEMENTMAP
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
		#include <skinnormal_vertex>
	#endif
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vHighPrecisionZW = gl_Position.zw;
}`,dy=`#if DEPTH_PACKING == 3200
	uniform float opacity;
#endif
#include <common>
#include <packing>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
varying vec2 vHighPrecisionZW;
void main() {
	vec4 diffuseColor = vec4( 1.0 );
	#include <clipping_planes_fragment>
	#if DEPTH_PACKING == 3200
		diffuseColor.a = opacity;
	#endif
	#include <map_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <logdepthbuf_fragment>
	#ifdef USE_REVERSED_DEPTH_BUFFER
		float fragCoordZ = vHighPrecisionZW[ 0 ] / vHighPrecisionZW[ 1 ];
	#else
		float fragCoordZ = 0.5 * vHighPrecisionZW[ 0 ] / vHighPrecisionZW[ 1 ] + 0.5;
	#endif
	#if DEPTH_PACKING == 3200
		gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );
	#elif DEPTH_PACKING == 3201
		gl_FragColor = packDepthToRGBA( fragCoordZ );
	#elif DEPTH_PACKING == 3202
		gl_FragColor = vec4( packDepthToRGB( fragCoordZ ), 1.0 );
	#elif DEPTH_PACKING == 3203
		gl_FragColor = vec4( packDepthToRG( fragCoordZ ), 0.0, 1.0 );
	#endif
}`,fy=`#define DISTANCE
varying vec3 vWorldPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <batching_vertex>
	#include <skinbase_vertex>
	#include <morphinstance_vertex>
	#ifdef USE_DISPLACEMENTMAP
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
		#include <skinnormal_vertex>
	#endif
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <worldpos_vertex>
	#include <clipping_planes_vertex>
	vWorldPosition = worldPosition.xyz;
}`,py=`#define DISTANCE
uniform vec3 referencePosition;
uniform float nearDistance;
uniform float farDistance;
varying vec3 vWorldPosition;
#include <common>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( 1.0 );
	#include <clipping_planes_fragment>
	#include <map_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	float dist = length( vWorldPosition - referencePosition );
	dist = ( dist - nearDistance ) / ( farDistance - nearDistance );
	dist = saturate( dist );
	gl_FragColor = vec4( dist, 0.0, 0.0, 1.0 );
}`,my=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
}`,gy=`uniform sampler2D tEquirect;
varying vec3 vWorldDirection;
#include <common>
void main() {
	vec3 direction = normalize( vWorldDirection );
	vec2 sampleUV = equirectUv( direction );
	gl_FragColor = texture2D( tEquirect, sampleUV );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,_y=`uniform float scale;
attribute float lineDistance;
varying float vLineDistance;
#include <common>
#include <uv_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	vLineDistance = scale * lineDistance;
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <fog_vertex>
}`,xy=`uniform vec3 diffuse;
uniform float opacity;
uniform float dashSize;
uniform float totalSize;
varying float vLineDistance;
#include <common>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	if ( mod( vLineDistance, totalSize ) > dashSize ) {
		discard;
	}
	vec3 outgoingLight = vec3( 0.0 );
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	outgoingLight = diffuseColor.rgb;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
}`,yy=`#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <envmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#if defined ( USE_ENVMAP ) || defined ( USE_SKINNING )
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
		#include <skinbase_vertex>
		#include <skinnormal_vertex>
		#include <defaultnormal_vertex>
	#endif
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <worldpos_vertex>
	#include <envmap_vertex>
	#include <fog_vertex>
}`,vy=`uniform vec3 diffuse;
uniform float opacity;
#ifndef FLAT_SHADED
	varying vec3 vNormal;
#endif
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_pars_fragment>
#include <fog_pars_fragment>
#include <specularmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <specularmap_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	#ifdef USE_LIGHTMAP
		vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );
		reflectedLight.indirectDiffuse += lightMapTexel.rgb * lightMapIntensity * RECIPROCAL_PI;
	#else
		reflectedLight.indirectDiffuse += vec3( 1.0 );
	#endif
	#include <aomap_fragment>
	reflectedLight.indirectDiffuse *= diffuseColor.rgb;
	vec3 outgoingLight = reflectedLight.indirectDiffuse;
	#include <envmap_fragment>
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,My=`#define LAMBERT
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <envmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vViewPosition = - mvPosition.xyz;
	#include <worldpos_vertex>
	#include <envmap_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
}`,Sy=`#define LAMBERT
uniform vec3 diffuse;
uniform vec3 emissive;
uniform float opacity;
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_pars_fragment>
#include <envmap_physical_pars_fragment>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <normal_pars_fragment>
#include <lights_lambert_pars_fragment>
#include <shadowmap_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <specularmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	vec3 totalEmissiveRadiance = emissive;
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <specularmap_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	#include <emissivemap_fragment>
	#include <lights_lambert_fragment>
	#include <lights_fragment_begin>
	#include <lights_fragment_maps>
	#include <lights_fragment_end>
	#include <aomap_fragment>
	vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
	#include <envmap_fragment>
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,Ey=`#define MATCAP
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <color_pars_vertex>
#include <displacementmap_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <fog_vertex>
	vViewPosition = - mvPosition.xyz;
}`,by=`#define MATCAP
uniform vec3 diffuse;
uniform float opacity;
uniform sampler2D matcap;
varying vec3 vViewPosition;
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <fog_pars_fragment>
#include <normal_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	vec3 viewDir = normalize( vViewPosition );
	vec3 x = normalize( vec3( viewDir.z, 0.0, - viewDir.x ) );
	vec3 y = cross( viewDir, x );
	vec2 uv = vec2( dot( x, normal ), dot( y, normal ) ) * 0.495 + 0.5;
	#ifdef USE_MATCAP
		vec4 matcapColor = texture2D( matcap, uv );
	#else
		vec4 matcapColor = vec4( vec3( mix( 0.2, 0.8, uv.y ) ), 1.0 );
	#endif
	vec3 outgoingLight = diffuseColor.rgb * matcapColor.rgb;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,Ty=`#define NORMAL
#if defined( FLAT_SHADED ) || defined( USE_BUMPMAP ) || defined( USE_NORMALMAP_TANGENTSPACE )
	varying vec3 vViewPosition;
#endif
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphinstance_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
#if defined( FLAT_SHADED ) || defined( USE_BUMPMAP ) || defined( USE_NORMALMAP_TANGENTSPACE )
	vViewPosition = - mvPosition.xyz;
#endif
}`,wy=`#define NORMAL
uniform float opacity;
#if defined( FLAT_SHADED ) || defined( USE_BUMPMAP ) || defined( USE_NORMALMAP_TANGENTSPACE )
	varying vec3 vViewPosition;
#endif
#include <uv_pars_fragment>
#include <normal_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( 0.0, 0.0, 0.0, opacity );
	#include <clipping_planes_fragment>
	#include <logdepthbuf_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	gl_FragColor = vec4( normalize( normal ) * 0.5 + 0.5, diffuseColor.a );
	#ifdef OPAQUE
		gl_FragColor.a = 1.0;
	#endif
}`,Ay=`#define PHONG
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <envmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphinstance_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vViewPosition = - mvPosition.xyz;
	#include <worldpos_vertex>
	#include <envmap_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
}`,Ry=`#define PHONG
uniform vec3 diffuse;
uniform vec3 emissive;
uniform vec3 specular;
uniform float shininess;
uniform float opacity;
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_pars_fragment>
#include <envmap_physical_pars_fragment>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <normal_pars_fragment>
#include <lights_phong_pars_fragment>
#include <shadowmap_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <specularmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	vec3 totalEmissiveRadiance = emissive;
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <specularmap_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	#include <emissivemap_fragment>
	#include <lights_phong_fragment>
	#include <lights_fragment_begin>
	#include <lights_fragment_maps>
	#include <lights_fragment_end>
	#include <aomap_fragment>
	vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular + reflectedLight.indirectSpecular + totalEmissiveRadiance;
	#include <envmap_fragment>
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,Cy=`#define STANDARD
varying vec3 vViewPosition;
#ifdef USE_TRANSMISSION
	varying vec3 vWorldPosition;
#endif
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vViewPosition = - mvPosition.xyz;
	#include <worldpos_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
#ifdef USE_TRANSMISSION
	vWorldPosition = worldPosition.xyz;
#endif
}`,Py=`#define STANDARD
#ifdef PHYSICAL
	#define IOR
	#define USE_SPECULAR
#endif
uniform vec3 diffuse;
uniform vec3 emissive;
uniform float roughness;
uniform float metalness;
uniform float opacity;
#ifdef IOR
	uniform float ior;
#endif
#ifdef USE_SPECULAR
	uniform float specularIntensity;
	uniform vec3 specularColor;
	#ifdef USE_SPECULAR_COLORMAP
		uniform sampler2D specularColorMap;
	#endif
	#ifdef USE_SPECULAR_INTENSITYMAP
		uniform sampler2D specularIntensityMap;
	#endif
#endif
#ifdef USE_CLEARCOAT
	uniform float clearcoat;
	uniform float clearcoatRoughness;
#endif
#ifdef USE_DIFFUSE_ROUGHNESS
	uniform float diffuseRoughness;
	#ifdef USE_DIFFUSE_ROUGHNESSMAP
		uniform sampler2D diffuseRoughnessMap;
	#endif
#endif
#ifdef USE_DISPERSION
	uniform float dispersion;
#endif
#ifdef USE_RETROREFLECTION
	uniform float retroreflectivity;
#endif
#ifdef USE_IRIDESCENCE
	uniform float iridescence;
	uniform float iridescenceIOR;
	uniform float iridescenceThicknessMinimum;
	uniform float iridescenceThicknessMaximum;
#endif
#ifdef USE_SHEEN
	uniform vec3 sheenColor;
	uniform float sheenRoughness;
	#ifdef USE_SHEEN_COLORMAP
		uniform sampler2D sheenColorMap;
	#endif
	#ifdef USE_SHEEN_ROUGHNESSMAP
		uniform sampler2D sheenRoughnessMap;
	#endif
#endif
#ifdef USE_ANISOTROPY
	uniform vec2 anisotropyVector;
	#ifdef USE_ANISOTROPYMAP
		uniform sampler2D anisotropyMap;
	#endif
#endif
varying vec3 vViewPosition;
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>
#include <iridescence_fragment>
#include <envmap_common_pars_fragment>
#include <envmap_physical_pars_fragment>
#include <fog_pars_fragment>
#include <lights_pars_begin>
#include <normal_pars_fragment>
#include <lights_physical_pars_fragment>
#include <transmission_pars_fragment>
#include <shadowmap_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <clearcoat_pars_fragment>
#include <iridescence_pars_fragment>
#include <roughnessmap_pars_fragment>
#include <metalnessmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	vec3 totalEmissiveRadiance = emissive;
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <roughnessmap_fragment>
	#include <metalnessmap_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	#include <clearcoat_normal_fragment_begin>
	#include <clearcoat_normal_fragment_maps>
	#include <emissivemap_fragment>
	#include <lights_physical_fragment>
	#include <lights_fragment_begin>
	#include <lights_fragment_maps>
	#include <lights_fragment_end>
	#include <aomap_fragment>
	vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
	vec3 totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
	#include <transmission_fragment>
	vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
	#ifdef USE_SHEEN
 
		outgoingLight = outgoingLight + sheenSpecularDirect + sheenSpecularIndirect;
 
 	#endif
	#ifdef USE_CLEARCOAT
		float dotNVcc = saturate( dot( geometryClearcoatNormal, geometryViewDir ) );
		vec3 Fcc = F_Schlick( material.clearcoatF0, material.clearcoatF90, dotNVcc );
		outgoingLight = outgoingLight * ( 1.0 - material.clearcoat * Fcc ) + ( clearcoatSpecularDirect + clearcoatSpecularIndirect ) * material.clearcoat;
	#endif
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,Iy=`#define TOON
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <displacementmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <normal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <displacementmap_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	vViewPosition = - mvPosition.xyz;
	#include <worldpos_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
}`,Ly=`#define TOON
uniform vec3 diffuse;
uniform vec3 emissive;
uniform float opacity;
#include <common>
#include <dithering_pars_fragment>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <aomap_pars_fragment>
#include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>
#include <gradientmap_pars_fragment>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <normal_pars_fragment>
#include <lights_toon_pars_fragment>
#include <shadowmap_pars_fragment>
#include <bumpmap_pars_fragment>
#include <normalmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
	vec3 totalEmissiveRadiance = emissive;
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <color_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	#include <normal_fragment_begin>
	#include <normal_fragment_maps>
	#include <emissivemap_fragment>
	#include <lights_toon_fragment>
	#include <lights_fragment_begin>
	#include <lights_fragment_maps>
	#include <lights_fragment_end>
	#include <aomap_fragment>
	vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
	#include <dithering_fragment>
}`,Ny=`uniform float size;
uniform float scale;
#include <common>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
#ifdef USE_POINTS_UV
	varying vec2 vUv;
	uniform mat3 uvTransform;
#endif
void main() {
	#ifdef USE_POINTS_UV
		vUv = ( uvTransform * vec3( uv, 1 ) ).xy;
	#endif
	#include <color_vertex>
	#include <morphinstance_vertex>
	#include <morphcolor_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <project_vertex>
	gl_PointSize = size;
	#ifdef USE_SIZEATTENUATION
		bool isPerspective = isPerspectiveMatrix( projectionMatrix );
		if ( isPerspective ) gl_PointSize *= ( scale / - mvPosition.z );
	#endif
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <worldpos_vertex>
	#include <fog_vertex>
}`,Uy=`uniform vec3 diffuse;
uniform float opacity;
#include <common>
#include <color_pars_fragment>
#include <map_particle_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	vec3 outgoingLight = vec3( 0.0 );
	#include <logdepthbuf_fragment>
	#include <map_particle_fragment>
	#include <color_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	outgoingLight = diffuseColor.rgb;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
}`,Dy=`#include <common>
#include <batching_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <shadowmap_pars_vertex>
void main() {
	#include <batching_vertex>
	#include <beginnormal_vertex>
	#include <morphinstance_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>
	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>
	#include <worldpos_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>
}`,Oy=`uniform vec3 color;
uniform float opacity;
#include <common>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <logdepthbuf_pars_fragment>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
void main() {
	#include <logdepthbuf_fragment>
	gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
	#include <premultiplied_alpha_fragment>
}`,Fy=`uniform float rotation;
uniform vec2 center;
#include <common>
#include <uv_pars_vertex>
#include <fog_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
void main() {
	#include <uv_vertex>
	vec4 mvPosition = modelViewMatrix[ 3 ];
	vec2 scale = vec2( length( modelMatrix[ 0 ].xyz ), length( modelMatrix[ 1 ].xyz ) );
	#ifndef USE_SIZEATTENUATION
		bool isPerspective = isPerspectiveMatrix( projectionMatrix );
		if ( isPerspective ) scale *= - mvPosition.z;
	#endif
	vec2 alignedPosition = ( position.xy - ( center - vec2( 0.5 ) ) ) * scale;
	vec2 rotatedPosition;
	rotatedPosition.x = cos( rotation ) * alignedPosition.x - sin( rotation ) * alignedPosition.y;
	rotatedPosition.y = sin( rotation ) * alignedPosition.x + cos( rotation ) * alignedPosition.y;
	mvPosition.xy += rotatedPosition;
	gl_Position = projectionMatrix * mvPosition;
	#include <logdepthbuf_vertex>
	#include <clipping_planes_vertex>
	#include <fog_vertex>
}`,By=`uniform vec3 diffuse;
uniform float opacity;
#include <common>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <alphamap_pars_fragment>
#include <alphatest_pars_fragment>
#include <alphahash_pars_fragment>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
void main() {
	vec4 diffuseColor = vec4( diffuse, opacity );
	#include <clipping_planes_fragment>
	vec3 outgoingLight = vec3( 0.0 );
	#include <logdepthbuf_fragment>
	#include <map_fragment>
	#include <alphamap_fragment>
	#include <alphatest_fragment>
	#include <alphahash_fragment>
	outgoingLight = diffuseColor.rgb;
	#include <opaque_fragment>
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
}`,nt={alphahash_fragment:o_,alphahash_pars_fragment:a_,alphamap_fragment:l_,alphamap_pars_fragment:c_,alphatest_fragment:u_,alphatest_pars_fragment:h_,aomap_fragment:d_,aomap_pars_fragment:f_,batching_pars_vertex:p_,batching_vertex:m_,begin_vertex:g_,beginnormal_vertex:__,bsdfs:x_,iridescence_fragment:y_,bumpmap_pars_fragment:v_,clipping_planes_fragment:M_,clipping_planes_pars_fragment:S_,clipping_planes_pars_vertex:E_,clipping_planes_vertex:b_,color_fragment:T_,color_pars_fragment:w_,color_pars_vertex:A_,color_vertex:R_,common:C_,defaultnormal_vertex:P_,displacementmap_pars_vertex:I_,displacementmap_vertex:L_,emissivemap_fragment:N_,emissivemap_pars_fragment:U_,colorspace_fragment:D_,colorspace_pars_fragment:O_,envmap_fragment:F_,envmap_common_pars_fragment:B_,envmap_pars_fragment:k_,envmap_pars_vertex:H_,envmap_physical_pars_fragment:K_,envmap_vertex:z_,fog_vertex:V_,fog_pars_vertex:G_,fog_fragment:W_,fog_pars_fragment:X_,gradientmap_pars_fragment:q_,lightmap_pars_fragment:Y_,lights_lambert_fragment:Z_,lights_lambert_pars_fragment:$_,lights_pars_begin:j_,lights_toon_fragment:J_,lights_toon_pars_fragment:Q_,lights_phong_fragment:ex,lights_phong_pars_fragment:tx,lights_physical_fragment:nx,lights_physical_pars_fragment:ix,lights_fragment_begin:sx,lights_fragment_maps:rx,lights_fragment_end:ox,lightprobes_pars_fragment:ax,logdepthbuf_fragment:lx,logdepthbuf_pars_fragment:cx,logdepthbuf_pars_vertex:ux,logdepthbuf_vertex:hx,map_fragment:dx,map_pars_fragment:fx,map_particle_fragment:px,map_particle_pars_fragment:mx,metalnessmap_fragment:gx,metalnessmap_pars_fragment:_x,morphinstance_vertex:xx,morphcolor_vertex:yx,morphnormal_vertex:vx,morphtarget_pars_vertex:Mx,morphtarget_vertex:Sx,normal_fragment_begin:Ex,normal_fragment_maps:bx,normal_pars_fragment:Tx,normal_pars_vertex:wx,normal_vertex:Ax,normalmap_pars_fragment:Rx,clearcoat_normal_fragment_begin:Cx,clearcoat_normal_fragment_maps:Px,clearcoat_pars_fragment:Ix,iridescence_pars_fragment:Lx,opaque_fragment:Nx,packing:Ux,premultiplied_alpha_fragment:Dx,project_vertex:Ox,dithering_fragment:Fx,dithering_pars_fragment:Bx,roughnessmap_fragment:kx,roughnessmap_pars_fragment:Hx,shadowmap_pars_fragment:zx,shadowmap_pars_vertex:Vx,shadowmap_vertex:Gx,shadowmask_pars_fragment:Wx,skinbase_vertex:Xx,skinning_pars_vertex:qx,skinning_vertex:Yx,skinnormal_vertex:Zx,specularmap_fragment:$x,specularmap_pars_fragment:jx,tonemapping_fragment:Kx,tonemapping_pars_fragment:Jx,transmission_fragment:Qx,transmission_pars_fragment:ey,uv_pars_fragment:ty,uv_pars_vertex:ny,uv_vertex:iy,worldpos_vertex:sy,background_vert:ry,background_frag:oy,backgroundCube_vert:ay,backgroundCube_frag:ly,cube_vert:cy,cube_frag:uy,depth_vert:hy,depth_frag:dy,distance_vert:fy,distance_frag:py,equirect_vert:my,equirect_frag:gy,linedashed_vert:_y,linedashed_frag:xy,meshbasic_vert:yy,meshbasic_frag:vy,meshlambert_vert:My,meshlambert_frag:Sy,meshmatcap_vert:Ey,meshmatcap_frag:by,meshnormal_vert:Ty,meshnormal_frag:wy,meshphong_vert:Ay,meshphong_frag:Ry,meshphysical_vert:Cy,meshphysical_frag:Py,meshtoon_vert:Iy,meshtoon_frag:Ly,points_vert:Ny,points_frag:Uy,shadow_vert:Dy,shadow_frag:Oy,sprite_vert:Fy,sprite_frag:By},ve={common:{diffuse:{value:new Se(16777215)},opacity:{value:1},map:{value:null},mapTransform:{value:new He},alphaMap:{value:null},alphaMapTransform:{value:new He},alphaTest:{value:0}},specularmap:{specularMap:{value:null},specularMapTransform:{value:new He}},envmap:{envMap:{value:null},envMapRotation:{value:new He},reflectivity:{value:1},ior:{value:1.5},refractionRatio:{value:0.98},dfgLUT:{value:null}},aomap:{aoMap:{value:null},aoMapIntensity:{value:1},aoMapTransform:{value:new He}},lightmap:{lightMap:{value:null},lightMapIntensity:{value:1},lightMapTransform:{value:new He}},bumpmap:{bumpMap:{value:null},bumpMapTransform:{value:new He},bumpScale:{value:1}},normalmap:{normalMap:{value:null},normalMapTransform:{value:new He},normalScale:{value:new De(1,1)}},displacementmap:{displacementMap:{value:null},displacementMapTransform:{value:new He},displacementScale:{value:1},displacementBias:{value:0}},emissivemap:{emissiveMap:{value:null},emissiveMapTransform:{value:new He}},metalnessmap:{metalnessMap:{value:null},metalnessMapTransform:{value:new He}},roughnessmap:{roughnessMap:{value:null},roughnessMapTransform:{value:new He}},gradientmap:{gradientMap:{value:null}},fog:{fogDensity:{value:0.00025},fogNear:{value:1},fogFar:{value:2000},fogColor:{value:new Se(16777215)}},lights:{ambientLightColor:{value:[]},lightProbe:{value:[]},sunLights:{value:[],properties:{direction:{},color:{}}},sunLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},sunShadowMatrix:{value:[]},sunShadowCascade:{value:[]},directionalLights:{value:[],properties:{direction:{},color:{}}},directionalLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},directionalShadowMatrix:{value:[]},spotLights:{value:[],properties:{color:{},position:{},direction:{},distance:{},coneCos:{},penumbraCos:{},decay:{}}},spotLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},spotLightMap:{value:[]},spotLightMatrix:{value:[]},pointLights:{value:[],properties:{color:{},position:{},decay:{},distance:{}}},pointLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{},shadowCameraNear:{},shadowCameraFar:{}}},pointShadowMatrix:{value:[]},hemisphereLights:{value:[],properties:{direction:{},skyColor:{},groundColor:{}}},rectAreaLights:{value:[],properties:{color:{},position:{},width:{},height:{}}},ltc_1:{value:null},ltc_2:{value:null},probesSH:{value:[]},probesMin:{value:[]},probesMax:{value:[]},probesResolution:{value:[]}},points:{diffuse:{value:new Se(16777215)},opacity:{value:1},size:{value:1},scale:{value:1},map:{value:null},alphaMap:{value:null},alphaMapTransform:{value:new He},alphaTest:{value:0},uvTransform:{value:new He}},sprite:{diffuse:{value:new Se(16777215)},opacity:{value:1},center:{value:new De(0.5,0.5)},rotation:{value:0},map:{value:null},mapTransform:{value:new He},alphaMap:{value:null},alphaMapTransform:{value:new He},alphaTest:{value:0}}},fi={basic:{uniforms:gn([ve.common,ve.specularmap,ve.envmap,ve.aomap,ve.lightmap,ve.fog]),vertexShader:nt.meshbasic_vert,fragmentShader:nt.meshbasic_frag},lambert:{uniforms:gn([ve.common,ve.specularmap,ve.envmap,ve.aomap,ve.lightmap,ve.emissivemap,ve.bumpmap,ve.normalmap,ve.displacementmap,ve.fog,ve.lights,{emissive:{value:new Se(0)},envMapIntensity:{value:1}}]),vertexShader:nt.meshlambert_vert,fragmentShader:nt.meshlambert_frag},phong:{uniforms:gn([ve.common,ve.specularmap,ve.envmap,ve.aomap,ve.lightmap,ve.emissivemap,ve.bumpmap,ve.normalmap,ve.displacementmap,ve.fog,ve.lights,{emissive:{value:new Se(0)},specular:{value:new Se(1118481)},shininess:{value:30},envMapIntensity:{value:1}}]),vertexShader:nt.meshphong_vert,fragmentShader:nt.meshphong_frag},standard:{uniforms:gn([ve.common,ve.envmap,ve.aomap,ve.lightmap,ve.emissivemap,ve.bumpmap,ve.normalmap,ve.displacementmap,ve.roughnessmap,ve.metalnessmap,ve.fog,ve.lights,{emissive:{value:new Se(0)},roughness:{value:1},metalness:{value:0},envMapIntensity:{value:1}}]),vertexShader:nt.meshphysical_vert,fragmentShader:nt.meshphysical_frag},toon:{uniforms:gn([ve.common,ve.aomap,ve.lightmap,ve.emissivemap,ve.bumpmap,ve.normalmap,ve.displacementmap,ve.gradientmap,ve.fog,ve.lights,{emissive:{value:new Se(0)}}]),vertexShader:nt.meshtoon_vert,fragmentShader:nt.meshtoon_frag},matcap:{uniforms:gn([ve.common,ve.bumpmap,ve.normalmap,ve.displacementmap,ve.fog,{matcap:{value:null}}]),vertexShader:nt.meshmatcap_vert,fragmentShader:nt.meshmatcap_frag},points:{uniforms:gn([ve.points,ve.fog]),vertexShader:nt.points_vert,fragmentShader:nt.points_frag},dashed:{uniforms:gn([ve.common,ve.fog,{scale:{value:1},dashSize:{value:1},totalSize:{value:2}}]),vertexShader:nt.linedashed_vert,fragmentShader:nt.linedashed_frag},depth:{uniforms:gn([ve.common,ve.displacementmap]),vertexShader:nt.depth_vert,fragmentShader:nt.depth_frag},normal:{uniforms:gn([ve.common,ve.bumpmap,ve.normalmap,ve.displacementmap,{opacity:{value:1}}]),vertexShader:nt.meshnormal_vert,fragmentShader:nt.meshnormal_frag},sprite:{uniforms:gn([ve.sprite,ve.fog]),vertexShader:nt.sprite_vert,fragmentShader:nt.sprite_frag},background:{uniforms:{uvTransform:{value:new He},t2D:{value:null},backgroundIntensity:{value:1}},vertexShader:nt.background_vert,fragmentShader:nt.background_frag},backgroundCube:{uniforms:{envMap:{value:null},backgroundBlurriness:{value:0},backgroundIntensity:{value:1},backgroundRotation:{value:new He}},vertexShader:nt.backgroundCube_vert,fragmentShader:nt.backgroundCube_frag},cube:{uniforms:{tCube:{value:null},tFlip:{value:-1},opacity:{value:1}},vertexShader:nt.cube_vert,fragmentShader:nt.cube_frag},equirect:{uniforms:{tEquirect:{value:null}},vertexShader:nt.equirect_vert,fragmentShader:nt.equirect_frag},distance:{uniforms:gn([ve.common,ve.displacementmap,{referencePosition:{value:new A},nearDistance:{value:1},farDistance:{value:1000}}]),vertexShader:nt.distance_vert,fragmentShader:nt.distance_frag},shadow:{uniforms:gn([ve.lights,ve.fog,{color:{value:new Se(0)},opacity:{value:1}}]),vertexShader:nt.shadow_vert,fragmentShader:nt.shadow_frag}};fi.physical={uniforms:gn([fi.standard.uniforms,{clearcoat:{value:0},clearcoatMap:{value:null},clearcoatMapTransform:{value:new He},clearcoatNormalMap:{value:null},clearcoatNormalMapTransform:{value:new He},clearcoatNormalScale:{value:new De(1,1)},clearcoatRoughness:{value:0},clearcoatRoughnessMap:{value:null},clearcoatRoughnessMapTransform:{value:new He},diffuseRoughness:{value:0},diffuseRoughnessMap:{value:null},diffuseRoughnessMapTransform:{value:new He},dispersion:{value:0},retroreflectivity:{value:0},iridescence:{value:0},iridescenceMap:{value:null},iridescenceMapTransform:{value:new He},iridescenceIOR:{value:1.3},iridescenceThicknessMinimum:{value:100},iridescenceThicknessMaximum:{value:400},iridescenceThicknessMap:{value:null},iridescenceThicknessMapTransform:{value:new He},sheen:{value:0},sheenColor:{value:new Se(0)},sheenColorMap:{value:null},sheenColorMapTransform:{value:new He},sheenRoughness:{value:1},sheenRoughnessMap:{value:null},sheenRoughnessMapTransform:{value:new He},transmission:{value:0},transmissionMap:{value:null},transmissionMapTransform:{value:new He},transmissionSamplerSize:{value:new De},transmissionSamplerMap:{value:null},thickness:{value:0},thicknessMap:{value:null},thicknessMapTransform:{value:new He},attenuationDistance:{value:0},attenuationColor:{value:new Se(0)},specularColor:{value:new Se(1,1,1)},specularColorMap:{value:null},specularColorMapTransform:{value:new He},specularIntensity:{value:1},specularIntensityMap:{value:null},specularIntensityMapTransform:{value:new He},anisotropyVector:{value:new De},anisotropyMap:{value:null},anisotropyMapTransform:{value:new He}}]),vertexShader:nt.meshphysical_vert,fragmentShader:nt.meshphysical_frag};var Fa={r:0,b:0,g:0},ky=new Re,Zf=new He;Zf.set(-1,0,0,0,1,0,0,0,1);function Hy(e,t,n,i,s,r){let o=new Se(0),a=s===!0?0:1,l,c,u=null,h=0,d=null;function f(M){let b=M.isScene===!0?M.background:null;if(b&&b.isTexture){let y=M.backgroundBlurriness>0;b=t.get(b,y)}return b}function p(M){let b=!1,y=f(M);if(y===null)m(o,a);else if(y&&y.isColor)m(y,1),b=!0;let v=e.xr.getEnvironmentBlendMode();if(v==="additive")n.buffers.color.setClear(0,0,0,1,r);else if(v==="alpha-blend")n.buffers.color.setClear(0,0,0,0,r);if(e.autoClear||b)n.buffers.depth.setTest(!0),n.buffers.depth.setMask(!0),n.buffers.color.setMask(!0),e.clear(e.autoClearColor,e.autoClearDepth,e.autoClearStencil)}function _(M,b){let y=f(b);if(y&&y.isCubeTexture){if(c===void 0)c=new Rt(new yr(1,1,1),new ni({name:"BackgroundCubeMaterial",uniforms:Ps(fi.backgroundCube.uniforms),vertexShader:fi.backgroundCube.vertexShader,fragmentShader:fi.backgroundCube.fragmentShader,side:pn,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),c.geometry.deleteAttribute("normal"),c.geometry.deleteAttribute("uv"),c.onBeforeRender=function(v,S,x){this.matrixWorld.copyPosition(x.matrixWorld)},Object.defineProperty(c.material,"envMap",{get:function(){return this.uniforms.envMap.value}}),i.update(c);if(c.material.uniforms.envMap.value=y,c.material.uniforms.backgroundBlurriness.value=b.backgroundBlurriness,c.material.uniforms.backgroundIntensity.value=b.backgroundIntensity,c.material.uniforms.backgroundRotation.value.setFromMatrix4(ky.makeRotationFromEuler(b.backgroundRotation)).transpose(),y.isRenderTargetTexture===!1)c.material.uniforms.backgroundRotation.value.premultiply(Zf);if(c.material.toneMapped=st.getTransfer(y.colorSpace)!==Ut,u!==y||h!==y.version||d!==e.toneMapping)c.material.needsUpdate=!0,u=y,h=y.version,d=e.toneMapping;c.layers.enableAll(),M.unshift(c,c.geometry,c.material,0,0,null)}else if(y&&y.isTexture){if(l===void 0)l=new Rt(new so(2,2),new ni({name:"BackgroundMaterial",uniforms:Ps(fi.background.uniforms),vertexShader:fi.background.vertexShader,fragmentShader:fi.background.fragmentShader,side:Ki,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),l.geometry.deleteAttribute("normal"),Object.defineProperty(l.material,"map",{get:function(){return this.uniforms.t2D.value}}),i.update(l);if(l.material.uniforms.t2D.value=y,l.material.uniforms.backgroundIntensity.value=b.backgroundIntensity,l.material.toneMapped=st.getTransfer(y.colorSpace)!==Ut,y.matrixAutoUpdate===!0)y.updateMatrix();if(l.material.uniforms.uvTransform.value.copy(y.matrix),u!==y||h!==y.version||d!==e.toneMapping)l.material.needsUpdate=!0,u=y,h=y.version,d=e.toneMapping;l.layers.enableAll(),M.unshift(l,l.geometry,l.material,0,0,null)}}function m(M,b){M.getRGB(Fa,jc(e)),n.buffers.color.setClear(Fa.r,Fa.g,Fa.b,b,r)}function g(){if(c!==void 0)c.geometry.dispose(),c.material.dispose(),c=void 0;if(l!==void 0)l.geometry.dispose(),l.material.dispose(),l=void 0}return{getClearColor:function(){return o},setClearColor:function(M,b=1){o.set(M),a=b,m(o,a)},getClearAlpha:function(){return a},setClearAlpha:function(M){a=M,m(o,a)},render:p,addToRenderList:_,dispose:g}}function zy(e,t){let n=e.getParameter(e.MAX_VERTEX_ATTRIBS),i={},s=d(null),r=s,o=!1;function a(P,B,J,I,ee){let K=!1,O=h(P,I,J,B);if(r!==O)r=O,c(r.object);if(K=f(P,I,J,ee),K)p(P,I,J,ee);if(ee!==null)t.update(ee,e.ELEMENT_ARRAY_BUFFER);if(K||o){if(o=!1,y(P,B,J,I),ee!==null)e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,t.get(ee).buffer)}}function l(){return e.createVertexArray()}function c(P){return e.bindVertexArray(P)}function u(P){return e.deleteVertexArray(P)}function h(P,B,J,I){let ee=I.wireframe===!0,K=i[B.id];if(K===void 0)K={},i[B.id]=K;let O=P.isInstancedMesh===!0?P.id:0,ae=K[O];if(ae===void 0)ae={},K[O]=ae;let X=ae[J.id];if(X===void 0)X={},ae[J.id]=X;let G=X[ee];if(G===void 0)G=d(l()),X[ee]=G;return G}function d(P){let B=[],J=[],I=[];for(let ee=0;ee<n;ee++)B[ee]=0,J[ee]=0,I[ee]=0;return{geometry:null,program:null,wireframe:!1,newAttributes:B,enabledAttributes:J,attributeDivisors:I,object:P,attributes:{},index:null}}function f(P,B,J,I){let ee=r.attributes,K=B.attributes,O=0,ae=J.getAttributes();for(let X in ae)if(ae[X].location>=0){let ie=ee[X],be=K[X];if(be===void 0){if(X==="instanceMatrix"&&P.instanceMatrix)be=P.instanceMatrix;if(X==="instanceColor"&&P.instanceColor)be=P.instanceColor}if(ie===void 0)return!0;if(ie.attribute!==be)return!0;if(be&&ie.data!==be.data)return!0;O++}if(r.attributesNum!==O)return!0;if(r.index!==I)return!0;return!1}function p(P,B,J,I){let ee={},K=B.attributes,O=0,ae=J.getAttributes();for(let X in ae)if(ae[X].location>=0){let ie=K[X];if(ie===void 0){if(X==="instanceMatrix"&&P.instanceMatrix)ie=P.instanceMatrix;if(X==="instanceColor"&&P.instanceColor)ie=P.instanceColor}let be={};if(be.attribute=ie,ie&&ie.data)be.data=ie.data;ee[X]=be,O++}r.attributes=ee,r.attributesNum=O,r.index=I}function _(){let P=r.newAttributes;for(let B=0,J=P.length;B<J;B++)P[B]=0}function m(P){g(P,0)}function g(P,B){let J=r.newAttributes,I=r.enabledAttributes,ee=r.attributeDivisors;if(J[P]=1,I[P]===0)e.enableVertexAttribArray(P),I[P]=1;if(ee[P]!==B)e.vertexAttribDivisor(P,B),ee[P]=B}function M(){let P=r.newAttributes,B=r.enabledAttributes;for(let J=0,I=B.length;J<I;J++)if(B[J]!==P[J])e.disableVertexAttribArray(J),B[J]=0}function b(P,B,J,I,ee,K,O){if(O===!0)e.vertexAttribIPointer(P,B,J,ee,K);else e.vertexAttribPointer(P,B,J,I,ee,K)}function y(P,B,J,I){_();let ee=I.attributes,K=J.getAttributes(),O=B.defaultAttributeValues;for(let ae in K){let X=K[ae];if(X.location>=0){let G=ee[ae];if(G===void 0){if(ae==="instanceMatrix"&&P.instanceMatrix)G=P.instanceMatrix;if(ae==="instanceColor"&&P.instanceColor)G=P.instanceColor}if(G!==void 0){let ie=G.normalized,be=G.itemSize,te=t.get(G);if(te===void 0)continue;let{buffer:re,type:ue,bytesPerElement:Ce}=te,Ne=ue===e.INT||ue===e.UNSIGNED_INT||G.gpuType===ec;if(G.isInterleavedBufferAttribute){let Te=G.data,lt=Te.isInterleavedBuffer===!0?Te.stride:Te.itemSize,Qe=G.offset;if(Te.isInstancedInterleavedBuffer||Te.isInstancedBufferAttribute){for(let Xe=0;Xe<X.locationSize;Xe++)g(X.location+Xe,Te.meshPerAttribute);if(P.isInstancedMesh!==!0&&I._maxInstanceCount===void 0)I._maxInstanceCount=Te.meshPerAttribute*Te.count}else for(let Xe=0;Xe<X.locationSize;Xe++)m(X.location+Xe);e.bindBuffer(e.ARRAY_BUFFER,re);for(let Xe=0;Xe<X.locationSize;Xe++)b(X.location+Xe,be/X.locationSize,ue,ie,lt*Ce,(Qe+be/X.locationSize*Xe)*Ce,Ne)}else{if(G.isInstancedBufferAttribute){for(let Te=0;Te<X.locationSize;Te++)g(X.location+Te,G.meshPerAttribute);if(P.isInstancedMesh!==!0&&I._maxInstanceCount===void 0)I._maxInstanceCount=G.meshPerAttribute*G.count}else for(let Te=0;Te<X.locationSize;Te++)m(X.location+Te);e.bindBuffer(e.ARRAY_BUFFER,re);for(let Te=0;Te<X.locationSize;Te++)b(X.location+Te,be/X.locationSize,ue,ie,be*Ce,be/X.locationSize*Te*Ce,Ne)}}else if(O!==void 0){let ie=O[ae];if(ie!==void 0)switch(ie.length){case 2:e.vertexAttrib2fv(X.location,ie);break;case 3:e.vertexAttrib3fv(X.location,ie);break;case 4:e.vertexAttrib4fv(X.location,ie);break;default:e.vertexAttrib1fv(X.location,ie)}}}}M()}function v(){R();for(let P in i){let B=i[P];for(let J in B){let I=B[J];for(let ee in I){let K=I[ee];for(let O in K)u(K[O].object),delete K[O];delete I[ee]}}delete i[P]}}function S(P){if(i[P.id]===void 0)return;let B=i[P.id];for(let J in B){let I=B[J];for(let ee in I){let K=I[ee];for(let O in K)u(K[O].object),delete K[O];delete I[ee]}}delete i[P.id]}function x(P){for(let B in i){let J=i[B];for(let I in J){let ee=J[I];if(ee[P.id]===void 0)continue;let K=ee[P.id];for(let O in K)u(K[O].object),delete K[O];delete ee[P.id]}}}function E(P){for(let B in i){let J=i[B],I=P.isInstancedMesh===!0?P.id:0,ee=J[I];if(ee===void 0)continue;for(let K in ee){let O=ee[K];for(let ae in O)u(O[ae].object),delete O[ae];delete ee[K]}if(delete J[I],Object.keys(J).length===0)delete i[B]}}function R(){if(U(),o=!0,r===s)return;r=s,c(r.object)}function U(){s.geometry=null,s.program=null,s.wireframe=!1}return{setup:a,reset:R,resetDefaultState:U,dispose:v,releaseStatesOfGeometry:S,releaseStatesOfObject:E,releaseStatesOfProgram:x,initAttributes:_,enableAttribute:m,disableUnusedAttributes:M}}function Vy(e,t,n){let i;function s(l){i=l}function r(l,c){e.drawArrays(i,l,c),n.update(c,i,1)}function o(l,c,u){if(u===0)return;e.drawArraysInstanced(i,l,c,u),n.update(c,i,u)}function a(l,c,u){if(u===0)return;t.get("WEBGL_multi_draw").multiDrawArraysWEBGL(i,l,0,c,0,u);let d=0;for(let f=0;f<u;f++)d+=c[f];n.update(d,i,1)}this.setMode=s,this.render=r,this.renderInstances=o,this.renderMultiDraw=a}function Gy(e,t,n,i){let s;function r(){if(s!==void 0)return s;if(t.has("EXT_texture_filter_anisotropic")===!0){let x=t.get("EXT_texture_filter_anisotropic");s=e.getParameter(x.MAX_TEXTURE_MAX_ANISOTROPY_EXT)}else s=0;return s}function o(x){if(x!==Qn&&i.convert(x)!==e.getParameter(e.IMPLEMENTATION_COLOR_READ_FORMAT))return!1;return!0}function a(x){let E=x===ci&&(t.has("EXT_color_buffer_half_float")||t.has("EXT_color_buffer_float"));if(x!==Jn&&x!==Ci&&!E&&i.convert(x)!==e.getParameter(e.IMPLEMENTATION_COLOR_READ_TYPE))return!1;return!0}function l(x){if(x==="highp"){if(e.getShaderPrecisionFormat(e.VERTEX_SHADER,e.HIGH_FLOAT).precision>0&&e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.HIGH_FLOAT).precision>0)return"highp";x="mediump"}if(x==="mediump"){if(e.getShaderPrecisionFormat(e.VERTEX_SHADER,e.MEDIUM_FLOAT).precision>0&&e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.MEDIUM_FLOAT).precision>0)return"mediump"}return"lowp"}let c=n.precision!==void 0?n.precision:"highp",u=l(c);if(u!==c)Be("WebGLRenderer:",c,"not supported, using",u,"instead."),c=u;let h=n.reversedDepthBuffer===!0&&t.has("EXT_clip_control"),d=n.logarithmicDepthBuffer===!0&&h===!1;if(n.reversedDepthBuffer===!0&&h===!1)Be("WebGLRenderer: Unable to use reversed depth buffer due to missing EXT_clip_control extension. Fallback to default depth buffer.");if(n.logarithmicDepthBuffer===!0&&h===!0)Be("WebGLRenderer: Logarithmic depth buffer is ignored when reversed depth buffer is enabled.");let f=e.getParameter(e.MAX_TEXTURE_IMAGE_UNITS),p=e.getParameter(e.MAX_VERTEX_TEXTURE_IMAGE_UNITS),_=e.getParameter(e.MAX_TEXTURE_SIZE),m=e.getParameter(e.MAX_CUBE_MAP_TEXTURE_SIZE),g=e.getParameter(e.MAX_VERTEX_ATTRIBS),M=e.getParameter(e.MAX_VERTEX_UNIFORM_VECTORS),b=e.getParameter(e.MAX_VARYING_VECTORS),y=e.getParameter(e.MAX_FRAGMENT_UNIFORM_VECTORS),v=e.getParameter(e.MAX_SAMPLES),S=e.getParameter(e.SAMPLES);return{isWebGL2:!0,getMaxAnisotropy:r,getMaxPrecision:l,textureFormatReadable:o,textureTypeReadable:a,precision:c,logarithmicDepthBuffer:d,reversedDepthBuffer:h,maxTextures:f,maxVertexTextures:p,maxTextureSize:_,maxCubemapSize:m,maxAttributes:g,maxVertexUniforms:M,maxVaryings:b,maxFragmentUniforms:y,maxSamples:v,samples:S}}function Wy(e){let t=this,n=null,i=0,s=!1,r=!1,o=new Sn,a=new He,l={value:null,needsUpdate:!1};this.uniform=l,this.numPlanes=0,this.numIntersection=0,this.init=function(h,d){let f=h.length!==0||d||i!==0||s;return s=d,i=h.length,f},this.beginShadows=function(){r=!0,u(null)},this.endShadows=function(){r=!1},this.setGlobalState=function(h,d){n=u(h,d,0)},this.setState=function(h,d,f){let{clippingPlanes:p,clipIntersection:_,clipShadows:m}=h,g=e.get(h);if(!s||p===null||p.length===0||r&&!m)if(r)u(null);else c();else{let M=r?0:i,b=M*4,y=g.clippingState||null;l.value=y,y=u(p,d,b,f);for(let v=0;v!==b;++v)y[v]=n[v];g.clippingState=y,this.numIntersection=_?this.numPlanes:0,this.numPlanes+=M}};function c(){if(l.value!==n)l.value=n,l.needsUpdate=i>0;t.numPlanes=i,t.numIntersection=0}function u(h,d,f,p){let _=h!==null?h.length:0,m=null;if(_!==0){if(m=l.value,p!==!0||m===null){let g=f+_*4,M=d.matrixWorldInverse;if(a.getNormalMatrix(M),m===null||m.length<g)m=new Float32Array(g);for(let b=0,y=f;b!==_;++b,y+=4)o.copy(h[b]).applyMatrix4(M,a),o.normal.toArray(m,y),m[y+3]=o.constant}l.value=m,l.needsUpdate=!0}return t.numPlanes=_,t.numIntersection=0,m}}class Ha extends Vn{constructor(e=1,t={}){super(e,e,t);this.isWebGLCubeRenderTarget=!0;let n={width:e,height:e,depth:1},i=[n,n,n,n,n,n];this.texture=new va(i),this._setTextureOptions(t),this.texture.isRenderTargetTexture=!0}fromEquirectangularTexture(e,t){this.texture.type=t.type,this.texture.colorSpace=t.colorSpace,this.texture.generateMipmaps=t.generateMipmaps,this.texture.minFilter=t.minFilter,this.texture.magFilter=t.magFilter;let n={uniforms:{tEquirect:{value:null}},vertexShader:`

				varying vec3 vWorldDirection;

				vec3 transformDirection( in vec3 dir, in mat4 matrix ) {

					return normalize( ( matrix * vec4( dir, 0.0 ) ).xyz );

				}

				void main() {

					vWorldDirection = transformDirection( position, modelMatrix );

					#include <begin_vertex>
					#include <project_vertex>

				}
			`,fragmentShader:`

				uniform sampler2D tEquirect;

				varying vec3 vWorldDirection;

				#include <common>

				void main() {

					vec3 direction = normalize( vWorldDirection );

					vec2 sampleUV = equirectUv( direction );

					gl_FragColor = texture2D( tEquirect, sampleUV );

				}
			`},i=new yr(5,5,5),s=new ni({name:"CubemapFromEquirect",uniforms:Ps(n.uniforms),vertexShader:n.vertexShader,fragmentShader:n.fragmentShader,side:pn,blending:Ts});s.uniforms.tEquirect.value=t;let r=new Rt(i,s),o=t.minFilter;if(t.minFilter===Pn)t.minFilter=rn;return new co(1,10,this).update(e,r),t.minFilter=o,r.geometry.dispose(),r.material.dispose(),this}clear(e,t=!0,n=!0,i=!0){let s=e.getRenderTarget();for(let r=0;r<6;r++)e.setRenderTarget(this,r),e.clear(t,n,i);e.setRenderTarget(s)}}var wf=256,Xy=3,qy=20,$f=256,jf=16,Yy=3,Zy=new A,$y=new Se;class ka{constructor(e){this._renderer=e,this._cubeSize=0,this._sourceTarget=null,this._cubeCamera=new co(1,10,null),this._boxMesh=new Rt(new yr(5,5,5),null),this._cubemapMaterial=null,this._equirectMaterial=null,this._blurMaterial=null,this._ggxMaterial=null,this._integrationMaterial=null}fromScene(e,t=0,n=0.1,i=100,s={}){let{size:r=256,position:o=Zy}=s,a=this._renderer;this._setSize(r);let l=this._allocateTarget(),c=this._getSourceTarget(!0);if(t>0)c.texture.mipmapsAutoUpdate=!1;let{autoClear:u,autoClearColor:h,autoClearDepth:d,autoClearStencil:f}=a,p=e.background;if(a.autoClear=!0,a.autoClearColor=!0,a.autoClearDepth=!0,a.autoClearStencil=!0,p===null)e.background=a.getClearColor($y);let _=new co(n,i,c);if(_.position.copy(o),_.update(a,e),a.autoClear=u,a.autoClearColor=h,a.autoClearDepth=d,a.autoClearStencil=f,e.background=p,t>0)c.texture.mipmapsAutoUpdate=!0,this._blur(l,t);return this._applyPMREM(l),l}fromEquirectangular(e,t=null){return this._fromTexture(e,t)}fromCubemap(e,t=null){return this._fromTexture(e,t)}compileCubemapShader(){if(this._cubemapMaterial===null)this._cubemapMaterial=Cf(),this._compileMaterial(this._cubemapMaterial)}compileEquirectangularShader(){if(this._equirectMaterial===null)this._equirectMaterial=Rf(),this._compileMaterial(this._equirectMaterial)}dispose(){if(this._sourceTarget!==null)this._sourceTarget.dispose();if(this._cubemapMaterial!==null)this._cubemapMaterial.dispose();if(this._equirectMaterial!==null)this._equirectMaterial.dispose();if(this._blurMaterial!==null)this._blurMaterial.dispose();if(this._ggxMaterial!==null)this._ggxMaterial.dispose();if(this._integrationMaterial!==null)this._integrationMaterial.dispose();this._boxMesh.geometry.dispose()}static lodToRoughness(e,t){return t>0?1-Math.sqrt(1-e/t):0}_setSize(e){this._cubeSize=Math.max(wf,Xc(e))}_fromTexture(e,t){if(e.mapping===Yr||e.mapping===dr)this._setSize(e.image.length===0?wf:e.image[0].width||e.image[0].image.width);else this._setSize(e.image.width/4);let n=t||this._allocateTarget();return this._textureToCubemap(e),this._applyPMREM(n),n}_allocateTarget(){let e=this._cubeSize,t=Af(e,!1,!1),n=Math.log2(e)-Xy;for(let i=0;i<=n;i++)t.texture.mipmaps.push({width:e>>i,height:e>>i});return t.texture.name="PMREM",t.texture.isPMREMTexture=!0,t}_getSourceTarget(e=!1){let t=this._cubeSize,n=this._sourceTarget;if(n===null||n.width!==t||e&&n.depthBuffer===!1){if(n!==null)n.dispose();this._sourceTarget=Af(t,!0,e)}return this._sourceTarget}_compileMaterial(e){this._boxMesh.material=e,this._renderer.compile(this._boxMesh,this._cubeCamera.children[0])}_renderCube(e,t,n){let i=this._boxMesh,s=this._cubeCamera;i.material=n,s.renderTarget=e,s.activeMipmapLevel=t;let r=e.width>>t;e.viewport.set(0,0,r,r),s.update(this._renderer,i),e.viewport.set(0,0,e.width,e.height)}_textureToCubemap(e){let t;if(e.mapping===Yr||e.mapping===dr){if(this._cubemapMaterial===null)this._cubemapMaterial=Cf();t=this._cubemapMaterial,t.uniforms.flipEnvMap.value=e.isRenderTargetTexture===!1?-1:1}else{if(this._equirectMaterial===null)this._equirectMaterial=Rf();t=this._equirectMaterial}t.uniforms.envMap.value=e,this._renderCube(this._getSourceTarget(),0,t)}_applyPMREM(e){if(this._ggxMaterial===null)this._ggxMaterial=jy(),this._integrationMaterial=Ky();let t=this._cubeSize,n=e.texture.mipmaps.length-1,i=this._ggxMaterial.uniforms;i.envMap.value=this._sourceTarget.texture;let s=this._integrationMaterial.uniforms;s.envMap.value=this._sourceTarget.texture,s.sourceLod.value=Math.log2(t/jf);for(let r=0;r<=n;r++){let o=ka.lodToRoughness(r,n);if(r>n-Yy)s.roughness.value=o,this._renderCube(e,r,this._integrationMaterial);else{let a=o>0?Math.log2(t)+0.5*Math.log2(6/($f*Math.pow(o,4)))+0.5:0;i.roughness.value=o,i.lodBias.value=a,this._renderCube(e,r,this._ggxMaterial)}}}_blur(e,t){if(this._blurMaterial===null)this._blurMaterial=Jy();let n=this._blurMaterial,i=n.uniforms,s=this._sourceTarget;i.sigma.value=Math.min(t,Math.PI)/Math.SQRT2,i.envMap.value=s.texture,this._renderCube(e,0,n),i.envMap.value=e.texture,this._renderCube(s,0,n)}}function Af(e,t,n){return new Ha(e,{minFilter:Pn,generateMipmaps:t,type:ci,colorSpace:Ln,depthBuffer:n})}function go(e,t,n){return new ni({name:e,uniforms:t,vertexShader:nt.cube_vert,fragmentShader:n,side:pn,blending:Ts,depthTest:!1,depthWrite:!1})}function jy(){return go("PMREMGGXConvolution",{envMap:{value:null},roughness:{value:0},lodBias:{value:0}},`

		#define GGX_SAMPLES ${$f}u

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float roughness;
		uniform float lodBias;

		#include <common>

		// Van der Corput radical inverse
		float radicalInverse_VdC( uint bits ) {

			bits = ( bits << 16u ) | ( bits >> 16u );
			bits = ( ( bits & 0x55555555u ) << 1u ) | ( ( bits & 0xAAAAAAAAu ) >> 1u );
			bits = ( ( bits & 0x33333333u ) << 2u ) | ( ( bits & 0xCCCCCCCCu ) >> 2u );
			bits = ( ( bits & 0x0F0F0F0Fu ) << 4u ) | ( ( bits & 0xF0F0F0F0u ) >> 4u );
			bits = ( ( bits & 0x00FF00FFu ) << 8u ) | ( ( bits & 0xFF00FF00u ) >> 8u );
			return float( bits ) * 2.3283064365386963e-10; // / 0x100000000

		}

		// Hammersley sequence
		vec2 hammersley( uint i, uint N ) {

			return vec2( float( i ) / float( N ), radicalInverse_VdC( i ) );

		}

		void main() {

			vec3 N = normalize( vWorldDirection );

			// For very low roughness, just sample the environment directly
			if ( roughness < 0.001 ) {

				gl_FragColor = vec4( textureLod( envMap, N, 0.0 ).rgb, 1.0 );
				return;

			}

			float alpha = roughness * roughness;
			float alpha2 = alpha * alpha;

			// Tangent space basis for VNDF sampling
			vec3 up = abs( N.z ) < 0.999 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 );
			vec3 tangent = normalize( cross( up, N ) );
			vec3 bitangent = cross( N, tangent );

			vec3 prefilteredColor = vec3( 0.0 );
			float totalWeight = 0.0;

			for ( uint i = 0u; i < GGX_SAMPLES; i ++ ) {

				vec2 Xi = hammersley( i, GGX_SAMPLES );

				// With V = N, sample the reflected direction directly.
				float invQ = 1.0 / ( 1.0 - Xi.x + alpha2 * Xi.x );
				float NdotL = ( 1.0 - Xi.x - alpha2 * Xi.x ) * invQ;

				if ( NdotL > 0.0 ) {

					float phi = 2.0 * PI * Xi.y;
					float sinTheta = 2.0 * alpha * sqrt( Xi.x * ( 1.0 - Xi.x ) ) * invQ;
					vec3 L = N * NdotL + ( tangent * cos( phi ) + bitangent * sin( phi ) ) * sinTheta;

					// Match the source mip to the sample's solid angle. The terms
					// independent of the sample are precomputed in lodBias.
					float d = alpha2 * invQ;
					float lod = max( log2( d ) + lodBias, 0.0 );

					// Weight by NdotL for the split-sum approximation
					prefilteredColor += textureLod( envMap, L, lod ).rgb * NdotL;
					totalWeight += NdotL;

				}

			}

			gl_FragColor = vec4( prefilteredColor / totalWeight, 1.0 );

		}
	`)}function Ky(){return go("PMREMGGXIntegration",{envMap:{value:null},roughness:{value:0},sourceLod:{value:0},sourceSize:{value:jf}},`

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float roughness;
		uniform float sourceLod;
		uniform int sourceSize;

		void main() {

			vec3 N = normalize( vWorldDirection );

			float alpha = roughness * roughness;
			float alpha2 = alpha * alpha;

			float texelSize = 2.0 / float( sourceSize );

			vec3 prefilteredColor = vec3( 0.0 );
			float totalWeight = 0.0;

			// Pair opposite texels: only the one in N's hemisphere contributes.
			for ( int face = 0; face < 3; face ++ ) {

				for ( int y = 0; y < sourceSize; y ++ ) {

					for ( int x = 0; x < sourceSize; x ++ ) {

						vec2 uv = ( vec2( x, y ) + 0.5 ) * texelSize - 1.0;
						vec3 texelDirection = face == 0 ? vec3( 1.0, uv ) : ( face == 1 ? vec3( uv.x, 1.0, uv.y ) : vec3( uv, 1.0 ) );

						float invDistance = inversesqrt( 1.0 + dot( uv, uv ) );
						float NdotL = dot( N, texelDirection );
						texelDirection *= NdotL < 0.0 ? - 1.0 : 1.0;
						NdotL = abs( NdotL ) * invDistance;

						// With V = N, NdotH squared is ( 1 + NdotL ) / 2. Common factors
						// in the GGX distribution and texel solid angle cancel when normalized.
						float d = 1.0 + alpha2 + ( alpha2 - 1.0 ) * NdotL;
						float weight = NdotL * invDistance * invDistance * invDistance / ( d * d );

						prefilteredColor += textureLod( envMap, texelDirection, sourceLod ).rgb * weight;
						totalWeight += weight;

					}

				}

			}

			gl_FragColor = vec4( prefilteredColor / totalWeight, 1.0 );

		}
	`)}function Jy(){return go("PMREMSphericalGaussianBlur",{envMap:{value:null},sigma:{value:0}},`

		#define SAMPLES ${qy}
		#define GOLDEN_ANGLE 2.39996322973

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float sigma;

		#include <common>

		void main() {

			vec3 outputDirection = normalize( vWorldDirection );

			vec3 up = abs( outputDirection.z ) < 0.999 ? vec3( 0.0, 0.0, 1.0 ) : vec3( 1.0, 0.0, 0.0 );
			vec3 tangent = normalize( cross( up, outputDirection ) );
			vec3 bitangent = cross( outputDirection, tangent );

			// Truncate the kernel at three standard deviations or at the antipode.
			float thetaMax = min( 3.0 * sigma, PI );
			float truncation = 1.0 - exp( - 0.5 * thetaMax * thetaMax / ( sigma * sigma ) );

			vec3 accumColor = vec3( 0.0 );
			float accumWeight = 0.0;

			for ( int i = 0; i < SAMPLES; i ++ ) {

				// Stratified inverse-CDF sampling of the Gaussian, placed on a golden-angle spiral.
				float stratum = ( float( i ) + 0.5 ) / float( SAMPLES );
				float theta = sigma * sqrt( - 2.0 * log( 1.0 - stratum * truncation ) );
				float phi = float( i ) * GOLDEN_ANGLE;

				vec3 offset = cos( phi ) * tangent + sin( phi ) * bitangent;
				vec3 sampleDirection = cos( theta ) * outputDirection + sin( theta ) * offset;

				// Correct the planar sample density to solid angle.
				float weight = sin( theta ) / theta;

				accumColor += weight * textureLod( envMap, sampleDirection, 0.0 ).rgb;
				accumWeight += weight;

			}

			gl_FragColor = vec4( accumColor / accumWeight, 1.0 );

		}
	`)}function Rf(){return go("PMREMEquirectangularToCubemap",{envMap:{value:null}},`

		varying vec3 vWorldDirection;

		uniform sampler2D envMap;

		#include <common>

		void main() {

			// Average four subpixel samples to preserve small, bright features.
			vec3 direction = normalize( vWorldDirection );
			vec3 dx = dFdx( direction ) * 0.25;
			vec3 dy = dFdy( direction ) * 0.25;

			vec3 color = textureLod( envMap, equirectUv( normalize( direction - dx - dy ) ), 0.0 ).rgb;
			color += textureLod( envMap, equirectUv( normalize( direction + dx - dy ) ), 0.0 ).rgb;
			color += textureLod( envMap, equirectUv( normalize( direction - dx + dy ) ), 0.0 ).rgb;
			color += textureLod( envMap, equirectUv( normalize( direction + dx + dy ) ), 0.0 ).rgb;
			gl_FragColor = vec4( color * 0.25, 1.0 );

		}
	`)}function Cf(){return go("PMREMCubemapToCubemap",{envMap:{value:null},flipEnvMap:{value:-1}},`

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float flipEnvMap;

		void main() {

			gl_FragColor = vec4( textureCube( envMap, vec3( flipEnvMap * vWorldDirection.x, vWorldDirection.yz ) ).rgb, 1.0 );

		}
	`)}function Qy(e){let t=new WeakMap,n=new WeakMap,i=null;function s(d,f=!1){if(d===null||d===void 0)return null;if(f)return o(d);return r(d)}function r(d){if(d&&d.isTexture){let f=d.mapping;if(f===sa||f===ra)if(t.has(d)){let p=t.get(d).texture;return a(p,d.mapping)}else{let p=d.image;if(p&&p.height>0){let _=new Ha(p.height);return _.fromEquirectangularTexture(e,d),t.set(d,_),d.addEventListener("dispose",c),a(_.texture,d.mapping)}else return null}}return d}function o(d){if(d&&d.isTexture&&d.isPMREMTexture!==!0){let f=d.mapping,p=f===sa||f===ra,_=f===Yr||f===dr;if(p||_){let m=n.get(d),g=m!==void 0?m.texture.pmremVersion:0;if(d.isRenderTargetTexture&&d.pmremVersion!==g){if(i===null)i=new ka(e);return m=p?i.fromEquirectangular(d,m):i.fromCubemap(d,m),m.texture.pmremVersion=d.pmremVersion,n.set(d,m),m.texture}else if(m!==void 0)return m.texture;else{let M=d.image;if(p&&M&&M.height>0||_&&M&&l(M)){if(i===null)i=new ka(e);return m=p?i.fromEquirectangular(d):i.fromCubemap(d),m.texture.pmremVersion=d.pmremVersion,n.set(d,m),d.addEventListener("dispose",u),m.texture}else return null}}}return d}function a(d,f){if(f===sa)d.mapping=Yr;else if(f===ra)d.mapping=dr;return d}function l(d){let f=0,p=6;for(let _=0;_<p;_++)if(d[_]!==void 0)f++;return f===p}function c(d){let f=d.target;f.removeEventListener("dispose",c);let p=t.get(f);if(p!==void 0)t.delete(f),p.dispose()}function u(d){let f=d.target;f.removeEventListener("dispose",u);let p=n.get(f);if(p!==void 0)n.delete(f),p.dispose()}function h(){if(t=new WeakMap,n=new WeakMap,i!==null)i.dispose(),i=null}return{get:s,dispose:h}}function ev(e){let t={};function n(i){if(t[i]!==void 0)return t[i];let s=e.getExtension(i);return t[i]=s,s}return{has:function(i){return n(i)!==null},init:function(){n("EXT_color_buffer_float"),n("WEBGL_clip_cull_distance"),n("OES_texture_float_linear"),n("EXT_color_buffer_half_float"),n("WEBGL_multisampled_render_to_texture"),n("WEBGL_render_shared_exponent")},get:function(i){let s=n(i);if(s===null)Ss("WebGLRenderer: "+i+" extension not supported.");return s}}}function tv(e,t,n,i){let s={},r=new WeakMap,o=new FinalizationRegistry((p)=>delete s[p]);function a(p){l(p.target)}function l(p){if(p.index!==null)t.remove(p.index);for(let m in p.attributes)t.remove(p.attributes[m]);p.removeEventListener("dispose",a),delete s[p.id],o.unregister(p);let _=r.get(p);if(_)t.remove(_),r.delete(p);if(i.releaseStatesOfGeometry(p),p.isInstancedBufferGeometry===!0)delete p._maxInstanceCount;n.memory.geometries--}function c(p,_){if(s[_.id]!==void 0)return _;return _.addEventListener("dispose",a),s[_.id]=new WeakRef(_),o.register(_,_.id,_),n.memory.geometries++,_}function u(p){let _=p.attributes;for(let m in _)t.update(_[m],e.ARRAY_BUFFER)}function h(p){let _=p.index,m=p.attributes.position,g=0;if(m===void 0)return;let M=_!==null?_.array.length:m.array.length/3-1,y=new(m.count>=65535?ma:pa)(Math.ceil(M/3)*6,1),v=y.array;if(_!==null){let x=_.array;g=_.version;for(let E=0,R=0;E<M;E+=3){let U=x[E+0],P=x[E+1],B=x[E+2];v[R++]=U,v[R++]=P,v[R++]=P,v[R++]=B,v[R++]=B,v[R++]=U}}else{g=m.version;for(let x=0,E=0;x<M;x+=3){let R=x+0,U=x+1,P=x+2;v[E++]=R,v[E++]=U,v[E++]=U,v[E++]=P,v[E++]=P,v[E++]=R}}y.version=g;let S=r.get(p);if(S)t.remove(S);r.set(p,y)}function d(p){let _=r.get(p);if(_){let m=p.index;if(m!==null){if(_.version<m.version)h(p)}}else h(p);return r.get(p)}function f(){for(let p in s){let _=s[p].deref();if(_!==void 0)l(_)}}return{get:c,update:u,getWireframeAttribute:d,dispose:f}}function nv(e,t,n){let i;function s(h){i=h}let r,o;function a(h){r=h.type,o=h.bytesPerElement}function l(h,d){e.drawElements(i,d,r,h*o),n.update(d,i,1)}function c(h,d,f){if(f===0)return;e.drawElementsInstanced(i,d,r,h*o,f),n.update(d,i,f)}function u(h,d,f){if(f===0)return;t.get("WEBGL_multi_draw").multiDrawElementsWEBGL(i,d,0,r,h,0,f);let _=0;for(let m=0;m<f;m++)_+=d[m];n.update(_,i,1)}this.setMode=s,this.setIndex=a,this.render=l,this.renderInstances=c,this.renderMultiDraw=u}function iv(e){let t={geometries:0,textures:0},n={frame:0,calls:0,triangles:0,points:0,lines:0};function i(r,o,a){switch(n.calls++,o){case e.TRIANGLES:n.triangles+=a*(r/3);break;case e.LINES:n.lines+=a*(r/2);break;case e.LINE_STRIP:n.lines+=a*(r-1);break;case e.LINE_LOOP:n.lines+=a*r;break;case e.POINTS:n.points+=a*r;break;default:Ze("WebGLInfo: Unknown draw mode:",o);break}}function s(){n.calls=0,n.triangles=0,n.points=0,n.lines=0}return{memory:t,render:n,programs:null,autoReset:!0,reset:s,update:i}}function sv(e,t,n){let i=new WeakMap,s=new Pt;function r(o,a,l){let c=o.morphTargetInfluences,u=a.morphAttributes.position||a.morphAttributes.normal||a.morphAttributes.color,h=u!==void 0?u.length:0,d=i.get(a);if(d===void 0||d.count!==h){let R=function(){x.dispose(),i.delete(a),a.removeEventListener("dispose",R)};if(d!==void 0)d.texture.dispose();let f=a.morphAttributes.position!==void 0,p=a.morphAttributes.normal!==void 0,_=a.morphAttributes.color!==void 0,m=a.morphAttributes.position||[],g=a.morphAttributes.normal||[],M=a.morphAttributes.color||[],b=0;if(f===!0)b=1;if(p===!0)b=2;if(_===!0)b=3;let y=a.attributes.position.count*b,v=1;if(y>t.maxTextureSize)v=Math.ceil(y/t.maxTextureSize),y=t.maxTextureSize;let S=new Float32Array(y*v*4*h),x=new fa(S,y,v,h);x.type=Ci,x.needsUpdate=!0;let E=b*4;for(let U=0;U<h;U++){let P=m[U],B=g[U],J=M[U],I=y*v*4*U;for(let ee=0;ee<P.count;ee++){let K=ee*E;if(f===!0)s.fromBufferAttribute(P,ee),S[I+K+0]=s.x,S[I+K+1]=s.y,S[I+K+2]=s.z,S[I+K+3]=0;if(p===!0)s.fromBufferAttribute(B,ee),S[I+K+4]=s.x,S[I+K+5]=s.y,S[I+K+6]=s.z,S[I+K+7]=0;if(_===!0)s.fromBufferAttribute(J,ee),S[I+K+8]=s.x,S[I+K+9]=s.y,S[I+K+10]=s.z,S[I+K+11]=J.itemSize===4?s.w:1}}d={count:h,texture:x,size:new De(y,v)},i.set(a,d),a.addEventListener("dispose",R)}if(o.isInstancedMesh===!0&&o.morphTexture!==null)l.getUniforms().setValue(e,"morphTexture",o.morphTexture,n);else{let f=0;for(let _=0;_<c.length;_++)f+=c[_];let p=a.morphTargetsRelative?1:1-f;l.getUniforms().setValue(e,"morphTargetBaseInfluence",p),l.getUniforms().setValue(e,"morphTargetInfluences",c)}l.getUniforms().setValue(e,"morphTargetsTexture",d.texture,n),l.getUniforms().setValue(e,"morphTargetsTextureSize",d.size)}return{update:r}}function rv(e,t,n,i,s){let r=new WeakMap;function o(c){let u=s.render.frame,h=c.geometry,d=t.get(c,h);if(r.get(d)!==u)t.update(d),r.set(d,u);if(c.isInstancedMesh){if(c.hasEventListener("dispose",l)===!1)c.addEventListener("dispose",l);if(r.get(c)!==u){if(n.update(c.instanceMatrix,e.ARRAY_BUFFER),c.instanceColor!==null)n.update(c.instanceColor,e.ARRAY_BUFFER);r.set(c,u)}}if(c.isSkinnedMesh){let f=c.skeleton;if(r.get(f)!==u)f.update(),r.set(f,u)}return d}function a(){r=new WeakMap}function l(c){let u=c.target;if(u.removeEventListener("dispose",l),i.releaseStatesOfObject(u),n.remove(u.instanceMatrix),u.instanceColor!==null)n.remove(u.instanceColor)}return{update:o,dispose:a}}var ov={[Yl]:"LINEAR_TONE_MAPPING",[Zl]:"REINHARD_TONE_MAPPING",[$l]:"CINEON_TONE_MAPPING",[jl]:"ACES_FILMIC_TONE_MAPPING",[Jl]:"AGX_TONE_MAPPING",[Ql]:"NEUTRAL_TONE_MAPPING",[Kl]:"CUSTOM_TONE_MAPPING"};function av(e,t,n,i,s,r){let o=new Vn(t,n,{type:e,depthBuffer:s,stencilBuffer:r,samples:i?4:0,storeMultisampledDepthBuffer:!1,storeMultisampledStencilBuffer:!1,resolveDepthBuffer:!1,resolveStencilBuffer:!1}),a=null,l=null,c=null,u=new Ke;u.setAttribute("position",new yt([-1,3,0,-1,-1,0,3,-1,0],3)),u.setAttribute("uv",new yt([0,2,0,0,2,0],2));let h=new Kc({uniforms:{tDiffuse:{value:null}},vertexShader:`
			precision highp float;

			uniform mat4 modelViewMatrix;
			uniform mat4 projectionMatrix;

			attribute vec3 position;
			attribute vec2 uv;

			varying vec2 vUv;

			void main() {
				vUv = uv;
				gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
			}`,fragmentShader:`
			precision highp float;

			uniform sampler2D tDiffuse;

			varying vec2 vUv;

			#include <tonemapping_pars_fragment>
			#include <colorspace_pars_fragment>

			void main() {
				gl_FragColor = texture2D( tDiffuse, vUv );

				#ifdef LINEAR_TONE_MAPPING
					gl_FragColor.rgb = LinearToneMapping( gl_FragColor.rgb );
				#elif defined( REINHARD_TONE_MAPPING )
					gl_FragColor.rgb = ReinhardToneMapping( gl_FragColor.rgb );
				#elif defined( CINEON_TONE_MAPPING )
					gl_FragColor.rgb = CineonToneMapping( gl_FragColor.rgb );
				#elif defined( ACES_FILMIC_TONE_MAPPING )
					gl_FragColor.rgb = ACESFilmicToneMapping( gl_FragColor.rgb );
				#elif defined( AGX_TONE_MAPPING )
					gl_FragColor.rgb = AgXToneMapping( gl_FragColor.rgb );
				#elif defined( NEUTRAL_TONE_MAPPING )
					gl_FragColor.rgb = NeutralToneMapping( gl_FragColor.rgb );
				#elif defined( CUSTOM_TONE_MAPPING )
					gl_FragColor.rgb = CustomToneMapping( gl_FragColor.rgb );
				#endif

				#ifdef SRGB_TRANSFER
					gl_FragColor = sRGBTransferOETF( gl_FragColor );
				#endif
			}`,depthTest:!1,depthWrite:!1}),d=new Rt(u,h),f=new vr(-1,1,1,-1,0,1),p=null,_=null,m=!1,g,M=null,b=[],y=!1;this.setSize=function(v,S){if(o.setSize(v,S),a!==null)a.setSize(v,S);if(l!==null)l.setSize(v,S);for(let x=0;x<b.length;x++){let E=b[x];if(E.setSize)E.setSize(v,S)}},this.setEffects=function(v){b=v,y=b.length>0&&b[0].isRenderPass===!0;let{width:S,height:x}=o;if(b.length>0&&a===null)a=new Vn(S,x,{type:ci,depthBuffer:!1,stencilBuffer:!1}),l=new Vn(S,x,{type:ci,depthBuffer:!1,stencilBuffer:!1});let E=s===!0&&b.some((R)=>R.needsDepthTexture===!0);if(E!==(o.depthTexture!==null)){if(E===!0&&c===null){if(c=new os(S,x),r===!0)c.format=ns,c.type=ws}o.dispose(),o.depthTexture=E?c:null,o.resolveDepthBuffer=E,o.storeMultisampledDepthBuffer=E}for(let R=0;R<b.length;R++){let U=b[R];if(U.setSize)U.setSize(S,x);if(E&&U.needsDepthTexture===!0&&U.setDepthTexture)U.setDepthTexture(c)}},this.begin=function(v,S){if(m)return!1;if(v.toneMapping===li&&b.length===0)return!1;if(M=S,S!==null){let{width:x,height:E}=S;if(o.width!==x||o.height!==E)this.setSize(x,E)}if(y===!1)v.setRenderTarget(o);return g=v.toneMapping,v.toneMapping=li,!0},this.hasRenderPass=function(){return y},this.end=function(v,S){v.toneMapping=g,m=!0;let x=o,E=a;for(let R=0;R<b.length;R++){let U=b[R];if(U.enabled===!1)continue;if(U.render(v,E,x,S),U.needsSwap!==!1)x=E,E=E===a?l:a}if(p!==v.outputColorSpace||_!==v.toneMapping){if(p=v.outputColorSpace,_=v.toneMapping,h.defines={},st.getTransfer(p)===Ut)h.defines.SRGB_TRANSFER="";let R=ov[_];if(R)h.defines[R]="";h.needsUpdate=!0}h.uniforms.tDiffuse.value=x.texture,v.setRenderTarget(M),v.render(d,f),M=null,m=!1},this.isCompositing=function(){return m},this.dispose=function(){if(o.dispose(),a!==null)a.dispose();if(l!==null)l.dispose();u.dispose(),h.dispose()}}var Kf=new Yt,Jf=new os(1,1),Qf=new Sa(1),ep=new fa,tp=new $c,np=new va,Pf=[],If=[],Lf=new Float32Array(16),Nf=new Float32Array(9),Uf=new Float32Array(4);function Sr(e,t,n){let i=e[0];if(i<=0||i>0)return e;let s=t*n,r=Pf[s];if(r===void 0)r=new Float32Array(s),Pf[s]=r;if(t!==0){i.toArray(r,0);for(let o=1,a=0;o!==t;++o)a+=n,e[o].toArray(r,a)}return r}function Jt(e,t){if(e.length!==t.length)return!1;for(let n=0,i=e.length;n<i;n++)if(e[n]!==t[n])return!1;return!0}function Qt(e,t){for(let n=0,i=t.length;n<i;n++)e[n]=t[n]}function za(e,t){let n=If[t];if(n===void 0)n=new Int32Array(t),If[t]=n;for(let i=0;i!==t;++i)n[i]=e.allocateTextureUnit();return n}function lv(e,t){let n=this.cache;if(n[0]===t)return;e.uniform1f(this.addr,t),n[0]=t}function cv(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y)e.uniform2f(this.addr,t.x,t.y),n[0]=t.x,n[1]=t.y}else{if(Jt(n,t))return;e.uniform2fv(this.addr,t),Qt(n,t)}}function uv(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z)e.uniform3f(this.addr,t.x,t.y,t.z),n[0]=t.x,n[1]=t.y,n[2]=t.z}else if(t.r!==void 0){if(n[0]!==t.r||n[1]!==t.g||n[2]!==t.b)e.uniform3f(this.addr,t.r,t.g,t.b),n[0]=t.r,n[1]=t.g,n[2]=t.b}else{if(Jt(n,t))return;e.uniform3fv(this.addr,t),Qt(n,t)}}function hv(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z||n[3]!==t.w)e.uniform4f(this.addr,t.x,t.y,t.z,t.w),n[0]=t.x,n[1]=t.y,n[2]=t.z,n[3]=t.w}else{if(Jt(n,t))return;e.uniform4fv(this.addr,t),Qt(n,t)}}function dv(e,t){let n=this.cache,i=t.elements;if(i===void 0){if(Jt(n,t))return;e.uniformMatrix2fv(this.addr,!1,t),Qt(n,t)}else{if(Jt(n,i))return;Uf.set(i),e.uniformMatrix2fv(this.addr,!1,Uf),Qt(n,i)}}function fv(e,t){let n=this.cache,i=t.elements;if(i===void 0){if(Jt(n,t))return;e.uniformMatrix3fv(this.addr,!1,t),Qt(n,t)}else{if(Jt(n,i))return;Nf.set(i),e.uniformMatrix3fv(this.addr,!1,Nf),Qt(n,i)}}function pv(e,t){let n=this.cache,i=t.elements;if(i===void 0){if(Jt(n,t))return;e.uniformMatrix4fv(this.addr,!1,t),Qt(n,t)}else{if(Jt(n,i))return;Lf.set(i),e.uniformMatrix4fv(this.addr,!1,Lf),Qt(n,i)}}function mv(e,t){let n=this.cache;if(n[0]===t)return;e.uniform1i(this.addr,t),n[0]=t}function gv(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y)e.uniform2i(this.addr,t.x,t.y),n[0]=t.x,n[1]=t.y}else{if(Jt(n,t))return;e.uniform2iv(this.addr,t),Qt(n,t)}}function _v(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z)e.uniform3i(this.addr,t.x,t.y,t.z),n[0]=t.x,n[1]=t.y,n[2]=t.z}else{if(Jt(n,t))return;e.uniform3iv(this.addr,t),Qt(n,t)}}function xv(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z||n[3]!==t.w)e.uniform4i(this.addr,t.x,t.y,t.z,t.w),n[0]=t.x,n[1]=t.y,n[2]=t.z,n[3]=t.w}else{if(Jt(n,t))return;e.uniform4iv(this.addr,t),Qt(n,t)}}function yv(e,t){let n=this.cache;if(n[0]===t)return;e.uniform1ui(this.addr,t),n[0]=t}function vv(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y)e.uniform2ui(this.addr,t.x,t.y),n[0]=t.x,n[1]=t.y}else{if(Jt(n,t))return;e.uniform2uiv(this.addr,t),Qt(n,t)}}function Mv(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z)e.uniform3ui(this.addr,t.x,t.y,t.z),n[0]=t.x,n[1]=t.y,n[2]=t.z}else{if(Jt(n,t))return;e.uniform3uiv(this.addr,t),Qt(n,t)}}function Sv(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z||n[3]!==t.w)e.uniform4ui(this.addr,t.x,t.y,t.z,t.w),n[0]=t.x,n[1]=t.y,n[2]=t.z,n[3]=t.w}else{if(Jt(n,t))return;e.uniform4uiv(this.addr,t),Qt(n,t)}}function Va(e){if(e.version===0)e.compareFunction=Hc,e.needsUpdate=!0;return e}function Ev(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;let r;if(this.type===e.SAMPLER_2D_SHADOW)r=Va(Jf);else r=Kf;n.setTexture2D(t||r,s)}function bv(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;n.setTexture3D(t||tp,s)}function Tv(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;let r;if(this.type===e.SAMPLER_CUBE_SHADOW)r=Va(Qf);else r=np;n.setTextureCube(t||r,s)}function wv(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;n.setTexture2DArray(t||ep,s)}function Av(e){switch(e){case 5126:return lv;case 35664:return cv;case 35665:return uv;case 35666:return hv;case 35674:return dv;case 35675:return fv;case 35676:return pv;case 5124:case 35670:return mv;case 35667:case 35671:return gv;case 35668:case 35672:return _v;case 35669:case 35673:return xv;case 5125:return yv;case 36294:return vv;case 36295:return Mv;case 36296:return Sv;case 35678:case 36198:case 36298:case 36306:case 35682:return Ev;case 35679:case 36299:case 36307:return bv;case 35680:case 36300:case 36308:case 36293:return Tv;case 36289:case 36303:case 36311:case 36292:return wv}}function Rv(e,t){e.uniform1fv(this.addr,t)}function Cv(e,t){let n=Sr(t,this.size,2);e.uniform2fv(this.addr,n)}function Pv(e,t){let n=Sr(t,this.size,3);e.uniform3fv(this.addr,n)}function Iv(e,t){let n=Sr(t,this.size,4);e.uniform4fv(this.addr,n)}function Lv(e,t){let n=Sr(t,this.size,4);e.uniformMatrix2fv(this.addr,!1,n)}function Nv(e,t){let n=Sr(t,this.size,9);e.uniformMatrix3fv(this.addr,!1,n)}function Uv(e,t){let n=Sr(t,this.size,16);e.uniformMatrix4fv(this.addr,!1,n)}function Dv(e,t){e.uniform1iv(this.addr,t)}function Ov(e,t){e.uniform2iv(this.addr,t)}function Fv(e,t){e.uniform3iv(this.addr,t)}function Bv(e,t){e.uniform4iv(this.addr,t)}function kv(e,t){e.uniform1uiv(this.addr,t)}function Hv(e,t){e.uniform2uiv(this.addr,t)}function zv(e,t){e.uniform3uiv(this.addr,t)}function Vv(e,t){e.uniform4uiv(this.addr,t)}function Gv(e,t,n){let i=this.cache,s=t.length,r=za(n,s);if(!Jt(i,r))e.uniform1iv(this.addr,r),Qt(i,r);let o;if(this.type===e.SAMPLER_2D_SHADOW)o=Va(Jf);else o=Kf;for(let a=0;a!==s;++a)n.setTexture2D(t[a]||o,r[a])}function Wv(e,t,n){let i=this.cache,s=t.length,r=za(n,s);if(!Jt(i,r))e.uniform1iv(this.addr,r),Qt(i,r);for(let o=0;o!==s;++o)n.setTexture3D(t[o]||tp,r[o])}function Xv(e,t,n){let i=this.cache,s=t.length,r=za(n,s);if(!Jt(i,r))e.uniform1iv(this.addr,r),Qt(i,r);let o;if(this.type===e.SAMPLER_CUBE_SHADOW)o=Va(Qf);else o=np;for(let a=0;a!==s;++a)n.setTextureCube(t[a]||o,r[a])}function qv(e,t,n){let i=this.cache,s=t.length,r=za(n,s);if(!Jt(i,r))e.uniform1iv(this.addr,r),Qt(i,r);for(let o=0;o!==s;++o)n.setTexture2DArray(t[o]||ep,r[o])}function Yv(e){switch(e){case 5126:return Rv;case 35664:return Cv;case 35665:return Pv;case 35666:return Iv;case 35674:return Lv;case 35675:return Nv;case 35676:return Uv;case 5124:case 35670:return Dv;case 35667:case 35671:return Ov;case 35668:case 35672:return Fv;case 35669:case 35673:return Bv;case 5125:return kv;case 36294:return Hv;case 36295:return zv;case 36296:return Vv;case 35678:case 36198:case 36298:case 36306:case 35682:return Gv;case 35679:case 36299:case 36307:return Wv;case 35680:case 36300:case 36308:case 36293:return Xv;case 36289:case 36303:case 36311:case 36292:return qv}}class ip{constructor(e,t,n){this.id=e,this.addr=n,this.cache=[],this.type=t.type,this.setValue=Av(t.type)}}class sp{constructor(e,t,n){this.id=e,this.addr=n,this.cache=[],this.type=t.type,this.size=t.size,this.setValue=Yv(t.type)}}class rp{constructor(e){this.id=e,this.seq=[],this.map={}}setValue(e,t,n){let i=this.seq;for(let s=0,r=i.length;s!==r;++s){let o=i[s];o.setValue(e,t[o.id],n)}}}var uu=/(\w+)(\])?(\[|\.)?/g;function Df(e,t){e.seq.push(t),e.map[t.id]=t}function Zv(e,t,n){let i=e.name,s=i.length;uu.lastIndex=0;while(!0){let r=uu.exec(i),o=uu.lastIndex,a=r[1],l=r[2]==="]",c=r[3];if(l)a=a|0;if(c===void 0||c==="["&&o+2===s){Df(n,c===void 0?new ip(a,e,t):new sp(a,e,t));break}else{let h=n.map[a];if(h===void 0)h=new rp(a),Df(n,h);n=h}}}class mo{constructor(e,t){this.seq=[],this.map={};let n=e.getProgramParameter(t,e.ACTIVE_UNIFORMS);for(let r=0;r<n;++r){let o=e.getActiveUniform(t,r),a=e.getUniformLocation(t,o.name);Zv(o,a,this)}let i=[],s=[];for(let r of this.seq)if(r.type===e.SAMPLER_2D_SHADOW||r.type===e.SAMPLER_CUBE_SHADOW||r.type===e.SAMPLER_2D_ARRAY_SHADOW)i.push(r);else s.push(r);if(i.length>0)this.seq=i.concat(s)}setValue(e,t,n,i){let s=this.map[t];if(s!==void 0)s.setValue(e,n,i)}setOptional(e,t,n){let i=t[n];if(i!==void 0)this.setValue(e,n,i)}static upload(e,t,n,i){for(let s=0,r=t.length;s!==r;++s){let o=t[s],a=n[o.id];if(a.needsUpdate!==!1)o.setValue(e,a.value,i)}}static seqWithValue(e,t){let n=[];for(let i=0,s=e.length;i!==s;++i){let r=e[i];if(r.id in t)n.push(r)}return n}}function Of(e,t,n){let i=e.createShader(t);return e.shaderSource(i,n),e.compileShader(i),i}var $v=37297,jv=0;function Kv(e,t){let n=e.split(`
`),i=[],s=Math.max(t-6,0),r=Math.min(t+6,n.length);for(let o=s;o<r;o++){let a=o+1;i.push(`${a===t?">":" "} ${a}: ${n[o]}`)}return i.join(`
`)}var Ff=new He;function Jv(e){st._getMatrix(Ff,st.workingColorSpace,e);let t=`mat3( ${Ff.elements.map((n)=>n.toFixed(4))} )`;switch(st.getTransfer(e)){case Fc:return[t,"LinearTransferOETF"];case Ut:return[t,"sRGBTransferOETF"];default:return Be("WebGLProgram: Unsupported color space: ",e),[t,"LinearTransferOETF"]}}function Bf(e,t,n){let i=e.getShaderParameter(t,e.COMPILE_STATUS),r=(e.getShaderInfoLog(t)||"").trim();if(i&&r==="")return"";let o=/ERROR: 0:(\d+)/.exec(r);if(o){let a=parseInt(o[1]);return n.toUpperCase()+`

`+r+`

`+Kv(e.getShaderSource(t),a)}else return r}function Qv(e,t){let n=Jv(t);return[`vec4 ${e}( vec4 value ) {`,`	return ${n[1]}( vec4( ${n[0]} * value.rgb, value.a ) );`,"}"].join(`
`)}var eM={[Yl]:"Linear",[Zl]:"Reinhard",[$l]:"Cineon",[jl]:"ACESFilmic",[Jl]:"AgX",[Ql]:"Neutral",[Kl]:"Custom"};function tM(e,t){let n=eM[t];if(n===void 0)return Be("WebGLProgram: Unsupported toneMapping:",t),"vec3 "+e+"( vec3 color ) { return LinearToneMapping( color ); }";return"vec3 "+e+"( vec3 color ) { return "+n+"ToneMapping( color ); }"}var Ba=new A;function nM(){st.getLuminanceCoefficients(Ba);let e=Ba.x.toFixed(4),t=Ba.y.toFixed(4),n=Ba.z.toFixed(4);return["float luminance( const in vec3 rgb ) {",`	const vec3 weights = vec3( ${e}, ${t}, ${n} );`,"\treturn dot( weights, rgb );","}"].join(`
`)}function iM(e){return[e.extensionClipCullDistance?"#extension GL_ANGLE_clip_cull_distance : require":"",e.extensionMultiDraw?"#extension GL_ANGLE_multi_draw : require":""].filter(po).join(`
`)}function sM(e){let t=[];for(let n in e){let i=e[n];if(i===!1)continue;t.push("#define "+n+" "+i)}return t.join(`
`)}function rM(e,t){let n={},i=e.getProgramParameter(t,e.ACTIVE_ATTRIBUTES);for(let s=0;s<i;s++){let r=e.getActiveAttrib(t,s),o=r.name,a=1;if(r.type===e.FLOAT_MAT2)a=2;if(r.type===e.FLOAT_MAT3)a=3;if(r.type===e.FLOAT_MAT4)a=4;n[o]={type:r.type,location:e.getAttribLocation(t,o),locationSize:a}}return n}function po(e){return e!==""}function kf(e,t){let n=t.numSpotLightShadows+t.numSpotLightMaps-t.numSpotLightShadowsWithMaps;return e.replace(/NUM_SUN_LIGHTS/g,t.numSunLights).replace(/NUM_DIR_LIGHTS/g,t.numDirLights).replace(/NUM_SPOT_LIGHTS/g,t.numSpotLights).replace(/NUM_SPOT_LIGHT_MAPS/g,t.numSpotLightMaps).replace(/NUM_SPOT_LIGHT_COORDS/g,n).replace(/NUM_RECT_AREA_LIGHTS/g,t.numRectAreaLights).replace(/NUM_POINT_LIGHTS/g,t.numPointLights).replace(/NUM_HEMI_LIGHTS/g,t.numHemiLights).replace(/NUM_SUN_LIGHT_SHADOWS/g,t.numSunLightShadows).replace(/NUM_DIR_LIGHT_SHADOWS/g,t.numDirLightShadows).replace(/NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS/g,t.numSpotLightShadowsWithMaps).replace(/NUM_SPOT_LIGHT_SHADOWS/g,t.numSpotLightShadows).replace(/NUM_POINT_LIGHT_SHADOWS/g,t.numPointLightShadows).replace(/NUM_LIGHT_PROBE_GRIDS/g,t.numLightProbeGrids)}function Hf(e,t){return e.replace(/NUM_CLIPPING_PLANES/g,t.numClippingPlanes).replace(/UNION_CLIPPING_PLANES/g,t.numClippingPlanes-t.numClipIntersection)}var oM=/^[ \t]*#include +<([\w\d./]+)>/gm;function du(e){return e.replace(oM,aM)}function aM(e,t){let n=nt[t];if(n===void 0)throw Error("THREE.WebGLProgram: Can not resolve #include <"+t+">");return du(n)}var lM=/#pragma unroll_loop_start\s+for\s*\(\s*int\s+i\s*=\s*(\d+)\s*;\s*i\s*<\s*(\d+)\s*;\s*i\s*\+\+\s*\)\s*{([\s\S]+?)}\s+#pragma unroll_loop_end/g;function zf(e){return e.replace(lM,cM)}function cM(e,t,n,i){let s="";for(let r=parseInt(t);r<parseInt(n);r++)s+=i.replace(/\[\s*i\s*\]/g,"[ "+r+" ]").replace(/UNROLLED_LOOP_INDEX/g,r);return s}function Vf(e){let t=`precision ${e.precision} float;
	precision ${e.precision} int;
	precision ${e.precision} sampler2D;
	precision ${e.precision} samplerCube;
	precision ${e.precision} sampler3D;
	precision ${e.precision} sampler2DArray;
	precision ${e.precision} sampler2DShadow;
	precision ${e.precision} samplerCubeShadow;
	precision ${e.precision} sampler2DArrayShadow;
	precision ${e.precision} isampler2D;
	precision ${e.precision} isampler3D;
	precision ${e.precision} isamplerCube;
	precision ${e.precision} isampler2DArray;
	precision ${e.precision} usampler2D;
	precision ${e.precision} usampler3D;
	precision ${e.precision} usamplerCube;
	precision ${e.precision} usampler2DArray;
	`;if(e.precision==="highp")t+=`
#define HIGH_PRECISION`;else if(e.precision==="mediump")t+=`
#define MEDIUM_PRECISION`;else if(e.precision==="lowp")t+=`
#define LOW_PRECISION`;return t}var uM={[Xr]:"SHADOWMAP_TYPE_PCF",[ur]:"SHADOWMAP_TYPE_VSM"};function hM(e){return uM[e.shadowMapType]||"SHADOWMAP_TYPE_BASIC"}var dM={[dr]:"ENVMAP_MODE_REFRACTION"};function fM(e){if(e.envMap===!1)return"ENVMAP_MODE_REFLECTION";return dM[e.envMapMode]||"ENVMAP_MODE_REFLECTION"}var pM={[jd]:"ENVMAP_BLENDING_MULTIPLY",[Kd]:"ENVMAP_BLENDING_MIX",[Jd]:"ENVMAP_BLENDING_ADD"};function mM(e){if(e.envMap===!1)return"ENVMAP_BLENDING_NONE";return pM[e.combine]||"ENVMAP_BLENDING_NONE"}function gM(e,t,n,i){let s=e.getContext(),{defines:r,vertexShader:o,fragmentShader:a}=n,l=hM(n),c=n.envMapPMREM===!0?"ENVMAP_TYPE_PMREM":"ENVMAP_TYPE_CUBE",u=fM(n),h=mM(n),d=iM(n),f=sM(r),p=s.createProgram(),_,m,g=n.glslVersion?"#version "+n.glslVersion+`
`:"";if(n.isRawShaderMaterial){if(_=["#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f].filter(po).join(`
`),_.length>0)_+=`
`;if(m=["#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f].filter(po).join(`
`),m.length>0)m+=`
`}else _=[Vf(n),"#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f,n.extensionClipCullDistance?"#define USE_CLIP_DISTANCE":"",n.batching?"#define USE_BATCHING":"",n.batchingColor?"#define USE_BATCHING_COLOR":"",n.instancing?"#define USE_INSTANCING":"",n.instancingColor?"#define USE_INSTANCING_COLOR":"",n.instancingMorph?"#define USE_INSTANCING_MORPH":"",n.useFog&&n.fog?"#define USE_FOG":"",n.useFog&&n.fogExp2?"#define FOG_EXP2":"",n.map?"#define USE_MAP":"",n.envMap?"#define USE_ENVMAP":"",n.envMap?"#define "+u:"",n.lightMap?"#define USE_LIGHTMAP":"",n.aoMap?"#define USE_AOMAP":"",n.bumpMap?"#define USE_BUMPMAP":"",n.normalMap?"#define USE_NORMALMAP":"",n.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",n.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",n.displacementMap?"#define USE_DISPLACEMENTMAP":"",n.emissiveMap?"#define USE_EMISSIVEMAP":"",n.anisotropy?"#define USE_ANISOTROPY":"",n.anisotropyMap?"#define USE_ANISOTROPYMAP":"",n.clearcoatMap?"#define USE_CLEARCOATMAP":"",n.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",n.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",n.diffuseRoughnessMap?"#define USE_DIFFUSE_ROUGHNESSMAP":"",n.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",n.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",n.specularMap?"#define USE_SPECULARMAP":"",n.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",n.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",n.roughnessMap?"#define USE_ROUGHNESSMAP":"",n.metalnessMap?"#define USE_METALNESSMAP":"",n.alphaMap?"#define USE_ALPHAMAP":"",n.alphaHash?"#define USE_ALPHAHASH":"",n.transmission?"#define USE_TRANSMISSION":"",n.transmissionMap?"#define USE_TRANSMISSIONMAP":"",n.thicknessMap?"#define USE_THICKNESSMAP":"",n.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",n.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",n.mapUv?"#define MAP_UV "+n.mapUv:"",n.alphaMapUv?"#define ALPHAMAP_UV "+n.alphaMapUv:"",n.lightMapUv?"#define LIGHTMAP_UV "+n.lightMapUv:"",n.aoMapUv?"#define AOMAP_UV "+n.aoMapUv:"",n.emissiveMapUv?"#define EMISSIVEMAP_UV "+n.emissiveMapUv:"",n.bumpMapUv?"#define BUMPMAP_UV "+n.bumpMapUv:"",n.normalMapUv?"#define NORMALMAP_UV "+n.normalMapUv:"",n.displacementMapUv?"#define DISPLACEMENTMAP_UV "+n.displacementMapUv:"",n.metalnessMapUv?"#define METALNESSMAP_UV "+n.metalnessMapUv:"",n.roughnessMapUv?"#define ROUGHNESSMAP_UV "+n.roughnessMapUv:"",n.anisotropyMapUv?"#define ANISOTROPYMAP_UV "+n.anisotropyMapUv:"",n.clearcoatMapUv?"#define CLEARCOATMAP_UV "+n.clearcoatMapUv:"",n.clearcoatNormalMapUv?"#define CLEARCOAT_NORMALMAP_UV "+n.clearcoatNormalMapUv:"",n.clearcoatRoughnessMapUv?"#define CLEARCOAT_ROUGHNESSMAP_UV "+n.clearcoatRoughnessMapUv:"",n.diffuseRoughnessMapUv?"#define DIFFUSE_ROUGHNESSMAP_UV "+n.diffuseRoughnessMapUv:"",n.iridescenceMapUv?"#define IRIDESCENCEMAP_UV "+n.iridescenceMapUv:"",n.iridescenceThicknessMapUv?"#define IRIDESCENCE_THICKNESSMAP_UV "+n.iridescenceThicknessMapUv:"",n.sheenColorMapUv?"#define SHEEN_COLORMAP_UV "+n.sheenColorMapUv:"",n.sheenRoughnessMapUv?"#define SHEEN_ROUGHNESSMAP_UV "+n.sheenRoughnessMapUv:"",n.specularMapUv?"#define SPECULARMAP_UV "+n.specularMapUv:"",n.specularColorMapUv?"#define SPECULAR_COLORMAP_UV "+n.specularColorMapUv:"",n.specularIntensityMapUv?"#define SPECULAR_INTENSITYMAP_UV "+n.specularIntensityMapUv:"",n.transmissionMapUv?"#define TRANSMISSIONMAP_UV "+n.transmissionMapUv:"",n.thicknessMapUv?"#define THICKNESSMAP_UV "+n.thicknessMapUv:"",n.vertexTangents&&n.flatShading===!1?"#define USE_TANGENT":"",n.vertexNormals?"#define HAS_NORMAL":"",n.vertexColors?"#define USE_COLOR":"",n.vertexAlphas?"#define USE_COLOR_ALPHA":"",n.vertexUv1s?"#define USE_UV1":"",n.vertexUv2s?"#define USE_UV2":"",n.vertexUv3s?"#define USE_UV3":"",n.pointsUvs?"#define USE_POINTS_UV":"",n.flatShading?"#define FLAT_SHADED":"",n.skinning?"#define USE_SKINNING":"",n.morphTargets?"#define USE_MORPHTARGETS":"",n.morphNormals&&n.flatShading===!1?"#define USE_MORPHNORMALS":"",n.morphColors?"#define USE_MORPHCOLORS":"",n.morphTargetsCount>0?"#define MORPHTARGETS_TEXTURE_STRIDE "+n.morphTextureStride:"",n.morphTargetsCount>0?"#define MORPHTARGETS_COUNT "+n.morphTargetsCount:"",n.doubleSided?"#define DOUBLE_SIDED":"",n.flipSided?"#define FLIP_SIDED":"",n.shadowMapEnabled?"#define USE_SHADOWMAP":"",n.shadowMapEnabled?"#define "+l:"",n.sizeAttenuation?"#define USE_SIZEATTENUATION":"",n.numLightProbes>0?"#define USE_LIGHT_PROBES":"",n.logarithmicDepthBuffer?"#define USE_LOGARITHMIC_DEPTH_BUFFER":"",n.reversedDepthBuffer?"#define USE_REVERSED_DEPTH_BUFFER":"","uniform mat4 modelMatrix;","uniform mat4 modelViewMatrix;","uniform mat4 projectionMatrix;","uniform mat4 viewMatrix;","uniform mat3 normalMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;","#ifdef USE_INSTANCING","\tattribute mat4 instanceMatrix;","#endif","#ifdef USE_INSTANCING_COLOR","\tattribute vec3 instanceColor;","#endif","#ifdef USE_INSTANCING_MORPH","\tuniform sampler2D morphTexture;","#endif","attribute vec3 position;","attribute vec3 normal;","attribute vec2 uv;","#ifdef USE_UV1","\tattribute vec2 uv1;","#endif","#ifdef USE_UV2","\tattribute vec2 uv2;","#endif","#ifdef USE_UV3","\tattribute vec2 uv3;","#endif","#ifdef USE_TANGENT","\tattribute vec4 tangent;","#endif","#if defined( USE_COLOR_ALPHA )","\tattribute vec4 color;","#elif defined( USE_COLOR )","\tattribute vec3 color;","#endif","#ifdef USE_SKINNING","\tattribute vec4 skinIndex;","\tattribute vec4 skinWeight;","#endif",`
`].filter(po).join(`
`),m=[Vf(n),"#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f,n.useFog&&n.fog?"#define USE_FOG":"",n.useFog&&n.fogExp2?"#define FOG_EXP2":"",n.alphaToCoverage?"#define ALPHA_TO_COVERAGE":"",n.map?"#define USE_MAP":"",n.matcap?"#define USE_MATCAP":"",n.envMap?"#define USE_ENVMAP":"",n.envMap?"#define "+c:"",n.envMap?"#define "+u:"",n.envMap?"#define "+h:"",n.envMapPMREM?"#define ENVMAP_MAX_LOD "+n.envMapMaxLod+".0":"",n.envMapPMREM?"#define ENVMAP_SIZE "+n.envMapSize+".0":"",n.lightMap?"#define USE_LIGHTMAP":"",n.aoMap?"#define USE_AOMAP":"",n.bumpMap?"#define USE_BUMPMAP":"",n.normalMap?"#define USE_NORMALMAP":"",n.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",n.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",n.packedNormalMap?"#define USE_PACKED_NORMALMAP":"",n.emissiveMap?"#define USE_EMISSIVEMAP":"",n.anisotropy?"#define USE_ANISOTROPY":"",n.anisotropyMap?"#define USE_ANISOTROPYMAP":"",n.clearcoat?"#define USE_CLEARCOAT":"",n.clearcoatMap?"#define USE_CLEARCOATMAP":"",n.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",n.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",n.diffuseRoughness?"#define USE_DIFFUSE_ROUGHNESS":"",n.diffuseRoughnessMap?"#define USE_DIFFUSE_ROUGHNESSMAP":"",n.dispersion?"#define USE_DISPERSION":"",n.retroreflection?"#define USE_RETROREFLECTION":"",n.iridescence?"#define USE_IRIDESCENCE":"",n.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",n.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",n.specularMap?"#define USE_SPECULARMAP":"",n.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",n.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",n.roughnessMap?"#define USE_ROUGHNESSMAP":"",n.metalnessMap?"#define USE_METALNESSMAP":"",n.alphaMap?"#define USE_ALPHAMAP":"",n.alphaTest?"#define USE_ALPHATEST":"",n.alphaHash?"#define USE_ALPHAHASH":"",n.sheen?"#define USE_SHEEN":"",n.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",n.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",n.transmission?"#define USE_TRANSMISSION":"",n.transmissionMap?"#define USE_TRANSMISSIONMAP":"",n.thicknessMap?"#define USE_THICKNESSMAP":"",n.vertexTangents&&n.flatShading===!1?"#define USE_TANGENT":"",n.vertexColors||n.instancingColor?"#define USE_COLOR":"",n.vertexAlphas||n.batchingColor?"#define USE_COLOR_ALPHA":"",n.vertexUv1s?"#define USE_UV1":"",n.vertexUv2s?"#define USE_UV2":"",n.vertexUv3s?"#define USE_UV3":"",n.pointsUvs?"#define USE_POINTS_UV":"",n.gradientMap?"#define USE_GRADIENTMAP":"",n.flatShading?"#define FLAT_SHADED":"",n.doubleSided?"#define DOUBLE_SIDED":"",n.flipSided?"#define FLIP_SIDED":"",n.shadowMapEnabled?"#define USE_SHADOWMAP":"",n.shadowMapEnabled?"#define "+l:"",n.premultipliedAlpha?"#define PREMULTIPLIED_ALPHA":"",n.numLightProbes>0?"#define USE_LIGHT_PROBES":"",n.decodeVideoTexture?"#define DECODE_VIDEO_TEXTURE":"",n.decodeVideoTextureEmissive?"#define DECODE_VIDEO_TEXTURE_EMISSIVE":"",n.logarithmicDepthBuffer?"#define USE_LOGARITHMIC_DEPTH_BUFFER":"",n.reversedDepthBuffer?"#define USE_REVERSED_DEPTH_BUFFER":"","uniform mat4 viewMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;",n.toneMapping!==li?"#define TONE_MAPPING":"",n.toneMapping!==li?nt.tonemapping_pars_fragment:"",n.toneMapping!==li?tM("toneMapping",n.toneMapping):"",n.dithering?"#define DITHERING":"",n.opaque?"#define OPAQUE":"",nt.colorspace_pars_fragment,Qv("linearToOutputTexel",n.outputColorSpace),nM(),n.useDepthPacking?"#define DEPTH_PACKING "+n.depthPacking:"",`
`].filter(po).join(`
`);if(o=du(o),o=kf(o,n),o=Hf(o,n),a=du(a),a=kf(a,n),a=Hf(a,n),o=zf(o),a=zf(a),n.isRawShaderMaterial!==!0)g=`#version 300 es
`,_=[d,"#define attribute in","#define varying out","#define texture2D texture"].join(`
`)+`
`+_,m=["#define varying in",n.glslVersion===Vc?"":"layout(location = 0) out highp vec4 pc_fragColor;",n.glslVersion===Vc?"":"#define gl_FragColor pc_fragColor","#define gl_FragDepthEXT gl_FragDepth","#define texture2D texture","#define textureCube texture","#define texture2DProj textureProj","#define texture2DLodEXT textureLod","#define texture2DProjLodEXT textureProjLod","#define textureCubeLodEXT textureLod","#define texture2DGradEXT textureGrad","#define texture2DProjGradEXT textureProjGrad","#define textureCubeGradEXT textureGrad"].join(`
`)+`
`+m;let M=g+_+o,b=g+m+a,y=Of(s,s.VERTEX_SHADER,M),v=Of(s,s.FRAGMENT_SHADER,b);if(s.attachShader(p,y),s.attachShader(p,v),n.index0AttributeName!==void 0)s.bindAttribLocation(p,0,n.index0AttributeName);else if(n.hasPositionAttribute===!0)s.bindAttribLocation(p,0,"position");s.linkProgram(p);function S(U){if(e.debug.checkShaderErrors){let P=s.getProgramInfoLog(p)||"",B=s.getShaderInfoLog(y)||"",J=s.getShaderInfoLog(v)||"",I=P.trim(),ee=B.trim(),K=J.trim(),O=!0,ae=!0;if(s.getProgramParameter(p,s.LINK_STATUS)===!1)if(O=!1,typeof e.debug.onShaderError==="function")e.debug.onShaderError(s,p,y,v);else{let X=Bf(s,y,"vertex"),G=Bf(s,v,"fragment");Ze("WebGLProgram: Shader Error "+s.getError()+" - VALIDATE_STATUS "+s.getProgramParameter(p,s.VALIDATE_STATUS)+`

Material Name: `+U.name+`
Material Type: `+U.type+`

Program Info Log: `+I+`
`+X+`
`+G)}else if(I!=="")Be("WebGLProgram: Program Info Log:",I);else if(ee===""||K==="")ae=!1;if(ae)U.diagnostics={runnable:O,programLog:I,vertexShader:{log:ee,prefix:_},fragmentShader:{log:K,prefix:m}}}s.deleteShader(y),s.deleteShader(v),x=new mo(s,p),E=rM(s,p)}let x;this.getUniforms=function(){if(x===void 0)S(this);return x};let E;this.getAttributes=function(){if(E===void 0)S(this);return E};let R=n.rendererExtensionParallelShaderCompile===!1;return this.isReady=function(){if(R===!1)R=s.getProgramParameter(p,$v);return R},this.destroy=function(){i.releaseStatesOfProgram(this),s.deleteProgram(p),this.program=void 0},this.type=n.shaderType,this.name=n.shaderName,this.id=jv++,this.cacheKey=t,this.usedTimes=1,this.program=p,this.vertexShader=y,this.fragmentShader=v,this}var _M=0;class op{constructor(){this.shaderCache=new Map,this.materialCache=new Map}update(e,t,n){let i=this._getShaderCacheForMaterial(e);if(i.has(t)===!1)i.add(t),t.usedTimes++;if(i.has(n)===!1)i.add(n),n.usedTimes++;return this}remove(e){let t=this.materialCache.get(e);for(let n of t)if(n.usedTimes--,n.usedTimes===0)this.shaderCache.delete(n.code);return this.materialCache.delete(e),this}getVertexShaderStage(e){return this._getShaderStage(e.vertexShader)}getFragmentShaderStage(e){return this._getShaderStage(e.fragmentShader)}dispose(){this.shaderCache.clear(),this.materialCache.clear()}_getShaderCacheForMaterial(e){let t=this.materialCache,n=t.get(e);if(n===void 0)n=new Set,t.set(e,n);return n}_getShaderStage(e){let t=this.shaderCache,n=t.get(e);if(n===void 0)n=new ap(e),t.set(e,n);return n}}class ap{constructor(e){this.id=_M++,this.code=e,this.usedTimes=0}}function xM(e){return e===As||e===ua||e===ha}function yM(e,t,n,i,s,r){let o=new Qr,a=new op,l=new Set,c=[],u=new Map,h=i.logarithmicDepthBuffer,d={MeshDepthMaterial:"depth",MeshDistanceMaterial:"distance",MeshNormalMaterial:"normal",MeshBasicMaterial:"basic",MeshLambertMaterial:"lambert",MeshPhongMaterial:"phong",MeshToonMaterial:"toon",MeshStandardMaterial:"physical",MeshPhysicalMaterial:"physical",MeshMatcapMaterial:"matcap",LineBasicMaterial:"basic",LineDashedMaterial:"dashed",PointsMaterial:"points",ShadowMaterial:"shadow",SpriteMaterial:"sprite"};function f(x){if(l.add(x),x===0)return"uv";return`uv${x}`}function p(x,E,R,U,P,B){let J=U.fog,I=P.geometry,ee=x.isMeshStandardMaterial||x.isMeshLambertMaterial||x.isMeshPhongMaterial?U.environment:null,K=x.isMeshStandardMaterial||x.isMeshLambertMaterial&&!x.envMap||x.isMeshPhongMaterial&&!x.envMap,O=t.get(x.envMap||ee,K),ae=d[x.type],X=i.precision;if(x.precision!==null){if(X=i.getMaxPrecision(x.precision),X!==x.precision)Be("WebGLProgram.getParameters:",x.precision,"not supported, using",X,"instead.")}let G=I.morphAttributes.position||I.morphAttributes.normal||I.morphAttributes.color,ie=G!==void 0?G.length:0,be=0;if(I.morphAttributes.position!==void 0)be=1;if(I.morphAttributes.normal!==void 0)be=2;if(I.morphAttributes.color!==void 0)be=3;let te,re,ue,Ce;if(ae){let ge=fi[ae];te=ge.vertexShader,re=ge.fragmentShader}else{te=x.vertexShader,re=x.fragmentShader;let ge=a.getVertexShaderStage(x),je=a.getFragmentShaderStage(x);a.update(x,ge,je),ue=ge.id,Ce=je.id}let Ne=e.getRenderTarget(),Te=e.state.buffers.depth.getReversed(),lt=P.isInstancedMesh===!0,Qe=P.isBatchedMesh===!0,Xe=!!x.map,ht=!!x.matcap,$e=!!O,_t=$e&&O.isPMREMTexture===!0,vt=!!x.aoMap,Bt=!!x.lightMap,Ht=!!x.bumpMap&&x.wireframe===!1,At=!!x.normalMap,kt=!!x.displacementMap,Vt=!!x.emissiveMap,zt=!!x.metalnessMap,Xt=!!x.roughnessMap,F=x.anisotropy>0,Dt=x.clearcoat>0,it=x.diffuseRoughness>0,Tt=x.dispersion>0,pe=x.retroreflectivity>0,tt=x.iridescence>0,Fe=x.sheen>0,Le=x.transmission>0,Mt=F&&!!x.anisotropyMap,C=Dt&&!!x.clearcoatMap,T=Dt&&!!x.clearcoatNormalMap,L=Dt&&!!x.clearcoatRoughnessMap,W=it&&!!x.diffuseRoughnessMap,z=tt&&!!x.iridescenceMap,ne=tt&&!!x.iridescenceThicknessMap,oe=Fe&&!!x.sheenColorMap,q=Fe&&!!x.sheenRoughnessMap,Y=!!x.specularMap,se=!!x.specularColorMap,N=!!x.specularIntensityMap,Q=Le&&!!x.transmissionMap,j=Le&&!!x.thicknessMap,le=!!x.gradientMap,ce=!!x.alphaMap,he=x.alphaTest>0,Me=!!x.alphaHash,we=!!x.extensions,me=li;if(x.toneMapped){if(Ne===null||Ne.isXRRenderTarget===!0)me=e.toneMapping}let de=_t?O.isCompressedCubeTexture?O.image[0].mipmaps:O.mipmaps:null,Ge={shaderID:ae,shaderType:x.type,shaderName:x.name,vertexShader:te,fragmentShader:re,defines:x.defines,customVertexShaderID:ue,customFragmentShaderID:Ce,isRawShaderMaterial:x.isRawShaderMaterial===!0,glslVersion:x.glslVersion,precision:X,batching:Qe,batchingColor:Qe&&P._colorsTexture!==null,instancing:lt,instancingColor:lt&&P.instanceColor!==null,instancingMorph:lt&&P.morphTexture!==null,outputColorSpace:Ne===null?e.outputColorSpace:Ne.isXRRenderTarget===!0?Ne.texture.colorSpace:st.workingColorSpace,alphaToCoverage:!!x.alphaToCoverage,map:Xe,matcap:ht,envMap:$e,envMapMode:$e&&O.mapping,envMapPMREM:_t,envMapMaxLod:_t?de.length-1:null,envMapSize:_t?de[0].width:null,aoMap:vt,lightMap:Bt,bumpMap:Ht,normalMap:At,displacementMap:kt,emissiveMap:Vt,normalMapObjectSpace:At&&x.normalMapType===af,normalMapTangentSpace:At&&x.normalMapType===Kr,packedNormalMap:At&&x.normalMapType===Kr&&xM(x.normalMap.format),metalnessMap:zt,roughnessMap:Xt,anisotropy:F,anisotropyMap:Mt,clearcoat:Dt,clearcoatMap:C,clearcoatNormalMap:T,clearcoatRoughnessMap:L,diffuseRoughness:it,diffuseRoughnessMap:W,dispersion:Tt,retroreflection:pe,iridescence:tt,iridescenceMap:z,iridescenceThicknessMap:ne,sheen:Fe,sheenColorMap:oe,sheenRoughnessMap:q,specularMap:Y,specularColorMap:se,specularIntensityMap:N,transmission:Le,transmissionMap:Q,thicknessMap:j,gradientMap:le,opaque:x.transparent===!1&&x.blending===qr&&x.alphaToCoverage===!1,alphaMap:ce,alphaTest:he,alphaHash:Me,combine:x.combine,mapUv:Xe&&f(x.map.channel),aoMapUv:vt&&f(x.aoMap.channel),lightMapUv:Bt&&f(x.lightMap.channel),bumpMapUv:Ht&&f(x.bumpMap.channel),normalMapUv:At&&f(x.normalMap.channel),displacementMapUv:kt&&f(x.displacementMap.channel),emissiveMapUv:Vt&&f(x.emissiveMap.channel),metalnessMapUv:zt&&f(x.metalnessMap.channel),roughnessMapUv:Xt&&f(x.roughnessMap.channel),anisotropyMapUv:Mt&&f(x.anisotropyMap.channel),clearcoatMapUv:C&&f(x.clearcoatMap.channel),clearcoatNormalMapUv:T&&f(x.clearcoatNormalMap.channel),clearcoatRoughnessMapUv:L&&f(x.clearcoatRoughnessMap.channel),diffuseRoughnessMapUv:W&&f(x.diffuseRoughnessMap.channel),iridescenceMapUv:z&&f(x.iridescenceMap.channel),iridescenceThicknessMapUv:ne&&f(x.iridescenceThicknessMap.channel),sheenColorMapUv:oe&&f(x.sheenColorMap.channel),sheenRoughnessMapUv:q&&f(x.sheenRoughnessMap.channel),specularMapUv:Y&&f(x.specularMap.channel),specularColorMapUv:se&&f(x.specularColorMap.channel),specularIntensityMapUv:N&&f(x.specularIntensityMap.channel),transmissionMapUv:Q&&f(x.transmissionMap.channel),thicknessMapUv:j&&f(x.thicknessMap.channel),alphaMapUv:ce&&f(x.alphaMap.channel),vertexTangents:!!I.attributes.tangent&&(At||F),vertexNormals:!!I.attributes.normal,vertexColors:x.vertexColors,vertexAlphas:x.vertexColors===!0&&!!I.attributes.color&&I.attributes.color.itemSize===4,pointsUvs:P.isPoints===!0&&!!I.attributes.uv&&(Xe||ce),fog:!!J,useFog:x.fog===!0,fogExp2:!!J&&J.isFogExp2,flatShading:x.wireframe===!1&&(x.flatShading===!0||I.attributes.normal===void 0&&At===!1&&(x.isMeshLambertMaterial||x.isMeshPhongMaterial||x.isMeshStandardMaterial||x.isMeshPhysicalMaterial)),sizeAttenuation:x.sizeAttenuation===!0,logarithmicDepthBuffer:h,reversedDepthBuffer:Te,skinning:P.isSkinnedMesh===!0,hasPositionAttribute:I.attributes.position!==void 0,morphTargets:I.morphAttributes.position!==void 0,morphNormals:I.morphAttributes.normal!==void 0,morphColors:I.morphAttributes.color!==void 0,morphTargetsCount:ie,morphTextureStride:be,numSunLights:E.sun.length,numDirLights:E.directional.length,numPointLights:E.point.length,numSpotLights:E.spot.length,numSpotLightMaps:E.spotLightMap.length,numRectAreaLights:E.rectArea.length,numHemiLights:E.hemi.length,numSunLightShadows:E.sunShadowMap.length,numDirLightShadows:E.directionalShadowMap.length,numPointLightShadows:E.pointShadowMap.length,numSpotLightShadows:E.spotShadowMap.length,numSpotLightShadowsWithMaps:E.numSpotLightShadowsWithMaps,numLightProbes:E.numLightProbes,numLightProbeGrids:B.filter((ge)=>ge.texture!==null).length,numClippingPlanes:r.numPlanes,numClipIntersection:r.numIntersection,dithering:x.dithering,shadowMapEnabled:e.shadowMap.enabled&&R.length>0,shadowMapType:e.shadowMap.type,toneMapping:me,decodeVideoTexture:Xe&&x.map.isVideoTexture===!0&&st.getTransfer(x.map.colorSpace)===Ut,decodeVideoTextureEmissive:Vt&&x.emissiveMap.isVideoTexture===!0&&st.getTransfer(x.emissiveMap.colorSpace)===Ut,premultipliedAlpha:x.premultipliedAlpha,doubleSided:x.side===Kt,flipSided:x.side===pn,useDepthPacking:x.depthPacking>=0,depthPacking:x.depthPacking||0,index0AttributeName:x.index0AttributeName,extensionClipCullDistance:we&&x.extensions.clipCullDistance===!0&&n.has("WEBGL_clip_cull_distance"),extensionMultiDraw:(we&&x.extensions.multiDraw===!0||Qe)&&n.has("WEBGL_multi_draw"),rendererExtensionParallelShaderCompile:n.has("KHR_parallel_shader_compile"),customProgramCacheKey:x.customProgramCacheKey()};return Ge.vertexUv1s=l.has(1),Ge.vertexUv2s=l.has(2),Ge.vertexUv3s=l.has(3),l.clear(),Ge}function _(x){let E=[];if(x.shaderID)E.push(x.shaderID);else E.push(x.customVertexShaderID),E.push(x.customFragmentShaderID);if(x.defines!==void 0)for(let R in x.defines)E.push(R),E.push(x.defines[R]);if(x.isRawShaderMaterial===!1)m(E,x),g(E,x),E.push(e.outputColorSpace);return E.push(x.customProgramCacheKey),E.join()}function m(x,E){x.push(E.precision),x.push(E.outputColorSpace),x.push(E.envMapMode),x.push(E.envMapPMREM),x.push(E.envMapMaxLod),x.push(E.envMapSize),x.push(E.mapUv),x.push(E.alphaMapUv),x.push(E.lightMapUv),x.push(E.aoMapUv),x.push(E.bumpMapUv),x.push(E.normalMapUv),x.push(E.displacementMapUv),x.push(E.emissiveMapUv),x.push(E.metalnessMapUv),x.push(E.roughnessMapUv),x.push(E.anisotropyMapUv),x.push(E.clearcoatMapUv),x.push(E.clearcoatNormalMapUv),x.push(E.clearcoatRoughnessMapUv),x.push(E.diffuseRoughnessMapUv),x.push(E.iridescenceMapUv),x.push(E.iridescenceThicknessMapUv),x.push(E.sheenColorMapUv),x.push(E.sheenRoughnessMapUv),x.push(E.specularMapUv),x.push(E.specularColorMapUv),x.push(E.specularIntensityMapUv),x.push(E.transmissionMapUv),x.push(E.thicknessMapUv),x.push(E.combine),x.push(E.fogExp2),x.push(E.sizeAttenuation),x.push(E.morphTargetsCount),x.push(E.numSunLights),x.push(E.numDirLights),x.push(E.numPointLights),x.push(E.numSpotLights),x.push(E.numSpotLightMaps),x.push(E.numHemiLights),x.push(E.numRectAreaLights),x.push(E.numSunLightShadows),x.push(E.numDirLightShadows),x.push(E.numPointLightShadows),x.push(E.numSpotLightShadows),x.push(E.numSpotLightShadowsWithMaps),x.push(E.numLightProbes),x.push(E.numLightProbeGrids),x.push(E.shadowMapType),x.push(E.toneMapping),x.push(E.numClippingPlanes),x.push(E.numClipIntersection),x.push(E.depthPacking)}function g(x,E){if(o.disableAll(),E.instancing)o.enable(0);if(E.instancingColor)o.enable(1);if(E.instancingMorph)o.enable(2);if(E.matcap)o.enable(3);if(E.envMap)o.enable(4);if(E.normalMapObjectSpace)o.enable(5);if(E.normalMapTangentSpace)o.enable(6);if(E.clearcoat)o.enable(7);if(E.iridescence)o.enable(8);if(E.alphaTest)o.enable(9);if(E.vertexColors)o.enable(10);if(E.vertexAlphas)o.enable(11);if(E.vertexUv1s)o.enable(12);if(E.vertexUv2s)o.enable(13);if(E.vertexUv3s)o.enable(14);if(E.vertexTangents)o.enable(15);if(E.anisotropy)o.enable(16);if(E.alphaHash)o.enable(17);if(E.batching)o.enable(18);if(E.dispersion)o.enable(19);if(E.retroreflection)o.enable(24);if(E.diffuseRoughness)o.enable(25);if(E.batchingColor)o.enable(20);if(E.gradientMap)o.enable(21);if(E.packedNormalMap)o.enable(22);if(E.vertexNormals)o.enable(23);if(x.push(o.mask),o.disableAll(),E.fog)o.enable(0);if(E.useFog)o.enable(1);if(E.flatShading)o.enable(2);if(E.logarithmicDepthBuffer)o.enable(3);if(E.reversedDepthBuffer)o.enable(4);if(E.skinning)o.enable(5);if(E.morphTargets)o.enable(6);if(E.morphNormals)o.enable(7);if(E.morphColors)o.enable(8);if(E.premultipliedAlpha)o.enable(9);if(E.shadowMapEnabled)o.enable(10);if(E.doubleSided)o.enable(11);if(E.flipSided)o.enable(12);if(E.useDepthPacking)o.enable(13);if(E.dithering)o.enable(14);if(E.transmission)o.enable(15);if(E.sheen)o.enable(16);if(E.opaque)o.enable(17);if(E.pointsUvs)o.enable(18);if(E.decodeVideoTexture)o.enable(19);if(E.decodeVideoTextureEmissive)o.enable(20);if(E.alphaToCoverage)o.enable(21);if(E.numLightProbeGrids>0)o.enable(22);if(E.hasPositionAttribute)o.enable(23);x.push(o.mask)}function M(x){let E=d[x.type],R;if(E){let U=fi[E];R=ba.clone(U.uniforms)}else R=x.uniforms;return R}function b(x,E){let R=u.get(E);if(R!==void 0)++R.usedTimes;else R=new gM(e,E,x,s),c.push(R),u.set(E,R);return R}function y(x){if(--x.usedTimes===0){let E=c.indexOf(x);c[E]=c[c.length-1],c.pop(),u.delete(x.cacheKey),x.destroy()}}function v(x){a.remove(x)}function S(){a.dispose()}return{getParameters:p,getProgramCacheKey:_,getUniforms:M,acquireProgram:b,releaseProgram:y,releaseShaderCache:v,programs:c,dispose:S}}function vM(){let e=new WeakMap;function t(o){return e.has(o)}function n(o){let a=e.get(o);if(a===void 0)a={},e.set(o,a);return a}function i(o){e.delete(o)}function s(o,a,l){e.get(o)[a]=l}function r(){e=new WeakMap}return{has:t,get:n,remove:i,update:s,dispose:r}}function MM(e,t){if(e.groupOrder!==t.groupOrder)return e.groupOrder-t.groupOrder;else if(e.renderOrder!==t.renderOrder)return e.renderOrder-t.renderOrder;else if(e.material.id!==t.material.id)return e.material.id-t.material.id;else if(e.materialVariant!==t.materialVariant)return e.materialVariant-t.materialVariant;else if(e.z!==t.z)return e.z-t.z;else return e.id-t.id}function Gf(e,t){if(e.groupOrder!==t.groupOrder)return e.groupOrder-t.groupOrder;else if(e.renderOrder!==t.renderOrder)return e.renderOrder-t.renderOrder;else if(e.z!==t.z)return t.z-e.z;else return e.id-t.id}function Wf(){let e=[],t=0,n=[],i=[],s=[];function r(){t=0,n.length=0,i.length=0,s.length=0}function o(d){let f=0;if(d.isInstancedMesh)f+=2;if(d.isSkinnedMesh)f+=1;return f}function a(d,f,p,_,m,g){let M=e[t];if(M===void 0)M={id:d.id,object:d,geometry:f,material:p,materialVariant:o(d),groupOrder:_,renderOrder:d.renderOrder,z:m,group:g},e[t]=M;else M.id=d.id,M.object=d,M.geometry=f,M.material=p,M.materialVariant=o(d),M.groupOrder=_,M.renderOrder=d.renderOrder,M.z=m,M.group=g;return t++,M}function l(d,f,p,_,m,g,M){if(M.reversedDepth===!0)m=-m;let b=a(d,f,p,_,m,g);if(p.transmission>0)i.push(b);else if(p.transparent===!0)s.push(b);else n.push(b)}function c(d,f,p,_,m,g){let M=a(d,f,p,_,m,g);if(p.transmission>0)i.unshift(M);else if(p.transparent===!0)s.unshift(M);else n.unshift(M)}function u(d,f){if(n.length>1)n.sort(d||MM);if(i.length>1)i.sort(f||Gf);if(s.length>1)s.sort(f||Gf)}function h(){for(let d=t,f=e.length;d<f;d++){let p=e[d];if(p.id===null)break;p.id=null,p.object=null,p.geometry=null,p.material=null,p.group=null}}return{opaque:n,transmissive:i,transparent:s,init:r,push:l,unshift:c,finish:h,sort:u}}function SM(){let e=new WeakMap;function t(i,s){let r=e.get(i),o;if(r===void 0)o=new Wf,e.set(i,[o]);else if(s>=r.length)o=new Wf,r.push(o);else o=r[s];return o}function n(){e=new WeakMap}return{get:t,dispose:n}}function EM(){let e={};return{get:function(t){if(e[t.id]!==void 0)return e[t.id];let n;switch(t.type){case"SunLight":case"DirectionalLight":n={direction:new A,color:new Se};break;case"SpotLight":n={position:new A,direction:new A,color:new Se,distance:0,coneCos:0,penumbraCos:0,decay:0};break;case"PointLight":n={position:new A,color:new Se,distance:0,decay:0};break;case"HemisphereLight":n={direction:new A,skyColor:new Se,groundColor:new Se};break;case"RectAreaLight":n={color:new Se,position:new A,halfWidth:new A,halfHeight:new A};break}return e[t.id]=n,n}}}function bM(){let e={};return{get:function(t){if(e[t.id]!==void 0)return e[t.id];let n;switch(t.type){case"SunLight":case"DirectionalLight":n={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new De};break;case"SpotLight":n={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new De};break;case"PointLight":n={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new De,shadowCameraNear:1,shadowCameraFar:1000};break}return e[t.id]=n,n}}}var TM=0;function wM(e,t){return(t.castShadow?2:0)-(e.castShadow?2:0)+(t.map?1:0)-(e.map?1:0)}function AM(e){let t=new EM,n=bM(),i={version:0,hash:{sunLength:-1,directionalLength:-1,pointLength:-1,spotLength:-1,rectAreaLength:-1,hemiLength:-1,numSunShadows:-1,numDirectionalShadows:-1,numPointShadows:-1,numSpotShadows:-1,numSpotMaps:-1,numLightProbes:-1},ambient:[0,0,0],probe:[],sun:[],sunShadow:[],sunShadowMap:[],sunShadowMatrix:[],sunShadowCascade:[],directional:[],directionalShadow:[],directionalShadowMap:[],directionalShadowMatrix:[],spot:[],spotLightMap:[],spotShadow:[],spotShadowMap:[],spotLightMatrix:[],rectArea:[],rectAreaLTC1:null,rectAreaLTC2:null,point:[],pointShadow:[],pointShadowMap:[],pointShadowMatrix:[],hemi:[],numSpotLightShadowsWithMaps:0,numLightProbes:0};for(let c=0;c<9;c++)i.probe.push(new A);let s=new A,r=new Re,o=new Re;function a(c){let u=0,h=0,d=0;for(let B=0;B<9;B++)i.probe[B].set(0,0,0);let f=0,p=0,_=0,m=0,g=0,M=0,b=0,y=0,v=0,S=0,x=0,E=0,R=0,U=0;c.sort(wM);for(let B=0,J=c.length;B<J;B++){let I=c[B],{color:ee,intensity:K,distance:O}=I,ae=null;if(I.shadow&&I.shadow.map)if(I.shadow.map.texture.format===As)ae=I.shadow.map.texture;else ae=I.shadow.map.depthTexture||I.shadow.map.texture;if(I.isAmbientLight)u+=ee.r*K,h+=ee.g*K,d+=ee.b*K;else if(I.isLightProbe){for(let X=0;X<9;X++)i.probe[X].addScaledVector(I.sh.coefficients[X],K);U++}else if(I.isSunLight){let X=t.get(I);if(X.color.copy(I.color).multiplyScalar(I.intensity),I.castShadow){let G=I.shadow,ie=n.get(I);ie.shadowIntensity=G.intensity,ie.shadowBias=G.bias,ie.shadowNormalBias=G.normalBias,ie.shadowRadius=G.radius,ie.shadowMapSize.copy(G.mapSize).multiply(G.getFrameExtents()),i.sunShadow[p]=ie,i.sunShadowMap[p]=ae;let be=G.getViewportCount();for(let te=0;te<be;te++)i.sunShadowMatrix[_+te]=G.getMatrix(te),i.sunShadowCascade[_+te]=G._cascadeData[te];_+=be,p++}i.sun[f]=X,f++}else if(I.isDirectionalLight){let X=t.get(I);if(X.color.copy(I.color).multiplyScalar(I.intensity),I.castShadow){let G=I.shadow,ie=n.get(I);ie.shadowIntensity=G.intensity,ie.shadowBias=G.bias,ie.shadowNormalBias=G.normalBias,ie.shadowRadius=G.radius,ie.shadowMapSize=G.mapSize,i.directionalShadow[m]=ie,i.directionalShadowMap[m]=ae,i.directionalShadowMatrix[m]=I.shadow.matrix,v++}i.directional[m]=X,m++}else if(I.isSpotLight){let X=t.get(I);X.position.setFromMatrixPosition(I.matrixWorld),X.color.copy(ee).multiplyScalar(K),X.distance=O,X.coneCos=Math.cos(I.angle),X.penumbraCos=Math.cos(I.angle*(1-I.penumbra)),X.decay=I.decay,i.spot[M]=X;let G=I.shadow;if(I.map){if(i.spotLightMap[E]=I.map,E++,G.updateMatrices(I),I.castShadow)R++}if(i.spotLightMatrix[M]=G.matrix,I.castShadow){let ie=n.get(I);ie.shadowIntensity=G.intensity,ie.shadowBias=G.bias,ie.shadowNormalBias=G.normalBias,ie.shadowRadius=G.radius,ie.shadowMapSize=G.mapSize,i.spotShadow[M]=ie,i.spotShadowMap[M]=ae,x++}M++}else if(I.isRectAreaLight){let X=t.get(I);X.color.copy(ee).multiplyScalar(K),X.halfWidth.set(I.width*0.5,0,0),X.halfHeight.set(0,I.height*0.5,0),i.rectArea[b]=X,b++}else if(I.isPointLight){let X=t.get(I);if(X.color.copy(I.color).multiplyScalar(I.intensity),X.distance=I.distance,X.decay=I.decay,I.castShadow){let G=I.shadow,ie=n.get(I);ie.shadowIntensity=G.intensity,ie.shadowBias=G.bias,ie.shadowNormalBias=G.normalBias,ie.shadowRadius=G.radius,ie.shadowMapSize=G.mapSize,ie.shadowCameraNear=G.camera.near,ie.shadowCameraFar=G.camera.far,i.pointShadow[g]=ie,i.pointShadowMap[g]=ae,i.pointShadowMatrix[g]=I.shadow.matrix,S++}i.point[g]=X,g++}else if(I.isHemisphereLight){let X=t.get(I);X.skyColor.copy(I.color).multiplyScalar(K),X.groundColor.copy(I.groundColor).multiplyScalar(K),i.hemi[y]=X,y++}}if(b>0)if(e.has("OES_texture_float_linear")===!0)i.rectAreaLTC1=ve.LTC_FLOAT_1,i.rectAreaLTC2=ve.LTC_FLOAT_2;else i.rectAreaLTC1=ve.LTC_HALF_1,i.rectAreaLTC2=ve.LTC_HALF_2;i.ambient[0]=u,i.ambient[1]=h,i.ambient[2]=d;let P=i.hash;if(P.sunLength!==f||P.directionalLength!==m||P.pointLength!==g||P.spotLength!==M||P.rectAreaLength!==b||P.hemiLength!==y||P.numSunShadows!==p||P.numDirectionalShadows!==v||P.numPointShadows!==S||P.numSpotShadows!==x||P.numSpotMaps!==E||P.numLightProbes!==U)i.sun.length=f,i.directional.length=m,i.spot.length=M,i.rectArea.length=b,i.point.length=g,i.hemi.length=y,i.sunShadow.length=p,i.sunShadowMap.length=p,i.sunShadowMatrix.length=_,i.sunShadowCascade.length=_,i.directionalShadow.length=v,i.directionalShadowMap.length=v,i.directionalShadowMatrix.length=v,i.pointShadow.length=S,i.pointShadowMap.length=S,i.pointShadowMatrix.length=S,i.spotShadow.length=x,i.spotShadowMap.length=x,i.spotLightMatrix.length=x+E-R,i.spotLightMap.length=E,i.numSpotLightShadowsWithMaps=R,i.numLightProbes=U,P.sunLength=f,P.directionalLength=m,P.pointLength=g,P.spotLength=M,P.rectAreaLength=b,P.hemiLength=y,P.numSunShadows=p,P.numDirectionalShadows=v,P.numPointShadows=S,P.numSpotShadows=x,P.numSpotMaps=E,P.numLightProbes=U,i.version=TM++}function l(c,u){let h=0,d=0,f=0,p=0,_=0,m=0,g=u.matrixWorldInverse;for(let M=0,b=c.length;M<b;M++){let y=c[M];if(y.isSunLight){let v=i.sun[h];v.direction.setFromMatrixPosition(y.matrixWorld),v.direction.transformDirection(g),h++}else if(y.isDirectionalLight){let v=i.directional[d];v.direction.setFromMatrixPosition(y.matrixWorld),s.setFromMatrixPosition(y.target.matrixWorld),v.direction.sub(s),v.direction.transformDirection(g),d++}else if(y.isSpotLight){let v=i.spot[p];v.position.setFromMatrixPosition(y.matrixWorld),v.position.applyMatrix4(g),v.direction.setFromMatrixPosition(y.matrixWorld),s.setFromMatrixPosition(y.target.matrixWorld),v.direction.sub(s),v.direction.transformDirection(g),p++}else if(y.isRectAreaLight){let v=i.rectArea[_];v.position.setFromMatrixPosition(y.matrixWorld),v.position.applyMatrix4(g),o.identity(),r.copy(y.matrixWorld),r.premultiply(g),o.extractRotation(r),v.halfWidth.set(y.width*0.5,0,0),v.halfHeight.set(0,y.height*0.5,0),v.halfWidth.applyMatrix4(o),v.halfHeight.applyMatrix4(o),_++}else if(y.isPointLight){let v=i.point[f];v.position.setFromMatrixPosition(y.matrixWorld),v.position.applyMatrix4(g),f++}else if(y.isHemisphereLight){let v=i.hemi[m];v.direction.setFromMatrixPosition(y.matrixWorld),v.direction.transformDirection(g),m++}}}return{setup:a,setupView:l,state:i}}function Xf(e){let t=new AM(e),n=[],i=[],s=[];function r(h){u.camera=h,n.length=0,i.length=0,s.length=0}function o(h){if(h.isLightProbeGrid)s.push(h);else n.push(h)}function a(h){i.push(h)}function l(){t.setup(n),s.sort((h,d)=>h.priority-d.priority||h.id-d.id)}function c(h){t.setupView(n,h)}let u={lightsArray:n,shadowsArray:i,lightProbeGridArray:s,camera:null,lights:t,transmissionRenderTarget:{},textureUnits:0};return{init:r,state:u,setupLights:l,setupLightsView:c,pushLight:o,pushShadow:a}}function RM(e){let t=new WeakMap;function n(s,r=0){let o=t.get(s),a;if(o===void 0)a=new Xf(e),t.set(s,[a]);else if(r>=o.length)a=new Xf(e),o.push(a);else a=o[r];return a}function i(){t=new WeakMap}return{get:n,dispose:i}}var CM=`void main() {
	gl_Position = vec4( position, 1.0 );
}`,PM=`uniform sampler2D shadow_pass;
uniform vec2 resolution;
uniform float radius;
void main() {
	const float samples = float( VSM_SAMPLES );
	float mean = 0.0;
	float squared_mean = 0.0;
	float uvStride = samples <= 1.0 ? 0.0 : 2.0 / ( samples - 1.0 );
	float uvStart = samples <= 1.0 ? 0.0 : - 1.0;
	for ( float i = 0.0; i < samples; i ++ ) {
		float uvOffset = uvStart + i * uvStride;
		#ifdef HORIZONTAL_PASS
			vec2 distribution = texture2D( shadow_pass, ( gl_FragCoord.xy + vec2( uvOffset, 0.0 ) * radius ) / resolution ).rg;
			mean += distribution.x;
			squared_mean += distribution.y * distribution.y + distribution.x * distribution.x;
		#else
			float depth = texture2D( shadow_pass, ( gl_FragCoord.xy + vec2( 0.0, uvOffset ) * radius ) / resolution ).r;
			mean += depth;
			squared_mean += depth * depth;
		#endif
	}
	mean = mean / samples;
	squared_mean = squared_mean / samples;
	float std_dev = sqrt( max( 0.0, squared_mean - mean * mean ) );
	gl_FragColor = vec4( mean, std_dev, 0.0, 1.0 );
}`,IM=[new A(1,0,0),new A(-1,0,0),new A(0,1,0),new A(0,-1,0),new A(0,0,1),new A(0,0,-1)],LM=[new A(0,-1,0),new A(0,-1,0),new A(0,0,1),new A(0,0,-1),new A(0,-1,0),new A(0,-1,0)],qf=new Re,fo=new A,hu=new A;function NM(e,t,n){let i=new bs,s=new De,r=new De,o=new Pt,a=new Jc,l=new Qc,c={},u=n.maxTextureSize,h={[Ki]:pn,[pn]:Ki,[Kt]:Kt},d=new ni({defines:{VSM_SAMPLES:8},uniforms:{shadow_pass:{value:null},resolution:{value:new De},radius:{value:4}},vertexShader:CM,fragmentShader:PM}),f=d.clone();f.defines.HORIZONTAL_PASS=1;let p=new Ke;p.setAttribute("position",new Oe(new Float32Array([-1,-1,0.5,3,-1,0.5,-1,3,0.5]),3));let _=new Rt(p,d),m=this;this.enabled=!1,this.autoUpdate=!0,this.needsUpdate=!1,this.type=Xr;let g=this.type;this.render=function(S,x,E){if(m.enabled===!1)return;if(m.autoUpdate===!1&&m.needsUpdate===!1)return;if(S.length===0)return;if(this.type===Sd)Be("WebGLShadowMap: PCFSoftShadowMap has been removed. Using PCFShadowMap instead."),this.type=Xr;let R=e.getRenderTarget(),U=e.getActiveCubeFace(),P=e.getActiveMipmapLevel(),B=e.state;if(B.setBlending(Ts),B.buffers.depth.getReversed()===!0)B.buffers.color.setClear(0,0,0,0);else B.buffers.color.setClear(1,1,1,1);B.buffers.depth.setTest(!0),B.setScissorTest(!1);let J=g!==this.type;if(J)x.traverse(function(I){if(I.material)if(Array.isArray(I.material))I.material.forEach((ee)=>ee.needsUpdate=!0);else I.material.needsUpdate=!0});for(let I=0,ee=S.length;I<ee;I++){let K=S[I],O=K.shadow;if(O===void 0){Be("WebGLShadowMap:",K,"has no shadow.");continue}if(O.autoUpdate===!1&&O.needsUpdate===!1)continue;s.copy(O.mapSize);let ae=O.getFrameExtents();if(s.multiply(ae),r.copy(O.mapSize),s.x>u||s.y>u){if(s.x>u)r.x=Math.floor(u/ae.x),s.x=r.x*ae.x,O.mapSize.x=r.x;if(s.y>u)r.y=Math.floor(u/ae.y),s.y=r.y*ae.y,O.mapSize.y=r.y}let X=e.state.buffers.depth.getReversed();if(O.camera._reversedDepth=X,O.map===null||J===!0){if(O.map!==null){if(O.map.depthTexture!==null)O.map.depthTexture.dispose(),O.map.depthTexture=null;O.map.dispose()}if(this.type===ur){if(K.isPointLight){Be("WebGLShadowMap: VSM shadow maps are not supported for PointLights. Use PCF or BasicShadowMap instead.");continue}O.map=new Vn(s.x,s.y,{format:As,type:ci,minFilter:rn,magFilter:rn,generateMipmaps:!1}),O.map.texture.name=K.name+".shadowMap",O.map.depthTexture=new os(s.x,s.y,Ci),O.map.depthTexture.name=K.name+".shadowMapDepth",O.map.depthTexture.format=mr,O.map.depthTexture.compareFunction=null,O.map.depthTexture.minFilter=Cn,O.map.depthTexture.magFilter=Cn}else{if(K.isPointLight)O.map=new Ha(s.x),O.map.depthTexture=new Sa(s.x,ts);else O.map=new Vn(s.x,s.y),O.map.depthTexture=new os(s.x,s.y,ts);if(O.map.depthTexture.name=K.name+".shadowMap",O.map.depthTexture.format=mr,this.type===Xr)O.map.depthTexture.compareFunction=X?kc:Bc,O.map.depthTexture.minFilter=rn,O.map.depthTexture.magFilter=rn;else O.map.depthTexture.compareFunction=null,O.map.depthTexture.minFilter=Cn,O.map.depthTexture.magFilter=Cn}O.camera.updateProjectionMatrix()}if(O.map.isWebGLCubeRenderTarget!==!0&&(O.map.width!==s.x||O.map.height!==s.y))O.map.setSize(s.x,s.y);let G=O.map.isWebGLCubeRenderTarget?6:O.getViewportCount();if(K.isPointLight!==!0)O.updateMatrices(K,E);let ie=(O.camera.layers.mask&4294967294)!==0?O.camera.layers:E.layers;for(let be=0;be<G;be++){let te=O.getCamera(be);if(K.isPointLight){let{camera:re,matrix:ue}=O,Ce=K.distance||re.far;if(Ce!==re.far)re.far=Ce,re.updateProjectionMatrix();fo.setFromMatrixPosition(K.matrixWorld),re.position.copy(fo),hu.copy(re.position),hu.add(IM[be]),re.up.copy(LM[be]),re.lookAt(hu),re.updateMatrixWorld(),ue.makeTranslation(-fo.x,-fo.y,-fo.z),qf.multiplyMatrices(re.projectionMatrix,re.matrixWorldInverse),O._frustum.setFromProjectionMatrix(qf,re.coordinateSystem,re.reversedDepth)}if(O.map.isWebGLCubeRenderTarget)e.setRenderTarget(O.map,be),e.clear();else{if(be===0)e.setRenderTarget(O.map),e.clear();let re=O.getViewport(be);o.set(r.x*re.x,r.y*re.y,r.x*re.z,r.y*re.w),B.viewport(o)}i=O.getFrustum(be),y(x,E,te,K,ie,this.type)}if(O.isPointLightShadow!==!0&&this.type===ur)M(O,E);O.needsUpdate=!1}g=this.type,m.needsUpdate=!1,e.setRenderTarget(R,U,P)};function M(S,x){let E=t.update(_);if(d.defines.VSM_SAMPLES!==S.blurSamples)d.defines.VSM_SAMPLES=S.blurSamples,f.defines.VSM_SAMPLES=S.blurSamples,d.needsUpdate=!0,f.needsUpdate=!0;if(S.mapPass===null)S.mapPass=new Vn(s.x,s.y,{format:As,type:ci});else if(S.mapPass.width!==S.map.width||S.mapPass.height!==S.map.height)S.mapPass.setSize(S.map.width,S.map.height);d.uniforms.shadow_pass.value=S.map.depthTexture,d.uniforms.resolution.value.set(S.map.width,S.map.height),d.uniforms.radius.value=S.radius,e.setRenderTarget(S.mapPass),e.clear(),e.renderBufferDirect(x,null,E,d,_,null),f.uniforms.shadow_pass.value=S.mapPass.texture,f.uniforms.resolution.value.set(S.map.width,S.map.height),f.uniforms.radius.value=S.radius,e.setRenderTarget(S.map),e.clear(),e.renderBufferDirect(x,null,E,f,_,null)}function b(S,x,E,R){let U=null,P=E.isPointLight===!0?S.customDistanceMaterial:S.customDepthMaterial;if(P!==void 0)U=P;else if(U=E.isPointLight===!0?l:a,e.localClippingEnabled&&x.clipShadows===!0&&Array.isArray(x.clippingPlanes)&&x.clippingPlanes.length!==0||x.displacementMap&&x.displacementScale!==0||x.alphaMap&&x.alphaTest>0||x.map&&x.alphaTest>0||x.alphaToCoverage===!0){let B=U.uuid,J=x.uuid,I=c[B];if(I===void 0)I={},c[B]=I;let ee=I[J];if(ee===void 0)ee=U.clone(),I[J]=ee,x.addEventListener("dispose",v);U=ee}if(U.visible=x.visible,U.wireframe=x.wireframe,R===ur)U.side=x.shadowSide!==null?x.shadowSide:x.side;else U.side=x.shadowSide!==null?x.shadowSide:h[x.side];if(U.alphaMap=x.alphaMap,U.alphaTest=x.alphaToCoverage===!0?0.5:x.alphaTest,U.map=x.map,U.clipShadows=x.clipShadows,U.clippingPlanes=x.clippingPlanes,U.clipIntersection=x.clipIntersection,U.displacementMap=x.displacementMap,U.displacementScale=x.displacementScale,U.displacementBias=x.displacementBias,U.wireframeLinewidth=x.wireframeLinewidth,U.linewidth=x.linewidth,E.isPointLight===!0&&U.isMeshDistanceMaterial===!0){let B=e.properties.get(U);B.light=E}return U}function y(S,x,E,R,U,P){if(S.visible===!1)return;if(S.layers.test(U)&&(S.isMesh||S.isLine||S.isPoints)){if((S.castShadow||S.receiveShadow&&P===ur)&&(!S.frustumCulled||S.intersectsFrustum(i))){S.modelViewMatrix.multiplyMatrices(E.matrixWorldInverse,S.matrixWorld);let I=t.update(S),ee=S.material;if(Array.isArray(ee)){let K=I.groups;for(let O=0,ae=K.length;O<ae;O++){let X=K[O],G=ee[X.materialIndex];if(G&&G.visible){let ie=b(S,G,R,P);S.onBeforeShadow(e,S,x,E,I,ie,X),e.renderBufferDirect(E,null,I,ie,S,X),S.onAfterShadow(e,S,x,E,I,ie,X)}}}else if(ee.visible){let K=b(S,ee,R,P);S.onBeforeShadow(e,S,x,E,I,K,null),e.renderBufferDirect(E,null,I,K,S,null),S.onAfterShadow(e,S,x,E,I,K,null)}}}let J=S.children;for(let I=0,ee=J.length;I<ee;I++)y(J[I],x,E,R,U,P)}function v(S){S.target.removeEventListener("dispose",v);for(let E in c){let R=c[E],U=S.target.uuid;if(U in R)R[U].dispose(),delete R[U]}}}function UM(e,t){function n(){let N=!1,Q=new Pt,j=null,le=new Pt(0,0,0,0);return{setMask:function(ce){if(j!==ce&&!N)e.colorMask(ce,ce,ce,ce),j=ce},setLocked:function(ce){N=ce},setClear:function(ce,he,Me,we,me){if(me===!0)ce*=we,he*=we,Me*=we;if(Q.set(ce,he,Me,we),le.equals(Q)===!1)e.clearColor(ce,he,Me,we),le.copy(Q)},reset:function(){N=!1,j=null,le.set(-1,0,0,0)}}}function i(){let N=!1,Q=!1,j=null,le=null,ce=null;return{setReversed:function(he){if(Q!==he){let Me=t.get("EXT_clip_control");if(he)Me.clipControlEXT(Me.LOWER_LEFT_EXT,Me.ZERO_TO_ONE_EXT);else Me.clipControlEXT(Me.LOWER_LEFT_EXT,Me.NEGATIVE_ONE_TO_ONE_EXT);Q=he;let we=ce;ce=null,this.setClear(we)}},getReversed:function(){return Q},setTest:function(he){if(he)Te(e.DEPTH_TEST);else lt(e.DEPTH_TEST)},setMask:function(he){if(j!==he&&!N)e.depthMask(he),j=he},setFunc:function(he){if(Q)he=gf[he];if(le!==he){switch(he){case Gd:e.depthFunc(e.NEVER);break;case Wd:e.depthFunc(e.ALWAYS);break;case Xd:e.depthFunc(e.LESS);break;case ql:e.depthFunc(e.LEQUAL);break;case qd:e.depthFunc(e.EQUAL);break;case Yd:e.depthFunc(e.GEQUAL);break;case Zd:e.depthFunc(e.GREATER);break;case $d:e.depthFunc(e.NOTEQUAL);break;default:e.depthFunc(e.LEQUAL)}le=he}},setLocked:function(he){N=he},setClear:function(he){if(ce!==he){if(ce=he,Q)he=1-he;e.clearDepth(he)}},reset:function(){N=!1,j=null,le=null,ce=null,Q=!1}}}function s(){let N=!1,Q=null,j=null,le=null,ce=null,he=null,Me=null,we=null,me=null;return{setTest:function(de){if(!N)if(de)Te(e.STENCIL_TEST);else lt(e.STENCIL_TEST)},setMask:function(de){if(Q!==de&&!N)e.stencilMask(de),Q=de},setFunc:function(de,Ge,ge){if(j!==de||le!==Ge||ce!==ge)e.stencilFunc(de,Ge,ge),j=de,le=Ge,ce=ge},setOp:function(de,Ge,ge){if(he!==de||Me!==Ge||we!==ge)e.stencilOp(de,Ge,ge),he=de,Me=Ge,we=ge},setLocked:function(de){N=de},setClear:function(de){if(me!==de)e.clearStencil(de),me=de},reset:function(){N=!1,Q=null,j=null,le=null,ce=null,he=null,Me=null,we=null,me=null}}}let r=new n,o=new i,a=new s,l={},c=new WeakMap,u={},h={},d={},f=new WeakMap,p=[],_=null,m=!1,g=null,M=null,b=null,y=null,v=null,S=null,x=null,E=new Se(0,0,0),R=0,U=!1,P=null,B=null,J=null,I=null,ee=null,K=e.getParameter(e.MAX_COMBINED_TEXTURE_IMAGE_UNITS),O=!1,ae=0,X=e.getParameter(e.VERSION);if(X.indexOf("WebGL")!==-1)ae=parseFloat(/^WebGL (\d)/.exec(X)[1]),O=ae>=1;else if(X.indexOf("OpenGL ES")!==-1)ae=parseFloat(/^OpenGL ES (\d)/.exec(X)[1]),O=ae>=2;let G=null,ie={},be=e.getParameter(e.SCISSOR_BOX),te=e.getParameter(e.VIEWPORT),re=new Pt().fromArray(be),ue=new Pt().fromArray(te);function Ce(N,Q,j,le){let ce=new Uint8Array(4),he=e.createTexture();e.bindTexture(N,he),e.texParameteri(N,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(N,e.TEXTURE_MAG_FILTER,e.NEAREST);for(let Me=0;Me<j;Me++)if(N===e.TEXTURE_3D||N===e.TEXTURE_2D_ARRAY)e.texImage3D(Q,0,e.RGBA,1,1,le,0,e.RGBA,e.UNSIGNED_BYTE,ce);else e.texImage2D(Q+Me,0,e.RGBA,1,1,0,e.RGBA,e.UNSIGNED_BYTE,ce);return he}let Ne={};Ne[e.TEXTURE_2D]=Ce(e.TEXTURE_2D,e.TEXTURE_2D,1),Ne[e.TEXTURE_CUBE_MAP]=Ce(e.TEXTURE_CUBE_MAP,e.TEXTURE_CUBE_MAP_POSITIVE_X,6),Ne[e.TEXTURE_2D_ARRAY]=Ce(e.TEXTURE_2D_ARRAY,e.TEXTURE_2D_ARRAY,1,1),Ne[e.TEXTURE_3D]=Ce(e.TEXTURE_3D,e.TEXTURE_3D,1,1),r.setClear(0,0,0,1),o.setClear(1),a.setClear(0),Te(e.DEPTH_TEST),o.setFunc(ql),Ht(!1),At(Vl),Te(e.CULL_FACE),vt(Ts);function Te(N){if(u[N]!==!0)e.enable(N),u[N]=!0}function lt(N){if(u[N]!==!1)e.disable(N),u[N]=!1}function Qe(N,Q){if(d[N]!==Q){if(e.bindFramebuffer(N,Q),d[N]=Q,N===e.DRAW_FRAMEBUFFER)d[e.FRAMEBUFFER]=Q;if(N===e.FRAMEBUFFER)d[e.DRAW_FRAMEBUFFER]=Q;return!0}return!1}function Xe(N,Q){let j=p,le=!1;if(N){if(j=f.get(Q),j===void 0)j=[],f.set(Q,j);let ce=N.textures;if(j.length!==ce.length||j[0]!==e.COLOR_ATTACHMENT0){for(let he=0,Me=ce.length;he<Me;he++)j[he]=e.COLOR_ATTACHMENT0+he;j.length=ce.length,le=!0}}else if(j[0]!==e.BACK)j[0]=e.BACK,le=!0;if(le)e.drawBuffers(j)}function ht(N){if(_!==N)return e.useProgram(N),_=N,!0;return!1}let $e={[hr]:e.FUNC_ADD,[bd]:e.FUNC_SUBTRACT,[Td]:e.FUNC_REVERSE_SUBTRACT};$e[wd]=e.MIN,$e[Ad]=e.MAX;let _t={[Rd]:e.ZERO,[Cd]:e.ONE,[Pd]:e.SRC_COLOR,[Ld]:e.SRC_ALPHA,[Bd]:e.SRC_ALPHA_SATURATE,[Od]:e.DST_COLOR,[Ud]:e.DST_ALPHA,[Id]:e.ONE_MINUS_SRC_COLOR,[Nd]:e.ONE_MINUS_SRC_ALPHA,[Fd]:e.ONE_MINUS_DST_COLOR,[Dd]:e.ONE_MINUS_DST_ALPHA,[kd]:e.CONSTANT_COLOR,[Hd]:e.ONE_MINUS_CONSTANT_COLOR,[zd]:e.CONSTANT_ALPHA,[Vd]:e.ONE_MINUS_CONSTANT_ALPHA};function vt(N,Q,j,le,ce,he,Me,we,me,de){if(N===Ts){if(m===!0)lt(e.BLEND),m=!1;return}if(m===!1)Te(e.BLEND),m=!0;if(N!==Ed){if(N!==g||de!==U){if(M!==hr||v!==hr)e.blendEquation(e.FUNC_ADD),M=hr,v=hr;if(de)switch(N){case qr:e.blendFuncSeparate(e.ONE,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA);break;case Gl:e.blendFunc(e.ONE,e.ONE);break;case Wl:e.blendFuncSeparate(e.ZERO,e.ONE_MINUS_SRC_COLOR,e.ZERO,e.ONE);break;case Xl:e.blendFuncSeparate(e.DST_COLOR,e.ONE_MINUS_SRC_ALPHA,e.ZERO,e.ONE);break;default:Ze("WebGLState: Invalid blending: ",N);break}else switch(N){case qr:e.blendFuncSeparate(e.SRC_ALPHA,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA);break;case Gl:e.blendFuncSeparate(e.SRC_ALPHA,e.ONE,e.ONE,e.ONE);break;case Wl:Ze("WebGLState: SubtractiveBlending requires material.premultipliedAlpha = true");break;case Xl:Ze("WebGLState: MultiplyBlending requires material.premultipliedAlpha = true");break;default:Ze("WebGLState: Invalid blending: ",N);break}b=null,y=null,S=null,x=null,E.set(0,0,0),R=0,g=N,U=de}return}if(ce=ce||Q,he=he||j,Me=Me||le,Q!==M||ce!==v)e.blendEquationSeparate($e[Q],$e[ce]),M=Q,v=ce;if(j!==b||le!==y||he!==S||Me!==x)e.blendFuncSeparate(_t[j],_t[le],_t[he],_t[Me]),b=j,y=le,S=he,x=Me;if(we.equals(E)===!1||me!==R)e.blendColor(we.r,we.g,we.b,me),E.copy(we),R=me;g=N,U=!1}function Bt(N,Q){N.side===Kt?lt(e.CULL_FACE):Te(e.CULL_FACE);let j=N.side===pn;if(Q)j=!j;Ht(j),N.blending===qr&&N.transparent===!1?vt(Ts):vt(N.blending,N.blendEquation,N.blendSrc,N.blendDst,N.blendEquationAlpha,N.blendSrcAlpha,N.blendDstAlpha,N.blendColor,N.blendAlpha,N.premultipliedAlpha),o.setFunc(N.depthFunc),o.setTest(N.depthTest),o.setMask(N.depthWrite),r.setMask(N.colorWrite);let le=N.stencilWrite;if(a.setTest(le),le)a.setMask(N.stencilWriteMask),a.setFunc(N.stencilFunc,N.stencilRef,N.stencilFuncMask),a.setOp(N.stencilFail,N.stencilZFail,N.stencilZPass);Vt(N.polygonOffset,N.polygonOffsetFactor,N.polygonOffsetUnits),N.alphaToCoverage===!0?Te(e.SAMPLE_ALPHA_TO_COVERAGE):lt(e.SAMPLE_ALPHA_TO_COVERAGE)}function Ht(N){if(P!==N){if(N)e.frontFace(e.CW);else e.frontFace(e.CCW);P=N}}function At(N){if(N!==vd){if(Te(e.CULL_FACE),N!==B)if(N===Vl)e.cullFace(e.BACK);else if(N===Md)e.cullFace(e.FRONT);else e.cullFace(e.FRONT_AND_BACK)}else lt(e.CULL_FACE);B=N}function kt(N){if(N!==J){if(O)e.lineWidth(N);J=N}}function Vt(N,Q,j){if(N){if(Te(e.POLYGON_OFFSET_FILL),I!==Q||ee!==j){if(I=Q,ee=j,o.getReversed())Q=-Q,j=-j;e.polygonOffset(Q,j)}}else lt(e.POLYGON_OFFSET_FILL)}function zt(N){if(N)Te(e.SCISSOR_TEST);else lt(e.SCISSOR_TEST)}function Xt(N){if(N===void 0)N=e.TEXTURE0+K-1;if(G!==N)e.activeTexture(N),G=N}function F(N,Q,j){if(j===void 0)if(G===null)j=e.TEXTURE0+K-1;else j=G;let le=ie[j];if(le===void 0)le={type:void 0,texture:void 0},ie[j]=le;if(le.type!==N||le.texture!==Q){if(G!==j)e.activeTexture(j),G=j;e.bindTexture(N,Q||Ne[N]),le.type=N,le.texture=Q}}function Dt(){let N=ie[G];if(N!==void 0&&N.type!==void 0)e.bindTexture(N.type,null),N.type=void 0,N.texture=void 0}function it(){try{e.compressedTexImage2D(...arguments)}catch(N){Ze("WebGLState:",N)}}function Tt(){try{e.compressedTexImage3D(...arguments)}catch(N){Ze("WebGLState:",N)}}function pe(){try{e.texSubImage2D(...arguments)}catch(N){Ze("WebGLState:",N)}}function tt(){try{e.texSubImage3D(...arguments)}catch(N){Ze("WebGLState:",N)}}function Fe(){try{e.compressedTexSubImage2D(...arguments)}catch(N){Ze("WebGLState:",N)}}function Le(){try{e.compressedTexSubImage3D(...arguments)}catch(N){Ze("WebGLState:",N)}}function Mt(){try{e.texStorage2D(...arguments)}catch(N){Ze("WebGLState:",N)}}function C(){try{e.texStorage3D(...arguments)}catch(N){Ze("WebGLState:",N)}}function T(){try{e.texImage2D(...arguments)}catch(N){Ze("WebGLState:",N)}}function L(){try{e.texImage3D(...arguments)}catch(N){Ze("WebGLState:",N)}}function W(N){if(h[N]!==void 0)return h[N];else return e.getParameter(N)}function z(N,Q){if(h[N]!==Q)e.pixelStorei(N,Q),h[N]=Q}function ne(N){if(re.equals(N)===!1)e.scissor(N.x,N.y,N.z,N.w),re.copy(N)}function oe(N){if(ue.equals(N)===!1)e.viewport(N.x,N.y,N.z,N.w),ue.copy(N)}function q(N,Q){let j=c.get(Q);if(j===void 0)j=new WeakMap,c.set(Q,j);let le=j.get(N);if(le===void 0)le=e.getUniformBlockIndex(Q,N.name),e.uniformBlockBinding(Q,le,le),j.set(N,le)}function Y(N,Q,j){let ce=c.get(Q).get(N);if(l[ce]!==j)e.bindBufferBase(e.UNIFORM_BUFFER,ce,j),l[ce]=j}function se(){e.disable(e.BLEND),e.disable(e.CULL_FACE),e.disable(e.DEPTH_TEST),e.disable(e.POLYGON_OFFSET_FILL),e.disable(e.SCISSOR_TEST),e.disable(e.STENCIL_TEST),e.disable(e.SAMPLE_ALPHA_TO_COVERAGE),e.blendEquation(e.FUNC_ADD),e.blendFunc(e.ONE,e.ZERO),e.blendFuncSeparate(e.ONE,e.ZERO,e.ONE,e.ZERO),e.blendColor(0,0,0,0),e.colorMask(!0,!0,!0,!0),e.clearColor(0,0,0,0),e.depthMask(!0),e.depthFunc(e.LESS),o.setReversed(!1),e.clearDepth(1),e.stencilMask(4294967295),e.stencilFunc(e.ALWAYS,0,4294967295),e.stencilOp(e.KEEP,e.KEEP,e.KEEP),e.clearStencil(0),e.cullFace(e.BACK),e.frontFace(e.CCW),e.polygonOffset(0,0),e.activeTexture(e.TEXTURE0),e.bindFramebuffer(e.FRAMEBUFFER,null),e.bindFramebuffer(e.DRAW_FRAMEBUFFER,null),e.bindFramebuffer(e.READ_FRAMEBUFFER,null),e.useProgram(null),e.lineWidth(1),e.scissor(0,0,e.canvas.width,e.canvas.height),e.viewport(0,0,e.canvas.width,e.canvas.height),e.pixelStorei(e.PACK_ALIGNMENT,4),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,!1),e.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!1),e.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,e.BROWSER_DEFAULT_WEBGL),e.pixelStorei(e.PACK_ROW_LENGTH,0),e.pixelStorei(e.PACK_SKIP_PIXELS,0),e.pixelStorei(e.PACK_SKIP_ROWS,0),e.pixelStorei(e.UNPACK_ROW_LENGTH,0),e.pixelStorei(e.UNPACK_IMAGE_HEIGHT,0),e.pixelStorei(e.UNPACK_SKIP_PIXELS,0),e.pixelStorei(e.UNPACK_SKIP_ROWS,0),e.pixelStorei(e.UNPACK_SKIP_IMAGES,0),u={},h={},G=null,ie={},d={},l={},f=new WeakMap,p=[],_=null,m=!1,g=null,M=null,b=null,y=null,v=null,S=null,x=null,E=new Se(0,0,0),R=0,U=!1,P=null,B=null,J=null,I=null,ee=null,re.set(0,0,e.canvas.width,e.canvas.height),ue.set(0,0,e.canvas.width,e.canvas.height),r.reset(),o.reset(),a.reset()}return{buffers:{color:r,depth:o,stencil:a},enable:Te,disable:lt,bindFramebuffer:Qe,drawBuffers:Xe,useProgram:ht,setBlending:vt,setMaterial:Bt,setFlipSided:Ht,setCullFace:At,setLineWidth:kt,setPolygonOffset:Vt,setScissorTest:zt,activeTexture:Xt,bindTexture:F,unbindTexture:Dt,compressedTexImage2D:it,compressedTexImage3D:Tt,texImage2D:T,texImage3D:L,pixelStorei:z,getParameter:W,updateUBOMapping:q,uniformBlockBinding:Y,texStorage2D:Mt,texStorage3D:C,texSubImage2D:pe,texSubImage3D:tt,compressedTexSubImage2D:Fe,compressedTexSubImage3D:Le,scissor:ne,viewport:oe,reset:se}}function DM(e,t,n,i,s,r,o){let a=t.has("WEBGL_multisampled_render_to_texture")?t.get("WEBGL_multisampled_render_to_texture"):null,l=typeof navigator>"u"?!1:/OculusBrowser/g.test(navigator.userAgent),c=new De,u=new WeakMap,h=new Set,d,f=new WeakMap,p=new Set,_=new FinalizationRegistry((C)=>p.delete(C)),m=!1;try{m=typeof OffscreenCanvas<"u"&&new OffscreenCanvas(1,1).getContext("2d")!==null}catch(C){}function g(C,T){return m?new OffscreenCanvas(C,T):lr("canvas")}function M(C,T,L){let W=1,z=Mt(C);if(z.width>L||z.height>L)W=L/Math.max(z.width,z.height);if(W<1)if(typeof HTMLImageElement<"u"&&C instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&C instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&C instanceof ImageBitmap||typeof VideoFrame<"u"&&C instanceof VideoFrame){let ne=Math.floor(W*z.width),oe=Math.floor(W*z.height);if(d===void 0)d=g(ne,oe);let q=T?g(ne,oe):d;return q.width=ne,q.height=oe,q.getContext("2d").drawImage(C,0,0,ne,oe),Be("WebGLRenderer: Texture has been resized from ("+z.width+"x"+z.height+") to ("+ne+"x"+oe+")."),q}else{if("data"in C)Be("WebGLRenderer: Image in DataTexture is too big ("+z.width+"x"+z.height+").");return C}return C}function b(C){return C.generateMipmaps}function y(C){e.generateMipmap(C)}function v(C){if(C.isWebGLCubeRenderTarget)return e.TEXTURE_CUBE_MAP;if(C.isWebGL3DRenderTarget)return e.TEXTURE_3D;if(C.isWebGLArrayRenderTarget||C.isCompressedArrayTexture)return e.TEXTURE_2D_ARRAY;return e.TEXTURE_2D}function S(C,T,L,W,z,ne=!1){if(C!==null){if(e[C]!==void 0)return e[C];Be("WebGLRenderer: Attempt to use non-existing WebGL internal format '"+C+"'")}let oe;if(W){if(oe=t.get("EXT_texture_norm16"),!oe)Be("WebGLRenderer: Unable to use normalized textures without EXT_texture_norm16 extension")}let q=T;if(T===e.RED){if(L===e.FLOAT)q=e.R32F;if(L===e.HALF_FLOAT)q=e.R16F;if(L===e.UNSIGNED_BYTE)q=e.R8;if(L===e.UNSIGNED_SHORT&&oe)q=oe.R16_EXT;if(L===e.SHORT&&oe)q=oe.R16_SNORM_EXT}if(T===e.RED_INTEGER){if(L===e.UNSIGNED_BYTE)q=e.R8UI;if(L===e.UNSIGNED_SHORT)q=e.R16UI;if(L===e.UNSIGNED_INT)q=e.R32UI;if(L===e.BYTE)q=e.R8I;if(L===e.SHORT)q=e.R16I;if(L===e.INT)q=e.R32I}if(T===e.RG){if(L===e.FLOAT)q=e.RG32F;if(L===e.HALF_FLOAT)q=e.RG16F;if(L===e.UNSIGNED_BYTE)q=e.RG8;if(L===e.UNSIGNED_SHORT&&oe)q=oe.RG16_EXT;if(L===e.SHORT&&oe)q=oe.RG16_SNORM_EXT}if(T===e.RG_INTEGER){if(L===e.UNSIGNED_BYTE)q=e.RG8UI;if(L===e.UNSIGNED_SHORT)q=e.RG16UI;if(L===e.UNSIGNED_INT)q=e.RG32UI;if(L===e.BYTE)q=e.RG8I;if(L===e.SHORT)q=e.RG16I;if(L===e.INT)q=e.RG32I}if(T===e.RGB_INTEGER){if(L===e.UNSIGNED_BYTE)q=e.RGB8UI;if(L===e.UNSIGNED_SHORT)q=e.RGB16UI;if(L===e.UNSIGNED_INT)q=e.RGB32UI;if(L===e.BYTE)q=e.RGB8I;if(L===e.SHORT)q=e.RGB16I;if(L===e.INT)q=e.RGB32I}if(T===e.RGBA_INTEGER){if(L===e.UNSIGNED_BYTE)q=e.RGBA8UI;if(L===e.UNSIGNED_SHORT)q=e.RGBA16UI;if(L===e.UNSIGNED_INT)q=e.RGBA32UI;if(L===e.BYTE)q=e.RGBA8I;if(L===e.SHORT)q=e.RGBA16I;if(L===e.INT)q=e.RGBA32I}if(T===e.RGB){if(L===e.UNSIGNED_SHORT&&oe)q=oe.RGB16_EXT;if(L===e.SHORT&&oe)q=oe.RGB16_SNORM_EXT;if(L===e.UNSIGNED_INT_5_9_9_9_REV)q=e.RGB9_E5;if(L===e.UNSIGNED_INT_10F_11F_11F_REV)q=e.R11F_G11F_B10F}if(T===e.RGBA){let Y=ne?Fc:st.getTransfer(z);if(L===e.FLOAT)q=e.RGBA32F;if(L===e.HALF_FLOAT)q=e.RGBA16F;if(L===e.UNSIGNED_BYTE)q=Y===Ut?e.SRGB8_ALPHA8:e.RGBA8;if(L===e.UNSIGNED_SHORT&&oe)q=oe.RGBA16_EXT;if(L===e.SHORT&&oe)q=oe.RGBA16_SNORM_EXT;if(L===e.UNSIGNED_SHORT_4_4_4_4)q=e.RGBA4;if(L===e.UNSIGNED_SHORT_5_5_5_1)q=e.RGB5_A1}if(q===e.R16F||q===e.R32F||q===e.RG16F||q===e.RG32F||q===e.RGBA16F||q===e.RGBA32F)t.get("EXT_color_buffer_float");return q}function x(C,T){let L;if(C){if(T===null||T===ts||T===ws)L=e.DEPTH24_STENCIL8;else if(T===Ci)L=e.DEPTH32F_STENCIL8;else if(T===Zr)L=e.DEPTH24_STENCIL8,Be("DepthTexture: 16 bit depth attachment is not supported with stencil. Using 24-bit attachment.")}else if(T===null||T===ts||T===ws)L=e.DEPTH_COMPONENT24;else if(T===Ci)L=e.DEPTH_COMPONENT32F;else if(T===Zr)L=e.DEPTH_COMPONENT16;return L}function E(C,T){if(b(C)===!0||C.isFramebufferTexture&&C.minFilter!==Cn&&C.minFilter!==rn)return Math.log2(Math.max(T.width,T.height))+1;else if(C.mipmaps.length>0)return C.mipmaps.length;else if(C.isCompressedTexture&&Array.isArray(C.image))return T.mipmaps.length;else return 1}function R(C){let T=new WeakRef(C);i.get(C).__ref=T,p.add(T),_.register(C,T,T)}function U(C){let T=i.get(C).__ref;if(T===void 0)return;p.delete(T),_.unregister(T)}function P(C){J(C.target)}function B(C){I(C.target)}function J(C){if(C.removeEventListener("dispose",P),U(C),K(C),C.isVideoTexture)u.delete(C);if(C.isHTMLTexture)h.delete(C)}function I(C){C.removeEventListener("dispose",B),U(C),ae(C)}function ee(){for(let C of p){let T=C.deref();if(T===void 0)continue;if(T.isRenderTarget===!0)I(T);else J(T)}p.clear(),h.clear()}function K(C){let T=i.get(C);if(T.__webglInit===void 0)return;let L=C.source,W=f.get(L);if(W){let z=W[T.__cacheKey];if(z.usedTimes--,z.usedTimes===0)O(C);if(Object.keys(W).length===0)f.delete(L)}i.remove(C)}function O(C){let T=i.get(C);e.deleteTexture(T.__webglTexture);let L=C.source,W=f.get(L);delete W[T.__cacheKey],o.memory.textures--}function ae(C){let T=i.get(C);if(T.__depthDisposeCallback)T.__depthDisposeCallback();let L=C.depthTexture;if(L&&L.renderTarget===C)J(L);if(C.isWebGLCubeRenderTarget)for(let z=0;z<6;z++){if(Array.isArray(T.__webglFramebuffer[z]))for(let ne=0;ne<T.__webglFramebuffer[z].length;ne++)e.deleteFramebuffer(T.__webglFramebuffer[z][ne]);else e.deleteFramebuffer(T.__webglFramebuffer[z]);if(T.__webglDepthbuffer)e.deleteRenderbuffer(T.__webglDepthbuffer[z])}else{if(Array.isArray(T.__webglFramebuffer))for(let z=0;z<T.__webglFramebuffer.length;z++)e.deleteFramebuffer(T.__webglFramebuffer[z]);else e.deleteFramebuffer(T.__webglFramebuffer);if(T.__webglDepthbuffer)e.deleteRenderbuffer(T.__webglDepthbuffer);if(T.__webglMultisampledFramebuffer)e.deleteFramebuffer(T.__webglMultisampledFramebuffer);if(T.__webglColorRenderbuffer){for(let z=0;z<T.__webglColorRenderbuffer.length;z++)if(T.__webglColorRenderbuffer[z])e.deleteRenderbuffer(T.__webglColorRenderbuffer[z])}if(T.__webglDepthRenderbuffer)e.deleteRenderbuffer(T.__webglDepthRenderbuffer)}let W=C.textures;for(let z=0,ne=W.length;z<ne;z++){let oe=i.get(W[z]);if(oe.__webglTexture)e.deleteTexture(oe.__webglTexture),o.memory.textures--;i.remove(W[z])}i.remove(C)}let X=0;function G(){X=0}function ie(){return X}function be(C){X=C}function te(){let C=X;if(C>=s.maxTextures)Be("WebGLTextures: Trying to use "+(C+1)+" texture units while this GPU supports only "+s.maxTextures);return X+=1,C}function re(C){let T=[];return T.push(C.wrapS),T.push(C.wrapT),T.push(C.wrapR||0),T.push(C.magFilter),T.push(C.minFilter),T.push(C.anisotropy),T.push(C.internalFormat),T.push(C.format),T.push(C.type),T.push(C.generateMipmaps),T.push(C.mipmapsAutoUpdate),T.push(C.premultiplyAlpha),T.push(C.flipY),T.push(C.unpackAlignment),T.push(C.colorSpace),T.join()}function ue(C,T){let L=i.get(C);if(C.isVideoTexture)Fe(C);if(C.isRenderTargetTexture===!1&&C.isExternalTexture!==!0&&C.version>0&&L.__version!==C.version){let W=C.image;if(W===null)Be("WebGLRenderer: Texture marked for update but no image data found.");else if(W.complete===!1)Be("WebGLRenderer: Texture marked for update but image is incomplete");else{Bt(L,C,T);return}}else if(C.isExternalTexture)L.__webglTexture=C.sourceTexture?C.sourceTexture:null;n.bindTexture(e.TEXTURE_2D,L.__webglTexture,e.TEXTURE0+T)}function Ce(C,T){let L=i.get(C);if(C.isRenderTargetTexture===!1&&C.version>0&&L.__version!==C.version){Bt(L,C,T);return}else if(C.isExternalTexture)L.__webglTexture=C.sourceTexture?C.sourceTexture:null;n.bindTexture(e.TEXTURE_2D_ARRAY,L.__webglTexture,e.TEXTURE0+T)}function Ne(C,T){let L=i.get(C);if(C.isRenderTargetTexture===!1&&C.version>0&&L.__version!==C.version){Bt(L,C,T);return}n.bindTexture(e.TEXTURE_3D,L.__webglTexture,e.TEXTURE0+T)}function Te(C,T){let L=i.get(C);if(C.version>0&&L.__version!==C.version){Ht(L,C,T);return}n.bindTexture(e.TEXTURE_CUBE_MAP,L.__webglTexture,e.TEXTURE0+T)}let lt={[Ji]:e.REPEAT,[Qi]:e.CLAMP_TO_EDGE,[fr]:e.MIRRORED_REPEAT},Qe={[Cn]:e.NEAREST,[pr]:e.NEAREST_MIPMAP_NEAREST,[Ri]:e.NEAREST_MIPMAP_LINEAR,[rn]:e.LINEAR,[es]:e.LINEAR_MIPMAP_NEAREST,[Pn]:e.LINEAR_MIPMAP_LINEAR},Xe={[lf]:e.NEVER,[Hc]:e.ALWAYS,[cf]:e.LESS,[Bc]:e.LEQUAL,[uf]:e.EQUAL,[kc]:e.GEQUAL,[hf]:e.GREATER,[df]:e.NOTEQUAL};function ht(C,T){if(T.type===Ci&&t.has("OES_texture_float_linear")===!1&&(T.magFilter===rn||T.magFilter===es||T.magFilter===Ri||T.magFilter===Pn||T.minFilter===rn||T.minFilter===es||T.minFilter===Ri||T.minFilter===Pn))Be("WebGLRenderer: Unable to use linear filtering with floating point textures. OES_texture_float_linear not supported on this device.");if(e.texParameteri(C,e.TEXTURE_WRAP_S,lt[T.wrapS]),e.texParameteri(C,e.TEXTURE_WRAP_T,lt[T.wrapT]),C===e.TEXTURE_3D||C===e.TEXTURE_2D_ARRAY)e.texParameteri(C,e.TEXTURE_WRAP_R,lt[T.wrapR]);if(e.texParameteri(C,e.TEXTURE_MAG_FILTER,Qe[T.magFilter]),e.texParameteri(C,e.TEXTURE_MIN_FILTER,Qe[T.minFilter]),T.compareFunction)e.texParameteri(C,e.TEXTURE_COMPARE_MODE,e.COMPARE_REF_TO_TEXTURE),e.texParameteri(C,e.TEXTURE_COMPARE_FUNC,Xe[T.compareFunction]);if(t.has("EXT_texture_filter_anisotropic")===!0){if(T.magFilter===Cn)return;if(T.minFilter!==Ri&&T.minFilter!==Pn)return;if(T.type===Ci&&t.has("OES_texture_float_linear")===!1)return;if(T.anisotropy>1||i.get(T).__currentAnisotropy){let L=t.get("EXT_texture_filter_anisotropic");e.texParameterf(C,L.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(T.anisotropy,s.getMaxAnisotropy())),i.get(T).__currentAnisotropy=T.anisotropy}}}function $e(C,T){let L=!1;if(C.__webglInit===void 0)C.__webglInit=!0,T.addEventListener("dispose",P),R(T);let W=T.source,z=f.get(W);if(z===void 0)z={},f.set(W,z);let ne=re(T);if(ne!==C.__cacheKey){if(z[ne]===void 0)z[ne]={texture:e.createTexture(),usedTimes:0},o.memory.textures++,L=!0;z[ne].usedTimes++;let oe=z[C.__cacheKey];if(oe!==void 0){if(z[C.__cacheKey].usedTimes--,oe.usedTimes===0)O(T)}C.__cacheKey=ne,C.__webglTexture=z[ne].texture}return L}function _t(C,T,L){return Math.floor(Math.floor(C/L)/T)}function vt(C,T,L,W){let ne=C.updateRanges;if(ne.length===0)n.texSubImage2D(e.TEXTURE_2D,0,0,0,T.width,T.height,L,W,T.data);else{ne.sort((N,Q)=>N.start-Q.start);let oe=0;for(let N=1;N<ne.length;N++){let Q=ne[oe],j=ne[N],le=Q.start+Q.count,ce=_t(j.start,T.width,4),he=_t(Q.start,T.width,4);if(j.start<=le+1&&ce===he&&_t(j.start+j.count-1,T.width,4)===ce)Q.count=Math.max(Q.count,j.start+j.count-Q.start);else++oe,ne[oe]=j}ne.length=oe+1;let q=n.getParameter(e.UNPACK_ROW_LENGTH),Y=n.getParameter(e.UNPACK_SKIP_PIXELS),se=n.getParameter(e.UNPACK_SKIP_ROWS);n.pixelStorei(e.UNPACK_ROW_LENGTH,T.width);for(let N=0,Q=ne.length;N<Q;N++){let j=ne[N],le=Math.floor(j.start/4),ce=Math.ceil(j.count/4),he=le%T.width,Me=Math.floor(le/T.width),we=ce,me=1;n.pixelStorei(e.UNPACK_SKIP_PIXELS,he),n.pixelStorei(e.UNPACK_SKIP_ROWS,Me),n.texSubImage2D(e.TEXTURE_2D,0,he,Me,we,1,L,W,T.data)}C.clearUpdateRanges(),n.pixelStorei(e.UNPACK_ROW_LENGTH,q),n.pixelStorei(e.UNPACK_SKIP_PIXELS,Y),n.pixelStorei(e.UNPACK_SKIP_ROWS,se)}}function Bt(C,T,L){let W=e.TEXTURE_2D;if(T.isDataArrayTexture||T.isCompressedArrayTexture)W=e.TEXTURE_2D_ARRAY;if(T.isData3DTexture)W=e.TEXTURE_3D;let z=$e(C,T),ne=T.source;n.bindTexture(W,C.__webglTexture,e.TEXTURE0+L);let oe=i.get(ne);if(ne.version!==oe.__version||z===!0){if(n.activeTexture(e.TEXTURE0+L),(typeof ImageBitmap<"u"&&T.image instanceof ImageBitmap)===!1){let me=st.getPrimaries(st.workingColorSpace),de=T.colorSpace===Pi?null:st.getPrimaries(T.colorSpace),Ge=T.colorSpace===Pi||me===de?e.NONE:e.BROWSER_DEFAULT_WEBGL;n.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,T.flipY),n.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,T.premultiplyAlpha),n.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,Ge)}n.pixelStorei(e.UNPACK_ALIGNMENT,T.unpackAlignment);let Y=M(T.image,!1,s.maxTextureSize);Y=Le(T,Y);let se=r.convert(T.format,T.colorSpace),N=r.convert(T.type),Q=S(T.internalFormat,se,N,T.normalized,T.colorSpace,T.isVideoTexture);ht(W,T);let j,le=T.mipmaps,ce=T.isVideoTexture!==!0,he=oe.__version===void 0||z===!0,Me=ne.dataReady,we=E(T,Y);if(T.isDepthTexture){if(Q=x(T.format===ns,T.type),he)if(ce)n.texStorage2D(e.TEXTURE_2D,1,Q,Y.width,Y.height);else n.texImage2D(e.TEXTURE_2D,0,Q,Y.width,Y.height,0,se,N,null)}else if(T.isDataTexture)if(le.length>0){if(ce&&he)n.texStorage2D(e.TEXTURE_2D,we,Q,le[0].width,le[0].height);for(let me=0,de=le.length;me<de;me++)if(j=le[me],ce){if(Me)n.texSubImage2D(e.TEXTURE_2D,me,0,0,j.width,j.height,se,N,j.data)}else n.texImage2D(e.TEXTURE_2D,me,Q,j.width,j.height,0,se,N,j.data);T.generateMipmaps=!1}else if(ce){if(he)n.texStorage2D(e.TEXTURE_2D,we,Q,Y.width,Y.height);if(Me)vt(T,Y,se,N)}else n.texImage2D(e.TEXTURE_2D,0,Q,Y.width,Y.height,0,se,N,Y.data);else if(T.isCompressedTexture)if(T.isCompressedArrayTexture){if(ce&&he)n.texStorage3D(e.TEXTURE_2D_ARRAY,we,Q,le[0].width,le[0].height,Y.depth);for(let me=0,de=le.length;me<de;me++)if(j=le[me],T.format!==Qn)if(se!==null)if(ce){if(Me)if(T.layerUpdates.size>0){let Ge=cu(j.width,j.height,T.format,T.type);for(let ge of T.layerUpdates){let je=j.data.subarray(ge*Ge/j.data.BYTES_PER_ELEMENT,(ge+1)*Ge/j.data.BYTES_PER_ELEMENT);n.compressedTexSubImage3D(e.TEXTURE_2D_ARRAY,me,0,0,ge,j.width,j.height,1,se,je)}}else n.compressedTexSubImage3D(e.TEXTURE_2D_ARRAY,me,0,0,0,j.width,j.height,Y.depth,se,j.data)}else n.compressedTexImage3D(e.TEXTURE_2D_ARRAY,me,Q,j.width,j.height,Y.depth,0,j.data,0,0);else Be("WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()");else if(ce){if(Me)n.texSubImage3D(e.TEXTURE_2D_ARRAY,me,0,0,0,j.width,j.height,Y.depth,se,N,j.data)}else n.texImage3D(e.TEXTURE_2D_ARRAY,me,Q,j.width,j.height,Y.depth,0,se,N,j.data);if(T.layerUpdates.size>0)T.clearLayerUpdates()}else{if(ce&&he)n.texStorage2D(e.TEXTURE_2D,we,Q,le[0].width,le[0].height);for(let me=0,de=le.length;me<de;me++)if(j=le[me],T.format!==Qn)if(se!==null)if(ce){if(Me)n.compressedTexSubImage2D(e.TEXTURE_2D,me,0,0,j.width,j.height,se,j.data)}else n.compressedTexImage2D(e.TEXTURE_2D,me,Q,j.width,j.height,0,j.data);else Be("WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()");else if(ce){if(Me)n.texSubImage2D(e.TEXTURE_2D,me,0,0,j.width,j.height,se,N,j.data)}else n.texImage2D(e.TEXTURE_2D,me,Q,j.width,j.height,0,se,N,j.data)}else if(T.isDataArrayTexture)if(ce){if(he)n.texStorage3D(e.TEXTURE_2D_ARRAY,we,Q,Y.width,Y.height,Y.depth);if(Me)if(T.layerUpdates.size>0){let me=cu(Y.width,Y.height,T.format,T.type);for(let de of T.layerUpdates){let Ge=Y.data.subarray(de*me/Y.data.BYTES_PER_ELEMENT,(de+1)*me/Y.data.BYTES_PER_ELEMENT);n.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,0,de,Y.width,Y.height,1,se,N,Ge)}T.clearLayerUpdates()}else n.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,0,0,Y.width,Y.height,Y.depth,se,N,Y.data)}else n.texImage3D(e.TEXTURE_2D_ARRAY,0,Q,Y.width,Y.height,Y.depth,0,se,N,Y.data);else if(T.isData3DTexture)if(ce){if(he)n.texStorage3D(e.TEXTURE_3D,we,Q,Y.width,Y.height,Y.depth);if(Me)n.texSubImage3D(e.TEXTURE_3D,0,0,0,0,Y.width,Y.height,Y.depth,se,N,Y.data)}else n.texImage3D(e.TEXTURE_3D,0,Q,Y.width,Y.height,Y.depth,0,se,N,Y.data);else if(T.isFramebufferTexture){if(he)if(ce)n.texStorage2D(e.TEXTURE_2D,we,Q,Y.width,Y.height);else{let me=Y.width,de=Y.height;for(let Ge=0;Ge<we;Ge++)n.texImage2D(e.TEXTURE_2D,Ge,Q,me,de,0,se,N,null),me>>=1,de>>=1}}else if(T.isHTMLTexture){if("texElementImage2D"in e){let me=e.canvas;if(!me.hasAttribute("layoutsubtree"))me.setAttribute("layoutsubtree","true");if(Y.parentNode!==me){me.appendChild(Y),h.add(T),me.onpaint=(de)=>{let Ge=de.changedElements;for(let ge of h)if(Ge.includes(ge.image))ge.needsUpdate=!0},me.requestPaint();return}if(e.texElementImage2D.length===3)e.texElementImage2D(e.TEXTURE_2D,e.RGBA8,Y);else{let{RGBA:Ge,RGBA:ge,UNSIGNED_BYTE:je}=e;e.texElementImage2D(e.TEXTURE_2D,0,Ge,ge,je,Y)}e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE)}}else if(le.length>0){if(ce&&he){let me=Mt(le[0]);n.texStorage2D(e.TEXTURE_2D,we,Q,me.width,me.height)}for(let me=0,de=le.length;me<de;me++)if(j=le[me],ce){if(Me)n.texSubImage2D(e.TEXTURE_2D,me,0,0,se,N,j)}else n.texImage2D(e.TEXTURE_2D,me,Q,se,N,j);T.generateMipmaps=!1}else if(ce){if(he){let me=Mt(Y);n.texStorage2D(e.TEXTURE_2D,we,Q,me.width,me.height)}if(Me)n.texSubImage2D(e.TEXTURE_2D,0,0,0,se,N,Y)}else n.texImage2D(e.TEXTURE_2D,0,Q,se,N,Y);if(b(T)&&T.mipmapsAutoUpdate===!0)y(W);if(oe.__version=ne.version,T.onUpdate)T.onUpdate(T)}C.__version=T.version}function Ht(C,T,L){if(T.image.length!==6)return;let W=$e(C,T),z=T.source;n.bindTexture(e.TEXTURE_CUBE_MAP,C.__webglTexture,e.TEXTURE0+L);let ne=i.get(z);if(z.version!==ne.__version||W===!0){n.activeTexture(e.TEXTURE0+L);let oe=st.getPrimaries(st.workingColorSpace),q=T.colorSpace===Pi?null:st.getPrimaries(T.colorSpace),Y=T.colorSpace===Pi||oe===q?e.NONE:e.BROWSER_DEFAULT_WEBGL;n.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,T.flipY),n.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,T.premultiplyAlpha),n.pixelStorei(e.UNPACK_ALIGNMENT,T.unpackAlignment),n.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,Y);let se=T.isCompressedTexture||T.image[0].isCompressedTexture,N=T.image[0]&&T.image[0].isDataTexture,Q=[];for(let ge=0;ge<6;ge++){if(!se&&!N)Q[ge]=M(T.image[ge],!0,s.maxCubemapSize);else Q[ge]=N?T.image[ge].image:T.image[ge];Q[ge]=Le(T,Q[ge])}let j=Q[0],le=r.convert(T.format,T.colorSpace),ce=r.convert(T.type),he=S(T.internalFormat,le,ce,T.normalized,T.colorSpace),Me=T.isVideoTexture!==!0,we=ne.__version===void 0||W===!0,me=z.dataReady,de=E(T,j);ht(e.TEXTURE_CUBE_MAP,T);let Ge;if(T.isDepthTexture){if(he=x(T.format===ns,T.type),we)if(Me)n.texStorage2D(e.TEXTURE_CUBE_MAP,1,he,j.width,j.height);else for(let ge=0;ge<6;ge++)n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,0,he,j.width,j.height,0,le,ce,null)}else if(se){if(Me&&we)n.texStorage2D(e.TEXTURE_CUBE_MAP,de,he,j.width,j.height);for(let ge=0;ge<6;ge++){Ge=Q[ge].mipmaps;for(let je=0;je<Ge.length;je++){let H=Ge[je];if(T.format!==Qn)if(le!==null)if(Me){if(me)n.compressedTexSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,je,0,0,H.width,H.height,le,H.data)}else n.compressedTexImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,je,he,H.width,H.height,0,H.data);else Be("WebGLRenderer: Attempt to load unsupported compressed texture format in .setTextureCube()");else if(Me){if(me)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,je,0,0,H.width,H.height,le,ce,H.data)}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,je,he,H.width,H.height,0,le,ce,H.data)}}}else{if(Ge=T.mipmaps,Me&&we){if(Ge.length>0)de++;let ge=Mt(Q[0]);n.texStorage2D(e.TEXTURE_CUBE_MAP,de,he,ge.width,ge.height)}for(let ge=0;ge<6;ge++)if(N){if(Me){if(me)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,0,0,0,Q[ge].width,Q[ge].height,le,ce,Q[ge].data)}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,0,he,Q[ge].width,Q[ge].height,0,le,ce,Q[ge].data);for(let je=0;je<Ge.length;je++){let fe=Ge[je].image[ge].image;if(Me){if(me)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,je+1,0,0,fe.width,fe.height,le,ce,fe.data)}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,je+1,he,fe.width,fe.height,0,le,ce,fe.data)}}else{if(Me){if(me)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,0,0,0,le,ce,Q[ge])}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,0,he,le,ce,Q[ge]);for(let je=0;je<Ge.length;je++){let H=Ge[je];if(Me){if(me)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,je+1,0,0,le,ce,H.image[ge])}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ge,je+1,he,le,ce,H.image[ge])}}}if(b(T)&&T.mipmapsAutoUpdate===!0)y(e.TEXTURE_CUBE_MAP);if(ne.__version=z.version,T.onUpdate)T.onUpdate(T)}C.__version=T.version}function At(C,T,L,W,z,ne){let oe=r.convert(L.format,L.colorSpace),q=r.convert(L.type),Y=S(L.internalFormat,oe,q,L.normalized,L.colorSpace),se=i.get(T),N=i.get(L);if(N.__renderTarget=T,!se.__hasExternalTextures){let Q=Math.max(1,T.width>>ne),j=Math.max(1,T.height>>ne);if(z===e.TEXTURE_3D||z===e.TEXTURE_2D_ARRAY)n.texImage3D(z,ne,Y,Q,j,T.depth,0,oe,q,null);else n.texImage2D(z,ne,Y,Q,j,0,oe,q,null)}if(n.bindFramebuffer(e.FRAMEBUFFER,C),tt(T))a.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,W,z,N.__webglTexture,0,pe(T));else if(z===e.TEXTURE_2D||z>=e.TEXTURE_CUBE_MAP_POSITIVE_X&&z<=e.TEXTURE_CUBE_MAP_NEGATIVE_Z)e.framebufferTexture2D(e.FRAMEBUFFER,W,z,N.__webglTexture,ne);n.bindFramebuffer(e.FRAMEBUFFER,null)}function kt(C,T,L){if(e.bindRenderbuffer(e.RENDERBUFFER,C),T.depthBuffer){let W=T.depthTexture,z=W&&W.isDepthTexture?W.type:null,ne=x(T.stencilBuffer,z),oe=T.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;if(tt(T))a.renderbufferStorageMultisampleEXT(e.RENDERBUFFER,pe(T),ne,T.width,T.height);else if(L)e.renderbufferStorageMultisample(e.RENDERBUFFER,pe(T),ne,T.width,T.height);else e.renderbufferStorage(e.RENDERBUFFER,ne,T.width,T.height);e.framebufferRenderbuffer(e.FRAMEBUFFER,oe,e.RENDERBUFFER,C)}else{let W=T.textures;for(let z=0;z<W.length;z++){let ne=W[z],oe=r.convert(ne.format,ne.colorSpace),q=r.convert(ne.type),Y=S(ne.internalFormat,oe,q,ne.normalized,ne.colorSpace);if(tt(T))a.renderbufferStorageMultisampleEXT(e.RENDERBUFFER,pe(T),Y,T.width,T.height);else if(L)e.renderbufferStorageMultisample(e.RENDERBUFFER,pe(T),Y,T.width,T.height);else e.renderbufferStorage(e.RENDERBUFFER,Y,T.width,T.height)}}e.bindRenderbuffer(e.RENDERBUFFER,null)}function Vt(C,T,L){let W=T.isWebGLCubeRenderTarget===!0;if(n.bindFramebuffer(e.FRAMEBUFFER,C),!(T.depthTexture&&T.depthTexture.isDepthTexture))throw Error("THREE.WebGLTextures: renderTarget.depthTexture must be an instance of THREE.DepthTexture.");let z=i.get(T.depthTexture);z.__renderTarget=T;let ne=W?T.depthTexture.image[0]:T.depthTexture.image;if(!z.__webglTexture||ne.width!==T.width||ne.height!==T.height)ne.width=T.width,ne.height=T.height,T.depthTexture.needsUpdate=!0;if(W)Te(T.depthTexture,0);else ue(T.depthTexture,0);let oe=z.__webglTexture,q=pe(T),Y=W?e.TEXTURE_CUBE_MAP_POSITIVE_X+L:e.TEXTURE_2D,se=T.depthTexture.format===ns?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;if(T.depthTexture.format===mr)if(tt(T))a.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,se,Y,oe,0,q);else e.framebufferTexture2D(e.FRAMEBUFFER,se,Y,oe,0);else if(T.depthTexture.format===ns)if(tt(T))a.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,se,Y,oe,0,q);else e.framebufferTexture2D(e.FRAMEBUFFER,se,Y,oe,0);else throw Error("THREE.WebGLTextures: Unknown depthTexture format.")}function zt(C){let T=i.get(C),L=C.isWebGLCubeRenderTarget===!0;if(T.__boundDepthTexture!==C.depthTexture){let W=C.depthTexture;if(T.__depthDisposeCallback)T.__depthDisposeCallback();if(W){let z=()=>{delete T.__boundDepthTexture,delete T.__depthDisposeCallback,W.removeEventListener("dispose",z)};W.addEventListener("dispose",z),T.__depthDisposeCallback=z}T.__boundDepthTexture=W}if(C.depthTexture&&!T.__autoAllocateDepthBuffer)if(L)for(let W=0;W<6;W++)Vt(T.__webglFramebuffer[W],C,W);else if(C.texture.mipmaps.length>0)Vt(T.__webglFramebuffer[0],C,0);else Vt(T.__webglFramebuffer,C,0);else if(L){T.__webglDepthbuffer=[];for(let W=0;W<6;W++)if(n.bindFramebuffer(e.FRAMEBUFFER,T.__webglFramebuffer[W]),T.__webglDepthbuffer[W]===void 0)T.__webglDepthbuffer[W]=e.createRenderbuffer(),kt(T.__webglDepthbuffer[W],C,!1);else{let z=C.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,ne=T.__webglDepthbuffer[W];e.bindRenderbuffer(e.RENDERBUFFER,ne),e.framebufferRenderbuffer(e.FRAMEBUFFER,z,e.RENDERBUFFER,ne)}}else{if(C.texture.mipmaps.length>0)n.bindFramebuffer(e.FRAMEBUFFER,T.__webglFramebuffer[0]);else n.bindFramebuffer(e.FRAMEBUFFER,T.__webglFramebuffer);if(T.__webglDepthbuffer===void 0)T.__webglDepthbuffer=e.createRenderbuffer(),kt(T.__webglDepthbuffer,C,!1);else{let z=C.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,ne=T.__webglDepthbuffer;e.bindRenderbuffer(e.RENDERBUFFER,ne),e.framebufferRenderbuffer(e.FRAMEBUFFER,z,e.RENDERBUFFER,ne)}}n.bindFramebuffer(e.FRAMEBUFFER,null)}function Xt(C,T,L){let W=i.get(C);if(T!==void 0)At(W.__webglFramebuffer,C,C.texture,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,0);if(L!==void 0)zt(C)}function F(C){let T=C.texture,L=i.get(C),W=i.get(T);C.addEventListener("dispose",B),R(C);let z=C.textures,ne=C.isWebGLCubeRenderTarget===!0,oe=z.length>1;if(!oe){if(W.__webglTexture===void 0)W.__webglTexture=e.createTexture();W.__version=T.version,o.memory.textures++}if(ne){L.__webglFramebuffer=[];for(let q=0;q<6;q++)if(T.mipmaps.length>0){L.__webglFramebuffer[q]=[];for(let Y=0;Y<T.mipmaps.length;Y++)L.__webglFramebuffer[q][Y]=e.createFramebuffer()}else L.__webglFramebuffer[q]=e.createFramebuffer()}else{if(T.mipmaps.length>0){L.__webglFramebuffer=[];for(let q=0;q<T.mipmaps.length;q++)L.__webglFramebuffer[q]=e.createFramebuffer()}else L.__webglFramebuffer=e.createFramebuffer();if(oe)for(let q=0,Y=z.length;q<Y;q++){let se=i.get(z[q]);if(se.__webglTexture===void 0)se.__webglTexture=e.createTexture(),o.memory.textures++}if(C.samples>0&&tt(C)===!1){L.__webglMultisampledFramebuffer=e.createFramebuffer(),L.__webglColorRenderbuffer=[],n.bindFramebuffer(e.FRAMEBUFFER,L.__webglMultisampledFramebuffer);for(let q=0;q<z.length;q++){let Y=z[q];L.__webglColorRenderbuffer[q]=e.createRenderbuffer(),e.bindRenderbuffer(e.RENDERBUFFER,L.__webglColorRenderbuffer[q]);let se=r.convert(Y.format,Y.colorSpace),N=r.convert(Y.type),Q=S(Y.internalFormat,se,N,Y.normalized,Y.colorSpace,C.isXRRenderTarget===!0),j=pe(C);e.renderbufferStorageMultisample(e.RENDERBUFFER,j,Q,C.width,C.height),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+q,e.RENDERBUFFER,L.__webglColorRenderbuffer[q])}if(e.bindRenderbuffer(e.RENDERBUFFER,null),C.depthBuffer)L.__webglDepthRenderbuffer=e.createRenderbuffer(),kt(L.__webglDepthRenderbuffer,C,!0);n.bindFramebuffer(e.FRAMEBUFFER,null)}}if(ne){n.bindTexture(e.TEXTURE_CUBE_MAP,W.__webglTexture),ht(e.TEXTURE_CUBE_MAP,T);for(let q=0;q<6;q++)if(T.mipmaps.length>0)for(let Y=0;Y<T.mipmaps.length;Y++)At(L.__webglFramebuffer[q][Y],C,T,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+q,Y);else At(L.__webglFramebuffer[q],C,T,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+q,0);if(b(T))y(e.TEXTURE_CUBE_MAP);else if(T.mipmaps.length>0)e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MAX_LEVEL,T.mipmaps.length-1);n.unbindTexture()}else if(oe){for(let q=0,Y=z.length;q<Y;q++){let se=z[q],N=i.get(se),Q=e.TEXTURE_2D;if(C.isWebGL3DRenderTarget||C.isWebGLArrayRenderTarget)Q=C.isWebGL3DRenderTarget?e.TEXTURE_3D:e.TEXTURE_2D_ARRAY;if(n.bindTexture(Q,N.__webglTexture),ht(Q,se),At(L.__webglFramebuffer,C,se,e.COLOR_ATTACHMENT0+q,Q,0),b(se))y(Q)}n.unbindTexture()}else{let q=e.TEXTURE_2D;if(C.isWebGL3DRenderTarget||C.isWebGLArrayRenderTarget)q=C.isWebGL3DRenderTarget?e.TEXTURE_3D:e.TEXTURE_2D_ARRAY;if(n.bindTexture(q,W.__webglTexture),ht(q,T),T.mipmaps.length>0)for(let Y=0;Y<T.mipmaps.length;Y++)At(L.__webglFramebuffer[Y],C,T,e.COLOR_ATTACHMENT0,q,Y);else At(L.__webglFramebuffer,C,T,e.COLOR_ATTACHMENT0,q,0);if(b(T))y(q);else if(T.mipmaps.length>0)e.texParameteri(q,e.TEXTURE_MAX_LEVEL,T.mipmaps.length-1);n.unbindTexture()}if(C.depthBuffer)zt(C)}function Dt(C){let T=C.textures;for(let L=0,W=T.length;L<W;L++){let z=T[L];if(b(z)&&z.mipmapsAutoUpdate===!0){let ne=v(C),oe=i.get(z).__webglTexture;n.bindTexture(ne,oe),y(ne),n.unbindTexture()}}}let it=[];function Tt(C){if(C.samples>0){if(tt(C)===!1){let{textures:T,width:L,height:W}=C,z=e.COLOR_BUFFER_BIT,ne=C.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,oe=i.get(C),q=T.length>1;if(q)for(let se=0;se<T.length;se++)n.bindFramebuffer(e.FRAMEBUFFER,oe.__webglMultisampledFramebuffer),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+se,e.RENDERBUFFER,null),n.bindFramebuffer(e.FRAMEBUFFER,oe.__webglFramebuffer),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0+se,e.TEXTURE_2D,null,0);if(n.bindFramebuffer(e.READ_FRAMEBUFFER,oe.__webglMultisampledFramebuffer),C.texture.mipmaps.length>0)n.bindFramebuffer(e.DRAW_FRAMEBUFFER,oe.__webglFramebuffer[0]);else n.bindFramebuffer(e.DRAW_FRAMEBUFFER,oe.__webglFramebuffer);for(let se=0;se<T.length;se++){if(C.resolveDepthBuffer){if(C.depthBuffer)z|=e.DEPTH_BUFFER_BIT;if(C.stencilBuffer&&C.resolveStencilBuffer)z|=e.STENCIL_BUFFER_BIT}if(q){e.framebufferRenderbuffer(e.READ_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.RENDERBUFFER,oe.__webglColorRenderbuffer[se]);let N=i.get(T[se]).__webglTexture;e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,N,0)}if(e.blitFramebuffer(0,0,L,W,0,0,L,W,z,e.NEAREST),l===!0){if(it.length=0,it.push(e.COLOR_ATTACHMENT0+se),C.depthBuffer&&C.storeMultisampledDepthBuffer===!1)it.push(ne);e.invalidateFramebuffer(e.READ_FRAMEBUFFER,it)}}if(n.bindFramebuffer(e.READ_FRAMEBUFFER,null),n.bindFramebuffer(e.DRAW_FRAMEBUFFER,null),q)for(let se=0;se<T.length;se++){n.bindFramebuffer(e.FRAMEBUFFER,oe.__webglMultisampledFramebuffer),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+se,e.RENDERBUFFER,oe.__webglColorRenderbuffer[se]);let N=i.get(T[se]).__webglTexture;n.bindFramebuffer(e.FRAMEBUFFER,oe.__webglFramebuffer),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0+se,e.TEXTURE_2D,N,0)}n.bindFramebuffer(e.DRAW_FRAMEBUFFER,oe.__webglMultisampledFramebuffer)}else if(C.depthBuffer&&C.storeMultisampledDepthBuffer===!1&&l){let T=C.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;e.invalidateFramebuffer(e.DRAW_FRAMEBUFFER,[T])}}}function pe(C){return Math.min(s.maxSamples,C.samples)}function tt(C){let T=i.get(C);return C.samples>0&&t.has("WEBGL_multisampled_render_to_texture")===!0&&T.__useRenderToTexture!==!1}function Fe(C){let T=o.render.frame;if(u.get(C)!==T)u.set(C,T),C.update()}function Le(C,T){let{colorSpace:L,format:W,type:z}=C;if(C.isCompressedTexture===!0||C.isVideoTexture===!0)return T;if(L!==Ln&&L!==Pi)if(st.getTransfer(L)===Ut){if(W!==Qn||z!==Jn)Be("WebGLTextures: sRGB encoded textures have to use RGBAFormat and UnsignedByteType.")}else Ze("WebGLTextures: Unsupported texture color space:",L);return T}function Mt(C){if(typeof HTMLImageElement<"u"&&C instanceof HTMLImageElement)c.width=C.naturalWidth||C.width,c.height=C.naturalHeight||C.height;else if(typeof VideoFrame<"u"&&C instanceof VideoFrame)c.width=C.displayWidth,c.height=C.displayHeight;else c.width=C.width,c.height=C.height;return c}this.allocateTextureUnit=te,this.resetTextureUnits=G,this.getTextureUnits=ie,this.setTextureUnits=be,this.setTexture2D=ue,this.setTexture2DArray=Ce,this.setTexture3D=Ne,this.setTextureCube=Te,this.rebindTextures=Xt,this.setupRenderTarget=F,this.updateRenderTargetMipmap=Dt,this.updateMultisampleRenderTarget=Tt,this.setupDepthRenderbuffer=zt,this.setupFrameBufferTexture=At,this.useMultisampledRTT=tt,this.dispose=ee}function OM(e,t){function n(i,s=Pi){let r,o=st.getTransfer(s);if(i===Jn)return e.UNSIGNED_BYTE;if(i===tc)return e.UNSIGNED_SHORT_4_4_4_4;if(i===nc)return e.UNSIGNED_SHORT_5_5_5_1;if(i===tf)return e.UNSIGNED_INT_5_9_9_9_REV;if(i===nf)return e.UNSIGNED_INT_10F_11F_11F_REV;if(i===Qd)return e.BYTE;if(i===ef)return e.SHORT;if(i===Zr)return e.UNSIGNED_SHORT;if(i===ec)return e.INT;if(i===ts)return e.UNSIGNED_INT;if(i===Ci)return e.FLOAT;if(i===ci)return e.HALF_FLOAT;if(i===sf)return e.ALPHA;if(i===rf)return e.RGB;if(i===Qn)return e.RGBA;if(i===mr)return e.DEPTH_COMPONENT;if(i===ns)return e.DEPTH_STENCIL;if(i===of)return e.RED;if(i===ic)return e.RED_INTEGER;if(i===As)return e.RG;if(i===sc)return e.RG_INTEGER;if(i===rc)return e.RGBA_INTEGER;if(i===oa||i===aa||i===la||i===ca)if(o===Ut)if(r=t.get("WEBGL_compressed_texture_s3tc_srgb"),r!==null){if(i===oa)return r.COMPRESSED_SRGB_S3TC_DXT1_EXT;if(i===aa)return r.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT;if(i===la)return r.COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT;if(i===ca)return r.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT}else return null;else if(r=t.get("WEBGL_compressed_texture_s3tc"),r!==null){if(i===oa)return r.COMPRESSED_RGB_S3TC_DXT1_EXT;if(i===aa)return r.COMPRESSED_RGBA_S3TC_DXT1_EXT;if(i===la)return r.COMPRESSED_RGBA_S3TC_DXT3_EXT;if(i===ca)return r.COMPRESSED_RGBA_S3TC_DXT5_EXT}else return null;if(i===oc||i===ac||i===lc||i===cc)if(r=t.get("WEBGL_compressed_texture_pvrtc"),r!==null){if(i===oc)return r.COMPRESSED_RGB_PVRTC_4BPPV1_IMG;if(i===ac)return r.COMPRESSED_RGB_PVRTC_2BPPV1_IMG;if(i===lc)return r.COMPRESSED_RGBA_PVRTC_4BPPV1_IMG;if(i===cc)return r.COMPRESSED_RGBA_PVRTC_2BPPV1_IMG}else return null;if(i===uc||i===hc||i===dc||i===fc||i===pc||i===ua||i===mc)if(r=t.get("WEBGL_compressed_texture_etc"),r!==null){if(i===uc||i===hc)return o===Ut?r.COMPRESSED_SRGB8_ETC2:r.COMPRESSED_RGB8_ETC2;if(i===dc)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ETC2_EAC:r.COMPRESSED_RGBA8_ETC2_EAC;if(i===fc)return r.COMPRESSED_R11_EAC;if(i===pc)return r.COMPRESSED_SIGNED_R11_EAC;if(i===ua)return r.COMPRESSED_RG11_EAC;if(i===mc)return r.COMPRESSED_SIGNED_RG11_EAC}else return null;if(i===gc||i===_c||i===xc||i===yc||i===vc||i===Mc||i===Sc||i===Ec||i===bc||i===Tc||i===wc||i===Ac||i===Rc||i===Cc)if(r=t.get("WEBGL_compressed_texture_astc"),r!==null){if(i===gc)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR:r.COMPRESSED_RGBA_ASTC_4x4_KHR;if(i===_c)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_5x4_KHR:r.COMPRESSED_RGBA_ASTC_5x4_KHR;if(i===xc)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_5x5_KHR:r.COMPRESSED_RGBA_ASTC_5x5_KHR;if(i===yc)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_6x5_KHR:r.COMPRESSED_RGBA_ASTC_6x5_KHR;if(i===vc)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_6x6_KHR:r.COMPRESSED_RGBA_ASTC_6x6_KHR;if(i===Mc)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_8x5_KHR:r.COMPRESSED_RGBA_ASTC_8x5_KHR;if(i===Sc)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_8x6_KHR:r.COMPRESSED_RGBA_ASTC_8x6_KHR;if(i===Ec)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_8x8_KHR:r.COMPRESSED_RGBA_ASTC_8x8_KHR;if(i===bc)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x5_KHR:r.COMPRESSED_RGBA_ASTC_10x5_KHR;if(i===Tc)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x6_KHR:r.COMPRESSED_RGBA_ASTC_10x6_KHR;if(i===wc)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x8_KHR:r.COMPRESSED_RGBA_ASTC_10x8_KHR;if(i===Ac)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x10_KHR:r.COMPRESSED_RGBA_ASTC_10x10_KHR;if(i===Rc)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_12x10_KHR:r.COMPRESSED_RGBA_ASTC_12x10_KHR;if(i===Cc)return o===Ut?r.COMPRESSED_SRGB8_ALPHA8_ASTC_12x12_KHR:r.COMPRESSED_RGBA_ASTC_12x12_KHR}else return null;if(i===Pc||i===Ic||i===Lc)if(r=t.get("EXT_texture_compression_bptc"),r!==null){if(i===Pc)return o===Ut?r.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT:r.COMPRESSED_RGBA_BPTC_UNORM_EXT;if(i===Ic)return r.COMPRESSED_RGB_BPTC_SIGNED_FLOAT_EXT;if(i===Lc)return r.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT}else return null;if(i===Nc||i===Uc||i===ha||i===Dc)if(r=t.get("EXT_texture_compression_rgtc"),r!==null){if(i===Nc)return r.COMPRESSED_RED_RGTC1_EXT;if(i===Uc)return r.COMPRESSED_SIGNED_RED_RGTC1_EXT;if(i===ha)return r.COMPRESSED_RED_GREEN_RGTC2_EXT;if(i===Dc)return r.COMPRESSED_SIGNED_RED_GREEN_RGTC2_EXT}else return null;if(i===ws)return e.UNSIGNED_INT_24_8;return e[i]!==void 0?e[i]:null}return{convert:n}}var FM=`
void main() {

	gl_Position = vec4( position, 1.0 );

}`,BM=`
uniform sampler2DArray depthColor;
uniform float depthWidth;
uniform float depthHeight;

void main() {

	vec2 coord = vec2( gl_FragCoord.x / depthWidth, gl_FragCoord.y / depthHeight );

	if ( coord.x >= 1.0 ) {

		gl_FragDepth = texture( depthColor, vec3( coord.x - 1.0, coord.y, 1 ) ).r;

	} else {

		gl_FragDepth = texture( depthColor, vec3( coord.x, coord.y, 0 ) ).r;

	}

}`;class lp{constructor(){this.texture=null,this.mesh=null,this.depthNear=0,this.depthFar=0}init(e,t){if(this.texture===null){let n=new Ea(e.texture);if(e.depthNear!==t.depthNear||e.depthFar!==t.depthFar)this.depthNear=e.depthNear,this.depthFar=e.depthFar;this.texture=n}}getMesh(e){if(this.texture!==null){if(this.mesh===null){let t=e.cameras[0].viewport,n=new ni({vertexShader:FM,fragmentShader:BM,uniforms:{depthColor:{value:this.texture},depthWidth:{value:t.z},depthHeight:{value:t.w}}});this.mesh=new Rt(new so(20,20),n)}}return this.mesh}reset(){this.texture=null,this.mesh=null}getDepthTexture(){return this.texture}}class cp extends ui{constructor(e,t){super();let n=this,i=null,s=1,r=null,o="local-floor",a=1,l=null,c=null,u=null,h=null,d=null,f=null,p=typeof XRWebGLBinding<"u",_=new lp,m={},g=t.getContextAttributes(),M=null,b=null,y=[],v=[],S=new De,x=null,E=null,R=new sn;R.viewport=new Pt;let U=new sn;U.viewport=new Pt;let P=[R,U],B=new ou,J=null,I=null;this.cameraAutoUpdate=!0,this.enabled=!1,this.isPresenting=!1,this.getController=function(te){let re=y[te];if(re===void 0)re=new eo,y[te]=re;return re.getTargetRaySpace()},this.getControllerGrip=function(te){let re=y[te];if(re===void 0)re=new eo,y[te]=re;return re.getGripSpace()},this.getHand=function(te){let re=y[te];if(re===void 0)re=new eo,y[te]=re;return re.getHandSpace()};function ee(te){let re=v.indexOf(te.inputSource);if(re===-1)return;let ue=y[re];if(ue!==void 0)ue.update(te.inputSource,te.frame,l||r),ue.dispatchEvent({type:te.type,data:te.inputSource})}function K(){i.removeEventListener("select",ee),i.removeEventListener("selectstart",ee),i.removeEventListener("selectend",ee),i.removeEventListener("squeeze",ee),i.removeEventListener("squeezestart",ee),i.removeEventListener("squeezeend",ee),i.removeEventListener("end",K),i.removeEventListener("inputsourceschange",O);for(let te=0;te<y.length;te++){let re=v[te];if(re===null)continue;v[te]=null,y[te].disconnect(re)}J=null,I=null,_.reset();for(let te in m)delete m[te];if(e.setRenderTarget(M),d=null,h=null,u=null,i=null,b=null,be.stop(),n.isPresenting=!1,e.setPixelRatio(x),e.setSize(S.width,S.height,!1),E!==null){let te=E.camera;te.fov=E.fov,te.zoom=E.zoom,te.updateProjectionMatrix(),E=null}n.dispatchEvent({type:"sessionend"})}this.setFramebufferScaleFactor=function(te){if(s=te,n.isPresenting===!0)Be("WebXRManager: Cannot change framebuffer scale while presenting.")},this.setReferenceSpaceType=function(te){if(o=te,n.isPresenting===!0)Be("WebXRManager: Cannot change reference space type while presenting.")},this.getReferenceSpace=function(){return l||r},this.setReferenceSpace=function(te){l=te},this.getBaseLayer=function(){return h!==null?h:d},this.getBinding=function(){if(u===null&&p)u=new XRWebGLBinding(i,t);return u},this.getFrame=function(){return f},this.getSession=function(){return i},this.setSession=async function(te){if(i=te,i!==null){if(M=e.getRenderTarget(),i.addEventListener("select",ee),i.addEventListener("selectstart",ee),i.addEventListener("selectend",ee),i.addEventListener("squeeze",ee),i.addEventListener("squeezestart",ee),i.addEventListener("squeezeend",ee),i.addEventListener("end",K),i.addEventListener("inputsourceschange",O),g.xrCompatible!==!0)await t.makeXRCompatible();if(x=e.getPixelRatio(),e.getSize(S),!(p&&("createProjectionLayer"in XRWebGLBinding.prototype))){let ue={antialias:g.antialias,alpha:!0,depth:g.depth,stencil:g.stencil,framebufferScaleFactor:s};d=new XRWebGLLayer(i,t,ue),i.updateRenderState({baseLayer:d}),e.setPixelRatio(1),e.setSize(d.framebufferWidth,d.framebufferHeight,!1),b=new Vn(d.framebufferWidth,d.framebufferHeight,{format:Qn,type:Jn,colorSpace:e.outputColorSpace,stencilBuffer:g.stencil,resolveDepthBuffer:d.ignoreDepthValues===!1,resolveStencilBuffer:d.ignoreDepthValues===!1,storeMultisampledDepthBuffer:d.ignoreDepthValues===!1,storeMultisampledStencilBuffer:d.ignoreDepthValues===!1})}else{let ue=null,Ce=null,Ne=null;if(g.depth)Ne=g.stencil?t.DEPTH24_STENCIL8:t.DEPTH_COMPONENT24,ue=g.stencil?ns:mr,Ce=g.stencil?ws:ts;let Te={colorFormat:t.RGBA8,depthFormat:Ne,scaleFactor:s};u=this.getBinding(),h=u.createProjectionLayer(Te),i.updateRenderState({layers:[h]}),e.setPixelRatio(1),e.setSize(h.textureWidth,h.textureHeight,!1),b=new Vn(h.textureWidth,h.textureHeight,{format:Qn,type:Jn,depthTexture:new os(h.textureWidth,h.textureHeight,Ce,void 0,void 0,void 0,void 0,void 0,void 0,ue),stencilBuffer:g.stencil,colorSpace:e.outputColorSpace,samples:g.antialias?4:0,resolveDepthBuffer:h.ignoreDepthValues===!1,resolveStencilBuffer:h.ignoreDepthValues===!1,storeMultisampledDepthBuffer:h.ignoreDepthValues===!1,storeMultisampledStencilBuffer:h.ignoreDepthValues===!1})}b.isXRRenderTarget=!0,this.setFoveation(a),l=null,r=await i.requestReferenceSpace(o),be.setContext(i),be.start(),n.isPresenting=!0,n.dispatchEvent({type:"sessionstart"})}},this.getEnvironmentBlendMode=function(){if(i!==null)return i.environmentBlendMode},this.getDepthTexture=function(){return _.getDepthTexture()};function O(te){for(let re=0;re<te.removed.length;re++){let ue=te.removed[re],Ce=v.indexOf(ue);if(Ce>=0)v[Ce]=null,y[Ce].disconnect(ue)}for(let re=0;re<te.added.length;re++){let ue=te.added[re],Ce=v.indexOf(ue);if(Ce===-1){for(let Te=0;Te<y.length;Te++)if(Te>=v.length){v.push(ue),Ce=Te;break}else if(v[Te]===null){v[Te]=ue,Ce=Te;break}if(Ce===-1)break}let Ne=y[Ce];if(Ne)Ne.connect(ue)}}function ae(te,re){if(re===null)te.matrixWorld.copy(te.matrix);else te.matrixWorld.multiplyMatrices(re.matrixWorld,te.matrix);te.matrixWorldInverse.copy(te.matrixWorld).invert()}this.updateCamera=function(te){if(i===null)return;let{near:re,far:ue}=te;if(_.texture!==null){if(_.depthNear>0)re=_.depthNear;if(_.depthFar>0)ue=_.depthFar}if(B.near=U.near=R.near=re,B.far=U.far=R.far=ue,J!==B.near||I!==B.far)i.updateRenderState({depthNear:B.near,depthFar:B.far}),J=B.near,I=B.far;B.layers.mask=te.layers.mask|6,R.layers.mask=B.layers.mask&-5,U.layers.mask=B.layers.mask&-3;let Ce=te.parent,Ne=B.cameras;ae(B,Ce);for(let Te=0;Te<Ne.length;Te++)ae(Ne[Te],Ce);if(B.projectionMatrix.copy(R.projectionMatrix),B.projectionMatrixInverse.copy(R.projectionMatrixInverse),E===null&&te.isPerspectiveCamera)E={camera:te,fov:te.fov,zoom:te.zoom};X(te,B,Ce)};function X(te,re,ue){if(ue===null)te.matrix.copy(re.matrixWorld);else te.matrix.copy(ue.matrixWorld),te.matrix.invert(),te.matrix.multiply(re.matrixWorld);if(te.matrix.decompose(te.position,te.quaternion,te.scale),te.updateMatrixWorld(!0),te.projectionMatrix.copy(re.projectionMatrix),te.projectionMatrixInverse.copy(re.projectionMatrixInverse),te.isPerspectiveCamera)te.fov=Es*2*Math.atan(1/te.projectionMatrix.elements[5]),te.zoom=1}this.getCamera=function(){return B},this.getFoveation=function(){if(h===null&&d===null)return;return a},this.setFoveation=function(te){if(a=te,h!==null)h.fixedFoveation=te;if(d!==null&&d.fixedFoveation!==void 0)d.fixedFoveation=te},this.hasDepthSensing=function(){return _.texture!==null},this.getDepthSensingMesh=function(){return _.getMesh(B)},this.getCameraTexture=function(te){return m[te]};let G=null;function ie(te,re){if(c=re.getViewerPose(l||r),f=re,c!==null){let ue=c.views;if(d!==null)e.setRenderTargetFramebuffer(b,d.framebuffer),e.setRenderTarget(b);let Ce=!1;if(ue.length!==B.cameras.length)B.cameras.length=0,Ce=!0;for(let Qe=0;Qe<ue.length;Qe++){let Xe=ue[Qe],ht=null;if(d!==null)ht=d.getViewport(Xe);else{let _t=u.getViewSubImage(h,Xe);if(ht=_t.viewport,Qe===0)e.setRenderTargetTextures(b,_t.colorTexture,_t.depthStencilTexture),e.setRenderTarget(b)}let $e=P[Qe];if($e===void 0)$e=new sn,$e.layers.enable(Qe),$e.viewport=new Pt,P[Qe]=$e;if($e.matrix.fromArray(Xe.transform.matrix),$e.matrix.decompose($e.position,$e.quaternion,$e.scale),$e.projectionMatrix.fromArray(Xe.projectionMatrix),$e.projectionMatrixInverse.copy($e.projectionMatrix).invert(),$e.viewport.set(ht.x,ht.y,ht.width,ht.height),Qe===0)B.matrix.copy($e.matrix),B.matrix.decompose(B.position,B.quaternion,B.scale);if(Ce===!0)B.cameras.push($e)}let Ne=i.enabledFeatures;if(Ne&&Ne.includes("depth-sensing")&&i.depthUsage=="gpu-optimized"&&p){u=n.getBinding();let Qe=u.getDepthInformation(ue[0]);if(Qe&&Qe.isValid&&Qe.texture)_.init(Qe,i.renderState)}if(Ne&&Ne.includes("camera-access")&&p){e.state.unbindTexture(),u=n.getBinding();for(let Qe=0;Qe<ue.length;Qe++){let Xe=ue[Qe].camera;if(Xe){let ht=m[Xe];if(!ht)ht=new Ea,m[Xe]=ht;let $e=u.getCameraImage(Xe);ht.sourceTexture=$e}}}}for(let ue=0;ue<y.length;ue++){let Ce=v[ue],Ne=y[ue];if(Ce!==null&&Ne!==void 0)Ne.update(Ce,re,l||r)}if(G)G(te,re);if(re.detectedPlanes)n.dispatchEvent({type:"planesdetected",data:re});f=null}let be=new Yf;be.setAnimationLoop(ie),this.setAnimationLoop=function(te){G=te},this.dispose=function(){}}}var kM=new Re,up=new He;up.set(-1,0,0,0,1,0,0,0,1);function HM(e,t){function n(m,g){if(m.matrixAutoUpdate===!0)m.updateMatrix();g.value.copy(m.matrix)}function i(m,g){if(g.color.getRGB(m.fogColor.value,jc(e)),g.isFog)m.fogNear.value=g.near,m.fogFar.value=g.far;else if(g.isFogExp2)m.fogDensity.value=g.density}function s(m,g,M,b,y){if(g.isNodeMaterial)g.uniformsNeedUpdate=!1;else if(g.isMeshBasicMaterial)r(m,g);else if(g.isMeshLambertMaterial){if(r(m,g),g.envMap)m.envMapIntensity.value=g.envMapIntensity}else if(g.isMeshToonMaterial)r(m,g),h(m,g);else if(g.isMeshPhongMaterial){if(r(m,g),u(m,g),g.envMap)m.envMapIntensity.value=g.envMapIntensity}else if(g.isMeshStandardMaterial){if(r(m,g),d(m,g),g.isMeshPhysicalMaterial)f(m,g,y)}else if(g.isMeshMatcapMaterial)r(m,g),p(m,g);else if(g.isMeshDepthMaterial)r(m,g);else if(g.isMeshDistanceMaterial)r(m,g),_(m,g);else if(g.isMeshNormalMaterial)r(m,g);else if(g.isLineBasicMaterial){if(o(m,g),g.isLineDashedMaterial)a(m,g)}else if(g.isPointsMaterial)l(m,g,M,b);else if(g.isSpriteMaterial)c(m,g);else if(g.isShadowMaterial)m.color.value.copy(g.color),m.opacity.value=g.opacity;else if(g.isShaderMaterial)g.uniformsNeedUpdate=!1}function r(m,g){if(m.opacity.value=g.opacity,g.color)m.diffuse.value.copy(g.color);if(g.emissive)m.emissive.value.copy(g.emissive).multiplyScalar(g.emissiveIntensity);if(g.map)m.map.value=g.map,n(g.map,m.mapTransform);if(g.alphaMap)m.alphaMap.value=g.alphaMap,n(g.alphaMap,m.alphaMapTransform);if(g.bumpMap){if(m.bumpMap.value=g.bumpMap,n(g.bumpMap,m.bumpMapTransform),m.bumpScale.value=g.bumpScale,g.side===pn)m.bumpScale.value*=-1}if(g.normalMap){if(m.normalMap.value=g.normalMap,n(g.normalMap,m.normalMapTransform),m.normalScale.value.copy(g.normalScale),g.side===pn)m.normalScale.value.negate()}if(g.displacementMap)m.displacementMap.value=g.displacementMap,n(g.displacementMap,m.displacementMapTransform),m.displacementScale.value=g.displacementScale,m.displacementBias.value=g.displacementBias;if(g.emissiveMap)m.emissiveMap.value=g.emissiveMap,n(g.emissiveMap,m.emissiveMapTransform);if(g.specularMap)m.specularMap.value=g.specularMap,n(g.specularMap,m.specularMapTransform);if(g.alphaTest>0)m.alphaTest.value=g.alphaTest;let M=t.get(g),{envMap:b,envMapRotation:y}=M;if(b){if(m.envMap.value=b,m.envMapRotation.value.setFromMatrix4(kM.makeRotationFromEuler(y)).transpose(),b.isCubeTexture&&b.isRenderTargetTexture===!1)m.envMapRotation.value.premultiply(up);m.reflectivity.value=g.reflectivity,m.ior.value=g.ior,m.refractionRatio.value=g.refractionRatio}if(g.lightMap)m.lightMap.value=g.lightMap,m.lightMapIntensity.value=g.lightMapIntensity,n(g.lightMap,m.lightMapTransform);if(g.aoMap)m.aoMap.value=g.aoMap,m.aoMapIntensity.value=g.aoMapIntensity,n(g.aoMap,m.aoMapTransform)}function o(m,g){if(m.diffuse.value.copy(g.color),m.opacity.value=g.opacity,g.map)m.map.value=g.map,n(g.map,m.mapTransform)}function a(m,g){m.dashSize.value=g.dashSize,m.totalSize.value=g.dashSize+g.gapSize,m.scale.value=g.scale}function l(m,g,M,b){if(m.diffuse.value.copy(g.color),m.opacity.value=g.opacity,m.size.value=g.size*M,m.scale.value=b*0.5,g.map)m.map.value=g.map,n(g.map,m.uvTransform);if(g.alphaMap)m.alphaMap.value=g.alphaMap,n(g.alphaMap,m.alphaMapTransform);if(g.alphaTest>0)m.alphaTest.value=g.alphaTest}function c(m,g){if(m.diffuse.value.copy(g.color),m.opacity.value=g.opacity,m.rotation.value=g.rotation,g.map)m.map.value=g.map,n(g.map,m.mapTransform);if(g.alphaMap)m.alphaMap.value=g.alphaMap,n(g.alphaMap,m.alphaMapTransform);if(g.alphaTest>0)m.alphaTest.value=g.alphaTest}function u(m,g){m.specular.value.copy(g.specular),m.shininess.value=Math.max(g.shininess,0.0001)}function h(m,g){if(g.gradientMap)m.gradientMap.value=g.gradientMap}function d(m,g){if(m.metalness.value=g.metalness,g.metalnessMap)m.metalnessMap.value=g.metalnessMap,n(g.metalnessMap,m.metalnessMapTransform);if(m.roughness.value=g.roughness,g.roughnessMap)m.roughnessMap.value=g.roughnessMap,n(g.roughnessMap,m.roughnessMapTransform);if(g.envMap)m.envMapIntensity.value=g.envMapIntensity}function f(m,g,M){if(m.ior.value=g.ior,g.diffuseRoughness>0){if(m.diffuseRoughness.value=g.diffuseRoughness,g.diffuseRoughnessMap)m.diffuseRoughnessMap.value=g.diffuseRoughnessMap,n(g.diffuseRoughnessMap,m.diffuseRoughnessMapTransform)}if(g.sheen>0){if(m.sheenColor.value.copy(g.sheenColor).multiplyScalar(g.sheen),m.sheenRoughness.value=g.sheenRoughness,g.sheenColorMap)m.sheenColorMap.value=g.sheenColorMap,n(g.sheenColorMap,m.sheenColorMapTransform);if(g.sheenRoughnessMap)m.sheenRoughnessMap.value=g.sheenRoughnessMap,n(g.sheenRoughnessMap,m.sheenRoughnessMapTransform)}if(g.clearcoat>0){if(m.clearcoat.value=g.clearcoat,m.clearcoatRoughness.value=g.clearcoatRoughness,g.clearcoatMap)m.clearcoatMap.value=g.clearcoatMap,n(g.clearcoatMap,m.clearcoatMapTransform);if(g.clearcoatRoughnessMap)m.clearcoatRoughnessMap.value=g.clearcoatRoughnessMap,n(g.clearcoatRoughnessMap,m.clearcoatRoughnessMapTransform);if(g.clearcoatNormalMap){if(m.clearcoatNormalMap.value=g.clearcoatNormalMap,n(g.clearcoatNormalMap,m.clearcoatNormalMapTransform),m.clearcoatNormalScale.value.copy(g.clearcoatNormalScale),g.side===pn)m.clearcoatNormalScale.value.negate()}}if(g.dispersion>0)m.dispersion.value=g.dispersion;if(g.retroreflectivity>0)m.retroreflectivity.value=g.retroreflectivity;if(g.iridescence>0){if(m.iridescence.value=g.iridescence,m.iridescenceIOR.value=g.iridescenceIOR,m.iridescenceThicknessMinimum.value=g.iridescenceThicknessMinimum,m.iridescenceThicknessMaximum.value=g.iridescenceThicknessMaximum,g.iridescenceMap)m.iridescenceMap.value=g.iridescenceMap,n(g.iridescenceMap,m.iridescenceMapTransform);if(g.iridescenceThicknessMap)m.iridescenceThicknessMap.value=g.iridescenceThicknessMap,n(g.iridescenceThicknessMap,m.iridescenceThicknessMapTransform)}if(g.transmission>0){if(m.transmission.value=g.transmission,m.transmissionSamplerMap.value=M.texture,m.transmissionSamplerSize.value.set(M.width,M.height),g.transmissionMap)m.transmissionMap.value=g.transmissionMap,n(g.transmissionMap,m.transmissionMapTransform);if(m.thickness.value=g.thickness,g.thicknessMap)m.thicknessMap.value=g.thicknessMap,n(g.thicknessMap,m.thicknessMapTransform);m.attenuationDistance.value=g.attenuationDistance,m.attenuationColor.value.copy(g.attenuationColor)}if(g.anisotropy>0){if(m.anisotropyVector.value.set(g.anisotropy*Math.cos(g.anisotropyRotation),g.anisotropy*Math.sin(g.anisotropyRotation)),g.anisotropyMap)m.anisotropyMap.value=g.anisotropyMap,n(g.anisotropyMap,m.anisotropyMapTransform)}if(m.specularIntensity.value=g.specularIntensity,m.specularColor.value.copy(g.specularColor),g.specularColorMap)m.specularColorMap.value=g.specularColorMap,n(g.specularColorMap,m.specularColorMapTransform);if(g.specularIntensityMap)m.specularIntensityMap.value=g.specularIntensityMap,n(g.specularIntensityMap,m.specularIntensityMapTransform)}function p(m,g){if(g.matcap)m.matcap.value=g.matcap}function _(m,g){let M=t.get(g).light;m.referencePosition.value.setFromMatrixPosition(M.matrixWorld),m.nearDistance.value=M.shadow.camera.near,m.farDistance.value=M.shadow.camera.far}return{refreshFogUniforms:i,refreshMaterialUniforms:s}}function zM(e,t,n,i){let s={},r={};function o(M,b){let y=b.program;i.uniformBlockBinding(M,y,s[M.id])}function a(M,b){let y=s[M.id];if(y===void 0)p(M),y=l(M),s[M.id]=y,M.addEventListener("dispose",m);let v=b.program;i.updateUBOMapping(M,v);let S=t.render.frame;if(r[M.id]!==S)c(M),r[M.id]=S}function l(M){let b=e.createBuffer(),{__size:y,usage:v}=M;return e.bindBuffer(e.UNIFORM_BUFFER,b),e.bufferData(e.UNIFORM_BUFFER,y,v),e.bindBuffer(e.UNIFORM_BUFFER,null),b}function c(M){let b=s[M.id],{uniforms:y,__cache:v}=M;e.bindBuffer(e.UNIFORM_BUFFER,b);for(let S=0,x=y.length;S<x;S++){let E=y[S];if(Array.isArray(E))for(let R=0,U=E.length;R<U;R++)u(E[R],S,R,v);else u(E,S,0,v)}e.bindBuffer(e.UNIFORM_BUFFER,null)}function u(M,b,y,v){if(d(M,b,y,v)===!0){let{__offset:S,value:x}=M;if(Array.isArray(x)){let E=0;for(let R=0;R<x.length;R++){let U=x[R],P=_(U,!0);h(U,M.__data,E),E+=P.storage/Float32Array.BYTES_PER_ELEMENT}}else h(x,M.__data,0);e.bufferSubData(e.UNIFORM_BUFFER,S,M.__data)}}function h(M,b,y){if(typeof M==="number"||typeof M==="boolean")b[y]=M;else if(M.isMatrix3)b[y]=M.elements[0],b[y+1]=M.elements[1],b[y+2]=M.elements[2],b[y+3]=0,b[y+4]=M.elements[3],b[y+5]=M.elements[4],b[y+6]=M.elements[5],b[y+7]=0,b[y+8]=M.elements[6],b[y+9]=M.elements[7],b[y+10]=M.elements[8],b[y+11]=0;else if(ArrayBuffer.isView(M))b.set(M.subarray(0,b.length-y),y);else M.toArray(b,y)}function d(M,b,y,v){let S=M.value,x=b+"_"+y;if(Array.isArray(S)){if(v[x]===void 0)v[x]=[];let E=v[x],R=!1;for(let U=0;U<S.length;U++)if(f(S[U],E,U)===!0)R=!0;return R}return f(S,v,x)}function f(M,b,y){if(b[y]===void 0){if(typeof M==="number"||typeof M==="boolean")b[y]=M;else if(ArrayBuffer.isView(M))b[y]=M.slice();else b[y]=M.clone();return!0}else{let v=b[y];if(typeof M==="number"||typeof M==="boolean"){if(v!==M)return b[y]=M,!0}else if(ArrayBuffer.isView(M))return!0;else if(v.equals(M)===!1)return v.copy(M),!0}return!1}function p(M){let b=M.uniforms,y=0,v=16;for(let x=0,E=b.length;x<E;x++){let R=Array.isArray(b[x])?b[x]:[b[x]];for(let U=0,P=R.length;U<P;U++){let B=R[U],J=Array.isArray(B.value)?B.value:[B.value],I=Array.isArray(b[x])||Array.isArray(B.value),ee=y;for(let O=0,ae=J.length;O<ae;O++){let X=J[O],G=_(X,I),ie=y%v,be=ie%G.boundary,te=ie+be;if(y+=be,te!==0&&v-te<G.storage)y+=v-te;if(O===0)ee=y;y+=G.storage}let K=B.type==="int"?Int32Array:B.type==="uint"?Uint32Array:Float32Array;B.__data=new K((y-ee)/Float32Array.BYTES_PER_ELEMENT),B.__offset=ee}}let S=y%v;if(S>0)y+=v-S;return M.__size=y,M.__cache={},this}function _(M,b){let y={boundary:0,storage:0};if(typeof M==="number"||typeof M==="boolean")y.boundary=4,y.storage=4;else if(M.isVector2)y.boundary=8,y.storage=8;else if(M.isVector3||M.isColor)y.boundary=16,y.storage=12;else if(M.isVector4)y.boundary=16,y.storage=16;else if(M.isMatrix3)y.boundary=16,y.storage=48;else if(M.isMatrix4)y.boundary=16,y.storage=64;else if(M.isTexture)Be("WebGLRenderer: Texture samplers can not be part of an uniforms group.");else if(ArrayBuffer.isView(M))y.boundary=16,y.storage=M.byteLength;else Be("WebGLRenderer: Unsupported uniform value type.",M);if(b===!0)y.boundary=16,y.storage=Math.ceil(y.storage/16)*16;return y}function m(M){let b=M.target;b.removeEventListener("dispose",m),e.deleteBuffer(s[b.id]),delete s[b.id],delete r[b.id]}function g(){for(let M in s)e.deleteBuffer(s[M]);s={},r={}}return{bind:o,update:a,dispose:g}}var VM=new Uint16Array([12469,15057,12620,14925,13266,14620,13807,14376,14323,13990,14545,13625,14713,13328,14840,12882,14931,12528,14996,12233,15039,11829,15066,11525,15080,11295,15085,10976,15082,10705,15073,10495,13880,14564,13898,14542,13977,14430,14158,14124,14393,13732,14556,13410,14702,12996,14814,12596,14891,12291,14937,11834,14957,11489,14958,11194,14943,10803,14921,10506,14893,10278,14858,9960,14484,14039,14487,14025,14499,13941,14524,13740,14574,13468,14654,13106,14743,12678,14818,12344,14867,11893,14889,11509,14893,11180,14881,10751,14852,10428,14812,10128,14765,9754,14712,9466,14764,13480,14764,13475,14766,13440,14766,13347,14769,13070,14786,12713,14816,12387,14844,11957,14860,11549,14868,11215,14855,10751,14825,10403,14782,10044,14729,9651,14666,9352,14599,9029,14967,12835,14966,12831,14963,12804,14954,12723,14936,12564,14917,12347,14900,11958,14886,11569,14878,11247,14859,10765,14828,10401,14784,10011,14727,9600,14660,9289,14586,8893,14508,8533,15111,12234,15110,12234,15104,12216,15092,12156,15067,12010,15028,11776,14981,11500,14942,11205,14902,10752,14861,10393,14812,9991,14752,9570,14682,9252,14603,8808,14519,8445,14431,8145,15209,11449,15208,11451,15202,11451,15190,11438,15163,11384,15117,11274,15055,10979,14994,10648,14932,10343,14871,9936,14803,9532,14729,9218,14645,8742,14556,8381,14461,8020,14365,7603,15273,10603,15272,10607,15267,10619,15256,10631,15231,10614,15182,10535,15118,10389,15042,10167,14963,9787,14883,9447,14800,9115,14710,8665,14615,8318,14514,7911,14411,7507,14279,7198,15314,9675,15313,9683,15309,9712,15298,9759,15277,9797,15229,9773,15166,9668,15084,9487,14995,9274,14898,8910,14800,8539,14697,8234,14590,7790,14479,7409,14367,7067,14178,6621,15337,8619,15337,8631,15333,8677,15325,8769,15305,8871,15264,8940,15202,8909,15119,8775,15022,8565,14916,8328,14804,8009,14688,7614,14569,7287,14448,6888,14321,6483,14088,6171,15350,7402,15350,7419,15347,7480,15340,7613,15322,7804,15287,7973,15229,8057,15148,8012,15046,7846,14933,7611,14810,7357,14682,7069,14552,6656,14421,6316,14251,5948,14007,5528,15356,5942,15356,5977,15353,6119,15348,6294,15332,6551,15302,6824,15249,7044,15171,7122,15070,7050,14949,6861,14818,6611,14679,6349,14538,6067,14398,5651,14189,5311,13935,4958,15359,4123,15359,4153,15356,4296,15353,4646,15338,5160,15311,5508,15263,5829,15188,6042,15088,6094,14966,6001,14826,5796,14678,5543,14527,5287,14377,4985,14133,4586,13869,4257,15360,1563,15360,1642,15358,2076,15354,2636,15341,3350,15317,4019,15273,4429,15203,4732,15105,4911,14981,4932,14836,4818,14679,4621,14517,4386,14359,4156,14083,3795,13808,3437,15360,122,15360,137,15358,285,15355,636,15344,1274,15322,2177,15281,2765,15215,3223,15120,3451,14995,3569,14846,3567,14681,3466,14511,3305,14344,3121,14037,2800,13753,2467,15360,0,15360,1,15359,21,15355,89,15346,253,15325,479,15287,796,15225,1148,15133,1492,15008,1749,14856,1882,14685,1886,14506,1783,14324,1608,13996,1398,13702,1183]),di=null;function GM(){if(di===null)di=new no(VM,16,16,As,ci),di.name="DFG_LUT",di.minFilter=rn,di.magFilter=rn,di.wrapS=Qi,di.wrapT=Qi,di.generateMipmaps=!1,di.needsUpdate=!0;return di}class fu{constructor(e={}){let{canvas:t=ff(),context:n=null,depth:i=!0,stencil:s=!1,alpha:r=!1,antialias:o=!1,premultipliedAlpha:a=!0,preserveDrawingBuffer:l=!1,powerPreference:c="default",failIfMajorPerformanceCaveat:u=!1,reversedDepthBuffer:h=!1,outputBufferType:d=Jn}=e;this.isWebGLRenderer=!0;let f;if(n!==null){if(typeof WebGLRenderingContext<"u"&&n instanceof WebGLRenderingContext)throw Error("THREE.WebGLRenderer: WebGL 1 is not supported since r163.");f=n.getContextAttributes().alpha}else f=r;let p=d,_=new Set([rc,sc,ic]),m=new Set([Jn,ts,Zr,ws,tc,nc]),g=new Uint32Array(4),M=new Int32Array(4),b={textures:[],min:[],max:[],resolution:[]},y=null,v=null,S=[],x=[],E=null;this.domElement=t,this.debug={checkShaderErrors:!0,diagnostics:{keywords:!1},onShaderError:null},this.autoClear=!0,this.autoClearColor=!0,this.autoClearDepth=!0,this.autoClearStencil=!0,this.sortObjects=!0,this.clippingPlanes=[],this.localClippingEnabled=!1,this.toneMapping=li,this.toneMappingExposure=1,this.transmissionResolutionScale=1;let R=this,U=!1,P=null,B=null,J=null,I=null;this._outputColorSpace=In;let ee=0,K=0,O=null,ae=-1,X=null,G=new Pt,ie=new Pt,be=null,te=new Se(0),re=0,{width:ue,height:Ce}=t,Ne=1,Te=null,lt=null,Qe=new Pt(0,0,ue,Ce),Xe=new Pt(0,0,ue,Ce),ht=!1,$e=new bs,_t=new _a,vt=!1,Bt=!1,Ht=new Re,At=new A,kt=new Pt,Vt={background:null,fog:null,environment:null,overrideMaterial:null,isScene:!0},zt=!1;function Xt(){return O===null?Ne:1}let F=n;function Dt(w,D){return t.getContext(w,D)}let it,Tt,pe,tt,Fe,Le,Mt,C,T,L,W,z,ne,oe,q,Y,se,N,Q,j,le,ce,he;try{let w={alpha:!0,depth:i,stencil:s,antialias:o,premultipliedAlpha:a,preserveDrawingBuffer:l,powerPreference:c,failIfMajorPerformanceCaveat:u};if("setAttribute"in t)t.setAttribute("data-engine",`three.js r${Kn}`);if(t.addEventListener("webglcontextlost",me,!1),t.addEventListener("webglcontextrestored",de,!1),t.addEventListener("webglcontextcreationerror",Ge,!1),F===null){if(F=Dt("webgl2",w),F===null)if(Dt("webgl2"))throw Error("THREE.WebGLRenderer: Error creating WebGL context with your selected attributes.");else throw Error("THREE.WebGLRenderer: Error creating WebGL context.")}Me()}catch(w){throw t.removeEventListener("webglcontextlost",me,!1),t.removeEventListener("webglcontextrestored",de,!1),t.removeEventListener("webglcontextcreationerror",Ge,!1),Ze("WebGLRenderer: "+w.message),w}function Me(){if(it=new ev(F),it.init(),le=new OM(F,it),Tt=new Gy(F,it,e,le),pe=new UM(F,it),Tt.reversedDepthBuffer&&h)pe.buffers.depth.setReversed(!0);B=F.createFramebuffer(),J=F.createFramebuffer(),I=F.createFramebuffer(),tt=new iv(F),Fe=new vM,Le=new DM(F,it,pe,Fe,Tt,le,tt),Mt=new Qy(R),C=new r_(F),ce=new zy(F,C),T=new tv(F,C,tt,ce),L=new rv(F,T,C,ce,tt),N=new sv(F,Tt,Le),q=new Wy(Fe),W=new yM(R,Mt,it,Tt,ce,q),z=new HM(R,Fe),ne=new SM,oe=new RM(it),se=new Hy(R,Mt,pe,L,f,a),Y=new NM(R,L,Tt),he=new zM(F,tt,Tt,pe),Q=new Vy(F,it,tt),j=new nv(F,it,tt),tt.programs=W.programs,R.capabilities=Tt,R.extensions=it,R.properties=Fe,R.renderLists=ne,R.shadowMap=Y,R.state=pe,R.info=tt}if(p!==Jn)E=new av(p,t.width,t.height,o,i,s);let we=new cp(R,F);this.xr=we,this.getContext=function(){return F},this.getContextAttributes=function(){return F.getContextAttributes()},this.forceContextLoss=function(){let w=it.get("WEBGL_lose_context");if(w)w.loseContext()},this.forceContextRestore=function(){let w=it.get("WEBGL_lose_context");if(w)w.restoreContext()},this.getPixelRatio=function(){return Ne},this.setPixelRatio=function(w){if(w===void 0)return;Ne=w,this.setSize(ue,Ce,!1)},this.getSize=function(w){return w.set(ue,Ce)},this.setSize=function(w,D,Z=!0){if(we.isPresenting){Be("WebGLRenderer: Can't change size while VR device is presenting.");return}if(ue=w,Ce=D,t.width=Math.floor(w*Ne),t.height=Math.floor(D*Ne),Z===!0)t.style.width=w+"px",t.style.height=D+"px";if(E!==null)E.setSize(t.width,t.height);this.setViewport(0,0,w,D)},this.getDrawingBufferSize=function(w){return w.set(ue*Ne,Ce*Ne).floor()},this.setDrawingBufferSize=function(w,D,Z){ue=w,Ce=D,Ne=Z,t.width=Math.floor(w*Z),t.height=Math.floor(D*Z),this.setViewport(0,0,w,D)},this.setEffects=function(w){if(p===Jn){Ze("WebGLRenderer: setEffects() requires outputBufferType set to HalfFloatType or FloatType.");return}if(w){for(let D=0;D<w.length;D++)if(w[D].isOutputPass===!0){Be("WebGLRenderer: OutputPass is not needed in setEffects(). Tone mapping and color space conversion are applied automatically.");break}}E.setEffects(w||[])},this.getCurrentViewport=function(w){return w.copy(G)},this.getViewport=function(w){return w.copy(Qe)},this.setViewport=function(w,D,Z,k){if(w.isVector4)Qe.set(w.x,w.y,w.z,w.w);else Qe.set(w,D,Z,k);pe.viewport(G.copy(Qe).multiplyScalar(Xt()).round())},this.getScissor=function(w){return w.copy(Xe)},this.setScissor=function(w,D,Z,k){if(w.isVector4)Xe.set(w.x,w.y,w.z,w.w);else Xe.set(w,D,Z,k);pe.scissor(ie.copy(Xe).multiplyScalar(Xt()).round())},this.getScissorTest=function(){return ht},this.setScissorTest=function(w){pe.setScissorTest(ht=w)},this.setOpaqueSort=function(w){Te=w},this.setTransparentSort=function(w){lt=w},this.getClearColor=function(w){return w.copy(se.getClearColor())},this.setClearColor=function(){se.setClearColor(...arguments)},this.getClearAlpha=function(){return se.getClearAlpha()},this.setClearAlpha=function(){se.setClearAlpha(...arguments)},this.clear=function(w=!0,D=!0,Z=!0){let k=0;if(w){let V=!1;if(O!==null){let xe=O.texture.format;V=_.has(xe)}if(V){let xe=O.texture.type,Ae=m.has(xe),_e=se.getClearColor(),Ee=se.getClearAlpha(),{r:Ue,g:et,b:dt}=_e;if(Ae)g[0]=Ue,g[1]=et,g[2]=dt,g[3]=Ee,F.clearBufferuiv(F.COLOR,0,g);else M[0]=Ue,M[1]=et,M[2]=dt,M[3]=Ee,F.clearBufferiv(F.COLOR,0,M)}else k|=F.COLOR_BUFFER_BIT}if(D)k|=F.DEPTH_BUFFER_BIT,this.state.buffers.depth.setMask(!0);if(Z)k|=F.STENCIL_BUFFER_BIT,this.state.buffers.stencil.setMask(4294967295);if(k!==0)F.clear(k)},this.clearColor=function(){this.clear(!0,!1,!1)},this.clearDepth=function(){this.clear(!1,!0,!1)},this.clearStencil=function(){this.clear(!1,!1,!0)},this.setNodesHandler=function(w){w.setRenderer(this),P=w},this.dispose=function(){t.removeEventListener("webglcontextlost",me,!1),t.removeEventListener("webglcontextrestored",de,!1),t.removeEventListener("webglcontextcreationerror",Ge,!1),se.dispose(),ne.dispose(),oe.dispose(),Le.dispose(),Fe.dispose(),Mt.dispose(),L.dispose(),T.dispose(),ce.dispose(),he.dispose(),W.dispose(),we.dispose(),we.removeEventListener("sessionstart",Ot),we.removeEventListener("sessionend",Ye),mt.stop()};function me(w){w.preventDefault(),Wr("WebGLRenderer: Context Lost."),U=!0}function de(){Wr("WebGLRenderer: Context Restored."),U=!1;let w=tt.autoReset,D=Y.enabled,Z=Y.autoUpdate,k=Y.needsUpdate,V=Y.type;Me(),tt.autoReset=w,Y.enabled=D,Y.autoUpdate=Z,Y.needsUpdate=k,Y.type=V}function Ge(w){Ze("WebGLRenderer: A WebGL context could not be created. Reason: ",w.statusMessage)}function ge(w){let D=w.target;D.removeEventListener("dispose",ge),je(D)}function je(w){H(w),Fe.remove(w)}function H(w){let D=Fe.get(w).programs;if(D!==void 0){if(D.forEach(function(Z){W.releaseProgram(Z)}),w.isShaderMaterial)W.releaseShaderCache(w)}}this.renderBufferDirect=function(w,D,Z,k,V,xe){if(D===null)D=Vt;let Ae=V.isMesh&&V.matrixWorld.determinantAffine()<0,_e=Ws(w,D,Z,k,V);pe.setMaterial(k,Ae);let Ee=Z.index,Ue=1;if(k.wireframe===!0){if(Ee=T.getWireframeAttribute(Z),Ee===void 0)return;Ue=2}let et=Z.drawRange,dt=Z.attributes.position,Pe=et.start*Ue,ft=(et.start+et.count)*Ue;if(xe!==null)Pe=Math.max(Pe,xe.start*Ue),ft=Math.min(ft,(xe.start+xe.count)*Ue);if(Ee!==null)Pe=Math.max(Pe,0),ft=Math.min(ft,Ee.count);else if(dt!==void 0&&dt!==null)Pe=Math.max(Pe,0),ft=Math.min(ft,dt.count);let Zt=ft-Pe;if(Zt<0||Zt===1/0)return;ce.setup(V,k,_e,Z,Ee);let Ft,Nt=Q;if(Ee!==null)Ft=C.get(Ee),Nt=j,Nt.setIndex(Ft);if(V.isMesh)if(k.wireframe===!0)pe.setLineWidth(k.wireframeLinewidth*Xt()),Nt.setMode(F.LINES);else Nt.setMode(F.TRIANGLES);else if(V.isLine){let cn=k.linewidth;if(cn===void 0)cn=1;if(pe.setLineWidth(cn*Xt()),V.isLineSegments)Nt.setMode(F.LINES);else if(V.isLineLoop)Nt.setMode(F.LINE_LOOP);else Nt.setMode(F.LINE_STRIP)}else if(V.isPoints)Nt.setMode(F.POINTS);else if(V.isSprite)Nt.setMode(F.TRIANGLES);if(V.isBatchedMesh)if(!it.get("WEBGL_multi_draw")){let{_multiDrawStarts:cn,_multiDrawCounts:Ie,_multiDrawCount:xn}=V,Et=Ee?C.get(Ee).bytesPerElement:1,gs=Fe.get(k).currentProgram.getUniforms();for(let un=0;un<xn;un++)gs.setValue(F,"_gl_DrawID",un),Nt.render(cn[un]/Et,Ie[un])}else Nt.renderMultiDraw(V._multiDrawStarts,V._multiDrawCounts,V._multiDrawCount);else if(V.isInstancedMesh)Nt.renderInstances(Pe,Zt,V.count);else if(Z.isInstancedBufferGeometry){let cn=Z._maxInstanceCount!==void 0?Z._maxInstanceCount:1/0,Ie=Math.min(Z.instanceCount,cn);Nt.renderInstances(Pe,Zt,Ie)}else Nt.render(Pe,Zt)};function fe(w,D,Z,k){if(P!==null&&w.isNodeMaterial)P.setObject(k,w);if(vt===!0)q.setState(w,Z,!1);if(w.transparent===!0&&w.side===Kt&&w.forceSinglePass===!1)w.side=pn,w.needsUpdate=!0,_n(w,D,k),w.side=Ki,w.needsUpdate=!0,_n(w,D,k),w.side=Kt;else _n(w,D,k)}this.compile=function(w,D,Z=null){if(Z===null)Z=w;if(P!==null)P.renderStart(w,D,Z);if(v=oe.get(Z),v.init(D),x.push(v),Z.traverseVisible(function(V){if(V.isLight&&V.layers.test(D.layers)){if(v.pushLight(V),V.castShadow)v.pushShadow(V)}}),w!==Z)w.traverseVisible(function(V){if(V.isLight&&V.layers.test(D.layers)){if(v.pushLight(V),V.castShadow)v.pushShadow(V)}});if(v.setupLights(),P!==null)P.updateLights(v.state.lightsArray);if(Bt=this.localClippingEnabled,vt=q.init(this.clippingPlanes,Bt),vt===!0)q.setGlobalState(this.clippingPlanes,D);if(P!==null)Y.render(v.state.shadowsArray,Z,D);let k=new Set;if(w.traverse(function(V){if(!(V.isMesh||V.isPoints||V.isLine||V.isSprite))return;let xe=V.material;if(xe)if(Array.isArray(xe))for(let Ae=0;Ae<xe.length;Ae++){let _e=xe[Ae];fe(_e,Z,D,V),k.add(_e)}else fe(xe,Z,D,V),k.add(xe)}),v=x.pop(),P!==null)P.renderEnd();return k},this.compileAsync=function(w,D,Z=null){let k=this.compile(w,D,Z);return new Promise((V)=>{function xe(){if(k.forEach(function(Ae){let Ee=Fe.get(Ae).currentProgram;if(Ee===void 0||Ee.isReady())k.delete(Ae)}),k.size===0){V(w);return}setTimeout(xe,10)}if(it.get("KHR_parallel_shader_compile")!==null)xe();else setTimeout(xe,10)})};let qe=null;function ct(w){if(qe)qe(w)}function Ot(){mt.stop()}function Ye(){mt.start()}let mt=new Yf;if(mt.setAnimationLoop(ct),typeof self<"u")mt.setContext(self);this.setAnimationLoop=function(w){qe=w,we.setAnimationLoop(w),w===null?mt.stop():mt.start()},we.addEventListener("sessionstart",Ot),we.addEventListener("sessionend",Ye),this.render=function(w,D){if(D!==void 0&&D.isCamera!==!0){Ze("WebGLRenderer.render: camera is not an instance of THREE.Camera.");return}if(U===!0)return;if(P!==null)P.renderStart(w,D);let Z=we.enabled===!0&&we.isPresenting===!0,k=E!==null&&(O===null||Z)&&E.begin(R,O);if(w.matrixWorldAutoUpdate===!0)w.updateMatrixWorld();if(D.parent===null&&D.matrixWorldAutoUpdate===!0)D.updateMatrixWorld();if(we.enabled===!0&&we.isPresenting===!0&&(E===null||E.isCompositing()===!1)){if(we.cameraAutoUpdate===!0)we.updateCamera(D);D=we.getCamera()}if(w.isScene===!0)w.onBeforeRender(R,w,D,O);if(v=oe.get(w,x.length),v.init(D),v.state.textureUnits=Le.getTextureUnits(),x.push(v),Ht.multiplyMatrices(D.projectionMatrix,D.matrixWorldInverse),D.isArrayCamera)_t.setFromArrayCamera(D);else $e.setFromProjectionMatrix(Ht,Gc,D.reversedDepth);if(Bt=this.localClippingEnabled,vt=q.init(this.clippingPlanes,Bt),y=ne.get(w,S.length),y.init(),S.push(y),this.info.render.frame++,we.enabled===!0&&we.isPresenting===!0){let Ae=R.xr.getDepthSensingMesh();if(Ae!==null)Je(Ae,D,-1/0,R.sortObjects)}if(Je(w,D,0,R.sortObjects),y.finish(),P!==null)P.updateLights(v.state.lightsArray);if(R.sortObjects===!0)y.sort(Te,lt);if(zt=we.enabled===!1||we.isPresenting===!1||we.hasDepthSensing()===!1,zt)se.addToRenderList(y,w);if(this.info.autoReset===!0)this.info.reset();if(vt===!0)q.beginShadows();let V=v.state.shadowsArray;if(Y.render(V,w,D),vt===!0)q.endShadows();if((k&&E.hasRenderPass())===!1){let Ae=y.opaque,_e=y.transmissive;if(v.setupLights(),D.isArrayCamera){let Ee=D.cameras;if(_e.length>0)for(let Ue=0,et=Ee.length;Ue<et;Ue++){let dt=Ee[Ue];qt(Ae,_e,w,dt)}if(zt)se.render(w);for(let Ue=0,et=Ee.length;Ue<et;Ue++){let dt=Ee[Ue];gt(y,w,dt,dt.viewport)}}else{if(_e.length>0)qt(Ae,_e,w,D);if(zt)se.render(w);gt(y,w,D)}}if(O!==null&&K===0)Le.updateMultisampleRenderTarget(O),Le.updateRenderTargetMipmap(O);if(k)E.end(R);if(w.isScene===!0)w.onAfterRender(R,w,D);if(ce.resetDefaultState(),ae=-1,X=null,x.pop(),x.length>0){if(v=x[x.length-1],Le.setTextureUnits(v.state.textureUnits),vt===!0)q.setGlobalState(R.clippingPlanes,v.state.camera)}else v=null;if(S.pop(),S.length>0)y=S[S.length-1];else y=null;if(P!==null)P.renderEnd()};function Je(w,D,Z,k){if(w.visible===!1)return;if(w.layers.test(D.layers)){if(w.isGroup)Z=w.renderOrder;else if(w.isLOD){if(w.autoUpdate===!0)w.update(D)}else if(w.isLight){if(v.pushLight(w),w.castShadow)v.pushShadow(w)}else if(w.isSprite){let Ae=D.isArrayCamera?_t:$e;if(!w.frustumCulled||w.intersectsFrustum(Ae)){if(k)kt.setFromMatrixPosition(w.matrixWorld).applyMatrix4(Ht);let _e=L.update(w),Ee=w.material;if(Ee.visible)y.push(w,_e,Ee,Z,kt.z,null,D)}}else if(w.isMesh||w.isLine||w.isPoints){let Ae=D.isArrayCamera?_t:$e;if(!w.frustumCulled||w.intersectsFrustum(Ae)){let _e=L.update(w),Ee=w.material;if(k){if(w.boundingSphere!==void 0){if(w.boundingSphere===null)w.computeBoundingSphere();kt.copy(w.boundingSphere.center)}else{if(_e.boundingSphere===null)_e.computeBoundingSphere();kt.copy(_e.boundingSphere.center)}kt.applyMatrix4(w.matrixWorld).applyMatrix4(Ht)}if(Array.isArray(Ee)){let Ue=_e.groups;for(let et=0,dt=Ue.length;et<dt;et++){let Pe=Ue[et],ft=Ee[Pe.materialIndex];if(ft&&ft.visible)y.push(w,_e,ft,Z,kt.z,Pe,D)}}else if(Ee.visible)y.push(w,_e,Ee,Z,kt.z,null,D)}}}let xe=w.children;for(let Ae=0,_e=xe.length;Ae<_e;Ae++)Je(xe[Ae],D,Z,k)}function gt(w,D,Z,k){let{opaque:V,transmissive:xe,transparent:Ae}=w;if(v.setupLightsView(Z),vt===!0)q.setGlobalState(R.clippingPlanes,Z);if(k)pe.viewport(G.copy(k));if(V.length>0)an(V,D,Z);if(xe.length>0)an(xe,D,Z);if(Ae.length>0)an(Ae,D,Z);pe.buffers.depth.setTest(!0),pe.buffers.depth.setMask(!0),pe.buffers.color.setMask(!0),pe.setPolygonOffset(!1)}function qt(w,D,Z,k){if((Z.isScene===!0?Z.overrideMaterial:null)!==null)return;if(v.state.transmissionRenderTarget[k.id]===void 0){let Pe=it.has("EXT_color_buffer_half_float")||it.has("EXT_color_buffer_float");v.state.transmissionRenderTarget[k.id]=new Vn(1,1,{generateMipmaps:!0,type:Pe?ci:Jn,minFilter:Pn,samples:Math.max(4,Tt.samples),stencilBuffer:s,resolveDepthBuffer:!1,resolveStencilBuffer:!1,storeMultisampledDepthBuffer:!1,storeMultisampledStencilBuffer:!1,colorSpace:st.workingColorSpace})}let xe=v.state.transmissionRenderTarget[k.id],Ae=k.viewport||G;xe.setSize(Ae.z*R.transmissionResolutionScale,Ae.w*R.transmissionResolutionScale);let _e=R.getRenderTarget(),Ee=R.getActiveCubeFace(),Ue=R.getActiveMipmapLevel();if(R.setRenderTarget(xe),R.getClearColor(te),re=R.getClearAlpha(),re<1)R.setClearColor(16777215,0.5);if(R.clear(),zt)se.render(Z);let et=R.toneMapping;R.toneMapping=li;let dt=k.viewport;if(k.viewport!==void 0)k.viewport=void 0;if(v.setupLightsView(k),vt===!0)q.setGlobalState(R.clippingPlanes,k);if(an(w,Z,k),Le.updateMultisampleRenderTarget(xe),Le.updateRenderTargetMipmap(xe),it.has("WEBGL_multisampled_render_to_texture")===!1){let Pe=!1;for(let ft=0,Zt=D.length;ft<Zt;ft++){let Ft=D[ft],{object:Nt,geometry:cn,material:Ie,group:xn}=Ft;if(Ie.side===Kt&&Nt.layers.test(k.layers)){let Et=Ie.side;Ie.side=pn,Ie.needsUpdate=!0,ln(Nt,Z,k,cn,Ie,xn),Ie.side=Et,Ie.needsUpdate=!0,Pe=!0}}if(Pe===!0)Le.updateMultisampleRenderTarget(xe),Le.updateRenderTargetMipmap(xe)}if(R.setRenderTarget(_e,Ee,Ue),R.setClearColor(te,re),dt!==void 0)k.viewport=dt;R.toneMapping=et}function an(w,D,Z){let k=D.isScene===!0?D.overrideMaterial:null;for(let V=0,xe=w.length;V<xe;V++){let Ae=w[V],{object:_e,geometry:Ee,group:Ue}=Ae,et=Ae.material;if(et.allowOverride===!0&&k!==null)et=k;if(_e.layers.test(Z.layers))ln(_e,D,Z,Ee,et,Ue)}}function ln(w,D,Z,k,V,xe){if(P!==null&&V.isNodeMaterial)P.setObject(w,V);if(w.onBeforeRender(R,D,Z,k,V,xe),w.modelViewMatrix.multiplyMatrices(Z.matrixWorldInverse,w.matrixWorld),w.normalMatrix.getNormalMatrix(w.modelViewMatrix),V.onBeforeRender(R,D,Z,k,w,xe),V.transparent===!0&&V.side===Kt&&V.forceSinglePass===!1)V.side=pn,V.needsUpdate=!0,R.renderBufferDirect(Z,D,k,V,w,xe),V.side=Ki,V.needsUpdate=!0,R.renderBufferDirect(Z,D,k,V,w,xe),V.side=Kt;else R.renderBufferDirect(Z,D,k,V,w,xe);w.onAfterRender(R,D,Z,k,V,xe)}function Hi(w){let D=0;for(let Z of w)if(Z.texture!==null)D++;return D}function _n(w,D,Z){if(D.isScene!==!0)D=Vt;let k=Fe.get(w),V=v.state.lights,xe=v.state.shadowsArray,Ae=V.state.version,_e=W.getParameters(w,V.state,xe,D,Z,v.state.lightProbeGridArray),Ee=W.getProgramCacheKey(_e),Ue=k.programs;k.environment=w.isMeshStandardMaterial||w.isMeshLambertMaterial||w.isMeshPhongMaterial?D.environment:null,k.fog=D.fog;let et=w.isMeshStandardMaterial||w.isMeshLambertMaterial&&!w.envMap||w.isMeshPhongMaterial&&!w.envMap;if(k.envMap=Mt.get(w.envMap||k.environment,et),k.envMapRotation=k.environment!==null&&w.envMap===null?D.environmentRotation:w.envMapRotation,Ue===void 0)w.addEventListener("dispose",ge),Ue=new Map,k.programs=Ue,k.programVariants=new Map;let dt=Ue.get(Ee);if(dt!==void 0){if(k.currentProgram===dt&&k.lightsStateVersion===Ae)return Ct(w,_e),dt}else{if(_e.uniforms=W.getUniforms(w),P!==null&&w.isNodeMaterial)P.build(w,Z,_e);w.onBeforeCompile(_e,R),dt=W.acquireProgram(_e,Ee),Ue.set(Ee,dt),k.uniforms=_e.uniforms}let Pe=k.uniforms;if(!w.isShaderMaterial&&!w.isRawShaderMaterial||w.clipping===!0)Pe.clippingPlanes=q.uniform;if(Ct(w,_e),k.needsLights=ms(w),k.lightsStateVersion=Ae,k.needsLights)Pe.ambientLightColor.value=V.state.ambient,Pe.lightProbe.value=V.state.probe,Pe.sunLights.value=V.state.sun,Pe.sunLightShadows.value=V.state.sunShadow,Pe.directionalLights.value=V.state.directional,Pe.directionalLightShadows.value=V.state.directionalShadow,Pe.spotLights.value=V.state.spot,Pe.spotLightShadows.value=V.state.spotShadow,Pe.rectAreaLights.value=V.state.rectArea,Pe.ltc_1.value=V.state.rectAreaLTC1,Pe.ltc_2.value=V.state.rectAreaLTC2,Pe.pointLights.value=V.state.point,Pe.pointLightShadows.value=V.state.pointShadow,Pe.hemisphereLights.value=V.state.hemi,Pe.sunShadowMatrix.value=V.state.sunShadowMatrix,Pe.sunShadowCascade.value=V.state.sunShadowCascade,Pe.directionalShadowMatrix.value=V.state.directionalShadowMatrix,Pe.spotLightMatrix.value=V.state.spotLightMatrix,Pe.spotLightMap.value=V.state.spotLightMap,Pe.pointShadowMatrix.value=V.state.pointShadowMatrix;return k.numLightProbeGrids=Hi(v.state.lightProbeGridArray),k.currentProgram=dt,k.uniformsList=null,dt}function yi(w,D,Z,k,V){let xe=Fe.get(w),Ae=xe.currentProgram.id+","+k+","+V,_e=xe.programVariants.get(Ae);if(_e===void 0)_e=_n(w,D,Z),xe.programVariants.set(Ae,_e);else xe.currentProgram=_e,xe.uniformsList=null,xe.outputColorSpace=k,xe.toneMapping=V;return _e}function It(w){if(w.uniformsList===null){let D=w.currentProgram.getUniforms();w.uniformsList=mo.seqWithValue(D.seq,w.uniforms)}return w.uniformsList}function Ct(w,D){let Z=Fe.get(w);Z.outputColorSpace=D.outputColorSpace,Z.batching=D.batching,Z.batchingColor=D.batchingColor,Z.instancing=D.instancing,Z.instancingColor=D.instancingColor,Z.instancingMorph=D.instancingMorph,Z.skinning=D.skinning,Z.morphTargets=D.morphTargets,Z.morphNormals=D.morphNormals,Z.morphColors=D.morphColors,Z.morphTargetsCount=D.morphTargetsCount,Z.numClippingPlanes=D.numClippingPlanes,Z.numIntersection=D.numClipIntersection,Z.vertexAlphas=D.vertexAlphas,Z.vertexTangents=D.vertexTangents,Z.toneMapping=D.toneMapping}function Ws(w,D,Z,k,V){if(D.isScene!==!0)D=Vt;Le.resetTextureUnits();let xe=D.fog,Ae=k.isMeshStandardMaterial||k.isMeshLambertMaterial||k.isMeshPhongMaterial?D.environment:null,_e=O===null?R.outputColorSpace:O.isXRRenderTarget===!0?O.texture.colorSpace:st.workingColorSpace,Ee=k.isMeshStandardMaterial||k.isMeshLambertMaterial&&!k.envMap||k.isMeshPhongMaterial&&!k.envMap,Ue=Mt.get(k.envMap||Ae,Ee),et=k.vertexColors===!0&&!!Z.attributes.color&&Z.attributes.color.itemSize===4,dt=!!Z.attributes.tangent&&(!!k.normalMap||k.anisotropy>0),Pe=!!Z.morphAttributes.position,ft=!!Z.morphAttributes.normal,Zt=!!Z.morphAttributes.color,Ft=li;if(k.toneMapped){if(O===null||O.isXRRenderTarget===!0)Ft=R.toneMapping}let Nt=Z.morphAttributes.position||Z.morphAttributes.normal||Z.morphAttributes.color,cn=Nt!==void 0?Nt.length:0,Ie=Fe.get(k),xn=v.state.lights;if(vt===!0){if(Bt===!0||w!==X){let Gt=w===X&&k.id===ae;q.setState(k,w,Gt)}}let Et=!1,gs=!1;if(k.version===Ie.__version){if(Ie.needsLights&&Ie.lightsStateVersion!==xn.state.version)Et=!0;else if(V.isBatchedMesh&&Ie.batching===!1)Et=!0;else if(!V.isBatchedMesh&&Ie.batching===!0)Et=!0;else if(V.isBatchedMesh&&Ie.batchingColor===!0&&V._colorsTexture===null)Et=!0;else if(V.isBatchedMesh&&Ie.batchingColor===!1&&V._colorsTexture!==null)Et=!0;else if(V.isInstancedMesh&&Ie.instancing===!1)Et=!0;else if(!V.isInstancedMesh&&Ie.instancing===!0)Et=!0;else if(V.isSkinnedMesh&&Ie.skinning===!1)Et=!0;else if(!V.isSkinnedMesh&&Ie.skinning===!0)Et=!0;else if(V.isInstancedMesh&&Ie.instancingColor===!0&&V.instanceColor===null)Et=!0;else if(V.isInstancedMesh&&Ie.instancingColor===!1&&V.instanceColor!==null)Et=!0;else if(V.isInstancedMesh&&Ie.instancingMorph===!0&&V.morphTexture===null)Et=!0;else if(V.isInstancedMesh&&Ie.instancingMorph===!1&&V.morphTexture!==null)Et=!0;else if(Ie.envMap!==Ue)Et=!0;else if(k.fog===!0&&Ie.fog!==xe)Et=!0;else if(Ie.numClippingPlanes!==void 0&&(Ie.numClippingPlanes!==q.numPlanes||Ie.numIntersection!==q.numIntersection))Et=!0;else if(Ie.vertexAlphas!==et)Et=!0;else if(Ie.vertexTangents!==dt)Et=!0;else if(Ie.morphTargets!==Pe)Et=!0;else if(Ie.morphNormals!==ft)Et=!0;else if(Ie.morphColors!==Zt)Et=!0;else if(Ie.morphTargetsCount!==cn)Et=!0;else if(Ie.numLightProbeGrids!==Hi(v.state.lightProbeGridArray))Et=!0;else if(Ie.outputColorSpace!==_e||Ie.toneMapping!==Ft)gs=!0}else Et=!0,Ie.__version=k.version;let un=Ie.currentProgram;if(Et===!0||gs===!0){if(un=gs===!0?yi(k,D,V,_e,Ft):_n(k,D,V),P&&k.isNodeMaterial)P.onUpdateProgram(k,un,Ie)}let To=!1,zi=!1,_s=!1,xt=un.getUniforms(),on=Ie.uniforms;if(pe.useProgram(un.program))To=!0,zi=!0,_s=!0;if(k.id!==ae)ae=k.id,zi=!0;if(To||X!==w){if(pe.buffers.depth.getReversed()&&w.reversedDepth!==!0)w._reversedDepth=!0,w.updateProjectionMatrix();xt.setValue(F,"projectionMatrix",w.projectionMatrix),xt.setValue(F,"viewMatrix",w.matrixWorldInverse);let tn=xt.map.cameraPosition;if(tn!==void 0)tn.setValue(F,At.setFromMatrixPosition(w.matrixWorld));if(Tt.logarithmicDepthBuffer)xt.setValue(F,"logDepthBufFC",2/(Math.log(w.far+1)/Math.LN2));if(k.isMeshPhongMaterial||k.isMeshToonMaterial||k.isMeshLambertMaterial||k.isMeshBasicMaterial||k.isMeshStandardMaterial||k.isShaderMaterial)xt.setValue(F,"isOrthographic",w.isOrthographicCamera===!0);if(X!==w)X=w,zi=!0,_s=!0}if(Ie.needsLights){if(xn.state.sunShadowMap.length>0)xt.setValue(F,"sunShadowMap",xn.state.sunShadowMap,Le);if(xn.state.directionalShadowMap.length>0)xt.setValue(F,"directionalShadowMap",xn.state.directionalShadowMap,Le);if(xn.state.spotShadowMap.length>0)xt.setValue(F,"spotShadowMap",xn.state.spotShadowMap,Le);if(xn.state.pointShadowMap.length>0)xt.setValue(F,"pointShadowMap",xn.state.pointShadowMap,Le)}if(V.isSkinnedMesh){xt.setOptional(F,V,"bindMatrix"),xt.setOptional(F,V,"bindMatrixInverse");let Gt=V.skeleton;if(Gt){if(Gt.boneTexture===null)Gt.computeBoneTexture();xt.setValue(F,"boneTexture",Gt.boneTexture,Le)}}if(V.isBatchedMesh){if(xt.setOptional(F,V,"batchingTexture"),xt.setValue(F,"batchingTexture",V._matricesTexture,Le),xt.setOptional(F,V,"batchingIdTexture"),xt.setValue(F,"batchingIdTexture",V._indirectTexture,Le),xt.setOptional(F,V,"batchingColorTexture"),V._colorsTexture!==null)xt.setValue(F,"batchingColorTexture",V._colorsTexture,Le)}let Yn=Z.morphAttributes;if(Yn.position!==void 0||Yn.normal!==void 0||Yn.color!==void 0)N.update(V,Z,un);if(zi||Ie.receiveShadow!==V.receiveShadow)Ie.receiveShadow=V.receiveShadow,xt.setValue(F,"receiveShadow",V.receiveShadow);if((k.isMeshStandardMaterial||k.isMeshLambertMaterial||k.isMeshPhongMaterial)&&k.envMap===null&&D.environment!==null)on.envMapIntensity.value=D.environmentIntensity;if(on.dfgLUT!==void 0)on.dfgLUT.value=GM();if(zi){if(xt.setValue(F,"toneMappingExposure",R.toneMappingExposure),Ie.needsLights)Lt(on,_s);if(xe&&k.fog===!0)z.refreshFogUniforms(on,xe);if(z.refreshMaterialUniforms(on,k,Ne,Ce,v.state.transmissionRenderTarget[w.id]),Ie.needsLights&&Ie.numLightProbeGrids>0){let Gt=b,tn=0;for(let vi of v.state.lightProbeGridArray){if(vi.texture===null)continue;Gt.textures[tn]=vi.texture,Gt.min[tn]=vi.boundingBox.min,Gt.max[tn]=vi.boundingBox.max,Gt.resolution[tn]=vi.resolution,tn++}for(let vi in Gt)Gt[vi].length=tn;on.probesSH.value=Gt.textures,on.probesMin.value=Gt.min,on.probesMax.value=Gt.max,on.probesResolution.value=Gt.resolution}mo.upload(F,It(Ie),on,Le)}if(k.isShaderMaterial&&k.uniformsNeedUpdate===!0)mo.upload(F,It(Ie),on,Le),k.uniformsNeedUpdate=!1;if(k.isSpriteMaterial)xt.setValue(F,"center",V.center);if(xt.setValue(F,"modelViewMatrix",V.modelViewMatrix),xt.setValue(F,"normalMatrix",V.normalMatrix),xt.setValue(F,"modelMatrix",V.matrixWorld),k.uniformsGroups!==void 0){let Gt=k.uniformsGroups;for(let tn=0,vi=Gt.length;tn<vi;tn++){let uh=Gt[tn];he.update(uh,un),he.bind(uh,un)}}return un}function Lt(w,D){w.ambientLightColor.needsUpdate=D,w.lightProbe.needsUpdate=D,w.sunLights.needsUpdate=D,w.sunLightShadows.needsUpdate=D,w.directionalLights.needsUpdate=D,w.directionalLightShadows.needsUpdate=D,w.pointLights.needsUpdate=D,w.pointLightShadows.needsUpdate=D,w.spotLights.needsUpdate=D,w.spotLightShadows.needsUpdate=D,w.rectAreaLights.needsUpdate=D,w.hemisphereLights.needsUpdate=D}function ms(w){return w.isMeshLambertMaterial||w.isMeshToonMaterial||w.isMeshPhongMaterial||w.isMeshStandardMaterial||w.isShadowMaterial||w.isShaderMaterial&&w.lights===!0}this.getActiveCubeFace=function(){return ee},this.getActiveMipmapLevel=function(){return K},this.getRenderTarget=function(){return O},this.setRenderTargetTextures=function(w,D,Z){let k=Fe.get(w);if(k.__autoAllocateDepthBuffer=w.resolveDepthBuffer===!1,k.__autoAllocateDepthBuffer===!1)k.__useRenderToTexture=!1;Fe.get(w.texture).__webglTexture=D,Fe.get(w.depthTexture).__webglTexture=k.__autoAllocateDepthBuffer?void 0:Z,k.__hasExternalTextures=!0},this.setRenderTargetFramebuffer=function(w,D){let Z=Fe.get(w);Z.__webglFramebuffer=D,Z.__useDefaultFramebuffer=D===void 0},this.setRenderTarget=function(w,D=0,Z=0){O=w,ee=D,K=Z;let k=null,V=!1,xe=!1;if(w){let _e=Fe.get(w);if(_e.__useDefaultFramebuffer!==void 0){pe.bindFramebuffer(F.FRAMEBUFFER,_e.__webglFramebuffer),G.copy(w.viewport),ie.copy(w.scissor),be=w.scissorTest,pe.viewport(G),pe.scissor(ie),pe.setScissorTest(be),ae=-1;return}else if(_e.__webglFramebuffer===void 0)Le.setupRenderTarget(w);else if(_e.__hasExternalTextures)Le.rebindTextures(w,Fe.get(w.texture).__webglTexture,Fe.get(w.depthTexture).__webglTexture);else if(w.depthBuffer){let et=w.depthTexture;if(_e.__boundDepthTexture!==et){if(et!==null&&Fe.has(et)&&(w.width!==et.image.width||w.height!==et.image.height))throw Error("THREE.WebGLRenderer: Attached DepthTexture is initialized to the incorrect size.");Le.setupDepthRenderbuffer(w)}}let Ee=w.texture;if(Ee.isData3DTexture||Ee.isDataArrayTexture||Ee.isCompressedArrayTexture)xe=!0;let Ue=Fe.get(w).__webglFramebuffer;if(w.isWebGLCubeRenderTarget){if(Array.isArray(Ue[D]))k=Ue[D][Z];else k=Ue[D];V=!0}else if(w.samples>0&&Le.useMultisampledRTT(w)===!1)k=Fe.get(w).__webglMultisampledFramebuffer;else if(Array.isArray(Ue))k=Ue[Z];else k=Ue;G.copy(w.viewport),ie.copy(w.scissor),be=w.scissorTest}else G.copy(Qe).multiplyScalar(Ne).floor(),ie.copy(Xe).multiplyScalar(Ne).floor(),be=ht;if(Z!==0)k=B;if(pe.bindFramebuffer(F.FRAMEBUFFER,k))pe.drawBuffers(w,k);if(pe.viewport(G),pe.scissor(ie),pe.setScissorTest(be),V){let _e=Fe.get(w.texture);F.framebufferTexture2D(F.FRAMEBUFFER,F.COLOR_ATTACHMENT0,F.TEXTURE_CUBE_MAP_POSITIVE_X+D,_e.__webglTexture,Z)}else if(xe){let _e=D;for(let Ee=0;Ee<w.textures.length;Ee++){let Ue=Fe.get(w.textures[Ee]);F.framebufferTextureLayer(F.FRAMEBUFFER,F.COLOR_ATTACHMENT0+Ee,Ue.__webglTexture,Z,_e)}}else if(w!==null&&Z!==0){let _e=Fe.get(w.texture);F.framebufferTexture2D(F.FRAMEBUFFER,F.COLOR_ATTACHMENT0,F.TEXTURE_2D,_e.__webglTexture,Z)}ae=-1};function Bn(w){let D=Fe.get(w);if(D.__readFormat!==w.format||D.__readType!==w.type)D.__readFormat=w.format,D.__readType=w.type,D.__formatReadable=Tt.textureFormatReadable(w.format),D.__typeReadable=Tt.textureTypeReadable(w.type);return D}if(this.readRenderTargetPixels=function(w,D,Z,k,V,xe,Ae,_e=0){if(!(w&&w.isWebGLRenderTarget)){Ze("WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");return}let Ee=Fe.get(w).__webglFramebuffer;if(w.isWebGLCubeRenderTarget&&Ae!==void 0){if(Ee=Ee[Ae],Array.isArray(Ee))Ee=Ee[0]}if(Ee){pe.bindFramebuffer(F.FRAMEBUFFER,Ee);try{let Ue=w.textures[_e],{format:et,type:dt}=Ue;if(w.textures.length>1)F.readBuffer(F.COLOR_ATTACHMENT0+_e);let Pe=Bn(Ue);if(Pe.__formatReadable===!1){Ze("WebGLRenderer.readRenderTargetPixels: renderTarget is not in RGBA or implementation defined format.");return}if(Pe.__typeReadable===!1){Ze("WebGLRenderer.readRenderTargetPixels: renderTarget is not in UnsignedByteType or implementation defined type.");return}if(D>=0&&D<=w.width-k&&(Z>=0&&Z<=w.height-V))F.readPixels(D,Z,k,V,le.convert(et),le.convert(dt),xe)}finally{let Ue=O!==null?Fe.get(O).__webglFramebuffer:null;pe.bindFramebuffer(F.FRAMEBUFFER,Ue)}}},this.readRenderTargetPixelsAsync=async function(w,D,Z,k,V,xe,Ae,_e=0){if(!(w&&w.isWebGLRenderTarget))throw Error("THREE.WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");let Ee=Fe.get(w).__webglFramebuffer;if(w.isWebGLCubeRenderTarget&&Ae!==void 0){if(Ee=Ee[Ae],Array.isArray(Ee))Ee=Ee[0]}if(Ee)if(D>=0&&D<=w.width-k&&(Z>=0&&Z<=w.height-V)){pe.bindFramebuffer(F.FRAMEBUFFER,Ee);let Ue=w.textures[_e],{format:et,type:dt}=Ue;if(w.textures.length>1)F.readBuffer(F.COLOR_ATTACHMENT0+_e);let Pe=Bn(Ue);if(Pe.__formatReadable===!1)throw Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in RGBA or implementation defined format.");if(Pe.__typeReadable===!1)throw Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in UnsignedByteType or implementation defined type.");let ft=F.createBuffer();F.bindBuffer(F.PIXEL_PACK_BUFFER,ft),F.bufferData(F.PIXEL_PACK_BUFFER,xe.byteLength,F.STREAM_READ),F.readPixels(D,Z,k,V,le.convert(et),le.convert(dt),0),F.bindBuffer(F.PIXEL_PACK_BUFFER,null);let Zt=O!==null?Fe.get(O).__webglFramebuffer:null;pe.bindFramebuffer(F.FRAMEBUFFER,Zt);let Ft=F.fenceSync(F.SYNC_GPU_COMMANDS_COMPLETE,0);return F.flush(),await mf(F,Ft,4),F.bindBuffer(F.PIXEL_PACK_BUFFER,ft),F.getBufferSubData(F.PIXEL_PACK_BUFFER,0,xe),F.bindBuffer(F.PIXEL_PACK_BUFFER,null),F.deleteBuffer(ft),F.deleteSync(Ft),xe}else throw Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: requested read bounds are out of range.")},this.copyFramebufferToTexture=function(w,D=null,Z=0){let k=Math.pow(2,-Z),V=Math.floor(w.image.width*k),xe=Math.floor(w.image.height*k),Ae=D!==null?D.x:0,_e=D!==null?D.y:0;Le.setTexture2D(w,0),F.copyTexSubImage2D(F.TEXTURE_2D,Z,0,0,Ae,_e,V,xe),pe.unbindTexture()},this.copyTextureToTexture=function(w,D,Z=null,k=null,V=0,xe=0){let Ae,_e,Ee,Ue,et,dt,Pe,ft,Zt,Ft=w.isCompressedTexture?w.mipmaps[xe]:w.image;if(Z!==null)Ae=Z.max.x-Z.min.x,_e=Z.max.y-Z.min.y,Ee=Z.isBox3?Z.max.z-Z.min.z:1,Ue=Z.min.x,et=Z.min.y,dt=Z.isBox3?Z.min.z:0;else{let xt=Math.pow(2,-V);if(Ae=Math.floor(Ft.width*xt),_e=Math.floor(Ft.height*xt),w.isDataArrayTexture)Ee=Ft.depth;else if(w.isData3DTexture)Ee=Math.floor(Ft.depth*xt);else Ee=1;Ue=0,et=0,dt=0}if(k!==null)Pe=k.x,ft=k.y,Zt=k.z;else Pe=0,ft=0,Zt=0;let Nt=le.convert(D.format),cn=le.convert(D.type),Ie;if(D.isData3DTexture)Le.setTexture3D(D,0),Ie=F.TEXTURE_3D;else if(D.isDataArrayTexture||D.isCompressedArrayTexture)Le.setTexture2DArray(D,0),Ie=F.TEXTURE_2D_ARRAY;else Le.setTexture2D(D,0),Ie=F.TEXTURE_2D;pe.activeTexture(F.TEXTURE0),pe.pixelStorei(F.UNPACK_FLIP_Y_WEBGL,D.flipY),pe.pixelStorei(F.UNPACK_PREMULTIPLY_ALPHA_WEBGL,D.premultiplyAlpha),pe.pixelStorei(F.UNPACK_ALIGNMENT,D.unpackAlignment);let xn=pe.getParameter(F.UNPACK_ROW_LENGTH),Et=pe.getParameter(F.UNPACK_IMAGE_HEIGHT),gs=pe.getParameter(F.UNPACK_SKIP_PIXELS),un=pe.getParameter(F.UNPACK_SKIP_ROWS),To=pe.getParameter(F.UNPACK_SKIP_IMAGES);pe.pixelStorei(F.UNPACK_ROW_LENGTH,Ft.width),pe.pixelStorei(F.UNPACK_IMAGE_HEIGHT,Ft.height),pe.pixelStorei(F.UNPACK_SKIP_PIXELS,Ue),pe.pixelStorei(F.UNPACK_SKIP_ROWS,et),pe.pixelStorei(F.UNPACK_SKIP_IMAGES,dt);let zi=w.isDataArrayTexture||w.isData3DTexture,_s=D.isDataArrayTexture||D.isData3DTexture;if(w.isDepthTexture){let xt=Fe.get(w),on=Fe.get(D),Yn=Fe.get(xt.__renderTarget),Gt=Fe.get(on.__renderTarget);pe.bindFramebuffer(F.READ_FRAMEBUFFER,Yn.__webglFramebuffer),pe.bindFramebuffer(F.DRAW_FRAMEBUFFER,Gt.__webglFramebuffer);for(let tn=0;tn<Ee;tn++){if(zi)F.framebufferTextureLayer(F.READ_FRAMEBUFFER,F.COLOR_ATTACHMENT0,Fe.get(w).__webglTexture,V,dt+tn),F.framebufferTextureLayer(F.DRAW_FRAMEBUFFER,F.COLOR_ATTACHMENT0,Fe.get(D).__webglTexture,xe,Zt+tn);F.blitFramebuffer(Ue,et,Ue+Ae,et+_e,Pe,ft,Pe+Ae,ft+_e,F.DEPTH_BUFFER_BIT,F.NEAREST)}pe.bindFramebuffer(F.READ_FRAMEBUFFER,null),pe.bindFramebuffer(F.DRAW_FRAMEBUFFER,null)}else if(V!==0||w.isRenderTargetTexture||Fe.has(w)){let xt=Fe.get(w),on=Fe.get(D);pe.bindFramebuffer(F.READ_FRAMEBUFFER,J),pe.bindFramebuffer(F.DRAW_FRAMEBUFFER,I);for(let Yn=0;Yn<Ee;Yn++){if(zi)F.framebufferTextureLayer(F.READ_FRAMEBUFFER,F.COLOR_ATTACHMENT0,xt.__webglTexture,V,dt+Yn);else F.framebufferTexture2D(F.READ_FRAMEBUFFER,F.COLOR_ATTACHMENT0,F.TEXTURE_2D,xt.__webglTexture,V);if(_s)F.framebufferTextureLayer(F.DRAW_FRAMEBUFFER,F.COLOR_ATTACHMENT0,on.__webglTexture,xe,Zt+Yn);else F.framebufferTexture2D(F.DRAW_FRAMEBUFFER,F.COLOR_ATTACHMENT0,F.TEXTURE_2D,on.__webglTexture,xe);if(V!==0)F.blitFramebuffer(Ue,et,Ue+Ae,et+_e,Pe,ft,Pe+Ae,ft+_e,F.COLOR_BUFFER_BIT,F.NEAREST);else if(_s)F.copyTexSubImage3D(Ie,xe,Pe,ft,Zt+Yn,Ue,et,Ae,_e);else F.copyTexSubImage2D(Ie,xe,Pe,ft,Ue,et,Ae,_e)}pe.bindFramebuffer(F.READ_FRAMEBUFFER,null),pe.bindFramebuffer(F.DRAW_FRAMEBUFFER,null)}else if(_s)if(w.isDataTexture||w.isData3DTexture)F.texSubImage3D(Ie,xe,Pe,ft,Zt,Ae,_e,Ee,Nt,cn,Ft.data);else if(D.isCompressedArrayTexture)F.compressedTexSubImage3D(Ie,xe,Pe,ft,Zt,Ae,_e,Ee,Nt,Ft.data);else F.texSubImage3D(Ie,xe,Pe,ft,Zt,Ae,_e,Ee,Nt,cn,Ft);else if(w.isDataTexture)F.texSubImage2D(F.TEXTURE_2D,xe,Pe,ft,Ae,_e,Nt,cn,Ft.data);else if(w.isCompressedTexture)F.compressedTexSubImage2D(F.TEXTURE_2D,xe,Pe,ft,Ft.width,Ft.height,Nt,Ft.data);else F.texSubImage2D(F.TEXTURE_2D,xe,Pe,ft,Ae,_e,Nt,cn,Ft);if(pe.pixelStorei(F.UNPACK_ROW_LENGTH,xn),pe.pixelStorei(F.UNPACK_IMAGE_HEIGHT,Et),pe.pixelStorei(F.UNPACK_SKIP_PIXELS,gs),pe.pixelStorei(F.UNPACK_SKIP_ROWS,un),pe.pixelStorei(F.UNPACK_SKIP_IMAGES,To),xe===0&&D.generateMipmaps===!0&&D.mipmapsAutoUpdate===!0)F.generateMipmap(Ie);pe.unbindTexture()},this.initRenderTarget=function(w){if(Fe.get(w).__webglFramebuffer===void 0)Le.setupRenderTarget(w)},this.initTexture=function(w){if(w.isCubeTexture)Le.setTextureCube(w,0);else if(w.isData3DTexture)Le.setTexture3D(w,0);else if(w.isDataArrayTexture||w.isCompressedArrayTexture)Le.setTexture2DArray(w,0);else Le.setTexture2D(w,0);pe.unbindTexture()},this.resetState=function(){ee=0,K=0,O=null,pe.reset(),ce.reset()},typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}get coordinateSystem(){return Gc}get outputColorSpace(){return this._outputColorSpace}set outputColorSpace(e){this._outputColorSpace=e;let t=this.getContext();t.drawingBufferColorSpace=st._getDrawingBufferColorSpace(e),t.unpackColorSpace=st._getUnpackColorSpace()}}var hp={type:"change"},mu={type:"start"},fp={type:"end"},Ga=new Li,dp=new Sn,WM=Math.cos(70*Ve.DEG2RAD),en=new A,Tn=2*Math.PI,bt={NONE:-1,ROTATE:0,DOLLY:1,PAN:2,TOUCH_ROTATE:3,TOUCH_PAN:4,TOUCH_DOLLY_PAN:5,TOUCH_DOLLY_ROTATE:6},pu=0.000001;class gu extends Oa{constructor(e,t=null){super(e,t);if(this.state=bt.NONE,this.target=new A,this.cursor=new A,this.minDistance=0,this.maxDistance=1/0,this.minZoom=0,this.maxZoom=1/0,this.minTargetRadius=0,this.maxTargetRadius=1/0,this.minPolarAngle=0,this.maxPolarAngle=Math.PI,this.minAzimuthAngle=-1/0,this.maxAzimuthAngle=1/0,this.enableDamping=!1,this.dampingFactor=0.05,this.enableZoom=!0,this.zoomSpeed=1,this.enableRotate=!0,this.rotateSpeed=1,this.keyRotateSpeed=1,this.enablePan=!0,this.panSpeed=1,this.screenSpacePanning=!0,this.keyPanSpeed=7,this.zoomToCursor=!1,this.autoRotate=!1,this.autoRotateSpeed=2,this.keys={LEFT:"ArrowLeft",UP:"ArrowUp",RIGHT:"ArrowRight",BOTTOM:"ArrowDown"},this.mouseButtons={LEFT:$i.ROTATE,MIDDLE:$i.DOLLY,RIGHT:$i.PAN},this.touches={ONE:ji.ROTATE,TWO:ji.DOLLY_PAN},this.target0=this.target.clone(),this.position0=this.object.position.clone(),this.zoom0=this.object.zoom,this._cursorStyle="auto",this._domElementKeyEvents=null,this._lastPosition=new A,this._lastQuaternion=new ye,this._lastTargetPosition=new A,this._quat=new ye().setFromUnitVectors(e.up,new A(0,1,0)),this._quatInverse=this._quat.clone().invert(),this._spherical=new ho,this._sphericalDelta=new ho,this._scale=1,this._panOffset=new A,this._rotateStart=new De,this._rotateEnd=new De,this._rotateDelta=new De,this._panStart=new De,this._panEnd=new De,this._panDelta=new De,this._dollyStart=new De,this._dollyEnd=new De,this._dollyDelta=new De,this._dollyDirection=new A,this._mouse=new De,this._performCursorZoom=!1,this._pointers=[],this._pointerPositions={},this._controlActive=!1,this._onPointerMove=qM.bind(this),this._onPointerDown=XM.bind(this),this._onPointerUp=YM.bind(this),this._onContextMenu=eS.bind(this),this._onMouseWheel=jM.bind(this),this._onKeyDown=KM.bind(this),this._onTouchStart=JM.bind(this),this._onTouchMove=QM.bind(this),this._onMouseDown=ZM.bind(this),this._onMouseMove=$M.bind(this),this._interceptControlDown=tS.bind(this),this._interceptControlUp=nS.bind(this),this.domElement!==null)this.connect(this.domElement);this.update()}set cursorStyle(e){if(this._cursorStyle=e,e==="grab")this.domElement.style.cursor="grab";else this.domElement.style.cursor="auto"}get cursorStyle(){return this._cursorStyle}connect(e){super.connect(e),this.domElement.addEventListener("pointerdown",this._onPointerDown),this.domElement.addEventListener("pointercancel",this._onPointerUp),this.domElement.addEventListener("contextmenu",this._onContextMenu),this.domElement.addEventListener("wheel",this._onMouseWheel,{passive:!1}),this.domElement.ownerDocument.addEventListener("keydown",this._interceptControlDown,{passive:!0,capture:!0}),this.domElement.style.touchAction="none"}disconnect(){this.state=bt.NONE,this.domElement.removeEventListener("pointerdown",this._onPointerDown),this.domElement.ownerDocument.removeEventListener("pointermove",this._onPointerMove),this.domElement.ownerDocument.removeEventListener("pointerup",this._onPointerUp),this.domElement.removeEventListener("pointercancel",this._onPointerUp),this.domElement.removeEventListener("wheel",this._onMouseWheel),this.domElement.removeEventListener("contextmenu",this._onContextMenu),this.stopListenToKeyEvents(),this.domElement.ownerDocument.removeEventListener("keydown",this._interceptControlDown,{capture:!0}),this.domElement.ownerDocument.removeEventListener("keyup",this._interceptControlUp,{capture:!0}),this._controlActive=!1,this._pointers.length=0,this._pointerPositions={},this.domElement.style.touchAction="",this.domElement.style.cursor="auto"}dispose(){this.disconnect()}getPolarAngle(){return this._spherical.phi}getAzimuthalAngle(){return this._spherical.theta}getDistance(){return this.object.position.distanceTo(this.target)}listenToKeyEvents(e){e.addEventListener("keydown",this._onKeyDown),this._domElementKeyEvents=e}stopListenToKeyEvents(){if(this._domElementKeyEvents!==null)this._domElementKeyEvents.removeEventListener("keydown",this._onKeyDown),this._domElementKeyEvents=null}saveState(){this.target0.copy(this.target),this.position0.copy(this.object.position),this.zoom0=this.object.zoom}reset(){this.target.copy(this.target0),this.object.position.copy(this.position0),this.object.zoom=this.zoom0,this.object.updateProjectionMatrix(),this.dispatchEvent(hp),this.update(),this.state=bt.NONE}pan(e,t){this._pan(e,t),this.update()}dollyIn(e){this._dollyIn(e),this.update()}dollyOut(e){this._dollyOut(e),this.update()}rotateLeft(e){this._rotateLeft(e),this.update()}rotateUp(e){this._rotateUp(e),this.update()}update(e=null){let t=this.object.position;if(en.copy(t).sub(this.target),en.applyQuaternion(this._quat),this._spherical.setFromVector3(en),this.autoRotate&&this.state===bt.NONE)this._rotateLeft(this._getAutoRotationAngle(e));if(this.enableDamping)this._spherical.theta+=this._sphericalDelta.theta*this.dampingFactor,this._spherical.phi+=this._sphericalDelta.phi*this.dampingFactor;else this._spherical.theta+=this._sphericalDelta.theta,this._spherical.phi+=this._sphericalDelta.phi;let n=this.minAzimuthAngle,i=this.maxAzimuthAngle;if(isFinite(n)&&isFinite(i)){if(n<-Math.PI)n+=Tn;else if(n>Math.PI)n-=Tn;if(i<-Math.PI)i+=Tn;else if(i>Math.PI)i-=Tn;if(n<=i)this._spherical.theta=Math.max(n,Math.min(i,this._spherical.theta));else this._spherical.theta=this._spherical.theta>(n+i)/2?Math.max(n,this._spherical.theta):Math.min(i,this._spherical.theta)}if(this._spherical.phi=Math.max(this.minPolarAngle,Math.min(this.maxPolarAngle,this._spherical.phi)),this._spherical.makeSafe(),this.enableDamping===!0)this.target.addScaledVector(this._panOffset,this.dampingFactor);else this.target.add(this._panOffset);this.target.sub(this.cursor),this.target.clampLength(this.minTargetRadius,this.maxTargetRadius),this.target.add(this.cursor);let s=!1;if(this.zoomToCursor&&this._performCursorZoom||this.object.isOrthographicCamera)this._spherical.radius=this._clampDistance(this._spherical.radius);else{let r=this._spherical.radius;this._spherical.radius=this._clampDistance(this._spherical.radius*this._scale),s=r!=this._spherical.radius}if(en.setFromSpherical(this._spherical),en.applyQuaternion(this._quatInverse),t.copy(this.target).add(en),this.object.lookAt(this.target),this.enableDamping===!0)this._sphericalDelta.theta*=1-this.dampingFactor,this._sphericalDelta.phi*=1-this.dampingFactor,this._panOffset.multiplyScalar(1-this.dampingFactor);else this._sphericalDelta.set(0,0,0),this._panOffset.set(0,0,0);if(this.zoomToCursor&&this._performCursorZoom){let r=null;if(this.object.isPerspectiveCamera){let o=en.length();r=this._clampDistance(o*this._scale);let a=o-r;this.object.position.addScaledVector(this._dollyDirection,a),this.object.updateMatrixWorld(),s=!!a}else if(this.object.isOrthographicCamera){let o=new A(this._mouse.x,this._mouse.y,0);o.unproject(this.object);let a=this.object.zoom;this.object.zoom=Math.max(this.minZoom,Math.min(this.maxZoom,this.object.zoom/this._scale)),this.object.updateProjectionMatrix(),s=a!==this.object.zoom;let l=new A(this._mouse.x,this._mouse.y,0);l.unproject(this.object),this.object.position.sub(l).add(o),this.object.updateMatrixWorld(),r=en.length()}else console.warn("WARNING: OrbitControls.js encountered an unknown camera type - zoom to cursor disabled."),this.zoomToCursor=!1;if(r!==null)if(this.screenSpacePanning)this.target.set(0,0,-1).transformDirection(this.object.matrix).multiplyScalar(r).add(this.object.position);else if(Ga.origin.copy(this.object.position),Ga.direction.set(0,0,-1).transformDirection(this.object.matrix),Math.abs(this.object.up.dot(Ga.direction))<WM)this.object.lookAt(this.target);else dp.setFromNormalAndCoplanarPoint(this.object.up,this.target),Ga.intersectPlane(dp,this.target)}else if(this.object.isOrthographicCamera){let r=this.object.zoom;if(this.object.zoom=Math.max(this.minZoom,Math.min(this.maxZoom,this.object.zoom/this._scale)),r!==this.object.zoom)this.object.updateProjectionMatrix(),s=!0}if(this._scale=1,this._performCursorZoom=!1,s||this._lastPosition.distanceToSquared(this.object.position)>pu||8*(1-this._lastQuaternion.dot(this.object.quaternion))>pu||this._lastTargetPosition.distanceToSquared(this.target)>pu)return this.dispatchEvent(hp),this._lastPosition.copy(this.object.position),this._lastQuaternion.copy(this.object.quaternion),this._lastTargetPosition.copy(this.target),!0;return!1}_getAutoRotationAngle(e){if(e!==null)return Tn/60*this.autoRotateSpeed*e;else return Tn/60/60*this.autoRotateSpeed}_getZoomScale(e){let t=Math.abs(e*0.01);return Math.pow(0.95,this.zoomSpeed*t)}_rotateLeft(e){this._sphericalDelta.theta-=e}_rotateUp(e){this._sphericalDelta.phi-=e}_panLeft(e,t){en.setFromMatrixColumn(t,0),en.multiplyScalar(-e),this._panOffset.add(en)}_panUp(e,t){if(this.screenSpacePanning===!0)en.setFromMatrixColumn(t,1);else en.setFromMatrixColumn(t,0),en.crossVectors(this.object.up,en);en.multiplyScalar(e),this._panOffset.add(en)}_pan(e,t){let n=this.domElement;if(this.object.isPerspectiveCamera){let i=this.object.position;en.copy(i).sub(this.target);let s=en.length();s*=Math.tan(this.object.fov/2*Math.PI/180),this._panLeft(2*e*s/n.clientHeight,this.object.matrix),this._panUp(2*t*s/n.clientHeight,this.object.matrix)}else if(this.object.isOrthographicCamera)this._panLeft(e*(this.object.right-this.object.left)/this.object.zoom/n.clientWidth,this.object.matrix),this._panUp(t*(this.object.top-this.object.bottom)/this.object.zoom/n.clientHeight,this.object.matrix);else console.warn("WARNING: OrbitControls.js encountered an unknown camera type - pan disabled."),this.enablePan=!1}_dollyOut(e){if(this.object.isPerspectiveCamera||this.object.isOrthographicCamera)this._scale/=e;else console.warn("WARNING: OrbitControls.js encountered an unknown camera type - dolly/zoom disabled."),this.enableZoom=!1}_dollyIn(e){if(this.object.isPerspectiveCamera||this.object.isOrthographicCamera)this._scale*=e;else console.warn("WARNING: OrbitControls.js encountered an unknown camera type - dolly/zoom disabled."),this.enableZoom=!1}_updateZoomParameters(e,t){if(!this.zoomToCursor)return;this._performCursorZoom=!0;let n=this.domElement.getBoundingClientRect(),i=e-n.left,s=t-n.top,{width:r,height:o}=n;this._mouse.x=i/r*2-1,this._mouse.y=-(s/o)*2+1,this._dollyDirection.set(this._mouse.x,this._mouse.y,1).unproject(this.object).sub(this.object.position).normalize()}_clampDistance(e){return Math.max(this.minDistance,Math.min(this.maxDistance,e))}_handleMouseDownRotate(e){this._rotateStart.set(e.clientX,e.clientY)}_handleMouseDownDolly(e){this._updateZoomParameters(e.clientX,e.clientY),this._dollyStart.set(e.clientX,e.clientY)}_handleMouseDownPan(e){this._panStart.set(e.clientX,e.clientY)}_handleMouseMoveRotate(e){this._rotateEnd.set(e.clientX,e.clientY),this._rotateDelta.subVectors(this._rotateEnd,this._rotateStart).multiplyScalar(this.rotateSpeed);let t=this.domElement;this._rotateLeft(Tn*this._rotateDelta.x/t.clientHeight),this._rotateUp(Tn*this._rotateDelta.y/t.clientHeight),this._rotateStart.copy(this._rotateEnd),this.update()}_handleMouseMoveDolly(e){if(this._dollyEnd.set(e.clientX,e.clientY),this._dollyDelta.subVectors(this._dollyEnd,this._dollyStart),this._dollyDelta.y>0)this._dollyOut(this._getZoomScale(this._dollyDelta.y));else if(this._dollyDelta.y<0)this._dollyIn(this._getZoomScale(this._dollyDelta.y));if(this._dollyStart.copy(this._dollyEnd),this.zoomToCursor)this._performCursorZoom=!0,this._dollyDirection.set(this._mouse.x,this._mouse.y,1).unproject(this.object).sub(this.object.position).normalize();this.update()}_handleMouseMovePan(e){this._panEnd.set(e.clientX,e.clientY),this._panDelta.subVectors(this._panEnd,this._panStart).multiplyScalar(this.panSpeed),this._pan(this._panDelta.x,this._panDelta.y),this._panStart.copy(this._panEnd),this.update()}_handleMouseWheel(e){if(this._updateZoomParameters(e.clientX,e.clientY),e.deltaY<0)this._dollyIn(this._getZoomScale(e.deltaY));else if(e.deltaY>0)this._dollyOut(this._getZoomScale(e.deltaY));this.update()}_handleKeyDown(e){let t=!1;switch(e.code){case this.keys.UP:if(e.ctrlKey||e.metaKey||e.shiftKey){if(this.enableRotate)this._rotateUp(Tn*this.keyRotateSpeed/this.domElement.clientHeight)}else if(this.enablePan)this._pan(0,this.keyPanSpeed);t=!0;break;case this.keys.BOTTOM:if(e.ctrlKey||e.metaKey||e.shiftKey){if(this.enableRotate)this._rotateUp(-Tn*this.keyRotateSpeed/this.domElement.clientHeight)}else if(this.enablePan)this._pan(0,-this.keyPanSpeed);t=!0;break;case this.keys.LEFT:if(e.ctrlKey||e.metaKey||e.shiftKey){if(this.enableRotate)this._rotateLeft(Tn*this.keyRotateSpeed/this.domElement.clientHeight)}else if(this.enablePan)this._pan(this.keyPanSpeed,0);t=!0;break;case this.keys.RIGHT:if(e.ctrlKey||e.metaKey||e.shiftKey){if(this.enableRotate)this._rotateLeft(-Tn*this.keyRotateSpeed/this.domElement.clientHeight)}else if(this.enablePan)this._pan(-this.keyPanSpeed,0);t=!0;break}if(t)e.preventDefault(),this.update()}_handleTouchStartRotate(e){if(this._pointers.length===1)this._rotateStart.set(e.pageX,e.pageY);else{let t=this._getSecondPointerPosition(e),n=0.5*(e.pageX+t.x),i=0.5*(e.pageY+t.y);this._rotateStart.set(n,i)}}_handleTouchStartPan(e){if(this._pointers.length===1)this._panStart.set(e.pageX,e.pageY);else{let t=this._getSecondPointerPosition(e),n=0.5*(e.pageX+t.x),i=0.5*(e.pageY+t.y);this._panStart.set(n,i)}}_handleTouchStartDolly(e){let t=this._getSecondPointerPosition(e),n=e.pageX-t.x,i=e.pageY-t.y,s=Math.sqrt(n*n+i*i);this._dollyStart.set(0,s)}_handleTouchStartDollyPan(e){if(this.enableZoom)this._handleTouchStartDolly(e);if(this.enablePan)this._handleTouchStartPan(e)}_handleTouchStartDollyRotate(e){if(this.enableZoom)this._handleTouchStartDolly(e);if(this.enableRotate)this._handleTouchStartRotate(e)}_handleTouchMoveRotate(e){if(this._pointers.length==1)this._rotateEnd.set(e.pageX,e.pageY);else{let n=this._getSecondPointerPosition(e),i=0.5*(e.pageX+n.x),s=0.5*(e.pageY+n.y);this._rotateEnd.set(i,s)}this._rotateDelta.subVectors(this._rotateEnd,this._rotateStart).multiplyScalar(this.rotateSpeed);let t=this.domElement;this._rotateLeft(Tn*this._rotateDelta.x/t.clientHeight),this._rotateUp(Tn*this._rotateDelta.y/t.clientHeight),this._rotateStart.copy(this._rotateEnd)}_handleTouchMovePan(e){if(this._pointers.length===1)this._panEnd.set(e.pageX,e.pageY);else{let t=this._getSecondPointerPosition(e),n=0.5*(e.pageX+t.x),i=0.5*(e.pageY+t.y);this._panEnd.set(n,i)}this._panDelta.subVectors(this._panEnd,this._panStart).multiplyScalar(this.panSpeed),this._pan(this._panDelta.x,this._panDelta.y),this._panStart.copy(this._panEnd)}_handleTouchMoveDolly(e){let t=this._getSecondPointerPosition(e),n=e.pageX-t.x,i=e.pageY-t.y,s=Math.sqrt(n*n+i*i);this._dollyEnd.set(0,s),this._dollyDelta.set(0,Math.pow(this._dollyEnd.y/this._dollyStart.y,this.zoomSpeed)),this._dollyOut(this._dollyDelta.y),this._dollyStart.copy(this._dollyEnd);let r=(e.pageX+t.x)*0.5,o=(e.pageY+t.y)*0.5;this._updateZoomParameters(r,o)}_handleTouchMoveDollyPan(e){if(this.enableZoom)this._handleTouchMoveDolly(e);if(this.enablePan)this._handleTouchMovePan(e)}_handleTouchMoveDollyRotate(e){if(this.enableZoom)this._handleTouchMoveDolly(e);if(this.enableRotate)this._handleTouchMoveRotate(e)}_addPointer(e){this._pointers.push(e.pointerId)}_removePointer(e){delete this._pointerPositions[e.pointerId];for(let t=0;t<this._pointers.length;t++)if(this._pointers[t]==e.pointerId){this._pointers.splice(t,1);return}}_isTrackingPointer(e){for(let t=0;t<this._pointers.length;t++)if(this._pointers[t]==e.pointerId)return!0;return!1}_trackPointer(e){let t=this._pointerPositions[e.pointerId];if(t===void 0)t=new De,this._pointerPositions[e.pointerId]=t;t.set(e.pageX,e.pageY)}_getSecondPointerPosition(e){let t=e.pointerId===this._pointers[0]?this._pointers[1]:this._pointers[0];return this._pointerPositions[t]}_customWheelEvent(e){let t=e.deltaMode,n={clientX:e.clientX,clientY:e.clientY,deltaY:e.deltaY};switch(t){case 1:n.deltaY*=16;break;case 2:n.deltaY*=100;break}if(e.ctrlKey&&!this._controlActive)n.deltaY*=10;return n}}function XM(e){if(this.enabled===!1)return;if(this._pointers.length===0)this.domElement.setPointerCapture(e.pointerId),this.domElement.ownerDocument.addEventListener("pointermove",this._onPointerMove),this.domElement.ownerDocument.addEventListener("pointerup",this._onPointerUp);if(this._isTrackingPointer(e))return;if(this._addPointer(e),e.pointerType==="touch")this._onTouchStart(e);else this._onMouseDown(e);if(this._cursorStyle==="grab")this.domElement.style.cursor="grabbing"}function qM(e){if(this.enabled===!1)return;if(e.pointerType==="touch")this._onTouchMove(e);else this._onMouseMove(e)}function YM(e){switch(this._removePointer(e),this._pointers.length){case 0:if(this.domElement.releasePointerCapture(e.pointerId),this.domElement.ownerDocument.removeEventListener("pointermove",this._onPointerMove),this.domElement.ownerDocument.removeEventListener("pointerup",this._onPointerUp),this.dispatchEvent(fp),this.state=bt.NONE,this._cursorStyle==="grab")this.domElement.style.cursor="grab";break;case 1:let t=this._pointers[0],n=this._pointerPositions[t];this._onTouchStart({pointerId:t,pageX:n.x,pageY:n.y});break}}function ZM(e){let t;switch(e.button){case 0:t=this.mouseButtons.LEFT;break;case 1:t=this.mouseButtons.MIDDLE;break;case 2:t=this.mouseButtons.RIGHT;break;default:t=-1}switch(t){case $i.DOLLY:if(this.enableZoom===!1)return;this._handleMouseDownDolly(e),this.state=bt.DOLLY;break;case $i.ROTATE:if(e.ctrlKey||e.metaKey||e.shiftKey){if(this.enablePan===!1)return;this._handleMouseDownPan(e),this.state=bt.PAN}else{if(this.enableRotate===!1)return;this._handleMouseDownRotate(e),this.state=bt.ROTATE}break;case $i.PAN:if(e.ctrlKey||e.metaKey||e.shiftKey){if(this.enableRotate===!1)return;this._handleMouseDownRotate(e),this.state=bt.ROTATE}else{if(this.enablePan===!1)return;this._handleMouseDownPan(e),this.state=bt.PAN}break;default:this.state=bt.NONE}if(this.state!==bt.NONE)this.dispatchEvent(mu)}function $M(e){switch(this.state){case bt.ROTATE:if(this.enableRotate===!1)return;this._handleMouseMoveRotate(e);break;case bt.DOLLY:if(this.enableZoom===!1)return;this._handleMouseMoveDolly(e);break;case bt.PAN:if(this.enablePan===!1)return;this._handleMouseMovePan(e);break}}function jM(e){if(this.enabled===!1||this.enableZoom===!1||this.state!==bt.NONE)return;e.preventDefault(),this.dispatchEvent(mu),this._handleMouseWheel(this._customWheelEvent(e)),this.dispatchEvent(fp)}function KM(e){if(this.enabled===!1)return;this._handleKeyDown(e)}function JM(e){switch(this._trackPointer(e),this._pointers.length){case 1:switch(this.touches.ONE){case ji.ROTATE:if(this.enableRotate===!1){this.state=bt.NONE;break}this._handleTouchStartRotate(e),this.state=bt.TOUCH_ROTATE;break;case ji.PAN:if(this.enablePan===!1){this.state=bt.NONE;break}this._handleTouchStartPan(e),this.state=bt.TOUCH_PAN;break;default:this.state=bt.NONE}break;case 2:switch(this.touches.TWO){case ji.DOLLY_PAN:if(this.enableZoom===!1&&this.enablePan===!1)return;this._handleTouchStartDollyPan(e),this.state=bt.TOUCH_DOLLY_PAN;break;case ji.DOLLY_ROTATE:if(this.enableZoom===!1&&this.enableRotate===!1)return;this._handleTouchStartDollyRotate(e),this.state=bt.TOUCH_DOLLY_ROTATE;break;default:this.state=bt.NONE}break;default:this.state=bt.NONE}if(this.state!==bt.NONE)this.dispatchEvent(mu)}function QM(e){switch(this._trackPointer(e),this.state){case bt.TOUCH_ROTATE:if(this.enableRotate===!1)return;this._handleTouchMoveRotate(e),this.update();break;case bt.TOUCH_PAN:if(this.enablePan===!1)return;this._handleTouchMovePan(e),this.update();break;case bt.TOUCH_DOLLY_PAN:if(this.enableZoom===!1&&this.enablePan===!1)return;this._handleTouchMoveDollyPan(e),this.update();break;case bt.TOUCH_DOLLY_ROTATE:if(this.enableZoom===!1&&this.enableRotate===!1)return;this._handleTouchMoveDollyRotate(e),this.update();break;default:this.state=bt.NONE}}function eS(e){if(this.enabled===!1)return;e.preventDefault()}function tS(e){if(e.key==="Control")this._controlActive=!0,this.domElement.ownerDocument.addEventListener("keyup",this._interceptControlUp,{passive:!0,capture:!0})}function nS(e){if(e.key==="Control")this._controlActive=!1,this.domElement.ownerDocument.removeEventListener("keyup",this._interceptControlUp,{passive:!0,capture:!0})}function _u(e,t){if(t===Oc)return console.warn("THREE.BufferGeometryUtils.toTrianglesDrawMode(): Geometry already defined as triangles."),e;if(t===_r||t===jr){let n=e.getIndex();if(n===null){let r=[],o=e.getAttribute("position");if(o!==void 0){for(let a=0;a<o.count;a++)r.push(a);e.setIndex(r),n=e.getIndex()}else return console.error("THREE.BufferGeometryUtils.toTrianglesDrawMode(): Undefined position attribute. Processing not possible."),e}let i=n.count-2,s=[];if(t===_r)for(let r=1;r<=i;r++)s.push(n.getX(0)),s.push(n.getX(r)),s.push(n.getX(r+1));else for(let r=0;r<i;r++)if(r%2===0)s.push(n.getX(r)),s.push(n.getX(r+1)),s.push(n.getX(r+2));else s.push(n.getX(r+2)),s.push(n.getX(r+1)),s.push(n.getX(r));if(s.length/3!==i)console.error("THREE.BufferGeometryUtils.toTrianglesDrawMode(): Unable to generate correct amount of triangles.");return e.setIndex(s),e.clearGroups(),e}else return console.error("THREE.BufferGeometryUtils.toTrianglesDrawMode(): Unknown draw mode:",t),e}function pp(e){let t=new Map,n=new Map,i=e.clone();return mp(e,i,function(s,r){t.set(r,s),n.set(s,r)}),i.traverse(function(s){if(!s.isSkinnedMesh)return;let r=s,o=t.get(s),a=o.skeleton.bones;r.skeleton=o.skeleton.clone(),r.bindMatrix.copy(o.bindMatrix),r.skeleton.bones=a.map(function(l){return n.get(l)}),r.bind(r.skeleton,r.bindMatrix)}),i}function mp(e,t,n){n(e,t);for(let i=0;i<e.children.length;i++)mp(e.children[i],t.children[i],n)}class bu extends Di{constructor(e){super(e);this.dracoLoader=null,this.ktx2Loader=null,this.meshoptDecoder=null,this.pluginCallbacks=[],this.register(function(t){return new Ep(t)}),this.register(function(t){return new bp(t)}),this.register(function(t){return new Tp(t)}),this.register(function(t){return new Up(t)}),this.register(function(t){return new Dp(t)}),this.register(function(t){return new Op(t)}),this.register(function(t){return new Ap(t)}),this.register(function(t){return new Rp(t)}),this.register(function(t){return new Cp(t)}),this.register(function(t){return new Pp(t)}),this.register(function(t){return new Sp(t)}),this.register(function(t){return new Ip(t)}),this.register(function(t){return new wp(t)}),this.register(function(t){return new Np(t)}),this.register(function(t){return new Lp(t)}),this.register(function(t){return new vp(t)}),this.register(function(t){return new Mu(t,at.EXT_MESHOPT_COMPRESSION)}),this.register(function(t){return new Mu(t,at.KHR_MESHOPT_COMPRESSION)}),this.register(function(t){return new Fp(t)})}load(e,t,n,i){let s=this,r;if(this.resourcePath!=="")r=this.resourcePath;else if(this.path!==""){let l=hs.extractUrlBase(e);r=hs.resolveURL(l,this.path)}else r=hs.extractUrlBase(e);this.manager.itemStart(e);let o=function(l){if(i)i(l);else console.error(l);s.manager.itemError(e),s.manager.itemEnd(e)},a=new oo(this.manager);a.setPriority(this.priority),a.setCache(this.cache),a.setPath(this.path),a.setResponseType("arraybuffer"),a.setRequestHeader(this.requestHeader),a.setWithCredentials(this.withCredentials),a.load(e,function(l){try{s.parse(l,r,function(c){t(c),s.manager.itemEnd(e)},o)}catch(c){o(c)}},n,o)}setDRACOLoader(e){return this.dracoLoader=e,this}setKTX2Loader(e){return this.ktx2Loader=e,this}setMeshoptDecoder(e){return this.meshoptDecoder=e,this}register(e){if(this.pluginCallbacks.indexOf(e)===-1)this.pluginCallbacks.push(e);return this}unregister(e){if(this.pluginCallbacks.indexOf(e)!==-1)this.pluginCallbacks.splice(this.pluginCallbacks.indexOf(e),1);return this}parse(e,t,n,i){let s,r={},o={},a=new TextDecoder;if(typeof e==="string")s=JSON.parse(e);else if(e instanceof ArrayBuffer)if(a.decode(new Uint8Array(e,0,4))===Bp){try{r[at.KHR_BINARY_GLTF]=new kp(e)}catch(u){if(i)i(u);return}s=JSON.parse(r[at.KHR_BINARY_GLTF].content)}else s=JSON.parse(a.decode(e));else s=e;if(s.asset===void 0||s.asset.version[0]<2){if(i)i(Error("THREE.GLTFLoader: Unsupported asset. glTF versions >=2.0 are supported."));return}let l=new Wp(s,{path:t||this.resourcePath||"",crossOrigin:this.crossOrigin,priority:this.priority,cache:this.cache,withCredentials:this.withCredentials,requestHeader:this.requestHeader,manager:this.manager,ktx2Loader:this.ktx2Loader,meshoptDecoder:this.meshoptDecoder});l.fileLoader.setRequestHeader(this.requestHeader);for(let c=0;c<this.pluginCallbacks.length;c++){let u=this.pluginCallbacks[c](l);if(!u.name)console.error("THREE.GLTFLoader: Invalid plugin found: missing name");o[u.name]=u,r[u.name]=!0}if(s.extensionsUsed)for(let c=0;c<s.extensionsUsed.length;++c){let u=s.extensionsUsed[c],h=s.extensionsRequired||[];switch(u){case at.KHR_MATERIALS_UNLIT:r[u]=new Mp;break;case at.KHR_DRACO_MESH_COMPRESSION:r[u]=new Hp(s,this.dracoLoader);break;case at.KHR_TEXTURE_TRANSFORM:r[u]=new zp;break;case at.KHR_MESH_QUANTIZATION:r[u]=new Vp;break;default:if(h.indexOf(u)>=0&&o[u]===void 0)console.warn('THREE.GLTFLoader: Unknown extension "'+u+'".')}}l.setExtensions(r),l.setPlugins(o),l.parse(n,i)}parseAsync(e,t){let n=this;return new Promise(function(i,s){n.parse(e,t,i,s)})}}function iS(){let e={};return{get:function(t){return e[t]},add:function(t,n){e[t]=n},remove:function(t){delete e[t]},removeAll:function(){e={}}}}function Wt(e,t,n){let i=e.json.materials[t];if(i.extensions&&i.extensions[n])return i.extensions[n];return null}var at={KHR_BINARY_GLTF:"KHR_binary_glTF",KHR_DRACO_MESH_COMPRESSION:"KHR_draco_mesh_compression",KHR_LIGHTS_PUNCTUAL:"KHR_lights_punctual",KHR_MATERIALS_CLEARCOAT:"KHR_materials_clearcoat",KHR_MATERIALS_DIFFUSE_ROUGHNESS:"KHR_materials_diffuse_roughness",KHR_MATERIALS_DISPERSION:"KHR_materials_dispersion",KHR_MATERIALS_IOR:"KHR_materials_ior",KHR_MATERIALS_SHEEN:"KHR_materials_sheen",KHR_MATERIALS_SPECULAR:"KHR_materials_specular",KHR_MATERIALS_TRANSMISSION:"KHR_materials_transmission",KHR_MATERIALS_IRIDESCENCE:"KHR_materials_iridescence",KHR_MATERIALS_ANISOTROPY:"KHR_materials_anisotropy",KHR_MATERIALS_UNLIT:"KHR_materials_unlit",KHR_MATERIALS_VOLUME:"KHR_materials_volume",KHR_TEXTURE_BASISU:"KHR_texture_basisu",KHR_TEXTURE_TRANSFORM:"KHR_texture_transform",KHR_MESH_QUANTIZATION:"KHR_mesh_quantization",KHR_MATERIALS_EMISSIVE_STRENGTH:"KHR_materials_emissive_strength",EXT_MATERIALS_BUMP:"EXT_materials_bump",EXT_TEXTURE_WEBP:"EXT_texture_webp",EXT_TEXTURE_AVIF:"EXT_texture_avif",EXT_MESHOPT_COMPRESSION:"EXT_meshopt_compression",KHR_MESHOPT_COMPRESSION:"KHR_meshopt_compression",EXT_MESH_GPU_INSTANCING:"EXT_mesh_gpu_instancing"};class vp{constructor(e){this.parser=e,this.name=at.KHR_LIGHTS_PUNCTUAL,this.cache={refs:{},uses:{}}}_markDefs(){let e=this.parser,t=this.parser.json.nodes||[];for(let n=0,i=t.length;n<i;n++){let s=t[n];if(s.extensions&&s.extensions[this.name]&&s.extensions[this.name].light!==void 0)e._addNodeRef(this.cache,s.extensions[this.name].light)}}_loadLight(e){let t=this.parser,n="light:"+e,i=t.cache.get(n);if(i)return i;let s=t.json,a=((s.extensions&&s.extensions[this.name]||{}).lights||[])[e],l,c=new Se(16777215);if(a.color!==void 0)c.setRGB(a.color[0],a.color[1],a.color[2],Ln);let u=a.range!==void 0?a.range:0;switch(a.type){case"directional":l=new Mr(c),l.target.position.set(0,0,-1),l.add(l.target);break;case"point":l=new Ia(c),l.distance=u;break;case"spot":l=new Pa(c),l.distance=u,a.spot=a.spot||{},a.spot.innerConeAngle=a.spot.innerConeAngle!==void 0?a.spot.innerConeAngle:0,a.spot.outerConeAngle=a.spot.outerConeAngle!==void 0?a.spot.outerConeAngle:Math.PI/4,l.angle=a.spot.outerConeAngle,l.penumbra=1-a.spot.innerConeAngle/a.spot.outerConeAngle,l.target.position.set(0,0,-1),l.add(l.target);break;default:throw Error("THREE.GLTFLoader: Unexpected light type: "+a.type)}if(l.position.set(0,0,0),pi(l,a),a.intensity!==void 0)l.intensity=a.intensity;return l.name=t.createUniqueName(a.name||"light_"+e),i=Promise.resolve(l),t.cache.add(n,i),i}getDependency(e,t){if(e!=="light")return;return this._loadLight(t)}createNodeAttachment(e){let t=this,n=this.parser,s=n.json.nodes[e],o=(s.extensions&&s.extensions[this.name]||{}).light;if(o===void 0)return null;return this._loadLight(o).then(function(a){return n._getNodeRef(t.cache,o,a)})}}class Mp{constructor(){this.name=at.KHR_MATERIALS_UNLIT}getMaterialType(){return jt}extendParams(e,t,n){let i=[];e.color=new Se(1,1,1),e.opacity=1;let s=t.pbrMetallicRoughness;if(s){if(Array.isArray(s.baseColorFactor)){let r=s.baseColorFactor;e.color.setRGB(r[0],r[1],r[2],Ln),e.opacity=r[3]}if(s.baseColorTexture!==void 0)i.push(n.assignTexture(e,"map",s.baseColorTexture,In))}return Promise.all(i)}}class Sp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_EMISSIVE_STRENGTH}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();if(n.emissiveStrength!==void 0)t.emissiveIntensity=n.emissiveStrength;return Promise.resolve()}}class Ep{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_CLEARCOAT}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?bn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(n.clearcoatFactor!==void 0)t.clearcoat=n.clearcoatFactor;if(n.clearcoatTexture!==void 0)i.push(this.parser.assignTexture(t,"clearcoatMap",n.clearcoatTexture));if(n.clearcoatRoughnessFactor!==void 0)t.clearcoatRoughness=n.clearcoatRoughnessFactor;if(n.clearcoatRoughnessTexture!==void 0)i.push(this.parser.assignTexture(t,"clearcoatRoughnessMap",n.clearcoatRoughnessTexture));if(n.clearcoatNormalTexture!==void 0){if(i.push(this.parser.assignTexture(t,"clearcoatNormalMap",n.clearcoatNormalTexture)),n.clearcoatNormalTexture.scale!==void 0){let s=n.clearcoatNormalTexture.scale;t.clearcoatNormalScale=new De(s,s)}}return Promise.all(i)}}class bp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_DIFFUSE_ROUGHNESS}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?bn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(t.diffuseRoughness=n.diffuseRoughnessFactor!==void 0?n.diffuseRoughnessFactor:0,n.diffuseRoughnessTexture!==void 0)i.push(this.parser.assignTexture(t,"diffuseRoughnessMap",n.diffuseRoughnessTexture));return Promise.all(i)}}class Tp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_DISPERSION}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?bn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();return t.dispersion=n.dispersion!==void 0?n.dispersion:0,Promise.resolve()}}class wp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_IRIDESCENCE}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?bn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(n.iridescenceFactor!==void 0)t.iridescence=n.iridescenceFactor;if(n.iridescenceTexture!==void 0)i.push(this.parser.assignTexture(t,"iridescenceMap",n.iridescenceTexture));if(n.iridescenceIor!==void 0)t.iridescenceIOR=n.iridescenceIor;if(n.iridescenceThicknessMinimum!==void 0)t.iridescenceThicknessMinimum=n.iridescenceThicknessMinimum;if(n.iridescenceThicknessMaximum!==void 0)t.iridescenceThicknessMaximum=n.iridescenceThicknessMaximum;if(n.iridescenceThicknessTexture!==void 0)i.push(this.parser.assignTexture(t,"iridescenceThicknessMap",n.iridescenceThicknessTexture));return Promise.all(i)}}class Ap{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_SHEEN}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?bn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(t.sheenColor=new Se(0,0,0),t.sheenRoughness=0,t.sheen=1,n.sheenColorFactor!==void 0){let s=n.sheenColorFactor;t.sheenColor.setRGB(s[0],s[1],s[2],Ln)}if(n.sheenRoughnessFactor!==void 0)t.sheenRoughness=n.sheenRoughnessFactor;if(n.sheenColorTexture!==void 0)i.push(this.parser.assignTexture(t,"sheenColorMap",n.sheenColorTexture,In));if(n.sheenRoughnessTexture!==void 0)i.push(this.parser.assignTexture(t,"sheenRoughnessMap",n.sheenRoughnessTexture));return Promise.all(i)}}class Rp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_TRANSMISSION}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?bn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(n.transmissionFactor!==void 0)t.transmission=n.transmissionFactor;if(n.transmissionTexture!==void 0)i.push(this.parser.assignTexture(t,"transmissionMap",n.transmissionTexture));return Promise.all(i)}}class Cp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_VOLUME}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?bn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(t.thickness=n.thicknessFactor!==void 0?n.thicknessFactor:0,n.thicknessTexture!==void 0)i.push(this.parser.assignTexture(t,"thicknessMap",n.thicknessTexture));t.attenuationDistance=n.attenuationDistance||1/0;let s=n.attenuationColor||[1,1,1];return t.attenuationColor=new Se().setRGB(s[0],s[1],s[2],Ln),Promise.all(i)}}class Pp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_IOR}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?bn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();if(t.ior=n.ior!==void 0?n.ior:1.5,t.ior===0)t.ior=1000;return Promise.resolve()}}class Ip{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_SPECULAR}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?bn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(t.specularIntensity=n.specularFactor!==void 0?n.specularFactor:1,n.specularTexture!==void 0)i.push(this.parser.assignTexture(t,"specularIntensityMap",n.specularTexture));let s=n.specularColorFactor||[1,1,1];if(t.specularColor=new Se().setRGB(s[0],s[1],s[2],Ln),n.specularColorTexture!==void 0)i.push(this.parser.assignTexture(t,"specularColorMap",n.specularColorTexture,In));return Promise.all(i)}}class Lp{constructor(e){this.parser=e,this.name=at.EXT_MATERIALS_BUMP}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?bn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(t.bumpScale=n.bumpFactor!==void 0?n.bumpFactor:1,n.bumpTexture!==void 0)i.push(this.parser.assignTexture(t,"bumpMap",n.bumpTexture));return Promise.all(i)}}class Np{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_ANISOTROPY}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?bn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(n.anisotropyStrength!==void 0)t.anisotropy=n.anisotropyStrength;if(n.anisotropyRotation!==void 0)t.anisotropyRotation=n.anisotropyRotation;if(n.anisotropyTexture!==void 0)i.push(this.parser.assignTexture(t,"anisotropyMap",n.anisotropyTexture));return Promise.all(i)}}class Up{constructor(e){this.parser=e,this.name=at.KHR_TEXTURE_BASISU}loadTexture(e){let t=this.parser,n=t.json,i=n.textures[e];if(!i.extensions||!i.extensions[this.name])return null;let s=i.extensions[this.name],r=t.options.ktx2Loader;if(!r)if(n.extensionsRequired&&n.extensionsRequired.indexOf(this.name)>=0)throw Error("THREE.GLTFLoader: setKTX2Loader must be called before loading KTX2 textures");else return null;return t.loadTextureImage(e,s.source,r)}}class Dp{constructor(e){this.parser=e,this.name=at.EXT_TEXTURE_WEBP}loadTexture(e){let t=this.name,n=this.parser,i=n.json,s=i.textures[e];if(!s.extensions||!s.extensions[t])return null;let r=s.extensions[t],o=i.images[r.source],a=n.textureLoader;if(o.uri){let l=n.options.manager.getHandler(o.uri);if(l!==null)a=l}return n.loadTextureImage(e,r.source,a)}}class Op{constructor(e){this.parser=e,this.name=at.EXT_TEXTURE_AVIF}loadTexture(e){let t=this.name,n=this.parser,i=n.json,s=i.textures[e];if(!s.extensions||!s.extensions[t])return null;let r=s.extensions[t],o=i.images[r.source],a=n.textureLoader;if(o.uri){let l=n.options.manager.getHandler(o.uri);if(l!==null)a=l}return n.loadTextureImage(e,r.source,a)}}class Mu{constructor(e,t){this.name=t,this.parser=e}loadBufferView(e){let t=this.parser.json,n=t.bufferViews[e];if(n.extensions&&n.extensions[this.name]){let i=n.extensions[this.name],s=this.parser.getDependency("buffer",i.buffer),r=this.parser.options.meshoptDecoder;if(!r||!r.supported)if(t.extensionsRequired&&t.extensionsRequired.indexOf(this.name)>=0)throw Error("THREE.GLTFLoader: setMeshoptDecoder must be called before loading compressed files");else return null;return s.then(function(o){let a=i.byteOffset||0,l=i.byteLength||0,{count:c,byteStride:u}=i,h=new Uint8Array(o,a,l);if(r.decodeGltfBufferAsync)return r.decodeGltfBufferAsync(c,u,h,i.mode,i.filter).then(function(d){return d.buffer});else return r.ready.then(function(){let d=new ArrayBuffer(c*u);return r.decodeGltfBuffer(new Uint8Array(d),c,u,h,i.mode,i.filter),d})})}else return null}}class Fp{constructor(e){this.name=at.EXT_MESH_GPU_INSTANCING,this.parser=e}createNodeMesh(e){let t=this.parser.json,n=t.nodes[e];if(!n.extensions||!n.extensions[this.name]||n.mesh===void 0)return null;let i=t.meshes[n.mesh];for(let l of i.primitives)if(l.mode!==Gn.TRIANGLES&&l.mode!==Gn.TRIANGLE_STRIP&&l.mode!==Gn.TRIANGLE_FAN&&l.mode!==void 0)return null;let r=n.extensions[this.name].attributes,o=[],a={};for(let l in r)o.push(this.parser.getDependency("accessor",r[l]).then((c)=>(a[l]=c,a[l])));if(o.length<1)return null;return o.push(this.parser.createNodeMesh(e)),Promise.all(o).then((l)=>{let c=l.pop(),u=c.isGroup?c.children:[c],h=l[0].count,d=[];for(let f of u){let p=new Re,_=new A,m=new ye,g=new A(1,1,1),M=new ga(f.geometry,f.material,h);for(let y=0;y<h;y++){if(a.TRANSLATION)_.fromBufferAttribute(a.TRANSLATION,y);if(a.ROTATION)m.fromBufferAttribute(a.ROTATION,y);if(a.SCALE)g.fromBufferAttribute(a.SCALE,y);M.setMatrixAt(y,p.compose(_,m,g))}let b=null;for(let y in a)if(y==="_COLOR_0"){let v=a[y];M.instanceColor=new Zi(v.array,v.itemSize,v.normalized)}else if(y!=="TRANSLATION"&&y!=="ROTATION"&&y!=="SCALE"){if(b===null){let S=M.geometry;b=new Ke,b.name=S.name;for(let x in S.attributes)b.setAttribute(x,S.attributes[x]);for(let x in S.morphAttributes)b.morphAttributes[x]=S.morphAttributes[x];if(S.index!==null)b.setIndex(S.index);b.morphTargetsRelative=S.morphTargetsRelative;for(let x of S.groups)b.addGroup(x.start,x.count,x.materialIndex);if(S.boundingBox!==null)b.boundingBox=S.boundingBox.clone();if(S.boundingSphere!==null)b.boundingSphere=S.boundingSphere.clone();b.drawRange.start=S.drawRange.start,b.drawRange.count=S.drawRange.count,b.userData=Object.assign({},S.userData),M.geometry=b}let v=a[y];b.setAttribute(y,new Zi(v.array,v.itemSize,v.normalized))}ot.prototype.copy.call(M,f),this.parser.assignFinalMaterial(M),d.push(M)}if(c.isGroup)return c.clear(),c.add(...d),c;return d[0]})}}var Bp="glTF",_o=12,gp={JSON:1313821514,BIN:5130562};class kp{constructor(e){this.name=at.KHR_BINARY_GLTF,this.content=null,this.body=null;let t=new DataView(e,0,_o),n=new TextDecoder;if(this.header={magic:n.decode(new Uint8Array(e.slice(0,4))),version:t.getUint32(4,!0),length:t.getUint32(8,!0)},this.header.magic!==Bp)throw Error("THREE.GLTFLoader: Unsupported glTF-Binary header.");else if(this.header.version<2)throw Error("THREE.GLTFLoader: Legacy binary file detected.");let i=this.header.length-_o,s=new DataView(e,_o),r=0;while(r<i){let o=s.getUint32(r,!0);r+=4;let a=s.getUint32(r,!0);if(r+=4,a===gp.JSON){let l=new Uint8Array(e,_o+r,o);this.content=n.decode(l)}else if(a===gp.BIN){let l=_o+r;this.body=e.slice(l,l+o)}r+=o}if(this.content===null)throw Error("THREE.GLTFLoader: JSON content not found.")}}class Hp{constructor(e,t){if(!t)throw Error("THREE.GLTFLoader: No DRACOLoader instance provided.");this.name=at.KHR_DRACO_MESH_COMPRESSION,this.json=e,this.dracoLoader=t,this.dracoLoader.preload()}decodePrimitive(e,t){let n=this.json,i=this.dracoLoader,s=e.extensions[this.name].bufferView,r=e.extensions[this.name].attributes,o={},a={},l={};for(let c in r){let u=Su[c]||c.toLowerCase();o[u]=r[c]}for(let c in e.attributes){let u=Su[c]||c.toLowerCase();if(r[c]!==void 0){let h=n.accessors[e.attributes[c]],d=Er[h.componentType];l[u]=d.name,a[u]=h.normalized===!0}}return t.getDependency("bufferView",s).then(function(c){return new Promise(function(u,h){i.decodeDracoFile(c,function(d){for(let f in d.attributes){let p=d.attributes[f],_=a[f];if(_!==void 0)p.normalized=_}u(d)},o,l,Ln,h)})})}}class zp{constructor(){this.name=at.KHR_TEXTURE_TRANSFORM}extendTexture(e,t){if((t.texCoord===void 0||t.texCoord===e.channel)&&t.offset===void 0&&t.rotation===void 0&&t.scale===void 0)return e;if(e=e.clone(),t.texCoord!==void 0)e.channel=t.texCoord;if(t.offset!==void 0)e.offset.fromArray(t.offset);if(t.rotation!==void 0)e.rotation=t.rotation;if(t.scale!==void 0)e.repeat.fromArray(t.scale);if(t.rotation!==void 0){let n=Math.cos(e.rotation),i=Math.sin(e.rotation);e.matrix.set(e.repeat.x*n,e.repeat.y*i,e.offset.x,-e.repeat.x*i,e.repeat.y*n,e.offset.y,0,0,1),e.matrixAutoUpdate=!1}return e.needsUpdate=!0,e}}class Vp{constructor(){this.name=at.KHR_MESH_QUANTIZATION}}class Tu extends Ui{constructor(e,t,n,i){super(e,t,n,i)}copySampleValue_(e){let t=this.resultBuffer,n=this.sampleValues,i=this.valueSize,s=e*i*3+i;for(let r=0;r!==i;r++)t[r]=n[s+r];return t}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,o=this.valueSize,a=o*2,l=o*3,c=i-t,u=(n-t)/c,h=u*u,d=h*u,f=e*l,p=f-l,_=-2*d+3*h,m=d-h,g=1-_,M=m-h+u;for(let b=0;b!==o;b++){let y=r[p+b+o],v=r[p+b+a]*c,S=r[f+b+o],x=r[f+b]*c;s[b]=g*y+M*v+_*S+m*x}return s}}var sS=new ye;class Gp extends Tu{interpolate_(e,t,n,i){let s=super.interpolate_(e,t,n,i);return sS.fromArray(s).normalize().toArray(s),s}}var Gn={FLOAT:5126,FLOAT_MAT3:35675,FLOAT_MAT4:35676,FLOAT_VEC2:35664,FLOAT_VEC3:35665,FLOAT_VEC4:35666,LINEAR:9729,REPEAT:10497,SAMPLER_2D:35678,POINTS:0,LINES:1,LINE_LOOP:2,LINE_STRIP:3,TRIANGLES:4,TRIANGLE_STRIP:5,TRIANGLE_FAN:6,UNSIGNED_BYTE:5121,UNSIGNED_SHORT:5123},Er={5120:Int8Array,5121:Uint8Array,5122:Int16Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array},_p={9728:Cn,9729:rn,9984:pr,9985:es,9986:Ri,9987:Pn},xp={33071:Qi,33648:fr,10497:Ji},xu={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16},Su={POSITION:"position",NORMAL:"normal",TANGENT:"tangent",TEXCOORD_0:"uv",TEXCOORD_1:"uv1",TEXCOORD_2:"uv2",TEXCOORD_3:"uv3",COLOR_0:"color",WEIGHTS_0:"skinWeight",JOINTS_0:"skinIndex"},ds={scale:"scale",translation:"position",rotation:"quaternion",weights:"morphTargetInfluences"},rS={CUBICSPLINE:void 0,LINEAR:gr,STEP:$r},yu={OPAQUE:"OPAQUE",MASK:"MASK",BLEND:"BLEND"};function oS(e){if(e.DefaultMaterial===void 0)e.DefaultMaterial=new Dn({color:16777215,emissive:0,metalness:1,roughness:1,transparent:!1,depthTest:!0,side:Ki});return e.DefaultMaterial}function Ns(e,t,n){for(let i in n.extensions)if(e[i]===void 0)t.userData.gltfExtensions=t.userData.gltfExtensions||{},t.userData.gltfExtensions[i]=n.extensions[i]}function pi(e,t){if(t.extras!==void 0)if(typeof t.extras==="object")Object.assign(e.userData,t.extras);else console.warn("THREE.GLTFLoader: Ignoring primitive type .extras, "+t.extras)}function aS(e,t,n){let i=!1,s=!1,r=!1;for(let c=0,u=t.length;c<u;c++){let h=t[c];if(h.POSITION!==void 0)i=!0;if(h.NORMAL!==void 0)s=!0;if(h.COLOR_0!==void 0)r=!0;if(i&&s&&r)break}if(!i&&!s&&!r)return Promise.resolve(e);let o=[],a=[],l=[];for(let c=0,u=t.length;c<u;c++){let h=t[c];if(i){let d=h.POSITION!==void 0?n.getDependency("accessor",h.POSITION):e.attributes.position;o.push(d)}if(s){let d=h.NORMAL!==void 0?n.getDependency("accessor",h.NORMAL):e.attributes.normal;a.push(d)}if(r){let d=h.COLOR_0!==void 0?n.getDependency("accessor",h.COLOR_0):e.attributes.color;l.push(d)}}return Promise.all([Promise.all(o),Promise.all(a),Promise.all(l)]).then(function(c){let u=c[0],h=c[1],d=c[2];if(i)e.morphAttributes.position=u;if(s)e.morphAttributes.normal=h;if(r)e.morphAttributes.color=d;return e.morphTargetsRelative=!0,e})}function lS(e,t){if(e.updateMorphTargets(),t.weights!==void 0)for(let n=0,i=t.weights.length;n<i;n++)e.morphTargetInfluences[n]=t.weights[n];if(t.extras&&Array.isArray(t.extras.targetNames)){let n=t.extras.targetNames;if(e.morphTargetInfluences.length===n.length){e.morphTargetDictionary={};for(let i=0,s=n.length;i<s;i++)e.morphTargetDictionary[n[i]]=i}else console.warn("THREE.GLTFLoader: Invalid extras.targetNames length. Ignoring names.")}}function cS(e){let t,n=e.extensions&&e.extensions[at.KHR_DRACO_MESH_COMPRESSION];if(n)t="draco:"+n.bufferView+":"+n.indices+":"+vu(n.attributes);else t=e.indices+":"+vu(e.attributes)+":"+e.mode;if(e.targets!==void 0)for(let i=0,s=e.targets.length;i<s;i++)t+=":"+vu(e.targets[i]);return t}function vu(e){let t="",n=Object.keys(e).sort();for(let i=0,s=n.length;i<s;i++)t+=n[i]+":"+e[n[i]]+";";return t}function Eu(e){switch(e){case Int8Array:return 0.007874015748031496;case Uint8Array:return 0.00392156862745098;case Int16Array:return 0.00003051850947599719;case Uint16Array:return 0.000015259021896696422;default:throw Error("THREE.GLTFLoader: Unsupported normalized accessor component type.")}}function uS(e){if(e.search(/\.jpe?g($|\?)/i)>0||e.search(/^data\:image\/jpeg/)===0)return"image/jpeg";if(e.search(/\.webp($|\?)/i)>0||e.search(/^data\:image\/webp/)===0)return"image/webp";if(e.search(/\.ktx2($|\?)/i)>0||e.search(/^data\:image\/ktx2/)===0)return"image/ktx2";return"image/png"}var hS=new Re;class Wp{constructor(e={},t={}){this.json=e,this.extensions={},this.plugins={},this.options=t,this.cache=new iS,this.associations=new Map,this.primitiveCache={},this.nodeCache={},this.meshCache={refs:{},uses:{}},this.cameraCache={refs:{},uses:{}},this.lightCache={refs:{},uses:{}},this.sourceCache={},this.textureCache={},this.nodeNamesUsed={};let n=!1,i=-1,s=!1,r=-1;if(typeof navigator<"u"&&typeof navigator.userAgent<"u"){let o=navigator.userAgent;n=/^((?!chrome|android).)*safari/i.test(o)===!0;let a=o.match(/Version\/(\d+)/);i=n&&a?parseInt(a[1],10):-1,s=o.indexOf("Firefox")>-1,r=s?o.match(/Firefox\/([0-9]+)\./)[1]:-1}if(typeof createImageBitmap>"u"||n&&i<17||s&&r<98)this.textureLoader=new Aa(this.options.manager),this.textureLoader.setPriority(this.options.priority),this.textureLoader.setCache(this.options.cache);else this.textureLoader=new Na(this.options.manager),this.textureLoader.setPriority(this.options.priority),this.textureLoader.setCache(this.options.cache);if(this.textureLoader.setCrossOrigin(this.options.crossOrigin),this.textureLoader.setWithCredentials(this.options.withCredentials),this.textureLoader.setRequestHeader(this.options.requestHeader),this.fileLoader=new oo(this.options.manager),this.fileLoader.setPriority(this.options.priority),this.fileLoader.setCache(this.options.cache),this.fileLoader.setResponseType("arraybuffer"),this.options.withCredentials||this.options.crossOrigin==="use-credentials")this.fileLoader.setWithCredentials(!0)}setExtensions(e){this.extensions=e}setPlugins(e){this.plugins=e}parse(e,t){let n=this,i=this.json,s=this.extensions;this.cache.removeAll(),this.nodeCache={},this._invokeAll(function(r){return r._markDefs&&r._markDefs()}),Promise.all(this._invokeAll(function(r){return r.beforeRoot&&r.beforeRoot()})).then(function(){return Promise.all([n.getDependencies("scene"),n.getDependencies("animation"),n.getDependencies("camera")])}).then(function(r){let o={scene:r[0][i.scene||0],scenes:r[0],animations:r[1],cameras:r[2],asset:i.asset,parser:n,userData:{}};return Ns(s,o,i),pi(o,i),Promise.all(n._invokeAll(function(a){return a.afterRoot&&a.afterRoot(o)})).then(function(){for(let a of o.scenes)a.updateMatrixWorld();e(o)})}).catch(t)}_markDefs(){let e=this.json.nodes||[],t=this.json.skins||[],n=this.json.meshes||[];for(let i=0,s=t.length;i<s;i++){let r=t[i].joints;for(let o=0,a=r.length;o<a;o++)e[r[o]].isBone=!0}for(let i=0,s=e.length;i<s;i++){let r=e[i];if(r.mesh!==void 0){if(this._addNodeRef(this.meshCache,r.mesh),r.skin!==void 0)n[r.mesh].isSkinnedMesh=!0}if(r.camera!==void 0)this._addNodeRef(this.cameraCache,r.camera)}}_addNodeRef(e,t){if(t===void 0)return;if(e.refs[t]===void 0)e.refs[t]=e.uses[t]=0;e.refs[t]++}_getNodeRef(e,t,n){if(e.refs[t]<=1)return n;let i=n.clone(),s=(r,o)=>{let a=this.associations.get(r);if(a!=null)this.associations.set(o,a);for(let[l,c]of r.children.entries())s(c,o.children[l])};return s(n,i),i.name+="_instance_"+e.uses[t]++,i}_invokeOne(e){let t=Object.values(this.plugins);t.push(this);for(let n=0;n<t.length;n++){let i=e(t[n]);if(i)return i}return null}_invokeAll(e){let t=Object.values(this.plugins);t.unshift(this);let n=[];for(let i=0;i<t.length;i++){let s=e(t[i]);if(s)n.push(s)}return n}getDependency(e,t){let n=e+":"+t,i=this.cache.get(n);if(!i){switch(e){case"scene":i=this.loadScene(t);break;case"node":i=this._invokeOne(function(s){return s.loadNode&&s.loadNode(t)});break;case"mesh":i=this._invokeOne(function(s){return s.loadMesh&&s.loadMesh(t)});break;case"accessor":i=this.loadAccessor(t);break;case"bufferView":i=this._invokeOne(function(s){return s.loadBufferView&&s.loadBufferView(t)});break;case"buffer":i=this.loadBuffer(t);break;case"material":i=this._invokeOne(function(s){return s.loadMaterial&&s.loadMaterial(t)});break;case"texture":i=this._invokeOne(function(s){return s.loadTexture&&s.loadTexture(t)});break;case"skin":i=this.loadSkin(t);break;case"animation":i=this._invokeOne(function(s){return s.loadAnimation&&s.loadAnimation(t)});break;case"camera":i=this.loadCamera(t);break;default:if(i=this._invokeOne(function(s){return s!=this&&s.getDependency&&s.getDependency(e,t)}),!i)throw Error("Unknown type: "+e);break}this.cache.add(n,i)}return i}getDependencies(e){let t=this.cache.get(e);if(!t){let n=this,i=this.json[e+(e==="mesh"?"es":"s")]||[];t=Promise.all(i.map(function(s,r){return n.getDependency(e,r)})),this.cache.add(e,t)}return t}loadBuffer(e){let t=this.json.buffers[e],n=this.fileLoader;if(t.type&&t.type!=="arraybuffer")throw Error("THREE.GLTFLoader: "+t.type+" buffer type is not supported.");if(t.uri===void 0&&e===0)return Promise.resolve(this.extensions[at.KHR_BINARY_GLTF].body);let i=this.options;return new Promise(function(s,r){n.load(hs.resolveURL(t.uri,i.path),s,void 0,function(){r(Error('THREE.GLTFLoader: Failed to load buffer "'+t.uri+'".'))})})}loadBufferView(e){let t=this.json.bufferViews[e];return this.getDependency("buffer",t.buffer).then(function(n){let i=t.byteLength||0,s=t.byteOffset||0;return n.slice(s,s+i)})}loadAccessor(e){let t=this,n=this.json,i=this.json.accessors[e];if(i.bufferView===void 0&&i.sparse===void 0){let r=xu[i.type],o=Er[i.componentType],a=i.normalized===!0,l=new o(i.count*r);return Promise.resolve(new Oe(l,r,a))}let s=[];if(i.bufferView!==void 0)s.push(this.getDependency("bufferView",i.bufferView));else s.push(null);if(i.sparse!==void 0)s.push(this.getDependency("bufferView",i.sparse.indices.bufferView)),s.push(this.getDependency("bufferView",i.sparse.values.bufferView));return Promise.all(s).then(function(r){let o=r[0],a=xu[i.type],l=Er[i.componentType],c=l.BYTES_PER_ELEMENT,u=c*a,h=i.byteOffset||0,d=i.bufferView!==void 0?n.bufferViews[i.bufferView].byteStride:void 0,f=i.normalized===!0,p,_;if(d&&d!==u){let m=Math.floor(h/d),g="InterleavedBuffer:"+i.bufferView+":"+i.componentType+":"+m+":"+i.count,M=t.cache.get(g);if(!M)p=new l(o,m*d,i.count*d/c),M=new ss(p,d/c),t.cache.add(g,M);_=new Ii(M,a,h%d/c,f)}else{if(o===null)p=new l(i.count*a);else p=new l(o,h,i.count*a);_=new Oe(p,a,f)}if(i.sparse!==void 0){let m=xu.SCALAR,g=Er[i.sparse.indices.componentType],M=i.sparse.indices.byteOffset||0,b=i.sparse.values.byteOffset||0,y=new g(r[1],M,i.sparse.count*m),v=new l(r[2],b,i.sparse.count*a);if(o!==null)_=new Oe(_.array.slice(),_.itemSize,_.normalized);_.normalized=!1;for(let S=0,x=y.length;S<x;S++){let E=y[S];if(_.setX(E,v[S*a]),a>=2)_.setY(E,v[S*a+1]);if(a>=3)_.setZ(E,v[S*a+2]);if(a>=4)_.setW(E,v[S*a+3]);if(a>=5)throw Error("THREE.GLTFLoader: Unsupported itemSize in sparse BufferAttribute.")}_.normalized=f}return _})}loadTexture(e){let t=this.json,n=this.options,s=t.textures[e].source,r=t.images[s],o=this.textureLoader;if(r.uri){let a=n.manager.getHandler(r.uri);if(a!==null)o=a}return this.loadTextureImage(e,s,o)}loadTextureImage(e,t,n){let i=this,s=this.json,r=s.textures[e],o=s.images[t],a=(o.uri||o.bufferView)+":"+r.sampler;if(this.textureCache[a])return this.textureCache[a];let l=this.loadImageSource(t,n).then(function(c){if(c.flipY=!1,c.name=r.name||o.name||"",c.name===""&&typeof o.uri==="string"&&o.uri.startsWith("data:image/")===!1)c.name=o.uri;let h=(s.samplers||{})[r.sampler]||{};return c.magFilter=_p[h.magFilter]||rn,c.minFilter=_p[h.minFilter]||Pn,c.wrapS=xp[h.wrapS]||Ji,c.wrapT=xp[h.wrapT]||Ji,c.generateMipmaps=!c.isCompressedTexture&&c.minFilter!==Cn&&c.minFilter!==rn,i.associations.set(c,{textures:e}),c}).catch(function(){return null});return this.textureCache[a]=l,l}loadImageSource(e,t){let n=this,i=this.json,s=this.options;if(this.sourceCache[e]!==void 0)return this.sourceCache[e].then((h)=>h.clone());let r=i.images[e],o=self.URL||self.webkitURL,a=r.uri||"",l=!1,c;if(t.isKTX2Loader===!0&&r.bufferView!==void 0)c=n.getDependency("bufferView",r.bufferView).then(function(h){return new Promise(function(d,f){t.parse(h,d,f)})});else{if(r.bufferView!==void 0)a=n.getDependency("bufferView",r.bufferView).then(function(h){l=!0;let d=new Blob([h],{type:r.mimeType});return a=o.createObjectURL(d),a});else if(r.uri===void 0)throw Error("THREE.GLTFLoader: Image "+e+" is missing URI and bufferView");c=Promise.resolve(a).then(function(h){return new Promise(function(d,f){let p=d;if(t.isImageBitmapLoader===!0)p=function(_){let m=new Yt(_);m.needsUpdate=!0,d(m)};t.load(hs.resolveURL(h,s.path),p,void 0,f)})})}let u=c.then(function(h){if(l===!0)o.revokeObjectURL(a);return pi(h,r),h.userData.mimeType=r.mimeType||uS(r.uri),h}).catch(function(h){throw console.error("THREE.GLTFLoader: Couldn't load texture",a),h});return this.sourceCache[e]=u,u}assignTexture(e,t,n,i){let s=this;return this.getDependency("texture",n.index).then(function(r){if(!r)return null;if(n.texCoord!==void 0&&n.texCoord>0)r=r.clone(),r.channel=n.texCoord;if(s.extensions[at.KHR_TEXTURE_TRANSFORM]){let o=n.extensions!==void 0?n.extensions[at.KHR_TEXTURE_TRANSFORM]:void 0;if(o){let a=s.associations.get(r);r=s.extensions[at.KHR_TEXTURE_TRANSFORM].extendTexture(r,o),s.associations.set(r,a)}}if(i!==void 0)r.colorSpace=i;return e[t]=r,r})}assignFinalMaterial(e){let{geometry:t,material:n}=e,i=t.attributes.tangent===void 0,s=t.attributes.color!==void 0,r=t.attributes.normal===void 0;if(e.isPoints){let o="PointsMaterial:"+n.uuid,a=this.cache.get(o);if(!a)a=new io,vn.prototype.copy.call(a,n),a.color.copy(n.color),a.map=n.map,a.sizeAttenuation=!1,this.cache.add(o,a);n=a}else if(e.isLine){let o="LineBasicMaterial:"+n.uuid,a=this.cache.get(o);if(!a)a=new mn,vn.prototype.copy.call(a,n),a.color.copy(n.color),a.map=n.map,this.cache.add(o,a);n=a}if(i||s||r){let o="ClonedMaterial:"+n.uuid+":";if(i)o+="derivative-tangents:";if(s)o+="vertex-colors:";if(r)o+="flat-shading:";let a=this.cache.get(o);if(!a){if(a=n.clone(),s)a.vertexColors=!0;if(r)a.flatShading=!0;if(i){if(a.normalScale)a.normalScale.y*=-1;if(a.clearcoatNormalScale)a.clearcoatNormalScale.y*=-1}this.cache.add(o,a),this.associations.set(a,this.associations.get(n))}n=a}e.material=n}getMaterialType(){return Dn}loadMaterial(e){let t=this,n=this.json,i=this.extensions,s=n.materials[e],r,o={},a=s.extensions||{},l=[];if(a[at.KHR_MATERIALS_UNLIT]){let u=i[at.KHR_MATERIALS_UNLIT];r=u.getMaterialType(),l.push(u.extendParams(o,s,t))}else{let u=s.pbrMetallicRoughness||{};if(o.color=new Se(1,1,1),o.opacity=1,Array.isArray(u.baseColorFactor)){let h=u.baseColorFactor;o.color.setRGB(h[0],h[1],h[2],Ln),o.opacity=h[3]}if(u.baseColorTexture!==void 0)l.push(t.assignTexture(o,"map",u.baseColorTexture,In));if(o.metalness=u.metallicFactor!==void 0?u.metallicFactor:1,o.roughness=u.roughnessFactor!==void 0?u.roughnessFactor:1,u.metallicRoughnessTexture!==void 0)l.push(t.assignTexture(o,"metalnessMap",u.metallicRoughnessTexture)),l.push(t.assignTexture(o,"roughnessMap",u.metallicRoughnessTexture));r=this._invokeOne(function(h){return h.getMaterialType&&h.getMaterialType(e)}),l.push(Promise.all(this._invokeAll(function(h){return h.extendMaterialParams&&h.extendMaterialParams(e,o)})))}if(s.doubleSided===!0)o.side=Kt;let c=s.alphaMode||yu.OPAQUE;if(c===yu.BLEND)o.transparent=!0,o.depthWrite=!1;else if(o.transparent=!1,c===yu.MASK)o.alphaTest=s.alphaCutoff!==void 0?s.alphaCutoff:0.5;if(s.normalTexture!==void 0&&r!==jt){if(l.push(t.assignTexture(o,"normalMap",s.normalTexture)),o.normalScale=new De(1,1),s.normalTexture.scale!==void 0){let u=s.normalTexture.scale;o.normalScale.set(u,u)}}if(s.occlusionTexture!==void 0&&r!==jt){if(l.push(t.assignTexture(o,"aoMap",s.occlusionTexture)),s.occlusionTexture.strength!==void 0)o.aoMapIntensity=s.occlusionTexture.strength}if(s.emissiveFactor!==void 0&&r!==jt){let u=s.emissiveFactor;o.emissive=new Se().setRGB(u[0],u[1],u[2],Ln)}if(s.emissiveTexture!==void 0&&r!==jt)l.push(t.assignTexture(o,"emissiveMap",s.emissiveTexture,In));return Promise.all(l).then(function(){let u=new r(o);if(s.name)u.name=s.name;if(pi(u,s),t.associations.set(u,{materials:e}),s.extensions)Ns(i,u,s);return u})}createUniqueName(e){let t=pt.sanitizeNodeName(e||"");if(t in this.nodeNamesUsed)return t+"_"+ ++this.nodeNamesUsed[t];else return this.nodeNamesUsed[t]=0,t}loadGeometries(e){let t=this,n=this.extensions,i=this.primitiveCache;function s(o){return n[at.KHR_DRACO_MESH_COMPRESSION].decodePrimitive(o,t).then(function(a){return yp(a,o,t)})}let r=[];for(let o=0,a=e.length;o<a;o++){let l=e[o],c=cS(l),u=i[c];if(u)r.push(u.promise);else{let h;if(l.extensions&&l.extensions[at.KHR_DRACO_MESH_COMPRESSION])h=s(l);else h=yp(new Ke,l,t);if(l.mode===Gn.TRIANGLE_STRIP)h=h.then((d)=>_u(d,jr));else if(l.mode===Gn.TRIANGLE_FAN)h=h.then((d)=>_u(d,_r));i[c]={primitive:l,promise:h},r.push(h)}}return Promise.all(r)}loadMesh(e){let t=this,n=this.json,i=this.extensions,s=n.meshes[e],r=s.primitives,o=[];for(let a=0,l=r.length;a<l;a++){let c=r[a].material===void 0?oS(this.cache):this.getDependency("material",r[a].material);o.push(c)}return o.push(t.loadGeometries(r)),Promise.all(o).then(async function(a){let l=a.slice(0,a.length-1),c=a[a.length-1],u=[];for(let d=0,f=c.length;d<f;d++){let p=c[d],_=r[d],m,g=l[d];if(_.mode===Gn.TRIANGLES||_.mode===Gn.TRIANGLE_STRIP||_.mode===Gn.TRIANGLE_FAN||_.mode===void 0){let M=s.isSkinnedMesh===!0,b=p.hasAttribute("skinIndex")&&p.hasAttribute("skinWeight");if(M&&b===!1)console.warn("THREE.GLTFLoader: Missing skinIndex or skinWeight attributes. Skinning disabled.");if(m=M&&b?new xr(p,g):new Rt(p,g),m.isSkinnedMesh===!0)m.normalizeSkinWeights()}else if(_.mode===Gn.LINES)m=new Un(p,g);else if(_.mode===Gn.LINE_STRIP)m=new rs(p,g);else if(_.mode===Gn.LINE_LOOP)m=new xa(p,g);else if(_.mode===Gn.POINTS)m=new ya(p,g);else throw Error("THREE.GLTFLoader: Primitive mode unsupported: "+_.mode);if(Object.keys(m.geometry.morphAttributes).length>0)lS(m,s);if(m.name=t.createUniqueName(s.name||"mesh_"+e),pi(m,s),_.extensions)Ns(i,m,_);t.assignFinalMaterial(m),u.push(m)}for(let d=0,f=u.length;d<f;d++)t.associations.set(u[d],{meshes:e,primitives:d});if(u.length===1){if(s.extensions)Ns(i,u[0],s);return u[0]}let h=new wt;if(s.extensions)Ns(i,h,s);t.associations.set(h,{meshes:e});for(let d=0,f=u.length;d<f;d++)h.add(u[d]);return h})}loadCamera(e){let t,n=this.json.cameras[e],i=n[n.type];if(!i){console.warn("THREE.GLTFLoader: Missing camera parameters.");return}if(n.type==="perspective")t=new sn(Ve.radToDeg(i.yfov),i.aspectRatio||1,i.znear||1,i.zfar||2000000);else if(n.type==="orthographic")t=new vr(-i.xmag,i.xmag,i.ymag,-i.ymag,i.znear,i.zfar);if(n.name)t.name=this.createUniqueName(n.name);return pi(t,n),Promise.resolve(t)}loadSkin(e){let t=this.json.skins[e],n=[];for(let i=0,s=t.joints.length;i<s;i++)n.push(this._loadNodeShallow(t.joints[i]));if(t.inverseBindMatrices!==void 0)n.push(this.getDependency("accessor",t.inverseBindMatrices));else n.push(null);return Promise.all(n).then(function(i){let s=i.pop(),r=i,o=[],a=[];for(let l=0,c=r.length;l<c;l++){let u=r[l];if(u){o.push(u);let h=new Re;if(s!==null)h.fromArray(s.array,l*16);a.push(h)}else console.warn('THREE.GLTFLoader: Joint "%s" could not be found.',t.joints[l])}return new ti(o,a)})}loadAnimation(e){let t=this.json,n=this,i=t.animations[e],s=i.name?i.name:"animation_"+e,r=[],o=[],a=[],l=[],c=[];for(let u=0,h=i.channels.length;u<h;u++){let d=i.channels[u],f=i.samplers[d.sampler],p=d.target,_=p.node,m=i.parameters!==void 0?i.parameters[f.input]:f.input,g=i.parameters!==void 0?i.parameters[f.output]:f.output;if(p.node===void 0)continue;r.push(this.getDependency("node",_)),o.push(this.getDependency("accessor",m)),a.push(this.getDependency("accessor",g)),l.push(f),c.push(p)}return Promise.all([Promise.all(r),Promise.all(o),Promise.all(a),Promise.all(l),Promise.all(c)]).then(function(u){let h=u[0],d=u[1],f=u[2],p=u[3],_=u[4],m=[];for(let M=0,b=h.length;M<b;M++){let y=h[M],v=d[M],S=f[M],x=p[M],E=_[M];if(y===void 0)continue;if(y.updateMatrix)y.updateMatrix();let R=n._createAnimationTracks(y,v,S,x,E);if(R)for(let U=0;U<R.length;U++)m.push(R[U])}let g=new wa(s,void 0,m);return pi(g,i),g})}createNodeMesh(e){let t=this.json,n=this,i=t.nodes[e];if(i.mesh===void 0)return null;return n.getDependency("mesh",i.mesh).then(function(s){let r=n._getNodeRef(n.meshCache,i.mesh,s);if(i.weights!==void 0)r.traverse(function(o){if(!o.isMesh)return;for(let a=0,l=i.weights.length;a<l;a++)o.morphTargetInfluences[a]=i.weights[a]});return r})}loadNode(e){let t=this.json,n=this,i=t.nodes[e],s=n._loadNodeShallow(e),r=[],o=i.children||[];for(let l=0,c=o.length;l<c;l++)r.push(n.getDependency("node",o[l]));let a=i.skin===void 0?Promise.resolve(null):n.getDependency("skin",i.skin);return Promise.all([s,Promise.all(r),a]).then(function(l){let c=l[0],u=l[1],h=l[2];if(h!==null)c.traverse(function(d){if(!d.isSkinnedMesh)return;d.bind(h,hS)});for(let d=0,f=u.length;d<f;d++)c.add(u[d]);if(c.userData.pivot!==void 0&&u.length>0){let d=c.userData.pivot,f=u[0];c.pivot=new A().fromArray(d),c.position.x-=d[0],c.position.y-=d[1],c.position.z-=d[2],f.position.set(0,0,0),delete c.userData.pivot}return c})}_loadNodeShallow(e){let t=this.json,n=this.extensions,i=this;if(this.nodeCache[e]!==void 0)return this.nodeCache[e];let s=t.nodes[e],r=s.name?i.createUniqueName(s.name):"",o=[],a=i._invokeOne(function(l){return l.createNodeMesh&&l.createNodeMesh(e)});if(a)o.push(a);if(s.camera!==void 0)o.push(i.getDependency("camera",s.camera).then(function(l){return i._getNodeRef(i.cameraCache,s.camera,l)}));return i._invokeAll(function(l){return l.createNodeAttachment&&l.createNodeAttachment(e)}).forEach(function(l){o.push(l)}),this.nodeCache[e]=Promise.all(o).then(function(l){let c;if(s.isBone===!0)c=new to;else if(l.length>1)c=new wt;else if(l.length===1)c=l[0];else c=new ot;if(c!==l[0])for(let u=0,h=l.length;u<h;u++)c.add(l[u]);if(s.name)c.userData.name=s.name,c.name=r;if(pi(c,s),s.extensions)Ns(n,c,s);if(s.matrix!==void 0){let u=new Re;u.fromArray(s.matrix),c.applyMatrix4(u)}else{if(s.translation!==void 0)c.position.fromArray(s.translation);if(s.rotation!==void 0)c.quaternion.fromArray(s.rotation);if(s.scale!==void 0)c.scale.fromArray(s.scale)}if(!i.associations.has(c))i.associations.set(c,{});else if(s.mesh!==void 0&&i.meshCache.refs[s.mesh]>1){let u=i.associations.get(c);i.associations.set(c,{...u})}return i.associations.get(c).nodes=e,c}),this.nodeCache[e]}loadScene(e){let t=this.extensions,n=this.json.scenes[e],i=this,s=new wt;if(n.name)s.name=i.createUniqueName(n.name);if(pi(s,n),n.extensions)Ns(t,s,n);let r=n.nodes||[],o=[];for(let a=0,l=r.length;a<l;a++)o.push(i.getDependency("node",r[a]));return Promise.all(o).then(function(a){for(let c=0,u=a.length;c<u;c++){let h=a[c];if(h.parent!==null)s.add(pp(h));else s.add(h)}let l=(c)=>{let u=new Map;for(let[h,d]of i.associations)if(h instanceof vn||h instanceof Yt)u.set(h,d);return c.traverse((h)=>{let d=i.associations.get(h);if(d!=null)u.set(h,d)}),u};return i.associations=l(s),s})}_createAnimationTracks(e,t,n,i,s){let r=[],o=e.name?e.name:e.uuid,a=[];function l(d){if(d.morphTargetInfluences)a.push(d.name?d.name:d.uuid)}if(ds[s.path]===ds.weights){if(l(e),e.isGroup)e.children.forEach(l)}else a.push(o);let c;switch(ds[s.path]){case ds.weights:c=ls;break;case ds.rotation:c=cs;break;case ds.translation:case ds.scale:c=Is;break;default:switch(n.itemSize){case 1:c=ls;break;case 2:case 3:default:c=Is;break}break}let u=i.interpolation!==void 0?rS[i.interpolation]:gr,h=this._getArrayFromAccessor(n);for(let d=0,f=a.length;d<f;d++){let p=new c(a[d]+"."+ds[s.path],t.array,h,u);if(i.interpolation==="CUBICSPLINE")this._createCubicSplineTrackInterpolant(p);r.push(p)}return r}_getArrayFromAccessor(e){let t=e.array;if(e.normalized){let n=Eu(t.constructor),i=new Float32Array(t.length);for(let s=0,r=t.length;s<r;s++)i[s]=t[s]*n;t=i}return t}_createCubicSplineTrackInterpolant(e){e.createInterpolant=function(n){return new(this instanceof cs?Gp:Tu)(this.times,this.values,this.getValueSize()/3,n)},e.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline=!0}}function dS(e,t,n){let i=t.attributes,s=new En;if(i.POSITION!==void 0){let a=n.json.accessors[i.POSITION],{min:l,max:c}=a;if(l!==void 0&&c!==void 0){if(s.set(new A(l[0],l[1],l[2]),new A(c[0],c[1],c[2])),a.normalized){let u=Eu(Er[a.componentType]);s.min.multiplyScalar(u),s.max.multiplyScalar(u)}}else{console.warn("THREE.GLTFLoader: Missing min/max properties for accessor POSITION.");return}}else return;let r=t.targets;if(r!==void 0){let a=new A,l=new A;for(let c=0,u=r.length;c<u;c++){let h=r[c];if(h.POSITION!==void 0){let d=n.json.accessors[h.POSITION],{min:f,max:p}=d;if(f!==void 0&&p!==void 0){if(l.setX(Math.max(Math.abs(f[0]),Math.abs(p[0]))),l.setY(Math.max(Math.abs(f[1]),Math.abs(p[1]))),l.setZ(Math.max(Math.abs(f[2]),Math.abs(p[2]))),d.normalized){let _=Eu(Er[d.componentType]);l.multiplyScalar(_)}a.max(l)}else console.warn("THREE.GLTFLoader: Missing min/max properties for accessor POSITION.")}}s.expandByVector(a)}e.boundingBox=s;let o=new Nn;s.getCenter(o.center),o.radius=s.min.distanceTo(s.max)/2,e.boundingSphere=o}function yp(e,t,n){let i=t.attributes,s=[];function r(o,a){return n.getDependency("accessor",o).then(function(l){e.setAttribute(a,l)})}for(let o in i){let a=Su[o]||o.toLowerCase();if(a in e.attributes)continue;s.push(r(i[o],a))}if(t.indices!==void 0&&!e.index){let o=n.getDependency("accessor",t.indices).then(function(a){e.setIndex(a)});s.push(o)}if(st.workingColorSpace!==Ln&&"COLOR_0"in i)console.warn(`THREE.GLTFLoader: Converting vertex colors from "srgb-linear" to "${st.workingColorSpace}" not supported.`);return pi(e,t),dS(e,t,n),Promise.all(s).then(function(){return t.targets!==void 0?aS(e,t.targets,n):e})}/*!
 * @pixiv/three-vrm v3.6.1
 * VRM file loader for three.js.
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 */var Wa=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())}),St=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())}),Xp=class extends ot{constructor(e){super();this.weight=0,this.isBinary=!1,this.overrideBlink="none",this.overrideLookAt="none",this.overrideMouth="none",this._binds=[],this.name=`VRMExpression_${e}`,this.expressionName=e,this.type="VRMExpression",this.visible=!1}get binds(){return this._binds}get overrideBlinkAmount(){if(this.overrideBlink==="block")return 0<this.outputWeight?1:0;else if(this.overrideBlink==="blend")return this.outputWeight;else return 0}get overrideLookAtAmount(){if(this.overrideLookAt==="block")return 0<this.outputWeight?1:0;else if(this.overrideLookAt==="blend")return this.outputWeight;else return 0}get overrideMouthAmount(){if(this.overrideMouth==="block")return 0<this.outputWeight?1:0;else if(this.overrideMouth==="blend")return this.outputWeight;else return 0}get outputWeight(){if(this.isBinary)return this.weight>0.5?1:0;return this.weight}addBind(e){this._binds.push(e)}deleteBind(e){let t=this._binds.indexOf(e);if(t>=0)this._binds.splice(t,1)}applyWeight(e){var t;let n=this.outputWeight;if(n*=(t=e==null?void 0:e.multiplier)!=null?t:1,this.isBinary&&n<1)n=0;this._binds.forEach((i)=>i.applyWeight(n))}clearAppliedWeight(){this._binds.forEach((e)=>e.clearAppliedWeight())}};function Im(e,t,n){var i,s;let r=e.parser.json,o=(i=r.nodes)==null?void 0:i[t];if(o==null)return console.warn(`extractPrimitivesInternal: Attempt to use nodes[${t}] of glTF but the node doesn't exist`),null;let a=o.mesh;if(a==null)return null;let l=(s=r.meshes)==null?void 0:s[a];if(l==null)return console.warn(`extractPrimitivesInternal: Attempt to use meshes[${a}] of glTF but the mesh doesn't exist`),null;let c=l.primitives.length,u=[];return n.traverse((h)=>{if(u.length<c){if(h.isMesh)u.push(h)}}),u}function qp(e,t){return St(this,null,function*(){let n=yield e.parser.getDependency("node",t);return Im(e,t,n)})}function Yp(e){return St(this,null,function*(){let t=yield e.parser.getDependencies("node"),n=new Map;return t.forEach((i,s)=>{let r=Im(e,s,i);if(r!=null)n.set(s,r)}),n})}var Vu={Aa:"aa",Ih:"ih",Ou:"ou",Ee:"ee",Oh:"oh",Blink:"blink",Happy:"happy",Angry:"angry",Sad:"sad",Relaxed:"relaxed",LookUp:"lookUp",Surprised:"surprised",LookDown:"lookDown",LookLeft:"lookLeft",LookRight:"lookRight",BlinkLeft:"blinkLeft",BlinkRight:"blinkRight",Neutral:"neutral"};function Lm(e){return Math.max(Math.min(e,1),0)}var Zp=class e{constructor(){this.blinkExpressionNames=["blink","blinkLeft","blinkRight"],this.lookAtExpressionNames=["lookLeft","lookRight","lookUp","lookDown"],this.mouthExpressionNames=["aa","ee","ih","oh","ou"],this._expressions=[],this._expressionMap={}}get expressions(){return this._expressions.concat()}get expressionMap(){return Object.assign({},this._expressionMap)}get presetExpressionMap(){let t={},n=new Set(Object.values(Vu));return Object.entries(this._expressionMap).forEach(([i,s])=>{if(n.has(i))t[i]=s}),t}get customExpressionMap(){let t={},n=new Set(Object.values(Vu));return Object.entries(this._expressionMap).forEach(([i,s])=>{if(!n.has(i))t[i]=s}),t}copy(t){return this._expressions.concat().forEach((i)=>{this.unregisterExpression(i)}),t._expressions.forEach((i)=>{this.registerExpression(i)}),this.blinkExpressionNames=t.blinkExpressionNames.concat(),this.lookAtExpressionNames=t.lookAtExpressionNames.concat(),this.mouthExpressionNames=t.mouthExpressionNames.concat(),this}clone(){return new e().copy(this)}getExpression(t){var n;return(n=this._expressionMap[t])!=null?n:null}registerExpression(t){this._expressions.push(t),this._expressionMap[t.expressionName]=t}unregisterExpression(t){let n=this._expressions.indexOf(t);if(n===-1)console.warn("VRMExpressionManager: The specified expressions is not registered");this._expressions.splice(n,1),delete this._expressionMap[t.expressionName]}getValue(t){var n;let i=this.getExpression(t);return(n=i==null?void 0:i.weight)!=null?n:null}setValue(t,n){let i=this.getExpression(t);if(i)i.weight=Lm(n)}resetValues(){this._expressions.forEach((t)=>{t.weight=0})}getExpressionTrackName(t){let n=this.getExpression(t);return n?`${n.name}.weight`:null}update(){let t=this._calculateWeightMultipliers();this._expressions.forEach((n)=>{n.clearAppliedWeight()}),this._expressions.forEach((n)=>{let i=1,s=n.expressionName;if(this.blinkExpressionNames.indexOf(s)!==-1)i*=t.blink;if(this.lookAtExpressionNames.indexOf(s)!==-1)i*=t.lookAt;if(this.mouthExpressionNames.indexOf(s)!==-1)i*=t.mouth;n.applyWeight({multiplier:i})})}_calculateWeightMultipliers(){let t=1,n=1,i=1;return this._expressions.forEach((s)=>{t-=s.overrideBlinkAmount,n-=s.overrideLookAtAmount,i-=s.overrideMouthAmount}),t=Math.max(0,t),n=Math.max(0,n),i=Math.max(0,i),{blink:t,lookAt:n,mouth:i}}},xo={Color:"color",EmissionColor:"emissionColor",ShadeColor:"shadeColor",MatcapColor:"matcapColor",RimColor:"rimColor",OutlineColor:"outlineColor"},fS={_Color:xo.Color,_EmissionColor:xo.EmissionColor,_ShadeColor:xo.ShadeColor,_RimColor:xo.RimColor,_OutlineColor:xo.OutlineColor},pS=new Se,Nm=class e{constructor({material:t,type:n,targetValue:i,targetAlpha:s}){this.material=t,this.type=n,this.targetValue=i,this.targetAlpha=s!=null?s:1;let r=this._initColorBindState(),o=this._initAlphaBindState();this._state={color:r,alpha:o}}applyWeight(t){let{color:n,alpha:i}=this._state;if(n!=null){let{propertyName:s,deltaValue:r}=n,o=this.material[s];if(o!=null)o.add(pS.copy(r).multiplyScalar(t))}if(i!=null){let{propertyName:s,deltaValue:r}=i;if(this.material[s]!=null)this.material[s]+=r*t}}clearAppliedWeight(){let{color:t,alpha:n}=this._state;if(t!=null){let{propertyName:i,initialValue:s}=t,r=this.material[i];if(r!=null)r.copy(s)}if(n!=null){let{propertyName:i,initialValue:s}=n;if(this.material[i]!=null)this.material[i]=s}}_initColorBindState(){var t,n,i;let{material:s,type:r,targetValue:o}=this,a=this._getPropertyNameMap(),l=(n=(t=a==null?void 0:a[r])==null?void 0:t[0])!=null?n:null;if(l==null)return console.warn(`Tried to add a material color bind to the material ${(i=s.name)!=null?i:"(no name)"}, the type ${r} but the material or the type is not supported.`),null;let u=s[l].clone(),h=new Se(o.r-u.r,o.g-u.g,o.b-u.b);return{propertyName:l,initialValue:u,deltaValue:h}}_initAlphaBindState(){var t,n,i;let{material:s,type:r,targetAlpha:o}=this,a=this._getPropertyNameMap(),l=(n=(t=a==null?void 0:a[r])==null?void 0:t[1])!=null?n:null;if(l==null&&o!==1)return console.warn(`Tried to add a material alpha bind to the material ${(i=s.name)!=null?i:"(no name)"}, the type ${r} but the material or the type does not support alpha.`),null;if(l==null)return null;let c=s[l],u=o-c;return{propertyName:l,initialValue:c,deltaValue:u}}_getPropertyNameMap(){var t,n;return(n=(t=Object.entries(e._propertyNameMapMap).find(([i])=>this.material[i]===!0))==null?void 0:t[1])!=null?n:null}};Nm._propertyNameMapMap={isMeshStandardMaterial:{color:["color","opacity"],emissionColor:["emissive",null]},isMeshBasicMaterial:{color:["color","opacity"]},isMToonMaterial:{color:["color","opacity"],emissionColor:["emissive",null],outlineColor:["outlineColorFactor",null],matcapColor:["matcapFactor",null],rimColor:["parametricRimColorFactor",null],shadeColor:["shadeColorFactor",null]}};var $p=Nm,Ja=class{constructor({primitives:e,index:t,weight:n}){this.primitives=e,this.index=t,this.weight=n}applyWeight(e){this.primitives.forEach((t)=>{var n;if(((n=t.morphTargetInfluences)==null?void 0:n[this.index])!=null)t.morphTargetInfluences[this.index]+=this.weight*e})}clearAppliedWeight(){this.primitives.forEach((e)=>{var t;if(((t=e.morphTargetInfluences)==null?void 0:t[this.index])!=null)e.morphTargetInfluences[this.index]=0})}},jp=new De,Um=class e{constructor({material:t,scale:n,offset:i}){var s,r;this.material=t,this.scale=n,this.offset=i;let o=(s=Object.entries(e._propertyNamesMap).find(([a])=>t[a]===!0))==null?void 0:s[1];if(o==null)console.warn(`Tried to add a texture transform bind to the material ${(r=t.name)!=null?r:"(no name)"} but the material is not supported.`),this._properties=[];else this._properties=[],o.forEach((a)=>{var l;let c=(l=t[a])==null?void 0:l.clone();if(!c)return null;t[a]=c;let u=c.offset.clone(),h=c.repeat.clone(),d=i.clone().sub(u),f=n.clone().sub(h);this._properties.push({name:a,initialOffset:u,deltaOffset:d,initialScale:h,deltaScale:f})})}applyWeight(t){this._properties.forEach((n)=>{let i=this.material[n.name];if(i===void 0)return;i.offset.add(jp.copy(n.deltaOffset).multiplyScalar(t)),i.repeat.add(jp.copy(n.deltaScale).multiplyScalar(t))})}clearAppliedWeight(){this._properties.forEach((t)=>{let n=this.material[t.name];if(n===void 0)return;n.offset.copy(t.initialOffset),n.repeat.copy(t.initialScale)})}};Um._propertyNamesMap={isMeshStandardMaterial:["map","emissiveMap","bumpMap","normalMap","displacementMap","roughnessMap","metalnessMap","alphaMap"],isMeshBasicMaterial:["map","specularMap","alphaMap"],isMToonMaterial:["map","normalMap","emissiveMap","shadeMultiplyTexture","rimMultiplyTexture","outlineWidthMultiplyTexture","uvAnimationMaskTexture"]};var Kp=Um,mS=new Set(["1.0","1.0-beta"]),Dm=class e{get name(){return"VRMExpressionLoaderPlugin"}constructor(t){this.parser=t}afterRoot(t){return St(this,null,function*(){t.userData.vrmExpressionManager=yield this._import(t)})}_import(t){return St(this,null,function*(){let n=yield this._v1Import(t);if(n)return n;let i=yield this._v0Import(t);if(i)return i;return null})}_v1Import(t){return St(this,null,function*(){var n,i;let s=this.parser.json;if(((n=s.extensionsUsed)==null?void 0:n.indexOf("VRMC_vrm"))===-1)return null;let o=(i=s.extensions)==null?void 0:i.VRMC_vrm;if(!o)return null;let a=o.specVersion;if(!mS.has(a))return console.warn(`VRMExpressionLoaderPlugin: Unknown VRMC_vrm specVersion "${a}"`),null;let l=o.expressions;if(!l)return null;let c=new Set(Object.values(Vu)),u=new Map;if(l.preset!=null)Object.entries(l.preset).forEach(([d,f])=>{if(f==null)return;if(!c.has(d)){console.warn(`VRMExpressionLoaderPlugin: Unknown preset name "${d}" detected. Ignoring the expression`);return}u.set(d,f)});if(l.custom!=null)Object.entries(l.custom).forEach(([d,f])=>{if(c.has(d)){console.warn(`VRMExpressionLoaderPlugin: Custom expression cannot have preset name "${d}". Ignoring the expression`);return}u.set(d,f)});let h=new Zp;return yield Promise.all(Array.from(u.entries()).map((d)=>St(this,[d],function*([f,p]){var _,m,g,M,b,y,v;let S=new Xp(f);if(t.scene.add(S),S.isBinary=(_=p.isBinary)!=null?_:!1,S.overrideBlink=(m=p.overrideBlink)!=null?m:"none",S.overrideLookAt=(g=p.overrideLookAt)!=null?g:"none",S.overrideMouth=(M=p.overrideMouth)!=null?M:"none",(b=p.morphTargetBinds)==null||b.forEach((x)=>St(this,null,function*(){var E;if(x.node===void 0||x.index===void 0)return;let R=yield qp(t,x.node),U=x.index;if(!R.every((P)=>Array.isArray(P.morphTargetInfluences)&&U<P.morphTargetInfluences.length)){console.warn(`VRMExpressionLoaderPlugin: ${p.name} attempts to index morph #${U} but not found.`);return}S.addBind(new Ja({primitives:R,index:U,weight:(E=x.weight)!=null?E:1}))})),p.materialColorBinds||p.textureTransformBinds){let x=[];t.scene.traverse((E)=>{let R=E.material;if(R)if(Array.isArray(R))x.push(...R);else x.push(R)}),(y=p.materialColorBinds)==null||y.forEach((E)=>St(this,null,function*(){x.filter((U)=>{var P;let B=(P=this.parser.associations.get(U))==null?void 0:P.materials;return E.material===B}).forEach((U)=>{S.addBind(new $p({material:U,type:E.type,targetValue:new Se().fromArray(E.targetValue),targetAlpha:E.targetValue[3]}))})})),(v=p.textureTransformBinds)==null||v.forEach((E)=>St(this,null,function*(){x.filter((U)=>{var P;let B=(P=this.parser.associations.get(U))==null?void 0:P.materials;return E.material===B}).forEach((U)=>{var P,B;S.addBind(new Kp({material:U,offset:new De().fromArray((P=E.offset)!=null?P:[0,0]),scale:new De().fromArray((B=E.scale)!=null?B:[1,1])}))})}))}h.registerExpression(S)}))),h})}_v0Import(t){return St(this,null,function*(){var n;let i=this.parser.json,s=(n=i.extensions)==null?void 0:n.VRM;if(!s)return null;let r=s.blendShapeMaster;if(!r)return null;let o=new Zp,a=r.blendShapeGroups;if(!a)return o;let l=new Set;return yield Promise.all(a.map((c)=>St(this,null,function*(){var u;let h=c.presetName,d=h!=null&&e.v0v1PresetNameMap[h]||null,f=d!=null?d:c.name;if(f==null){console.warn("VRMExpressionLoaderPlugin: One of custom expressions has no name. Ignoring the expression");return}if(l.has(f)){console.warn(`VRMExpressionLoaderPlugin: An expression preset ${h} has duplicated entries. Ignoring the expression`);return}l.add(f);let p=new Xp(f);if(t.scene.add(p),p.isBinary=(u=c.isBinary)!=null?u:!1,c.binds)c.binds.forEach((m)=>St(this,null,function*(){var g;if(m.mesh===void 0||m.index===void 0)return;let M=[];if((g=i.nodes)==null||g.forEach((y,v)=>{if(y.mesh===m.mesh)M.push(v)}),M.length===0){console.warn(`VRMExpressionLoaderPlugin: ${c.name} attempts to bind a morph target to the mesh #${m.mesh} but the mesh is not found or not used in the scene. Ignoring the bind.`);return}let b=m.index;yield Promise.all(M.map((y)=>St(this,null,function*(){var v;let S=yield qp(t,y);if(!S.every((x)=>Array.isArray(x.morphTargetInfluences)&&b<x.morphTargetInfluences.length)){console.warn(`VRMExpressionLoaderPlugin: ${c.name} attempts to index ${b}th morph but not found.`);return}p.addBind(new Ja({primitives:S,index:b,weight:0.01*((v=m.weight)!=null?v:100)}))})))}));let _=c.materialValues;if(_&&_.length!==0)_.forEach((m)=>{if(m.materialName===void 0||m.propertyName===void 0||m.targetValue===void 0)return;let g=[];t.scene.traverse((b)=>{if(b.material){let y=b.material;if(Array.isArray(y))g.push(...y.filter((v)=>(v.name===m.materialName||v.name===m.materialName+" (Outline)")&&g.indexOf(v)===-1));else if(y.name===m.materialName&&g.indexOf(y)===-1)g.push(y)}});let M=m.propertyName;g.forEach((b)=>{if(M==="_MainTex_ST"){let v=new De(m.targetValue[0],m.targetValue[1]),S=new De(m.targetValue[2],m.targetValue[3]);S.y=1-S.y-v.y,p.addBind(new Kp({material:b,scale:v,offset:S}));return}let y=fS[M];if(y){p.addBind(new $p({material:b,type:y,targetValue:new Se().fromArray(m.targetValue),targetAlpha:m.targetValue[3]}));return}console.warn(M+" is not supported")})});o.registerExpression(p)}))),o})}};Dm.v0v1PresetNameMap={a:"aa",e:"ee",i:"ih",o:"oh",u:"ou",blink:"blink",joy:"happy",angry:"angry",sorrow:"sad",fun:"relaxed",lookup:"lookUp",lookdown:"lookDown",lookleft:"lookLeft",lookright:"lookRight",blink_l:"blinkLeft",blink_r:"blinkRight",neutral:"neutral"};var gS=Dm;var Yu=class e{constructor(t,n){this._firstPersonOnlyLayer=e.DEFAULT_FIRSTPERSON_ONLY_LAYER,this._thirdPersonOnlyLayer=e.DEFAULT_THIRDPERSON_ONLY_LAYER,this._initializedLayers=!1,this.humanoid=t,this.meshAnnotations=n}copy(t){if(this.humanoid!==t.humanoid)throw Error("VRMFirstPerson: humanoid must be same in order to copy");return this.meshAnnotations=t.meshAnnotations.map((n)=>({meshes:n.meshes.concat(),type:n.type})),this}clone(){return new e(this.humanoid,this.meshAnnotations).copy(this)}get firstPersonOnlyLayer(){return this._firstPersonOnlyLayer}get thirdPersonOnlyLayer(){return this._thirdPersonOnlyLayer}setup({firstPersonOnlyLayer:t=e.DEFAULT_FIRSTPERSON_ONLY_LAYER,thirdPersonOnlyLayer:n=e.DEFAULT_THIRDPERSON_ONLY_LAYER}={}){if(this._initializedLayers)return;this._firstPersonOnlyLayer=t,this._thirdPersonOnlyLayer=n,this.meshAnnotations.forEach((i)=>{i.meshes.forEach((s)=>{if(i.type==="firstPersonOnly")s.layers.set(this._firstPersonOnlyLayer),s.traverse((r)=>r.layers.set(this._firstPersonOnlyLayer));else if(i.type==="thirdPersonOnly")s.layers.set(this._thirdPersonOnlyLayer),s.traverse((r)=>r.layers.set(this._thirdPersonOnlyLayer));else if(i.type==="auto")this._createHeadlessModel(s)})}),this._initializedLayers=!0}_excludeTriangles(t,n,i,s){let r=0;if(n!=null&&n.length>0)for(let o=0;o<t.length;o+=3){let a=t[o],l=t[o+1],c=t[o+2],u=n[a],h=i[a];if(u[0]>0&&s.includes(h[0]))continue;if(u[1]>0&&s.includes(h[1]))continue;if(u[2]>0&&s.includes(h[2]))continue;if(u[3]>0&&s.includes(h[3]))continue;let d=n[l],f=i[l];if(d[0]>0&&s.includes(f[0]))continue;if(d[1]>0&&s.includes(f[1]))continue;if(d[2]>0&&s.includes(f[2]))continue;if(d[3]>0&&s.includes(f[3]))continue;let p=n[c],_=i[c];if(p[0]>0&&s.includes(_[0]))continue;if(p[1]>0&&s.includes(_[1]))continue;if(p[2]>0&&s.includes(_[2]))continue;if(p[3]>0&&s.includes(_[3]))continue;t[r++]=a,t[r++]=l,t[r++]=c}return r}_createErasedMesh(t,n){let i=new xr(t.geometry.clone(),t.material);i.name=`${t.name}(erase)`,i.frustumCulled=t.frustumCulled,i.layers.set(this._firstPersonOnlyLayer);let s=i.geometry,r=s.getAttribute("skinIndex"),o=r instanceof uo?[]:r.array,a=[];for(let _=0;_<o.length;_+=4)a.push([o[_],o[_+1],o[_+2],o[_+3]]);let l=s.getAttribute("skinWeight"),c=l instanceof uo?[]:l.array,u=[];for(let _=0;_<c.length;_+=4)u.push([c[_],c[_+1],c[_+2],c[_+3]]);let h=s.getIndex();if(!h)throw Error("The geometry doesn't have an index buffer");let d=Array.from(h.array),f=this._excludeTriangles(d,u,a,n),p=[];for(let _=0;_<f;_++)p[_]=d[_];if(s.setIndex(p),t.onBeforeRender)i.onBeforeRender=t.onBeforeRender;return i.bind(new ti(t.skeleton.bones,t.skeleton.boneInverses),new Re),i}_createHeadlessModelForSkinnedMesh(t,n){let i=[];if(n.skeleton.bones.forEach((r,o)=>{if(this._isEraseTarget(r))i.push(o)}),!i.length){n.layers.enable(this._thirdPersonOnlyLayer),n.layers.enable(this._firstPersonOnlyLayer);return}n.layers.set(this._thirdPersonOnlyLayer);let s=this._createErasedMesh(n,i);t.add(s)}_createHeadlessModel(t){if(t.type==="Group")if(t.layers.set(this._thirdPersonOnlyLayer),this._isEraseTarget(t))t.traverse((n)=>n.layers.set(this._thirdPersonOnlyLayer));else{let n=new wt;n.name=`_headless_${t.name}`,n.layers.set(this._firstPersonOnlyLayer),t.parent.add(n),t.children.filter((i)=>i.type==="SkinnedMesh").forEach((i)=>{let s=i;this._createHeadlessModelForSkinnedMesh(n,s)})}else if(t.type==="SkinnedMesh"){let n=t;this._createHeadlessModelForSkinnedMesh(t.parent,n)}else if(this._isEraseTarget(t))t.layers.set(this._thirdPersonOnlyLayer),t.traverse((n)=>n.layers.set(this._thirdPersonOnlyLayer))}_isEraseTarget(t){if(t===this.humanoid.getRawBoneNode("head"))return!0;else if(!t.parent)return!1;else return this._isEraseTarget(t.parent)}};Yu.DEFAULT_FIRSTPERSON_ONLY_LAYER=9;Yu.DEFAULT_THIRDPERSON_ONLY_LAYER=10;var Jp=Yu,_S=new Set(["1.0","1.0-beta"]),xS=class{get name(){return"VRMFirstPersonLoaderPlugin"}constructor(e){this.parser=e}afterRoot(e){return St(this,null,function*(){let t=e.userData.vrmHumanoid;if(t===null)return;else if(t===void 0)throw Error("VRMFirstPersonLoaderPlugin: vrmHumanoid is undefined. VRMHumanoidLoaderPlugin have to be used first");e.userData.vrmFirstPerson=yield this._import(e,t)})}_import(e,t){return St(this,null,function*(){if(t==null)return null;let n=yield this._v1Import(e,t);if(n)return n;let i=yield this._v0Import(e,t);if(i)return i;return null})}_v1Import(e,t){return St(this,null,function*(){var n,i;let s=this.parser.json;if(((n=s.extensionsUsed)==null?void 0:n.indexOf("VRMC_vrm"))===-1)return null;let o=(i=s.extensions)==null?void 0:i.VRMC_vrm;if(!o)return null;let a=o.specVersion;if(!_S.has(a))return console.warn(`VRMFirstPersonLoaderPlugin: Unknown VRMC_vrm specVersion "${a}"`),null;let l=o.firstPerson,c=[],u=yield Yp(e);return Array.from(u.entries()).forEach(([h,d])=>{var f,p;let _=(f=l==null?void 0:l.meshAnnotations)==null?void 0:f.find((m)=>m.node===h);c.push({meshes:d,type:(p=_==null?void 0:_.type)!=null?p:"auto"})}),new Jp(t,c)})}_v0Import(e,t){return St(this,null,function*(){var n;let i=this.parser.json,s=(n=i.extensions)==null?void 0:n.VRM;if(!s)return null;let r=s.firstPerson;if(!r)return null;let o=[],a=yield Yp(e);return Array.from(a.entries()).forEach(([l,c])=>{let u=i.nodes[l],h=r.meshAnnotations?r.meshAnnotations.find((d)=>d.mesh===u.mesh):void 0;o.push({meshes:c,type:this._convertV0FlagToV1Type(h==null?void 0:h.firstPersonFlag)})}),new Jp(t,o)})}_convertV0FlagToV1Type(e){if(e==="FirstPersonOnly")return"firstPersonOnly";else if(e==="ThirdPersonOnly")return"thirdPersonOnly";else if(e==="Both")return"both";else return"auto"}};var Qp=new A,em=new A,yS=new ye,tm=class extends wt{constructor(e){super();this.vrmHumanoid=e,this._boneAxesMap=new Map,Object.values(e.humanBones).forEach((t)=>{let n=new Da(1);n.matrixAutoUpdate=!1,n.material.depthTest=!1,n.material.depthWrite=!1,this.add(n),this._boneAxesMap.set(t,n)})}dispose(){Array.from(this._boneAxesMap.values()).forEach((e)=>{e.geometry.dispose(),e.material.dispose()})}updateMatrixWorld(e){Array.from(this._boneAxesMap.entries()).forEach(([t,n])=>{t.node.updateWorldMatrix(!0,!1),t.node.matrixWorld.decompose(Qp,yS,em);let i=Qp.set(0.1,0.1,0.1).divide(em);n.matrix.copy(t.node.matrixWorld).scale(i)}),super.updateMatrixWorld(e)}},wu=["hips","spine","chest","upperChest","neck","head","leftEye","rightEye","jaw","leftUpperLeg","leftLowerLeg","leftFoot","leftToes","rightUpperLeg","rightLowerLeg","rightFoot","rightToes","leftShoulder","leftUpperArm","leftLowerArm","leftHand","rightShoulder","rightUpperArm","rightLowerArm","rightHand","leftThumbMetacarpal","leftThumbProximal","leftThumbDistal","leftIndexProximal","leftIndexIntermediate","leftIndexDistal","leftMiddleProximal","leftMiddleIntermediate","leftMiddleDistal","leftRingProximal","leftRingIntermediate","leftRingDistal","leftLittleProximal","leftLittleIntermediate","leftLittleDistal","rightThumbMetacarpal","rightThumbProximal","rightThumbDistal","rightIndexProximal","rightIndexIntermediate","rightIndexDistal","rightMiddleProximal","rightMiddleIntermediate","rightMiddleDistal","rightRingProximal","rightRingIntermediate","rightRingDistal","rightLittleProximal","rightLittleIntermediate","rightLittleDistal"];var vS={hips:null,spine:"hips",chest:"spine",upperChest:"chest",neck:"upperChest",head:"neck",leftEye:"head",rightEye:"head",jaw:"head",leftUpperLeg:"hips",leftLowerLeg:"leftUpperLeg",leftFoot:"leftLowerLeg",leftToes:"leftFoot",rightUpperLeg:"hips",rightLowerLeg:"rightUpperLeg",rightFoot:"rightLowerLeg",rightToes:"rightFoot",leftShoulder:"upperChest",leftUpperArm:"leftShoulder",leftLowerArm:"leftUpperArm",leftHand:"leftLowerArm",rightShoulder:"upperChest",rightUpperArm:"rightShoulder",rightLowerArm:"rightUpperArm",rightHand:"rightLowerArm",leftThumbMetacarpal:"leftHand",leftThumbProximal:"leftThumbMetacarpal",leftThumbDistal:"leftThumbProximal",leftIndexProximal:"leftHand",leftIndexIntermediate:"leftIndexProximal",leftIndexDistal:"leftIndexIntermediate",leftMiddleProximal:"leftHand",leftMiddleIntermediate:"leftMiddleProximal",leftMiddleDistal:"leftMiddleIntermediate",leftRingProximal:"leftHand",leftRingIntermediate:"leftRingProximal",leftRingDistal:"leftRingIntermediate",leftLittleProximal:"leftHand",leftLittleIntermediate:"leftLittleProximal",leftLittleDistal:"leftLittleIntermediate",rightThumbMetacarpal:"rightHand",rightThumbProximal:"rightThumbMetacarpal",rightThumbDistal:"rightThumbProximal",rightIndexProximal:"rightHand",rightIndexIntermediate:"rightIndexProximal",rightIndexDistal:"rightIndexIntermediate",rightMiddleProximal:"rightHand",rightMiddleIntermediate:"rightMiddleProximal",rightMiddleDistal:"rightMiddleIntermediate",rightRingProximal:"rightHand",rightRingIntermediate:"rightRingProximal",rightRingDistal:"rightRingIntermediate",rightLittleProximal:"rightHand",rightLittleIntermediate:"rightLittleProximal",rightLittleDistal:"rightLittleIntermediate"};function Om(e){if(e.invert)e.invert();else e.inverse();return e}var Us=new A,Ds=new ye,Gu=class{constructor(e){this.humanBones=e,this.restPose=this.getAbsolutePose()}getAbsolutePose(){let e={};return Object.keys(this.humanBones).forEach((t)=>{let n=t,i=this.getBoneNode(n);if(!i)return;Us.copy(i.position),Ds.copy(i.quaternion),e[n]={position:Us.toArray(),rotation:Ds.toArray()}}),e}getPose(){let e={};return Object.keys(this.humanBones).forEach((t)=>{let n=t,i=this.getBoneNode(n);if(!i)return;Us.set(0,0,0),Ds.identity();let s=this.restPose[n];if(s==null?void 0:s.position)Us.fromArray(s.position).negate();if(s==null?void 0:s.rotation)Om(Ds.fromArray(s.rotation));Us.add(i.position),Ds.premultiply(i.quaternion),e[n]={position:Us.toArray(),rotation:Ds.toArray()}}),e}setPose(e){Object.entries(e).forEach(([t,n])=>{let i=t,s=this.getBoneNode(i);if(!s)return;let r=this.restPose[i];if(!r)return;if(n==null?void 0:n.position){if(s.position.fromArray(n.position),r.position)s.position.add(Us.fromArray(r.position))}if(n==null?void 0:n.rotation){if(s.quaternion.fromArray(n.rotation),r.rotation)s.quaternion.multiply(Ds.fromArray(r.rotation))}})}resetPose(){Object.entries(this.restPose).forEach(([e,t])=>{let n=this.getBoneNode(e);if(!n)return;if(t==null?void 0:t.position)n.position.fromArray(t.position);if(t==null?void 0:t.rotation)n.quaternion.fromArray(t.rotation)})}getBone(e){var t;return(t=this.humanBones[e])!=null?t:void 0}getBoneNode(e){var t,n;return(n=(t=this.humanBones[e])==null?void 0:t.node)!=null?n:null}},Au=new A,MS=new ye,SS=new A,nm=class e extends Gu{static _setupTransforms(t){let n=new ot;n.name="VRMHumanoidRig";let i={},s={},r={},o={};wu.forEach((l)=>{var c;let u=t.getBoneNode(l);if(u){let h=new A,d=new ye;u.updateWorldMatrix(!0,!1),u.matrixWorld.decompose(h,d,Au),i[l]=h,s[l]=d,r[l]=u.quaternion.clone();let f=new ye;(c=u.parent)==null||c.matrixWorld.decompose(Au,f,Au),o[l]=f}});let a={};return wu.forEach((l)=>{var c;let u=t.getBoneNode(l);if(u){let h=i[l],d=l,f;while(f==null){if(d=vS[d],d==null)break;f=i[d]}let p=new ot;if(p.name="Normalized_"+u.name,(d?(c=a[d])==null?void 0:c.node:n).add(p),p.position.copy(h),f)p.position.sub(f);a[l]={node:p}}}),{rigBones:a,root:n,parentWorldRotations:o,boneRotations:r}}constructor(t){let{rigBones:n,root:i,parentWorldRotations:s,boneRotations:r}=e._setupTransforms(t);super(n);this.original=t,this.root=i,this._parentWorldRotations=s,this._boneRotations=r}update(){wu.forEach((t)=>{let n=this.original.getBoneNode(t);if(n!=null){let i=this.getBoneNode(t),s=this._parentWorldRotations[t],r=MS.copy(s).invert(),o=this._boneRotations[t];if(n.quaternion.copy(i.quaternion).multiply(s).premultiply(r).multiply(o),t==="hips"){let a=i.getWorldPosition(SS);n.parent.updateWorldMatrix(!0,!1);let l=n.parent.matrixWorld,c=a.applyMatrix4(l.invert());n.position.copy(c)}}})}},im=class e{get restPose(){return console.warn("VRMHumanoid: restPose is deprecated. Use either rawRestPose or normalizedRestPose instead."),this.rawRestPose}get rawRestPose(){return this._rawHumanBones.restPose}get normalizedRestPose(){return this._normalizedHumanBones.restPose}get humanBones(){return this._rawHumanBones.humanBones}get rawHumanBones(){return this._rawHumanBones.humanBones}get normalizedHumanBones(){return this._normalizedHumanBones.humanBones}get normalizedHumanBonesRoot(){return this._normalizedHumanBones.root}constructor(t,n){var i;this.autoUpdateHumanBones=(i=n==null?void 0:n.autoUpdateHumanBones)!=null?i:!0,this._rawHumanBones=new Gu(t),this._normalizedHumanBones=new nm(this._rawHumanBones)}copy(t){return this.autoUpdateHumanBones=t.autoUpdateHumanBones,this._rawHumanBones=new Gu(t.humanBones),this._normalizedHumanBones=new nm(this._rawHumanBones),this}clone(){return new e(this.humanBones,{autoUpdateHumanBones:this.autoUpdateHumanBones}).copy(this)}getAbsolutePose(){return console.warn("VRMHumanoid: getAbsolutePose() is deprecated. Use either getRawAbsolutePose() or getNormalizedAbsolutePose() instead."),this.getRawAbsolutePose()}getRawAbsolutePose(){return this._rawHumanBones.getAbsolutePose()}getNormalizedAbsolutePose(){return this._normalizedHumanBones.getAbsolutePose()}getPose(){return console.warn("VRMHumanoid: getPose() is deprecated. Use either getRawPose() or getNormalizedPose() instead."),this.getRawPose()}getRawPose(){return this._rawHumanBones.getPose()}getNormalizedPose(){return this._normalizedHumanBones.getPose()}setPose(t){return console.warn("VRMHumanoid: setPose() is deprecated. Use either setRawPose() or setNormalizedPose() instead."),this.setRawPose(t)}setRawPose(t){return this._rawHumanBones.setPose(t)}setNormalizedPose(t){return this._normalizedHumanBones.setPose(t)}resetPose(){return console.warn("VRMHumanoid: resetPose() is deprecated. Use either resetRawPose() or resetNormalizedPose() instead."),this.resetRawPose()}resetRawPose(){return this._rawHumanBones.resetPose()}resetNormalizedPose(){return this._normalizedHumanBones.resetPose()}getBone(t){return console.warn("VRMHumanoid: getBone() is deprecated. Use either getRawBone() or getNormalizedBone() instead."),this.getRawBone(t)}getRawBone(t){return this._rawHumanBones.getBone(t)}getNormalizedBone(t){return this._normalizedHumanBones.getBone(t)}getBoneNode(t){return console.warn("VRMHumanoid: getBoneNode() is deprecated. Use either getRawBoneNode() or getNormalizedBoneNode() instead."),this.getRawBoneNode(t)}getRawBoneNode(t){return this._rawHumanBones.getBoneNode(t)}getNormalizedBoneNode(t){return this._normalizedHumanBones.getBoneNode(t)}update(){if(this.autoUpdateHumanBones)this._normalizedHumanBones.update()}},ES={Hips:"hips",Spine:"spine",Head:"head",LeftUpperLeg:"leftUpperLeg",LeftLowerLeg:"leftLowerLeg",LeftFoot:"leftFoot",RightUpperLeg:"rightUpperLeg",RightLowerLeg:"rightLowerLeg",RightFoot:"rightFoot",LeftUpperArm:"leftUpperArm",LeftLowerArm:"leftLowerArm",LeftHand:"leftHand",RightUpperArm:"rightUpperArm",RightLowerArm:"rightLowerArm",RightHand:"rightHand"},bS=new Set(["1.0","1.0-beta"]),sm={leftThumbProximal:"leftThumbMetacarpal",leftThumbIntermediate:"leftThumbProximal",rightThumbProximal:"rightThumbMetacarpal",rightThumbIntermediate:"rightThumbProximal"},TS=class{get name(){return"VRMHumanoidLoaderPlugin"}constructor(e,t){this.parser=e,this.helperRoot=t==null?void 0:t.helperRoot,this.autoUpdateHumanBones=t==null?void 0:t.autoUpdateHumanBones}afterRoot(e){return St(this,null,function*(){e.userData.vrmHumanoid=yield this._import(e)})}_import(e){return St(this,null,function*(){let t=yield this._v1Import(e);if(t)return t;let n=yield this._v0Import(e);if(n)return n;return null})}_v1Import(e){return St(this,null,function*(){var t,n;let i=this.parser.json;if(((t=i.extensionsUsed)==null?void 0:t.indexOf("VRMC_vrm"))===-1)return null;let r=(n=i.extensions)==null?void 0:n.VRMC_vrm;if(!r)return null;let o=r.specVersion;if(!bS.has(o))return console.warn(`VRMHumanoidLoaderPlugin: Unknown VRMC_vrm specVersion "${o}"`),null;let a=r.humanoid;if(!a)return null;let l=a.humanBones.leftThumbIntermediate!=null||a.humanBones.rightThumbIntermediate!=null,c={};if(a.humanBones!=null)yield Promise.all(Object.entries(a.humanBones).map((h)=>St(this,[h],function*([d,f]){let p=d,_=f.node;if(l){let g=sm[p];if(g!=null)p=g}let m=yield this.parser.getDependency("node",_);if(m==null){console.warn(`A glTF node bound to the humanoid bone ${p} (index = ${_}) does not exist`);return}c[p]={node:m}})));let u=new im(this._ensureRequiredBonesExist(c),{autoUpdateHumanBones:this.autoUpdateHumanBones});if(e.scene.add(u.normalizedHumanBonesRoot),this.helperRoot){let h=new tm(u);this.helperRoot.add(h),h.renderOrder=this.helperRoot.renderOrder}return u})}_v0Import(e){return St(this,null,function*(){var t;let i=(t=this.parser.json.extensions)==null?void 0:t.VRM;if(!i)return null;let s=i.humanoid;if(!s)return null;let r={};if(s.humanBones!=null)yield Promise.all(s.humanBones.map((a)=>St(this,null,function*(){let{bone:l,node:c}=a;if(l==null||c==null)return;if(c<0){console.warn(`A glTF node index for the humanoid bone ${l} is negative (${c}), ignoring this bone.`);return}let u=yield this.parser.getDependency("node",c);if(u==null){console.warn(`A glTF node bound to the humanoid bone ${l} (index = ${c}) does not exist`);return}let h=sm[l],d=h!=null?h:l;if(r[d]!=null){console.warn(`Multiple bone entries for ${d} detected (index = ${c}), ignoring duplicated entries.`);return}r[d]={node:u}})));let o=new im(this._ensureRequiredBonesExist(r),{autoUpdateHumanBones:this.autoUpdateHumanBones});if(e.scene.add(o.normalizedHumanBonesRoot),this.helperRoot){let a=new tm(o);this.helperRoot.add(a),a.renderOrder=this.helperRoot.renderOrder}return o})}_ensureRequiredBonesExist(e){let t=Object.values(ES).filter((n)=>e[n]==null);if(t.length>0)throw Error(`VRMHumanoidLoaderPlugin: These humanoid bones are required but not exist: ${t.join(", ")}`);return e}},rm=class extends Ke{constructor(){super();this._currentTheta=0,this._currentRadius=0,this.theta=0,this.radius=0,this._currentTheta=0,this._currentRadius=0,this._attrPos=new Oe(new Float32Array(195),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Oe(new Uint16Array(189),1),this.setIndex(this._attrIndex),this._buildIndex(),this.update()}update(){let e=!1;if(this._currentTheta!==this.theta)this._currentTheta=this.theta,e=!0;if(this._currentRadius!==this.radius)this._currentRadius=this.radius,e=!0;if(e)this._buildPosition()}_buildPosition(){this._attrPos.setXYZ(0,0,0,0);for(let e=0;e<64;e++){let t=e/63*this._currentTheta;this._attrPos.setXYZ(e+1,this._currentRadius*Math.sin(t),0,this._currentRadius*Math.cos(t))}this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<63;e++)this._attrIndex.setXYZ(e*3,0,e+1,e+2);this._attrIndex.needsUpdate=!0}},wS=class extends Ke{constructor(){super();this.radius=0,this._currentRadius=0,this.tail=new A,this._currentTail=new A,this._attrPos=new Oe(new Float32Array(294),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Oe(new Uint16Array(194),1),this.setIndex(this._attrIndex),this._buildIndex(),this.update()}update(){let e=!1;if(this._currentRadius!==this.radius)this._currentRadius=this.radius,e=!0;if(!this._currentTail.equals(this.tail))this._currentTail.copy(this.tail),e=!0;if(e)this._buildPosition()}_buildPosition(){for(let e=0;e<32;e++){let t=e/16*Math.PI;this._attrPos.setXYZ(e,Math.cos(t),Math.sin(t),0),this._attrPos.setXYZ(32+e,0,Math.cos(t),Math.sin(t)),this._attrPos.setXYZ(64+e,Math.sin(t),0,Math.cos(t))}this.scale(this._currentRadius,this._currentRadius,this._currentRadius),this.translate(this._currentTail.x,this._currentTail.y,this._currentTail.z),this._attrPos.setXYZ(96,0,0,0),this._attrPos.setXYZ(97,this._currentTail.x,this._currentTail.y,this._currentTail.z),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<32;e++){let t=(e+1)%32;this._attrIndex.setXY(e*2,e,t),this._attrIndex.setXY(64+e*2,32+e,32+t),this._attrIndex.setXY(128+e*2,64+e,64+t)}this._attrIndex.setXY(192,96,97),this._attrIndex.needsUpdate=!0}},Xa=new ye,om=new ye,yo=new A,am=new A,lm=Math.sqrt(2)/2,AS=new ye(0,0,-lm,lm),RS=new A(0,1,0),CS=class extends wt{constructor(e){super();this.matrixAutoUpdate=!1,this.vrmLookAt=e;{let t=new rm;t.radius=0.5;let n=new jt({color:65280,transparent:!0,opacity:0.5,side:Kt,depthTest:!1,depthWrite:!1});this._meshPitch=new Rt(t,n),this.add(this._meshPitch)}{let t=new rm;t.radius=0.5;let n=new jt({color:16711680,transparent:!0,opacity:0.5,side:Kt,depthTest:!1,depthWrite:!1});this._meshYaw=new Rt(t,n),this.add(this._meshYaw)}{let t=new wS;t.radius=0.1;let n=new mn({color:16777215,depthTest:!1,depthWrite:!1});this._lineTarget=new Un(t,n),this._lineTarget.frustumCulled=!1,this.add(this._lineTarget)}}dispose(){this._meshYaw.geometry.dispose(),this._meshYaw.material.dispose(),this._meshPitch.geometry.dispose(),this._meshPitch.material.dispose(),this._lineTarget.geometry.dispose(),this._lineTarget.material.dispose()}updateMatrixWorld(e){let t=Ve.DEG2RAD*this.vrmLookAt.yaw;this._meshYaw.geometry.theta=t,this._meshYaw.geometry.update();let n=Ve.DEG2RAD*this.vrmLookAt.pitch;this._meshPitch.geometry.theta=n,this._meshPitch.geometry.update(),this.vrmLookAt.getLookAtWorldPosition(yo),this.vrmLookAt.getLookAtWorldQuaternion(Xa),Xa.multiply(this.vrmLookAt.getFaceFrontQuaternion(om)),this._meshYaw.position.copy(yo),this._meshYaw.quaternion.copy(Xa),this._meshPitch.position.copy(yo),this._meshPitch.quaternion.copy(Xa),this._meshPitch.quaternion.multiply(om.setFromAxisAngle(RS,t)),this._meshPitch.quaternion.multiply(AS);let{target:i,autoUpdate:s}=this.vrmLookAt;if(i!=null&&s)i.getWorldPosition(am).sub(yo),this._lineTarget.geometry.tail.copy(am),this._lineTarget.geometry.update(),this._lineTarget.position.copy(yo);super.updateMatrixWorld(e)}},PS=new A,IS=new A;function Wu(e,t){return e.matrixWorld.decompose(PS,t,IS),t}function $a(e){return[Math.atan2(-e.z,e.x),Math.atan2(e.y,Math.sqrt(e.x*e.x+e.z*e.z))]}function cm(e){let t=Math.round(e/2/Math.PI);return e-2*Math.PI*t}var um=new A(0,0,1),LS=new A,NS=new A,US=new A,DS=new ye,Ru=new ye,hm=new ye,OS=new ye,Cu=new fn,Fm=class e{constructor(t,n){this.offsetFromHeadBone=new A,this.autoUpdate=!0,this.faceFront=new A(0,0,1),this.humanoid=t,this.applier=n,this._yaw=0,this._pitch=0,this._needsUpdate=!0,this._restHeadWorldQuaternion=this.getLookAtWorldQuaternion(new ye)}get yaw(){return this._yaw}set yaw(t){this._yaw=t,this._needsUpdate=!0}get pitch(){return this._pitch}set pitch(t){this._pitch=t,this._needsUpdate=!0}get euler(){return console.warn("VRMLookAt: euler is deprecated. use getEuler() instead."),this.getEuler(new fn)}getEuler(t){return t.set(Ve.DEG2RAD*this._pitch,Ve.DEG2RAD*this._yaw,0,"YXZ")}copy(t){if(this.humanoid!==t.humanoid)throw Error("VRMLookAt: humanoid must be same in order to copy");return this.offsetFromHeadBone.copy(t.offsetFromHeadBone),this.applier=t.applier,this.autoUpdate=t.autoUpdate,this.target=t.target,this.faceFront.copy(t.faceFront),this}clone(){return new e(this.humanoid,this.applier).copy(this)}reset(){this._yaw=0,this._pitch=0,this._needsUpdate=!0}getLookAtWorldPosition(t){let n=this.humanoid.getRawBoneNode("head");return t.copy(this.offsetFromHeadBone).applyMatrix4(n.matrixWorld)}getLookAtWorldQuaternion(t){let n=this.humanoid.getRawBoneNode("head");return Wu(n,t)}getFaceFrontQuaternion(t){if(this.faceFront.distanceToSquared(um)<0.01)return t.copy(this._restHeadWorldQuaternion).invert();let[n,i]=$a(this.faceFront);return Cu.set(0,0.5*Math.PI+n,i,"YZX"),t.setFromEuler(Cu).premultiply(OS.copy(this._restHeadWorldQuaternion).invert())}getLookAtWorldDirection(t){return this.getLookAtWorldQuaternion(Ru),this.getFaceFrontQuaternion(hm),t.copy(um).applyQuaternion(Ru).applyQuaternion(hm).applyEuler(this.getEuler(Cu))}lookAt(t){let n=DS.copy(this._restHeadWorldQuaternion).multiply(Om(this.getLookAtWorldQuaternion(Ru))),i=this.getLookAtWorldPosition(NS),s=US.copy(t).sub(i).applyQuaternion(n).normalize(),[r,o]=$a(this.faceFront),[a,l]=$a(s),c=cm(a-r),u=cm(o-l);this._yaw=Ve.RAD2DEG*c,this._pitch=Ve.RAD2DEG*u,this._needsUpdate=!0}update(t){if(this.target!=null&&this.autoUpdate)this.lookAt(this.target.getWorldPosition(LS));if(this._needsUpdate)this._needsUpdate=!1,this.applier.applyYawPitch(this._yaw,this._pitch)}};Fm.EULER_ORDER="YXZ";var FS=Fm,BS=new A(0,0,1),mi=new ye,br=new ye,Wn=new fn(0,0,0,"YXZ"),ja=class{constructor(e,t,n,i,s){this.humanoid=e,this.rangeMapHorizontalInner=t,this.rangeMapHorizontalOuter=n,this.rangeMapVerticalDown=i,this.rangeMapVerticalUp=s,this.faceFront=new A(0,0,1),this._restQuatLeftEye=new ye,this._restQuatRightEye=new ye,this._restLeftEyeParentWorldQuat=new ye,this._restRightEyeParentWorldQuat=new ye;let r=this.humanoid.getRawBoneNode("leftEye"),o=this.humanoid.getRawBoneNode("rightEye");if(r)this._restQuatLeftEye.copy(r.quaternion),Wu(r.parent,this._restLeftEyeParentWorldQuat);if(o)this._restQuatRightEye.copy(o.quaternion),Wu(o.parent,this._restRightEyeParentWorldQuat)}applyYawPitch(e,t){let n=this.humanoid.getRawBoneNode("leftEye"),i=this.humanoid.getRawBoneNode("rightEye"),s=this.humanoid.getNormalizedBoneNode("leftEye"),r=this.humanoid.getNormalizedBoneNode("rightEye");if(n){if(t<0)Wn.x=-Ve.DEG2RAD*this.rangeMapVerticalDown.map(-t);else Wn.x=Ve.DEG2RAD*this.rangeMapVerticalUp.map(t);if(e<0)Wn.y=-Ve.DEG2RAD*this.rangeMapHorizontalInner.map(-e);else Wn.y=Ve.DEG2RAD*this.rangeMapHorizontalOuter.map(e);mi.setFromEuler(Wn),this._getWorldFaceFrontQuat(br),s.quaternion.copy(br).multiply(mi).multiply(br.invert()),mi.copy(this._restLeftEyeParentWorldQuat),n.quaternion.copy(s.quaternion).multiply(mi).premultiply(mi.invert()).multiply(this._restQuatLeftEye)}if(i){if(t<0)Wn.x=-Ve.DEG2RAD*this.rangeMapVerticalDown.map(-t);else Wn.x=Ve.DEG2RAD*this.rangeMapVerticalUp.map(t);if(e<0)Wn.y=-Ve.DEG2RAD*this.rangeMapHorizontalOuter.map(-e);else Wn.y=Ve.DEG2RAD*this.rangeMapHorizontalInner.map(e);mi.setFromEuler(Wn),this._getWorldFaceFrontQuat(br),r.quaternion.copy(br).multiply(mi).multiply(br.invert()),mi.copy(this._restRightEyeParentWorldQuat),i.quaternion.copy(r.quaternion).multiply(mi).premultiply(mi.invert()).multiply(this._restQuatRightEye)}}lookAt(e){console.warn("VRMLookAtBoneApplier: lookAt() is deprecated. use apply() instead.");let t=Ve.RAD2DEG*e.y,n=Ve.RAD2DEG*e.x;this.applyYawPitch(t,n)}_getWorldFaceFrontQuat(e){if(this.faceFront.distanceToSquared(BS)<0.01)return e.identity();let[t,n]=$a(this.faceFront);return Wn.set(0,0.5*Math.PI+t,n,"YZX"),e.setFromEuler(Wn)}};ja.type="bone";var Xu=class{constructor(e,t,n,i,s){this.expressions=e,this.rangeMapHorizontalInner=t,this.rangeMapHorizontalOuter=n,this.rangeMapVerticalDown=i,this.rangeMapVerticalUp=s}applyYawPitch(e,t){if(t<0)this.expressions.setValue("lookDown",0),this.expressions.setValue("lookUp",this.rangeMapVerticalUp.map(-t));else this.expressions.setValue("lookUp",0),this.expressions.setValue("lookDown",this.rangeMapVerticalDown.map(t));if(e<0)this.expressions.setValue("lookLeft",0),this.expressions.setValue("lookRight",this.rangeMapHorizontalOuter.map(-e));else this.expressions.setValue("lookRight",0),this.expressions.setValue("lookLeft",this.rangeMapHorizontalOuter.map(e))}lookAt(e){console.warn("VRMLookAtBoneApplier: lookAt() is deprecated. use apply() instead.");let t=Ve.RAD2DEG*e.y,n=Ve.RAD2DEG*e.x;this.applyYawPitch(t,n)}};Xu.type="expression";var dm=class{constructor(e,t){this.inputMaxValue=e,this.outputScale=t}map(e){return this.outputScale*Lm(e/this.inputMaxValue)}},kS=new Set(["1.0","1.0-beta"]),qa=0.01,HS=class{get name(){return"VRMLookAtLoaderPlugin"}constructor(e,t){this.parser=e,this.helperRoot=t==null?void 0:t.helperRoot}afterRoot(e){return St(this,null,function*(){let t=e.userData.vrmHumanoid;if(t===null)return;else if(t===void 0)throw Error("VRMLookAtLoaderPlugin: vrmHumanoid is undefined. VRMHumanoidLoaderPlugin have to be used first");let n=e.userData.vrmExpressionManager;if(n===null)return;else if(n===void 0)throw Error("VRMLookAtLoaderPlugin: vrmExpressionManager is undefined. VRMExpressionLoaderPlugin have to be used first");e.userData.vrmLookAt=yield this._import(e,t,n)})}_import(e,t,n){return St(this,null,function*(){if(t==null||n==null)return null;let i=yield this._v1Import(e,t,n);if(i)return i;let s=yield this._v0Import(e,t,n);if(s)return s;return null})}_v1Import(e,t,n){return St(this,null,function*(){var i,s,r;let o=this.parser.json;if(((i=o.extensionsUsed)==null?void 0:i.indexOf("VRMC_vrm"))===-1)return null;let l=(s=o.extensions)==null?void 0:s.VRMC_vrm;if(!l)return null;let c=l.specVersion;if(!kS.has(c))return console.warn(`VRMLookAtLoaderPlugin: Unknown VRMC_vrm specVersion "${c}"`),null;let u=l.lookAt;if(!u)return null;let h=u.type==="expression"?1:10,d=this._v1ImportRangeMap(u.rangeMapHorizontalInner,h),f=this._v1ImportRangeMap(u.rangeMapHorizontalOuter,h),p=this._v1ImportRangeMap(u.rangeMapVerticalDown,h),_=this._v1ImportRangeMap(u.rangeMapVerticalUp,h),m;if(u.type==="expression")m=new Xu(n,d,f,p,_);else m=new ja(t,d,f,p,_);let g=this._importLookAt(t,m);return g.offsetFromHeadBone.fromArray((r=u.offsetFromHeadBone)!=null?r:[0,0.06,0]),g})}_v1ImportRangeMap(e,t){var n,i;let s=(n=e==null?void 0:e.inputMaxValue)!=null?n:90,r=(i=e==null?void 0:e.outputScale)!=null?i:t;if(s<qa)console.warn("VRMLookAtLoaderPlugin: inputMaxValue of a range map is too small. Consider reviewing the range map!"),s=qa;return new dm(s,r)}_v0Import(e,t,n){return St(this,null,function*(){var i,s,r,o;let l=(i=this.parser.json.extensions)==null?void 0:i.VRM;if(!l)return null;let c=l.firstPerson;if(!c)return null;let u=c.lookAtTypeName==="BlendShape"?1:10,h=this._v0ImportDegreeMap(c.lookAtHorizontalInner,u),d=this._v0ImportDegreeMap(c.lookAtHorizontalOuter,u),f=this._v0ImportDegreeMap(c.lookAtVerticalDown,u),p=this._v0ImportDegreeMap(c.lookAtVerticalUp,u),_;if(c.lookAtTypeName==="BlendShape")_=new Xu(n,h,d,f,p);else _=new ja(t,h,d,f,p);let m=this._importLookAt(t,_);if(c.firstPersonBoneOffset)m.offsetFromHeadBone.set((s=c.firstPersonBoneOffset.x)!=null?s:0,(r=c.firstPersonBoneOffset.y)!=null?r:0.06,-((o=c.firstPersonBoneOffset.z)!=null?o:0));else m.offsetFromHeadBone.set(0,0.06,0);if(m.faceFront.set(0,0,-1),_ instanceof ja)_.faceFront.set(0,0,-1);return m})}_v0ImportDegreeMap(e,t){var n,i;let s=e==null?void 0:e.curve;if(JSON.stringify(s)!=="[0,0,0,1,1,1,1,0]")console.warn("Curves of LookAtDegreeMap defined in VRM 0.0 are not supported");let r=(n=e==null?void 0:e.xRange)!=null?n:90,o=(i=e==null?void 0:e.yRange)!=null?i:t;if(r<qa)console.warn("VRMLookAtLoaderPlugin: xRange of a degree map is too small. Consider reviewing the degree map!"),r=qa;return new dm(r,o)}_importLookAt(e,t){let n=new FS(e,t);if(this.helperRoot){let i=new CS(n);this.helperRoot.add(i),i.renderOrder=this.helperRoot.renderOrder}return n}};function zS(e,t){if(typeof e!=="string"||e==="")return"";if(/^https?:\/\//i.test(t)&&/^\//.test(e))t=t.replace(/(^https?:\/\/[^/]+).*/i,"$1");if(/^(https?:)?\/\//i.test(e))return e;if(/^data:.*,.*$/i.test(e))return e;if(/^blob:.*$/i.test(e))return e;return t+e}var VS=new Set(["1.0","1.0-beta"]),GS=class{get name(){return"VRMMetaLoaderPlugin"}constructor(e,t){var n,i,s;this.parser=e,this.needThumbnailImage=(n=t==null?void 0:t.needThumbnailImage)!=null?n:!1,this.acceptLicenseUrls=(i=t==null?void 0:t.acceptLicenseUrls)!=null?i:["https://vrm.dev/licenses/1.0/"],this.acceptV0Meta=(s=t==null?void 0:t.acceptV0Meta)!=null?s:!0}afterRoot(e){return St(this,null,function*(){e.userData.vrmMeta=yield this._import(e)})}_import(e){return St(this,null,function*(){let t=yield this._v1Import(e);if(t!=null)return t;let n=yield this._v0Import(e);if(n!=null)return n;return null})}_v1Import(e){return St(this,null,function*(){var t,n,i;let s=this.parser.json;if(((t=s.extensionsUsed)==null?void 0:t.indexOf("VRMC_vrm"))===-1)return null;let o=(n=s.extensions)==null?void 0:n.VRMC_vrm;if(o==null)return null;let a=o.specVersion;if(!VS.has(a))return console.warn(`VRMMetaLoaderPlugin: Unknown VRMC_vrm specVersion "${a}"`),null;let l=o.meta;if(!l)return null;let c=l.licenseUrl;if(!new Set(this.acceptLicenseUrls).has(c))throw Error(`VRMMetaLoaderPlugin: The license url "${c}" is not accepted`);let h=void 0;if(this.needThumbnailImage&&l.thumbnailImage!=null)h=(i=yield this._extractGLTFImage(l.thumbnailImage))!=null?i:void 0;return{metaVersion:"1",name:l.name,version:l.version,authors:l.authors,copyrightInformation:l.copyrightInformation,contactInformation:l.contactInformation,references:l.references,thirdPartyLicenses:l.thirdPartyLicenses,thumbnailImage:h,licenseUrl:l.licenseUrl,avatarPermission:l.avatarPermission,allowExcessivelyViolentUsage:l.allowExcessivelyViolentUsage,allowExcessivelySexualUsage:l.allowExcessivelySexualUsage,commercialUsage:l.commercialUsage,allowPoliticalOrReligiousUsage:l.allowPoliticalOrReligiousUsage,allowAntisocialOrHateUsage:l.allowAntisocialOrHateUsage,creditNotation:l.creditNotation,allowRedistribution:l.allowRedistribution,modification:l.modification,otherLicenseUrl:l.otherLicenseUrl}})}_v0Import(e){return St(this,null,function*(){var t;let i=(t=this.parser.json.extensions)==null?void 0:t.VRM;if(!i)return null;let s=i.meta;if(!s)return null;if(!this.acceptV0Meta)throw Error("VRMMetaLoaderPlugin: Attempted to load VRM0.0 meta but acceptV0Meta is false");let r;if(this.needThumbnailImage&&s.texture!=null&&s.texture!==-1)r=yield this.parser.getDependency("texture",s.texture);return{metaVersion:"0",allowedUserName:s.allowedUserName,author:s.author,commercialUssageName:s.commercialUssageName,contactInformation:s.contactInformation,licenseName:s.licenseName,otherLicenseUrl:s.otherLicenseUrl,otherPermissionUrl:s.otherPermissionUrl,reference:s.reference,sexualUssageName:s.sexualUssageName,texture:r!=null?r:void 0,title:s.title,version:s.version,violentUssageName:s.violentUssageName}})}_extractGLTFImage(e){return St(this,null,function*(){var t;let i=(t=this.parser.json.images)==null?void 0:t[e];if(i==null)return console.warn(`VRMMetaLoaderPlugin: Attempt to use images[${e}] of glTF as a thumbnail but the image doesn't exist`),null;let s=i.uri;if(i.bufferView!=null){let o=yield this.parser.getDependency("bufferView",i.bufferView),a=new Blob([o],{type:i.mimeType});s=URL.createObjectURL(a)}if(s==null)return console.warn(`VRMMetaLoaderPlugin: Attempt to use images[${e}] of glTF as a thumbnail but the image couldn't load properly`),null;return yield new ao().loadAsync(zS(s,this.parser.options.path)).catch((o)=>(console.error(o),console.warn("VRMMetaLoaderPlugin: Failed to load a thumbnail image"),null))})}},WS=class{constructor(e){this.scene=e.scene,this.meta=e.meta,this.humanoid=e.humanoid,this.expressionManager=e.expressionManager,this.firstPerson=e.firstPerson,this.lookAt=e.lookAt}update(e){if(this.humanoid.update(),this.lookAt)this.lookAt.update(e);if(this.expressionManager)this.expressionManager.update()}};var XS=class extends WS{constructor(e){super(e);this.materials=e.materials,this.springBoneManager=e.springBoneManager,this.nodeConstraintManager=e.nodeConstraintManager}update(e){if(super.update(e),this.nodeConstraintManager)this.nodeConstraintManager.update();if(this.springBoneManager)this.springBoneManager.update(e);if(this.materials)this.materials.forEach((t)=>{if(t.update)t.update(e)})}},{defineProperty:qS,getOwnPropertySymbols:fm}=Object,YS=Object.prototype.hasOwnProperty,ZS=Object.prototype.propertyIsEnumerable,pm=(e,t,n)=>(t in e)?qS(e,t,{enumerable:!0,configurable:!0,writable:!0,value:n}):e[t]=n,mm=(e,t)=>{for(var n in t||(t={}))if(YS.call(t,n))pm(e,n,t[n]);if(fm){for(var n of fm(t))if(ZS.call(t,n))pm(e,n,t[n])}return e},Bs=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())}),$S={"":3000,srgb:3001};function jS(e,t){if(parseInt(Kn,10)>=152)e.colorSpace=t;else e.encoding=$S[t]}var KS=class{get pending(){return Promise.all(this._pendings)}constructor(e,t){this._parser=e,this._materialParams=t,this._pendings=[]}assignPrimitive(e,t){if(t!=null)this._materialParams[e]=t}assignColor(e,t,n){if(t!=null){let i=new Se().fromArray(t);if(n)i.convertSRGBToLinear();this._materialParams[e]=i}}assignTexture(e,t,n){return Bs(this,null,function*(){let i=(()=>Bs(this,null,function*(){if(t!=null){let s=yield this._parser.assignTexture(this._materialParams,e,t);if(s==null){console.warn("GLTFMToonMaterialParamsAssignHelper: Failed to load texture. The rendering result may be wrong");return}if(n)jS(s,"srgb")}}))();return this._pendings.push(i),i})}assignTextureByIndex(e,t,n){return Bs(this,null,function*(){return this.assignTexture(e,t!=null?{index:t}:void 0,n)})}},JS=`// #define PHONG

varying vec3 vViewPosition;

#ifndef FLAT_SHADED
  varying vec3 vNormal;
#endif

#include <common>

// #include <uv_pars_vertex>
#ifdef MTOON_USE_UV
  varying vec2 vUv;

  // COMPAT: pre-r151 uses a common uvTransform
  #if THREE_VRM_THREE_REVISION < 151
    uniform mat3 uvTransform;
  #endif
#endif

// #include <uv2_pars_vertex>
// COMAPT: pre-r151 uses uv2 for lightMap and aoMap
#if THREE_VRM_THREE_REVISION < 151
  #if defined( USE_LIGHTMAP ) || defined( USE_AOMAP )
    attribute vec2 uv2;
    varying vec2 vUv2;
    uniform mat3 uv2Transform;
  #endif
#endif

// #include <displacementmap_pars_vertex>
// #include <envmap_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>

#ifdef USE_OUTLINEWIDTHMULTIPLYTEXTURE
  uniform sampler2D outlineWidthMultiplyTexture;
  uniform mat3 outlineWidthMultiplyTextureUvTransform;
#endif

uniform float outlineWidthFactor;

void main() {

  // #include <uv_vertex>
  #ifdef MTOON_USE_UV
    // COMPAT: pre-r151 uses a common uvTransform
    #if THREE_VRM_THREE_REVISION >= 151
      vUv = uv;
    #else
      vUv = ( uvTransform * vec3( uv, 1 ) ).xy;
    #endif
  #endif

  // #include <uv2_vertex>
  // COMAPT: pre-r151 uses uv2 for lightMap and aoMap
  #if THREE_VRM_THREE_REVISION < 151
    #if defined( USE_LIGHTMAP ) || defined( USE_AOMAP )
      vUv2 = ( uv2Transform * vec3( uv2, 1 ) ).xy;
    #endif
  #endif

  #include <color_vertex>

  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>

  // we need this to compute the outline properly
  objectNormal = normalize( objectNormal );

  #include <defaultnormal_vertex>

  #ifndef FLAT_SHADED // Normal computed with derivatives when FLAT_SHADED
    vNormal = normalize( transformedNormal );
  #endif

  #include <begin_vertex>

  #include <morphtarget_vertex>
  #include <skinning_vertex>
  // #include <displacementmap_vertex>
  #include <project_vertex>
  #include <logdepthbuf_vertex>
  #include <clipping_planes_vertex>

  vViewPosition = - mvPosition.xyz;

  #ifdef OUTLINE
    float worldNormalLength = length( transformedNormal );
    vec3 outlineOffset = outlineWidthFactor * worldNormalLength * objectNormal;

    #ifdef USE_OUTLINEWIDTHMULTIPLYTEXTURE
      vec2 outlineWidthMultiplyTextureUv = ( outlineWidthMultiplyTextureUvTransform * vec3( vUv, 1 ) ).xy;
      float outlineTex = texture2D( outlineWidthMultiplyTexture, outlineWidthMultiplyTextureUv ).g;
      outlineOffset *= outlineTex;
    #endif

    #ifdef OUTLINE_WIDTH_SCREEN
      outlineOffset *= vViewPosition.z / projectionMatrix[ 1 ].y;
    #endif

    gl_Position = projectionMatrix * modelViewMatrix * vec4( outlineOffset + transformed, 1.0 );

    gl_Position.z += 1E-6 * gl_Position.w; // anti-artifact magic
  #endif

  #include <worldpos_vertex>
  // #include <envmap_vertex>
  #include <shadowmap_vertex>
  #include <fog_vertex>

}`,QS=`// #define PHONG

uniform vec3 litFactor;

uniform float opacity;

uniform vec3 shadeColorFactor;
#ifdef USE_SHADEMULTIPLYTEXTURE
  uniform sampler2D shadeMultiplyTexture;
  uniform mat3 shadeMultiplyTextureUvTransform;
#endif

uniform float shadingShiftFactor;
uniform float shadingToonyFactor;

#ifdef USE_SHADINGSHIFTTEXTURE
  uniform sampler2D shadingShiftTexture;
  uniform mat3 shadingShiftTextureUvTransform;
  uniform float shadingShiftTextureScale;
#endif

uniform float giEqualizationFactor;

uniform vec3 parametricRimColorFactor;
#ifdef USE_RIMMULTIPLYTEXTURE
  uniform sampler2D rimMultiplyTexture;
  uniform mat3 rimMultiplyTextureUvTransform;
#endif
uniform float rimLightingMixFactor;
uniform float parametricRimFresnelPowerFactor;
uniform float parametricRimLiftFactor;

#ifdef USE_MATCAPTEXTURE
  uniform vec3 matcapFactor;
  uniform sampler2D matcapTexture;
  uniform mat3 matcapTextureUvTransform;
#endif

uniform vec3 emissive;
uniform float emissiveIntensity;

uniform vec3 outlineColorFactor;
uniform float outlineLightingMixFactor;

#ifdef USE_UVANIMATIONMASKTEXTURE
  uniform sampler2D uvAnimationMaskTexture;
  uniform mat3 uvAnimationMaskTextureUvTransform;
#endif

uniform float uvAnimationScrollXOffset;
uniform float uvAnimationScrollYOffset;
uniform float uvAnimationRotationPhase;

#include <common>
#include <packing>
#include <dithering_pars_fragment>
#include <color_pars_fragment>

// #include <uv_pars_fragment>
#if ( defined( MTOON_USE_UV ) && !defined( MTOON_UVS_VERTEX_ONLY ) )
  varying vec2 vUv;
#endif

// #include <uv2_pars_fragment>
// COMAPT: pre-r151 uses uv2 for lightMap and aoMap
#if THREE_VRM_THREE_REVISION < 151
  #if defined( USE_LIGHTMAP ) || defined( USE_AOMAP )
    varying vec2 vUv2;
  #endif
#endif

#include <map_pars_fragment>

#ifdef USE_MAP
  uniform mat3 mapUvTransform;
#endif

// #include <alphamap_pars_fragment>

#include <alphatest_pars_fragment>

#include <aomap_pars_fragment>
// #include <lightmap_pars_fragment>
#include <emissivemap_pars_fragment>

#ifdef USE_EMISSIVEMAP
  uniform mat3 emissiveMapUvTransform;
#endif

// #include <envmap_common_pars_fragment>
// #include <envmap_pars_fragment>
// #include <cube_uv_reflection_fragment>
#include <fog_pars_fragment>

// #include <bsdfs>
// COMPAT: pre-r151 doesn't have BRDF_Lambert in <common>
#if THREE_VRM_THREE_REVISION < 151
  vec3 BRDF_Lambert( const in vec3 diffuseColor ) {
    return RECIPROCAL_PI * diffuseColor;
  }
#endif

#include <lights_pars_begin>

#include <normal_pars_fragment>

// #include <lights_phong_pars_fragment>
varying vec3 vViewPosition;

struct MToonMaterial {
  vec3 diffuseColor;
  vec3 shadeColor;
  float shadingShift;
};

float linearstep( float a, float b, float t ) {
  return clamp( ( t - a ) / ( b - a ), 0.0, 1.0 );
}

/**
 * Convert NdotL into toon shading factor using shadingShift and shadingToony
 */
float getShading(
  const in float dotNL,
  const in float shadow,
  const in float shadingShift
) {
  float shading = dotNL;
  shading = shading + shadingShift;
  shading = linearstep( -1.0 + shadingToonyFactor, 1.0 - shadingToonyFactor, shading );
  shading *= shadow;
  return shading;
}

/**
 * Mix diffuseColor and shadeColor using shading factor and light color
 */
vec3 getDiffuse(
  const in MToonMaterial material,
  const in float shading,
  in vec3 lightColor
) {
  #ifdef DEBUG_LITSHADERATE
    return vec3( BRDF_Lambert( shading * lightColor ) );
  #endif

  vec3 col = lightColor * BRDF_Lambert( mix( material.shadeColor, material.diffuseColor, shading ) );

  // The "comment out if you want to PBR absolutely" line
  #ifdef V0_COMPAT_SHADE
    col = min( col, material.diffuseColor );
  #endif

  return col;
}

// COMPAT: pre-r156 uses a struct GeometricContext
#if THREE_VRM_THREE_REVISION >= 157
  void RE_Direct_MToon( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in MToonMaterial material, const in float shadow, inout ReflectedLight reflectedLight ) {
    float dotNL = clamp( dot( geometryNormal, directLight.direction ), -1.0, 1.0 );
    vec3 irradiance = directLight.color;

    // directSpecular will be used for rim lighting, not an actual specular
    reflectedLight.directSpecular += irradiance;

    irradiance *= dotNL;

    float shading = getShading( dotNL, shadow, material.shadingShift );

    // toon shaded diffuse
    reflectedLight.directDiffuse += getDiffuse( material, shading, directLight.color );
  }

  void RE_IndirectDiffuse_MToon( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in MToonMaterial material, inout ReflectedLight reflectedLight ) {
    // indirect diffuse will use diffuseColor, no shadeColor involved
    reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );

    // directSpecular will be used for rim lighting, not an actual specular
    reflectedLight.directSpecular += irradiance;
  }
#else
  void RE_Direct_MToon( const in IncidentLight directLight, const in GeometricContext geometry, const in MToonMaterial material, const in float shadow, inout ReflectedLight reflectedLight ) {
    float dotNL = clamp( dot( geometry.normal, directLight.direction ), -1.0, 1.0 );
    vec3 irradiance = directLight.color;

    // directSpecular will be used for rim lighting, not an actual specular
    reflectedLight.directSpecular += irradiance;

    irradiance *= dotNL;

    float shading = getShading( dotNL, shadow, material.shadingShift );

    // toon shaded diffuse
    reflectedLight.directDiffuse += getDiffuse( material, shading, directLight.color );
  }

  void RE_IndirectDiffuse_MToon( const in vec3 irradiance, const in GeometricContext geometry, const in MToonMaterial material, inout ReflectedLight reflectedLight ) {
    // indirect diffuse will use diffuseColor, no shadeColor involved
    reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );

    // directSpecular will be used for rim lighting, not an actual specular
    reflectedLight.directSpecular += irradiance;
  }
#endif

#define RE_Direct RE_Direct_MToon
#define RE_IndirectDiffuse RE_IndirectDiffuse_MToon
#define Material_LightProbeLOD( material ) (0)

#include <shadowmap_pars_fragment>
// #include <bumpmap_pars_fragment>

// #include <normalmap_pars_fragment>
#ifdef USE_NORMALMAP

  uniform sampler2D normalMap;
  uniform mat3 normalMapUvTransform;
  uniform vec2 normalScale;

#endif

// COMPAT: pre-r151
// USE_NORMALMAP_OBJECTSPACE used to be OBJECTSPACE_NORMALMAP in pre-r151
#if defined( USE_NORMALMAP_OBJECTSPACE ) || defined( OBJECTSPACE_NORMALMAP )

  uniform mat3 normalMatrix;

#endif

// COMPAT: pre-r151
// USE_NORMALMAP_TANGENTSPACE used to be TANGENTSPACE_NORMALMAP in pre-r151
#if ! defined ( USE_TANGENT ) && ( defined ( USE_NORMALMAP_TANGENTSPACE ) || defined ( TANGENTSPACE_NORMALMAP ) )

  // Per-Pixel Tangent Space Normal Mapping
  // http://hacksoflife.blogspot.ch/2009/11/per-pixel-tangent-space-normal-mapping.html

  // three-vrm specific change: it requires \`uv\` as an input in order to support uv scrolls

  // Temporary compat against shader change @ Three.js r126, r151
  #if THREE_VRM_THREE_REVISION >= 151

    mat3 getTangentFrame( vec3 eye_pos, vec3 surf_norm, vec2 uv ) {

      vec3 q0 = dFdx( eye_pos.xyz );
      vec3 q1 = dFdy( eye_pos.xyz );
      vec2 st0 = dFdx( uv.st );
      vec2 st1 = dFdy( uv.st );

      vec3 N = surf_norm;

      vec3 q1perp = cross( q1, N );
      vec3 q0perp = cross( N, q0 );

      vec3 T = q1perp * st0.x + q0perp * st1.x;
      vec3 B = q1perp * st0.y + q0perp * st1.y;

      float det = max( dot( T, T ), dot( B, B ) );
      float scale = ( det == 0.0 ) ? 0.0 : inversesqrt( det );

      return mat3( T * scale, B * scale, N );

    }

  #else

    vec3 perturbNormal2Arb( vec2 uv, vec3 eye_pos, vec3 surf_norm, vec3 mapN, float faceDirection ) {

      vec3 q0 = vec3( dFdx( eye_pos.x ), dFdx( eye_pos.y ), dFdx( eye_pos.z ) );
      vec3 q1 = vec3( dFdy( eye_pos.x ), dFdy( eye_pos.y ), dFdy( eye_pos.z ) );
      vec2 st0 = dFdx( uv.st );
      vec2 st1 = dFdy( uv.st );

      vec3 N = normalize( surf_norm );

      vec3 q1perp = cross( q1, N );
      vec3 q0perp = cross( N, q0 );

      vec3 T = q1perp * st0.x + q0perp * st1.x;
      vec3 B = q1perp * st0.y + q0perp * st1.y;

      // three-vrm specific change: Workaround for the issue that happens when delta of uv = 0.0
      // TODO: Is this still required? Or shall I make a PR about it?
      if ( length( T ) == 0.0 || length( B ) == 0.0 ) {
        return surf_norm;
      }

      float det = max( dot( T, T ), dot( B, B ) );
      float scale = ( det == 0.0 ) ? 0.0 : faceDirection * inversesqrt( det );

      return normalize( T * ( mapN.x * scale ) + B * ( mapN.y * scale ) + N * mapN.z );

    }

  #endif

#endif

// #include <specularmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>

// == post correction ==========================================================
void postCorrection() {
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
  #include <premultiplied_alpha_fragment>
  #include <dithering_fragment>
}

// == main procedure ===========================================================
void main() {
  #include <clipping_planes_fragment>

  vec2 uv = vec2(0.5, 0.5);

  #if ( defined( MTOON_USE_UV ) && !defined( MTOON_UVS_VERTEX_ONLY ) )
    uv = vUv;

    float uvAnimMask = 1.0;
    #ifdef USE_UVANIMATIONMASKTEXTURE
      vec2 uvAnimationMaskTextureUv = ( uvAnimationMaskTextureUvTransform * vec3( uv, 1 ) ).xy;
      uvAnimMask = texture2D( uvAnimationMaskTexture, uvAnimationMaskTextureUv ).b;
    #endif

    float uvRotCos = cos( uvAnimationRotationPhase * uvAnimMask );
    float uvRotSin = sin( uvAnimationRotationPhase * uvAnimMask );
    uv = mat2( uvRotCos, -uvRotSin, uvRotSin, uvRotCos ) * ( uv - 0.5 ) + 0.5;
    uv = uv + vec2( uvAnimationScrollXOffset, uvAnimationScrollYOffset ) * uvAnimMask;
  #endif

  #ifdef DEBUG_UV
    gl_FragColor = vec4( 0.0, 0.0, 0.0, 1.0 );
    #if ( defined( MTOON_USE_UV ) && !defined( MTOON_UVS_VERTEX_ONLY ) )
      gl_FragColor = vec4( uv, 0.0, 1.0 );
    #endif
    return;
  #endif

  vec4 diffuseColor = vec4( litFactor, opacity );
  ReflectedLight reflectedLight = ReflectedLight( vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ), vec3( 0.0 ) );
  vec3 totalEmissiveRadiance = emissive * emissiveIntensity;

  #include <logdepthbuf_fragment>

  // #include <map_fragment>
  #ifdef USE_MAP
    vec2 mapUv = ( mapUvTransform * vec3( uv, 1 ) ).xy;
    vec4 sampledDiffuseColor = texture2D( map, mapUv );
    #ifdef DECODE_VIDEO_TEXTURE
      sampledDiffuseColor = vec4( mix( pow( sampledDiffuseColor.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), sampledDiffuseColor.rgb * 0.0773993808, vec3( lessThanEqual( sampledDiffuseColor.rgb, vec3( 0.04045 ) ) ) ), sampledDiffuseColor.w );
    #endif
    diffuseColor *= sampledDiffuseColor;
  #endif

  // #include <color_fragment>
  #if ( defined( USE_COLOR ) && !defined( IGNORE_VERTEX_COLOR ) )
    diffuseColor.rgb *= vColor;
  #endif

  // #include <alphamap_fragment>

  #include <alphatest_fragment>

  // #include <specularmap_fragment>

  // #include <normal_fragment_begin>
  float faceDirection = gl_FrontFacing ? 1.0 : -1.0;

  #ifdef FLAT_SHADED

    vec3 fdx = dFdx( vViewPosition );
    vec3 fdy = dFdy( vViewPosition );
    vec3 normal = normalize( cross( fdx, fdy ) );

  #else

    vec3 normal = normalize( vNormal );

    #ifdef DOUBLE_SIDED

      normal *= faceDirection;

    #endif

  #endif

  #ifdef USE_NORMALMAP

    vec2 normalMapUv = ( normalMapUvTransform * vec3( uv, 1 ) ).xy;

  #endif

  #ifdef USE_NORMALMAP_TANGENTSPACE

    #ifdef USE_TANGENT

      mat3 tbn = mat3( normalize( vTangent ), normalize( vBitangent ), normal );

    #else

      mat3 tbn = getTangentFrame( - vViewPosition, normal, normalMapUv );

    #endif

    #if defined( DOUBLE_SIDED ) && ! defined( FLAT_SHADED )

      tbn[0] *= faceDirection;
      tbn[1] *= faceDirection;

    #endif

  #endif

  #ifdef USE_CLEARCOAT_NORMALMAP

    #ifdef USE_TANGENT

      mat3 tbn2 = mat3( normalize( vTangent ), normalize( vBitangent ), normal );

    #else

      mat3 tbn2 = getTangentFrame( - vViewPosition, normal, vClearcoatNormalMapUv );

    #endif

    #if defined( DOUBLE_SIDED ) && ! defined( FLAT_SHADED )

      tbn2[0] *= faceDirection;
      tbn2[1] *= faceDirection;

    #endif

  #endif

  // non perturbed normal for clearcoat among others

  vec3 nonPerturbedNormal = normal;

  #ifdef OUTLINE
    normal *= -1.0;
  #endif

  // #include <normal_fragment_maps>

  // COMPAT: pre-r151
  // USE_NORMALMAP_OBJECTSPACE used to be OBJECTSPACE_NORMALMAP in pre-r151
  #if defined( USE_NORMALMAP_OBJECTSPACE ) || defined( OBJECTSPACE_NORMALMAP )

    normal = texture2D( normalMap, normalMapUv ).xyz * 2.0 - 1.0; // overrides both flatShading and attribute normals

    #ifdef FLIP_SIDED

      normal = - normal;

    #endif

    #ifdef DOUBLE_SIDED

      normal = normal * faceDirection;

    #endif

    normal = normalize( normalMatrix * normal );

  // COMPAT: pre-r151
  // USE_NORMALMAP_TANGENTSPACE used to be TANGENTSPACE_NORMALMAP in pre-r151
  #elif defined( USE_NORMALMAP_TANGENTSPACE ) || defined( TANGENTSPACE_NORMALMAP )

    vec3 mapN = texture2D( normalMap, normalMapUv ).xyz * 2.0 - 1.0;
    mapN.xy *= normalScale;

    // COMPAT: pre-r151
    #if THREE_VRM_THREE_REVISION >= 151 || defined( USE_TANGENT )

      normal = normalize( tbn * mapN );

    #else

      normal = perturbNormal2Arb( uv, -vViewPosition, normal, mapN, faceDirection );

    #endif

  #endif

  // #include <emissivemap_fragment>
  #ifdef USE_EMISSIVEMAP
    vec2 emissiveMapUv = ( emissiveMapUvTransform * vec3( uv, 1 ) ).xy;
    totalEmissiveRadiance *= texture2D( emissiveMap, emissiveMapUv ).rgb;
  #endif

  #ifdef DEBUG_NORMAL
    gl_FragColor = vec4( 0.5 + 0.5 * normal, 1.0 );
    return;
  #endif

  // -- MToon: lighting --------------------------------------------------------
  // accumulation
  // #include <lights_phong_fragment>
  MToonMaterial material;

  material.diffuseColor = diffuseColor.rgb;

  material.shadeColor = shadeColorFactor;
  #ifdef USE_SHADEMULTIPLYTEXTURE
    vec2 shadeMultiplyTextureUv = ( shadeMultiplyTextureUvTransform * vec3( uv, 1 ) ).xy;
    material.shadeColor *= texture2D( shadeMultiplyTexture, shadeMultiplyTextureUv ).rgb;
  #endif

  #if ( defined( USE_COLOR ) && !defined( IGNORE_VERTEX_COLOR ) )
    material.shadeColor.rgb *= vColor;
  #endif

  material.shadingShift = shadingShiftFactor;
  #ifdef USE_SHADINGSHIFTTEXTURE
    vec2 shadingShiftTextureUv = ( shadingShiftTextureUvTransform * vec3( uv, 1 ) ).xy;
    material.shadingShift += texture2D( shadingShiftTexture, shadingShiftTextureUv ).r * shadingShiftTextureScale;
  #endif

  // #include <lights_fragment_begin>

  // MToon Specific changes:
  // Since we want to take shadows into account of shading instead of irradiance,
  // we had to modify the codes that multiplies the results of shadowmap into color of direct lights.

  // COMPAT: pre-r156 uses a struct GeometricContext
  #if THREE_VRM_THREE_REVISION >= 157
    vec3 geometryPosition = - vViewPosition;
    vec3 geometryNormal = normal;
    vec3 geometryViewDir = ( isOrthographic ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition );

    vec3 geometryClearcoatNormal;

    #ifdef USE_CLEARCOAT

      geometryClearcoatNormal = clearcoatNormal;

    #endif
  #else
    GeometricContext geometry;

    geometry.position = - vViewPosition;
    geometry.normal = normal;
    geometry.viewDir = ( isOrthographic ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition );

    #ifdef USE_CLEARCOAT

      geometry.clearcoatNormal = clearcoatNormal;

    #endif
  #endif

  IncidentLight directLight;

  // since these variables will be used in unrolled loop, we have to define in prior
  float shadow;

  #if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )

    PointLight pointLight;
    #if defined( USE_SHADOWMAP ) && NUM_POINT_LIGHT_SHADOWS > 0
    PointLightShadow pointLightShadow;
    #endif

    #pragma unroll_loop_start
    for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {

      pointLight = pointLights[ i ];

      // COMPAT: pre-r156 uses a struct GeometricContext
      #if THREE_VRM_THREE_REVISION >= 157
        getPointLightInfo( pointLight, geometryPosition, directLight );
      #else
        getPointLightInfo( pointLight, geometry, directLight );
      #endif

      shadow = 1.0;
      #if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_POINT_LIGHT_SHADOWS )
      pointLightShadow = pointLightShadows[ i ];
      // COMPAT: pre-r166
      // r166 introduced shadowIntensity
      #if THREE_VRM_THREE_REVISION >= 166
        shadow = all( bvec2( directLight.visible, receiveShadow ) ) ? getPointShadow( pointShadowMap[ i ], pointLightShadow.shadowMapSize, pointLightShadow.shadowIntensity, pointLightShadow.shadowBias, pointLightShadow.shadowRadius, vPointShadowCoord[ i ], pointLightShadow.shadowCameraNear, pointLightShadow.shadowCameraFar ) : 1.0;
      #else
        shadow = all( bvec2( directLight.visible, receiveShadow ) ) ? getPointShadow( pointShadowMap[ i ], pointLightShadow.shadowMapSize, pointLightShadow.shadowBias, pointLightShadow.shadowRadius, vPointShadowCoord[ i ], pointLightShadow.shadowCameraNear, pointLightShadow.shadowCameraFar ) : 1.0;
      #endif
      #endif

      // COMPAT: pre-r156 uses a struct GeometricContext
      #if THREE_VRM_THREE_REVISION >= 157
        RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, shadow, reflectedLight );
      #else
        RE_Direct( directLight, geometry, material, shadow, reflectedLight );
      #endif

    }
    #pragma unroll_loop_end

  #endif

  #if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )

    SpotLight spotLight;
    // COMPAT: pre-r144 uses NUM_SPOT_LIGHT_SHADOWS, r144+ uses NUM_SPOT_LIGHT_COORDS
    #if THREE_VRM_THREE_REVISION >= 144
      #if defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_COORDS > 0
      SpotLightShadow spotLightShadow;
      #endif
    #elif defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_SHADOWS > 0
    SpotLightShadow spotLightShadow;
    #endif

    #pragma unroll_loop_start
    for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {

      spotLight = spotLights[ i ];

      // COMPAT: pre-r156 uses a struct GeometricContext
      #if THREE_VRM_THREE_REVISION >= 157
        getSpotLightInfo( spotLight, geometryPosition, directLight );
      #else
        getSpotLightInfo( spotLight, geometry, directLight );
      #endif

      shadow = 1.0;
      // COMPAT: pre-r144 uses NUM_SPOT_LIGHT_SHADOWS and vSpotShadowCoord, r144+ uses NUM_SPOT_LIGHT_COORDS and vSpotLightCoord
      // COMPAT: pre-r166 does not have shadowIntensity, r166+ has shadowIntensity
      #if THREE_VRM_THREE_REVISION >= 166
        #if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_COORDS )
        spotLightShadow = spotLightShadows[ i ];
        shadow = all( bvec2( directLight.visible, receiveShadow ) ) ? getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowIntensity, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] ) : 1.0;
        #endif
      #elif THREE_VRM_THREE_REVISION >= 144
        #if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_COORDS )
        spotLightShadow = spotLightShadows[ i ];
        shadow = all( bvec2( directLight.visible, receiveShadow ) ) ? getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] ) : 1.0;
        #endif
      #elif defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
      spotLightShadow = spotLightShadows[ i ];
      shadow = all( bvec2( directLight.visible, receiveShadow ) ) ? getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotShadowCoord[ i ] ) : 1.0;
      #endif

      // COMPAT: pre-r156 uses a struct GeometricContext
      #if THREE_VRM_THREE_REVISION >= 157
        RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, shadow, reflectedLight );
      #else
        RE_Direct( directLight, geometry, material, shadow, reflectedLight );
      #endif

    }
    #pragma unroll_loop_end

  #endif

  #if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )

    DirectionalLight directionalLight;
    #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    DirectionalLightShadow directionalLightShadow;
    #endif

    #pragma unroll_loop_start
    for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {

      directionalLight = directionalLights[ i ];

      // COMPAT: pre-r156 uses a struct GeometricContext
      #if THREE_VRM_THREE_REVISION >= 157
        getDirectionalLightInfo( directionalLight, directLight );
      #else
        getDirectionalLightInfo( directionalLight, geometry, directLight );
      #endif

      shadow = 1.0;
      #if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
      directionalLightShadow = directionalLightShadows[ i ];
      // COMPAT: pre-r166
      // r166 introduced shadowIntensity
      #if THREE_VRM_THREE_REVISION >= 166
        shadow = all( bvec2( directLight.visible, receiveShadow ) ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
      #else
        shadow = all( bvec2( directLight.visible, receiveShadow ) ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
      #endif
      #endif

      // COMPAT: pre-r156 uses a struct GeometricContext
      #if THREE_VRM_THREE_REVISION >= 157
        RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, shadow, reflectedLight );
      #else
        RE_Direct( directLight, geometry, material, shadow, reflectedLight );
      #endif

    }
    #pragma unroll_loop_end

  #endif

  // #if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )

  //   RectAreaLight rectAreaLight;

  //   #pragma unroll_loop_start
  //   for ( int i = 0; i < NUM_RECT_AREA_LIGHTS; i ++ ) {

  //     rectAreaLight = rectAreaLights[ i ];
  //     RE_Direct_RectArea( rectAreaLight, geometry, material, reflectedLight );

  //   }
  //   #pragma unroll_loop_end

  // #endif

  #if defined( RE_IndirectDiffuse )

    vec3 iblIrradiance = vec3( 0.0 );

    vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );

    // COMPAT: pre-r156 uses a struct GeometricContext
    // COMPAT: pre-r156 doesn't have a define USE_LIGHT_PROBES
    #if THREE_VRM_THREE_REVISION >= 157
      #if defined( USE_LIGHT_PROBES )
        irradiance += getLightProbeIrradiance( lightProbe, geometryNormal );
      #endif
    #else
      irradiance += getLightProbeIrradiance( lightProbe, geometry.normal );
    #endif

    #if ( NUM_HEMI_LIGHTS > 0 )

      #pragma unroll_loop_start
      for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {

        // COMPAT: pre-r156 uses a struct GeometricContext
        #if THREE_VRM_THREE_REVISION >= 157
          irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );
        #else
          irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometry.normal );
        #endif

      }
      #pragma unroll_loop_end

    #endif

  #endif

  // #if defined( RE_IndirectSpecular )

  //   vec3 radiance = vec3( 0.0 );
  //   vec3 clearcoatRadiance = vec3( 0.0 );

  // #endif

  #include <lights_fragment_maps>
  #include <lights_fragment_end>

  // modulation
  #include <aomap_fragment>

  vec3 col = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;

  #ifdef DEBUG_LITSHADERATE
    gl_FragColor = vec4( col, diffuseColor.a );
    postCorrection();
    return;
  #endif

  // -- MToon: rim lighting -----------------------------------------
  vec3 viewDir = normalize( vViewPosition );

  #ifndef PHYSICALLY_CORRECT_LIGHTS
    reflectedLight.directSpecular /= PI;
  #endif
  vec3 rimMix = mix( vec3( 1.0 ), reflectedLight.directSpecular, rimLightingMixFactor );

  vec3 rim = parametricRimColorFactor * pow( saturate( 1.0 - dot( viewDir, normal ) + parametricRimLiftFactor ), parametricRimFresnelPowerFactor );

  #ifdef USE_MATCAPTEXTURE
    {
      vec3 x = normalize( vec3( viewDir.z, 0.0, -viewDir.x ) );
      vec3 y = cross( viewDir, x ); // guaranteed to be normalized
      vec2 sphereUv = 0.5 + 0.5 * vec2( dot( x, normal ), -dot( y, normal ) );
      sphereUv = ( matcapTextureUvTransform * vec3( sphereUv, 1 ) ).xy;
      vec3 matcap = texture2D( matcapTexture, sphereUv ).rgb;
      rim += matcapFactor * matcap;
    }
  #endif

  #ifdef USE_RIMMULTIPLYTEXTURE
    vec2 rimMultiplyTextureUv = ( rimMultiplyTextureUvTransform * vec3( uv, 1 ) ).xy;
    rim *= texture2D( rimMultiplyTexture, rimMultiplyTextureUv ).rgb;
  #endif

  col += rimMix * rim;

  // -- MToon: Emission --------------------------------------------------------
  col += totalEmissiveRadiance;

  // #include <envmap_fragment>

  // -- Almost done! -----------------------------------------------------------
  #if defined( OUTLINE )
    col = outlineColorFactor.rgb * mix( vec3( 1.0 ), col, outlineLightingMixFactor );
  #endif

  #ifdef OPAQUE
    diffuseColor.a = 1.0;
  #endif

  gl_FragColor = vec4( col, diffuseColor.a );
  postCorrection();
}
`,eE={None:"none",Normal:"normal",LitShadeRate:"litShadeRate",UV:"uv"},gm={None:"none",WorldCoordinates:"worldCoordinates",ScreenCoordinates:"screenCoordinates"},tE={3000:"",3001:"srgb"};function Pu(e){if(parseInt(Kn,10)>=152)return e.colorSpace;else return tE[e.encoding]}var nE=class extends ni{constructor(e={}){var t;super({vertexShader:JS,fragmentShader:QS});if(this.uvAnimationScrollXSpeedFactor=0,this.uvAnimationScrollYSpeedFactor=0,this.uvAnimationRotationSpeedFactor=0,this.fog=!0,this.normalMapType=Kr,this._ignoreVertexColor=!0,this._v0CompatShade=!1,this._debugMode=eE.None,this._outlineWidthMode=gm.None,this._isOutline=!1,e.transparentWithZWrite)e.depthWrite=!0;delete e.transparentWithZWrite,e.fog=!0,e.lights=!0,e.clipping=!0,this.uniforms=ba.merge([ve.common,ve.normalmap,ve.emissivemap,ve.fog,ve.lights,{litFactor:{value:new Se(1,1,1)},mapUvTransform:{value:new He},colorAlpha:{value:1},normalMapUvTransform:{value:new He},shadeColorFactor:{value:new Se(0,0,0)},shadeMultiplyTexture:{value:null},shadeMultiplyTextureUvTransform:{value:new He},shadingShiftFactor:{value:0},shadingShiftTexture:{value:null},shadingShiftTextureUvTransform:{value:new He},shadingShiftTextureScale:{value:1},shadingToonyFactor:{value:0.9},giEqualizationFactor:{value:0.9},matcapFactor:{value:new Se(1,1,1)},matcapTexture:{value:null},matcapTextureUvTransform:{value:new He},parametricRimColorFactor:{value:new Se(0,0,0)},rimMultiplyTexture:{value:null},rimMultiplyTextureUvTransform:{value:new He},rimLightingMixFactor:{value:1},parametricRimFresnelPowerFactor:{value:5},parametricRimLiftFactor:{value:0},emissive:{value:new Se(0,0,0)},emissiveIntensity:{value:1},emissiveMapUvTransform:{value:new He},outlineWidthMultiplyTexture:{value:null},outlineWidthMultiplyTextureUvTransform:{value:new He},outlineWidthFactor:{value:0},outlineColorFactor:{value:new Se(0,0,0)},outlineLightingMixFactor:{value:1},uvAnimationMaskTexture:{value:null},uvAnimationMaskTextureUvTransform:{value:new He},uvAnimationScrollXOffset:{value:0},uvAnimationScrollYOffset:{value:0},uvAnimationRotationPhase:{value:0}},(t=e.uniforms)!=null?t:{}]),this.setValues(e),this._uploadUniformsWorkaround(),this.customProgramCacheKey=()=>[...Object.entries(this._generateDefines()).map(([n,i])=>`${n}:${i}`),this.matcapTexture?`matcapTextureColorSpace:${Pu(this.matcapTexture)}`:"",this.shadeMultiplyTexture?`shadeMultiplyTextureColorSpace:${Pu(this.shadeMultiplyTexture)}`:"",this.rimMultiplyTexture?`rimMultiplyTextureColorSpace:${Pu(this.rimMultiplyTexture)}`:""].join(","),this.onBeforeCompile=(n)=>{let i=parseInt(Kn,10),s=Object.entries(mm(mm({},this._generateDefines()),this.defines)).filter(([r,o])=>!!o).map(([r,o])=>`#define ${r} ${o}`).join(`
`)+`
`;if(n.vertexShader=s+n.vertexShader,n.fragmentShader=s+n.fragmentShader,i<154)n.fragmentShader=n.fragmentShader.replace("#include <colorspace_fragment>","#include <encodings_fragment>")}}get color(){return this.uniforms.litFactor.value}set color(e){this.uniforms.litFactor.value=e}get map(){return this.uniforms.map.value}set map(e){this.uniforms.map.value=e}get normalMap(){return this.uniforms.normalMap.value}set normalMap(e){this.uniforms.normalMap.value=e}get normalScale(){return this.uniforms.normalScale.value}set normalScale(e){this.uniforms.normalScale.value=e}get emissive(){return this.uniforms.emissive.value}set emissive(e){this.uniforms.emissive.value=e}get emissiveIntensity(){return this.uniforms.emissiveIntensity.value}set emissiveIntensity(e){this.uniforms.emissiveIntensity.value=e}get emissiveMap(){return this.uniforms.emissiveMap.value}set emissiveMap(e){this.uniforms.emissiveMap.value=e}get shadeColorFactor(){return this.uniforms.shadeColorFactor.value}set shadeColorFactor(e){this.uniforms.shadeColorFactor.value=e}get shadeMultiplyTexture(){return this.uniforms.shadeMultiplyTexture.value}set shadeMultiplyTexture(e){this.uniforms.shadeMultiplyTexture.value=e}get shadingShiftFactor(){return this.uniforms.shadingShiftFactor.value}set shadingShiftFactor(e){this.uniforms.shadingShiftFactor.value=e}get shadingShiftTexture(){return this.uniforms.shadingShiftTexture.value}set shadingShiftTexture(e){this.uniforms.shadingShiftTexture.value=e}get shadingShiftTextureScale(){return this.uniforms.shadingShiftTextureScale.value}set shadingShiftTextureScale(e){this.uniforms.shadingShiftTextureScale.value=e}get shadingToonyFactor(){return this.uniforms.shadingToonyFactor.value}set shadingToonyFactor(e){this.uniforms.shadingToonyFactor.value=e}get giEqualizationFactor(){return this.uniforms.giEqualizationFactor.value}set giEqualizationFactor(e){this.uniforms.giEqualizationFactor.value=e}get matcapFactor(){return this.uniforms.matcapFactor.value}set matcapFactor(e){this.uniforms.matcapFactor.value=e}get matcapTexture(){return this.uniforms.matcapTexture.value}set matcapTexture(e){this.uniforms.matcapTexture.value=e}get parametricRimColorFactor(){return this.uniforms.parametricRimColorFactor.value}set parametricRimColorFactor(e){this.uniforms.parametricRimColorFactor.value=e}get rimMultiplyTexture(){return this.uniforms.rimMultiplyTexture.value}set rimMultiplyTexture(e){this.uniforms.rimMultiplyTexture.value=e}get rimLightingMixFactor(){return this.uniforms.rimLightingMixFactor.value}set rimLightingMixFactor(e){this.uniforms.rimLightingMixFactor.value=e}get parametricRimFresnelPowerFactor(){return this.uniforms.parametricRimFresnelPowerFactor.value}set parametricRimFresnelPowerFactor(e){this.uniforms.parametricRimFresnelPowerFactor.value=e}get parametricRimLiftFactor(){return this.uniforms.parametricRimLiftFactor.value}set parametricRimLiftFactor(e){this.uniforms.parametricRimLiftFactor.value=e}get outlineWidthMultiplyTexture(){return this.uniforms.outlineWidthMultiplyTexture.value}set outlineWidthMultiplyTexture(e){this.uniforms.outlineWidthMultiplyTexture.value=e}get outlineWidthFactor(){return this.uniforms.outlineWidthFactor.value}set outlineWidthFactor(e){this.uniforms.outlineWidthFactor.value=e}get outlineColorFactor(){return this.uniforms.outlineColorFactor.value}set outlineColorFactor(e){this.uniforms.outlineColorFactor.value=e}get outlineLightingMixFactor(){return this.uniforms.outlineLightingMixFactor.value}set outlineLightingMixFactor(e){this.uniforms.outlineLightingMixFactor.value=e}get uvAnimationMaskTexture(){return this.uniforms.uvAnimationMaskTexture.value}set uvAnimationMaskTexture(e){this.uniforms.uvAnimationMaskTexture.value=e}get uvAnimationScrollXOffset(){return this.uniforms.uvAnimationScrollXOffset.value}set uvAnimationScrollXOffset(e){this.uniforms.uvAnimationScrollXOffset.value=e}get uvAnimationScrollYOffset(){return this.uniforms.uvAnimationScrollYOffset.value}set uvAnimationScrollYOffset(e){this.uniforms.uvAnimationScrollYOffset.value=e}get uvAnimationRotationPhase(){return this.uniforms.uvAnimationRotationPhase.value}set uvAnimationRotationPhase(e){this.uniforms.uvAnimationRotationPhase.value=e}get ignoreVertexColor(){return this._ignoreVertexColor}set ignoreVertexColor(e){this._ignoreVertexColor=e,this.needsUpdate=!0}get v0CompatShade(){return this._v0CompatShade}set v0CompatShade(e){this._v0CompatShade=e,this.needsUpdate=!0}get debugMode(){return this._debugMode}set debugMode(e){this._debugMode=e,this.needsUpdate=!0}get outlineWidthMode(){return this._outlineWidthMode}set outlineWidthMode(e){this._outlineWidthMode=e,this.needsUpdate=!0}get isOutline(){return this._isOutline}set isOutline(e){this._isOutline=e,this.needsUpdate=!0}get isMToonMaterial(){return!0}update(e){this._uploadUniformsWorkaround(),this._updateUVAnimation(e)}copy(e){return super.copy(e),this.map=e.map,this.normalMap=e.normalMap,this.emissiveMap=e.emissiveMap,this.shadeMultiplyTexture=e.shadeMultiplyTexture,this.shadingShiftTexture=e.shadingShiftTexture,this.matcapTexture=e.matcapTexture,this.rimMultiplyTexture=e.rimMultiplyTexture,this.outlineWidthMultiplyTexture=e.outlineWidthMultiplyTexture,this.uvAnimationMaskTexture=e.uvAnimationMaskTexture,this.normalMapType=e.normalMapType,this.uvAnimationScrollXSpeedFactor=e.uvAnimationScrollXSpeedFactor,this.uvAnimationScrollYSpeedFactor=e.uvAnimationScrollYSpeedFactor,this.uvAnimationRotationSpeedFactor=e.uvAnimationRotationSpeedFactor,this.ignoreVertexColor=e.ignoreVertexColor,this.v0CompatShade=e.v0CompatShade,this.debugMode=e.debugMode,this.outlineWidthMode=e.outlineWidthMode,this.isOutline=e.isOutline,this.needsUpdate=!0,this}_updateUVAnimation(e){this.uniforms.uvAnimationScrollXOffset.value+=e*this.uvAnimationScrollXSpeedFactor,this.uniforms.uvAnimationScrollYOffset.value+=e*this.uvAnimationScrollYSpeedFactor,this.uniforms.uvAnimationRotationPhase.value+=e*this.uvAnimationRotationSpeedFactor,this.uniforms.alphaTest.value=this.alphaTest,this.uniformsNeedUpdate=!0}_uploadUniformsWorkaround(){this.uniforms.opacity.value=this.opacity,this._updateTextureMatrix(this.uniforms.map,this.uniforms.mapUvTransform),this._updateTextureMatrix(this.uniforms.normalMap,this.uniforms.normalMapUvTransform),this._updateTextureMatrix(this.uniforms.emissiveMap,this.uniforms.emissiveMapUvTransform),this._updateTextureMatrix(this.uniforms.shadeMultiplyTexture,this.uniforms.shadeMultiplyTextureUvTransform),this._updateTextureMatrix(this.uniforms.shadingShiftTexture,this.uniforms.shadingShiftTextureUvTransform),this._updateTextureMatrix(this.uniforms.matcapTexture,this.uniforms.matcapTextureUvTransform),this._updateTextureMatrix(this.uniforms.rimMultiplyTexture,this.uniforms.rimMultiplyTextureUvTransform),this._updateTextureMatrix(this.uniforms.outlineWidthMultiplyTexture,this.uniforms.outlineWidthMultiplyTextureUvTransform),this._updateTextureMatrix(this.uniforms.uvAnimationMaskTexture,this.uniforms.uvAnimationMaskTextureUvTransform),this.uniformsNeedUpdate=!0}_generateDefines(){let e=parseInt(Kn,10),t=this.outlineWidthMultiplyTexture!==null,n=this.map!==null||this.normalMap!==null||this.emissiveMap!==null||this.shadeMultiplyTexture!==null||this.shadingShiftTexture!==null||this.rimMultiplyTexture!==null||this.uvAnimationMaskTexture!==null;return{THREE_VRM_THREE_REVISION:e,OUTLINE:this._isOutline,MTOON_USE_UV:t||n,MTOON_UVS_VERTEX_ONLY:t&&!n,V0_COMPAT_SHADE:this._v0CompatShade,USE_SHADEMULTIPLYTEXTURE:this.shadeMultiplyTexture!==null,USE_SHADINGSHIFTTEXTURE:this.shadingShiftTexture!==null,USE_MATCAPTEXTURE:this.matcapTexture!==null,USE_RIMMULTIPLYTEXTURE:this.rimMultiplyTexture!==null,USE_OUTLINEWIDTHMULTIPLYTEXTURE:this._isOutline&&this.outlineWidthMultiplyTexture!==null,USE_UVANIMATIONMASKTEXTURE:this.uvAnimationMaskTexture!==null,IGNORE_VERTEX_COLOR:this._ignoreVertexColor===!0,DEBUG_NORMAL:this._debugMode==="normal",DEBUG_LITSHADERATE:this._debugMode==="litShadeRate",DEBUG_UV:this._debugMode==="uv",OUTLINE_WIDTH_SCREEN:this._isOutline&&this._outlineWidthMode===gm.ScreenCoordinates}}_updateTextureMatrix(e,t){if(e.value){if(e.value.matrixAutoUpdate)e.value.updateMatrix();t.value.copy(e.value.matrix)}}},iE=new Set(["1.0","1.0-beta"]),Bm=class e{get name(){return e.EXTENSION_NAME}constructor(t,n={}){var i,s,r,o;this.parser=t,this.materialType=(i=n.materialType)!=null?i:nE,this.renderOrderOffset=(s=n.renderOrderOffset)!=null?s:0,this.v0CompatShade=(r=n.v0CompatShade)!=null?r:!1,this.debugMode=(o=n.debugMode)!=null?o:"none",this._mToonMaterialSet=new Set}beforeRoot(){return Bs(this,null,function*(){this._removeUnlitExtensionIfMToonExists()})}afterRoot(t){return Bs(this,null,function*(){t.userData.vrmMToonMaterials=Array.from(this._mToonMaterialSet)})}getMaterialType(t){if(this._getMToonExtension(t))return this.materialType;return null}extendMaterialParams(t,n){let i=this._getMToonExtension(t);if(i)return this._extendMaterialParams(i,n);return null}loadMesh(t){return Bs(this,null,function*(){var n;let i=this.parser,r=(n=i.json.meshes)==null?void 0:n[t];if(r==null)throw Error(`MToonMaterialLoaderPlugin: Attempt to use meshes[${t}] of glTF but the mesh doesn't exist`);let o=r.primitives,a=yield i.loadMesh(t);if(o.length===1){let l=a,c=o[0].material;if(c!=null)this._setupPrimitive(l,c)}else{let l=a;for(let c=0;c<o.length;c++){let u=l.children[c],h=o[c].material;if(h!=null)this._setupPrimitive(u,h)}}return a})}_removeUnlitExtensionIfMToonExists(){let i=this.parser.json.materials;i==null||i.map((s,r)=>{var o;if(this._getMToonExtension(r)&&((o=s.extensions)==null?void 0:o.KHR_materials_unlit))delete s.extensions.KHR_materials_unlit})}_getMToonExtension(t){var n,i;let o=(n=this.parser.json.materials)==null?void 0:n[t];if(o==null){console.warn(`MToonMaterialLoaderPlugin: Attempt to use materials[${t}] of glTF but the material doesn't exist`);return}let a=(i=o.extensions)==null?void 0:i[e.EXTENSION_NAME];if(a==null)return;let l=a.specVersion;if(!iE.has(l)){console.warn(`MToonMaterialLoaderPlugin: Unknown ${e.EXTENSION_NAME} specVersion "${l}"`);return}return a}_extendMaterialParams(t,n){return Bs(this,null,function*(){var i;delete n.metalness,delete n.roughness;let s=new KS(this.parser,n);s.assignPrimitive("transparentWithZWrite",t.transparentWithZWrite),s.assignColor("shadeColorFactor",t.shadeColorFactor),s.assignTexture("shadeMultiplyTexture",t.shadeMultiplyTexture,!0),s.assignPrimitive("shadingShiftFactor",t.shadingShiftFactor),s.assignTexture("shadingShiftTexture",t.shadingShiftTexture,!0),s.assignPrimitive("shadingShiftTextureScale",(i=t.shadingShiftTexture)==null?void 0:i.scale),s.assignPrimitive("shadingToonyFactor",t.shadingToonyFactor),s.assignPrimitive("giEqualizationFactor",t.giEqualizationFactor),s.assignColor("matcapFactor",t.matcapFactor),s.assignTexture("matcapTexture",t.matcapTexture,!0),s.assignColor("parametricRimColorFactor",t.parametricRimColorFactor),s.assignTexture("rimMultiplyTexture",t.rimMultiplyTexture,!0),s.assignPrimitive("rimLightingMixFactor",t.rimLightingMixFactor),s.assignPrimitive("parametricRimFresnelPowerFactor",t.parametricRimFresnelPowerFactor),s.assignPrimitive("parametricRimLiftFactor",t.parametricRimLiftFactor),s.assignPrimitive("outlineWidthMode",t.outlineWidthMode),s.assignPrimitive("outlineWidthFactor",t.outlineWidthFactor),s.assignTexture("outlineWidthMultiplyTexture",t.outlineWidthMultiplyTexture,!1),s.assignColor("outlineColorFactor",t.outlineColorFactor),s.assignPrimitive("outlineLightingMixFactor",t.outlineLightingMixFactor),s.assignTexture("uvAnimationMaskTexture",t.uvAnimationMaskTexture,!1),s.assignPrimitive("uvAnimationScrollXSpeedFactor",t.uvAnimationScrollXSpeedFactor),s.assignPrimitive("uvAnimationScrollYSpeedFactor",t.uvAnimationScrollYSpeedFactor),s.assignPrimitive("uvAnimationRotationSpeedFactor",t.uvAnimationRotationSpeedFactor),s.assignPrimitive("v0CompatShade",this.v0CompatShade),s.assignPrimitive("debugMode",this.debugMode),yield s.pending})}_setupPrimitive(t,n){let i=this._getMToonExtension(n);if(i){let s=this._parseRenderOrder(i);t.renderOrder=s+this.renderOrderOffset,this._generateOutline(t),this._addToMaterialSet(t);return}}_shouldGenerateOutline(t){return typeof t.outlineWidthMode==="string"&&t.outlineWidthMode!=="none"&&typeof t.outlineWidthFactor==="number"&&t.outlineWidthFactor>0}_generateOutline(t){let n=t.material;if(!(n instanceof vn))return;if(!this._shouldGenerateOutline(n))return;t.material=[n];let i=n.clone();i.name+=" (Outline)",i.isOutline=!0,i.side=pn,t.material.push(i);let s=t.geometry,r=s.index?s.index.count:s.attributes.position.count/3;s.addGroup(0,r,0),s.addGroup(0,r,1)}_addToMaterialSet(t){let n=t.material,i=new Set;if(Array.isArray(n))n.forEach((s)=>i.add(s));else i.add(n);for(let s of i)this._mToonMaterialSet.add(s)}_parseRenderOrder(t){var n;return(t.transparentWithZWrite?0:19)+((n=t.renderQueueOffsetNumber)!=null?n:0)}};Bm.EXTENSION_NAME="VRMC_materials_mtoon";var sE=Bm,rE=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())}),km=class e{get name(){return e.EXTENSION_NAME}constructor(t){this.parser=t}extendMaterialParams(t,n){return rE(this,null,function*(){let i=this._getHDREmissiveMultiplierExtension(t);if(i==null)return;console.warn("VRMMaterialsHDREmissiveMultiplierLoaderPlugin: `VRMC_materials_hdr_emissiveMultiplier` is archived. Use `KHR_materials_emissive_strength` instead.");let s=i.emissiveMultiplier;n.emissiveIntensity=s})}_getHDREmissiveMultiplierExtension(t){var n,i;let o=(n=this.parser.json.materials)==null?void 0:n[t];if(o==null){console.warn(`VRMMaterialsHDREmissiveMultiplierLoaderPlugin: Attempt to use materials[${t}] of glTF but the material doesn't exist`);return}let a=(i=o.extensions)==null?void 0:i[e.EXTENSION_NAME];if(a==null)return;return a}};km.EXTENSION_NAME="VRMC_materials_hdr_emissiveMultiplier";var oE=km,{defineProperty:aE,defineProperties:lE,getOwnPropertyDescriptors:cE,getOwnPropertySymbols:_m}=Object,uE=Object.prototype.hasOwnProperty,hE=Object.prototype.propertyIsEnumerable,xm=(e,t,n)=>(t in e)?aE(e,t,{enumerable:!0,configurable:!0,writable:!0,value:n}):e[t]=n,gi=(e,t)=>{for(var n in t||(t={}))if(uE.call(t,n))xm(e,n,t[n]);if(_m){for(var n of _m(t))if(hE.call(t,n))xm(e,n,t[n])}return e},ym=(e,t)=>lE(e,cE(t)),dE=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())});function Tr(e){return Math.pow(e,2.2)}var fE=class{get name(){return"VRMMaterialsV0CompatPlugin"}constructor(e){var t;this.parser=e,this._renderQueueMapTransparent=new Map,this._renderQueueMapTransparentZWrite=new Map;let n=this.parser.json;if(n.extensionsUsed=(t=n.extensionsUsed)!=null?t:[],n.extensionsUsed.indexOf("KHR_texture_transform")===-1)n.extensionsUsed.push("KHR_texture_transform")}beforeRoot(){return dE(this,null,function*(){var e;let t=this.parser.json,n=(e=t.extensions)==null?void 0:e.VRM,i=n==null?void 0:n.materialProperties;if(!i)return;this._populateRenderQueueMap(i),i.forEach((s,r)=>{var o,a;let l=(o=t.materials)==null?void 0:o[r];if(l==null){console.warn(`VRMMaterialsV0CompatPlugin: Attempt to use materials[${r}] of glTF but the material doesn't exist`);return}if(s.shader==="VRM/MToon"){let c=this._parseV0MToonProperties(s,l);t.materials[r]=c}else if((a=s.shader)==null?void 0:a.startsWith("VRM/Unlit")){let c=this._parseV0UnlitProperties(s,l);t.materials[r]=c}else if(s.shader==="VRM_USE_GLTFSHADER");else console.warn(`VRMMaterialsV0CompatPlugin: Unknown shader: ${s.shader}`)})})}_parseV0MToonProperties(e,t){var n,i,s,r,o,a,l,c,u,h,d,f,p,_,m,g,M,b,y,v,S,x,E,R,U,P,B,J,I,ee,K,O,ae,X,G,ie,be,te,re,ue,Ce,Ne,Te,lt,Qe,Xe,ht,$e,_t,vt,Bt,Ht,At,kt,Vt;let zt=(i=(n=e.keywordMap)==null?void 0:n._ALPHABLEND_ON)!=null?i:!1,F=((s=e.floatProperties)==null?void 0:s._ZWrite)===1&&zt,Dt=this._v0ParseRenderQueue(e),it=(o=(r=e.keywordMap)==null?void 0:r._ALPHATEST_ON)!=null?o:!1,Tt=zt?"BLEND":it?"MASK":"OPAQUE",pe=it?(l=(a=e.floatProperties)==null?void 0:a._Cutoff)!=null?l:0.5:void 0,Fe=((u=(c=e.floatProperties)==null?void 0:c._CullMode)!=null?u:2)===0,Le=this._portTextureTransform(e),Mt=((d=(h=e.vectorProperties)==null?void 0:h._Color)!=null?d:[1,1,1,1]).map((yi,It)=>It===3?yi:Tr(yi)),C=(f=e.textureProperties)==null?void 0:f._MainTex,T=C!=null?{index:C,extensions:gi({},Le)}:void 0,L=(_=(p=e.floatProperties)==null?void 0:p._BumpScale)!=null?_:1,W=(m=e.textureProperties)==null?void 0:m._BumpMap,z=W!=null?{index:W,scale:L,extensions:gi({},Le)}:void 0,ne=((M=(g=e.vectorProperties)==null?void 0:g._EmissionColor)!=null?M:[0,0,0,1]).map(Tr),oe=(b=e.textureProperties)==null?void 0:b._EmissionMap,q=oe!=null?{index:oe,extensions:gi({},Le)}:void 0,Y=((v=(y=e.vectorProperties)==null?void 0:y._ShadeColor)!=null?v:[0.97,0.81,0.86,1]).map(Tr),se=(S=e.textureProperties)==null?void 0:S._ShadeTexture,N=se!=null?{index:se,extensions:gi({},Le)}:void 0,Q=(E=(x=e.floatProperties)==null?void 0:x._ShadeShift)!=null?E:0,j=(U=(R=e.floatProperties)==null?void 0:R._ShadeToony)!=null?U:0.9;j=Ve.lerp(j,1,0.5+0.5*Q),Q=-Q-(1-j);let le=(B=(P=e.floatProperties)==null?void 0:P._IndirectLightIntensity)!=null?B:0.1,ce=le?1-le:void 0,he=(J=e.textureProperties)==null?void 0:J._SphereAdd,Me=he!=null?[1,1,1]:void 0,we=he!=null?{index:he}:void 0,me=(ee=(I=e.floatProperties)==null?void 0:I._RimLightingMix)!=null?ee:0,de=(K=e.textureProperties)==null?void 0:K._RimTexture,Ge=de!=null?{index:de,extensions:gi({},Le)}:void 0,ge=((ae=(O=e.vectorProperties)==null?void 0:O._RimColor)!=null?ae:[0,0,0,1]).map(Tr),je=(G=(X=e.floatProperties)==null?void 0:X._RimFresnelPower)!=null?G:1,H=(be=(ie=e.floatProperties)==null?void 0:ie._RimLift)!=null?be:0,fe=["none","worldCoordinates","screenCoordinates"][(re=(te=e.floatProperties)==null?void 0:te._OutlineWidthMode)!=null?re:0],qe=(Ce=(ue=e.floatProperties)==null?void 0:ue._OutlineWidth)!=null?Ce:0;qe=0.01*qe;let ct=(Ne=e.textureProperties)==null?void 0:Ne._OutlineWidthTexture,Ot=ct!=null?{index:ct,extensions:gi({},Le)}:void 0,Ye=((lt=(Te=e.vectorProperties)==null?void 0:Te._OutlineColor)!=null?lt:[0,0,0]).map(Tr),Je=((Xe=(Qe=e.floatProperties)==null?void 0:Qe._OutlineColorMode)!=null?Xe:0)===1?($e=(ht=e.floatProperties)==null?void 0:ht._OutlineLightingMix)!=null?$e:1:0,gt=(_t=e.textureProperties)==null?void 0:_t._UvAnimMaskTexture,qt=gt!=null?{index:gt,extensions:gi({},Le)}:void 0,an=(Bt=(vt=e.floatProperties)==null?void 0:vt._UvAnimScrollX)!=null?Bt:0,ln=(At=(Ht=e.floatProperties)==null?void 0:Ht._UvAnimScrollY)!=null?At:0;if(ln!=null)ln=-ln;let Hi=(Vt=(kt=e.floatProperties)==null?void 0:kt._UvAnimRotation)!=null?Vt:0,_n={specVersion:"1.0",transparentWithZWrite:F,renderQueueOffsetNumber:Dt,shadeColorFactor:Y,shadeMultiplyTexture:N,shadingShiftFactor:Q,shadingToonyFactor:j,giEqualizationFactor:ce,matcapFactor:Me,matcapTexture:we,rimLightingMixFactor:me,rimMultiplyTexture:Ge,parametricRimColorFactor:ge,parametricRimFresnelPowerFactor:je,parametricRimLiftFactor:H,outlineWidthMode:fe,outlineWidthFactor:qe,outlineWidthMultiplyTexture:Ot,outlineColorFactor:Ye,outlineLightingMixFactor:Je,uvAnimationMaskTexture:qt,uvAnimationScrollXSpeedFactor:an,uvAnimationScrollYSpeedFactor:ln,uvAnimationRotationSpeedFactor:Hi};return ym(gi({},t),{pbrMetallicRoughness:{baseColorFactor:Mt,baseColorTexture:T},normalTexture:z,emissiveTexture:q,emissiveFactor:ne,alphaMode:Tt,alphaCutoff:pe,doubleSided:Fe,extensions:{VRMC_materials_mtoon:_n}})}_parseV0UnlitProperties(e,t){var n,i,s,r,o;let a=e.shader==="VRM/UnlitTransparentZWrite",l=e.shader==="VRM/UnlitTransparent"||a,c=this._v0ParseRenderQueue(e),u=e.shader==="VRM/UnlitCutout",h=l?"BLEND":u?"MASK":"OPAQUE",d=u?(i=(n=e.floatProperties)==null?void 0:n._Cutoff)!=null?i:0.5:void 0,f=this._portTextureTransform(e),p=((r=(s=e.vectorProperties)==null?void 0:s._Color)!=null?r:[1,1,1,1]).map(Tr),_=(o=e.textureProperties)==null?void 0:o._MainTex,m=_!=null?{index:_,extensions:gi({},f)}:void 0,g={specVersion:"1.0",transparentWithZWrite:a,renderQueueOffsetNumber:c,shadeColorFactor:p,shadeMultiplyTexture:m};return ym(gi({},t),{pbrMetallicRoughness:{baseColorFactor:p,baseColorTexture:m},alphaMode:h,alphaCutoff:d,extensions:{VRMC_materials_mtoon:g}})}_portTextureTransform(e){var t,n,i,s,r;let o=(t=e.vectorProperties)==null?void 0:t._MainTex;if(o==null)return{};let a=[(n=o==null?void 0:o[0])!=null?n:0,(i=o==null?void 0:o[1])!=null?i:0],l=[(s=o==null?void 0:o[2])!=null?s:1,(r=o==null?void 0:o[3])!=null?r:1];return a[1]=1-l[1]-a[1],{KHR_texture_transform:{offset:a,scale:l}}}_v0ParseRenderQueue(e){var t,n;let i=e.shader==="VRM/UnlitTransparentZWrite",s=((t=e.keywordMap)==null?void 0:t._ALPHABLEND_ON)!=null||e.shader==="VRM/UnlitTransparent"||i,r=((n=e.floatProperties)==null?void 0:n._ZWrite)===1||i,o=0;if(s){let a=e.renderQueue;if(a!=null)if(r)o=this._renderQueueMapTransparentZWrite.get(a);else o=this._renderQueueMapTransparent.get(a)}return o}_populateRenderQueueMap(e){let t=new Set,n=new Set;if(e.forEach((i)=>{var s,r;let o=i.shader==="VRM/UnlitTransparentZWrite",a=((s=i.keywordMap)==null?void 0:s._ALPHABLEND_ON)!=null||i.shader==="VRM/UnlitTransparent"||o,l=((r=i.floatProperties)==null?void 0:r._ZWrite)===1||o;if(a){let c=i.renderQueue;if(c!=null)if(l)n.add(c);else t.add(c)}}),t.size>10)console.warn(`VRMMaterialsV0CompatPlugin: This VRM uses ${t.size} render queues for Transparent materials while VRM 1.0 only supports up to 10 render queues. The model might not be rendered correctly.`);if(n.size>10)console.warn(`VRMMaterialsV0CompatPlugin: This VRM uses ${n.size} render queues for TransparentZWrite materials while VRM 1.0 only supports up to 10 render queues. The model might not be rendered correctly.`);Array.from(t).sort().forEach((i,s)=>{let r=Math.min(Math.max(s-t.size+1,-9),0);this._renderQueueMapTransparent.set(i,r)}),Array.from(n).sort().forEach((i,s)=>{let r=Math.min(Math.max(s,0),9);this._renderQueueMapTransparentZWrite.set(i,r)})}},vm=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())}),fs=new A,Iu=class extends wt{constructor(e){super();this._attrPosition=new Oe(new Float32Array([0,0,0,0,0,0]),3),this._attrPosition.setUsage(zc);let t=new Ke;t.setAttribute("position",this._attrPosition);let n=new mn({color:16711935,depthTest:!1,depthWrite:!1});this._line=new rs(t,n),this.add(this._line),this.constraint=e}updateMatrixWorld(e){if(fs.setFromMatrixPosition(this.constraint.destination.matrixWorld),this._attrPosition.setXYZ(0,fs.x,fs.y,fs.z),this.constraint.source)fs.setFromMatrixPosition(this.constraint.source.matrixWorld);this._attrPosition.setXYZ(1,fs.x,fs.y,fs.z),this._attrPosition.needsUpdate=!0,super.updateMatrixWorld(e)}};function Mm(e,t){return t.set(e.elements[12],e.elements[13],e.elements[14])}var pE=new A,mE=new A;function gE(e,t){return e.decompose(pE,t,mE),t}function Qa(e){if(e.invert)e.invert();else e.inverse();return e}var Zu=class{constructor(e,t){this.destination=e,this.source=t,this.weight=1}},_E=new A,xE=new A,yE=new A,vE=new ye,ME=new ye,SE=new ye,EE=class extends Zu{get aimAxis(){return this._aimAxis}set aimAxis(e){this._aimAxis=e,this._v3AimAxis.set(e==="PositiveX"?1:e==="NegativeX"?-1:0,e==="PositiveY"?1:e==="NegativeY"?-1:0,e==="PositiveZ"?1:e==="NegativeZ"?-1:0)}get dependencies(){let e=new Set([this.source]);if(this.destination.parent)e.add(this.destination.parent);return e}constructor(e,t){super(e,t);this._aimAxis="PositiveX",this._v3AimAxis=new A(1,0,0),this._dstRestQuat=new ye}setInitState(){this._dstRestQuat.copy(this.destination.quaternion)}update(){this.destination.updateWorldMatrix(!0,!1),this.source.updateWorldMatrix(!0,!1);let e=vE.identity(),t=ME.identity();if(this.destination.parent)gE(this.destination.parent.matrixWorld,e),Qa(t.copy(e));let n=_E.copy(this._v3AimAxis).applyQuaternion(this._dstRestQuat).applyQuaternion(e),i=Mm(this.source.matrixWorld,xE).sub(Mm(this.destination.matrixWorld,yE)).normalize(),s=SE.setFromUnitVectors(n,i).premultiply(t).multiply(e).multiply(this._dstRestQuat);this.destination.quaternion.copy(this._dstRestQuat).slerp(s,this.weight)}};function bE(e,t){let n=[e],i=e.parent;while(i!==null)n.unshift(i),i=i.parent;n.forEach((s)=>{t(s)})}var TE=class{constructor(){this._constraints=new Set,this._objectConstraintsMap=new Map}get constraints(){return this._constraints}addConstraint(e){this._constraints.add(e);let t=this._objectConstraintsMap.get(e.destination);if(t==null)t=new Set,this._objectConstraintsMap.set(e.destination,t);t.add(e)}deleteConstraint(e){this._constraints.delete(e),this._objectConstraintsMap.get(e.destination).delete(e)}setInitState(){let e=new Set,t=new Set;for(let n of this._constraints)this._processConstraint(n,e,t,(i)=>i.setInitState())}update(){let e=new Set,t=new Set;for(let n of this._constraints)this._processConstraint(n,e,t,(i)=>i.update())}_processConstraint(e,t,n,i){if(n.has(e))return;if(t.has(e))throw Error("VRMNodeConstraintManager: Circular dependency detected while updating constraints");t.add(e);let s=e.dependencies;for(let r of s)bE(r,(o)=>{let a=this._objectConstraintsMap.get(o);if(a)for(let l of a)this._processConstraint(l,t,n,i)});i(e),n.add(e)}},wE=new ye,AE=new ye,RE=class extends Zu{get dependencies(){return new Set([this.source])}constructor(e,t){super(e,t);this._dstRestQuat=new ye,this._invSrcRestQuat=new ye}setInitState(){this._dstRestQuat.copy(this.destination.quaternion),Qa(this._invSrcRestQuat.copy(this.source.quaternion))}update(){let e=wE.copy(this._invSrcRestQuat).multiply(this.source.quaternion),t=AE.copy(this._dstRestQuat).multiply(e);this.destination.quaternion.copy(this._dstRestQuat).slerp(t,this.weight)}},CE=new A,PE=new ye,IE=new ye,LE=class extends Zu{get rollAxis(){return this._rollAxis}set rollAxis(e){this._rollAxis=e,this._v3RollAxis.set(e==="X"?1:0,e==="Y"?1:0,e==="Z"?1:0)}get dependencies(){return new Set([this.source])}constructor(e,t){super(e,t);this._rollAxis="X",this._v3RollAxis=new A(1,0,0),this._dstRestQuat=new ye,this._invDstRestQuat=new ye,this._invSrcRestQuatMulDstRestQuat=new ye}setInitState(){this._dstRestQuat.copy(this.destination.quaternion),Qa(this._invDstRestQuat.copy(this._dstRestQuat)),Qa(this._invSrcRestQuatMulDstRestQuat.copy(this.source.quaternion)).multiply(this._dstRestQuat)}update(){let e=PE.copy(this._invDstRestQuat).multiply(this.source.quaternion).multiply(this._invSrcRestQuatMulDstRestQuat),t=CE.copy(this._v3RollAxis).applyQuaternion(e),i=IE.setFromUnitVectors(t,this._v3RollAxis).premultiply(this._dstRestQuat).multiply(e);this.destination.quaternion.copy(this._dstRestQuat).slerp(i,this.weight)}},NE=new Set(["1.0","1.0-beta"]),Hm=class e{get name(){return e.EXTENSION_NAME}constructor(t,n){this.parser=t,this.helperRoot=n==null?void 0:n.helperRoot}afterRoot(t){return vm(this,null,function*(){t.userData.vrmNodeConstraintManager=yield this._import(t)})}_import(t){return vm(this,null,function*(){var n;let i=this.parser.json;if(((n=i.extensionsUsed)==null?void 0:n.indexOf(e.EXTENSION_NAME))===-1)return null;let r=new TE,o=yield this.parser.getDependencies("node");return o.forEach((a,l)=>{var c;let u=i.nodes[l],h=(c=u==null?void 0:u.extensions)==null?void 0:c[e.EXTENSION_NAME];if(h==null)return;let d=h.specVersion;if(!NE.has(d)){console.warn(`VRMNodeConstraintLoaderPlugin: Unknown ${e.EXTENSION_NAME} specVersion "${d}"`);return}let f=h.constraint;if(f.roll!=null){let p=this._importRollConstraint(a,o,f.roll);r.addConstraint(p)}else if(f.aim!=null){let p=this._importAimConstraint(a,o,f.aim);r.addConstraint(p)}else if(f.rotation!=null){let p=this._importRotationConstraint(a,o,f.rotation);r.addConstraint(p)}}),t.scene.updateMatrixWorld(),r.setInitState(),r})}_importRollConstraint(t,n,i){let{source:s,rollAxis:r,weight:o}=i,a=n[s],l=new LE(t,a);if(r!=null)l.rollAxis=r;if(o!=null)l.weight=o;if(this.helperRoot){let c=new Iu(l);this.helperRoot.add(c)}return l}_importAimConstraint(t,n,i){let{source:s,aimAxis:r,weight:o}=i,a=n[s],l=new EE(t,a);if(r!=null)l.aimAxis=r;if(o!=null)l.weight=o;if(this.helperRoot){let c=new Iu(l);this.helperRoot.add(c)}return l}_importRotationConstraint(t,n,i){let{source:s,weight:r}=i,o=n[s],a=new RE(t,o);if(r!=null)a.weight=r;if(this.helperRoot){let l=new Iu(a);this.helperRoot.add(l)}return a}};Hm.EXTENSION_NAME="VRMC_node_constraint";var UE=Hm,Ya=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())}),$u=class{},Lu=new A,Os=new A,zm=class extends $u{get type(){return"capsule"}constructor(e){var t,n,i,s;super();this.offset=(t=e==null?void 0:e.offset)!=null?t:new A(0,0,0),this.tail=(n=e==null?void 0:e.tail)!=null?n:new A(0,0,0),this.radius=(i=e==null?void 0:e.radius)!=null?i:0,this.inside=(s=e==null?void 0:e.inside)!=null?s:!1}calculateCollision(e,t,n,i){Lu.setFromMatrixPosition(e),Os.subVectors(this.tail,this.offset).applyMatrix4(e),Os.sub(Lu);let s=Os.lengthSq();i.copy(t).sub(Lu);let r=Os.dot(i);if(r<=0);else if(s<=r)i.sub(Os);else Os.multiplyScalar(r/s),i.sub(Os);let o=i.length(),a=this.inside?this.radius-n-o:o-n-this.radius;if(a<0){if(i.multiplyScalar(1/o),this.inside)i.negate()}return a}},Nu=new A,Sm=new He,Vm=class extends $u{get type(){return"plane"}constructor(e){var t,n;super();this.offset=(t=e==null?void 0:e.offset)!=null?t:new A(0,0,0),this.normal=(n=e==null?void 0:e.normal)!=null?n:new A(0,0,1)}calculateCollision(e,t,n,i){i.setFromMatrixPosition(e),i.negate().add(t),Sm.getNormalMatrix(e),Nu.copy(this.normal).applyNormalMatrix(Sm).normalize();let s=i.dot(Nu)-n;return i.copy(Nu),s}},DE=new A,Gm=class extends $u{get type(){return"sphere"}constructor(e){var t,n,i;super();this.offset=(t=e==null?void 0:e.offset)!=null?t:new A(0,0,0),this.radius=(n=e==null?void 0:e.radius)!=null?n:0,this.inside=(i=e==null?void 0:e.inside)!=null?i:!1}calculateCollision(e,t,n,i){i.subVectors(t,DE.setFromMatrixPosition(e));let s=i.length(),r=this.inside?this.radius-n-s:s-n-this.radius;if(r<0){if(i.multiplyScalar(1/s),this.inside)i.negate()}return r}},_i=new A,OE=class extends Ke{constructor(e){super();this.worldScale=1,this._currentRadius=0,this._currentOffset=new A,this._currentTail=new A,this._shape=e,this._attrPos=new Oe(new Float32Array(396),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Oe(new Uint16Array(264),1),this.setIndex(this._attrIndex),this._buildIndex(),this.update()}update(){let e=!1,t=this._shape.radius/this.worldScale;if(this._currentRadius!==t)this._currentRadius=t,e=!0;if(!this._currentOffset.equals(this._shape.offset))this._currentOffset.copy(this._shape.offset),e=!0;let n=_i.copy(this._shape.tail).divideScalar(this.worldScale);if(this._currentTail.distanceToSquared(n)>0.0000000001)this._currentTail.copy(n),e=!0;if(e)this._buildPosition()}_buildPosition(){_i.copy(this._currentTail).sub(this._currentOffset);let e=_i.length()/this._currentRadius;for(let i=0;i<=16;i++){let s=i/16*Math.PI;this._attrPos.setXYZ(i,-Math.sin(s),-Math.cos(s),0),this._attrPos.setXYZ(17+i,e+Math.sin(s),Math.cos(s),0),this._attrPos.setXYZ(34+i,-Math.sin(s),0,-Math.cos(s)),this._attrPos.setXYZ(51+i,e+Math.sin(s),0,Math.cos(s))}for(let i=0;i<32;i++){let s=i/16*Math.PI;this._attrPos.setXYZ(68+i,0,Math.sin(s),Math.cos(s)),this._attrPos.setXYZ(100+i,e,Math.sin(s),Math.cos(s))}let t=Math.atan2(_i.y,Math.sqrt(_i.x*_i.x+_i.z*_i.z)),n=-Math.atan2(_i.z,_i.x);this.rotateZ(t),this.rotateY(n),this.scale(this._currentRadius,this._currentRadius,this._currentRadius),this.translate(this._currentOffset.x,this._currentOffset.y,this._currentOffset.z),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<34;e++){let t=(e+1)%34;this._attrIndex.setXY(e*2,e,t),this._attrIndex.setXY(68+e*2,34+e,34+t)}for(let e=0;e<32;e++){let t=(e+1)%32;this._attrIndex.setXY(136+e*2,68+e,68+t),this._attrIndex.setXY(200+e*2,100+e,100+t)}this._attrIndex.needsUpdate=!0}},FE=class extends Ke{constructor(e){super();this.worldScale=1,this._currentOffset=new A,this._currentNormal=new A,this._shape=e,this._attrPos=new Oe(new Float32Array(18),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Oe(new Uint16Array(10),1),this.setIndex(this._attrIndex),this._buildIndex(),this.update()}update(){let e=!1;if(!this._currentOffset.equals(this._shape.offset))this._currentOffset.copy(this._shape.offset),e=!0;if(!this._currentNormal.equals(this._shape.normal))this._currentNormal.copy(this._shape.normal),e=!0;if(e)this._buildPosition()}_buildPosition(){this._attrPos.setXYZ(0,-0.5,-0.5,0),this._attrPos.setXYZ(1,0.5,-0.5,0),this._attrPos.setXYZ(2,0.5,0.5,0),this._attrPos.setXYZ(3,-0.5,0.5,0),this._attrPos.setXYZ(4,0,0,0),this._attrPos.setXYZ(5,0,0,0.25),this.translate(this._currentOffset.x,this._currentOffset.y,this._currentOffset.z),this.lookAt(this._currentNormal),this._attrPos.needsUpdate=!0}_buildIndex(){this._attrIndex.setXY(0,0,1),this._attrIndex.setXY(2,1,2),this._attrIndex.setXY(4,2,3),this._attrIndex.setXY(6,3,0),this._attrIndex.setXY(8,4,5),this._attrIndex.needsUpdate=!0}},BE=class extends Ke{constructor(e){super();this.worldScale=1,this._currentRadius=0,this._currentOffset=new A,this._shape=e,this._attrPos=new Oe(new Float32Array(288),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Oe(new Uint16Array(192),1),this.setIndex(this._attrIndex),this._buildIndex(),this.update()}update(){let e=!1,t=this._shape.radius/this.worldScale;if(this._currentRadius!==t)this._currentRadius=t,e=!0;if(!this._currentOffset.equals(this._shape.offset))this._currentOffset.copy(this._shape.offset),e=!0;if(e)this._buildPosition()}_buildPosition(){for(let e=0;e<32;e++){let t=e/16*Math.PI;this._attrPos.setXYZ(e,Math.cos(t),Math.sin(t),0),this._attrPos.setXYZ(32+e,0,Math.cos(t),Math.sin(t)),this._attrPos.setXYZ(64+e,Math.sin(t),0,Math.cos(t))}this.scale(this._currentRadius,this._currentRadius,this._currentRadius),this.translate(this._currentOffset.x,this._currentOffset.y,this._currentOffset.z),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<32;e++){let t=(e+1)%32;this._attrIndex.setXY(e*2,e,t),this._attrIndex.setXY(64+e*2,32+e,32+t),this._attrIndex.setXY(128+e*2,64+e,64+t)}this._attrIndex.needsUpdate=!0}},kE=new A,Uu=class extends wt{constructor(e){super();if(this.matrixAutoUpdate=!1,this.collider=e,this.collider.shape instanceof Gm)this._geometry=new BE(this.collider.shape);else if(this.collider.shape instanceof zm)this._geometry=new OE(this.collider.shape);else if(this.collider.shape instanceof Vm)this._geometry=new FE(this.collider.shape);else throw Error("VRMSpringBoneColliderHelper: Unknown collider shape type detected");let t=new mn({color:16711935,depthTest:!1,depthWrite:!1});this._line=new Un(this._geometry,t),this.add(this._line)}dispose(){this._geometry.dispose()}updateMatrixWorld(e){this.collider.updateWorldMatrix(!0,!1),this.matrix.copy(this.collider.matrixWorld);let t=this.matrix.elements;this._geometry.worldScale=kE.set(t[0],t[1],t[2]).length(),this._geometry.update(),super.updateMatrixWorld(e)}},HE=class extends Ke{constructor(e){super();this.worldScale=1,this._currentRadius=0,this._currentTail=new A,this._springBone=e,this._attrPos=new Oe(new Float32Array(294),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Oe(new Uint16Array(194),1),this.setIndex(this._attrIndex),this._buildIndex(),this.update()}update(){let e=!1,t=this._springBone.settings.hitRadius/this.worldScale;if(this._currentRadius!==t)this._currentRadius=t,e=!0;if(!this._currentTail.equals(this._springBone.initialLocalChildPosition))this._currentTail.copy(this._springBone.initialLocalChildPosition),e=!0;if(e)this._buildPosition()}_buildPosition(){for(let e=0;e<32;e++){let t=e/16*Math.PI;this._attrPos.setXYZ(e,Math.cos(t),Math.sin(t),0),this._attrPos.setXYZ(32+e,0,Math.cos(t),Math.sin(t)),this._attrPos.setXYZ(64+e,Math.sin(t),0,Math.cos(t))}this.scale(this._currentRadius,this._currentRadius,this._currentRadius),this.translate(this._currentTail.x,this._currentTail.y,this._currentTail.z),this._attrPos.setXYZ(96,0,0,0),this._attrPos.setXYZ(97,this._currentTail.x,this._currentTail.y,this._currentTail.z),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<32;e++){let t=(e+1)%32;this._attrIndex.setXY(e*2,e,t),this._attrIndex.setXY(64+e*2,32+e,32+t),this._attrIndex.setXY(128+e*2,64+e,64+t)}this._attrIndex.setXY(192,96,97),this._attrIndex.needsUpdate=!0}},zE=new A,VE=class extends wt{constructor(e){super();this.matrixAutoUpdate=!1,this.springBone=e,this._geometry=new HE(this.springBone);let t=new mn({color:16776960,depthTest:!1,depthWrite:!1});this._line=new Un(this._geometry,t),this.add(this._line)}dispose(){this._geometry.dispose()}updateMatrixWorld(e){this.springBone.bone.updateWorldMatrix(!0,!1),this.matrix.copy(this.springBone.bone.matrixWorld);let t=this.matrix.elements;this._geometry.worldScale=zE.set(t[0],t[1],t[2]).length(),this._geometry.update(),super.updateMatrixWorld(e)}},GE=new A(1,0,0),WE=new A(0,1,0),XE=new A(0,-1,0),Du=new ye,ju=class{get internalTotalRotationCache(){return this._totalRotationCache}constructor(){this.rotation=new ye,this._totalRotationCache=new ye,this._totalRotationInvCache=new ye}internalPrecalcRotation(e,t){if(t.equals(XE))Du.setFromAxisAngle(GE,Math.PI);else Du.setFromUnitVectors(WE,t);this._totalRotationCache.copy(e).multiply(Du).multiply(this.rotation),this._totalRotationInvCache.copy(this._totalRotationCache).invert()}},qE=Math.sqrt(Number.EPSILON),Wm=class extends ju{constructor(e){var t,n;super();this.angle=Ve.clamp((t=e==null?void 0:e.angle)!=null?t:Math.PI,0,Math.PI),this.rotation=(n=e==null?void 0:e.rotation)!=null?n:new ye}calculateLimit(e){e.applyQuaternion(this._totalRotationInvCache);let t=Math.cos(this.angle),n=!1;if(e.y<t){n=!0;let i=1-e.y*e.y;if(i<qE)e.x=0,e.z=Math.sqrt(1-t*t);else{let s=Math.sqrt((1-t*t)/i);e.x*=s,e.z*=s}e.y=t}return e.applyQuaternion(this._totalRotationCache),n}},Ka=4,Mn=4*Ka,YE=class extends Ke{constructor(e){super();this._limit=e,this._currentAngle=e.angle,this._attrPos=new Oe(new Float32Array(3*(Mn+1)),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Oe(new Uint16Array(2*(Mn+4)),1),this.setIndex(this._attrIndex),this._buildIndex(),this._buildPosition()}update(){let e=!1;if(this._currentAngle!==this._limit.angle)this._currentAngle=this._limit.angle,e=!0;if(e)this._buildPosition()}_buildPosition(){let e=Math.cos(this._currentAngle),t=Math.sin(this._currentAngle);for(let n=0;n<Mn;n++){let i=2*Math.PI*(n/Mn);this._attrPos.setXYZ(n,t*Math.cos(i),e,t*Math.sin(i))}this._attrPos.setXYZ(Mn,0,0,0),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<Mn;e++){let t=(e+1)%Mn;this._attrIndex.setXY(e*2,e,t)}this._attrIndex.setXY(Mn*2,Mn,0),this._attrIndex.setXY(Mn*2+2,Mn,Ka),this._attrIndex.setXY(Mn*2+4,Mn,2*Ka),this._attrIndex.setXY(Mn*2+6,Mn,3*Ka),this._attrIndex.needsUpdate=!0}},ZE=Math.sqrt(Number.EPSILON),Xm=class extends ju{constructor(e){var t,n;super();this.angle=Ve.clamp((t=e==null?void 0:e.angle)!=null?t:Math.PI,0,Math.PI),this.rotation=(n=e==null?void 0:e.rotation)!=null?n:new ye}calculateLimit(e){e.applyQuaternion(this._totalRotationInvCache);let t=!1,n=e.y*e.y+e.z*e.z;if(n<ZE)t=!0,e.set(0,1,0);else{if(e.x!==0){t=!0;let s=1/Math.sqrt(n);e.set(0,e.y*s,e.z*s)}let i=Math.cos(this.angle);if(e.y<i){t=!0;let s=Math.sqrt(1-i*i),r=e.z<0?-1:1;e.y=i,e.z=s*r}}return e.applyQuaternion(this._totalRotationCache),t}},ii=17,$E=class extends Ke{constructor(e){super();this._limit=e,this._currentAngle=e.angle,this._attrPos=new Oe(new Float32Array(3*(ii+1)),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Oe(new Uint16Array(2*(ii+1)),1),this.setIndex(this._attrIndex),this._buildIndex(),this._buildPosition()}update(){let e=!1;if(this._currentAngle!==this._limit.angle)this._currentAngle=this._limit.angle,e=!0;if(e)this._buildPosition()}_buildPosition(){for(let e=0;e<ii;e++){let t=this._currentAngle*(2*(e/(ii-1))-1);this._attrPos.setXYZ(e,0,Math.cos(t),Math.sin(t))}this._attrPos.setXYZ(ii,0,0,0),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<ii-1;e++)this._attrIndex.setXY(e*2,e,e+1);this._attrIndex.setXY(ii*2-2,ii-1,ii),this._attrIndex.setXY(ii*2,ii,0),this._attrIndex.needsUpdate=!0}},Em=Math.sqrt(Number.EPSILON),qm=class extends ju{constructor(e){var t,n,i;super();this.pitch=Ve.clamp((t=e==null?void 0:e.pitch)!=null?t:Math.PI,0,Math.PI),this.yaw=Ve.clamp((n=e==null?void 0:e.yaw)!=null?n:Math.PI/2,0,Math.PI/2),this.rotation=(i=e==null?void 0:e.rotation)!=null?i:new ye}calculateLimit(e){e.applyQuaternion(this._totalRotationInvCache);let t=!1,n;if(e.y<-1+Em)n=Math.PI;else if(Math.abs(e.x)>1-Em)n=0;else n=Math.atan2(e.z,e.y);let i=Math.asin(Ve.clamp(e.x,-1,1));if(Math.abs(n)>this.pitch)t=!0,n=this.pitch*Math.sign(n);if(Math.abs(i)>this.yaw)t=!0,i=this.yaw*Math.sign(i);let s=Math.cos(i),r=Math.sin(i);return e.set(r,s*Math.cos(n),s*Math.sin(n)),e.applyQuaternion(this._totalRotationCache),t}},We=17,jE=class extends Ke{constructor(e){super();this._limit=e,this._currentPitch=e.pitch,this._currentYaw=e.yaw,this._attrPos=new Oe(new Float32Array(3*(We+4*(We-1)+1)),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Oe(new Uint16Array(2*(5*(We-1)+6)),1),this.setIndex(this._attrIndex),this._buildIndex(),this._buildPosition()}update(){let e=!1;if(this._currentPitch!==this._limit.pitch)this._currentPitch=this._limit.pitch,e=!0;if(this._currentYaw!==this._limit.yaw)this._currentYaw=this._limit.yaw,e=!0;if(e)this._buildPosition()}_buildPosition(){for(let e=0;e<We;e++){let t=this._currentPitch*(2*(e/(We-1))-1);this._attrPos.setXYZ(e,0,Math.cos(t),Math.sin(t))}{let e=Math.cos(this._currentYaw),t=Math.sin(this._currentYaw);for(let n=0;n<We-1;n++){let i=this._currentPitch*(2*(n/(We-1))-1),s=Math.cos(i),r=Math.sin(i);this._attrPos.setXYZ(We+n,t,e*s,e*r),this._attrPos.setXYZ(We+2*(We-1)+n,-t,e*s,-e*r)}}{let e=Math.cos(this._currentPitch),t=Math.sin(this._currentPitch);for(let n=0;n<We-1;n++){let i=this._currentYaw*(2*(n/(We-1))-1),s=Math.cos(i),r=Math.sin(i);this._attrPos.setXYZ(We+We-1+n,-r,s*e,s*t),this._attrPos.setXYZ(We+3*(We-1)+n,r,s*e,-s*t)}}this._attrPos.setXYZ(We+4*(We-1),0,0,0),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<We-1;e++)this._attrIndex.setXY(e*2,e,e+1);for(let e=0;e<4*(We-1);e++){let t=(e+1)%(4*(We-1));this._attrIndex.setXY(2*(We-1+e),We+e,We+t)}this._attrIndex.setXY(2*(5*(We-1)),We+4*(We-1),0),this._attrIndex.setXY(2*(5*(We-1)+1),We+4*(We-1),We-1),this._attrIndex.setXY(2*(5*(We-1)+2),We+4*(We-1),We),this._attrIndex.setXY(2*(5*(We-1)+3),We+4*(We-1),We+(We-1)),this._attrIndex.setXY(2*(5*(We-1)+4),We+4*(We-1),We+2*(We-1)),this._attrIndex.setXY(2*(5*(We-1)+5),We+4*(We-1),We+3*(We-1)),this._attrIndex.needsUpdate=!0}},bm=new A,Tm=new A,Ou=class extends wt{constructor(e,t){super();if(this.matrixAutoUpdate=!1,this.limit=e,this.joint=t,this.limit instanceof Wm)this._geometry=new YE(this.limit);else if(this.limit instanceof Xm)this._geometry=new $E(this.limit);else if(this.limit instanceof qm)this._geometry=new jE(this.limit);else throw Error("VRMSpringBoneLimitHelper: Unknown limit type detected");let n=new mn({color:65535,depthTest:!1,depthWrite:!1});this._line=new Un(this._geometry,n),this.add(this._line)}dispose(){this._geometry.dispose()}updateMatrixWorld(e){this.joint.bone.updateWorldMatrix(!0,!1),this.joint.bone.getWorldPosition(bm),Tm.setScalar(0.5*this.joint.worldSpaceBoneLength),this.matrix.compose(bm,this.limit.internalTotalRotationCache,Tm),this._geometry.update(),super.updateMatrixWorld(e)}},Fu=class extends ot{constructor(e){super();this.colliderMatrix=new Re,this.shape=e}updateWorldMatrix(e,t){super.updateWorldMatrix(e,t),KE(this.colliderMatrix,this.matrixWorld,this.shape.offset)}};function KE(e,t,n){let i=t.elements;if(e.copy(t),n)e.elements[12]=i[0]*n.x+i[4]*n.y+i[8]*n.z+i[12],e.elements[13]=i[1]*n.x+i[5]*n.y+i[9]*n.z+i[13],e.elements[14]=i[2]*n.x+i[6]*n.y+i[10]*n.z+i[14]}var JE=new Re;function QE(e){if(e.invert)e.invert();else e.getInverse(JE.copy(e));return e}var eb=class{constructor(e){this._inverseCache=new Re,this._shouldUpdateInverse=!0,this.matrix=e;let t={set:(n,i,s)=>(this._shouldUpdateInverse=!0,n[i]=s,!0)};this._originalElements=e.elements,e.elements=new Proxy(e.elements,t)}get inverse(){if(this._shouldUpdateInverse)QE(this._inverseCache.copy(this.matrix)),this._shouldUpdateInverse=!1;return this._inverseCache}revert(){this.matrix.elements=this._originalElements}},tb=new A,nb=new A;function ib(e,t){return e.matrixWorld.decompose(tb,t,nb),t}var Bu=new Re,wr=new A,vo=new A,Za=new ye,ku=new Re,wm=new Re,Mo=new A,Fs=new A,sb=class{constructor(e,t,n={},i=[]){this._currentTail=new A,this._prevTail=new A,this._boneAxis=new A,this._worldSpaceBoneLength=0,this._center=null,this._initialLocalMatrix=new Re,this._initialLocalRotation=new ye,this._initialLocalChildPosition=new A;var s,r,o,a,l,c;this.bone=e,this.bone.matrixAutoUpdate=!1,this.child=t,this.settings={hitRadius:(s=n.hitRadius)!=null?s:0,stiffness:(r=n.stiffness)!=null?r:1,gravityPower:(o=n.gravityPower)!=null?o:0,gravityDir:(l=(a=n.gravityDir)==null?void 0:a.clone())!=null?l:new A(0,-1,0),dragForce:(c=n.dragForce)!=null?c:0.4},this.limit=null,this.colliderGroups=i}get worldSpaceBoneLength(){return this._worldSpaceBoneLength}get dependencies(){let e=new Set,t=this.bone.parent;if(t)e.add(t);for(let n=0;n<this.colliderGroups.length;n++)for(let i=0;i<this.colliderGroups[n].colliders.length;i++)e.add(this.colliderGroups[n].colliders[i]);return e}get center(){return this._center}set center(e){var t;if((t=this._center)==null?void 0:t.userData.inverseCacheProxy)this._center.userData.inverseCacheProxy.revert(),delete this._center.userData.inverseCacheProxy;if(this._center=e,this._center){if(!this._center.userData.inverseCacheProxy)this._center.userData.inverseCacheProxy=new eb(this._center.matrixWorld)}}get initialLocalChildPosition(){return this._initialLocalChildPosition}get _parentMatrixWorld(){return this.bone.parent?this.bone.parent.matrixWorld:Bu}setInitState(){if(this._initialLocalMatrix.copy(this.bone.matrix),this._initialLocalRotation.copy(this.bone.quaternion),this.child)this._initialLocalChildPosition.copy(this.child.position);else this._initialLocalChildPosition.copy(this.bone.position).normalize().multiplyScalar(0.07);let e=this._getMatrixWorldToCenter();this.bone.localToWorld(this._currentTail.copy(this._initialLocalChildPosition)).applyMatrix4(e),this._prevTail.copy(this._currentTail),this._boneAxis.copy(this._initialLocalChildPosition).normalize()}reset(){this.bone.quaternion.copy(this._initialLocalRotation),this.bone.updateMatrix(),this.bone.matrixWorld.multiplyMatrices(this._parentMatrixWorld,this.bone.matrix);let e=this._getMatrixWorldToCenter();this.bone.localToWorld(this._currentTail.copy(this._initialLocalChildPosition)).applyMatrix4(e),this._prevTail.copy(this._currentTail)}update(e){var t;if(e<=0)return;if(this._calcWorldSpaceBoneLength(),ku.copy(this._parentMatrixWorld).multiply(this._initialLocalMatrix),wm.copy(ku).invert(),Mo.setFromMatrixPosition(this.bone.matrixWorld),this.limit){if(this.bone.parent)ib(this.bone.parent,Za);else Za.identity();Za.multiply(this._initialLocalRotation).normalize(),this.limit.internalPrecalcRotation(Za,this._boneAxis)}let n=vo.copy(this._boneAxis).transformDirection(ku);Fs.copy(this._currentTail).add(wr.subVectors(this._currentTail,this._prevTail).multiplyScalar(1-this.settings.dragForce)).applyMatrix4(this._getMatrixCenterToWorld()).addScaledVector(n,this.settings.stiffness*e).addScaledVector(this.settings.gravityDir,this.settings.gravityPower*e),Fs.sub(Mo).normalize(),(t=this.limit)==null||t.calculateLimit(Fs),Fs.multiplyScalar(this._worldSpaceBoneLength).add(Mo),this._collision(Fs),this._prevTail.copy(this._currentTail),this._currentTail.copy(Fs).applyMatrix4(this._getMatrixWorldToCenter()),this.bone.quaternion.setFromUnitVectors(this._boneAxis,wr.copy(Fs).applyMatrix4(wm).normalize()).premultiply(this._initialLocalRotation),this.bone.updateMatrix(),this.bone.matrixWorld.multiplyMatrices(this._parentMatrixWorld,this.bone.matrix)}_collision(e){var t;for(let n=0;n<this.colliderGroups.length;n++)for(let i=0;i<this.colliderGroups[n].colliders.length;i++){let s=this.colliderGroups[n].colliders[i],r=s.shape.calculateCollision(s.colliderMatrix,e,this.settings.hitRadius,wr);if(r<0)e.addScaledVector(wr,-r),e.sub(Mo).normalize(),(t=this.limit)==null||t.calculateLimit(e),e.multiplyScalar(this._worldSpaceBoneLength).add(Mo)}}_calcWorldSpaceBoneLength(){if(wr.setFromMatrixPosition(this.bone.matrixWorld),this.child)vo.setFromMatrixPosition(this.child.matrixWorld);else vo.copy(this._initialLocalChildPosition),vo.applyMatrix4(this.bone.matrixWorld);this._worldSpaceBoneLength=wr.sub(vo).length()}_getMatrixCenterToWorld(){return this._center?this._center.matrixWorld:Bu}_getMatrixWorldToCenter(){return this._center?this._center.userData.inverseCacheProxy.inverse:Bu}};function rb(e,t){let n=[],i=e;while(i!==null)n.unshift(i),i=i.parent;n.forEach((s)=>{t(s)})}function qu(e,t){e.children.forEach((n)=>{if(!t(n))qu(n,t)})}function ob(e){var t;let n=new Map;for(let i of e){let s=i;do{let r=((t=n.get(s))!=null?t:0)+1;if(r===e.size)return s;n.set(s,r),s=s.parent}while(s!==null)}return null}var Am=class{constructor(){this._joints=new Set,this._sortedJoints=[],this._hasWarnedCircularDependency=!1,this._ancestors=[],this._objectSpringBonesMap=new Map,this._isSortedJointsDirty=!1,this._relevantChildrenUpdated=this._relevantChildrenUpdated.bind(this)}get joints(){return this._joints}get springBones(){return console.warn("VRMSpringBoneManager: springBones is deprecated. use joints instead."),this._joints}get colliderGroups(){let e=new Set;return this._joints.forEach((t)=>{t.colliderGroups.forEach((n)=>{e.add(n)})}),Array.from(e)}get colliders(){let e=new Set;return this.colliderGroups.forEach((t)=>{t.colliders.forEach((n)=>{e.add(n)})}),Array.from(e)}addJoint(e){this._joints.add(e);let t=this._objectSpringBonesMap.get(e.bone);if(t==null)t=new Set,this._objectSpringBonesMap.set(e.bone,t);t.add(e),this._isSortedJointsDirty=!0}addSpringBone(e){console.warn("VRMSpringBoneManager: addSpringBone() is deprecated. use addJoint() instead."),this.addJoint(e)}deleteJoint(e){this._joints.delete(e),this._objectSpringBonesMap.get(e.bone).delete(e),this._isSortedJointsDirty=!0}deleteSpringBone(e){console.warn("VRMSpringBoneManager: deleteSpringBone() is deprecated. use deleteJoint() instead."),this.deleteJoint(e)}setInitState(){this._sortJoints();for(let e=0;e<this._sortedJoints.length;e++){let t=this._sortedJoints[e];t.bone.updateMatrix(),t.bone.updateWorldMatrix(!1,!1),t.setInitState()}}reset(){this._sortJoints();for(let e=0;e<this._sortedJoints.length;e++){let t=this._sortedJoints[e];t.bone.updateMatrix(),t.bone.updateWorldMatrix(!1,!1),t.reset()}}update(e){this._sortJoints();for(let t=0;t<this._ancestors.length;t++)this._ancestors[t].updateWorldMatrix(t===0,!1);for(let t=0;t<this._sortedJoints.length;t++){let n=this._sortedJoints[t];n.bone.updateMatrix(),n.bone.updateWorldMatrix(!1,!1),n.update(e),qu(n.bone,this._relevantChildrenUpdated)}}_sortJoints(){if(!this._isSortedJointsDirty)return;let e=[],t=new Set,n=new Set,i=new Set;for(let r of this._joints)this._insertJointSort(r,t,n,e,i);this._sortedJoints=e;let s=ob(i);if(this._ancestors=[],s)this._ancestors.push(s),qu(s,(r)=>{var o,a;if(((a=(o=this._objectSpringBonesMap.get(r))==null?void 0:o.size)!=null?a:0)>0)return!0;return this._ancestors.push(r),!1});this._isSortedJointsDirty=!1}_insertJointSort(e,t,n,i,s){if(n.has(e))return;if(t.has(e)){if(!this._hasWarnedCircularDependency)console.warn("VRMSpringBoneManager: Circular dependency detected"),this._hasWarnedCircularDependency=!0;return}t.add(e);let r=e.dependencies;for(let o of r){let a=!1,l=null;if(rb(o,(c)=>{let u=this._objectSpringBonesMap.get(c);if(u)for(let h of u)a=!0,this._insertJointSort(h,t,n,i,s);else if(!a)l=c}),l)s.add(l)}i.push(e),n.add(e)}_relevantChildrenUpdated(e){var t,n;if(((n=(t=this._objectSpringBonesMap.get(e))==null?void 0:t.size)!=null?n:0)>0)return!0;return e.updateWorldMatrix(!1,!1),!1}},Rm="VRMC_springBone_extended_collider",Hu="VRMC_springBone_limit",ab=new Set(["1.0","1.0-beta"]),lb=new Set(["1.0"]),cb=new Set(["1.0","1.0-draft"]),Ym=class e{get name(){return e.EXTENSION_NAME}constructor(t,n){var i,s;this.parser=t,this.jointHelperRoot=n==null?void 0:n.jointHelperRoot,this.colliderHelperRoot=n==null?void 0:n.colliderHelperRoot,this.limitHelperRoot=n==null?void 0:n.limitHelperRoot,this.useExtendedColliders=(i=n==null?void 0:n.useExtendedColliders)!=null?i:!0,this.useLimits=(s=n==null?void 0:n.useLimits)!=null?s:!0}afterRoot(t){return Ya(this,null,function*(){t.userData.vrmSpringBoneManager=yield this._import(t)})}_import(t){return Ya(this,null,function*(){let n=yield this._v1Import(t);if(n!=null)return n;let i=yield this._v0Import(t);if(i!=null)return i;return null})}_v1Import(t){return Ya(this,null,function*(){var n,i,s,r,o;let a=t.parser.json;if(((n=a.extensionsUsed)==null?void 0:n.indexOf(e.EXTENSION_NAME))===-1)return null;let c=new Am,u=yield t.parser.getDependencies("node"),h=(i=a.extensions)==null?void 0:i[e.EXTENSION_NAME];if(!h)return null;let d=h.specVersion;if(!ab.has(d))return console.warn(`VRMSpringBoneLoaderPlugin: Unknown ${e.EXTENSION_NAME} specVersion "${d}"`),null;let f=(s=h.colliders)==null?void 0:s.map((_,m)=>{var g,M,b,y,v,S,x,E,R,U,P,B,J,I,ee;let K=u[_.node];if(K==null)return console.warn(`VRMSpringBoneLoaderPlugin: The collider #${m} attempted to reference a node #${_.node} but not found. Skipping the collider`),null;let O=_.shape,ae=(g=_.extensions)==null?void 0:g[Rm];if(this.useExtendedColliders&&ae!=null){let X=ae.specVersion;if(!lb.has(X))console.warn(`VRMSpringBoneLoaderPlugin: Unknown ${Rm} specVersion "${X}". Fallbacking to the ${e.EXTENSION_NAME} definition`);else{let G=ae.shape;if(G.sphere)return this._importSphereCollider(K,{offset:new A().fromArray((M=G.sphere.offset)!=null?M:[0,0,0]),radius:(b=G.sphere.radius)!=null?b:0,inside:(y=G.sphere.inside)!=null?y:!1});else if(G.capsule)return this._importCapsuleCollider(K,{offset:new A().fromArray((v=G.capsule.offset)!=null?v:[0,0,0]),radius:(S=G.capsule.radius)!=null?S:0,tail:new A().fromArray((x=G.capsule.tail)!=null?x:[0,0,0]),inside:(E=G.capsule.inside)!=null?E:!1});else if(G.plane)return this._importPlaneCollider(K,{offset:new A().fromArray((R=G.plane.offset)!=null?R:[0,0,0]),normal:new A().fromArray((U=G.plane.normal)!=null?U:[0,0,1])})}}if(O.sphere)return this._importSphereCollider(K,{offset:new A().fromArray((P=O.sphere.offset)!=null?P:[0,0,0]),radius:(B=O.sphere.radius)!=null?B:0,inside:!1});else if(O.capsule)return this._importCapsuleCollider(K,{offset:new A().fromArray((J=O.capsule.offset)!=null?J:[0,0,0]),radius:(I=O.capsule.radius)!=null?I:0,tail:new A().fromArray((ee=O.capsule.tail)!=null?ee:[0,0,0]),inside:!1});console.warn(`VRMSpringBoneLoaderPlugin: The collider #${m} has no valid shape. Skipping the collider`)}),p=(r=h.colliderGroups)==null?void 0:r.map((_,m)=>{var g;return{colliders:((g=_.colliders)!=null?g:[]).map((b)=>{let y=f==null?void 0:f[b];if(y==null)return console.warn(`VRMSpringBoneLoaderPlugin: The collider group #${m} attempted to reference a collider #${b} but not found. Skipping the collider`),null;return y}).filter((b)=>b!=null),name:_.name}});return(o=h.springs)==null||o.forEach((_,m)=>{var g;let M=_.joints;if(M==null){console.warn(`VRMSpringBoneLoaderPlugin: The spring #${m} has no joints. Skipping the spring`);return}let b=(g=_.colliderGroups)==null?void 0:g.map((S)=>{let x=p==null?void 0:p[S];if(x==null)return console.warn(`VRMSpringBoneLoaderPlugin: The spring #${m} attempted to reference a collider group #${S} but not found. Skipping the collider group`),null;return x}).filter((S)=>S!=null),y=_.center!=null?u[_.center]:void 0,v;M.forEach((S)=>{if(v){let x=v.node,E=u[x],R=S.node,U=u[R],P={hitRadius:v.hitRadius,dragForce:v.dragForce,gravityPower:v.gravityPower,stiffness:v.stiffness,gravityDir:v.gravityDir!=null?new A().fromArray(v.gravityDir):void 0},B=this._importJoint(E,U,P,b);if(y)B.center=y;let J=this._tryImportLimitFromSchema(B,v);if(J)B.limit=J;c.addJoint(B)}v=S})}),c.setInitState(),c})}_v0Import(t){return Ya(this,null,function*(){var n,i,s;let r=t.parser.json;if(((n=r.extensionsUsed)==null?void 0:n.indexOf("VRM"))===-1)return null;let a=(i=r.extensions)==null?void 0:i.VRM,l=a==null?void 0:a.secondaryAnimation;if(!l)return null;let c=l==null?void 0:l.boneGroups;if(!c)return null;let u=new Am,h=yield t.parser.getDependencies("node"),d=(s=l.colliderGroups)==null?void 0:s.map((f,p)=>{var _;let m=h[f.node];if(m==null)return console.warn(`VRMSpringBoneLoaderPlugin: The collider group #${p} attempted to reference a node #${f.node} but not found. Skipping the collider group`),null;return{colliders:((_=f.colliders)!=null?_:[]).map((M,b)=>{var y,v,S;let x=new A(0,0,0);if(M.offset)x.set((y=M.offset.x)!=null?y:0,(v=M.offset.y)!=null?v:0,M.offset.z?-M.offset.z:0);return this._importSphereCollider(m,{offset:x,radius:(S=M.radius)!=null?S:0,inside:!1})})}});return c==null||c.forEach((f,p)=>{let _=f.bones;if(!_)return;_.forEach((m)=>{var g,M,b,y;let v=h[m];if(v==null){console.warn(`VRMSpringBoneLoaderPlugin: The spring bone group #${p} attempted to reference a node #${m} but not found. Skipping the node`);return}let S=new A;if(f.gravityDir)S.set((g=f.gravityDir.x)!=null?g:0,(M=f.gravityDir.y)!=null?M:0,(b=f.gravityDir.z)!=null?b:0);else S.set(0,-1,0);let x=f.center!=null?h[f.center]:void 0,E={hitRadius:f.hitRadius,dragForce:f.dragForce,gravityPower:f.gravityPower,stiffness:f.stiffiness,gravityDir:S},R=(y=f.colliderGroups)==null?void 0:y.map((U)=>{let P=d==null?void 0:d[U];if(P==null)return console.warn(`VRMSpringBoneLoaderPlugin: The spring #${p} attempted to reference a collider group #${U} but not found. Skipping the collider group`),null;return P}).filter((U)=>U!=null);v.traverse((U)=>{var P;let B=(P=U.children[0])!=null?P:null,J=this._importJoint(U,B,E,R);if(x)J.center=x;u.addJoint(J)})})}),t.scene.updateMatrixWorld(),u.setInitState(),u})}_importJoint(t,n,i,s){let r=new sb(t,n,i,s);if(this.jointHelperRoot){let o=new VE(r);this.jointHelperRoot.add(o),o.renderOrder=this.jointHelperRoot.renderOrder}return r}_importSphereCollider(t,n){let i=new Gm(n),s=new Fu(i);if(t.add(s),this.colliderHelperRoot){let r=new Uu(s);this.colliderHelperRoot.add(r),r.renderOrder=this.colliderHelperRoot.renderOrder}return s}_importCapsuleCollider(t,n){let i=new zm(n),s=new Fu(i);if(t.add(s),this.colliderHelperRoot){let r=new Uu(s);this.colliderHelperRoot.add(r),r.renderOrder=this.colliderHelperRoot.renderOrder}return s}_importPlaneCollider(t,n){let i=new Vm(n),s=new Fu(i);if(t.add(s),this.colliderHelperRoot){let r=new Uu(s);this.colliderHelperRoot.add(r),r.renderOrder=this.colliderHelperRoot.renderOrder}return s}_importLimitCone(t,n){let i=new Wm(n);if(this.limitHelperRoot){let s=new Ou(i,t);this.limitHelperRoot.add(s),s.renderOrder=this.limitHelperRoot.renderOrder}return i}_importLimitHinge(t,n){let i=new Xm(n);if(this.limitHelperRoot){let s=new Ou(i,t);this.limitHelperRoot.add(s),s.renderOrder=this.limitHelperRoot.renderOrder}return i}_importLimitSpherical(t,n){let i=new qm(n);if(this.limitHelperRoot){let s=new Ou(i,t);this.limitHelperRoot.add(s),s.renderOrder=this.limitHelperRoot.renderOrder}return i}_tryImportLimitFromSchema(t,n){var i,s,r,o;if(!this.useLimits)return;let a=(i=n.extensions)==null?void 0:i[Hu];if(a!=null){let l=a.specVersion;if(!cb.has(l))console.warn(`VRMSpringBoneLoaderPlugin: Unknown ${Hu} specVersion "${l}". Ignoring the limit`);else{if(l==="1.0-draft")console.warn(`VRMSpringBoneLoaderPlugin: Using a draft spec version of ${Hu}: 1.0-draft. Some behaviors may be different. Consider updating the model file.`);let c=a.limit;if(c.cone)return this._importLimitCone(t,{angle:c.cone.angle,rotation:new ye().fromArray((s=c.cone.rotation)!=null?s:[0,0,0,1])});else if(c.hinge)return this._importLimitHinge(t,{angle:c.hinge.angle,rotation:new ye().fromArray((r=c.hinge.rotation)!=null?r:[0,0,0,1])});else if(c.spherical)return this._importLimitSpherical(t,{pitch:c.spherical.pitch,yaw:c.spherical.yaw,rotation:new ye().fromArray((o=c.spherical.rotation)!=null?o:[0,0,0,1])});else{console.warn("VRMSpringBoneLoaderPlugin: Unknown limit type. Ignoring the limit");return}}}}};Ym.EXTENSION_NAME="VRMC_springBone";var ub=Ym,Zm=class{get name(){return"VRMLoaderPlugin"}constructor(e,t){var n,i,s,r,o,a,l,c,u,h;this.parser=e;let d=t==null?void 0:t.helperRoot,f=t==null?void 0:t.autoUpdateHumanBones;this.expressionPlugin=(n=t==null?void 0:t.expressionPlugin)!=null?n:new gS(e),this.firstPersonPlugin=(i=t==null?void 0:t.firstPersonPlugin)!=null?i:new xS(e),this.humanoidPlugin=(s=t==null?void 0:t.humanoidPlugin)!=null?s:new TS(e,{helperRoot:d,autoUpdateHumanBones:f}),this.lookAtPlugin=(r=t==null?void 0:t.lookAtPlugin)!=null?r:new HS(e,{helperRoot:d}),this.metaPlugin=(o=t==null?void 0:t.metaPlugin)!=null?o:new GS(e),this.mtoonMaterialPlugin=(a=t==null?void 0:t.mtoonMaterialPlugin)!=null?a:new sE(e),this.materialsHDREmissiveMultiplierPlugin=(l=t==null?void 0:t.materialsHDREmissiveMultiplierPlugin)!=null?l:new oE(e),this.materialsV0CompatPlugin=(c=t==null?void 0:t.materialsV0CompatPlugin)!=null?c:new fE(e),this.springBonePlugin=(u=t==null?void 0:t.springBonePlugin)!=null?u:new ub(e,{colliderHelperRoot:d,jointHelperRoot:d}),this.nodeConstraintPlugin=(h=t==null?void 0:t.nodeConstraintPlugin)!=null?h:new UE(e,{helperRoot:d})}beforeRoot(){return Wa(this,null,function*(){yield this.materialsV0CompatPlugin.beforeRoot(),yield this.mtoonMaterialPlugin.beforeRoot()})}loadMesh(e){return Wa(this,null,function*(){return yield this.mtoonMaterialPlugin.loadMesh(e)})}getMaterialType(e){let t=this.mtoonMaterialPlugin.getMaterialType(e);if(t!=null)return t;return null}extendMaterialParams(e,t){return Wa(this,null,function*(){yield this.materialsHDREmissiveMultiplierPlugin.extendMaterialParams(e,t),yield this.mtoonMaterialPlugin.extendMaterialParams(e,t)})}afterRoot(e){return Wa(this,null,function*(){yield this.metaPlugin.afterRoot(e),yield this.humanoidPlugin.afterRoot(e),yield this.expressionPlugin.afterRoot(e),yield this.lookAtPlugin.afterRoot(e),yield this.firstPersonPlugin.afterRoot(e),yield this.springBonePlugin.afterRoot(e),yield this.nodeConstraintPlugin.afterRoot(e),yield this.mtoonMaterialPlugin.afterRoot(e);let t=e.userData.vrmMeta,n=e.userData.vrmHumanoid;if(t&&n){let i=new XS({scene:e.scene,expressionManager:e.userData.vrmExpressionManager,firstPerson:e.userData.vrmFirstPerson,humanoid:n,lookAt:e.userData.vrmLookAt,meta:t,materials:e.userData.vrmMToonMaterials,springBoneManager:e.userData.vrmSpringBoneManager,nodeConstraintManager:e.userData.vrmNodeConstraintManager});e.userData.vrm=i}})}};function hb(e){let t=new Set;return e.traverse((n)=>{if(!n.isMesh)return;let i=n;t.add(i)}),t}function Cm(e,t,n){if(t.size===1){let o=t.values().next().value;if(o.weight===1)return e[o.index]}let i=new Float32Array(e[0].count*3),s=0;if(n)s=1;else for(let o of t)s+=o.weight;for(let o of t){let a=e[o.index],l=o.weight/s;for(let c=0;c<a.count;c++)i[c*3+0]+=a.getX(c)*l,i[c*3+1]+=a.getY(c)*l,i[c*3+2]+=a.getZ(c)*l}return new Oe(i,3)}function db(e){var t;let n=hb(e.scene),i=new Map,s=(t=e.expressionManager)==null?void 0:t.expressionMap;if(s!=null)for(let[r,o]of Object.entries(s)){let a=new Set;for(let l of o.binds)if(l instanceof Ja){if(l.weight!==0)for(let c of l.primitives){let u=i.get(c);if(u==null)u=new Map,i.set(c,u);let h=u.get(r);if(h==null)h=new Set,u.set(r,h);h.add(l)}a.add(l)}for(let l of a)o.deleteBind(l)}for(let r of n){let o=i.get(r);if(o==null)continue;let a=r.geometry.morphAttributes;r.geometry.morphAttributes={};let l=r.geometry.clone();r.geometry=l;let c=l.morphTargetsRelative,u=a.position!=null,h=a.normal!=null,d={},f={},p=[];if(u||h){if(u)d.position=[];if(h)d.normal=[];let _=0;for(let[m,g]of o){if(u)d.position[_]=Cm(a.position,g,c);if(h)d.normal[_]=Cm(a.normal,g,c);s==null||s[m].addBind(new Ja({index:_,weight:1,primitives:[r]})),f[m]=_,p.push(0),_++}}l.morphAttributes=d,r.morphTargetDictionary=f,r.morphTargetInfluences=p}}function el(e,t,n){if(e.getComponent)return e.getComponent(t,n);else{let i=e.array[t*e.itemSize+n];if(e.normalized)i=Ve.denormalize(i,e.array);return i}}function $m(e,t,n,i){if(e.setComponent)e.setComponent(t,n,i);else{if(e.normalized)i=Ve.normalize(i,e.array);e.array[t*e.itemSize+n]=i}}function fb(e){var t;let n=pb(e),i=new Set;for(let h of n){if(i.has(h.geometry))h.geometry=vb(h.geometry);i.add(h.geometry)}let s=new Map;for(let h of i){let d=h.getAttribute("skinIndex"),f=(t=s.get(d))!=null?t:new Map;s.set(d,f);let p=h.getAttribute("skinWeight"),_=mb(d,p);f.set(p,_)}let r=new Map;for(let h of n){let d=gb(h,s);r.set(h,d)}let o=[];for(let[h,d]of r){let f=!1;for(let p of o)if(_b(d,p.boneInverseMap)){f=!0,p.meshes.add(h);for(let[m,g]of d)p.boneInverseMap.set(m,g);break}if(!f)o.push({boneInverseMap:d,meshes:new Set([h])})}let a=new Map,l=new zu,c=new zu,u=new zu;for(let h of o){let{boneInverseMap:d,meshes:f}=h,p=Array.from(d.keys()),_=Array.from(d.values()),m=new ti(p,_),g=c.getOrCreate(m);for(let M of f){let b=M.geometry.getAttribute("skinIndex"),y=l.getOrCreate(b),v=M.skeleton.bones,S=v.map((R)=>u.getOrCreate(R)).join(","),x=`${y};${g};${S}`,E=a.get(x);if(E==null)E=b.clone(),xb(E,v,p),a.set(x,E);M.geometry.setAttribute("skinIndex",E)}for(let M of f)M.bind(m,new Re)}}function pb(e){let t=new Set;return e.traverse((n)=>{if(!n.isSkinnedMesh)return;let i=n;t.add(i)}),t}function mb(e,t){let n=new Set;for(let i=0;i<e.count;i++)for(let s=0;s<e.itemSize;s++){let r=el(e,i,s);if(el(t,i,s)!==0)n.add(r)}return n}function gb(e,t){let n=new Map,{skeleton:i,geometry:s}=e,r=s.getAttribute("skinIndex"),o=s.getAttribute("skinWeight"),a=t.get(r),l=a==null?void 0:a.get(o);if(!l)throw Error("Unreachable. attributeUsedIndexSetMap does not know the skin index attribute or the skin weight attribute.");for(let c of l)n.set(i.bones[c],i.boneInverses[c]);return n}function _b(e,t){for(let[n,i]of e.entries()){let s=t.get(n);if(s!=null){if(!yb(i,s))return!1}}return!0}function xb(e,t,n){let i=new Map;for(let r of t)i.set(r,i.size);let s=new Map;for(let[r,o]of n.entries()){let a=i.get(o);s.set(a,r)}for(let r=0;r<e.count;r++)for(let o=0;o<e.itemSize;o++){let a=el(e,r,o),l=s.get(a);$m(e,r,o,l)}e.needsUpdate=!0}function yb(e,t,n){if(n=n||0.0001,e.elements.length!=t.elements.length)return!1;for(let i=0,s=e.elements.length;i<s;i++)if(Math.abs(e.elements[i]-t.elements[i])>n)return!1;return!0}var zu=class{constructor(){this._objectIndexMap=new Map,this._index=0}get(e){return this._objectIndexMap.get(e)}getOrCreate(e){let t=this._objectIndexMap.get(e);if(t==null)t=this._index,this._objectIndexMap.set(e,t),this._index++;return t}};function vb(e){var t,n,i,s;let r=new Ke;r.name=e.name,r.setIndex(e.index);for(let[o,a]of Object.entries(e.attributes))r.setAttribute(o,a);for(let[o,a]of Object.entries(e.morphAttributes)){let l=o;r.morphAttributes[l]=a.concat()}r.morphTargetsRelative=e.morphTargetsRelative,r.groups=[];for(let o of e.groups)r.addGroup(o.start,o.count,o.materialIndex);return r.boundingSphere=(n=(t=e.boundingSphere)==null?void 0:t.clone())!=null?n:null,r.boundingBox=(s=(i=e.boundingBox)==null?void 0:i.clone())!=null?s:null,r.drawRange.start=e.drawRange.start,r.drawRange.count=e.drawRange.count,r.userData=e.userData,r}function Pm(e){if(Object.values(e).forEach((t)=>{if(t==null?void 0:t.isTexture)t.dispose()}),e.isShaderMaterial){let t=e.uniforms;if(t)Object.values(t).forEach((n)=>{let i=n.value;if(i==null?void 0:i.isTexture)i.dispose()})}e.dispose()}function Mb(e){let t=e.geometry;if(t)t.dispose();let n=e.skeleton;if(n)n.dispose();let i=e.material;if(i){if(Array.isArray(i))i.forEach((s)=>Pm(s));else if(i)Pm(i)}}function Sb(e){e.traverse(Mb)}function Eb(e,t){var n,i;console.warn("VRMUtils.removeUnnecessaryJoints: removeUnnecessaryJoints is deprecated. Use combineSkeletons instead. combineSkeletons contributes more to the performance improvement. This function will be removed in the next major version.");let s=(n=t==null?void 0:t.experimentalSameBoneCounts)!=null?n:!1,r=[];e.traverse((l)=>{if(l.type!=="SkinnedMesh")return;r.push(l)});let o=new Map,a=0;for(let l of r){let u=l.geometry.getAttribute("skinIndex");if(o.has(u))continue;let h=new Map,d=new Map;for(let f=0;f<u.count;f++)for(let p=0;p<u.itemSize;p++){let _=el(u,f,p),m=h.get(_);if(m==null)m=h.size,h.set(_,m),d.set(m,_);$m(u,f,p,m)}u.needsUpdate=!0,o.set(u,d),a=Math.max(a,h.size)}for(let l of r){let u=l.geometry.getAttribute("skinIndex"),h=o.get(u),d=[],f=[],p=s?a:h.size;for(let m=0;m<p;m++){let g=(i=h.get(m))!=null?i:0;d.push(l.skeleton.bones[g]),f.push(l.skeleton.boneInverses[g])}let _=new ti(d,f);l.bind(_,new Re)}}function bb(e,t){let n=e.position.count,i=Array(n),s=0,r=t.array;for(let o=0;o<r.length;o++){let a=r[o];if(!i[a])i[a]=!0,s++}return{isVertexUsed:i,vertexCount:n,verticesUsed:s}}function Tb(e){let t=[],n=[],i=0;for(let s=0;s<e.length;s++)if(e[s]){let r=i++;t[s]=r,n[r]=s}return{originalIndexNewIndexMap:t,newIndexOriginalIndexMap:n}}function wb(e,t){var n,i,s,r;t.name=e.name,t.morphTargetsRelative=e.morphTargetsRelative,e.groups.forEach((o)=>{t.addGroup(o.start,o.count,o.materialIndex)}),t.boundingBox=(i=(n=e.boundingBox)==null?void 0:n.clone())!=null?i:null,t.boundingSphere=(r=(s=e.boundingSphere)==null?void 0:s.clone())!=null?r:null,t.setDrawRange(e.drawRange.start,e.drawRange.count),t.userData=e.userData}function Ab(e,t,n){let i=t.array,s=new i.constructor(i.length);for(let r=0;r<i.length;r++){let o=i[r];s[r]=n[o]}e.setIndex(new Oe(s,t.itemSize,t.normalized))}function tl(e,t,n){let s=new e.constructor(t.length*n),r=!0;for(let o=0;o<t.length;o++){let l=t[o]*n,c=o*n;for(let u=0;u<n;u++){let h=e[l+u];s[c+u]=h,r=r&&h===0}}return[s,r]}function Rb(e){var t;let n=new Map,i=[];for(let[s,r]of Object.entries(e))if(r.isInterleavedBufferAttribute){let o=r,a=o.data,l=(t=n.get(a))!=null?t:[];n.set(a,l),l.push([s,o])}else{let o=r;i.push([s,o])}return[n,i]}function Cb(e,t,n){let[i,s]=Rb(t);for(let[r,o]of i){let a=r.array,{stride:l}=r,[c,u]=tl(a,n,l),h=new ss(c,l);h.setUsage(r.usage);for(let[d,f]of o){let{itemSize:p,offset:_,normalized:m}=f,g=new Ii(h,p,_,m);e.setAttribute(d,g)}}for(let[r,o]of s){let a=o.array,{itemSize:l,normalized:c}=o,[u,h]=tl(a,n,l);e.setAttribute(r,new Oe(u,l,c))}}function Pb(e){var t;let n=new Map,i=[];for(let[s,r]of Object.entries(e)){let o=s;for(let a=0;a<r.length;a++){let l=r[a];if(l.isInterleavedBufferAttribute){let c=l,u=c.data,h=(t=n.get(u))!=null?t:[];n.set(u,h),h.push([o,a,c])}else{let c=l;i.push([o,a,c])}}}return[n,i]}function Ib(e,t,n){var i,s;let r=!0,[o,a]=Pb(t),l={};for(let[c,u]of o){let h=c.array,{stride:d}=c,[f,p]=tl(h,n,d);r=r&&p;let _=new ss(f,d);_.setUsage(c.usage);for(let[m,g,M]of u){let{itemSize:b,offset:y,normalized:v}=M,S=new Ii(_,b,y,v);(i=l[m])!=null||(l[m]=[]),l[m][g]=S}}for(let[c,u,h]of a){let d=h,f=d.array,{itemSize:p,normalized:_}=d,[m,g]=tl(f,n,p);r=r&&g,(s=l[c])!=null||(l[c]=[]),l[c][u]=new Oe(m,p,_)}e.morphAttributes=r?{}:l}function Lb(e){let t=new Map;e.traverse((n)=>{if(!n.isMesh)return;let i=n,s=i.geometry,r=s.index;if(r==null)return;let o=t.get(s);if(o!=null){i.geometry=o;return}let{isVertexUsed:a,vertexCount:l,verticesUsed:c}=bb(s.attributes,r);if(c===l)return;let{originalIndexNewIndexMap:u,newIndexOriginalIndexMap:h}=Tb(a),d=new Ke;wb(s,d),t.set(s,d),Ab(d,r,u),Cb(d,s.attributes,h),Ib(d,s.morphAttributes,h),i.geometry=d}),Array.from(t.keys()).forEach((n)=>{n.dispose()})}function Nb(e){var t;if(((t=e.meta)==null?void 0:t.metaVersion)==="0")e.scene.rotation.y=Math.PI}var si=class{constructor(){}};si.combineMorphs=db;si.combineSkeletons=fb;si.deepDispose=Sb;si.removeUnnecessaryJoints=Eb;si.removeUnnecessaryVertices=Lb;si.rotateVRM0=Nb;/*!
 * @pixiv/three-vrm-core v3.6.1
 * The implementation of core features of VRM, for @pixiv/three-vrm
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm-core is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 *//*!
 * @pixiv/three-vrm-materials-mtoon v3.6.1
 * MToon (toon material) module for @pixiv/three-vrm
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm-materials-mtoon is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 *//*!
 * @pixiv/three-vrm-materials-hdr-emissive-multiplier v3.6.1
 * Support VRMC_hdr_emissiveMultiplier for @pixiv/three-vrm
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm-materials-hdr-emissive-multiplier is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 *//*!
 * @pixiv/three-vrm-materials-v0compat v3.6.1
 * VRM0.0 materials compatibility layer plugin for @pixiv/three-vrm
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm-materials-v0compat is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 *//*!
 * @pixiv/three-vrm-node-constraint v3.6.1
 * Node constraint module for @pixiv/three-vrm
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm-node-constraint is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 *//*!
 * @pixiv/three-vrm-springbone v3.6.1
 * Spring bone module for @pixiv/three-vrm
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm-springbone is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 */var jm={spine:"hips",chest:"spine",neck:"chest",head:"neck",leftShoulder:"chest",leftUpperArm:"leftShoulder",leftLowerArm:"leftUpperArm",leftHand:"leftLowerArm",rightShoulder:"chest",rightUpperArm:"rightShoulder",rightLowerArm:"rightUpperArm",rightHand:"rightLowerArm",leftUpperLeg:"hips",leftLowerLeg:"leftUpperLeg",leftFoot:"leftLowerLeg",rightUpperLeg:"hips",rightLowerLeg:"rightUpperLeg",rightFoot:"rightLowerLeg"};var Ub=dl.filter((e)=>e.name!=="rest").map((e)=>e.vrm),ri=(e,t,n,i)=>e+(t-e)*(1-Math.exp(-n/i)),Db={idle:{tiltZ:0,pitchX:0,lean:0,gazeX:0,gazeY:0,expr:{relaxed:0.12}},opening:{tiltZ:0.05,pitchX:0,lean:0.02,gazeX:0,gazeY:0,expr:{surprised:0.12}},listening:{tiltZ:0.14,pitchX:0.04,lean:0.05,gazeX:0,gazeY:0,expr:{happy:0.12}},hearing:{tiltZ:0.1,pitchX:0.02,lean:0.08,gazeX:0,gazeY:0,expr:{happy:0.3,surprised:0.12}},understanding:{tiltZ:-0.06,pitchX:-0.1,lean:0,gazeX:-0.5,gazeY:0.55,expr:{thinking:0.4}},thinking:{tiltZ:-0.12,pitchX:-0.12,lean:-0.02,gazeX:0.6,gazeY:0.6,expr:{thinking:0.75}},speaking:{tiltZ:0.02,pitchX:0,lean:0.03,gazeX:0,gazeY:0,expr:{happy:0.1}},error:{tiltZ:-0.08,pitchX:0.14,lean:-0.03,gazeX:0.1,gazeY:-0.4,expr:{sad:0.5}}},Ob=Ve.degToRad(25),Fb=Ve.degToRad(70),Bb=Ve.degToRad(12);function kb(e){for(let t of["left","right"]){let n=e(`${t}UpperArm`),i=e(`${t}LowerArm`);if(!n||!i)continue;let s=Math.abs(i.position.x),r=Math.atan2(-i.position.y,s);if(!(s>0)||r>Ob)continue;let o=Math.sign(i.position.x);n.rotateZ(-o*(Fb-r)),i.rotateZ(-o*Bb)}}var Hb="#f97316",zb="#ec4899";function Vb(e,t){let n=new Set,i=new Set;e.traverse((r)=>{let o=r;if(!o.isMesh)return;for(let a of Array.isArray(o.material)?o.material:[o.material])n.add(a);i.add(o.geometry)});let s=new Se;for(let r of n){let o=r.color;if(!o?.isColor)continue;let[a,l,c]=Po([o.r,o.g,o.b],t);o.setRGB(a,l,c)}for(let r of i){let o=r.getAttribute("color");if(!o)continue;for(let a=0;a<o.count;a++){s.fromBufferAttribute(o,a);let l=Po([s.r,s.g,s.b],t);o.setXYZ(a,l[0],l[1],l[2])}o.needsUpdate=!0}}async function Km(e,t,n={}){let i=n.mouthMax??0.35,s=n.feelingScale??0.6,r=n.random??Math.random,o=new fu({canvas:e,antialias:!0,alpha:!0,powerPreference:"low-power"});o.outputColorSpace=In,o.setClearColor(0,0),o.setPixelRatio(Math.min(2,window.devicePixelRatio||1));let a=new ei;a.add(new Ra(16777215,8952234,1.6)),a.add(new La(16777215,0.35));let l=new Mr(16777215,1.6);l.position.set(1,2,3),a.add(l);let c=new bu;c.register((L)=>new Zm(L));let u;try{u=await c.loadAsync(t,n.onProgress&&((L)=>n.onProgress(L.loaded,L.lengthComputable?L.total:0)))}catch(L){throw o.dispose(),L}let h=u.userData.vrm;if(!h)throw o.dispose(),Error(`${t} is not a VRM file`);si.removeUnnecessaryVertices(u.scene),si.combineSkeletons(u.scene),si.rotateVRM0(h),h.scene.traverse((L)=>{L.frustumCulled=!1});let d=n.hueShift??0;if(d%360!==0)Vb(h.scene,d);a.add(h.scene);let f;h.scene.traverse((L)=>{if(!f&&L.name==="NameTag"&&L.isMesh)f=L});let p=new jt({transparent:!0,depthWrite:!1}),_=(L)=>{if(!f)return;let W=L.trim();if(f.visible=!!W,!W)return;let z=document.createElement("canvas");z.width=512,z.height=200;let ne=z.getContext("2d");if(!ne)return;let oe=120,q=(se)=>`800 ${se}px ui-rounded, "Arial Rounded MT Bold", "Nunito", system-ui, sans-serif`;ne.font=q(oe);while(oe>24&&ne.measureText(W).width>470)oe-=4,ne.font=q(oe);let Y=ne.createLinearGradient(0,0,z.width,0);Y.addColorStop(0,ml(Hb,d)),Y.addColorStop(1,ml(zb,d)),ne.fillStyle=Y,ne.textAlign="center",ne.textBaseline="middle",ne.fillText(W,z.width/2,z.height/2+oe*0.04),p.map?.dispose(),p.map=new Ma(z),p.map.colorSpace=In,p.map.anisotropy=4,p.needsUpdate=!0,f.material=p};_(n.name??"");let m=h.expressionManager,g=(L)=>!!m?.getExpression(L),M=new Set;for(let L of m?.expressions??[])if(L.overrideMouth!=="none")M.add(L.expressionName);let b=(L,W)=>{if(L==="neutral"||W<=0)return{};if(g(L))return{[L]:W};let z=hh[L],ne={};if(z.preset!=="neutral"&&g(z.preset))ne[z.preset]=z.intensity*W;if(z.plus&&g(z.plus))ne[z.plus]=(ne[z.plus]??0)+0.6*W;return ne},y=(L)=>h.humanoid.getNormalizedBoneNode(L),v=y("head"),S=y("neck"),x=y("spine"),E=y("chest");if(n.restPose??!0)kb(y);h.update(0),h.scene.updateMatrixWorld(!0);let R=new sn(28,1,0.05,50),U=new En().setFromObject(h.scene),P=new A;(h.humanoid.getRawBoneNode("head")??h.scene).getWorldPosition(P);let B=U.max.y,J=Math.max(0.05,B-P.y),I=new A,ee=(L)=>{let W=Math.tan(Ve.degToRad(R.fov/2));if(L==="full"){let z=B-U.min.y,ne=U.max.x-U.min.x,oe=Math.max(z*1.1,ne*1.1/Math.max(0.3,R.aspect))/(2*W);I.set((U.min.x+U.max.x)/2,(B+U.min.y)/2,P.z),R.position.set(I.x,I.y+z*0.03,I.z+oe)}else{let z=P.y-J*0.95,ne=B-z,oe=ne*1.6/(2*W);I.set(P.x,(B+z)/2-ne*0.02,P.z),R.position.set(I.x,I.y+ne*0.04,I.z+oe)}R.lookAt(I)},K=new ot;if(a.add(K),h.lookAt)h.lookAt.target=K;let O={...Lr},ae=performance.now(),X=0,G=0,ie={},be=performance.now()+1500,te=-1,re=!1,ue={tiltZ:0,pitchX:0,lean:0,gazeX:0,gazeY:0,turnY:0},Ce=0,Ne=0,Te=0,lt=0,Qe=h.scene.position.y,Xe=h.scene.rotation.y,ht=520,$e=-1,_t=0,vt=0,Bt=null,Ht=!1,At=()=>{let L=e.clientWidth||1,W=e.clientHeight||1;o.setSize(L,W,!1),R.aspect=L/W,R.updateProjectionMatrix()};At(),ee(n.frame??"upper");let kt=new ResizeObserver(At);kt.observe(e);let Vt=(L,W)=>{let z=O.phase,ne=Db[z],oe=220;ue.tiltZ=ri(ue.tiltZ,ne.tiltZ,W,220),ue.pitchX=ri(ue.pitchX,ne.pitchX,W,220),ue.lean=ri(ue.lean,ne.lean,W,220);let q=z==="thinking"||z==="understanding";if(L>Te){Te=L+600+r()*1800;let Me=q?0.18:0.05;Ce=(r()*2-1)*Me,Ne=(r()*2-1)*Me*0.6}let Y=O.gaze,se=Y===null||Y==="user"?ne.gazeX:Y==="away"?0.6:Y.x,N=Y===null||Y==="user"?ne.gazeY:Y==="away"?0.4:Y.y;ue.gazeX=ri(ue.gazeX,se+Ce,W,q?380:140),ue.gazeY=ri(ue.gazeY,N+Ne,W,q?380:140),ue.turnY=ri(ue.turnY,ue.gazeX*0.3,W,400),K.position.set(R.position.x+ue.gazeX*1.2,R.position.y+ue.gazeY*1.2,R.position.z);let Q=Math.sin(L/1100)*0.025,j=Math.sin(L/2300)*0.03;X=ri(X,O.heard,W,60),G=ri(G,O.open,W,12);let le=(z==="hearing"?X*0.06:0)+(z==="speaking"?G*0.03:0);if(x)x.rotation.x=Q*0.5+ue.lean,x.rotation.z=j*0.3;if(E)E.rotation.x=Q*0.6;if(S)S.rotation.set(0,ue.turnY*0.5,ue.tiltZ*0.4);if(v)v.rotation.z=ue.tiltZ*0.6+j*0.4,v.rotation.x=ue.pitchX+le-ue.gazeY*0.12,v.rotation.y=ue.turnY*0.5+Math.sin(L/1700)*0.02;let ce=0;if(O.blink==="auto"){if(te<0&&L>be)te=0,re=r()<0.18;if(te>=0){te+=W;let Me=150;if(ce=te<Me?Math.sin(te/Me*Math.PI):0,te>=Me)te=-1,be=re?L+120:L+2000+r()*4000,re=!1}}else ce=O.blink;if(lt=ce,m){let Me={};for(let[de,Ge]of Object.entries(ne.expr)){let ge=de==="thinking"&&!g("thinking")?"relaxed":de;Me[ge]=Math.max(Me[ge]??0,Ge)}if(z==="listening"||z==="hearing")Me.happy=(Me.happy??0)+X*0.15;let we=z==="speaking"||G>0.02;if(O.feeling)for(let[de,Ge]of Object.entries(b(O.feeling,(O.intensity??1)*s)))Me[de]=Math.max(Me[de]??0,we&&M.has(de)?Ge*0.35:Ge);let me={};if(O.weight>0.02&&O.viseme!=="rest")me[O.viseme]=O.weight*i;else me.aa=G*i;for(let[de,Ge]of Object.entries(Me))if(g(de))ie[de]=ri(ie[de]??0,Ge,W,180);for(let de of Object.keys(ie))if(!(de in Me))ie[de]=ri(ie[de],0,W,180);for(let de of Object.keys(ie))m.setValue(de,Math.min(1,ie[de]));for(let de of Ub)if(g(de))m.setValue(de,me[de]??0);if(g("blink"))m.setValue("blink",ce)}_t=ri(_t,vt,W,vt===0?260:60),h.scene.rotation.y=Xe+_t;let he=$e<0?-1:L-$e;if(he>=ht)$e=-1;h.scene.position.y=Qe+(he>=0?Math.sin(he/ht*Math.PI)*J*0.35:0),Ht=Bt?.(W)===!0,h.update(W/1000),o.render(a,R)},zt=!1,Xt=0,F=0,Dt=!1,it=!1,Tt=performance.now(),pe=(L)=>{let W=O.phase==="idle"&&O.feeling===null&&L-ae>1500&&$e<0&&vt===0&&Math.abs(_t)<0.002&&!Ht;if(!W)Tt=L;return Rh({disposed:Dt,hidden:document.hidden,offscreen:it,paused:O.paused,calm:W,idleMs:L-Tt,blinking:te>=0||lt>0.02,inCall:zt})},tt=null,Fe=()=>{if(cancelAnimationFrame(Xt),Xt=0,tt!==null)clearTimeout(tt);tt=null},Le=(L)=>{Xt=0;let W=pe(L);if(!W.run)return;let z=Math.min(100,F?L-F:16);if(F=L,Vt(L,z),W.every>1)tt=setTimeout(()=>{tt=null,Le(performance.now())},Math.max(0,W.every*16.7-(performance.now()-L)));else Xt=requestAnimationFrame(Le)},Mt=()=>{if(Tt=performance.now(),tt!==null)clearTimeout(tt),tt=null;if(!Xt&&!Dt&&!document.hidden&&!it&&!O.paused)F=0,Xt=requestAnimationFrame(Le)},C=()=>{if(document.hidden)Fe();else Mt()};document.addEventListener("visibilitychange",C);let T=typeof IntersectionObserver>"u"?null:new IntersectionObserver((L)=>{let W=L[L.length-1];if(!W)return;if(it=!W.isIntersecting,it)Fe();else Mt()});return T?.observe(e),Mt(),{get state(){return O},camera:R,target:I,get inCall(){return zt},set inCall(L){zt=L,Mt()},reframe(L){ee(L),Mt()},bone:(L)=>h.humanoid.getNormalizedBoneNode(L),get onPose(){return Bt},set onPose(L){Bt=L,Ht=!1,Mt()},update(L){let W=xh(L).update,z=O.phase;if(O=Co(O,W),O.phase!==z){if(ae=performance.now(),O.phase==="listening"||O.phase==="hearing")be=Math.min(be,performance.now()+400)}h.scene.visible=O.visible,Mt()},poke(){$e=performance.now(),Mt()},turn(L){vt=Math.max(-1.2,Math.min(1.2,L)),Mt()},setName(L){_(L),Mt()},joints(){let{clientWidth:L,clientHeight:W}=e,z=new A,ne=(Y)=>h.humanoid.getRawBoneNode(Y),oe=(Y)=>{let se=jm[Y];while(se&&!ne(se))se=jm[se];return se??null},q=[];for(let{vrm:Y}of Xs){let se=ne(Y);if(!se)continue;se.getWorldPosition(z).project(R),q.push({bone:Y,parent:oe(Y),x:(z.x+1)/2*L,y:(1-z.y)/2*W,depth:(z.z+1)/2})}return q},peek(){let L={mouth:G};for(let W of m?.expressions??[]){let z=m.getValue(W.expressionName)??0;if(z>0.001)L[W.expressionName]=Math.round(z*1000)/1000}return L},dispose(){Dt=!0,Fe(),document.removeEventListener("visibilitychange",C),T?.disconnect(),kt.disconnect(),p.map?.dispose(),p.dispose(),si.deepDispose(h.scene),o.dispose()}}}var Jm={POSITION:["byte","byte normalized","unsigned byte","unsigned byte normalized","short","short normalized","unsigned short","unsigned short normalized"],NORMAL:["byte normalized","short normalized"],TANGENT:["byte normalized","short normalized"],TEXCOORD:["byte","byte normalized","unsigned byte","short","short normalized","unsigned short"]};class Fi{constructor(){this.textureUtils=null,this.pluginCallbacks=[],this.register(function(e){return new sg(e)}),this.register(function(e){return new rg(e)}),this.register(function(e){return new cg(e)}),this.register(function(e){return new ug(e)}),this.register(function(e){return new hg(e)}),this.register(function(e){return new dg(e)}),this.register(function(e){return new og(e)}),this.register(function(e){return new ag(e)}),this.register(function(e){return new lg(e)}),this.register(function(e){return new fg(e)}),this.register(function(e){return new pg(e)}),this.register(function(e){return new mg(e)}),this.register(function(e){return new gg(e)}),this.register(function(e){return new _g(e)})}register(e){if(this.pluginCallbacks.indexOf(e)===-1)this.pluginCallbacks.push(e);return this}unregister(e){if(this.pluginCallbacks.indexOf(e)!==-1)this.pluginCallbacks.splice(this.pluginCallbacks.indexOf(e),1);return this}setTextureUtils(e){return this.textureUtils=e,this}parse(e,t,n,i){let s=new ig,r=[];for(let o=0,a=this.pluginCallbacks.length;o<a;o++)r.push(this.pluginCallbacks[o](s));s.setPlugins(r),s.setTextureUtils(this.textureUtils),s.writeAsync(e,t,i).catch(n)}parseAsync(e,t){let n=this;return new Promise(function(i,s){n.parse(e,i,s,t)})}}var ut={POINTS:0,LINES:1,LINE_LOOP:2,LINE_STRIP:3,TRIANGLES:4,TRIANGLE_STRIP:5,TRIANGLE_FAN:6,BYTE:5120,UNSIGNED_BYTE:5121,SHORT:5122,UNSIGNED_SHORT:5123,INT:5124,UNSIGNED_INT:5125,FLOAT:5126,ARRAY_BUFFER:34962,ELEMENT_ARRAY_BUFFER:34963,NEAREST:9728,LINEAR:9729,NEAREST_MIPMAP_NEAREST:9984,LINEAR_MIPMAP_NEAREST:9985,NEAREST_MIPMAP_LINEAR:9986,LINEAR_MIPMAP_LINEAR:9987,CLAMP_TO_EDGE:33071,MIRRORED_REPEAT:33648,REPEAT:10497},Ku="KHR_mesh_quantization",Fn={};Fn[Cn]=ut.NEAREST;Fn[pr]=ut.NEAREST_MIPMAP_NEAREST;Fn[Ri]=ut.NEAREST_MIPMAP_LINEAR;Fn[rn]=ut.LINEAR;Fn[es]=ut.LINEAR_MIPMAP_NEAREST;Fn[Pn]=ut.LINEAR_MIPMAP_LINEAR;Fn[Qi]=ut.CLAMP_TO_EDGE;Fn[Ji]=ut.REPEAT;Fn[fr]=ut.MIRRORED_REPEAT;var Qm={scale:"scale",position:"translation",quaternion:"rotation",morphTargetInfluences:"weights"},Gb=new Se,eg=12,Wb=1179937895,Xb=2,tg=8,qb=1313821514,Yb=5130562;function Oi(e,t){return e.length===t.length&&e.every(function(n,i){return n===t[i]})}function Zb(e){return new TextEncoder().encode(e).buffer}function $b(e){return Oi(e.elements,[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])}function jb(e,t,n){let i={min:Array(e.itemSize).fill(Number.POSITIVE_INFINITY),max:Array(e.itemSize).fill(Number.NEGATIVE_INFINITY)};for(let s=t;s<t+n;s++)for(let r=0;r<e.itemSize;r++){let o;if(e.itemSize>4)o=e.array[s*e.itemSize+r];else{if(r===0)o=e.getX(s);else if(r===1)o=e.getY(s);else if(r===2)o=e.getZ(s);else if(r===3)o=e.getW(s);if(e.normalized===!0)o=Ve.normalize(o,e.array)}i.min[r]=Math.min(i.min[r],o),i.max[r]=Math.max(i.max[r],o)}return i}function ng(e){return Math.ceil(e/4)*4}function Ju(e,t=0){let n=ng(e.byteLength);if(n!==e.byteLength){let i=new Uint8Array(n);if(i.set(new Uint8Array(e)),t!==0)for(let s=e.byteLength;s<n;s++)i[s]=t;return i.buffer}return e}function Qu(){if(typeof document>"u"&&typeof OffscreenCanvas<"u")return new OffscreenCanvas(1,1);return document.createElement("canvas")}function Kb(e,t){if(typeof OffscreenCanvas<"u"&&e instanceof OffscreenCanvas){let n;if(t==="image/jpeg")n=0.92;else if(t==="image/webp")n=0.8;return e.convertToBlob({type:t,quality:n})}else return new Promise((n)=>e.toBlob(n,t))}class ig{constructor(){this.plugins=[],this.options={},this.pending=[],this.buffers=[],this.byteOffset=0,this.buffers=[],this.nodeMap=new Map,this.skins=[],this.extensionsUsed={},this.extensionsRequired={},this.uids=new Map,this.uid=0,this.json={asset:{version:"2.0",generator:"THREE.GLTFExporter r"+Kn}},this.cache={meshes:new Map,attributes:new Map,attributesNormalized:new Map,materials:new Map,textures:new Map,images:new Map,normalMaps:new Map},this.textureUtils=null}setPlugins(e){this.plugins=e}setTextureUtils(e){this.textureUtils=e}async writeAsync(e,t,n={}){if(this.options=Object.assign({binary:!1,trs:!1,onlyVisible:!0,maxTextureSize:1/0,animations:[],includeCustomExtensions:!1,copyright:null},n),this.options.animations.length>0)this.options.trs=!0;await this.processInputAsync(e),await Promise.all(this.pending);let i=this,{buffers:s,json:r}=i;n=i.options;let{extensionsUsed:o,extensionsRequired:a}=i,l=new Blob(s,{type:"application/octet-stream"}),c=Object.keys(o),u=Object.keys(a);if(c.length>0)r.extensionsUsed=c;if(u.length>0)r.extensionsRequired=u;if(r.buffers&&r.buffers.length>0)r.buffers[0].byteLength=l.size;if(n.copyright)r.asset.copyright=n.copyright;if(n.binary===!0){let h=new FileReader;h.readAsArrayBuffer(l),h.onloadend=function(){let d=Ju(h.result),f=new DataView(new ArrayBuffer(tg));f.setUint32(0,d.byteLength,!0),f.setUint32(4,Yb,!0);let p=Ju(Zb(JSON.stringify(r)),32),_=new DataView(new ArrayBuffer(tg));_.setUint32(0,p.byteLength,!0),_.setUint32(4,qb,!0);let m=new ArrayBuffer(eg),g=new DataView(m);g.setUint32(0,Wb,!0),g.setUint32(4,Xb,!0);let M=eg+_.byteLength+p.byteLength+f.byteLength+d.byteLength;g.setUint32(8,M,!0);let b=new Blob([m,_,p,f,d],{type:"application/octet-stream"}),y=new FileReader;y.readAsArrayBuffer(b),y.onloadend=function(){t(y.result)}}}else if(r.buffers&&r.buffers.length>0){let h=new FileReader;h.readAsDataURL(l),h.onloadend=function(){let d=h.result;r.buffers[0].uri=d,t(r)}}else t(r)}serializeUserData(e,t){if(Object.keys(e.userData).length===0)return;let n=this.options,i=this.extensionsUsed;try{let s=JSON.parse(JSON.stringify(e.userData));if(n.includeCustomExtensions&&s.gltfExtensions){if(t.extensions===void 0)t.extensions={};for(let r in s.gltfExtensions)t.extensions[r]=s.gltfExtensions[r],i[r]=!0;delete s.gltfExtensions}if(Object.keys(s).length>0)t.extras=s}catch(s){console.warn("THREE.GLTFExporter: userData of '"+e.name+"' won't be serialized because of JSON.stringify error - "+s.message)}}getUID(e,t=!1){if(this.uids.has(e)===!1){let i=new Map;i.set(!0,this.uid++),i.set(!1,this.uid++),this.uids.set(e,i)}return this.uids.get(e).get(t)}isNormalizedNormalAttribute(e){if(this.cache.attributesNormalized.has(e))return!1;let n=new A;for(let i=0,s=e.count;i<s;i++)if(Math.abs(n.fromBufferAttribute(e,i).length()-1)>0.0005)return!1;return!0}createNormalizedNormalAttribute(e){let t=this.cache;if(t.attributesNormalized.has(e))return t.attributesNormalized.get(e);let n=e.clone(),i=new A;for(let s=0,r=n.count;s<r;s++){if(i.fromBufferAttribute(n,s),i.x===0&&i.y===0&&i.z===0)i.setX(1);else i.normalize();n.setXYZ(s,i.x,i.y,i.z)}return t.attributesNormalized.set(e,n),n}applyTextureTransform(e,t){let n=!1,i={};if(t.offset.x!==0||t.offset.y!==0)i.offset=t.offset.toArray(),n=!0;if(t.rotation!==0)i.rotation=t.rotation,n=!0;if(t.repeat.x!==1||t.repeat.y!==1)i.scale=t.repeat.toArray(),n=!0;if(n)e.extensions=e.extensions||{},e.extensions.KHR_texture_transform=i,this.extensionsUsed.KHR_texture_transform=!0}async buildMetalRoughTextureAsync(e,t){if(e===t)return e;function n(d){if(d.colorSpace===In)return function(p){return p<0.04045?p*0.0773993808:Math.pow(p*0.9478672986+0.0521327014,2.4)};return function(p){return p}}if(e instanceof Rs)e=await this.decompressTextureAsync(e);if(t instanceof Rs)t=await this.decompressTextureAsync(t);let i=e?e.image:null,s=t?t.image:null,r=Math.max(i?i.width:0,s?s.width:0),o=Math.max(i?i.height:0,s?s.height:0),a=Qu();a.width=r,a.height=o;let l=a.getContext("2d",{willReadFrequently:!0});l.fillStyle="#00ffff",l.fillRect(0,0,r,o);let c=l.getImageData(0,0,r,o);if(i){l.drawImage(i,0,0,r,o);let d=n(e),f=l.getImageData(0,0,r,o).data;for(let p=2;p<f.length;p+=4)c.data[p]=d(f[p]/256)*256}if(s){l.drawImage(s,0,0,r,o);let d=n(t),f=l.getImageData(0,0,r,o).data;for(let p=1;p<f.length;p+=4)c.data[p]=d(f[p]/256)*256}l.putImageData(c,0,0);let h=(e||t).clone();if(h.source=new is(a),h.colorSpace=Pi,h.channel=(e||t).channel,e&&t&&e.channel!==t.channel)console.warn("THREE.GLTFExporter: UV channels for metalnessMap and roughnessMap textures must match.");return console.warn("THREE.GLTFExporter: Merged metalnessMap and roughnessMap textures."),h}async buildNormalMapTextureAsync(e,t,n){if(e instanceof Rs)e=await this.decompressTextureAsync(e);let i=e.image,s=Qu();s.width=i.width,s.height=i.height;let r=s.getContext("2d",{willReadFrequently:!0});r.drawImage(i,0,0,s.width,s.height);let o=r.getImageData(0,0,s.width,s.height),a=o.data;for(let c=0;c<a.length;c+=4){if(t)a[c+0]=255-a[c+0];if(n)a[c+1]=255-a[c+1]}r.putImageData(o,0,0);let l=e.clone();return l.source=new is(s),l}async decompressTextureAsync(e,t=1/0){if(this.textureUtils===null)throw Error("THREE.GLTFExporter: setTextureUtils() must be called to process compressed textures.");return await this.textureUtils.decompress(e,t)}processBuffer(e){let t=this.json,n=this.buffers;if(!t.buffers)t.buffers=[{byteLength:0}];return n.push(e),0}processBufferView(e,t,n,i,s){let r=this.json;if(!r.bufferViews)r.bufferViews=[];let o;switch(t){case ut.BYTE:case ut.UNSIGNED_BYTE:o=1;break;case ut.SHORT:case ut.UNSIGNED_SHORT:o=2;break;default:o=4}let a=e.itemSize*o;if(s===ut.ARRAY_BUFFER)a=Math.ceil(a/4)*4;let l=ng(i*a),c=new DataView(new ArrayBuffer(l)),u=0;for(let f=n;f<n+i;f++){for(let p=0;p<e.itemSize;p++){let _;if(e.itemSize>4)_=e.array[f*e.itemSize+p];else{if(p===0)_=e.getX(f);else if(p===1)_=e.getY(f);else if(p===2)_=e.getZ(f);else if(p===3)_=e.getW(f);if(e.normalized===!0)_=Ve.normalize(_,e.array)}if(t===ut.FLOAT)c.setFloat32(u,_,!0);else if(t===ut.INT)c.setInt32(u,_,!0);else if(t===ut.UNSIGNED_INT)c.setUint32(u,_,!0);else if(t===ut.SHORT)c.setInt16(u,_,!0);else if(t===ut.UNSIGNED_SHORT)c.setUint16(u,_,!0);else if(t===ut.BYTE)c.setInt8(u,_);else if(t===ut.UNSIGNED_BYTE)c.setUint8(u,_);u+=o}if(u%a!==0)u+=a-u%a}let h={buffer:this.processBuffer(c.buffer),byteOffset:this.byteOffset,byteLength:l};if(s!==void 0)h.target=s;if(s===ut.ARRAY_BUFFER)h.byteStride=a;return this.byteOffset+=l,r.bufferViews.push(h),{id:r.bufferViews.length-1,byteLength:0}}processBufferViewImage(e){let t=this,n=t.json;if(!n.bufferViews)n.bufferViews=[];return new Promise(function(i){let s=new FileReader;s.readAsArrayBuffer(e),s.onloadend=function(){let r=Ju(s.result),o={buffer:t.processBuffer(r),byteOffset:t.byteOffset,byteLength:r.byteLength};t.byteOffset+=r.byteLength,i(n.bufferViews.push(o)-1)}})}processAccessor(e,t,n,i){let s=this.json,r={1:"SCALAR",2:"VEC2",3:"VEC3",4:"VEC4",9:"MAT3",16:"MAT4"},o;if(e.array.constructor===Float32Array)o=ut.FLOAT;else if(e.array.constructor===Int32Array)o=ut.INT;else if(e.array.constructor===Uint32Array)o=ut.UNSIGNED_INT;else if(e.array.constructor===Int16Array)o=ut.SHORT;else if(e.array.constructor===Uint16Array)o=ut.UNSIGNED_SHORT;else if(e.array.constructor===Int8Array)o=ut.BYTE;else if(e.array.constructor===Uint8Array)o=ut.UNSIGNED_BYTE;else throw Error("THREE.GLTFExporter: Unsupported bufferAttribute component type: "+e.array.constructor.name);if(n===void 0)n=0;if(i===void 0||i===1/0)i=e.count;if(i===0)return null;let a=jb(e,n,i),l;if(t!==void 0)l=e===t.index?ut.ELEMENT_ARRAY_BUFFER:ut.ARRAY_BUFFER;let c=this.processBufferView(e,o,n,i,l),u={bufferView:c.id,byteOffset:c.byteOffset,componentType:o,count:i,max:a.max,min:a.min,type:r[e.itemSize]};if(e.normalized===!0)u.normalized=!0;if(!s.accessors)s.accessors=[];return s.accessors.push(u)-1}processImage(e,t,n,i="image/png"){if(e!==null){let s=this,{cache:r,json:o,options:a,pending:l}=s;if(!r.images.has(e))r.images.set(e,{});let c=r.images.get(e),u=i+":flipY/"+n.toString();if(c[u]!==void 0)return c[u];if(!o.images)o.images=[];let h={mimeType:i},d=Qu();d.width=Math.min(e.width,a.maxTextureSize),d.height=Math.min(e.height,a.maxTextureSize);let f=d.getContext("2d",{willReadFrequently:!0});if(n===!0)f.translate(0,d.height),f.scale(1,-1);if(e.data!==void 0){if(t!==Qn)console.error("GLTFExporter: Only RGBAFormat is supported.",t);if(e.width>a.maxTextureSize||e.height>a.maxTextureSize)console.warn("GLTFExporter: Image size is bigger than maxTextureSize",e);let _=new Uint8ClampedArray(e.height*e.width*4);for(let m=0;m<_.length;m+=4)_[m+0]=e.data[m+0],_[m+1]=e.data[m+1],_[m+2]=e.data[m+2],_[m+3]=e.data[m+3];f.putImageData(new ImageData(_,e.width,e.height),0,0)}else if(typeof HTMLImageElement<"u"&&e instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&e instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&e instanceof ImageBitmap||typeof OffscreenCanvas<"u"&&e instanceof OffscreenCanvas)f.drawImage(e,0,0,d.width,d.height);else throw Error("THREE.GLTFExporter: Invalid image type. Use HTMLImageElement, HTMLCanvasElement, ImageBitmap or OffscreenCanvas.");if(a.binary===!0)l.push(Kb(d,i).then((_)=>s.processBufferViewImage(_)).then((_)=>{h.bufferView=_}));else h.uri=Jr.getDataURL(d,i);let p=o.images.push(h)-1;return c[u]=p,p}else throw Error("THREE.GLTFExporter: No valid image data found. Unable to process texture.")}processSampler(e){let t=this.json;if(!t.samplers)t.samplers=[];let n={magFilter:Fn[e.magFilter],minFilter:Fn[e.minFilter],wrapS:Fn[e.wrapS],wrapT:Fn[e.wrapT]};return t.samplers.push(n)-1}async processTextureAsync(e){let n=this.options,i=this.cache,s=this.json;if(i.textures.has(e))return i.textures.get(e);if(!s.textures)s.textures=[];if(e instanceof Rs)e=await this.decompressTextureAsync(e,n.maxTextureSize);let r=e.userData.mimeType,o=this.processImage(e.image,e.format,e.flipY,r),a={sampler:this.processSampler(e)};if(r==="image/webp")a.extensions=a.extensions||{},a.extensions.EXT_texture_webp={source:o},this.extensionsUsed.EXT_texture_webp=!0,this.extensionsRequired.EXT_texture_webp=!0;else a.source=o;if(e.name)a.name=e.name;await this._invokeAllAsync(async function(c){c.writeTexture&&await c.writeTexture(e,a)});let l=s.textures.push(a)-1;return i.textures.set(e,l),l}async processMaterialAsync(e,t){let n=this.cache,i=this.json,s=t!==void 0&&t.hasAttribute("tangent"),r=e.normalMap?e.uuid+":"+s:e.uuid;if(n.materials.has(r))return n.materials.get(r);if(e.isShaderMaterial)return console.warn("GLTFExporter: THREE.ShaderMaterial not supported."),null;if(!i.materials)i.materials=[];let o={pbrMetallicRoughness:{}};if(e.isMeshStandardMaterial!==!0&&e.isMeshBasicMaterial!==!0)console.warn("GLTFExporter: Use MeshStandardMaterial or MeshBasicMaterial for best results.");let a=e.color.toArray().concat([e.opacity]);if(!Oi(a,[1,1,1,1]))o.pbrMetallicRoughness.baseColorFactor=a;if(e.isMeshStandardMaterial)o.pbrMetallicRoughness.metallicFactor=e.metalness,o.pbrMetallicRoughness.roughnessFactor=e.roughness;else o.pbrMetallicRoughness.metallicFactor=0,o.pbrMetallicRoughness.roughnessFactor=1;if(e.metalnessMap||e.roughnessMap){let c=await this.buildMetalRoughTextureAsync(e.metalnessMap,e.roughnessMap),u={index:await this.processTextureAsync(c),texCoord:c.channel};this.applyTextureTransform(u,c),o.pbrMetallicRoughness.metallicRoughnessTexture=u}if(e.map){let c={index:await this.processTextureAsync(e.map),texCoord:e.map.channel};this.applyTextureTransform(c,e.map),o.pbrMetallicRoughness.baseColorTexture=c}if(e.emissive){let c=e.emissive;if(Math.max(c.r,c.g,c.b)>0)o.emissiveFactor=e.emissive.toArray();if(e.emissiveMap){let h={index:await this.processTextureAsync(e.emissiveMap),texCoord:e.emissiveMap.channel};this.applyTextureTransform(h,e.emissiveMap),o.emissiveTexture=h}}if(e.normalMap){let c=e.normalScale,u=c.x<0,h=s?c.y<0:c.y>0,d=e.normalMap;if(u||h){if(n.normalMaps.has(e.normalMap)===!1)n.normalMaps.set(e.normalMap,{});let p=n.normalMaps.get(e.normalMap),_=`${u}:${h}`;if(p[_]===void 0)p[_]=await this.buildNormalMapTextureAsync(e.normalMap,u,h);d=p[_]}let f={index:await this.processTextureAsync(d),texCoord:e.normalMap.channel};if(Math.abs(c.x)!==1)f.scale=Math.abs(c.x);this.applyTextureTransform(f,e.normalMap),o.normalTexture=f}if(e.aoMap){let c={index:await this.processTextureAsync(e.aoMap),texCoord:e.aoMap.channel};if(e.aoMapIntensity!==1)c.strength=e.aoMapIntensity;this.applyTextureTransform(c,e.aoMap),o.occlusionTexture=c}if(e.transparent)o.alphaMode="BLEND";else if(e.alphaTest>0)o.alphaMode="MASK",o.alphaCutoff=e.alphaTest;if(e.side===Kt)o.doubleSided=!0;if(e.name!=="")o.name=e.name;this.serializeUserData(e,o),await this._invokeAllAsync(async function(c){c.writeMaterialAsync&&await c.writeMaterialAsync(e,o)});let l=i.materials.push(o)-1;return n.materials.set(r,l),l}async processMeshAsync(e){let t=this.cache,n=this.json,i=[e.geometry.uuid];if(Array.isArray(e.material))for(let b=0,y=e.material.length;b<y;b++)i.push(e.material[b].uuid);else i.push(e.material.uuid);let s=i.join(":");if(t.meshes.has(s))return t.meshes.get(s);let r=e.geometry,o;if(e.isLineSegments)o=ut.LINES;else if(e.isLineLoop)o=ut.LINE_LOOP;else if(e.isLine)o=ut.LINE_STRIP;else if(e.isPoints)o=ut.POINTS;else o=e.material.wireframe?ut.LINES:ut.TRIANGLES;let a={},l={},c=[],u=[],h={uv:"TEXCOORD_0",uv1:"TEXCOORD_1",uv2:"TEXCOORD_2",uv3:"TEXCOORD_3",color:"COLOR_0",skinWeight:"WEIGHTS_0",skinIndex:"JOINTS_0"},d=r.getAttribute("normal");if(d!==void 0&&!this.isNormalizedNormalAttribute(d))console.warn("THREE.GLTFExporter: Creating normalized normal attribute from the non-normalized one."),r.setAttribute("normal",this.createNormalizedNormalAttribute(d));let f=null;for(let b in r.attributes){if(b.slice(0,5)==="morph")continue;let y=r.attributes[b];if(b=h[b]||b.toUpperCase(),!/^(POSITION|NORMAL|TANGENT|TEXCOORD_\d+|COLOR_\d+|JOINTS_\d+|WEIGHTS_\d+)$/.test(b)&&!b.startsWith("_"))b="_"+b;if(t.attributes.has(this.getUID(y))){l[b]=t.attributes.get(this.getUID(y));continue}f=null;let S=y.array;if(b==="JOINTS_0"&&!(S instanceof Uint16Array)&&!(S instanceof Uint8Array))console.warn('GLTFExporter: Attribute "skinIndex" converted to type UNSIGNED_SHORT.'),f=Fi.Utils.toTypedBufferAttribute(y,Uint16Array);else if((S instanceof Uint32Array||S instanceof Int32Array)&&!b.startsWith("_"))console.warn(`GLTFExporter: Attribute "${b}" converted to type FLOAT.`),f=Fi.Utils.toTypedBufferAttribute(y,Float32Array);let x=this.processAccessor(f||y,r);if(x!==null){if(!b.startsWith("_"))this.detectMeshQuantization(b,y);l[b]=x,t.attributes.set(this.getUID(y),x)}}if(d!==void 0)r.setAttribute("normal",d);if(Object.keys(l).length===0)return null;if(e.morphTargetInfluences!==void 0&&e.morphTargetInfluences.length>0){let b=[],y=[],v={};if(e.morphTargetDictionary!==void 0)for(let S in e.morphTargetDictionary)v[e.morphTargetDictionary[S]]=S;for(let S=0;S<e.morphTargetInfluences.length;++S){let x={},E=!1;for(let R in r.morphAttributes){if(R!=="position"&&R!=="normal"){if(!E)console.warn("GLTFExporter: Only POSITION and NORMAL morph are supported."),E=!0;continue}let U=r.morphAttributes[R][S],P=R.toUpperCase(),B=r.attributes[R];if(t.attributes.has(this.getUID(U,!0))){x[P]=t.attributes.get(this.getUID(U,!0));continue}let J=U.clone();if(!r.morphTargetsRelative)for(let I=0,ee=U.count;I<ee;I++)for(let K=0;K<U.itemSize;K++){if(K===0)J.setX(I,U.getX(I)-B.getX(I));if(K===1)J.setY(I,U.getY(I)-B.getY(I));if(K===2)J.setZ(I,U.getZ(I)-B.getZ(I));if(K===3)J.setW(I,U.getW(I)-B.getW(I))}x[P]=this.processAccessor(J,r),t.attributes.set(this.getUID(B,!0),x[P])}if(u.push(x),b.push(e.morphTargetInfluences[S]),e.morphTargetDictionary!==void 0)y.push(v[S])}if(a.weights=b,y.length>0)a.extras={},a.extras.targetNames=y}let p=Array.isArray(e.material);if(p&&r.groups.length===0)return null;let _=!1;if(p&&r.index===null){let b=[];for(let y=0,v=r.attributes.position.count;y<v;y++)b[y]=y;r.setIndex(b),_=!0}let m=p?e.material:[e.material],g=p?r.groups:[{materialIndex:0,start:void 0,count:void 0}];for(let b=0,y=g.length;b<y;b++){let v={mode:o,attributes:l};if(this.serializeUserData(r,v),u.length>0)v.targets=u;if(r.index!==null){let x=this.getUID(r.index);if(g[b].start!==void 0||g[b].count!==void 0)x+=":"+g[b].start+":"+g[b].count;if(t.attributes.has(x))v.indices=t.attributes.get(x);else v.indices=this.processAccessor(r.index,r,g[b].start,g[b].count),t.attributes.set(x,v.indices);if(v.indices===null)delete v.indices}let S=await this.processMaterialAsync(m[g[b].materialIndex],r);if(S!==null)v.material=S;c.push(v)}if(_===!0)r.setIndex(null);if(a.primitives=c,!n.meshes)n.meshes=[];await this._invokeAllAsync(function(b){b.writeMesh&&b.writeMesh(e,a)});let M=n.meshes.push(a)-1;return t.meshes.set(s,M),M}detectMeshQuantization(e,t){if(this.extensionsUsed[Ku])return;let n=void 0;switch(t.array.constructor){case Int8Array:n="byte";break;case Uint8Array:n="unsigned byte";break;case Int16Array:n="short";break;case Uint16Array:n="unsigned short";break;default:return}if(t.normalized)n+=" normalized";let i=e.split("_",1)[0];if(Jm[i]&&Jm[i].includes(n))this.extensionsUsed[Ku]=!0,this.extensionsRequired[Ku]=!0}processCamera(e){let t=this.json;if(!t.cameras)t.cameras=[];let n=e.isOrthographicCamera,i={type:n?"orthographic":"perspective"};if(n)i.orthographic={xmag:e.right,ymag:e.top,zfar:e.far<=0?0.001:e.far,znear:e.near<0?0:e.near};else i.perspective={aspectRatio:e.aspect,yfov:Ve.degToRad(e.fov),zfar:e.far<=0?0.001:e.far,znear:e.near<0?0:e.near};if(e.name!=="")i.name=e.type;return t.cameras.push(i)-1}processAnimation(e,t){let n=this.json,i=this.nodeMap;if(!n.animations)n.animations=[];e=Fi.Utils.mergeMorphTargetTracks(e.clone(),t);let s=e.tracks,r=[],o=[];for(let l=0;l<s.length;++l){let c=s[l],u=pt.parseTrackName(c.name),h=pt.findNode(t,u.nodeName),d=Qm[u.propertyName];if(u.objectName==="bones")if(h.isSkinnedMesh===!0)h=h.skeleton.getBoneByName(u.objectIndex);else h=void 0;if(!h||!d){console.warn('THREE.GLTFExporter: Could not export animation track "%s".',c.name);continue}let f=1,p=c.values.length/c.times.length;if(d===Qm.morphTargetInfluences)p/=h.morphTargetInfluences.length;let _;if(c.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline===!0)_="CUBICSPLINE",p/=3;else if(c.getInterpolation()===$r)_="STEP";else _="LINEAR";o.push({input:this.processAccessor(new Oe(c.times,f)),output:this.processAccessor(new Oe(c.values,p)),interpolation:_}),r.push({sampler:o.length-1,target:{node:i.get(h),path:d}})}let a={name:e.name||"clip_"+n.animations.length,samplers:o,channels:r};return this.serializeUserData(e,a),n.animations.push(a),n.animations.length-1}processSkin(e){let t=this.json,n=this.nodeMap,i=t.nodes[n.get(e)],s=e.skeleton;if(s===void 0)return null;let r=e.skeleton.bones[0];if(r===void 0)return null;let o=[],a=new Float32Array(s.bones.length*16),l=new Re;for(let u=0;u<s.bones.length;++u)o.push(n.get(s.bones[u])),l.copy(s.boneInverses[u]),l.multiply(e.bindMatrix).toArray(a,u*16);if(t.skins===void 0)t.skins=[];return t.skins.push({inverseBindMatrices:this.processAccessor(new Oe(a,16)),joints:o,skeleton:n.get(r)}),i.skin=t.skins.length-1}async processNodeAsync(e){let t=this.json,n=this.options,i=this.nodeMap;if(!t.nodes)t.nodes=[];if(e.pivot!==null)return await this._processNodeWithPivotAsync(e);let s={};if(n.trs){let o=e.quaternion.toArray(),a=e.position.toArray(),l=e.scale.toArray();if(!Oi(o,[0,0,0,1]))s.rotation=o;if(!Oi(a,[0,0,0]))s.translation=a;if(!Oi(l,[1,1,1]))s.scale=l}else{if(e.matrixAutoUpdate)e.updateMatrix();if($b(e.matrix)===!1)s.matrix=e.matrix.elements}if(e.name!=="")s.name=String(e.name);if(this.serializeUserData(e,s),e.isMesh||e.isLine||e.isPoints){let o=await this.processMeshAsync(e);if(o!==null)s.mesh=o}else if(e.isCamera)s.camera=this.processCamera(e);if(e.isSkinnedMesh)this.skins.push(e);let r=t.nodes.push(s)-1;if(i.set(e,r),e.children.length>0){let o=[];for(let a=0,l=e.children.length;a<l;a++){let c=e.children[a];if(c.visible||n.onlyVisible===!1){let u=await this.processNodeAsync(c);if(u!==null)o.push(u)}}if(o.length>0)s.children=o}return await this._invokeAllAsync(function(o){o.writeNode&&o.writeNode(e,s)}),r}async _processNodeWithPivotAsync(e){let t=this.json,n=this.options,i=this.nodeMap,s=e.pivot,r={},o=e.quaternion.toArray(),a=[e.position.x+s.x,e.position.y+s.y,e.position.z+s.z],l=e.scale.toArray();if(!Oi(o,[0,0,0,1]))r.rotation=o;if(!Oi(a,[0,0,0]))r.translation=a;if(!Oi(l,[1,1,1]))r.scale=l;if(r.extras={pivot:s.toArray()},e.name!=="")r.name=String(e.name);this.serializeUserData(e,r);let c=t.nodes.push(r)-1;i.set(e,c);let u={},h=[-s.x,-s.y,-s.z];if(!Oi(h,[0,0,0]))u.translation=h;if(e.isMesh||e.isLine||e.isPoints){let p=await this.processMeshAsync(e);if(p!==null)u.mesh=p}else if(e.isCamera)u.camera=this.processCamera(e);if(e.isSkinnedMesh)this.skins.push(e);let f=[t.nodes.push(u)-1];if(e.children.length>0){let p=[];for(let _=0,m=e.children.length;_<m;_++){let g=e.children[_];if(g.visible||n.onlyVisible===!1){let M=await this.processNodeAsync(g);if(M!==null)p.push(M)}}if(p.length>0)u.children=p}return r.children=f,await this._invokeAllAsync(function(p){p.writeNode&&p.writeNode(e,r)}),c}async processSceneAsync(e){let t=this.json,n=this.options;if(!t.scenes)t.scenes=[],t.scene=0;let i={};if(e.name!=="")i.name=e.name;t.scenes.push(i);let s=[];for(let r=0,o=e.children.length;r<o;r++){let a=e.children[r];if(a.visible||n.onlyVisible===!1){let l=await this.processNodeAsync(a);if(l!==null)s.push(l)}}if(s.length>0)i.nodes=s;this.serializeUserData(e,i)}async processObjectsAsync(e){let t=new ei;t.name="AuxScene";for(let n=0;n<e.length;n++)t.children.push(e[n]);await this.processSceneAsync(t)}async processInputAsync(e){let t=this.options;e=e instanceof Array?e:[e],await this._invokeAllAsync(function(i){i.beforeParse&&i.beforeParse(e)});let n=[];for(let i=0;i<e.length;i++)if(e[i]instanceof ei)await this.processSceneAsync(e[i]);else n.push(e[i]);if(n.length>0)await this.processObjectsAsync(n);for(let i=0;i<this.skins.length;++i)this.processSkin(this.skins[i]);if(e.length===1)for(let i=0;i<t.animations.length;++i)this.processAnimation(t.animations[i],e[0]);else for(let i=0;i<e.length;i++){let s=t.animations[i]||[];for(let r=0;r<s.length;++r)this.processAnimation(s[r],e[i])}await this._invokeAllAsync(function(i){i.afterParse&&i.afterParse(e)})}async _invokeAllAsync(e){for(let t=0,n=this.plugins.length;t<n;t++)await e(this.plugins[t])}}class sg{constructor(e){this.writer=e,this.name="KHR_lights_punctual"}writeNode(e,t){if(!e.isLight)return;if(!e.isDirectionalLight&&!e.isPointLight&&!e.isSpotLight){console.warn("THREE.GLTFExporter: Only directional, point, and spot lights are supported.",e);return}let n=this.writer,{json:i,extensionsUsed:s}=n,r={};if(e.name)r.name=e.name;if(r.color=e.color.toArray(),r.intensity=e.intensity,e.isDirectionalLight)r.type="directional";else if(e.isPointLight){if(r.type="point",e.distance>0)r.range=e.distance}else if(e.isSpotLight){if(r.type="spot",e.distance>0)r.range=e.distance;r.spot={},r.spot.innerConeAngle=(1-e.penumbra)*e.angle,r.spot.outerConeAngle=e.angle}if(e.decay!==void 0&&e.decay!==2)console.warn("THREE.GLTFExporter: Light decay may be lost. glTF is physically-based, and expects light.decay=2.");if(e.target&&(e.target.parent!==e||e.target.position.x!==0||e.target.position.y!==0||e.target.position.z!==-1))console.warn("THREE.GLTFExporter: Light direction may be lost. For best results, make light.target a child of the light with position 0,0,-1.");if(!s[this.name])i.extensions=i.extensions||{},i.extensions[this.name]={lights:[]},s[this.name]=!0;let o=i.extensions[this.name].lights;o.push(r),t.extensions=t.extensions||{},t.extensions[this.name]={light:o.length-1}}}class rg{constructor(e){this.writer=e,this.name="KHR_materials_unlit"}async writeMaterialAsync(e,t){if(!e.isMeshBasicMaterial)return;let i=this.writer.extensionsUsed;t.extensions=t.extensions||{},t.extensions[this.name]={},i[this.name]=!0,t.pbrMetallicRoughness.metallicFactor=0,t.pbrMetallicRoughness.roughnessFactor=0.9}}class og{constructor(e){this.writer=e,this.name="KHR_materials_clearcoat"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.clearcoat===0)return;let n=this.writer,i=n.extensionsUsed,s={};if(s.clearcoatFactor=e.clearcoat,e.clearcoatMap){let r={index:await n.processTextureAsync(e.clearcoatMap),texCoord:e.clearcoatMap.channel};n.applyTextureTransform(r,e.clearcoatMap),s.clearcoatTexture=r}if(s.clearcoatRoughnessFactor=e.clearcoatRoughness,e.clearcoatRoughnessMap){let r={index:await n.processTextureAsync(e.clearcoatRoughnessMap),texCoord:e.clearcoatRoughnessMap.channel};n.applyTextureTransform(r,e.clearcoatRoughnessMap),s.clearcoatRoughnessTexture=r}if(e.clearcoatNormalMap){let r={index:await n.processTextureAsync(e.clearcoatNormalMap),texCoord:e.clearcoatNormalMap.channel};if(e.clearcoatNormalScale.x!==1)r.scale=e.clearcoatNormalScale.x;n.applyTextureTransform(r,e.clearcoatNormalMap),s.clearcoatNormalTexture=r}t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class ag{constructor(e){this.writer=e,this.name="KHR_materials_dispersion"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.dispersion===0)return;let i=this.writer.extensionsUsed,s={};s.dispersion=e.dispersion,t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class lg{constructor(e){this.writer=e,this.name="KHR_materials_iridescence"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.iridescence===0)return;let n=this.writer,i=n.extensionsUsed,s={};if(s.iridescenceFactor=e.iridescence,e.iridescenceMap){let r={index:await n.processTextureAsync(e.iridescenceMap),texCoord:e.iridescenceMap.channel};n.applyTextureTransform(r,e.iridescenceMap),s.iridescenceTexture=r}if(s.iridescenceIor=e.iridescenceIOR,s.iridescenceThicknessMinimum=e.iridescenceThicknessMinimum,s.iridescenceThicknessMaximum=e.iridescenceThicknessMaximum,e.iridescenceThicknessMap){let r={index:await n.processTextureAsync(e.iridescenceThicknessMap),texCoord:e.iridescenceThicknessMap.channel};n.applyTextureTransform(r,e.iridescenceThicknessMap),s.iridescenceThicknessTexture=r}t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class cg{constructor(e){this.writer=e,this.name="KHR_materials_transmission"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.transmission===0)return;let n=this.writer,i=n.extensionsUsed,s={};if(s.transmissionFactor=e.transmission,e.transmissionMap){let r={index:await n.processTextureAsync(e.transmissionMap),texCoord:e.transmissionMap.channel};n.applyTextureTransform(r,e.transmissionMap),s.transmissionTexture=r}t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class ug{constructor(e){this.writer=e,this.name="KHR_materials_volume"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.transmission===0)return;let n=this.writer,i=n.extensionsUsed,s={};if(s.thicknessFactor=e.thickness,e.thicknessMap){let r={index:await n.processTextureAsync(e.thicknessMap),texCoord:e.thicknessMap.channel};n.applyTextureTransform(r,e.thicknessMap),s.thicknessTexture=r}if(e.attenuationDistance!==1/0)s.attenuationDistance=e.attenuationDistance;s.attenuationColor=e.attenuationColor.toArray(),t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class hg{constructor(e){this.writer=e,this.name="KHR_materials_ior"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.ior===1.5)return;let i=this.writer.extensionsUsed,s={};s.ior=e.ior,t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class dg{constructor(e){this.writer=e,this.name="KHR_materials_specular"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.specularIntensity===1&&e.specularColor.equals(Gb)&&!e.specularIntensityMap&&!e.specularColorMap)return;let n=this.writer,i=n.extensionsUsed,s={};if(e.specularIntensityMap){let r={index:await n.processTextureAsync(e.specularIntensityMap),texCoord:e.specularIntensityMap.channel};n.applyTextureTransform(r,e.specularIntensityMap),s.specularTexture=r}if(e.specularColorMap){let r={index:await n.processTextureAsync(e.specularColorMap),texCoord:e.specularColorMap.channel};n.applyTextureTransform(r,e.specularColorMap),s.specularColorTexture=r}s.specularFactor=e.specularIntensity,s.specularColorFactor=e.specularColor.toArray(),t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class fg{constructor(e){this.writer=e,this.name="KHR_materials_sheen"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.sheen==0)return;let n=this.writer,i=n.extensionsUsed,s={};if(e.sheenRoughnessMap){let r={index:await n.processTextureAsync(e.sheenRoughnessMap),texCoord:e.sheenRoughnessMap.channel};n.applyTextureTransform(r,e.sheenRoughnessMap),s.sheenRoughnessTexture=r}if(e.sheenColorMap){let r={index:await n.processTextureAsync(e.sheenColorMap),texCoord:e.sheenColorMap.channel};n.applyTextureTransform(r,e.sheenColorMap),s.sheenColorTexture=r}s.sheenRoughnessFactor=e.sheenRoughness,s.sheenColorFactor=e.sheenColor.toArray(),t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class pg{constructor(e){this.writer=e,this.name="KHR_materials_anisotropy"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.anisotropy==0)return;let n=this.writer,i=n.extensionsUsed,s={};if(e.anisotropyMap){let r={index:await n.processTextureAsync(e.anisotropyMap)};n.applyTextureTransform(r,e.anisotropyMap),s.anisotropyTexture=r}s.anisotropyStrength=e.anisotropy,s.anisotropyRotation=e.anisotropyRotation,t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class mg{constructor(e){this.writer=e,this.name="KHR_materials_emissive_strength"}async writeMaterialAsync(e,t){if(!e.isMeshStandardMaterial||e.emissiveIntensity===1)return;let i=this.writer.extensionsUsed,s={};s.emissiveStrength=e.emissiveIntensity,t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class gg{constructor(e){this.writer=e,this.name="EXT_materials_bump"}async writeMaterialAsync(e,t){if(!e.isMeshStandardMaterial||e.bumpScale===1&&!e.bumpMap)return;let n=this.writer,i=n.extensionsUsed,s={};if(e.bumpMap){let r={index:await n.processTextureAsync(e.bumpMap),texCoord:e.bumpMap.channel};n.applyTextureTransform(r,e.bumpMap),s.bumpTexture=r}s.bumpFactor=e.bumpScale,t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class _g{constructor(e){this.writer=e,this.name="EXT_mesh_gpu_instancing"}writeNode(e,t){if(!e.isInstancedMesh)return;let n=this.writer,i=e,s=new Float32Array(i.count*3),r=new Float32Array(i.count*4),o=new Float32Array(i.count*3),a=new Re,l=new A,c=new ye,u=new A;for(let d=0;d<i.count;d++)i.getMatrixAt(d,a),a.decompose(l,c,u),l.toArray(s,d*3),c.toArray(r,d*4),u.toArray(o,d*3);let h={TRANSLATION:n.processAccessor(new Oe(s,3)),ROTATION:n.processAccessor(new Oe(r,4)),SCALE:n.processAccessor(new Oe(o,3))};if(i.instanceColor)h._COLOR_0=n.processAccessor(i.instanceColor);t.extensions=t.extensions||{},t.extensions[this.name]={attributes:h},n.extensionsUsed[this.name]=!0,n.extensionsRequired[this.name]=!0}}Fi.Utils={insertKeyframe:function(e,t){let i=e.getValueSize(),s=new e.TimeBufferType(e.times.length+1),r=new e.ValueBufferType(e.values.length+i),o=e.createInterpolant(new e.ValueBufferType(i)),a;if(e.times.length===0){s[0]=t;for(let l=0;l<i;l++)r[l]=0;a=0}else if(t<e.times[0]){if(Math.abs(e.times[0]-t)<0.001)return 0;s[0]=t,s.set(e.times,1),r.set(o.evaluate(t),0),r.set(e.values,i),a=0}else if(t>e.times[e.times.length-1]){if(Math.abs(e.times[e.times.length-1]-t)<0.001)return e.times.length-1;s[s.length-1]=t,s.set(e.times,0),r.set(e.values,0),r.set(o.evaluate(t),e.values.length),a=s.length-1}else for(let l=0;l<e.times.length;l++){if(Math.abs(e.times[l]-t)<0.001)return l;if(e.times[l]<t&&e.times[l+1]>t){s.set(e.times.slice(0,l+1),0),s[l+1]=t,s.set(e.times.slice(l+1),l+2),r.set(e.values.slice(0,(l+1)*i),0),r.set(o.evaluate(t),(l+1)*i),r.set(e.values.slice((l+1)*i),(l+2)*i),a=l+1;break}}return e.times=s,e.values=r,a},mergeMorphTargetTracks:function(e,t){let n=[],i={},s=e.tracks;for(let r=0;r<s.length;++r){let o=s[r],a=pt.parseTrackName(o.name),l=pt.findNode(t,a.nodeName);if(a.propertyName!=="morphTargetInfluences"||a.propertyIndex===void 0){n.push(o);continue}if(o.createInterpolant!==o.InterpolantFactoryMethodDiscrete&&o.createInterpolant!==o.InterpolantFactoryMethodLinear){if(o.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline)throw Error("THREE.GLTFExporter: Cannot merge tracks with glTF CUBICSPLINE interpolation.");console.warn("THREE.GLTFExporter: Morph target interpolation mode not yet supported. Using LINEAR instead."),o=o.clone(),o.setInterpolation(gr)}let c=l.morphTargetInfluences.length,u=l.morphTargetDictionary[a.propertyIndex];if(u===void 0)throw Error("THREE.GLTFExporter: Morph target name not found: "+a.propertyIndex);let h;if(i[l.uuid]===void 0){h=o.clone();let f=new h.ValueBufferType(c*h.times.length);for(let p=0;p<h.times.length;p++)f[p*c+u]=h.values[p];h.name=(a.nodeName||"")+".morphTargetInfluences",h.values=f,i[l.uuid]=h,n.push(h);continue}let d=o.createInterpolant(new o.ValueBufferType(1));h=i[l.uuid];for(let f=0;f<h.times.length;f++)h.values[f*c+u]=d.evaluate(h.times[f]);for(let f=0;f<o.times.length;f++){let p=this.insertKeyframe(h,o.times[f]);h.values[p*c+u]=o.values[f]}}return e.tracks=n,e},toTypedBufferAttribute:function(e,t){let n=new Oe(new t(e.count*e.itemSize),e.itemSize,!1);if(!e.normalized&&!e.isInterleavedBufferAttribute)return n.array.set(e.array),n;for(let i=0,s=e.count;i<s;i++)for(let r=0;r<e.itemSize;r++)n.setComponent(i,r,e.getComponent(i,r));return n}};var xg=Ve.degToRad(62),nl=(e)=>new A(e*Math.cos(xg),-Math.sin(xg),0),Jb={hips:[null,new A(0,0.17,0)],spine:["hips",new A(0,0.045,0)],chest:["spine",new A(0,0.06,0)],neck:["chest",new A(0,0.055,0)],head:["neck",new A(0,0.035,0)],leftShoulder:["chest",new A(0.025,0.04,0)],rightShoulder:["chest",new A(-0.025,0.04,0)],leftUpperArm:["leftShoulder",new A(0.06,0,0)],rightUpperArm:["rightShoulder",new A(-0.06,0,0)],leftLowerArm:["leftUpperArm",nl(1).multiplyScalar(0.085)],rightLowerArm:["rightUpperArm",nl(-1).multiplyScalar(0.085)],leftHand:["leftLowerArm",nl(1).multiplyScalar(0.075)],rightHand:["rightLowerArm",nl(-1).multiplyScalar(0.075)],leftUpperLeg:["hips",new A(0.045,-0.015,0)],rightUpperLeg:["hips",new A(-0.045,-0.015,0)],leftLowerLeg:["leftUpperLeg",new A(0,-0.075,0)],rightLowerLeg:["rightUpperLeg",new A(0,-0.075,0)],leftFoot:["leftLowerLeg",new A(0,-0.068,0)],rightFoot:["rightLowerLeg",new A(0,-0.068,0)]},So=0.14,al=0.12,Qb=0.05,il=0.012,sl=0.024,rl=0.03,eT=-0.062;function tT(e,t,n){return[e,al+t,Math.sqrt(Math.max(0,So*So-e*e-t*t))+n]}function nT(e=40,t=3){let n=[[0,0]],i=[];for(let r=1;r<=t;r++)for(let o=0;o<e;o++){let a=o/e*Math.PI*2,l=r/t;n.push([Math.cos(a)*l,Math.sin(a)*l])}let s=(r,o)=>r===0?0:1+(r-1)*e+o%e;for(let r=0;r<e;r++)i.push(s(0,0),s(1,r),s(1,r+1));for(let r=1;r<t;r++)for(let o=0;o<e;o++)i.push(s(r,o),s(r+1,o),s(r+1,o+1),s(r,o),s(r+1,o+1),s(r,o+1));return{unit:n,tris:i}}function ol(e,t,n,i,s){let r=nT(),o=new Ke,a=(c)=>new yt(r.unit.flatMap((u,h)=>tT(...c(u,h),i)),3);o.setAttribute("position",a(t)),o.setIndex(r.tris),o.morphAttributes.position=Object.entries(n).map(([c,u])=>{let h=a(u);return h.name=c,h}),o.computeVertexNormals();let l=new Rt(o,s);return l.name=e,l.updateMorphTargets(),l}var th=()=>new jt({color:"#171a22"}),iT=()=>new jt({color:"#ffffff"});function yg(e){let t=e==="L"?1:-1,n=t*Qb,i=(p,_=0,m=0,g=1)=>([M,b])=>{let[y,v]=p(M,b);return[n+_+y*sl*g,il+m+v*rl*g]},s=(p)=>(1-t*p)/2,r={blink:i((p,_)=>[p*1.05,_*0.08-0.25*(1-p*p)]),lookLeft:i((p,_)=>[p,_],0.012),lookRight:i((p,_)=>[p,_],-0.012),lookUp:i((p,_)=>[p,_],0,0.01),lookDown:i((p,_)=>[p,_],0,-0.01),happy:i((p,_)=>[p*1.05,_<0?_*0.1+0.05:_*0.6+0.05]),relaxed:i((p,_)=>[p,_>0?_*0.1-0.2:_*0.85-0.2]),sad:i((p,_)=>[p,_>0?_*0.6-0.7*(1-s(p))*_:_*0.8]),angry:i((p,_)=>[p,_>0?_*0.6-0.9*s(p)*_:_*0.7]),surprised:i((p,_)=>[p,_],0,0.004,1.25)},o=-0.32,a=0.38,l=0.28,c=(p,_=1)=>([m,g],M)=>{let b=-0.32+m*0.28*_,y=0.38+g*0.28*_,v=[n+b*sl,il+y*rl];if(!p)return v;let S=p([-0.32,0.38],M),x=[n+-0.32*sl,il+0.38*rl];return[v[0]+S[0]-x[0],v[1]+S[1]-x[1]]},u={};for(let[p,_]of Object.entries(r))u[p]=p==="blink"||p==="happy"?c(_,0):c(_);let h=il+rl+0.018,d=(p)=>([_,m])=>[n+_*sl*0.95,h+m*0.0035+p(_)],f={happy:d((p)=>0.006+0.004*(1-p*p)),relaxed:d(()=>-0.006),sad:d((p)=>0.014*s(p)-0.004),angry:d((p)=>-0.016*s(p)+0.002),surprised:d(()=>0.014)};return[ol(`Eye${e}`,i((p,_)=>[p,_]),r,0.002,th()),ol(`Glint${e}`,c(null),u,0.003,iT()),ol(`Brow${e}`,d(()=>0),f,0.002,th())]}var sT={aa:[0.024,0.022,0],ih:[0.034,0.009,0.003],ee:[0.036,0.011,0.004],oh:[0.02,0.019,0],ou:[0.014,0.014,0],happy:[0.036,0.007,0.014],sad:[0.026,0.004,-0.012],angry:[0.026,0.004,-0.007],relaxed:[0.03,0.004,0.008],surprised:[0.014,0.016,0]},rT=[0.03,0.0035,0.008];function oT(){let e=([n,i,s])=>([r,o])=>[r*n,eT+o*i+s*r*r],t=Object.fromEntries(Object.entries(sT).map(([n,i])=>[n,e(i)]));return ol("Mouth",e(rT),t,0.002,th())}var vg=0.011,eh=0.017;function Mg(e,t,n,i){let s=e.length(),r=new Cs(t,Math.max(0.001,s),4,12);r.translate(0,s/2,0);let o=new Rt(r,n);return o.quaternion.setFromUnitVectors(new A(0,1,0),e.clone().normalize()),o.name=i,o}function aT(e,t,n){let i=new Rt(new Ni(e,24,16),t);return i.name=n,i}function lT(){let e=new wt;e.name="SkeletonBuddy";let t=new Dn({color:"#e9e6df",roughness:0.55,metalness:0}),n=new Dn({color:"#f97316",emissive:"#7c2d12",roughness:0.4,metalness:0}),i=new Dn({color:"#ec4899",emissive:"#6b1a43",roughness:0.4,metalness:0}),s=new Map,r=(u)=>Jb[u]??(()=>{throw Error(`no rest position for ${u}`)})();for(let{vrm:u}of Xs){let[h,d]=r(u),f=new ot;f.name=u,f.position.copy(d),(h?s.get(h):e).add(f),s.set(u,f)}for(let{vrm:u}of Xs){let[h,d]=r(u),f=s.get(u);if(h)s.get(h).add(Mg(d,vg,t,`Stick_${h}_${u}`));let p=u==="leftHand"||u==="rightHand";f.add(aT(p?eh*1.5:u==="hips"?eh*1.25:eh,p?i:n,`Joint_${u}`))}for(let u of["leftFoot","rightFoot"])s.get(u).add(Mg(new A(0,-0.004,0.045),vg,t,`Toe_${u}`));let o=s.get("head"),a=new Rt(new Ni(So,48,32),new Dn({color:"#f4f2ec",roughness:0.6,metalness:0}));a.name="Skull",a.position.set(0,al,0),o.add(a);let l=new Rt(new ro(So*1.004,0.0028,8,96),n);l.name="HeadRing",l.position.set(0,al,0),o.add(l);let c=new wt;c.name="Face";for(let u of[...yg("L"),...yg("R"),oT()])c.add(u);return o.add(c),e}var cT={happy:[{morph:"happy"}],angry:[{morph:"angry"}],sad:[{morph:"sad"}],relaxed:[{morph:"relaxed"}],surprised:[{morph:"surprised"}],aa:[{morph:"aa"}],ih:[{morph:"ih"}],ee:[{morph:"ee"}],oh:[{morph:"oh"}],ou:[{morph:"ou"}],blink:[{morph:"blink"}],blinkLeft:[{morph:"blink",nodes:/L$/}],blinkRight:[{morph:"blink",nodes:/R$/}],lookUp:[{morph:"lookUp"}],lookDown:[{morph:"lookDown"}],lookLeft:[{morph:"lookLeft"}],lookRight:[{morph:"lookRight"}]};function uT(e){let n=new DataView(e).getUint32(12,!0),i=JSON.parse(new TextDecoder().decode(new Uint8Array(e,20,n))),s=new Uint8Array(e,20+n),r=(p)=>{let _=i.nodes.flatMap((m,g)=>m.name===p?[g]:[]);if(_.length!==1)throw Error(`node ${p}: ${_.length} matches`);return _[0]},o=(p)=>p.flatMap(({morph:_,nodes:m})=>i.nodes.flatMap((g,M)=>{if(g.mesh===void 0||m&&!m.test(g.name??""))return[];let b=i.meshes[g.mesh].extras?.targetNames?.indexOf(_)??-1;return b>=0?[{node:M,index:b,weight:1}]:[]})),a=Object.fromEntries(Object.entries(cT).map(([p,_])=>{let m=o(_);if(!m.length)throw Error(`no morph for ${p}`);return[p,{morphTargetBinds:m,isBinary:!1,overrideBlink:"none",overrideLookAt:"none",overrideMouth:"none"}]})),l={inputMaxValue:25,outputScale:1};i.extensionsUsed=[...new Set([...i.extensionsUsed??[],"VRMC_vrm"])],i.extensions={...i.extensions??{},VRMC_vrm:{specVersion:"1.0",meta:{name:"Skeleton buddy",version:"1.0",authors:["seeyourai"],licenseUrl:"https://vrm.dev/licenses/1.0/",otherLicenseUrl:"https://www.apache.org/licenses/LICENSE-2.0",avatarPermission:"everyone",commercialUsage:"corporation",creditNotation:"unnecessary",allowRedistribution:!0,modification:"allowModificationRedistribution",allowExcessivelyViolentUsage:!1,allowExcessivelySexualUsage:!1,allowPoliticalOrReligiousUsage:!1,allowAntisocialOrHateUsage:!1},humanoid:{humanBones:Object.fromEntries(Xs.map(({vrm:p})=>[p,{node:r(p)}]))},expressions:{preset:a,custom:{}},lookAt:{type:"expression",offsetFromHeadBone:[0,al,So],rangeMapHorizontalInner:l,rangeMapHorizontalOuter:l,rangeMapVerticalDown:l,rangeMapVerticalUp:l}}};let c=new TextEncoder().encode(JSON.stringify(i)),u=new Uint8Array(Math.ceil(c.length/4)*4).fill(32);u.set(c);let h=20+u.length+s.length,d=new Uint8Array(h),f=new DataView(d.buffer);return f.setUint32(0,1179937895,!0),f.setUint32(4,2,!0),f.setUint32(8,h,!0),f.setUint32(12,u.length,!0),f.setUint32(16,1313821514,!0),d.set(u,20),d.set(s,20+u.length),d.buffer}async function Sg(){let e=new ei;e.add(lT()),e.updateMatrixWorld(!0);let t=await new Fi().parseAsync(e,{binary:!0});return uT(t)}var ah=["#f97316","#ec4899"],sh=new Se(ah[0]),rh=new Se(ah[1]),Xn={rx:0.26,ry:0.24,rz:0.21,cy:0.05},oh=0.19,Bi=0.03,nh=0.1,Eg=-0.12;function hT(e,t,n){let i=1-(e/Xn.rx)**2-(t/Xn.ry)**2;return[e,Xn.cy+t,Xn.rz*Math.sqrt(Math.max(0,i))+n]}function ks(e,t,n,i,s,r,o){let a=new Ke,l=(u)=>new yt(t.flatMap((h,d)=>hT(...u(h,d),i)),3);if(a.setAttribute("position",l((u)=>u)),a.setIndex(n),o)a.setAttribute("color",new yt(o.flatMap((u)=>[u.r,u.g,u.b]),3));a.morphAttributes.position=Object.entries(r).map(([u,h])=>{let d=l(h);return d.name=u,d}),a.computeVertexNormals();let c=new Rt(a,s);return c.name=e,c.updateMorphTargets(),c}function Eo(e,t,n,i,s=40,r=4){let o=[[0,0]],a=[[e,t]],l=[];for(let u=1;u<=r;u++)for(let h=0;h<s;h++){let d=h/s*Math.PI*2,f=u/r;o.push([Math.cos(d)*f,Math.sin(d)*f]),a.push([e+Math.cos(d)*f*n,t+Math.sin(d)*f*i])}let c=(u,h)=>u===0?0:1+(u-1)*s+h%s;for(let u=0;u<s;u++)l.push(c(0,0),c(1,u),c(1,u+1));for(let u=1;u<r;u++)for(let h=0;h<s;h++)l.push(c(u,h),c(u+1,h),c(u+1,h+1),c(u,h),c(u+1,h+1),c(u,h+1));return{unit:o,verts:a,tris:l}}function bg(e,t,n=24,i=10){let s=[],r=[];for(let c=0;c<=i;c++)for(let u=0;u<=n;u++)s.push([-e+2*e*u/n,c/i]);let o=(c,u)=>c*(n+1)+u;for(let c=0;c<i;c++)for(let u=0;u<n;u++)r.push(o(c,u),o(c+1,u),o(c,u+1),o(c,u+1),o(c+1,u),o(c+1,u+1));return{rest:s.map(([c])=>[c,t]),tris:r,shape:(c)=>(u,h)=>{let[d,f]=s[h],p=Bi+c(d)+(t-Bi-c(d))*f,_=Math.sqrt(Math.max(0,(oh-0.006)**2-p*p));return[Math.max(-_,Math.min(_,d)),p]}}}var Hs=(e,t=!1)=>new jt({color:t?16777215:e,vertexColors:t}),ll=(e,t=!1,n=0.35)=>new Dn({color:t?16777215:e,vertexColors:t,roughness:n,metalness:0}),dT={lookLeft:{du:0.035,dv:0},lookRight:{du:-0.035,dv:0},lookUp:{du:0,dv:0.03},lookDown:{du:0,dv:-0.03},surprised:{du:0,dv:0,s:1.15},thinking:{du:-0.03,dv:0.025}},fT=(e,t=!1)=>([n,i])=>{let s=t&&e.s?0.8:e.s??1;return[n*s+e.du,Bi+(i-Bi)*s+e.dv]},ih=(e=!1)=>Object.fromEntries(Object.entries(dT).map(([t,n])=>[t,fT(n,e)]));function pT(){let e=new wt;e.name="Face";let t=Eo(0,0,oh,oh,64,6);e.add(ks("Screen",t.verts,t.tris,0.003,Hs("#141833"),{}));let n=Eo(0,Bi,nh,nh,48,6),i=n.unit.map(([S,x])=>sh.clone().lerp(rh,(1-x)/2).lerp(new Se("#ffd6a8"),Math.max(0,0.35-Math.hypot(S,x)*0.5)));e.add(ks("Iris",n.verts,n.tris,0.005,Hs(16777215,!0),ih(),i));let s=Eo(0,Bi,0.045,0.045,32,2);e.add(ks("Pupil",s.verts,s.tris,0.006,Hs("#0d1024"),ih(!0)));for(let[S,[x,E,R]]of[[-0.036,0.036,0.02],[0.022,-0.022,0.009]].entries()){let U=Eo(x,Bi+E,R,R,20,1);e.add(ks(`Shine${S}`,U.verts,U.tris,0.007,Hs("#ffffff"),ih()))}let r=0.16,o=Bi+0.145,a=Bi-0.145,l=Hs("#141833"),c=(S)=>Math.min(1,Math.abs(S)/nh),u=bg(r,o),h={blink:u.shape(()=>-0.14),sad:u.shape((S)=>0.06-0.05*c(S)),angry:u.shape((S)=>0.03+0.06*c(S)),relaxed:u.shape(()=>0.035),sleepy:u.shape(()=>-0.02),thinking:u.shape(()=>0.07)};e.add(ks("LidUpper",u.rest,u.tris,0.009,l,h));let d=bg(r,a),f=(S,x)=>(E)=>x+S*(1-c(E)**2),p={happy:d.shape(f(0.07,-0.07)),laughing:d.shape(f(0.08,-0.05)),relaxed:d.shape(f(0.03,-0.08))};e.add(ks("LidLower",d.rest,d.tris,0.009,l,p));let _={aa:[0.04,0.034,0],ih:[0.055,0.014,0.004],ee:[0.06,0.018,0.006],oh:[0.032,0.03,0],ou:[0.022,0.022,0],happy:[0.056,0.01,0.018],laughing:[0.05,0.028,0.012],sad:[0.04,0.006,-0.014],angry:[0.04,0.005,-0.008],surprised:[0.022,0.024,0],relaxed:[0.045,0.005,0.01],sleepy:[0.026,0.012,0],thinking:[0.024,0.005,-0.003]},m=[0.05,0.009,0.012],g=Eo(0,Eg,1,1,32,3),M=([S,x,E])=>(R,U)=>{let[P,B]=g.unit[U];return[P*S,Eg+B*x+E*P*P]},b=g.unit.map(([S])=>sh.clone().lerp(rh,(S+1)/2).lerp(new Se("#ffffff"),0.15)),y=Object.fromEntries(Object.entries(_).map(([S,x])=>[S,M(x)])),v=g.unit.map((S,x)=>M(m)([0,0],x));return e.add(ks("Mouth",v,g.tris,0.005,Hs(16777215,!0),y,b)),e}function Ar(e,t,n,i,s,r){let o=new Ni(1,48,32);if(o.scale(e,t,n),r){let l=o.getAttribute("position"),c=[];for(let u=0;u<l.count;u++){let h=r[0].clone().lerp(r[1],(1-l.getY(u)/t)/2);c.push(h.r,h.g,h.b)}o.setAttribute("color",new yt(c,3))}let a=new Rt(o,i);return a.name=s,a}function bo(e,t,n,i){let s=e.length(),r=new Cs(t,Math.max(0.001,s),6,16);r.translate(0,s/2,0);let o=new Rt(r,n);return o.quaternion.setFromUnitVectors(new A(0,1,0),e.clone().normalize()),o.name=i,o}function wn(e,t,n,i,s=0){let r=new ot;return r.name=e,r.position.set(n,i,s),t?.add(r),r}function mT(e,t,n){let l=[],c=[],u=[];for(let f=0;f<=8;f++)for(let p=0;p<=32;p++){let _=p/32,m=f/8,g=(_*2-1)*0.85,M=-0.005+0.10500000000000001*m,b=Math.sqrt(1-(M/t)**2)*1.035;l.push(e*b*Math.sin(g),M,n*b*Math.cos(g)),c.push(_,m)}for(let f=0;f<8;f++)for(let p=0;p<32;p++){let _=f*33+p,m=_+32+1;u.push(_,_+1,m,_+1,m+1,m)}let h=new Ke;h.setAttribute("position",new yt(l,3)),h.setAttribute("uv",new yt(c,2)),h.setIndex(u),h.computeVertexNormals();let d=new Rt(h,new jt({color:16777215,transparent:!0,opacity:0,depthWrite:!1}));return d.name="NameTag",d}function gT(){let e=new wt;e.name="Eyebot";let t=ll("#f4f1f6",!1,0.45),n=ll("#f472b6",!1,0.4),i=ll(16777215,!0,0.3),s=wn("hips",e,0,0.16),r=wn("spine",s,0,0.06),o=wn("chest",r,0,0.08),a=wn("neck",o,0,0.05),l=wn("head",a,0,0.22);r.add(Ar(0.17,0.16,0.15,t,"Body"));let c=ll("#17171c",!1,0.85);c.side=Kt;let u=new Ni(1,48,32,0,Math.PI*2,0.42,Math.acos(-0.53125)-0.42);u.scale(0.17425,0.16399999999999998,0.15374999999999997);let h=new Rt(u,c);h.name="Shirt",r.add(h),r.add(mT(0.17,0.16,0.15));let d=Ar(Xn.rx,Xn.ry,Xn.rz,i,"Head",[sh,rh]);d.position.set(0,Xn.cy,0),l.add(d),l.add(pT());for(let g of[-1,1]){let M=Ar(0.035,0.05,0.05,t,g<0?"EarR":"EarL");M.position.set(g*(Xn.rx+0.005),Xn.cy,0),l.add(M)}let f=wn("Antenna1",l,0,Xn.cy+Xn.ry-0.01),p=wn("Antenna2",f,0,0.06),_=wn("Antenna3",p,0,0.06);f.add(bo(new A(0,0.06,0),0.008,t,"AntennaStem1")),p.add(bo(new A(0,0.05,0),0.008,t,"AntennaStem2")),_.add(Ar(0.025,0.025,0.025,Hs(ah[0]),"AntennaTip"));let m=Ve.degToRad(35);for(let[g,M]of[["left",1],["right",-1]]){let b=new A(M*Math.cos(m),-Math.sin(m),0),y=wn(`${g}UpperArm`,o,M*0.15,-0.02),v=wn(`${g}LowerArm`,y,...b.clone().multiplyScalar(0.07).toArray()),S=wn(`${g}Hand`,v,...b.clone().multiplyScalar(0.05).toArray());y.add(bo(b.clone().multiplyScalar(0.07),0.034,t,`${g}UpperArmMesh`)),y.add(bo(b.clone().multiplyScalar(0.035),0.042,c,`${g}Sleeve`)),v.add(bo(b.clone().multiplyScalar(0.05),0.032,t,`${g}LowerArmMesh`)),S.add(Ar(0.045,0.045,0.045,n,`${g}HandMesh`));let x=wn(`${g}UpperLeg`,s,M*0.075,-0.02),E=wn(`${g}LowerLeg`,x,0,-0.05),R=wn(`${g}Foot`,E,0,-0.05),U=Ar(0.05,0.035,0.065,n,`${g}FootMesh`);U.position.set(0,0,0.012),R.add(U)}return e}var _T=["hips","spine","chest","neck","head","leftUpperArm","leftLowerArm","leftHand","rightUpperArm","rightLowerArm","rightHand","leftUpperLeg","leftLowerLeg","leftFoot","rightUpperLeg","rightLowerLeg","rightFoot"],xT=["happy","angry","sad","relaxed","surprised","aa","ih","ou","ee","oh","blink","lookUp","lookDown","lookLeft","lookRight"],yT=["laughing","sleepy","thinking","wink"],vT={wink:"blink"};function MT(e){let n=new DataView(e).getUint32(12,!0),i=JSON.parse(new TextDecoder().decode(new Uint8Array(e,20,n))),s=new Uint8Array(e,20+n),r=(p)=>{let _=i.nodes.flatMap((m,g)=>m.name===p?[g]:[]);if(_.length!==1)throw Error(`node ${p}: ${_.length} matches`);return _[0]},o=(p)=>i.nodes.flatMap((_,m)=>{let g=_.mesh===void 0?void 0:i.meshes[_.mesh].extras?.targetNames,M=g?g.indexOf(p):-1;return M>=0?[{node:m,index:M,weight:1}]:[]}),a=(p)=>{let _=o(vT[p]??p);if(!_.length)throw Error(`no morph for ${p}`);return{morphTargetBinds:_,isBinary:!1,overrideBlink:"none",overrideLookAt:"none",overrideMouth:"none"}},l={inputMaxValue:30,outputScale:1};i.extensionsUsed=[...new Set([...i.extensionsUsed??[],"VRMC_vrm","VRMC_springBone"])],i.extensions={...i.extensions??{},VRMC_vrm:{specVersion:"1.0",meta:{name:"Eye-bot",version:"1.0",authors:["seeyourai"],licenseUrl:"https://vrm.dev/licenses/1.0/",otherLicenseUrl:"https://www.apache.org/licenses/LICENSE-2.0",avatarPermission:"everyone",commercialUsage:"corporation",creditNotation:"unnecessary",allowRedistribution:!0,modification:"allowModificationRedistribution",allowExcessivelyViolentUsage:!1,allowExcessivelySexualUsage:!1,allowPoliticalOrReligiousUsage:!1,allowAntisocialOrHateUsage:!1},humanoid:{humanBones:Object.fromEntries(_T.map((p)=>[p,{node:r(p)}]))},expressions:{preset:Object.fromEntries(xT.map((p)=>[p,a(p)])),custom:Object.fromEntries(yT.map((p)=>[p,a(p)]))},lookAt:{type:"expression",offsetFromHeadBone:[0,0.08,0.2],rangeMapHorizontalInner:l,rangeMapHorizontalOuter:l,rangeMapVerticalDown:l,rangeMapVerticalUp:l}},VRMC_springBone:{specVersion:"1.0",springs:[{name:"Antenna",joints:["Antenna1","Antenna2","Antenna3"].map((p)=>({node:r(p),hitRadius:0.02,stiffness:0.8,gravityPower:0.05,gravityDir:[0,-1,0],dragForce:0.3}))}]}};let c=new TextEncoder().encode(JSON.stringify(i)),u=new Uint8Array(Math.ceil(c.length/4)*4).fill(32);u.set(c);let h=20+u.length+s.length,d=new Uint8Array(h),f=new DataView(d.buffer);return f.setUint32(0,1179937895,!0),f.setUint32(4,2,!0),f.setUint32(8,h,!0),f.setUint32(12,u.length,!0),f.setUint32(16,1313821514,!0),d.set(u,20),d.set(s,20+u.length),d.buffer}async function Tg(){let e=new ei;e.add(gT()),e.updateMatrixWorld(!0);let t=await new Fi().parseAsync(e,{binary:!0});return MT(t)}var wg=[[0.8,0.45,0.18],[0.55,0.28,0.1],[0.05,0.04,0.04],[0.45,0.22,0.08]];function ST(){let e=[],t=(i,s,r,o,a)=>e.push({name:i,pos:s,parent:r,humanoid:o,parts:a}),n=(i,s,r)=>({at:i,size:s,color:r});t("hips",[0,0.3,-0.14],null,"hips",[n([0,0.31,-0.1],[0.18,0.15,0.14],0)]),t("spine",[0,0.31,0],"hips","spine",[n([0,0.31,0.02],[0.17,0.14,0.14],0)]),t("chest",[0,0.32,0.12],"spine","chest",[n([0,0.32,0.13],[0.19,0.16,0.12],0)]),t("neck",[0,0.38,0.18],"chest","neck",[n([0,0.39,0.19],[0.09,0.1,0.08],0)]),t("head",[0,0.46,0.22],"neck","head",[n([0,0.48,0.25],[0.15,0.13,0.14],0),n([0,0.45,0.34],[0.08,0.07,0.07],0),n([0,0.47,0.38],[0.035,0.03,0.02],2),n([0.04,0.51,0.32],[0.025,0.025,0.01],2),n([-0.04,0.51,0.32],[0.025,0.025,0.01],2),n([0.085,0.5,0.24],[0.02,0.09,0.06],3),n([-0.085,0.5,0.24],[0.02,0.09,0.06],3)]);for(let[i,s]of[["left",1],["right",-1]])t(`${i}Shoulder`,[0.04*s,0.32,0.13],"chest",`${i}Shoulder`),t(`${i}UpperArm`,[0.07*s,0.27,0.13],`${i}Shoulder`,`${i}UpperArm`,[n([0.07*s,0.21,0.13],[0.05,0.12,0.05],1)]),t(`${i}LowerArm`,[0.07*s,0.15,0.13],`${i}UpperArm`,`${i}LowerArm`,[n([0.07*s,0.1,0.13],[0.045,0.1,0.045],1)]),t(`${i}Hand`,[0.07*s,0.04,0.13],`${i}LowerArm`,`${i}Hand`,[n([0.07*s,0.02,0.145],[0.055,0.04,0.07],2)]),t(`${i}UpperLeg`,[0.07*s,0.27,-0.14],"hips",`${i}UpperLeg`,[n([0.07*s,0.21,-0.14],[0.06,0.12,0.06],1)]),t(`${i}LowerLeg`,[0.07*s,0.15,-0.14],`${i}UpperLeg`,`${i}LowerLeg`,[n([0.07*s,0.1,-0.14],[0.045,0.1,0.045],1)]),t(`${i}Foot`,[0.07*s,0.04,-0.14],`${i}LowerLeg`,`${i}Foot`,[n([0.07*s,0.02,-0.125],[0.055,0.04,0.07],2)]);return t("Tail1",[0,0.34,-0.18],"hips",void 0,[n([0,0.36,-0.21],[0.035,0.035,0.06],0)]),t("Tail2",[0,0.38,-0.24],"Tail1",void 0,[n([0,0.4,-0.26],[0.03,0.03,0.05],0)]),t("Tail3",[0,0.42,-0.28],"Tail2",void 0,[n([0,0.43,-0.29],[0.025,0.025,0.03],0)]),e}function ET(){let e=[],t=[],n=[],i=[[[1,0,0],[0,1,0],[0,0,1]],[[-1,0,0],[0,1,0],[0,0,-1]],[[0,1,0],[0,0,1],[1,0,0]],[[0,-1,0],[0,0,-1],[1,0,0]],[[0,0,1],[1,0,0],[0,1,0]],[[0,0,-1],[-1,0,0],[0,1,0]]],s=(r,o)=>r[o]??0;for(let[r,o,a]of i){let l=e.length/3;for(let[h,d]of[[-1,-1],[1,-1],[1,1],[-1,1]]){for(let f=0;f<3;f++)e.push((s(r,f)+h*s(o,f)+d*s(a,f))/2);t.push(...r)}let c=[o[1]*a[2]-o[2]*a[1],o[2]*a[0]-o[0]*a[2],o[0]*a[1]-o[1]*a[0]],u=(c[0]??0)*r[0]+(c[1]??0)*r[1]+(c[2]??0)*r[2]>0;n.push(...u?[l,l+1,l+2,l,l+2,l+3]:[l,l+2,l+1,l,l+3,l+2])}return{pos:new Float32Array(e),nrm:new Float32Array(t),idx:new Uint16Array(n)}}function bT(e="Box Pup"){let t=ST(),n=new Map(t.map((y,v)=>[y.name,v])),i=t.map((y)=>{let v=(y.parent?t[n.get(y.parent)??-1]?.pos:null)??[0,0,0];return{name:y.name,translation:[y.pos[0]-v[0],y.pos[1]-v[1],y.pos[2]-v[2]],children:[]}});t.forEach((y,v)=>{if(y.parent)i[n.get(y.parent)??-1]?.children?.push(v)}),t.forEach((y,v)=>(y.parts??[]).forEach((S,x)=>{let E=i.length;i.push({name:`${y.name}Box${x}`,mesh:S.color,translation:[S.at[0]-y.pos[0],S.at[1]-y.pos[1],S.at[2]-y.pos[2]],scale:S.size}),i[v]?.children?.push(E)}));let s=i.length;i.push({name:"Creature",children:[0]});for(let y of i)if(Array.isArray(y.children)&&!y.children.length)delete y.children;let r=ET(),o=(y)=>y+3&-4,a=0,l=r.pos.byteLength,c=l+r.nrm.byteLength,u=o(c+r.idx.byteLength),h=new Uint8Array(u);h.set(new Uint8Array(r.pos.buffer),a),h.set(new Uint8Array(r.nrm.buffer),l),h.set(new Uint8Array(r.idx.buffer),c);let d={};t.forEach((y,v)=>{if(y.humanoid)d[y.humanoid]={node:v}});let f=["Tail1","Tail2","Tail3"].map((y)=>n.get(y)??0),p={asset:{version:"2.0",generator:"quadruped testCreature.ts"},extensionsUsed:["VRMC_vrm","VRMC_springBone"],scene:0,scenes:[{nodes:[s]}],nodes:i,meshes:wg.map((y,v)=>({name:`part${v}`,primitives:[{attributes:{POSITION:0,NORMAL:1},indices:2,material:v}]})),materials:wg.map((y,v)=>({name:`mat${v}`,pbrMetallicRoughness:{baseColorFactor:[...y,1],metallicFactor:0,roughnessFactor:0.85}})),accessors:[{bufferView:0,componentType:5126,count:24,type:"VEC3",min:[-0.5,-0.5,-0.5],max:[0.5,0.5,0.5]},{bufferView:1,componentType:5126,count:24,type:"VEC3"},{bufferView:2,componentType:5123,count:36,type:"SCALAR"}],bufferViews:[{buffer:0,byteOffset:a,byteLength:r.pos.byteLength,target:34962},{buffer:0,byteOffset:l,byteLength:r.nrm.byteLength,target:34962},{buffer:0,byteOffset:c,byteLength:r.idx.byteLength,target:34963}],buffers:[{byteLength:u}],extensions:{VRMC_vrm:{specVersion:"1.0",meta:{name:e,version:"1",authors:["Example Author"],licenseUrl:"https://vrm.dev/licenses/1.0/",avatarPermission:"everyone",commercialUsage:"corporation",creditNotation:"unnecessary",allowRedistribution:!0,modification:"allowModificationRedistribution"},humanoid:{humanBones:d},lookAt:{type:"bone",offsetFromHeadBone:[0,0.05,0.1]},extras:{buddyProfile:"quadruped"}},VRMC_springBone:{specVersion:"1.0",springs:[{name:"Tail",joints:f.map((y)=>({node:y,hitRadius:0.02,stiffness:0.6,gravityPower:0.1,gravityDir:[0,-1,0],dragForce:0.4}))}]}}},_=new TextEncoder().encode(JSON.stringify(p)),m=o(_.length),g=new Uint8Array(m).fill(32);g.set(_),_=g;let M=new Uint8Array(20+m+8+u),b=new DataView(M.buffer);return b.setUint32(0,1179937895,!0),b.setUint32(4,2,!0),b.setUint32(8,M.length,!0),b.setUint32(12,m,!0),b.setUint32(16,1313821514,!0),M.set(_,20),b.setUint32(20+m,u,!0),b.setUint32(24+m,5130562,!0),M.set(h,28+m),M}async function Ag(){let e=bT();return e.buffer.slice(e.byteOffset,e.byteOffset+e.byteLength)}var zs=[{id:"skeleton",label:"Skeleton (the standard)",about:"The 19 bones of the standard, a stick each, and a face made of the VRM presets.",make:Sg},{id:"eyebot",label:"Eye-bot (sample)",about:"A sample buddy built from primitives, with a NameTag on its shirt.",make:Tg},{id:"boxpup",label:"Box Pup (four legs)",about:"The quadruped profile: the same 19 bones on four paws (front legs on the arm bones, hind legs on the leg bones). It walks with quadrupedWalk.",make:Ag}],cl="skeleton";async function Rg(e=cl){let t=zs.find((n)=>n.id===e)??zs[0];if(t.url||!t.make)return t.url??"";return URL.createObjectURL(new Blob([await t.make()],{type:"model/gltf-binary"}))}function Cg(e,t,n){let i=e.slice(Math.max(0,t));return(n&&n>0?i.slice(0,n):i.match(/^\S+/)?.[0]??"").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu,"")}function TT(e){let t=e.toLowerCase();if(/^(ee|ea|ie|ai|ay|ei|ey)/.test(t))return"ee";if(/^(oo|ou|ow|ew|u)/.test(t))return"ou";if(t[0]==="a")return"aa";if(t[0]==="o")return"oh";if(t[0]==="e")return"ee";return"ih"}var wT={aa:0.95,oh:0.85,ou:0.7,ih:0.65,ee:0.6,rest:0};function Pg(e,t=1,n=20){let i=e.toLowerCase(),s=i.match(/[aeiouy]+/g)??(/[\p{L}\p{N}]/u.test(i)?["a"]:[]),r=[],o=[];if(!s.length)return{envelope:{windowMs:n,envelope:r},visemes:o};let a=(150+12*Math.min(8,i.length/s.length))/Math.max(0.1,t);return s.forEach((l,c)=>{let u=TT(l),h=(i.charCodeAt(c%i.length)*7+c*13)%10/100,d=wT[u]-h,f=Math.max(2,Math.round(a*(0.9+h)/n));for(let p=0;p<f;p++)r.push(d*Math.sin(Math.PI*((p+0.5)/f))),o.push(u)}),r.push(0),o.push("rest"),{envelope:{windowMs:n,envelope:r},visemes:o}}function Ig(e,t,n={}){let i=2*Math.PI*(n.hz??2.4),s=Math.min(0.999,Math.max(0,n.damping??0.32)),r=Math.max(0,t)/1000,o=i*Math.sqrt(1-s*s);return e*Math.exp(-s*i*r)*(Math.cos(o*r)+s*i/o*Math.sin(o*r))}function Lg(e,t,n={},i=0.002){let s=Math.min(0.999,Math.max(0,n.damping??0.32)),r=2*Math.PI*(n.hz??2.4);return Math.abs(e)*Math.exp(-s*r*Math.max(0,t)/1000)/Math.sqrt(1-s*s)<i}var xi=(e,t,n)=>({x:e,y:t,z:n}),ps=(e,t)=>xi(e.x-t.x,e.y-t.y,e.z-t.z),Gs=(e,t)=>xi(e.x+t.x,e.y+t.y,e.z+t.z),ki=(e,t)=>xi(e.x*t,e.y*t,e.z*t),Ug=(e,t)=>e.x*t.x+e.y*t.y+e.z*t.z,Vs=(e)=>Math.sqrt(Ug(e,e)),Ng=(e)=>{let t=Vs(e);return t>0.000000000001?ki(e,1/t):xi(0,0,0)},lh=(e,t)=>ps(e,ki(t,Ug(e,t)));function Dg(e,t,n,i,s){let r=Vs(ps(t,e)),o=Vs(ps(n,t)),a=ps(i,e),l=Vs(a),c=l>0.000000001?ki(a,1/l):Ng(ps(n,e)),u=Math.abs(r-o),h=r+o,d=Math.min(h,Math.max(u,l)),f=r>0&&d>0?Math.min(1,Math.max(-1,(r*r+d*d-o*o)/(2*r*d))):1,p=Math.sqrt(1-f*f),_=lh(s,c);if(Vs(_)<0.000001)_=lh(ps(t,e),c);if(Vs(_)<0.000001)_=lh(Math.abs(c.x)<0.9?xi(1,0,0):xi(0,1,0),c);return _=Ng(_),{mid:Gs(e,ki(Gs(ki(c,f),ki(_,p)),r)),end:Gs(e,ki(c,d)),reached:l>=u-0.000000001&&l<=h+0.000000001}}function Og(e){return{yaw:Math.atan2(e.x,e.z),pitch:Math.atan2(-e.y,Math.hypot(e.x,e.z))}}function Fg(e,t,n){let i=Math.hypot(e,t);return i>n?{yaw:e*n/i,pitch:t*n/i}:{yaw:e,pitch:t}}function Bg(e){let t=e.gravity??9.8,n=e.damping??5,s=Math.exp(-n*0.004166666666666667),r=xi(0,-e.length,0),o=r,a=0;return{reset(l){r=xi(l.x,l.y,l.z),o=r,a=0},step(l,c){a+=Math.min(100,Math.max(0,c))/1000;while(a>=0.004166666666666667){a-=0.004166666666666667;let u=ki(ps(r,o),s);o=r,r=Gs(Gs(r,u),xi(0,-t*0.004166666666666667*0.004166666666666667,0));let h=ps(r,l),d=Vs(h);r=d>0.000000001?Gs(l,ki(h,e.length/d)):Gs(l,xi(0,-e.length,0))}return r}}}var AT=(e,t)=>t?{upper:`${e}UpperLeg`,lower:`${e}LowerLeg`,end:`${e}Foot`,leg:t,side:e}:{upper:`${e}UpperArm`,lower:`${e}LowerArm`,end:`${e}Hand`,leg:t,side:e},ul={head:{kind:"look"},neck:{kind:"look"}};for(let e of["left","right"])for(let t of[!1,!0]){let n=AT(e,t);ul[n.end]={kind:"reach",limb:n},ul[n.lower]={kind:"swing",limb:n}}var RT=38*Math.PI/180,kg=0.4,CT=(e)=>{let t=e.side==="left"?1:-1;return e.leg?new A(0.15*t,0,1):new A(0.3*t,-1,-0.6)};function Hg(e,t,n=()=>performance.now()){let i=new Map,s=null,r=new Ua,o=new De,a=new A,l=new ye,c=new ye,u=new ye,h=new A,d=new A,f=new A,p=new A,_=new A,m=new fn(0,0,0,"YXZ"),g=(S,x)=>{let E=i.get(S);if(!E)E={node:S,rest:x?null:S.quaternion.clone(),offset:new ye,let:null,axis:new A(1,0,0),angle:0},i.set(S,E);return E.let=null,E},M=(S,x,E)=>{c.setFromUnitVectors(x,E),S.node.parent.getWorldQuaternion(l),S.offset.copy(l).invert().multiply(c).multiply(l),S.node.quaternion.copy(S.offset).multiply(S.rest),S.node.updateWorldMatrix(!1,!0)},b=(S,x,E,R)=>(o.set(S/(t.clientWidth||1)*2-1,-(x/(t.clientHeight||1))*2+1),r.setFromCamera(o,e.camera),r.ray.intersectPlane(E,R)!==null);function y(S,x,E){let[R,U]=S.bones,P=e.bone(x.end);if(R.node.quaternion.copy(R.rest),U.node.quaternion.copy(U.rest),R.node.updateWorldMatrix(!0,!0),R.node.getWorldPosition(h),U.node.getWorldPosition(d),P.getWorldPosition(f),S.grip.kind==="reach"){let B=e.bone("hips");if(B)B.getWorldQuaternion(u);else u.identity();let J=Dg(h,d,f,S.target,CT(x).applyQuaternion(u));M(R,p.subVectors(d,h).normalize(),_.set(J.mid.x,J.mid.y,J.mid.z).sub(h).normalize()),U.node.getWorldPosition(d),P.getWorldPosition(f),M(U,p.subVectors(f,d).normalize(),_.set(J.end.x,J.end.y,J.end.z).sub(d).normalize())}else{M(R,p.subVectors(d,h).normalize(),_.subVectors(S.target,h).normalize()),U.node.getWorldPosition(d),P.getWorldPosition(f);let B=S.dangle.step(d,E);M(U,p.subVectors(f,d).normalize(),_.set(B.x,B.y,B.z).sub(d).normalize())}}function v(S){let[x,E]=S.bones;x.node.parent.getWorldQuaternion(l),a.set(0,0,1).applyQuaternion(l).multiplyScalar(S.reach).add(S.target).sub(S.from),a.applyQuaternion(l.invert());let R=Og(a),U=Fg(R.yaw,R.pitch,RT);for(let[P,B]of[[x,kg],[E,1-kg]])P.offset.setFromEuler(m.set(U.pitch*B,U.yaw*B,0)),P.node.quaternion.premultiply(P.offset)}return{grab(S,x,E=24){let R=null,U=E;for(let G of e.joints()){let ie=Math.hypot(G.x-S,G.y-x);if(ul[G.bone]&&ie<U)U=ie,R=G.bone}let P=R&&ul[R];if(!R||!P)return null;let J=(P.kind==="look"?["neck","head"]:[P.limb.upper,P.limb.lower]).map((G)=>e.bone(G)),I=e.bone(P.kind==="look"?"head":R===P.limb.end?P.limb.end:P.limb.lower);if(J.some((G)=>!G)||!I||P.kind!=="look"&&!e.bone(P.limb.end))return null;I.updateWorldMatrix(!0,!1);let ee=I.getWorldPosition(new A);e.camera.getWorldDirection(a);let K=new Sn().setFromNormalAndCoplanarPoint(a,ee),O=new A,ae=b(S,x,K,O)?ee.clone().sub(O):new A,X={grip:P,bones:J.map((G)=>g(G,P.kind==="look")),joint:I,plane:K,target:ee.clone(),grabOffset:ae,dangle:null,from:ee.clone(),reach:0};if(P.kind==="swing"){let G=e.bone(P.limb.lower);e.bone(P.limb.end).getWorldPosition(f),X.dangle=Bg({length:G.getWorldPosition(d).distanceTo(f)}),X.dangle.reset(f)}if(P.kind==="look"){let G=e.bone("hips");X.reach=0.5*(G?ee.distanceTo(G.getWorldPosition(d)):1)}return s=X,R},move(S,x){if(s&&b(S,x,s.plane,a))s.target.copy(a).add(s.grabOffset)},release(){if(!s)return;for(let S of s.bones){if(S.offset.w<0)S.offset.set(-S.offset.x,-S.offset.y,-S.offset.z,-S.offset.w);let x=Math.min(1,S.offset.w);S.angle=2*Math.acos(x);let E=Math.sqrt(1-x*x);if(E>0.000001)S.axis.set(S.offset.x/E,S.offset.y/E,S.offset.z/E);else S.angle=0;S.let=n()}s=null},get holding(){return s!==null},get busy(){return s!==null||i.size>0},frame(S=16){let x=n();for(let[E,R]of i){if(R.let===null)continue;let U=x-R.let;if(Lg(R.angle,U)){if(R.rest)E.quaternion.copy(R.rest);i.delete(E);continue}if(R.offset.setFromAxisAngle(R.axis,Ig(R.angle,U)),R.rest)E.quaternion.copy(R.offset).multiply(R.rest);else E.quaternion.premultiply(R.offset)}if(s)if(s.grip.kind==="look")v(s);else y(s,s.grip.limb,S);return this.busy},reset(){for(let S of i.values())if(S.rest)S.node.quaternion.copy(S.rest);i.clear(),s=null}}}function ze(e,t={},...n){let i=document.createElement(e);for(let[s,r]of Object.entries(t))if(s.startsWith("on")&&typeof r==="function")i.addEventListener(s.slice(2),r);else if(s==="class")i.className=String(r);else if(r===!0)i.setAttribute(s,"");else if(r!==!1&&r!=null)i.setAttribute(s,String(r));for(let s of n)if(s)i.append(s);return i}var ch="http://www.w3.org/2000/svg",qn=(e)=>`'${e}'`,hl=(e)=>String(Math.round(e*100)/100),zg=document.getElementById("buddy-demo");if(zg)PT(zg);function PT(e){e.textContent="";let t=Th(),n=null,i=null,s=null,r="full",o=0,a=ze("div",{class:"bd-stage"}),l=ze("canvas",{class:"bd-canvas","aria-label":"The buddy. Tap to poke it, drag to look around it. Pull a hand, foot, elbow, knee or the head to move it."}),c=document.createElementNS(ch,"svg");c.setAttribute("class","bd-lines"),c.setAttribute("aria-hidden","true");let u=ze("div",{class:"bd-labels","aria-hidden":"true"}),h=ze("span",{},"Building the model…"),d=ze("progress",{class:"bd-progress",max:"1"}),f=ze("p",{class:"bd-status",role:"status"},h,d);function p(H,fe=!1){if(f.hidden=!1,h.textContent=H,d.hidden=fe===!1,fe===null)d.removeAttribute("value");else if(fe!==!1)d.value=fe}a.append(l,c,u,f);let m=new URLSearchParams(location.search).get("model"),g="own",M=ze("select",{class:"bd-select","aria-label":"Model"},...zs.map((H)=>ze("option",{value:H.id},H.label)),ze("option",{value:g},"Your own .vrm")),b=ze("input",{class:"bd-input",type:"url",placeholder:"https://…/model.vrm","aria-label":"URL of a VRM file"}),y=ze("input",{class:"bd-file",type:"file",accept:".vrm,model/gltf-binary","aria-label":"Open a .vrm file"}),v=ze("div",{class:"bd-own",hidden:!0},ze("form",{class:"bd-row",onsubmit:(H)=>{if(H.preventDefault(),b.value)R(b.value),S.replaceChildren("Your own VRM file: ",x(b.value)),Le(b.value,b.value)}},b,ze("button",{class:"bd-btn",type:"submit"},"Load")),ze("label",{class:"bd-small"},"or open a file from this device: ",y));y.addEventListener("change",()=>{let H=y.files?.[0];if(H)Le(URL.createObjectURL(H),H.name)});let S=ze("p",{class:"bd-small bd-about"}),x=(H)=>/^https?:\/\//i.test(H)?ze("a",{href:H,rel:"noopener"},H):H,E=["Free ones to try: ",ze("a",{href:"https://www.opensourceavatars.com/en",target:"_blank",rel:"noopener"},"opensourceavatars.com")," (check each one’s licence)."];M.addEventListener("change",()=>{if(v.hidden=M.value!==g,M.value!==g)R(M.value===cl?null:M.value),Mt(M.value);else S.replaceChildren("Any VRM file, 1.0 or 0.x (a URL must allow cross-origin requests). It stays in this page. ",...E),b.focus()});function R(H){let fe=new URL(location.href);if(H===null)fe.searchParams.delete("model");else fe.searchParams.set("model",H);history.replaceState(null,"",fe)}let U=ze("input",{type:"checkbox"});U.addEventListener("change",()=>{if(L=U.checked,!L)c.textContent="",u.textContent="";je()});let P=ze("button",{class:"bd-btn bd-primary",type:"button",onclick:()=>ce()},"Talk"),B=ze("input",{type:"checkbox",checked:"speechSynthesis"in window}),J=(H,fe)=>ze("button",{class:"bd-chip",type:"button","aria-pressed":String(H===r),onclick:()=>C(H)},fe),I=[J("full","Full body"),J("upper","Head & shoulders")],ee=ze("div",{class:"bd-bar"},ze("label",{class:"bd-field"},ze("span",{},"Model"),M),ze("span",{class:"bd-chips bd-view",role:"group","aria-label":"Camera"},...I,ze("button",{class:"bd-chip",type:"button",onclick:()=>C(r)},"Reset view")),ze("label",{class:"bd-check"},U,"Show bone names"),ze("span",{class:"bd-talk"},P,"speechSynthesis"in window?ze("label",{class:"bd-check"},B,"aloud"):null)),K=`followTalk(talk, brain) // in an app: the voice's own loudness moves the mouth
// here, aloud: each word the browser voice starts -> brain.envelope(wordMouth(word), clock)`,O=G(K),ae=ze("div",{class:"bd-controls"});function X(H,fe,...qe){let ct=ze("section",{class:"bd-group"},ze("h3",{},H),fe?ze("p",{class:"bd-small"},fe):null,...qe);return ae.append(ct),ct}function G(H){let fe=ze("code",{},H);return Object.assign(ze("pre",{class:"bd-code"},fe),{set:(qe)=>{fe.textContent=qe}})}function ie(H,fe,qe,ct){let Ot=ze("div",{class:"bd-chips",role:"group"}),Ye=new Map;for(let Je of H){let gt=ze("button",{class:"bd-chip",type:"button","aria-pressed":"false",title:Je},fe(Je));gt.addEventListener("click",()=>{j(),ct.set(qe(Je)),mt(Je),je()}),Ye.set(Je,gt),Ot.append(gt)}let mt=(Je)=>{for(let[gt,qt]of Ye)qt.setAttribute("aria-pressed",String(gt===Je))};return Object.assign(Ot,{mark:mt})}let be=(H,fe,qe,ct,Ot)=>ze("input",{class:"bd-range",type:"range",min:H,max:fe,step:qe,value:ct,"aria-label":Ot}),te=G("brain.phase('idle')"),re=ie(Pr,(H)=>H,(H)=>(t.phase(H),`brain.phase(${qn(H)})`),te);re.mark("idle"),X("Talk phase","What the conversation is doing. A buddy given only this and a mouth already looks alive.",re,te);let ue=G("brain.clearFeeling()"),Ce=be(0,1,0.05,0.7,"Intensity"),Ne=ze("output",{},"0.7"),Te="neutral",lt=(H)=>{if(Te=H,H==="neutral")return t.clearFeeling(),"brain.clearFeeling()";let fe=Number(Ce.value);return t.feel(H,{intensity:fe,holdMs:null}),`brain.feel(${qn(H)}, { intensity: ${hl(fe)}, holdMs: null })`},Qe=new Map(Ao.map((H)=>[H.name,H.label])),Xe=ie(Ao.map((H)=>H.name),(H)=>Qe.get(H)??H,lt,ue);Xe.mark("neutral"),Ce.addEventListener("input",()=>{if(Ne.textContent=Ce.value,Te!=="neutral")ue.set(lt(Te));je()}),X("Feeling","Off unless an app turns one on. Without holdMs: null it fades out after 2.5 s.",Xe,ze("label",{class:"bd-field"},ze("span",{},"Intensity"),Ce,Ne),ue);let ht=G("brain.viseme('rest', 0)"),$e=be(0,1,0.05,1,"Weight"),_t="rest",vt=(H)=>{_t=H;let fe=H==="rest"?0:Number($e.value);return t.viseme(H,fe),`brain.viseme(${qn(H)}, ${hl(fe)})`},Bt=ie(Rr,(H)=>H,vt,ht);Bt.mark("rest"),$e.addEventListener("input",()=>{if(_t!=="rest")ht.set(vt(_t));je()}),X("Mouth","Talking moves the mouth from loudness on its own (try Talk). A viseme is for an app that knows the sound; rest gives the mouth back.",Bt,ze("label",{class:"bd-field"},ze("span",{},"Weight"),$e),ht);let Ht=G("brain.gaze(null)"),At=ie(["phase","user","away"],(H)=>H==="phase"?"follow phase":H,(H)=>{let fe=H==="phase"?null:H;return t.gaze(fe),`brain.gaze(${fe?qn(fe):"null"})`},Ht);At.mark("phase");let kt=ie(["auto","open","shut"],(H)=>H==="auto"?"blink on its own":`eyes ${H}`,(H)=>{let fe=H==="auto"?"auto":H==="open"?0:1;return t.blink(fe),`brain.blink(${typeof fe==="string"?qn(fe):fe})`},Ht);kt.mark("auto"),X("Eyes",null,At,kt,Ht);let Vt=G("brain.emote('nod')"),zt=ie(qs,(H)=>H,(H)=>(t.emote(H),setTimeout(()=>zt.mark(null),900),`brain.emote(${qn(H)})`),Vt),Xt=ie(["phase",...Cr],(H)=>H==="phase"?"follow phase":H,(H)=>{let fe=H==="phase"?null:H;return t.posture(fe),`brain.posture(${fe?qn(fe):"null"})`},Vt);Xt.mark("phase"),X("Moves","Emotes and postures are in the state (see Updates below). This three.js renderer does not play them yet.",zt,Xt,Vt);let F=G("buddy.poke()"),Dt=be(-1.2,1.2,0.05,0,"Turn");Dt.addEventListener("input",()=>{n?.turn(Number(Dt.value)),F.set(`buddy.turn(${hl(Number(Dt.value))})`),je()}),Dt.addEventListener("change",()=>{if(Math.abs(Number(Dt.value))<0.06)Dt.value="0",n?.turn(0),F.set("buddy.turn(0)")}),X("Touch","Tap the buddy to poke it. Pull a hand or a foot and the limb reaches for it, bending at the elbow or knee; pull an elbow or a knee and the rest hangs down; pull the head and it turns. Let go and it springs back. Drag anywhere else to look around (scroll or pinch to zoom; right-drag, shift-drag or two fingers to pan). Turn turns the figure itself. These belong to the page, not the agent.",ze("div",{class:"bd-chips"},ze("button",{class:"bd-chip",type:"button",onclick:()=>{n?.poke(),F.set("buddy.poke()"),je()}},"poke")),ze("label",{class:"bd-field"},ze("span",{},"Turn"),Dt),F);let it=G("buddy.setName('Buddy')"),Tt=ze("input",{class:"bd-input",type:"text",value:"Buddy",maxlength:24,"aria-label":"Name"});Tt.addEventListener("input",()=>{n?.setName(Tt.value),it.set(`buddy.setName(${JSON.stringify(Tt.value)})`),je()}),X("Name tag","Printed on a model’s NameTag mesh, if it has one (Eye-bot does; the skeleton does not).",Tt,it);let pe=ze("pre",{class:"bd-code bd-log"},ze("code",{},"…")),tt=[],Fe=ze("details",{class:"bd-updates"},ze("summary",{},"Updates (what brain.subscribe sends the renderer)"),ze("p",{class:"bd-small"},"Only the fields that changed. The mouth’s open and heard levels stream while talking and are left out here."),pe);e.append(a,S,v,ee,O,ae,Fe),Object.assign(window,{buddyDemo:{brain:t,get buddy(){return n}}}),t.subscribe((H)=>{n?.update(H);let{open:fe,heard:qe,...ct}=H;if(N)delete ct.weight;if(Object.keys(ct).length)tt.unshift(JSON.stringify(ct)),tt.length=Math.min(tt.length,8),pe.firstElementChild.textContent=tt.join(`
`)});async function Le(H,fe){let qe=++o,ct=fe.replace(/ \(.*\)$/,"");p(`Loading ${ct}…`,null);let Ot=(Je)=>(Je/1e6).toFixed(1),Ye=(Je,gt)=>{if(qe!==o||H.startsWith("blob:"))return;if(gt>0)p(`Loading ${ct}… ${Ot(Je)} of ${Ot(gt)} MB`,Je/gt);else p(`Loading ${ct}… ${Ot(Je)} MB`,null)},mt=ze("canvas",{class:"bd-canvas","aria-label":l.getAttribute("aria-label")});try{let Je=await Km(mt,H,{name:Tt.value,frame:r,onProgress:Ye});if(qe!==o){Je.dispose();return}n?.dispose(),l.replaceWith(mt),l=mt,T(l),n=Je;let gt=Hg(Je,mt);i=gt;let qt=!1,an=0;fetch(H).then((ln)=>ln.arrayBuffer()).then((ln)=>{if(qt=Ch(Ph(new Uint8Array(ln))),qt)je()}).catch(()=>{}),Je.onPose=(ln)=>{let Hi=gt.frame(ln);if(!qt)return Hi;an+=ln/1000;for(let[_n,yi]of Object.entries(Ih(an).rotations)){if(_n==="spine"||_n==="chest"||_n==="neck"||_n==="head")continue;Je.bone(_n)?.quaternion.set(...yi)}return!0},s?.dispose(),s=new gu(Je.camera,mt),s.target.copy(Je.target),s.enableDamping=!0,s.zoomToCursor=!0,s.minDistance=0.1,s.maxDistance=20,s.addEventListener("start",()=>{F.set(`new OrbitControls(buddy.camera, canvas) // the page's camera; buddy.reframe(${qn(r)}) puts it back`),je()}),s.update(),n.update(t.state),n.turn(Number(Dt.value)),f.hidden=!0}catch(Je){if(qe!==o)return;p(`Could not load ${fe}: ${Je instanceof Error?Je.message:String(Je)}`)}}async function Mt(H){let fe=zs.find((qe)=>qe.id===H)??zs[0];S.replaceChildren(fe.about),p("Building the model…");try{await Le(await Rg(fe.id),fe.label)}catch(qe){p(`Could not build the model: ${String(qe)}`)}}function C(H){if(r=H,I.forEach((fe,qe)=>fe.setAttribute("aria-pressed",String((qe===0?"full":"upper")===H))),!n)return;if(s)s.enableDamping=!1,s.update();if(n.reframe(H),s)s.target.copy(n.target),s.update(),s.enableDamping=!0;F.set(`buddy.reframe(${qn(H)})`),je()}function T(H){let fe=new Set,qe=null,ct=null;H.addEventListener("pointerdown",(Ye)=>{if(fe.add(Ye.pointerId),qe!==null){if(qe=null,i?.release(),s)s.enabled=!0}let mt=fe.size===1?i?.grab(Ye.offsetX,Ye.offsetY,Ye.pointerType==="touch"?34:22):null;if(mt){if(Ye.stopImmediatePropagation(),qe=Ye.pointerId,H.setPointerCapture(Ye.pointerId),s)s.enabled=!1;F.set(`buddy.onPose = (dt) => drag.frame(dt) // the page turns buddy.bone(${qn(mt)}) and its neighbours; they spring back when let go`),je();return}ct=fe.size===1?{x:Ye.clientX,y:Ye.clientY,id:Ye.pointerId}:null},{capture:!0}),H.addEventListener("pointermove",(Ye)=>{if(W={x:Ye.offsetX,y:Ye.offsetY},Ye.pointerId===qe){i?.move(Ye.offsetX,Ye.offsetY),je();return}if(ct?.id===Ye.pointerId&&Math.hypot(Ye.clientX-ct.x,Ye.clientY-ct.y)>8)ct=null});let Ot=(Ye)=>{if(fe.delete(Ye.pointerId),Ye.pointerId===qe){if(qe=null,i?.release(),s)s.enabled=!0;je();return}if(ct?.id===Ye.pointerId&&Ye.type==="pointerup")n?.poke(),F.set("buddy.poke()"),je();ct=null};H.addEventListener("pointerup",Ot),H.addEventListener("pointercancel",Ot),H.addEventListener("pointerleave",()=>{W=null})}let L=!1,W=null;function z(){if(c.textContent="",u.textContent="",!n)return;let H=n.joints(),fe=l.clientWidth,qe=l.clientHeight;if(!H.length)return;let ct=new Map(H.map((It)=>[It.bone,It])),Ot=(ct.get("head")??ct.get("hips")??H[0]).x,Ye=null,mt=26;if(W)for(let It of H){let Ct=Math.hypot(It.x-W.x,It.y-W.y);if(Ct<mt)mt=Ct,Ye=It}let Je=["hips","spine","chest","neck","head"],gt=[],qt=[];for(let It of H){let Ct=Je.indexOf(It.bone);if(Ct>=0?Ct%2===0:It.x<Ot)gt.push(It);else qt.push(It)}let an=Math.max(13,Math.min(18,qe/22)),ln=(It)=>{It.sort((Lt,ms)=>Lt.y-ms.y);let Ct=It.map((Lt)=>Lt.y);for(let Lt=1;Lt<Ct.length;Lt++)Ct[Lt]=Math.max(Ct[Lt],Ct[Lt-1]+an);if((Ct.length?Ct[Ct.length-1]-(qe-an/2):0)>0)for(let Lt=Ct.length-1;Lt>=0;Lt--)Ct[Lt]=Math.min(Ct[Lt],Lt===Ct.length-1?qe-an/2:Ct[Lt+1]-an);return Ct},Hi=Math.max(8,Ot-fe*0.24),_n=Math.min(fe-8,Ot+fe*0.24),yi=(It,Ct,Ws,Lt,ms)=>{let Bn=document.createElementNS(ch,"line");Bn.setAttribute("x1",String(It)),Bn.setAttribute("y1",String(Ct)),Bn.setAttribute("x2",String(Ws)),Bn.setAttribute("y2",String(Lt)),Bn.setAttribute("class",ms),c.append(Bn)};if(Ye?.parent&&ct.get(Ye.parent)){let It=ct.get(Ye.parent);yi(It.x,It.y,Ye.x,Ye.y,"bd-bone-hot")}for(let[It,Ct]of[[gt,"l"],[qt,"r"]]){let Ws=ln(It);It.forEach((Lt,ms)=>{let Bn=Ws[ms],w=Ct==="l"?Hi:_n,D=Lt===Ye;yi(Lt.x,Lt.y,w,Bn,D?"bd-lead bd-hot":"bd-lead");let Z=document.createElementNS(ch,"circle");Z.setAttribute("cx",String(Lt.x)),Z.setAttribute("cy",String(Lt.y)),Z.setAttribute("r",D?"5.5":"4"),Z.setAttribute("class",D?"bd-dot bd-hot":"bd-dot"),c.append(Z);let k=ze("span",{class:`bd-label bd-${Ct}${D?" bd-hot":""}`},Lt.bone);if(k.style.top=`${Bn}px`,Ct==="l")k.style.right=`${fe-w+3}px`;else k.style.left=`${w+3}px`;u.append(k)})}}let ne="Hi! I listen, I think, and my mouth follows the voice that is playing.",oe=1.05,q=[],Y=!1,se=null,N=null,Q=(H,fe)=>{q.push(setTimeout(fe,H))};function j(){if(!Y)return;Y=!1;for(let H of q)clearTimeout(H);if(q=[],se=null,"speechSynthesis"in window)speechSynthesis.cancel();if(N)N=null,t.viseme("rest",0);t.heard(0),P.textContent="Talk",O.set(K)}function le(H,fe=40){let qe=[],ct=7,Ot=()=>(ct=ct*16807%2147483647)/2147483647,Ye=(mt,Je)=>{let gt=Math.max(1,Math.round(mt/fe));for(let qt=0;qt<gt;qt++)qe.push(Je((qt+0.5)/gt))};for(let mt of H.split(/\s+/)){let Je=Math.max(1,(mt.toLowerCase().match(/[aeiouy]+/g)??[]).length);for(let gt=0;gt<Je;gt++){let qt=0.55+Ot()*0.4;Ye(170+Ot()*80,(an)=>qt*Math.sin(Math.PI*an))}Ye(/[.!?]$/.test(mt)?320:/,$/.test(mt)?180:60,()=>0.02)}return{windowMs:fe,envelope:qe}}function ce(){if(Y){j(),de("idle");return}if(Y=!0,P.textContent="Stop",je(),_t!=="rest")ht.set(vt("rest")),Bt.mark("rest");de("listening"),Q(700,()=>{de("hearing");let H=performance.now(),fe=()=>{if(!Y||t.state.phase!=="hearing")return;let qe=(performance.now()-H)/1000;t.heard(Math.max(0,0.45+0.35*Math.sin(qe*11)*Math.sin(qe*3.1))),Q(50,fe)};fe()}),Q(2200,()=>{t.heard(0),de("understanding")}),Q(2800,()=>de("thinking")),Q(4000,()=>{if(B.checked&&"speechSynthesis"in window)we();else Me()})}let he=(H,fe="")=>`brain.envelope({ windowMs: ${H.windowMs}, envelope: [${H.envelope.slice(0,5).map(hl).join(", ")}, …] }${fe}) // ${H.envelope.length} levels`;function Me(){if(!Y)return;let H=le(ne);de("speaking"),t.envelope(H),O.set(`brain.phase('speaking')
${he(H)}`),Q(H.envelope.length*H.windowMs+250,()=>{j(),de("idle")})}function we(){let H=new SpeechSynthesisUtterance(ne);H.rate=oe,se=H;let fe=()=>Y&&se===H,qe=!1,ct=!1,Ot=()=>{se=null,speechSynthesis.cancel(),Me()},Ye=()=>{if(!fe()||qe)return;qe=!0;let mt=performance.now();de("speaking"),Q(400,()=>{if(!fe()||ct)return;let Je=le(ne),gt=Je.envelope.length*Je.windowMs;t.envelope(Je,()=>(performance.now()-mt)%gt/1000),O.set(`// this voice gives no word timing: a made-up envelope until it ends
${he(Je,", clock")}`)})};H.onstart=Ye,H.onboundary=(mt)=>{if(!fe()||mt.name!=="word")return;Ye(),ct=!0;let Je=Cg(ne,mt.charIndex,mt.charLength),gt=Pg(Je,oe);if(!gt.envelope.envelope.length)return;let qt=performance.now();t.envelope(gt.envelope,()=>(performance.now()-qt)/1000),N={visemes:gt.visemes,windowMs:gt.envelope.windowMs,t0:qt},O.set(`utterance.onboundary // "${Je}"
brain.envelope(wordMouth(${JSON.stringify(Je)}).envelope, clock)
brain.viseme(${qn(gt.visemes[0]??"rest")}, open) // each frame, from the word's vowels`)},H.onend=()=>{if(fe())j(),de("idle")},H.onerror=()=>{if(!fe())return;if(qe)j(),de("idle");else Ot()},Q(2500,()=>{if(fe()&&!qe)Ot()}),speechSynthesis.cancel(),speechSynthesis.speak(H)}function me(){if(!N)return;let H=N.visemes[Math.floor((performance.now()-N.t0)/N.windowMs)]??"rest";t.viseme(H,H==="rest"?0:t.state.open)}function de(H){t.phase(H),re.mark(H),te.set(`brain.phase(${qn(H)})`)}let Ge=window.matchMedia?.("(prefers-reduced-motion: reduce)"),ge=performance.now();function je(){if(ge=performance.now(),t.state.paused)t.paused(!1)}if(a.addEventListener("pointerdown",je),function H(){if(s?.update(),Ge?.matches&&!t.state.paused&&!Y&&!i?.busy&&t.state.phase==="idle"&&t.state.feeling===null&&performance.now()-ge>4000)t.paused(!0);if(me(),t.tick(),L)z();requestAnimationFrame(H)}(),m&&!zs.some((H)=>H.id===m))M.value=g,v.hidden=!1,b.value=m,S.replaceChildren("Your own VRM file, from ?model=: ",x(m)),Le(m,m);else M.value=m??cl,Mt(M.value)}
