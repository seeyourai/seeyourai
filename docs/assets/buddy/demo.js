var To=1;var Ws=[{vrm:"hips"},{vrm:"spine"},{vrm:"chest"},{vrm:"neck"},{vrm:"head"},{vrm:"leftShoulder"},{vrm:"rightShoulder"},{vrm:"leftUpperArm"},{vrm:"rightUpperArm"},{vrm:"leftLowerArm"},{vrm:"rightLowerArm"},{vrm:"leftHand"},{vrm:"rightHand"},{vrm:"leftUpperLeg"},{vrm:"rightUpperLeg"},{vrm:"leftLowerLeg"},{vrm:"rightLowerLeg"},{vrm:"leftFoot"},{vrm:"rightFoot"}];var wo=[{name:"neutral",label:"Neutral",vrm:"preset"},{name:"happy",label:"Happy",vrm:"preset"},{name:"angry",label:"Grumpy",vrm:"preset"},{name:"sad",label:"Sad",vrm:"preset"},{name:"relaxed",label:"Calm",vrm:"preset"},{name:"surprised",label:"Surprised",vrm:"preset"},{name:"laughing",label:"Laughing",vrm:"custom"},{name:"love",label:"Love",vrm:"custom"},{name:"thinking",label:"Thinking",vrm:"custom",posture:"think"},{name:"sleepy",label:"Sleepy",vrm:"custom"},{name:"silly",label:"Silly",vrm:"custom"},{name:"shy",label:"Shy",vrm:"custom",posture:"shy"},{name:"cool",label:"Cool",vrm:"custom"},{name:"wink",label:"Wink",vrm:"custom"}],Ao=wo.map((e)=>e.name),oh={neutral:{preset:"neutral",intensity:0},happy:{preset:"happy",intensity:1},angry:{preset:"angry",intensity:1},sad:{preset:"sad",intensity:1},relaxed:{preset:"relaxed",intensity:1},surprised:{preset:"surprised",intensity:1},laughing:{preset:"happy",intensity:1,plus:"aa"},love:{preset:"happy",intensity:0.8},thinking:{preset:"neutral",intensity:0,plus:"lookUp"},sleepy:{preset:"relaxed",intensity:1},silly:{preset:"happy",intensity:0.7,plus:"oh"},shy:{preset:"relaxed",intensity:0.5,plus:"lookDown"},cool:{preset:"relaxed",intensity:0.4},wink:{preset:"happy",intensity:0.7,plus:"blinkLeft"}},ul=[{name:"rest",vrm:"neutral",open:0,sounds:"silence, m b p"},{name:"aa",vrm:"aa",open:1,sounds:'a as in "father"'},{name:"ih",vrm:"ih",open:0.35,sounds:'i as in "sit"'},{name:"ee",vrm:"ee",open:0.3,sounds:'e as in "see"'},{name:"oh",vrm:"oh",open:0.8,sounds:'o as in "go"'},{name:"ou",vrm:"ou",open:0.85,sounds:'u as in "you", w'}],Ar=ul.map((e)=>e.name);var Cg=[{name:"wiggle",kind:"procedural",does:"a quick side-to-side shimmy of the whole body"},{name:"tilt",kind:"procedural",does:"the head and body lean to one side and back, curious"},{name:"nod",kind:"procedural",does:'a small forward dip and back up, "yes"'},{name:"bounce",kind:"procedural",does:"a springy hop in place without leaving the ground"},{name:"sway",kind:"procedural",does:"a slow rock from side to side, relaxed"},{name:"twirl",kind:"procedural",does:"one full turn on the spot"},{name:"hop",kind:"clip",does:"a real jump: crouch, leave the ground, land",fallback:"bounce"},{name:"cheer",kind:"clip",does:"arms up in victory",fallback:"bounce"},{name:"peek",kind:"clip",does:"bend forward to look at something low",fallback:"tilt"}],Xs=Cg.map((e)=>e.name);var Pg=[{name:"rest",does:"upright and loose"},{name:"attend",does:'head a little forward and tilted, facing the person: "I am listening"'},{name:"think",does:"head up and turned aside; a hand to the chin if the body can"},{name:"talk",does:"facing the person, small head movements with the speech"},{name:"shy",does:"head down and turned away, shoulders in"},{name:"oops",does:"a small shrink: shoulders up, head back a little"}],Rr=Pg.map((e)=>e.name),Ig=[{name:"idle",does:"nothing under way"},{name:"opening",does:"the microphone is being opened"},{name:"listening",does:"waiting for the person to speak"},{name:"hearing",does:"a voice is heard right now, while listening"},{name:"understanding",does:"what was said is being transcribed and sent"},{name:"thinking",does:"the bot has the question and is working on an answer"},{name:"speaking",does:"the answer is being said aloud"},{name:"error",does:"something went wrong (not heard, failed, timed out)"}],Cr=Ig.map((e)=>e.name);var ah=(e)=>typeof e==="string"&&Ao.includes(e),lh=(e)=>typeof e==="string"&&Ar.includes(e),ch=(e)=>typeof e==="string"&&Xs.includes(e),uh=(e)=>typeof e==="string"&&Cr.includes(e),hh=(e)=>typeof e==="string"&&Rr.includes(e),dh=(e)=>e==="user"||e==="away"||typeof e==="object"&&e!==null&&typeof e.x==="number"&&typeof e.y==="number"&&Number.isFinite(e.x)&&Number.isFinite(e.y);var Ir=Object.freeze({v:To,phase:"idle",feeling:null,intensity:null,viseme:"rest",weight:0,open:0,heard:0,gaze:null,blink:"auto",posture:null,emote:null,visible:!0,paused:!1}),Lg=(e)=>e<0?0:e>1?1:e,hl=(e)=>typeof e==="number"&&Number.isFinite(e)?Lg(e):void 0;function fh(e){let t=[],n={};if(typeof e!=="object"||e===null||Array.isArray(e))return{update:n,problems:["an update is a JSON object"]};let i=e,s=(r)=>t.push(`${r}: ${JSON.stringify(i[r])} is not allowed`);for(let r of Object.keys(i)){let o=i[r];switch(r){case"v":if(typeof o==="number"&&Number.isInteger(o))n.v=o;else s(r);break;case"phase":if(uh(o))n.phase=o;else s(r);break;case"feeling":if(o===null||ah(o))n.feeling=o;else s(r);break;case"intensity":if(o===null)n.intensity=null;else{let a=hl(o);if(a===void 0)s(r);else n.intensity=a}break;case"viseme":if(lh(o))n.viseme=o;else s(r);break;case"weight":case"open":case"heard":{let a=hl(o);if(a===void 0)s(r);else n[r]=a;break}case"gaze":if(o===null)n.gaze=null;else if(dh(o))n.gaze=typeof o==="string"?o:{x:Math.max(-1,Math.min(1,o.x)),y:Math.max(-1,Math.min(1,o.y))};else s(r);break;case"blink":if(o==="auto")n.blink="auto";else{let a=hl(o);if(a===void 0)s(r);else n.blink=a}break;case"posture":if(o===null||hh(o))n.posture=o;else s(r);break;case"emote":{let a=o;if(a===null)n.emote=null;else if(typeof a==="object"&&ch(a.name)&&typeof a.seq==="number"&&Number.isFinite(a.seq))n.emote={name:a.name,seq:a.seq};else s(r);break}case"visible":case"paused":if(typeof o==="boolean")n[r]=o;else s(r);break;default:t.push(`${r}: not a buddy field`)}}if(n.v!==void 0&&n.v>To)t.push(`v ${n.v} is newer than this package (${To}): unknown fields were dropped`);return{update:n,problems:t}}function Ro(e,t){let n={...e};for(let i of Object.keys(t)){let s=t[i];if(s!==void 0)n[i]=s}return n}var Pr={type:"number",minimum:0,maximum:1},Ng={oneOf:[{enum:["user","away"]},{type:"object",required:["x","y"],additionalProperties:!1,properties:{x:{type:"number",minimum:-1,maximum:1},y:{type:"number",minimum:-1,maximum:1}}}]},rT={$schema:"https://json-schema.org/draft/2020-12/schema",$id:"buddy-update.schema.json",title:"Buddy update",description:"One update to a buddy. Every field optional; a field left out keeps its last value; null returns to the phase default.",type:"object",additionalProperties:!1,properties:{v:{type:"integer",minimum:1},phase:{enum:[...Cr]},feeling:{enum:[...Ao,null]},intensity:{oneOf:[Pr,{type:"null"}]},viseme:{enum:[...Ar]},weight:Pr,open:Pr,heard:Pr,gaze:{oneOf:[Ng,{type:"null"}]},blink:{oneOf:[{const:"auto"},Pr]},posture:{enum:[...Rr,null]},emote:{oneOf:[{type:"null"},{type:"object",required:["name","seq"],additionalProperties:!1,properties:{name:{enum:[...Xs]},seq:{type:"number"}}}]},visible:{type:"boolean"},paused:{type:"boolean"}}},oT={$schema:"https://json-schema.org/draft/2020-12/schema",$id:"buddy-manifest.schema.json",title:"Buddy manifest",description:"Which buddy a page shows. avatar null = no buddy (the page keeps its own look).",type:"object",required:["standard","avatar"],properties:{standard:{type:"integer",minimum:1},name:{type:"string"},license:{type:"string"},author:{type:"string"},avatar:{oneOf:[{type:"null"},{type:"object",required:["format","url"],properties:{format:{const:"vrm"},url:{type:"string",minLength:1},feelings:{type:"array",items:{enum:[...Ao]}},moves:{type:"object",propertyNames:{enum:["idle","walk","pose","sit",...Xs]},additionalProperties:{type:"string"}}}}]}}};function ph(e){if(!(e>0.12))return 0;return Math.min(1,Math.sqrt((e-0.12)/0.88))}function mh(e,t){let n=Math.floor(t*1000/e.windowMs);return n>=0&&n<e.envelope.length?e.envelope[n]:0}function gh(e,t){return t*1000>=e.windowMs*e.envelope.length}function _h(e){let t=e/1000;return Math.max(0,Math.sin(t*25)*0.5+Math.sin(t*7.3)*0.25+0.15)}function xh(e,t,n){let i=e+(t-e)*(1-Math.exp(-Math.max(0,n)/25));return i<0.002?0:i}var yh=(e)=>Math.round(e*1000)/1000;function vh(e={}){let t=e.now??(typeof performance<"u"?()=>performance.now():()=>Date.now()),n=e.fadeMs??250,i=e.holdMs===void 0?2500:e.holdMs,s=e.fakeMouth??!0,r={...Ir},o={...Ir},a=null,l=null,c=!1,u=0,h=0,d=-1/0,f=0,p=null,g=0,m=new Set,_=(T)=>{o=Ro(o,T)};function E(T){if(!a)return{feeling:o.feeling,intensity:o.intensity};let S=T-a.start,x;if(a.out!==null){if(x=Math.max(0,1-(T-a.out)/n)*Math.min(1,(a.out-a.start)/n),x<=0)return a=null,{feeling:null,intensity:null}}else if(x=Math.min(1,S/n),a.holdMs!==null&&S>=n+a.holdMs)a.out=T;return{feeling:a.name,intensity:yh(a.peak*x)}}function b(T){if(l){let S=l.clock?l.clock():(T-l.start)/1000;if(!l.clock&&gh(l.e,S))l=null;else return mh(l.e,S)}if(T-d<250)return h;if(s&&o.phase==="speaking"&&!c)return _h(T-u);return 0}let M={get state(){return r},subscribe(T){return m.add(T),()=>{m.delete(T)}},phase(T){if(T!==o.phase){if(l=null,T==="speaking")c=!1,u=t()}_({phase:T})},feel(T,S={}){if(T==="neutral"){M.clearFeeling();return}a={name:T,peak:Math.max(0,Math.min(1,S.intensity??1)),start:t(),holdMs:S.holdMs===void 0?i:S.holdMs,out:null}},clearFeeling(){if(a&&a.out===null)a.out=t();_({feeling:null,intensity:null})},envelope(T,S){if(!(T.windowMs>0)||!T.envelope.length)return;l={e:T,start:t(),clock:S??null},c=!0},loudness(T){d=t(),h=Math.max(0,Math.min(1,T))},viseme(T,S=1){_({viseme:T,weight:Math.max(0,Math.min(1,S))})},heard(T){_({heard:Math.max(0,Math.min(1,T))})},gaze(T){_({gaze:T})},posture(T){_({posture:T})},blink(T){_({blink:T})},emote(T){_({emote:{name:T,seq:++g}})},visible(T){_({visible:T})},paused(T){_({paused:T})},tick(){let T=t(),S=p===null?1/0:T-p;p=T,f=xh(f,ph(b(T)),S);let x=E(T),y={...o,feeling:x.feeling,intensity:x.intensity,open:yh(f)},C={};for(let N of Object.keys(y))if(JSON.stringify(y[N])!==JSON.stringify(r[N]))C[N]=y[N];if(r=y,!Object.keys(C).length)return null;for(let N of[...m])try{N(C)}catch{}return C}};return M}var Zn="187",qi={LEFT:0,MIDDLE:1,RIGHT:2,ROTATE:0,DOLLY:1,PAN:2},Yi={ROTATE:0,PAN:1,DOLLY_PAN:2,DOLLY_ROTATE:3},cd=0,Bl=1,ud=2;var Wr=1,hd=2,cr=3,Zi=0,dn=1,jt=2,Es=0,Xr=1,Hl=2,kl=3,zl=4,dd=5;var ur=100,fd=101,pd=102,md=103,gd=104,_d=200,xd=201,yd=202,vd=203,Md=204,Sd=205,Ed=206,bd=207,Td=208,wd=209,Ad=210,Rd=211,Cd=212,Pd=213,Id=214,Ld=0,Nd=1,Ud=2,Vl=3,Dd=4,Od=5,Fd=6,Bd=7,Hd=0,kd=1,zd=2,ri=0,Gl=1,Wl=2,Xl=3,ql=4,Yl=5,Zl=6,$l=7;var qr=301,hr=302,na=303,ia=304,$i=1000,ji=1001,dr=1002,An=1003,fr=1004;var wi=1005;var rn=1006,Ki=1007;var Rn=1008;var $n=1009,Vd=1010,Gd=1011,Yr=1012,jl=1013,Ji=1014,Ai=1015,oi=1016,Kl=1017,Jl=1018,bs=1020,Wd=35902,Xd=35899,qd=1021,Yd=1022,jn=1023,pr=1026,Qi=1027,Zd=1028,Ql=1029,Ts=1030,ec=1031;var tc=1033,sa=33776,ra=33777,oa=33778,aa=33779,nc=35840,ic=35841,sc=35842,rc=35843,oc=36196,ac=37492,lc=37496,cc=37488,uc=37489,la=37490,hc=37491,dc=37808,fc=37809,pc=37810,mc=37811,gc=37812,_c=37813,xc=37814,yc=37815,vc=37816,Mc=37817,Sc=37818,Ec=37819,bc=37820,Tc=37821,wc=36492,Ac=36494,Rc=36495,Cc=36283,Pc=36284,ca=36285,Ic=36286;var Zr=2300,mr=2301;var Lc=0,$r=1,gr=2;var jr=0,$d=1,Ri="",Cn="srgb",Pn="srgb-linear",Nc="linear",Dt="srgb";var jd=512,Kd=513,Jd=514,Uc=515,Qd=516,ef=517,Dc=518,Oc=519;var Fc=35048;var Bc="300 es",Hc=2000;function Ug(e){for(let t=e.length-1;t>=0;--t)if(e[t]>=65535)return!0;return!1}function Dg(e){return ArrayBuffer.isView(e)&&!(e instanceof DataView)}function ar(e){return document.createElementNS("http://www.w3.org/1999/xhtml",e)}function tf(){let e=ar("canvas");return e.style.display="block",e}var Mh={},lr=null;function Gr(...e){let t="THREE."+e.shift();if(lr)lr("log",t,...e);else console.log(t,...e)}function nf(e){let t=e[0];if(typeof t==="string"&&t.startsWith("TSL:")){let n=e[1];if(n&&n.isStackTrace)e[0]+=" "+n.getLocation();else e[1]='Stack trace not available. Enable "THREE.Node.captureStackTrace" to capture stack traces.'}return e}function He(...e){e=nf(e);let t="THREE."+e.shift();if(lr)lr("warn",t,...e);else{let n=e[0];if(n&&n.isStackTrace)console.warn(n.getError(t));else console.warn(t,...e)}}function Ze(...e){e=nf(e);let t="THREE."+e.shift();if(lr)lr("error",t,...e);else{let n=e[0];if(n&&n.isStackTrace)console.error(n.getError(t));else console.error(t,...e)}}function vs(...e){let t=e.join(" ");if(t in Mh)return;Mh[t]=!0,He(...e)}function sf(e,t,n){return new Promise(function(i,s){function r(){switch(e.clientWaitSync(t,e.SYNC_FLUSH_COMMANDS_BIT,0)){case e.WAIT_FAILED:s();break;case e.TIMEOUT_EXPIRED:setTimeout(r,n);break;default:i()}}setTimeout(r,n)})}var rf={[0]:0,[2]:6,[4]:4,[3]:5,[1]:1,[6]:2,[7]:7,[5]:3};class ai{addEventListener(e,t){if(this._listeners===void 0)this._listeners={};let n=this._listeners;if(n[e]===void 0)n[e]=[];if(n[e].indexOf(t)===-1)n[e].push(t)}hasEventListener(e,t){let n=this._listeners;if(n===void 0)return!1;return n[e]!==void 0&&n[e].indexOf(t)!==-1}removeEventListener(e,t){let n=this._listeners;if(n===void 0)return;let i=n[e];if(i!==void 0){let s=i.indexOf(t);if(s!==-1)i.splice(s,1)}}dispatchEvent(e){let t=this._listeners;if(t===void 0)return;let n=t[e.type];if(n!==void 0){e.target=this;let i=n.slice(0);for(let s=0,r=i.length;s<r;s++)i[s].call(this,e);e.target=null}}}var cn=["00","01","02","03","04","05","06","07","08","09","0a","0b","0c","0d","0e","0f","10","11","12","13","14","15","16","17","18","19","1a","1b","1c","1d","1e","1f","20","21","22","23","24","25","26","27","28","29","2a","2b","2c","2d","2e","2f","30","31","32","33","34","35","36","37","38","39","3a","3b","3c","3d","3e","3f","40","41","42","43","44","45","46","47","48","49","4a","4b","4c","4d","4e","4f","50","51","52","53","54","55","56","57","58","59","5a","5b","5c","5d","5e","5f","60","61","62","63","64","65","66","67","68","69","6a","6b","6c","6d","6e","6f","70","71","72","73","74","75","76","77","78","79","7a","7b","7c","7d","7e","7f","80","81","82","83","84","85","86","87","88","89","8a","8b","8c","8d","8e","8f","90","91","92","93","94","95","96","97","98","99","9a","9b","9c","9d","9e","9f","a0","a1","a2","a3","a4","a5","a6","a7","a8","a9","aa","ab","ac","ad","ae","af","b0","b1","b2","b3","b4","b5","b6","b7","b8","b9","ba","bb","bc","bd","be","bf","c0","c1","c2","c3","c4","c5","c6","c7","c8","c9","ca","cb","cc","cd","ce","cf","d0","d1","d2","d3","d4","d5","d6","d7","d8","d9","da","db","dc","dd","de","df","e0","e1","e2","e3","e4","e5","e6","e7","e8","e9","ea","eb","ec","ed","ee","ef","f0","f1","f2","f3","f4","f5","f6","f7","f8","f9","fa","fb","fc","fd","fe","ff"],Sh=1234567,zr=Math.PI/180,Ms=180/Math.PI;function li(){let e=Math.random()*4294967295|0,t=Math.random()*4294967295|0,n=Math.random()*4294967295|0,i=Math.random()*4294967295|0;return(cn[e&255]+cn[e>>8&255]+cn[e>>16&255]+cn[e>>24&255]+"-"+cn[t&255]+cn[t>>8&255]+"-"+cn[t>>16&15|64]+cn[t>>24&255]+"-"+cn[n&63|128]+cn[n>>8&255]+"-"+cn[n>>16&255]+cn[n>>24&255]+cn[i&255]+cn[i>>8&255]+cn[i>>16&255]+cn[i>>24&255]).toLowerCase()}function rt(e,t,n){return Math.max(t,Math.min(n,e))}function kc(e,t){return(e%t+t)%t}function Og(e,t,n,i,s){return i+(e-t)*(s-i)/(n-t)}function Fg(e,t,n){if(e!==t)return(n-e)/(t-e);else return 0}function Vr(e,t,n){return(1-n)*e+n*t}function Bg(e,t,n,i){return Vr(e,t,1-Math.exp(-n*i))}function Hg(e,t=1){return t-Math.abs(kc(e,t*2)-t)}function kg(e,t,n){if(e<=t)return 0;if(e>=n)return 1;return e=(e-t)/(n-t),e*e*(3-2*e)}function zg(e,t,n){if(e<=t)return 0;if(e>=n)return 1;return e=(e-t)/(n-t),e*e*e*(e*(e*6-15)+10)}function Vg(e,t){return e+Math.floor(Math.random()*(t-e+1))}function Gg(e,t){return e+Math.random()*(t-e)}function Wg(e){return e*(0.5-Math.random())}function Xg(e){if(e!==void 0)Sh=e;let t=Sh+=1831565813;return t=Math.imul(t^t>>>15,t|1),t^=t+Math.imul(t^t>>>7,t|61),((t^t>>>14)>>>0)/4294967296}function qg(e){return e*zr}function Yg(e){return e*Ms}function Zg(e){return e>0&&Number.isInteger(e)&&2**Math.round(Math.log2(e))===e}function $g(e){return Math.pow(2,Math.ceil(Math.log(e)/Math.LN2))}function zc(e){return Math.pow(2,Math.floor(Math.log(e)/Math.LN2))}function jg(e,t,n,i,s){let{cos:r,sin:o}=Math,a=r(n/2),l=o(n/2),c=r((t+i)/2),u=o((t+i)/2),h=r((t-i)/2),d=o((t-i)/2),f=r((i-t)/2),p=o((i-t)/2);switch(s){case"XYX":e.set(a*u,l*h,l*d,a*c);break;case"YZY":e.set(l*d,a*u,l*h,a*c);break;case"ZXZ":e.set(l*h,l*d,a*u,a*c);break;case"XZX":e.set(a*u,l*p,l*f,a*c);break;case"YXY":e.set(l*f,a*u,l*p,a*c);break;case"ZYZ":e.set(l*p,l*f,a*u,a*c);break;default:He("MathUtils: .setQuaternionFromProperEuler() encountered an unknown order: "+s)}}function ua(e){switch(e.constructor){case Uint32Array:return 4294967295;case Uint16Array:return 65535;case Uint8Array:case Uint8ClampedArray:return 255;case Int32Array:return 2147483647;case Int16Array:return 32767;case Int8Array:return 127;default:return}}function Vc(e,t){if(t.constructor===Float32Array)return e;let n=ua(t);if(n===void 0)throw Error("THREE.MathUtils: Invalid component type.");return Math.max(e/n,-1)}function Gc(e,t){if(t.constructor===Float32Array)return e;let n=ua(t);if(n===void 0)throw Error("THREE.MathUtils: Invalid component type.");return Math.round(e*n)}var Ge={DEG2RAD:zr,RAD2DEG:Ms,generateUUID:li,clamp:rt,euclideanModulo:kc,mapLinear:Og,inverseLerp:Fg,lerp:Vr,damp:Bg,pingpong:Hg,smoothstep:kg,smootherstep:zg,randInt:Vg,randFloat:Gg,randFloatSpread:Wg,seededRandom:Xg,degToRad:qg,radToDeg:Yg,isPowerOfTwo:Zg,ceilPowerOfTwo:$g,floorPowerOfTwo:zc,setQuaternionFromProperEuler:jg,normalize:Gc,denormalize:Vc};class Fe{static{this.prototype.isVector2=!0}constructor(e=0,t=0){this.x=e,this.y=t}get width(){return this.x}set width(e){this.x=e}get height(){return this.y}set height(e){this.y=e}set(e,t){return this.x=e,this.y=t,this}setScalar(e){return this.x=e,this.y=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;default:throw Error("THREE.Vector2: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;default:throw Error("THREE.Vector2: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y)}copy(e){return this.x=e.x,this.y=e.y,this}add(e){return this.x+=e.x,this.y+=e.y,this}addScalar(e){return this.x+=e,this.y+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this}subScalar(e){return this.x-=e,this.y-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this}multiply(e){return this.x*=e.x,this.y*=e.y,this}multiplyScalar(e){return this.x*=e,this.y*=e,this}divide(e){return this.x/=e.x,this.y/=e.y,this}divideScalar(e){return this.multiplyScalar(1/e)}applyMatrix3(e){let t=this.x,n=this.y,i=e.elements;return this.x=i[0]*t+i[3]*n+i[6],this.y=i[1]*t+i[4]*n+i[7],this}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this}clamp(e,t){return this.x=rt(this.x,e.x,t.x),this.y=rt(this.y,e.y,t.y),this}clampScalar(e,t){return this.x=rt(this.x,e,t),this.y=rt(this.y,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(rt(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this}negate(){return this.x=-this.x,this.y=-this.y,this}dot(e){return this.x*e.x+this.y*e.y}cross(e){return this.x*e.y-this.y*e.x}lengthSq(){return this.x*this.x+this.y*this.y}length(){return Math.sqrt(this.x*this.x+this.y*this.y)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)}normalize(){return this.divideScalar(this.length()||1)}angle(){return Math.atan2(-this.y,-this.x)+Math.PI}angleTo(e){let t=Math.sqrt(this.lengthSq()*e.lengthSq());if(t===0)return Math.PI/2;let n=this.dot(e)/t;return Math.acos(rt(n,-1,1))}distanceTo(e){return Math.sqrt(this.distanceToSquared(e))}distanceToSquared(e){let t=this.x-e.x,n=this.y-e.y;return t*t+n*n}manhattanDistanceTo(e){return Math.abs(this.x-e.x)+Math.abs(this.y-e.y)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this}equals(e){return e.x===this.x&&e.y===this.y}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this}rotateAround(e,t){let n=Math.cos(t),i=Math.sin(t),s=this.x-e.x,r=this.y-e.y;return this.x=s*n-r*i+e.x,this.y=s*i+r*n+e.y,this}random(){return this.x=Math.random(),this.y=Math.random(),this}*[Symbol.iterator](){yield this.x,yield this.y}}class _e{constructor(e=0,t=0,n=0,i=1){this.isQuaternion=!0,this._x=e,this._y=t,this._z=n,this._w=i}static slerpFlat(e,t,n,i,s,r,o){let a=n[i+0],l=n[i+1],c=n[i+2],u=n[i+3],h=s[r+0],d=s[r+1],f=s[r+2],p=s[r+3];if(u!==p||a!==h||l!==d||c!==f){let g=a*h+l*d+c*f+u*p;if(g<0)h=-h,d=-d,f=-f,p=-p,g=-g;let m=1-o;if(g<0.9995){let _=Math.acos(g),E=Math.sin(_);m=Math.sin(m*_)/E,o=Math.sin(o*_)/E,a=a*m+h*o,l=l*m+d*o,c=c*m+f*o,u=u*m+p*o}else{a=a*m+h*o,l=l*m+d*o,c=c*m+f*o,u=u*m+p*o;let _=1/Math.sqrt(a*a+l*l+c*c+u*u);a*=_,l*=_,c*=_,u*=_}}e[t]=a,e[t+1]=l,e[t+2]=c,e[t+3]=u}static multiplyQuaternionsFlat(e,t,n,i,s,r){let o=n[i],a=n[i+1],l=n[i+2],c=n[i+3],u=s[r],h=s[r+1],d=s[r+2],f=s[r+3];return e[t]=o*f+c*u+a*d-l*h,e[t+1]=a*f+c*h+l*u-o*d,e[t+2]=l*f+c*d+o*h-a*u,e[t+3]=c*f-o*u-a*h-l*d,e}get x(){return this._x}set x(e){this._x=e,this._onChangeCallback()}get y(){return this._y}set y(e){this._y=e,this._onChangeCallback()}get z(){return this._z}set z(e){this._z=e,this._onChangeCallback()}get w(){return this._w}set w(e){this._w=e,this._onChangeCallback()}set(e,t,n,i){return this._x=e,this._y=t,this._z=n,this._w=i,this._onChangeCallback(),this}clone(){return new this.constructor(this._x,this._y,this._z,this._w)}copy(e){return this._x=e.x,this._y=e.y,this._z=e.z,this._w=e.w,this._onChangeCallback(),this}setFromEuler(e,t=!0){let{_x:n,_y:i,_z:s,_order:r}=e,{cos:o,sin:a}=Math,l=o(n/2),c=o(i/2),u=o(s/2),h=a(n/2),d=a(i/2),f=a(s/2);switch(r){case"XYZ":this._x=h*c*u+l*d*f,this._y=l*d*u-h*c*f,this._z=l*c*f+h*d*u,this._w=l*c*u-h*d*f;break;case"YXZ":this._x=h*c*u+l*d*f,this._y=l*d*u-h*c*f,this._z=l*c*f-h*d*u,this._w=l*c*u+h*d*f;break;case"ZXY":this._x=h*c*u-l*d*f,this._y=l*d*u+h*c*f,this._z=l*c*f+h*d*u,this._w=l*c*u-h*d*f;break;case"ZYX":this._x=h*c*u-l*d*f,this._y=l*d*u+h*c*f,this._z=l*c*f-h*d*u,this._w=l*c*u+h*d*f;break;case"YZX":this._x=h*c*u+l*d*f,this._y=l*d*u+h*c*f,this._z=l*c*f-h*d*u,this._w=l*c*u-h*d*f;break;case"XZY":this._x=h*c*u-l*d*f,this._y=l*d*u-h*c*f,this._z=l*c*f+h*d*u,this._w=l*c*u+h*d*f;break;default:He("Quaternion: .setFromEuler() encountered an unknown order: "+r)}if(t===!0)this._onChangeCallback();return this}setFromAxisAngle(e,t){let n=t/2,i=Math.sin(n);return this._x=e.x*i,this._y=e.y*i,this._z=e.z*i,this._w=Math.cos(n),this._onChangeCallback(),this}setFromRotationMatrix(e){let t=e.elements,n=t[0],i=t[4],s=t[8],r=t[1],o=t[5],a=t[9],l=t[2],c=t[6],u=t[10],h=n+o+u;if(h>0){let d=0.5/Math.sqrt(h+1);this._w=0.25/d,this._x=(c-a)*d,this._y=(s-l)*d,this._z=(r-i)*d}else if(n>o&&n>u){let d=2*Math.sqrt(1+n-o-u);this._w=(c-a)/d,this._x=0.25*d,this._y=(i+r)/d,this._z=(s+l)/d}else if(o>u){let d=2*Math.sqrt(1+o-n-u);this._w=(s-l)/d,this._x=(i+r)/d,this._y=0.25*d,this._z=(a+c)/d}else{let d=2*Math.sqrt(1+u-n-o);this._w=(r-i)/d,this._x=(s+l)/d,this._y=(a+c)/d,this._z=0.25*d}return this._onChangeCallback(),this}setFromUnitVectors(e,t){let n=e.dot(t)+1;if(n<0.00000001)if(n=0,Math.abs(e.x)>Math.abs(e.z))this._x=-e.y,this._y=e.x,this._z=0,this._w=n;else this._x=0,this._y=-e.z,this._z=e.y,this._w=n;else this._x=e.y*t.z-e.z*t.y,this._y=e.z*t.x-e.x*t.z,this._z=e.x*t.y-e.y*t.x,this._w=n;return this.normalize()}angleTo(e){return 2*Math.acos(Math.abs(rt(this.dot(e),-1,1)))}rotateTowards(e,t){let n=this.angleTo(e);if(n===0)return this;let i=Math.min(1,t/n);return this.slerp(e,i),this}identity(){return this.set(0,0,0,1)}invert(){return this.conjugate()}conjugate(){return this._x*=-1,this._y*=-1,this._z*=-1,this._onChangeCallback(),this}dot(e){return this._x*e._x+this._y*e._y+this._z*e._z+this._w*e._w}lengthSq(){return this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w}length(){return Math.sqrt(this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w)}normalize(){let e=this.length();if(e===0)this._x=0,this._y=0,this._z=0,this._w=1;else e=1/e,this._x=this._x*e,this._y=this._y*e,this._z=this._z*e,this._w=this._w*e;return this._onChangeCallback(),this}multiply(e){return this.multiplyQuaternions(this,e)}premultiply(e){return this.multiplyQuaternions(e,this)}multiplyQuaternions(e,t){let{_x:n,_y:i,_z:s,_w:r}=e,{_x:o,_y:a,_z:l,_w:c}=t;return this._x=n*c+r*o+i*l-s*a,this._y=i*c+r*a+s*o-n*l,this._z=s*c+r*l+n*a-i*o,this._w=r*c-n*o-i*a-s*l,this._onChangeCallback(),this}slerp(e,t){let{_x:n,_y:i,_z:s,_w:r}=e,o=this.dot(e);if(o<0)n=-n,i=-i,s=-s,r=-r,o=-o;let a=1-t;if(o<0.9995){let l=Math.acos(o),c=Math.sin(l);a=Math.sin(a*l)/c,t=Math.sin(t*l)/c,this._x=this._x*a+n*t,this._y=this._y*a+i*t,this._z=this._z*a+s*t,this._w=this._w*a+r*t,this._onChangeCallback()}else this._x=this._x*a+n*t,this._y=this._y*a+i*t,this._z=this._z*a+s*t,this._w=this._w*a+r*t,this.normalize();return this}slerpQuaternions(e,t,n){return this.copy(e).slerp(t,n)}random(){let e=2*Math.PI*Math.random(),t=2*Math.PI*Math.random(),n=Math.random(),i=Math.sqrt(1-n),s=Math.sqrt(n);return this.set(i*Math.sin(e),i*Math.cos(e),s*Math.sin(t),s*Math.cos(t))}equals(e){return e._x===this._x&&e._y===this._y&&e._z===this._z&&e._w===this._w}fromArray(e,t=0){return this._x=e[t],this._y=e[t+1],this._z=e[t+2],this._w=e[t+3],this._onChangeCallback(),this}toArray(e=[],t=0){return e[t]=this._x,e[t+1]=this._y,e[t+2]=this._z,e[t+3]=this._w,e}fromBufferAttribute(e,t){return this._x=e.getX(t),this._y=e.getY(t),this._z=e.getZ(t),this._w=e.getW(t),this._onChangeCallback(),this}toJSON(){return this.toArray()}_onChange(e){return this._onChangeCallback=e,this}_onChangeCallback(){}*[Symbol.iterator](){yield this._x,yield this._y,yield this._z,yield this._w}}class A{static{this.prototype.isVector3=!0}constructor(e=0,t=0,n=0){this.x=e,this.y=t,this.z=n}set(e,t,n){if(n===void 0)n=this.z;return this.x=e,this.y=t,this.z=n,this}setScalar(e){return this.x=e,this.y=e,this.z=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setZ(e){return this.z=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;case 2:this.z=t;break;default:throw Error("THREE.Vector3: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;case 2:return this.z;default:throw Error("THREE.Vector3: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y,this.z)}copy(e){return this.x=e.x,this.y=e.y,this.z=e.z,this}add(e){return this.x+=e.x,this.y+=e.y,this.z+=e.z,this}addScalar(e){return this.x+=e,this.y+=e,this.z+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this.z=e.z+t.z,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this.z+=e.z*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this.z-=e.z,this}subScalar(e){return this.x-=e,this.y-=e,this.z-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this.z=e.z-t.z,this}multiply(e){return this.x*=e.x,this.y*=e.y,this.z*=e.z,this}multiplyScalar(e){return this.x*=e,this.y*=e,this.z*=e,this}multiplyVectors(e,t){return this.x=e.x*t.x,this.y=e.y*t.y,this.z=e.z*t.z,this}applyEuler(e){return this.applyQuaternion(Eh.setFromEuler(e))}applyAxisAngle(e,t){return this.applyQuaternion(Eh.setFromAxisAngle(e,t))}applyMatrix3(e){let t=this.x,n=this.y,i=this.z,s=e.elements;return this.x=s[0]*t+s[3]*n+s[6]*i,this.y=s[1]*t+s[4]*n+s[7]*i,this.z=s[2]*t+s[5]*n+s[8]*i,this}applyNormalMatrix(e){return this.applyMatrix3(e).normalize()}applyMatrix4(e){let t=this.x,n=this.y,i=this.z,s=e.elements,r=1/(s[3]*t+s[7]*n+s[11]*i+s[15]);return this.x=(s[0]*t+s[4]*n+s[8]*i+s[12])*r,this.y=(s[1]*t+s[5]*n+s[9]*i+s[13])*r,this.z=(s[2]*t+s[6]*n+s[10]*i+s[14])*r,this}applyQuaternion(e){let t=this.x,n=this.y,i=this.z,{x:s,y:r,z:o,w:a}=e,l=2*(r*i-o*n),c=2*(o*t-s*i),u=2*(s*n-r*t);return this.x=t+a*l+r*u-o*c,this.y=n+a*c+o*l-s*u,this.z=i+a*u+s*c-r*l,this}project(e){return this.applyMatrix4(e.matrixWorldInverse).applyMatrix4(e.projectionMatrix)}unproject(e){return this.applyMatrix4(e.projectionMatrixInverse).applyMatrix4(e.matrixWorld)}transformDirection(e){let t=this.x,n=this.y,i=this.z,s=e.elements;return this.x=s[0]*t+s[4]*n+s[8]*i,this.y=s[1]*t+s[5]*n+s[9]*i,this.z=s[2]*t+s[6]*n+s[10]*i,this.normalize()}divide(e){return this.x/=e.x,this.y/=e.y,this.z/=e.z,this}divideScalar(e){return this.multiplyScalar(1/e)}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this.z=Math.min(this.z,e.z),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this.z=Math.max(this.z,e.z),this}clamp(e,t){return this.x=rt(this.x,e.x,t.x),this.y=rt(this.y,e.y,t.y),this.z=rt(this.z,e.z,t.z),this}clampScalar(e,t){return this.x=rt(this.x,e,t),this.y=rt(this.y,e,t),this.z=rt(this.z,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(rt(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this.z=Math.floor(this.z),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this.z=Math.ceil(this.z),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this.z=Math.round(this.z),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this.z=Math.trunc(this.z),this}negate(){return this.x=-this.x,this.y=-this.y,this.z=-this.z,this}dot(e){return this.x*e.x+this.y*e.y+this.z*e.z}lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z}length(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z)}normalize(){return this.divideScalar(this.length()||1)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this.z+=(e.z-this.z)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this.z=e.z+(t.z-e.z)*n,this}cross(e){return this.crossVectors(this,e)}crossVectors(e,t){let{x:n,y:i,z:s}=e,{x:r,y:o,z:a}=t;return this.x=i*a-s*o,this.y=s*r-n*a,this.z=n*o-i*r,this}projectOnVector(e){let t=e.lengthSq();if(t===0)return this.set(0,0,0);let n=e.dot(this)/t;return this.copy(e).multiplyScalar(n)}projectOnPlane(e){return dl.copy(this).projectOnVector(e),this.sub(dl)}reflect(e){return this.sub(dl.copy(e).multiplyScalar(2*this.dot(e)))}angleTo(e){let t=Math.sqrt(this.lengthSq()*e.lengthSq());if(t===0)return Math.PI/2;let n=this.dot(e)/t;return Math.acos(rt(n,-1,1))}distanceTo(e){return Math.sqrt(this.distanceToSquared(e))}distanceToSquared(e){let t=this.x-e.x,n=this.y-e.y,i=this.z-e.z;return t*t+n*n+i*i}manhattanDistanceTo(e){return Math.abs(this.x-e.x)+Math.abs(this.y-e.y)+Math.abs(this.z-e.z)}setFromSpherical(e){return this.setFromSphericalCoords(e.radius,e.phi,e.theta)}setFromSphericalCoords(e,t,n){let i=Math.sin(t)*e;return this.x=i*Math.sin(n),this.y=Math.cos(t)*e,this.z=i*Math.cos(n),this}setFromCylindrical(e){return this.setFromCylindricalCoords(e.radius,e.theta,e.y)}setFromCylindricalCoords(e,t,n){return this.x=e*Math.sin(t),this.y=n,this.z=e*Math.cos(t),this}setFromMatrixPosition(e){let t=e.elements;return this.x=t[12],this.y=t[13],this.z=t[14],this}setFromMatrixScale(e){let t=this.setFromMatrixColumn(e,0).length(),n=this.setFromMatrixColumn(e,1).length(),i=this.setFromMatrixColumn(e,2).length();return this.x=t,this.y=n,this.z=i,this}setFromMatrixColumn(e,t){return this.fromArray(e.elements,t*4)}setFromMatrix3Column(e,t){return this.fromArray(e.elements,t*3)}setFromEuler(e){return this.x=e._x,this.y=e._y,this.z=e._z,this}setFromColor(e){return this.x=e.r,this.y=e.g,this.z=e.b,this}equals(e){return e.x===this.x&&e.y===this.y&&e.z===this.z}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this.z=e[t+2],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e[t+2]=this.z,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this.z=e.getZ(t),this}random(){return this.x=Math.random(),this.y=Math.random(),this.z=Math.random(),this}randomDirection(){let e=Math.random()*Math.PI*2,t=Math.random()*2-1,n=Math.sqrt(1-t*t);return this.x=n*Math.cos(e),this.y=t,this.z=n*Math.sin(e),this}*[Symbol.iterator](){yield this.x,yield this.y,yield this.z}}var dl=new A,Eh=new _e;class ze{static{this.prototype.isMatrix3=!0}constructor(e,t,n,i,s,r,o,a,l){if(this.elements=[1,0,0,0,1,0,0,0,1],e!==void 0)this.set(e,t,n,i,s,r,o,a,l)}set(e,t,n,i,s,r,o,a,l){let c=this.elements;return c[0]=e,c[1]=i,c[2]=o,c[3]=t,c[4]=s,c[5]=a,c[6]=n,c[7]=r,c[8]=l,this}identity(){return this.set(1,0,0,0,1,0,0,0,1),this}copy(e){let t=this.elements,n=e.elements;return t[0]=n[0],t[1]=n[1],t[2]=n[2],t[3]=n[3],t[4]=n[4],t[5]=n[5],t[6]=n[6],t[7]=n[7],t[8]=n[8],this}extractBasis(e,t,n){return e.setFromMatrix3Column(this,0),t.setFromMatrix3Column(this,1),n.setFromMatrix3Column(this,2),this}setFromMatrix4(e){let t=e.elements;return this.set(t[0],t[4],t[8],t[1],t[5],t[9],t[2],t[6],t[10]),this}multiply(e){return this.multiplyMatrices(this,e)}premultiply(e){return this.multiplyMatrices(e,this)}multiplyMatrices(e,t){let n=e.elements,i=t.elements,s=this.elements,r=n[0],o=n[3],a=n[6],l=n[1],c=n[4],u=n[7],h=n[2],d=n[5],f=n[8],p=i[0],g=i[3],m=i[6],_=i[1],E=i[4],b=i[7],M=i[2],T=i[5],S=i[8];return s[0]=r*p+o*_+a*M,s[3]=r*g+o*E+a*T,s[6]=r*m+o*b+a*S,s[1]=l*p+c*_+u*M,s[4]=l*g+c*E+u*T,s[7]=l*m+c*b+u*S,s[2]=h*p+d*_+f*M,s[5]=h*g+d*E+f*T,s[8]=h*m+d*b+f*S,this}multiplyScalar(e){let t=this.elements;return t[0]*=e,t[3]*=e,t[6]*=e,t[1]*=e,t[4]*=e,t[7]*=e,t[2]*=e,t[5]*=e,t[8]*=e,this}determinant(){let e=this.elements,t=e[0],n=e[1],i=e[2],s=e[3],r=e[4],o=e[5],a=e[6],l=e[7],c=e[8];return t*r*c-t*o*l-n*s*c+n*o*a+i*s*l-i*r*a}invert(){let e=this.elements,t=e[0],n=e[1],i=e[2],s=e[3],r=e[4],o=e[5],a=e[6],l=e[7],c=e[8],u=c*r-o*l,h=o*a-c*s,d=l*s-r*a,f=t*u+n*h+i*d;if(f===0)return this.set(0,0,0,0,0,0,0,0,0);let p=1/f;return e[0]=u*p,e[1]=(i*l-c*n)*p,e[2]=(o*n-i*r)*p,e[3]=h*p,e[4]=(c*t-i*a)*p,e[5]=(i*s-o*t)*p,e[6]=d*p,e[7]=(n*a-l*t)*p,e[8]=(r*t-n*s)*p,this}transpose(){let e,t=this.elements;return e=t[1],t[1]=t[3],t[3]=e,e=t[2],t[2]=t[6],t[6]=e,e=t[5],t[5]=t[7],t[7]=e,this}getNormalMatrix(e){return this.setFromMatrix4(e).invert().transpose()}transposeIntoArray(e){let t=this.elements;return e[0]=t[0],e[1]=t[3],e[2]=t[6],e[3]=t[1],e[4]=t[4],e[5]=t[7],e[6]=t[2],e[7]=t[5],e[8]=t[8],this}setUvTransform(e,t,n,i,s,r,o){let a=Math.cos(s),l=Math.sin(s);return this.set(n*a,n*l,-n*(a*r+l*o)+r+e,-i*l,i*a,-i*(-l*r+a*o)+o+t,0,0,1),this}scale(e,t){return vs("Matrix3: .scale() is deprecated. Use .makeScale() instead."),this.premultiply(fl.makeScale(e,t)),this}rotate(e){return vs("Matrix3: .rotate() is deprecated. Use .makeRotation() instead."),this.premultiply(fl.makeRotation(-e)),this}translate(e,t){return vs("Matrix3: .translate() is deprecated. Use .makeTranslation() instead."),this.premultiply(fl.makeTranslation(e,t)),this}makeTranslation(e,t){if(e.isVector2)this.set(1,0,e.x,0,1,e.y,0,0,1);else this.set(1,0,e,0,1,t,0,0,1);return this}makeRotation(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,-n,0,n,t,0,0,0,1),this}makeScale(e,t){return this.set(e,0,0,0,t,0,0,0,1),this}equals(e){let t=this.elements,n=e.elements;for(let i=0;i<9;i++)if(t[i]!==n[i])return!1;return!0}fromArray(e,t=0){for(let n=0;n<9;n++)this.elements[n]=e[n+t];return this}toArray(e=[],t=0){let n=this.elements;return e[t]=n[0],e[t+1]=n[1],e[t+2]=n[2],e[t+3]=n[3],e[t+4]=n[4],e[t+5]=n[5],e[t+6]=n[6],e[t+7]=n[7],e[t+8]=n[8],e}clone(){return new this.constructor().fromArray(this.elements)}}var fl=new ze,bh=new ze().set(0.4123908,0.3575843,0.1804808,0.212639,0.7151687,0.0721923,0.0193308,0.1191948,0.9505322),Th=new ze().set(3.2409699,-1.5373832,-0.4986108,-0.9692436,1.8759675,0.0415551,0.0556301,-0.203977,1.0569715);function Kg(){let e={enabled:!0,workingColorSpace:"srgb-linear",spaces:{},convert:function(s,r,o){if(this.enabled===!1||r===o||!r||!o)return s;if(this.spaces[r].transfer==="srgb")s.r=Ti(s.r),s.g=Ti(s.g),s.b=Ti(s.b);if(this.spaces[r].primaries!==this.spaces[o].primaries)s.applyMatrix3(this.spaces[r].toXYZ),s.applyMatrix3(this.spaces[o].fromXYZ);if(this.spaces[o].transfer==="srgb")s.r=or(s.r),s.g=or(s.g),s.b=or(s.b);return s},workingToColorSpace:function(s,r){return this.convert(s,this.workingColorSpace,r)},colorSpaceToWorking:function(s,r){return this.convert(s,r,this.workingColorSpace)},getPrimaries:function(s){return this.spaces[s].primaries},getTransfer:function(s){if(s==="")return"linear";return this.spaces[s].transfer},getToneMappingMode:function(s){return this.spaces[s].outputColorSpaceConfig.toneMappingMode||"standard"},getLuminanceCoefficients:function(s,r=this.workingColorSpace){return s.fromArray(this.spaces[r].luminanceCoefficients)},define:function(s){Object.assign(this.spaces,s)},_getMatrix:function(s,r,o){return s.copy(this.spaces[o].fromXYZ).multiply(this.spaces[r].toXYZ)},_getDrawingBufferColorSpace:function(s){return this.spaces[s].outputColorSpaceConfig.drawingBufferColorSpace},_getUnpackColorSpace:function(s=this.workingColorSpace){return this.spaces[s].workingColorSpaceConfig.unpackColorSpace}},t=[0.64,0.33,0.3,0.6,0.15,0.06],n=[0.2126,0.7152,0.0722],i=[0.3127,0.329];return e.define({["srgb-linear"]:{primaries:t,whitePoint:i,transfer:"linear",toXYZ:bh,fromXYZ:Th,luminanceCoefficients:n,workingColorSpaceConfig:{unpackColorSpace:"srgb"},outputColorSpaceConfig:{drawingBufferColorSpace:"srgb"}},["srgb"]:{primaries:t,whitePoint:i,transfer:"srgb",toXYZ:bh,fromXYZ:Th,luminanceCoefficients:n,outputColorSpaceConfig:{drawingBufferColorSpace:"srgb"}}}),e}var st=Kg();function Ti(e){return e<0.04045?e*0.0773993808:Math.pow(e*0.9478672986+0.0521327014,2.4)}function or(e){return e<0.0031308?e*12.92:1.055*Math.pow(e,0.41666)-0.055}var qs;class Kr{static getDataURL(e,t="image/png"){if(/^data:/i.test(e.src))return e.src;if(typeof HTMLCanvasElement>"u")return e.src;let n;if(e instanceof HTMLCanvasElement)n=e;else{if(qs===void 0)qs=ar("canvas");qs.width=e.width,qs.height=e.height;let i=qs.getContext("2d");if(e instanceof ImageData)i.putImageData(e,0,0);else i.drawImage(e,0,0,e.width,e.height);n=qs}return n.toDataURL(t)}static sRGBToLinear(e){if(typeof HTMLImageElement<"u"&&e instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&e instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&e instanceof ImageBitmap){let t=ar("canvas");t.width=e.width,t.height=e.height;let n=t.getContext("2d");n.drawImage(e,0,0,e.width,e.height);let i=n.getImageData(0,0,e.width,e.height),s=i.data;for(let r=0;r<s.length;r++)s[r]=Ti(s[r]/255)*255;return n.putImageData(i,0,0),t}else if(e.data){let t=e.data.slice(0);for(let n=0;n<t.length;n++)if(t instanceof Uint8Array||t instanceof Uint8ClampedArray)t[n]=Math.floor(Ti(t[n]/255)*255);else t[n]=Ti(t[n]);return{data:t,width:e.width,height:e.height}}else return He("ImageUtils.sRGBToLinear(): Unsupported image type. No color space conversion applied."),e}}var Jg=0;class es{constructor(e=null){this.isTextureSource=!0,Object.defineProperty(this,"id",{value:Jg++}),this.uuid=li(),this.data=e,this.dataReady=!0,this.version=0}getSize(e){let t=this.data;if(typeof HTMLVideoElement<"u"&&t instanceof HTMLVideoElement)e.set(t.videoWidth,t.videoHeight,0);else if(typeof VideoFrame<"u"&&t instanceof VideoFrame)e.set(t.displayWidth,t.displayHeight,0);else if(t!==null)e.set(t.width||0,t.height||0,t.depth||0);else e.set(0,0,0);return e}set needsUpdate(e){if(e===!0)this.version++}toJSON(e){let t=e===void 0||typeof e==="string";if(!t&&e.images[this.uuid]!==void 0)return e.images[this.uuid];let n={uuid:this.uuid,url:""},i=this.data;if(i!==null){let s;if(Array.isArray(i)){s=[];for(let r=0,o=i.length;r<o;r++)if(i[r].isDataTexture)s.push(pl(i[r].image));else s.push(pl(i[r]))}else s=pl(i);n.url=s}if(!t)e.images[this.uuid]=n;return n}}function pl(e){if(typeof HTMLImageElement<"u"&&e instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&e instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&e instanceof ImageBitmap)return Kr.getDataURL(e);else if(e.data)return{data:Array.from(e.data),width:e.width,height:e.height,type:e.data.constructor.name};else return He("Texture: Unable to serialize Texture."),{}}var Qg=0,ml=new A;class Xt extends ai{constructor(e=Xt.DEFAULT_IMAGE,t=Xt.DEFAULT_MAPPING,n=1001,i=1001,s=1006,r=1008,o=1023,a=1009,l=Xt.DEFAULT_ANISOTROPY,c=""){super();this.isTexture=!0,Object.defineProperty(this,"id",{value:Qg++}),this.uuid=li(),this.name="",this.source=new es(e),this.mipmaps=[],this.mapping=t,this.channel=0,this.wrapS=n,this.wrapT=i,this.magFilter=s,this.minFilter=r,this.anisotropy=l,this.format=o,this.internalFormat=null,this.type=a,this.offset=new Fe(0,0),this.repeat=new Fe(1,1),this.center=new Fe(0,0),this.rotation=0,this.matrixAutoUpdate=!0,this.matrix=new ze,this.generateMipmaps=!0,this.mipmapsAutoUpdate=!0,this.premultiplyAlpha=!1,this.flipY=!0,this.unpackAlignment=4,this.colorSpace=c,this.userData={},this.updateRanges=[],this.version=0,this.onUpdate=null,this.renderTarget=null,this.isRenderTargetTexture=!1,this.isArrayTexture=e&&e.depth&&e.depth>1?!0:!1,this.pmremVersion=0,this.isPMREMTexture=!1,this.normalized=!1}get width(){return this.source.getSize(ml).x}get height(){return this.source.getSize(ml).y}get depth(){return this.source.getSize(ml).z}get image(){return this.source.data}set image(e){this.source.data=e}updateMatrix(){this.matrix.setUvTransform(this.offset.x,this.offset.y,this.repeat.x,this.repeat.y,this.rotation,this.center.x,this.center.y)}addUpdateRange(e,t){this.updateRanges.push({start:e,count:t})}clearUpdateRanges(){this.updateRanges.length=0}clone(){return new this.constructor().copy(this)}copy(e){return this.name=e.name,this.source=e.source,this.mipmaps=e.mipmaps.slice(0),this.mapping=e.mapping,this.channel=e.channel,this.wrapS=e.wrapS,this.wrapT=e.wrapT,this.magFilter=e.magFilter,this.minFilter=e.minFilter,this.anisotropy=e.anisotropy,this.format=e.format,this.internalFormat=e.internalFormat,this.type=e.type,this.normalized=e.normalized,this.offset.copy(e.offset),this.repeat.copy(e.repeat),this.center.copy(e.center),this.rotation=e.rotation,this.matrixAutoUpdate=e.matrixAutoUpdate,this.matrix.copy(e.matrix),this.generateMipmaps=e.generateMipmaps,this.mipmapsAutoUpdate=e.mipmapsAutoUpdate,this.premultiplyAlpha=e.premultiplyAlpha,this.flipY=e.flipY,this.unpackAlignment=e.unpackAlignment,this.colorSpace=e.colorSpace,this.renderTarget=e.renderTarget,this.isRenderTargetTexture=e.isRenderTargetTexture,this.isPMREMTexture=e.isPMREMTexture,this.isArrayTexture=e.isArrayTexture,this.userData=JSON.parse(JSON.stringify(e.userData)),this.needsUpdate=!0,this}setValues(e){for(let t in e){let n=e[t];if(n===void 0){He(`Texture.setValues(): parameter '${t}' has value of undefined.`);continue}let i=this[t];if(i===void 0){He(`Texture.setValues(): property '${t}' does not exist.`);continue}if(i&&n&&(i.isVector2&&n.isVector2))i.copy(n);else if(i&&n&&(i.isVector3&&n.isVector3))i.copy(n);else if(i&&n&&(i.isMatrix3&&n.isMatrix3))i.copy(n);else this[t]=n}}toJSON(e){let t=e===void 0||typeof e==="string";if(!t&&e.textures[this.uuid]!==void 0)return e.textures[this.uuid];let n={metadata:{version:4.7,type:"Texture",generator:"Texture.toJSON"},uuid:this.uuid,name:this.name,image:this.source.toJSON(e).uuid,mapping:this.mapping,channel:this.channel,repeat:[this.repeat.x,this.repeat.y],offset:[this.offset.x,this.offset.y],center:[this.center.x,this.center.y],rotation:this.rotation,wrap:[this.wrapS,this.wrapT],format:this.format,internalFormat:this.internalFormat,type:this.type,normalized:this.normalized,colorSpace:this.colorSpace,minFilter:this.minFilter,magFilter:this.magFilter,anisotropy:this.anisotropy,flipY:this.flipY,generateMipmaps:this.generateMipmaps,mipmapsAutoUpdate:this.mipmapsAutoUpdate,premultiplyAlpha:this.premultiplyAlpha,unpackAlignment:this.unpackAlignment};if(Object.keys(this.userData).length>0)n.userData=this.userData;if(!t)e.textures[this.uuid]=n;return n}dispose(){this.dispatchEvent({type:"dispose"})}transformUv(e){if(this.mapping!==300)return e;if(e.applyMatrix3(this.matrix),e.x<0||e.x>1)switch(this.wrapS){case 1000:e.x=e.x-Math.floor(e.x);break;case 1001:e.x=e.x<0?0:1;break;case 1002:if(Math.abs(Math.floor(e.x)%2)===1)e.x=Math.ceil(e.x)-e.x;else e.x=e.x-Math.floor(e.x);break}if(e.y<0||e.y>1)switch(this.wrapT){case 1000:e.y=e.y-Math.floor(e.y);break;case 1001:e.y=e.y<0?0:1;break;case 1002:if(Math.abs(Math.floor(e.y)%2)===1)e.y=Math.ceil(e.y)-e.y;else e.y=e.y-Math.floor(e.y);break}if(this.flipY)e.y=1-e.y;return e}set needsUpdate(e){if(e===!0)this.version++,this.source.needsUpdate=!0}set needsPMREMUpdate(e){if(e===!0)this.pmremVersion++}}Xt.DEFAULT_IMAGE=null;Xt.DEFAULT_MAPPING=300;Xt.DEFAULT_ANISOTROPY=1;class It{static{this.prototype.isVector4=!0}constructor(e=0,t=0,n=0,i=1){this.x=e,this.y=t,this.z=n,this.w=i}get width(){return this.z}set width(e){this.z=e}get height(){return this.w}set height(e){this.w=e}set(e,t,n,i){return this.x=e,this.y=t,this.z=n,this.w=i,this}setScalar(e){return this.x=e,this.y=e,this.z=e,this.w=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setZ(e){return this.z=e,this}setW(e){return this.w=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;case 2:this.z=t;break;case 3:this.w=t;break;default:throw Error("THREE.Vector4: index is out of range: "+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;case 2:return this.z;case 3:return this.w;default:throw Error("THREE.Vector4: index is out of range: "+e)}}clone(){return new this.constructor(this.x,this.y,this.z,this.w)}copy(e){return this.x=e.x,this.y=e.y,this.z=e.z,this.w=e.w!==void 0?e.w:1,this}add(e){return this.x+=e.x,this.y+=e.y,this.z+=e.z,this.w+=e.w,this}addScalar(e){return this.x+=e,this.y+=e,this.z+=e,this.w+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this.z=e.z+t.z,this.w=e.w+t.w,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this.z+=e.z*t,this.w+=e.w*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this.z-=e.z,this.w-=e.w,this}subScalar(e){return this.x-=e,this.y-=e,this.z-=e,this.w-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this.z=e.z-t.z,this.w=e.w-t.w,this}multiply(e){return this.x*=e.x,this.y*=e.y,this.z*=e.z,this.w*=e.w,this}multiplyScalar(e){return this.x*=e,this.y*=e,this.z*=e,this.w*=e,this}applyMatrix4(e){let t=this.x,n=this.y,i=this.z,s=this.w,r=e.elements;return this.x=r[0]*t+r[4]*n+r[8]*i+r[12]*s,this.y=r[1]*t+r[5]*n+r[9]*i+r[13]*s,this.z=r[2]*t+r[6]*n+r[10]*i+r[14]*s,this.w=r[3]*t+r[7]*n+r[11]*i+r[15]*s,this}divide(e){return this.x/=e.x,this.y/=e.y,this.z/=e.z,this.w/=e.w,this}divideScalar(e){return this.multiplyScalar(1/e)}setAxisAngleFromQuaternion(e){this.w=2*Math.acos(e.w);let t=Math.sqrt(1-e.w*e.w);if(t<0.0001)this.x=1,this.y=0,this.z=0;else this.x=e.x/t,this.y=e.y/t,this.z=e.z/t;return this}setAxisAngleFromRotationMatrix(e){let t,n,i,s,r=0.01,o=0.1,a=e.elements,l=a[0],c=a[4],u=a[8],h=a[1],d=a[5],f=a[9],p=a[2],g=a[6],m=a[10];if(Math.abs(c-h)<0.01&&Math.abs(u-p)<0.01&&Math.abs(f-g)<0.01){if(Math.abs(c+h)<0.1&&Math.abs(u+p)<0.1&&Math.abs(f+g)<0.1&&Math.abs(l+d+m-3)<0.1)return this.set(1,0,0,0),this;t=Math.PI;let E=(l+1)/2,b=(d+1)/2,M=(m+1)/2,T=(c+h)/4,S=(u+p)/4,x=(f+g)/4;if(E>b&&E>M)if(E<0.01)n=0,i=0.707106781,s=0.707106781;else n=Math.sqrt(E),i=T/n,s=S/n;else if(b>M)if(b<0.01)n=0.707106781,i=0,s=0.707106781;else i=Math.sqrt(b),n=T/i,s=x/i;else if(M<0.01)n=0.707106781,i=0.707106781,s=0;else s=Math.sqrt(M),n=S/s,i=x/s;return this.set(n,i,s,t),this}let _=Math.sqrt((g-f)*(g-f)+(u-p)*(u-p)+(h-c)*(h-c));if(Math.abs(_)<0.001)_=1;return this.x=(g-f)/_,this.y=(u-p)/_,this.z=(h-c)/_,this.w=Math.acos((l+d+m-1)/2),this}setFromMatrixPosition(e){let t=e.elements;return this.x=t[12],this.y=t[13],this.z=t[14],this.w=t[15],this}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this.z=Math.min(this.z,e.z),this.w=Math.min(this.w,e.w),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this.z=Math.max(this.z,e.z),this.w=Math.max(this.w,e.w),this}clamp(e,t){return this.x=rt(this.x,e.x,t.x),this.y=rt(this.y,e.y,t.y),this.z=rt(this.z,e.z,t.z),this.w=rt(this.w,e.w,t.w),this}clampScalar(e,t){return this.x=rt(this.x,e,t),this.y=rt(this.y,e,t),this.z=rt(this.z,e,t),this.w=rt(this.w,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(rt(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this.z=Math.floor(this.z),this.w=Math.floor(this.w),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this.z=Math.ceil(this.z),this.w=Math.ceil(this.w),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this.z=Math.round(this.z),this.w=Math.round(this.w),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this.z=Math.trunc(this.z),this.w=Math.trunc(this.w),this}negate(){return this.x=-this.x,this.y=-this.y,this.z=-this.z,this.w=-this.w,this}dot(e){return this.x*e.x+this.y*e.y+this.z*e.z+this.w*e.w}lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z+this.w*this.w}length(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z+this.w*this.w)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z)+Math.abs(this.w)}normalize(){return this.divideScalar(this.length()||1)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this.z+=(e.z-this.z)*t,this.w+=(e.w-this.w)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this.z=e.z+(t.z-e.z)*n,this.w=e.w+(t.w-e.w)*n,this}equals(e){return e.x===this.x&&e.y===this.y&&e.z===this.z&&e.w===this.w}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this.z=e[t+2],this.w=e[t+3],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e[t+2]=this.z,e[t+3]=this.w,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this.z=e.getZ(t),this.w=e.getW(t),this}random(){return this.x=Math.random(),this.y=Math.random(),this.z=Math.random(),this.w=Math.random(),this}*[Symbol.iterator](){yield this.x,yield this.y,yield this.z,yield this.w}}class Wc extends ai{constructor(e=1,t=1,n={}){super();n=Object.assign({generateMipmaps:!1,internalFormat:null,minFilter:1006,depthBuffer:!0,stencilBuffer:!1,resolveColorBuffer:!0,resolveDepthBuffer:!0,resolveStencilBuffer:!0,storeMultisampledColorBuffer:!0,storeMultisampledDepthBuffer:!0,storeMultisampledStencilBuffer:!0,depthTexture:null,samples:0,count:1,depth:1,multiview:!1,useArrayDepthTexture:!1},n),this.isRenderTarget=!0,this.width=e,this.height=t,this.depth=n.depth,this.scissor=new It(0,0,e,t),this.scissorTest=!1,this.viewport=new It(0,0,e,t),this.textures=[];let i=n.count;for(let s=0;s<i;s++)this.textures[s]=new Xt({width:e,height:t,depth:n.depth}),this.textures[s].isRenderTargetTexture=!0,this.textures[s].renderTarget=this;this._setTextureOptions(n),this.depthBuffer=n.depthBuffer,this.stencilBuffer=n.stencilBuffer,this.resolveColorBuffer=n.resolveColorBuffer,this.resolveDepthBuffer=n.resolveDepthBuffer,this.resolveStencilBuffer=n.resolveStencilBuffer,this.storeMultisampledColorBuffer=n.storeMultisampledColorBuffer,this.storeMultisampledDepthBuffer=n.storeMultisampledDepthBuffer,this.storeMultisampledStencilBuffer=n.storeMultisampledStencilBuffer,this._depthTexture=null,this.depthTexture=n.depthTexture,this.samples=n.samples,this.multiview=n.multiview,this.useArrayDepthTexture=n.useArrayDepthTexture}_setTextureOptions(e={}){let t={minFilter:1006,generateMipmaps:!1,flipY:!1,internalFormat:null};if(e.mapping!==void 0)t.mapping=e.mapping;if(e.wrapS!==void 0)t.wrapS=e.wrapS;if(e.wrapT!==void 0)t.wrapT=e.wrapT;if(e.wrapR!==void 0)t.wrapR=e.wrapR;if(e.magFilter!==void 0)t.magFilter=e.magFilter;if(e.minFilter!==void 0)t.minFilter=e.minFilter;if(e.format!==void 0)t.format=e.format;if(e.type!==void 0)t.type=e.type;if(e.anisotropy!==void 0)t.anisotropy=e.anisotropy;if(e.colorSpace!==void 0)t.colorSpace=e.colorSpace;if(e.flipY!==void 0)t.flipY=e.flipY;if(e.generateMipmaps!==void 0)t.generateMipmaps=e.generateMipmaps;if(e.mipmapsAutoUpdate!==void 0)t.mipmapsAutoUpdate=e.mipmapsAutoUpdate;if(e.internalFormat!==void 0)t.internalFormat=e.internalFormat;for(let n=0;n<this.textures.length;n++)this.textures[n].setValues(t)}get texture(){return this.textures[0]}set texture(e){this.textures[0]=e}set depthTexture(e){if(this._depthTexture!==null&&this._depthTexture.renderTarget===this)this._depthTexture.renderTarget=null;if(e!==null&&e.renderTarget===null)e.renderTarget=this;this._depthTexture=e}get depthTexture(){return this._depthTexture}setSize(e,t,n=1){if(this.width!==e||this.height!==t||this.depth!==n){this.width=e,this.height=t,this.depth=n;for(let i=0,s=this.textures.length;i<s;i++)if(this.textures[i].image.width=e,this.textures[i].image.height=t,this.textures[i].image.depth=n,this.textures[i].isData3DTexture!==!0)this.textures[i].isArrayTexture=this.textures[i].image.depth>1;this.dispose()}this.viewport.set(0,0,e,t),this.scissor.set(0,0,e,t)}clone(){return new this.constructor().copy(this)}copy(e){this.width=e.width,this.height=e.height,this.depth=e.depth,this.scissor.copy(e.scissor),this.scissorTest=e.scissorTest,this.viewport.copy(e.viewport),this.textures.length=0;for(let t=0,n=e.textures.length;t<n;t++){this.textures[t]=e.textures[t].clone(),this.textures[t].isRenderTargetTexture=!0,this.textures[t].renderTarget=this;let i=Object.assign({},e.textures[t].image);this.textures[t].source=new es(i)}if(this.depthBuffer=e.depthBuffer,this.stencilBuffer=e.stencilBuffer,this.resolveColorBuffer=e.resolveColorBuffer,this.resolveDepthBuffer=e.resolveDepthBuffer,this.resolveStencilBuffer=e.resolveStencilBuffer,this.storeMultisampledColorBuffer=e.storeMultisampledColorBuffer,this.storeMultisampledDepthBuffer=e.storeMultisampledDepthBuffer,this.storeMultisampledStencilBuffer=e.storeMultisampledStencilBuffer,e.depthTexture!==null)if(e.depthTexture.renderTarget===e){let t=e.depthTexture.clone();t.renderTarget=null,this.depthTexture=t}else this.depthTexture=e.depthTexture;else this.depthTexture=null;return this.samples=e.samples,this.multiview=e.multiview,this.useArrayDepthTexture=e.useArrayDepthTexture,this}dispose(){this.dispatchEvent({type:"dispose"})}}class Hn extends Wc{constructor(e=1,t=1,n={}){super(e,t,n);this.isWebGLRenderTarget=!0}}class ha extends Xt{constructor(e=null,t=1,n=1,i=1){super(null);this.isDataArrayTexture=!0,this.image={data:e,width:t,height:n,depth:i},this.magFilter=1003,this.minFilter=1003,this.wrapR=1001,this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1,this.layerUpdates=new Set}copy(e){return super.copy(e),this.wrapR=e.wrapR,this}addLayerUpdate(e){this.layerUpdates.add(e)}clearLayerUpdates(){this.layerUpdates.clear()}}class Xc extends Xt{constructor(e=null,t=1,n=1,i=1){super(null);this.isData3DTexture=!0,this.image={data:e,width:t,height:n,depth:i},this.magFilter=1003,this.minFilter=1003,this.wrapR=1001,this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1}copy(e){return super.copy(e),this.wrapR=e.wrapR,this}}class Ce{static{this.prototype.isMatrix4=!0}constructor(e,t,n,i,s,r,o,a,l,c,u,h,d,f,p,g){if(this.elements=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],e!==void 0)this.set(e,t,n,i,s,r,o,a,l,c,u,h,d,f,p,g)}set(e,t,n,i,s,r,o,a,l,c,u,h,d,f,p,g){let m=this.elements;return m[0]=e,m[4]=t,m[8]=n,m[12]=i,m[1]=s,m[5]=r,m[9]=o,m[13]=a,m[2]=l,m[6]=c,m[10]=u,m[14]=h,m[3]=d,m[7]=f,m[11]=p,m[15]=g,this}identity(){return this.set(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1),this}clone(){return new Ce().fromArray(this.elements)}copy(e){let t=this.elements,n=e.elements;return t[0]=n[0],t[1]=n[1],t[2]=n[2],t[3]=n[3],t[4]=n[4],t[5]=n[5],t[6]=n[6],t[7]=n[7],t[8]=n[8],t[9]=n[9],t[10]=n[10],t[11]=n[11],t[12]=n[12],t[13]=n[13],t[14]=n[14],t[15]=n[15],this}copyPosition(e){let t=this.elements,n=e.elements;return t[12]=n[12],t[13]=n[13],t[14]=n[14],this}setFromMatrix3(e){let t=e.elements;return this.set(t[0],t[3],t[6],0,t[1],t[4],t[7],0,t[2],t[5],t[8],0,0,0,0,1),this}extractBasis(e,t,n){if(this.determinantAffine()===0)return e.set(1,0,0),t.set(0,1,0),n.set(0,0,1),this;return e.setFromMatrixColumn(this,0),t.setFromMatrixColumn(this,1),n.setFromMatrixColumn(this,2),this}makeBasis(e,t,n){return this.set(e.x,t.x,n.x,0,e.y,t.y,n.y,0,e.z,t.z,n.z,0,0,0,0,1),this}extractRotation(e){if(e.determinantAffine()===0)return this.identity();let t=this.elements,n=e.elements,i=1/Ys.setFromMatrixColumn(e,0).length(),s=1/Ys.setFromMatrixColumn(e,1).length(),r=1/Ys.setFromMatrixColumn(e,2).length();return t[0]=n[0]*i,t[1]=n[1]*i,t[2]=n[2]*i,t[3]=0,t[4]=n[4]*s,t[5]=n[5]*s,t[6]=n[6]*s,t[7]=0,t[8]=n[8]*r,t[9]=n[9]*r,t[10]=n[10]*r,t[11]=0,t[12]=0,t[13]=0,t[14]=0,t[15]=1,this}makeRotationFromEuler(e){let t=this.elements,{x:n,y:i,z:s}=e,r=Math.cos(n),o=Math.sin(n),a=Math.cos(i),l=Math.sin(i),c=Math.cos(s),u=Math.sin(s);if(e.order==="XYZ"){let h=r*c,d=r*u,f=o*c,p=o*u;t[0]=a*c,t[4]=-a*u,t[8]=l,t[1]=d+f*l,t[5]=h-p*l,t[9]=-o*a,t[2]=p-h*l,t[6]=f+d*l,t[10]=r*a}else if(e.order==="YXZ"){let h=a*c,d=a*u,f=l*c,p=l*u;t[0]=h+p*o,t[4]=f*o-d,t[8]=r*l,t[1]=r*u,t[5]=r*c,t[9]=-o,t[2]=d*o-f,t[6]=p+h*o,t[10]=r*a}else if(e.order==="ZXY"){let h=a*c,d=a*u,f=l*c,p=l*u;t[0]=h-p*o,t[4]=-r*u,t[8]=f+d*o,t[1]=d+f*o,t[5]=r*c,t[9]=p-h*o,t[2]=-r*l,t[6]=o,t[10]=r*a}else if(e.order==="ZYX"){let h=r*c,d=r*u,f=o*c,p=o*u;t[0]=a*c,t[4]=f*l-d,t[8]=h*l+p,t[1]=a*u,t[5]=p*l+h,t[9]=d*l-f,t[2]=-l,t[6]=o*a,t[10]=r*a}else if(e.order==="YZX"){let h=r*a,d=r*l,f=o*a,p=o*l;t[0]=a*c,t[4]=p-h*u,t[8]=f*u+d,t[1]=u,t[5]=r*c,t[9]=-o*c,t[2]=-l*c,t[6]=d*u+f,t[10]=h-p*u}else if(e.order==="XZY"){let h=r*a,d=r*l,f=o*a,p=o*l;t[0]=a*c,t[4]=-u,t[8]=l*c,t[1]=h*u+p,t[5]=r*c,t[9]=d*u-f,t[2]=f*u-d,t[6]=o*c,t[10]=p*u+h}return t[3]=0,t[7]=0,t[11]=0,t[12]=0,t[13]=0,t[14]=0,t[15]=1,this}makeRotationFromQuaternion(e){return this.compose(e_,e,t_)}lookAt(e,t,n){let i=this.elements;if(Tn.subVectors(e,t),Tn.lengthSq()===0)Tn.z=1;if(Tn.normalize(),Hi.crossVectors(n,Tn),Hi.lengthSq()===0){if(Math.abs(n.z)===1)Tn.x+=0.0001;else Tn.z+=0.0001;Tn.normalize(),Hi.crossVectors(n,Tn)}return Hi.normalize(),Co.crossVectors(Tn,Hi),i[0]=Hi.x,i[4]=Co.x,i[8]=Tn.x,i[1]=Hi.y,i[5]=Co.y,i[9]=Tn.y,i[2]=Hi.z,i[6]=Co.z,i[10]=Tn.z,this}multiply(e){return this.multiplyMatrices(this,e)}premultiply(e){return this.multiplyMatrices(e,this)}multiplyMatrices(e,t){let n=e.elements,i=t.elements,s=this.elements,r=n[0],o=n[4],a=n[8],l=n[12],c=n[1],u=n[5],h=n[9],d=n[13],f=n[2],p=n[6],g=n[10],m=n[14],_=n[3],E=n[7],b=n[11],M=n[15],T=i[0],S=i[4],x=i[8],y=i[12],C=i[1],N=i[5],P=i[9],O=i[13],Z=i[2],I=i[6],J=i[10],z=i[14],B=i[3],ae=i[7],X=i[11],G=i[15];return s[0]=r*T+o*C+a*Z+l*B,s[4]=r*S+o*N+a*I+l*ae,s[8]=r*x+o*P+a*J+l*X,s[12]=r*y+o*O+a*z+l*G,s[1]=c*T+u*C+h*Z+d*B,s[5]=c*S+u*N+h*I+d*ae,s[9]=c*x+u*P+h*J+d*X,s[13]=c*y+u*O+h*z+d*G,s[2]=f*T+p*C+g*Z+m*B,s[6]=f*S+p*N+g*I+m*ae,s[10]=f*x+p*P+g*J+m*X,s[14]=f*y+p*O+g*z+m*G,s[3]=_*T+E*C+b*Z+M*B,s[7]=_*S+E*N+b*I+M*ae,s[11]=_*x+E*P+b*J+M*X,s[15]=_*y+E*O+b*z+M*G,this}multiplyScalar(e){let t=this.elements;return t[0]*=e,t[4]*=e,t[8]*=e,t[12]*=e,t[1]*=e,t[5]*=e,t[9]*=e,t[13]*=e,t[2]*=e,t[6]*=e,t[10]*=e,t[14]*=e,t[3]*=e,t[7]*=e,t[11]*=e,t[15]*=e,this}determinant(){let e=this.elements,t=e[0],n=e[4],i=e[8],s=e[12],r=e[1],o=e[5],a=e[9],l=e[13],c=e[2],u=e[6],h=e[10],d=e[14],f=e[3],p=e[7],g=e[11],m=e[15],_=a*d-l*h,E=o*d-l*u,b=o*h-a*u,M=r*d-l*c,T=r*h-a*c,S=r*u-o*c;return t*(p*_-g*E+m*b)-n*(f*_-g*M+m*T)+i*(f*E-p*M+m*S)-s*(f*b-p*T+g*S)}determinantAffine(){let e=this.elements,t=e[0],n=e[4],i=e[8],s=e[1],r=e[5],o=e[9],a=e[2],l=e[6],c=e[10];return t*(r*c-o*l)-n*(s*c-o*a)+i*(s*l-r*a)}transpose(){let e=this.elements,t;return t=e[1],e[1]=e[4],e[4]=t,t=e[2],e[2]=e[8],e[8]=t,t=e[6],e[6]=e[9],e[9]=t,t=e[3],e[3]=e[12],e[12]=t,t=e[7],e[7]=e[13],e[13]=t,t=e[11],e[11]=e[14],e[14]=t,this}setPosition(e,t,n){let i=this.elements;if(e.isVector3)i[12]=e.x,i[13]=e.y,i[14]=e.z;else i[12]=e,i[13]=t,i[14]=n;return this}invert(){let e=this.elements,t=e[0],n=e[1],i=e[2],s=e[3],r=e[4],o=e[5],a=e[6],l=e[7],c=e[8],u=e[9],h=e[10],d=e[11],f=e[12],p=e[13],g=e[14],m=e[15],_=t*o-n*r,E=t*a-i*r,b=t*l-s*r,M=n*a-i*o,T=n*l-s*o,S=i*l-s*a,x=c*p-u*f,y=c*g-h*f,C=c*m-d*f,N=u*g-h*p,P=u*m-d*p,O=h*m-d*g,Z=_*O-E*P+b*N+M*C-T*y+S*x;if(Z===0)return this.set(0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0);let I=1/Z;return e[0]=(o*O-a*P+l*N)*I,e[1]=(i*P-n*O-s*N)*I,e[2]=(p*S-g*T+m*M)*I,e[3]=(h*T-u*S-d*M)*I,e[4]=(a*C-r*O-l*y)*I,e[5]=(t*O-i*C+s*y)*I,e[6]=(g*b-f*S-m*E)*I,e[7]=(c*S-h*b+d*E)*I,e[8]=(r*P-o*C+l*x)*I,e[9]=(n*C-t*P-s*x)*I,e[10]=(f*T-p*b+m*_)*I,e[11]=(u*b-c*T-d*_)*I,e[12]=(o*y-r*N-a*x)*I,e[13]=(t*N-n*y+i*x)*I,e[14]=(p*E-f*M-g*_)*I,e[15]=(c*M-u*E+h*_)*I,this}scale(e){let t=this.elements,{x:n,y:i,z:s}=e;return t[0]*=n,t[4]*=i,t[8]*=s,t[1]*=n,t[5]*=i,t[9]*=s,t[2]*=n,t[6]*=i,t[10]*=s,t[3]*=n,t[7]*=i,t[11]*=s,this}getMaxScaleOnAxis(){let e=this.elements,t=e[0]*e[0]+e[1]*e[1]+e[2]*e[2],n=e[4]*e[4]+e[5]*e[5]+e[6]*e[6],i=e[8]*e[8]+e[9]*e[9]+e[10]*e[10];return Math.sqrt(Math.max(t,n,i))}makeTranslation(e,t,n){if(e.isVector3)this.set(1,0,0,e.x,0,1,0,e.y,0,0,1,e.z,0,0,0,1);else this.set(1,0,0,e,0,1,0,t,0,0,1,n,0,0,0,1);return this}makeRotationX(e){let t=Math.cos(e),n=Math.sin(e);return this.set(1,0,0,0,0,t,-n,0,0,n,t,0,0,0,0,1),this}makeRotationY(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,0,n,0,0,1,0,0,-n,0,t,0,0,0,0,1),this}makeRotationZ(e){let t=Math.cos(e),n=Math.sin(e);return this.set(t,-n,0,0,n,t,0,0,0,0,1,0,0,0,0,1),this}makeRotationAxis(e,t){let n=Math.cos(t),i=Math.sin(t),s=1-n,{x:r,y:o,z:a}=e,l=s*r,c=s*o;return this.set(l*r+n,l*o-i*a,l*a+i*o,0,l*o+i*a,c*o+n,c*a-i*r,0,l*a-i*o,c*a+i*r,s*a*a+n,0,0,0,0,1),this}makeScale(e,t,n){return this.set(e,0,0,0,0,t,0,0,0,0,n,0,0,0,0,1),this}makeShear(e,t,n,i,s,r){return this.set(1,n,s,0,e,1,r,0,t,i,1,0,0,0,0,1),this}compose(e,t,n){let i=this.elements,{_x:s,_y:r,_z:o,_w:a}=t,l=s+s,c=r+r,u=o+o,h=s*l,d=s*c,f=s*u,p=r*c,g=r*u,m=o*u,_=a*l,E=a*c,b=a*u,{x:M,y:T,z:S}=n;return i[0]=(1-(p+m))*M,i[1]=(d+b)*M,i[2]=(f-E)*M,i[3]=0,i[4]=(d-b)*T,i[5]=(1-(h+m))*T,i[6]=(g+_)*T,i[7]=0,i[8]=(f+E)*S,i[9]=(g-_)*S,i[10]=(1-(h+p))*S,i[11]=0,i[12]=e.x,i[13]=e.y,i[14]=e.z,i[15]=1,this}decompose(e,t,n){let i=this.elements;e.x=i[12],e.y=i[13],e.z=i[14];let s=this.determinantAffine();if(s===0)return n.set(1,1,1),t.identity(),this;let r=Ys.set(i[0],i[1],i[2]).length(),o=Ys.set(i[4],i[5],i[6]).length(),a=Ys.set(i[8],i[9],i[10]).length();if(s<0)r=-r;Xn.copy(this);let l=1/r,c=1/o,u=1/a;return Xn.elements[0]*=l,Xn.elements[1]*=l,Xn.elements[2]*=l,Xn.elements[4]*=c,Xn.elements[5]*=c,Xn.elements[6]*=c,Xn.elements[8]*=u,Xn.elements[9]*=u,Xn.elements[10]*=u,t.setFromRotationMatrix(Xn),n.x=r,n.y=o,n.z=a,this}makePerspective(e,t,n,i,s,r,o=2000,a=!1){let l=this.elements,c=2*s/(t-e),u=2*s/(n-i),h=(t+e)/(t-e),d=(n+i)/(n-i),f,p;if(a)f=s/(r-s),p=r*s/(r-s);else if(o===2000)f=-(r+s)/(r-s),p=-2*r*s/(r-s);else if(o===2001)f=-r/(r-s),p=-r*s/(r-s);else throw Error("THREE.Matrix4.makePerspective(): Invalid coordinate system: "+o);return l[0]=c,l[4]=0,l[8]=h,l[12]=0,l[1]=0,l[5]=u,l[9]=d,l[13]=0,l[2]=0,l[6]=0,l[10]=f,l[14]=p,l[3]=0,l[7]=0,l[11]=-1,l[15]=0,this}makeOrthographic(e,t,n,i,s,r,o=2000,a=!1){let l=this.elements,c=2/(t-e),u=2/(n-i),h=-(t+e)/(t-e),d=-(n+i)/(n-i),f,p;if(a)f=1/(r-s),p=r/(r-s);else if(o===2000)f=-2/(r-s),p=-(r+s)/(r-s);else if(o===2001)f=-1/(r-s),p=-s/(r-s);else throw Error("THREE.Matrix4.makeOrthographic(): Invalid coordinate system: "+o);return l[0]=c,l[4]=0,l[8]=0,l[12]=h,l[1]=0,l[5]=u,l[9]=0,l[13]=d,l[2]=0,l[6]=0,l[10]=f,l[14]=p,l[3]=0,l[7]=0,l[11]=0,l[15]=1,this}equals(e){let t=this.elements,n=e.elements;for(let i=0;i<16;i++)if(t[i]!==n[i])return!1;return!0}fromArray(e,t=0){for(let n=0;n<16;n++)this.elements[n]=e[n+t];return this}toArray(e=[],t=0){let n=this.elements;return e[t]=n[0],e[t+1]=n[1],e[t+2]=n[2],e[t+3]=n[3],e[t+4]=n[4],e[t+5]=n[5],e[t+6]=n[6],e[t+7]=n[7],e[t+8]=n[8],e[t+9]=n[9],e[t+10]=n[10],e[t+11]=n[11],e[t+12]=n[12],e[t+13]=n[13],e[t+14]=n[14],e[t+15]=n[15],e}}var Ys=new A,Xn=new Ce,e_=new A(0,0,0),t_=new A(1,1,1),Hi=new A,Co=new A,Tn=new A,wh=new Ce,Ah=new _e;class hn{constructor(e=0,t=0,n=0,i=hn.DEFAULT_ORDER){this.isEuler=!0,this._x=e,this._y=t,this._z=n,this._order=i}get x(){return this._x}set x(e){this._x=e,this._onChangeCallback()}get y(){return this._y}set y(e){this._y=e,this._onChangeCallback()}get z(){return this._z}set z(e){this._z=e,this._onChangeCallback()}get order(){return this._order}set order(e){this._order=e,this._onChangeCallback()}set(e,t,n,i=this._order){return this._x=e,this._y=t,this._z=n,this._order=i,this._onChangeCallback(),this}clone(){return new this.constructor(this._x,this._y,this._z,this._order)}copy(e){return this._x=e._x,this._y=e._y,this._z=e._z,this._order=e._order,this._onChangeCallback(),this}setFromRotationMatrix(e,t=this._order,n=!0){let i=e.elements,s=i[0],r=i[4],o=i[8],a=i[1],l=i[5],c=i[9],u=i[2],h=i[6],d=i[10];switch(t){case"XYZ":if(this._y=Math.asin(rt(o,-1,1)),Math.abs(o)<0.9999999)this._x=Math.atan2(-c,d),this._z=Math.atan2(-r,s);else this._x=Math.atan2(h,l),this._z=0;break;case"YXZ":if(this._x=Math.asin(-rt(c,-1,1)),Math.abs(c)<0.9999999)this._y=Math.atan2(o,d),this._z=Math.atan2(a,l);else this._y=Math.atan2(-u,s),this._z=0;break;case"ZXY":if(this._x=Math.asin(rt(h,-1,1)),Math.abs(h)<0.9999999)this._y=Math.atan2(-u,d),this._z=Math.atan2(-r,l);else this._y=0,this._z=Math.atan2(a,s);break;case"ZYX":if(this._y=Math.asin(-rt(u,-1,1)),Math.abs(u)<0.9999999)this._x=Math.atan2(h,d),this._z=Math.atan2(a,s);else this._x=0,this._z=Math.atan2(-r,l);break;case"YZX":if(this._z=Math.asin(rt(a,-1,1)),Math.abs(a)<0.9999999)this._x=Math.atan2(-c,l),this._y=Math.atan2(-u,s);else this._x=0,this._y=Math.atan2(o,d);break;case"XZY":if(this._z=Math.asin(-rt(r,-1,1)),Math.abs(r)<0.9999999)this._x=Math.atan2(h,l),this._y=Math.atan2(o,s);else this._x=Math.atan2(-c,d),this._y=0;break;default:He("Euler: .setFromRotationMatrix() encountered an unknown order: "+t)}if(this._order=t,n===!0)this._onChangeCallback();return this}setFromQuaternion(e,t,n){return wh.makeRotationFromQuaternion(e),this.setFromRotationMatrix(wh,t,n)}setFromVector3(e,t=this._order){return this.set(e.x,e.y,e.z,t)}reorder(e){return Ah.setFromEuler(this),this.setFromQuaternion(Ah,e)}equals(e){return e._x===this._x&&e._y===this._y&&e._z===this._z&&e._order===this._order}fromArray(e){if(this._x=e[0],this._y=e[1],this._z=e[2],e[3]!==void 0)this._order=e[3];return this._onChangeCallback(),this}toArray(e=[],t=0){return e[t]=this._x,e[t+1]=this._y,e[t+2]=this._z,e[t+3]=this._order,e}_onChange(e){return this._onChangeCallback=e,this}_onChangeCallback(){}*[Symbol.iterator](){yield this._x,yield this._y,yield this._z,yield this._order}}hn.DEFAULT_ORDER="XYZ";class Jr{constructor(){this.mask=1}set(e){this.mask=(1<<e|0)>>>0}enable(e){this.mask|=1<<e|0}enableAll(){this.mask=-1}toggle(e){this.mask^=1<<e|0}disable(e){this.mask&=~(1<<e|0)}disableAll(){this.mask=0}test(e){return(this.mask&e.mask)!==0}isEnabled(e){return(this.mask&(1<<e|0))!==0}}var n_=0,Rh=new A,Zs=new _e,yi=new Ce,Po=new A,Lr=new A,i_=new A,s_=new _e,Ch=new A(1,0,0),Ph=new A(0,1,0),Ih=new A(0,0,1),Lh={type:"added"},r_={type:"removed"},$s={type:"childadded",child:null},gl={type:"childremoved",child:null};class ot extends ai{constructor(){super();this.isObject3D=!0,Object.defineProperty(this,"id",{value:n_++}),this.uuid=li(),this.name="",this.type="Object3D",this.parent=null,this.children=[],this.up=ot.DEFAULT_UP.clone();let e=new A,t=new hn,n=new _e,i=new A(1,1,1);function s(){n.setFromEuler(t,!1)}function r(){t.setFromQuaternion(n,void 0,!1)}t._onChange(s),n._onChange(r),Object.defineProperties(this,{position:{configurable:!0,enumerable:!0,value:e},rotation:{configurable:!0,enumerable:!0,value:t},quaternion:{configurable:!0,enumerable:!0,value:n},scale:{configurable:!0,enumerable:!0,value:i},modelViewMatrix:{value:new Ce},normalMatrix:{value:new ze}}),this.matrix=new Ce,this.matrixWorld=new Ce,this.matrixAutoUpdate=ot.DEFAULT_MATRIX_AUTO_UPDATE,this.matrixWorldAutoUpdate=ot.DEFAULT_MATRIX_WORLD_AUTO_UPDATE,this.matrixWorldNeedsUpdate=!1,this.layers=new Jr,this.visible=!0,this.castShadow=!1,this.receiveShadow=!1,this.frustumCulled=!0,this.renderOrder=0,this.animations=[],this.customDepthMaterial=void 0,this.customDistanceMaterial=void 0,this.static=!1,this.userData={},this.pivot=null}onBeforeShadow(){}onAfterShadow(){}onBeforeRender(){}onAfterRender(){}applyMatrix4(e){if(this.matrixAutoUpdate)this.updateMatrix();if(this.matrix.premultiply(e),this.matrix.decompose(this.position,this.quaternion,this.scale),this.pivot!==null)this.position.copy(this.pivot).applyMatrix4(this.matrix).sub(this.pivot)}applyQuaternion(e){return this.quaternion.premultiply(e),this}setRotationFromAxisAngle(e,t){this.quaternion.setFromAxisAngle(e,t)}setRotationFromEuler(e){this.quaternion.setFromEuler(e,!0)}setRotationFromMatrix(e){this.quaternion.setFromRotationMatrix(e)}setRotationFromQuaternion(e){this.quaternion.copy(e)}rotateOnAxis(e,t){return Zs.setFromAxisAngle(e,t),this.quaternion.multiply(Zs),this}rotateOnWorldAxis(e,t){return Zs.setFromAxisAngle(e,t),this.quaternion.premultiply(Zs),this}rotateX(e){return this.rotateOnAxis(Ch,e)}rotateY(e){return this.rotateOnAxis(Ph,e)}rotateZ(e){return this.rotateOnAxis(Ih,e)}translateOnAxis(e,t){return Rh.copy(e).applyQuaternion(this.quaternion),this.position.add(Rh.multiplyScalar(t)),this}translateX(e){return this.translateOnAxis(Ch,e)}translateY(e){return this.translateOnAxis(Ph,e)}translateZ(e){return this.translateOnAxis(Ih,e)}localToWorld(e){return this.updateWorldMatrix(!0,!1),e.applyMatrix4(this.matrixWorld)}worldToLocal(e){return this.updateWorldMatrix(!0,!1),e.applyMatrix4(yi.copy(this.matrixWorld).invert())}lookAt(e,t,n){if(e.isVector3)Po.copy(e);else Po.set(e,t,n);let i=this.parent;if(this.updateWorldMatrix(!0,!1),Lr.setFromMatrixPosition(this.matrixWorld),this.isCamera||this.isLight)yi.lookAt(Lr,Po,this.up);else yi.lookAt(Po,Lr,this.up);if(this.quaternion.setFromRotationMatrix(yi),i)yi.extractRotation(i.matrixWorld),Zs.setFromRotationMatrix(yi),this.quaternion.premultiply(Zs.invert())}add(e){if(arguments.length>1){for(let t=0;t<arguments.length;t++)this.add(arguments[t]);return this}if(e===this)return Ze("Object3D.add: object can't be added as a child of itself.",e),this;if(e&&e.isObject3D)e.removeFromParent(),e.parent=this,this.children.push(e),e.dispatchEvent(Lh),$s.child=e,this.dispatchEvent($s),$s.child=null;else Ze("Object3D.add: object not an instance of THREE.Object3D.",e);return this}remove(e){if(arguments.length>1){for(let n=0;n<arguments.length;n++)this.remove(arguments[n]);return this}let t=this.children.indexOf(e);if(t!==-1)e.parent=null,this.children.splice(t,1),e.dispatchEvent(r_),gl.child=e,this.dispatchEvent(gl),gl.child=null;return this}removeFromParent(){let e=this.parent;if(e!==null)e.remove(this);return this}clear(){return this.remove(...this.children)}attach(e){if(this.updateWorldMatrix(!0,!1),yi.copy(this.matrixWorld).invert(),e.parent!==null)e.parent.updateWorldMatrix(!0,!1),yi.multiply(e.parent.matrixWorld);return e.applyMatrix4(yi),e.removeFromParent(),e.parent=this,this.children.push(e),e.updateWorldMatrix(!1,!0),e.dispatchEvent(Lh),$s.child=e,this.dispatchEvent($s),$s.child=null,this}getObjectById(e){return this.getObjectByProperty("id",e)}getObjectByName(e){return this.getObjectByProperty("name",e)}getObjectByProperty(e,t){if(this[e]===t)return this;for(let n=0,i=this.children.length;n<i;n++){let r=this.children[n].getObjectByProperty(e,t);if(r!==void 0)return r}return}getObjectsByProperty(e,t,n=[]){if(this[e]===t)n.push(this);let i=this.children;for(let s=0,r=i.length;s<r;s++)i[s].getObjectsByProperty(e,t,n);return n}getWorldPosition(e){return this.updateWorldMatrix(!0,!1),e.setFromMatrixPosition(this.matrixWorld)}getWorldQuaternion(e){return this.updateWorldMatrix(!0,!1),this.matrixWorld.decompose(Lr,e,i_),e}getWorldScale(e){return this.updateWorldMatrix(!0,!1),this.matrixWorld.decompose(Lr,s_,e),e}getWorldDirection(e){this.updateWorldMatrix(!0,!1);let t=this.matrixWorld.elements;return e.set(t[8],t[9],t[10]).normalize()}raycast(){}intersectsFrustum(){return!0}traverse(e){e(this);let t=this.children;for(let n=0,i=t.length;n<i;n++)t[n].traverse(e)}traverseVisible(e){if(this.visible===!1)return;e(this);let t=this.children;for(let n=0,i=t.length;n<i;n++)t[n].traverseVisible(e)}traverseAncestors(e){let t=this.parent;if(t!==null)e(t),t.traverseAncestors(e)}updateMatrix(){this.matrix.compose(this.position,this.quaternion,this.scale);let e=this.pivot;if(e!==null){let{x:t,y:n,z:i}=e,s=this.matrix.elements;s[12]+=t-s[0]*t-s[4]*n-s[8]*i,s[13]+=n-s[1]*t-s[5]*n-s[9]*i,s[14]+=i-s[2]*t-s[6]*n-s[10]*i}this.matrixWorldNeedsUpdate=!0}updateMatrixWorld(e){if(this.matrixAutoUpdate)this.updateMatrix();if(this.matrixWorldNeedsUpdate||e){if(this.matrixWorldAutoUpdate===!0)if(this.parent===null)this.matrixWorld.copy(this.matrix);else this.matrixWorld.multiplyMatrices(this.parent.matrixWorld,this.matrix);this.matrixWorldNeedsUpdate=!1,e=!0}let t=this.children;for(let n=0,i=t.length;n<i;n++)t[n].updateMatrixWorld(e)}updateWorldMatrix(e,t,n=!1){let i=this.parent;if(e===!0&&i!==null)i.updateWorldMatrix(!0,!1);if(this.matrixAutoUpdate)this.updateMatrix();if(this.matrixWorldNeedsUpdate||n){if(this.matrixWorldAutoUpdate===!0)if(this.parent===null)this.matrixWorld.copy(this.matrix);else this.matrixWorld.multiplyMatrices(this.parent.matrixWorld,this.matrix);this.matrixWorldNeedsUpdate=!1,n=!0}if(t===!0){let s=this.children;for(let r=0,o=s.length;r<o;r++)s[r].updateWorldMatrix(!1,!0,n)}}toJSON(e){let t=e===void 0||typeof e==="string",n={};if(t)e={geometries:{},materials:{},textures:{},images:{},shapes:{},skeletons:{},animations:{},nodes:{}},n.metadata={version:4.7,type:"Object",generator:"Object3D.toJSON"};let i={};if(i.uuid=this.uuid,i.type=this.type,i.name=this.name,i.castShadow=this.castShadow,i.receiveShadow=this.receiveShadow,i.visible=this.visible,i.frustumCulled=this.frustumCulled,i.renderOrder=this.renderOrder,i.static=this.static,i.matrixAutoUpdate=this.matrixAutoUpdate,Object.keys(this.userData).length>0)i.userData=this.userData;if(i.layers=this.layers.mask,i.matrix=this.matrix.toArray(),i.up=this.up.toArray(),this.pivot!==null)i.pivot=this.pivot.toArray();if(this.morphTargetDictionary!==void 0)i.morphTargetDictionary=Object.assign({},this.morphTargetDictionary);if(this.morphTargetInfluences!==void 0)i.morphTargetInfluences=this.morphTargetInfluences.slice();if(this.isInstancedMesh){if(i.type="InstancedMesh",i.count=this.count,i.instanceMatrix=this.instanceMatrix.toJSON(),this.instanceColor!==null)i.instanceColor=this.instanceColor.toJSON()}if(this.isBatchedMesh){if(i.type="BatchedMesh",i.perObjectFrustumCulled=this.perObjectFrustumCulled,i.sortObjects=this.sortObjects,i.drawRanges=this._drawRanges,i.reservedRanges=this._reservedRanges,i.geometryInfo=this._geometryInfo.map((o)=>({...o,boundingBox:o.boundingBox?o.boundingBox.toJSON():void 0,boundingSphere:o.boundingSphere?o.boundingSphere.toJSON():void 0})),i.instanceInfo=this._instanceInfo.map((o)=>({...o})),i.availableInstanceIds=this._availableInstanceIds.slice(),i.availableGeometryIds=this._availableGeometryIds.slice(),i.nextIndexStart=this._nextIndexStart,i.nextVertexStart=this._nextVertexStart,i.geometryCount=this._geometryCount,i.maxInstanceCount=this._maxInstanceCount,i.maxVertexCount=this._maxVertexCount,i.maxIndexCount=this._maxIndexCount,i.geometryInitialized=this._geometryInitialized,i.matricesTexture=this._matricesTexture.toJSON(e),i.indirectTexture=this._indirectTexture.toJSON(e),this._colorsTexture!==null)i.colorsTexture=this._colorsTexture.toJSON(e);if(this.boundingSphere!==null)i.boundingSphere=this.boundingSphere.toJSON();if(this.boundingBox!==null)i.boundingBox=this.boundingBox.toJSON()}function s(o,a){if(o[a.uuid]===void 0)o[a.uuid]=a.toJSON(e);return a.uuid}if(this.isScene){if(this.background){if(this.background.isColor)i.background=this.background.toJSON();else if(this.background.isTexture)i.background=this.background.toJSON(e).uuid}if(this.environment&&this.environment.isTexture&&this.environment.isRenderTargetTexture!==!0)i.environment=this.environment.toJSON(e).uuid}else if(this.isMesh||this.isLine||this.isPoints){i.geometry=s(e.geometries,this.geometry);let o=this.geometry.parameters;if(o!==void 0&&o.shapes!==void 0){let a=o.shapes;if(Array.isArray(a))for(let l=0,c=a.length;l<c;l++){let u=a[l];s(e.shapes,u)}else s(e.shapes,a)}}if(this.isSkinnedMesh){if(i.bindMode=this.bindMode,i.bindMatrix=this.bindMatrix.toArray(),this.skeleton!==void 0)s(e.skeletons,this.skeleton),i.skeleton=this.skeleton.uuid}if(this.material!==void 0)if(Array.isArray(this.material)){let o=[];for(let a=0,l=this.material.length;a<l;a++)o.push(s(e.materials,this.material[a]));i.material=o}else i.material=s(e.materials,this.material);if(this.children.length>0){i.children=[];for(let o=0;o<this.children.length;o++)i.children.push(this.children[o].toJSON(e).object)}if(this.animations.length>0){i.animations=[];for(let o=0;o<this.animations.length;o++){let a=this.animations[o];i.animations.push(s(e.animations,a))}}if(t){let o=r(e.geometries),a=r(e.materials),l=r(e.textures),c=r(e.images),u=r(e.shapes),h=r(e.skeletons),d=r(e.animations),f=r(e.nodes);if(o.length>0)n.geometries=o;if(a.length>0)n.materials=a;if(l.length>0)n.textures=l;if(c.length>0)n.images=c;if(u.length>0)n.shapes=u;if(h.length>0)n.skeletons=h;if(d.length>0)n.animations=d;if(f.length>0)n.nodes=f}return n.object=i,n;function r(o){let a=[];for(let l in o){let c=o[l];delete c.metadata,a.push(c)}return a}}clone(e){return new this.constructor().copy(this,e)}copy(e,t=!0){if(this.name=e.name,this.up.copy(e.up),this.position.copy(e.position),this.rotation.order=e.rotation.order,this.quaternion.copy(e.quaternion),this.scale.copy(e.scale),this.pivot=e.pivot!==null?e.pivot.clone():null,this.matrix.copy(e.matrix),this.matrixWorld.copy(e.matrixWorld),this.matrixAutoUpdate=e.matrixAutoUpdate,this.matrixWorldAutoUpdate=e.matrixWorldAutoUpdate,this.matrixWorldNeedsUpdate=e.matrixWorldNeedsUpdate,this.layers.mask=e.layers.mask,this.visible=e.visible,this.castShadow=e.castShadow,this.receiveShadow=e.receiveShadow,this.frustumCulled=e.frustumCulled,this.renderOrder=e.renderOrder,this.static=e.static,this.animations=e.animations.slice(),this.userData=JSON.parse(JSON.stringify(e.userData)),t===!0)for(let n=0;n<e.children.length;n++){let i=e.children[n];this.add(i.clone())}return this}dispose(){this.dispatchEvent({type:"dispose"})}}ot.DEFAULT_UP=new A(0,1,0);ot.DEFAULT_MATRIX_AUTO_UPDATE=!0;ot.DEFAULT_MATRIX_WORLD_AUTO_UPDATE=!0;class wt extends ot{constructor(){super();this.isGroup=!0,this.type="Group"}}var o_={type:"move"};class Qr{constructor(){this._targetRay=null,this._grip=null,this._hand=null}getHandSpace(){if(this._hand===null)this._hand=new wt,this._hand.matrixAutoUpdate=!1,this._hand.visible=!1,this._hand.joints={},this._hand.inputState={pinching:!1};return this._hand}getTargetRaySpace(){if(this._targetRay===null)this._targetRay=new wt,this._targetRay.matrixAutoUpdate=!1,this._targetRay.visible=!1,this._targetRay.hasLinearVelocity=!1,this._targetRay.linearVelocity=new A,this._targetRay.hasAngularVelocity=!1,this._targetRay.angularVelocity=new A;return this._targetRay}getGripSpace(){if(this._grip===null)this._grip=new wt,this._grip.matrixAutoUpdate=!1,this._grip.visible=!1,this._grip.hasLinearVelocity=!1,this._grip.linearVelocity=new A,this._grip.hasAngularVelocity=!1,this._grip.angularVelocity=new A,this._grip.eventsEnabled=!1;return this._grip}dispatchEvent(e){if(this._targetRay!==null)this._targetRay.dispatchEvent(e);if(this._grip!==null)this._grip.dispatchEvent(e);if(this._hand!==null)this._hand.dispatchEvent(e);return this}connect(e){if(e&&e.hand){let t=this._hand;if(t)for(let n of e.hand.values())this._getHandJoint(t,n)}return this.dispatchEvent({type:"connected",data:e}),this}disconnect(e){if(this.dispatchEvent({type:"disconnected",data:e}),this._targetRay!==null)this._targetRay.visible=!1;if(this._grip!==null)this._grip.visible=!1;if(this._hand!==null)this._hand.visible=!1;return this}update(e,t,n){let i=null,s=null,r=null,o=this._targetRay,a=this._grip,l=this._hand;if(e&&t.session.visibilityState!=="visible-blurred"){if(l&&e.hand){r=!0;for(let p of e.hand.values()){let g=t.getJointPose(p,n),m=this._getHandJoint(l,p);if(g!==null)m.matrix.fromArray(g.transform.matrix),m.matrix.decompose(m.position,m.quaternion,m.scale),m.matrixWorldNeedsUpdate=!0,m.jointRadius=g.radius;m.visible=g!==null}let c=l.joints["index-finger-tip"],u=l.joints["thumb-tip"],h=c.position.distanceTo(u.position),d=0.02,f=0.005;if(l.inputState.pinching&&h>d+f)l.inputState.pinching=!1,this.dispatchEvent({type:"pinchend",handedness:e.handedness,target:this});else if(!l.inputState.pinching&&h<=d-f)l.inputState.pinching=!0,this.dispatchEvent({type:"pinchstart",handedness:e.handedness,target:this})}else if(a!==null&&e.gripSpace){if(s=t.getPose(e.gripSpace,n),s!==null){if(a.matrix.fromArray(s.transform.matrix),a.matrix.decompose(a.position,a.quaternion,a.scale),a.matrixWorldNeedsUpdate=!0,s.linearVelocity)a.hasLinearVelocity=!0,a.linearVelocity.copy(s.linearVelocity);else a.hasLinearVelocity=!1;if(s.angularVelocity)a.hasAngularVelocity=!0,a.angularVelocity.copy(s.angularVelocity);else a.hasAngularVelocity=!1;if(a.eventsEnabled)a.dispatchEvent({type:"gripUpdated",data:e,target:this})}}if(o!==null){if(i=t.getPose(e.targetRaySpace,n),i===null&&s!==null)i=s;if(i!==null){if(o.matrix.fromArray(i.transform.matrix),o.matrix.decompose(o.position,o.quaternion,o.scale),o.matrixWorldNeedsUpdate=!0,i.linearVelocity)o.hasLinearVelocity=!0,o.linearVelocity.copy(i.linearVelocity);else o.hasLinearVelocity=!1;if(i.angularVelocity)o.hasAngularVelocity=!0,o.angularVelocity.copy(i.angularVelocity);else o.hasAngularVelocity=!1;this.dispatchEvent(o_)}}}if(o!==null)o.visible=i!==null;if(a!==null)a.visible=s!==null;if(l!==null)l.visible=r!==null;return this}_getHandJoint(e,t){if(e.joints[t.jointName]===void 0){let n=new wt;n.matrixAutoUpdate=!1,n.visible=!1,e.joints[t.jointName]=n,e.add(n)}return e.joints[t.jointName]}}var of={aliceblue:15792383,antiquewhite:16444375,aqua:65535,aquamarine:8388564,azure:15794175,beige:16119260,bisque:16770244,black:0,blanchedalmond:16772045,blue:255,blueviolet:9055202,brown:10824234,burlywood:14596231,cadetblue:6266528,chartreuse:8388352,chocolate:13789470,coral:16744272,cornflowerblue:6591981,cornsilk:16775388,crimson:14423100,cyan:65535,darkblue:139,darkcyan:35723,darkgoldenrod:12092939,darkgray:11119017,darkgreen:25600,darkgrey:11119017,darkkhaki:12433259,darkmagenta:9109643,darkolivegreen:5597999,darkorange:16747520,darkorchid:10040012,darkred:9109504,darksalmon:15308410,darkseagreen:9419919,darkslateblue:4734347,darkslategray:3100495,darkslategrey:3100495,darkturquoise:52945,darkviolet:9699539,deeppink:16716947,deepskyblue:49151,dimgray:6908265,dimgrey:6908265,dodgerblue:2003199,firebrick:11674146,floralwhite:16775920,forestgreen:2263842,fuchsia:16711935,gainsboro:14474460,ghostwhite:16316671,gold:16766720,goldenrod:14329120,gray:8421504,green:32768,greenyellow:11403055,grey:8421504,honeydew:15794160,hotpink:16738740,indianred:13458524,indigo:4915330,ivory:16777200,khaki:15787660,lavender:15132410,lavenderblush:16773365,lawngreen:8190976,lemonchiffon:16775885,lightblue:11393254,lightcoral:15761536,lightcyan:14745599,lightgoldenrodyellow:16448210,lightgray:13882323,lightgreen:9498256,lightgrey:13882323,lightpink:16758465,lightsalmon:16752762,lightseagreen:2142890,lightskyblue:8900346,lightslategray:7833753,lightslategrey:7833753,lightsteelblue:11584734,lightyellow:16777184,lime:65280,limegreen:3329330,linen:16445670,magenta:16711935,maroon:8388608,mediumaquamarine:6737322,mediumblue:205,mediumorchid:12211667,mediumpurple:9662683,mediumseagreen:3978097,mediumslateblue:8087790,mediumspringgreen:64154,mediumturquoise:4772300,mediumvioletred:13047173,midnightblue:1644912,mintcream:16121850,mistyrose:16770273,moccasin:16770229,navajowhite:16768685,navy:128,oldlace:16643558,olive:8421376,olivedrab:7048739,orange:16753920,orangered:16729344,orchid:14315734,palegoldenrod:15657130,palegreen:10025880,paleturquoise:11529966,palevioletred:14381203,papayawhip:16773077,peachpuff:16767673,peru:13468991,pink:16761035,plum:14524637,powderblue:11591910,purple:8388736,rebeccapurple:6697881,red:16711680,rosybrown:12357519,royalblue:4286945,saddlebrown:9127187,salmon:16416882,sandybrown:16032864,seagreen:3050327,seashell:16774638,sienna:10506797,silver:12632256,skyblue:8900331,slateblue:6970061,slategray:7372944,slategrey:7372944,snow:16775930,springgreen:65407,steelblue:4620980,tan:13808780,teal:32896,thistle:14204888,tomato:16737095,turquoise:4251856,violet:15631086,wheat:16113331,white:16777215,whitesmoke:16119285,yellow:16776960,yellowgreen:10145074},ki={h:0,s:0,l:0},Io={h:0,s:0,l:0};function _l(e,t,n){if(n<0)n+=1;if(n>1)n-=1;if(n<0.16666666666666666)return e+(t-e)*6*n;if(n<0.5)return t;if(n<0.6666666666666666)return e+(t-e)*6*(0.6666666666666666-n);return e}class Te{constructor(e,t,n){return this.isColor=!0,this.r=1,this.g=1,this.b=1,this.set(e,t,n)}set(e,t,n){if(t===void 0&&n===void 0){let i=e;if(i&&i.isColor)this.copy(i);else if(typeof i==="number")this.setHex(i);else if(typeof i==="string")this.setStyle(i)}else this.setRGB(e,t,n);return this}setScalar(e){return this.r=e,this.g=e,this.b=e,this}setHex(e,t="srgb"){return e=Math.floor(e),this.r=(e>>16&255)/255,this.g=(e>>8&255)/255,this.b=(e&255)/255,st.colorSpaceToWorking(this,t),this}setRGB(e,t,n,i=st.workingColorSpace){return this.r=e,this.g=t,this.b=n,st.colorSpaceToWorking(this,i),this}setHSL(e,t,n,i=st.workingColorSpace){if(e=kc(e,1),t=rt(t,0,1),n=rt(n,0,1),t===0)this.r=this.g=this.b=n;else{let s=n<=0.5?n*(1+t):n+t-n*t,r=2*n-s;this.r=_l(r,s,e+0.3333333333333333),this.g=_l(r,s,e),this.b=_l(r,s,e-0.3333333333333333)}return st.colorSpaceToWorking(this,i),this}setStyle(e,t="srgb"){function n(s){if(s===void 0)return;if(parseFloat(s)<1)He("Color: Alpha component of "+e+" will be ignored.")}let i;if(i=/^(\w+)\(([^\)]*)\)/.exec(e)){let s,r=i[1],o=i[2];switch(r){case"rgb":case"rgba":if(s=/^\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(o))return n(s[4]),this.setRGB(Math.min(255,parseInt(s[1],10))/255,Math.min(255,parseInt(s[2],10))/255,Math.min(255,parseInt(s[3],10))/255,t);if(s=/^\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(o))return n(s[4]),this.setRGB(Math.min(100,parseFloat(s[1]))/100,Math.min(100,parseFloat(s[2]))/100,Math.min(100,parseFloat(s[3]))/100,t);break;case"hsl":case"hsla":if(s=/^\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*,\s*(\d+(?:\.\d+)?|\.\d+)\%\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(o))return n(s[4]),this.setHSL(parseFloat(s[1])/360,parseFloat(s[2])/100,parseFloat(s[3])/100,t);break;default:He("Color: Unknown color model "+e)}}else if(i=/^\#([A-Fa-f\d]+)$/.exec(e)){let s=i[1],r=s.length;if(r===3)return this.setRGB(parseInt(s.charAt(0),16)/15,parseInt(s.charAt(1),16)/15,parseInt(s.charAt(2),16)/15,t);else if(r===6)return this.setHex(parseInt(s,16),t);else He("Color: Invalid hex color "+e)}else if(e&&e.length>0)return this.setColorName(e,t);return this}setColorName(e,t="srgb"){let n=of[e.toLowerCase()];if(n!==void 0)this.setHex(n,t);else He("Color: Unknown color "+e);return this}clone(){return new this.constructor(this.r,this.g,this.b)}copy(e){return this.r=e.r,this.g=e.g,this.b=e.b,this}copySRGBToLinear(e){return this.r=Ti(e.r),this.g=Ti(e.g),this.b=Ti(e.b),this}copyLinearToSRGB(e){return this.r=or(e.r),this.g=or(e.g),this.b=or(e.b),this}convertSRGBToLinear(){return this.copySRGBToLinear(this),this}convertLinearToSRGB(){return this.copyLinearToSRGB(this),this}getHex(e="srgb"){return st.workingToColorSpace(un.copy(this),e),Math.round(rt(un.r*255,0,255))*65536+Math.round(rt(un.g*255,0,255))*256+Math.round(rt(un.b*255,0,255))}getHexString(e="srgb"){return("000000"+this.getHex(e).toString(16)).slice(-6)}getHSL(e,t=st.workingColorSpace){st.workingToColorSpace(un.copy(this),t);let{r:n,g:i,b:s}=un,r=Math.max(n,i,s),o=Math.min(n,i,s),a,l,c=(o+r)/2;if(o===r)a=0,l=0;else{let u=r-o;switch(l=c<=0.5?u/(r+o):u/(2-r-o),r){case n:a=(i-s)/u+(i<s?6:0);break;case i:a=(s-n)/u+2;break;case s:a=(n-i)/u+4;break}a/=6}return e.h=a,e.s=l,e.l=c,e}getRGB(e,t=st.workingColorSpace){return st.workingToColorSpace(un.copy(this),t),e.r=un.r,e.g=un.g,e.b=un.b,e}getStyle(e="srgb"){st.workingToColorSpace(un.copy(this),e);let{r:t,g:n,b:i}=un;if(e!=="srgb")return`color(${e} ${t.toFixed(3)} ${n.toFixed(3)} ${i.toFixed(3)})`;return`rgb(${Math.round(t*255)},${Math.round(n*255)},${Math.round(i*255)})`}offsetHSL(e,t,n){return this.getHSL(ki),this.setHSL(ki.h+e,ki.s+t,ki.l+n)}add(e){return this.r+=e.r,this.g+=e.g,this.b+=e.b,this}addColors(e,t){return this.r=e.r+t.r,this.g=e.g+t.g,this.b=e.b+t.b,this}addScalar(e){return this.r+=e,this.g+=e,this.b+=e,this}sub(e){return this.r=Math.max(0,this.r-e.r),this.g=Math.max(0,this.g-e.g),this.b=Math.max(0,this.b-e.b),this}multiply(e){return this.r*=e.r,this.g*=e.g,this.b*=e.b,this}multiplyScalar(e){return this.r*=e,this.g*=e,this.b*=e,this}lerp(e,t){return this.r+=(e.r-this.r)*t,this.g+=(e.g-this.g)*t,this.b+=(e.b-this.b)*t,this}lerpColors(e,t,n){return this.r=e.r+(t.r-e.r)*n,this.g=e.g+(t.g-e.g)*n,this.b=e.b+(t.b-e.b)*n,this}lerpHSL(e,t){this.getHSL(ki),e.getHSL(Io);let n=Vr(ki.h,Io.h,t),i=Vr(ki.s,Io.s,t),s=Vr(ki.l,Io.l,t);return this.setHSL(n,i,s),this}setFromVector3(e){return this.r=e.x,this.g=e.y,this.b=e.z,this}applyMatrix3(e){let t=this.r,n=this.g,i=this.b,s=e.elements;return this.r=s[0]*t+s[3]*n+s[6]*i,this.g=s[1]*t+s[4]*n+s[7]*i,this.b=s[2]*t+s[5]*n+s[8]*i,this}equals(e){return e.r===this.r&&e.g===this.g&&e.b===this.b}fromArray(e,t=0){return this.r=e[t],this.g=e[t+1],this.b=e[t+2],this}toArray(e=[],t=0){return e[t]=this.r,e[t+1]=this.g,e[t+2]=this.b,e}fromBufferAttribute(e,t){return this.r=e.getX(t),this.g=e.getY(t),this.b=e.getZ(t),this}toJSON(){return this.getHex()}*[Symbol.iterator](){yield this.r,yield this.g,yield this.b}}var un=new Te;Te.NAMES=of;class Kn extends ot{constructor(){super();if(this.isScene=!0,this.type="Scene",this.background=null,this.environment=null,this.fog=null,this.backgroundBlurriness=0,this.backgroundIntensity=1,this.backgroundRotation=new hn,this.environmentIntensity=1,this.environmentRotation=new hn,this.overrideMaterial=null,typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}copy(e,t){return super.copy(e,t),this.background=e.background!==null?e.background.clone():null,this.environment=e.environment!==null?e.environment.clone():null,this.fog=e.fog!==null?e.fog.clone():null,this.backgroundBlurriness=e.backgroundBlurriness,this.backgroundIntensity=e.backgroundIntensity,this.backgroundRotation.copy(e.backgroundRotation),this.environmentIntensity=e.environmentIntensity,this.environmentRotation.copy(e.environmentRotation),this.overrideMaterial=e.overrideMaterial!==null?e.overrideMaterial.clone():null,this.matrixAutoUpdate=e.matrixAutoUpdate,this}toJSON(e){let t=super.toJSON(e);if(this.fog!==null)t.object.fog=this.fog.toJSON();return t.object.backgroundBlurriness=this.backgroundBlurriness,t.object.backgroundIntensity=this.backgroundIntensity,t.object.backgroundRotation=this.backgroundRotation.toArray(),t.object.environmentIntensity=this.environmentIntensity,t.object.environmentRotation=this.environmentRotation.toArray(),t}}var qn=new A,vi=new A,xl=new A,Mi=new A,js=new A,Ks=new A,Nh=new A,yl=new A,vl=new A,Ml=new A,Sl=new It,El=new It,bl=new It;class Bn{constructor(e=new A,t=new A,n=new A){this.a=e,this.b=t,this.c=n}static getNormal(e,t,n,i){i.subVectors(n,t),qn.subVectors(e,t),i.cross(qn);let s=i.lengthSq();if(s>0)return i.multiplyScalar(1/Math.sqrt(s));return i.set(0,0,0)}static getBarycoord(e,t,n,i,s){qn.subVectors(i,t),vi.subVectors(n,t),xl.subVectors(e,t);let r=qn.dot(qn),o=qn.dot(vi),a=qn.dot(xl),l=vi.dot(vi),c=vi.dot(xl),u=r*l-o*o;if(u===0)return s.set(0,0,0),null;let h=1/u,d=(l*a-o*c)*h,f=(r*c-o*a)*h;return s.set(1-d-f,f,d)}static containsPoint(e,t,n,i){if(this.getBarycoord(e,t,n,i,Mi)===null)return!1;return Mi.x>=0&&Mi.y>=0&&Mi.x+Mi.y<=1}static getInterpolation(e,t,n,i,s,r,o,a){if(this.getBarycoord(e,t,n,i,Mi)===null){if(a.x=0,a.y=0,"z"in a)a.z=0;if("w"in a)a.w=0;return null}return a.setScalar(0),a.addScaledVector(s,Mi.x),a.addScaledVector(r,Mi.y),a.addScaledVector(o,Mi.z),a}static getInterpolatedAttribute(e,t,n,i,s,r){return Sl.setScalar(0),El.setScalar(0),bl.setScalar(0),Sl.fromBufferAttribute(e,t),El.fromBufferAttribute(e,n),bl.fromBufferAttribute(e,i),r.setScalar(0),r.addScaledVector(Sl,s.x),r.addScaledVector(El,s.y),r.addScaledVector(bl,s.z),r}static isFrontFacing(e,t,n,i){return qn.subVectors(n,t),vi.subVectors(e,t),qn.cross(vi).dot(i)<0}set(e,t,n){return this.a.copy(e),this.b.copy(t),this.c.copy(n),this}setFromPointsAndIndices(e,t,n,i){return this.a.copy(e[t]),this.b.copy(e[n]),this.c.copy(e[i]),this}setFromAttributeAndIndices(e,t,n,i){return this.a.fromBufferAttribute(e,t),this.b.fromBufferAttribute(e,n),this.c.fromBufferAttribute(e,i),this}clone(){return new this.constructor().copy(this)}copy(e){return this.a.copy(e.a),this.b.copy(e.b),this.c.copy(e.c),this}getArea(){return qn.subVectors(this.c,this.b),vi.subVectors(this.a,this.b),qn.cross(vi).length()*0.5}getMidpoint(e){return e.addVectors(this.a,this.b).add(this.c).multiplyScalar(0.3333333333333333)}getNormal(e){return Bn.getNormal(this.a,this.b,this.c,e)}getPlane(e){return e.setFromCoplanarPoints(this.a,this.b,this.c)}getBarycoord(e,t){return Bn.getBarycoord(e,this.a,this.b,this.c,t)}getInterpolation(e,t,n,i,s){return Bn.getInterpolation(e,this.a,this.b,this.c,t,n,i,s)}containsPoint(e){return Bn.containsPoint(e,this.a,this.b,this.c)}isFrontFacing(e){return Bn.isFrontFacing(this.a,this.b,this.c,e)}intersectsBox(e){return e.intersectsTriangle(this)}closestPointToPoint(e,t){let n=this.a,i=this.b,s=this.c,r,o;js.subVectors(i,n),Ks.subVectors(s,n),yl.subVectors(e,n);let a=js.dot(yl),l=Ks.dot(yl);if(a<=0&&l<=0)return t.copy(n);vl.subVectors(e,i);let c=js.dot(vl),u=Ks.dot(vl);if(c>=0&&u<=c)return t.copy(i);let h=a*u-c*l;if(h<=0&&a>=0&&c<=0&&a-c>0)return r=a/(a-c),t.copy(n).addScaledVector(js,r);Ml.subVectors(e,s);let d=js.dot(Ml),f=Ks.dot(Ml);if(f>=0&&d<=f)return t.copy(s);let p=d*l-a*f;if(p<=0&&l>=0&&f<=0)return o=l/(l-f),t.copy(n).addScaledVector(Ks,o);let g=c*f-d*u;if(g<=0&&u-c>=0&&d-f>=0)return Nh.subVectors(s,i),o=(u-c)/(u-c+(d-f)),t.copy(i).addScaledVector(Nh,o);let m=1/(g+p+h);return r=p*m,o=h*m,t.copy(n).addScaledVector(js,r).addScaledVector(Ks,o)}equals(e){return e.a.equals(this.a)&&e.b.equals(this.b)&&e.c.equals(this.c)}}class vn{constructor(e=new A(1/0,1/0,1/0),t=new A(-1/0,-1/0,-1/0)){this.isBox3=!0,this.min=e,this.max=t}set(e,t){return this.min.copy(e),this.max.copy(t),this}setFromArray(e){this.makeEmpty();for(let t=0,n=e.length;t<n;t+=3)this.expandByPoint(Yn.fromArray(e,t));return this}setFromBufferAttribute(e){this.makeEmpty();for(let t=0,n=e.count;t<n;t++)this.expandByPoint(Yn.fromBufferAttribute(e,t));return this}setFromPoints(e){this.makeEmpty();for(let t=0,n=e.length;t<n;t++)this.expandByPoint(e[t]);return this}setFromCenterAndSize(e,t){let n=Yn.copy(t).multiplyScalar(0.5);return this.min.copy(e).sub(n),this.max.copy(e).add(n),this}setFromObject(e,t=!1){return this.makeEmpty(),this.expandByObject(e,t)}clone(){return new this.constructor().copy(this)}copy(e){return this.min.copy(e.min),this.max.copy(e.max),this}makeEmpty(){return this.min.x=this.min.y=this.min.z=1/0,this.max.x=this.max.y=this.max.z=-1/0,this}isEmpty(){return this.max.x<this.min.x||this.max.y<this.min.y||this.max.z<this.min.z}getCenter(e){return this.isEmpty()?e.set(0,0,0):e.addVectors(this.min,this.max).multiplyScalar(0.5)}getSize(e){return this.isEmpty()?e.set(0,0,0):e.subVectors(this.max,this.min)}expandByPoint(e){return this.min.min(e),this.max.max(e),this}expandByVector(e){return this.min.sub(e),this.max.add(e),this}expandByScalar(e){return this.min.addScalar(-e),this.max.addScalar(e),this}expandByObject(e,t=!1){e.updateWorldMatrix(!1,!1);let n=e.geometry;if(n!==void 0){let s=n.getAttribute("position");if(t===!0&&s!==void 0&&e.isInstancedMesh!==!0&&e.isBatchedMesh!==!0)for(let r=0,o=s.count;r<o;r++){if(e.isMesh===!0)e.getVertexPosition(r,Yn);else Yn.fromBufferAttribute(s,r);Yn.applyMatrix4(e.matrixWorld),this.expandByPoint(Yn)}else{if(e.boundingBox!==void 0){if(e.boundingBox===null)e.computeBoundingBox();Lo.copy(e.boundingBox)}else{if(n.boundingBox===null)n.computeBoundingBox();Lo.copy(n.boundingBox)}Lo.applyMatrix4(e.matrixWorld),this.union(Lo)}}let i=e.children;for(let s=0,r=i.length;s<r;s++)this.expandByObject(i[s],t);return this}containsPoint(e){return e.x>=this.min.x&&e.x<=this.max.x&&e.y>=this.min.y&&e.y<=this.max.y&&e.z>=this.min.z&&e.z<=this.max.z}containsBox(e){return this.min.x<=e.min.x&&e.max.x<=this.max.x&&this.min.y<=e.min.y&&e.max.y<=this.max.y&&this.min.z<=e.min.z&&e.max.z<=this.max.z}getParameter(e,t){return t.set((e.x-this.min.x)/(this.max.x-this.min.x),(e.y-this.min.y)/(this.max.y-this.min.y),(e.z-this.min.z)/(this.max.z-this.min.z))}intersectsBox(e){return e.max.x>=this.min.x&&e.min.x<=this.max.x&&e.max.y>=this.min.y&&e.min.y<=this.max.y&&e.max.z>=this.min.z&&e.min.z<=this.max.z}intersectsSphere(e){return this.clampPoint(e.center,Yn),Yn.distanceToSquared(e.center)<=e.radius*e.radius}intersectsPlane(e){let t,n;if(e.normal.x>0)t=e.normal.x*this.min.x,n=e.normal.x*this.max.x;else t=e.normal.x*this.max.x,n=e.normal.x*this.min.x;if(e.normal.y>0)t+=e.normal.y*this.min.y,n+=e.normal.y*this.max.y;else t+=e.normal.y*this.max.y,n+=e.normal.y*this.min.y;if(e.normal.z>0)t+=e.normal.z*this.min.z,n+=e.normal.z*this.max.z;else t+=e.normal.z*this.max.z,n+=e.normal.z*this.min.z;return t<=-e.constant&&n>=-e.constant}intersectsTriangle(e){if(this.isEmpty())return!1;this.getCenter(Nr),No.subVectors(this.max,Nr),Js.subVectors(e.a,Nr),Qs.subVectors(e.b,Nr),er.subVectors(e.c,Nr),zi.subVectors(Qs,Js),Vi.subVectors(er,Qs),gs.subVectors(Js,er);let t=[0,-zi.z,zi.y,0,-Vi.z,Vi.y,0,-gs.z,gs.y,zi.z,0,-zi.x,Vi.z,0,-Vi.x,gs.z,0,-gs.x,-zi.y,zi.x,0,-Vi.y,Vi.x,0,-gs.y,gs.x,0];if(!Tl(t,Js,Qs,er,No))return!1;if(t=[1,0,0,0,1,0,0,0,1],!Tl(t,Js,Qs,er,No))return!1;return Uo.crossVectors(zi,Vi),t=[Uo.x,Uo.y,Uo.z],Tl(t,Js,Qs,er,No)}clampPoint(e,t){return t.copy(e).clamp(this.min,this.max)}distanceToPoint(e){return this.clampPoint(e,Yn).distanceTo(e)}getBoundingSphere(e){if(this.isEmpty())e.makeEmpty();else this.getCenter(e.center),e.radius=this.getSize(Yn).length()*0.5;return e}intersect(e){if(this.min.max(e.min),this.max.min(e.max),this.isEmpty())this.makeEmpty();return this}union(e){return this.min.min(e.min),this.max.max(e.max),this}applyMatrix4(e){if(this.isEmpty())return this;return Si[0].set(this.min.x,this.min.y,this.min.z).applyMatrix4(e),Si[1].set(this.min.x,this.min.y,this.max.z).applyMatrix4(e),Si[2].set(this.min.x,this.max.y,this.min.z).applyMatrix4(e),Si[3].set(this.min.x,this.max.y,this.max.z).applyMatrix4(e),Si[4].set(this.max.x,this.min.y,this.min.z).applyMatrix4(e),Si[5].set(this.max.x,this.min.y,this.max.z).applyMatrix4(e),Si[6].set(this.max.x,this.max.y,this.min.z).applyMatrix4(e),Si[7].set(this.max.x,this.max.y,this.max.z).applyMatrix4(e),this.setFromPoints(Si),this}translate(e){return this.min.add(e),this.max.add(e),this}equals(e){return e.min.equals(this.min)&&e.max.equals(this.max)}toJSON(){return{min:this.min.toArray(),max:this.max.toArray()}}fromJSON(e){return this.min.fromArray(e.min),this.max.fromArray(e.max),this}}var Si=[new A,new A,new A,new A,new A,new A,new A,new A],Yn=new A,Lo=new vn,Js=new A,Qs=new A,er=new A,zi=new A,Vi=new A,gs=new A,Nr=new A,No=new A,Uo=new A,_s=new A;function Tl(e,t,n,i,s){for(let r=0,o=e.length-3;r<=o;r+=3){_s.fromArray(e,r);let a=s.x*Math.abs(_s.x)+s.y*Math.abs(_s.y)+s.z*Math.abs(_s.z),l=t.dot(_s),c=n.dot(_s),u=i.dot(_s);if(Math.max(-Math.max(l,c,u),Math.min(l,c,u))>a)return!1}return!0}var Zt=new A,Do=new Fe,a_=0;class Be extends ai{constructor(e,t,n=!1){super();if(Array.isArray(e))throw TypeError("THREE.BufferAttribute: array should be a Typed Array.");this.isBufferAttribute=!0,Object.defineProperty(this,"id",{value:a_++}),this.name="",this.array=e,this.itemSize=t,this.count=e!==void 0?e.length/t:0,this.normalized=n,this.usage=35044,this.updateRanges=[],this.gpuType=1015,this.version=0,this._normalizationScale=e!==void 0?ua(e):void 0}onUploadCallback(){}set needsUpdate(e){if(e===!0)this.version++}setUsage(e){return this.usage=e,this}addUpdateRange(e,t){this.updateRanges.push({start:e,count:t})}clearUpdateRanges(){this.updateRanges.length=0}copy(e){return this.name=e.name,this.array=new e.array.constructor(e.array),this.itemSize=e.itemSize,this.count=e.count,this.normalized=e.normalized,this.usage=e.usage,this.gpuType=e.gpuType,this._normalizationScale=e._normalizationScale,this}copyAt(e,t,n){e*=this.itemSize,n*=t.itemSize;for(let i=0,s=this.itemSize;i<s;i++)this.array[e+i]=t.array[n+i];return this}copyArray(e){return this.array.set(e),this}applyMatrix3(e){if(this.itemSize===2)for(let t=0,n=this.count;t<n;t++)Do.fromBufferAttribute(this,t),Do.applyMatrix3(e),this.setXY(t,Do.x,Do.y);else if(this.itemSize===3)for(let t=0,n=this.count;t<n;t++)Zt.fromBufferAttribute(this,t),Zt.applyMatrix3(e),this.setXYZ(t,Zt.x,Zt.y,Zt.z);return this}applyMatrix4(e){for(let t=0,n=this.count;t<n;t++)Zt.fromBufferAttribute(this,t),Zt.applyMatrix4(e),this.setXYZ(t,Zt.x,Zt.y,Zt.z);return this}applyNormalMatrix(e){for(let t=0,n=this.count;t<n;t++)Zt.fromBufferAttribute(this,t),Zt.applyNormalMatrix(e),this.setXYZ(t,Zt.x,Zt.y,Zt.z);return this}transformDirection(e){for(let t=0,n=this.count;t<n;t++)Zt.fromBufferAttribute(this,t),Zt.transformDirection(e),this.setXYZ(t,Zt.x,Zt.y,Zt.z);return this}set(e,t=0){return this.array.set(e,t),this}getComponent(e,t){let n=this.array[e*this.itemSize+t];if(this.normalized)n=this._denormalize(n);return n}setComponent(e,t,n){if(this.normalized)n=this._normalize(n);return this.array[e*this.itemSize+t]=n,this}getX(e){let t=this.array[e*this.itemSize];if(this.normalized)t=this._denormalize(t);return t}setX(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize]=t,this}getY(e){let t=this.array[e*this.itemSize+1];if(this.normalized)t=this._denormalize(t);return t}setY(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize+1]=t,this}getZ(e){let t=this.array[e*this.itemSize+2];if(this.normalized)t=this._denormalize(t);return t}setZ(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize+2]=t,this}getW(e){let t=this.array[e*this.itemSize+3];if(this.normalized)t=this._denormalize(t);return t}setW(e,t){if(this.normalized)t=this._normalize(t);return this.array[e*this.itemSize+3]=t,this}setXY(e,t,n){if(e*=this.itemSize,this.normalized)t=this._normalize(t),n=this._normalize(n);return this.array[e+0]=t,this.array[e+1]=n,this}setXYZ(e,t,n,i){if(e*=this.itemSize,this.normalized)t=this._normalize(t),n=this._normalize(n),i=this._normalize(i);return this.array[e+0]=t,this.array[e+1]=n,this.array[e+2]=i,this}setXYZW(e,t,n,i,s){if(e*=this.itemSize,this.normalized)t=this._normalize(t),n=this._normalize(n),i=this._normalize(i),s=this._normalize(s);return this.array[e+0]=t,this.array[e+1]=n,this.array[e+2]=i,this.array[e+3]=s,this}onUpload(e){return this.onUploadCallback=e,this}clone(){return new this.constructor(this.array,this.itemSize).copy(this)}toJSON(){let e={itemSize:this.itemSize,type:this.array.constructor.name,array:Array.from(this.array),normalized:this.normalized};return e.name=this.name,e.usage=this.usage,e.gpuType=this.gpuType,e}dispose(){this.dispatchEvent({type:"dispose"})}_denormalize(e){let t=this._normalizationScale;return t!==void 0?Math.max(e/t,-1):Vc(e,this.array)}_normalize(e){let t=this._normalizationScale;return t!==void 0?Math.round(e*t):Gc(e,this.array)}}class da extends Be{constructor(e,t,n){super(new Uint16Array(e),t,n)}}class fa extends Be{constructor(e,t,n){super(new Uint32Array(e),t,n)}}class vt extends Be{constructor(e,t,n){super(new Float32Array(e),t,n)}}var l_=new vn,Ur=new A,wl=new A;class In{constructor(e=new A,t=-1){this.isSphere=!0,this.center=e,this.radius=t}set(e,t){return this.center.copy(e),this.radius=t,this}setFromPoints(e,t){let n=this.center;if(t!==void 0)n.copy(t);else l_.setFromPoints(e).getCenter(n);let i=0;for(let s=0,r=e.length;s<r;s++)i=Math.max(i,n.distanceToSquared(e[s]));return this.radius=Math.sqrt(i),this}copy(e){return this.center.copy(e.center),this.radius=e.radius,this}isEmpty(){return this.radius<0}makeEmpty(){return this.center.set(0,0,0),this.radius=-1,this}containsPoint(e){return e.distanceToSquared(this.center)<=this.radius*this.radius}distanceToPoint(e){return e.distanceTo(this.center)-this.radius}intersectsSphere(e){let t=this.radius+e.radius;return e.center.distanceToSquared(this.center)<=t*t}intersectsBox(e){return e.intersectsSphere(this)}intersectsPlane(e){return Math.abs(e.distanceToPoint(this.center))<=this.radius}clampPoint(e,t){let n=this.center.distanceToSquared(e);if(t.copy(e),n>this.radius*this.radius)t.sub(this.center).normalize(),t.multiplyScalar(this.radius).add(this.center);return t}getBoundingBox(e){if(this.isEmpty())return e.makeEmpty(),e;return e.set(this.center,this.center),e.expandByScalar(this.radius),e}applyMatrix4(e){return this.center.applyMatrix4(e),this.radius=this.radius*e.getMaxScaleOnAxis(),this}translate(e){return this.center.add(e),this}expandByPoint(e){if(this.isEmpty())return this.center.copy(e),this.radius=0,this;Ur.subVectors(e,this.center);let t=Ur.lengthSq();if(t>this.radius*this.radius){let n=Math.sqrt(t),i=(n-this.radius)*0.5;this.center.addScaledVector(Ur,i/n),this.radius+=i}return this}union(e){if(e.isEmpty())return this;if(this.isEmpty())return this.copy(e),this;if(this.center.equals(e.center)===!0)this.radius=Math.max(this.radius,e.radius);else wl.subVectors(e.center,this.center).setLength(e.radius),this.expandByPoint(Ur.copy(e.center).add(wl)),this.expandByPoint(Ur.copy(e.center).sub(wl));return this}equals(e){return e.center.equals(this.center)&&e.radius===this.radius}clone(){return new this.constructor().copy(this)}toJSON(){return{radius:this.radius,center:this.center.toArray()}}fromJSON(e){return this.radius=e.radius,this.center.fromArray(e.center),this}}var c_=0,Fn=new Ce,Al=new ot,tr=new A,wn=new vn,Dr=new vn,nn=new A;class $e extends ai{constructor(){super();this.isBufferGeometry=!0,Object.defineProperty(this,"id",{value:c_++}),this.uuid=li(),this.name="",this.type="BufferGeometry",this.index=null,this.indirect=null,this.indirectOffset=0,this.attributes={},this.morphAttributes={},this.morphTargetsRelative=!1,this.groups=[],this.boundingBox=null,this.boundingSphere=null,this.drawRange={start:0,count:1/0},this.userData={},this._transformed=!1}getIndex(){return this.index}setIndex(e){if(Array.isArray(e))this.index=new((Ug(e))?fa:da)(e,1);else this.index=e;return this}setIndirect(e,t=0){return this.indirect=e,this.indirectOffset=t,this}getIndirect(){return this.indirect}getAttribute(e){return this.attributes[e]}setAttribute(e,t){return this.attributes[e]=t,this}deleteAttribute(e){return delete this.attributes[e],this}hasAttribute(e){return this.attributes[e]!==void 0}addGroup(e,t,n=0){this.groups.push({start:e,count:t,materialIndex:n})}clearGroups(){this.groups=[]}setDrawRange(e,t){this.drawRange.start=e,this.drawRange.count=t}applyMatrix4(e){let t=this.attributes.position;if(t!==void 0)t.applyMatrix4(e),t.needsUpdate=!0;let n=this.attributes.normal;if(n!==void 0){let s=new ze().getNormalMatrix(e);n.applyNormalMatrix(s),n.needsUpdate=!0}let i=this.attributes.tangent;if(i!==void 0)i.transformDirection(e),i.needsUpdate=!0;if(this.boundingBox!==null)this.computeBoundingBox();if(this.boundingSphere!==null)this.computeBoundingSphere();return this._transformed=!0,this}applyQuaternion(e){return Fn.makeRotationFromQuaternion(e),this.applyMatrix4(Fn),this}rotateX(e){return Fn.makeRotationX(e),this.applyMatrix4(Fn),this}rotateY(e){return Fn.makeRotationY(e),this.applyMatrix4(Fn),this}rotateZ(e){return Fn.makeRotationZ(e),this.applyMatrix4(Fn),this}translate(e,t,n){return Fn.makeTranslation(e,t,n),this.applyMatrix4(Fn),this}scale(e,t,n){return Fn.makeScale(e,t,n),this.applyMatrix4(Fn),this}lookAt(e){return Al.lookAt(e),Al.updateMatrix(),this.applyMatrix4(Al.matrix),this}center(){return this.computeBoundingBox(),this.boundingBox.getCenter(tr).negate(),this.translate(tr.x,tr.y,tr.z),this}setFromPoints(e){let t=this.getAttribute("position");if(t===void 0){let n=[];for(let i=0,s=e.length;i<s;i++){let r=e[i];n.push(r.x,r.y,r.z||0)}this.setAttribute("position",new vt(n,3))}else{let n=Math.min(e.length,t.count);for(let i=0;i<n;i++){let s=e[i];t.setXYZ(i,s.x,s.y,s.z||0)}if(e.length>t.count)He("BufferGeometry: Buffer size too small for points data. Use .dispose() and create a new geometry.");t.needsUpdate=!0}return this}computeBoundingBox(){if(this.boundingBox===null)this.boundingBox=new vn;let e=this.attributes.position,t=this.morphAttributes.position;if(e&&e.isGLBufferAttribute){Ze("BufferGeometry.computeBoundingBox(): GLBufferAttribute requires a manual bounding box.",this),this.boundingBox.set(new A(-1/0,-1/0,-1/0),new A(1/0,1/0,1/0));return}if(e!==void 0){if(this.boundingBox.setFromBufferAttribute(e),t)for(let n=0,i=t.length;n<i;n++){let s=t[n];if(wn.setFromBufferAttribute(s),this.morphTargetsRelative)nn.addVectors(this.boundingBox.min,wn.min),this.boundingBox.expandByPoint(nn),nn.addVectors(this.boundingBox.max,wn.max),this.boundingBox.expandByPoint(nn);else this.boundingBox.expandByPoint(wn.min),this.boundingBox.expandByPoint(wn.max)}}else this.boundingBox.makeEmpty();if(isNaN(this.boundingBox.min.x)||isNaN(this.boundingBox.min.y)||isNaN(this.boundingBox.min.z))Ze('BufferGeometry.computeBoundingBox(): Computed min/max have NaN values. The "position" attribute is likely to have NaN values.',this)}computeBoundingSphere(){if(this.boundingSphere===null)this.boundingSphere=new In;let e=this.attributes.position,t=this.morphAttributes.position;if(e&&e.isGLBufferAttribute){Ze("BufferGeometry.computeBoundingSphere(): GLBufferAttribute requires a manual bounding sphere.",this),this.boundingSphere.set(new A,1/0);return}if(e){let n=this.boundingSphere.center;if(wn.setFromBufferAttribute(e),t)for(let s=0,r=t.length;s<r;s++){let o=t[s];if(Dr.setFromBufferAttribute(o),this.morphTargetsRelative)nn.addVectors(wn.min,Dr.min),wn.expandByPoint(nn),nn.addVectors(wn.max,Dr.max),wn.expandByPoint(nn);else wn.expandByPoint(Dr.min),wn.expandByPoint(Dr.max)}wn.getCenter(n);let i=0;for(let s=0,r=e.count;s<r;s++)nn.fromBufferAttribute(e,s),i=Math.max(i,n.distanceToSquared(nn));if(t)for(let s=0,r=t.length;s<r;s++){let o=t[s],a=this.morphTargetsRelative;for(let l=0,c=o.count;l<c;l++){if(nn.fromBufferAttribute(o,l),a)tr.fromBufferAttribute(e,l),nn.add(tr);i=Math.max(i,n.distanceToSquared(nn))}}if(this.boundingSphere.radius=Math.sqrt(i),isNaN(this.boundingSphere.radius))Ze('BufferGeometry.computeBoundingSphere(): Computed radius is NaN. The "position" attribute is likely to have NaN values.',this)}}computeTangents(){let e=this.index,t=this.attributes;if(e===null||t.position===void 0||t.normal===void 0||t.uv===void 0){Ze("BufferGeometry: .computeTangents() failed. Missing required attributes (index, position, normal or uv)");return}let{position:n,normal:i,uv:s}=t,r=this.getAttribute("tangent");if(r===void 0||r.count!==n.count)r=new Be(new Float32Array(4*n.count),4),this.setAttribute("tangent",r);let o=[],a=[],l=new Uint8Array(n.count);for(let y=0;y<n.count;y++)o[y]=new A,a[y]=new A;let c=new A,u=new A,h=new A,d=new Fe,f=new Fe,p=new Fe,g=new A,m=new A;function _(y,C,N){l[y]=l[C]=l[N]=1,c.fromBufferAttribute(n,y),u.fromBufferAttribute(n,C),h.fromBufferAttribute(n,N),d.fromBufferAttribute(s,y),f.fromBufferAttribute(s,C),p.fromBufferAttribute(s,N),u.sub(c),h.sub(c),f.sub(d),p.sub(d);let P=1/(f.x*p.y-p.x*f.y);if(!isFinite(P))return;g.copy(u).multiplyScalar(p.y).addScaledVector(h,-f.y).multiplyScalar(P),m.copy(h).multiplyScalar(f.x).addScaledVector(u,-p.x).multiplyScalar(P),o[y].add(g),o[C].add(g),o[N].add(g),a[y].add(m),a[C].add(m),a[N].add(m)}let E=this.groups;if(E.length===0)E=[{start:0,count:e.count}];for(let y=0,C=E.length;y<C;++y){let N=E[y],{start:P,count:O}=N;for(let Z=P,I=P+O;Z<I;Z+=3)_(e.getX(Z+0),e.getX(Z+1),e.getX(Z+2))}let b=new A,M=new A,T=new A,S=new A;function x(y){T.fromBufferAttribute(i,y),S.copy(T);let C=o[y];b.copy(C),b.sub(T.multiplyScalar(T.dot(C))).normalize(),M.crossVectors(S,C);let P=M.dot(a[y])<0?-1:1;r.setXYZW(y,b.x,b.y,b.z,P)}for(let y=0,C=n.count;y<C;++y)if(l[y])x(y);this._transformed=!0}computeVertexNormals(){let e=this.index,t=this.getAttribute("position");if(t!==void 0){let n=this.getAttribute("normal");if(n===void 0||n.count!==t.count)n=new Be(new Float32Array(t.count*3),3),this.setAttribute("normal",n);else for(let h=0,d=n.count;h<d;h++)n.setXYZ(h,0,0,0);let i=new A,s=new A,r=new A,o=new A,a=new A,l=new A,c=new A,u=new A;if(e)for(let h=0,d=e.count;h<d;h+=3){let f=e.getX(h+0),p=e.getX(h+1),g=e.getX(h+2);i.fromBufferAttribute(t,f),s.fromBufferAttribute(t,p),r.fromBufferAttribute(t,g),c.subVectors(r,s),u.subVectors(i,s),c.cross(u),o.fromBufferAttribute(n,f),a.fromBufferAttribute(n,p),l.fromBufferAttribute(n,g),o.add(c),a.add(c),l.add(c),n.setXYZ(f,o.x,o.y,o.z),n.setXYZ(p,a.x,a.y,a.z),n.setXYZ(g,l.x,l.y,l.z)}else for(let h=0,d=t.count;h<d;h+=3)i.fromBufferAttribute(t,h+0),s.fromBufferAttribute(t,h+1),r.fromBufferAttribute(t,h+2),c.subVectors(r,s),u.subVectors(i,s),c.cross(u),n.setXYZ(h+0,c.x,c.y,c.z),n.setXYZ(h+1,c.x,c.y,c.z),n.setXYZ(h+2,c.x,c.y,c.z);this.normalizeNormals(),n.needsUpdate=!0}}normalizeNormals(){let e=this.attributes.normal;for(let t=0,n=e.count;t<n;t++)nn.fromBufferAttribute(e,t),nn.normalize(),e.setXYZ(t,nn.x,nn.y,nn.z)}toNonIndexed(){function e(o,a){let{array:l,itemSize:c,normalized:u}=o,h=new l.constructor(a.length*c),d=0,f=0;for(let p=0,g=a.length;p<g;p++){if(o.isInterleavedBufferAttribute)d=a[p]*o.data.stride+o.offset;else d=a[p]*c;for(let m=0;m<c;m++)h[f++]=l[d++]}return new Be(h,c,u)}if(this.index===null)return He("BufferGeometry.toNonIndexed(): BufferGeometry is already non-indexed."),this;let t=new $e,n=this.index.array,i=this.attributes;for(let o in i){let a=i[o],l=e(a,n);t.setAttribute(o,l)}let s=this.morphAttributes;for(let o in s){let a=[],l=s[o];for(let c=0,u=l.length;c<u;c++){let h=l[c],d=e(h,n);a.push(d)}t.morphAttributes[o]=a}t.morphTargetsRelative=this.morphTargetsRelative;let r=this.groups;for(let o=0,a=r.length;o<a;o++){let l=r[o];t.addGroup(l.start,l.count,l.materialIndex)}return t}toJSON(){let e={metadata:{version:4.7,type:"BufferGeometry",generator:"BufferGeometry.toJSON"}};if(e.uuid=this.uuid,e.type=this.parameters!==void 0&&this._transformed===!0?"BufferGeometry":this.type,e.name=this.name,Object.keys(this.userData).length>0)e.userData=this.userData;if(this.parameters!==void 0&&this._transformed!==!0){let a=this.parameters;for(let l in a)if(a[l]!==void 0)e[l]=a[l];return e}e.data={attributes:{}};let t=this.index;if(t!==null)e.data.index={type:t.array.constructor.name,array:Array.prototype.slice.call(t.array)};let n=this.attributes;for(let a in n){let l=n[a];e.data.attributes[a]=l.toJSON(e.data)}let i={},s=!1;for(let a in this.morphAttributes){let l=this.morphAttributes[a],c=[];for(let u=0,h=l.length;u<h;u++){let d=l[u];c.push(d.toJSON(e.data))}if(c.length>0)i[a]=c,s=!0}if(s)e.data.morphAttributes=i,e.data.morphTargetsRelative=this.morphTargetsRelative;let r=this.groups;if(r.length>0)e.data.groups=JSON.parse(JSON.stringify(r));let o=this.boundingSphere;if(o!==null)e.data.boundingSphere=o.toJSON();return e}clone(){return new this.constructor().copy(this)}copy(e){this.index=null,this.attributes={},this.morphAttributes={},this.groups=[],this.boundingBox=null,this.boundingSphere=null;let t={};this.name=e.name;let n=e.index;if(n!==null)this.setIndex(n.clone());let i=e.attributes;for(let l in i){let c=i[l];this.setAttribute(l,c.clone(t))}let s=e.morphAttributes;for(let l in s){let c=[],u=s[l];for(let h=0,d=u.length;h<d;h++)c.push(u[h].clone(t));this.morphAttributes[l]=c}this.morphTargetsRelative=e.morphTargetsRelative;let r=e.groups;for(let l=0,c=r.length;l<c;l++){let u=r[l];this.addGroup(u.start,u.count,u.materialIndex)}let o=e.boundingBox;if(o!==null)this.boundingBox=o.clone();let a=e.boundingSphere;if(a!==null)this.boundingSphere=a.clone();return this.drawRange.start=e.drawRange.start,this.drawRange.count=e.drawRange.count,this.userData=e.userData,this._transformed=e._transformed,this}dispose(){this.dispatchEvent({type:"dispose"})}}class ts{constructor(e,t){this.isInterleavedBuffer=!0,this.array=e,this.stride=t,this.count=e!==void 0?e.length/t:0,this.usage=35044,this.updateRanges=[],this.version=0,this.uuid=li()}onUploadCallback(){}set needsUpdate(e){if(e===!0)this.version++}setUsage(e){return this.usage=e,this}addUpdateRange(e,t){this.updateRanges.push({start:e,count:t})}clearUpdateRanges(){this.updateRanges.length=0}copy(e){return this.array=new e.array.constructor(e.array),this.count=e.count,this.stride=e.stride,this.usage=e.usage,this}copyAt(e,t,n){e*=this.stride,n*=t.stride;for(let i=0,s=this.stride;i<s;i++)this.array[e+i]=t.array[n+i];return this}set(e,t=0){return this.array.set(e,t),this}clone(e){if(e.arrayBuffers===void 0)e.arrayBuffers={};let t=Uh(this.array);if(e.arrayBuffers[t]===void 0)e.arrayBuffers[t]=this.array.slice(0).buffer;let n=new this.array.constructor(e.arrayBuffers[t]),i=new this.constructor(n,this.stride);return i.setUsage(this.usage),i}onUpload(e){return this.onUploadCallback=e,this}toJSON(e){if(e.arrayBuffers===void 0)e.arrayBuffers={};let t=Uh(this.array);if(e.arrayBuffers[t]===void 0)e.arrayBuffers[t]=Array.from(new Uint32Array(this.array.slice(0).buffer));let n={uuid:this.uuid,buffer:t,type:this.array.constructor.name,stride:this.stride};return n.usage=this.usage,n}}function Uh(e){if(e.buffer._uuid===void 0)e.buffer._uuid=li();if(e.byteOffset===0&&e.byteLength===e.buffer.byteLength)return e.buffer._uuid;return e.buffer._uuid+":"+e.byteOffset+":"+e.byteLength}var gn=new A;class Ci{constructor(e,t,n,i=!1){this.isInterleavedBufferAttribute=!0,this.name="",this.data=e,this.itemSize=t,this.offset=n,this.normalized=i,this._normalizationScale=e!==void 0?ua(e.array):void 0}get count(){return this.data.count}get array(){return this.data.array}set needsUpdate(e){this.data.needsUpdate=e}applyMatrix4(e){for(let t=0,n=this.data.count;t<n;t++)gn.fromBufferAttribute(this,t),gn.applyMatrix4(e),this.setXYZ(t,gn.x,gn.y,gn.z);return this}applyNormalMatrix(e){for(let t=0,n=this.count;t<n;t++)gn.fromBufferAttribute(this,t),gn.applyNormalMatrix(e),this.setXYZ(t,gn.x,gn.y,gn.z);return this}transformDirection(e){for(let t=0,n=this.count;t<n;t++)gn.fromBufferAttribute(this,t),gn.transformDirection(e),this.setXYZ(t,gn.x,gn.y,gn.z);return this}getComponent(e,t){let n=this.array[e*this.data.stride+this.offset+t];if(this.normalized)n=this._denormalize(n);return n}setComponent(e,t,n){if(this.normalized)n=this._normalize(n);return this.data.array[e*this.data.stride+this.offset+t]=n,this}setX(e,t){if(this.normalized)t=this._normalize(t);return this.data.array[e*this.data.stride+this.offset]=t,this}setY(e,t){if(this.normalized)t=this._normalize(t);return this.data.array[e*this.data.stride+this.offset+1]=t,this}setZ(e,t){if(this.normalized)t=this._normalize(t);return this.data.array[e*this.data.stride+this.offset+2]=t,this}setW(e,t){if(this.normalized)t=this._normalize(t);return this.data.array[e*this.data.stride+this.offset+3]=t,this}getX(e){let t=this.data.array[e*this.data.stride+this.offset];if(this.normalized)t=this._denormalize(t);return t}getY(e){let t=this.data.array[e*this.data.stride+this.offset+1];if(this.normalized)t=this._denormalize(t);return t}getZ(e){let t=this.data.array[e*this.data.stride+this.offset+2];if(this.normalized)t=this._denormalize(t);return t}getW(e){let t=this.data.array[e*this.data.stride+this.offset+3];if(this.normalized)t=this._denormalize(t);return t}setXY(e,t,n){if(e=e*this.data.stride+this.offset,this.normalized)t=this._normalize(t),n=this._normalize(n);return this.data.array[e+0]=t,this.data.array[e+1]=n,this}setXYZ(e,t,n,i){if(e=e*this.data.stride+this.offset,this.normalized)t=this._normalize(t),n=this._normalize(n),i=this._normalize(i);return this.data.array[e+0]=t,this.data.array[e+1]=n,this.data.array[e+2]=i,this}setXYZW(e,t,n,i,s){if(e=e*this.data.stride+this.offset,this.normalized)t=this._normalize(t),n=this._normalize(n),i=this._normalize(i),s=this._normalize(s);return this.data.array[e+0]=t,this.data.array[e+1]=n,this.data.array[e+2]=i,this.data.array[e+3]=s,this}clone(e){if(e===void 0){Gr("InterleavedBufferAttribute.clone(): Cloning an interleaved buffer attribute will de-interleave buffer data.");let t=[];for(let n=0;n<this.count;n++){let i=n*this.data.stride+this.offset;for(let s=0;s<this.itemSize;s++)t.push(this.data.array[i+s])}return new Be(new this.array.constructor(t),this.itemSize,this.normalized)}else{if(e.interleavedBuffers===void 0)e.interleavedBuffers={};if(e.interleavedBuffers[this.data.uuid]===void 0)e.interleavedBuffers[this.data.uuid]=this.data.clone(e);return new Ci(e.interleavedBuffers[this.data.uuid],this.itemSize,this.offset,this.normalized)}}toJSON(e){if(e===void 0){Gr("InterleavedBufferAttribute.toJSON(): Serializing an interleaved buffer attribute will de-interleave buffer data.");let t=[];for(let n=0;n<this.count;n++){let i=n*this.data.stride+this.offset;for(let s=0;s<this.itemSize;s++)t.push(this.data.array[i+s])}return{itemSize:this.itemSize,type:this.array.constructor.name,array:t,normalized:this.normalized}}else{if(e.interleavedBuffers===void 0)e.interleavedBuffers={};if(e.interleavedBuffers[this.data.uuid]===void 0)e.interleavedBuffers[this.data.uuid]=this.data.toJSON(e);return{isInterleavedBufferAttribute:!0,itemSize:this.itemSize,data:this.data.uuid,offset:this.offset,normalized:this.normalized}}}_denormalize(e){let t=this._normalizationScale;return t!==void 0?Math.max(e/t,-1):Vc(e,this.data.array)}_normalize(e){let t=this._normalizationScale;return t!==void 0?Math.round(e*t):Gc(e,this.data.array)}}var Rl=new A,u_=new A,h_=new ze;class yn{constructor(e=new A(1,0,0),t=0){this.isPlane=!0,this.normal=e,this.constant=t}set(e,t){return this.normal.copy(e),this.constant=t,this}setComponents(e,t,n,i){return this.normal.set(e,t,n),this.constant=i,this}setFromNormalAndCoplanarPoint(e,t){return this.normal.copy(e),this.constant=-t.dot(this.normal),this}setFromCoplanarPoints(e,t,n){let i=Rl.subVectors(n,t).cross(u_.subVectors(e,t)).normalize();return this.setFromNormalAndCoplanarPoint(i,e),this}copy(e){return this.normal.copy(e.normal),this.constant=e.constant,this}normalize(){let e=1/this.normal.length();return this.normal.multiplyScalar(e),this.constant*=e,this}negate(){return this.constant*=-1,this.normal.negate(),this}distanceToPoint(e){return this.normal.dot(e)+this.constant}distanceToSphere(e){return this.distanceToPoint(e.center)-e.radius}projectPoint(e,t){return t.copy(e).addScaledVector(this.normal,-this.distanceToPoint(e))}intersectLine(e,t,n=!0){let i=e.delta(Rl),s=this.normal.dot(i);if(s===0){if(this.distanceToPoint(e.start)===0)return t.copy(e.start);return null}let r=-(e.start.dot(this.normal)+this.constant)/s;if(n===!0&&(r<0||r>1))return null;return t.copy(e.start).addScaledVector(i,r)}intersectsLine(e){let t=this.distanceToPoint(e.start),n=this.distanceToPoint(e.end);return t<0&&n>0||n<0&&t>0}intersectsBox(e){return e.intersectsPlane(this)}intersectsSphere(e){return e.intersectsPlane(this)}coplanarPoint(e){return e.copy(this.normal).multiplyScalar(-this.constant)}applyMatrix4(e,t){let n=t||h_.getNormalMatrix(e),i=this.coplanarPoint(Rl).applyMatrix4(e),s=this.normal.applyMatrix3(n).normalize();return this.constant=-i.dot(s),this}translate(e){return this.constant-=e.dot(this.normal),this}equals(e){return e.normal.equals(this.normal)&&e.constant===this.constant}clone(){return new this.constructor().copy(this)}toJSON(){return{normal:this.normal.toArray(),constant:this.constant}}fromJSON(e){return this.normal.fromArray(e.normal),this.constant=e.constant,this}}var d_=0;class _n extends ai{constructor(){super();this.isMaterial=!0,Object.defineProperty(this,"id",{value:d_++}),this.uuid=li(),this.name="",this.type="Material",this.blending=1,this.side=0,this.vertexColors=!1,this.opacity=1,this.transparent=!1,this.alphaHash=!1,this.blendSrc=204,this.blendDst=205,this.blendEquation=100,this.blendSrcAlpha=null,this.blendDstAlpha=null,this.blendEquationAlpha=null,this.blendColor=new Te(0,0,0),this.blendAlpha=0,this.depthFunc=3,this.depthTest=!0,this.depthWrite=!0,this.stencilWriteMask=255,this.stencilFunc=519,this.stencilRef=0,this.stencilFuncMask=255,this.stencilFail=7680,this.stencilZFail=7680,this.stencilZPass=7680,this.stencilWrite=!1,this.clippingPlanes=null,this.clipIntersection=!1,this.clipShadows=!1,this.shadowSide=null,this.colorWrite=!0,this.precision=null,this.polygonOffset=!1,this.polygonOffsetFactor=0,this.polygonOffsetUnits=0,this.dithering=!1,this.alphaToCoverage=!1,this.premultipliedAlpha=!1,this.forceSinglePass=!1,this.allowOverride=!0,this.visible=!0,this.toneMapped=!0,this.userData={},this.version=0,this._alphaTest=0}get alphaTest(){return this._alphaTest}set alphaTest(e){if(this._alphaTest>0!==e>0)this.version++;this._alphaTest=e}onBeforeRender(){}onBeforeCompile(){}customProgramCacheKey(){return this.onBeforeCompile.toString()}setValues(e){if(e===void 0)return;for(let t in e){let n=e[t];if(n===void 0){He(`Material: parameter '${t}' has value of undefined.`);continue}let i=this[t];if(i===void 0){He(`Material: '${t}' is not a property of THREE.${this.type}.`);continue}if(i&&i.isColor)i.set(n);else if(i&&i.isVector2&&(n&&n.isVector2)||i&&i.isEuler&&(n&&n.isEuler)||i&&i.isVector3&&(n&&n.isVector3))i.copy(n);else this[t]=n}}toJSON(e){let t=e===void 0||typeof e==="string";if(t)e={textures:{},images:{}};let n={metadata:{version:4.7,type:"Material",generator:"Material.toJSON"}};if(n.uuid=this.uuid,n.type=this.type,n.blending=this.blending,n.side=this.side,n.shadowSide=this.shadowSide,n.vertexColors=this.vertexColors,n.opacity=this.opacity,n.transparent=this.transparent,n.blendSrc=this.blendSrc,n.blendDst=this.blendDst,n.blendEquation=this.blendEquation,n.blendSrcAlpha=this.blendSrcAlpha,n.blendDstAlpha=this.blendDstAlpha,n.blendEquationAlpha=this.blendEquationAlpha,n.blendColor=this.blendColor.getHex(),n.blendAlpha=this.blendAlpha,n.depthFunc=this.depthFunc,n.depthTest=this.depthTest,n.depthWrite=this.depthWrite,n.colorWrite=this.colorWrite,n.clipIntersection=this.clipIntersection,n.clipShadows=this.clipShadows,n.stencilWriteMask=this.stencilWriteMask,n.stencilFunc=this.stencilFunc,n.stencilRef=this.stencilRef,n.stencilFuncMask=this.stencilFuncMask,n.stencilFail=this.stencilFail,n.stencilZFail=this.stencilZFail,n.stencilZPass=this.stencilZPass,n.stencilWrite=this.stencilWrite,n.polygonOffset=this.polygonOffset,n.polygonOffsetFactor=this.polygonOffsetFactor,n.polygonOffsetUnits=this.polygonOffsetUnits,n.dithering=this.dithering,n.alphaTest=this.alphaTest,n.alphaHash=this.alphaHash,n.alphaToCoverage=this.alphaToCoverage,n.premultipliedAlpha=this.premultipliedAlpha,n.forceSinglePass=this.forceSinglePass,n.allowOverride=this.allowOverride,n.visible=this.visible,n.toneMapped=this.toneMapped,n.name=this.name,this.color&&this.color.isColor)n.color=this.color.getHex();if(this.roughness!==void 0)n.roughness=this.roughness;if(this.metalness!==void 0)n.metalness=this.metalness;if(this.sheen!==void 0)n.sheen=this.sheen;if(this.sheenColor&&this.sheenColor.isColor)n.sheenColor=this.sheenColor.getHex();if(this.sheenRoughness!==void 0)n.sheenRoughness=this.sheenRoughness;if(this.emissive&&this.emissive.isColor)n.emissive=this.emissive.getHex();if(this.emissiveIntensity!==void 0)n.emissiveIntensity=this.emissiveIntensity;if(this.specular&&this.specular.isColor)n.specular=this.specular.getHex();if(this.specularIntensity!==void 0)n.specularIntensity=this.specularIntensity;if(this.specularColor&&this.specularColor.isColor)n.specularColor=this.specularColor.getHex();if(this.shininess!==void 0)n.shininess=this.shininess;if(this.clearcoat!==void 0)n.clearcoat=this.clearcoat;if(this.clearcoatRoughness!==void 0)n.clearcoatRoughness=this.clearcoatRoughness;if(this.diffuseRoughness!==void 0)n.diffuseRoughness=this.diffuseRoughness;if(this.diffuseRoughnessMap&&this.diffuseRoughnessMap.isTexture)n.diffuseRoughnessMap=this.diffuseRoughnessMap.toJSON(e).uuid;if(this.clearcoatMap&&this.clearcoatMap.isTexture)n.clearcoatMap=this.clearcoatMap.toJSON(e).uuid;if(this.clearcoatRoughnessMap&&this.clearcoatRoughnessMap.isTexture)n.clearcoatRoughnessMap=this.clearcoatRoughnessMap.toJSON(e).uuid;if(this.clearcoatNormalMap&&this.clearcoatNormalMap.isTexture)n.clearcoatNormalMap=this.clearcoatNormalMap.toJSON(e).uuid,n.clearcoatNormalScale=this.clearcoatNormalScale.toArray();if(this.sheenColorMap&&this.sheenColorMap.isTexture)n.sheenColorMap=this.sheenColorMap.toJSON(e).uuid;if(this.sheenRoughnessMap&&this.sheenRoughnessMap.isTexture)n.sheenRoughnessMap=this.sheenRoughnessMap.toJSON(e).uuid;if(this.dispersion!==void 0)n.dispersion=this.dispersion;if(this.retroreflectivity!==void 0)n.retroreflectivity=this.retroreflectivity;if(this.iridescence!==void 0)n.iridescence=this.iridescence;if(this.iridescenceIOR!==void 0)n.iridescenceIOR=this.iridescenceIOR;if(this.iridescenceThicknessMinimum!==void 0)n.iridescenceThicknessMinimum=this.iridescenceThicknessMinimum;if(this.iridescenceThicknessMaximum!==void 0)n.iridescenceThicknessMaximum=this.iridescenceThicknessMaximum;if(this.iridescenceMap&&this.iridescenceMap.isTexture)n.iridescenceMap=this.iridescenceMap.toJSON(e).uuid;if(this.iridescenceThicknessMap&&this.iridescenceThicknessMap.isTexture)n.iridescenceThicknessMap=this.iridescenceThicknessMap.toJSON(e).uuid;if(this.anisotropy!==void 0)n.anisotropy=this.anisotropy;if(this.anisotropyRotation!==void 0)n.anisotropyRotation=this.anisotropyRotation;if(this.anisotropyMap&&this.anisotropyMap.isTexture)n.anisotropyMap=this.anisotropyMap.toJSON(e).uuid;if(this.map&&this.map.isTexture)n.map=this.map.toJSON(e).uuid;if(this.matcap&&this.matcap.isTexture)n.matcap=this.matcap.toJSON(e).uuid;if(this.alphaMap&&this.alphaMap.isTexture)n.alphaMap=this.alphaMap.toJSON(e).uuid;if(this.lightMap&&this.lightMap.isTexture)n.lightMap=this.lightMap.toJSON(e).uuid,n.lightMapIntensity=this.lightMapIntensity;if(this.aoMap&&this.aoMap.isTexture)n.aoMap=this.aoMap.toJSON(e).uuid,n.aoMapIntensity=this.aoMapIntensity;if(this.bumpMap&&this.bumpMap.isTexture)n.bumpMap=this.bumpMap.toJSON(e).uuid,n.bumpScale=this.bumpScale;if(this.normalMap&&this.normalMap.isTexture)n.normalMap=this.normalMap.toJSON(e).uuid,n.normalMapType=this.normalMapType,n.normalScale=this.normalScale.toArray();if(this.displacementMap&&this.displacementMap.isTexture)n.displacementMap=this.displacementMap.toJSON(e).uuid,n.displacementScale=this.displacementScale,n.displacementBias=this.displacementBias;if(this.roughnessMap&&this.roughnessMap.isTexture)n.roughnessMap=this.roughnessMap.toJSON(e).uuid;if(this.metalnessMap&&this.metalnessMap.isTexture)n.metalnessMap=this.metalnessMap.toJSON(e).uuid;if(this.emissiveMap&&this.emissiveMap.isTexture)n.emissiveMap=this.emissiveMap.toJSON(e).uuid;if(this.specularMap&&this.specularMap.isTexture)n.specularMap=this.specularMap.toJSON(e).uuid;if(this.specularIntensityMap&&this.specularIntensityMap.isTexture)n.specularIntensityMap=this.specularIntensityMap.toJSON(e).uuid;if(this.specularColorMap&&this.specularColorMap.isTexture)n.specularColorMap=this.specularColorMap.toJSON(e).uuid;if(this.envMap&&this.envMap.isTexture){if(n.envMap=this.envMap.toJSON(e).uuid,this.combine!==void 0)n.combine=this.combine}if(this.envMapRotation!==void 0)n.envMapRotation=this.envMapRotation.toArray();if(this.envMapIntensity!==void 0)n.envMapIntensity=this.envMapIntensity;if(this.reflectivity!==void 0)n.reflectivity=this.reflectivity;if(this.refractionRatio!==void 0)n.refractionRatio=this.refractionRatio;if(this.gradientMap&&this.gradientMap.isTexture)n.gradientMap=this.gradientMap.toJSON(e).uuid;if(this.transmission!==void 0)n.transmission=this.transmission;if(this.transmissionMap&&this.transmissionMap.isTexture)n.transmissionMap=this.transmissionMap.toJSON(e).uuid;if(this.thickness!==void 0)n.thickness=this.thickness;if(this.thicknessMap&&this.thicknessMap.isTexture)n.thicknessMap=this.thicknessMap.toJSON(e).uuid;if(this.attenuationDistance!==void 0)n.attenuationDistance=this.attenuationDistance;if(this.attenuationColor!==void 0)n.attenuationColor=this.attenuationColor.getHex();if(this.size!==void 0)n.size=this.size;if(this.sizeAttenuation!==void 0)n.sizeAttenuation=this.sizeAttenuation;if(Array.isArray(this.clippingPlanes)&&this.clippingPlanes.length>0)n.clippingPlanes=this.clippingPlanes.map((s)=>s.toJSON());if(this.rotation!==void 0)n.rotation=this.rotation;if(this.depthPacking!==void 0)n.depthPacking=this.depthPacking;if(this.linewidth!==void 0)n.linewidth=this.linewidth;if(this.linecap!==void 0)n.linecap=this.linecap;if(this.linejoin!==void 0)n.linejoin=this.linejoin;if(this.dashSize!==void 0)n.dashSize=this.dashSize;if(this.gapSize!==void 0)n.gapSize=this.gapSize;if(this.scale!==void 0)n.scale=this.scale;if(this.wireframe!==void 0)n.wireframe=this.wireframe;if(this.wireframeLinewidth!==void 0)n.wireframeLinewidth=this.wireframeLinewidth;if(this.wireframeLinecap!==void 0)n.wireframeLinecap=this.wireframeLinecap;if(this.wireframeLinejoin!==void 0)n.wireframeLinejoin=this.wireframeLinejoin;if(this.flatShading!==void 0)n.flatShading=this.flatShading;if(this.fog!==void 0)n.fog=this.fog;if(Object.keys(this.userData).length>0)n.userData=this.userData;function i(s){let r=[];for(let o in s){let a=s[o];delete a.metadata,r.push(a)}return r}if(t){let s=i(e.textures),r=i(e.images);if(s.length>0)n.textures=s;if(r.length>0)n.images=r}return n}fromJSON(e,t){if(e.uuid!==void 0)this.uuid=e.uuid;if(e.name!==void 0)this.name=e.name;if(e.color!==void 0&&this.color!==void 0)this.color.setHex(e.color);if(e.roughness!==void 0)this.roughness=e.roughness;if(e.metalness!==void 0)this.metalness=e.metalness;if(e.sheen!==void 0)this.sheen=e.sheen;if(e.sheenColor!==void 0)this.sheenColor=new Te().setHex(e.sheenColor);if(e.sheenRoughness!==void 0)this.sheenRoughness=e.sheenRoughness;if(e.emissive!==void 0&&this.emissive!==void 0)this.emissive.setHex(e.emissive);if(e.specular!==void 0&&this.specular!==void 0)this.specular.setHex(e.specular);if(e.specularIntensity!==void 0)this.specularIntensity=e.specularIntensity;if(e.specularColor!==void 0&&this.specularColor!==void 0)this.specularColor.setHex(e.specularColor);if(e.shininess!==void 0)this.shininess=e.shininess;if(e.clearcoat!==void 0)this.clearcoat=e.clearcoat;if(e.clearcoatRoughness!==void 0)this.clearcoatRoughness=e.clearcoatRoughness;if(e.diffuseRoughness!==void 0)this.diffuseRoughness=e.diffuseRoughness;if(e.dispersion!==void 0)this.dispersion=e.dispersion;if(e.retroreflectivity!==void 0)this.retroreflectivity=e.retroreflectivity;if(e.iridescence!==void 0)this.iridescence=e.iridescence;if(e.iridescenceIOR!==void 0)this.iridescenceIOR=e.iridescenceIOR;if(e.iridescenceThicknessMinimum!==void 0)this.iridescenceThicknessMinimum=e.iridescenceThicknessMinimum;if(e.iridescenceThicknessMaximum!==void 0)this.iridescenceThicknessMaximum=e.iridescenceThicknessMaximum;if(e.iridescenceThicknessRange!==void 0)this.iridescenceThicknessMinimum=e.iridescenceThicknessRange[0],this.iridescenceThicknessMaximum=e.iridescenceThicknessRange[1];if(e.transmission!==void 0)this.transmission=e.transmission;if(e.thickness!==void 0)this.thickness=e.thickness;if(e.attenuationDistance!==void 0)this.attenuationDistance=e.attenuationDistance;if(e.attenuationColor!==void 0&&this.attenuationColor!==void 0)this.attenuationColor.setHex(e.attenuationColor);if(e.anisotropy!==void 0)this.anisotropy=e.anisotropy;if(e.anisotropyRotation!==void 0)this.anisotropyRotation=e.anisotropyRotation;if(e.fog!==void 0)this.fog=e.fog;if(e.flatShading!==void 0)this.flatShading=e.flatShading;if(e.blending!==void 0)this.blending=e.blending;if(e.combine!==void 0)this.combine=e.combine;if(e.side!==void 0)this.side=e.side;if(e.shadowSide!==void 0)this.shadowSide=e.shadowSide;if(e.opacity!==void 0)this.opacity=e.opacity;if(e.transparent!==void 0)this.transparent=e.transparent;if(e.alphaTest!==void 0)this.alphaTest=e.alphaTest;if(e.alphaHash!==void 0)this.alphaHash=e.alphaHash;if(e.depthFunc!==void 0)this.depthFunc=e.depthFunc;if(e.depthTest!==void 0)this.depthTest=e.depthTest;if(e.depthWrite!==void 0)this.depthWrite=e.depthWrite;if(e.colorWrite!==void 0)this.colorWrite=e.colorWrite;if(e.clippingPlanes!==void 0)this.clippingPlanes=e.clippingPlanes.map((n)=>new yn().fromJSON(n));if(e.clipIntersection!==void 0)this.clipIntersection=e.clipIntersection;if(e.clipShadows!==void 0)this.clipShadows=e.clipShadows;if(e.depthPacking!==void 0)this.depthPacking=e.depthPacking;if(e.blendSrc!==void 0)this.blendSrc=e.blendSrc;if(e.blendDst!==void 0)this.blendDst=e.blendDst;if(e.blendEquation!==void 0)this.blendEquation=e.blendEquation;if(e.blendSrcAlpha!==void 0)this.blendSrcAlpha=e.blendSrcAlpha;if(e.blendDstAlpha!==void 0)this.blendDstAlpha=e.blendDstAlpha;if(e.blendEquationAlpha!==void 0)this.blendEquationAlpha=e.blendEquationAlpha;if(e.blendColor!==void 0&&this.blendColor!==void 0)this.blendColor.setHex(e.blendColor);if(e.blendAlpha!==void 0)this.blendAlpha=e.blendAlpha;if(e.stencilWriteMask!==void 0)this.stencilWriteMask=e.stencilWriteMask;if(e.stencilFunc!==void 0)this.stencilFunc=e.stencilFunc;if(e.stencilRef!==void 0)this.stencilRef=e.stencilRef;if(e.stencilFuncMask!==void 0)this.stencilFuncMask=e.stencilFuncMask;if(e.stencilFail!==void 0)this.stencilFail=e.stencilFail;if(e.stencilZFail!==void 0)this.stencilZFail=e.stencilZFail;if(e.stencilZPass!==void 0)this.stencilZPass=e.stencilZPass;if(e.stencilWrite!==void 0)this.stencilWrite=e.stencilWrite;if(e.wireframe!==void 0)this.wireframe=e.wireframe;if(e.wireframeLinewidth!==void 0)this.wireframeLinewidth=e.wireframeLinewidth;if(e.wireframeLinecap!==void 0)this.wireframeLinecap=e.wireframeLinecap;if(e.wireframeLinejoin!==void 0)this.wireframeLinejoin=e.wireframeLinejoin;if(e.rotation!==void 0)this.rotation=e.rotation;if(e.linewidth!==void 0)this.linewidth=e.linewidth;if(e.linecap!==void 0)this.linecap=e.linecap;if(e.linejoin!==void 0)this.linejoin=e.linejoin;if(e.dashSize!==void 0)this.dashSize=e.dashSize;if(e.gapSize!==void 0)this.gapSize=e.gapSize;if(e.scale!==void 0)this.scale=e.scale;if(e.polygonOffset!==void 0)this.polygonOffset=e.polygonOffset;if(e.polygonOffsetFactor!==void 0)this.polygonOffsetFactor=e.polygonOffsetFactor;if(e.polygonOffsetUnits!==void 0)this.polygonOffsetUnits=e.polygonOffsetUnits;if(e.dithering!==void 0)this.dithering=e.dithering;if(e.alphaToCoverage!==void 0)this.alphaToCoverage=e.alphaToCoverage;if(e.premultipliedAlpha!==void 0)this.premultipliedAlpha=e.premultipliedAlpha;if(e.forceSinglePass!==void 0)this.forceSinglePass=e.forceSinglePass;if(e.allowOverride!==void 0)this.allowOverride=e.allowOverride;if(e.visible!==void 0)this.visible=e.visible;if(e.toneMapped!==void 0)this.toneMapped=e.toneMapped;if(e.userData!==void 0)this.userData=e.userData;if(e.vertexColors!==void 0)if(typeof e.vertexColors==="number")this.vertexColors=e.vertexColors>0;else this.vertexColors=e.vertexColors;if(e.size!==void 0)this.size=e.size;if(e.sizeAttenuation!==void 0)this.sizeAttenuation=e.sizeAttenuation;if(e.map!==void 0)this.map=t[e.map]||null;if(e.matcap!==void 0)this.matcap=t[e.matcap]||null;if(e.alphaMap!==void 0)this.alphaMap=t[e.alphaMap]||null;if(e.bumpMap!==void 0)this.bumpMap=t[e.bumpMap]||null;if(e.bumpScale!==void 0)this.bumpScale=e.bumpScale;if(e.normalMap!==void 0)this.normalMap=t[e.normalMap]||null;if(e.normalMapType!==void 0)this.normalMapType=e.normalMapType;if(e.normalScale!==void 0){let n=e.normalScale;if(Array.isArray(n)===!1)n=[n,n];this.normalScale=new Fe().fromArray(n)}if(e.displacementMap!==void 0)this.displacementMap=t[e.displacementMap]||null;if(e.displacementScale!==void 0)this.displacementScale=e.displacementScale;if(e.displacementBias!==void 0)this.displacementBias=e.displacementBias;if(e.roughnessMap!==void 0)this.roughnessMap=t[e.roughnessMap]||null;if(e.metalnessMap!==void 0)this.metalnessMap=t[e.metalnessMap]||null;if(e.emissiveMap!==void 0)this.emissiveMap=t[e.emissiveMap]||null;if(e.emissiveIntensity!==void 0)this.emissiveIntensity=e.emissiveIntensity;if(e.specularMap!==void 0)this.specularMap=t[e.specularMap]||null;if(e.specularIntensityMap!==void 0)this.specularIntensityMap=t[e.specularIntensityMap]||null;if(e.specularColorMap!==void 0)this.specularColorMap=t[e.specularColorMap]||null;if(e.envMap!==void 0)this.envMap=t[e.envMap]||null;if(e.envMapRotation!==void 0)this.envMapRotation.fromArray(e.envMapRotation);if(e.envMapIntensity!==void 0)this.envMapIntensity=e.envMapIntensity;if(e.reflectivity!==void 0)this.reflectivity=e.reflectivity;if(e.refractionRatio!==void 0)this.refractionRatio=e.refractionRatio;if(e.lightMap!==void 0)this.lightMap=t[e.lightMap]||null;if(e.lightMapIntensity!==void 0)this.lightMapIntensity=e.lightMapIntensity;if(e.aoMap!==void 0)this.aoMap=t[e.aoMap]||null;if(e.aoMapIntensity!==void 0)this.aoMapIntensity=e.aoMapIntensity;if(e.gradientMap!==void 0)this.gradientMap=t[e.gradientMap]||null;if(e.clearcoatMap!==void 0)this.clearcoatMap=t[e.clearcoatMap]||null;if(e.clearcoatRoughnessMap!==void 0)this.clearcoatRoughnessMap=t[e.clearcoatRoughnessMap]||null;if(e.clearcoatNormalMap!==void 0)this.clearcoatNormalMap=t[e.clearcoatNormalMap]||null;if(e.clearcoatNormalScale!==void 0)this.clearcoatNormalScale=new Fe().fromArray(e.clearcoatNormalScale);if(e.diffuseRoughnessMap!==void 0)this.diffuseRoughnessMap=t[e.diffuseRoughnessMap]||null;if(e.iridescenceMap!==void 0)this.iridescenceMap=t[e.iridescenceMap]||null;if(e.iridescenceThicknessMap!==void 0)this.iridescenceThicknessMap=t[e.iridescenceThicknessMap]||null;if(e.transmissionMap!==void 0)this.transmissionMap=t[e.transmissionMap]||null;if(e.thicknessMap!==void 0)this.thicknessMap=t[e.thicknessMap]||null;if(e.anisotropyMap!==void 0)this.anisotropyMap=t[e.anisotropyMap]||null;if(e.sheenColorMap!==void 0)this.sheenColorMap=t[e.sheenColorMap]||null;if(e.sheenRoughnessMap!==void 0)this.sheenRoughnessMap=t[e.sheenRoughnessMap]||null;return this}clone(){return new this.constructor().copy(this)}copy(e){this.name=e.name,this.blending=e.blending,this.side=e.side,this.vertexColors=e.vertexColors,this.opacity=e.opacity,this.transparent=e.transparent,this.blendSrc=e.blendSrc,this.blendDst=e.blendDst,this.blendEquation=e.blendEquation,this.blendSrcAlpha=e.blendSrcAlpha,this.blendDstAlpha=e.blendDstAlpha,this.blendEquationAlpha=e.blendEquationAlpha,this.blendColor.copy(e.blendColor),this.blendAlpha=e.blendAlpha,this.depthFunc=e.depthFunc,this.depthTest=e.depthTest,this.depthWrite=e.depthWrite,this.stencilWriteMask=e.stencilWriteMask,this.stencilFunc=e.stencilFunc,this.stencilRef=e.stencilRef,this.stencilFuncMask=e.stencilFuncMask,this.stencilFail=e.stencilFail,this.stencilZFail=e.stencilZFail,this.stencilZPass=e.stencilZPass,this.stencilWrite=e.stencilWrite;let t=e.clippingPlanes,n=null;if(t!==null){let i=t.length;n=Array(i);for(let s=0;s!==i;++s)n[s]=t[s].clone()}return this.clippingPlanes=n,this.clipIntersection=e.clipIntersection,this.clipShadows=e.clipShadows,this.shadowSide=e.shadowSide,this.colorWrite=e.colorWrite,this.precision=e.precision,this.polygonOffset=e.polygonOffset,this.polygonOffsetFactor=e.polygonOffsetFactor,this.polygonOffsetUnits=e.polygonOffsetUnits,this.dithering=e.dithering,this.alphaTest=e.alphaTest,this.alphaHash=e.alphaHash,this.alphaToCoverage=e.alphaToCoverage,this.premultipliedAlpha=e.premultipliedAlpha,this.forceSinglePass=e.forceSinglePass,this.allowOverride=e.allowOverride,this.visible=e.visible,this.toneMapped=e.toneMapped,this.userData=JSON.parse(JSON.stringify(e.userData)),this}dispose(){this.dispatchEvent({type:"dispose"})}set needsUpdate(e){if(e===!0)this.version++}}var Ei=new A,Cl=new A,Oo=new A,Fo=new A;class Pi{constructor(e=new A,t=new A(0,0,-1)){this.origin=e,this.direction=t}set(e,t){return this.origin.copy(e),this.direction.copy(t),this}copy(e){return this.origin.copy(e.origin),this.direction.copy(e.direction),this}at(e,t){return t.copy(this.origin).addScaledVector(this.direction,e)}lookAt(e){return this.direction.copy(e).sub(this.origin).normalize(),this}recast(e){return this.origin.copy(this.at(e,Ei)),this}closestPointToPoint(e,t){t.subVectors(e,this.origin);let n=t.dot(this.direction);if(n<0)return t.copy(this.origin);return t.copy(this.origin).addScaledVector(this.direction,n)}distanceToPoint(e){return Math.sqrt(this.distanceSqToPoint(e))}distanceSqToPoint(e){let t=Ei.subVectors(e,this.origin).dot(this.direction);if(t<0)return this.origin.distanceToSquared(e);return Ei.copy(this.origin).addScaledVector(this.direction,t),Ei.distanceToSquared(e)}distanceSqToSegment(e,t,n,i){Cl.copy(e).add(t).multiplyScalar(0.5),Oo.copy(t).sub(e).normalize(),Fo.copy(this.origin).sub(Cl);let s=e.distanceTo(t)*0.5,r=-this.direction.dot(Oo),o=Fo.dot(this.direction),a=-Fo.dot(Oo),l=Fo.lengthSq(),c=Math.abs(1-r*r),u,h,d,f;if(c>0)if(u=r*a-o,h=r*o-a,f=s*c,u>=0)if(h>=-f)if(h<=f){let p=1/c;u*=p,h*=p,d=u*(u+r*h+2*o)+h*(r*u+h+2*a)+l}else h=s,u=Math.max(0,-(r*h+o)),d=-u*u+h*(h+2*a)+l;else h=-s,u=Math.max(0,-(r*h+o)),d=-u*u+h*(h+2*a)+l;else if(h<=-f)u=Math.max(0,-(-r*s+o)),h=u>0?-s:Math.min(Math.max(-s,-a),s),d=-u*u+h*(h+2*a)+l;else if(h<=f)u=0,h=Math.min(Math.max(-s,-a),s),d=h*(h+2*a)+l;else u=Math.max(0,-(r*s+o)),h=u>0?s:Math.min(Math.max(-s,-a),s),d=-u*u+h*(h+2*a)+l;else h=r>0?-s:s,u=Math.max(0,-(r*h+o)),d=-u*u+h*(h+2*a)+l;if(n)n.copy(this.origin).addScaledVector(this.direction,u);if(i)i.copy(Cl).addScaledVector(Oo,h);return d}intersectSphere(e,t){if(e.radius<0)return null;Ei.subVectors(e.center,this.origin);let n=Ei.dot(this.direction),i=Ei.dot(Ei)-n*n,s=e.radius*e.radius;if(i>s)return null;let r=Math.sqrt(s-i),o=n-r,a=n+r;if(a<0)return null;if(o<0)return this.at(a,t);return this.at(o,t)}intersectsSphere(e){if(e.radius<0)return!1;return this.distanceSqToPoint(e.center)<=e.radius*e.radius}distanceToPlane(e){let t=e.normal.dot(this.direction);if(t===0){if(e.distanceToPoint(this.origin)===0)return 0;return null}let n=-(this.origin.dot(e.normal)+e.constant)/t;return n>=0?n:null}intersectPlane(e,t){let n=this.distanceToPlane(e);if(n===null)return null;return this.at(n,t)}intersectsPlane(e){let t=e.distanceToPoint(this.origin);if(t===0)return!0;if(e.normal.dot(this.direction)*t<0)return!0;return!1}intersectBox(e,t){let n,i,s,r,o,a,l=1/this.direction.x,c=1/this.direction.y,u=1/this.direction.z,h=this.origin;if(l>=0)n=(e.min.x-h.x)*l,i=(e.max.x-h.x)*l;else n=(e.max.x-h.x)*l,i=(e.min.x-h.x)*l;if(c>=0)s=(e.min.y-h.y)*c,r=(e.max.y-h.y)*c;else s=(e.max.y-h.y)*c,r=(e.min.y-h.y)*c;if(n>r||s>i)return null;if(s>n||isNaN(n))n=s;if(r<i||isNaN(i))i=r;if(u>=0)o=(e.min.z-h.z)*u,a=(e.max.z-h.z)*u;else o=(e.max.z-h.z)*u,a=(e.min.z-h.z)*u;if(n>a||o>i)return null;if(o>n||n!==n)n=o;if(a<i||i!==i)i=a;if(i<0)return null;return this.at(n>=0?n:i,t)}intersectsBox(e){return this.intersectBox(e,Ei)!==null}intersectTriangle(e,t,n,i,s){let r=this.origin,o=this.direction,{x:a,y:l,z:c}=o,u=e.x-r.x,h=e.y-r.y,d=e.z-r.z,f=t.x-r.x,p=t.y-r.y,g=t.z-r.z,m=n.x-r.x,_=n.y-r.y,E=n.z-r.z,b=Math.abs(a),M=Math.abs(l),T=Math.abs(c),S,x,y,C,N,P,O,Z,I,J,z,B;if(b>=M&&b>=T)if(y=a,P=u,I=f,B=m,a>=0)S=l,x=c,C=h,N=d,O=p,Z=g,J=_,z=E;else S=c,x=l,C=d,N=h,O=g,Z=p,J=E,z=_;else if(M>=T)if(y=l,P=h,I=p,B=_,l>=0)S=c,x=a,C=d,N=u,O=g,Z=f,J=E,z=m;else S=a,x=c,C=u,N=d,O=f,Z=g,J=m,z=E;else if(y=c,P=d,I=g,B=E,c>=0)S=a,x=l,C=u,N=h,O=f,Z=p,J=m,z=_;else S=l,x=a,C=h,N=u,O=p,Z=f,J=_,z=m;if(y===0)return null;let ae=S/y,X=x/y,G=1/y,se=C-ae*P,Me=N-X*P,ee=O-ae*I,te=Z-X*I,Ee=J-ae*B,Pe=z-X*B,Ue=Ee*te-Pe*ee,we=se*Pe-Me*Ee,ut=ee*Me-te*se;if(i){if(Ue<0||we<0||ut<0)return null}else if((Ue<0||we<0||ut<0)&&(Ue>0||we>0||ut>0))return null;let je=Ue+we+ut;if(je===0)return null;let We=G*(Ue*P+we*I+ut*B);if(je>0?We<0:We>0)return null;return this.at(We/je,s)}applyMatrix4(e){return this.origin.applyMatrix4(e),this.direction.transformDirection(e),this}equals(e){return e.origin.equals(this.origin)&&e.direction.equals(this.direction)}clone(){return new this.constructor().copy(this)}}class $t extends _n{constructor(e){super();this.isMeshBasicMaterial=!0,this.type="MeshBasicMaterial",this.color=new Te(16777215),this.map=null,this.lightMap=null,this.lightMapIntensity=1,this.aoMap=null,this.aoMapIntensity=1,this.specularMap=null,this.alphaMap=null,this.envMap=null,this.envMapRotation=new hn,this.combine=0,this.reflectivity=1,this.refractionRatio=0.98,this.wireframe=!1,this.wireframeLinewidth=1,this.wireframeLinecap="round",this.wireframeLinejoin="round",this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.color.copy(e.color),this.map=e.map,this.lightMap=e.lightMap,this.lightMapIntensity=e.lightMapIntensity,this.aoMap=e.aoMap,this.aoMapIntensity=e.aoMapIntensity,this.specularMap=e.specularMap,this.alphaMap=e.alphaMap,this.envMap=e.envMap,this.envMapRotation.copy(e.envMapRotation),this.combine=e.combine,this.reflectivity=e.reflectivity,this.refractionRatio=e.refractionRatio,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.wireframeLinecap=e.wireframeLinecap,this.wireframeLinejoin=e.wireframeLinejoin,this.fog=e.fog,this}}var Dh=new Ce,xs=new Pi,Bo=new In,Oh=new A,Ho=new A,ko=new A,zo=new A,Pl=new A,Vo=new A,Fh=new A,Go=new A;class Rt extends ot{constructor(e=new $e,t=new $t){super();this.isMesh=!0,this.type="Mesh",this.geometry=e,this.material=t,this.morphTargetDictionary=void 0,this.morphTargetInfluences=void 0,this.count=1,this.updateMorphTargets()}copy(e,t){if(super.copy(e,t),e.morphTargetInfluences!==void 0)this.morphTargetInfluences=e.morphTargetInfluences.slice();else this.morphTargetInfluences=void 0;if(e.morphTargetDictionary!==void 0)this.morphTargetDictionary=Object.assign({},e.morphTargetDictionary);else this.morphTargetDictionary=void 0;return this.material=Array.isArray(e.material)?e.material.slice():e.material,this.geometry=e.geometry,this}updateMorphTargets(){let t=this.geometry.morphAttributes,n=Object.keys(t);if(n.length>0){let i=t[n[0]];if(i!==void 0){this.morphTargetInfluences=[],this.morphTargetDictionary={};for(let s=0,r=i.length;s<r;s++){let o=i[s].name||String(s);this.morphTargetInfluences.push(0),this.morphTargetDictionary[o]=s}}}}getVertexPosition(e,t){let n=this.geometry,i=n.attributes.position,s=n.morphAttributes.position,r=n.morphTargetsRelative;t.fromBufferAttribute(i,e);let o=this.morphTargetInfluences;if(s&&o){Vo.set(0,0,0);for(let a=0,l=s.length;a<l;a++){let c=o[a],u=s[a];if(c===0)continue;if(Pl.fromBufferAttribute(u,e),r)Vo.addScaledVector(Pl,c);else Vo.addScaledVector(Pl.sub(t),c)}t.add(Vo)}return t}intersectsFrustum(e){return e.intersectsObject(this)}raycast(e,t){let n=this.geometry,i=this.material,s=this.matrixWorld;if(i===void 0)return;if(n.boundingSphere===null)n.computeBoundingSphere();if(Bo.copy(n.boundingSphere),Bo.applyMatrix4(s),xs.copy(e.ray).recast(e.near),Bo.containsPoint(xs.origin)===!1){if(xs.intersectSphere(Bo,Oh)===null)return;if(xs.origin.distanceToSquared(Oh)>(e.far-e.near)**2)return}if(Dh.copy(s).invert(),xs.copy(e.ray).applyMatrix4(Dh),n.boundingBox!==null){if(xs.intersectsBox(n.boundingBox)===!1)return}this._computeIntersections(e,t,xs)}_computeIntersections(e,t,n){let i,s=this.geometry,r=this.material,o=s.index,a=s.attributes.position,l=s.attributes.uv,c=s.attributes.uv1,u=s.attributes.normal,{groups:h,drawRange:d}=s;if(o!==null)if(Array.isArray(r))for(let f=0,p=h.length;f<p;f++){let g=h[f],m=r[g.materialIndex],_=Math.max(g.start,d.start),E=Math.min(o.count,Math.min(g.start+g.count,d.start+d.count));for(let b=_,M=E;b<M;b+=3){let T=o.getX(b),S=o.getX(b+1),x=o.getX(b+2);if(i=Wo(this,m,e,n,l,c,u,T,S,x),i)i.faceIndex=Math.floor(b/3),i.face.materialIndex=g.materialIndex,t.push(i)}}else{let f=Math.max(0,d.start),p=Math.min(o.count,d.start+d.count);for(let g=f,m=p;g<m;g+=3){let _=o.getX(g),E=o.getX(g+1),b=o.getX(g+2);if(i=Wo(this,r,e,n,l,c,u,_,E,b),i)i.faceIndex=Math.floor(g/3),t.push(i)}}else if(a!==void 0)if(Array.isArray(r))for(let f=0,p=h.length;f<p;f++){let g=h[f],m=r[g.materialIndex],_=Math.max(g.start,d.start),E=Math.min(a.count,Math.min(g.start+g.count,d.start+d.count));for(let b=_,M=E;b<M;b+=3){let T=b,S=b+1,x=b+2;if(i=Wo(this,m,e,n,l,c,u,T,S,x),i)i.faceIndex=Math.floor(b/3),i.face.materialIndex=g.materialIndex,t.push(i)}}else{let f=Math.max(0,d.start),p=Math.min(a.count,d.start+d.count);for(let g=f,m=p;g<m;g+=3){let _=g,E=g+1,b=g+2;if(i=Wo(this,r,e,n,l,c,u,_,E,b),i)i.faceIndex=Math.floor(g/3),t.push(i)}}}}function f_(e,t,n,i,s,r,o,a){let l;if(t.side===1)l=i.intersectTriangle(o,r,s,!0,a);else l=i.intersectTriangle(s,r,o,t.side===0,a);if(l===null)return null;Go.copy(a),Go.applyMatrix4(e.matrixWorld);let c=n.ray.origin.distanceTo(Go);if(c<n.near||c>n.far)return null;return{distance:c,point:Go.clone(),object:e}}function Wo(e,t,n,i,s,r,o,a,l,c){e.getVertexPosition(a,Ho),e.getVertexPosition(l,ko),e.getVertexPosition(c,zo);let u=f_(e,t,n,i,Ho,ko,zo,Fh);if(u){let h=new A;if(Bn.getBarycoord(Fh,Ho,ko,zo,h),s)u.uv=Bn.getInterpolatedAttribute(s,a,l,c,h,new Fe);if(r)u.uv1=Bn.getInterpolatedAttribute(r,a,l,c,h,new Fe);if(o){if(u.normal=Bn.getInterpolatedAttribute(o,a,l,c,h,new A),u.normal.dot(i.direction)>0)u.normal.multiplyScalar(-1)}let d={a,b:l,c,normal:new A,materialIndex:0};Bn.getNormal(Ho,ko,zo,d.normal),u.face=d,u.barycoord=h}return u}var Or=new It,Bh=new It,Hh=new It,p_=new It,kh=new Ce,Xo=new A,Il=new In,zh=new Ce,Ll=new Pi;class _r extends Rt{constructor(e,t){super(e,t);this.isSkinnedMesh=!0,this.type="SkinnedMesh",this.bindMode="attached",this.bindMatrix=new Ce,this.bindMatrixInverse=new Ce,this.boundingBox=null,this.boundingSphere=null}computeBoundingBox(){let e=this.geometry;if(this.boundingBox===null)this.boundingBox=new vn;this.boundingBox.makeEmpty();let t=e.getAttribute("position");for(let n=0;n<t.count;n++)this.getVertexPosition(n,Xo),this.boundingBox.expandByPoint(Xo)}computeBoundingSphere(){let e=this.geometry;if(this.boundingSphere===null)this.boundingSphere=new In;this.boundingSphere.makeEmpty();let t=e.getAttribute("position");for(let n=0;n<t.count;n++)this.getVertexPosition(n,Xo),this.boundingSphere.expandByPoint(Xo)}copy(e,t){return super.copy(e,t),this.bindMode=e.bindMode,this.bindMatrix.copy(e.bindMatrix),this.bindMatrixInverse.copy(e.bindMatrixInverse),this.skeleton=e.skeleton,this.boundingBox=e.boundingBox!==null?e.boundingBox.clone():null,this.boundingSphere=e.boundingSphere!==null?e.boundingSphere.clone():null,this}raycast(e,t){let n=this.material,i=this.matrixWorld;if(n===void 0)return;if(this.boundingSphere===null)this.computeBoundingSphere();if(Il.copy(this.boundingSphere),Il.applyMatrix4(i),e.ray.intersectsSphere(Il)===!1)return;if(zh.copy(i).invert(),Ll.copy(e.ray).applyMatrix4(zh),this.boundingBox!==null){if(Ll.intersectsBox(this.boundingBox)===!1)return}this._computeIntersections(e,t,Ll)}getVertexPosition(e,t){return super.getVertexPosition(e,t),this.applyBoneTransform(e,t),t}bind(e,t){if(this.skeleton=e,t===void 0)this.updateMatrixWorld(!0),this.skeleton.calculateInverses(),t=this.matrixWorld;this.bindMatrix.copy(t),this.bindMatrixInverse.copy(t).invert()}pose(){this.skeleton.pose()}normalizeSkinWeights(){let e=new It,t=this.geometry.attributes.skinWeight;for(let n=0,i=t.count;n<i;n++){e.fromBufferAttribute(t,n);let s=1/e.manhattanLength();if(s!==1/0)e.multiplyScalar(s);else e.set(1,0,0,0);t.setXYZW(n,e.x,e.y,e.z,e.w)}}updateMatrixWorld(e){if(super.updateMatrixWorld(e),this.bindMode==="attached")this.bindMatrixInverse.copy(this.matrixWorld).invert();else if(this.bindMode==="detached")this.bindMatrixInverse.copy(this.bindMatrix).invert();else He("SkinnedMesh: Unrecognized bindMode: "+this.bindMode)}applyBoneTransform(e,t){let n=this.skeleton,i=this.geometry;if(Bh.fromBufferAttribute(i.attributes.skinIndex,e),Hh.fromBufferAttribute(i.attributes.skinWeight,e),t.isVector4)Or.copy(t),t.set(0,0,0,0);else Or.set(t.x,t.y,t.z,1),t.set(0,0,0);Or.applyMatrix4(this.bindMatrix);for(let s=0;s<4;s++){let r=Hh.getComponent(s);if(r!==0){let o=Bh.getComponent(s);kh.multiplyMatrices(n.bones[o].matrixWorld,n.boneInverses[o]),t.addScaledVector(p_.copy(Or).applyMatrix4(kh),r)}}if(t.isVector4)t.w=Or.w;return t.applyMatrix4(this.bindMatrixInverse)}}class eo extends ot{constructor(){super();this.isBone=!0,this.type="Bone"}}class to extends Xt{constructor(e=null,t=1,n=1,i,s,r,o,a,l=1003,c=1003,u,h){super(null,r,o,a,l,c,i,s,u,h);this.isDataTexture=!0,this.image={data:e,width:t,height:n},this.generateMipmaps=!1,this.flipY=!1,this.unpackAlignment=1}}var Vh=new Ce,m_=new Ce;class Jn{constructor(e=[],t=[]){this.uuid=li(),this.bones=e.slice(0),this.boneInverses=t,this.boneMatrices=null,this.previousBoneMatrices=null,this.boneTexture=null,this.previousBoneTexture=null,this.init()}init(){let e=this.bones,t=this.boneInverses;if(this.boneMatrices=new Float32Array(e.length*16),t.length===0)this.calculateInverses();else if(e.length!==t.length){He("Skeleton: Number of inverse bone matrices does not match amount of bones."),this.boneInverses=[];for(let n=0,i=this.bones.length;n<i;n++)this.boneInverses.push(new Ce)}}calculateInverses(){this.boneInverses.length=0;for(let e=0,t=this.bones.length;e<t;e++){let n=new Ce;if(this.bones[e])n.copy(this.bones[e].matrixWorld).invert();this.boneInverses.push(n)}}pose(){for(let e=0,t=this.bones.length;e<t;e++){let n=this.bones[e];if(n)n.matrixWorld.copy(this.boneInverses[e]).invert()}for(let e=0,t=this.bones.length;e<t;e++){let n=this.bones[e];if(n){if(n.parent&&n.parent.isBone)n.matrix.copy(n.parent.matrixWorld).invert(),n.matrix.multiply(n.matrixWorld);else n.matrix.copy(n.matrixWorld);n.matrix.decompose(n.position,n.quaternion,n.scale)}}}update(){let e=this.bones,t=this.boneInverses,n=this.boneMatrices,i=this.boneTexture;for(let s=0,r=e.length;s<r;s++){let o=e[s]?e[s].matrixWorld:m_;Vh.multiplyMatrices(o,t[s]),Vh.toArray(n,s*16)}if(i!==null)i.needsUpdate=!0}clone(){return new Jn(this.bones,this.boneInverses)}computeBoneTexture(){let e=Math.sqrt(this.bones.length*4);e=Math.ceil(e/4)*4,e=Math.max(e,4);let t=new Float32Array(e*e*4);t.set(this.boneMatrices);let n=new to(t,e,e,1023,1015);return n.needsUpdate=!0,this.boneMatrices=t,this.boneTexture=n,this}getBoneByName(e){for(let t=0,n=this.bones.length;t<n;t++){let i=this.bones[t];if(i.name===e)return i}return}dispose(){if(this.boneTexture!==null)this.boneTexture.dispose(),this.boneTexture=null;if(this.previousBoneTexture!==null)this.previousBoneTexture.dispose(),this.previousBoneTexture=null}fromJSON(e,t){this.uuid=e.uuid;for(let n=0,i=e.bones.length;n<i;n++){let s=e.bones[n],r=t[s];if(r===void 0)He("Skeleton: No bone found with UUID:",s),r=new eo;this.bones.push(r),this.boneInverses.push(new Ce().fromArray(e.boneInverses[n]))}return this.init(),this}toJSON(){let e={metadata:{version:4.7,type:"Skeleton",generator:"Skeleton.toJSON"},bones:[],boneInverses:[]};e.uuid=this.uuid;let t=this.bones,n=this.boneInverses;for(let i=0,s=t.length;i<s;i++){let r=t[i];e.bones.push(r.uuid);let o=n[i];e.boneInverses.push(o.toArray())}return e}}class Xi extends Be{constructor(e,t,n,i=1){super(e,t,n);this.isInstancedBufferAttribute=!0,this.meshPerAttribute=i}copy(e){return super.copy(e),this.meshPerAttribute=e.meshPerAttribute,this}toJSON(){let e=super.toJSON();return e.meshPerAttribute=this.meshPerAttribute,e.isInstancedBufferAttribute=!0,e}}var nr=new Ce,Gh=new Ce,qo=[],Wh=new vn,g_=new Ce,Fr=new Rt,Br=new In;class pa extends Rt{constructor(e,t,n){super(e,t);this.isInstancedMesh=!0,this.instanceMatrix=new Xi(new Float32Array(n*16),16),this.instanceColor=null,this.morphTexture=null,this.count=n,this.boundingBox=null,this.boundingSphere=null;for(let i=0;i<n;i++)this.setMatrixAt(i,g_)}computeBoundingBox(){let e=this.geometry,t=this.count;if(this.boundingBox===null)this.boundingBox=new vn;if(e.boundingBox===null)e.computeBoundingBox();this.boundingBox.makeEmpty();for(let n=0;n<t;n++)this.getMatrixAt(n,nr),Wh.copy(e.boundingBox).applyMatrix4(nr),this.boundingBox.union(Wh)}computeBoundingSphere(){let e=this.geometry,t=this.count;if(this.boundingSphere===null)this.boundingSphere=new In;if(e.boundingSphere===null)e.computeBoundingSphere();this.boundingSphere.makeEmpty();for(let n=0;n<t;n++)this.getMatrixAt(n,nr),Br.copy(e.boundingSphere).applyMatrix4(nr),this.boundingSphere.union(Br)}copy(e,t){return super.copy(e,t),this.instanceMatrix.copy(e.instanceMatrix),this.morphTexture=e.morphTexture!==null?e.morphTexture.clone():null,this.instanceColor=e.instanceColor!==null?e.instanceColor.clone():null,this.count=e.count,this.boundingBox=e.boundingBox!==null?e.boundingBox.clone():null,this.boundingSphere=e.boundingSphere!==null?e.boundingSphere.clone():null,this}getColorAt(e,t){if(this.instanceColor===null)return t.setRGB(1,1,1);else return t.fromArray(this.instanceColor.array,e*3)}getMatrixAt(e,t){return t.fromArray(this.instanceMatrix.array,e*16)}getMorphAt(e,t){let n=t.morphTargetInfluences,i=this.morphTexture.source.data.data,s=n.length+1,r=e*s+1;for(let o=0;o<n.length;o++)n[o]=i[r+o]}raycast(e,t){let n=this.matrixWorld,i=this.count;if(Fr.geometry=this.geometry,Fr.material=this.material,Fr.material===void 0)return;if(this.boundingSphere===null)this.computeBoundingSphere();if(Br.copy(this.boundingSphere),Br.applyMatrix4(n),e.ray.intersectsSphere(Br)===!1)return;for(let s=0;s<i;s++){this.getMatrixAt(s,nr),Gh.multiplyMatrices(n,nr),Fr.matrixWorld=Gh,Fr.raycast(e,qo);for(let r=0,o=qo.length;r<o;r++){let a=qo[r];a.instanceId=s,a.object=this,t.push(a)}qo.length=0}}setColorAt(e,t){if(this.instanceColor===null)this.instanceColor=new Xi(new Float32Array(this.instanceMatrix.count*3).fill(1),3);return t.toArray(this.instanceColor.array,e*3),this}setMatrixAt(e,t){return t.toArray(this.instanceMatrix.array,e*16),this}setMorphAt(e,t){let n=t.morphTargetInfluences,i=n.length+1;if(this.morphTexture===null)this.morphTexture=new to(new Float32Array(i*this.count),i,this.count,1028,1015);let s=this.morphTexture.source.data.data,r=0;for(let l=0;l<n.length;l++)r+=n[l];let o=this.geometry.morphTargetsRelative?1:1-r,a=i*e;return s[a]=o,s.set(n,a+1),this}updateMorphTargets(){}dispose(){if(super.dispose(),this.instanceMatrix.dispose(),this.instanceColor!==null)this.instanceColor.dispose();if(this.morphTexture!==null)this.morphTexture.dispose(),this.morphTexture=null}}var ys=new In,__=new Fe(0.5,0.5),Yo=new A;class Ss{constructor(e=new yn,t=new yn,n=new yn,i=new yn,s=new yn,r=new yn){this.planes=[e,t,n,i,s,r]}set(e,t,n,i,s,r){let o=this.planes;return o[0].copy(e),o[1].copy(t),o[2].copy(n),o[3].copy(i),o[4].copy(s),o[5].copy(r),this}copy(e){let t=this.planes;for(let n=0;n<6;n++)t[n].copy(e.planes[n]);return this}setFromProjectionMatrix(e,t=2000,n=!1){let i=this.planes,s=e.elements,r=s[0],o=s[1],a=s[2],l=s[3],c=s[4],u=s[5],h=s[6],d=s[7],f=s[8],p=s[9],g=s[10],m=s[11],_=s[12],E=s[13],b=s[14],M=s[15];if(i[0].setComponents(l-r,d-c,m-f,M-_).normalize(),i[1].setComponents(l+r,d+c,m+f,M+_).normalize(),i[2].setComponents(l+o,d+u,m+p,M+E).normalize(),i[3].setComponents(l-o,d-u,m-p,M-E).normalize(),n)i[4].setComponents(a,h,g,b).normalize(),i[5].setComponents(l-a,d-h,m-g,M-b).normalize();else if(i[4].setComponents(l-a,d-h,m-g,M-b).normalize(),t===2000)i[5].setComponents(l+a,d+h,m+g,M+b).normalize();else if(t===2001)i[5].setComponents(a,h,g,b).normalize();else throw Error("THREE.Frustum.setFromProjectionMatrix(): Invalid coordinate system: "+t);return this}intersectsObject(e){if(e.boundingSphere!==void 0){if(e.boundingSphere===null)e.computeBoundingSphere();ys.copy(e.boundingSphere).applyMatrix4(e.matrixWorld)}else{let t=e.geometry;if(t.boundingSphere===null)t.computeBoundingSphere();ys.copy(t.boundingSphere).applyMatrix4(e.matrixWorld)}return this.intersectsSphere(ys)}intersectsSprite(e){ys.center.set(0,0,0);let t=__.distanceTo(e.center);return ys.radius=0.7071067811865476+t,ys.applyMatrix4(e.matrixWorld),this.intersectsSphere(ys)}intersectsSphere(e){let t=this.planes,n=e.center,i=-e.radius;for(let s=0;s<6;s++)if(t[s].distanceToPoint(n)<i)return!1;return!0}intersectsBox(e){let t=this.planes;for(let n=0;n<6;n++){let i=t[n];if(Yo.x=i.normal.x>0?e.max.x:e.min.x,Yo.y=i.normal.y>0?e.max.y:e.min.y,Yo.z=i.normal.z>0?e.max.z:e.min.z,i.distanceToPoint(Yo)<0)return!1}return!0}containsPoint(e){let t=this.planes;for(let n=0;n<6;n++)if(t[n].distanceToPoint(e)<0)return!1;return!0}clone(){return new this.constructor().copy(this)}}var Xh=new Ce;class ma{constructor(){this.coordinateSystem=2000,this._frustums=[],this._count=0}setFromArrayCamera(e){let t=e.cameras,n=this._frustums;for(let i=0;i<t.length;i++){let s=t[i];if(Xh.multiplyMatrices(s.projectionMatrix,s.matrixWorldInverse),n[i]===void 0)n[i]=new Ss;n[i].setFromProjectionMatrix(Xh,s.coordinateSystem,s.reversedDepth)}return this._count=t.length,this}getFrustum(e){return this._frustums[e]}intersectsObject(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsObject(e))return!0;return!1}intersectsSprite(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsSprite(e))return!0;return!1}intersectsSphere(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsSphere(e))return!0;return!1}intersectsBox(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].intersectsBox(e))return!0;return!1}containsPoint(e){let t=this._frustums;for(let n=0;n<this._count;n++)if(t[n].containsPoint(e))return!0;return!1}copy(e){this.coordinateSystem=e.coordinateSystem;let t=this._frustums,n=e._frustums;for(let i=0;i<e._count;i++){if(t[i]===void 0)t[i]=new Ss;t[i].copy(n[i])}return this._count=e._count,this}clone(){return new ma().copy(this)}}class fn extends _n{constructor(e){super();this.isLineBasicMaterial=!0,this.type="LineBasicMaterial",this.color=new Te(16777215),this.map=null,this.linewidth=1,this.linecap="round",this.linejoin="round",this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.color.copy(e.color),this.map=e.map,this.linewidth=e.linewidth,this.linecap=e.linecap,this.linejoin=e.linejoin,this.fog=e.fog,this}}var ea=new A,ta=new A,qh=new Ce,Hr=new Pi,Zo=new In,Nl=new A,Yh=new A;class ns extends ot{constructor(e=new $e,t=new fn){super();this.isLine=!0,this.type="Line",this.geometry=e,this.material=t,this.morphTargetDictionary=void 0,this.morphTargetInfluences=void 0,this.updateMorphTargets()}copy(e,t){if(super.copy(e,t),e.morphTargetInfluences!==void 0)this.morphTargetInfluences=e.morphTargetInfluences.slice();else this.morphTargetInfluences=void 0;if(e.morphTargetDictionary!==void 0)this.morphTargetDictionary=Object.assign({},e.morphTargetDictionary);else this.morphTargetDictionary=void 0;return this.material=Array.isArray(e.material)?e.material.slice():e.material,this.geometry=e.geometry,this}computeLineDistances(){let e=this.geometry;if(e.index===null){let t=e.attributes.position,n=[0];for(let i=1,s=t.count;i<s;i++)ea.fromBufferAttribute(t,i-1),ta.fromBufferAttribute(t,i),n[i]=n[i-1],n[i]+=ea.distanceTo(ta);e.setAttribute("lineDistance",new vt(n,1))}else He("Line.computeLineDistances(): Computation only possible with non-indexed BufferGeometry.");return this}intersectsFrustum(e){return e.intersectsObject(this)}raycast(e,t){let n=this.geometry,i=this.matrixWorld,s=e.params.Line.threshold,r=n.drawRange;if(n.boundingSphere===null)n.computeBoundingSphere();if(Zo.copy(n.boundingSphere),Zo.applyMatrix4(i),Zo.radius+=s,e.ray.intersectsSphere(Zo)===!1)return;qh.copy(i).invert(),Hr.copy(e.ray).applyMatrix4(qh);let o=s/((this.scale.x+this.scale.y+this.scale.z)/3),a=o*o,l=this.isLineSegments?2:1,c=n.index,h=n.attributes.position;if(c!==null){let d=Math.max(0,r.start),f=Math.min(c.count,r.start+r.count);for(let p=d,g=f-1;p<g;p+=l){let m=c.getX(p),_=c.getX(p+1),E=$o(this,e,Hr,a,m,_,p);if(E)t.push(E)}if(this.isLineLoop){let p=c.getX(f-1),g=c.getX(d),m=$o(this,e,Hr,a,p,g,f-1);if(m)t.push(m)}}else{let d=Math.max(0,r.start),f=Math.min(h.count,r.start+r.count);for(let p=d,g=f-1;p<g;p+=l){let m=$o(this,e,Hr,a,p,p+1,p);if(m)t.push(m)}if(this.isLineLoop){let p=$o(this,e,Hr,a,f-1,d,f-1);if(p)t.push(p)}}}updateMorphTargets(){let t=this.geometry.morphAttributes,n=Object.keys(t);if(n.length>0){let i=t[n[0]];if(i!==void 0){this.morphTargetInfluences=[],this.morphTargetDictionary={};for(let s=0,r=i.length;s<r;s++){let o=i[s].name||String(s);this.morphTargetInfluences.push(0),this.morphTargetDictionary[o]=s}}}}}function $o(e,t,n,i,s,r,o){let a=e.geometry.attributes.position;if(ea.fromBufferAttribute(a,s),ta.fromBufferAttribute(a,r),n.distanceSqToSegment(ea,ta,Nl,Yh)>i)return;Nl.applyMatrix4(e.matrixWorld);let c=t.ray.origin.distanceTo(Nl);if(c<t.near||c>t.far)return;return{distance:c,point:Yh.clone().applyMatrix4(e.matrixWorld),index:o,face:null,faceIndex:null,barycoord:null,object:e}}var Zh=new A,$h=new A;class Ln extends ns{constructor(e,t){super(e,t);this.isLineSegments=!0,this.type="LineSegments"}computeLineDistances(){let e=this.geometry;if(e.index===null){let t=e.attributes.position,n=[];for(let i=0,s=t.count;i<s;i+=2)Zh.fromBufferAttribute(t,i),$h.fromBufferAttribute(t,i+1),n[i]=i===0?0:n[i-1],n[i+1]=n[i]+Zh.distanceTo($h);e.setAttribute("lineDistance",new vt(n,1))}else He("LineSegments.computeLineDistances(): Computation only possible with non-indexed BufferGeometry.");return this}}class ga extends ns{constructor(e,t){super(e,t);this.isLineLoop=!0,this.type="LineLoop"}}class no extends _n{constructor(e){super();this.isPointsMaterial=!0,this.type="PointsMaterial",this.color=new Te(16777215),this.map=null,this.alphaMap=null,this.size=1,this.sizeAttenuation=!0,this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.color.copy(e.color),this.map=e.map,this.alphaMap=e.alphaMap,this.size=e.size,this.sizeAttenuation=e.sizeAttenuation,this.fog=e.fog,this}}var jh=new Ce,Ol=new Pi,jo=new In,Ko=new A;class _a extends ot{constructor(e=new $e,t=new no){super();this.isPoints=!0,this.type="Points",this.geometry=e,this.material=t,this.morphTargetDictionary=void 0,this.morphTargetInfluences=void 0,this.updateMorphTargets()}copy(e,t){if(super.copy(e,t),e.morphTargetInfluences!==void 0)this.morphTargetInfluences=e.morphTargetInfluences.slice();else this.morphTargetInfluences=void 0;if(e.morphTargetDictionary!==void 0)this.morphTargetDictionary=Object.assign({},e.morphTargetDictionary);else this.morphTargetDictionary=void 0;return this.material=Array.isArray(e.material)?e.material.slice():e.material,this.geometry=e.geometry,this}intersectsFrustum(e){return e.intersectsObject(this)}raycast(e,t){let n=this.geometry,i=this.matrixWorld,s=e.params.Points.threshold,r=n.drawRange;if(n.boundingSphere===null)n.computeBoundingSphere();if(jo.copy(n.boundingSphere),jo.applyMatrix4(i),jo.radius+=s,e.ray.intersectsSphere(jo)===!1)return;jh.copy(i).invert(),Ol.copy(e.ray).applyMatrix4(jh);let o=s/((this.scale.x+this.scale.y+this.scale.z)/3),a=o*o,l=n.index,u=n.attributes.position;if(l!==null){let h=Math.max(0,r.start),d=Math.min(l.count,r.start+r.count);for(let f=h,p=d;f<p;f++){let g=l.getX(f);Ko.fromBufferAttribute(u,g),Kh(Ko,g,a,i,e,t,this)}}else{let h=Math.max(0,r.start),d=Math.min(u.count,r.start+r.count);for(let f=h,p=d;f<p;f++)Ko.fromBufferAttribute(u,f),Kh(Ko,f,a,i,e,t,this)}}updateMorphTargets(){let t=this.geometry.morphAttributes,n=Object.keys(t);if(n.length>0){let i=t[n[0]];if(i!==void 0){this.morphTargetInfluences=[],this.morphTargetDictionary={};for(let s=0,r=i.length;s<r;s++){let o=i[s].name||String(s);this.morphTargetInfluences.push(0),this.morphTargetDictionary[o]=s}}}}}function Kh(e,t,n,i,s,r,o){let a=Ol.distanceSqToPoint(e);if(a<n){let l=new A;Ol.closestPointToPoint(e,l),l.applyMatrix4(i);let c=s.ray.origin.distanceTo(l);if(c<s.near||c>s.far)return;r.push({distance:c,distanceToRay:Math.sqrt(a),point:l,index:t,face:null,faceIndex:null,barycoord:null,object:o})}}class ws extends Xt{constructor(e=[],t,n,i,s,r,o,a,l,c,u,h){super(null,r,o,a,l,c,i,s,u,h);this.isCompressedTexture=!0,this.image={width:t,height:n},this.mipmaps=e,this.flipY=!1,this.generateMipmaps=!1}}class xa extends Xt{constructor(e=[],t=301,n,i,s,r,o,a,l,c){super(e,t,n,i,s,r,o,a,l,c);this.isCubeTexture=!0,this.flipY=!1}get images(){return this.image}set images(e){this.image=e}}class ya extends Xt{constructor(e,t,n,i,s,r,o,a,l){super(e,t,n,i,s,r,o,a,l);this.isCanvasTexture=!0,this.needsUpdate=!0}}class is extends Xt{constructor(e,t,n=1014,i,s,r,o=1003,a=1003,l,c=1026,u=1){if(c!==1026&&c!==1027)throw Error("THREE.DepthTexture: format must be either THREE.DepthFormat or THREE.DepthStencilFormat");let h={width:e,height:t,depth:u};super(h,i,s,r,o,a,c,n,l);this.isDepthTexture=!0,this.flipY=!1,this.generateMipmaps=!1,this.compareFunction=null}copy(e){return super.copy(e),this.source=new es(Object.assign({},e.image)),this.compareFunction=e.compareFunction,this}toJSON(e){let t=super.toJSON(e);return t.compareFunction=this.compareFunction,t}}class va extends is{constructor(e,t=1014,n=301,i,s,r=1003,o=1003,a,l=1026){let c={width:e,height:e,depth:1},u=[c,c,c,c,c,c];super(e,e,t,n,i,s,r,o,a,l);this.image=u,this.isCubeDepthTexture=!0,this.isCubeTexture=!0}get images(){return this.image}set images(e){this.image=e}}class Ma extends Xt{constructor(e=null){super();this.sourceTexture=e,this.isExternalTexture=!0}copy(e){return super.copy(e),this.sourceTexture=e.sourceTexture,this}}class xr extends $e{constructor(e=1,t=1,n=1,i=1,s=1,r=1){super();this.type="BoxGeometry",this.parameters={width:e,height:t,depth:n,widthSegments:i,heightSegments:s,depthSegments:r};let o=this;i=Math.floor(i),s=Math.floor(s),r=Math.floor(r);let a=[],l=[],c=[],u=[],h=0,d=0;f("z","y","x",-1,-1,n,t,e,r,s,0),f("z","y","x",1,-1,n,t,-e,r,s,1),f("x","z","y",1,1,e,n,t,i,r,2),f("x","z","y",1,-1,e,n,-t,i,r,3),f("x","y","z",1,-1,e,t,n,i,s,4),f("x","y","z",-1,-1,e,t,-n,i,s,5),this.setIndex(a),this.setAttribute("position",new vt(l,3)),this.setAttribute("normal",new vt(c,3)),this.setAttribute("uv",new vt(u,2));function f(p,g,m,_,E,b,M,T,S,x,y){let C=b/S,N=M/x,P=b/2,O=M/2,Z=T/2,I=S+1,J=x+1,z=0,B=0,ae=new A;for(let X=0;X<J;X++){let G=X*N-O;for(let se=0;se<I;se++){let Me=se*C-P;ae[p]=Me*_,ae[g]=G*E,ae[m]=Z,l.push(ae.x,ae.y,ae.z),ae[p]=0,ae[g]=0,ae[m]=T>0?1:-1,c.push(ae.x,ae.y,ae.z),u.push(se/S),u.push(1-X/x),z+=1}}for(let X=0;X<x;X++)for(let G=0;G<S;G++){let se=h+G+I*X,Me=h+G+I*(X+1),ee=h+(G+1)+I*(X+1),te=h+(G+1)+I*X;a.push(se,Me,te),a.push(Me,ee,te),B+=6}o.addGroup(d,B,y),d+=B,h+=z}}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new xr(e.width,e.height,e.depth,e.widthSegments,e.heightSegments,e.depthSegments)}}class As extends $e{constructor(e=1,t=1,n=4,i=8,s=1){super();this.type="CapsuleGeometry",this.parameters={radius:e,height:t,capSegments:n,radialSegments:i,heightSegments:s},t=Math.max(0,t),n=Math.max(1,Math.floor(n)),i=Math.max(3,Math.floor(i)),s=Math.max(1,Math.floor(s));let r=[],o=[],a=[],l=[],c=t/2,u=Math.PI/2*e,h=t,d=2*u+h,f=n*2+s,p=i+1,g=new A,m=new A;for(let _=0;_<=f;_++){let E=0,b=0,M=0,T=0;if(_<=n){let y=_/n,C=y*Math.PI/2;b=-c-e*Math.cos(C),M=e*Math.sin(C),T=-e*Math.cos(C),E=y*u}else if(_<=n+s){let y=(_-n)/s;b=-c+y*t,M=e,T=0,E=u+y*h}else{let y=(_-n-s)/n,C=y*Math.PI/2;b=c+e*Math.sin(C),M=e*Math.cos(C),T=e*Math.sin(C),E=u+h+y*u}let S=Math.max(0,Math.min(1,E/d)),x=0;if(_===0)x=0.5/i;else if(_===f)x=-0.5/i;for(let y=0;y<=i;y++){let C=y/i,N=C*Math.PI*2,P=Math.sin(N),O=Math.cos(N);m.x=-M*O,m.y=b,m.z=M*P,o.push(m.x,m.y,m.z),g.set(-M*O,T,M*P),g.normalize(),a.push(g.x,g.y,g.z),l.push(C+x,S)}if(_>0){let y=(_-1)*p;for(let C=0;C<i;C++){let N=y+C,P=y+C+1,O=_*p+C,Z=_*p+C+1;r.push(N,P,O),r.push(P,Z,O)}}}this.setIndex(r),this.setAttribute("position",new vt(o,3)),this.setAttribute("normal",new vt(a,3)),this.setAttribute("uv",new vt(l,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new As(e.radius,e.height,e.capSegments,e.radialSegments,e.heightSegments)}}class io extends $e{constructor(e=1,t=1,n=1,i=1){super();this.type="PlaneGeometry",this.parameters={width:e,height:t,widthSegments:n,heightSegments:i};let s=e/2,r=t/2,o=Math.floor(n),a=Math.floor(i),l=o+1,c=a+1,u=e/o,h=t/a,d=[],f=[],p=[],g=[];for(let m=0;m<c;m++){let _=m*h-r;for(let E=0;E<l;E++){let b=E*u-s;f.push(b,-_,0),p.push(0,0,1),g.push(E/o),g.push(1-m/a)}}for(let m=0;m<a;m++)for(let _=0;_<o;_++){let E=_+l*m,b=_+l*(m+1),M=_+1+l*(m+1),T=_+1+l*m;d.push(E,b,T),d.push(b,M,T)}this.setIndex(d),this.setAttribute("position",new vt(f,3)),this.setAttribute("normal",new vt(p,3)),this.setAttribute("uv",new vt(g,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new io(e.width,e.height,e.widthSegments,e.heightSegments)}}class Ii extends $e{constructor(e=1,t=32,n=16,i=0,s=Math.PI*2,r=0,o=Math.PI){super();this.type="SphereGeometry",this.parameters={radius:e,widthSegments:t,heightSegments:n,phiStart:i,phiLength:s,thetaStart:r,thetaLength:o},t=Math.max(3,Math.floor(t)),n=Math.max(2,Math.floor(n));let a=Math.min(r+o,Math.PI),l=0,c=[],u=new A,h=new A,d=[],f=[],p=[],g=[];for(let m=0;m<=n;m++){let _=[],E=m/n,b=r+E*o,M=e*Math.cos(b),T=Math.sqrt(e*e-M*M),S=0;if(m===0&&r===0)S=0.5/t;else if(m===n&&a===Math.PI)S=-0.5/t;for(let x=0;x<=t;x++){let y=x/t,C=i+y*s;u.x=-T*Math.cos(C),u.y=M,u.z=T*Math.sin(C),f.push(u.x,u.y,u.z),h.copy(u).normalize(),p.push(h.x,h.y,h.z),g.push(y+S,1-E),_.push(l++)}c.push(_)}for(let m=0;m<n;m++)for(let _=0;_<t;_++){let E=c[m][_+1],b=c[m][_],M=c[m+1][_],T=c[m+1][_+1];if(m!==0||r>0)d.push(E,b,T);if(m!==n-1||a<Math.PI)d.push(b,M,T)}this.setIndex(d),this.setAttribute("position",new vt(f,3)),this.setAttribute("normal",new vt(p,3)),this.setAttribute("uv",new vt(g,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new Ii(e.radius,e.widthSegments,e.heightSegments,e.phiStart,e.phiLength,e.thetaStart,e.thetaLength)}}class so extends $e{constructor(e=1,t=0.4,n=12,i=48,s=Math.PI*2,r=0,o=Math.PI*2){super();this.type="TorusGeometry",this.parameters={radius:e,tube:t,radialSegments:n,tubularSegments:i,arc:s,thetaStart:r,thetaLength:o},n=Math.floor(n),i=Math.floor(i);let a=[],l=[],c=[],u=[],h=new A,d=new A,f=new A;for(let p=0;p<=n;p++){let g=r+p/n*o;for(let m=0;m<=i;m++){let _=m/i*s;d.x=(e+t*Math.cos(g))*Math.cos(_),d.y=(e+t*Math.cos(g))*Math.sin(_),d.z=t*Math.sin(g),l.push(d.x,d.y,d.z),h.x=e*Math.cos(_),h.y=e*Math.sin(_),f.subVectors(d,h).normalize(),c.push(f.x,f.y,f.z),u.push(m/i),u.push(p/n)}}for(let p=1;p<=n;p++)for(let g=1;g<=i;g++){let m=(i+1)*p+g-1,_=(i+1)*(p-1)+g-1,E=(i+1)*(p-1)+g,b=(i+1)*p+g;a.push(m,_,b),a.push(_,E,b)}this.setIndex(a),this.setAttribute("position",new vt(l,3)),this.setAttribute("normal",new vt(c,3)),this.setAttribute("uv",new vt(u,2))}copy(e){return super.copy(e),this.parameters=Object.assign({},e.parameters),this}static fromJSON(e){return new so(e.radius,e.tube,e.radialSegments,e.tubularSegments,e.arc,e.thetaStart,e.thetaLength)}}function Rs(e){let t={};for(let n in e){t[n]={};for(let i in e[n]){let s=e[n][i];if(Jh(s))if(s.isRenderTargetTexture)He("UniformsUtils: Textures of render targets cannot be cloned via cloneUniforms() or mergeUniforms()."),t[n][i]=null;else t[n][i]=s.clone();else if(Array.isArray(s))if(Jh(s[0])){let r=[];for(let o=0,a=s.length;o<a;o++)r[o]=s[o].clone();t[n][i]=r}else t[n][i]=s.slice();else t[n][i]=s}}return t}function pn(e){let t={};for(let n=0;n<e.length;n++){let i=Rs(e[n]);for(let s in i)t[s]=i[s]}return t}function Jh(e){return e&&(e.isColor||e.isMatrix3||e.isMatrix4||e.isVector2||e.isVector3||e.isVector4||e.isTexture||e.isQuaternion)}function x_(e){let t=[];for(let n=0;n<e.length;n++)t.push(e[n].clone());return t}function qc(e){let t=e.getRenderTarget();if(t===null)return e.outputColorSpace;if(t.isXRRenderTarget===!0)return t.texture.colorSpace;return st.workingColorSpace}var Sa={clone:Rs,merge:pn},y_=`void main() {
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`,v_=`void main() {
	gl_FragColor = vec4( 1.0, 0.0, 0.0, 1.0 );
}`;class Qn extends _n{constructor(e){super();if(this.isShaderMaterial=!0,this.type="ShaderMaterial",this.defines={},this.uniforms={},this.uniformsGroups=[],this.vertexShader=y_,this.fragmentShader=v_,this.linewidth=1,this.wireframe=!1,this.wireframeLinewidth=1,this.fog=!1,this.lights=!1,this.clipping=!1,this.forceSinglePass=!0,this.extensions={clipCullDistance:!1,multiDraw:!1},this.defaultAttributeValues={color:[1,1,1],uv:[0,0],uv1:[0,0]},this.index0AttributeName=void 0,this.uniformsNeedUpdate=!1,this.glslVersion=null,e!==void 0)this.setValues(e)}copy(e){return super.copy(e),this.fragmentShader=e.fragmentShader,this.vertexShader=e.vertexShader,this.uniforms=Rs(e.uniforms),this.uniformsGroups=x_(e.uniformsGroups),this.defines=Object.assign({},e.defines),this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.fog=e.fog,this.lights=e.lights,this.clipping=e.clipping,this.extensions=Object.assign({},e.extensions),this.glslVersion=e.glslVersion,this.defaultAttributeValues=Object.assign({},e.defaultAttributeValues),this.index0AttributeName=e.index0AttributeName,this.uniformsNeedUpdate=e.uniformsNeedUpdate,this}toJSON(e){let t=super.toJSON(e);t.glslVersion=this.glslVersion,t.uniforms={};for(let i in this.uniforms){let r=this.uniforms[i].value;if(r&&r.isTexture)t.uniforms[i]={type:"t",value:r.toJSON(e).uuid};else if(r&&r.isColor)t.uniforms[i]={type:"c",value:r.getHex()};else if(r&&r.isVector2)t.uniforms[i]={type:"v2",value:r.toArray()};else if(r&&r.isVector3)t.uniforms[i]={type:"v3",value:r.toArray()};else if(r&&r.isVector4)t.uniforms[i]={type:"v4",value:r.toArray()};else if(r&&r.isMatrix3)t.uniforms[i]={type:"m3",value:r.toArray()};else if(r&&r.isMatrix4)t.uniforms[i]={type:"m4",value:r.toArray()};else t.uniforms[i]={value:r}}if(Object.keys(this.defines).length>0)t.defines=this.defines;t.vertexShader=this.vertexShader,t.fragmentShader=this.fragmentShader,t.lights=this.lights,t.clipping=this.clipping;let n={};for(let i in this.extensions)if(this.extensions[i]===!0)n[i]=!0;if(Object.keys(n).length>0)t.extensions=n;return t}fromJSON(e,t){if(super.fromJSON(e,t),e.uniforms!==void 0)for(let n in e.uniforms){let i=e.uniforms[n];switch(this.uniforms[n]={},i.type){case"t":this.uniforms[n].value=t[i.value]||null;break;case"c":this.uniforms[n].value=new Te().setHex(i.value);break;case"v2":this.uniforms[n].value=new Fe().fromArray(i.value);break;case"v3":this.uniforms[n].value=new A().fromArray(i.value);break;case"v4":this.uniforms[n].value=new It().fromArray(i.value);break;case"m3":this.uniforms[n].value=new ze().fromArray(i.value);break;case"m4":this.uniforms[n].value=new Ce().fromArray(i.value);break;default:this.uniforms[n].value=i.value}}if(e.defines!==void 0)this.defines=e.defines;if(e.vertexShader!==void 0)this.vertexShader=e.vertexShader;if(e.fragmentShader!==void 0)this.fragmentShader=e.fragmentShader;if(e.glslVersion!==void 0)this.glslVersion=e.glslVersion;if(e.extensions!==void 0)for(let n in e.extensions)this.extensions[n]=e.extensions[n];if(e.lights!==void 0)this.lights=e.lights;if(e.clipping!==void 0)this.clipping=e.clipping;return this}}class Yc extends Qn{constructor(e){super(e);this.isRawShaderMaterial=!0,this.type="RawShaderMaterial"}}class Nn extends _n{constructor(e){super();this.isMeshStandardMaterial=!0,this.type="MeshStandardMaterial",this.defines={STANDARD:""},this.color=new Te(16777215),this.roughness=1,this.metalness=0,this.map=null,this.lightMap=null,this.lightMapIntensity=1,this.aoMap=null,this.aoMapIntensity=1,this.emissive=new Te(0),this.emissiveIntensity=1,this.emissiveMap=null,this.bumpMap=null,this.bumpScale=1,this.normalMap=null,this.normalMapType=0,this.normalScale=new Fe(1,1),this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.roughnessMap=null,this.metalnessMap=null,this.alphaMap=null,this.envMap=null,this.envMapRotation=new hn,this.envMapIntensity=1,this.wireframe=!1,this.wireframeLinewidth=1,this.wireframeLinecap="round",this.wireframeLinejoin="round",this.flatShading=!1,this.fog=!0,this.setValues(e)}copy(e){return super.copy(e),this.defines={STANDARD:""},this.color.copy(e.color),this.roughness=e.roughness,this.metalness=e.metalness,this.map=e.map,this.lightMap=e.lightMap,this.lightMapIntensity=e.lightMapIntensity,this.aoMap=e.aoMap,this.aoMapIntensity=e.aoMapIntensity,this.emissive.copy(e.emissive),this.emissiveMap=e.emissiveMap,this.emissiveIntensity=e.emissiveIntensity,this.bumpMap=e.bumpMap,this.bumpScale=e.bumpScale,this.normalMap=e.normalMap,this.normalMapType=e.normalMapType,this.normalScale.copy(e.normalScale),this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this.roughnessMap=e.roughnessMap,this.metalnessMap=e.metalnessMap,this.alphaMap=e.alphaMap,this.envMap=e.envMap,this.envMapRotation.copy(e.envMapRotation),this.envMapIntensity=e.envMapIntensity,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this.wireframeLinecap=e.wireframeLinecap,this.wireframeLinejoin=e.wireframeLinejoin,this.flatShading=e.flatShading,this.fog=e.fog,this}}class Mn extends Nn{constructor(e){super();this.isMeshPhysicalMaterial=!0,this.defines={STANDARD:"",PHYSICAL:""},this.type="MeshPhysicalMaterial",this.anisotropyRotation=0,this.anisotropyMap=null,this.clearcoatMap=null,this.clearcoatRoughness=0,this.clearcoatRoughnessMap=null,this.clearcoatNormalScale=new Fe(1,1),this.clearcoatNormalMap=null,this.diffuseRoughnessMap=null,this.ior=1.5,Object.defineProperty(this,"reflectivity",{get:function(){return rt(2.5*(this.ior-1)/(this.ior+1),0,1)},set:function(t){this.ior=(1+0.4*t)/(1-0.4*t)}}),this.iridescenceMap=null,this.iridescenceIOR=1.3,this.iridescenceThicknessMinimum=100,this.iridescenceThicknessMaximum=400,this.iridescenceThicknessMap=null,this.sheenColor=new Te(0),this.sheenColorMap=null,this.sheenRoughness=1,this.sheenRoughnessMap=null,this.transmissionMap=null,this.thickness=0,this.thicknessMap=null,this.attenuationDistance=1/0,this.attenuationColor=new Te(1,1,1),this.specularIntensity=1,this.specularIntensityMap=null,this.specularColor=new Te(1,1,1),this.specularColorMap=null,this._anisotropy=0,this._clearcoat=0,this._diffuseRoughness=0,this._dispersion=0,this._iridescence=0,this._retroreflectivity=0,this._sheen=0,this._transmission=0,this.setValues(e)}get anisotropy(){return this._anisotropy}set anisotropy(e){if(this._anisotropy>0!==e>0)this.version++;this._anisotropy=e}get clearcoat(){return this._clearcoat}set clearcoat(e){if(this._clearcoat>0!==e>0)this.version++;this._clearcoat=e}get diffuseRoughness(){return this._diffuseRoughness}set diffuseRoughness(e){if(this._diffuseRoughness>0!==e>0)this.version++;this._diffuseRoughness=e}get iridescence(){return this._iridescence}set iridescence(e){if(this._iridescence>0!==e>0)this.version++;this._iridescence=e}get dispersion(){return this._dispersion}set dispersion(e){if(this._dispersion>0!==e>0)this.version++;this._dispersion=e}get retroreflectivity(){return this._retroreflectivity}set retroreflectivity(e){if(this._retroreflectivity>0!==e>0)this.version++;this._retroreflectivity=e}get sheen(){return this._sheen}set sheen(e){if(this._sheen>0!==e>0)this.version++;this._sheen=e}get transmission(){return this._transmission}set transmission(e){if(this._transmission>0!==e>0)this.version++;this._transmission=e}get iridescenceThicknessRange(){return vs('MeshPhysicalMaterial: The "iridescenceThicknessRange" property has been replaced by "iridescenceThicknessMinimum" and "iridescenceThicknessMaximum".'),[this.iridescenceThicknessMinimum,this.iridescenceThicknessMaximum]}set iridescenceThicknessRange(e){vs('MeshPhysicalMaterial: The "iridescenceThicknessRange" property has been replaced by "iridescenceThicknessMinimum" and "iridescenceThicknessMaximum".'),this.iridescenceThicknessMinimum=e[0],this.iridescenceThicknessMaximum=e[1]}copy(e){return super.copy(e),this.defines={STANDARD:"",PHYSICAL:""},this.anisotropy=e.anisotropy,this.anisotropyRotation=e.anisotropyRotation,this.anisotropyMap=e.anisotropyMap,this.clearcoat=e.clearcoat,this.clearcoatMap=e.clearcoatMap,this.clearcoatRoughness=e.clearcoatRoughness,this.clearcoatRoughnessMap=e.clearcoatRoughnessMap,this.clearcoatNormalMap=e.clearcoatNormalMap,this.clearcoatNormalScale.copy(e.clearcoatNormalScale),this.diffuseRoughness=e.diffuseRoughness,this.diffuseRoughnessMap=e.diffuseRoughnessMap,this.dispersion=e.dispersion,this.ior=e.ior,this.iridescence=e.iridescence,this.iridescenceMap=e.iridescenceMap,this.iridescenceIOR=e.iridescenceIOR,this.iridescenceThicknessMinimum=e.iridescenceThicknessMinimum,this.iridescenceThicknessMaximum=e.iridescenceThicknessMaximum,this.iridescenceThicknessMap=e.iridescenceThicknessMap,this.retroreflectivity=e.retroreflectivity,this.sheen=e.sheen,this.sheenColor.copy(e.sheenColor),this.sheenColorMap=e.sheenColorMap,this.sheenRoughness=e.sheenRoughness,this.sheenRoughnessMap=e.sheenRoughnessMap,this.transmission=e.transmission,this.transmissionMap=e.transmissionMap,this.thickness=e.thickness,this.thicknessMap=e.thicknessMap,this.attenuationDistance=e.attenuationDistance,this.attenuationColor.copy(e.attenuationColor),this.specularIntensity=e.specularIntensity,this.specularIntensityMap=e.specularIntensityMap,this.specularColor.copy(e.specularColor),this.specularColorMap=e.specularColorMap,this}}class Zc extends _n{constructor(e){super();this.isMeshDepthMaterial=!0,this.type="MeshDepthMaterial",this.depthPacking=3200,this.map=null,this.alphaMap=null,this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.wireframe=!1,this.wireframeLinewidth=1,this.setValues(e)}copy(e){return super.copy(e),this.depthPacking=e.depthPacking,this.map=e.map,this.alphaMap=e.alphaMap,this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this.wireframe=e.wireframe,this.wireframeLinewidth=e.wireframeLinewidth,this}}class $c extends _n{constructor(e){super();this.isMeshDistanceMaterial=!0,this.type="MeshDistanceMaterial",this.map=null,this.alphaMap=null,this.displacementMap=null,this.displacementScale=1,this.displacementBias=0,this.setValues(e)}copy(e){return super.copy(e),this.map=e.map,this.alphaMap=e.alphaMap,this.displacementMap=e.displacementMap,this.displacementScale=e.displacementScale,this.displacementBias=e.displacementBias,this}}function Wi(e,t){if(!e||e.constructor===t)return e;if(typeof t.BYTES_PER_ELEMENT==="number")return new t(e);return Array.prototype.slice.call(e)}function kr(e){return e!==void 0&&e.inTangents!==void 0&&e.outTangents!==void 0}function M_(e){function t(s,r){return e[s]-e[r]}let n=e.length,i=Array(n);for(let s=0;s!==n;++s)i[s]=s;return i.sort(t),i}function Qh(e,t,n){let i=e.length,s=new e.constructor(i);for(let r=0,o=0;o!==i;++r){let a=n[r]*t;for(let l=0;l!==t;++l)s[o++]=e[a+l]}return s}function S_(e,t,n,i){let s=1,r=e[0];while(r!==void 0&&r[i]===void 0)r=e[s++];if(r===void 0)return;let o=r[i];if(o===void 0)return;if(Array.isArray(o))do{if(o=r[i],o!==void 0)t.push(r.time),n.push(...o);r=e[s++]}while(r!==void 0);else if(o.toArray!==void 0)do{if(o=r[i],o!==void 0)t.push(r.time),o.toArray(n,n.length);r=e[s++]}while(r!==void 0);else do{if(o=r[i],o!==void 0)t.push(r.time),n.push(o);r=e[s++]}while(r!==void 0)}class Li{constructor(e,t,n,i){this.parameterPositions=e,this._cachedIndex=0,this.resultBuffer=i!==void 0?i:new t.constructor(n),this.sampleValues=t,this.valueSize=n,this.settings=null,this.DefaultSettings_={}}evaluate(e){let t=this.parameterPositions,n=this._cachedIndex,i=t[n],s=t[n-1];n:{e:{let r;t:{i:if(!(e<i)){for(let o=n+2;;){if(i===void 0){if(e<s)break i;return n=t.length,this._cachedIndex=n,this.copySampleValue_(n-1)}if(n===o)break;if(s=i,i=t[++n],e<i)break e}r=t.length;break t}if(!(e>=s)){let o=t[1];if(e<o)n=2,s=o;for(let a=n-2;;){if(s===void 0)return this._cachedIndex=0,this.copySampleValue_(0);if(n===a)break;if(i=s,s=t[--n-1],e>=s)break e}r=n,n=0;break t}break n}while(n<r){let o=n+r>>>1;if(e<t[o])r=o;else n=o+1}if(i=t[n],s=t[n-1],s===void 0)return this._cachedIndex=0,this.copySampleValue_(0);if(i===void 0)return n=t.length,this._cachedIndex=n,this.copySampleValue_(n-1)}this._cachedIndex=n,this.intervalChanged_(n,s,i)}return this.interpolate_(n,s,e,i)}getSettings_(){return this.settings||this.DefaultSettings_}copySampleValue_(e){let t=this.resultBuffer,n=this.sampleValues,i=this.valueSize,s=e*i;for(let r=0;r!==i;++r)t[r]=n[s+r];return t}interpolate_(){throw Error("THREE.Interpolant: Call to abstract method.")}intervalChanged_(){}}class jc extends Li{constructor(e,t,n,i){super(e,t,n,i);this._weightPrev=-0,this._offsetPrev=-0,this._weightNext=-0,this._offsetNext=-0,this.DefaultSettings_={endingStart:2400,endingEnd:2400}}intervalChanged_(e,t,n){let i=this.parameterPositions,s=e-2,r=e+1,o=i[s],a=i[r];if(o===void 0)switch(this.getSettings_().endingStart){case 2401:s=e,o=2*t-n;break;case 2402:s=i.length-2,o=t+i[s]-i[s+1];break;default:s=e,o=n}if(a===void 0)switch(this.getSettings_().endingEnd){case 2401:r=e,a=2*n-t;break;case 2402:r=1,a=n+i[1]-i[0];break;default:r=e-1,a=t}let l=(n-t)*0.5,c=this.valueSize;this._weightPrev=l/(t-o),this._weightNext=l/(a-n),this._offsetPrev=s*c,this._offsetNext=r*c}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,o=this.valueSize,a=e*o,l=a-o,c=this._offsetPrev,u=this._offsetNext,h=this._weightPrev,d=this._weightNext,f=(n-t)/(i-t),p=f*f,g=p*f,m=-h*g+2*h*p-h*f,_=(1+h)*g+(-1.5-2*h)*p+(-0.5+h)*f+1,E=(-1-d)*g+(1.5+d)*p+0.5*f,b=d*g-d*p;for(let M=0;M!==o;++M)s[M]=m*r[c+M]+_*r[l+M]+E*r[a+M]+b*r[u+M];return s}}class Kc extends Li{constructor(e,t,n,i){super(e,t,n,i)}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,o=this.valueSize,a=e*o,l=a-o,c=(n-t)/(i-t),u=1-c;for(let h=0;h!==o;++h)s[h]=r[l+h]*u+r[a+h]*c;return s}}class Jc extends Li{constructor(e,t,n,i){super(e,t,n,i)}interpolate_(e){return this.copySampleValue_(e-1)}}class Qc extends Li{interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,o=this.valueSize,a=e*o,l=a-o,c=this.inTangents,u=this.outTangents;if(!c||!u){let f=(n-t)/(i-t),p=1-f;for(let g=0;g!==o;++g)s[g]=r[l+g]*p+r[a+g]*f;return s}let h=o*2,d=e-1;for(let f=0;f!==o;++f){let p=r[l+f],g=r[a+f],m=d*h+f*2,_=u[m],E=u[m+1],b=e*h+f*2,M=c[b],T=c[b+1],S=b_(n,t,_,M,i);s[f]=af(S,p,E,T,g)}return s}}function af(e,t,n,i,s){let r=1-e;return r*r*r*t+3*r*r*e*n+3*r*e*e*i+e*e*e*s}function E_(e,t,n,i,s){let r=1-e;return 3*r*r*(n-t)+6*r*e*(i-n)+3*e*e*(s-i)}function b_(e,t,n,i,s){let r=(e-t)/(s-t);for(let o=0;o<8;o++){let a=af(r,t,n,i,s)-e;if(Math.abs(a)<0.0000000001)break;let l=E_(r,t,n,i,s);if(Math.abs(l)<0.0000000001)break;r=Math.max(0,Math.min(1,r-a/l))}return r}class Un{constructor(e,t,n,i){if(e===void 0)throw Error("THREE.KeyframeTrack: track name is undefined");if(t===void 0||t.length===0)throw Error("THREE.KeyframeTrack: no keyframes in track named "+e);this.name=e,this.times=Wi(t,this.TimeBufferType),this.values=Wi(n,this.ValueBufferType),this.setInterpolation(i||this.DefaultInterpolation)}static toJSON(e){let t=e.constructor,n;if(t.toJSON!==this.toJSON)n=t.toJSON(e);else{n={name:e.name,times:Wi(e.times,Array),values:Wi(e.values,Array)};let i=e.getInterpolation();if(i!==e.DefaultInterpolation)n.interpolation=i;if(kr(e.settings))n.settings={inTangents:Wi(e.settings.inTangents,Array),outTangents:Wi(e.settings.outTangents,Array)}}return n.type=e.ValueTypeName,n}InterpolantFactoryMethodDiscrete(e){return new Jc(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodLinear(e){return new Kc(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodSmooth(e){return new jc(this.times,this.values,this.getValueSize(),e)}InterpolantFactoryMethodBezier(e){let t=new Qc(this.times,this.values,this.getValueSize(),e);if(this.settings)t.inTangents=this.settings.inTangents,t.outTangents=this.settings.outTangents;return t}setInterpolation(e){let t;switch(e){case 2300:t=this.InterpolantFactoryMethodDiscrete;break;case 2301:t=this.InterpolantFactoryMethodLinear;break;case 2302:t=this.InterpolantFactoryMethodSmooth;break;case 2303:t=this.InterpolantFactoryMethodBezier;break}if(t===void 0){let n="unsupported interpolation for "+this.ValueTypeName+" keyframe track named "+this.name;if(this.createInterpolant===void 0)if(e!==this.DefaultInterpolation)this.setInterpolation(this.DefaultInterpolation);else throw Error(n);return He("KeyframeTrack:",n),this}return this.createInterpolant=t,this}getInterpolation(){switch(this.createInterpolant){case this.InterpolantFactoryMethodDiscrete:return 2300;case this.InterpolantFactoryMethodLinear:return 2301;case this.InterpolantFactoryMethodSmooth:return 2302;case this.InterpolantFactoryMethodBezier:return 2303}}getValueSize(){return this.values.length/this.times.length}shift(e){if(e!==0){let t=this.times;for(let n=0,i=t.length;n!==i;++n)t[n]+=e;if(kr(this.settings))ed(this.settings.inTangents,e),ed(this.settings.outTangents,e)}return this}scale(e){if(e!==1){let t=this.times;for(let n=0,i=t.length;n!==i;++n)t[n]*=e;if(kr(this.settings))td(this.settings.inTangents,e),td(this.settings.outTangents,e)}return this}trim(e,t){let n=this.times,i=n.length,s=0,r=i-1;while(s!==i&&n[s]<e)++s;while(r!==-1&&n[r]>t)--r;if(++r,s!==0||r!==i){if(s>=r)r=Math.max(r,1),s=r-1;let o=this.getValueSize();this.times=n.slice(s,r),this.values=this.values.slice(s*o,r*o)}return this}validate(){let e=!0,t=this.getValueSize();if(t-Math.floor(t)!==0)Ze("KeyframeTrack: Invalid value size in track.",this),e=!1;let n=this.times,i=this.values,s=n.length;if(s===0)Ze("KeyframeTrack: Track is empty.",this),e=!1;let r=null;for(let o=0;o!==s;o++){let a=n[o];if(typeof a==="number"&&isNaN(a)){Ze("KeyframeTrack: Time is not a valid number.",this,o,a),e=!1;break}if(r!==null&&r>a){Ze("KeyframeTrack: Out of order keys.",this,o,a,r),e=!1;break}r=a}if(i!==void 0){if(Dg(i))for(let o=0,a=i.length;o!==a;++o){let l=i[o];if(isNaN(l)){Ze("KeyframeTrack: Value is not a valid number.",this,o,l),e=!1;break}}}return e}optimize(){let e=this.times.slice(),t=this.values.slice(),n=this.getValueSize(),i=this.getInterpolation()===2302,s=e.length-1,r=1;for(let o=1;o<s;++o){let a=!1,l=e[o],c=e[o+1];if(l!==c&&(o!==1||l!==e[0]))if(!i){let u=o*n,h=u-n,d=u+n;for(let f=0;f!==n;++f){let p=t[u+f];if(p!==t[h+f]||p!==t[d+f]){a=!0;break}}}else a=!0;if(a){if(o!==r){e[r]=e[o];let u=o*n,h=r*n;for(let d=0;d!==n;++d)t[h+d]=t[u+d]}++r}}if(s>0){e[r]=e[s];for(let o=s*n,a=r*n,l=0;l!==n;++l)t[a+l]=t[o+l];++r}if(r!==e.length)this.times=e.slice(0,r),this.values=t.slice(0,r*n);else this.times=e,this.values=t;return this}clone(){let e=this.times.slice(),t=this.values.slice(),i=new this.constructor(this.name,e,t);if(i.createInterpolant=this.createInterpolant,kr(this.settings))i.settings={inTangents:this.settings.inTangents.slice(),outTangents:this.settings.outTangents.slice()};return i}}function ed(e,t){for(let n=0,i=e.length;n!==i;n+=2)e[n]+=t}function td(e,t){for(let n=0,i=e.length;n!==i;n+=2)e[n]*=t}Un.prototype.ValueTypeName="";Un.prototype.TimeBufferType=Float32Array;Un.prototype.ValueBufferType=Float32Array;Un.prototype.DefaultInterpolation=2301;class ss extends Un{constructor(e,t,n){super(e,t,n)}}ss.prototype.ValueTypeName="bool";ss.prototype.ValueBufferType=Array;ss.prototype.DefaultInterpolation=2300;ss.prototype.InterpolantFactoryMethodLinear=void 0;ss.prototype.InterpolantFactoryMethodSmooth=void 0;class Ea extends Un{constructor(e,t,n,i){super(e,t,n,i)}}Ea.prototype.ValueTypeName="color";class rs extends Un{constructor(e,t,n,i){super(e,t,n,i)}}rs.prototype.ValueTypeName="number";class eu extends Li{constructor(e,t,n,i){super(e,t,n,i)}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,o=this.valueSize,a=(n-t)/(i-t),l=e*o;for(let c=l+o;l!==c;l+=4)_e.slerpFlat(s,0,r,l-o,r,l,a);return s}}class os extends Un{constructor(e,t,n,i){super(e,t,n,i)}InterpolantFactoryMethodLinear(e){return new eu(this.times,this.values,this.getValueSize(),e)}}os.prototype.ValueTypeName="quaternion";os.prototype.InterpolantFactoryMethodSmooth=void 0;class as extends Un{constructor(e,t,n){super(e,t,n)}}as.prototype.ValueTypeName="string";as.prototype.ValueBufferType=Array;as.prototype.DefaultInterpolation=2300;as.prototype.InterpolantFactoryMethodLinear=void 0;as.prototype.InterpolantFactoryMethodSmooth=void 0;class Cs extends Un{constructor(e,t,n,i){super(e,t,n,i)}}Cs.prototype.ValueTypeName="vector";class ba{constructor(e="",t=-1,n=[],i=2500){if(this.name=e,this.tracks=n,this.duration=t,this.blendMode=i,this.uuid=li(),this.userData={},this.duration<0)this.resetDuration()}static parse(e){let t=[],n=e.tracks,i=1/(e.fps||1);for(let r=0,o=n.length;r!==o;++r)t.push(w_(n[r]).scale(i));let s=new this(e.name,e.duration,t,e.blendMode);return s.uuid=e.uuid,s.userData=JSON.parse(e.userData||"{}"),s}static toJSON(e){let t=[],n=e.tracks,i={name:e.name,duration:e.duration,tracks:t,uuid:e.uuid,blendMode:e.blendMode,userData:JSON.stringify(e.userData)};for(let s=0,r=n.length;s!==r;++s)t.push(Un.toJSON(n[s]));return i}static CreateFromMorphTargetSequence(e,t,n,i){let s=t.length,r=[];for(let o=0;o<s;o++){let a=[],l=[];a.push((o+s-1)%s,o,(o+1)%s),l.push(0,1,0);let c=M_(a);if(a=Qh(a,1,c),l=Qh(l,1,c),!i&&a[0]===0)a.push(s),l.push(l[0]);r.push(new rs(".morphTargetInfluences["+t[o].name+"]",a,l).scale(1/n))}return new this(e,-1,r)}static findByName(e,t){let n=e;if(!Array.isArray(e)){let i=e;n=i.geometry&&i.geometry.animations||i.animations}for(let i=0;i<n.length;i++)if(n[i].name===t)return n[i];return null}static CreateClipsFromMorphTargetSequences(e,t,n){let i={},s=/^([\w-]*?)([\d]+)$/;for(let o=0,a=e.length;o<a;o++){let l=e[o],c=l.name.match(s);if(c&&c.length>1){let u=c[1],h=i[u];if(!h)i[u]=h=[];h.push(l)}}let r=[];for(let o in i)r.push(this.CreateFromMorphTargetSequence(o,i[o],t,n));return r}resetDuration(){let e=this.tracks,t=0;for(let n=0,i=e.length;n!==i;++n){let s=this.tracks[n];t=Math.max(t,s.times[s.times.length-1])}return this.duration=t,this}trim(){for(let e=0;e<this.tracks.length;e++)this.tracks[e].trim(0,this.duration);return this}validate(){let e=!0;for(let t=0;t<this.tracks.length;t++)e=e&&this.tracks[t].validate();return e}optimize(){for(let e=0;e<this.tracks.length;e++)this.tracks[e].optimize();return this}clone(){let e=[];for(let n=0;n<this.tracks.length;n++)e.push(this.tracks[n].clone());let t=new this.constructor(this.name,this.duration,e,this.blendMode);return t.userData=JSON.parse(JSON.stringify(this.userData)),t}toJSON(){return this.constructor.toJSON(this)}}function T_(e){switch(e.toLowerCase()){case"scalar":case"double":case"float":case"number":case"integer":return rs;case"vector":case"vector2":case"vector3":case"vector4":return Cs;case"color":return Ea;case"quaternion":return os;case"bool":case"boolean":return ss;case"string":return as}throw Error("THREE.KeyframeTrack: Unsupported typeName: "+e)}function w_(e){if(e.type===void 0)throw Error("THREE.KeyframeTrack: track type undefined, can not parse");let t=T_(e.type);if(e.times===void 0){let i=[],s=[];S_(e.keys,i,s,"value"),e.times=i,e.values=s}let n;if(t.parse!==void 0)n=t.parse(e);else n=new t(e.name,e.times,e.values,e.interpolation);if(kr(e.settings))n.settings={inTangents:Wi(e.settings.inTangents,Float32Array),outTangents:Wi(e.settings.outTangents,Float32Array)};return n}var si={enabled:!1,files:{},add:function(e,t){if(this.enabled===!1)return;if(nd(e))return;this.files[e]=t},get:function(e){if(this.enabled===!1)return;if(nd(e))return;return this.files[e]},remove:function(e){delete this.files[e]},clear:function(){this.files={}}};function nd(e){try{let t=e.slice(e.indexOf(":")+1);return new URL(t).protocol==="blob:"}catch(t){return!1}}class tu{constructor(e,t,n){let i=this,s=!1,r=0,o=0,a=void 0,l=[];this.onStart=void 0,this.onLoad=e,this.onProgress=t,this.onError=n,this._abortController=null,this.itemStart=function(c){if(o++,s===!1){if(i.onStart!==void 0)i.onStart(c,r,o)}s=!0},this.itemEnd=function(c){if(r++,i.onProgress!==void 0)i.onProgress(c,r,o);if(r===o){if(s=!1,i.onLoad!==void 0)i.onLoad()}},this.itemError=function(c){if(i.onError!==void 0)i.onError(c)},this.resolveURL=function(c){if(c=c.normalize("NFC"),a)return a(c);return c},this.setURLModifier=function(c){return a=c,this},this.addHandler=function(c,u){return l.push(c,u),this},this.removeHandler=function(c){let u=l.indexOf(c);if(u!==-1)l.splice(u,2);return this},this.getHandler=function(c){for(let u=0,h=l.length;u<h;u+=2){let d=l[u],f=l[u+1];if(d.global)d.lastIndex=0;if(d.test(c))return f}return null},this.abort=function(){return this.abortController.abort(),this._abortController=null,this}}get abortController(){if(!this._abortController)this._abortController=new AbortController;return this._abortController}}var lf=new tu;class Ni{constructor(e){if(this.manager=e!==void 0?e:lf,this.crossOrigin="anonymous",this.withCredentials=!1,this.path="",this.resourcePath="",this.requestHeader={},this.priority="auto",this.cache="default",typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}load(){}loadAsync(e,t){let n=this;return new Promise(function(i,s){n.load(e,i,t,s)})}parse(){}setCrossOrigin(e){return this.crossOrigin=e,this}setWithCredentials(e){return this.withCredentials=e,this}setPath(e){return this.path=e,this}setResourcePath(e){return this.resourcePath=e,this}setRequestHeader(e){return this.requestHeader=e,this}setPriority(e){return this.priority=e,this}setCache(e){return this.cache=e,this}abort(){return this}}Ni.DEFAULT_MATERIAL_NAME="__DEFAULT";var bi={};class cf extends Error{constructor(e,t){super(e);this.response=t}}class ro extends Ni{constructor(e){super(e);this.mimeType="",this.responseType="",this._abortController=new AbortController}load(e,t,n,i){if(e===void 0)e="";if(this.path!==void 0)e=this.path+e;e=this.manager.resolveURL(e);let s=si.get(`file:${e}`);if(s!==void 0){this.manager.itemStart(e),setTimeout(()=>{if(t)t(s);this.manager.itemEnd(e)},0);return}if(bi[e]!==void 0){bi[e].push({onLoad:t,onProgress:n,onError:i});return}bi[e]=[],bi[e].push({onLoad:t,onProgress:n,onError:i});let r=new Request(e,{headers:new Headers(this.requestHeader),credentials:this.withCredentials?"include":"same-origin",priority:this.priority,cache:this.cache,signal:typeof AbortSignal.any==="function"?AbortSignal.any([this._abortController.signal,this.manager.abortController.signal]):this._abortController.signal}),o=this.mimeType,a=this.responseType;fetch(r).then((l)=>{if(l.status===200||l.status===0){if(l.status===0)He("FileLoader: HTTP Status 0 received.");if(typeof ReadableStream>"u"||l.body===void 0||l.body.getReader===void 0)return l;let c=bi[e],u=l.body.getReader(),h=l.headers.get("X-File-Size")||l.headers.get("Content-Length"),d=h?parseInt(h):0,f=d!==0,p=0,g=new ReadableStream({start(m){_();function _(){u.read().then(({done:E,value:b})=>{if(E)m.close();else{p+=b.byteLength;let M=new ProgressEvent("progress",{lengthComputable:f,loaded:p,total:d});for(let T=0,S=c.length;T<S;T++){let x=c[T];if(x.onProgress)x.onProgress(M)}m.enqueue(b),_()}},(E)=>{m.error(E)})}}});return new Response(g)}else throw new cf(`fetch for "${l.url}" responded with ${l.status}: ${l.statusText}`,l)}).then((l)=>{switch(a){case"arraybuffer":return l.arrayBuffer();case"blob":return l.blob();case"document":return l.text().then((c)=>new DOMParser().parseFromString(c,o));case"json":return l.json();default:if(o==="")return l.text();else{let u=/charset="?([^;"\s]*)"?/i.exec(o),h=u&&u[1]?u[1].toLowerCase():void 0,d=new TextDecoder(h);return l.arrayBuffer().then((f)=>d.decode(f))}}}).then((l)=>{si.add(`file:${e}`,l);let c=bi[e];delete bi[e];for(let u=0,h=c.length;u<h;u++){let d=c[u];if(d.onLoad)d.onLoad(l)}}).catch((l)=>{let c=bi[e];if(c===void 0)throw this.manager.itemError(e),l;delete bi[e];for(let u=0,h=c.length;u<h;u++){let d=c[u];if(d.onError)d.onError(l)}this.manager.itemError(e)}).finally(()=>{this.manager.itemEnd(e)}),this.manager.itemStart(e)}setResponseType(e){return this.responseType=e,this}setMimeType(e){return this.mimeType=e,this}abort(){return this._abortController.abort(),this._abortController=new AbortController,this}}var ir=new WeakMap;class oo extends Ni{constructor(e){super(e)}load(e,t,n,i){if(this.path!==void 0)e=this.path+e;e=this.manager.resolveURL(e);let s=this,r=si.get(`image:${e}`);if(r!==void 0){if(r.complete===!0)s.manager.itemStart(e),setTimeout(function(){if(t)t(r);s.manager.itemEnd(e)},0);else{let u=ir.get(r);if(u===void 0)u=[],ir.set(r,u);u.push({onLoad:t,onError:i})}return r}let o=ar("img");function a(){if(c(),t)t(this);let u=ir.get(this)||[];for(let h=0;h<u.length;h++){let d=u[h];if(d.onLoad)d.onLoad(this)}ir.delete(this),s.manager.itemEnd(e)}function l(u){if(c(),i)i(u);si.remove(`image:${e}`);let h=ir.get(this)||[];for(let d=0;d<h.length;d++){let f=h[d];if(f.onError)f.onError(u)}ir.delete(this),s.manager.itemError(e),s.manager.itemEnd(e)}function c(){o.removeEventListener("load",a,!1),o.removeEventListener("error",l,!1)}if(o.addEventListener("load",a,!1),o.addEventListener("error",l,!1),e.slice(0,5)!=="data:"){if(this.crossOrigin!==void 0)o.crossOrigin=this.crossOrigin}return si.add(`image:${e}`,o),s.manager.itemStart(e),o.fetchPriority=this.priority,o.src=e,o}}class Ta extends Ni{constructor(e){super(e)}load(e,t,n,i){let s=new Xt,r=new oo(this.manager);return r.setPriority(this.priority),r.setCache(this.cache),r.setCrossOrigin(this.crossOrigin),r.setPath(this.path),r.load(e,function(o){if(s.image=o,s.needsUpdate=!0,t!==void 0)t(s)},n,i),s}}class Ps extends ot{static registerNode(e){this.prototype._lightNode=e}constructor(e,t=1){super();this.isLight=!0,this.type="Light",this.color=new Te(e),this.intensity=t}copy(e,t){return super.copy(e,t),this.color.copy(e.color),this.intensity=e.intensity,this}toJSON(e){let t=super.toJSON(e);return t.object.color=this.color.getHex(),t.object.intensity=this.intensity,t}}class wa extends Ps{constructor(e,t,n){super(e,n);this.isHemisphereLight=!0,this.type="HemisphereLight",this.position.copy(ot.DEFAULT_UP),this.updateMatrix(),this.groundColor=new Te(t)}copy(e,t){return super.copy(e,t),this.groundColor.copy(e.groundColor),this}toJSON(e){let t=super.toJSON(e);return t.object.groundColor=this.groundColor.getHex(),t}}var Ul=new Ce,id=new A,sd=new A;class ao{constructor(e){this.camera=e,this.intensity=1,this.bias=0,this.biasNode=null,this.normalBias=0,this.radius=1,this.blurSamples=8,this.mapSize=new Fe(512,512),this.mapType=1009,this.map=null,this.mapPass=null,this.matrix=new Ce,this.autoUpdate=!0,this.needsUpdate=!1,this._frustum=new Ss,this._frameExtents=new Fe(1,1),this._viewportCount=1,this._viewports=[new It(0,0,1,1)]}getViewportCount(){return this._viewportCount}getCamera(){return this.camera}getFrustum(){return this._frustum}updateMatrices(e){let t=this.camera;id.setFromMatrixPosition(e.matrixWorld),t.position.copy(id),sd.setFromMatrixPosition(e.target.matrixWorld),t.lookAt(sd),t.updateMatrixWorld(),this._updateMatrix(t,this.matrix,this._frustum)}_updateMatrix(e,t,n,i){Ul.multiplyMatrices(e.projectionMatrix,e.matrixWorldInverse),n.setFromProjectionMatrix(Ul,e.coordinateSystem,e.reversedDepth);let s=this._frameExtents,r=i?i.z/s.x:1,o=i?i.w/s.y:1,a=i?i.x/s.x:0,l=i?i.y/s.y:0;if(e.coordinateSystem===2001||e.reversedDepth)t.set(0.5*r,0,0,0.5*r+a,0,0.5*o,0,0.5*o+l,0,0,1,0,0,0,0,1);else t.set(0.5*r,0,0,0.5*r+a,0,0.5*o,0,0.5*o+l,0,0,0.5,0.5,0,0,0,1);t.multiply(Ul)}getViewport(e){return this._viewports[e]}getFrameExtents(){return this._frameExtents}dispose(){if(this.map)this.map.dispose();if(this.mapPass)this.mapPass.dispose()}copy(e){return this.camera=e.camera.clone(),this.intensity=e.intensity,this.bias=e.bias,this.radius=e.radius,this.autoUpdate=e.autoUpdate,this.needsUpdate=e.needsUpdate,this.normalBias=e.normalBias,this.blurSamples=e.blurSamples,this.mapSize.copy(e.mapSize),this.mapType=e.mapType,this.biasNode=e.biasNode,this}clone(){return new this.constructor().copy(this)}toJSON(){let e={};return e.intensity=this.intensity,e.bias=this.bias,e.normalBias=this.normalBias,e.radius=this.radius,e.blurSamples=this.blurSamples,e.mapSize=this.mapSize.toArray(),e.mapType=this.mapType,e.camera=this.camera.toJSON(!1).object,delete e.camera.matrix,e}}var Jo=new A,Qo=new _e,ii=new A;class Aa extends ot{constructor(){super();this.isCamera=!0,this.type="Camera",this.matrixWorldInverse=new Ce,this.projectionMatrix=new Ce,this.projectionMatrixInverse=new Ce,this.coordinateSystem=2000,this._reversedDepth=!1}get reversedDepth(){return this._reversedDepth}copy(e,t){return super.copy(e,t),this.matrixWorldInverse.copy(e.matrixWorldInverse),this.projectionMatrix.copy(e.projectionMatrix),this.projectionMatrixInverse.copy(e.projectionMatrixInverse),this.coordinateSystem=e.coordinateSystem,this}getWorldDirection(e){return super.getWorldDirection(e).negate()}updateMatrixWorld(e){if(super.updateMatrixWorld(e),this.matrixWorld.decompose(Jo,Qo,ii),ii.x===1&&ii.y===1&&ii.z===1)this.matrixWorldInverse.copy(this.matrixWorld).invert();else this.matrixWorldInverse.compose(Jo,Qo,ii.set(1,1,1)).invert()}updateWorldMatrix(e,t,n=!1){if(super.updateWorldMatrix(e,t,n),this.matrixWorld.decompose(Jo,Qo,ii),ii.x===1&&ii.y===1&&ii.z===1)this.matrixWorldInverse.copy(this.matrixWorld).invert();else this.matrixWorldInverse.compose(Jo,Qo,ii.set(1,1,1)).invert()}clone(){return new this.constructor().copy(this)}}var Gi=new A,rd=new Fe,od=new Fe;class sn extends Aa{constructor(e=50,t=1,n=0.1,i=2000){super();this.isPerspectiveCamera=!0,this.type="PerspectiveCamera",this.fov=e,this.zoom=1,this.near=n,this.far=i,this.focus=10,this.aspect=t,this.view=null,this.filmGauge=35,this.filmOffset=0,this.updateProjectionMatrix()}copy(e,t){return super.copy(e,t),this.fov=e.fov,this.zoom=e.zoom,this.near=e.near,this.far=e.far,this.focus=e.focus,this.aspect=e.aspect,this.view=e.view===null?null:Object.assign({},e.view),this.filmGauge=e.filmGauge,this.filmOffset=e.filmOffset,this}setFocalLength(e){let t=0.5*this.getFilmHeight()/e;this.fov=Ms*2*Math.atan(t),this.updateProjectionMatrix()}getFocalLength(){let e=Math.tan(zr*0.5*this.fov);return 0.5*this.getFilmHeight()/e}getEffectiveFOV(){return Ms*2*Math.atan(Math.tan(zr*0.5*this.fov)/this.zoom)}getFilmWidth(){return this.filmGauge*Math.min(this.aspect,1)}getFilmHeight(){return this.filmGauge/Math.max(this.aspect,1)}getViewBounds(e,t,n){Gi.set(-1,-1,0.5).applyMatrix4(this.projectionMatrixInverse),t.set(Gi.x,Gi.y).multiplyScalar(-e/Gi.z),Gi.set(1,1,0.5).applyMatrix4(this.projectionMatrixInverse),n.set(Gi.x,Gi.y).multiplyScalar(-e/Gi.z)}getViewSize(e,t){return this.getViewBounds(e,rd,od),t.subVectors(od,rd)}setViewOffset(e,t,n,i,s,r){if(this.aspect=e/t,this.view===null)this.view={enabled:!0,fullWidth:1,fullHeight:1,offsetX:0,offsetY:0,width:1,height:1};this.view.enabled=!0,this.view.fullWidth=e,this.view.fullHeight=t,this.view.offsetX=n,this.view.offsetY=i,this.view.width=s,this.view.height=r,this.updateProjectionMatrix()}clearViewOffset(){if(this.view!==null)this.view.enabled=!1;this.updateProjectionMatrix()}updateProjectionMatrix(){let e=this.near,t=e*Math.tan(zr*0.5*this.fov)/this.zoom,n=2*t,i=this.aspect*n,s=-0.5*i,r=this.view;if(this.view!==null&&this.view.enabled){let{fullWidth:a,fullHeight:l}=r;s+=r.offsetX*i/a,t-=r.offsetY*n/l,i*=r.width/a,n*=r.height/l}let o=this.filmOffset;if(o!==0)s+=e*o/this.getFilmWidth();this.projectionMatrix.makePerspective(s,s+i,t,t-n,e,this.far,this.coordinateSystem,this.reversedDepth),this.projectionMatrixInverse.copy(this.projectionMatrix).invert()}toJSON(e){let t=super.toJSON(e);if(t.object.fov=this.fov,t.object.zoom=this.zoom,t.object.near=this.near,t.object.far=this.far,t.object.focus=this.focus,t.object.aspect=this.aspect,this.view!==null)t.object.view=Object.assign({},this.view);return t.object.filmGauge=this.filmGauge,t.object.filmOffset=this.filmOffset,t}}class uf extends ao{constructor(){super(new sn(50,1,0.5,500));this.isSpotLightShadow=!0,this.focus=1,this.aspect=1}updateMatrices(e){let t=this.camera,n=Ms*2*e.angle*this.focus,i=this.mapSize.width/this.mapSize.height*this.aspect,s=e.distance||t.far;if(n!==t.fov||i!==t.aspect||s!==t.far)t.fov=n,t.aspect=i,t.far=s,t.updateProjectionMatrix();super.updateMatrices(e)}copy(e){return super.copy(e),this.focus=e.focus,this.aspect=e.aspect,this}toJSON(){let e=super.toJSON();return e.focus=this.focus,e.aspect=this.aspect,e}}class Ra extends Ps{constructor(e,t,n=0,i=Math.PI/3,s=0,r=2){super(e,t);this.isSpotLight=!0,this.type="SpotLight",this.position.copy(ot.DEFAULT_UP),this.updateMatrix(),this.target=new ot,this.distance=n,this.angle=i,this.penumbra=s,this.decay=r,this.map=null,this.shadow=new uf}get power(){return this.intensity*Math.PI}set power(e){this.intensity=e/Math.PI}dispose(){super.dispose(),this.shadow.dispose()}copy(e,t){return super.copy(e,t),this.distance=e.distance,this.angle=e.angle,this.penumbra=e.penumbra,this.decay=e.decay,this.target=e.target.clone(),this.map=e.map,this.shadow=e.shadow.clone(),this}toJSON(e){let t=super.toJSON(e);if(t.object.distance=this.distance,t.object.angle=this.angle,t.object.decay=this.decay,t.object.penumbra=this.penumbra,t.object.target=this.target.uuid,this.map&&this.map.isTexture)t.object.map=this.map.toJSON(e).uuid;return t.object.shadow=this.shadow.toJSON(),t}}class hf extends ao{constructor(){super(new sn(90,1,0.5,500));this.isPointLightShadow=!0}}class Ca extends Ps{constructor(e,t,n=0,i=2){super(e,t);this.isPointLight=!0,this.type="PointLight",this.distance=n,this.decay=i,this.shadow=new hf}get power(){return this.intensity*4*Math.PI}set power(e){this.intensity=e/(4*Math.PI)}dispose(){super.dispose(),this.shadow.dispose()}copy(e,t){return super.copy(e,t),this.distance=e.distance,this.decay=e.decay,this.shadow=e.shadow.clone(),this}toJSON(e){let t=super.toJSON(e);return t.object.distance=this.distance,t.object.decay=this.decay,t.object.shadow=this.shadow.toJSON(),t}}class yr extends Aa{constructor(e=-1,t=1,n=1,i=-1,s=0.1,r=2000){super();this.isOrthographicCamera=!0,this.type="OrthographicCamera",this.zoom=1,this.view=null,this.left=e,this.right=t,this.top=n,this.bottom=i,this.near=s,this.far=r,this.updateProjectionMatrix()}copy(e,t){return super.copy(e,t),this.left=e.left,this.right=e.right,this.top=e.top,this.bottom=e.bottom,this.near=e.near,this.far=e.far,this.zoom=e.zoom,this.view=e.view===null?null:Object.assign({},e.view),this}setViewOffset(e,t,n,i,s,r){if(this.view===null)this.view={enabled:!0,fullWidth:1,fullHeight:1,offsetX:0,offsetY:0,width:1,height:1};this.view.enabled=!0,this.view.fullWidth=e,this.view.fullHeight=t,this.view.offsetX=n,this.view.offsetY=i,this.view.width=s,this.view.height=r,this.updateProjectionMatrix()}clearViewOffset(){if(this.view!==null)this.view.enabled=!1;this.updateProjectionMatrix()}updateProjectionMatrix(){let e=(this.right-this.left)/(2*this.zoom),t=(this.top-this.bottom)/(2*this.zoom),n=(this.right+this.left)/2,i=(this.top+this.bottom)/2,s=n-e,r=n+e,o=i+t,a=i-t;if(this.view!==null&&this.view.enabled){let l=(this.right-this.left)/this.view.fullWidth/this.zoom,c=(this.top-this.bottom)/this.view.fullHeight/this.zoom;s+=l*this.view.offsetX,r=s+l*this.view.width,o-=c*this.view.offsetY,a=o-c*this.view.height}this.projectionMatrix.makeOrthographic(s,r,o,a,this.near,this.far,this.coordinateSystem,this.reversedDepth),this.projectionMatrixInverse.copy(this.projectionMatrix).invert()}toJSON(e){let t=super.toJSON(e);if(t.object.zoom=this.zoom,t.object.left=this.left,t.object.right=this.right,t.object.top=this.top,t.object.bottom=this.bottom,t.object.near=this.near,t.object.far=this.far,this.view!==null)t.object.view=Object.assign({},this.view);return t}}class df extends ao{constructor(){super(new yr(-5,5,5,-5,0.5,500));this.isDirectionalLightShadow=!0}}class vr extends Ps{constructor(e,t){super(e,t);this.isDirectionalLight=!0,this.type="DirectionalLight",this.position.copy(ot.DEFAULT_UP),this.updateMatrix(),this.target=new ot,this.shadow=new df}dispose(){super.dispose(),this.shadow.dispose()}copy(e){return super.copy(e),this.target=e.target.clone(),this.shadow=e.shadow.clone(),this}toJSON(e){let t=super.toJSON(e);return t.object.shadow=this.shadow.toJSON(),t.object.target=this.target.uuid,t}}class Pa extends Ps{constructor(e,t){super(e,t);this.isAmbientLight=!0,this.type="AmbientLight"}}class ls{static extractUrlBase(e){let t=e.lastIndexOf("/");if(t===-1)return"./";return e.slice(0,t+1)}static resolveURL(e,t){if(typeof e!=="string"||e==="")return"";if(/^https?:\/\//i.test(t)&&/^\//.test(e))t=t.replace(/(^https?:\/\/[^\/]+).*/i,"$1");if(/^(https?:)?\/\//i.test(e))return e;if(/^data:.*,.*$/i.test(e))return e;if(/^blob:.*$/i.test(e))return e;return t+e}}var Dl=new WeakMap;class Ia extends Ni{constructor(e){super(e);if(this.isImageBitmapLoader=!0,typeof createImageBitmap>"u")He("ImageBitmapLoader: createImageBitmap() not supported.");if(typeof fetch>"u")He("ImageBitmapLoader: fetch() not supported.");this.options={premultiplyAlpha:"none"},this._abortController=new AbortController}setOptions(e){return this.options=e,this}load(e,t,n,i){if(e===void 0)e="";if(this.path!==void 0)e=this.path+e;e=this.manager.resolveURL(e);let s=this,r=si.get(`image-bitmap:${e}`);if(r!==void 0){if(s.manager.itemStart(e),r.then){r.then((l)=>{if(Dl.has(r)===!0){if(i)i(Dl.get(r));s.manager.itemError(e),s.manager.itemEnd(e)}else{if(t)t(l);s.manager.itemEnd(e)}});return}setTimeout(function(){if(t)t(r);s.manager.itemEnd(e)},0);return}let o={};o.credentials=this.withCredentials||this.crossOrigin!=="anonymous"?"include":"same-origin",o.headers=this.requestHeader,o.priority=this.priority,o.cache=this.cache,o.signal=typeof AbortSignal.any==="function"?AbortSignal.any([this._abortController.signal,this.manager.abortController.signal]):this._abortController.signal;let a=fetch(e,o).then(function(l){return l.blob()}).then(function(l){return createImageBitmap(l,Object.assign({},s.options,{colorSpaceConversion:"none"}))}).then(function(l){if(si.add(`image-bitmap:${e}`,l),t)t(l);return s.manager.itemEnd(e),l}).catch(function(l){if(i)i(l);Dl.set(a,l),si.remove(`image-bitmap:${e}`),s.manager.itemError(e),s.manager.itemEnd(e)});si.add(`image-bitmap:${e}`,a),s.manager.itemStart(e)}abort(){return this._abortController.abort(),this._abortController=new AbortController,this}}var sr=-90,rr=1;class lo extends ot{constructor(e,t,n){super();this.type="CubeCamera",this.renderTarget=n,this.coordinateSystem=null,this.activeMipmapLevel=0;let i=new sn(sr,rr,e,t);i.layers=this.layers,this.add(i);let s=new sn(sr,rr,e,t);s.layers=this.layers,this.add(s);let r=new sn(sr,rr,e,t);r.layers=this.layers,this.add(r);let o=new sn(sr,rr,e,t);o.layers=this.layers,this.add(o);let a=new sn(sr,rr,e,t);a.layers=this.layers,this.add(a);let l=new sn(sr,rr,e,t);l.layers=this.layers,this.add(l)}updateCoordinateSystem(){let e=this.coordinateSystem,t=this.children.concat(),[n,i,s,r,o,a]=t;for(let l of t)this.remove(l);if(e===2000)n.up.set(0,1,0),n.lookAt(1,0,0),i.up.set(0,1,0),i.lookAt(-1,0,0),s.up.set(0,0,-1),s.lookAt(0,1,0),r.up.set(0,0,1),r.lookAt(0,-1,0),o.up.set(0,1,0),o.lookAt(0,0,1),a.up.set(0,1,0),a.lookAt(0,0,-1);else if(e===2001)n.up.set(0,-1,0),n.lookAt(-1,0,0),i.up.set(0,-1,0),i.lookAt(1,0,0),s.up.set(0,0,1),s.lookAt(0,1,0),r.up.set(0,0,-1),r.lookAt(0,-1,0),o.up.set(0,-1,0),o.lookAt(0,0,1),a.up.set(0,-1,0),a.lookAt(0,0,-1);else throw Error("THREE.CubeCamera.updateCoordinateSystem(): Invalid coordinate system: "+e);for(let l of t)this.add(l),l.updateMatrixWorld()}update(e,t){if(this.parent===null)this.updateMatrixWorld();let{renderTarget:n,activeMipmapLevel:i}=this;if(this.coordinateSystem!==e.coordinateSystem)this.coordinateSystem=e.coordinateSystem,this.updateCoordinateSystem();let[s,r,o,a,l,c]=this.children,u=e.getRenderTarget(),h=e.getActiveCubeFace(),d=e.getActiveMipmapLevel(),f=e.xr.enabled;e.xr.enabled=!1;let p=n.texture.mipmapsAutoUpdate;n.texture.mipmapsAutoUpdate=!1;let g=!1;if(e.isWebGLRenderer===!0)g=e.state.buffers.depth.getReversed();else g=e.reversedDepthBuffer;if(e.setRenderTarget(n,0,i),g&&e.autoClear===!1)e.clearDepth();if(e.render(t,s),e.setRenderTarget(n,1,i),g&&e.autoClear===!1)e.clearDepth();if(e.render(t,r),e.setRenderTarget(n,2,i),g&&e.autoClear===!1)e.clearDepth();if(e.render(t,o),e.setRenderTarget(n,3,i),g&&e.autoClear===!1)e.clearDepth();if(e.render(t,a),e.setRenderTarget(n,4,i),g&&e.autoClear===!1)e.clearDepth();if(e.render(t,l),n.texture.mipmapsAutoUpdate=p,e.setRenderTarget(n,5,i),g&&e.autoClear===!1)e.clearDepth();e.render(t,c),e.setRenderTarget(u,h,d),e.xr.enabled=f,n.texture.needsPMREMUpdate=!0}}class nu extends sn{constructor(e=[]){super();this.isArrayCamera=!0,this.isMultiViewCamera=!1,this.cameras=e,this.perCameraFrustumCulled=!1}}var iu="\\[\\]\\.:\\/",A_=new RegExp("["+iu+"]","g"),su="[^"+iu+"]",R_="[^"+iu.replace("\\.","")+"]",C_=/((?:WC+[\/:])*)/.source.replace("WC",su),P_=/(WCOD+)?/.source.replace("WCOD",R_),I_=/(?:\.(WC+)(?:\[(.+)\])?)?/.source.replace("WC",su),L_=/\.(WC+)(?:\[(.+)\])?/.source.replace("WC",su),N_=new RegExp("^"+C_+P_+I_+L_+"$"),U_=["material","materials","bones","map"];class ff{constructor(e,t,n){let i=n||pt.parseTrackName(t);this._targetGroup=e,this._bindings=e.subscribe_(t,i)}getValue(e,t){this.bind();let n=this._targetGroup.nCachedObjects_,i=this._bindings[n];if(i!==void 0)i.getValue(e,t)}setValue(e,t){let n=this._bindings;for(let i=this._targetGroup.nCachedObjects_,s=n.length;i!==s;++i)n[i].setValue(e,t)}bind(){let e=this._bindings;for(let t=this._targetGroup.nCachedObjects_,n=e.length;t!==n;++t)e[t].bind()}unbind(){let e=this._bindings;for(let t=this._targetGroup.nCachedObjects_,n=e.length;t!==n;++t)e[t].unbind()}}class pt{constructor(e,t,n){this.path=t,this.parsedPath=n||pt.parseTrackName(t),this.node=pt.findNode(e,this.parsedPath.nodeName),this.rootNode=e,this.getValue=this._getValue_unbound,this.setValue=this._setValue_unbound}static create(e,t,n){if(!(e&&e.isAnimationObjectGroup))return new pt(e,t,n);else return new pt.Composite(e,t,n)}static sanitizeNodeName(e){return e.replace(/\s/g,"_").replace(A_,"")}static parseTrackName(e){let t=N_.exec(e);if(t===null)throw Error("THREE.PropertyBinding: Cannot parse trackName: "+e);let n={nodeName:t[2],objectName:t[3],objectIndex:t[4],propertyName:t[5],propertyIndex:t[6]},i=n.nodeName&&n.nodeName.lastIndexOf(".");if(i!==void 0&&i!==-1){let s=n.nodeName.substring(i+1);if(U_.indexOf(s)!==-1)n.nodeName=n.nodeName.substring(0,i),n.objectName=s}if(n.propertyName===null||n.propertyName.length===0)throw Error("THREE.PropertyBinding: can not parse propertyName from trackName: "+e);return n}static findNode(e,t){if(t===void 0||t===""||t==="."||t===-1||t===e.name||t===e.uuid)return e;if(e.skeleton){let n=e.skeleton.getBoneByName(t);if(n!==void 0)return n}if(e.children){let n=function(s){for(let r=0;r<s.length;r++){let o=s[r];if(o.name===t||o.uuid===t)return o;let a=n(o.children);if(a)return a}return null},i=n(e.children);if(i)return i}return null}_getValue_unavailable(){}_setValue_unavailable(){}_getValue_direct(e,t){e[t]=this.targetObject[this.propertyName]}_getValue_array(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)e[t++]=n[i]}_getValue_arrayElement(e,t){e[t]=this.resolvedProperty[this.propertyIndex]}_getValue_toArray(e,t){this.resolvedProperty.toArray(e,t)}_setValue_direct(e,t){this.targetObject[this.propertyName]=e[t]}_setValue_direct_setNeedsUpdate(e,t){this.targetObject[this.propertyName]=e[t],this.targetObject.needsUpdate=!0}_setValue_direct_setMatrixWorldNeedsUpdate(e,t){this.targetObject[this.propertyName]=e[t],this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_array(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)n[i]=e[t++]}_setValue_array_setNeedsUpdate(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)n[i]=e[t++];this.targetObject.needsUpdate=!0}_setValue_array_setMatrixWorldNeedsUpdate(e,t){let n=this.resolvedProperty;for(let i=0,s=n.length;i!==s;++i)n[i]=e[t++];this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_arrayElement(e,t){this.resolvedProperty[this.propertyIndex]=e[t]}_setValue_arrayElement_setNeedsUpdate(e,t){this.resolvedProperty[this.propertyIndex]=e[t],this.targetObject.needsUpdate=!0}_setValue_arrayElement_setMatrixWorldNeedsUpdate(e,t){this.resolvedProperty[this.propertyIndex]=e[t],this.targetObject.matrixWorldNeedsUpdate=!0}_setValue_fromArray(e,t){this.resolvedProperty.fromArray(e,t)}_setValue_fromArray_setNeedsUpdate(e,t){this.resolvedProperty.fromArray(e,t),this.targetObject.needsUpdate=!0}_setValue_fromArray_setMatrixWorldNeedsUpdate(e,t){this.resolvedProperty.fromArray(e,t),this.targetObject.matrixWorldNeedsUpdate=!0}_getValue_unbound(e,t){this.bind(),this.getValue(e,t)}_setValue_unbound(e,t){this.bind(),this.setValue(e,t)}bind(){let e=this.node,t=this.parsedPath,{objectName:n,propertyName:i,propertyIndex:s}=t;if(!e)e=pt.findNode(this.rootNode,t.nodeName),this.node=e;if(this.getValue=this._getValue_unavailable,this.setValue=this._setValue_unavailable,!e){He("PropertyBinding: No target node found for track: "+this.path+".");return}if(n){let l=t.objectIndex;switch(n){case"materials":if(!e.material){Ze("PropertyBinding: Can not bind to material as node does not have a material.",this);return}if(!e.material.materials){Ze("PropertyBinding: Can not bind to material.materials as node.material does not have a materials array.",this);return}e=e.material.materials;break;case"bones":if(!e.skeleton){Ze("PropertyBinding: Can not bind to bones as node does not have a skeleton.",this);return}e=e.skeleton.bones;for(let c=0;c<e.length;c++)if(e[c].name===l){l=c;break}break;case"map":if("map"in e){e=e.map;break}if(!e.material){Ze("PropertyBinding: Can not bind to material as node does not have a material.",this);return}if(!e.material.map){Ze("PropertyBinding: Can not bind to material.map as node.material does not have a map.",this);return}e=e.material.map;break;default:if(e[n]===void 0){Ze("PropertyBinding: Can not bind to objectName of node undefined.",this);return}e=e[n]}if(l!==void 0){if(e[l]===void 0){Ze("PropertyBinding: Trying to bind to objectIndex of objectName, but is undefined.",this,e);return}e=e[l]}}let r=e[i];if(r===void 0){let l=t.nodeName;Ze("PropertyBinding: Trying to update property for track: "+l+"."+i+" but it wasn't found.",e);return}let o=this.Versioning.None;if(this.targetObject=e,e.isMaterial===!0)o=this.Versioning.NeedsUpdate;else if(e.isObject3D===!0)o=this.Versioning.MatrixWorldNeedsUpdate;let a=this.BindingType.Direct;if(s!==void 0){if(i==="morphTargetInfluences"){if(!e.geometry){Ze("PropertyBinding: Can not bind to morphTargetInfluences because node does not have a geometry.",this);return}if(!e.geometry.morphAttributes){Ze("PropertyBinding: Can not bind to morphTargetInfluences because node does not have a geometry.morphAttributes.",this);return}if(e.morphTargetDictionary[s]!==void 0)s=e.morphTargetDictionary[s]}a=this.BindingType.ArrayElement,this.resolvedProperty=r,this.propertyIndex=s}else if(r.fromArray!==void 0&&r.toArray!==void 0)a=this.BindingType.HasFromToArray,this.resolvedProperty=r;else if(Array.isArray(r))a=this.BindingType.EntireArray,this.resolvedProperty=r;else this.propertyName=i;this.getValue=this.GetterByBindingType[a],this.setValue=this.SetterByBindingTypeAndVersioning[a][o]}unbind(){this.node=null,this.getValue=this._getValue_unbound,this.setValue=this._setValue_unbound}}pt.Composite=ff;pt.prototype.BindingType={Direct:0,EntireArray:1,ArrayElement:2,HasFromToArray:3};pt.prototype.Versioning={None:0,NeedsUpdate:1,MatrixWorldNeedsUpdate:2};pt.prototype.GetterByBindingType=[pt.prototype._getValue_direct,pt.prototype._getValue_array,pt.prototype._getValue_arrayElement,pt.prototype._getValue_toArray];pt.prototype.SetterByBindingTypeAndVersioning=[[pt.prototype._setValue_direct,pt.prototype._setValue_direct_setNeedsUpdate,pt.prototype._setValue_direct_setMatrixWorldNeedsUpdate],[pt.prototype._setValue_array,pt.prototype._setValue_array_setNeedsUpdate,pt.prototype._setValue_array_setMatrixWorldNeedsUpdate],[pt.prototype._setValue_arrayElement,pt.prototype._setValue_arrayElement_setNeedsUpdate,pt.prototype._setValue_arrayElement_setMatrixWorldNeedsUpdate],[pt.prototype._setValue_fromArray,pt.prototype._setValue_fromArray_setNeedsUpdate,pt.prototype._setValue_fromArray_setMatrixWorldNeedsUpdate]];var dT=new Float32Array(1);class co{constructor(e,t,n,i,s,r=!1){this.isGLBufferAttribute=!0,this.name="",this.buffer=e,this.type=t,this.itemSize=n,this.elementSize=i,this.count=s,this.normalized=r,this.version=0}set needsUpdate(e){if(e===!0)this.version++}setBuffer(e){return this.buffer=e,this}setType(e,t){return this.type=e,this.elementSize=t,this}setItemSize(e){return this.itemSize=e,this}setCount(e){return this.count=e,this}}var ad=new Ce;class La{constructor(e,t,n=0,i=1/0){this.ray=new Pi(e,t),this.near=n,this.far=i,this.camera=null,this.layers=new Jr,this.params={Mesh:{},Line:{threshold:1},LOD:{},Points:{threshold:1},Sprite:{}}}set(e,t){this.ray.set(e,t)}setFromCamera(e,t){if(t.isPerspectiveCamera)this.ray.origin.setFromMatrixPosition(t.matrixWorld),this.ray.direction.set(e.x,e.y,0.5).unproject(t).sub(this.ray.origin).normalize(),this.camera=t;else if(t.isOrthographicCamera)this.ray.origin.set(e.x,e.y,t.projectionMatrix.elements[14]).unproject(t),this.ray.direction.set(0,0,-1).transformDirection(t.matrixWorld),this.camera=t;else Ze("Raycaster: Unsupported camera type: "+t.type)}setFromXRController(e){return ad.identity().extractRotation(e.matrixWorld),this.ray.origin.setFromMatrixPosition(e.matrixWorld),this.ray.direction.set(0,0,-1).applyMatrix4(ad),this}intersectObject(e,t=!0,n=[]){return Fl(e,this,n,t),n.sort(ld),n}intersectObjects(e,t=!0,n=[]){for(let i=0,s=e.length;i<s;i++)Fl(e[i],this,n,t);return n.sort(ld),n}}function ld(e,t){return e.distance-t.distance}function Fl(e,t,n,i){let s=!0;if(e.layers.test(t.layers)){if(e.raycast(t,n)===!1)s=!1}if(s===!0&&i===!0){let r=e.children;for(let o=0,a=r.length;o<a;o++)Fl(r[o],t,n,!0)}}class uo{constructor(e=1,t=0,n=0){this.radius=e,this.phi=t,this.theta=n}set(e,t,n){return this.radius=e,this.phi=t,this.theta=n,this}copy(e){return this.radius=e.radius,this.phi=e.phi,this.theta=e.theta,this}makeSafe(){return this.phi=rt(this.phi,0.000001,Math.PI-0.000001),this}setFromVector3(e){return this.setFromCartesianCoords(e.x,e.y,e.z)}setFromCartesianCoords(e,t,n){if(this.radius=Math.sqrt(e*e+t*t+n*n),this.radius===0)this.theta=0,this.phi=0;else this.theta=Math.atan2(e,n),this.phi=Math.acos(rt(t/this.radius,-1,1));return this}clone(){return new this.constructor().copy(this)}}class pf{static{this.prototype.isMatrix2=!0}constructor(e,t,n,i){if(this.elements=[1,0,0,1],e!==void 0)this.set(e,t,n,i)}identity(){return this.set(1,0,0,1),this}fromArray(e,t=0){for(let n=0;n<4;n++)this.elements[n]=e[n+t];return this}set(e,t,n,i){let s=this.elements;return s[0]=e,s[2]=t,s[1]=n,s[3]=i,this}}class Na extends Ln{constructor(e=1){let t=[0,0,0,e,0,0,0,0,0,0,e,0,0,0,0,0,0,e],n=[1,0,0,1,0.6,0,0,1,0,0.6,1,0,0,0,1,0,0.6,1],i=new $e;i.setAttribute("position",new vt(t,3)),i.setAttribute("color",new vt(n,3));let s=new fn({vertexColors:!0,toneMapped:!1});super(i,s);this.type="AxesHelper"}setColors(e,t,n){let i=new Te,s=this.geometry.attributes.color.array;return i.set(e),i.toArray(s,0),i.toArray(s,3),i.set(t),i.toArray(s,6),i.toArray(s,9),i.set(n),i.toArray(s,12),i.toArray(s,15),this.geometry.attributes.color.needsUpdate=!0,this}dispose(){super.dispose(),this.geometry.dispose(),this.material.dispose()}}class Ua extends ai{constructor(e,t=null){super();this.object=e,this.domElement=t,this.enabled=!0,this.state=-1,this.keys={},this.mouseButtons={LEFT:null,MIDDLE:null,RIGHT:null},this.touches={ONE:null,TWO:null}}connect(e){if(this.domElement!==null)this.disconnect();this.domElement=e}disconnect(){}dispose(){}update(){}}function ru(e,t,n,i){let s=D_(i);switch(n){case 1021:return e*t;case 1028:return e*t/s.components*s.byteLength;case 1029:return e*t/s.components*s.byteLength;case 1030:return e*t*2/s.components*s.byteLength;case 1031:return e*t*2/s.components*s.byteLength;case 1022:return e*t*3/s.components*s.byteLength;case 1023:return e*t*4/s.components*s.byteLength;case 1033:return e*t*4/s.components*s.byteLength;case 33776:case 33777:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*8;case 33778:case 33779:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*16;case 35841:case 35843:return Math.max(e,16)*Math.max(t,8)/4;case 35840:case 35842:return Math.max(e,8)*Math.max(t,8)/2;case 36196:case 37492:case 37488:case 37489:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*8;case 37496:case 37490:case 37491:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*16;case 37808:return Math.floor((e+3)/4)*Math.floor((t+3)/4)*16;case 37809:return Math.floor((e+4)/5)*Math.floor((t+3)/4)*16;case 37810:return Math.floor((e+4)/5)*Math.floor((t+4)/5)*16;case 37811:return Math.floor((e+5)/6)*Math.floor((t+4)/5)*16;case 37812:return Math.floor((e+5)/6)*Math.floor((t+5)/6)*16;case 37813:return Math.floor((e+7)/8)*Math.floor((t+4)/5)*16;case 37814:return Math.floor((e+7)/8)*Math.floor((t+5)/6)*16;case 37815:return Math.floor((e+7)/8)*Math.floor((t+7)/8)*16;case 37816:return Math.floor((e+9)/10)*Math.floor((t+4)/5)*16;case 37817:return Math.floor((e+9)/10)*Math.floor((t+5)/6)*16;case 37818:return Math.floor((e+9)/10)*Math.floor((t+7)/8)*16;case 37819:return Math.floor((e+9)/10)*Math.floor((t+9)/10)*16;case 37820:return Math.floor((e+11)/12)*Math.floor((t+9)/10)*16;case 37821:return Math.floor((e+11)/12)*Math.floor((t+11)/12)*16;case 36492:case 36494:case 36495:return Math.ceil(e/4)*Math.ceil(t/4)*16;case 36283:case 36284:return Math.ceil(e/4)*Math.ceil(t/4)*8;case 36285:case 36286:return Math.ceil(e/4)*Math.ceil(t/4)*16}throw Error(`Unable to determine texture byte length for ${n} format.`)}function D_(e){switch(e){case 1009:case 1010:return{byteLength:1,components:1};case 1012:case 1011:case 1016:return{byteLength:2,components:1};case 1017:case 1018:return{byteLength:2,components:4};case 1014:case 1013:case 1015:return{byteLength:4,components:1};case 35902:case 35899:return{byteLength:4,components:3}}throw Error(`THREE.TextureUtils: Unknown texture type ${e}.`)}if(typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("register",{detail:{revision:"187"}}));if(typeof window<"u")if(window.__THREE__)He("WARNING: Multiple instances of Three.js being imported.");else window.__THREE__="187";function Of(){let e=null,t=!1,n=null,i=null;function s(r,o){i=e.requestAnimationFrame(s),n(r,o)}return{start:function(){if(t===!0)return;if(n===null)return;if(e===null)return;i=e.requestAnimationFrame(s),t=!0},stop:function(){if(e!==null)e.cancelAnimationFrame(i);t=!1},setAnimationLoop:function(r){n=r},setContext:function(r){e=r}}}function O_(e){let t=new WeakMap;function n(a,l){let{array:c,usage:u}=a,h=c.byteLength,d=e.createBuffer();e.bindBuffer(l,d),e.bufferData(l,c,u),a.onUploadCallback();let f;if(c instanceof Float32Array)f=e.FLOAT;else if(typeof Float16Array<"u"&&c instanceof Float16Array)f=e.HALF_FLOAT;else if(c instanceof Uint16Array)if(a.isFloat16BufferAttribute)f=e.HALF_FLOAT;else f=e.UNSIGNED_SHORT;else if(c instanceof Int16Array)f=e.SHORT;else if(c instanceof Uint32Array)f=e.UNSIGNED_INT;else if(c instanceof Int32Array)f=e.INT;else if(c instanceof Int8Array)f=e.BYTE;else if(c instanceof Uint8Array)f=e.UNSIGNED_BYTE;else if(c instanceof Uint8ClampedArray)f=e.UNSIGNED_BYTE;else throw Error("THREE.WebGLAttributes: Unsupported buffer data format: "+c);return{buffer:d,type:f,bytesPerElement:c.BYTES_PER_ELEMENT,version:a.version,size:h}}function i(a,l,c){let{array:u,updateRanges:h}=l;if(e.bindBuffer(c,a),h.length===0)e.bufferSubData(c,0,u);else{h.sort((f,p)=>f.start-p.start);let d=0;for(let f=1;f<h.length;f++){let p=h[d],g=h[f];if(g.start<=p.start+p.count+1)p.count=Math.max(p.count,g.start+g.count-p.start);else++d,h[d]=g}h.length=d+1;for(let f=0,p=h.length;f<p;f++){let g=h[f];e.bufferSubData(c,g.start*u.BYTES_PER_ELEMENT,u,g.start,g.count)}l.clearUpdateRanges()}l.onUploadCallback()}function s(a){if(a.isInterleavedBufferAttribute)a=a.data;return t.get(a)}function r(a){if(a.isInterleavedBufferAttribute)a=a.data;let l=t.get(a);if(l)e.deleteBuffer(l.buffer),t.delete(a)}function o(a,l){if(a.isInterleavedBufferAttribute)a=a.data;if(a.isGLBufferAttribute){let u=t.get(a);if(!u||u.version<a.version)t.set(a,{buffer:a.buffer,type:a.type,bytesPerElement:a.elementSize,version:a.version});return}let c=t.get(a);if(c===void 0)t.set(a,n(a,l));else if(c.version<a.version){if(c.size!==a.array.byteLength)throw Error("THREE.WebGLAttributes: The size of the buffer attribute's array buffer does not match the original size. Resizing buffer attributes is not supported.");i(c.buffer,a,l),c.version=a.version}}return{get:s,remove:r,update:o}}var F_=`#ifdef USE_ALPHAHASH
	if ( diffuseColor.a < getAlphaHashThreshold( vPosition ) ) discard;
#endif`,B_=`#ifdef USE_ALPHAHASH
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
#endif`,H_=`#ifdef USE_ALPHAMAP
	diffuseColor.a *= texture2D( alphaMap, vAlphaMapUv ).g;
#endif`,k_=`#ifdef USE_ALPHAMAP
	uniform sampler2D alphaMap;
#endif`,z_=`#ifdef USE_ALPHATEST
	#ifdef ALPHA_TO_COVERAGE
	diffuseColor.a = smoothstep( alphaTest, alphaTest + fwidth( diffuseColor.a ), diffuseColor.a );
	if ( diffuseColor.a == 0.0 ) discard;
	#else
	if ( diffuseColor.a < alphaTest ) discard;
	#endif
#endif`,V_=`#ifdef USE_ALPHATEST
	uniform float alphaTest;
#endif`,G_=`#ifdef USE_AOMAP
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
#endif`,W_=`#ifdef USE_AOMAP
	uniform sampler2D aoMap;
	uniform float aoMapIntensity;
#endif`,X_=`#ifdef USE_BATCHING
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
#endif`,q_=`#ifdef USE_BATCHING
	mat4 batchingMatrix = getBatchingMatrix( getIndirectIndex( gl_DrawID ) );
#endif`,Y_=`vec3 transformed = vec3( position );
#ifdef USE_ALPHAHASH
	vPosition = vec3( position );
#endif`,Z_=`vec3 objectNormal = vec3( normal );
#ifdef USE_TANGENT
	vec3 objectTangent = vec3( tangent.xyz );
#endif`,$_=`float G_BlinnPhong_Implicit( ) {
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
} // validated`,j_=`#ifdef USE_IRIDESCENCE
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
#endif`,K_=`#ifdef USE_BUMPMAP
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
#endif`,J_=`#if NUM_CLIPPING_PLANES > 0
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
#endif`,Q_=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
	uniform vec4 clippingPlanes[ NUM_CLIPPING_PLANES ];
#endif`,e0=`#if NUM_CLIPPING_PLANES > 0
	varying vec3 vClipPosition;
#endif`,t0=`#if NUM_CLIPPING_PLANES > 0
	vClipPosition = - mvPosition.xyz;
#endif`,n0=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	diffuseColor *= vColor;
#endif`,i0=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
	varying vec4 vColor;
#endif`,s0=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	varying vec4 vColor;
#endif`,r0=`#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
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
#endif`,o0=`#define PI 3.141592653589793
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
} // validated`,a0=`vec3 transformedNormal = objectNormal;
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
#endif`,l0=`#ifdef USE_DISPLACEMENTMAP
	uniform sampler2D displacementMap;
	uniform float displacementScale;
	uniform float displacementBias;
#endif`,c0=`#ifdef USE_DISPLACEMENTMAP
	transformed += normalize( objectNormal ) * ( texture2D( displacementMap, vDisplacementMapUv ).x * displacementScale + displacementBias );
#endif`,u0=`#ifdef USE_EMISSIVEMAP
	vec4 emissiveColor = texture2D( emissiveMap, vEmissiveMapUv );
	#ifdef DECODE_VIDEO_TEXTURE_EMISSIVE
		emissiveColor = sRGBTransferEOTF( emissiveColor );
	#endif
	totalEmissiveRadiance *= emissiveColor.rgb;
#endif`,h0=`#ifdef USE_EMISSIVEMAP
	uniform sampler2D emissiveMap;
#endif`,d0="gl_FragColor = linearToOutputTexel( gl_FragColor );",f0=`vec4 LinearTransferOETF( in vec4 value ) {
	return value;
}
vec4 sRGBTransferEOTF( in vec4 value ) {
	return vec4( mix( pow( value.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ), value.rgb * 0.0773993808, vec3( lessThanEqual( value.rgb, vec3( 0.04045 ) ) ) ), value.a );
}
vec4 sRGBTransferOETF( in vec4 value ) {
	return vec4( mix( pow( value.rgb, vec3( 0.41666 ) ) * 1.055 - vec3( 0.055 ), value.rgb * 12.92, vec3( lessThanEqual( value.rgb, vec3( 0.0031308 ) ) ) ), value.a );
}`,p0=`#ifdef USE_ENVMAP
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
#endif`,m0=`#ifdef USE_ENVMAP
	uniform float envMapIntensity;
	uniform mat3 envMapRotation;
	uniform samplerCube envMap;
	#ifdef ENVMAP_TYPE_PMREM
		float roughnessToMip( const in float roughness ) {
			float r = clamp( roughness, 0.0, 1.0 );
			return ENVMAP_MAX_LOD * r * ( 2.0 - r );
		}
	#endif
#endif`,g0=`#ifdef USE_ENVMAP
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
#endif`,_0=`#ifdef USE_ENVMAP
	#if defined( USE_BUMPMAP ) || defined( USE_NORMALMAP ) || defined( PHONG ) || defined( LAMBERT )
		#define ENV_WORLDPOS
	#endif
	#ifdef ENV_WORLDPOS
		
		varying vec3 vWorldPosition;
	#else
		varying vec3 vReflect;
		uniform float refractionRatio;
	#endif
#endif`,x0=`#ifdef USE_ENVMAP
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
#endif`,y0=`#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
#endif`,v0=`#ifdef USE_FOG
	varying float vFogDepth;
#endif`,M0=`#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`,S0=`#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`,E0=`#ifdef USE_GRADIENTMAP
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
}`,b0=`#ifdef USE_LIGHTMAP
	uniform sampler2D lightMap;
	uniform float lightMapIntensity;
#endif`,T0=`LambertMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularStrength = specularStrength;`,w0=`varying vec3 vViewPosition;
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
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Lambert`,A0=`uniform bool receiveShadow;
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
#include <lightprobes_pars_fragment>`,R0=`#ifdef USE_ENVMAP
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
#endif`,C0=`ToonMaterial material;
material.diffuseColor = diffuseColor.rgb;`,P0=`varying vec3 vViewPosition;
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
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Toon`,I0=`BlinnPhongMaterial material;
material.diffuseColor = diffuseColor.rgb;
material.specularColor = specular;
material.specularShininess = shininess;
material.specularStrength = specularStrength;`,L0=`varying vec3 vViewPosition;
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
#define RE_IndirectDiffuse		RE_IndirectDiffuse_BlinnPhong`,N0=`PhysicalMaterial material;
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
#endif`,U0=`uniform sampler2D dfgLUT;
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
}`,D0=`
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
#endif`,O0=`#if defined( RE_IndirectDiffuse )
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
#endif`,F0=`#if defined( RE_IndirectDiffuse )
	#if defined( LAMBERT ) || defined( PHONG )
		irradiance += iblIrradiance;
	#endif
	RE_IndirectDiffuse( irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif
#if defined( RE_IndirectSpecular )
	RE_IndirectSpecular( radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif`,B0=`#if NUM_LIGHT_PROBE_GRIDS > 0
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
#endif`,H0=`#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
	gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2( vFragDepth ) * logDepthBufFC * 0.5;
#endif`,k0=`#if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
	uniform float logDepthBufFC;
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,z0=`#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
	varying float vFragDepth;
	varying float vIsPerspective;
#endif`,V0=`#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
	vFragDepth = 1.0 + gl_Position.w;
	vIsPerspective = float( isPerspectiveMatrix( projectionMatrix ) );
#endif`,G0=`#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	#ifdef DECODE_VIDEO_TEXTURE
		sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
	#endif
	diffuseColor *= sampledDiffuseColor;
#endif`,W0=`#ifdef USE_MAP
	uniform sampler2D map;
#endif`,X0=`#if defined( USE_MAP ) || defined( USE_ALPHAMAP )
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
#endif`,q0=`#if defined( USE_POINTS_UV )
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
#endif`,Y0=`float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
	vec4 texelMetalness = texture2D( metalnessMap, vMetalnessMapUv );
	metalnessFactor *= texelMetalness.b;
#endif`,Z0=`#ifdef USE_METALNESSMAP
	uniform sampler2D metalnessMap;
#endif`,$0=`#ifdef USE_INSTANCING_MORPH
	float morphTargetInfluences[ MORPHTARGETS_COUNT ];
	float morphTargetBaseInfluence = texelFetch( morphTexture, ivec2( 0, gl_InstanceID ), 0 ).r;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		morphTargetInfluences[i] =  texelFetch( morphTexture, ivec2( i + 1, gl_InstanceID ), 0 ).r;
	}
#endif`,j0=`#if defined( USE_MORPHCOLORS )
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
#endif`,K0=`#ifdef USE_MORPHNORMALS
	objectNormal *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) objectNormal += getMorph( gl_VertexID, i, 1 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,J0=`#ifdef USE_MORPHTARGETS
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
#endif`,Q0=`#ifdef USE_MORPHTARGETS
	transformed *= morphTargetBaseInfluence;
	for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
		if ( morphTargetInfluences[ i ] != 0.0 ) transformed += getMorph( gl_VertexID, i, 0 ).xyz * morphTargetInfluences[ i ];
	}
#endif`,ex=`float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;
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
vec3 nonPerturbedNormal = normal;`,tx=`#ifdef USE_NORMALMAP_OBJECTSPACE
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
#endif`,nx=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,ix=`#ifndef FLAT_SHADED
	varying vec3 vNormal;
	#ifdef USE_TANGENT
		varying vec3 vTangent;
		varying vec3 vBitangent;
	#endif
#endif`,sx=`#ifndef FLAT_SHADED
	vNormal = normalize( transformedNormal );
	#ifdef USE_TANGENT
		vTangent = normalize( transformedTangent );
		vBitangent = normalize( cross( vNormal, vTangent ) * tangent.w );
		#ifdef FLIP_SIDED
			vBitangent = - vBitangent;
		#endif
	#endif
#endif`,rx=`#ifdef USE_NORMALMAP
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
#endif`,ox=`#ifdef USE_CLEARCOAT
	vec3 clearcoatNormal = nonPerturbedNormal;
#endif`,ax=`#ifdef USE_CLEARCOAT_NORMALMAP
	vec3 clearcoatMapN = texture2D( clearcoatNormalMap, vClearcoatNormalMapUv ).xyz * 2.0 - 1.0;
	clearcoatMapN.xy *= clearcoatNormalScale;
	clearcoatNormal = normalize( tbn2 * clearcoatMapN );
#endif`,lx=`#ifdef USE_CLEARCOATMAP
	uniform sampler2D clearcoatMap;
#endif
#ifdef USE_CLEARCOAT_NORMALMAP
	uniform sampler2D clearcoatNormalMap;
	uniform vec2 clearcoatNormalScale;
#endif
#ifdef USE_CLEARCOAT_ROUGHNESSMAP
	uniform sampler2D clearcoatRoughnessMap;
#endif`,cx=`#ifdef USE_IRIDESCENCEMAP
	uniform sampler2D iridescenceMap;
#endif
#ifdef USE_IRIDESCENCE_THICKNESSMAP
	uniform sampler2D iridescenceThicknessMap;
#endif`,ux=`#ifdef OPAQUE
diffuseColor.a = 1.0;
#endif
#ifdef USE_TRANSMISSION
diffuseColor.a *= material.transmissionAlpha;
#endif
gl_FragColor = vec4( outgoingLight, diffuseColor.a );`,hx=`vec3 packNormalToRGB( const in vec3 normal ) {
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
}`,dx=`#ifdef PREMULTIPLIED_ALPHA
	gl_FragColor.rgb *= gl_FragColor.a;
#endif`,fx=`vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
	mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`,px=`#ifdef DITHERING
	gl_FragColor.rgb = dithering( gl_FragColor.rgb );
#endif`,mx=`#ifdef DITHERING
	vec3 dithering( vec3 color ) {
		float grid_position = rand( gl_FragCoord.xy );
		vec3 dither_shift_RGB = vec3( 0.25 / 255.0, -0.25 / 255.0, 0.25 / 255.0 );
		dither_shift_RGB = mix( 2.0 * dither_shift_RGB, -2.0 * dither_shift_RGB, grid_position );
		return color + dither_shift_RGB;
	}
#endif`,gx=`float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
	vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
	roughnessFactor *= texelRoughness.g;
#endif`,_x=`#ifdef USE_ROUGHNESSMAP
	uniform sampler2D roughnessMap;
#endif`,xx=`#if NUM_SPOT_LIGHT_COORDS > 0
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
#endif`,yx=`#if NUM_SPOT_LIGHT_COORDS > 0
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
#endif`,vx=`#if ( defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 0 || NUM_SUN_LIGHT_SHADOWS > 0 || NUM_POINT_LIGHT_SHADOWS > 0 ) ) || ( NUM_SPOT_LIGHT_COORDS > 0 )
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
#endif`,Mx=`float getShadowMask() {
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
}`,Sx=`#ifdef USE_SKINNING
	mat4 boneMatX = getBoneMatrix( skinIndex.x );
	mat4 boneMatY = getBoneMatrix( skinIndex.y );
	mat4 boneMatZ = getBoneMatrix( skinIndex.z );
	mat4 boneMatW = getBoneMatrix( skinIndex.w );
#endif`,Ex=`#ifdef USE_SKINNING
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
#endif`,bx=`#ifdef USE_SKINNING
	vec4 skinVertex = bindMatrix * vec4( transformed, 1.0 );
	vec4 skinned = vec4( 0.0 );
	skinned += boneMatX * skinVertex * skinWeight.x;
	skinned += boneMatY * skinVertex * skinWeight.y;
	skinned += boneMatZ * skinVertex * skinWeight.z;
	skinned += boneMatW * skinVertex * skinWeight.w;
	transformed = ( bindMatrixInverse * skinned ).xyz;
#endif`,Tx=`#ifdef USE_SKINNING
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
#endif`,wx=`float specularStrength;
#ifdef USE_SPECULARMAP
	vec4 texelSpecular = texture2D( specularMap, vSpecularMapUv );
	specularStrength = texelSpecular.r;
#else
	specularStrength = 1.0;
#endif`,Ax=`#ifdef USE_SPECULARMAP
	uniform sampler2D specularMap;
#endif`,Rx=`#if defined( TONE_MAPPING )
	gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif`,Cx=`#ifndef saturate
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
vec3 CustomToneMapping( vec3 color ) { return color; }`,Px=`#ifdef USE_TRANSMISSION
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
#endif`,Ix=`#ifdef USE_TRANSMISSION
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
#endif`,Lx=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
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
#endif`,Nx=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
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
#endif`,Ux=`#if defined( USE_UV ) || defined( USE_ANISOTROPY )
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
#endif`;var Dx=`#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
	vec4 worldPosition = vec4( transformed, 1.0 );
	#ifdef USE_BATCHING
		worldPosition = batchingMatrix * worldPosition;
	#endif
	#ifdef USE_INSTANCING
		worldPosition = instanceMatrix * worldPosition;
	#endif
	worldPosition = modelMatrix * worldPosition;
#endif`,Ox=`varying vec2 vUv;
uniform mat3 uvTransform;
void main() {
	vUv = ( uvTransform * vec3( uv, 1 ) ).xy;
	gl_Position = vec4( position.xy, 1.0, 1.0 );
}`,Fx=`uniform sampler2D t2D;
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
}`,Bx=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,Hx=`uniform float backgroundBlurriness;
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
}`,kx=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
	gl_Position.z = gl_Position.w;
}`,zx=`uniform samplerCube tCube;
uniform float tFlip;
uniform float opacity;
varying vec3 vWorldDirection;
void main() {
	vec4 texColor = textureCube( tCube, vec3( tFlip * vWorldDirection.x, vWorldDirection.yz ) );
	gl_FragColor = texColor;
	gl_FragColor.a *= opacity;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,Vx=`#include <common>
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
}`,Gx=`#if DEPTH_PACKING == 3200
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
}`,Wx=`#define DISTANCE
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
}`,Xx=`#define DISTANCE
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
}`,qx=`varying vec3 vWorldDirection;
#include <common>
void main() {
	vWorldDirection = transformDirection( position, modelMatrix );
	#include <begin_vertex>
	#include <project_vertex>
}`,Yx=`uniform sampler2D tEquirect;
varying vec3 vWorldDirection;
#include <common>
void main() {
	vec3 direction = normalize( vWorldDirection );
	vec2 sampleUV = equirectUv( direction );
	gl_FragColor = texture2D( tEquirect, sampleUV );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,Zx=`uniform float scale;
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
}`,$x=`uniform vec3 diffuse;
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
}`,jx=`#include <common>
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
}`,Kx=`uniform vec3 diffuse;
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
}`,Jx=`#define LAMBERT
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
}`,Qx=`#define LAMBERT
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
}`,ey=`#define MATCAP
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
}`,ty=`#define MATCAP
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
}`,ny=`#define NORMAL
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
}`,iy=`#define NORMAL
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
}`,sy=`#define PHONG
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
}`,ry=`#define PHONG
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
}`,oy=`#define STANDARD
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
}`,ay=`#define STANDARD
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
}`,ly=`#define TOON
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
}`,cy=`#define TOON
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
}`,uy=`uniform float size;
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
}`,hy=`uniform vec3 diffuse;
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
}`,dy=`#include <common>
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
}`,fy=`uniform vec3 color;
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
}`,py=`uniform float rotation;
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
}`,my=`uniform vec3 diffuse;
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
}`,it={alphahash_fragment:F_,alphahash_pars_fragment:B_,alphamap_fragment:H_,alphamap_pars_fragment:k_,alphatest_fragment:z_,alphatest_pars_fragment:V_,aomap_fragment:G_,aomap_pars_fragment:W_,batching_pars_vertex:X_,batching_vertex:q_,begin_vertex:Y_,beginnormal_vertex:Z_,bsdfs:$_,iridescence_fragment:j_,bumpmap_pars_fragment:K_,clipping_planes_fragment:J_,clipping_planes_pars_fragment:Q_,clipping_planes_pars_vertex:e0,clipping_planes_vertex:t0,color_fragment:n0,color_pars_fragment:i0,color_pars_vertex:s0,color_vertex:r0,common:o0,defaultnormal_vertex:a0,displacementmap_pars_vertex:l0,displacementmap_vertex:c0,emissivemap_fragment:u0,emissivemap_pars_fragment:h0,colorspace_fragment:d0,colorspace_pars_fragment:f0,envmap_fragment:p0,envmap_common_pars_fragment:m0,envmap_pars_fragment:g0,envmap_pars_vertex:_0,envmap_physical_pars_fragment:R0,envmap_vertex:x0,fog_vertex:y0,fog_pars_vertex:v0,fog_fragment:M0,fog_pars_fragment:S0,gradientmap_pars_fragment:E0,lightmap_pars_fragment:b0,lights_lambert_fragment:T0,lights_lambert_pars_fragment:w0,lights_pars_begin:A0,lights_toon_fragment:C0,lights_toon_pars_fragment:P0,lights_phong_fragment:I0,lights_phong_pars_fragment:L0,lights_physical_fragment:N0,lights_physical_pars_fragment:U0,lights_fragment_begin:D0,lights_fragment_maps:O0,lights_fragment_end:F0,lightprobes_pars_fragment:B0,logdepthbuf_fragment:H0,logdepthbuf_pars_fragment:k0,logdepthbuf_pars_vertex:z0,logdepthbuf_vertex:V0,map_fragment:G0,map_pars_fragment:W0,map_particle_fragment:X0,map_particle_pars_fragment:q0,metalnessmap_fragment:Y0,metalnessmap_pars_fragment:Z0,morphinstance_vertex:$0,morphcolor_vertex:j0,morphnormal_vertex:K0,morphtarget_pars_vertex:J0,morphtarget_vertex:Q0,normal_fragment_begin:ex,normal_fragment_maps:tx,normal_pars_fragment:nx,normal_pars_vertex:ix,normal_vertex:sx,normalmap_pars_fragment:rx,clearcoat_normal_fragment_begin:ox,clearcoat_normal_fragment_maps:ax,clearcoat_pars_fragment:lx,iridescence_pars_fragment:cx,opaque_fragment:ux,packing:hx,premultiplied_alpha_fragment:dx,project_vertex:fx,dithering_fragment:px,dithering_pars_fragment:mx,roughnessmap_fragment:gx,roughnessmap_pars_fragment:_x,shadowmap_pars_fragment:xx,shadowmap_pars_vertex:yx,shadowmap_vertex:vx,shadowmask_pars_fragment:Mx,skinbase_vertex:Sx,skinning_pars_vertex:Ex,skinning_vertex:bx,skinnormal_vertex:Tx,specularmap_fragment:wx,specularmap_pars_fragment:Ax,tonemapping_fragment:Rx,tonemapping_pars_fragment:Cx,transmission_fragment:Px,transmission_pars_fragment:Ix,uv_pars_fragment:Lx,uv_pars_vertex:Nx,uv_vertex:Ux,worldpos_vertex:Dx,background_vert:Ox,background_frag:Fx,backgroundCube_vert:Bx,backgroundCube_frag:Hx,cube_vert:kx,cube_frag:zx,depth_vert:Vx,depth_frag:Gx,distance_vert:Wx,distance_frag:Xx,equirect_vert:qx,equirect_frag:Yx,linedashed_vert:Zx,linedashed_frag:$x,meshbasic_vert:jx,meshbasic_frag:Kx,meshlambert_vert:Jx,meshlambert_frag:Qx,meshmatcap_vert:ey,meshmatcap_frag:ty,meshnormal_vert:ny,meshnormal_frag:iy,meshphong_vert:sy,meshphong_frag:ry,meshphysical_vert:oy,meshphysical_frag:ay,meshtoon_vert:ly,meshtoon_frag:cy,points_vert:uy,points_frag:hy,shadow_vert:dy,shadow_frag:fy,sprite_vert:py,sprite_frag:my},xe={common:{diffuse:{value:new Te(16777215)},opacity:{value:1},map:{value:null},mapTransform:{value:new ze},alphaMap:{value:null},alphaMapTransform:{value:new ze},alphaTest:{value:0}},specularmap:{specularMap:{value:null},specularMapTransform:{value:new ze}},envmap:{envMap:{value:null},envMapRotation:{value:new ze},reflectivity:{value:1},ior:{value:1.5},refractionRatio:{value:0.98},dfgLUT:{value:null}},aomap:{aoMap:{value:null},aoMapIntensity:{value:1},aoMapTransform:{value:new ze}},lightmap:{lightMap:{value:null},lightMapIntensity:{value:1},lightMapTransform:{value:new ze}},bumpmap:{bumpMap:{value:null},bumpMapTransform:{value:new ze},bumpScale:{value:1}},normalmap:{normalMap:{value:null},normalMapTransform:{value:new ze},normalScale:{value:new Fe(1,1)}},displacementmap:{displacementMap:{value:null},displacementMapTransform:{value:new ze},displacementScale:{value:1},displacementBias:{value:0}},emissivemap:{emissiveMap:{value:null},emissiveMapTransform:{value:new ze}},metalnessmap:{metalnessMap:{value:null},metalnessMapTransform:{value:new ze}},roughnessmap:{roughnessMap:{value:null},roughnessMapTransform:{value:new ze}},gradientmap:{gradientMap:{value:null}},fog:{fogDensity:{value:0.00025},fogNear:{value:1},fogFar:{value:2000},fogColor:{value:new Te(16777215)}},lights:{ambientLightColor:{value:[]},lightProbe:{value:[]},sunLights:{value:[],properties:{direction:{},color:{}}},sunLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},sunShadowMatrix:{value:[]},sunShadowCascade:{value:[]},directionalLights:{value:[],properties:{direction:{},color:{}}},directionalLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},directionalShadowMatrix:{value:[]},spotLights:{value:[],properties:{color:{},position:{},direction:{},distance:{},coneCos:{},penumbraCos:{},decay:{}}},spotLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{}}},spotLightMap:{value:[]},spotLightMatrix:{value:[]},pointLights:{value:[],properties:{color:{},position:{},decay:{},distance:{}}},pointLightShadows:{value:[],properties:{shadowIntensity:1,shadowBias:{},shadowNormalBias:{},shadowRadius:{},shadowMapSize:{},shadowCameraNear:{},shadowCameraFar:{}}},pointShadowMatrix:{value:[]},hemisphereLights:{value:[],properties:{direction:{},skyColor:{},groundColor:{}}},rectAreaLights:{value:[],properties:{color:{},position:{},width:{},height:{}}},ltc_1:{value:null},ltc_2:{value:null},probesSH:{value:[]},probesMin:{value:[]},probesMax:{value:[]},probesResolution:{value:[]}},points:{diffuse:{value:new Te(16777215)},opacity:{value:1},size:{value:1},scale:{value:1},map:{value:null},alphaMap:{value:null},alphaMapTransform:{value:new ze},alphaTest:{value:0},uvTransform:{value:new ze}},sprite:{diffuse:{value:new Te(16777215)},opacity:{value:1},center:{value:new Fe(0.5,0.5)},rotation:{value:0},map:{value:null},mapTransform:{value:new ze},alphaMap:{value:null},alphaMapTransform:{value:new ze},alphaTest:{value:0}}},ui={basic:{uniforms:pn([xe.common,xe.specularmap,xe.envmap,xe.aomap,xe.lightmap,xe.fog]),vertexShader:it.meshbasic_vert,fragmentShader:it.meshbasic_frag},lambert:{uniforms:pn([xe.common,xe.specularmap,xe.envmap,xe.aomap,xe.lightmap,xe.emissivemap,xe.bumpmap,xe.normalmap,xe.displacementmap,xe.fog,xe.lights,{emissive:{value:new Te(0)},envMapIntensity:{value:1}}]),vertexShader:it.meshlambert_vert,fragmentShader:it.meshlambert_frag},phong:{uniforms:pn([xe.common,xe.specularmap,xe.envmap,xe.aomap,xe.lightmap,xe.emissivemap,xe.bumpmap,xe.normalmap,xe.displacementmap,xe.fog,xe.lights,{emissive:{value:new Te(0)},specular:{value:new Te(1118481)},shininess:{value:30},envMapIntensity:{value:1}}]),vertexShader:it.meshphong_vert,fragmentShader:it.meshphong_frag},standard:{uniforms:pn([xe.common,xe.envmap,xe.aomap,xe.lightmap,xe.emissivemap,xe.bumpmap,xe.normalmap,xe.displacementmap,xe.roughnessmap,xe.metalnessmap,xe.fog,xe.lights,{emissive:{value:new Te(0)},roughness:{value:1},metalness:{value:0},envMapIntensity:{value:1}}]),vertexShader:it.meshphysical_vert,fragmentShader:it.meshphysical_frag},toon:{uniforms:pn([xe.common,xe.aomap,xe.lightmap,xe.emissivemap,xe.bumpmap,xe.normalmap,xe.displacementmap,xe.gradientmap,xe.fog,xe.lights,{emissive:{value:new Te(0)}}]),vertexShader:it.meshtoon_vert,fragmentShader:it.meshtoon_frag},matcap:{uniforms:pn([xe.common,xe.bumpmap,xe.normalmap,xe.displacementmap,xe.fog,{matcap:{value:null}}]),vertexShader:it.meshmatcap_vert,fragmentShader:it.meshmatcap_frag},points:{uniforms:pn([xe.points,xe.fog]),vertexShader:it.points_vert,fragmentShader:it.points_frag},dashed:{uniforms:pn([xe.common,xe.fog,{scale:{value:1},dashSize:{value:1},totalSize:{value:2}}]),vertexShader:it.linedashed_vert,fragmentShader:it.linedashed_frag},depth:{uniforms:pn([xe.common,xe.displacementmap]),vertexShader:it.depth_vert,fragmentShader:it.depth_frag},normal:{uniforms:pn([xe.common,xe.bumpmap,xe.normalmap,xe.displacementmap,{opacity:{value:1}}]),vertexShader:it.meshnormal_vert,fragmentShader:it.meshnormal_frag},sprite:{uniforms:pn([xe.sprite,xe.fog]),vertexShader:it.sprite_vert,fragmentShader:it.sprite_frag},background:{uniforms:{uvTransform:{value:new ze},t2D:{value:null},backgroundIntensity:{value:1}},vertexShader:it.background_vert,fragmentShader:it.background_frag},backgroundCube:{uniforms:{envMap:{value:null},backgroundBlurriness:{value:0},backgroundIntensity:{value:1},backgroundRotation:{value:new ze}},vertexShader:it.backgroundCube_vert,fragmentShader:it.backgroundCube_frag},cube:{uniforms:{tCube:{value:null},tFlip:{value:-1},opacity:{value:1}},vertexShader:it.cube_vert,fragmentShader:it.cube_frag},equirect:{uniforms:{tEquirect:{value:null}},vertexShader:it.equirect_vert,fragmentShader:it.equirect_frag},distance:{uniforms:pn([xe.common,xe.displacementmap,{referencePosition:{value:new A},nearDistance:{value:1},farDistance:{value:1000}}]),vertexShader:it.distance_vert,fragmentShader:it.distance_frag},shadow:{uniforms:pn([xe.lights,xe.fog,{color:{value:new Te(0)},opacity:{value:1}}]),vertexShader:it.shadow_vert,fragmentShader:it.shadow_frag}};ui.physical={uniforms:pn([ui.standard.uniforms,{clearcoat:{value:0},clearcoatMap:{value:null},clearcoatMapTransform:{value:new ze},clearcoatNormalMap:{value:null},clearcoatNormalMapTransform:{value:new ze},clearcoatNormalScale:{value:new Fe(1,1)},clearcoatRoughness:{value:0},clearcoatRoughnessMap:{value:null},clearcoatRoughnessMapTransform:{value:new ze},diffuseRoughness:{value:0},diffuseRoughnessMap:{value:null},diffuseRoughnessMapTransform:{value:new ze},dispersion:{value:0},retroreflectivity:{value:0},iridescence:{value:0},iridescenceMap:{value:null},iridescenceMapTransform:{value:new ze},iridescenceIOR:{value:1.3},iridescenceThicknessMinimum:{value:100},iridescenceThicknessMaximum:{value:400},iridescenceThicknessMap:{value:null},iridescenceThicknessMapTransform:{value:new ze},sheen:{value:0},sheenColor:{value:new Te(0)},sheenColorMap:{value:null},sheenColorMapTransform:{value:new ze},sheenRoughness:{value:1},sheenRoughnessMap:{value:null},sheenRoughnessMapTransform:{value:new ze},transmission:{value:0},transmissionMap:{value:null},transmissionMapTransform:{value:new ze},transmissionSamplerSize:{value:new Fe},transmissionSamplerMap:{value:null},thickness:{value:0},thicknessMap:{value:null},thicknessMapTransform:{value:new ze},attenuationDistance:{value:0},attenuationColor:{value:new Te(0)},specularColor:{value:new Te(1,1,1)},specularColorMap:{value:null},specularColorMapTransform:{value:new ze},specularIntensity:{value:1},specularIntensityMap:{value:null},specularIntensityMapTransform:{value:new ze},anisotropyVector:{value:new Fe},anisotropyMap:{value:null},anisotropyMapTransform:{value:new ze}}]),vertexShader:it.meshphysical_vert,fragmentShader:it.meshphysical_frag};var Da={r:0,b:0,g:0},gy=new Ce,Ff=new ze;Ff.set(-1,0,0,0,1,0,0,0,1);function _y(e,t,n,i,s,r){let o=new Te(0),a=s===!0?0:1,l,c,u=null,h=0,d=null;function f(E){let b=E.isScene===!0?E.background:null;if(b&&b.isTexture){let M=E.backgroundBlurriness>0;b=t.get(b,M)}return b}function p(E){let b=!1,M=f(E);if(M===null)m(o,a);else if(M&&M.isColor)m(M,1),b=!0;let T=e.xr.getEnvironmentBlendMode();if(T==="additive")n.buffers.color.setClear(0,0,0,1,r);else if(T==="alpha-blend")n.buffers.color.setClear(0,0,0,0,r);if(e.autoClear||b)n.buffers.depth.setTest(!0),n.buffers.depth.setMask(!0),n.buffers.color.setMask(!0),e.clear(e.autoClearColor,e.autoClearDepth,e.autoClearStencil)}function g(E,b){let M=f(b);if(M&&M.isCubeTexture){if(c===void 0)c=new Rt(new xr(1,1,1),new Qn({name:"BackgroundCubeMaterial",uniforms:Rs(ui.backgroundCube.uniforms),vertexShader:ui.backgroundCube.vertexShader,fragmentShader:ui.backgroundCube.fragmentShader,side:dn,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),c.geometry.deleteAttribute("normal"),c.geometry.deleteAttribute("uv"),c.onBeforeRender=function(T,S,x){this.matrixWorld.copyPosition(x.matrixWorld)},Object.defineProperty(c.material,"envMap",{get:function(){return this.uniforms.envMap.value}}),i.update(c);if(c.material.uniforms.envMap.value=M,c.material.uniforms.backgroundBlurriness.value=b.backgroundBlurriness,c.material.uniforms.backgroundIntensity.value=b.backgroundIntensity,c.material.uniforms.backgroundRotation.value.setFromMatrix4(gy.makeRotationFromEuler(b.backgroundRotation)).transpose(),M.isRenderTargetTexture===!1)c.material.uniforms.backgroundRotation.value.premultiply(Ff);if(c.material.toneMapped=st.getTransfer(M.colorSpace)!==Dt,u!==M||h!==M.version||d!==e.toneMapping)c.material.needsUpdate=!0,u=M,h=M.version,d=e.toneMapping;c.layers.enableAll(),E.unshift(c,c.geometry,c.material,0,0,null)}else if(M&&M.isTexture){if(l===void 0)l=new Rt(new io(2,2),new Qn({name:"BackgroundMaterial",uniforms:Rs(ui.background.uniforms),vertexShader:ui.background.vertexShader,fragmentShader:ui.background.fragmentShader,side:Zi,depthTest:!1,depthWrite:!1,fog:!1,allowOverride:!1})),l.geometry.deleteAttribute("normal"),Object.defineProperty(l.material,"map",{get:function(){return this.uniforms.t2D.value}}),i.update(l);if(l.material.uniforms.t2D.value=M,l.material.uniforms.backgroundIntensity.value=b.backgroundIntensity,l.material.toneMapped=st.getTransfer(M.colorSpace)!==Dt,M.matrixAutoUpdate===!0)M.updateMatrix();if(l.material.uniforms.uvTransform.value.copy(M.matrix),u!==M||h!==M.version||d!==e.toneMapping)l.material.needsUpdate=!0,u=M,h=M.version,d=e.toneMapping;l.layers.enableAll(),E.unshift(l,l.geometry,l.material,0,0,null)}}function m(E,b){E.getRGB(Da,qc(e)),n.buffers.color.setClear(Da.r,Da.g,Da.b,b,r)}function _(){if(c!==void 0)c.geometry.dispose(),c.material.dispose(),c=void 0;if(l!==void 0)l.geometry.dispose(),l.material.dispose(),l=void 0}return{getClearColor:function(){return o},setClearColor:function(E,b=1){o.set(E),a=b,m(o,a)},getClearAlpha:function(){return a},setClearAlpha:function(E){a=E,m(o,a)},render:p,addToRenderList:g,dispose:_}}function xy(e,t){let n=e.getParameter(e.MAX_VERTEX_ATTRIBS),i={},s=d(null),r=s,o=!1;function a(P,O,Z,I,J){let z=!1,B=h(P,I,Z,O);if(r!==B)r=B,c(r.object);if(z=f(P,I,Z,J),z)p(P,I,Z,J);if(J!==null)t.update(J,e.ELEMENT_ARRAY_BUFFER);if(z||o){if(o=!1,M(P,O,Z,I),J!==null)e.bindBuffer(e.ELEMENT_ARRAY_BUFFER,t.get(J).buffer)}}function l(){return e.createVertexArray()}function c(P){return e.bindVertexArray(P)}function u(P){return e.deleteVertexArray(P)}function h(P,O,Z,I){let J=I.wireframe===!0,z=i[O.id];if(z===void 0)z={},i[O.id]=z;let B=P.isInstancedMesh===!0?P.id:0,ae=z[B];if(ae===void 0)ae={},z[B]=ae;let X=ae[Z.id];if(X===void 0)X={},ae[Z.id]=X;let G=X[J];if(G===void 0)G=d(l()),X[J]=G;return G}function d(P){let O=[],Z=[],I=[];for(let J=0;J<n;J++)O[J]=0,Z[J]=0,I[J]=0;return{geometry:null,program:null,wireframe:!1,newAttributes:O,enabledAttributes:Z,attributeDivisors:I,object:P,attributes:{},index:null}}function f(P,O,Z,I){let J=r.attributes,z=O.attributes,B=0,ae=Z.getAttributes();for(let X in ae)if(ae[X].location>=0){let se=J[X],Me=z[X];if(Me===void 0){if(X==="instanceMatrix"&&P.instanceMatrix)Me=P.instanceMatrix;if(X==="instanceColor"&&P.instanceColor)Me=P.instanceColor}if(se===void 0)return!0;if(se.attribute!==Me)return!0;if(Me&&se.data!==Me.data)return!0;B++}if(r.attributesNum!==B)return!0;if(r.index!==I)return!0;return!1}function p(P,O,Z,I){let J={},z=O.attributes,B=0,ae=Z.getAttributes();for(let X in ae)if(ae[X].location>=0){let se=z[X];if(se===void 0){if(X==="instanceMatrix"&&P.instanceMatrix)se=P.instanceMatrix;if(X==="instanceColor"&&P.instanceColor)se=P.instanceColor}let Me={};if(Me.attribute=se,se&&se.data)Me.data=se.data;J[X]=Me,B++}r.attributes=J,r.attributesNum=B,r.index=I}function g(){let P=r.newAttributes;for(let O=0,Z=P.length;O<Z;O++)P[O]=0}function m(P){_(P,0)}function _(P,O){let Z=r.newAttributes,I=r.enabledAttributes,J=r.attributeDivisors;if(Z[P]=1,I[P]===0)e.enableVertexAttribArray(P),I[P]=1;if(J[P]!==O)e.vertexAttribDivisor(P,O),J[P]=O}function E(){let P=r.newAttributes,O=r.enabledAttributes;for(let Z=0,I=O.length;Z<I;Z++)if(O[Z]!==P[Z])e.disableVertexAttribArray(Z),O[Z]=0}function b(P,O,Z,I,J,z,B){if(B===!0)e.vertexAttribIPointer(P,O,Z,J,z);else e.vertexAttribPointer(P,O,Z,I,J,z)}function M(P,O,Z,I){g();let J=I.attributes,z=Z.getAttributes(),B=O.defaultAttributeValues;for(let ae in z){let X=z[ae];if(X.location>=0){let G=J[ae];if(G===void 0){if(ae==="instanceMatrix"&&P.instanceMatrix)G=P.instanceMatrix;if(ae==="instanceColor"&&P.instanceColor)G=P.instanceColor}if(G!==void 0){let se=G.normalized,Me=G.itemSize,ee=t.get(G);if(ee===void 0)continue;let{buffer:te,type:Ee,bytesPerElement:Pe}=ee,Ue=Ee===e.INT||Ee===e.UNSIGNED_INT||G.gpuType===jl;if(G.isInterleavedBufferAttribute){let we=G.data,ut=we.isInterleavedBuffer===!0?we.stride:we.itemSize,je=G.offset;if(we.isInstancedInterleavedBuffer||we.isInstancedBufferAttribute){for(let We=0;We<X.locationSize;We++)_(X.location+We,we.meshPerAttribute);if(P.isInstancedMesh!==!0&&I._maxInstanceCount===void 0)I._maxInstanceCount=we.meshPerAttribute*we.count}else for(let We=0;We<X.locationSize;We++)m(X.location+We);e.bindBuffer(e.ARRAY_BUFFER,te);for(let We=0;We<X.locationSize;We++)b(X.location+We,Me/X.locationSize,Ee,se,ut*Pe,(je+Me/X.locationSize*We)*Pe,Ue)}else{if(G.isInstancedBufferAttribute){for(let we=0;we<X.locationSize;we++)_(X.location+we,G.meshPerAttribute);if(P.isInstancedMesh!==!0&&I._maxInstanceCount===void 0)I._maxInstanceCount=G.meshPerAttribute*G.count}else for(let we=0;we<X.locationSize;we++)m(X.location+we);e.bindBuffer(e.ARRAY_BUFFER,te);for(let we=0;we<X.locationSize;we++)b(X.location+we,Me/X.locationSize,Ee,se,Me*Pe,Me/X.locationSize*we*Pe,Ue)}}else if(B!==void 0){let se=B[ae];if(se!==void 0)switch(se.length){case 2:e.vertexAttrib2fv(X.location,se);break;case 3:e.vertexAttrib3fv(X.location,se);break;case 4:e.vertexAttrib4fv(X.location,se);break;default:e.vertexAttrib1fv(X.location,se)}}}}E()}function T(){C();for(let P in i){let O=i[P];for(let Z in O){let I=O[Z];for(let J in I){let z=I[J];for(let B in z)u(z[B].object),delete z[B];delete I[J]}}delete i[P]}}function S(P){if(i[P.id]===void 0)return;let O=i[P.id];for(let Z in O){let I=O[Z];for(let J in I){let z=I[J];for(let B in z)u(z[B].object),delete z[B];delete I[J]}}delete i[P.id]}function x(P){for(let O in i){let Z=i[O];for(let I in Z){let J=Z[I];if(J[P.id]===void 0)continue;let z=J[P.id];for(let B in z)u(z[B].object),delete z[B];delete J[P.id]}}}function y(P){for(let O in i){let Z=i[O],I=P.isInstancedMesh===!0?P.id:0,J=Z[I];if(J===void 0)continue;for(let z in J){let B=J[z];for(let ae in B)u(B[ae].object),delete B[ae];delete J[z]}if(delete Z[I],Object.keys(Z).length===0)delete i[O]}}function C(){if(N(),o=!0,r===s)return;r=s,c(r.object)}function N(){s.geometry=null,s.program=null,s.wireframe=!1}return{setup:a,reset:C,resetDefaultState:N,dispose:T,releaseStatesOfGeometry:S,releaseStatesOfObject:y,releaseStatesOfProgram:x,initAttributes:g,enableAttribute:m,disableUnusedAttributes:E}}function yy(e,t,n){let i;function s(l){i=l}function r(l,c){e.drawArrays(i,l,c),n.update(c,i,1)}function o(l,c,u){if(u===0)return;e.drawArraysInstanced(i,l,c,u),n.update(c,i,u)}function a(l,c,u){if(u===0)return;t.get("WEBGL_multi_draw").multiDrawArraysWEBGL(i,l,0,c,0,u);let d=0;for(let f=0;f<u;f++)d+=c[f];n.update(d,i,1)}this.setMode=s,this.render=r,this.renderInstances=o,this.renderMultiDraw=a}function vy(e,t,n,i){let s;function r(){if(s!==void 0)return s;if(t.has("EXT_texture_filter_anisotropic")===!0){let x=t.get("EXT_texture_filter_anisotropic");s=e.getParameter(x.MAX_TEXTURE_MAX_ANISOTROPY_EXT)}else s=0;return s}function o(x){if(x!==jn&&i.convert(x)!==e.getParameter(e.IMPLEMENTATION_COLOR_READ_FORMAT))return!1;return!0}function a(x){let y=x===oi&&(t.has("EXT_color_buffer_half_float")||t.has("EXT_color_buffer_float"));if(x!==$n&&x!==Ai&&!y&&i.convert(x)!==e.getParameter(e.IMPLEMENTATION_COLOR_READ_TYPE))return!1;return!0}function l(x){if(x==="highp"){if(e.getShaderPrecisionFormat(e.VERTEX_SHADER,e.HIGH_FLOAT).precision>0&&e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.HIGH_FLOAT).precision>0)return"highp";x="mediump"}if(x==="mediump"){if(e.getShaderPrecisionFormat(e.VERTEX_SHADER,e.MEDIUM_FLOAT).precision>0&&e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.MEDIUM_FLOAT).precision>0)return"mediump"}return"lowp"}let c=n.precision!==void 0?n.precision:"highp",u=l(c);if(u!==c)He("WebGLRenderer:",c,"not supported, using",u,"instead."),c=u;let h=n.reversedDepthBuffer===!0&&t.has("EXT_clip_control"),d=n.logarithmicDepthBuffer===!0&&h===!1;if(n.reversedDepthBuffer===!0&&h===!1)He("WebGLRenderer: Unable to use reversed depth buffer due to missing EXT_clip_control extension. Fallback to default depth buffer.");if(n.logarithmicDepthBuffer===!0&&h===!0)He("WebGLRenderer: Logarithmic depth buffer is ignored when reversed depth buffer is enabled.");let f=e.getParameter(e.MAX_TEXTURE_IMAGE_UNITS),p=e.getParameter(e.MAX_VERTEX_TEXTURE_IMAGE_UNITS),g=e.getParameter(e.MAX_TEXTURE_SIZE),m=e.getParameter(e.MAX_CUBE_MAP_TEXTURE_SIZE),_=e.getParameter(e.MAX_VERTEX_ATTRIBS),E=e.getParameter(e.MAX_VERTEX_UNIFORM_VECTORS),b=e.getParameter(e.MAX_VARYING_VECTORS),M=e.getParameter(e.MAX_FRAGMENT_UNIFORM_VECTORS),T=e.getParameter(e.MAX_SAMPLES),S=e.getParameter(e.SAMPLES);return{isWebGL2:!0,getMaxAnisotropy:r,getMaxPrecision:l,textureFormatReadable:o,textureTypeReadable:a,precision:c,logarithmicDepthBuffer:d,reversedDepthBuffer:h,maxTextures:f,maxVertexTextures:p,maxTextureSize:g,maxCubemapSize:m,maxAttributes:_,maxVertexUniforms:E,maxVaryings:b,maxFragmentUniforms:M,maxSamples:T,samples:S}}function My(e){let t=this,n=null,i=0,s=!1,r=!1,o=new yn,a=new ze,l={value:null,needsUpdate:!1};this.uniform=l,this.numPlanes=0,this.numIntersection=0,this.init=function(h,d){let f=h.length!==0||d||i!==0||s;return s=d,i=h.length,f},this.beginShadows=function(){r=!0,u(null)},this.endShadows=function(){r=!1},this.setGlobalState=function(h,d){n=u(h,d,0)},this.setState=function(h,d,f){let{clippingPlanes:p,clipIntersection:g,clipShadows:m}=h,_=e.get(h);if(!s||p===null||p.length===0||r&&!m)if(r)u(null);else c();else{let E=r?0:i,b=E*4,M=_.clippingState||null;l.value=M,M=u(p,d,b,f);for(let T=0;T!==b;++T)M[T]=n[T];_.clippingState=M,this.numIntersection=g?this.numPlanes:0,this.numPlanes+=E}};function c(){if(l.value!==n)l.value=n,l.needsUpdate=i>0;t.numPlanes=i,t.numIntersection=0}function u(h,d,f,p){let g=h!==null?h.length:0,m=null;if(g!==0){if(m=l.value,p!==!0||m===null){let _=f+g*4,E=d.matrixWorldInverse;if(a.getNormalMatrix(E),m===null||m.length<_)m=new Float32Array(_);for(let b=0,M=f;b!==g;++b,M+=4)o.copy(h[b]).applyMatrix4(E,a),o.normal.toArray(m,M),m[M+3]=o.constant}l.value=m,l.needsUpdate=!0}return t.numPlanes=g,t.numIntersection=0,m}}class Ba extends Hn{constructor(e=1,t={}){super(e,e,t);this.isWebGLCubeRenderTarget=!0;let n={width:e,height:e,depth:1},i=[n,n,n,n,n,n];this.texture=new xa(i),this._setTextureOptions(t),this.texture.isRenderTargetTexture=!0}fromEquirectangularTexture(e,t){this.texture.type=t.type,this.texture.colorSpace=t.colorSpace,this.texture.generateMipmaps=t.generateMipmaps,this.texture.minFilter=t.minFilter,this.texture.magFilter=t.magFilter;let n={uniforms:{tEquirect:{value:null}},vertexShader:`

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
			`},i=new xr(5,5,5),s=new Qn({name:"CubemapFromEquirect",uniforms:Rs(n.uniforms),vertexShader:n.vertexShader,fragmentShader:n.fragmentShader,side:dn,blending:Es});s.uniforms.tEquirect.value=t;let r=new Rt(i,s),o=t.minFilter;if(t.minFilter===Rn)t.minFilter=rn;return new lo(1,10,this).update(e,r),t.minFilter=o,r.geometry.dispose(),r.material.dispose(),this}clear(e,t=!0,n=!0,i=!0){let s=e.getRenderTarget();for(let r=0;r<6;r++)e.setRenderTarget(this,r),e.clear(t,n,i);e.setRenderTarget(s)}}var mf=256,Sy=3,Ey=20,Bf=256,Hf=16,by=3,Ty=new A,wy=new Te;class Fa{constructor(e){this._renderer=e,this._cubeSize=0,this._sourceTarget=null,this._cubeCamera=new lo(1,10,null),this._boxMesh=new Rt(new xr(5,5,5),null),this._cubemapMaterial=null,this._equirectMaterial=null,this._blurMaterial=null,this._ggxMaterial=null,this._integrationMaterial=null}fromScene(e,t=0,n=0.1,i=100,s={}){let{size:r=256,position:o=Ty}=s,a=this._renderer;this._setSize(r);let l=this._allocateTarget(),c=this._getSourceTarget(!0);if(t>0)c.texture.mipmapsAutoUpdate=!1;let{autoClear:u,autoClearColor:h,autoClearDepth:d,autoClearStencil:f}=a,p=e.background;if(a.autoClear=!0,a.autoClearColor=!0,a.autoClearDepth=!0,a.autoClearStencil=!0,p===null)e.background=a.getClearColor(wy);let g=new lo(n,i,c);if(g.position.copy(o),g.update(a,e),a.autoClear=u,a.autoClearColor=h,a.autoClearDepth=d,a.autoClearStencil=f,e.background=p,t>0)c.texture.mipmapsAutoUpdate=!0,this._blur(l,t);return this._applyPMREM(l),l}fromEquirectangular(e,t=null){return this._fromTexture(e,t)}fromCubemap(e,t=null){return this._fromTexture(e,t)}compileCubemapShader(){if(this._cubemapMaterial===null)this._cubemapMaterial=xf(),this._compileMaterial(this._cubemapMaterial)}compileEquirectangularShader(){if(this._equirectMaterial===null)this._equirectMaterial=_f(),this._compileMaterial(this._equirectMaterial)}dispose(){if(this._sourceTarget!==null)this._sourceTarget.dispose();if(this._cubemapMaterial!==null)this._cubemapMaterial.dispose();if(this._equirectMaterial!==null)this._equirectMaterial.dispose();if(this._blurMaterial!==null)this._blurMaterial.dispose();if(this._ggxMaterial!==null)this._ggxMaterial.dispose();if(this._integrationMaterial!==null)this._integrationMaterial.dispose();this._boxMesh.geometry.dispose()}static lodToRoughness(e,t){return t>0?1-Math.sqrt(1-e/t):0}_setSize(e){this._cubeSize=Math.max(mf,zc(e))}_fromTexture(e,t){if(e.mapping===qr||e.mapping===hr)this._setSize(e.image.length===0?mf:e.image[0].width||e.image[0].image.width);else this._setSize(e.image.width/4);let n=t||this._allocateTarget();return this._textureToCubemap(e),this._applyPMREM(n),n}_allocateTarget(){let e=this._cubeSize,t=gf(e,!1,!1),n=Math.log2(e)-Sy;for(let i=0;i<=n;i++)t.texture.mipmaps.push({width:e>>i,height:e>>i});return t.texture.name="PMREM",t.texture.isPMREMTexture=!0,t}_getSourceTarget(e=!1){let t=this._cubeSize,n=this._sourceTarget;if(n===null||n.width!==t||e&&n.depthBuffer===!1){if(n!==null)n.dispose();this._sourceTarget=gf(t,!0,e)}return this._sourceTarget}_compileMaterial(e){this._boxMesh.material=e,this._renderer.compile(this._boxMesh,this._cubeCamera.children[0])}_renderCube(e,t,n){let i=this._boxMesh,s=this._cubeCamera;i.material=n,s.renderTarget=e,s.activeMipmapLevel=t;let r=e.width>>t;e.viewport.set(0,0,r,r),s.update(this._renderer,i),e.viewport.set(0,0,e.width,e.height)}_textureToCubemap(e){let t;if(e.mapping===qr||e.mapping===hr){if(this._cubemapMaterial===null)this._cubemapMaterial=xf();t=this._cubemapMaterial,t.uniforms.flipEnvMap.value=e.isRenderTargetTexture===!1?-1:1}else{if(this._equirectMaterial===null)this._equirectMaterial=_f();t=this._equirectMaterial}t.uniforms.envMap.value=e,this._renderCube(this._getSourceTarget(),0,t)}_applyPMREM(e){if(this._ggxMaterial===null)this._ggxMaterial=Ay(),this._integrationMaterial=Ry();let t=this._cubeSize,n=e.texture.mipmaps.length-1,i=this._ggxMaterial.uniforms;i.envMap.value=this._sourceTarget.texture;let s=this._integrationMaterial.uniforms;s.envMap.value=this._sourceTarget.texture,s.sourceLod.value=Math.log2(t/Hf);for(let r=0;r<=n;r++){let o=Fa.lodToRoughness(r,n);if(r>n-by)s.roughness.value=o,this._renderCube(e,r,this._integrationMaterial);else{let a=o>0?Math.log2(t)+0.5*Math.log2(6/(Bf*Math.pow(o,4)))+0.5:0;i.roughness.value=o,i.lodBias.value=a,this._renderCube(e,r,this._ggxMaterial)}}}_blur(e,t){if(this._blurMaterial===null)this._blurMaterial=Cy();let n=this._blurMaterial,i=n.uniforms,s=this._sourceTarget;i.sigma.value=Math.min(t,Math.PI)/Math.SQRT2,i.envMap.value=s.texture,this._renderCube(e,0,n),i.envMap.value=e.texture,this._renderCube(s,0,n)}}function gf(e,t,n){return new Ba(e,{minFilter:Rn,generateMipmaps:t,type:oi,colorSpace:Pn,depthBuffer:n})}function mo(e,t,n){return new Qn({name:e,uniforms:t,vertexShader:it.cube_vert,fragmentShader:n,side:dn,blending:Es,depthTest:!1,depthWrite:!1})}function Ay(){return mo("PMREMGGXConvolution",{envMap:{value:null},roughness:{value:0},lodBias:{value:0}},`

		#define GGX_SAMPLES ${Bf}u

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
	`)}function Ry(){return mo("PMREMGGXIntegration",{envMap:{value:null},roughness:{value:0},sourceLod:{value:0},sourceSize:{value:Hf}},`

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
	`)}function Cy(){return mo("PMREMSphericalGaussianBlur",{envMap:{value:null},sigma:{value:0}},`

		#define SAMPLES ${Ey}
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
	`)}function _f(){return mo("PMREMEquirectangularToCubemap",{envMap:{value:null}},`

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
	`)}function xf(){return mo("PMREMCubemapToCubemap",{envMap:{value:null},flipEnvMap:{value:-1}},`

		varying vec3 vWorldDirection;

		uniform samplerCube envMap;
		uniform float flipEnvMap;

		void main() {

			gl_FragColor = vec4( textureCube( envMap, vec3( flipEnvMap * vWorldDirection.x, vWorldDirection.yz ) ).rgb, 1.0 );

		}
	`)}function Py(e){let t=new WeakMap,n=new WeakMap,i=null;function s(d,f=!1){if(d===null||d===void 0)return null;if(f)return o(d);return r(d)}function r(d){if(d&&d.isTexture){let f=d.mapping;if(f===na||f===ia)if(t.has(d)){let p=t.get(d).texture;return a(p,d.mapping)}else{let p=d.image;if(p&&p.height>0){let g=new Ba(p.height);return g.fromEquirectangularTexture(e,d),t.set(d,g),d.addEventListener("dispose",c),a(g.texture,d.mapping)}else return null}}return d}function o(d){if(d&&d.isTexture&&d.isPMREMTexture!==!0){let f=d.mapping,p=f===na||f===ia,g=f===qr||f===hr;if(p||g){let m=n.get(d),_=m!==void 0?m.texture.pmremVersion:0;if(d.isRenderTargetTexture&&d.pmremVersion!==_){if(i===null)i=new Fa(e);return m=p?i.fromEquirectangular(d,m):i.fromCubemap(d,m),m.texture.pmremVersion=d.pmremVersion,n.set(d,m),m.texture}else if(m!==void 0)return m.texture;else{let E=d.image;if(p&&E&&E.height>0||g&&E&&l(E)){if(i===null)i=new Fa(e);return m=p?i.fromEquirectangular(d):i.fromCubemap(d),m.texture.pmremVersion=d.pmremVersion,n.set(d,m),d.addEventListener("dispose",u),m.texture}else return null}}}return d}function a(d,f){if(f===na)d.mapping=qr;else if(f===ia)d.mapping=hr;return d}function l(d){let f=0,p=6;for(let g=0;g<p;g++)if(d[g]!==void 0)f++;return f===p}function c(d){let f=d.target;f.removeEventListener("dispose",c);let p=t.get(f);if(p!==void 0)t.delete(f),p.dispose()}function u(d){let f=d.target;f.removeEventListener("dispose",u);let p=n.get(f);if(p!==void 0)n.delete(f),p.dispose()}function h(){if(t=new WeakMap,n=new WeakMap,i!==null)i.dispose(),i=null}return{get:s,dispose:h}}function Iy(e){let t={};function n(i){if(t[i]!==void 0)return t[i];let s=e.getExtension(i);return t[i]=s,s}return{has:function(i){return n(i)!==null},init:function(){n("EXT_color_buffer_float"),n("WEBGL_clip_cull_distance"),n("OES_texture_float_linear"),n("EXT_color_buffer_half_float"),n("WEBGL_multisampled_render_to_texture"),n("WEBGL_render_shared_exponent")},get:function(i){let s=n(i);if(s===null)vs("WebGLRenderer: "+i+" extension not supported.");return s}}}function Ly(e,t,n,i){let s={},r=new WeakMap,o=new FinalizationRegistry((p)=>delete s[p]);function a(p){l(p.target)}function l(p){if(p.index!==null)t.remove(p.index);for(let m in p.attributes)t.remove(p.attributes[m]);p.removeEventListener("dispose",a),delete s[p.id],o.unregister(p);let g=r.get(p);if(g)t.remove(g),r.delete(p);if(i.releaseStatesOfGeometry(p),p.isInstancedBufferGeometry===!0)delete p._maxInstanceCount;n.memory.geometries--}function c(p,g){if(s[g.id]!==void 0)return g;return g.addEventListener("dispose",a),s[g.id]=new WeakRef(g),o.register(g,g.id,g),n.memory.geometries++,g}function u(p){let g=p.attributes;for(let m in g)t.update(g[m],e.ARRAY_BUFFER)}function h(p){let g=p.index,m=p.attributes.position,_=0;if(m===void 0)return;let E=g!==null?g.array.length:m.array.length/3-1,M=new(m.count>=65535?fa:da)(Math.ceil(E/3)*6,1),T=M.array;if(g!==null){let x=g.array;_=g.version;for(let y=0,C=0;y<E;y+=3){let N=x[y+0],P=x[y+1],O=x[y+2];T[C++]=N,T[C++]=P,T[C++]=P,T[C++]=O,T[C++]=O,T[C++]=N}}else{_=m.version;for(let x=0,y=0;x<E;x+=3){let C=x+0,N=x+1,P=x+2;T[y++]=C,T[y++]=N,T[y++]=N,T[y++]=P,T[y++]=P,T[y++]=C}}M.version=_;let S=r.get(p);if(S)t.remove(S);r.set(p,M)}function d(p){let g=r.get(p);if(g){let m=p.index;if(m!==null){if(g.version<m.version)h(p)}}else h(p);return r.get(p)}function f(){for(let p in s){let g=s[p].deref();if(g!==void 0)l(g)}}return{get:c,update:u,getWireframeAttribute:d,dispose:f}}function Ny(e,t,n){let i;function s(h){i=h}let r,o;function a(h){r=h.type,o=h.bytesPerElement}function l(h,d){e.drawElements(i,d,r,h*o),n.update(d,i,1)}function c(h,d,f){if(f===0)return;e.drawElementsInstanced(i,d,r,h*o,f),n.update(d,i,f)}function u(h,d,f){if(f===0)return;t.get("WEBGL_multi_draw").multiDrawElementsWEBGL(i,d,0,r,h,0,f);let g=0;for(let m=0;m<f;m++)g+=d[m];n.update(g,i,1)}this.setMode=s,this.setIndex=a,this.render=l,this.renderInstances=c,this.renderMultiDraw=u}function Uy(e){let t={geometries:0,textures:0},n={frame:0,calls:0,triangles:0,points:0,lines:0};function i(r,o,a){switch(n.calls++,o){case e.TRIANGLES:n.triangles+=a*(r/3);break;case e.LINES:n.lines+=a*(r/2);break;case e.LINE_STRIP:n.lines+=a*(r-1);break;case e.LINE_LOOP:n.lines+=a*r;break;case e.POINTS:n.points+=a*r;break;default:Ze("WebGLInfo: Unknown draw mode:",o);break}}function s(){n.calls=0,n.triangles=0,n.points=0,n.lines=0}return{memory:t,render:n,programs:null,autoReset:!0,reset:s,update:i}}function Dy(e,t,n){let i=new WeakMap,s=new It;function r(o,a,l){let c=o.morphTargetInfluences,u=a.morphAttributes.position||a.morphAttributes.normal||a.morphAttributes.color,h=u!==void 0?u.length:0,d=i.get(a);if(d===void 0||d.count!==h){let C=function(){x.dispose(),i.delete(a),a.removeEventListener("dispose",C)};if(d!==void 0)d.texture.dispose();let f=a.morphAttributes.position!==void 0,p=a.morphAttributes.normal!==void 0,g=a.morphAttributes.color!==void 0,m=a.morphAttributes.position||[],_=a.morphAttributes.normal||[],E=a.morphAttributes.color||[],b=0;if(f===!0)b=1;if(p===!0)b=2;if(g===!0)b=3;let M=a.attributes.position.count*b,T=1;if(M>t.maxTextureSize)T=Math.ceil(M/t.maxTextureSize),M=t.maxTextureSize;let S=new Float32Array(M*T*4*h),x=new ha(S,M,T,h);x.type=Ai,x.needsUpdate=!0;let y=b*4;for(let N=0;N<h;N++){let P=m[N],O=_[N],Z=E[N],I=M*T*4*N;for(let J=0;J<P.count;J++){let z=J*y;if(f===!0)s.fromBufferAttribute(P,J),S[I+z+0]=s.x,S[I+z+1]=s.y,S[I+z+2]=s.z,S[I+z+3]=0;if(p===!0)s.fromBufferAttribute(O,J),S[I+z+4]=s.x,S[I+z+5]=s.y,S[I+z+6]=s.z,S[I+z+7]=0;if(g===!0)s.fromBufferAttribute(Z,J),S[I+z+8]=s.x,S[I+z+9]=s.y,S[I+z+10]=s.z,S[I+z+11]=Z.itemSize===4?s.w:1}}d={count:h,texture:x,size:new Fe(M,T)},i.set(a,d),a.addEventListener("dispose",C)}if(o.isInstancedMesh===!0&&o.morphTexture!==null)l.getUniforms().setValue(e,"morphTexture",o.morphTexture,n);else{let f=0;for(let g=0;g<c.length;g++)f+=c[g];let p=a.morphTargetsRelative?1:1-f;l.getUniforms().setValue(e,"morphTargetBaseInfluence",p),l.getUniforms().setValue(e,"morphTargetInfluences",c)}l.getUniforms().setValue(e,"morphTargetsTexture",d.texture,n),l.getUniforms().setValue(e,"morphTargetsTextureSize",d.size)}return{update:r}}function Oy(e,t,n,i,s){let r=new WeakMap;function o(c){let u=s.render.frame,h=c.geometry,d=t.get(c,h);if(r.get(d)!==u)t.update(d),r.set(d,u);if(c.isInstancedMesh){if(c.hasEventListener("dispose",l)===!1)c.addEventListener("dispose",l);if(r.get(c)!==u){if(n.update(c.instanceMatrix,e.ARRAY_BUFFER),c.instanceColor!==null)n.update(c.instanceColor,e.ARRAY_BUFFER);r.set(c,u)}}if(c.isSkinnedMesh){let f=c.skeleton;if(r.get(f)!==u)f.update(),r.set(f,u)}return d}function a(){r=new WeakMap}function l(c){let u=c.target;if(u.removeEventListener("dispose",l),i.releaseStatesOfObject(u),n.remove(u.instanceMatrix),u.instanceColor!==null)n.remove(u.instanceColor)}return{update:o,dispose:a}}var Fy={[Gl]:"LINEAR_TONE_MAPPING",[Wl]:"REINHARD_TONE_MAPPING",[Xl]:"CINEON_TONE_MAPPING",[ql]:"ACES_FILMIC_TONE_MAPPING",[Zl]:"AGX_TONE_MAPPING",[$l]:"NEUTRAL_TONE_MAPPING",[Yl]:"CUSTOM_TONE_MAPPING"};function By(e,t,n,i,s,r){let o=new Hn(t,n,{type:e,depthBuffer:s,stencilBuffer:r,samples:i?4:0,storeMultisampledDepthBuffer:!1,storeMultisampledStencilBuffer:!1,resolveDepthBuffer:!1,resolveStencilBuffer:!1}),a=null,l=null,c=null,u=new $e;u.setAttribute("position",new vt([-1,3,0,-1,-1,0,3,-1,0],3)),u.setAttribute("uv",new vt([0,2,0,0,2,0],2));let h=new Yc({uniforms:{tDiffuse:{value:null}},vertexShader:`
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
			}`,depthTest:!1,depthWrite:!1}),d=new Rt(u,h),f=new yr(-1,1,1,-1,0,1),p=null,g=null,m=!1,_,E=null,b=[],M=!1;this.setSize=function(T,S){if(o.setSize(T,S),a!==null)a.setSize(T,S);if(l!==null)l.setSize(T,S);for(let x=0;x<b.length;x++){let y=b[x];if(y.setSize)y.setSize(T,S)}},this.setEffects=function(T){b=T,M=b.length>0&&b[0].isRenderPass===!0;let{width:S,height:x}=o;if(b.length>0&&a===null)a=new Hn(S,x,{type:oi,depthBuffer:!1,stencilBuffer:!1}),l=new Hn(S,x,{type:oi,depthBuffer:!1,stencilBuffer:!1});let y=s===!0&&b.some((C)=>C.needsDepthTexture===!0);if(y!==(o.depthTexture!==null)){if(y===!0&&c===null){if(c=new is(S,x),r===!0)c.format=Qi,c.type=bs}o.dispose(),o.depthTexture=y?c:null,o.resolveDepthBuffer=y,o.storeMultisampledDepthBuffer=y}for(let C=0;C<b.length;C++){let N=b[C];if(N.setSize)N.setSize(S,x);if(y&&N.needsDepthTexture===!0&&N.setDepthTexture)N.setDepthTexture(c)}},this.begin=function(T,S){if(m)return!1;if(T.toneMapping===ri&&b.length===0)return!1;if(E=S,S!==null){let{width:x,height:y}=S;if(o.width!==x||o.height!==y)this.setSize(x,y)}if(M===!1)T.setRenderTarget(o);return _=T.toneMapping,T.toneMapping=ri,!0},this.hasRenderPass=function(){return M},this.end=function(T,S){T.toneMapping=_,m=!0;let x=o,y=a;for(let C=0;C<b.length;C++){let N=b[C];if(N.enabled===!1)continue;if(N.render(T,y,x,S),N.needsSwap!==!1)x=y,y=y===a?l:a}if(p!==T.outputColorSpace||g!==T.toneMapping){if(p=T.outputColorSpace,g=T.toneMapping,h.defines={},st.getTransfer(p)===Dt)h.defines.SRGB_TRANSFER="";let C=Fy[g];if(C)h.defines[C]="";h.needsUpdate=!0}h.uniforms.tDiffuse.value=x.texture,T.setRenderTarget(E),T.render(d,f),E=null,m=!1},this.isCompositing=function(){return m},this.dispose=function(){if(o.dispose(),a!==null)a.dispose();if(l!==null)l.dispose();u.dispose(),h.dispose()}}var kf=new Xt,zf=new is(1,1),Vf=new va(1),Gf=new ha,Wf=new Xc,Xf=new xa,yf=[],vf=[],Mf=new Float32Array(16),Sf=new Float32Array(9),Ef=new Float32Array(4);function Mr(e,t,n){let i=e[0];if(i<=0||i>0)return e;let s=t*n,r=yf[s];if(r===void 0)r=new Float32Array(s),yf[s]=r;if(t!==0){i.toArray(r,0);for(let o=1,a=0;o!==t;++o)a+=n,e[o].toArray(r,a)}return r}function Kt(e,t){if(e.length!==t.length)return!1;for(let n=0,i=e.length;n<i;n++)if(e[n]!==t[n])return!1;return!0}function Jt(e,t){for(let n=0,i=t.length;n<i;n++)e[n]=t[n]}function Ha(e,t){let n=vf[t];if(n===void 0)n=new Int32Array(t),vf[t]=n;for(let i=0;i!==t;++i)n[i]=e.allocateTextureUnit();return n}function Hy(e,t){let n=this.cache;if(n[0]===t)return;e.uniform1f(this.addr,t),n[0]=t}function ky(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y)e.uniform2f(this.addr,t.x,t.y),n[0]=t.x,n[1]=t.y}else{if(Kt(n,t))return;e.uniform2fv(this.addr,t),Jt(n,t)}}function zy(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z)e.uniform3f(this.addr,t.x,t.y,t.z),n[0]=t.x,n[1]=t.y,n[2]=t.z}else if(t.r!==void 0){if(n[0]!==t.r||n[1]!==t.g||n[2]!==t.b)e.uniform3f(this.addr,t.r,t.g,t.b),n[0]=t.r,n[1]=t.g,n[2]=t.b}else{if(Kt(n,t))return;e.uniform3fv(this.addr,t),Jt(n,t)}}function Vy(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z||n[3]!==t.w)e.uniform4f(this.addr,t.x,t.y,t.z,t.w),n[0]=t.x,n[1]=t.y,n[2]=t.z,n[3]=t.w}else{if(Kt(n,t))return;e.uniform4fv(this.addr,t),Jt(n,t)}}function Gy(e,t){let n=this.cache,i=t.elements;if(i===void 0){if(Kt(n,t))return;e.uniformMatrix2fv(this.addr,!1,t),Jt(n,t)}else{if(Kt(n,i))return;Ef.set(i),e.uniformMatrix2fv(this.addr,!1,Ef),Jt(n,i)}}function Wy(e,t){let n=this.cache,i=t.elements;if(i===void 0){if(Kt(n,t))return;e.uniformMatrix3fv(this.addr,!1,t),Jt(n,t)}else{if(Kt(n,i))return;Sf.set(i),e.uniformMatrix3fv(this.addr,!1,Sf),Jt(n,i)}}function Xy(e,t){let n=this.cache,i=t.elements;if(i===void 0){if(Kt(n,t))return;e.uniformMatrix4fv(this.addr,!1,t),Jt(n,t)}else{if(Kt(n,i))return;Mf.set(i),e.uniformMatrix4fv(this.addr,!1,Mf),Jt(n,i)}}function qy(e,t){let n=this.cache;if(n[0]===t)return;e.uniform1i(this.addr,t),n[0]=t}function Yy(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y)e.uniform2i(this.addr,t.x,t.y),n[0]=t.x,n[1]=t.y}else{if(Kt(n,t))return;e.uniform2iv(this.addr,t),Jt(n,t)}}function Zy(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z)e.uniform3i(this.addr,t.x,t.y,t.z),n[0]=t.x,n[1]=t.y,n[2]=t.z}else{if(Kt(n,t))return;e.uniform3iv(this.addr,t),Jt(n,t)}}function $y(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z||n[3]!==t.w)e.uniform4i(this.addr,t.x,t.y,t.z,t.w),n[0]=t.x,n[1]=t.y,n[2]=t.z,n[3]=t.w}else{if(Kt(n,t))return;e.uniform4iv(this.addr,t),Jt(n,t)}}function jy(e,t){let n=this.cache;if(n[0]===t)return;e.uniform1ui(this.addr,t),n[0]=t}function Ky(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y)e.uniform2ui(this.addr,t.x,t.y),n[0]=t.x,n[1]=t.y}else{if(Kt(n,t))return;e.uniform2uiv(this.addr,t),Jt(n,t)}}function Jy(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z)e.uniform3ui(this.addr,t.x,t.y,t.z),n[0]=t.x,n[1]=t.y,n[2]=t.z}else{if(Kt(n,t))return;e.uniform3uiv(this.addr,t),Jt(n,t)}}function Qy(e,t){let n=this.cache;if(t.x!==void 0){if(n[0]!==t.x||n[1]!==t.y||n[2]!==t.z||n[3]!==t.w)e.uniform4ui(this.addr,t.x,t.y,t.z,t.w),n[0]=t.x,n[1]=t.y,n[2]=t.z,n[3]=t.w}else{if(Kt(n,t))return;e.uniform4uiv(this.addr,t),Jt(n,t)}}function ka(e){if(e.version===0)e.compareFunction=Oc,e.needsUpdate=!0;return e}function ev(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;let r;if(this.type===e.SAMPLER_2D_SHADOW)r=ka(zf);else r=kf;n.setTexture2D(t||r,s)}function tv(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;n.setTexture3D(t||Wf,s)}function nv(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;let r;if(this.type===e.SAMPLER_CUBE_SHADOW)r=ka(Vf);else r=Xf;n.setTextureCube(t||r,s)}function iv(e,t,n){let i=this.cache,s=n.allocateTextureUnit();if(i[0]!==s)e.uniform1i(this.addr,s),i[0]=s;n.setTexture2DArray(t||Gf,s)}function sv(e){switch(e){case 5126:return Hy;case 35664:return ky;case 35665:return zy;case 35666:return Vy;case 35674:return Gy;case 35675:return Wy;case 35676:return Xy;case 5124:case 35670:return qy;case 35667:case 35671:return Yy;case 35668:case 35672:return Zy;case 35669:case 35673:return $y;case 5125:return jy;case 36294:return Ky;case 36295:return Jy;case 36296:return Qy;case 35678:case 36198:case 36298:case 36306:case 35682:return ev;case 35679:case 36299:case 36307:return tv;case 35680:case 36300:case 36308:case 36293:return nv;case 36289:case 36303:case 36311:case 36292:return iv}}function rv(e,t){e.uniform1fv(this.addr,t)}function ov(e,t){let n=Mr(t,this.size,2);e.uniform2fv(this.addr,n)}function av(e,t){let n=Mr(t,this.size,3);e.uniform3fv(this.addr,n)}function lv(e,t){let n=Mr(t,this.size,4);e.uniform4fv(this.addr,n)}function cv(e,t){let n=Mr(t,this.size,4);e.uniformMatrix2fv(this.addr,!1,n)}function uv(e,t){let n=Mr(t,this.size,9);e.uniformMatrix3fv(this.addr,!1,n)}function hv(e,t){let n=Mr(t,this.size,16);e.uniformMatrix4fv(this.addr,!1,n)}function dv(e,t){e.uniform1iv(this.addr,t)}function fv(e,t){e.uniform2iv(this.addr,t)}function pv(e,t){e.uniform3iv(this.addr,t)}function mv(e,t){e.uniform4iv(this.addr,t)}function gv(e,t){e.uniform1uiv(this.addr,t)}function _v(e,t){e.uniform2uiv(this.addr,t)}function xv(e,t){e.uniform3uiv(this.addr,t)}function yv(e,t){e.uniform4uiv(this.addr,t)}function vv(e,t,n){let i=this.cache,s=t.length,r=Ha(n,s);if(!Kt(i,r))e.uniform1iv(this.addr,r),Jt(i,r);let o;if(this.type===e.SAMPLER_2D_SHADOW)o=ka(zf);else o=kf;for(let a=0;a!==s;++a)n.setTexture2D(t[a]||o,r[a])}function Mv(e,t,n){let i=this.cache,s=t.length,r=Ha(n,s);if(!Kt(i,r))e.uniform1iv(this.addr,r),Jt(i,r);for(let o=0;o!==s;++o)n.setTexture3D(t[o]||Wf,r[o])}function Sv(e,t,n){let i=this.cache,s=t.length,r=Ha(n,s);if(!Kt(i,r))e.uniform1iv(this.addr,r),Jt(i,r);let o;if(this.type===e.SAMPLER_CUBE_SHADOW)o=ka(Vf);else o=Xf;for(let a=0;a!==s;++a)n.setTextureCube(t[a]||o,r[a])}function Ev(e,t,n){let i=this.cache,s=t.length,r=Ha(n,s);if(!Kt(i,r))e.uniform1iv(this.addr,r),Jt(i,r);for(let o=0;o!==s;++o)n.setTexture2DArray(t[o]||Gf,r[o])}function bv(e){switch(e){case 5126:return rv;case 35664:return ov;case 35665:return av;case 35666:return lv;case 35674:return cv;case 35675:return uv;case 35676:return hv;case 5124:case 35670:return dv;case 35667:case 35671:return fv;case 35668:case 35672:return pv;case 35669:case 35673:return mv;case 5125:return gv;case 36294:return _v;case 36295:return xv;case 36296:return yv;case 35678:case 36198:case 36298:case 36306:case 35682:return vv;case 35679:case 36299:case 36307:return Mv;case 35680:case 36300:case 36308:case 36293:return Sv;case 36289:case 36303:case 36311:case 36292:return Ev}}class qf{constructor(e,t,n){this.id=e,this.addr=n,this.cache=[],this.type=t.type,this.setValue=sv(t.type)}}class Yf{constructor(e,t,n){this.id=e,this.addr=n,this.cache=[],this.type=t.type,this.size=t.size,this.setValue=bv(t.type)}}class Zf{constructor(e){this.id=e,this.seq=[],this.map={}}setValue(e,t,n){let i=this.seq;for(let s=0,r=i.length;s!==r;++s){let o=i[s];o.setValue(e,t[o.id],n)}}}var ou=/(\w+)(\])?(\[|\.)?/g;function bf(e,t){e.seq.push(t),e.map[t.id]=t}function Tv(e,t,n){let i=e.name,s=i.length;ou.lastIndex=0;while(!0){let r=ou.exec(i),o=ou.lastIndex,a=r[1],l=r[2]==="]",c=r[3];if(l)a=a|0;if(c===void 0||c==="["&&o+2===s){bf(n,c===void 0?new qf(a,e,t):new Yf(a,e,t));break}else{let h=n.map[a];if(h===void 0)h=new Zf(a),bf(n,h);n=h}}}class po{constructor(e,t){this.seq=[],this.map={};let n=e.getProgramParameter(t,e.ACTIVE_UNIFORMS);for(let r=0;r<n;++r){let o=e.getActiveUniform(t,r),a=e.getUniformLocation(t,o.name);Tv(o,a,this)}let i=[],s=[];for(let r of this.seq)if(r.type===e.SAMPLER_2D_SHADOW||r.type===e.SAMPLER_CUBE_SHADOW||r.type===e.SAMPLER_2D_ARRAY_SHADOW)i.push(r);else s.push(r);if(i.length>0)this.seq=i.concat(s)}setValue(e,t,n,i){let s=this.map[t];if(s!==void 0)s.setValue(e,n,i)}setOptional(e,t,n){let i=t[n];if(i!==void 0)this.setValue(e,n,i)}static upload(e,t,n,i){for(let s=0,r=t.length;s!==r;++s){let o=t[s],a=n[o.id];if(a.needsUpdate!==!1)o.setValue(e,a.value,i)}}static seqWithValue(e,t){let n=[];for(let i=0,s=e.length;i!==s;++i){let r=e[i];if(r.id in t)n.push(r)}return n}}function Tf(e,t,n){let i=e.createShader(t);return e.shaderSource(i,n),e.compileShader(i),i}var wv=37297,Av=0;function Rv(e,t){let n=e.split(`
`),i=[],s=Math.max(t-6,0),r=Math.min(t+6,n.length);for(let o=s;o<r;o++){let a=o+1;i.push(`${a===t?">":" "} ${a}: ${n[o]}`)}return i.join(`
`)}var wf=new ze;function Cv(e){st._getMatrix(wf,st.workingColorSpace,e);let t=`mat3( ${wf.elements.map((n)=>n.toFixed(4))} )`;switch(st.getTransfer(e)){case Nc:return[t,"LinearTransferOETF"];case Dt:return[t,"sRGBTransferOETF"];default:return He("WebGLProgram: Unsupported color space: ",e),[t,"LinearTransferOETF"]}}function Af(e,t,n){let i=e.getShaderParameter(t,e.COMPILE_STATUS),r=(e.getShaderInfoLog(t)||"").trim();if(i&&r==="")return"";let o=/ERROR: 0:(\d+)/.exec(r);if(o){let a=parseInt(o[1]);return n.toUpperCase()+`

`+r+`

`+Rv(e.getShaderSource(t),a)}else return r}function Pv(e,t){let n=Cv(t);return[`vec4 ${e}( vec4 value ) {`,`	return ${n[1]}( vec4( ${n[0]} * value.rgb, value.a ) );`,"}"].join(`
`)}var Iv={[Gl]:"Linear",[Wl]:"Reinhard",[Xl]:"Cineon",[ql]:"ACESFilmic",[Zl]:"AgX",[$l]:"Neutral",[Yl]:"Custom"};function Lv(e,t){let n=Iv[t];if(n===void 0)return He("WebGLProgram: Unsupported toneMapping:",t),"vec3 "+e+"( vec3 color ) { return LinearToneMapping( color ); }";return"vec3 "+e+"( vec3 color ) { return "+n+"ToneMapping( color ); }"}var Oa=new A;function Nv(){st.getLuminanceCoefficients(Oa);let e=Oa.x.toFixed(4),t=Oa.y.toFixed(4),n=Oa.z.toFixed(4);return["float luminance( const in vec3 rgb ) {",`	const vec3 weights = vec3( ${e}, ${t}, ${n} );`,"\treturn dot( weights, rgb );","}"].join(`
`)}function Uv(e){return[e.extensionClipCullDistance?"#extension GL_ANGLE_clip_cull_distance : require":"",e.extensionMultiDraw?"#extension GL_ANGLE_multi_draw : require":""].filter(fo).join(`
`)}function Dv(e){let t=[];for(let n in e){let i=e[n];if(i===!1)continue;t.push("#define "+n+" "+i)}return t.join(`
`)}function Ov(e,t){let n={},i=e.getProgramParameter(t,e.ACTIVE_ATTRIBUTES);for(let s=0;s<i;s++){let r=e.getActiveAttrib(t,s),o=r.name,a=1;if(r.type===e.FLOAT_MAT2)a=2;if(r.type===e.FLOAT_MAT3)a=3;if(r.type===e.FLOAT_MAT4)a=4;n[o]={type:r.type,location:e.getAttribLocation(t,o),locationSize:a}}return n}function fo(e){return e!==""}function Rf(e,t){let n=t.numSpotLightShadows+t.numSpotLightMaps-t.numSpotLightShadowsWithMaps;return e.replace(/NUM_SUN_LIGHTS/g,t.numSunLights).replace(/NUM_DIR_LIGHTS/g,t.numDirLights).replace(/NUM_SPOT_LIGHTS/g,t.numSpotLights).replace(/NUM_SPOT_LIGHT_MAPS/g,t.numSpotLightMaps).replace(/NUM_SPOT_LIGHT_COORDS/g,n).replace(/NUM_RECT_AREA_LIGHTS/g,t.numRectAreaLights).replace(/NUM_POINT_LIGHTS/g,t.numPointLights).replace(/NUM_HEMI_LIGHTS/g,t.numHemiLights).replace(/NUM_SUN_LIGHT_SHADOWS/g,t.numSunLightShadows).replace(/NUM_DIR_LIGHT_SHADOWS/g,t.numDirLightShadows).replace(/NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS/g,t.numSpotLightShadowsWithMaps).replace(/NUM_SPOT_LIGHT_SHADOWS/g,t.numSpotLightShadows).replace(/NUM_POINT_LIGHT_SHADOWS/g,t.numPointLightShadows).replace(/NUM_LIGHT_PROBE_GRIDS/g,t.numLightProbeGrids)}function Cf(e,t){return e.replace(/NUM_CLIPPING_PLANES/g,t.numClippingPlanes).replace(/UNION_CLIPPING_PLANES/g,t.numClippingPlanes-t.numClipIntersection)}var Fv=/^[ \t]*#include +<([\w\d./]+)>/gm;function lu(e){return e.replace(Fv,Bv)}function Bv(e,t){let n=it[t];if(n===void 0)throw Error("THREE.WebGLProgram: Can not resolve #include <"+t+">");return lu(n)}var Hv=/#pragma unroll_loop_start\s+for\s*\(\s*int\s+i\s*=\s*(\d+)\s*;\s*i\s*<\s*(\d+)\s*;\s*i\s*\+\+\s*\)\s*{([\s\S]+?)}\s+#pragma unroll_loop_end/g;function Pf(e){return e.replace(Hv,kv)}function kv(e,t,n,i){let s="";for(let r=parseInt(t);r<parseInt(n);r++)s+=i.replace(/\[\s*i\s*\]/g,"[ "+r+" ]").replace(/UNROLLED_LOOP_INDEX/g,r);return s}function If(e){let t=`precision ${e.precision} float;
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
#define LOW_PRECISION`;return t}var zv={[Wr]:"SHADOWMAP_TYPE_PCF",[cr]:"SHADOWMAP_TYPE_VSM"};function Vv(e){return zv[e.shadowMapType]||"SHADOWMAP_TYPE_BASIC"}var Gv={[hr]:"ENVMAP_MODE_REFRACTION"};function Wv(e){if(e.envMap===!1)return"ENVMAP_MODE_REFLECTION";return Gv[e.envMapMode]||"ENVMAP_MODE_REFLECTION"}var Xv={[Hd]:"ENVMAP_BLENDING_MULTIPLY",[kd]:"ENVMAP_BLENDING_MIX",[zd]:"ENVMAP_BLENDING_ADD"};function qv(e){if(e.envMap===!1)return"ENVMAP_BLENDING_NONE";return Xv[e.combine]||"ENVMAP_BLENDING_NONE"}function Yv(e,t,n,i){let s=e.getContext(),{defines:r,vertexShader:o,fragmentShader:a}=n,l=Vv(n),c=n.envMapPMREM===!0?"ENVMAP_TYPE_PMREM":"ENVMAP_TYPE_CUBE",u=Wv(n),h=qv(n),d=Uv(n),f=Dv(r),p=s.createProgram(),g,m,_=n.glslVersion?"#version "+n.glslVersion+`
`:"";if(n.isRawShaderMaterial){if(g=["#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f].filter(fo).join(`
`),g.length>0)g+=`
`;if(m=["#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f].filter(fo).join(`
`),m.length>0)m+=`
`}else g=[If(n),"#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f,n.extensionClipCullDistance?"#define USE_CLIP_DISTANCE":"",n.batching?"#define USE_BATCHING":"",n.batchingColor?"#define USE_BATCHING_COLOR":"",n.instancing?"#define USE_INSTANCING":"",n.instancingColor?"#define USE_INSTANCING_COLOR":"",n.instancingMorph?"#define USE_INSTANCING_MORPH":"",n.useFog&&n.fog?"#define USE_FOG":"",n.useFog&&n.fogExp2?"#define FOG_EXP2":"",n.map?"#define USE_MAP":"",n.envMap?"#define USE_ENVMAP":"",n.envMap?"#define "+u:"",n.lightMap?"#define USE_LIGHTMAP":"",n.aoMap?"#define USE_AOMAP":"",n.bumpMap?"#define USE_BUMPMAP":"",n.normalMap?"#define USE_NORMALMAP":"",n.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",n.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",n.displacementMap?"#define USE_DISPLACEMENTMAP":"",n.emissiveMap?"#define USE_EMISSIVEMAP":"",n.anisotropy?"#define USE_ANISOTROPY":"",n.anisotropyMap?"#define USE_ANISOTROPYMAP":"",n.clearcoatMap?"#define USE_CLEARCOATMAP":"",n.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",n.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",n.diffuseRoughnessMap?"#define USE_DIFFUSE_ROUGHNESSMAP":"",n.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",n.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",n.specularMap?"#define USE_SPECULARMAP":"",n.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",n.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",n.roughnessMap?"#define USE_ROUGHNESSMAP":"",n.metalnessMap?"#define USE_METALNESSMAP":"",n.alphaMap?"#define USE_ALPHAMAP":"",n.alphaHash?"#define USE_ALPHAHASH":"",n.transmission?"#define USE_TRANSMISSION":"",n.transmissionMap?"#define USE_TRANSMISSIONMAP":"",n.thicknessMap?"#define USE_THICKNESSMAP":"",n.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",n.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",n.mapUv?"#define MAP_UV "+n.mapUv:"",n.alphaMapUv?"#define ALPHAMAP_UV "+n.alphaMapUv:"",n.lightMapUv?"#define LIGHTMAP_UV "+n.lightMapUv:"",n.aoMapUv?"#define AOMAP_UV "+n.aoMapUv:"",n.emissiveMapUv?"#define EMISSIVEMAP_UV "+n.emissiveMapUv:"",n.bumpMapUv?"#define BUMPMAP_UV "+n.bumpMapUv:"",n.normalMapUv?"#define NORMALMAP_UV "+n.normalMapUv:"",n.displacementMapUv?"#define DISPLACEMENTMAP_UV "+n.displacementMapUv:"",n.metalnessMapUv?"#define METALNESSMAP_UV "+n.metalnessMapUv:"",n.roughnessMapUv?"#define ROUGHNESSMAP_UV "+n.roughnessMapUv:"",n.anisotropyMapUv?"#define ANISOTROPYMAP_UV "+n.anisotropyMapUv:"",n.clearcoatMapUv?"#define CLEARCOATMAP_UV "+n.clearcoatMapUv:"",n.clearcoatNormalMapUv?"#define CLEARCOAT_NORMALMAP_UV "+n.clearcoatNormalMapUv:"",n.clearcoatRoughnessMapUv?"#define CLEARCOAT_ROUGHNESSMAP_UV "+n.clearcoatRoughnessMapUv:"",n.diffuseRoughnessMapUv?"#define DIFFUSE_ROUGHNESSMAP_UV "+n.diffuseRoughnessMapUv:"",n.iridescenceMapUv?"#define IRIDESCENCEMAP_UV "+n.iridescenceMapUv:"",n.iridescenceThicknessMapUv?"#define IRIDESCENCE_THICKNESSMAP_UV "+n.iridescenceThicknessMapUv:"",n.sheenColorMapUv?"#define SHEEN_COLORMAP_UV "+n.sheenColorMapUv:"",n.sheenRoughnessMapUv?"#define SHEEN_ROUGHNESSMAP_UV "+n.sheenRoughnessMapUv:"",n.specularMapUv?"#define SPECULARMAP_UV "+n.specularMapUv:"",n.specularColorMapUv?"#define SPECULAR_COLORMAP_UV "+n.specularColorMapUv:"",n.specularIntensityMapUv?"#define SPECULAR_INTENSITYMAP_UV "+n.specularIntensityMapUv:"",n.transmissionMapUv?"#define TRANSMISSIONMAP_UV "+n.transmissionMapUv:"",n.thicknessMapUv?"#define THICKNESSMAP_UV "+n.thicknessMapUv:"",n.vertexTangents&&n.flatShading===!1?"#define USE_TANGENT":"",n.vertexNormals?"#define HAS_NORMAL":"",n.vertexColors?"#define USE_COLOR":"",n.vertexAlphas?"#define USE_COLOR_ALPHA":"",n.vertexUv1s?"#define USE_UV1":"",n.vertexUv2s?"#define USE_UV2":"",n.vertexUv3s?"#define USE_UV3":"",n.pointsUvs?"#define USE_POINTS_UV":"",n.flatShading?"#define FLAT_SHADED":"",n.skinning?"#define USE_SKINNING":"",n.morphTargets?"#define USE_MORPHTARGETS":"",n.morphNormals&&n.flatShading===!1?"#define USE_MORPHNORMALS":"",n.morphColors?"#define USE_MORPHCOLORS":"",n.morphTargetsCount>0?"#define MORPHTARGETS_TEXTURE_STRIDE "+n.morphTextureStride:"",n.morphTargetsCount>0?"#define MORPHTARGETS_COUNT "+n.morphTargetsCount:"",n.doubleSided?"#define DOUBLE_SIDED":"",n.flipSided?"#define FLIP_SIDED":"",n.shadowMapEnabled?"#define USE_SHADOWMAP":"",n.shadowMapEnabled?"#define "+l:"",n.sizeAttenuation?"#define USE_SIZEATTENUATION":"",n.numLightProbes>0?"#define USE_LIGHT_PROBES":"",n.logarithmicDepthBuffer?"#define USE_LOGARITHMIC_DEPTH_BUFFER":"",n.reversedDepthBuffer?"#define USE_REVERSED_DEPTH_BUFFER":"","uniform mat4 modelMatrix;","uniform mat4 modelViewMatrix;","uniform mat4 projectionMatrix;","uniform mat4 viewMatrix;","uniform mat3 normalMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;","#ifdef USE_INSTANCING","\tattribute mat4 instanceMatrix;","#endif","#ifdef USE_INSTANCING_COLOR","\tattribute vec3 instanceColor;","#endif","#ifdef USE_INSTANCING_MORPH","\tuniform sampler2D morphTexture;","#endif","attribute vec3 position;","attribute vec3 normal;","attribute vec2 uv;","#ifdef USE_UV1","\tattribute vec2 uv1;","#endif","#ifdef USE_UV2","\tattribute vec2 uv2;","#endif","#ifdef USE_UV3","\tattribute vec2 uv3;","#endif","#ifdef USE_TANGENT","\tattribute vec4 tangent;","#endif","#if defined( USE_COLOR_ALPHA )","\tattribute vec4 color;","#elif defined( USE_COLOR )","\tattribute vec3 color;","#endif","#ifdef USE_SKINNING","\tattribute vec4 skinIndex;","\tattribute vec4 skinWeight;","#endif",`
`].filter(fo).join(`
`),m=[If(n),"#define SHADER_TYPE "+n.shaderType,"#define SHADER_NAME "+n.shaderName,f,n.useFog&&n.fog?"#define USE_FOG":"",n.useFog&&n.fogExp2?"#define FOG_EXP2":"",n.alphaToCoverage?"#define ALPHA_TO_COVERAGE":"",n.map?"#define USE_MAP":"",n.matcap?"#define USE_MATCAP":"",n.envMap?"#define USE_ENVMAP":"",n.envMap?"#define "+c:"",n.envMap?"#define "+u:"",n.envMap?"#define "+h:"",n.envMapPMREM?"#define ENVMAP_MAX_LOD "+n.envMapMaxLod+".0":"",n.envMapPMREM?"#define ENVMAP_SIZE "+n.envMapSize+".0":"",n.lightMap?"#define USE_LIGHTMAP":"",n.aoMap?"#define USE_AOMAP":"",n.bumpMap?"#define USE_BUMPMAP":"",n.normalMap?"#define USE_NORMALMAP":"",n.normalMapObjectSpace?"#define USE_NORMALMAP_OBJECTSPACE":"",n.normalMapTangentSpace?"#define USE_NORMALMAP_TANGENTSPACE":"",n.packedNormalMap?"#define USE_PACKED_NORMALMAP":"",n.emissiveMap?"#define USE_EMISSIVEMAP":"",n.anisotropy?"#define USE_ANISOTROPY":"",n.anisotropyMap?"#define USE_ANISOTROPYMAP":"",n.clearcoat?"#define USE_CLEARCOAT":"",n.clearcoatMap?"#define USE_CLEARCOATMAP":"",n.clearcoatRoughnessMap?"#define USE_CLEARCOAT_ROUGHNESSMAP":"",n.clearcoatNormalMap?"#define USE_CLEARCOAT_NORMALMAP":"",n.diffuseRoughness?"#define USE_DIFFUSE_ROUGHNESS":"",n.diffuseRoughnessMap?"#define USE_DIFFUSE_ROUGHNESSMAP":"",n.dispersion?"#define USE_DISPERSION":"",n.retroreflection?"#define USE_RETROREFLECTION":"",n.iridescence?"#define USE_IRIDESCENCE":"",n.iridescenceMap?"#define USE_IRIDESCENCEMAP":"",n.iridescenceThicknessMap?"#define USE_IRIDESCENCE_THICKNESSMAP":"",n.specularMap?"#define USE_SPECULARMAP":"",n.specularColorMap?"#define USE_SPECULAR_COLORMAP":"",n.specularIntensityMap?"#define USE_SPECULAR_INTENSITYMAP":"",n.roughnessMap?"#define USE_ROUGHNESSMAP":"",n.metalnessMap?"#define USE_METALNESSMAP":"",n.alphaMap?"#define USE_ALPHAMAP":"",n.alphaTest?"#define USE_ALPHATEST":"",n.alphaHash?"#define USE_ALPHAHASH":"",n.sheen?"#define USE_SHEEN":"",n.sheenColorMap?"#define USE_SHEEN_COLORMAP":"",n.sheenRoughnessMap?"#define USE_SHEEN_ROUGHNESSMAP":"",n.transmission?"#define USE_TRANSMISSION":"",n.transmissionMap?"#define USE_TRANSMISSIONMAP":"",n.thicknessMap?"#define USE_THICKNESSMAP":"",n.vertexTangents&&n.flatShading===!1?"#define USE_TANGENT":"",n.vertexColors||n.instancingColor?"#define USE_COLOR":"",n.vertexAlphas||n.batchingColor?"#define USE_COLOR_ALPHA":"",n.vertexUv1s?"#define USE_UV1":"",n.vertexUv2s?"#define USE_UV2":"",n.vertexUv3s?"#define USE_UV3":"",n.pointsUvs?"#define USE_POINTS_UV":"",n.gradientMap?"#define USE_GRADIENTMAP":"",n.flatShading?"#define FLAT_SHADED":"",n.doubleSided?"#define DOUBLE_SIDED":"",n.flipSided?"#define FLIP_SIDED":"",n.shadowMapEnabled?"#define USE_SHADOWMAP":"",n.shadowMapEnabled?"#define "+l:"",n.premultipliedAlpha?"#define PREMULTIPLIED_ALPHA":"",n.numLightProbes>0?"#define USE_LIGHT_PROBES":"",n.decodeVideoTexture?"#define DECODE_VIDEO_TEXTURE":"",n.decodeVideoTextureEmissive?"#define DECODE_VIDEO_TEXTURE_EMISSIVE":"",n.logarithmicDepthBuffer?"#define USE_LOGARITHMIC_DEPTH_BUFFER":"",n.reversedDepthBuffer?"#define USE_REVERSED_DEPTH_BUFFER":"","uniform mat4 viewMatrix;","uniform vec3 cameraPosition;","uniform bool isOrthographic;",n.toneMapping!==ri?"#define TONE_MAPPING":"",n.toneMapping!==ri?it.tonemapping_pars_fragment:"",n.toneMapping!==ri?Lv("toneMapping",n.toneMapping):"",n.dithering?"#define DITHERING":"",n.opaque?"#define OPAQUE":"",it.colorspace_pars_fragment,Pv("linearToOutputTexel",n.outputColorSpace),Nv(),n.useDepthPacking?"#define DEPTH_PACKING "+n.depthPacking:"",`
`].filter(fo).join(`
`);if(o=lu(o),o=Rf(o,n),o=Cf(o,n),a=lu(a),a=Rf(a,n),a=Cf(a,n),o=Pf(o),a=Pf(a),n.isRawShaderMaterial!==!0)_=`#version 300 es
`,g=[d,"#define attribute in","#define varying out","#define texture2D texture"].join(`
`)+`
`+g,m=["#define varying in",n.glslVersion===Bc?"":"layout(location = 0) out highp vec4 pc_fragColor;",n.glslVersion===Bc?"":"#define gl_FragColor pc_fragColor","#define gl_FragDepthEXT gl_FragDepth","#define texture2D texture","#define textureCube texture","#define texture2DProj textureProj","#define texture2DLodEXT textureLod","#define texture2DProjLodEXT textureProjLod","#define textureCubeLodEXT textureLod","#define texture2DGradEXT textureGrad","#define texture2DProjGradEXT textureProjGrad","#define textureCubeGradEXT textureGrad"].join(`
`)+`
`+m;let E=_+g+o,b=_+m+a,M=Tf(s,s.VERTEX_SHADER,E),T=Tf(s,s.FRAGMENT_SHADER,b);if(s.attachShader(p,M),s.attachShader(p,T),n.index0AttributeName!==void 0)s.bindAttribLocation(p,0,n.index0AttributeName);else if(n.hasPositionAttribute===!0)s.bindAttribLocation(p,0,"position");s.linkProgram(p);function S(N){if(e.debug.checkShaderErrors){let P=s.getProgramInfoLog(p)||"",O=s.getShaderInfoLog(M)||"",Z=s.getShaderInfoLog(T)||"",I=P.trim(),J=O.trim(),z=Z.trim(),B=!0,ae=!0;if(s.getProgramParameter(p,s.LINK_STATUS)===!1)if(B=!1,typeof e.debug.onShaderError==="function")e.debug.onShaderError(s,p,M,T);else{let X=Af(s,M,"vertex"),G=Af(s,T,"fragment");Ze("WebGLProgram: Shader Error "+s.getError()+" - VALIDATE_STATUS "+s.getProgramParameter(p,s.VALIDATE_STATUS)+`

Material Name: `+N.name+`
Material Type: `+N.type+`

Program Info Log: `+I+`
`+X+`
`+G)}else if(I!=="")He("WebGLProgram: Program Info Log:",I);else if(J===""||z==="")ae=!1;if(ae)N.diagnostics={runnable:B,programLog:I,vertexShader:{log:J,prefix:g},fragmentShader:{log:z,prefix:m}}}s.deleteShader(M),s.deleteShader(T),x=new po(s,p),y=Ov(s,p)}let x;this.getUniforms=function(){if(x===void 0)S(this);return x};let y;this.getAttributes=function(){if(y===void 0)S(this);return y};let C=n.rendererExtensionParallelShaderCompile===!1;return this.isReady=function(){if(C===!1)C=s.getProgramParameter(p,wv);return C},this.destroy=function(){i.releaseStatesOfProgram(this),s.deleteProgram(p),this.program=void 0},this.type=n.shaderType,this.name=n.shaderName,this.id=Av++,this.cacheKey=t,this.usedTimes=1,this.program=p,this.vertexShader=M,this.fragmentShader=T,this}var Zv=0;class $f{constructor(){this.shaderCache=new Map,this.materialCache=new Map}update(e,t,n){let i=this._getShaderCacheForMaterial(e);if(i.has(t)===!1)i.add(t),t.usedTimes++;if(i.has(n)===!1)i.add(n),n.usedTimes++;return this}remove(e){let t=this.materialCache.get(e);for(let n of t)if(n.usedTimes--,n.usedTimes===0)this.shaderCache.delete(n.code);return this.materialCache.delete(e),this}getVertexShaderStage(e){return this._getShaderStage(e.vertexShader)}getFragmentShaderStage(e){return this._getShaderStage(e.fragmentShader)}dispose(){this.shaderCache.clear(),this.materialCache.clear()}_getShaderCacheForMaterial(e){let t=this.materialCache,n=t.get(e);if(n===void 0)n=new Set,t.set(e,n);return n}_getShaderStage(e){let t=this.shaderCache,n=t.get(e);if(n===void 0)n=new jf(e),t.set(e,n);return n}}class jf{constructor(e){this.id=Zv++,this.code=e,this.usedTimes=0}}function $v(e){return e===Ts||e===la||e===ca}function jv(e,t,n,i,s,r){let o=new Jr,a=new $f,l=new Set,c=[],u=new Map,h=i.logarithmicDepthBuffer,d={MeshDepthMaterial:"depth",MeshDistanceMaterial:"distance",MeshNormalMaterial:"normal",MeshBasicMaterial:"basic",MeshLambertMaterial:"lambert",MeshPhongMaterial:"phong",MeshToonMaterial:"toon",MeshStandardMaterial:"physical",MeshPhysicalMaterial:"physical",MeshMatcapMaterial:"matcap",LineBasicMaterial:"basic",LineDashedMaterial:"dashed",PointsMaterial:"points",ShadowMaterial:"shadow",SpriteMaterial:"sprite"};function f(x){if(l.add(x),x===0)return"uv";return`uv${x}`}function p(x,y,C,N,P,O){let Z=N.fog,I=P.geometry,J=x.isMeshStandardMaterial||x.isMeshLambertMaterial||x.isMeshPhongMaterial?N.environment:null,z=x.isMeshStandardMaterial||x.isMeshLambertMaterial&&!x.envMap||x.isMeshPhongMaterial&&!x.envMap,B=t.get(x.envMap||J,z),ae=d[x.type],X=i.precision;if(x.precision!==null){if(X=i.getMaxPrecision(x.precision),X!==x.precision)He("WebGLProgram.getParameters:",x.precision,"not supported, using",X,"instead.")}let G=I.morphAttributes.position||I.morphAttributes.normal||I.morphAttributes.color,se=G!==void 0?G.length:0,Me=0;if(I.morphAttributes.position!==void 0)Me=1;if(I.morphAttributes.normal!==void 0)Me=2;if(I.morphAttributes.color!==void 0)Me=3;let ee,te,Ee,Pe;if(ae){let ye=ui[ae];ee=ye.vertexShader,te=ye.fragmentShader}else{ee=x.vertexShader,te=x.fragmentShader;let ye=a.getVertexShaderStage(x),Je=a.getFragmentShaderStage(x);a.update(x,ye,Je),Ee=ye.id,Pe=Je.id}let Ue=e.getRenderTarget(),we=e.state.buffers.depth.getReversed(),ut=P.isInstancedMesh===!0,je=P.isBatchedMesh===!0,We=!!x.map,lt=!!x.matcap,Ke=!!B,xt=Ke&&B.isPMREMTexture===!0,St=!!x.aoMap,kt=!!x.lightMap,Vt=!!x.bumpMap&&x.wireframe===!1,Ct=!!x.normalMap,Tt=!!x.displacementMap,Ot=!!x.emissiveMap,zt=!!x.metalnessMap,en=!!x.roughnessMap,D=x.anisotropy>0,Ht=x.clearcoat>0,nt=x.diffuseRoughness>0,At=x.dispersion>0,j=x.retroreflectivity>0,be=x.iridescence>0,le=x.sheen>0,de=x.transmission>0,_t=D&&!!x.anisotropyMap,R=Ht&&!!x.clearcoatMap,v=Ht&&!!x.clearcoatNormalMap,F=Ht&&!!x.clearcoatRoughnessMap,ie=nt&&!!x.diffuseRoughnessMap,ne=be&&!!x.iridescenceMap,ce=be&&!!x.iridescenceThicknessMap,he=le&&!!x.sheenColorMap,Y=le&&!!x.sheenRoughnessMap,Q=!!x.specularMap,re=!!x.specularColorMap,L=!!x.specularIntensityMap,K=de&&!!x.transmissionMap,k=de&&!!x.thicknessMap,oe=!!x.gradientMap,ue=!!x.alphaMap,pe=x.alphaTest>0,De=!!x.alphaHash,Ne=!!x.extensions,ve=ri;if(x.toneMapped){if(Ue===null||Ue.isXRRenderTarget===!0)ve=e.toneMapping}let Ae=xt?B.isCompressedCubeTexture?B.image[0].mipmaps:B.mipmaps:null,Qe={shaderID:ae,shaderType:x.type,shaderName:x.name,vertexShader:ee,fragmentShader:te,defines:x.defines,customVertexShaderID:Ee,customFragmentShaderID:Pe,isRawShaderMaterial:x.isRawShaderMaterial===!0,glslVersion:x.glslVersion,precision:X,batching:je,batchingColor:je&&P._colorsTexture!==null,instancing:ut,instancingColor:ut&&P.instanceColor!==null,instancingMorph:ut&&P.morphTexture!==null,outputColorSpace:Ue===null?e.outputColorSpace:Ue.isXRRenderTarget===!0?Ue.texture.colorSpace:st.workingColorSpace,alphaToCoverage:!!x.alphaToCoverage,map:We,matcap:lt,envMap:Ke,envMapMode:Ke&&B.mapping,envMapPMREM:xt,envMapMaxLod:xt?Ae.length-1:null,envMapSize:xt?Ae[0].width:null,aoMap:St,lightMap:kt,bumpMap:Vt,normalMap:Ct,displacementMap:Tt,emissiveMap:Ot,normalMapObjectSpace:Ct&&x.normalMapType===$d,normalMapTangentSpace:Ct&&x.normalMapType===jr,packedNormalMap:Ct&&x.normalMapType===jr&&$v(x.normalMap.format),metalnessMap:zt,roughnessMap:en,anisotropy:D,anisotropyMap:_t,clearcoat:Ht,clearcoatMap:R,clearcoatNormalMap:v,clearcoatRoughnessMap:F,diffuseRoughness:nt,diffuseRoughnessMap:ie,dispersion:At,retroreflection:j,iridescence:be,iridescenceMap:ne,iridescenceThicknessMap:ce,sheen:le,sheenColorMap:he,sheenRoughnessMap:Y,specularMap:Q,specularColorMap:re,specularIntensityMap:L,transmission:de,transmissionMap:K,thicknessMap:k,gradientMap:oe,opaque:x.transparent===!1&&x.blending===Xr&&x.alphaToCoverage===!1,alphaMap:ue,alphaTest:pe,alphaHash:De,combine:x.combine,mapUv:We&&f(x.map.channel),aoMapUv:St&&f(x.aoMap.channel),lightMapUv:kt&&f(x.lightMap.channel),bumpMapUv:Vt&&f(x.bumpMap.channel),normalMapUv:Ct&&f(x.normalMap.channel),displacementMapUv:Tt&&f(x.displacementMap.channel),emissiveMapUv:Ot&&f(x.emissiveMap.channel),metalnessMapUv:zt&&f(x.metalnessMap.channel),roughnessMapUv:en&&f(x.roughnessMap.channel),anisotropyMapUv:_t&&f(x.anisotropyMap.channel),clearcoatMapUv:R&&f(x.clearcoatMap.channel),clearcoatNormalMapUv:v&&f(x.clearcoatNormalMap.channel),clearcoatRoughnessMapUv:F&&f(x.clearcoatRoughnessMap.channel),diffuseRoughnessMapUv:ie&&f(x.diffuseRoughnessMap.channel),iridescenceMapUv:ne&&f(x.iridescenceMap.channel),iridescenceThicknessMapUv:ce&&f(x.iridescenceThicknessMap.channel),sheenColorMapUv:he&&f(x.sheenColorMap.channel),sheenRoughnessMapUv:Y&&f(x.sheenRoughnessMap.channel),specularMapUv:Q&&f(x.specularMap.channel),specularColorMapUv:re&&f(x.specularColorMap.channel),specularIntensityMapUv:L&&f(x.specularIntensityMap.channel),transmissionMapUv:K&&f(x.transmissionMap.channel),thicknessMapUv:k&&f(x.thicknessMap.channel),alphaMapUv:ue&&f(x.alphaMap.channel),vertexTangents:!!I.attributes.tangent&&(Ct||D),vertexNormals:!!I.attributes.normal,vertexColors:x.vertexColors,vertexAlphas:x.vertexColors===!0&&!!I.attributes.color&&I.attributes.color.itemSize===4,pointsUvs:P.isPoints===!0&&!!I.attributes.uv&&(We||ue),fog:!!Z,useFog:x.fog===!0,fogExp2:!!Z&&Z.isFogExp2,flatShading:x.wireframe===!1&&(x.flatShading===!0||I.attributes.normal===void 0&&Ct===!1&&(x.isMeshLambertMaterial||x.isMeshPhongMaterial||x.isMeshStandardMaterial||x.isMeshPhysicalMaterial)),sizeAttenuation:x.sizeAttenuation===!0,logarithmicDepthBuffer:h,reversedDepthBuffer:we,skinning:P.isSkinnedMesh===!0,hasPositionAttribute:I.attributes.position!==void 0,morphTargets:I.morphAttributes.position!==void 0,morphNormals:I.morphAttributes.normal!==void 0,morphColors:I.morphAttributes.color!==void 0,morphTargetsCount:se,morphTextureStride:Me,numSunLights:y.sun.length,numDirLights:y.directional.length,numPointLights:y.point.length,numSpotLights:y.spot.length,numSpotLightMaps:y.spotLightMap.length,numRectAreaLights:y.rectArea.length,numHemiLights:y.hemi.length,numSunLightShadows:y.sunShadowMap.length,numDirLightShadows:y.directionalShadowMap.length,numPointLightShadows:y.pointShadowMap.length,numSpotLightShadows:y.spotShadowMap.length,numSpotLightShadowsWithMaps:y.numSpotLightShadowsWithMaps,numLightProbes:y.numLightProbes,numLightProbeGrids:O.filter((ye)=>ye.texture!==null).length,numClippingPlanes:r.numPlanes,numClipIntersection:r.numIntersection,dithering:x.dithering,shadowMapEnabled:e.shadowMap.enabled&&C.length>0,shadowMapType:e.shadowMap.type,toneMapping:ve,decodeVideoTexture:We&&x.map.isVideoTexture===!0&&st.getTransfer(x.map.colorSpace)===Dt,decodeVideoTextureEmissive:Ot&&x.emissiveMap.isVideoTexture===!0&&st.getTransfer(x.emissiveMap.colorSpace)===Dt,premultipliedAlpha:x.premultipliedAlpha,doubleSided:x.side===jt,flipSided:x.side===dn,useDepthPacking:x.depthPacking>=0,depthPacking:x.depthPacking||0,index0AttributeName:x.index0AttributeName,extensionClipCullDistance:Ne&&x.extensions.clipCullDistance===!0&&n.has("WEBGL_clip_cull_distance"),extensionMultiDraw:(Ne&&x.extensions.multiDraw===!0||je)&&n.has("WEBGL_multi_draw"),rendererExtensionParallelShaderCompile:n.has("KHR_parallel_shader_compile"),customProgramCacheKey:x.customProgramCacheKey()};return Qe.vertexUv1s=l.has(1),Qe.vertexUv2s=l.has(2),Qe.vertexUv3s=l.has(3),l.clear(),Qe}function g(x){let y=[];if(x.shaderID)y.push(x.shaderID);else y.push(x.customVertexShaderID),y.push(x.customFragmentShaderID);if(x.defines!==void 0)for(let C in x.defines)y.push(C),y.push(x.defines[C]);if(x.isRawShaderMaterial===!1)m(y,x),_(y,x),y.push(e.outputColorSpace);return y.push(x.customProgramCacheKey),y.join()}function m(x,y){x.push(y.precision),x.push(y.outputColorSpace),x.push(y.envMapMode),x.push(y.envMapPMREM),x.push(y.envMapMaxLod),x.push(y.envMapSize),x.push(y.mapUv),x.push(y.alphaMapUv),x.push(y.lightMapUv),x.push(y.aoMapUv),x.push(y.bumpMapUv),x.push(y.normalMapUv),x.push(y.displacementMapUv),x.push(y.emissiveMapUv),x.push(y.metalnessMapUv),x.push(y.roughnessMapUv),x.push(y.anisotropyMapUv),x.push(y.clearcoatMapUv),x.push(y.clearcoatNormalMapUv),x.push(y.clearcoatRoughnessMapUv),x.push(y.diffuseRoughnessMapUv),x.push(y.iridescenceMapUv),x.push(y.iridescenceThicknessMapUv),x.push(y.sheenColorMapUv),x.push(y.sheenRoughnessMapUv),x.push(y.specularMapUv),x.push(y.specularColorMapUv),x.push(y.specularIntensityMapUv),x.push(y.transmissionMapUv),x.push(y.thicknessMapUv),x.push(y.combine),x.push(y.fogExp2),x.push(y.sizeAttenuation),x.push(y.morphTargetsCount),x.push(y.numSunLights),x.push(y.numDirLights),x.push(y.numPointLights),x.push(y.numSpotLights),x.push(y.numSpotLightMaps),x.push(y.numHemiLights),x.push(y.numRectAreaLights),x.push(y.numSunLightShadows),x.push(y.numDirLightShadows),x.push(y.numPointLightShadows),x.push(y.numSpotLightShadows),x.push(y.numSpotLightShadowsWithMaps),x.push(y.numLightProbes),x.push(y.numLightProbeGrids),x.push(y.shadowMapType),x.push(y.toneMapping),x.push(y.numClippingPlanes),x.push(y.numClipIntersection),x.push(y.depthPacking)}function _(x,y){if(o.disableAll(),y.instancing)o.enable(0);if(y.instancingColor)o.enable(1);if(y.instancingMorph)o.enable(2);if(y.matcap)o.enable(3);if(y.envMap)o.enable(4);if(y.normalMapObjectSpace)o.enable(5);if(y.normalMapTangentSpace)o.enable(6);if(y.clearcoat)o.enable(7);if(y.iridescence)o.enable(8);if(y.alphaTest)o.enable(9);if(y.vertexColors)o.enable(10);if(y.vertexAlphas)o.enable(11);if(y.vertexUv1s)o.enable(12);if(y.vertexUv2s)o.enable(13);if(y.vertexUv3s)o.enable(14);if(y.vertexTangents)o.enable(15);if(y.anisotropy)o.enable(16);if(y.alphaHash)o.enable(17);if(y.batching)o.enable(18);if(y.dispersion)o.enable(19);if(y.retroreflection)o.enable(24);if(y.diffuseRoughness)o.enable(25);if(y.batchingColor)o.enable(20);if(y.gradientMap)o.enable(21);if(y.packedNormalMap)o.enable(22);if(y.vertexNormals)o.enable(23);if(x.push(o.mask),o.disableAll(),y.fog)o.enable(0);if(y.useFog)o.enable(1);if(y.flatShading)o.enable(2);if(y.logarithmicDepthBuffer)o.enable(3);if(y.reversedDepthBuffer)o.enable(4);if(y.skinning)o.enable(5);if(y.morphTargets)o.enable(6);if(y.morphNormals)o.enable(7);if(y.morphColors)o.enable(8);if(y.premultipliedAlpha)o.enable(9);if(y.shadowMapEnabled)o.enable(10);if(y.doubleSided)o.enable(11);if(y.flipSided)o.enable(12);if(y.useDepthPacking)o.enable(13);if(y.dithering)o.enable(14);if(y.transmission)o.enable(15);if(y.sheen)o.enable(16);if(y.opaque)o.enable(17);if(y.pointsUvs)o.enable(18);if(y.decodeVideoTexture)o.enable(19);if(y.decodeVideoTextureEmissive)o.enable(20);if(y.alphaToCoverage)o.enable(21);if(y.numLightProbeGrids>0)o.enable(22);if(y.hasPositionAttribute)o.enable(23);x.push(o.mask)}function E(x){let y=d[x.type],C;if(y){let N=ui[y];C=Sa.clone(N.uniforms)}else C=x.uniforms;return C}function b(x,y){let C=u.get(y);if(C!==void 0)++C.usedTimes;else C=new Yv(e,y,x,s),c.push(C),u.set(y,C);return C}function M(x){if(--x.usedTimes===0){let y=c.indexOf(x);c[y]=c[c.length-1],c.pop(),u.delete(x.cacheKey),x.destroy()}}function T(x){a.remove(x)}function S(){a.dispose()}return{getParameters:p,getProgramCacheKey:g,getUniforms:E,acquireProgram:b,releaseProgram:M,releaseShaderCache:T,programs:c,dispose:S}}function Kv(){let e=new WeakMap;function t(o){return e.has(o)}function n(o){let a=e.get(o);if(a===void 0)a={},e.set(o,a);return a}function i(o){e.delete(o)}function s(o,a,l){e.get(o)[a]=l}function r(){e=new WeakMap}return{has:t,get:n,remove:i,update:s,dispose:r}}function Jv(e,t){if(e.groupOrder!==t.groupOrder)return e.groupOrder-t.groupOrder;else if(e.renderOrder!==t.renderOrder)return e.renderOrder-t.renderOrder;else if(e.material.id!==t.material.id)return e.material.id-t.material.id;else if(e.materialVariant!==t.materialVariant)return e.materialVariant-t.materialVariant;else if(e.z!==t.z)return e.z-t.z;else return e.id-t.id}function Lf(e,t){if(e.groupOrder!==t.groupOrder)return e.groupOrder-t.groupOrder;else if(e.renderOrder!==t.renderOrder)return e.renderOrder-t.renderOrder;else if(e.z!==t.z)return t.z-e.z;else return e.id-t.id}function Nf(){let e=[],t=0,n=[],i=[],s=[];function r(){t=0,n.length=0,i.length=0,s.length=0}function o(d){let f=0;if(d.isInstancedMesh)f+=2;if(d.isSkinnedMesh)f+=1;return f}function a(d,f,p,g,m,_){let E=e[t];if(E===void 0)E={id:d.id,object:d,geometry:f,material:p,materialVariant:o(d),groupOrder:g,renderOrder:d.renderOrder,z:m,group:_},e[t]=E;else E.id=d.id,E.object=d,E.geometry=f,E.material=p,E.materialVariant=o(d),E.groupOrder=g,E.renderOrder=d.renderOrder,E.z=m,E.group=_;return t++,E}function l(d,f,p,g,m,_,E){if(E.reversedDepth===!0)m=-m;let b=a(d,f,p,g,m,_);if(p.transmission>0)i.push(b);else if(p.transparent===!0)s.push(b);else n.push(b)}function c(d,f,p,g,m,_){let E=a(d,f,p,g,m,_);if(p.transmission>0)i.unshift(E);else if(p.transparent===!0)s.unshift(E);else n.unshift(E)}function u(d,f){if(n.length>1)n.sort(d||Jv);if(i.length>1)i.sort(f||Lf);if(s.length>1)s.sort(f||Lf)}function h(){for(let d=t,f=e.length;d<f;d++){let p=e[d];if(p.id===null)break;p.id=null,p.object=null,p.geometry=null,p.material=null,p.group=null}}return{opaque:n,transmissive:i,transparent:s,init:r,push:l,unshift:c,finish:h,sort:u}}function Qv(){let e=new WeakMap;function t(i,s){let r=e.get(i),o;if(r===void 0)o=new Nf,e.set(i,[o]);else if(s>=r.length)o=new Nf,r.push(o);else o=r[s];return o}function n(){e=new WeakMap}return{get:t,dispose:n}}function eM(){let e={};return{get:function(t){if(e[t.id]!==void 0)return e[t.id];let n;switch(t.type){case"SunLight":case"DirectionalLight":n={direction:new A,color:new Te};break;case"SpotLight":n={position:new A,direction:new A,color:new Te,distance:0,coneCos:0,penumbraCos:0,decay:0};break;case"PointLight":n={position:new A,color:new Te,distance:0,decay:0};break;case"HemisphereLight":n={direction:new A,skyColor:new Te,groundColor:new Te};break;case"RectAreaLight":n={color:new Te,position:new A,halfWidth:new A,halfHeight:new A};break}return e[t.id]=n,n}}}function tM(){let e={};return{get:function(t){if(e[t.id]!==void 0)return e[t.id];let n;switch(t.type){case"SunLight":case"DirectionalLight":n={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new Fe};break;case"SpotLight":n={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new Fe};break;case"PointLight":n={shadowIntensity:1,shadowBias:0,shadowNormalBias:0,shadowRadius:1,shadowMapSize:new Fe,shadowCameraNear:1,shadowCameraFar:1000};break}return e[t.id]=n,n}}}var nM=0;function iM(e,t){return(t.castShadow?2:0)-(e.castShadow?2:0)+(t.map?1:0)-(e.map?1:0)}function sM(e){let t=new eM,n=tM(),i={version:0,hash:{sunLength:-1,directionalLength:-1,pointLength:-1,spotLength:-1,rectAreaLength:-1,hemiLength:-1,numSunShadows:-1,numDirectionalShadows:-1,numPointShadows:-1,numSpotShadows:-1,numSpotMaps:-1,numLightProbes:-1},ambient:[0,0,0],probe:[],sun:[],sunShadow:[],sunShadowMap:[],sunShadowMatrix:[],sunShadowCascade:[],directional:[],directionalShadow:[],directionalShadowMap:[],directionalShadowMatrix:[],spot:[],spotLightMap:[],spotShadow:[],spotShadowMap:[],spotLightMatrix:[],rectArea:[],rectAreaLTC1:null,rectAreaLTC2:null,point:[],pointShadow:[],pointShadowMap:[],pointShadowMatrix:[],hemi:[],numSpotLightShadowsWithMaps:0,numLightProbes:0};for(let c=0;c<9;c++)i.probe.push(new A);let s=new A,r=new Ce,o=new Ce;function a(c){let u=0,h=0,d=0;for(let O=0;O<9;O++)i.probe[O].set(0,0,0);let f=0,p=0,g=0,m=0,_=0,E=0,b=0,M=0,T=0,S=0,x=0,y=0,C=0,N=0;c.sort(iM);for(let O=0,Z=c.length;O<Z;O++){let I=c[O],{color:J,intensity:z,distance:B}=I,ae=null;if(I.shadow&&I.shadow.map)if(I.shadow.map.texture.format===Ts)ae=I.shadow.map.texture;else ae=I.shadow.map.depthTexture||I.shadow.map.texture;if(I.isAmbientLight)u+=J.r*z,h+=J.g*z,d+=J.b*z;else if(I.isLightProbe){for(let X=0;X<9;X++)i.probe[X].addScaledVector(I.sh.coefficients[X],z);N++}else if(I.isSunLight){let X=t.get(I);if(X.color.copy(I.color).multiplyScalar(I.intensity),I.castShadow){let G=I.shadow,se=n.get(I);se.shadowIntensity=G.intensity,se.shadowBias=G.bias,se.shadowNormalBias=G.normalBias,se.shadowRadius=G.radius,se.shadowMapSize.copy(G.mapSize).multiply(G.getFrameExtents()),i.sunShadow[p]=se,i.sunShadowMap[p]=ae;let Me=G.getViewportCount();for(let ee=0;ee<Me;ee++)i.sunShadowMatrix[g+ee]=G.getMatrix(ee),i.sunShadowCascade[g+ee]=G._cascadeData[ee];g+=Me,p++}i.sun[f]=X,f++}else if(I.isDirectionalLight){let X=t.get(I);if(X.color.copy(I.color).multiplyScalar(I.intensity),I.castShadow){let G=I.shadow,se=n.get(I);se.shadowIntensity=G.intensity,se.shadowBias=G.bias,se.shadowNormalBias=G.normalBias,se.shadowRadius=G.radius,se.shadowMapSize=G.mapSize,i.directionalShadow[m]=se,i.directionalShadowMap[m]=ae,i.directionalShadowMatrix[m]=I.shadow.matrix,T++}i.directional[m]=X,m++}else if(I.isSpotLight){let X=t.get(I);X.position.setFromMatrixPosition(I.matrixWorld),X.color.copy(J).multiplyScalar(z),X.distance=B,X.coneCos=Math.cos(I.angle),X.penumbraCos=Math.cos(I.angle*(1-I.penumbra)),X.decay=I.decay,i.spot[E]=X;let G=I.shadow;if(I.map){if(i.spotLightMap[y]=I.map,y++,G.updateMatrices(I),I.castShadow)C++}if(i.spotLightMatrix[E]=G.matrix,I.castShadow){let se=n.get(I);se.shadowIntensity=G.intensity,se.shadowBias=G.bias,se.shadowNormalBias=G.normalBias,se.shadowRadius=G.radius,se.shadowMapSize=G.mapSize,i.spotShadow[E]=se,i.spotShadowMap[E]=ae,x++}E++}else if(I.isRectAreaLight){let X=t.get(I);X.color.copy(J).multiplyScalar(z),X.halfWidth.set(I.width*0.5,0,0),X.halfHeight.set(0,I.height*0.5,0),i.rectArea[b]=X,b++}else if(I.isPointLight){let X=t.get(I);if(X.color.copy(I.color).multiplyScalar(I.intensity),X.distance=I.distance,X.decay=I.decay,I.castShadow){let G=I.shadow,se=n.get(I);se.shadowIntensity=G.intensity,se.shadowBias=G.bias,se.shadowNormalBias=G.normalBias,se.shadowRadius=G.radius,se.shadowMapSize=G.mapSize,se.shadowCameraNear=G.camera.near,se.shadowCameraFar=G.camera.far,i.pointShadow[_]=se,i.pointShadowMap[_]=ae,i.pointShadowMatrix[_]=I.shadow.matrix,S++}i.point[_]=X,_++}else if(I.isHemisphereLight){let X=t.get(I);X.skyColor.copy(I.color).multiplyScalar(z),X.groundColor.copy(I.groundColor).multiplyScalar(z),i.hemi[M]=X,M++}}if(b>0)if(e.has("OES_texture_float_linear")===!0)i.rectAreaLTC1=xe.LTC_FLOAT_1,i.rectAreaLTC2=xe.LTC_FLOAT_2;else i.rectAreaLTC1=xe.LTC_HALF_1,i.rectAreaLTC2=xe.LTC_HALF_2;i.ambient[0]=u,i.ambient[1]=h,i.ambient[2]=d;let P=i.hash;if(P.sunLength!==f||P.directionalLength!==m||P.pointLength!==_||P.spotLength!==E||P.rectAreaLength!==b||P.hemiLength!==M||P.numSunShadows!==p||P.numDirectionalShadows!==T||P.numPointShadows!==S||P.numSpotShadows!==x||P.numSpotMaps!==y||P.numLightProbes!==N)i.sun.length=f,i.directional.length=m,i.spot.length=E,i.rectArea.length=b,i.point.length=_,i.hemi.length=M,i.sunShadow.length=p,i.sunShadowMap.length=p,i.sunShadowMatrix.length=g,i.sunShadowCascade.length=g,i.directionalShadow.length=T,i.directionalShadowMap.length=T,i.directionalShadowMatrix.length=T,i.pointShadow.length=S,i.pointShadowMap.length=S,i.pointShadowMatrix.length=S,i.spotShadow.length=x,i.spotShadowMap.length=x,i.spotLightMatrix.length=x+y-C,i.spotLightMap.length=y,i.numSpotLightShadowsWithMaps=C,i.numLightProbes=N,P.sunLength=f,P.directionalLength=m,P.pointLength=_,P.spotLength=E,P.rectAreaLength=b,P.hemiLength=M,P.numSunShadows=p,P.numDirectionalShadows=T,P.numPointShadows=S,P.numSpotShadows=x,P.numSpotMaps=y,P.numLightProbes=N,i.version=nM++}function l(c,u){let h=0,d=0,f=0,p=0,g=0,m=0,_=u.matrixWorldInverse;for(let E=0,b=c.length;E<b;E++){let M=c[E];if(M.isSunLight){let T=i.sun[h];T.direction.setFromMatrixPosition(M.matrixWorld),T.direction.transformDirection(_),h++}else if(M.isDirectionalLight){let T=i.directional[d];T.direction.setFromMatrixPosition(M.matrixWorld),s.setFromMatrixPosition(M.target.matrixWorld),T.direction.sub(s),T.direction.transformDirection(_),d++}else if(M.isSpotLight){let T=i.spot[p];T.position.setFromMatrixPosition(M.matrixWorld),T.position.applyMatrix4(_),T.direction.setFromMatrixPosition(M.matrixWorld),s.setFromMatrixPosition(M.target.matrixWorld),T.direction.sub(s),T.direction.transformDirection(_),p++}else if(M.isRectAreaLight){let T=i.rectArea[g];T.position.setFromMatrixPosition(M.matrixWorld),T.position.applyMatrix4(_),o.identity(),r.copy(M.matrixWorld),r.premultiply(_),o.extractRotation(r),T.halfWidth.set(M.width*0.5,0,0),T.halfHeight.set(0,M.height*0.5,0),T.halfWidth.applyMatrix4(o),T.halfHeight.applyMatrix4(o),g++}else if(M.isPointLight){let T=i.point[f];T.position.setFromMatrixPosition(M.matrixWorld),T.position.applyMatrix4(_),f++}else if(M.isHemisphereLight){let T=i.hemi[m];T.direction.setFromMatrixPosition(M.matrixWorld),T.direction.transformDirection(_),m++}}}return{setup:a,setupView:l,state:i}}function Uf(e){let t=new sM(e),n=[],i=[],s=[];function r(h){u.camera=h,n.length=0,i.length=0,s.length=0}function o(h){if(h.isLightProbeGrid)s.push(h);else n.push(h)}function a(h){i.push(h)}function l(){t.setup(n),s.sort((h,d)=>h.priority-d.priority||h.id-d.id)}function c(h){t.setupView(n,h)}let u={lightsArray:n,shadowsArray:i,lightProbeGridArray:s,camera:null,lights:t,transmissionRenderTarget:{},textureUnits:0};return{init:r,state:u,setupLights:l,setupLightsView:c,pushLight:o,pushShadow:a}}function rM(e){let t=new WeakMap;function n(s,r=0){let o=t.get(s),a;if(o===void 0)a=new Uf(e),t.set(s,[a]);else if(r>=o.length)a=new Uf(e),o.push(a);else a=o[r];return a}function i(){t=new WeakMap}return{get:n,dispose:i}}var oM=`void main() {
	gl_Position = vec4( position, 1.0 );
}`,aM=`uniform sampler2D shadow_pass;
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
}`,lM=[new A(1,0,0),new A(-1,0,0),new A(0,1,0),new A(0,-1,0),new A(0,0,1),new A(0,0,-1)],cM=[new A(0,-1,0),new A(0,-1,0),new A(0,0,1),new A(0,0,-1),new A(0,-1,0),new A(0,-1,0)],Df=new Ce,ho=new A,au=new A;function uM(e,t,n){let i=new Ss,s=new Fe,r=new Fe,o=new It,a=new Zc,l=new $c,c={},u=n.maxTextureSize,h={[Zi]:dn,[dn]:Zi,[jt]:jt},d=new Qn({defines:{VSM_SAMPLES:8},uniforms:{shadow_pass:{value:null},resolution:{value:new Fe},radius:{value:4}},vertexShader:oM,fragmentShader:aM}),f=d.clone();f.defines.HORIZONTAL_PASS=1;let p=new $e;p.setAttribute("position",new Be(new Float32Array([-1,-1,0.5,3,-1,0.5,-1,3,0.5]),3));let g=new Rt(p,d),m=this;this.enabled=!1,this.autoUpdate=!0,this.needsUpdate=!1,this.type=Wr;let _=this.type;this.render=function(S,x,y){if(m.enabled===!1)return;if(m.autoUpdate===!1&&m.needsUpdate===!1)return;if(S.length===0)return;if(this.type===hd)He("WebGLShadowMap: PCFSoftShadowMap has been removed. Using PCFShadowMap instead."),this.type=Wr;let C=e.getRenderTarget(),N=e.getActiveCubeFace(),P=e.getActiveMipmapLevel(),O=e.state;if(O.setBlending(Es),O.buffers.depth.getReversed()===!0)O.buffers.color.setClear(0,0,0,0);else O.buffers.color.setClear(1,1,1,1);O.buffers.depth.setTest(!0),O.setScissorTest(!1);let Z=_!==this.type;if(Z)x.traverse(function(I){if(I.material)if(Array.isArray(I.material))I.material.forEach((J)=>J.needsUpdate=!0);else I.material.needsUpdate=!0});for(let I=0,J=S.length;I<J;I++){let z=S[I],B=z.shadow;if(B===void 0){He("WebGLShadowMap:",z,"has no shadow.");continue}if(B.autoUpdate===!1&&B.needsUpdate===!1)continue;s.copy(B.mapSize);let ae=B.getFrameExtents();if(s.multiply(ae),r.copy(B.mapSize),s.x>u||s.y>u){if(s.x>u)r.x=Math.floor(u/ae.x),s.x=r.x*ae.x,B.mapSize.x=r.x;if(s.y>u)r.y=Math.floor(u/ae.y),s.y=r.y*ae.y,B.mapSize.y=r.y}let X=e.state.buffers.depth.getReversed();if(B.camera._reversedDepth=X,B.map===null||Z===!0){if(B.map!==null){if(B.map.depthTexture!==null)B.map.depthTexture.dispose(),B.map.depthTexture=null;B.map.dispose()}if(this.type===cr){if(z.isPointLight){He("WebGLShadowMap: VSM shadow maps are not supported for PointLights. Use PCF or BasicShadowMap instead.");continue}B.map=new Hn(s.x,s.y,{format:Ts,type:oi,minFilter:rn,magFilter:rn,generateMipmaps:!1}),B.map.texture.name=z.name+".shadowMap",B.map.depthTexture=new is(s.x,s.y,Ai),B.map.depthTexture.name=z.name+".shadowMapDepth",B.map.depthTexture.format=pr,B.map.depthTexture.compareFunction=null,B.map.depthTexture.minFilter=An,B.map.depthTexture.magFilter=An}else{if(z.isPointLight)B.map=new Ba(s.x),B.map.depthTexture=new va(s.x,Ji);else B.map=new Hn(s.x,s.y),B.map.depthTexture=new is(s.x,s.y,Ji);if(B.map.depthTexture.name=z.name+".shadowMap",B.map.depthTexture.format=pr,this.type===Wr)B.map.depthTexture.compareFunction=X?Dc:Uc,B.map.depthTexture.minFilter=rn,B.map.depthTexture.magFilter=rn;else B.map.depthTexture.compareFunction=null,B.map.depthTexture.minFilter=An,B.map.depthTexture.magFilter=An}B.camera.updateProjectionMatrix()}if(B.map.isWebGLCubeRenderTarget!==!0&&(B.map.width!==s.x||B.map.height!==s.y))B.map.setSize(s.x,s.y);let G=B.map.isWebGLCubeRenderTarget?6:B.getViewportCount();if(z.isPointLight!==!0)B.updateMatrices(z,y);let se=(B.camera.layers.mask&4294967294)!==0?B.camera.layers:y.layers;for(let Me=0;Me<G;Me++){let ee=B.getCamera(Me);if(z.isPointLight){let{camera:te,matrix:Ee}=B,Pe=z.distance||te.far;if(Pe!==te.far)te.far=Pe,te.updateProjectionMatrix();ho.setFromMatrixPosition(z.matrixWorld),te.position.copy(ho),au.copy(te.position),au.add(lM[Me]),te.up.copy(cM[Me]),te.lookAt(au),te.updateMatrixWorld(),Ee.makeTranslation(-ho.x,-ho.y,-ho.z),Df.multiplyMatrices(te.projectionMatrix,te.matrixWorldInverse),B._frustum.setFromProjectionMatrix(Df,te.coordinateSystem,te.reversedDepth)}if(B.map.isWebGLCubeRenderTarget)e.setRenderTarget(B.map,Me),e.clear();else{if(Me===0)e.setRenderTarget(B.map),e.clear();let te=B.getViewport(Me);o.set(r.x*te.x,r.y*te.y,r.x*te.z,r.y*te.w),O.viewport(o)}i=B.getFrustum(Me),M(x,y,ee,z,se,this.type)}if(B.isPointLightShadow!==!0&&this.type===cr)E(B,y);B.needsUpdate=!1}_=this.type,m.needsUpdate=!1,e.setRenderTarget(C,N,P)};function E(S,x){let y=t.update(g);if(d.defines.VSM_SAMPLES!==S.blurSamples)d.defines.VSM_SAMPLES=S.blurSamples,f.defines.VSM_SAMPLES=S.blurSamples,d.needsUpdate=!0,f.needsUpdate=!0;if(S.mapPass===null)S.mapPass=new Hn(s.x,s.y,{format:Ts,type:oi});else if(S.mapPass.width!==S.map.width||S.mapPass.height!==S.map.height)S.mapPass.setSize(S.map.width,S.map.height);d.uniforms.shadow_pass.value=S.map.depthTexture,d.uniforms.resolution.value.set(S.map.width,S.map.height),d.uniforms.radius.value=S.radius,e.setRenderTarget(S.mapPass),e.clear(),e.renderBufferDirect(x,null,y,d,g,null),f.uniforms.shadow_pass.value=S.mapPass.texture,f.uniforms.resolution.value.set(S.map.width,S.map.height),f.uniforms.radius.value=S.radius,e.setRenderTarget(S.map),e.clear(),e.renderBufferDirect(x,null,y,f,g,null)}function b(S,x,y,C){let N=null,P=y.isPointLight===!0?S.customDistanceMaterial:S.customDepthMaterial;if(P!==void 0)N=P;else if(N=y.isPointLight===!0?l:a,e.localClippingEnabled&&x.clipShadows===!0&&Array.isArray(x.clippingPlanes)&&x.clippingPlanes.length!==0||x.displacementMap&&x.displacementScale!==0||x.alphaMap&&x.alphaTest>0||x.map&&x.alphaTest>0||x.alphaToCoverage===!0){let O=N.uuid,Z=x.uuid,I=c[O];if(I===void 0)I={},c[O]=I;let J=I[Z];if(J===void 0)J=N.clone(),I[Z]=J,x.addEventListener("dispose",T);N=J}if(N.visible=x.visible,N.wireframe=x.wireframe,C===cr)N.side=x.shadowSide!==null?x.shadowSide:x.side;else N.side=x.shadowSide!==null?x.shadowSide:h[x.side];if(N.alphaMap=x.alphaMap,N.alphaTest=x.alphaToCoverage===!0?0.5:x.alphaTest,N.map=x.map,N.clipShadows=x.clipShadows,N.clippingPlanes=x.clippingPlanes,N.clipIntersection=x.clipIntersection,N.displacementMap=x.displacementMap,N.displacementScale=x.displacementScale,N.displacementBias=x.displacementBias,N.wireframeLinewidth=x.wireframeLinewidth,N.linewidth=x.linewidth,y.isPointLight===!0&&N.isMeshDistanceMaterial===!0){let O=e.properties.get(N);O.light=y}return N}function M(S,x,y,C,N,P){if(S.visible===!1)return;if(S.layers.test(N)&&(S.isMesh||S.isLine||S.isPoints)){if((S.castShadow||S.receiveShadow&&P===cr)&&(!S.frustumCulled||S.intersectsFrustum(i))){S.modelViewMatrix.multiplyMatrices(y.matrixWorldInverse,S.matrixWorld);let I=t.update(S),J=S.material;if(Array.isArray(J)){let z=I.groups;for(let B=0,ae=z.length;B<ae;B++){let X=z[B],G=J[X.materialIndex];if(G&&G.visible){let se=b(S,G,C,P);S.onBeforeShadow(e,S,x,y,I,se,X),e.renderBufferDirect(y,null,I,se,S,X),S.onAfterShadow(e,S,x,y,I,se,X)}}}else if(J.visible){let z=b(S,J,C,P);S.onBeforeShadow(e,S,x,y,I,z,null),e.renderBufferDirect(y,null,I,z,S,null),S.onAfterShadow(e,S,x,y,I,z,null)}}}let Z=S.children;for(let I=0,J=Z.length;I<J;I++)M(Z[I],x,y,C,N,P)}function T(S){S.target.removeEventListener("dispose",T);for(let y in c){let C=c[y],N=S.target.uuid;if(N in C)C[N].dispose(),delete C[N]}}}function hM(e,t){function n(){let L=!1,K=new It,k=null,oe=new It(0,0,0,0);return{setMask:function(ue){if(k!==ue&&!L)e.colorMask(ue,ue,ue,ue),k=ue},setLocked:function(ue){L=ue},setClear:function(ue,pe,De,Ne,ve){if(ve===!0)ue*=Ne,pe*=Ne,De*=Ne;if(K.set(ue,pe,De,Ne),oe.equals(K)===!1)e.clearColor(ue,pe,De,Ne),oe.copy(K)},reset:function(){L=!1,k=null,oe.set(-1,0,0,0)}}}function i(){let L=!1,K=!1,k=null,oe=null,ue=null;return{setReversed:function(pe){if(K!==pe){let De=t.get("EXT_clip_control");if(pe)De.clipControlEXT(De.LOWER_LEFT_EXT,De.ZERO_TO_ONE_EXT);else De.clipControlEXT(De.LOWER_LEFT_EXT,De.NEGATIVE_ONE_TO_ONE_EXT);K=pe;let Ne=ue;ue=null,this.setClear(Ne)}},getReversed:function(){return K},setTest:function(pe){if(pe)we(e.DEPTH_TEST);else ut(e.DEPTH_TEST)},setMask:function(pe){if(k!==pe&&!L)e.depthMask(pe),k=pe},setFunc:function(pe){if(K)pe=rf[pe];if(oe!==pe){switch(pe){case Ld:e.depthFunc(e.NEVER);break;case Nd:e.depthFunc(e.ALWAYS);break;case Ud:e.depthFunc(e.LESS);break;case Vl:e.depthFunc(e.LEQUAL);break;case Dd:e.depthFunc(e.EQUAL);break;case Od:e.depthFunc(e.GEQUAL);break;case Fd:e.depthFunc(e.GREATER);break;case Bd:e.depthFunc(e.NOTEQUAL);break;default:e.depthFunc(e.LEQUAL)}oe=pe}},setLocked:function(pe){L=pe},setClear:function(pe){if(ue!==pe){if(ue=pe,K)pe=1-pe;e.clearDepth(pe)}},reset:function(){L=!1,k=null,oe=null,ue=null,K=!1}}}function s(){let L=!1,K=null,k=null,oe=null,ue=null,pe=null,De=null,Ne=null,ve=null;return{setTest:function(Ae){if(!L)if(Ae)we(e.STENCIL_TEST);else ut(e.STENCIL_TEST)},setMask:function(Ae){if(K!==Ae&&!L)e.stencilMask(Ae),K=Ae},setFunc:function(Ae,Qe,ye){if(k!==Ae||oe!==Qe||ue!==ye)e.stencilFunc(Ae,Qe,ye),k=Ae,oe=Qe,ue=ye},setOp:function(Ae,Qe,ye){if(pe!==Ae||De!==Qe||Ne!==ye)e.stencilOp(Ae,Qe,ye),pe=Ae,De=Qe,Ne=ye},setLocked:function(Ae){L=Ae},setClear:function(Ae){if(ve!==Ae)e.clearStencil(Ae),ve=Ae},reset:function(){L=!1,K=null,k=null,oe=null,ue=null,pe=null,De=null,Ne=null,ve=null}}}let r=new n,o=new i,a=new s,l={},c=new WeakMap,u={},h={},d={},f=new WeakMap,p=[],g=null,m=!1,_=null,E=null,b=null,M=null,T=null,S=null,x=null,y=new Te(0,0,0),C=0,N=!1,P=null,O=null,Z=null,I=null,J=null,z=e.getParameter(e.MAX_COMBINED_TEXTURE_IMAGE_UNITS),B=!1,ae=0,X=e.getParameter(e.VERSION);if(X.indexOf("WebGL")!==-1)ae=parseFloat(/^WebGL (\d)/.exec(X)[1]),B=ae>=1;else if(X.indexOf("OpenGL ES")!==-1)ae=parseFloat(/^OpenGL ES (\d)/.exec(X)[1]),B=ae>=2;let G=null,se={},Me=e.getParameter(e.SCISSOR_BOX),ee=e.getParameter(e.VIEWPORT),te=new It().fromArray(Me),Ee=new It().fromArray(ee);function Pe(L,K,k,oe){let ue=new Uint8Array(4),pe=e.createTexture();e.bindTexture(L,pe),e.texParameteri(L,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(L,e.TEXTURE_MAG_FILTER,e.NEAREST);for(let De=0;De<k;De++)if(L===e.TEXTURE_3D||L===e.TEXTURE_2D_ARRAY)e.texImage3D(K,0,e.RGBA,1,1,oe,0,e.RGBA,e.UNSIGNED_BYTE,ue);else e.texImage2D(K+De,0,e.RGBA,1,1,0,e.RGBA,e.UNSIGNED_BYTE,ue);return pe}let Ue={};Ue[e.TEXTURE_2D]=Pe(e.TEXTURE_2D,e.TEXTURE_2D,1),Ue[e.TEXTURE_CUBE_MAP]=Pe(e.TEXTURE_CUBE_MAP,e.TEXTURE_CUBE_MAP_POSITIVE_X,6),Ue[e.TEXTURE_2D_ARRAY]=Pe(e.TEXTURE_2D_ARRAY,e.TEXTURE_2D_ARRAY,1,1),Ue[e.TEXTURE_3D]=Pe(e.TEXTURE_3D,e.TEXTURE_3D,1,1),r.setClear(0,0,0,1),o.setClear(1),a.setClear(0),we(e.DEPTH_TEST),o.setFunc(Vl),Vt(!1),Ct(Bl),we(e.CULL_FACE),St(Es);function we(L){if(u[L]!==!0)e.enable(L),u[L]=!0}function ut(L){if(u[L]!==!1)e.disable(L),u[L]=!1}function je(L,K){if(d[L]!==K){if(e.bindFramebuffer(L,K),d[L]=K,L===e.DRAW_FRAMEBUFFER)d[e.FRAMEBUFFER]=K;if(L===e.FRAMEBUFFER)d[e.DRAW_FRAMEBUFFER]=K;return!0}return!1}function We(L,K){let k=p,oe=!1;if(L){if(k=f.get(K),k===void 0)k=[],f.set(K,k);let ue=L.textures;if(k.length!==ue.length||k[0]!==e.COLOR_ATTACHMENT0){for(let pe=0,De=ue.length;pe<De;pe++)k[pe]=e.COLOR_ATTACHMENT0+pe;k.length=ue.length,oe=!0}}else if(k[0]!==e.BACK)k[0]=e.BACK,oe=!0;if(oe)e.drawBuffers(k)}function lt(L){if(g!==L)return e.useProgram(L),g=L,!0;return!1}let Ke={[ur]:e.FUNC_ADD,[fd]:e.FUNC_SUBTRACT,[pd]:e.FUNC_REVERSE_SUBTRACT};Ke[md]=e.MIN,Ke[gd]=e.MAX;let xt={[_d]:e.ZERO,[xd]:e.ONE,[yd]:e.SRC_COLOR,[Md]:e.SRC_ALPHA,[Ad]:e.SRC_ALPHA_SATURATE,[Td]:e.DST_COLOR,[Ed]:e.DST_ALPHA,[vd]:e.ONE_MINUS_SRC_COLOR,[Sd]:e.ONE_MINUS_SRC_ALPHA,[wd]:e.ONE_MINUS_DST_COLOR,[bd]:e.ONE_MINUS_DST_ALPHA,[Rd]:e.CONSTANT_COLOR,[Cd]:e.ONE_MINUS_CONSTANT_COLOR,[Pd]:e.CONSTANT_ALPHA,[Id]:e.ONE_MINUS_CONSTANT_ALPHA};function St(L,K,k,oe,ue,pe,De,Ne,ve,Ae){if(L===Es){if(m===!0)ut(e.BLEND),m=!1;return}if(m===!1)we(e.BLEND),m=!0;if(L!==dd){if(L!==_||Ae!==N){if(E!==ur||T!==ur)e.blendEquation(e.FUNC_ADD),E=ur,T=ur;if(Ae)switch(L){case Xr:e.blendFuncSeparate(e.ONE,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA);break;case Hl:e.blendFunc(e.ONE,e.ONE);break;case kl:e.blendFuncSeparate(e.ZERO,e.ONE_MINUS_SRC_COLOR,e.ZERO,e.ONE);break;case zl:e.blendFuncSeparate(e.DST_COLOR,e.ONE_MINUS_SRC_ALPHA,e.ZERO,e.ONE);break;default:Ze("WebGLState: Invalid blending: ",L);break}else switch(L){case Xr:e.blendFuncSeparate(e.SRC_ALPHA,e.ONE_MINUS_SRC_ALPHA,e.ONE,e.ONE_MINUS_SRC_ALPHA);break;case Hl:e.blendFuncSeparate(e.SRC_ALPHA,e.ONE,e.ONE,e.ONE);break;case kl:Ze("WebGLState: SubtractiveBlending requires material.premultipliedAlpha = true");break;case zl:Ze("WebGLState: MultiplyBlending requires material.premultipliedAlpha = true");break;default:Ze("WebGLState: Invalid blending: ",L);break}b=null,M=null,S=null,x=null,y.set(0,0,0),C=0,_=L,N=Ae}return}if(ue=ue||K,pe=pe||k,De=De||oe,K!==E||ue!==T)e.blendEquationSeparate(Ke[K],Ke[ue]),E=K,T=ue;if(k!==b||oe!==M||pe!==S||De!==x)e.blendFuncSeparate(xt[k],xt[oe],xt[pe],xt[De]),b=k,M=oe,S=pe,x=De;if(Ne.equals(y)===!1||ve!==C)e.blendColor(Ne.r,Ne.g,Ne.b,ve),y.copy(Ne),C=ve;_=L,N=!1}function kt(L,K){L.side===jt?ut(e.CULL_FACE):we(e.CULL_FACE);let k=L.side===dn;if(K)k=!k;Vt(k),L.blending===Xr&&L.transparent===!1?St(Es):St(L.blending,L.blendEquation,L.blendSrc,L.blendDst,L.blendEquationAlpha,L.blendSrcAlpha,L.blendDstAlpha,L.blendColor,L.blendAlpha,L.premultipliedAlpha),o.setFunc(L.depthFunc),o.setTest(L.depthTest),o.setMask(L.depthWrite),r.setMask(L.colorWrite);let oe=L.stencilWrite;if(a.setTest(oe),oe)a.setMask(L.stencilWriteMask),a.setFunc(L.stencilFunc,L.stencilRef,L.stencilFuncMask),a.setOp(L.stencilFail,L.stencilZFail,L.stencilZPass);Ot(L.polygonOffset,L.polygonOffsetFactor,L.polygonOffsetUnits),L.alphaToCoverage===!0?we(e.SAMPLE_ALPHA_TO_COVERAGE):ut(e.SAMPLE_ALPHA_TO_COVERAGE)}function Vt(L){if(P!==L){if(L)e.frontFace(e.CW);else e.frontFace(e.CCW);P=L}}function Ct(L){if(L!==cd){if(we(e.CULL_FACE),L!==O)if(L===Bl)e.cullFace(e.BACK);else if(L===ud)e.cullFace(e.FRONT);else e.cullFace(e.FRONT_AND_BACK)}else ut(e.CULL_FACE);O=L}function Tt(L){if(L!==Z){if(B)e.lineWidth(L);Z=L}}function Ot(L,K,k){if(L){if(we(e.POLYGON_OFFSET_FILL),I!==K||J!==k){if(I=K,J=k,o.getReversed())K=-K,k=-k;e.polygonOffset(K,k)}}else ut(e.POLYGON_OFFSET_FILL)}function zt(L){if(L)we(e.SCISSOR_TEST);else ut(e.SCISSOR_TEST)}function en(L){if(L===void 0)L=e.TEXTURE0+z-1;if(G!==L)e.activeTexture(L),G=L}function D(L,K,k){if(k===void 0)if(G===null)k=e.TEXTURE0+z-1;else k=G;let oe=se[k];if(oe===void 0)oe={type:void 0,texture:void 0},se[k]=oe;if(oe.type!==L||oe.texture!==K){if(G!==k)e.activeTexture(k),G=k;e.bindTexture(L,K||Ue[L]),oe.type=L,oe.texture=K}}function Ht(){let L=se[G];if(L!==void 0&&L.type!==void 0)e.bindTexture(L.type,null),L.type=void 0,L.texture=void 0}function nt(){try{e.compressedTexImage2D(...arguments)}catch(L){Ze("WebGLState:",L)}}function At(){try{e.compressedTexImage3D(...arguments)}catch(L){Ze("WebGLState:",L)}}function j(){try{e.texSubImage2D(...arguments)}catch(L){Ze("WebGLState:",L)}}function be(){try{e.texSubImage3D(...arguments)}catch(L){Ze("WebGLState:",L)}}function le(){try{e.compressedTexSubImage2D(...arguments)}catch(L){Ze("WebGLState:",L)}}function de(){try{e.compressedTexSubImage3D(...arguments)}catch(L){Ze("WebGLState:",L)}}function _t(){try{e.texStorage2D(...arguments)}catch(L){Ze("WebGLState:",L)}}function R(){try{e.texStorage3D(...arguments)}catch(L){Ze("WebGLState:",L)}}function v(){try{e.texImage2D(...arguments)}catch(L){Ze("WebGLState:",L)}}function F(){try{e.texImage3D(...arguments)}catch(L){Ze("WebGLState:",L)}}function ie(L){if(h[L]!==void 0)return h[L];else return e.getParameter(L)}function ne(L,K){if(h[L]!==K)e.pixelStorei(L,K),h[L]=K}function ce(L){if(te.equals(L)===!1)e.scissor(L.x,L.y,L.z,L.w),te.copy(L)}function he(L){if(Ee.equals(L)===!1)e.viewport(L.x,L.y,L.z,L.w),Ee.copy(L)}function Y(L,K){let k=c.get(K);if(k===void 0)k=new WeakMap,c.set(K,k);let oe=k.get(L);if(oe===void 0)oe=e.getUniformBlockIndex(K,L.name),e.uniformBlockBinding(K,oe,oe),k.set(L,oe)}function Q(L,K,k){let ue=c.get(K).get(L);if(l[ue]!==k)e.bindBufferBase(e.UNIFORM_BUFFER,ue,k),l[ue]=k}function re(){e.disable(e.BLEND),e.disable(e.CULL_FACE),e.disable(e.DEPTH_TEST),e.disable(e.POLYGON_OFFSET_FILL),e.disable(e.SCISSOR_TEST),e.disable(e.STENCIL_TEST),e.disable(e.SAMPLE_ALPHA_TO_COVERAGE),e.blendEquation(e.FUNC_ADD),e.blendFunc(e.ONE,e.ZERO),e.blendFuncSeparate(e.ONE,e.ZERO,e.ONE,e.ZERO),e.blendColor(0,0,0,0),e.colorMask(!0,!0,!0,!0),e.clearColor(0,0,0,0),e.depthMask(!0),e.depthFunc(e.LESS),o.setReversed(!1),e.clearDepth(1),e.stencilMask(4294967295),e.stencilFunc(e.ALWAYS,0,4294967295),e.stencilOp(e.KEEP,e.KEEP,e.KEEP),e.clearStencil(0),e.cullFace(e.BACK),e.frontFace(e.CCW),e.polygonOffset(0,0),e.activeTexture(e.TEXTURE0),e.bindFramebuffer(e.FRAMEBUFFER,null),e.bindFramebuffer(e.DRAW_FRAMEBUFFER,null),e.bindFramebuffer(e.READ_FRAMEBUFFER,null),e.useProgram(null),e.lineWidth(1),e.scissor(0,0,e.canvas.width,e.canvas.height),e.viewport(0,0,e.canvas.width,e.canvas.height),e.pixelStorei(e.PACK_ALIGNMENT,4),e.pixelStorei(e.UNPACK_ALIGNMENT,4),e.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,!1),e.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!1),e.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,e.BROWSER_DEFAULT_WEBGL),e.pixelStorei(e.PACK_ROW_LENGTH,0),e.pixelStorei(e.PACK_SKIP_PIXELS,0),e.pixelStorei(e.PACK_SKIP_ROWS,0),e.pixelStorei(e.UNPACK_ROW_LENGTH,0),e.pixelStorei(e.UNPACK_IMAGE_HEIGHT,0),e.pixelStorei(e.UNPACK_SKIP_PIXELS,0),e.pixelStorei(e.UNPACK_SKIP_ROWS,0),e.pixelStorei(e.UNPACK_SKIP_IMAGES,0),u={},h={},G=null,se={},d={},l={},f=new WeakMap,p=[],g=null,m=!1,_=null,E=null,b=null,M=null,T=null,S=null,x=null,y=new Te(0,0,0),C=0,N=!1,P=null,O=null,Z=null,I=null,J=null,te.set(0,0,e.canvas.width,e.canvas.height),Ee.set(0,0,e.canvas.width,e.canvas.height),r.reset(),o.reset(),a.reset()}return{buffers:{color:r,depth:o,stencil:a},enable:we,disable:ut,bindFramebuffer:je,drawBuffers:We,useProgram:lt,setBlending:St,setMaterial:kt,setFlipSided:Vt,setCullFace:Ct,setLineWidth:Tt,setPolygonOffset:Ot,setScissorTest:zt,activeTexture:en,bindTexture:D,unbindTexture:Ht,compressedTexImage2D:nt,compressedTexImage3D:At,texImage2D:v,texImage3D:F,pixelStorei:ne,getParameter:ie,updateUBOMapping:Y,uniformBlockBinding:Q,texStorage2D:_t,texStorage3D:R,texSubImage2D:j,texSubImage3D:be,compressedTexSubImage2D:le,compressedTexSubImage3D:de,scissor:ce,viewport:he,reset:re}}function dM(e,t,n,i,s,r,o){let a=t.has("WEBGL_multisampled_render_to_texture")?t.get("WEBGL_multisampled_render_to_texture"):null,l=typeof navigator>"u"?!1:/OculusBrowser/g.test(navigator.userAgent),c=new Fe,u=new WeakMap,h=new Set,d,f=new WeakMap,p=new Set,g=new FinalizationRegistry((R)=>p.delete(R)),m=!1;try{m=typeof OffscreenCanvas<"u"&&new OffscreenCanvas(1,1).getContext("2d")!==null}catch(R){}function _(R,v){return m?new OffscreenCanvas(R,v):ar("canvas")}function E(R,v,F){let ie=1,ne=_t(R);if(ne.width>F||ne.height>F)ie=F/Math.max(ne.width,ne.height);if(ie<1)if(typeof HTMLImageElement<"u"&&R instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&R instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&R instanceof ImageBitmap||typeof VideoFrame<"u"&&R instanceof VideoFrame){let ce=Math.floor(ie*ne.width),he=Math.floor(ie*ne.height);if(d===void 0)d=_(ce,he);let Y=v?_(ce,he):d;return Y.width=ce,Y.height=he,Y.getContext("2d").drawImage(R,0,0,ce,he),He("WebGLRenderer: Texture has been resized from ("+ne.width+"x"+ne.height+") to ("+ce+"x"+he+")."),Y}else{if("data"in R)He("WebGLRenderer: Image in DataTexture is too big ("+ne.width+"x"+ne.height+").");return R}return R}function b(R){return R.generateMipmaps}function M(R){e.generateMipmap(R)}function T(R){if(R.isWebGLCubeRenderTarget)return e.TEXTURE_CUBE_MAP;if(R.isWebGL3DRenderTarget)return e.TEXTURE_3D;if(R.isWebGLArrayRenderTarget||R.isCompressedArrayTexture)return e.TEXTURE_2D_ARRAY;return e.TEXTURE_2D}function S(R,v,F,ie,ne,ce=!1){if(R!==null){if(e[R]!==void 0)return e[R];He("WebGLRenderer: Attempt to use non-existing WebGL internal format '"+R+"'")}let he;if(ie){if(he=t.get("EXT_texture_norm16"),!he)He("WebGLRenderer: Unable to use normalized textures without EXT_texture_norm16 extension")}let Y=v;if(v===e.RED){if(F===e.FLOAT)Y=e.R32F;if(F===e.HALF_FLOAT)Y=e.R16F;if(F===e.UNSIGNED_BYTE)Y=e.R8;if(F===e.UNSIGNED_SHORT&&he)Y=he.R16_EXT;if(F===e.SHORT&&he)Y=he.R16_SNORM_EXT}if(v===e.RED_INTEGER){if(F===e.UNSIGNED_BYTE)Y=e.R8UI;if(F===e.UNSIGNED_SHORT)Y=e.R16UI;if(F===e.UNSIGNED_INT)Y=e.R32UI;if(F===e.BYTE)Y=e.R8I;if(F===e.SHORT)Y=e.R16I;if(F===e.INT)Y=e.R32I}if(v===e.RG){if(F===e.FLOAT)Y=e.RG32F;if(F===e.HALF_FLOAT)Y=e.RG16F;if(F===e.UNSIGNED_BYTE)Y=e.RG8;if(F===e.UNSIGNED_SHORT&&he)Y=he.RG16_EXT;if(F===e.SHORT&&he)Y=he.RG16_SNORM_EXT}if(v===e.RG_INTEGER){if(F===e.UNSIGNED_BYTE)Y=e.RG8UI;if(F===e.UNSIGNED_SHORT)Y=e.RG16UI;if(F===e.UNSIGNED_INT)Y=e.RG32UI;if(F===e.BYTE)Y=e.RG8I;if(F===e.SHORT)Y=e.RG16I;if(F===e.INT)Y=e.RG32I}if(v===e.RGB_INTEGER){if(F===e.UNSIGNED_BYTE)Y=e.RGB8UI;if(F===e.UNSIGNED_SHORT)Y=e.RGB16UI;if(F===e.UNSIGNED_INT)Y=e.RGB32UI;if(F===e.BYTE)Y=e.RGB8I;if(F===e.SHORT)Y=e.RGB16I;if(F===e.INT)Y=e.RGB32I}if(v===e.RGBA_INTEGER){if(F===e.UNSIGNED_BYTE)Y=e.RGBA8UI;if(F===e.UNSIGNED_SHORT)Y=e.RGBA16UI;if(F===e.UNSIGNED_INT)Y=e.RGBA32UI;if(F===e.BYTE)Y=e.RGBA8I;if(F===e.SHORT)Y=e.RGBA16I;if(F===e.INT)Y=e.RGBA32I}if(v===e.RGB){if(F===e.UNSIGNED_SHORT&&he)Y=he.RGB16_EXT;if(F===e.SHORT&&he)Y=he.RGB16_SNORM_EXT;if(F===e.UNSIGNED_INT_5_9_9_9_REV)Y=e.RGB9_E5;if(F===e.UNSIGNED_INT_10F_11F_11F_REV)Y=e.R11F_G11F_B10F}if(v===e.RGBA){let Q=ce?Nc:st.getTransfer(ne);if(F===e.FLOAT)Y=e.RGBA32F;if(F===e.HALF_FLOAT)Y=e.RGBA16F;if(F===e.UNSIGNED_BYTE)Y=Q===Dt?e.SRGB8_ALPHA8:e.RGBA8;if(F===e.UNSIGNED_SHORT&&he)Y=he.RGBA16_EXT;if(F===e.SHORT&&he)Y=he.RGBA16_SNORM_EXT;if(F===e.UNSIGNED_SHORT_4_4_4_4)Y=e.RGBA4;if(F===e.UNSIGNED_SHORT_5_5_5_1)Y=e.RGB5_A1}if(Y===e.R16F||Y===e.R32F||Y===e.RG16F||Y===e.RG32F||Y===e.RGBA16F||Y===e.RGBA32F)t.get("EXT_color_buffer_float");return Y}function x(R,v){let F;if(R){if(v===null||v===Ji||v===bs)F=e.DEPTH24_STENCIL8;else if(v===Ai)F=e.DEPTH32F_STENCIL8;else if(v===Yr)F=e.DEPTH24_STENCIL8,He("DepthTexture: 16 bit depth attachment is not supported with stencil. Using 24-bit attachment.")}else if(v===null||v===Ji||v===bs)F=e.DEPTH_COMPONENT24;else if(v===Ai)F=e.DEPTH_COMPONENT32F;else if(v===Yr)F=e.DEPTH_COMPONENT16;return F}function y(R,v){if(b(R)===!0||R.isFramebufferTexture&&R.minFilter!==An&&R.minFilter!==rn)return Math.log2(Math.max(v.width,v.height))+1;else if(R.mipmaps.length>0)return R.mipmaps.length;else if(R.isCompressedTexture&&Array.isArray(R.image))return v.mipmaps.length;else return 1}function C(R){let v=new WeakRef(R);i.get(R).__ref=v,p.add(v),g.register(R,v,v)}function N(R){let v=i.get(R).__ref;if(v===void 0)return;p.delete(v),g.unregister(v)}function P(R){Z(R.target)}function O(R){I(R.target)}function Z(R){if(R.removeEventListener("dispose",P),N(R),z(R),R.isVideoTexture)u.delete(R);if(R.isHTMLTexture)h.delete(R)}function I(R){R.removeEventListener("dispose",O),N(R),ae(R)}function J(){for(let R of p){let v=R.deref();if(v===void 0)continue;if(v.isRenderTarget===!0)I(v);else Z(v)}p.clear(),h.clear()}function z(R){let v=i.get(R);if(v.__webglInit===void 0)return;let F=R.source,ie=f.get(F);if(ie){let ne=ie[v.__cacheKey];if(ne.usedTimes--,ne.usedTimes===0)B(R);if(Object.keys(ie).length===0)f.delete(F)}i.remove(R)}function B(R){let v=i.get(R);e.deleteTexture(v.__webglTexture);let F=R.source,ie=f.get(F);delete ie[v.__cacheKey],o.memory.textures--}function ae(R){let v=i.get(R);if(v.__depthDisposeCallback)v.__depthDisposeCallback();let F=R.depthTexture;if(F&&F.renderTarget===R)Z(F);if(R.isWebGLCubeRenderTarget)for(let ne=0;ne<6;ne++){if(Array.isArray(v.__webglFramebuffer[ne]))for(let ce=0;ce<v.__webglFramebuffer[ne].length;ce++)e.deleteFramebuffer(v.__webglFramebuffer[ne][ce]);else e.deleteFramebuffer(v.__webglFramebuffer[ne]);if(v.__webglDepthbuffer)e.deleteRenderbuffer(v.__webglDepthbuffer[ne])}else{if(Array.isArray(v.__webglFramebuffer))for(let ne=0;ne<v.__webglFramebuffer.length;ne++)e.deleteFramebuffer(v.__webglFramebuffer[ne]);else e.deleteFramebuffer(v.__webglFramebuffer);if(v.__webglDepthbuffer)e.deleteRenderbuffer(v.__webglDepthbuffer);if(v.__webglMultisampledFramebuffer)e.deleteFramebuffer(v.__webglMultisampledFramebuffer);if(v.__webglColorRenderbuffer){for(let ne=0;ne<v.__webglColorRenderbuffer.length;ne++)if(v.__webglColorRenderbuffer[ne])e.deleteRenderbuffer(v.__webglColorRenderbuffer[ne])}if(v.__webglDepthRenderbuffer)e.deleteRenderbuffer(v.__webglDepthRenderbuffer)}let ie=R.textures;for(let ne=0,ce=ie.length;ne<ce;ne++){let he=i.get(ie[ne]);if(he.__webglTexture)e.deleteTexture(he.__webglTexture),o.memory.textures--;i.remove(ie[ne])}i.remove(R)}let X=0;function G(){X=0}function se(){return X}function Me(R){X=R}function ee(){let R=X;if(R>=s.maxTextures)He("WebGLTextures: Trying to use "+(R+1)+" texture units while this GPU supports only "+s.maxTextures);return X+=1,R}function te(R){let v=[];return v.push(R.wrapS),v.push(R.wrapT),v.push(R.wrapR||0),v.push(R.magFilter),v.push(R.minFilter),v.push(R.anisotropy),v.push(R.internalFormat),v.push(R.format),v.push(R.type),v.push(R.generateMipmaps),v.push(R.mipmapsAutoUpdate),v.push(R.premultiplyAlpha),v.push(R.flipY),v.push(R.unpackAlignment),v.push(R.colorSpace),v.join()}function Ee(R,v){let F=i.get(R);if(R.isVideoTexture)le(R);if(R.isRenderTargetTexture===!1&&R.isExternalTexture!==!0&&R.version>0&&F.__version!==R.version){let ie=R.image;if(ie===null)He("WebGLRenderer: Texture marked for update but no image data found.");else if(ie.complete===!1)He("WebGLRenderer: Texture marked for update but image is incomplete");else{kt(F,R,v);return}}else if(R.isExternalTexture)F.__webglTexture=R.sourceTexture?R.sourceTexture:null;n.bindTexture(e.TEXTURE_2D,F.__webglTexture,e.TEXTURE0+v)}function Pe(R,v){let F=i.get(R);if(R.isRenderTargetTexture===!1&&R.version>0&&F.__version!==R.version){kt(F,R,v);return}else if(R.isExternalTexture)F.__webglTexture=R.sourceTexture?R.sourceTexture:null;n.bindTexture(e.TEXTURE_2D_ARRAY,F.__webglTexture,e.TEXTURE0+v)}function Ue(R,v){let F=i.get(R);if(R.isRenderTargetTexture===!1&&R.version>0&&F.__version!==R.version){kt(F,R,v);return}n.bindTexture(e.TEXTURE_3D,F.__webglTexture,e.TEXTURE0+v)}function we(R,v){let F=i.get(R);if(R.version>0&&F.__version!==R.version){Vt(F,R,v);return}n.bindTexture(e.TEXTURE_CUBE_MAP,F.__webglTexture,e.TEXTURE0+v)}let ut={[$i]:e.REPEAT,[ji]:e.CLAMP_TO_EDGE,[dr]:e.MIRRORED_REPEAT},je={[An]:e.NEAREST,[fr]:e.NEAREST_MIPMAP_NEAREST,[wi]:e.NEAREST_MIPMAP_LINEAR,[rn]:e.LINEAR,[Ki]:e.LINEAR_MIPMAP_NEAREST,[Rn]:e.LINEAR_MIPMAP_LINEAR},We={[jd]:e.NEVER,[Oc]:e.ALWAYS,[Kd]:e.LESS,[Uc]:e.LEQUAL,[Jd]:e.EQUAL,[Dc]:e.GEQUAL,[Qd]:e.GREATER,[ef]:e.NOTEQUAL};function lt(R,v){if(v.type===Ai&&t.has("OES_texture_float_linear")===!1&&(v.magFilter===rn||v.magFilter===Ki||v.magFilter===wi||v.magFilter===Rn||v.minFilter===rn||v.minFilter===Ki||v.minFilter===wi||v.minFilter===Rn))He("WebGLRenderer: Unable to use linear filtering with floating point textures. OES_texture_float_linear not supported on this device.");if(e.texParameteri(R,e.TEXTURE_WRAP_S,ut[v.wrapS]),e.texParameteri(R,e.TEXTURE_WRAP_T,ut[v.wrapT]),R===e.TEXTURE_3D||R===e.TEXTURE_2D_ARRAY)e.texParameteri(R,e.TEXTURE_WRAP_R,ut[v.wrapR]);if(e.texParameteri(R,e.TEXTURE_MAG_FILTER,je[v.magFilter]),e.texParameteri(R,e.TEXTURE_MIN_FILTER,je[v.minFilter]),v.compareFunction)e.texParameteri(R,e.TEXTURE_COMPARE_MODE,e.COMPARE_REF_TO_TEXTURE),e.texParameteri(R,e.TEXTURE_COMPARE_FUNC,We[v.compareFunction]);if(t.has("EXT_texture_filter_anisotropic")===!0){if(v.magFilter===An)return;if(v.minFilter!==wi&&v.minFilter!==Rn)return;if(v.type===Ai&&t.has("OES_texture_float_linear")===!1)return;if(v.anisotropy>1||i.get(v).__currentAnisotropy){let F=t.get("EXT_texture_filter_anisotropic");e.texParameterf(R,F.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(v.anisotropy,s.getMaxAnisotropy())),i.get(v).__currentAnisotropy=v.anisotropy}}}function Ke(R,v){let F=!1;if(R.__webglInit===void 0)R.__webglInit=!0,v.addEventListener("dispose",P),C(v);let ie=v.source,ne=f.get(ie);if(ne===void 0)ne={},f.set(ie,ne);let ce=te(v);if(ce!==R.__cacheKey){if(ne[ce]===void 0)ne[ce]={texture:e.createTexture(),usedTimes:0},o.memory.textures++,F=!0;ne[ce].usedTimes++;let he=ne[R.__cacheKey];if(he!==void 0){if(ne[R.__cacheKey].usedTimes--,he.usedTimes===0)B(v)}R.__cacheKey=ce,R.__webglTexture=ne[ce].texture}return F}function xt(R,v,F){return Math.floor(Math.floor(R/F)/v)}function St(R,v,F,ie){let ce=R.updateRanges;if(ce.length===0)n.texSubImage2D(e.TEXTURE_2D,0,0,0,v.width,v.height,F,ie,v.data);else{ce.sort((L,K)=>L.start-K.start);let he=0;for(let L=1;L<ce.length;L++){let K=ce[he],k=ce[L],oe=K.start+K.count,ue=xt(k.start,v.width,4),pe=xt(K.start,v.width,4);if(k.start<=oe+1&&ue===pe&&xt(k.start+k.count-1,v.width,4)===ue)K.count=Math.max(K.count,k.start+k.count-K.start);else++he,ce[he]=k}ce.length=he+1;let Y=n.getParameter(e.UNPACK_ROW_LENGTH),Q=n.getParameter(e.UNPACK_SKIP_PIXELS),re=n.getParameter(e.UNPACK_SKIP_ROWS);n.pixelStorei(e.UNPACK_ROW_LENGTH,v.width);for(let L=0,K=ce.length;L<K;L++){let k=ce[L],oe=Math.floor(k.start/4),ue=Math.ceil(k.count/4),pe=oe%v.width,De=Math.floor(oe/v.width),Ne=ue,ve=1;n.pixelStorei(e.UNPACK_SKIP_PIXELS,pe),n.pixelStorei(e.UNPACK_SKIP_ROWS,De),n.texSubImage2D(e.TEXTURE_2D,0,pe,De,Ne,1,F,ie,v.data)}R.clearUpdateRanges(),n.pixelStorei(e.UNPACK_ROW_LENGTH,Y),n.pixelStorei(e.UNPACK_SKIP_PIXELS,Q),n.pixelStorei(e.UNPACK_SKIP_ROWS,re)}}function kt(R,v,F){let ie=e.TEXTURE_2D;if(v.isDataArrayTexture||v.isCompressedArrayTexture)ie=e.TEXTURE_2D_ARRAY;if(v.isData3DTexture)ie=e.TEXTURE_3D;let ne=Ke(R,v),ce=v.source;n.bindTexture(ie,R.__webglTexture,e.TEXTURE0+F);let he=i.get(ce);if(ce.version!==he.__version||ne===!0){if(n.activeTexture(e.TEXTURE0+F),(typeof ImageBitmap<"u"&&v.image instanceof ImageBitmap)===!1){let ve=st.getPrimaries(st.workingColorSpace),Ae=v.colorSpace===Ri?null:st.getPrimaries(v.colorSpace),Qe=v.colorSpace===Ri||ve===Ae?e.NONE:e.BROWSER_DEFAULT_WEBGL;n.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,v.flipY),n.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,v.premultiplyAlpha),n.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,Qe)}n.pixelStorei(e.UNPACK_ALIGNMENT,v.unpackAlignment);let Q=E(v.image,!1,s.maxTextureSize);Q=de(v,Q);let re=r.convert(v.format,v.colorSpace),L=r.convert(v.type),K=S(v.internalFormat,re,L,v.normalized,v.colorSpace,v.isVideoTexture);lt(ie,v);let k,oe=v.mipmaps,ue=v.isVideoTexture!==!0,pe=he.__version===void 0||ne===!0,De=ce.dataReady,Ne=y(v,Q);if(v.isDepthTexture){if(K=x(v.format===Qi,v.type),pe)if(ue)n.texStorage2D(e.TEXTURE_2D,1,K,Q.width,Q.height);else n.texImage2D(e.TEXTURE_2D,0,K,Q.width,Q.height,0,re,L,null)}else if(v.isDataTexture)if(oe.length>0){if(ue&&pe)n.texStorage2D(e.TEXTURE_2D,Ne,K,oe[0].width,oe[0].height);for(let ve=0,Ae=oe.length;ve<Ae;ve++)if(k=oe[ve],ue){if(De)n.texSubImage2D(e.TEXTURE_2D,ve,0,0,k.width,k.height,re,L,k.data)}else n.texImage2D(e.TEXTURE_2D,ve,K,k.width,k.height,0,re,L,k.data);v.generateMipmaps=!1}else if(ue){if(pe)n.texStorage2D(e.TEXTURE_2D,Ne,K,Q.width,Q.height);if(De)St(v,Q,re,L)}else n.texImage2D(e.TEXTURE_2D,0,K,Q.width,Q.height,0,re,L,Q.data);else if(v.isCompressedTexture)if(v.isCompressedArrayTexture){if(ue&&pe)n.texStorage3D(e.TEXTURE_2D_ARRAY,Ne,K,oe[0].width,oe[0].height,Q.depth);for(let ve=0,Ae=oe.length;ve<Ae;ve++)if(k=oe[ve],v.format!==jn)if(re!==null)if(ue){if(De)if(v.layerUpdates.size>0){let Qe=ru(k.width,k.height,v.format,v.type);for(let ye of v.layerUpdates){let Je=k.data.subarray(ye*Qe/k.data.BYTES_PER_ELEMENT,(ye+1)*Qe/k.data.BYTES_PER_ELEMENT);n.compressedTexSubImage3D(e.TEXTURE_2D_ARRAY,ve,0,0,ye,k.width,k.height,1,re,Je)}}else n.compressedTexSubImage3D(e.TEXTURE_2D_ARRAY,ve,0,0,0,k.width,k.height,Q.depth,re,k.data)}else n.compressedTexImage3D(e.TEXTURE_2D_ARRAY,ve,K,k.width,k.height,Q.depth,0,k.data,0,0);else He("WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()");else if(ue){if(De)n.texSubImage3D(e.TEXTURE_2D_ARRAY,ve,0,0,0,k.width,k.height,Q.depth,re,L,k.data)}else n.texImage3D(e.TEXTURE_2D_ARRAY,ve,K,k.width,k.height,Q.depth,0,re,L,k.data);if(v.layerUpdates.size>0)v.clearLayerUpdates()}else{if(ue&&pe)n.texStorage2D(e.TEXTURE_2D,Ne,K,oe[0].width,oe[0].height);for(let ve=0,Ae=oe.length;ve<Ae;ve++)if(k=oe[ve],v.format!==jn)if(re!==null)if(ue){if(De)n.compressedTexSubImage2D(e.TEXTURE_2D,ve,0,0,k.width,k.height,re,k.data)}else n.compressedTexImage2D(e.TEXTURE_2D,ve,K,k.width,k.height,0,k.data);else He("WebGLRenderer: Attempt to load unsupported compressed texture format in .uploadTexture()");else if(ue){if(De)n.texSubImage2D(e.TEXTURE_2D,ve,0,0,k.width,k.height,re,L,k.data)}else n.texImage2D(e.TEXTURE_2D,ve,K,k.width,k.height,0,re,L,k.data)}else if(v.isDataArrayTexture)if(ue){if(pe)n.texStorage3D(e.TEXTURE_2D_ARRAY,Ne,K,Q.width,Q.height,Q.depth);if(De)if(v.layerUpdates.size>0){let ve=ru(Q.width,Q.height,v.format,v.type);for(let Ae of v.layerUpdates){let Qe=Q.data.subarray(Ae*ve/Q.data.BYTES_PER_ELEMENT,(Ae+1)*ve/Q.data.BYTES_PER_ELEMENT);n.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,0,Ae,Q.width,Q.height,1,re,L,Qe)}v.clearLayerUpdates()}else n.texSubImage3D(e.TEXTURE_2D_ARRAY,0,0,0,0,Q.width,Q.height,Q.depth,re,L,Q.data)}else n.texImage3D(e.TEXTURE_2D_ARRAY,0,K,Q.width,Q.height,Q.depth,0,re,L,Q.data);else if(v.isData3DTexture)if(ue){if(pe)n.texStorage3D(e.TEXTURE_3D,Ne,K,Q.width,Q.height,Q.depth);if(De)n.texSubImage3D(e.TEXTURE_3D,0,0,0,0,Q.width,Q.height,Q.depth,re,L,Q.data)}else n.texImage3D(e.TEXTURE_3D,0,K,Q.width,Q.height,Q.depth,0,re,L,Q.data);else if(v.isFramebufferTexture){if(pe)if(ue)n.texStorage2D(e.TEXTURE_2D,Ne,K,Q.width,Q.height);else{let ve=Q.width,Ae=Q.height;for(let Qe=0;Qe<Ne;Qe++)n.texImage2D(e.TEXTURE_2D,Qe,K,ve,Ae,0,re,L,null),ve>>=1,Ae>>=1}}else if(v.isHTMLTexture){if("texElementImage2D"in e){let ve=e.canvas;if(!ve.hasAttribute("layoutsubtree"))ve.setAttribute("layoutsubtree","true");if(Q.parentNode!==ve){ve.appendChild(Q),h.add(v),ve.onpaint=(Ae)=>{let Qe=Ae.changedElements;for(let ye of h)if(Qe.includes(ye.image))ye.needsUpdate=!0},ve.requestPaint();return}if(e.texElementImage2D.length===3)e.texElementImage2D(e.TEXTURE_2D,e.RGBA8,Q);else{let{RGBA:Qe,RGBA:ye,UNSIGNED_BYTE:Je}=e;e.texElementImage2D(e.TEXTURE_2D,0,Qe,ye,Je,Q)}e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE)}}else if(oe.length>0){if(ue&&pe){let ve=_t(oe[0]);n.texStorage2D(e.TEXTURE_2D,Ne,K,ve.width,ve.height)}for(let ve=0,Ae=oe.length;ve<Ae;ve++)if(k=oe[ve],ue){if(De)n.texSubImage2D(e.TEXTURE_2D,ve,0,0,re,L,k)}else n.texImage2D(e.TEXTURE_2D,ve,K,re,L,k);v.generateMipmaps=!1}else if(ue){if(pe){let ve=_t(Q);n.texStorage2D(e.TEXTURE_2D,Ne,K,ve.width,ve.height)}if(De)n.texSubImage2D(e.TEXTURE_2D,0,0,0,re,L,Q)}else n.texImage2D(e.TEXTURE_2D,0,K,re,L,Q);if(b(v)&&v.mipmapsAutoUpdate===!0)M(ie);if(he.__version=ce.version,v.onUpdate)v.onUpdate(v)}R.__version=v.version}function Vt(R,v,F){if(v.image.length!==6)return;let ie=Ke(R,v),ne=v.source;n.bindTexture(e.TEXTURE_CUBE_MAP,R.__webglTexture,e.TEXTURE0+F);let ce=i.get(ne);if(ne.version!==ce.__version||ie===!0){n.activeTexture(e.TEXTURE0+F);let he=st.getPrimaries(st.workingColorSpace),Y=v.colorSpace===Ri?null:st.getPrimaries(v.colorSpace),Q=v.colorSpace===Ri||he===Y?e.NONE:e.BROWSER_DEFAULT_WEBGL;n.pixelStorei(e.UNPACK_FLIP_Y_WEBGL,v.flipY),n.pixelStorei(e.UNPACK_PREMULTIPLY_ALPHA_WEBGL,v.premultiplyAlpha),n.pixelStorei(e.UNPACK_ALIGNMENT,v.unpackAlignment),n.pixelStorei(e.UNPACK_COLORSPACE_CONVERSION_WEBGL,Q);let re=v.isCompressedTexture||v.image[0].isCompressedTexture,L=v.image[0]&&v.image[0].isDataTexture,K=[];for(let ye=0;ye<6;ye++){if(!re&&!L)K[ye]=E(v.image[ye],!0,s.maxCubemapSize);else K[ye]=L?v.image[ye].image:v.image[ye];K[ye]=de(v,K[ye])}let k=K[0],oe=r.convert(v.format,v.colorSpace),ue=r.convert(v.type),pe=S(v.internalFormat,oe,ue,v.normalized,v.colorSpace),De=v.isVideoTexture!==!0,Ne=ce.__version===void 0||ie===!0,ve=ne.dataReady,Ae=y(v,k);lt(e.TEXTURE_CUBE_MAP,v);let Qe;if(v.isDepthTexture){if(pe=x(v.format===Qi,v.type),Ne)if(De)n.texStorage2D(e.TEXTURE_CUBE_MAP,1,pe,k.width,k.height);else for(let ye=0;ye<6;ye++)n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,0,pe,k.width,k.height,0,oe,ue,null)}else if(re){if(De&&Ne)n.texStorage2D(e.TEXTURE_CUBE_MAP,Ae,pe,k.width,k.height);for(let ye=0;ye<6;ye++){Qe=K[ye].mipmaps;for(let Je=0;Je<Qe.length;Je++){let V=Qe[Je];if(v.format!==jn)if(oe!==null)if(De){if(ve)n.compressedTexSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,Je,0,0,V.width,V.height,oe,V.data)}else n.compressedTexImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,Je,pe,V.width,V.height,0,V.data);else He("WebGLRenderer: Attempt to load unsupported compressed texture format in .setTextureCube()");else if(De){if(ve)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,Je,0,0,V.width,V.height,oe,ue,V.data)}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,Je,pe,V.width,V.height,0,oe,ue,V.data)}}}else{if(Qe=v.mipmaps,De&&Ne){if(Qe.length>0)Ae++;let ye=_t(K[0]);n.texStorage2D(e.TEXTURE_CUBE_MAP,Ae,pe,ye.width,ye.height)}for(let ye=0;ye<6;ye++)if(L){if(De){if(ve)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,0,0,0,K[ye].width,K[ye].height,oe,ue,K[ye].data)}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,0,pe,K[ye].width,K[ye].height,0,oe,ue,K[ye].data);for(let Je=0;Je<Qe.length;Je++){let fe=Qe[Je].image[ye].image;if(De){if(ve)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,Je+1,0,0,fe.width,fe.height,oe,ue,fe.data)}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,Je+1,pe,fe.width,fe.height,0,oe,ue,fe.data)}}else{if(De){if(ve)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,0,0,0,oe,ue,K[ye])}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,0,pe,oe,ue,K[ye]);for(let Je=0;Je<Qe.length;Je++){let V=Qe[Je];if(De){if(ve)n.texSubImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,Je+1,0,0,oe,ue,V.image[ye])}else n.texImage2D(e.TEXTURE_CUBE_MAP_POSITIVE_X+ye,Je+1,pe,oe,ue,V.image[ye])}}}if(b(v)&&v.mipmapsAutoUpdate===!0)M(e.TEXTURE_CUBE_MAP);if(ce.__version=ne.version,v.onUpdate)v.onUpdate(v)}R.__version=v.version}function Ct(R,v,F,ie,ne,ce){let he=r.convert(F.format,F.colorSpace),Y=r.convert(F.type),Q=S(F.internalFormat,he,Y,F.normalized,F.colorSpace),re=i.get(v),L=i.get(F);if(L.__renderTarget=v,!re.__hasExternalTextures){let K=Math.max(1,v.width>>ce),k=Math.max(1,v.height>>ce);if(ne===e.TEXTURE_3D||ne===e.TEXTURE_2D_ARRAY)n.texImage3D(ne,ce,Q,K,k,v.depth,0,he,Y,null);else n.texImage2D(ne,ce,Q,K,k,0,he,Y,null)}if(n.bindFramebuffer(e.FRAMEBUFFER,R),be(v))a.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,ie,ne,L.__webglTexture,0,j(v));else if(ne===e.TEXTURE_2D||ne>=e.TEXTURE_CUBE_MAP_POSITIVE_X&&ne<=e.TEXTURE_CUBE_MAP_NEGATIVE_Z)e.framebufferTexture2D(e.FRAMEBUFFER,ie,ne,L.__webglTexture,ce);n.bindFramebuffer(e.FRAMEBUFFER,null)}function Tt(R,v,F){if(e.bindRenderbuffer(e.RENDERBUFFER,R),v.depthBuffer){let ie=v.depthTexture,ne=ie&&ie.isDepthTexture?ie.type:null,ce=x(v.stencilBuffer,ne),he=v.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;if(be(v))a.renderbufferStorageMultisampleEXT(e.RENDERBUFFER,j(v),ce,v.width,v.height);else if(F)e.renderbufferStorageMultisample(e.RENDERBUFFER,j(v),ce,v.width,v.height);else e.renderbufferStorage(e.RENDERBUFFER,ce,v.width,v.height);e.framebufferRenderbuffer(e.FRAMEBUFFER,he,e.RENDERBUFFER,R)}else{let ie=v.textures;for(let ne=0;ne<ie.length;ne++){let ce=ie[ne],he=r.convert(ce.format,ce.colorSpace),Y=r.convert(ce.type),Q=S(ce.internalFormat,he,Y,ce.normalized,ce.colorSpace);if(be(v))a.renderbufferStorageMultisampleEXT(e.RENDERBUFFER,j(v),Q,v.width,v.height);else if(F)e.renderbufferStorageMultisample(e.RENDERBUFFER,j(v),Q,v.width,v.height);else e.renderbufferStorage(e.RENDERBUFFER,Q,v.width,v.height)}}e.bindRenderbuffer(e.RENDERBUFFER,null)}function Ot(R,v,F){let ie=v.isWebGLCubeRenderTarget===!0;if(n.bindFramebuffer(e.FRAMEBUFFER,R),!(v.depthTexture&&v.depthTexture.isDepthTexture))throw Error("THREE.WebGLTextures: renderTarget.depthTexture must be an instance of THREE.DepthTexture.");let ne=i.get(v.depthTexture);ne.__renderTarget=v;let ce=ie?v.depthTexture.image[0]:v.depthTexture.image;if(!ne.__webglTexture||ce.width!==v.width||ce.height!==v.height)ce.width=v.width,ce.height=v.height,v.depthTexture.needsUpdate=!0;if(ie)we(v.depthTexture,0);else Ee(v.depthTexture,0);let he=ne.__webglTexture,Y=j(v),Q=ie?e.TEXTURE_CUBE_MAP_POSITIVE_X+F:e.TEXTURE_2D,re=v.depthTexture.format===Qi?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;if(v.depthTexture.format===pr)if(be(v))a.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,re,Q,he,0,Y);else e.framebufferTexture2D(e.FRAMEBUFFER,re,Q,he,0);else if(v.depthTexture.format===Qi)if(be(v))a.framebufferTexture2DMultisampleEXT(e.FRAMEBUFFER,re,Q,he,0,Y);else e.framebufferTexture2D(e.FRAMEBUFFER,re,Q,he,0);else throw Error("THREE.WebGLTextures: Unknown depthTexture format.")}function zt(R){let v=i.get(R),F=R.isWebGLCubeRenderTarget===!0;if(v.__boundDepthTexture!==R.depthTexture){let ie=R.depthTexture;if(v.__depthDisposeCallback)v.__depthDisposeCallback();if(ie){let ne=()=>{delete v.__boundDepthTexture,delete v.__depthDisposeCallback,ie.removeEventListener("dispose",ne)};ie.addEventListener("dispose",ne),v.__depthDisposeCallback=ne}v.__boundDepthTexture=ie}if(R.depthTexture&&!v.__autoAllocateDepthBuffer)if(F)for(let ie=0;ie<6;ie++)Ot(v.__webglFramebuffer[ie],R,ie);else if(R.texture.mipmaps.length>0)Ot(v.__webglFramebuffer[0],R,0);else Ot(v.__webglFramebuffer,R,0);else if(F){v.__webglDepthbuffer=[];for(let ie=0;ie<6;ie++)if(n.bindFramebuffer(e.FRAMEBUFFER,v.__webglFramebuffer[ie]),v.__webglDepthbuffer[ie]===void 0)v.__webglDepthbuffer[ie]=e.createRenderbuffer(),Tt(v.__webglDepthbuffer[ie],R,!1);else{let ne=R.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,ce=v.__webglDepthbuffer[ie];e.bindRenderbuffer(e.RENDERBUFFER,ce),e.framebufferRenderbuffer(e.FRAMEBUFFER,ne,e.RENDERBUFFER,ce)}}else{if(R.texture.mipmaps.length>0)n.bindFramebuffer(e.FRAMEBUFFER,v.__webglFramebuffer[0]);else n.bindFramebuffer(e.FRAMEBUFFER,v.__webglFramebuffer);if(v.__webglDepthbuffer===void 0)v.__webglDepthbuffer=e.createRenderbuffer(),Tt(v.__webglDepthbuffer,R,!1);else{let ne=R.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,ce=v.__webglDepthbuffer;e.bindRenderbuffer(e.RENDERBUFFER,ce),e.framebufferRenderbuffer(e.FRAMEBUFFER,ne,e.RENDERBUFFER,ce)}}n.bindFramebuffer(e.FRAMEBUFFER,null)}function en(R,v,F){let ie=i.get(R);if(v!==void 0)Ct(ie.__webglFramebuffer,R,R.texture,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,0);if(F!==void 0)zt(R)}function D(R){let v=R.texture,F=i.get(R),ie=i.get(v);R.addEventListener("dispose",O),C(R);let ne=R.textures,ce=R.isWebGLCubeRenderTarget===!0,he=ne.length>1;if(!he){if(ie.__webglTexture===void 0)ie.__webglTexture=e.createTexture();ie.__version=v.version,o.memory.textures++}if(ce){F.__webglFramebuffer=[];for(let Y=0;Y<6;Y++)if(v.mipmaps.length>0){F.__webglFramebuffer[Y]=[];for(let Q=0;Q<v.mipmaps.length;Q++)F.__webglFramebuffer[Y][Q]=e.createFramebuffer()}else F.__webglFramebuffer[Y]=e.createFramebuffer()}else{if(v.mipmaps.length>0){F.__webglFramebuffer=[];for(let Y=0;Y<v.mipmaps.length;Y++)F.__webglFramebuffer[Y]=e.createFramebuffer()}else F.__webglFramebuffer=e.createFramebuffer();if(he)for(let Y=0,Q=ne.length;Y<Q;Y++){let re=i.get(ne[Y]);if(re.__webglTexture===void 0)re.__webglTexture=e.createTexture(),o.memory.textures++}if(R.samples>0&&be(R)===!1){F.__webglMultisampledFramebuffer=e.createFramebuffer(),F.__webglColorRenderbuffer=[],n.bindFramebuffer(e.FRAMEBUFFER,F.__webglMultisampledFramebuffer);for(let Y=0;Y<ne.length;Y++){let Q=ne[Y];F.__webglColorRenderbuffer[Y]=e.createRenderbuffer(),e.bindRenderbuffer(e.RENDERBUFFER,F.__webglColorRenderbuffer[Y]);let re=r.convert(Q.format,Q.colorSpace),L=r.convert(Q.type),K=S(Q.internalFormat,re,L,Q.normalized,Q.colorSpace,R.isXRRenderTarget===!0),k=j(R);e.renderbufferStorageMultisample(e.RENDERBUFFER,k,K,R.width,R.height),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+Y,e.RENDERBUFFER,F.__webglColorRenderbuffer[Y])}if(e.bindRenderbuffer(e.RENDERBUFFER,null),R.depthBuffer)F.__webglDepthRenderbuffer=e.createRenderbuffer(),Tt(F.__webglDepthRenderbuffer,R,!0);n.bindFramebuffer(e.FRAMEBUFFER,null)}}if(ce){n.bindTexture(e.TEXTURE_CUBE_MAP,ie.__webglTexture),lt(e.TEXTURE_CUBE_MAP,v);for(let Y=0;Y<6;Y++)if(v.mipmaps.length>0)for(let Q=0;Q<v.mipmaps.length;Q++)Ct(F.__webglFramebuffer[Y][Q],R,v,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+Y,Q);else Ct(F.__webglFramebuffer[Y],R,v,e.COLOR_ATTACHMENT0,e.TEXTURE_CUBE_MAP_POSITIVE_X+Y,0);if(b(v))M(e.TEXTURE_CUBE_MAP);else if(v.mipmaps.length>0)e.texParameteri(e.TEXTURE_CUBE_MAP,e.TEXTURE_MAX_LEVEL,v.mipmaps.length-1);n.unbindTexture()}else if(he){for(let Y=0,Q=ne.length;Y<Q;Y++){let re=ne[Y],L=i.get(re),K=e.TEXTURE_2D;if(R.isWebGL3DRenderTarget||R.isWebGLArrayRenderTarget)K=R.isWebGL3DRenderTarget?e.TEXTURE_3D:e.TEXTURE_2D_ARRAY;if(n.bindTexture(K,L.__webglTexture),lt(K,re),Ct(F.__webglFramebuffer,R,re,e.COLOR_ATTACHMENT0+Y,K,0),b(re))M(K)}n.unbindTexture()}else{let Y=e.TEXTURE_2D;if(R.isWebGL3DRenderTarget||R.isWebGLArrayRenderTarget)Y=R.isWebGL3DRenderTarget?e.TEXTURE_3D:e.TEXTURE_2D_ARRAY;if(n.bindTexture(Y,ie.__webglTexture),lt(Y,v),v.mipmaps.length>0)for(let Q=0;Q<v.mipmaps.length;Q++)Ct(F.__webglFramebuffer[Q],R,v,e.COLOR_ATTACHMENT0,Y,Q);else Ct(F.__webglFramebuffer,R,v,e.COLOR_ATTACHMENT0,Y,0);if(b(v))M(Y);else if(v.mipmaps.length>0)e.texParameteri(Y,e.TEXTURE_MAX_LEVEL,v.mipmaps.length-1);n.unbindTexture()}if(R.depthBuffer)zt(R)}function Ht(R){let v=R.textures;for(let F=0,ie=v.length;F<ie;F++){let ne=v[F];if(b(ne)&&ne.mipmapsAutoUpdate===!0){let ce=T(R),he=i.get(ne).__webglTexture;n.bindTexture(ce,he),M(ce),n.unbindTexture()}}}let nt=[];function At(R){if(R.samples>0){if(be(R)===!1){let{textures:v,width:F,height:ie}=R,ne=e.COLOR_BUFFER_BIT,ce=R.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT,he=i.get(R),Y=v.length>1;if(Y)for(let re=0;re<v.length;re++)n.bindFramebuffer(e.FRAMEBUFFER,he.__webglMultisampledFramebuffer),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+re,e.RENDERBUFFER,null),n.bindFramebuffer(e.FRAMEBUFFER,he.__webglFramebuffer),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0+re,e.TEXTURE_2D,null,0);if(n.bindFramebuffer(e.READ_FRAMEBUFFER,he.__webglMultisampledFramebuffer),R.texture.mipmaps.length>0)n.bindFramebuffer(e.DRAW_FRAMEBUFFER,he.__webglFramebuffer[0]);else n.bindFramebuffer(e.DRAW_FRAMEBUFFER,he.__webglFramebuffer);for(let re=0;re<v.length;re++){if(R.resolveDepthBuffer){if(R.depthBuffer)ne|=e.DEPTH_BUFFER_BIT;if(R.stencilBuffer&&R.resolveStencilBuffer)ne|=e.STENCIL_BUFFER_BIT}if(Y){e.framebufferRenderbuffer(e.READ_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.RENDERBUFFER,he.__webglColorRenderbuffer[re]);let L=i.get(v[re]).__webglTexture;e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,L,0)}if(e.blitFramebuffer(0,0,F,ie,0,0,F,ie,ne,e.NEAREST),l===!0){if(nt.length=0,nt.push(e.COLOR_ATTACHMENT0+re),R.depthBuffer&&R.storeMultisampledDepthBuffer===!1)nt.push(ce);e.invalidateFramebuffer(e.READ_FRAMEBUFFER,nt)}}if(n.bindFramebuffer(e.READ_FRAMEBUFFER,null),n.bindFramebuffer(e.DRAW_FRAMEBUFFER,null),Y)for(let re=0;re<v.length;re++){n.bindFramebuffer(e.FRAMEBUFFER,he.__webglMultisampledFramebuffer),e.framebufferRenderbuffer(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0+re,e.RENDERBUFFER,he.__webglColorRenderbuffer[re]);let L=i.get(v[re]).__webglTexture;n.bindFramebuffer(e.FRAMEBUFFER,he.__webglFramebuffer),e.framebufferTexture2D(e.DRAW_FRAMEBUFFER,e.COLOR_ATTACHMENT0+re,e.TEXTURE_2D,L,0)}n.bindFramebuffer(e.DRAW_FRAMEBUFFER,he.__webglMultisampledFramebuffer)}else if(R.depthBuffer&&R.storeMultisampledDepthBuffer===!1&&l){let v=R.stencilBuffer?e.DEPTH_STENCIL_ATTACHMENT:e.DEPTH_ATTACHMENT;e.invalidateFramebuffer(e.DRAW_FRAMEBUFFER,[v])}}}function j(R){return Math.min(s.maxSamples,R.samples)}function be(R){let v=i.get(R);return R.samples>0&&t.has("WEBGL_multisampled_render_to_texture")===!0&&v.__useRenderToTexture!==!1}function le(R){let v=o.render.frame;if(u.get(R)!==v)u.set(R,v),R.update()}function de(R,v){let{colorSpace:F,format:ie,type:ne}=R;if(R.isCompressedTexture===!0||R.isVideoTexture===!0)return v;if(F!==Pn&&F!==Ri)if(st.getTransfer(F)===Dt){if(ie!==jn||ne!==$n)He("WebGLTextures: sRGB encoded textures have to use RGBAFormat and UnsignedByteType.")}else Ze("WebGLTextures: Unsupported texture color space:",F);return v}function _t(R){if(typeof HTMLImageElement<"u"&&R instanceof HTMLImageElement)c.width=R.naturalWidth||R.width,c.height=R.naturalHeight||R.height;else if(typeof VideoFrame<"u"&&R instanceof VideoFrame)c.width=R.displayWidth,c.height=R.displayHeight;else c.width=R.width,c.height=R.height;return c}this.allocateTextureUnit=ee,this.resetTextureUnits=G,this.getTextureUnits=se,this.setTextureUnits=Me,this.setTexture2D=Ee,this.setTexture2DArray=Pe,this.setTexture3D=Ue,this.setTextureCube=we,this.rebindTextures=en,this.setupRenderTarget=D,this.updateRenderTargetMipmap=Ht,this.updateMultisampleRenderTarget=At,this.setupDepthRenderbuffer=zt,this.setupFrameBufferTexture=Ct,this.useMultisampledRTT=be,this.dispose=J}function fM(e,t){function n(i,s=Ri){let r,o=st.getTransfer(s);if(i===$n)return e.UNSIGNED_BYTE;if(i===Kl)return e.UNSIGNED_SHORT_4_4_4_4;if(i===Jl)return e.UNSIGNED_SHORT_5_5_5_1;if(i===Wd)return e.UNSIGNED_INT_5_9_9_9_REV;if(i===Xd)return e.UNSIGNED_INT_10F_11F_11F_REV;if(i===Vd)return e.BYTE;if(i===Gd)return e.SHORT;if(i===Yr)return e.UNSIGNED_SHORT;if(i===jl)return e.INT;if(i===Ji)return e.UNSIGNED_INT;if(i===Ai)return e.FLOAT;if(i===oi)return e.HALF_FLOAT;if(i===qd)return e.ALPHA;if(i===Yd)return e.RGB;if(i===jn)return e.RGBA;if(i===pr)return e.DEPTH_COMPONENT;if(i===Qi)return e.DEPTH_STENCIL;if(i===Zd)return e.RED;if(i===Ql)return e.RED_INTEGER;if(i===Ts)return e.RG;if(i===ec)return e.RG_INTEGER;if(i===tc)return e.RGBA_INTEGER;if(i===sa||i===ra||i===oa||i===aa)if(o===Dt)if(r=t.get("WEBGL_compressed_texture_s3tc_srgb"),r!==null){if(i===sa)return r.COMPRESSED_SRGB_S3TC_DXT1_EXT;if(i===ra)return r.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT;if(i===oa)return r.COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT;if(i===aa)return r.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT}else return null;else if(r=t.get("WEBGL_compressed_texture_s3tc"),r!==null){if(i===sa)return r.COMPRESSED_RGB_S3TC_DXT1_EXT;if(i===ra)return r.COMPRESSED_RGBA_S3TC_DXT1_EXT;if(i===oa)return r.COMPRESSED_RGBA_S3TC_DXT3_EXT;if(i===aa)return r.COMPRESSED_RGBA_S3TC_DXT5_EXT}else return null;if(i===nc||i===ic||i===sc||i===rc)if(r=t.get("WEBGL_compressed_texture_pvrtc"),r!==null){if(i===nc)return r.COMPRESSED_RGB_PVRTC_4BPPV1_IMG;if(i===ic)return r.COMPRESSED_RGB_PVRTC_2BPPV1_IMG;if(i===sc)return r.COMPRESSED_RGBA_PVRTC_4BPPV1_IMG;if(i===rc)return r.COMPRESSED_RGBA_PVRTC_2BPPV1_IMG}else return null;if(i===oc||i===ac||i===lc||i===cc||i===uc||i===la||i===hc)if(r=t.get("WEBGL_compressed_texture_etc"),r!==null){if(i===oc||i===ac)return o===Dt?r.COMPRESSED_SRGB8_ETC2:r.COMPRESSED_RGB8_ETC2;if(i===lc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ETC2_EAC:r.COMPRESSED_RGBA8_ETC2_EAC;if(i===cc)return r.COMPRESSED_R11_EAC;if(i===uc)return r.COMPRESSED_SIGNED_R11_EAC;if(i===la)return r.COMPRESSED_RG11_EAC;if(i===hc)return r.COMPRESSED_SIGNED_RG11_EAC}else return null;if(i===dc||i===fc||i===pc||i===mc||i===gc||i===_c||i===xc||i===yc||i===vc||i===Mc||i===Sc||i===Ec||i===bc||i===Tc)if(r=t.get("WEBGL_compressed_texture_astc"),r!==null){if(i===dc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR:r.COMPRESSED_RGBA_ASTC_4x4_KHR;if(i===fc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_5x4_KHR:r.COMPRESSED_RGBA_ASTC_5x4_KHR;if(i===pc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_5x5_KHR:r.COMPRESSED_RGBA_ASTC_5x5_KHR;if(i===mc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_6x5_KHR:r.COMPRESSED_RGBA_ASTC_6x5_KHR;if(i===gc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_6x6_KHR:r.COMPRESSED_RGBA_ASTC_6x6_KHR;if(i===_c)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_8x5_KHR:r.COMPRESSED_RGBA_ASTC_8x5_KHR;if(i===xc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_8x6_KHR:r.COMPRESSED_RGBA_ASTC_8x6_KHR;if(i===yc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_8x8_KHR:r.COMPRESSED_RGBA_ASTC_8x8_KHR;if(i===vc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x5_KHR:r.COMPRESSED_RGBA_ASTC_10x5_KHR;if(i===Mc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x6_KHR:r.COMPRESSED_RGBA_ASTC_10x6_KHR;if(i===Sc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x8_KHR:r.COMPRESSED_RGBA_ASTC_10x8_KHR;if(i===Ec)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_10x10_KHR:r.COMPRESSED_RGBA_ASTC_10x10_KHR;if(i===bc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_12x10_KHR:r.COMPRESSED_RGBA_ASTC_12x10_KHR;if(i===Tc)return o===Dt?r.COMPRESSED_SRGB8_ALPHA8_ASTC_12x12_KHR:r.COMPRESSED_RGBA_ASTC_12x12_KHR}else return null;if(i===wc||i===Ac||i===Rc)if(r=t.get("EXT_texture_compression_bptc"),r!==null){if(i===wc)return o===Dt?r.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT:r.COMPRESSED_RGBA_BPTC_UNORM_EXT;if(i===Ac)return r.COMPRESSED_RGB_BPTC_SIGNED_FLOAT_EXT;if(i===Rc)return r.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT}else return null;if(i===Cc||i===Pc||i===ca||i===Ic)if(r=t.get("EXT_texture_compression_rgtc"),r!==null){if(i===Cc)return r.COMPRESSED_RED_RGTC1_EXT;if(i===Pc)return r.COMPRESSED_SIGNED_RED_RGTC1_EXT;if(i===ca)return r.COMPRESSED_RED_GREEN_RGTC2_EXT;if(i===Ic)return r.COMPRESSED_SIGNED_RED_GREEN_RGTC2_EXT}else return null;if(i===bs)return e.UNSIGNED_INT_24_8;return e[i]!==void 0?e[i]:null}return{convert:n}}var pM=`
void main() {

	gl_Position = vec4( position, 1.0 );

}`,mM=`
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

}`;class Kf{constructor(){this.texture=null,this.mesh=null,this.depthNear=0,this.depthFar=0}init(e,t){if(this.texture===null){let n=new Ma(e.texture);if(e.depthNear!==t.depthNear||e.depthFar!==t.depthFar)this.depthNear=e.depthNear,this.depthFar=e.depthFar;this.texture=n}}getMesh(e){if(this.texture!==null){if(this.mesh===null){let t=e.cameras[0].viewport,n=new Qn({vertexShader:pM,fragmentShader:mM,uniforms:{depthColor:{value:this.texture},depthWidth:{value:t.z},depthHeight:{value:t.w}}});this.mesh=new Rt(new io(20,20),n)}}return this.mesh}reset(){this.texture=null,this.mesh=null}getDepthTexture(){return this.texture}}class Jf extends ai{constructor(e,t){super();let n=this,i=null,s=1,r=null,o="local-floor",a=1,l=null,c=null,u=null,h=null,d=null,f=null,p=typeof XRWebGLBinding<"u",g=new Kf,m={},_=t.getContextAttributes(),E=null,b=null,M=[],T=[],S=new Fe,x=null,y=null,C=new sn;C.viewport=new It;let N=new sn;N.viewport=new It;let P=[C,N],O=new nu,Z=null,I=null;this.cameraAutoUpdate=!0,this.enabled=!1,this.isPresenting=!1,this.getController=function(ee){let te=M[ee];if(te===void 0)te=new Qr,M[ee]=te;return te.getTargetRaySpace()},this.getControllerGrip=function(ee){let te=M[ee];if(te===void 0)te=new Qr,M[ee]=te;return te.getGripSpace()},this.getHand=function(ee){let te=M[ee];if(te===void 0)te=new Qr,M[ee]=te;return te.getHandSpace()};function J(ee){let te=T.indexOf(ee.inputSource);if(te===-1)return;let Ee=M[te];if(Ee!==void 0)Ee.update(ee.inputSource,ee.frame,l||r),Ee.dispatchEvent({type:ee.type,data:ee.inputSource})}function z(){i.removeEventListener("select",J),i.removeEventListener("selectstart",J),i.removeEventListener("selectend",J),i.removeEventListener("squeeze",J),i.removeEventListener("squeezestart",J),i.removeEventListener("squeezeend",J),i.removeEventListener("end",z),i.removeEventListener("inputsourceschange",B);for(let ee=0;ee<M.length;ee++){let te=T[ee];if(te===null)continue;T[ee]=null,M[ee].disconnect(te)}Z=null,I=null,g.reset();for(let ee in m)delete m[ee];if(e.setRenderTarget(E),d=null,h=null,u=null,i=null,b=null,Me.stop(),n.isPresenting=!1,e.setPixelRatio(x),e.setSize(S.width,S.height,!1),y!==null){let ee=y.camera;ee.fov=y.fov,ee.zoom=y.zoom,ee.updateProjectionMatrix(),y=null}n.dispatchEvent({type:"sessionend"})}this.setFramebufferScaleFactor=function(ee){if(s=ee,n.isPresenting===!0)He("WebXRManager: Cannot change framebuffer scale while presenting.")},this.setReferenceSpaceType=function(ee){if(o=ee,n.isPresenting===!0)He("WebXRManager: Cannot change reference space type while presenting.")},this.getReferenceSpace=function(){return l||r},this.setReferenceSpace=function(ee){l=ee},this.getBaseLayer=function(){return h!==null?h:d},this.getBinding=function(){if(u===null&&p)u=new XRWebGLBinding(i,t);return u},this.getFrame=function(){return f},this.getSession=function(){return i},this.setSession=async function(ee){if(i=ee,i!==null){if(E=e.getRenderTarget(),i.addEventListener("select",J),i.addEventListener("selectstart",J),i.addEventListener("selectend",J),i.addEventListener("squeeze",J),i.addEventListener("squeezestart",J),i.addEventListener("squeezeend",J),i.addEventListener("end",z),i.addEventListener("inputsourceschange",B),_.xrCompatible!==!0)await t.makeXRCompatible();if(x=e.getPixelRatio(),e.getSize(S),!(p&&("createProjectionLayer"in XRWebGLBinding.prototype))){let Ee={antialias:_.antialias,alpha:!0,depth:_.depth,stencil:_.stencil,framebufferScaleFactor:s};d=new XRWebGLLayer(i,t,Ee),i.updateRenderState({baseLayer:d}),e.setPixelRatio(1),e.setSize(d.framebufferWidth,d.framebufferHeight,!1),b=new Hn(d.framebufferWidth,d.framebufferHeight,{format:jn,type:$n,colorSpace:e.outputColorSpace,stencilBuffer:_.stencil,resolveDepthBuffer:d.ignoreDepthValues===!1,resolveStencilBuffer:d.ignoreDepthValues===!1,storeMultisampledDepthBuffer:d.ignoreDepthValues===!1,storeMultisampledStencilBuffer:d.ignoreDepthValues===!1})}else{let Ee=null,Pe=null,Ue=null;if(_.depth)Ue=_.stencil?t.DEPTH24_STENCIL8:t.DEPTH_COMPONENT24,Ee=_.stencil?Qi:pr,Pe=_.stencil?bs:Ji;let we={colorFormat:t.RGBA8,depthFormat:Ue,scaleFactor:s};u=this.getBinding(),h=u.createProjectionLayer(we),i.updateRenderState({layers:[h]}),e.setPixelRatio(1),e.setSize(h.textureWidth,h.textureHeight,!1),b=new Hn(h.textureWidth,h.textureHeight,{format:jn,type:$n,depthTexture:new is(h.textureWidth,h.textureHeight,Pe,void 0,void 0,void 0,void 0,void 0,void 0,Ee),stencilBuffer:_.stencil,colorSpace:e.outputColorSpace,samples:_.antialias?4:0,resolveDepthBuffer:h.ignoreDepthValues===!1,resolveStencilBuffer:h.ignoreDepthValues===!1,storeMultisampledDepthBuffer:h.ignoreDepthValues===!1,storeMultisampledStencilBuffer:h.ignoreDepthValues===!1})}b.isXRRenderTarget=!0,this.setFoveation(a),l=null,r=await i.requestReferenceSpace(o),Me.setContext(i),Me.start(),n.isPresenting=!0,n.dispatchEvent({type:"sessionstart"})}},this.getEnvironmentBlendMode=function(){if(i!==null)return i.environmentBlendMode},this.getDepthTexture=function(){return g.getDepthTexture()};function B(ee){for(let te=0;te<ee.removed.length;te++){let Ee=ee.removed[te],Pe=T.indexOf(Ee);if(Pe>=0)T[Pe]=null,M[Pe].disconnect(Ee)}for(let te=0;te<ee.added.length;te++){let Ee=ee.added[te],Pe=T.indexOf(Ee);if(Pe===-1){for(let we=0;we<M.length;we++)if(we>=T.length){T.push(Ee),Pe=we;break}else if(T[we]===null){T[we]=Ee,Pe=we;break}if(Pe===-1)break}let Ue=M[Pe];if(Ue)Ue.connect(Ee)}}function ae(ee,te){if(te===null)ee.matrixWorld.copy(ee.matrix);else ee.matrixWorld.multiplyMatrices(te.matrixWorld,ee.matrix);ee.matrixWorldInverse.copy(ee.matrixWorld).invert()}this.updateCamera=function(ee){if(i===null)return;let{near:te,far:Ee}=ee;if(g.texture!==null){if(g.depthNear>0)te=g.depthNear;if(g.depthFar>0)Ee=g.depthFar}if(O.near=N.near=C.near=te,O.far=N.far=C.far=Ee,Z!==O.near||I!==O.far)i.updateRenderState({depthNear:O.near,depthFar:O.far}),Z=O.near,I=O.far;O.layers.mask=ee.layers.mask|6,C.layers.mask=O.layers.mask&-5,N.layers.mask=O.layers.mask&-3;let Pe=ee.parent,Ue=O.cameras;ae(O,Pe);for(let we=0;we<Ue.length;we++)ae(Ue[we],Pe);if(O.projectionMatrix.copy(C.projectionMatrix),O.projectionMatrixInverse.copy(C.projectionMatrixInverse),y===null&&ee.isPerspectiveCamera)y={camera:ee,fov:ee.fov,zoom:ee.zoom};X(ee,O,Pe)};function X(ee,te,Ee){if(Ee===null)ee.matrix.copy(te.matrixWorld);else ee.matrix.copy(Ee.matrixWorld),ee.matrix.invert(),ee.matrix.multiply(te.matrixWorld);if(ee.matrix.decompose(ee.position,ee.quaternion,ee.scale),ee.updateMatrixWorld(!0),ee.projectionMatrix.copy(te.projectionMatrix),ee.projectionMatrixInverse.copy(te.projectionMatrixInverse),ee.isPerspectiveCamera)ee.fov=Ms*2*Math.atan(1/ee.projectionMatrix.elements[5]),ee.zoom=1}this.getCamera=function(){return O},this.getFoveation=function(){if(h===null&&d===null)return;return a},this.setFoveation=function(ee){if(a=ee,h!==null)h.fixedFoveation=ee;if(d!==null&&d.fixedFoveation!==void 0)d.fixedFoveation=ee},this.hasDepthSensing=function(){return g.texture!==null},this.getDepthSensingMesh=function(){return g.getMesh(O)},this.getCameraTexture=function(ee){return m[ee]};let G=null;function se(ee,te){if(c=te.getViewerPose(l||r),f=te,c!==null){let Ee=c.views;if(d!==null)e.setRenderTargetFramebuffer(b,d.framebuffer),e.setRenderTarget(b);let Pe=!1;if(Ee.length!==O.cameras.length)O.cameras.length=0,Pe=!0;for(let je=0;je<Ee.length;je++){let We=Ee[je],lt=null;if(d!==null)lt=d.getViewport(We);else{let xt=u.getViewSubImage(h,We);if(lt=xt.viewport,je===0)e.setRenderTargetTextures(b,xt.colorTexture,xt.depthStencilTexture),e.setRenderTarget(b)}let Ke=P[je];if(Ke===void 0)Ke=new sn,Ke.layers.enable(je),Ke.viewport=new It,P[je]=Ke;if(Ke.matrix.fromArray(We.transform.matrix),Ke.matrix.decompose(Ke.position,Ke.quaternion,Ke.scale),Ke.projectionMatrix.fromArray(We.projectionMatrix),Ke.projectionMatrixInverse.copy(Ke.projectionMatrix).invert(),Ke.viewport.set(lt.x,lt.y,lt.width,lt.height),je===0)O.matrix.copy(Ke.matrix),O.matrix.decompose(O.position,O.quaternion,O.scale);if(Pe===!0)O.cameras.push(Ke)}let Ue=i.enabledFeatures;if(Ue&&Ue.includes("depth-sensing")&&i.depthUsage=="gpu-optimized"&&p){u=n.getBinding();let je=u.getDepthInformation(Ee[0]);if(je&&je.isValid&&je.texture)g.init(je,i.renderState)}if(Ue&&Ue.includes("camera-access")&&p){e.state.unbindTexture(),u=n.getBinding();for(let je=0;je<Ee.length;je++){let We=Ee[je].camera;if(We){let lt=m[We];if(!lt)lt=new Ma,m[We]=lt;let Ke=u.getCameraImage(We);lt.sourceTexture=Ke}}}}for(let Ee=0;Ee<M.length;Ee++){let Pe=T[Ee],Ue=M[Ee];if(Pe!==null&&Ue!==void 0)Ue.update(Pe,te,l||r)}if(G)G(ee,te);if(te.detectedPlanes)n.dispatchEvent({type:"planesdetected",data:te});f=null}let Me=new Of;Me.setAnimationLoop(se),this.setAnimationLoop=function(ee){G=ee},this.dispose=function(){}}}var gM=new Ce,Qf=new ze;Qf.set(-1,0,0,0,1,0,0,0,1);function _M(e,t){function n(m,_){if(m.matrixAutoUpdate===!0)m.updateMatrix();_.value.copy(m.matrix)}function i(m,_){if(_.color.getRGB(m.fogColor.value,qc(e)),_.isFog)m.fogNear.value=_.near,m.fogFar.value=_.far;else if(_.isFogExp2)m.fogDensity.value=_.density}function s(m,_,E,b,M){if(_.isNodeMaterial)_.uniformsNeedUpdate=!1;else if(_.isMeshBasicMaterial)r(m,_);else if(_.isMeshLambertMaterial){if(r(m,_),_.envMap)m.envMapIntensity.value=_.envMapIntensity}else if(_.isMeshToonMaterial)r(m,_),h(m,_);else if(_.isMeshPhongMaterial){if(r(m,_),u(m,_),_.envMap)m.envMapIntensity.value=_.envMapIntensity}else if(_.isMeshStandardMaterial){if(r(m,_),d(m,_),_.isMeshPhysicalMaterial)f(m,_,M)}else if(_.isMeshMatcapMaterial)r(m,_),p(m,_);else if(_.isMeshDepthMaterial)r(m,_);else if(_.isMeshDistanceMaterial)r(m,_),g(m,_);else if(_.isMeshNormalMaterial)r(m,_);else if(_.isLineBasicMaterial){if(o(m,_),_.isLineDashedMaterial)a(m,_)}else if(_.isPointsMaterial)l(m,_,E,b);else if(_.isSpriteMaterial)c(m,_);else if(_.isShadowMaterial)m.color.value.copy(_.color),m.opacity.value=_.opacity;else if(_.isShaderMaterial)_.uniformsNeedUpdate=!1}function r(m,_){if(m.opacity.value=_.opacity,_.color)m.diffuse.value.copy(_.color);if(_.emissive)m.emissive.value.copy(_.emissive).multiplyScalar(_.emissiveIntensity);if(_.map)m.map.value=_.map,n(_.map,m.mapTransform);if(_.alphaMap)m.alphaMap.value=_.alphaMap,n(_.alphaMap,m.alphaMapTransform);if(_.bumpMap){if(m.bumpMap.value=_.bumpMap,n(_.bumpMap,m.bumpMapTransform),m.bumpScale.value=_.bumpScale,_.side===dn)m.bumpScale.value*=-1}if(_.normalMap){if(m.normalMap.value=_.normalMap,n(_.normalMap,m.normalMapTransform),m.normalScale.value.copy(_.normalScale),_.side===dn)m.normalScale.value.negate()}if(_.displacementMap)m.displacementMap.value=_.displacementMap,n(_.displacementMap,m.displacementMapTransform),m.displacementScale.value=_.displacementScale,m.displacementBias.value=_.displacementBias;if(_.emissiveMap)m.emissiveMap.value=_.emissiveMap,n(_.emissiveMap,m.emissiveMapTransform);if(_.specularMap)m.specularMap.value=_.specularMap,n(_.specularMap,m.specularMapTransform);if(_.alphaTest>0)m.alphaTest.value=_.alphaTest;let E=t.get(_),{envMap:b,envMapRotation:M}=E;if(b){if(m.envMap.value=b,m.envMapRotation.value.setFromMatrix4(gM.makeRotationFromEuler(M)).transpose(),b.isCubeTexture&&b.isRenderTargetTexture===!1)m.envMapRotation.value.premultiply(Qf);m.reflectivity.value=_.reflectivity,m.ior.value=_.ior,m.refractionRatio.value=_.refractionRatio}if(_.lightMap)m.lightMap.value=_.lightMap,m.lightMapIntensity.value=_.lightMapIntensity,n(_.lightMap,m.lightMapTransform);if(_.aoMap)m.aoMap.value=_.aoMap,m.aoMapIntensity.value=_.aoMapIntensity,n(_.aoMap,m.aoMapTransform)}function o(m,_){if(m.diffuse.value.copy(_.color),m.opacity.value=_.opacity,_.map)m.map.value=_.map,n(_.map,m.mapTransform)}function a(m,_){m.dashSize.value=_.dashSize,m.totalSize.value=_.dashSize+_.gapSize,m.scale.value=_.scale}function l(m,_,E,b){if(m.diffuse.value.copy(_.color),m.opacity.value=_.opacity,m.size.value=_.size*E,m.scale.value=b*0.5,_.map)m.map.value=_.map,n(_.map,m.uvTransform);if(_.alphaMap)m.alphaMap.value=_.alphaMap,n(_.alphaMap,m.alphaMapTransform);if(_.alphaTest>0)m.alphaTest.value=_.alphaTest}function c(m,_){if(m.diffuse.value.copy(_.color),m.opacity.value=_.opacity,m.rotation.value=_.rotation,_.map)m.map.value=_.map,n(_.map,m.mapTransform);if(_.alphaMap)m.alphaMap.value=_.alphaMap,n(_.alphaMap,m.alphaMapTransform);if(_.alphaTest>0)m.alphaTest.value=_.alphaTest}function u(m,_){m.specular.value.copy(_.specular),m.shininess.value=Math.max(_.shininess,0.0001)}function h(m,_){if(_.gradientMap)m.gradientMap.value=_.gradientMap}function d(m,_){if(m.metalness.value=_.metalness,_.metalnessMap)m.metalnessMap.value=_.metalnessMap,n(_.metalnessMap,m.metalnessMapTransform);if(m.roughness.value=_.roughness,_.roughnessMap)m.roughnessMap.value=_.roughnessMap,n(_.roughnessMap,m.roughnessMapTransform);if(_.envMap)m.envMapIntensity.value=_.envMapIntensity}function f(m,_,E){if(m.ior.value=_.ior,_.diffuseRoughness>0){if(m.diffuseRoughness.value=_.diffuseRoughness,_.diffuseRoughnessMap)m.diffuseRoughnessMap.value=_.diffuseRoughnessMap,n(_.diffuseRoughnessMap,m.diffuseRoughnessMapTransform)}if(_.sheen>0){if(m.sheenColor.value.copy(_.sheenColor).multiplyScalar(_.sheen),m.sheenRoughness.value=_.sheenRoughness,_.sheenColorMap)m.sheenColorMap.value=_.sheenColorMap,n(_.sheenColorMap,m.sheenColorMapTransform);if(_.sheenRoughnessMap)m.sheenRoughnessMap.value=_.sheenRoughnessMap,n(_.sheenRoughnessMap,m.sheenRoughnessMapTransform)}if(_.clearcoat>0){if(m.clearcoat.value=_.clearcoat,m.clearcoatRoughness.value=_.clearcoatRoughness,_.clearcoatMap)m.clearcoatMap.value=_.clearcoatMap,n(_.clearcoatMap,m.clearcoatMapTransform);if(_.clearcoatRoughnessMap)m.clearcoatRoughnessMap.value=_.clearcoatRoughnessMap,n(_.clearcoatRoughnessMap,m.clearcoatRoughnessMapTransform);if(_.clearcoatNormalMap){if(m.clearcoatNormalMap.value=_.clearcoatNormalMap,n(_.clearcoatNormalMap,m.clearcoatNormalMapTransform),m.clearcoatNormalScale.value.copy(_.clearcoatNormalScale),_.side===dn)m.clearcoatNormalScale.value.negate()}}if(_.dispersion>0)m.dispersion.value=_.dispersion;if(_.retroreflectivity>0)m.retroreflectivity.value=_.retroreflectivity;if(_.iridescence>0){if(m.iridescence.value=_.iridescence,m.iridescenceIOR.value=_.iridescenceIOR,m.iridescenceThicknessMinimum.value=_.iridescenceThicknessMinimum,m.iridescenceThicknessMaximum.value=_.iridescenceThicknessMaximum,_.iridescenceMap)m.iridescenceMap.value=_.iridescenceMap,n(_.iridescenceMap,m.iridescenceMapTransform);if(_.iridescenceThicknessMap)m.iridescenceThicknessMap.value=_.iridescenceThicknessMap,n(_.iridescenceThicknessMap,m.iridescenceThicknessMapTransform)}if(_.transmission>0){if(m.transmission.value=_.transmission,m.transmissionSamplerMap.value=E.texture,m.transmissionSamplerSize.value.set(E.width,E.height),_.transmissionMap)m.transmissionMap.value=_.transmissionMap,n(_.transmissionMap,m.transmissionMapTransform);if(m.thickness.value=_.thickness,_.thicknessMap)m.thicknessMap.value=_.thicknessMap,n(_.thicknessMap,m.thicknessMapTransform);m.attenuationDistance.value=_.attenuationDistance,m.attenuationColor.value.copy(_.attenuationColor)}if(_.anisotropy>0){if(m.anisotropyVector.value.set(_.anisotropy*Math.cos(_.anisotropyRotation),_.anisotropy*Math.sin(_.anisotropyRotation)),_.anisotropyMap)m.anisotropyMap.value=_.anisotropyMap,n(_.anisotropyMap,m.anisotropyMapTransform)}if(m.specularIntensity.value=_.specularIntensity,m.specularColor.value.copy(_.specularColor),_.specularColorMap)m.specularColorMap.value=_.specularColorMap,n(_.specularColorMap,m.specularColorMapTransform);if(_.specularIntensityMap)m.specularIntensityMap.value=_.specularIntensityMap,n(_.specularIntensityMap,m.specularIntensityMapTransform)}function p(m,_){if(_.matcap)m.matcap.value=_.matcap}function g(m,_){let E=t.get(_).light;m.referencePosition.value.setFromMatrixPosition(E.matrixWorld),m.nearDistance.value=E.shadow.camera.near,m.farDistance.value=E.shadow.camera.far}return{refreshFogUniforms:i,refreshMaterialUniforms:s}}function xM(e,t,n,i){let s={},r={};function o(E,b){let M=b.program;i.uniformBlockBinding(E,M,s[E.id])}function a(E,b){let M=s[E.id];if(M===void 0)p(E),M=l(E),s[E.id]=M,E.addEventListener("dispose",m);let T=b.program;i.updateUBOMapping(E,T);let S=t.render.frame;if(r[E.id]!==S)c(E),r[E.id]=S}function l(E){let b=e.createBuffer(),{__size:M,usage:T}=E;return e.bindBuffer(e.UNIFORM_BUFFER,b),e.bufferData(e.UNIFORM_BUFFER,M,T),e.bindBuffer(e.UNIFORM_BUFFER,null),b}function c(E){let b=s[E.id],{uniforms:M,__cache:T}=E;e.bindBuffer(e.UNIFORM_BUFFER,b);for(let S=0,x=M.length;S<x;S++){let y=M[S];if(Array.isArray(y))for(let C=0,N=y.length;C<N;C++)u(y[C],S,C,T);else u(y,S,0,T)}e.bindBuffer(e.UNIFORM_BUFFER,null)}function u(E,b,M,T){if(d(E,b,M,T)===!0){let{__offset:S,value:x}=E;if(Array.isArray(x)){let y=0;for(let C=0;C<x.length;C++){let N=x[C],P=g(N,!0);h(N,E.__data,y),y+=P.storage/Float32Array.BYTES_PER_ELEMENT}}else h(x,E.__data,0);e.bufferSubData(e.UNIFORM_BUFFER,S,E.__data)}}function h(E,b,M){if(typeof E==="number"||typeof E==="boolean")b[M]=E;else if(E.isMatrix3)b[M]=E.elements[0],b[M+1]=E.elements[1],b[M+2]=E.elements[2],b[M+3]=0,b[M+4]=E.elements[3],b[M+5]=E.elements[4],b[M+6]=E.elements[5],b[M+7]=0,b[M+8]=E.elements[6],b[M+9]=E.elements[7],b[M+10]=E.elements[8],b[M+11]=0;else if(ArrayBuffer.isView(E))b.set(E.subarray(0,b.length-M),M);else E.toArray(b,M)}function d(E,b,M,T){let S=E.value,x=b+"_"+M;if(Array.isArray(S)){if(T[x]===void 0)T[x]=[];let y=T[x],C=!1;for(let N=0;N<S.length;N++)if(f(S[N],y,N)===!0)C=!0;return C}return f(S,T,x)}function f(E,b,M){if(b[M]===void 0){if(typeof E==="number"||typeof E==="boolean")b[M]=E;else if(ArrayBuffer.isView(E))b[M]=E.slice();else b[M]=E.clone();return!0}else{let T=b[M];if(typeof E==="number"||typeof E==="boolean"){if(T!==E)return b[M]=E,!0}else if(ArrayBuffer.isView(E))return!0;else if(T.equals(E)===!1)return T.copy(E),!0}return!1}function p(E){let b=E.uniforms,M=0,T=16;for(let x=0,y=b.length;x<y;x++){let C=Array.isArray(b[x])?b[x]:[b[x]];for(let N=0,P=C.length;N<P;N++){let O=C[N],Z=Array.isArray(O.value)?O.value:[O.value],I=Array.isArray(b[x])||Array.isArray(O.value),J=M;for(let B=0,ae=Z.length;B<ae;B++){let X=Z[B],G=g(X,I),se=M%T,Me=se%G.boundary,ee=se+Me;if(M+=Me,ee!==0&&T-ee<G.storage)M+=T-ee;if(B===0)J=M;M+=G.storage}let z=O.type==="int"?Int32Array:O.type==="uint"?Uint32Array:Float32Array;O.__data=new z((M-J)/Float32Array.BYTES_PER_ELEMENT),O.__offset=J}}let S=M%T;if(S>0)M+=T-S;return E.__size=M,E.__cache={},this}function g(E,b){let M={boundary:0,storage:0};if(typeof E==="number"||typeof E==="boolean")M.boundary=4,M.storage=4;else if(E.isVector2)M.boundary=8,M.storage=8;else if(E.isVector3||E.isColor)M.boundary=16,M.storage=12;else if(E.isVector4)M.boundary=16,M.storage=16;else if(E.isMatrix3)M.boundary=16,M.storage=48;else if(E.isMatrix4)M.boundary=16,M.storage=64;else if(E.isTexture)He("WebGLRenderer: Texture samplers can not be part of an uniforms group.");else if(ArrayBuffer.isView(E))M.boundary=16,M.storage=E.byteLength;else He("WebGLRenderer: Unsupported uniform value type.",E);if(b===!0)M.boundary=16,M.storage=Math.ceil(M.storage/16)*16;return M}function m(E){let b=E.target;b.removeEventListener("dispose",m),e.deleteBuffer(s[b.id]),delete s[b.id],delete r[b.id]}function _(){for(let E in s)e.deleteBuffer(s[E]);s={},r={}}return{bind:o,update:a,dispose:_}}var yM=new Uint16Array([12469,15057,12620,14925,13266,14620,13807,14376,14323,13990,14545,13625,14713,13328,14840,12882,14931,12528,14996,12233,15039,11829,15066,11525,15080,11295,15085,10976,15082,10705,15073,10495,13880,14564,13898,14542,13977,14430,14158,14124,14393,13732,14556,13410,14702,12996,14814,12596,14891,12291,14937,11834,14957,11489,14958,11194,14943,10803,14921,10506,14893,10278,14858,9960,14484,14039,14487,14025,14499,13941,14524,13740,14574,13468,14654,13106,14743,12678,14818,12344,14867,11893,14889,11509,14893,11180,14881,10751,14852,10428,14812,10128,14765,9754,14712,9466,14764,13480,14764,13475,14766,13440,14766,13347,14769,13070,14786,12713,14816,12387,14844,11957,14860,11549,14868,11215,14855,10751,14825,10403,14782,10044,14729,9651,14666,9352,14599,9029,14967,12835,14966,12831,14963,12804,14954,12723,14936,12564,14917,12347,14900,11958,14886,11569,14878,11247,14859,10765,14828,10401,14784,10011,14727,9600,14660,9289,14586,8893,14508,8533,15111,12234,15110,12234,15104,12216,15092,12156,15067,12010,15028,11776,14981,11500,14942,11205,14902,10752,14861,10393,14812,9991,14752,9570,14682,9252,14603,8808,14519,8445,14431,8145,15209,11449,15208,11451,15202,11451,15190,11438,15163,11384,15117,11274,15055,10979,14994,10648,14932,10343,14871,9936,14803,9532,14729,9218,14645,8742,14556,8381,14461,8020,14365,7603,15273,10603,15272,10607,15267,10619,15256,10631,15231,10614,15182,10535,15118,10389,15042,10167,14963,9787,14883,9447,14800,9115,14710,8665,14615,8318,14514,7911,14411,7507,14279,7198,15314,9675,15313,9683,15309,9712,15298,9759,15277,9797,15229,9773,15166,9668,15084,9487,14995,9274,14898,8910,14800,8539,14697,8234,14590,7790,14479,7409,14367,7067,14178,6621,15337,8619,15337,8631,15333,8677,15325,8769,15305,8871,15264,8940,15202,8909,15119,8775,15022,8565,14916,8328,14804,8009,14688,7614,14569,7287,14448,6888,14321,6483,14088,6171,15350,7402,15350,7419,15347,7480,15340,7613,15322,7804,15287,7973,15229,8057,15148,8012,15046,7846,14933,7611,14810,7357,14682,7069,14552,6656,14421,6316,14251,5948,14007,5528,15356,5942,15356,5977,15353,6119,15348,6294,15332,6551,15302,6824,15249,7044,15171,7122,15070,7050,14949,6861,14818,6611,14679,6349,14538,6067,14398,5651,14189,5311,13935,4958,15359,4123,15359,4153,15356,4296,15353,4646,15338,5160,15311,5508,15263,5829,15188,6042,15088,6094,14966,6001,14826,5796,14678,5543,14527,5287,14377,4985,14133,4586,13869,4257,15360,1563,15360,1642,15358,2076,15354,2636,15341,3350,15317,4019,15273,4429,15203,4732,15105,4911,14981,4932,14836,4818,14679,4621,14517,4386,14359,4156,14083,3795,13808,3437,15360,122,15360,137,15358,285,15355,636,15344,1274,15322,2177,15281,2765,15215,3223,15120,3451,14995,3569,14846,3567,14681,3466,14511,3305,14344,3121,14037,2800,13753,2467,15360,0,15360,1,15359,21,15355,89,15346,253,15325,479,15287,796,15225,1148,15133,1492,15008,1749,14856,1882,14685,1886,14506,1783,14324,1608,13996,1398,13702,1183]),ci=null;function vM(){if(ci===null)ci=new to(yM,16,16,Ts,oi),ci.name="DFG_LUT",ci.minFilter=rn,ci.magFilter=rn,ci.wrapS=ji,ci.wrapT=ji,ci.generateMipmaps=!1,ci.needsUpdate=!0;return ci}class cu{constructor(e={}){let{canvas:t=tf(),context:n=null,depth:i=!0,stencil:s=!1,alpha:r=!1,antialias:o=!1,premultipliedAlpha:a=!0,preserveDrawingBuffer:l=!1,powerPreference:c="default",failIfMajorPerformanceCaveat:u=!1,reversedDepthBuffer:h=!1,outputBufferType:d=$n}=e;this.isWebGLRenderer=!0;let f;if(n!==null){if(typeof WebGLRenderingContext<"u"&&n instanceof WebGLRenderingContext)throw Error("THREE.WebGLRenderer: WebGL 1 is not supported since r163.");f=n.getContextAttributes().alpha}else f=r;let p=d,g=new Set([tc,ec,Ql]),m=new Set([$n,Ji,Yr,bs,Kl,Jl]),_=new Uint32Array(4),E=new Int32Array(4),b={textures:[],min:[],max:[],resolution:[]},M=null,T=null,S=[],x=[],y=null;this.domElement=t,this.debug={checkShaderErrors:!0,diagnostics:{keywords:!1},onShaderError:null},this.autoClear=!0,this.autoClearColor=!0,this.autoClearDepth=!0,this.autoClearStencil=!0,this.sortObjects=!0,this.clippingPlanes=[],this.localClippingEnabled=!1,this.toneMapping=ri,this.toneMappingExposure=1,this.transmissionResolutionScale=1;let C=this,N=!1,P=null,O=null,Z=null,I=null;this._outputColorSpace=Cn;let J=0,z=0,B=null,ae=-1,X=null,G=new It,se=new It,Me=null,ee=new Te(0),te=0,{width:Ee,height:Pe}=t,Ue=1,we=null,ut=null,je=new It(0,0,Ee,Pe),We=new It(0,0,Ee,Pe),lt=!1,Ke=new Ss,xt=new ma,St=!1,kt=!1,Vt=new Ce,Ct=new A,Tt=new It,Ot={background:null,fog:null,environment:null,overrideMaterial:null,isScene:!0},zt=!1;function en(){return B===null?Ue:1}let D=n;function Ht(w,U){return t.getContext(w,U)}let nt,At,j,be,le,de,_t,R,v,F,ie,ne,ce,he,Y,Q,re,L,K,k,oe,ue,pe;try{let w={alpha:!0,depth:i,stencil:s,antialias:o,premultipliedAlpha:a,preserveDrawingBuffer:l,powerPreference:c,failIfMajorPerformanceCaveat:u};if("setAttribute"in t)t.setAttribute("data-engine",`three.js r${Zn}`);if(t.addEventListener("webglcontextlost",ve,!1),t.addEventListener("webglcontextrestored",Ae,!1),t.addEventListener("webglcontextcreationerror",Qe,!1),D===null){if(D=Ht("webgl2",w),D===null)if(Ht("webgl2"))throw Error("THREE.WebGLRenderer: Error creating WebGL context with your selected attributes.");else throw Error("THREE.WebGLRenderer: Error creating WebGL context.")}De()}catch(w){throw t.removeEventListener("webglcontextlost",ve,!1),t.removeEventListener("webglcontextrestored",Ae,!1),t.removeEventListener("webglcontextcreationerror",Qe,!1),Ze("WebGLRenderer: "+w.message),w}function De(){if(nt=new Iy(D),nt.init(),oe=new fM(D,nt),At=new vy(D,nt,e,oe),j=new hM(D,nt),At.reversedDepthBuffer&&h)j.buffers.depth.setReversed(!0);O=D.createFramebuffer(),Z=D.createFramebuffer(),I=D.createFramebuffer(),be=new Uy(D),le=new Kv,de=new dM(D,nt,j,le,At,oe,be),_t=new Py(C),R=new O_(D),ue=new xy(D,R),v=new Ly(D,R,be,ue),F=new Oy(D,v,R,ue,be),L=new Dy(D,At,de),Y=new My(le),ie=new jv(C,_t,nt,At,ue,Y),ne=new _M(C,le),ce=new Qv,he=new rM(nt),re=new _y(C,_t,j,F,f,a),Q=new uM(C,F,At),pe=new xM(D,be,At,j),K=new yy(D,nt,be),k=new Ny(D,nt,be),be.programs=ie.programs,C.capabilities=At,C.extensions=nt,C.properties=le,C.renderLists=ce,C.shadowMap=Q,C.state=j,C.info=be}if(p!==$n)y=new By(p,t.width,t.height,o,i,s);let Ne=new Jf(C,D);this.xr=Ne,this.getContext=function(){return D},this.getContextAttributes=function(){return D.getContextAttributes()},this.forceContextLoss=function(){let w=nt.get("WEBGL_lose_context");if(w)w.loseContext()},this.forceContextRestore=function(){let w=nt.get("WEBGL_lose_context");if(w)w.restoreContext()},this.getPixelRatio=function(){return Ue},this.setPixelRatio=function(w){if(w===void 0)return;Ue=w,this.setSize(Ee,Pe,!1)},this.getSize=function(w){return w.set(Ee,Pe)},this.setSize=function(w,U,q=!0){if(Ne.isPresenting){He("WebGLRenderer: Can't change size while VR device is presenting.");return}if(Ee=w,Pe=U,t.width=Math.floor(w*Ue),t.height=Math.floor(U*Ue),q===!0)t.style.width=w+"px",t.style.height=U+"px";if(y!==null)y.setSize(t.width,t.height);this.setViewport(0,0,w,U)},this.getDrawingBufferSize=function(w){return w.set(Ee*Ue,Pe*Ue).floor()},this.setDrawingBufferSize=function(w,U,q){Ee=w,Pe=U,Ue=q,t.width=Math.floor(w*q),t.height=Math.floor(U*q),this.setViewport(0,0,w,U)},this.setEffects=function(w){if(p===$n){Ze("WebGLRenderer: setEffects() requires outputBufferType set to HalfFloatType or FloatType.");return}if(w){for(let U=0;U<w.length;U++)if(w[U].isOutputPass===!0){He("WebGLRenderer: OutputPass is not needed in setEffects(). Tone mapping and color space conversion are applied automatically.");break}}y.setEffects(w||[])},this.getCurrentViewport=function(w){return w.copy(G)},this.getViewport=function(w){return w.copy(je)},this.setViewport=function(w,U,q,H){if(w.isVector4)je.set(w.x,w.y,w.z,w.w);else je.set(w,U,q,H);j.viewport(G.copy(je).multiplyScalar(en()).round())},this.getScissor=function(w){return w.copy(We)},this.setScissor=function(w,U,q,H){if(w.isVector4)We.set(w.x,w.y,w.z,w.w);else We.set(w,U,q,H);j.scissor(se.copy(We).multiplyScalar(en()).round())},this.getScissorTest=function(){return lt},this.setScissorTest=function(w){j.setScissorTest(lt=w)},this.setOpaqueSort=function(w){we=w},this.setTransparentSort=function(w){ut=w},this.getClearColor=function(w){return w.copy(re.getClearColor())},this.setClearColor=function(){re.setClearColor(...arguments)},this.getClearAlpha=function(){return re.getClearAlpha()},this.setClearAlpha=function(){re.setClearAlpha(...arguments)},this.clear=function(w=!0,U=!0,q=!0){let H=0;if(w){let W=!1;if(B!==null){let ge=B.texture.format;W=g.has(ge)}if(W){let ge=B.texture.type,Re=m.has(ge),me=re.getClearColor(),Se=re.getClearAlpha(),{r:Oe,g:tt,b:dt}=me;if(Re)_[0]=Oe,_[1]=tt,_[2]=dt,_[3]=Se,D.clearBufferuiv(D.COLOR,0,_);else E[0]=Oe,E[1]=tt,E[2]=dt,E[3]=Se,D.clearBufferiv(D.COLOR,0,E)}else H|=D.COLOR_BUFFER_BIT}if(U)H|=D.DEPTH_BUFFER_BIT,this.state.buffers.depth.setMask(!0);if(q)H|=D.STENCIL_BUFFER_BIT,this.state.buffers.stencil.setMask(4294967295);if(H!==0)D.clear(H)},this.clearColor=function(){this.clear(!0,!1,!1)},this.clearDepth=function(){this.clear(!1,!0,!1)},this.clearStencil=function(){this.clear(!1,!1,!0)},this.setNodesHandler=function(w){w.setRenderer(this),P=w},this.dispose=function(){t.removeEventListener("webglcontextlost",ve,!1),t.removeEventListener("webglcontextrestored",Ae,!1),t.removeEventListener("webglcontextcreationerror",Qe,!1),re.dispose(),ce.dispose(),he.dispose(),de.dispose(),le.dispose(),_t.dispose(),F.dispose(),v.dispose(),ue.dispose(),pe.dispose(),ie.dispose(),Ne.dispose(),Ne.removeEventListener("sessionstart",Ft),Ne.removeEventListener("sessionend",Ye),mt.stop()};function ve(w){w.preventDefault(),Gr("WebGLRenderer: Context Lost."),N=!0}function Ae(){Gr("WebGLRenderer: Context Restored."),N=!1;let w=be.autoReset,U=Q.enabled,q=Q.autoUpdate,H=Q.needsUpdate,W=Q.type;De(),be.autoReset=w,Q.enabled=U,Q.autoUpdate=q,Q.needsUpdate=H,Q.type=W}function Qe(w){Ze("WebGLRenderer: A WebGL context could not be created. Reason: ",w.statusMessage)}function ye(w){let U=w.target;U.removeEventListener("dispose",ye),Je(U)}function Je(w){V(w),le.remove(w)}function V(w){let U=le.get(w).programs;if(U!==void 0){if(U.forEach(function(q){ie.releaseProgram(q)}),w.isShaderMaterial)ie.releaseShaderCache(w)}}this.renderBufferDirect=function(w,U,q,H,W,ge){if(U===null)U=Ot;let Re=W.isMesh&&W.matrixWorld.determinantAffine()<0,me=Gs(w,U,q,H,W);j.setMaterial(H,Re);let Se=q.index,Oe=1;if(H.wireframe===!0){if(Se=v.getWireframeAttribute(q),Se===void 0)return;Oe=2}let tt=q.drawRange,dt=q.attributes.position,Ie=tt.start*Oe,ft=(tt.start+tt.count)*Oe;if(ge!==null)Ie=Math.max(Ie,ge.start*Oe),ft=Math.min(ft,(ge.start+ge.count)*Oe);if(Se!==null)Ie=Math.max(Ie,0),ft=Math.min(ft,Se.count);else if(dt!==void 0&&dt!==null)Ie=Math.max(Ie,0),ft=Math.min(ft,dt.count);let Yt=ft-Ie;if(Yt<0||Yt===1/0)return;ue.setup(W,H,me,q,Se);let Bt,Ut=K;if(Se!==null)Bt=R.get(Se),Ut=k,Ut.setIndex(Bt);if(W.isMesh)if(H.wireframe===!0)j.setLineWidth(H.wireframeLinewidth*en()),Ut.setMode(D.LINES);else Ut.setMode(D.TRIANGLES);else if(W.isLine){let an=H.linewidth;if(an===void 0)an=1;if(j.setLineWidth(an*en()),W.isLineSegments)Ut.setMode(D.LINES);else if(W.isLineLoop)Ut.setMode(D.LINE_LOOP);else Ut.setMode(D.LINE_STRIP)}else if(W.isPoints)Ut.setMode(D.POINTS);else if(W.isSprite)Ut.setMode(D.TRIANGLES);if(W.isBatchedMesh)if(!nt.get("WEBGL_multi_draw")){let{_multiDrawStarts:an,_multiDrawCounts:Le,_multiDrawCount:mn}=W,Et=Se?R.get(Se).bytesPerElement:1,ps=le.get(H).currentProgram.getUniforms();for(let ln=0;ln<mn;ln++)ps.setValue(D,"_gl_DrawID",ln),Ut.render(an[ln]/Et,Le[ln])}else Ut.renderMultiDraw(W._multiDrawStarts,W._multiDrawCounts,W._multiDrawCount);else if(W.isInstancedMesh)Ut.renderInstances(Ie,Yt,W.count);else if(q.isInstancedBufferGeometry){let an=q._maxInstanceCount!==void 0?q._maxInstanceCount:1/0,Le=Math.min(q.instanceCount,an);Ut.renderInstances(Ie,Yt,Le)}else Ut.render(Ie,Yt)};function fe(w,U,q,H){if(P!==null&&w.isNodeMaterial)P.setObject(H,w);if(St===!0)Y.setState(w,q,!1);if(w.transparent===!0&&w.side===jt&&w.forceSinglePass===!1)w.side=dn,w.needsUpdate=!0,_i(w,U,H),w.side=Zi,w.needsUpdate=!0,_i(w,U,H),w.side=jt;else _i(w,U,H)}this.compile=function(w,U,q=null){if(q===null)q=w;if(P!==null)P.renderStart(w,U,q);if(T=he.get(q),T.init(U),x.push(T),q.traverseVisible(function(W){if(W.isLight&&W.layers.test(U.layers)){if(T.pushLight(W),W.castShadow)T.pushShadow(W)}}),w!==q)w.traverseVisible(function(W){if(W.isLight&&W.layers.test(U.layers)){if(T.pushLight(W),W.castShadow)T.pushShadow(W)}});if(T.setupLights(),P!==null)P.updateLights(T.state.lightsArray);if(kt=this.localClippingEnabled,St=Y.init(this.clippingPlanes,kt),St===!0)Y.setGlobalState(this.clippingPlanes,U);if(P!==null)Q.render(T.state.shadowsArray,q,U);let H=new Set;if(w.traverse(function(W){if(!(W.isMesh||W.isPoints||W.isLine||W.isSprite))return;let ge=W.material;if(ge)if(Array.isArray(ge))for(let Re=0;Re<ge.length;Re++){let me=ge[Re];fe(me,q,U,W),H.add(me)}else fe(ge,q,U,W),H.add(ge)}),T=x.pop(),P!==null)P.renderEnd();return H},this.compileAsync=function(w,U,q=null){let H=this.compile(w,U,q);return new Promise((W)=>{function ge(){if(H.forEach(function(Re){let Se=le.get(Re).currentProgram;if(Se===void 0||Se.isReady())H.delete(Re)}),H.size===0){W(w);return}setTimeout(ge,10)}if(nt.get("KHR_parallel_shader_compile")!==null)ge();else setTimeout(ge,10)})};let qe=null;function ct(w){if(qe)qe(w)}function Ft(){mt.stop()}function Ye(){mt.start()}let mt=new Of;if(mt.setAnimationLoop(ct),typeof self<"u")mt.setContext(self);this.setAnimationLoop=function(w){qe=w,Ne.setAnimationLoop(w),w===null?mt.stop():mt.start()},Ne.addEventListener("sessionstart",Ft),Ne.addEventListener("sessionend",Ye),this.render=function(w,U){if(U!==void 0&&U.isCamera!==!0){Ze("WebGLRenderer.render: camera is not an instance of THREE.Camera.");return}if(N===!0)return;if(P!==null)P.renderStart(w,U);let q=Ne.enabled===!0&&Ne.isPresenting===!0,H=y!==null&&(B===null||q)&&y.begin(C,B);if(w.matrixWorldAutoUpdate===!0)w.updateMatrixWorld();if(U.parent===null&&U.matrixWorldAutoUpdate===!0)U.updateMatrixWorld();if(Ne.enabled===!0&&Ne.isPresenting===!0&&(y===null||y.isCompositing()===!1)){if(Ne.cameraAutoUpdate===!0)Ne.updateCamera(U);U=Ne.getCamera()}if(w.isScene===!0)w.onBeforeRender(C,w,U,B);if(T=he.get(w,x.length),T.init(U),T.state.textureUnits=de.getTextureUnits(),x.push(T),Vt.multiplyMatrices(U.projectionMatrix,U.matrixWorldInverse),U.isArrayCamera)xt.setFromArrayCamera(U);else Ke.setFromProjectionMatrix(Vt,Hc,U.reversedDepth);if(kt=this.localClippingEnabled,St=Y.init(this.clippingPlanes,kt),M=ce.get(w,S.length),M.init(),S.push(M),this.info.render.frame++,Ne.enabled===!0&&Ne.isPresenting===!0){let Re=C.xr.getDepthSensingMesh();if(Re!==null)et(Re,U,-1/0,C.sortObjects)}if(et(w,U,0,C.sortObjects),M.finish(),P!==null)P.updateLights(T.state.lightsArray);if(C.sortObjects===!0)M.sort(we,ut);if(zt=Ne.enabled===!1||Ne.isPresenting===!1||Ne.hasDepthSensing()===!1,zt)re.addToRenderList(M,w);if(this.info.autoReset===!0)this.info.reset();if(St===!0)Y.beginShadows();let W=T.state.shadowsArray;if(Q.render(W,w,U),St===!0)Y.endShadows();if((H&&y.hasRenderPass())===!1){let Re=M.opaque,me=M.transmissive;if(T.setupLights(),U.isArrayCamera){let Se=U.cameras;if(me.length>0)for(let Oe=0,tt=Se.length;Oe<tt;Oe++){let dt=Se[Oe];qt(Re,me,w,dt)}if(zt)re.render(w);for(let Oe=0,tt=Se.length;Oe<tt;Oe++){let dt=Se[Oe];gt(M,w,dt,dt.viewport)}}else{if(me.length>0)qt(Re,me,w,U);if(zt)re.render(w);gt(M,w,U)}}if(B!==null&&z===0)de.updateMultisampleRenderTarget(B),de.updateRenderTargetMipmap(B);if(H)y.end(C);if(w.isScene===!0)w.onAfterRender(C,w,U);if(ue.resetDefaultState(),ae=-1,X=null,x.pop(),x.length>0){if(T=x[x.length-1],de.setTextureUnits(T.state.textureUnits),St===!0)Y.setGlobalState(C.clippingPlanes,T.state.camera)}else T=null;if(S.pop(),S.length>0)M=S[S.length-1];else M=null;if(P!==null)P.renderEnd()};function et(w,U,q,H){if(w.visible===!1)return;if(w.layers.test(U.layers)){if(w.isGroup)q=w.renderOrder;else if(w.isLOD){if(w.autoUpdate===!0)w.update(U)}else if(w.isLight){if(T.pushLight(w),w.castShadow)T.pushShadow(w)}else if(w.isSprite){let Re=U.isArrayCamera?xt:Ke;if(!w.frustumCulled||w.intersectsFrustum(Re)){if(H)Tt.setFromMatrixPosition(w.matrixWorld).applyMatrix4(Vt);let me=F.update(w),Se=w.material;if(Se.visible)M.push(w,me,Se,q,Tt.z,null,U)}}else if(w.isMesh||w.isLine||w.isPoints){let Re=U.isArrayCamera?xt:Ke;if(!w.frustumCulled||w.intersectsFrustum(Re)){let me=F.update(w),Se=w.material;if(H){if(w.boundingSphere!==void 0){if(w.boundingSphere===null)w.computeBoundingSphere();Tt.copy(w.boundingSphere.center)}else{if(me.boundingSphere===null)me.computeBoundingSphere();Tt.copy(me.boundingSphere.center)}Tt.applyMatrix4(w.matrixWorld).applyMatrix4(Vt)}if(Array.isArray(Se)){let Oe=me.groups;for(let tt=0,dt=Oe.length;tt<dt;tt++){let Ie=Oe[tt],ft=Se[Ie.materialIndex];if(ft&&ft.visible)M.push(w,me,ft,q,Tt.z,Ie,U)}}else if(Se.visible)M.push(w,me,Se,q,Tt.z,null,U)}}}let ge=w.children;for(let Re=0,me=ge.length;Re<me;Re++)et(ge[Re],U,q,H)}function gt(w,U,q,H){let{opaque:W,transmissive:ge,transparent:Re}=w;if(T.setupLightsView(q),St===!0)Y.setGlobalState(C.clippingPlanes,q);if(H)j.viewport(G.copy(H));if(W.length>0)bn(W,U,q);if(ge.length>0)bn(ge,U,q);if(Re.length>0)bn(Re,U,q);j.buffers.depth.setTest(!0),j.buffers.depth.setMask(!0),j.buffers.color.setMask(!0),j.setPolygonOffset(!1)}function qt(w,U,q,H){if((q.isScene===!0?q.overrideMaterial:null)!==null)return;if(T.state.transmissionRenderTarget[H.id]===void 0){let Ie=nt.has("EXT_color_buffer_half_float")||nt.has("EXT_color_buffer_float");T.state.transmissionRenderTarget[H.id]=new Hn(1,1,{generateMipmaps:!0,type:Ie?oi:$n,minFilter:Rn,samples:Math.max(4,At.samples),stencilBuffer:s,resolveDepthBuffer:!1,resolveStencilBuffer:!1,storeMultisampledDepthBuffer:!1,storeMultisampledStencilBuffer:!1,colorSpace:st.workingColorSpace})}let ge=T.state.transmissionRenderTarget[H.id],Re=H.viewport||G;ge.setSize(Re.z*C.transmissionResolutionScale,Re.w*C.transmissionResolutionScale);let me=C.getRenderTarget(),Se=C.getActiveCubeFace(),Oe=C.getActiveMipmapLevel();if(C.setRenderTarget(ge),C.getClearColor(ee),te=C.getClearAlpha(),te<1)C.setClearColor(16777215,0.5);if(C.clear(),zt)re.render(q);let tt=C.toneMapping;C.toneMapping=ri;let dt=H.viewport;if(H.viewport!==void 0)H.viewport=void 0;if(T.setupLightsView(H),St===!0)Y.setGlobalState(C.clippingPlanes,H);if(bn(w,q,H),de.updateMultisampleRenderTarget(ge),de.updateRenderTargetMipmap(ge),nt.has("WEBGL_multisampled_render_to_texture")===!1){let Ie=!1;for(let ft=0,Yt=U.length;ft<Yt;ft++){let Bt=U[ft],{object:Ut,geometry:an,material:Le,group:mn}=Bt;if(Le.side===jt&&Ut.layers.test(H.layers)){let Et=Le.side;Le.side=dn,Le.needsUpdate=!0,gi(Ut,q,H,an,Le,mn),Le.side=Et,Le.needsUpdate=!0,Ie=!0}}if(Ie===!0)de.updateMultisampleRenderTarget(ge),de.updateRenderTargetMipmap(ge)}if(C.setRenderTarget(me,Se,Oe),C.setClearColor(ee,te),dt!==void 0)H.viewport=dt;C.toneMapping=tt}function bn(w,U,q){let H=U.isScene===!0?U.overrideMaterial:null;for(let W=0,ge=w.length;W<ge;W++){let Re=w[W],{object:me,geometry:Se,group:Oe}=Re,tt=Re.material;if(tt.allowOverride===!0&&H!==null)tt=H;if(me.layers.test(q.layers))gi(me,U,q,Se,tt,Oe)}}function gi(w,U,q,H,W,ge){if(P!==null&&W.isNodeMaterial)P.setObject(w,W);if(w.onBeforeRender(C,U,q,H,W,ge),w.modelViewMatrix.multiplyMatrices(q.matrixWorldInverse,w.matrixWorld),w.normalMatrix.getNormalMatrix(w.modelViewMatrix),W.onBeforeRender(C,U,q,H,w,ge),W.transparent===!0&&W.side===jt&&W.forceSinglePass===!1)W.side=dn,W.needsUpdate=!0,C.renderBufferDirect(q,U,H,W,w,ge),W.side=Zi,W.needsUpdate=!0,C.renderBufferDirect(q,U,H,W,w,ge),W.side=jt;else C.renderBufferDirect(q,U,H,W,w,ge);w.onAfterRender(C,U,q,H,W,ge)}function Vs(w){let U=0;for(let q of w)if(q.texture!==null)U++;return U}function _i(w,U,q){if(U.isScene!==!0)U=Ot;let H=le.get(w),W=T.state.lights,ge=T.state.shadowsArray,Re=W.state.version,me=ie.getParameters(w,W.state,ge,U,q,T.state.lightProbeGridArray),Se=ie.getProgramCacheKey(me),Oe=H.programs;H.environment=w.isMeshStandardMaterial||w.isMeshLambertMaterial||w.isMeshPhongMaterial?U.environment:null,H.fog=U.fog;let tt=w.isMeshStandardMaterial||w.isMeshLambertMaterial&&!w.envMap||w.isMeshPhongMaterial&&!w.envMap;if(H.envMap=_t.get(w.envMap||H.environment,tt),H.envMapRotation=H.environment!==null&&w.envMap===null?U.environmentRotation:w.envMapRotation,Oe===void 0)w.addEventListener("dispose",ye),Oe=new Map,H.programs=Oe,H.programVariants=new Map;let dt=Oe.get(Se);if(dt!==void 0){if(H.currentProgram===dt&&H.lightsStateVersion===Re)return Pt(w,me),dt}else{if(me.uniforms=ie.getUniforms(w),P!==null&&w.isNodeMaterial)P.build(w,q,me);w.onBeforeCompile(me,C),dt=ie.acquireProgram(me,Se),Oe.set(Se,dt),H.uniforms=me.uniforms}let Ie=H.uniforms;if(!w.isShaderMaterial&&!w.isRawShaderMaterial||w.clipping===!0)Ie.clippingPlanes=Y.uniform;if(Pt(w,me),H.needsLights=fs(w),H.lightsStateVersion=Re,H.needsLights)Ie.ambientLightColor.value=W.state.ambient,Ie.lightProbe.value=W.state.probe,Ie.sunLights.value=W.state.sun,Ie.sunLightShadows.value=W.state.sunShadow,Ie.directionalLights.value=W.state.directional,Ie.directionalLightShadows.value=W.state.directionalShadow,Ie.spotLights.value=W.state.spot,Ie.spotLightShadows.value=W.state.spotShadow,Ie.rectAreaLights.value=W.state.rectArea,Ie.ltc_1.value=W.state.rectAreaLTC1,Ie.ltc_2.value=W.state.rectAreaLTC2,Ie.pointLights.value=W.state.point,Ie.pointLightShadows.value=W.state.pointShadow,Ie.hemisphereLights.value=W.state.hemi,Ie.sunShadowMatrix.value=W.state.sunShadowMatrix,Ie.sunShadowCascade.value=W.state.sunShadowCascade,Ie.directionalShadowMatrix.value=W.state.directionalShadowMatrix,Ie.spotLightMatrix.value=W.state.spotLightMatrix,Ie.spotLightMap.value=W.state.spotLightMap,Ie.pointShadowMatrix.value=W.state.pointShadowMatrix;return H.numLightProbeGrids=Vs(T.state.lightProbeGridArray),H.currentProgram=dt,H.uniformsList=null,dt}function ds(w,U,q,H,W){let ge=le.get(w),Re=ge.currentProgram.id+","+H+","+W,me=ge.programVariants.get(Re);if(me===void 0)me=_i(w,U,q),ge.programVariants.set(Re,me);else ge.currentProgram=me,ge.uniformsList=null,ge.outputColorSpace=H,ge.toneMapping=W;return me}function Lt(w){if(w.uniformsList===null){let U=w.currentProgram.getUniforms();w.uniformsList=po.seqWithValue(U.seq,w.uniforms)}return w.uniformsList}function Pt(w,U){let q=le.get(w);q.outputColorSpace=U.outputColorSpace,q.batching=U.batching,q.batchingColor=U.batchingColor,q.instancing=U.instancing,q.instancingColor=U.instancingColor,q.instancingMorph=U.instancingMorph,q.skinning=U.skinning,q.morphTargets=U.morphTargets,q.morphNormals=U.morphNormals,q.morphColors=U.morphColors,q.morphTargetsCount=U.morphTargetsCount,q.numClippingPlanes=U.numClippingPlanes,q.numIntersection=U.numClipIntersection,q.vertexAlphas=U.vertexAlphas,q.vertexTangents=U.vertexTangents,q.toneMapping=U.toneMapping}function Gs(w,U,q,H,W){if(U.isScene!==!0)U=Ot;de.resetTextureUnits();let ge=U.fog,Re=H.isMeshStandardMaterial||H.isMeshLambertMaterial||H.isMeshPhongMaterial?U.environment:null,me=B===null?C.outputColorSpace:B.isXRRenderTarget===!0?B.texture.colorSpace:st.workingColorSpace,Se=H.isMeshStandardMaterial||H.isMeshLambertMaterial&&!H.envMap||H.isMeshPhongMaterial&&!H.envMap,Oe=_t.get(H.envMap||Re,Se),tt=H.vertexColors===!0&&!!q.attributes.color&&q.attributes.color.itemSize===4,dt=!!q.attributes.tangent&&(!!H.normalMap||H.anisotropy>0),Ie=!!q.morphAttributes.position,ft=!!q.morphAttributes.normal,Yt=!!q.morphAttributes.color,Bt=ri;if(H.toneMapped){if(B===null||B.isXRRenderTarget===!0)Bt=C.toneMapping}let Ut=q.morphAttributes.position||q.morphAttributes.normal||q.morphAttributes.color,an=Ut!==void 0?Ut.length:0,Le=le.get(H),mn=T.state.lights;if(St===!0){if(kt===!0||w!==X){let Gt=w===X&&H.id===ae;Y.setState(H,w,Gt)}}let Et=!1,ps=!1;if(H.version===Le.__version){if(Le.needsLights&&Le.lightsStateVersion!==mn.state.version)Et=!0;else if(W.isBatchedMesh&&Le.batching===!1)Et=!0;else if(!W.isBatchedMesh&&Le.batching===!0)Et=!0;else if(W.isBatchedMesh&&Le.batchingColor===!0&&W._colorsTexture===null)Et=!0;else if(W.isBatchedMesh&&Le.batchingColor===!1&&W._colorsTexture!==null)Et=!0;else if(W.isInstancedMesh&&Le.instancing===!1)Et=!0;else if(!W.isInstancedMesh&&Le.instancing===!0)Et=!0;else if(W.isSkinnedMesh&&Le.skinning===!1)Et=!0;else if(!W.isSkinnedMesh&&Le.skinning===!0)Et=!0;else if(W.isInstancedMesh&&Le.instancingColor===!0&&W.instanceColor===null)Et=!0;else if(W.isInstancedMesh&&Le.instancingColor===!1&&W.instanceColor!==null)Et=!0;else if(W.isInstancedMesh&&Le.instancingMorph===!0&&W.morphTexture===null)Et=!0;else if(W.isInstancedMesh&&Le.instancingMorph===!1&&W.morphTexture!==null)Et=!0;else if(Le.envMap!==Oe)Et=!0;else if(H.fog===!0&&Le.fog!==ge)Et=!0;else if(Le.numClippingPlanes!==void 0&&(Le.numClippingPlanes!==Y.numPlanes||Le.numIntersection!==Y.numIntersection))Et=!0;else if(Le.vertexAlphas!==tt)Et=!0;else if(Le.vertexTangents!==dt)Et=!0;else if(Le.morphTargets!==Ie)Et=!0;else if(Le.morphNormals!==ft)Et=!0;else if(Le.morphColors!==Yt)Et=!0;else if(Le.morphTargetsCount!==an)Et=!0;else if(Le.numLightProbeGrids!==Vs(T.state.lightProbeGridArray))Et=!0;else if(Le.outputColorSpace!==me||Le.toneMapping!==Bt)ps=!0}else Et=!0,Le.__version=H.version;let ln=Le.currentProgram;if(Et===!0||ps===!0){if(ln=ps===!0?ds(H,U,W,me,Bt):_i(H,U,W),P&&H.isNodeMaterial)P.onUpdateProgram(H,ln,Le)}let bo=!1,Bi=!1,ms=!1,yt=ln.getUniforms(),on=Le.uniforms;if(j.useProgram(ln.program))bo=!0,Bi=!0,ms=!0;if(H.id!==ae)ae=H.id,Bi=!0;if(bo||X!==w){if(j.buffers.depth.getReversed()&&w.reversedDepth!==!0)w._reversedDepth=!0,w.updateProjectionMatrix();yt.setValue(D,"projectionMatrix",w.projectionMatrix),yt.setValue(D,"viewMatrix",w.matrixWorldInverse);let tn=yt.map.cameraPosition;if(tn!==void 0)tn.setValue(D,Ct.setFromMatrixPosition(w.matrixWorld));if(At.logarithmicDepthBuffer)yt.setValue(D,"logDepthBufFC",2/(Math.log(w.far+1)/Math.LN2));if(H.isMeshPhongMaterial||H.isMeshToonMaterial||H.isMeshLambertMaterial||H.isMeshBasicMaterial||H.isMeshStandardMaterial||H.isShaderMaterial)yt.setValue(D,"isOrthographic",w.isOrthographicCamera===!0);if(X!==w)X=w,Bi=!0,ms=!0}if(Le.needsLights){if(mn.state.sunShadowMap.length>0)yt.setValue(D,"sunShadowMap",mn.state.sunShadowMap,de);if(mn.state.directionalShadowMap.length>0)yt.setValue(D,"directionalShadowMap",mn.state.directionalShadowMap,de);if(mn.state.spotShadowMap.length>0)yt.setValue(D,"spotShadowMap",mn.state.spotShadowMap,de);if(mn.state.pointShadowMap.length>0)yt.setValue(D,"pointShadowMap",mn.state.pointShadowMap,de)}if(W.isSkinnedMesh){yt.setOptional(D,W,"bindMatrix"),yt.setOptional(D,W,"bindMatrixInverse");let Gt=W.skeleton;if(Gt){if(Gt.boneTexture===null)Gt.computeBoneTexture();yt.setValue(D,"boneTexture",Gt.boneTexture,de)}}if(W.isBatchedMesh){if(yt.setOptional(D,W,"batchingTexture"),yt.setValue(D,"batchingTexture",W._matricesTexture,de),yt.setOptional(D,W,"batchingIdTexture"),yt.setValue(D,"batchingIdTexture",W._indirectTexture,de),yt.setOptional(D,W,"batchingColorTexture"),W._colorsTexture!==null)yt.setValue(D,"batchingColorTexture",W._colorsTexture,de)}let Wn=q.morphAttributes;if(Wn.position!==void 0||Wn.normal!==void 0||Wn.color!==void 0)L.update(W,q,ln);if(Bi||Le.receiveShadow!==W.receiveShadow)Le.receiveShadow=W.receiveShadow,yt.setValue(D,"receiveShadow",W.receiveShadow);if((H.isMeshStandardMaterial||H.isMeshLambertMaterial||H.isMeshPhongMaterial)&&H.envMap===null&&U.environment!==null)on.envMapIntensity.value=U.environmentIntensity;if(on.dfgLUT!==void 0)on.dfgLUT.value=vM();if(Bi){if(yt.setValue(D,"toneMappingExposure",C.toneMappingExposure),Le.needsLights)Nt(on,ms);if(ge&&H.fog===!0)ne.refreshFogUniforms(on,ge);if(ne.refreshMaterialUniforms(on,H,Ue,Pe,T.state.transmissionRenderTarget[w.id]),Le.needsLights&&Le.numLightProbeGrids>0){let Gt=b,tn=0;for(let xi of T.state.lightProbeGridArray){if(xi.texture===null)continue;Gt.textures[tn]=xi.texture,Gt.min[tn]=xi.boundingBox.min,Gt.max[tn]=xi.boundingBox.max,Gt.resolution[tn]=xi.resolution,tn++}for(let xi in Gt)Gt[xi].length=tn;on.probesSH.value=Gt.textures,on.probesMin.value=Gt.min,on.probesMax.value=Gt.max,on.probesResolution.value=Gt.resolution}po.upload(D,Lt(Le),on,de)}if(H.isShaderMaterial&&H.uniformsNeedUpdate===!0)po.upload(D,Lt(Le),on,de),H.uniformsNeedUpdate=!1;if(H.isSpriteMaterial)yt.setValue(D,"center",W.center);if(yt.setValue(D,"modelViewMatrix",W.modelViewMatrix),yt.setValue(D,"normalMatrix",W.normalMatrix),yt.setValue(D,"modelMatrix",W.matrixWorld),H.uniformsGroups!==void 0){let Gt=H.uniformsGroups;for(let tn=0,xi=Gt.length;tn<xi;tn++){let rh=Gt[tn];pe.update(rh,ln),pe.bind(rh,ln)}}return ln}function Nt(w,U){w.ambientLightColor.needsUpdate=U,w.lightProbe.needsUpdate=U,w.sunLights.needsUpdate=U,w.sunLightShadows.needsUpdate=U,w.directionalLights.needsUpdate=U,w.directionalLightShadows.needsUpdate=U,w.pointLights.needsUpdate=U,w.pointLightShadows.needsUpdate=U,w.spotLights.needsUpdate=U,w.spotLightShadows.needsUpdate=U,w.rectAreaLights.needsUpdate=U,w.hemisphereLights.needsUpdate=U}function fs(w){return w.isMeshLambertMaterial||w.isMeshToonMaterial||w.isMeshPhongMaterial||w.isMeshStandardMaterial||w.isShadowMaterial||w.isShaderMaterial&&w.lights===!0}this.getActiveCubeFace=function(){return J},this.getActiveMipmapLevel=function(){return z},this.getRenderTarget=function(){return B},this.setRenderTargetTextures=function(w,U,q){let H=le.get(w);if(H.__autoAllocateDepthBuffer=w.resolveDepthBuffer===!1,H.__autoAllocateDepthBuffer===!1)H.__useRenderToTexture=!1;le.get(w.texture).__webglTexture=U,le.get(w.depthTexture).__webglTexture=H.__autoAllocateDepthBuffer?void 0:q,H.__hasExternalTextures=!0},this.setRenderTargetFramebuffer=function(w,U){let q=le.get(w);q.__webglFramebuffer=U,q.__useDefaultFramebuffer=U===void 0},this.setRenderTarget=function(w,U=0,q=0){B=w,J=U,z=q;let H=null,W=!1,ge=!1;if(w){let me=le.get(w);if(me.__useDefaultFramebuffer!==void 0){j.bindFramebuffer(D.FRAMEBUFFER,me.__webglFramebuffer),G.copy(w.viewport),se.copy(w.scissor),Me=w.scissorTest,j.viewport(G),j.scissor(se),j.setScissorTest(Me),ae=-1;return}else if(me.__webglFramebuffer===void 0)de.setupRenderTarget(w);else if(me.__hasExternalTextures)de.rebindTextures(w,le.get(w.texture).__webglTexture,le.get(w.depthTexture).__webglTexture);else if(w.depthBuffer){let tt=w.depthTexture;if(me.__boundDepthTexture!==tt){if(tt!==null&&le.has(tt)&&(w.width!==tt.image.width||w.height!==tt.image.height))throw Error("THREE.WebGLRenderer: Attached DepthTexture is initialized to the incorrect size.");de.setupDepthRenderbuffer(w)}}let Se=w.texture;if(Se.isData3DTexture||Se.isDataArrayTexture||Se.isCompressedArrayTexture)ge=!0;let Oe=le.get(w).__webglFramebuffer;if(w.isWebGLCubeRenderTarget){if(Array.isArray(Oe[U]))H=Oe[U][q];else H=Oe[U];W=!0}else if(w.samples>0&&de.useMultisampledRTT(w)===!1)H=le.get(w).__webglMultisampledFramebuffer;else if(Array.isArray(Oe))H=Oe[q];else H=Oe;G.copy(w.viewport),se.copy(w.scissor),Me=w.scissorTest}else G.copy(je).multiplyScalar(Ue).floor(),se.copy(We).multiplyScalar(Ue).floor(),Me=lt;if(q!==0)H=O;if(j.bindFramebuffer(D.FRAMEBUFFER,H))j.drawBuffers(w,H);if(j.viewport(G),j.scissor(se),j.setScissorTest(Me),W){let me=le.get(w.texture);D.framebufferTexture2D(D.FRAMEBUFFER,D.COLOR_ATTACHMENT0,D.TEXTURE_CUBE_MAP_POSITIVE_X+U,me.__webglTexture,q)}else if(ge){let me=U;for(let Se=0;Se<w.textures.length;Se++){let Oe=le.get(w.textures[Se]);D.framebufferTextureLayer(D.FRAMEBUFFER,D.COLOR_ATTACHMENT0+Se,Oe.__webglTexture,q,me)}}else if(w!==null&&q!==0){let me=le.get(w.texture);D.framebufferTexture2D(D.FRAMEBUFFER,D.COLOR_ATTACHMENT0,D.TEXTURE_2D,me.__webglTexture,q)}ae=-1};function On(w){let U=le.get(w);if(U.__readFormat!==w.format||U.__readType!==w.type)U.__readFormat=w.format,U.__readType=w.type,U.__formatReadable=At.textureFormatReadable(w.format),U.__typeReadable=At.textureTypeReadable(w.type);return U}if(this.readRenderTargetPixels=function(w,U,q,H,W,ge,Re,me=0){if(!(w&&w.isWebGLRenderTarget)){Ze("WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");return}let Se=le.get(w).__webglFramebuffer;if(w.isWebGLCubeRenderTarget&&Re!==void 0){if(Se=Se[Re],Array.isArray(Se))Se=Se[0]}if(Se){j.bindFramebuffer(D.FRAMEBUFFER,Se);try{let Oe=w.textures[me],{format:tt,type:dt}=Oe;if(w.textures.length>1)D.readBuffer(D.COLOR_ATTACHMENT0+me);let Ie=On(Oe);if(Ie.__formatReadable===!1){Ze("WebGLRenderer.readRenderTargetPixels: renderTarget is not in RGBA or implementation defined format.");return}if(Ie.__typeReadable===!1){Ze("WebGLRenderer.readRenderTargetPixels: renderTarget is not in UnsignedByteType or implementation defined type.");return}if(U>=0&&U<=w.width-H&&(q>=0&&q<=w.height-W))D.readPixels(U,q,H,W,oe.convert(tt),oe.convert(dt),ge)}finally{let Oe=B!==null?le.get(B).__webglFramebuffer:null;j.bindFramebuffer(D.FRAMEBUFFER,Oe)}}},this.readRenderTargetPixelsAsync=async function(w,U,q,H,W,ge,Re,me=0){if(!(w&&w.isWebGLRenderTarget))throw Error("THREE.WebGLRenderer.readRenderTargetPixels: renderTarget is not THREE.WebGLRenderTarget.");let Se=le.get(w).__webglFramebuffer;if(w.isWebGLCubeRenderTarget&&Re!==void 0){if(Se=Se[Re],Array.isArray(Se))Se=Se[0]}if(Se)if(U>=0&&U<=w.width-H&&(q>=0&&q<=w.height-W)){j.bindFramebuffer(D.FRAMEBUFFER,Se);let Oe=w.textures[me],{format:tt,type:dt}=Oe;if(w.textures.length>1)D.readBuffer(D.COLOR_ATTACHMENT0+me);let Ie=On(Oe);if(Ie.__formatReadable===!1)throw Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in RGBA or implementation defined format.");if(Ie.__typeReadable===!1)throw Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: renderTarget is not in UnsignedByteType or implementation defined type.");let ft=D.createBuffer();D.bindBuffer(D.PIXEL_PACK_BUFFER,ft),D.bufferData(D.PIXEL_PACK_BUFFER,ge.byteLength,D.STREAM_READ),D.readPixels(U,q,H,W,oe.convert(tt),oe.convert(dt),0),D.bindBuffer(D.PIXEL_PACK_BUFFER,null);let Yt=B!==null?le.get(B).__webglFramebuffer:null;j.bindFramebuffer(D.FRAMEBUFFER,Yt);let Bt=D.fenceSync(D.SYNC_GPU_COMMANDS_COMPLETE,0);return D.flush(),await sf(D,Bt,4),D.bindBuffer(D.PIXEL_PACK_BUFFER,ft),D.getBufferSubData(D.PIXEL_PACK_BUFFER,0,ge),D.bindBuffer(D.PIXEL_PACK_BUFFER,null),D.deleteBuffer(ft),D.deleteSync(Bt),ge}else throw Error("THREE.WebGLRenderer.readRenderTargetPixelsAsync: requested read bounds are out of range.")},this.copyFramebufferToTexture=function(w,U=null,q=0){let H=Math.pow(2,-q),W=Math.floor(w.image.width*H),ge=Math.floor(w.image.height*H),Re=U!==null?U.x:0,me=U!==null?U.y:0;de.setTexture2D(w,0),D.copyTexSubImage2D(D.TEXTURE_2D,q,0,0,Re,me,W,ge),j.unbindTexture()},this.copyTextureToTexture=function(w,U,q=null,H=null,W=0,ge=0){let Re,me,Se,Oe,tt,dt,Ie,ft,Yt,Bt=w.isCompressedTexture?w.mipmaps[ge]:w.image;if(q!==null)Re=q.max.x-q.min.x,me=q.max.y-q.min.y,Se=q.isBox3?q.max.z-q.min.z:1,Oe=q.min.x,tt=q.min.y,dt=q.isBox3?q.min.z:0;else{let yt=Math.pow(2,-W);if(Re=Math.floor(Bt.width*yt),me=Math.floor(Bt.height*yt),w.isDataArrayTexture)Se=Bt.depth;else if(w.isData3DTexture)Se=Math.floor(Bt.depth*yt);else Se=1;Oe=0,tt=0,dt=0}if(H!==null)Ie=H.x,ft=H.y,Yt=H.z;else Ie=0,ft=0,Yt=0;let Ut=oe.convert(U.format),an=oe.convert(U.type),Le;if(U.isData3DTexture)de.setTexture3D(U,0),Le=D.TEXTURE_3D;else if(U.isDataArrayTexture||U.isCompressedArrayTexture)de.setTexture2DArray(U,0),Le=D.TEXTURE_2D_ARRAY;else de.setTexture2D(U,0),Le=D.TEXTURE_2D;j.activeTexture(D.TEXTURE0),j.pixelStorei(D.UNPACK_FLIP_Y_WEBGL,U.flipY),j.pixelStorei(D.UNPACK_PREMULTIPLY_ALPHA_WEBGL,U.premultiplyAlpha),j.pixelStorei(D.UNPACK_ALIGNMENT,U.unpackAlignment);let mn=j.getParameter(D.UNPACK_ROW_LENGTH),Et=j.getParameter(D.UNPACK_IMAGE_HEIGHT),ps=j.getParameter(D.UNPACK_SKIP_PIXELS),ln=j.getParameter(D.UNPACK_SKIP_ROWS),bo=j.getParameter(D.UNPACK_SKIP_IMAGES);j.pixelStorei(D.UNPACK_ROW_LENGTH,Bt.width),j.pixelStorei(D.UNPACK_IMAGE_HEIGHT,Bt.height),j.pixelStorei(D.UNPACK_SKIP_PIXELS,Oe),j.pixelStorei(D.UNPACK_SKIP_ROWS,tt),j.pixelStorei(D.UNPACK_SKIP_IMAGES,dt);let Bi=w.isDataArrayTexture||w.isData3DTexture,ms=U.isDataArrayTexture||U.isData3DTexture;if(w.isDepthTexture){let yt=le.get(w),on=le.get(U),Wn=le.get(yt.__renderTarget),Gt=le.get(on.__renderTarget);j.bindFramebuffer(D.READ_FRAMEBUFFER,Wn.__webglFramebuffer),j.bindFramebuffer(D.DRAW_FRAMEBUFFER,Gt.__webglFramebuffer);for(let tn=0;tn<Se;tn++){if(Bi)D.framebufferTextureLayer(D.READ_FRAMEBUFFER,D.COLOR_ATTACHMENT0,le.get(w).__webglTexture,W,dt+tn),D.framebufferTextureLayer(D.DRAW_FRAMEBUFFER,D.COLOR_ATTACHMENT0,le.get(U).__webglTexture,ge,Yt+tn);D.blitFramebuffer(Oe,tt,Oe+Re,tt+me,Ie,ft,Ie+Re,ft+me,D.DEPTH_BUFFER_BIT,D.NEAREST)}j.bindFramebuffer(D.READ_FRAMEBUFFER,null),j.bindFramebuffer(D.DRAW_FRAMEBUFFER,null)}else if(W!==0||w.isRenderTargetTexture||le.has(w)){let yt=le.get(w),on=le.get(U);j.bindFramebuffer(D.READ_FRAMEBUFFER,Z),j.bindFramebuffer(D.DRAW_FRAMEBUFFER,I);for(let Wn=0;Wn<Se;Wn++){if(Bi)D.framebufferTextureLayer(D.READ_FRAMEBUFFER,D.COLOR_ATTACHMENT0,yt.__webglTexture,W,dt+Wn);else D.framebufferTexture2D(D.READ_FRAMEBUFFER,D.COLOR_ATTACHMENT0,D.TEXTURE_2D,yt.__webglTexture,W);if(ms)D.framebufferTextureLayer(D.DRAW_FRAMEBUFFER,D.COLOR_ATTACHMENT0,on.__webglTexture,ge,Yt+Wn);else D.framebufferTexture2D(D.DRAW_FRAMEBUFFER,D.COLOR_ATTACHMENT0,D.TEXTURE_2D,on.__webglTexture,ge);if(W!==0)D.blitFramebuffer(Oe,tt,Oe+Re,tt+me,Ie,ft,Ie+Re,ft+me,D.COLOR_BUFFER_BIT,D.NEAREST);else if(ms)D.copyTexSubImage3D(Le,ge,Ie,ft,Yt+Wn,Oe,tt,Re,me);else D.copyTexSubImage2D(Le,ge,Ie,ft,Oe,tt,Re,me)}j.bindFramebuffer(D.READ_FRAMEBUFFER,null),j.bindFramebuffer(D.DRAW_FRAMEBUFFER,null)}else if(ms)if(w.isDataTexture||w.isData3DTexture)D.texSubImage3D(Le,ge,Ie,ft,Yt,Re,me,Se,Ut,an,Bt.data);else if(U.isCompressedArrayTexture)D.compressedTexSubImage3D(Le,ge,Ie,ft,Yt,Re,me,Se,Ut,Bt.data);else D.texSubImage3D(Le,ge,Ie,ft,Yt,Re,me,Se,Ut,an,Bt);else if(w.isDataTexture)D.texSubImage2D(D.TEXTURE_2D,ge,Ie,ft,Re,me,Ut,an,Bt.data);else if(w.isCompressedTexture)D.compressedTexSubImage2D(D.TEXTURE_2D,ge,Ie,ft,Bt.width,Bt.height,Ut,Bt.data);else D.texSubImage2D(D.TEXTURE_2D,ge,Ie,ft,Re,me,Ut,an,Bt);if(j.pixelStorei(D.UNPACK_ROW_LENGTH,mn),j.pixelStorei(D.UNPACK_IMAGE_HEIGHT,Et),j.pixelStorei(D.UNPACK_SKIP_PIXELS,ps),j.pixelStorei(D.UNPACK_SKIP_ROWS,ln),j.pixelStorei(D.UNPACK_SKIP_IMAGES,bo),ge===0&&U.generateMipmaps===!0&&U.mipmapsAutoUpdate===!0)D.generateMipmap(Le);j.unbindTexture()},this.initRenderTarget=function(w){if(le.get(w).__webglFramebuffer===void 0)de.setupRenderTarget(w)},this.initTexture=function(w){if(w.isCubeTexture)de.setTextureCube(w,0);else if(w.isData3DTexture)de.setTexture3D(w,0);else if(w.isDataArrayTexture||w.isCompressedArrayTexture)de.setTexture2DArray(w,0);else de.setTexture2D(w,0);j.unbindTexture()},this.resetState=function(){J=0,z=0,B=null,j.reset(),ue.reset()},typeof __THREE_DEVTOOLS__<"u")__THREE_DEVTOOLS__.dispatchEvent(new CustomEvent("observe",{detail:this}))}get coordinateSystem(){return Hc}get outputColorSpace(){return this._outputColorSpace}set outputColorSpace(e){this._outputColorSpace=e;let t=this.getContext();t.drawingBufferColorSpace=st._getDrawingBufferColorSpace(e),t.unpackColorSpace=st._getUnpackColorSpace()}}var ep={type:"change"},hu={type:"start"},np={type:"end"},za=new Pi,tp=new yn,MM=Math.cos(70*Ge.DEG2RAD),Qt=new A,Sn=2*Math.PI,bt={NONE:-1,ROTATE:0,DOLLY:1,PAN:2,TOUCH_ROTATE:3,TOUCH_PAN:4,TOUCH_DOLLY_PAN:5,TOUCH_DOLLY_ROTATE:6},uu=0.000001;class du extends Ua{constructor(e,t=null){super(e,t);if(this.state=bt.NONE,this.target=new A,this.cursor=new A,this.minDistance=0,this.maxDistance=1/0,this.minZoom=0,this.maxZoom=1/0,this.minTargetRadius=0,this.maxTargetRadius=1/0,this.minPolarAngle=0,this.maxPolarAngle=Math.PI,this.minAzimuthAngle=-1/0,this.maxAzimuthAngle=1/0,this.enableDamping=!1,this.dampingFactor=0.05,this.enableZoom=!0,this.zoomSpeed=1,this.enableRotate=!0,this.rotateSpeed=1,this.keyRotateSpeed=1,this.enablePan=!0,this.panSpeed=1,this.screenSpacePanning=!0,this.keyPanSpeed=7,this.zoomToCursor=!1,this.autoRotate=!1,this.autoRotateSpeed=2,this.keys={LEFT:"ArrowLeft",UP:"ArrowUp",RIGHT:"ArrowRight",BOTTOM:"ArrowDown"},this.mouseButtons={LEFT:qi.ROTATE,MIDDLE:qi.DOLLY,RIGHT:qi.PAN},this.touches={ONE:Yi.ROTATE,TWO:Yi.DOLLY_PAN},this.target0=this.target.clone(),this.position0=this.object.position.clone(),this.zoom0=this.object.zoom,this._cursorStyle="auto",this._domElementKeyEvents=null,this._lastPosition=new A,this._lastQuaternion=new _e,this._lastTargetPosition=new A,this._quat=new _e().setFromUnitVectors(e.up,new A(0,1,0)),this._quatInverse=this._quat.clone().invert(),this._spherical=new uo,this._sphericalDelta=new uo,this._scale=1,this._panOffset=new A,this._rotateStart=new Fe,this._rotateEnd=new Fe,this._rotateDelta=new Fe,this._panStart=new Fe,this._panEnd=new Fe,this._panDelta=new Fe,this._dollyStart=new Fe,this._dollyEnd=new Fe,this._dollyDelta=new Fe,this._dollyDirection=new A,this._mouse=new Fe,this._performCursorZoom=!1,this._pointers=[],this._pointerPositions={},this._controlActive=!1,this._onPointerMove=EM.bind(this),this._onPointerDown=SM.bind(this),this._onPointerUp=bM.bind(this),this._onContextMenu=IM.bind(this),this._onMouseWheel=AM.bind(this),this._onKeyDown=RM.bind(this),this._onTouchStart=CM.bind(this),this._onTouchMove=PM.bind(this),this._onMouseDown=TM.bind(this),this._onMouseMove=wM.bind(this),this._interceptControlDown=LM.bind(this),this._interceptControlUp=NM.bind(this),this.domElement!==null)this.connect(this.domElement);this.update()}set cursorStyle(e){if(this._cursorStyle=e,e==="grab")this.domElement.style.cursor="grab";else this.domElement.style.cursor="auto"}get cursorStyle(){return this._cursorStyle}connect(e){super.connect(e),this.domElement.addEventListener("pointerdown",this._onPointerDown),this.domElement.addEventListener("pointercancel",this._onPointerUp),this.domElement.addEventListener("contextmenu",this._onContextMenu),this.domElement.addEventListener("wheel",this._onMouseWheel,{passive:!1}),this.domElement.ownerDocument.addEventListener("keydown",this._interceptControlDown,{passive:!0,capture:!0}),this.domElement.style.touchAction="none"}disconnect(){this.state=bt.NONE,this.domElement.removeEventListener("pointerdown",this._onPointerDown),this.domElement.ownerDocument.removeEventListener("pointermove",this._onPointerMove),this.domElement.ownerDocument.removeEventListener("pointerup",this._onPointerUp),this.domElement.removeEventListener("pointercancel",this._onPointerUp),this.domElement.removeEventListener("wheel",this._onMouseWheel),this.domElement.removeEventListener("contextmenu",this._onContextMenu),this.stopListenToKeyEvents(),this.domElement.ownerDocument.removeEventListener("keydown",this._interceptControlDown,{capture:!0}),this.domElement.ownerDocument.removeEventListener("keyup",this._interceptControlUp,{capture:!0}),this._controlActive=!1,this._pointers.length=0,this._pointerPositions={},this.domElement.style.touchAction="",this.domElement.style.cursor="auto"}dispose(){this.disconnect()}getPolarAngle(){return this._spherical.phi}getAzimuthalAngle(){return this._spherical.theta}getDistance(){return this.object.position.distanceTo(this.target)}listenToKeyEvents(e){e.addEventListener("keydown",this._onKeyDown),this._domElementKeyEvents=e}stopListenToKeyEvents(){if(this._domElementKeyEvents!==null)this._domElementKeyEvents.removeEventListener("keydown",this._onKeyDown),this._domElementKeyEvents=null}saveState(){this.target0.copy(this.target),this.position0.copy(this.object.position),this.zoom0=this.object.zoom}reset(){this.target.copy(this.target0),this.object.position.copy(this.position0),this.object.zoom=this.zoom0,this.object.updateProjectionMatrix(),this.dispatchEvent(ep),this.update(),this.state=bt.NONE}pan(e,t){this._pan(e,t),this.update()}dollyIn(e){this._dollyIn(e),this.update()}dollyOut(e){this._dollyOut(e),this.update()}rotateLeft(e){this._rotateLeft(e),this.update()}rotateUp(e){this._rotateUp(e),this.update()}update(e=null){let t=this.object.position;if(Qt.copy(t).sub(this.target),Qt.applyQuaternion(this._quat),this._spherical.setFromVector3(Qt),this.autoRotate&&this.state===bt.NONE)this._rotateLeft(this._getAutoRotationAngle(e));if(this.enableDamping)this._spherical.theta+=this._sphericalDelta.theta*this.dampingFactor,this._spherical.phi+=this._sphericalDelta.phi*this.dampingFactor;else this._spherical.theta+=this._sphericalDelta.theta,this._spherical.phi+=this._sphericalDelta.phi;let n=this.minAzimuthAngle,i=this.maxAzimuthAngle;if(isFinite(n)&&isFinite(i)){if(n<-Math.PI)n+=Sn;else if(n>Math.PI)n-=Sn;if(i<-Math.PI)i+=Sn;else if(i>Math.PI)i-=Sn;if(n<=i)this._spherical.theta=Math.max(n,Math.min(i,this._spherical.theta));else this._spherical.theta=this._spherical.theta>(n+i)/2?Math.max(n,this._spherical.theta):Math.min(i,this._spherical.theta)}if(this._spherical.phi=Math.max(this.minPolarAngle,Math.min(this.maxPolarAngle,this._spherical.phi)),this._spherical.makeSafe(),this.enableDamping===!0)this.target.addScaledVector(this._panOffset,this.dampingFactor);else this.target.add(this._panOffset);this.target.sub(this.cursor),this.target.clampLength(this.minTargetRadius,this.maxTargetRadius),this.target.add(this.cursor);let s=!1;if(this.zoomToCursor&&this._performCursorZoom||this.object.isOrthographicCamera)this._spherical.radius=this._clampDistance(this._spherical.radius);else{let r=this._spherical.radius;this._spherical.radius=this._clampDistance(this._spherical.radius*this._scale),s=r!=this._spherical.radius}if(Qt.setFromSpherical(this._spherical),Qt.applyQuaternion(this._quatInverse),t.copy(this.target).add(Qt),this.object.lookAt(this.target),this.enableDamping===!0)this._sphericalDelta.theta*=1-this.dampingFactor,this._sphericalDelta.phi*=1-this.dampingFactor,this._panOffset.multiplyScalar(1-this.dampingFactor);else this._sphericalDelta.set(0,0,0),this._panOffset.set(0,0,0);if(this.zoomToCursor&&this._performCursorZoom){let r=null;if(this.object.isPerspectiveCamera){let o=Qt.length();r=this._clampDistance(o*this._scale);let a=o-r;this.object.position.addScaledVector(this._dollyDirection,a),this.object.updateMatrixWorld(),s=!!a}else if(this.object.isOrthographicCamera){let o=new A(this._mouse.x,this._mouse.y,0);o.unproject(this.object);let a=this.object.zoom;this.object.zoom=Math.max(this.minZoom,Math.min(this.maxZoom,this.object.zoom/this._scale)),this.object.updateProjectionMatrix(),s=a!==this.object.zoom;let l=new A(this._mouse.x,this._mouse.y,0);l.unproject(this.object),this.object.position.sub(l).add(o),this.object.updateMatrixWorld(),r=Qt.length()}else console.warn("WARNING: OrbitControls.js encountered an unknown camera type - zoom to cursor disabled."),this.zoomToCursor=!1;if(r!==null)if(this.screenSpacePanning)this.target.set(0,0,-1).transformDirection(this.object.matrix).multiplyScalar(r).add(this.object.position);else if(za.origin.copy(this.object.position),za.direction.set(0,0,-1).transformDirection(this.object.matrix),Math.abs(this.object.up.dot(za.direction))<MM)this.object.lookAt(this.target);else tp.setFromNormalAndCoplanarPoint(this.object.up,this.target),za.intersectPlane(tp,this.target)}else if(this.object.isOrthographicCamera){let r=this.object.zoom;if(this.object.zoom=Math.max(this.minZoom,Math.min(this.maxZoom,this.object.zoom/this._scale)),r!==this.object.zoom)this.object.updateProjectionMatrix(),s=!0}if(this._scale=1,this._performCursorZoom=!1,s||this._lastPosition.distanceToSquared(this.object.position)>uu||8*(1-this._lastQuaternion.dot(this.object.quaternion))>uu||this._lastTargetPosition.distanceToSquared(this.target)>uu)return this.dispatchEvent(ep),this._lastPosition.copy(this.object.position),this._lastQuaternion.copy(this.object.quaternion),this._lastTargetPosition.copy(this.target),!0;return!1}_getAutoRotationAngle(e){if(e!==null)return Sn/60*this.autoRotateSpeed*e;else return Sn/60/60*this.autoRotateSpeed}_getZoomScale(e){let t=Math.abs(e*0.01);return Math.pow(0.95,this.zoomSpeed*t)}_rotateLeft(e){this._sphericalDelta.theta-=e}_rotateUp(e){this._sphericalDelta.phi-=e}_panLeft(e,t){Qt.setFromMatrixColumn(t,0),Qt.multiplyScalar(-e),this._panOffset.add(Qt)}_panUp(e,t){if(this.screenSpacePanning===!0)Qt.setFromMatrixColumn(t,1);else Qt.setFromMatrixColumn(t,0),Qt.crossVectors(this.object.up,Qt);Qt.multiplyScalar(e),this._panOffset.add(Qt)}_pan(e,t){let n=this.domElement;if(this.object.isPerspectiveCamera){let i=this.object.position;Qt.copy(i).sub(this.target);let s=Qt.length();s*=Math.tan(this.object.fov/2*Math.PI/180),this._panLeft(2*e*s/n.clientHeight,this.object.matrix),this._panUp(2*t*s/n.clientHeight,this.object.matrix)}else if(this.object.isOrthographicCamera)this._panLeft(e*(this.object.right-this.object.left)/this.object.zoom/n.clientWidth,this.object.matrix),this._panUp(t*(this.object.top-this.object.bottom)/this.object.zoom/n.clientHeight,this.object.matrix);else console.warn("WARNING: OrbitControls.js encountered an unknown camera type - pan disabled."),this.enablePan=!1}_dollyOut(e){if(this.object.isPerspectiveCamera||this.object.isOrthographicCamera)this._scale/=e;else console.warn("WARNING: OrbitControls.js encountered an unknown camera type - dolly/zoom disabled."),this.enableZoom=!1}_dollyIn(e){if(this.object.isPerspectiveCamera||this.object.isOrthographicCamera)this._scale*=e;else console.warn("WARNING: OrbitControls.js encountered an unknown camera type - dolly/zoom disabled."),this.enableZoom=!1}_updateZoomParameters(e,t){if(!this.zoomToCursor)return;this._performCursorZoom=!0;let n=this.domElement.getBoundingClientRect(),i=e-n.left,s=t-n.top,{width:r,height:o}=n;this._mouse.x=i/r*2-1,this._mouse.y=-(s/o)*2+1,this._dollyDirection.set(this._mouse.x,this._mouse.y,1).unproject(this.object).sub(this.object.position).normalize()}_clampDistance(e){return Math.max(this.minDistance,Math.min(this.maxDistance,e))}_handleMouseDownRotate(e){this._rotateStart.set(e.clientX,e.clientY)}_handleMouseDownDolly(e){this._updateZoomParameters(e.clientX,e.clientY),this._dollyStart.set(e.clientX,e.clientY)}_handleMouseDownPan(e){this._panStart.set(e.clientX,e.clientY)}_handleMouseMoveRotate(e){this._rotateEnd.set(e.clientX,e.clientY),this._rotateDelta.subVectors(this._rotateEnd,this._rotateStart).multiplyScalar(this.rotateSpeed);let t=this.domElement;this._rotateLeft(Sn*this._rotateDelta.x/t.clientHeight),this._rotateUp(Sn*this._rotateDelta.y/t.clientHeight),this._rotateStart.copy(this._rotateEnd),this.update()}_handleMouseMoveDolly(e){if(this._dollyEnd.set(e.clientX,e.clientY),this._dollyDelta.subVectors(this._dollyEnd,this._dollyStart),this._dollyDelta.y>0)this._dollyOut(this._getZoomScale(this._dollyDelta.y));else if(this._dollyDelta.y<0)this._dollyIn(this._getZoomScale(this._dollyDelta.y));if(this._dollyStart.copy(this._dollyEnd),this.zoomToCursor)this._performCursorZoom=!0,this._dollyDirection.set(this._mouse.x,this._mouse.y,1).unproject(this.object).sub(this.object.position).normalize();this.update()}_handleMouseMovePan(e){this._panEnd.set(e.clientX,e.clientY),this._panDelta.subVectors(this._panEnd,this._panStart).multiplyScalar(this.panSpeed),this._pan(this._panDelta.x,this._panDelta.y),this._panStart.copy(this._panEnd),this.update()}_handleMouseWheel(e){if(this._updateZoomParameters(e.clientX,e.clientY),e.deltaY<0)this._dollyIn(this._getZoomScale(e.deltaY));else if(e.deltaY>0)this._dollyOut(this._getZoomScale(e.deltaY));this.update()}_handleKeyDown(e){let t=!1;switch(e.code){case this.keys.UP:if(e.ctrlKey||e.metaKey||e.shiftKey){if(this.enableRotate)this._rotateUp(Sn*this.keyRotateSpeed/this.domElement.clientHeight)}else if(this.enablePan)this._pan(0,this.keyPanSpeed);t=!0;break;case this.keys.BOTTOM:if(e.ctrlKey||e.metaKey||e.shiftKey){if(this.enableRotate)this._rotateUp(-Sn*this.keyRotateSpeed/this.domElement.clientHeight)}else if(this.enablePan)this._pan(0,-this.keyPanSpeed);t=!0;break;case this.keys.LEFT:if(e.ctrlKey||e.metaKey||e.shiftKey){if(this.enableRotate)this._rotateLeft(Sn*this.keyRotateSpeed/this.domElement.clientHeight)}else if(this.enablePan)this._pan(this.keyPanSpeed,0);t=!0;break;case this.keys.RIGHT:if(e.ctrlKey||e.metaKey||e.shiftKey){if(this.enableRotate)this._rotateLeft(-Sn*this.keyRotateSpeed/this.domElement.clientHeight)}else if(this.enablePan)this._pan(-this.keyPanSpeed,0);t=!0;break}if(t)e.preventDefault(),this.update()}_handleTouchStartRotate(e){if(this._pointers.length===1)this._rotateStart.set(e.pageX,e.pageY);else{let t=this._getSecondPointerPosition(e),n=0.5*(e.pageX+t.x),i=0.5*(e.pageY+t.y);this._rotateStart.set(n,i)}}_handleTouchStartPan(e){if(this._pointers.length===1)this._panStart.set(e.pageX,e.pageY);else{let t=this._getSecondPointerPosition(e),n=0.5*(e.pageX+t.x),i=0.5*(e.pageY+t.y);this._panStart.set(n,i)}}_handleTouchStartDolly(e){let t=this._getSecondPointerPosition(e),n=e.pageX-t.x,i=e.pageY-t.y,s=Math.sqrt(n*n+i*i);this._dollyStart.set(0,s)}_handleTouchStartDollyPan(e){if(this.enableZoom)this._handleTouchStartDolly(e);if(this.enablePan)this._handleTouchStartPan(e)}_handleTouchStartDollyRotate(e){if(this.enableZoom)this._handleTouchStartDolly(e);if(this.enableRotate)this._handleTouchStartRotate(e)}_handleTouchMoveRotate(e){if(this._pointers.length==1)this._rotateEnd.set(e.pageX,e.pageY);else{let n=this._getSecondPointerPosition(e),i=0.5*(e.pageX+n.x),s=0.5*(e.pageY+n.y);this._rotateEnd.set(i,s)}this._rotateDelta.subVectors(this._rotateEnd,this._rotateStart).multiplyScalar(this.rotateSpeed);let t=this.domElement;this._rotateLeft(Sn*this._rotateDelta.x/t.clientHeight),this._rotateUp(Sn*this._rotateDelta.y/t.clientHeight),this._rotateStart.copy(this._rotateEnd)}_handleTouchMovePan(e){if(this._pointers.length===1)this._panEnd.set(e.pageX,e.pageY);else{let t=this._getSecondPointerPosition(e),n=0.5*(e.pageX+t.x),i=0.5*(e.pageY+t.y);this._panEnd.set(n,i)}this._panDelta.subVectors(this._panEnd,this._panStart).multiplyScalar(this.panSpeed),this._pan(this._panDelta.x,this._panDelta.y),this._panStart.copy(this._panEnd)}_handleTouchMoveDolly(e){let t=this._getSecondPointerPosition(e),n=e.pageX-t.x,i=e.pageY-t.y,s=Math.sqrt(n*n+i*i);this._dollyEnd.set(0,s),this._dollyDelta.set(0,Math.pow(this._dollyEnd.y/this._dollyStart.y,this.zoomSpeed)),this._dollyOut(this._dollyDelta.y),this._dollyStart.copy(this._dollyEnd);let r=(e.pageX+t.x)*0.5,o=(e.pageY+t.y)*0.5;this._updateZoomParameters(r,o)}_handleTouchMoveDollyPan(e){if(this.enableZoom)this._handleTouchMoveDolly(e);if(this.enablePan)this._handleTouchMovePan(e)}_handleTouchMoveDollyRotate(e){if(this.enableZoom)this._handleTouchMoveDolly(e);if(this.enableRotate)this._handleTouchMoveRotate(e)}_addPointer(e){this._pointers.push(e.pointerId)}_removePointer(e){delete this._pointerPositions[e.pointerId];for(let t=0;t<this._pointers.length;t++)if(this._pointers[t]==e.pointerId){this._pointers.splice(t,1);return}}_isTrackingPointer(e){for(let t=0;t<this._pointers.length;t++)if(this._pointers[t]==e.pointerId)return!0;return!1}_trackPointer(e){let t=this._pointerPositions[e.pointerId];if(t===void 0)t=new Fe,this._pointerPositions[e.pointerId]=t;t.set(e.pageX,e.pageY)}_getSecondPointerPosition(e){let t=e.pointerId===this._pointers[0]?this._pointers[1]:this._pointers[0];return this._pointerPositions[t]}_customWheelEvent(e){let t=e.deltaMode,n={clientX:e.clientX,clientY:e.clientY,deltaY:e.deltaY};switch(t){case 1:n.deltaY*=16;break;case 2:n.deltaY*=100;break}if(e.ctrlKey&&!this._controlActive)n.deltaY*=10;return n}}function SM(e){if(this.enabled===!1)return;if(this._pointers.length===0)this.domElement.setPointerCapture(e.pointerId),this.domElement.ownerDocument.addEventListener("pointermove",this._onPointerMove),this.domElement.ownerDocument.addEventListener("pointerup",this._onPointerUp);if(this._isTrackingPointer(e))return;if(this._addPointer(e),e.pointerType==="touch")this._onTouchStart(e);else this._onMouseDown(e);if(this._cursorStyle==="grab")this.domElement.style.cursor="grabbing"}function EM(e){if(this.enabled===!1)return;if(e.pointerType==="touch")this._onTouchMove(e);else this._onMouseMove(e)}function bM(e){switch(this._removePointer(e),this._pointers.length){case 0:if(this.domElement.releasePointerCapture(e.pointerId),this.domElement.ownerDocument.removeEventListener("pointermove",this._onPointerMove),this.domElement.ownerDocument.removeEventListener("pointerup",this._onPointerUp),this.dispatchEvent(np),this.state=bt.NONE,this._cursorStyle==="grab")this.domElement.style.cursor="grab";break;case 1:let t=this._pointers[0],n=this._pointerPositions[t];this._onTouchStart({pointerId:t,pageX:n.x,pageY:n.y});break}}function TM(e){let t;switch(e.button){case 0:t=this.mouseButtons.LEFT;break;case 1:t=this.mouseButtons.MIDDLE;break;case 2:t=this.mouseButtons.RIGHT;break;default:t=-1}switch(t){case qi.DOLLY:if(this.enableZoom===!1)return;this._handleMouseDownDolly(e),this.state=bt.DOLLY;break;case qi.ROTATE:if(e.ctrlKey||e.metaKey||e.shiftKey){if(this.enablePan===!1)return;this._handleMouseDownPan(e),this.state=bt.PAN}else{if(this.enableRotate===!1)return;this._handleMouseDownRotate(e),this.state=bt.ROTATE}break;case qi.PAN:if(e.ctrlKey||e.metaKey||e.shiftKey){if(this.enableRotate===!1)return;this._handleMouseDownRotate(e),this.state=bt.ROTATE}else{if(this.enablePan===!1)return;this._handleMouseDownPan(e),this.state=bt.PAN}break;default:this.state=bt.NONE}if(this.state!==bt.NONE)this.dispatchEvent(hu)}function wM(e){switch(this.state){case bt.ROTATE:if(this.enableRotate===!1)return;this._handleMouseMoveRotate(e);break;case bt.DOLLY:if(this.enableZoom===!1)return;this._handleMouseMoveDolly(e);break;case bt.PAN:if(this.enablePan===!1)return;this._handleMouseMovePan(e);break}}function AM(e){if(this.enabled===!1||this.enableZoom===!1||this.state!==bt.NONE)return;e.preventDefault(),this.dispatchEvent(hu),this._handleMouseWheel(this._customWheelEvent(e)),this.dispatchEvent(np)}function RM(e){if(this.enabled===!1)return;this._handleKeyDown(e)}function CM(e){switch(this._trackPointer(e),this._pointers.length){case 1:switch(this.touches.ONE){case Yi.ROTATE:if(this.enableRotate===!1){this.state=bt.NONE;break}this._handleTouchStartRotate(e),this.state=bt.TOUCH_ROTATE;break;case Yi.PAN:if(this.enablePan===!1){this.state=bt.NONE;break}this._handleTouchStartPan(e),this.state=bt.TOUCH_PAN;break;default:this.state=bt.NONE}break;case 2:switch(this.touches.TWO){case Yi.DOLLY_PAN:if(this.enableZoom===!1&&this.enablePan===!1)return;this._handleTouchStartDollyPan(e),this.state=bt.TOUCH_DOLLY_PAN;break;case Yi.DOLLY_ROTATE:if(this.enableZoom===!1&&this.enableRotate===!1)return;this._handleTouchStartDollyRotate(e),this.state=bt.TOUCH_DOLLY_ROTATE;break;default:this.state=bt.NONE}break;default:this.state=bt.NONE}if(this.state!==bt.NONE)this.dispatchEvent(hu)}function PM(e){switch(this._trackPointer(e),this.state){case bt.TOUCH_ROTATE:if(this.enableRotate===!1)return;this._handleTouchMoveRotate(e),this.update();break;case bt.TOUCH_PAN:if(this.enablePan===!1)return;this._handleTouchMovePan(e),this.update();break;case bt.TOUCH_DOLLY_PAN:if(this.enableZoom===!1&&this.enablePan===!1)return;this._handleTouchMoveDollyPan(e),this.update();break;case bt.TOUCH_DOLLY_ROTATE:if(this.enableZoom===!1&&this.enableRotate===!1)return;this._handleTouchMoveDollyRotate(e),this.update();break;default:this.state=bt.NONE}}function IM(e){if(this.enabled===!1)return;e.preventDefault()}function LM(e){if(e.key==="Control")this._controlActive=!0,this.domElement.ownerDocument.addEventListener("keyup",this._interceptControlUp,{passive:!0,capture:!0})}function NM(e){if(e.key==="Control")this._controlActive=!1,this.domElement.ownerDocument.removeEventListener("keyup",this._interceptControlUp,{passive:!0,capture:!0})}function fu(e,t){if(t===Lc)return console.warn("THREE.BufferGeometryUtils.toTrianglesDrawMode(): Geometry already defined as triangles."),e;if(t===gr||t===$r){let n=e.getIndex();if(n===null){let r=[],o=e.getAttribute("position");if(o!==void 0){for(let a=0;a<o.count;a++)r.push(a);e.setIndex(r),n=e.getIndex()}else return console.error("THREE.BufferGeometryUtils.toTrianglesDrawMode(): Undefined position attribute. Processing not possible."),e}let i=n.count-2,s=[];if(t===gr)for(let r=1;r<=i;r++)s.push(n.getX(0)),s.push(n.getX(r)),s.push(n.getX(r+1));else for(let r=0;r<i;r++)if(r%2===0)s.push(n.getX(r)),s.push(n.getX(r+1)),s.push(n.getX(r+2));else s.push(n.getX(r+2)),s.push(n.getX(r+1)),s.push(n.getX(r));if(s.length/3!==i)console.error("THREE.BufferGeometryUtils.toTrianglesDrawMode(): Unable to generate correct amount of triangles.");return e.setIndex(s),e.clearGroups(),e}else return console.error("THREE.BufferGeometryUtils.toTrianglesDrawMode(): Unknown draw mode:",t),e}function ip(e){let t=new Map,n=new Map,i=e.clone();return sp(e,i,function(s,r){t.set(r,s),n.set(s,r)}),i.traverse(function(s){if(!s.isSkinnedMesh)return;let r=s,o=t.get(s),a=o.skeleton.bones;r.skeleton=o.skeleton.clone(),r.bindMatrix.copy(o.bindMatrix),r.skeleton.bones=a.map(function(l){return n.get(l)}),r.bind(r.skeleton,r.bindMatrix)}),i}function sp(e,t,n){n(e,t);for(let i=0;i<e.children.length;i++)sp(e.children[i],t.children[i],n)}class vu extends Ni{constructor(e){super(e);this.dracoLoader=null,this.ktx2Loader=null,this.meshoptDecoder=null,this.pluginCallbacks=[],this.register(function(t){return new dp(t)}),this.register(function(t){return new fp(t)}),this.register(function(t){return new pp(t)}),this.register(function(t){return new Ep(t)}),this.register(function(t){return new bp(t)}),this.register(function(t){return new Tp(t)}),this.register(function(t){return new gp(t)}),this.register(function(t){return new _p(t)}),this.register(function(t){return new xp(t)}),this.register(function(t){return new yp(t)}),this.register(function(t){return new hp(t)}),this.register(function(t){return new vp(t)}),this.register(function(t){return new mp(t)}),this.register(function(t){return new Sp(t)}),this.register(function(t){return new Mp(t)}),this.register(function(t){return new cp(t)}),this.register(function(t){return new _u(t,at.EXT_MESHOPT_COMPRESSION)}),this.register(function(t){return new _u(t,at.KHR_MESHOPT_COMPRESSION)}),this.register(function(t){return new wp(t)})}load(e,t,n,i){let s=this,r;if(this.resourcePath!=="")r=this.resourcePath;else if(this.path!==""){let l=ls.extractUrlBase(e);r=ls.resolveURL(l,this.path)}else r=ls.extractUrlBase(e);this.manager.itemStart(e);let o=function(l){if(i)i(l);else console.error(l);s.manager.itemError(e),s.manager.itemEnd(e)},a=new ro(this.manager);a.setPriority(this.priority),a.setCache(this.cache),a.setPath(this.path),a.setResponseType("arraybuffer"),a.setRequestHeader(this.requestHeader),a.setWithCredentials(this.withCredentials),a.load(e,function(l){try{s.parse(l,r,function(c){t(c),s.manager.itemEnd(e)},o)}catch(c){o(c)}},n,o)}setDRACOLoader(e){return this.dracoLoader=e,this}setKTX2Loader(e){return this.ktx2Loader=e,this}setMeshoptDecoder(e){return this.meshoptDecoder=e,this}register(e){if(this.pluginCallbacks.indexOf(e)===-1)this.pluginCallbacks.push(e);return this}unregister(e){if(this.pluginCallbacks.indexOf(e)!==-1)this.pluginCallbacks.splice(this.pluginCallbacks.indexOf(e),1);return this}parse(e,t,n,i){let s,r={},o={},a=new TextDecoder;if(typeof e==="string")s=JSON.parse(e);else if(e instanceof ArrayBuffer)if(a.decode(new Uint8Array(e,0,4))===Ap){try{r[at.KHR_BINARY_GLTF]=new Rp(e)}catch(u){if(i)i(u);return}s=JSON.parse(r[at.KHR_BINARY_GLTF].content)}else s=JSON.parse(a.decode(e));else s=e;if(s.asset===void 0||s.asset.version[0]<2){if(i)i(Error("THREE.GLTFLoader: Unsupported asset. glTF versions >=2.0 are supported."));return}let l=new Np(s,{path:t||this.resourcePath||"",crossOrigin:this.crossOrigin,priority:this.priority,cache:this.cache,withCredentials:this.withCredentials,requestHeader:this.requestHeader,manager:this.manager,ktx2Loader:this.ktx2Loader,meshoptDecoder:this.meshoptDecoder});l.fileLoader.setRequestHeader(this.requestHeader);for(let c=0;c<this.pluginCallbacks.length;c++){let u=this.pluginCallbacks[c](l);if(!u.name)console.error("THREE.GLTFLoader: Invalid plugin found: missing name");o[u.name]=u,r[u.name]=!0}if(s.extensionsUsed)for(let c=0;c<s.extensionsUsed.length;++c){let u=s.extensionsUsed[c],h=s.extensionsRequired||[];switch(u){case at.KHR_MATERIALS_UNLIT:r[u]=new up;break;case at.KHR_DRACO_MESH_COMPRESSION:r[u]=new Cp(s,this.dracoLoader);break;case at.KHR_TEXTURE_TRANSFORM:r[u]=new Pp;break;case at.KHR_MESH_QUANTIZATION:r[u]=new Ip;break;default:if(h.indexOf(u)>=0&&o[u]===void 0)console.warn('THREE.GLTFLoader: Unknown extension "'+u+'".')}}l.setExtensions(r),l.setPlugins(o),l.parse(n,i)}parseAsync(e,t){let n=this;return new Promise(function(i,s){n.parse(e,t,i,s)})}}function UM(){let e={};return{get:function(t){return e[t]},add:function(t,n){e[t]=n},remove:function(t){delete e[t]},removeAll:function(){e={}}}}function Wt(e,t,n){let i=e.json.materials[t];if(i.extensions&&i.extensions[n])return i.extensions[n];return null}var at={KHR_BINARY_GLTF:"KHR_binary_glTF",KHR_DRACO_MESH_COMPRESSION:"KHR_draco_mesh_compression",KHR_LIGHTS_PUNCTUAL:"KHR_lights_punctual",KHR_MATERIALS_CLEARCOAT:"KHR_materials_clearcoat",KHR_MATERIALS_DIFFUSE_ROUGHNESS:"KHR_materials_diffuse_roughness",KHR_MATERIALS_DISPERSION:"KHR_materials_dispersion",KHR_MATERIALS_IOR:"KHR_materials_ior",KHR_MATERIALS_SHEEN:"KHR_materials_sheen",KHR_MATERIALS_SPECULAR:"KHR_materials_specular",KHR_MATERIALS_TRANSMISSION:"KHR_materials_transmission",KHR_MATERIALS_IRIDESCENCE:"KHR_materials_iridescence",KHR_MATERIALS_ANISOTROPY:"KHR_materials_anisotropy",KHR_MATERIALS_UNLIT:"KHR_materials_unlit",KHR_MATERIALS_VOLUME:"KHR_materials_volume",KHR_TEXTURE_BASISU:"KHR_texture_basisu",KHR_TEXTURE_TRANSFORM:"KHR_texture_transform",KHR_MESH_QUANTIZATION:"KHR_mesh_quantization",KHR_MATERIALS_EMISSIVE_STRENGTH:"KHR_materials_emissive_strength",EXT_MATERIALS_BUMP:"EXT_materials_bump",EXT_TEXTURE_WEBP:"EXT_texture_webp",EXT_TEXTURE_AVIF:"EXT_texture_avif",EXT_MESHOPT_COMPRESSION:"EXT_meshopt_compression",KHR_MESHOPT_COMPRESSION:"KHR_meshopt_compression",EXT_MESH_GPU_INSTANCING:"EXT_mesh_gpu_instancing"};class cp{constructor(e){this.parser=e,this.name=at.KHR_LIGHTS_PUNCTUAL,this.cache={refs:{},uses:{}}}_markDefs(){let e=this.parser,t=this.parser.json.nodes||[];for(let n=0,i=t.length;n<i;n++){let s=t[n];if(s.extensions&&s.extensions[this.name]&&s.extensions[this.name].light!==void 0)e._addNodeRef(this.cache,s.extensions[this.name].light)}}_loadLight(e){let t=this.parser,n="light:"+e,i=t.cache.get(n);if(i)return i;let s=t.json,a=((s.extensions&&s.extensions[this.name]||{}).lights||[])[e],l,c=new Te(16777215);if(a.color!==void 0)c.setRGB(a.color[0],a.color[1],a.color[2],Pn);let u=a.range!==void 0?a.range:0;switch(a.type){case"directional":l=new vr(c),l.target.position.set(0,0,-1),l.add(l.target);break;case"point":l=new Ca(c),l.distance=u;break;case"spot":l=new Ra(c),l.distance=u,a.spot=a.spot||{},a.spot.innerConeAngle=a.spot.innerConeAngle!==void 0?a.spot.innerConeAngle:0,a.spot.outerConeAngle=a.spot.outerConeAngle!==void 0?a.spot.outerConeAngle:Math.PI/4,l.angle=a.spot.outerConeAngle,l.penumbra=1-a.spot.innerConeAngle/a.spot.outerConeAngle,l.target.position.set(0,0,-1),l.add(l.target);break;default:throw Error("THREE.GLTFLoader: Unexpected light type: "+a.type)}if(l.position.set(0,0,0),hi(l,a),a.intensity!==void 0)l.intensity=a.intensity;return l.name=t.createUniqueName(a.name||"light_"+e),i=Promise.resolve(l),t.cache.add(n,i),i}getDependency(e,t){if(e!=="light")return;return this._loadLight(t)}createNodeAttachment(e){let t=this,n=this.parser,s=n.json.nodes[e],o=(s.extensions&&s.extensions[this.name]||{}).light;if(o===void 0)return null;return this._loadLight(o).then(function(a){return n._getNodeRef(t.cache,o,a)})}}class up{constructor(){this.name=at.KHR_MATERIALS_UNLIT}getMaterialType(){return $t}extendParams(e,t,n){let i=[];e.color=new Te(1,1,1),e.opacity=1;let s=t.pbrMetallicRoughness;if(s){if(Array.isArray(s.baseColorFactor)){let r=s.baseColorFactor;e.color.setRGB(r[0],r[1],r[2],Pn),e.opacity=r[3]}if(s.baseColorTexture!==void 0)i.push(n.assignTexture(e,"map",s.baseColorTexture,Cn))}return Promise.all(i)}}class hp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_EMISSIVE_STRENGTH}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();if(n.emissiveStrength!==void 0)t.emissiveIntensity=n.emissiveStrength;return Promise.resolve()}}class dp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_CLEARCOAT}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?Mn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(n.clearcoatFactor!==void 0)t.clearcoat=n.clearcoatFactor;if(n.clearcoatTexture!==void 0)i.push(this.parser.assignTexture(t,"clearcoatMap",n.clearcoatTexture));if(n.clearcoatRoughnessFactor!==void 0)t.clearcoatRoughness=n.clearcoatRoughnessFactor;if(n.clearcoatRoughnessTexture!==void 0)i.push(this.parser.assignTexture(t,"clearcoatRoughnessMap",n.clearcoatRoughnessTexture));if(n.clearcoatNormalTexture!==void 0){if(i.push(this.parser.assignTexture(t,"clearcoatNormalMap",n.clearcoatNormalTexture)),n.clearcoatNormalTexture.scale!==void 0){let s=n.clearcoatNormalTexture.scale;t.clearcoatNormalScale=new Fe(s,s)}}return Promise.all(i)}}class fp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_DIFFUSE_ROUGHNESS}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?Mn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(t.diffuseRoughness=n.diffuseRoughnessFactor!==void 0?n.diffuseRoughnessFactor:0,n.diffuseRoughnessTexture!==void 0)i.push(this.parser.assignTexture(t,"diffuseRoughnessMap",n.diffuseRoughnessTexture));return Promise.all(i)}}class pp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_DISPERSION}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?Mn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();return t.dispersion=n.dispersion!==void 0?n.dispersion:0,Promise.resolve()}}class mp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_IRIDESCENCE}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?Mn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(n.iridescenceFactor!==void 0)t.iridescence=n.iridescenceFactor;if(n.iridescenceTexture!==void 0)i.push(this.parser.assignTexture(t,"iridescenceMap",n.iridescenceTexture));if(n.iridescenceIor!==void 0)t.iridescenceIOR=n.iridescenceIor;if(n.iridescenceThicknessMinimum!==void 0)t.iridescenceThicknessMinimum=n.iridescenceThicknessMinimum;if(n.iridescenceThicknessMaximum!==void 0)t.iridescenceThicknessMaximum=n.iridescenceThicknessMaximum;if(n.iridescenceThicknessTexture!==void 0)i.push(this.parser.assignTexture(t,"iridescenceThicknessMap",n.iridescenceThicknessTexture));return Promise.all(i)}}class gp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_SHEEN}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?Mn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(t.sheenColor=new Te(0,0,0),t.sheenRoughness=0,t.sheen=1,n.sheenColorFactor!==void 0){let s=n.sheenColorFactor;t.sheenColor.setRGB(s[0],s[1],s[2],Pn)}if(n.sheenRoughnessFactor!==void 0)t.sheenRoughness=n.sheenRoughnessFactor;if(n.sheenColorTexture!==void 0)i.push(this.parser.assignTexture(t,"sheenColorMap",n.sheenColorTexture,Cn));if(n.sheenRoughnessTexture!==void 0)i.push(this.parser.assignTexture(t,"sheenRoughnessMap",n.sheenRoughnessTexture));return Promise.all(i)}}class _p{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_TRANSMISSION}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?Mn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(n.transmissionFactor!==void 0)t.transmission=n.transmissionFactor;if(n.transmissionTexture!==void 0)i.push(this.parser.assignTexture(t,"transmissionMap",n.transmissionTexture));return Promise.all(i)}}class xp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_VOLUME}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?Mn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(t.thickness=n.thicknessFactor!==void 0?n.thicknessFactor:0,n.thicknessTexture!==void 0)i.push(this.parser.assignTexture(t,"thicknessMap",n.thicknessTexture));t.attenuationDistance=n.attenuationDistance||1/0;let s=n.attenuationColor||[1,1,1];return t.attenuationColor=new Te().setRGB(s[0],s[1],s[2],Pn),Promise.all(i)}}class yp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_IOR}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?Mn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();if(t.ior=n.ior!==void 0?n.ior:1.5,t.ior===0)t.ior=1000;return Promise.resolve()}}class vp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_SPECULAR}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?Mn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(t.specularIntensity=n.specularFactor!==void 0?n.specularFactor:1,n.specularTexture!==void 0)i.push(this.parser.assignTexture(t,"specularIntensityMap",n.specularTexture));let s=n.specularColorFactor||[1,1,1];if(t.specularColor=new Te().setRGB(s[0],s[1],s[2],Pn),n.specularColorTexture!==void 0)i.push(this.parser.assignTexture(t,"specularColorMap",n.specularColorTexture,Cn));return Promise.all(i)}}class Mp{constructor(e){this.parser=e,this.name=at.EXT_MATERIALS_BUMP}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?Mn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(t.bumpScale=n.bumpFactor!==void 0?n.bumpFactor:1,n.bumpTexture!==void 0)i.push(this.parser.assignTexture(t,"bumpMap",n.bumpTexture));return Promise.all(i)}}class Sp{constructor(e){this.parser=e,this.name=at.KHR_MATERIALS_ANISOTROPY}getMaterialType(e){return Wt(this.parser,e,this.name)!==null?Mn:null}extendMaterialParams(e,t){let n=Wt(this.parser,e,this.name);if(n===null)return Promise.resolve();let i=[];if(n.anisotropyStrength!==void 0)t.anisotropy=n.anisotropyStrength;if(n.anisotropyRotation!==void 0)t.anisotropyRotation=n.anisotropyRotation;if(n.anisotropyTexture!==void 0)i.push(this.parser.assignTexture(t,"anisotropyMap",n.anisotropyTexture));return Promise.all(i)}}class Ep{constructor(e){this.parser=e,this.name=at.KHR_TEXTURE_BASISU}loadTexture(e){let t=this.parser,n=t.json,i=n.textures[e];if(!i.extensions||!i.extensions[this.name])return null;let s=i.extensions[this.name],r=t.options.ktx2Loader;if(!r)if(n.extensionsRequired&&n.extensionsRequired.indexOf(this.name)>=0)throw Error("THREE.GLTFLoader: setKTX2Loader must be called before loading KTX2 textures");else return null;return t.loadTextureImage(e,s.source,r)}}class bp{constructor(e){this.parser=e,this.name=at.EXT_TEXTURE_WEBP}loadTexture(e){let t=this.name,n=this.parser,i=n.json,s=i.textures[e];if(!s.extensions||!s.extensions[t])return null;let r=s.extensions[t],o=i.images[r.source],a=n.textureLoader;if(o.uri){let l=n.options.manager.getHandler(o.uri);if(l!==null)a=l}return n.loadTextureImage(e,r.source,a)}}class Tp{constructor(e){this.parser=e,this.name=at.EXT_TEXTURE_AVIF}loadTexture(e){let t=this.name,n=this.parser,i=n.json,s=i.textures[e];if(!s.extensions||!s.extensions[t])return null;let r=s.extensions[t],o=i.images[r.source],a=n.textureLoader;if(o.uri){let l=n.options.manager.getHandler(o.uri);if(l!==null)a=l}return n.loadTextureImage(e,r.source,a)}}class _u{constructor(e,t){this.name=t,this.parser=e}loadBufferView(e){let t=this.parser.json,n=t.bufferViews[e];if(n.extensions&&n.extensions[this.name]){let i=n.extensions[this.name],s=this.parser.getDependency("buffer",i.buffer),r=this.parser.options.meshoptDecoder;if(!r||!r.supported)if(t.extensionsRequired&&t.extensionsRequired.indexOf(this.name)>=0)throw Error("THREE.GLTFLoader: setMeshoptDecoder must be called before loading compressed files");else return null;return s.then(function(o){let a=i.byteOffset||0,l=i.byteLength||0,{count:c,byteStride:u}=i,h=new Uint8Array(o,a,l);if(r.decodeGltfBufferAsync)return r.decodeGltfBufferAsync(c,u,h,i.mode,i.filter).then(function(d){return d.buffer});else return r.ready.then(function(){let d=new ArrayBuffer(c*u);return r.decodeGltfBuffer(new Uint8Array(d),c,u,h,i.mode,i.filter),d})})}else return null}}class wp{constructor(e){this.name=at.EXT_MESH_GPU_INSTANCING,this.parser=e}createNodeMesh(e){let t=this.parser.json,n=t.nodes[e];if(!n.extensions||!n.extensions[this.name]||n.mesh===void 0)return null;let i=t.meshes[n.mesh];for(let l of i.primitives)if(l.mode!==kn.TRIANGLES&&l.mode!==kn.TRIANGLE_STRIP&&l.mode!==kn.TRIANGLE_FAN&&l.mode!==void 0)return null;let r=n.extensions[this.name].attributes,o=[],a={};for(let l in r)o.push(this.parser.getDependency("accessor",r[l]).then((c)=>(a[l]=c,a[l])));if(o.length<1)return null;return o.push(this.parser.createNodeMesh(e)),Promise.all(o).then((l)=>{let c=l.pop(),u=c.isGroup?c.children:[c],h=l[0].count,d=[];for(let f of u){let p=new Ce,g=new A,m=new _e,_=new A(1,1,1),E=new pa(f.geometry,f.material,h);for(let M=0;M<h;M++){if(a.TRANSLATION)g.fromBufferAttribute(a.TRANSLATION,M);if(a.ROTATION)m.fromBufferAttribute(a.ROTATION,M);if(a.SCALE)_.fromBufferAttribute(a.SCALE,M);E.setMatrixAt(M,p.compose(g,m,_))}let b=null;for(let M in a)if(M==="_COLOR_0"){let T=a[M];E.instanceColor=new Xi(T.array,T.itemSize,T.normalized)}else if(M!=="TRANSLATION"&&M!=="ROTATION"&&M!=="SCALE"){if(b===null){let S=E.geometry;b=new $e,b.name=S.name;for(let x in S.attributes)b.setAttribute(x,S.attributes[x]);for(let x in S.morphAttributes)b.morphAttributes[x]=S.morphAttributes[x];if(S.index!==null)b.setIndex(S.index);b.morphTargetsRelative=S.morphTargetsRelative;for(let x of S.groups)b.addGroup(x.start,x.count,x.materialIndex);if(S.boundingBox!==null)b.boundingBox=S.boundingBox.clone();if(S.boundingSphere!==null)b.boundingSphere=S.boundingSphere.clone();b.drawRange.start=S.drawRange.start,b.drawRange.count=S.drawRange.count,b.userData=Object.assign({},S.userData),E.geometry=b}let T=a[M];b.setAttribute(M,new Xi(T.array,T.itemSize,T.normalized))}ot.prototype.copy.call(E,f),this.parser.assignFinalMaterial(E),d.push(E)}if(c.isGroup)return c.clear(),c.add(...d),c;return d[0]})}}var Ap="glTF",go=12,rp={JSON:1313821514,BIN:5130562};class Rp{constructor(e){this.name=at.KHR_BINARY_GLTF,this.content=null,this.body=null;let t=new DataView(e,0,go),n=new TextDecoder;if(this.header={magic:n.decode(new Uint8Array(e.slice(0,4))),version:t.getUint32(4,!0),length:t.getUint32(8,!0)},this.header.magic!==Ap)throw Error("THREE.GLTFLoader: Unsupported glTF-Binary header.");else if(this.header.version<2)throw Error("THREE.GLTFLoader: Legacy binary file detected.");let i=this.header.length-go,s=new DataView(e,go),r=0;while(r<i){let o=s.getUint32(r,!0);r+=4;let a=s.getUint32(r,!0);if(r+=4,a===rp.JSON){let l=new Uint8Array(e,go+r,o);this.content=n.decode(l)}else if(a===rp.BIN){let l=go+r;this.body=e.slice(l,l+o)}r+=o}if(this.content===null)throw Error("THREE.GLTFLoader: JSON content not found.")}}class Cp{constructor(e,t){if(!t)throw Error("THREE.GLTFLoader: No DRACOLoader instance provided.");this.name=at.KHR_DRACO_MESH_COMPRESSION,this.json=e,this.dracoLoader=t,this.dracoLoader.preload()}decodePrimitive(e,t){let n=this.json,i=this.dracoLoader,s=e.extensions[this.name].bufferView,r=e.extensions[this.name].attributes,o={},a={},l={};for(let c in r){let u=xu[c]||c.toLowerCase();o[u]=r[c]}for(let c in e.attributes){let u=xu[c]||c.toLowerCase();if(r[c]!==void 0){let h=n.accessors[e.attributes[c]],d=Sr[h.componentType];l[u]=d.name,a[u]=h.normalized===!0}}return t.getDependency("bufferView",s).then(function(c){return new Promise(function(u,h){i.decodeDracoFile(c,function(d){for(let f in d.attributes){let p=d.attributes[f],g=a[f];if(g!==void 0)p.normalized=g}u(d)},o,l,Pn,h)})})}}class Pp{constructor(){this.name=at.KHR_TEXTURE_TRANSFORM}extendTexture(e,t){if((t.texCoord===void 0||t.texCoord===e.channel)&&t.offset===void 0&&t.rotation===void 0&&t.scale===void 0)return e;if(e=e.clone(),t.texCoord!==void 0)e.channel=t.texCoord;if(t.offset!==void 0)e.offset.fromArray(t.offset);if(t.rotation!==void 0)e.rotation=t.rotation;if(t.scale!==void 0)e.repeat.fromArray(t.scale);if(t.rotation!==void 0){let n=Math.cos(e.rotation),i=Math.sin(e.rotation);e.matrix.set(e.repeat.x*n,e.repeat.y*i,e.offset.x,-e.repeat.x*i,e.repeat.y*n,e.offset.y,0,0,1),e.matrixAutoUpdate=!1}return e.needsUpdate=!0,e}}class Ip{constructor(){this.name=at.KHR_MESH_QUANTIZATION}}class Mu extends Li{constructor(e,t,n,i){super(e,t,n,i)}copySampleValue_(e){let t=this.resultBuffer,n=this.sampleValues,i=this.valueSize,s=e*i*3+i;for(let r=0;r!==i;r++)t[r]=n[s+r];return t}interpolate_(e,t,n,i){let s=this.resultBuffer,r=this.sampleValues,o=this.valueSize,a=o*2,l=o*3,c=i-t,u=(n-t)/c,h=u*u,d=h*u,f=e*l,p=f-l,g=-2*d+3*h,m=d-h,_=1-g,E=m-h+u;for(let b=0;b!==o;b++){let M=r[p+b+o],T=r[p+b+a]*c,S=r[f+b+o],x=r[f+b]*c;s[b]=_*M+E*T+g*S+m*x}return s}}var DM=new _e;class Lp extends Mu{interpolate_(e,t,n,i){let s=super.interpolate_(e,t,n,i);return DM.fromArray(s).normalize().toArray(s),s}}var kn={FLOAT:5126,FLOAT_MAT3:35675,FLOAT_MAT4:35676,FLOAT_VEC2:35664,FLOAT_VEC3:35665,FLOAT_VEC4:35666,LINEAR:9729,REPEAT:10497,SAMPLER_2D:35678,POINTS:0,LINES:1,LINE_LOOP:2,LINE_STRIP:3,TRIANGLES:4,TRIANGLE_STRIP:5,TRIANGLE_FAN:6,UNSIGNED_BYTE:5121,UNSIGNED_SHORT:5123},Sr={5120:Int8Array,5121:Uint8Array,5122:Int16Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array},op={9728:An,9729:rn,9984:fr,9985:Ki,9986:wi,9987:Rn},ap={33071:ji,33648:dr,10497:$i},pu={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16},xu={POSITION:"position",NORMAL:"normal",TANGENT:"tangent",TEXCOORD_0:"uv",TEXCOORD_1:"uv1",TEXCOORD_2:"uv2",TEXCOORD_3:"uv3",COLOR_0:"color",WEIGHTS_0:"skinWeight",JOINTS_0:"skinIndex"},cs={scale:"scale",translation:"position",rotation:"quaternion",weights:"morphTargetInfluences"},OM={CUBICSPLINE:void 0,LINEAR:mr,STEP:Zr},mu={OPAQUE:"OPAQUE",MASK:"MASK",BLEND:"BLEND"};function FM(e){if(e.DefaultMaterial===void 0)e.DefaultMaterial=new Nn({color:16777215,emissive:0,metalness:1,roughness:1,transparent:!1,depthTest:!0,side:Zi});return e.DefaultMaterial}function Is(e,t,n){for(let i in n.extensions)if(e[i]===void 0)t.userData.gltfExtensions=t.userData.gltfExtensions||{},t.userData.gltfExtensions[i]=n.extensions[i]}function hi(e,t){if(t.extras!==void 0)if(typeof t.extras==="object")Object.assign(e.userData,t.extras);else console.warn("THREE.GLTFLoader: Ignoring primitive type .extras, "+t.extras)}function BM(e,t,n){let i=!1,s=!1,r=!1;for(let c=0,u=t.length;c<u;c++){let h=t[c];if(h.POSITION!==void 0)i=!0;if(h.NORMAL!==void 0)s=!0;if(h.COLOR_0!==void 0)r=!0;if(i&&s&&r)break}if(!i&&!s&&!r)return Promise.resolve(e);let o=[],a=[],l=[];for(let c=0,u=t.length;c<u;c++){let h=t[c];if(i){let d=h.POSITION!==void 0?n.getDependency("accessor",h.POSITION):e.attributes.position;o.push(d)}if(s){let d=h.NORMAL!==void 0?n.getDependency("accessor",h.NORMAL):e.attributes.normal;a.push(d)}if(r){let d=h.COLOR_0!==void 0?n.getDependency("accessor",h.COLOR_0):e.attributes.color;l.push(d)}}return Promise.all([Promise.all(o),Promise.all(a),Promise.all(l)]).then(function(c){let u=c[0],h=c[1],d=c[2];if(i)e.morphAttributes.position=u;if(s)e.morphAttributes.normal=h;if(r)e.morphAttributes.color=d;return e.morphTargetsRelative=!0,e})}function HM(e,t){if(e.updateMorphTargets(),t.weights!==void 0)for(let n=0,i=t.weights.length;n<i;n++)e.morphTargetInfluences[n]=t.weights[n];if(t.extras&&Array.isArray(t.extras.targetNames)){let n=t.extras.targetNames;if(e.morphTargetInfluences.length===n.length){e.morphTargetDictionary={};for(let i=0,s=n.length;i<s;i++)e.morphTargetDictionary[n[i]]=i}else console.warn("THREE.GLTFLoader: Invalid extras.targetNames length. Ignoring names.")}}function kM(e){let t,n=e.extensions&&e.extensions[at.KHR_DRACO_MESH_COMPRESSION];if(n)t="draco:"+n.bufferView+":"+n.indices+":"+gu(n.attributes);else t=e.indices+":"+gu(e.attributes)+":"+e.mode;if(e.targets!==void 0)for(let i=0,s=e.targets.length;i<s;i++)t+=":"+gu(e.targets[i]);return t}function gu(e){let t="",n=Object.keys(e).sort();for(let i=0,s=n.length;i<s;i++)t+=n[i]+":"+e[n[i]]+";";return t}function yu(e){switch(e){case Int8Array:return 0.007874015748031496;case Uint8Array:return 0.00392156862745098;case Int16Array:return 0.00003051850947599719;case Uint16Array:return 0.000015259021896696422;default:throw Error("THREE.GLTFLoader: Unsupported normalized accessor component type.")}}function zM(e){if(e.search(/\.jpe?g($|\?)/i)>0||e.search(/^data\:image\/jpeg/)===0)return"image/jpeg";if(e.search(/\.webp($|\?)/i)>0||e.search(/^data\:image\/webp/)===0)return"image/webp";if(e.search(/\.ktx2($|\?)/i)>0||e.search(/^data\:image\/ktx2/)===0)return"image/ktx2";return"image/png"}var VM=new Ce;class Np{constructor(e={},t={}){this.json=e,this.extensions={},this.plugins={},this.options=t,this.cache=new UM,this.associations=new Map,this.primitiveCache={},this.nodeCache={},this.meshCache={refs:{},uses:{}},this.cameraCache={refs:{},uses:{}},this.lightCache={refs:{},uses:{}},this.sourceCache={},this.textureCache={},this.nodeNamesUsed={};let n=!1,i=-1,s=!1,r=-1;if(typeof navigator<"u"&&typeof navigator.userAgent<"u"){let o=navigator.userAgent;n=/^((?!chrome|android).)*safari/i.test(o)===!0;let a=o.match(/Version\/(\d+)/);i=n&&a?parseInt(a[1],10):-1,s=o.indexOf("Firefox")>-1,r=s?o.match(/Firefox\/([0-9]+)\./)[1]:-1}if(typeof createImageBitmap>"u"||n&&i<17||s&&r<98)this.textureLoader=new Ta(this.options.manager),this.textureLoader.setPriority(this.options.priority),this.textureLoader.setCache(this.options.cache);else this.textureLoader=new Ia(this.options.manager),this.textureLoader.setPriority(this.options.priority),this.textureLoader.setCache(this.options.cache);if(this.textureLoader.setCrossOrigin(this.options.crossOrigin),this.textureLoader.setWithCredentials(this.options.withCredentials),this.textureLoader.setRequestHeader(this.options.requestHeader),this.fileLoader=new ro(this.options.manager),this.fileLoader.setPriority(this.options.priority),this.fileLoader.setCache(this.options.cache),this.fileLoader.setResponseType("arraybuffer"),this.options.withCredentials||this.options.crossOrigin==="use-credentials")this.fileLoader.setWithCredentials(!0)}setExtensions(e){this.extensions=e}setPlugins(e){this.plugins=e}parse(e,t){let n=this,i=this.json,s=this.extensions;this.cache.removeAll(),this.nodeCache={},this._invokeAll(function(r){return r._markDefs&&r._markDefs()}),Promise.all(this._invokeAll(function(r){return r.beforeRoot&&r.beforeRoot()})).then(function(){return Promise.all([n.getDependencies("scene"),n.getDependencies("animation"),n.getDependencies("camera")])}).then(function(r){let o={scene:r[0][i.scene||0],scenes:r[0],animations:r[1],cameras:r[2],asset:i.asset,parser:n,userData:{}};return Is(s,o,i),hi(o,i),Promise.all(n._invokeAll(function(a){return a.afterRoot&&a.afterRoot(o)})).then(function(){for(let a of o.scenes)a.updateMatrixWorld();e(o)})}).catch(t)}_markDefs(){let e=this.json.nodes||[],t=this.json.skins||[],n=this.json.meshes||[];for(let i=0,s=t.length;i<s;i++){let r=t[i].joints;for(let o=0,a=r.length;o<a;o++)e[r[o]].isBone=!0}for(let i=0,s=e.length;i<s;i++){let r=e[i];if(r.mesh!==void 0){if(this._addNodeRef(this.meshCache,r.mesh),r.skin!==void 0)n[r.mesh].isSkinnedMesh=!0}if(r.camera!==void 0)this._addNodeRef(this.cameraCache,r.camera)}}_addNodeRef(e,t){if(t===void 0)return;if(e.refs[t]===void 0)e.refs[t]=e.uses[t]=0;e.refs[t]++}_getNodeRef(e,t,n){if(e.refs[t]<=1)return n;let i=n.clone(),s=(r,o)=>{let a=this.associations.get(r);if(a!=null)this.associations.set(o,a);for(let[l,c]of r.children.entries())s(c,o.children[l])};return s(n,i),i.name+="_instance_"+e.uses[t]++,i}_invokeOne(e){let t=Object.values(this.plugins);t.push(this);for(let n=0;n<t.length;n++){let i=e(t[n]);if(i)return i}return null}_invokeAll(e){let t=Object.values(this.plugins);t.unshift(this);let n=[];for(let i=0;i<t.length;i++){let s=e(t[i]);if(s)n.push(s)}return n}getDependency(e,t){let n=e+":"+t,i=this.cache.get(n);if(!i){switch(e){case"scene":i=this.loadScene(t);break;case"node":i=this._invokeOne(function(s){return s.loadNode&&s.loadNode(t)});break;case"mesh":i=this._invokeOne(function(s){return s.loadMesh&&s.loadMesh(t)});break;case"accessor":i=this.loadAccessor(t);break;case"bufferView":i=this._invokeOne(function(s){return s.loadBufferView&&s.loadBufferView(t)});break;case"buffer":i=this.loadBuffer(t);break;case"material":i=this._invokeOne(function(s){return s.loadMaterial&&s.loadMaterial(t)});break;case"texture":i=this._invokeOne(function(s){return s.loadTexture&&s.loadTexture(t)});break;case"skin":i=this.loadSkin(t);break;case"animation":i=this._invokeOne(function(s){return s.loadAnimation&&s.loadAnimation(t)});break;case"camera":i=this.loadCamera(t);break;default:if(i=this._invokeOne(function(s){return s!=this&&s.getDependency&&s.getDependency(e,t)}),!i)throw Error("Unknown type: "+e);break}this.cache.add(n,i)}return i}getDependencies(e){let t=this.cache.get(e);if(!t){let n=this,i=this.json[e+(e==="mesh"?"es":"s")]||[];t=Promise.all(i.map(function(s,r){return n.getDependency(e,r)})),this.cache.add(e,t)}return t}loadBuffer(e){let t=this.json.buffers[e],n=this.fileLoader;if(t.type&&t.type!=="arraybuffer")throw Error("THREE.GLTFLoader: "+t.type+" buffer type is not supported.");if(t.uri===void 0&&e===0)return Promise.resolve(this.extensions[at.KHR_BINARY_GLTF].body);let i=this.options;return new Promise(function(s,r){n.load(ls.resolveURL(t.uri,i.path),s,void 0,function(){r(Error('THREE.GLTFLoader: Failed to load buffer "'+t.uri+'".'))})})}loadBufferView(e){let t=this.json.bufferViews[e];return this.getDependency("buffer",t.buffer).then(function(n){let i=t.byteLength||0,s=t.byteOffset||0;return n.slice(s,s+i)})}loadAccessor(e){let t=this,n=this.json,i=this.json.accessors[e];if(i.bufferView===void 0&&i.sparse===void 0){let r=pu[i.type],o=Sr[i.componentType],a=i.normalized===!0,l=new o(i.count*r);return Promise.resolve(new Be(l,r,a))}let s=[];if(i.bufferView!==void 0)s.push(this.getDependency("bufferView",i.bufferView));else s.push(null);if(i.sparse!==void 0)s.push(this.getDependency("bufferView",i.sparse.indices.bufferView)),s.push(this.getDependency("bufferView",i.sparse.values.bufferView));return Promise.all(s).then(function(r){let o=r[0],a=pu[i.type],l=Sr[i.componentType],c=l.BYTES_PER_ELEMENT,u=c*a,h=i.byteOffset||0,d=i.bufferView!==void 0?n.bufferViews[i.bufferView].byteStride:void 0,f=i.normalized===!0,p,g;if(d&&d!==u){let m=Math.floor(h/d),_="InterleavedBuffer:"+i.bufferView+":"+i.componentType+":"+m+":"+i.count,E=t.cache.get(_);if(!E)p=new l(o,m*d,i.count*d/c),E=new ts(p,d/c),t.cache.add(_,E);g=new Ci(E,a,h%d/c,f)}else{if(o===null)p=new l(i.count*a);else p=new l(o,h,i.count*a);g=new Be(p,a,f)}if(i.sparse!==void 0){let m=pu.SCALAR,_=Sr[i.sparse.indices.componentType],E=i.sparse.indices.byteOffset||0,b=i.sparse.values.byteOffset||0,M=new _(r[1],E,i.sparse.count*m),T=new l(r[2],b,i.sparse.count*a);if(o!==null)g=new Be(g.array.slice(),g.itemSize,g.normalized);g.normalized=!1;for(let S=0,x=M.length;S<x;S++){let y=M[S];if(g.setX(y,T[S*a]),a>=2)g.setY(y,T[S*a+1]);if(a>=3)g.setZ(y,T[S*a+2]);if(a>=4)g.setW(y,T[S*a+3]);if(a>=5)throw Error("THREE.GLTFLoader: Unsupported itemSize in sparse BufferAttribute.")}g.normalized=f}return g})}loadTexture(e){let t=this.json,n=this.options,s=t.textures[e].source,r=t.images[s],o=this.textureLoader;if(r.uri){let a=n.manager.getHandler(r.uri);if(a!==null)o=a}return this.loadTextureImage(e,s,o)}loadTextureImage(e,t,n){let i=this,s=this.json,r=s.textures[e],o=s.images[t],a=(o.uri||o.bufferView)+":"+r.sampler;if(this.textureCache[a])return this.textureCache[a];let l=this.loadImageSource(t,n).then(function(c){if(c.flipY=!1,c.name=r.name||o.name||"",c.name===""&&typeof o.uri==="string"&&o.uri.startsWith("data:image/")===!1)c.name=o.uri;let h=(s.samplers||{})[r.sampler]||{};return c.magFilter=op[h.magFilter]||rn,c.minFilter=op[h.minFilter]||Rn,c.wrapS=ap[h.wrapS]||$i,c.wrapT=ap[h.wrapT]||$i,c.generateMipmaps=!c.isCompressedTexture&&c.minFilter!==An&&c.minFilter!==rn,i.associations.set(c,{textures:e}),c}).catch(function(){return null});return this.textureCache[a]=l,l}loadImageSource(e,t){let n=this,i=this.json,s=this.options;if(this.sourceCache[e]!==void 0)return this.sourceCache[e].then((h)=>h.clone());let r=i.images[e],o=self.URL||self.webkitURL,a=r.uri||"",l=!1,c;if(t.isKTX2Loader===!0&&r.bufferView!==void 0)c=n.getDependency("bufferView",r.bufferView).then(function(h){return new Promise(function(d,f){t.parse(h,d,f)})});else{if(r.bufferView!==void 0)a=n.getDependency("bufferView",r.bufferView).then(function(h){l=!0;let d=new Blob([h],{type:r.mimeType});return a=o.createObjectURL(d),a});else if(r.uri===void 0)throw Error("THREE.GLTFLoader: Image "+e+" is missing URI and bufferView");c=Promise.resolve(a).then(function(h){return new Promise(function(d,f){let p=d;if(t.isImageBitmapLoader===!0)p=function(g){let m=new Xt(g);m.needsUpdate=!0,d(m)};t.load(ls.resolveURL(h,s.path),p,void 0,f)})})}let u=c.then(function(h){if(l===!0)o.revokeObjectURL(a);return hi(h,r),h.userData.mimeType=r.mimeType||zM(r.uri),h}).catch(function(h){throw console.error("THREE.GLTFLoader: Couldn't load texture",a),h});return this.sourceCache[e]=u,u}assignTexture(e,t,n,i){let s=this;return this.getDependency("texture",n.index).then(function(r){if(!r)return null;if(n.texCoord!==void 0&&n.texCoord>0)r=r.clone(),r.channel=n.texCoord;if(s.extensions[at.KHR_TEXTURE_TRANSFORM]){let o=n.extensions!==void 0?n.extensions[at.KHR_TEXTURE_TRANSFORM]:void 0;if(o){let a=s.associations.get(r);r=s.extensions[at.KHR_TEXTURE_TRANSFORM].extendTexture(r,o),s.associations.set(r,a)}}if(i!==void 0)r.colorSpace=i;return e[t]=r,r})}assignFinalMaterial(e){let{geometry:t,material:n}=e,i=t.attributes.tangent===void 0,s=t.attributes.color!==void 0,r=t.attributes.normal===void 0;if(e.isPoints){let o="PointsMaterial:"+n.uuid,a=this.cache.get(o);if(!a)a=new no,_n.prototype.copy.call(a,n),a.color.copy(n.color),a.map=n.map,a.sizeAttenuation=!1,this.cache.add(o,a);n=a}else if(e.isLine){let o="LineBasicMaterial:"+n.uuid,a=this.cache.get(o);if(!a)a=new fn,_n.prototype.copy.call(a,n),a.color.copy(n.color),a.map=n.map,this.cache.add(o,a);n=a}if(i||s||r){let o="ClonedMaterial:"+n.uuid+":";if(i)o+="derivative-tangents:";if(s)o+="vertex-colors:";if(r)o+="flat-shading:";let a=this.cache.get(o);if(!a){if(a=n.clone(),s)a.vertexColors=!0;if(r)a.flatShading=!0;if(i){if(a.normalScale)a.normalScale.y*=-1;if(a.clearcoatNormalScale)a.clearcoatNormalScale.y*=-1}this.cache.add(o,a),this.associations.set(a,this.associations.get(n))}n=a}e.material=n}getMaterialType(){return Nn}loadMaterial(e){let t=this,n=this.json,i=this.extensions,s=n.materials[e],r,o={},a=s.extensions||{},l=[];if(a[at.KHR_MATERIALS_UNLIT]){let u=i[at.KHR_MATERIALS_UNLIT];r=u.getMaterialType(),l.push(u.extendParams(o,s,t))}else{let u=s.pbrMetallicRoughness||{};if(o.color=new Te(1,1,1),o.opacity=1,Array.isArray(u.baseColorFactor)){let h=u.baseColorFactor;o.color.setRGB(h[0],h[1],h[2],Pn),o.opacity=h[3]}if(u.baseColorTexture!==void 0)l.push(t.assignTexture(o,"map",u.baseColorTexture,Cn));if(o.metalness=u.metallicFactor!==void 0?u.metallicFactor:1,o.roughness=u.roughnessFactor!==void 0?u.roughnessFactor:1,u.metallicRoughnessTexture!==void 0)l.push(t.assignTexture(o,"metalnessMap",u.metallicRoughnessTexture)),l.push(t.assignTexture(o,"roughnessMap",u.metallicRoughnessTexture));r=this._invokeOne(function(h){return h.getMaterialType&&h.getMaterialType(e)}),l.push(Promise.all(this._invokeAll(function(h){return h.extendMaterialParams&&h.extendMaterialParams(e,o)})))}if(s.doubleSided===!0)o.side=jt;let c=s.alphaMode||mu.OPAQUE;if(c===mu.BLEND)o.transparent=!0,o.depthWrite=!1;else if(o.transparent=!1,c===mu.MASK)o.alphaTest=s.alphaCutoff!==void 0?s.alphaCutoff:0.5;if(s.normalTexture!==void 0&&r!==$t){if(l.push(t.assignTexture(o,"normalMap",s.normalTexture)),o.normalScale=new Fe(1,1),s.normalTexture.scale!==void 0){let u=s.normalTexture.scale;o.normalScale.set(u,u)}}if(s.occlusionTexture!==void 0&&r!==$t){if(l.push(t.assignTexture(o,"aoMap",s.occlusionTexture)),s.occlusionTexture.strength!==void 0)o.aoMapIntensity=s.occlusionTexture.strength}if(s.emissiveFactor!==void 0&&r!==$t){let u=s.emissiveFactor;o.emissive=new Te().setRGB(u[0],u[1],u[2],Pn)}if(s.emissiveTexture!==void 0&&r!==$t)l.push(t.assignTexture(o,"emissiveMap",s.emissiveTexture,Cn));return Promise.all(l).then(function(){let u=new r(o);if(s.name)u.name=s.name;if(hi(u,s),t.associations.set(u,{materials:e}),s.extensions)Is(i,u,s);return u})}createUniqueName(e){let t=pt.sanitizeNodeName(e||"");if(t in this.nodeNamesUsed)return t+"_"+ ++this.nodeNamesUsed[t];else return this.nodeNamesUsed[t]=0,t}loadGeometries(e){let t=this,n=this.extensions,i=this.primitiveCache;function s(o){return n[at.KHR_DRACO_MESH_COMPRESSION].decodePrimitive(o,t).then(function(a){return lp(a,o,t)})}let r=[];for(let o=0,a=e.length;o<a;o++){let l=e[o],c=kM(l),u=i[c];if(u)r.push(u.promise);else{let h;if(l.extensions&&l.extensions[at.KHR_DRACO_MESH_COMPRESSION])h=s(l);else h=lp(new $e,l,t);if(l.mode===kn.TRIANGLE_STRIP)h=h.then((d)=>fu(d,$r));else if(l.mode===kn.TRIANGLE_FAN)h=h.then((d)=>fu(d,gr));i[c]={primitive:l,promise:h},r.push(h)}}return Promise.all(r)}loadMesh(e){let t=this,n=this.json,i=this.extensions,s=n.meshes[e],r=s.primitives,o=[];for(let a=0,l=r.length;a<l;a++){let c=r[a].material===void 0?FM(this.cache):this.getDependency("material",r[a].material);o.push(c)}return o.push(t.loadGeometries(r)),Promise.all(o).then(async function(a){let l=a.slice(0,a.length-1),c=a[a.length-1],u=[];for(let d=0,f=c.length;d<f;d++){let p=c[d],g=r[d],m,_=l[d];if(g.mode===kn.TRIANGLES||g.mode===kn.TRIANGLE_STRIP||g.mode===kn.TRIANGLE_FAN||g.mode===void 0){let E=s.isSkinnedMesh===!0,b=p.hasAttribute("skinIndex")&&p.hasAttribute("skinWeight");if(E&&b===!1)console.warn("THREE.GLTFLoader: Missing skinIndex or skinWeight attributes. Skinning disabled.");if(m=E&&b?new _r(p,_):new Rt(p,_),m.isSkinnedMesh===!0)m.normalizeSkinWeights()}else if(g.mode===kn.LINES)m=new Ln(p,_);else if(g.mode===kn.LINE_STRIP)m=new ns(p,_);else if(g.mode===kn.LINE_LOOP)m=new ga(p,_);else if(g.mode===kn.POINTS)m=new _a(p,_);else throw Error("THREE.GLTFLoader: Primitive mode unsupported: "+g.mode);if(Object.keys(m.geometry.morphAttributes).length>0)HM(m,s);if(m.name=t.createUniqueName(s.name||"mesh_"+e),hi(m,s),g.extensions)Is(i,m,g);t.assignFinalMaterial(m),u.push(m)}for(let d=0,f=u.length;d<f;d++)t.associations.set(u[d],{meshes:e,primitives:d});if(u.length===1){if(s.extensions)Is(i,u[0],s);return u[0]}let h=new wt;if(s.extensions)Is(i,h,s);t.associations.set(h,{meshes:e});for(let d=0,f=u.length;d<f;d++)h.add(u[d]);return h})}loadCamera(e){let t,n=this.json.cameras[e],i=n[n.type];if(!i){console.warn("THREE.GLTFLoader: Missing camera parameters.");return}if(n.type==="perspective")t=new sn(Ge.radToDeg(i.yfov),i.aspectRatio||1,i.znear||1,i.zfar||2000000);else if(n.type==="orthographic")t=new yr(-i.xmag,i.xmag,i.ymag,-i.ymag,i.znear,i.zfar);if(n.name)t.name=this.createUniqueName(n.name);return hi(t,n),Promise.resolve(t)}loadSkin(e){let t=this.json.skins[e],n=[];for(let i=0,s=t.joints.length;i<s;i++)n.push(this._loadNodeShallow(t.joints[i]));if(t.inverseBindMatrices!==void 0)n.push(this.getDependency("accessor",t.inverseBindMatrices));else n.push(null);return Promise.all(n).then(function(i){let s=i.pop(),r=i,o=[],a=[];for(let l=0,c=r.length;l<c;l++){let u=r[l];if(u){o.push(u);let h=new Ce;if(s!==null)h.fromArray(s.array,l*16);a.push(h)}else console.warn('THREE.GLTFLoader: Joint "%s" could not be found.',t.joints[l])}return new Jn(o,a)})}loadAnimation(e){let t=this.json,n=this,i=t.animations[e],s=i.name?i.name:"animation_"+e,r=[],o=[],a=[],l=[],c=[];for(let u=0,h=i.channels.length;u<h;u++){let d=i.channels[u],f=i.samplers[d.sampler],p=d.target,g=p.node,m=i.parameters!==void 0?i.parameters[f.input]:f.input,_=i.parameters!==void 0?i.parameters[f.output]:f.output;if(p.node===void 0)continue;r.push(this.getDependency("node",g)),o.push(this.getDependency("accessor",m)),a.push(this.getDependency("accessor",_)),l.push(f),c.push(p)}return Promise.all([Promise.all(r),Promise.all(o),Promise.all(a),Promise.all(l),Promise.all(c)]).then(function(u){let h=u[0],d=u[1],f=u[2],p=u[3],g=u[4],m=[];for(let E=0,b=h.length;E<b;E++){let M=h[E],T=d[E],S=f[E],x=p[E],y=g[E];if(M===void 0)continue;if(M.updateMatrix)M.updateMatrix();let C=n._createAnimationTracks(M,T,S,x,y);if(C)for(let N=0;N<C.length;N++)m.push(C[N])}let _=new ba(s,void 0,m);return hi(_,i),_})}createNodeMesh(e){let t=this.json,n=this,i=t.nodes[e];if(i.mesh===void 0)return null;return n.getDependency("mesh",i.mesh).then(function(s){let r=n._getNodeRef(n.meshCache,i.mesh,s);if(i.weights!==void 0)r.traverse(function(o){if(!o.isMesh)return;for(let a=0,l=i.weights.length;a<l;a++)o.morphTargetInfluences[a]=i.weights[a]});return r})}loadNode(e){let t=this.json,n=this,i=t.nodes[e],s=n._loadNodeShallow(e),r=[],o=i.children||[];for(let l=0,c=o.length;l<c;l++)r.push(n.getDependency("node",o[l]));let a=i.skin===void 0?Promise.resolve(null):n.getDependency("skin",i.skin);return Promise.all([s,Promise.all(r),a]).then(function(l){let c=l[0],u=l[1],h=l[2];if(h!==null)c.traverse(function(d){if(!d.isSkinnedMesh)return;d.bind(h,VM)});for(let d=0,f=u.length;d<f;d++)c.add(u[d]);if(c.userData.pivot!==void 0&&u.length>0){let d=c.userData.pivot,f=u[0];c.pivot=new A().fromArray(d),c.position.x-=d[0],c.position.y-=d[1],c.position.z-=d[2],f.position.set(0,0,0),delete c.userData.pivot}return c})}_loadNodeShallow(e){let t=this.json,n=this.extensions,i=this;if(this.nodeCache[e]!==void 0)return this.nodeCache[e];let s=t.nodes[e],r=s.name?i.createUniqueName(s.name):"",o=[],a=i._invokeOne(function(l){return l.createNodeMesh&&l.createNodeMesh(e)});if(a)o.push(a);if(s.camera!==void 0)o.push(i.getDependency("camera",s.camera).then(function(l){return i._getNodeRef(i.cameraCache,s.camera,l)}));return i._invokeAll(function(l){return l.createNodeAttachment&&l.createNodeAttachment(e)}).forEach(function(l){o.push(l)}),this.nodeCache[e]=Promise.all(o).then(function(l){let c;if(s.isBone===!0)c=new eo;else if(l.length>1)c=new wt;else if(l.length===1)c=l[0];else c=new ot;if(c!==l[0])for(let u=0,h=l.length;u<h;u++)c.add(l[u]);if(s.name)c.userData.name=s.name,c.name=r;if(hi(c,s),s.extensions)Is(n,c,s);if(s.matrix!==void 0){let u=new Ce;u.fromArray(s.matrix),c.applyMatrix4(u)}else{if(s.translation!==void 0)c.position.fromArray(s.translation);if(s.rotation!==void 0)c.quaternion.fromArray(s.rotation);if(s.scale!==void 0)c.scale.fromArray(s.scale)}if(!i.associations.has(c))i.associations.set(c,{});else if(s.mesh!==void 0&&i.meshCache.refs[s.mesh]>1){let u=i.associations.get(c);i.associations.set(c,{...u})}return i.associations.get(c).nodes=e,c}),this.nodeCache[e]}loadScene(e){let t=this.extensions,n=this.json.scenes[e],i=this,s=new wt;if(n.name)s.name=i.createUniqueName(n.name);if(hi(s,n),n.extensions)Is(t,s,n);let r=n.nodes||[],o=[];for(let a=0,l=r.length;a<l;a++)o.push(i.getDependency("node",r[a]));return Promise.all(o).then(function(a){for(let c=0,u=a.length;c<u;c++){let h=a[c];if(h.parent!==null)s.add(ip(h));else s.add(h)}let l=(c)=>{let u=new Map;for(let[h,d]of i.associations)if(h instanceof _n||h instanceof Xt)u.set(h,d);return c.traverse((h)=>{let d=i.associations.get(h);if(d!=null)u.set(h,d)}),u};return i.associations=l(s),s})}_createAnimationTracks(e,t,n,i,s){let r=[],o=e.name?e.name:e.uuid,a=[];function l(d){if(d.morphTargetInfluences)a.push(d.name?d.name:d.uuid)}if(cs[s.path]===cs.weights){if(l(e),e.isGroup)e.children.forEach(l)}else a.push(o);let c;switch(cs[s.path]){case cs.weights:c=rs;break;case cs.rotation:c=os;break;case cs.translation:case cs.scale:c=Cs;break;default:switch(n.itemSize){case 1:c=rs;break;case 2:case 3:default:c=Cs;break}break}let u=i.interpolation!==void 0?OM[i.interpolation]:mr,h=this._getArrayFromAccessor(n);for(let d=0,f=a.length;d<f;d++){let p=new c(a[d]+"."+cs[s.path],t.array,h,u);if(i.interpolation==="CUBICSPLINE")this._createCubicSplineTrackInterpolant(p);r.push(p)}return r}_getArrayFromAccessor(e){let t=e.array;if(e.normalized){let n=yu(t.constructor),i=new Float32Array(t.length);for(let s=0,r=t.length;s<r;s++)i[s]=t[s]*n;t=i}return t}_createCubicSplineTrackInterpolant(e){e.createInterpolant=function(n){return new(this instanceof os?Lp:Mu)(this.times,this.values,this.getValueSize()/3,n)},e.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline=!0}}function GM(e,t,n){let i=t.attributes,s=new vn;if(i.POSITION!==void 0){let a=n.json.accessors[i.POSITION],{min:l,max:c}=a;if(l!==void 0&&c!==void 0){if(s.set(new A(l[0],l[1],l[2]),new A(c[0],c[1],c[2])),a.normalized){let u=yu(Sr[a.componentType]);s.min.multiplyScalar(u),s.max.multiplyScalar(u)}}else{console.warn("THREE.GLTFLoader: Missing min/max properties for accessor POSITION.");return}}else return;let r=t.targets;if(r!==void 0){let a=new A,l=new A;for(let c=0,u=r.length;c<u;c++){let h=r[c];if(h.POSITION!==void 0){let d=n.json.accessors[h.POSITION],{min:f,max:p}=d;if(f!==void 0&&p!==void 0){if(l.setX(Math.max(Math.abs(f[0]),Math.abs(p[0]))),l.setY(Math.max(Math.abs(f[1]),Math.abs(p[1]))),l.setZ(Math.max(Math.abs(f[2]),Math.abs(p[2]))),d.normalized){let g=yu(Sr[d.componentType]);l.multiplyScalar(g)}a.max(l)}else console.warn("THREE.GLTFLoader: Missing min/max properties for accessor POSITION.")}}s.expandByVector(a)}e.boundingBox=s;let o=new In;s.getCenter(o.center),o.radius=s.min.distanceTo(s.max)/2,e.boundingSphere=o}function lp(e,t,n){let i=t.attributes,s=[];function r(o,a){return n.getDependency("accessor",o).then(function(l){e.setAttribute(a,l)})}for(let o in i){let a=xu[o]||o.toLowerCase();if(a in e.attributes)continue;s.push(r(i[o],a))}if(t.indices!==void 0&&!e.index){let o=n.getDependency("accessor",t.indices).then(function(a){e.setIndex(a)});s.push(o)}if(st.workingColorSpace!==Pn&&"COLOR_0"in i)console.warn(`THREE.GLTFLoader: Converting vertex colors from "srgb-linear" to "${st.workingColorSpace}" not supported.`);return hi(e,t),GM(e,t,n),Promise.all(s).then(function(){return t.targets!==void 0?BM(e,t.targets,n):e})}/*!
 * @pixiv/three-vrm v3.6.1
 * VRM file loader for three.js.
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 */var Va=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())}),Mt=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())}),Up=class extends ot{constructor(e){super();this.weight=0,this.isBinary=!1,this.overrideBlink="none",this.overrideLookAt="none",this.overrideMouth="none",this._binds=[],this.name=`VRMExpression_${e}`,this.expressionName=e,this.type="VRMExpression",this.visible=!1}get binds(){return this._binds}get overrideBlinkAmount(){if(this.overrideBlink==="block")return 0<this.outputWeight?1:0;else if(this.overrideBlink==="blend")return this.outputWeight;else return 0}get overrideLookAtAmount(){if(this.overrideLookAt==="block")return 0<this.outputWeight?1:0;else if(this.overrideLookAt==="blend")return this.outputWeight;else return 0}get overrideMouthAmount(){if(this.overrideMouth==="block")return 0<this.outputWeight?1:0;else if(this.overrideMouth==="blend")return this.outputWeight;else return 0}get outputWeight(){if(this.isBinary)return this.weight>0.5?1:0;return this.weight}addBind(e){this._binds.push(e)}deleteBind(e){let t=this._binds.indexOf(e);if(t>=0)this._binds.splice(t,1)}applyWeight(e){var t;let n=this.outputWeight;if(n*=(t=e==null?void 0:e.multiplier)!=null?t:1,this.isBinary&&n<1)n=0;this._binds.forEach((i)=>i.applyWeight(n))}clearAppliedWeight(){this._binds.forEach((e)=>e.clearAppliedWeight())}};function vm(e,t,n){var i,s;let r=e.parser.json,o=(i=r.nodes)==null?void 0:i[t];if(o==null)return console.warn(`extractPrimitivesInternal: Attempt to use nodes[${t}] of glTF but the node doesn't exist`),null;let a=o.mesh;if(a==null)return null;let l=(s=r.meshes)==null?void 0:s[a];if(l==null)return console.warn(`extractPrimitivesInternal: Attempt to use meshes[${a}] of glTF but the mesh doesn't exist`),null;let c=l.primitives.length,u=[];return n.traverse((h)=>{if(u.length<c){if(h.isMesh)u.push(h)}}),u}function Dp(e,t){return Mt(this,null,function*(){let n=yield e.parser.getDependency("node",t);return vm(e,t,n)})}function Op(e){return Mt(this,null,function*(){let t=yield e.parser.getDependencies("node"),n=new Map;return t.forEach((i,s)=>{let r=vm(e,s,i);if(r!=null)n.set(s,r)}),n})}var Bu={Aa:"aa",Ih:"ih",Ou:"ou",Ee:"ee",Oh:"oh",Blink:"blink",Happy:"happy",Angry:"angry",Sad:"sad",Relaxed:"relaxed",LookUp:"lookUp",Surprised:"surprised",LookDown:"lookDown",LookLeft:"lookLeft",LookRight:"lookRight",BlinkLeft:"blinkLeft",BlinkRight:"blinkRight",Neutral:"neutral"};function Mm(e){return Math.max(Math.min(e,1),0)}var Fp=class e{constructor(){this.blinkExpressionNames=["blink","blinkLeft","blinkRight"],this.lookAtExpressionNames=["lookLeft","lookRight","lookUp","lookDown"],this.mouthExpressionNames=["aa","ee","ih","oh","ou"],this._expressions=[],this._expressionMap={}}get expressions(){return this._expressions.concat()}get expressionMap(){return Object.assign({},this._expressionMap)}get presetExpressionMap(){let t={},n=new Set(Object.values(Bu));return Object.entries(this._expressionMap).forEach(([i,s])=>{if(n.has(i))t[i]=s}),t}get customExpressionMap(){let t={},n=new Set(Object.values(Bu));return Object.entries(this._expressionMap).forEach(([i,s])=>{if(!n.has(i))t[i]=s}),t}copy(t){return this._expressions.concat().forEach((i)=>{this.unregisterExpression(i)}),t._expressions.forEach((i)=>{this.registerExpression(i)}),this.blinkExpressionNames=t.blinkExpressionNames.concat(),this.lookAtExpressionNames=t.lookAtExpressionNames.concat(),this.mouthExpressionNames=t.mouthExpressionNames.concat(),this}clone(){return new e().copy(this)}getExpression(t){var n;return(n=this._expressionMap[t])!=null?n:null}registerExpression(t){this._expressions.push(t),this._expressionMap[t.expressionName]=t}unregisterExpression(t){let n=this._expressions.indexOf(t);if(n===-1)console.warn("VRMExpressionManager: The specified expressions is not registered");this._expressions.splice(n,1),delete this._expressionMap[t.expressionName]}getValue(t){var n;let i=this.getExpression(t);return(n=i==null?void 0:i.weight)!=null?n:null}setValue(t,n){let i=this.getExpression(t);if(i)i.weight=Mm(n)}resetValues(){this._expressions.forEach((t)=>{t.weight=0})}getExpressionTrackName(t){let n=this.getExpression(t);return n?`${n.name}.weight`:null}update(){let t=this._calculateWeightMultipliers();this._expressions.forEach((n)=>{n.clearAppliedWeight()}),this._expressions.forEach((n)=>{let i=1,s=n.expressionName;if(this.blinkExpressionNames.indexOf(s)!==-1)i*=t.blink;if(this.lookAtExpressionNames.indexOf(s)!==-1)i*=t.lookAt;if(this.mouthExpressionNames.indexOf(s)!==-1)i*=t.mouth;n.applyWeight({multiplier:i})})}_calculateWeightMultipliers(){let t=1,n=1,i=1;return this._expressions.forEach((s)=>{t-=s.overrideBlinkAmount,n-=s.overrideLookAtAmount,i-=s.overrideMouthAmount}),t=Math.max(0,t),n=Math.max(0,n),i=Math.max(0,i),{blink:t,lookAt:n,mouth:i}}},_o={Color:"color",EmissionColor:"emissionColor",ShadeColor:"shadeColor",MatcapColor:"matcapColor",RimColor:"rimColor",OutlineColor:"outlineColor"},WM={_Color:_o.Color,_EmissionColor:_o.EmissionColor,_ShadeColor:_o.ShadeColor,_RimColor:_o.RimColor,_OutlineColor:_o.OutlineColor},XM=new Te,Sm=class e{constructor({material:t,type:n,targetValue:i,targetAlpha:s}){this.material=t,this.type=n,this.targetValue=i,this.targetAlpha=s!=null?s:1;let r=this._initColorBindState(),o=this._initAlphaBindState();this._state={color:r,alpha:o}}applyWeight(t){let{color:n,alpha:i}=this._state;if(n!=null){let{propertyName:s,deltaValue:r}=n,o=this.material[s];if(o!=null)o.add(XM.copy(r).multiplyScalar(t))}if(i!=null){let{propertyName:s,deltaValue:r}=i;if(this.material[s]!=null)this.material[s]+=r*t}}clearAppliedWeight(){let{color:t,alpha:n}=this._state;if(t!=null){let{propertyName:i,initialValue:s}=t,r=this.material[i];if(r!=null)r.copy(s)}if(n!=null){let{propertyName:i,initialValue:s}=n;if(this.material[i]!=null)this.material[i]=s}}_initColorBindState(){var t,n,i;let{material:s,type:r,targetValue:o}=this,a=this._getPropertyNameMap(),l=(n=(t=a==null?void 0:a[r])==null?void 0:t[0])!=null?n:null;if(l==null)return console.warn(`Tried to add a material color bind to the material ${(i=s.name)!=null?i:"(no name)"}, the type ${r} but the material or the type is not supported.`),null;let u=s[l].clone(),h=new Te(o.r-u.r,o.g-u.g,o.b-u.b);return{propertyName:l,initialValue:u,deltaValue:h}}_initAlphaBindState(){var t,n,i;let{material:s,type:r,targetAlpha:o}=this,a=this._getPropertyNameMap(),l=(n=(t=a==null?void 0:a[r])==null?void 0:t[1])!=null?n:null;if(l==null&&o!==1)return console.warn(`Tried to add a material alpha bind to the material ${(i=s.name)!=null?i:"(no name)"}, the type ${r} but the material or the type does not support alpha.`),null;if(l==null)return null;let c=s[l],u=o-c;return{propertyName:l,initialValue:c,deltaValue:u}}_getPropertyNameMap(){var t,n;return(n=(t=Object.entries(e._propertyNameMapMap).find(([i])=>this.material[i]===!0))==null?void 0:t[1])!=null?n:null}};Sm._propertyNameMapMap={isMeshStandardMaterial:{color:["color","opacity"],emissionColor:["emissive",null]},isMeshBasicMaterial:{color:["color","opacity"]},isMToonMaterial:{color:["color","opacity"],emissionColor:["emissive",null],outlineColor:["outlineColorFactor",null],matcapColor:["matcapFactor",null],rimColor:["parametricRimColorFactor",null],shadeColor:["shadeColorFactor",null]}};var Bp=Sm,ja=class{constructor({primitives:e,index:t,weight:n}){this.primitives=e,this.index=t,this.weight=n}applyWeight(e){this.primitives.forEach((t)=>{var n;if(((n=t.morphTargetInfluences)==null?void 0:n[this.index])!=null)t.morphTargetInfluences[this.index]+=this.weight*e})}clearAppliedWeight(){this.primitives.forEach((e)=>{var t;if(((t=e.morphTargetInfluences)==null?void 0:t[this.index])!=null)e.morphTargetInfluences[this.index]=0})}},Hp=new Fe,Em=class e{constructor({material:t,scale:n,offset:i}){var s,r;this.material=t,this.scale=n,this.offset=i;let o=(s=Object.entries(e._propertyNamesMap).find(([a])=>t[a]===!0))==null?void 0:s[1];if(o==null)console.warn(`Tried to add a texture transform bind to the material ${(r=t.name)!=null?r:"(no name)"} but the material is not supported.`),this._properties=[];else this._properties=[],o.forEach((a)=>{var l;let c=(l=t[a])==null?void 0:l.clone();if(!c)return null;t[a]=c;let u=c.offset.clone(),h=c.repeat.clone(),d=i.clone().sub(u),f=n.clone().sub(h);this._properties.push({name:a,initialOffset:u,deltaOffset:d,initialScale:h,deltaScale:f})})}applyWeight(t){this._properties.forEach((n)=>{let i=this.material[n.name];if(i===void 0)return;i.offset.add(Hp.copy(n.deltaOffset).multiplyScalar(t)),i.repeat.add(Hp.copy(n.deltaScale).multiplyScalar(t))})}clearAppliedWeight(){this._properties.forEach((t)=>{let n=this.material[t.name];if(n===void 0)return;n.offset.copy(t.initialOffset),n.repeat.copy(t.initialScale)})}};Em._propertyNamesMap={isMeshStandardMaterial:["map","emissiveMap","bumpMap","normalMap","displacementMap","roughnessMap","metalnessMap","alphaMap"],isMeshBasicMaterial:["map","specularMap","alphaMap"],isMToonMaterial:["map","normalMap","emissiveMap","shadeMultiplyTexture","rimMultiplyTexture","outlineWidthMultiplyTexture","uvAnimationMaskTexture"]};var kp=Em,qM=new Set(["1.0","1.0-beta"]),bm=class e{get name(){return"VRMExpressionLoaderPlugin"}constructor(t){this.parser=t}afterRoot(t){return Mt(this,null,function*(){t.userData.vrmExpressionManager=yield this._import(t)})}_import(t){return Mt(this,null,function*(){let n=yield this._v1Import(t);if(n)return n;let i=yield this._v0Import(t);if(i)return i;return null})}_v1Import(t){return Mt(this,null,function*(){var n,i;let s=this.parser.json;if(((n=s.extensionsUsed)==null?void 0:n.indexOf("VRMC_vrm"))===-1)return null;let o=(i=s.extensions)==null?void 0:i.VRMC_vrm;if(!o)return null;let a=o.specVersion;if(!qM.has(a))return console.warn(`VRMExpressionLoaderPlugin: Unknown VRMC_vrm specVersion "${a}"`),null;let l=o.expressions;if(!l)return null;let c=new Set(Object.values(Bu)),u=new Map;if(l.preset!=null)Object.entries(l.preset).forEach(([d,f])=>{if(f==null)return;if(!c.has(d)){console.warn(`VRMExpressionLoaderPlugin: Unknown preset name "${d}" detected. Ignoring the expression`);return}u.set(d,f)});if(l.custom!=null)Object.entries(l.custom).forEach(([d,f])=>{if(c.has(d)){console.warn(`VRMExpressionLoaderPlugin: Custom expression cannot have preset name "${d}". Ignoring the expression`);return}u.set(d,f)});let h=new Fp;return yield Promise.all(Array.from(u.entries()).map((d)=>Mt(this,[d],function*([f,p]){var g,m,_,E,b,M,T;let S=new Up(f);if(t.scene.add(S),S.isBinary=(g=p.isBinary)!=null?g:!1,S.overrideBlink=(m=p.overrideBlink)!=null?m:"none",S.overrideLookAt=(_=p.overrideLookAt)!=null?_:"none",S.overrideMouth=(E=p.overrideMouth)!=null?E:"none",(b=p.morphTargetBinds)==null||b.forEach((x)=>Mt(this,null,function*(){var y;if(x.node===void 0||x.index===void 0)return;let C=yield Dp(t,x.node),N=x.index;if(!C.every((P)=>Array.isArray(P.morphTargetInfluences)&&N<P.morphTargetInfluences.length)){console.warn(`VRMExpressionLoaderPlugin: ${p.name} attempts to index morph #${N} but not found.`);return}S.addBind(new ja({primitives:C,index:N,weight:(y=x.weight)!=null?y:1}))})),p.materialColorBinds||p.textureTransformBinds){let x=[];t.scene.traverse((y)=>{let C=y.material;if(C)if(Array.isArray(C))x.push(...C);else x.push(C)}),(M=p.materialColorBinds)==null||M.forEach((y)=>Mt(this,null,function*(){x.filter((N)=>{var P;let O=(P=this.parser.associations.get(N))==null?void 0:P.materials;return y.material===O}).forEach((N)=>{S.addBind(new Bp({material:N,type:y.type,targetValue:new Te().fromArray(y.targetValue),targetAlpha:y.targetValue[3]}))})})),(T=p.textureTransformBinds)==null||T.forEach((y)=>Mt(this,null,function*(){x.filter((N)=>{var P;let O=(P=this.parser.associations.get(N))==null?void 0:P.materials;return y.material===O}).forEach((N)=>{var P,O;S.addBind(new kp({material:N,offset:new Fe().fromArray((P=y.offset)!=null?P:[0,0]),scale:new Fe().fromArray((O=y.scale)!=null?O:[1,1])}))})}))}h.registerExpression(S)}))),h})}_v0Import(t){return Mt(this,null,function*(){var n;let i=this.parser.json,s=(n=i.extensions)==null?void 0:n.VRM;if(!s)return null;let r=s.blendShapeMaster;if(!r)return null;let o=new Fp,a=r.blendShapeGroups;if(!a)return o;let l=new Set;return yield Promise.all(a.map((c)=>Mt(this,null,function*(){var u;let h=c.presetName,d=h!=null&&e.v0v1PresetNameMap[h]||null,f=d!=null?d:c.name;if(f==null){console.warn("VRMExpressionLoaderPlugin: One of custom expressions has no name. Ignoring the expression");return}if(l.has(f)){console.warn(`VRMExpressionLoaderPlugin: An expression preset ${h} has duplicated entries. Ignoring the expression`);return}l.add(f);let p=new Up(f);if(t.scene.add(p),p.isBinary=(u=c.isBinary)!=null?u:!1,c.binds)c.binds.forEach((m)=>Mt(this,null,function*(){var _;if(m.mesh===void 0||m.index===void 0)return;let E=[];if((_=i.nodes)==null||_.forEach((M,T)=>{if(M.mesh===m.mesh)E.push(T)}),E.length===0){console.warn(`VRMExpressionLoaderPlugin: ${c.name} attempts to bind a morph target to the mesh #${m.mesh} but the mesh is not found or not used in the scene. Ignoring the bind.`);return}let b=m.index;yield Promise.all(E.map((M)=>Mt(this,null,function*(){var T;let S=yield Dp(t,M);if(!S.every((x)=>Array.isArray(x.morphTargetInfluences)&&b<x.morphTargetInfluences.length)){console.warn(`VRMExpressionLoaderPlugin: ${c.name} attempts to index ${b}th morph but not found.`);return}p.addBind(new ja({primitives:S,index:b,weight:0.01*((T=m.weight)!=null?T:100)}))})))}));let g=c.materialValues;if(g&&g.length!==0)g.forEach((m)=>{if(m.materialName===void 0||m.propertyName===void 0||m.targetValue===void 0)return;let _=[];t.scene.traverse((b)=>{if(b.material){let M=b.material;if(Array.isArray(M))_.push(...M.filter((T)=>(T.name===m.materialName||T.name===m.materialName+" (Outline)")&&_.indexOf(T)===-1));else if(M.name===m.materialName&&_.indexOf(M)===-1)_.push(M)}});let E=m.propertyName;_.forEach((b)=>{if(E==="_MainTex_ST"){let T=new Fe(m.targetValue[0],m.targetValue[1]),S=new Fe(m.targetValue[2],m.targetValue[3]);S.y=1-S.y-T.y,p.addBind(new kp({material:b,scale:T,offset:S}));return}let M=WM[E];if(M){p.addBind(new Bp({material:b,type:M,targetValue:new Te().fromArray(m.targetValue),targetAlpha:m.targetValue[3]}));return}console.warn(E+" is not supported")})});o.registerExpression(p)}))),o})}};bm.v0v1PresetNameMap={a:"aa",e:"ee",i:"ih",o:"oh",u:"ou",blink:"blink",joy:"happy",angry:"angry",sorrow:"sad",fun:"relaxed",lookup:"lookUp",lookdown:"lookDown",lookleft:"lookLeft",lookright:"lookRight",blink_l:"blinkLeft",blink_r:"blinkRight",neutral:"neutral"};var YM=bm;var Gu=class e{constructor(t,n){this._firstPersonOnlyLayer=e.DEFAULT_FIRSTPERSON_ONLY_LAYER,this._thirdPersonOnlyLayer=e.DEFAULT_THIRDPERSON_ONLY_LAYER,this._initializedLayers=!1,this.humanoid=t,this.meshAnnotations=n}copy(t){if(this.humanoid!==t.humanoid)throw Error("VRMFirstPerson: humanoid must be same in order to copy");return this.meshAnnotations=t.meshAnnotations.map((n)=>({meshes:n.meshes.concat(),type:n.type})),this}clone(){return new e(this.humanoid,this.meshAnnotations).copy(this)}get firstPersonOnlyLayer(){return this._firstPersonOnlyLayer}get thirdPersonOnlyLayer(){return this._thirdPersonOnlyLayer}setup({firstPersonOnlyLayer:t=e.DEFAULT_FIRSTPERSON_ONLY_LAYER,thirdPersonOnlyLayer:n=e.DEFAULT_THIRDPERSON_ONLY_LAYER}={}){if(this._initializedLayers)return;this._firstPersonOnlyLayer=t,this._thirdPersonOnlyLayer=n,this.meshAnnotations.forEach((i)=>{i.meshes.forEach((s)=>{if(i.type==="firstPersonOnly")s.layers.set(this._firstPersonOnlyLayer),s.traverse((r)=>r.layers.set(this._firstPersonOnlyLayer));else if(i.type==="thirdPersonOnly")s.layers.set(this._thirdPersonOnlyLayer),s.traverse((r)=>r.layers.set(this._thirdPersonOnlyLayer));else if(i.type==="auto")this._createHeadlessModel(s)})}),this._initializedLayers=!0}_excludeTriangles(t,n,i,s){let r=0;if(n!=null&&n.length>0)for(let o=0;o<t.length;o+=3){let a=t[o],l=t[o+1],c=t[o+2],u=n[a],h=i[a];if(u[0]>0&&s.includes(h[0]))continue;if(u[1]>0&&s.includes(h[1]))continue;if(u[2]>0&&s.includes(h[2]))continue;if(u[3]>0&&s.includes(h[3]))continue;let d=n[l],f=i[l];if(d[0]>0&&s.includes(f[0]))continue;if(d[1]>0&&s.includes(f[1]))continue;if(d[2]>0&&s.includes(f[2]))continue;if(d[3]>0&&s.includes(f[3]))continue;let p=n[c],g=i[c];if(p[0]>0&&s.includes(g[0]))continue;if(p[1]>0&&s.includes(g[1]))continue;if(p[2]>0&&s.includes(g[2]))continue;if(p[3]>0&&s.includes(g[3]))continue;t[r++]=a,t[r++]=l,t[r++]=c}return r}_createErasedMesh(t,n){let i=new _r(t.geometry.clone(),t.material);i.name=`${t.name}(erase)`,i.frustumCulled=t.frustumCulled,i.layers.set(this._firstPersonOnlyLayer);let s=i.geometry,r=s.getAttribute("skinIndex"),o=r instanceof co?[]:r.array,a=[];for(let g=0;g<o.length;g+=4)a.push([o[g],o[g+1],o[g+2],o[g+3]]);let l=s.getAttribute("skinWeight"),c=l instanceof co?[]:l.array,u=[];for(let g=0;g<c.length;g+=4)u.push([c[g],c[g+1],c[g+2],c[g+3]]);let h=s.getIndex();if(!h)throw Error("The geometry doesn't have an index buffer");let d=Array.from(h.array),f=this._excludeTriangles(d,u,a,n),p=[];for(let g=0;g<f;g++)p[g]=d[g];if(s.setIndex(p),t.onBeforeRender)i.onBeforeRender=t.onBeforeRender;return i.bind(new Jn(t.skeleton.bones,t.skeleton.boneInverses),new Ce),i}_createHeadlessModelForSkinnedMesh(t,n){let i=[];if(n.skeleton.bones.forEach((r,o)=>{if(this._isEraseTarget(r))i.push(o)}),!i.length){n.layers.enable(this._thirdPersonOnlyLayer),n.layers.enable(this._firstPersonOnlyLayer);return}n.layers.set(this._thirdPersonOnlyLayer);let s=this._createErasedMesh(n,i);t.add(s)}_createHeadlessModel(t){if(t.type==="Group")if(t.layers.set(this._thirdPersonOnlyLayer),this._isEraseTarget(t))t.traverse((n)=>n.layers.set(this._thirdPersonOnlyLayer));else{let n=new wt;n.name=`_headless_${t.name}`,n.layers.set(this._firstPersonOnlyLayer),t.parent.add(n),t.children.filter((i)=>i.type==="SkinnedMesh").forEach((i)=>{let s=i;this._createHeadlessModelForSkinnedMesh(n,s)})}else if(t.type==="SkinnedMesh"){let n=t;this._createHeadlessModelForSkinnedMesh(t.parent,n)}else if(this._isEraseTarget(t))t.layers.set(this._thirdPersonOnlyLayer),t.traverse((n)=>n.layers.set(this._thirdPersonOnlyLayer))}_isEraseTarget(t){if(t===this.humanoid.getRawBoneNode("head"))return!0;else if(!t.parent)return!1;else return this._isEraseTarget(t.parent)}};Gu.DEFAULT_FIRSTPERSON_ONLY_LAYER=9;Gu.DEFAULT_THIRDPERSON_ONLY_LAYER=10;var zp=Gu,ZM=new Set(["1.0","1.0-beta"]),$M=class{get name(){return"VRMFirstPersonLoaderPlugin"}constructor(e){this.parser=e}afterRoot(e){return Mt(this,null,function*(){let t=e.userData.vrmHumanoid;if(t===null)return;else if(t===void 0)throw Error("VRMFirstPersonLoaderPlugin: vrmHumanoid is undefined. VRMHumanoidLoaderPlugin have to be used first");e.userData.vrmFirstPerson=yield this._import(e,t)})}_import(e,t){return Mt(this,null,function*(){if(t==null)return null;let n=yield this._v1Import(e,t);if(n)return n;let i=yield this._v0Import(e,t);if(i)return i;return null})}_v1Import(e,t){return Mt(this,null,function*(){var n,i;let s=this.parser.json;if(((n=s.extensionsUsed)==null?void 0:n.indexOf("VRMC_vrm"))===-1)return null;let o=(i=s.extensions)==null?void 0:i.VRMC_vrm;if(!o)return null;let a=o.specVersion;if(!ZM.has(a))return console.warn(`VRMFirstPersonLoaderPlugin: Unknown VRMC_vrm specVersion "${a}"`),null;let l=o.firstPerson,c=[],u=yield Op(e);return Array.from(u.entries()).forEach(([h,d])=>{var f,p;let g=(f=l==null?void 0:l.meshAnnotations)==null?void 0:f.find((m)=>m.node===h);c.push({meshes:d,type:(p=g==null?void 0:g.type)!=null?p:"auto"})}),new zp(t,c)})}_v0Import(e,t){return Mt(this,null,function*(){var n;let i=this.parser.json,s=(n=i.extensions)==null?void 0:n.VRM;if(!s)return null;let r=s.firstPerson;if(!r)return null;let o=[],a=yield Op(e);return Array.from(a.entries()).forEach(([l,c])=>{let u=i.nodes[l],h=r.meshAnnotations?r.meshAnnotations.find((d)=>d.mesh===u.mesh):void 0;o.push({meshes:c,type:this._convertV0FlagToV1Type(h==null?void 0:h.firstPersonFlag)})}),new zp(t,o)})}_convertV0FlagToV1Type(e){if(e==="FirstPersonOnly")return"firstPersonOnly";else if(e==="ThirdPersonOnly")return"thirdPersonOnly";else if(e==="Both")return"both";else return"auto"}};var Vp=new A,Gp=new A,jM=new _e,Wp=class extends wt{constructor(e){super();this.vrmHumanoid=e,this._boneAxesMap=new Map,Object.values(e.humanBones).forEach((t)=>{let n=new Na(1);n.matrixAutoUpdate=!1,n.material.depthTest=!1,n.material.depthWrite=!1,this.add(n),this._boneAxesMap.set(t,n)})}dispose(){Array.from(this._boneAxesMap.values()).forEach((e)=>{e.geometry.dispose(),e.material.dispose()})}updateMatrixWorld(e){Array.from(this._boneAxesMap.entries()).forEach(([t,n])=>{t.node.updateWorldMatrix(!0,!1),t.node.matrixWorld.decompose(Vp,jM,Gp);let i=Vp.set(0.1,0.1,0.1).divide(Gp);n.matrix.copy(t.node.matrixWorld).scale(i)}),super.updateMatrixWorld(e)}},Su=["hips","spine","chest","upperChest","neck","head","leftEye","rightEye","jaw","leftUpperLeg","leftLowerLeg","leftFoot","leftToes","rightUpperLeg","rightLowerLeg","rightFoot","rightToes","leftShoulder","leftUpperArm","leftLowerArm","leftHand","rightShoulder","rightUpperArm","rightLowerArm","rightHand","leftThumbMetacarpal","leftThumbProximal","leftThumbDistal","leftIndexProximal","leftIndexIntermediate","leftIndexDistal","leftMiddleProximal","leftMiddleIntermediate","leftMiddleDistal","leftRingProximal","leftRingIntermediate","leftRingDistal","leftLittleProximal","leftLittleIntermediate","leftLittleDistal","rightThumbMetacarpal","rightThumbProximal","rightThumbDistal","rightIndexProximal","rightIndexIntermediate","rightIndexDistal","rightMiddleProximal","rightMiddleIntermediate","rightMiddleDistal","rightRingProximal","rightRingIntermediate","rightRingDistal","rightLittleProximal","rightLittleIntermediate","rightLittleDistal"];var KM={hips:null,spine:"hips",chest:"spine",upperChest:"chest",neck:"upperChest",head:"neck",leftEye:"head",rightEye:"head",jaw:"head",leftUpperLeg:"hips",leftLowerLeg:"leftUpperLeg",leftFoot:"leftLowerLeg",leftToes:"leftFoot",rightUpperLeg:"hips",rightLowerLeg:"rightUpperLeg",rightFoot:"rightLowerLeg",rightToes:"rightFoot",leftShoulder:"upperChest",leftUpperArm:"leftShoulder",leftLowerArm:"leftUpperArm",leftHand:"leftLowerArm",rightShoulder:"upperChest",rightUpperArm:"rightShoulder",rightLowerArm:"rightUpperArm",rightHand:"rightLowerArm",leftThumbMetacarpal:"leftHand",leftThumbProximal:"leftThumbMetacarpal",leftThumbDistal:"leftThumbProximal",leftIndexProximal:"leftHand",leftIndexIntermediate:"leftIndexProximal",leftIndexDistal:"leftIndexIntermediate",leftMiddleProximal:"leftHand",leftMiddleIntermediate:"leftMiddleProximal",leftMiddleDistal:"leftMiddleIntermediate",leftRingProximal:"leftHand",leftRingIntermediate:"leftRingProximal",leftRingDistal:"leftRingIntermediate",leftLittleProximal:"leftHand",leftLittleIntermediate:"leftLittleProximal",leftLittleDistal:"leftLittleIntermediate",rightThumbMetacarpal:"rightHand",rightThumbProximal:"rightThumbMetacarpal",rightThumbDistal:"rightThumbProximal",rightIndexProximal:"rightHand",rightIndexIntermediate:"rightIndexProximal",rightIndexDistal:"rightIndexIntermediate",rightMiddleProximal:"rightHand",rightMiddleIntermediate:"rightMiddleProximal",rightMiddleDistal:"rightMiddleIntermediate",rightRingProximal:"rightHand",rightRingIntermediate:"rightRingProximal",rightRingDistal:"rightRingIntermediate",rightLittleProximal:"rightHand",rightLittleIntermediate:"rightLittleProximal",rightLittleDistal:"rightLittleIntermediate"};function Tm(e){if(e.invert)e.invert();else e.inverse();return e}var Ls=new A,Ns=new _e,Hu=class{constructor(e){this.humanBones=e,this.restPose=this.getAbsolutePose()}getAbsolutePose(){let e={};return Object.keys(this.humanBones).forEach((t)=>{let n=t,i=this.getBoneNode(n);if(!i)return;Ls.copy(i.position),Ns.copy(i.quaternion),e[n]={position:Ls.toArray(),rotation:Ns.toArray()}}),e}getPose(){let e={};return Object.keys(this.humanBones).forEach((t)=>{let n=t,i=this.getBoneNode(n);if(!i)return;Ls.set(0,0,0),Ns.identity();let s=this.restPose[n];if(s==null?void 0:s.position)Ls.fromArray(s.position).negate();if(s==null?void 0:s.rotation)Tm(Ns.fromArray(s.rotation));Ls.add(i.position),Ns.premultiply(i.quaternion),e[n]={position:Ls.toArray(),rotation:Ns.toArray()}}),e}setPose(e){Object.entries(e).forEach(([t,n])=>{let i=t,s=this.getBoneNode(i);if(!s)return;let r=this.restPose[i];if(!r)return;if(n==null?void 0:n.position){if(s.position.fromArray(n.position),r.position)s.position.add(Ls.fromArray(r.position))}if(n==null?void 0:n.rotation){if(s.quaternion.fromArray(n.rotation),r.rotation)s.quaternion.multiply(Ns.fromArray(r.rotation))}})}resetPose(){Object.entries(this.restPose).forEach(([e,t])=>{let n=this.getBoneNode(e);if(!n)return;if(t==null?void 0:t.position)n.position.fromArray(t.position);if(t==null?void 0:t.rotation)n.quaternion.fromArray(t.rotation)})}getBone(e){var t;return(t=this.humanBones[e])!=null?t:void 0}getBoneNode(e){var t,n;return(n=(t=this.humanBones[e])==null?void 0:t.node)!=null?n:null}},Eu=new A,JM=new _e,QM=new A,Xp=class e extends Hu{static _setupTransforms(t){let n=new ot;n.name="VRMHumanoidRig";let i={},s={},r={},o={};Su.forEach((l)=>{var c;let u=t.getBoneNode(l);if(u){let h=new A,d=new _e;u.updateWorldMatrix(!0,!1),u.matrixWorld.decompose(h,d,Eu),i[l]=h,s[l]=d,r[l]=u.quaternion.clone();let f=new _e;(c=u.parent)==null||c.matrixWorld.decompose(Eu,f,Eu),o[l]=f}});let a={};return Su.forEach((l)=>{var c;let u=t.getBoneNode(l);if(u){let h=i[l],d=l,f;while(f==null){if(d=KM[d],d==null)break;f=i[d]}let p=new ot;if(p.name="Normalized_"+u.name,(d?(c=a[d])==null?void 0:c.node:n).add(p),p.position.copy(h),f)p.position.sub(f);a[l]={node:p}}}),{rigBones:a,root:n,parentWorldRotations:o,boneRotations:r}}constructor(t){let{rigBones:n,root:i,parentWorldRotations:s,boneRotations:r}=e._setupTransforms(t);super(n);this.original=t,this.root=i,this._parentWorldRotations=s,this._boneRotations=r}update(){Su.forEach((t)=>{let n=this.original.getBoneNode(t);if(n!=null){let i=this.getBoneNode(t),s=this._parentWorldRotations[t],r=JM.copy(s).invert(),o=this._boneRotations[t];if(n.quaternion.copy(i.quaternion).multiply(s).premultiply(r).multiply(o),t==="hips"){let a=i.getWorldPosition(QM);n.parent.updateWorldMatrix(!0,!1);let l=n.parent.matrixWorld,c=a.applyMatrix4(l.invert());n.position.copy(c)}}})}},qp=class e{get restPose(){return console.warn("VRMHumanoid: restPose is deprecated. Use either rawRestPose or normalizedRestPose instead."),this.rawRestPose}get rawRestPose(){return this._rawHumanBones.restPose}get normalizedRestPose(){return this._normalizedHumanBones.restPose}get humanBones(){return this._rawHumanBones.humanBones}get rawHumanBones(){return this._rawHumanBones.humanBones}get normalizedHumanBones(){return this._normalizedHumanBones.humanBones}get normalizedHumanBonesRoot(){return this._normalizedHumanBones.root}constructor(t,n){var i;this.autoUpdateHumanBones=(i=n==null?void 0:n.autoUpdateHumanBones)!=null?i:!0,this._rawHumanBones=new Hu(t),this._normalizedHumanBones=new Xp(this._rawHumanBones)}copy(t){return this.autoUpdateHumanBones=t.autoUpdateHumanBones,this._rawHumanBones=new Hu(t.humanBones),this._normalizedHumanBones=new Xp(this._rawHumanBones),this}clone(){return new e(this.humanBones,{autoUpdateHumanBones:this.autoUpdateHumanBones}).copy(this)}getAbsolutePose(){return console.warn("VRMHumanoid: getAbsolutePose() is deprecated. Use either getRawAbsolutePose() or getNormalizedAbsolutePose() instead."),this.getRawAbsolutePose()}getRawAbsolutePose(){return this._rawHumanBones.getAbsolutePose()}getNormalizedAbsolutePose(){return this._normalizedHumanBones.getAbsolutePose()}getPose(){return console.warn("VRMHumanoid: getPose() is deprecated. Use either getRawPose() or getNormalizedPose() instead."),this.getRawPose()}getRawPose(){return this._rawHumanBones.getPose()}getNormalizedPose(){return this._normalizedHumanBones.getPose()}setPose(t){return console.warn("VRMHumanoid: setPose() is deprecated. Use either setRawPose() or setNormalizedPose() instead."),this.setRawPose(t)}setRawPose(t){return this._rawHumanBones.setPose(t)}setNormalizedPose(t){return this._normalizedHumanBones.setPose(t)}resetPose(){return console.warn("VRMHumanoid: resetPose() is deprecated. Use either resetRawPose() or resetNormalizedPose() instead."),this.resetRawPose()}resetRawPose(){return this._rawHumanBones.resetPose()}resetNormalizedPose(){return this._normalizedHumanBones.resetPose()}getBone(t){return console.warn("VRMHumanoid: getBone() is deprecated. Use either getRawBone() or getNormalizedBone() instead."),this.getRawBone(t)}getRawBone(t){return this._rawHumanBones.getBone(t)}getNormalizedBone(t){return this._normalizedHumanBones.getBone(t)}getBoneNode(t){return console.warn("VRMHumanoid: getBoneNode() is deprecated. Use either getRawBoneNode() or getNormalizedBoneNode() instead."),this.getRawBoneNode(t)}getRawBoneNode(t){return this._rawHumanBones.getBoneNode(t)}getNormalizedBoneNode(t){return this._normalizedHumanBones.getBoneNode(t)}update(){if(this.autoUpdateHumanBones)this._normalizedHumanBones.update()}},eS={Hips:"hips",Spine:"spine",Head:"head",LeftUpperLeg:"leftUpperLeg",LeftLowerLeg:"leftLowerLeg",LeftFoot:"leftFoot",RightUpperLeg:"rightUpperLeg",RightLowerLeg:"rightLowerLeg",RightFoot:"rightFoot",LeftUpperArm:"leftUpperArm",LeftLowerArm:"leftLowerArm",LeftHand:"leftHand",RightUpperArm:"rightUpperArm",RightLowerArm:"rightLowerArm",RightHand:"rightHand"},tS=new Set(["1.0","1.0-beta"]),Yp={leftThumbProximal:"leftThumbMetacarpal",leftThumbIntermediate:"leftThumbProximal",rightThumbProximal:"rightThumbMetacarpal",rightThumbIntermediate:"rightThumbProximal"},nS=class{get name(){return"VRMHumanoidLoaderPlugin"}constructor(e,t){this.parser=e,this.helperRoot=t==null?void 0:t.helperRoot,this.autoUpdateHumanBones=t==null?void 0:t.autoUpdateHumanBones}afterRoot(e){return Mt(this,null,function*(){e.userData.vrmHumanoid=yield this._import(e)})}_import(e){return Mt(this,null,function*(){let t=yield this._v1Import(e);if(t)return t;let n=yield this._v0Import(e);if(n)return n;return null})}_v1Import(e){return Mt(this,null,function*(){var t,n;let i=this.parser.json;if(((t=i.extensionsUsed)==null?void 0:t.indexOf("VRMC_vrm"))===-1)return null;let r=(n=i.extensions)==null?void 0:n.VRMC_vrm;if(!r)return null;let o=r.specVersion;if(!tS.has(o))return console.warn(`VRMHumanoidLoaderPlugin: Unknown VRMC_vrm specVersion "${o}"`),null;let a=r.humanoid;if(!a)return null;let l=a.humanBones.leftThumbIntermediate!=null||a.humanBones.rightThumbIntermediate!=null,c={};if(a.humanBones!=null)yield Promise.all(Object.entries(a.humanBones).map((h)=>Mt(this,[h],function*([d,f]){let p=d,g=f.node;if(l){let _=Yp[p];if(_!=null)p=_}let m=yield this.parser.getDependency("node",g);if(m==null){console.warn(`A glTF node bound to the humanoid bone ${p} (index = ${g}) does not exist`);return}c[p]={node:m}})));let u=new qp(this._ensureRequiredBonesExist(c),{autoUpdateHumanBones:this.autoUpdateHumanBones});if(e.scene.add(u.normalizedHumanBonesRoot),this.helperRoot){let h=new Wp(u);this.helperRoot.add(h),h.renderOrder=this.helperRoot.renderOrder}return u})}_v0Import(e){return Mt(this,null,function*(){var t;let i=(t=this.parser.json.extensions)==null?void 0:t.VRM;if(!i)return null;let s=i.humanoid;if(!s)return null;let r={};if(s.humanBones!=null)yield Promise.all(s.humanBones.map((a)=>Mt(this,null,function*(){let{bone:l,node:c}=a;if(l==null||c==null)return;if(c<0){console.warn(`A glTF node index for the humanoid bone ${l} is negative (${c}), ignoring this bone.`);return}let u=yield this.parser.getDependency("node",c);if(u==null){console.warn(`A glTF node bound to the humanoid bone ${l} (index = ${c}) does not exist`);return}let h=Yp[l],d=h!=null?h:l;if(r[d]!=null){console.warn(`Multiple bone entries for ${d} detected (index = ${c}), ignoring duplicated entries.`);return}r[d]={node:u}})));let o=new qp(this._ensureRequiredBonesExist(r),{autoUpdateHumanBones:this.autoUpdateHumanBones});if(e.scene.add(o.normalizedHumanBonesRoot),this.helperRoot){let a=new Wp(o);this.helperRoot.add(a),a.renderOrder=this.helperRoot.renderOrder}return o})}_ensureRequiredBonesExist(e){let t=Object.values(eS).filter((n)=>e[n]==null);if(t.length>0)throw Error(`VRMHumanoidLoaderPlugin: These humanoid bones are required but not exist: ${t.join(", ")}`);return e}},Zp=class extends $e{constructor(){super();this._currentTheta=0,this._currentRadius=0,this.theta=0,this.radius=0,this._currentTheta=0,this._currentRadius=0,this._attrPos=new Be(new Float32Array(195),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Be(new Uint16Array(189),1),this.setIndex(this._attrIndex),this._buildIndex(),this.update()}update(){let e=!1;if(this._currentTheta!==this.theta)this._currentTheta=this.theta,e=!0;if(this._currentRadius!==this.radius)this._currentRadius=this.radius,e=!0;if(e)this._buildPosition()}_buildPosition(){this._attrPos.setXYZ(0,0,0,0);for(let e=0;e<64;e++){let t=e/63*this._currentTheta;this._attrPos.setXYZ(e+1,this._currentRadius*Math.sin(t),0,this._currentRadius*Math.cos(t))}this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<63;e++)this._attrIndex.setXYZ(e*3,0,e+1,e+2);this._attrIndex.needsUpdate=!0}},iS=class extends $e{constructor(){super();this.radius=0,this._currentRadius=0,this.tail=new A,this._currentTail=new A,this._attrPos=new Be(new Float32Array(294),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Be(new Uint16Array(194),1),this.setIndex(this._attrIndex),this._buildIndex(),this.update()}update(){let e=!1;if(this._currentRadius!==this.radius)this._currentRadius=this.radius,e=!0;if(!this._currentTail.equals(this.tail))this._currentTail.copy(this.tail),e=!0;if(e)this._buildPosition()}_buildPosition(){for(let e=0;e<32;e++){let t=e/16*Math.PI;this._attrPos.setXYZ(e,Math.cos(t),Math.sin(t),0),this._attrPos.setXYZ(32+e,0,Math.cos(t),Math.sin(t)),this._attrPos.setXYZ(64+e,Math.sin(t),0,Math.cos(t))}this.scale(this._currentRadius,this._currentRadius,this._currentRadius),this.translate(this._currentTail.x,this._currentTail.y,this._currentTail.z),this._attrPos.setXYZ(96,0,0,0),this._attrPos.setXYZ(97,this._currentTail.x,this._currentTail.y,this._currentTail.z),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<32;e++){let t=(e+1)%32;this._attrIndex.setXY(e*2,e,t),this._attrIndex.setXY(64+e*2,32+e,32+t),this._attrIndex.setXY(128+e*2,64+e,64+t)}this._attrIndex.setXY(192,96,97),this._attrIndex.needsUpdate=!0}},Ga=new _e,$p=new _e,xo=new A,jp=new A,Kp=Math.sqrt(2)/2,sS=new _e(0,0,-Kp,Kp),rS=new A(0,1,0),oS=class extends wt{constructor(e){super();this.matrixAutoUpdate=!1,this.vrmLookAt=e;{let t=new Zp;t.radius=0.5;let n=new $t({color:65280,transparent:!0,opacity:0.5,side:jt,depthTest:!1,depthWrite:!1});this._meshPitch=new Rt(t,n),this.add(this._meshPitch)}{let t=new Zp;t.radius=0.5;let n=new $t({color:16711680,transparent:!0,opacity:0.5,side:jt,depthTest:!1,depthWrite:!1});this._meshYaw=new Rt(t,n),this.add(this._meshYaw)}{let t=new iS;t.radius=0.1;let n=new fn({color:16777215,depthTest:!1,depthWrite:!1});this._lineTarget=new Ln(t,n),this._lineTarget.frustumCulled=!1,this.add(this._lineTarget)}}dispose(){this._meshYaw.geometry.dispose(),this._meshYaw.material.dispose(),this._meshPitch.geometry.dispose(),this._meshPitch.material.dispose(),this._lineTarget.geometry.dispose(),this._lineTarget.material.dispose()}updateMatrixWorld(e){let t=Ge.DEG2RAD*this.vrmLookAt.yaw;this._meshYaw.geometry.theta=t,this._meshYaw.geometry.update();let n=Ge.DEG2RAD*this.vrmLookAt.pitch;this._meshPitch.geometry.theta=n,this._meshPitch.geometry.update(),this.vrmLookAt.getLookAtWorldPosition(xo),this.vrmLookAt.getLookAtWorldQuaternion(Ga),Ga.multiply(this.vrmLookAt.getFaceFrontQuaternion($p)),this._meshYaw.position.copy(xo),this._meshYaw.quaternion.copy(Ga),this._meshPitch.position.copy(xo),this._meshPitch.quaternion.copy(Ga),this._meshPitch.quaternion.multiply($p.setFromAxisAngle(rS,t)),this._meshPitch.quaternion.multiply(sS);let{target:i,autoUpdate:s}=this.vrmLookAt;if(i!=null&&s)i.getWorldPosition(jp).sub(xo),this._lineTarget.geometry.tail.copy(jp),this._lineTarget.geometry.update(),this._lineTarget.position.copy(xo);super.updateMatrixWorld(e)}},aS=new A,lS=new A;function ku(e,t){return e.matrixWorld.decompose(aS,t,lS),t}function Ya(e){return[Math.atan2(-e.z,e.x),Math.atan2(e.y,Math.sqrt(e.x*e.x+e.z*e.z))]}function Jp(e){let t=Math.round(e/2/Math.PI);return e-2*Math.PI*t}var Qp=new A(0,0,1),cS=new A,uS=new A,hS=new A,dS=new _e,bu=new _e,em=new _e,fS=new _e,Tu=new hn,wm=class e{constructor(t,n){this.offsetFromHeadBone=new A,this.autoUpdate=!0,this.faceFront=new A(0,0,1),this.humanoid=t,this.applier=n,this._yaw=0,this._pitch=0,this._needsUpdate=!0,this._restHeadWorldQuaternion=this.getLookAtWorldQuaternion(new _e)}get yaw(){return this._yaw}set yaw(t){this._yaw=t,this._needsUpdate=!0}get pitch(){return this._pitch}set pitch(t){this._pitch=t,this._needsUpdate=!0}get euler(){return console.warn("VRMLookAt: euler is deprecated. use getEuler() instead."),this.getEuler(new hn)}getEuler(t){return t.set(Ge.DEG2RAD*this._pitch,Ge.DEG2RAD*this._yaw,0,"YXZ")}copy(t){if(this.humanoid!==t.humanoid)throw Error("VRMLookAt: humanoid must be same in order to copy");return this.offsetFromHeadBone.copy(t.offsetFromHeadBone),this.applier=t.applier,this.autoUpdate=t.autoUpdate,this.target=t.target,this.faceFront.copy(t.faceFront),this}clone(){return new e(this.humanoid,this.applier).copy(this)}reset(){this._yaw=0,this._pitch=0,this._needsUpdate=!0}getLookAtWorldPosition(t){let n=this.humanoid.getRawBoneNode("head");return t.copy(this.offsetFromHeadBone).applyMatrix4(n.matrixWorld)}getLookAtWorldQuaternion(t){let n=this.humanoid.getRawBoneNode("head");return ku(n,t)}getFaceFrontQuaternion(t){if(this.faceFront.distanceToSquared(Qp)<0.01)return t.copy(this._restHeadWorldQuaternion).invert();let[n,i]=Ya(this.faceFront);return Tu.set(0,0.5*Math.PI+n,i,"YZX"),t.setFromEuler(Tu).premultiply(fS.copy(this._restHeadWorldQuaternion).invert())}getLookAtWorldDirection(t){return this.getLookAtWorldQuaternion(bu),this.getFaceFrontQuaternion(em),t.copy(Qp).applyQuaternion(bu).applyQuaternion(em).applyEuler(this.getEuler(Tu))}lookAt(t){let n=dS.copy(this._restHeadWorldQuaternion).multiply(Tm(this.getLookAtWorldQuaternion(bu))),i=this.getLookAtWorldPosition(uS),s=hS.copy(t).sub(i).applyQuaternion(n).normalize(),[r,o]=Ya(this.faceFront),[a,l]=Ya(s),c=Jp(a-r),u=Jp(o-l);this._yaw=Ge.RAD2DEG*c,this._pitch=Ge.RAD2DEG*u,this._needsUpdate=!0}update(t){if(this.target!=null&&this.autoUpdate)this.lookAt(this.target.getWorldPosition(cS));if(this._needsUpdate)this._needsUpdate=!1,this.applier.applyYawPitch(this._yaw,this._pitch)}};wm.EULER_ORDER="YXZ";var pS=wm,mS=new A(0,0,1),di=new _e,Er=new _e,zn=new hn(0,0,0,"YXZ"),Za=class{constructor(e,t,n,i,s){this.humanoid=e,this.rangeMapHorizontalInner=t,this.rangeMapHorizontalOuter=n,this.rangeMapVerticalDown=i,this.rangeMapVerticalUp=s,this.faceFront=new A(0,0,1),this._restQuatLeftEye=new _e,this._restQuatRightEye=new _e,this._restLeftEyeParentWorldQuat=new _e,this._restRightEyeParentWorldQuat=new _e;let r=this.humanoid.getRawBoneNode("leftEye"),o=this.humanoid.getRawBoneNode("rightEye");if(r)this._restQuatLeftEye.copy(r.quaternion),ku(r.parent,this._restLeftEyeParentWorldQuat);if(o)this._restQuatRightEye.copy(o.quaternion),ku(o.parent,this._restRightEyeParentWorldQuat)}applyYawPitch(e,t){let n=this.humanoid.getRawBoneNode("leftEye"),i=this.humanoid.getRawBoneNode("rightEye"),s=this.humanoid.getNormalizedBoneNode("leftEye"),r=this.humanoid.getNormalizedBoneNode("rightEye");if(n){if(t<0)zn.x=-Ge.DEG2RAD*this.rangeMapVerticalDown.map(-t);else zn.x=Ge.DEG2RAD*this.rangeMapVerticalUp.map(t);if(e<0)zn.y=-Ge.DEG2RAD*this.rangeMapHorizontalInner.map(-e);else zn.y=Ge.DEG2RAD*this.rangeMapHorizontalOuter.map(e);di.setFromEuler(zn),this._getWorldFaceFrontQuat(Er),s.quaternion.copy(Er).multiply(di).multiply(Er.invert()),di.copy(this._restLeftEyeParentWorldQuat),n.quaternion.copy(s.quaternion).multiply(di).premultiply(di.invert()).multiply(this._restQuatLeftEye)}if(i){if(t<0)zn.x=-Ge.DEG2RAD*this.rangeMapVerticalDown.map(-t);else zn.x=Ge.DEG2RAD*this.rangeMapVerticalUp.map(t);if(e<0)zn.y=-Ge.DEG2RAD*this.rangeMapHorizontalOuter.map(-e);else zn.y=Ge.DEG2RAD*this.rangeMapHorizontalInner.map(e);di.setFromEuler(zn),this._getWorldFaceFrontQuat(Er),r.quaternion.copy(Er).multiply(di).multiply(Er.invert()),di.copy(this._restRightEyeParentWorldQuat),i.quaternion.copy(r.quaternion).multiply(di).premultiply(di.invert()).multiply(this._restQuatRightEye)}}lookAt(e){console.warn("VRMLookAtBoneApplier: lookAt() is deprecated. use apply() instead.");let t=Ge.RAD2DEG*e.y,n=Ge.RAD2DEG*e.x;this.applyYawPitch(t,n)}_getWorldFaceFrontQuat(e){if(this.faceFront.distanceToSquared(mS)<0.01)return e.identity();let[t,n]=Ya(this.faceFront);return zn.set(0,0.5*Math.PI+t,n,"YZX"),e.setFromEuler(zn)}};Za.type="bone";var zu=class{constructor(e,t,n,i,s){this.expressions=e,this.rangeMapHorizontalInner=t,this.rangeMapHorizontalOuter=n,this.rangeMapVerticalDown=i,this.rangeMapVerticalUp=s}applyYawPitch(e,t){if(t<0)this.expressions.setValue("lookDown",0),this.expressions.setValue("lookUp",this.rangeMapVerticalUp.map(-t));else this.expressions.setValue("lookUp",0),this.expressions.setValue("lookDown",this.rangeMapVerticalDown.map(t));if(e<0)this.expressions.setValue("lookLeft",0),this.expressions.setValue("lookRight",this.rangeMapHorizontalOuter.map(-e));else this.expressions.setValue("lookRight",0),this.expressions.setValue("lookLeft",this.rangeMapHorizontalOuter.map(e))}lookAt(e){console.warn("VRMLookAtBoneApplier: lookAt() is deprecated. use apply() instead.");let t=Ge.RAD2DEG*e.y,n=Ge.RAD2DEG*e.x;this.applyYawPitch(t,n)}};zu.type="expression";var tm=class{constructor(e,t){this.inputMaxValue=e,this.outputScale=t}map(e){return this.outputScale*Mm(e/this.inputMaxValue)}},gS=new Set(["1.0","1.0-beta"]),Wa=0.01,_S=class{get name(){return"VRMLookAtLoaderPlugin"}constructor(e,t){this.parser=e,this.helperRoot=t==null?void 0:t.helperRoot}afterRoot(e){return Mt(this,null,function*(){let t=e.userData.vrmHumanoid;if(t===null)return;else if(t===void 0)throw Error("VRMLookAtLoaderPlugin: vrmHumanoid is undefined. VRMHumanoidLoaderPlugin have to be used first");let n=e.userData.vrmExpressionManager;if(n===null)return;else if(n===void 0)throw Error("VRMLookAtLoaderPlugin: vrmExpressionManager is undefined. VRMExpressionLoaderPlugin have to be used first");e.userData.vrmLookAt=yield this._import(e,t,n)})}_import(e,t,n){return Mt(this,null,function*(){if(t==null||n==null)return null;let i=yield this._v1Import(e,t,n);if(i)return i;let s=yield this._v0Import(e,t,n);if(s)return s;return null})}_v1Import(e,t,n){return Mt(this,null,function*(){var i,s,r;let o=this.parser.json;if(((i=o.extensionsUsed)==null?void 0:i.indexOf("VRMC_vrm"))===-1)return null;let l=(s=o.extensions)==null?void 0:s.VRMC_vrm;if(!l)return null;let c=l.specVersion;if(!gS.has(c))return console.warn(`VRMLookAtLoaderPlugin: Unknown VRMC_vrm specVersion "${c}"`),null;let u=l.lookAt;if(!u)return null;let h=u.type==="expression"?1:10,d=this._v1ImportRangeMap(u.rangeMapHorizontalInner,h),f=this._v1ImportRangeMap(u.rangeMapHorizontalOuter,h),p=this._v1ImportRangeMap(u.rangeMapVerticalDown,h),g=this._v1ImportRangeMap(u.rangeMapVerticalUp,h),m;if(u.type==="expression")m=new zu(n,d,f,p,g);else m=new Za(t,d,f,p,g);let _=this._importLookAt(t,m);return _.offsetFromHeadBone.fromArray((r=u.offsetFromHeadBone)!=null?r:[0,0.06,0]),_})}_v1ImportRangeMap(e,t){var n,i;let s=(n=e==null?void 0:e.inputMaxValue)!=null?n:90,r=(i=e==null?void 0:e.outputScale)!=null?i:t;if(s<Wa)console.warn("VRMLookAtLoaderPlugin: inputMaxValue of a range map is too small. Consider reviewing the range map!"),s=Wa;return new tm(s,r)}_v0Import(e,t,n){return Mt(this,null,function*(){var i,s,r,o;let l=(i=this.parser.json.extensions)==null?void 0:i.VRM;if(!l)return null;let c=l.firstPerson;if(!c)return null;let u=c.lookAtTypeName==="BlendShape"?1:10,h=this._v0ImportDegreeMap(c.lookAtHorizontalInner,u),d=this._v0ImportDegreeMap(c.lookAtHorizontalOuter,u),f=this._v0ImportDegreeMap(c.lookAtVerticalDown,u),p=this._v0ImportDegreeMap(c.lookAtVerticalUp,u),g;if(c.lookAtTypeName==="BlendShape")g=new zu(n,h,d,f,p);else g=new Za(t,h,d,f,p);let m=this._importLookAt(t,g);if(c.firstPersonBoneOffset)m.offsetFromHeadBone.set((s=c.firstPersonBoneOffset.x)!=null?s:0,(r=c.firstPersonBoneOffset.y)!=null?r:0.06,-((o=c.firstPersonBoneOffset.z)!=null?o:0));else m.offsetFromHeadBone.set(0,0.06,0);if(m.faceFront.set(0,0,-1),g instanceof Za)g.faceFront.set(0,0,-1);return m})}_v0ImportDegreeMap(e,t){var n,i;let s=e==null?void 0:e.curve;if(JSON.stringify(s)!=="[0,0,0,1,1,1,1,0]")console.warn("Curves of LookAtDegreeMap defined in VRM 0.0 are not supported");let r=(n=e==null?void 0:e.xRange)!=null?n:90,o=(i=e==null?void 0:e.yRange)!=null?i:t;if(r<Wa)console.warn("VRMLookAtLoaderPlugin: xRange of a degree map is too small. Consider reviewing the degree map!"),r=Wa;return new tm(r,o)}_importLookAt(e,t){let n=new pS(e,t);if(this.helperRoot){let i=new oS(n);this.helperRoot.add(i),i.renderOrder=this.helperRoot.renderOrder}return n}};function xS(e,t){if(typeof e!=="string"||e==="")return"";if(/^https?:\/\//i.test(t)&&/^\//.test(e))t=t.replace(/(^https?:\/\/[^/]+).*/i,"$1");if(/^(https?:)?\/\//i.test(e))return e;if(/^data:.*,.*$/i.test(e))return e;if(/^blob:.*$/i.test(e))return e;return t+e}var yS=new Set(["1.0","1.0-beta"]),vS=class{get name(){return"VRMMetaLoaderPlugin"}constructor(e,t){var n,i,s;this.parser=e,this.needThumbnailImage=(n=t==null?void 0:t.needThumbnailImage)!=null?n:!1,this.acceptLicenseUrls=(i=t==null?void 0:t.acceptLicenseUrls)!=null?i:["https://vrm.dev/licenses/1.0/"],this.acceptV0Meta=(s=t==null?void 0:t.acceptV0Meta)!=null?s:!0}afterRoot(e){return Mt(this,null,function*(){e.userData.vrmMeta=yield this._import(e)})}_import(e){return Mt(this,null,function*(){let t=yield this._v1Import(e);if(t!=null)return t;let n=yield this._v0Import(e);if(n!=null)return n;return null})}_v1Import(e){return Mt(this,null,function*(){var t,n,i;let s=this.parser.json;if(((t=s.extensionsUsed)==null?void 0:t.indexOf("VRMC_vrm"))===-1)return null;let o=(n=s.extensions)==null?void 0:n.VRMC_vrm;if(o==null)return null;let a=o.specVersion;if(!yS.has(a))return console.warn(`VRMMetaLoaderPlugin: Unknown VRMC_vrm specVersion "${a}"`),null;let l=o.meta;if(!l)return null;let c=l.licenseUrl;if(!new Set(this.acceptLicenseUrls).has(c))throw Error(`VRMMetaLoaderPlugin: The license url "${c}" is not accepted`);let h=void 0;if(this.needThumbnailImage&&l.thumbnailImage!=null)h=(i=yield this._extractGLTFImage(l.thumbnailImage))!=null?i:void 0;return{metaVersion:"1",name:l.name,version:l.version,authors:l.authors,copyrightInformation:l.copyrightInformation,contactInformation:l.contactInformation,references:l.references,thirdPartyLicenses:l.thirdPartyLicenses,thumbnailImage:h,licenseUrl:l.licenseUrl,avatarPermission:l.avatarPermission,allowExcessivelyViolentUsage:l.allowExcessivelyViolentUsage,allowExcessivelySexualUsage:l.allowExcessivelySexualUsage,commercialUsage:l.commercialUsage,allowPoliticalOrReligiousUsage:l.allowPoliticalOrReligiousUsage,allowAntisocialOrHateUsage:l.allowAntisocialOrHateUsage,creditNotation:l.creditNotation,allowRedistribution:l.allowRedistribution,modification:l.modification,otherLicenseUrl:l.otherLicenseUrl}})}_v0Import(e){return Mt(this,null,function*(){var t;let i=(t=this.parser.json.extensions)==null?void 0:t.VRM;if(!i)return null;let s=i.meta;if(!s)return null;if(!this.acceptV0Meta)throw Error("VRMMetaLoaderPlugin: Attempted to load VRM0.0 meta but acceptV0Meta is false");let r;if(this.needThumbnailImage&&s.texture!=null&&s.texture!==-1)r=yield this.parser.getDependency("texture",s.texture);return{metaVersion:"0",allowedUserName:s.allowedUserName,author:s.author,commercialUssageName:s.commercialUssageName,contactInformation:s.contactInformation,licenseName:s.licenseName,otherLicenseUrl:s.otherLicenseUrl,otherPermissionUrl:s.otherPermissionUrl,reference:s.reference,sexualUssageName:s.sexualUssageName,texture:r!=null?r:void 0,title:s.title,version:s.version,violentUssageName:s.violentUssageName}})}_extractGLTFImage(e){return Mt(this,null,function*(){var t;let i=(t=this.parser.json.images)==null?void 0:t[e];if(i==null)return console.warn(`VRMMetaLoaderPlugin: Attempt to use images[${e}] of glTF as a thumbnail but the image doesn't exist`),null;let s=i.uri;if(i.bufferView!=null){let o=yield this.parser.getDependency("bufferView",i.bufferView),a=new Blob([o],{type:i.mimeType});s=URL.createObjectURL(a)}if(s==null)return console.warn(`VRMMetaLoaderPlugin: Attempt to use images[${e}] of glTF as a thumbnail but the image couldn't load properly`),null;return yield new oo().loadAsync(xS(s,this.parser.options.path)).catch((o)=>(console.error(o),console.warn("VRMMetaLoaderPlugin: Failed to load a thumbnail image"),null))})}},MS=class{constructor(e){this.scene=e.scene,this.meta=e.meta,this.humanoid=e.humanoid,this.expressionManager=e.expressionManager,this.firstPerson=e.firstPerson,this.lookAt=e.lookAt}update(e){if(this.humanoid.update(),this.lookAt)this.lookAt.update(e);if(this.expressionManager)this.expressionManager.update()}};var SS=class extends MS{constructor(e){super(e);this.materials=e.materials,this.springBoneManager=e.springBoneManager,this.nodeConstraintManager=e.nodeConstraintManager}update(e){if(super.update(e),this.nodeConstraintManager)this.nodeConstraintManager.update();if(this.springBoneManager)this.springBoneManager.update(e);if(this.materials)this.materials.forEach((t)=>{if(t.update)t.update(e)})}},{defineProperty:ES,getOwnPropertySymbols:nm}=Object,bS=Object.prototype.hasOwnProperty,TS=Object.prototype.propertyIsEnumerable,im=(e,t,n)=>(t in e)?ES(e,t,{enumerable:!0,configurable:!0,writable:!0,value:n}):e[t]=n,sm=(e,t)=>{for(var n in t||(t={}))if(bS.call(t,n))im(e,n,t[n]);if(nm){for(var n of nm(t))if(TS.call(t,n))im(e,n,t[n])}return e},Os=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())}),wS={"":3000,srgb:3001};function AS(e,t){if(parseInt(Zn,10)>=152)e.colorSpace=t;else e.encoding=wS[t]}var RS=class{get pending(){return Promise.all(this._pendings)}constructor(e,t){this._parser=e,this._materialParams=t,this._pendings=[]}assignPrimitive(e,t){if(t!=null)this._materialParams[e]=t}assignColor(e,t,n){if(t!=null){let i=new Te().fromArray(t);if(n)i.convertSRGBToLinear();this._materialParams[e]=i}}assignTexture(e,t,n){return Os(this,null,function*(){let i=(()=>Os(this,null,function*(){if(t!=null){let s=yield this._parser.assignTexture(this._materialParams,e,t);if(s==null){console.warn("GLTFMToonMaterialParamsAssignHelper: Failed to load texture. The rendering result may be wrong");return}if(n)AS(s,"srgb")}}))();return this._pendings.push(i),i})}assignTextureByIndex(e,t,n){return Os(this,null,function*(){return this.assignTexture(e,t!=null?{index:t}:void 0,n)})}},CS=`// #define PHONG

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

}`,PS=`// #define PHONG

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
`,IS={None:"none",Normal:"normal",LitShadeRate:"litShadeRate",UV:"uv"},rm={None:"none",WorldCoordinates:"worldCoordinates",ScreenCoordinates:"screenCoordinates"},LS={3000:"",3001:"srgb"};function wu(e){if(parseInt(Zn,10)>=152)return e.colorSpace;else return LS[e.encoding]}var NS=class extends Qn{constructor(e={}){var t;super({vertexShader:CS,fragmentShader:PS});if(this.uvAnimationScrollXSpeedFactor=0,this.uvAnimationScrollYSpeedFactor=0,this.uvAnimationRotationSpeedFactor=0,this.fog=!0,this.normalMapType=jr,this._ignoreVertexColor=!0,this._v0CompatShade=!1,this._debugMode=IS.None,this._outlineWidthMode=rm.None,this._isOutline=!1,e.transparentWithZWrite)e.depthWrite=!0;delete e.transparentWithZWrite,e.fog=!0,e.lights=!0,e.clipping=!0,this.uniforms=Sa.merge([xe.common,xe.normalmap,xe.emissivemap,xe.fog,xe.lights,{litFactor:{value:new Te(1,1,1)},mapUvTransform:{value:new ze},colorAlpha:{value:1},normalMapUvTransform:{value:new ze},shadeColorFactor:{value:new Te(0,0,0)},shadeMultiplyTexture:{value:null},shadeMultiplyTextureUvTransform:{value:new ze},shadingShiftFactor:{value:0},shadingShiftTexture:{value:null},shadingShiftTextureUvTransform:{value:new ze},shadingShiftTextureScale:{value:1},shadingToonyFactor:{value:0.9},giEqualizationFactor:{value:0.9},matcapFactor:{value:new Te(1,1,1)},matcapTexture:{value:null},matcapTextureUvTransform:{value:new ze},parametricRimColorFactor:{value:new Te(0,0,0)},rimMultiplyTexture:{value:null},rimMultiplyTextureUvTransform:{value:new ze},rimLightingMixFactor:{value:1},parametricRimFresnelPowerFactor:{value:5},parametricRimLiftFactor:{value:0},emissive:{value:new Te(0,0,0)},emissiveIntensity:{value:1},emissiveMapUvTransform:{value:new ze},outlineWidthMultiplyTexture:{value:null},outlineWidthMultiplyTextureUvTransform:{value:new ze},outlineWidthFactor:{value:0},outlineColorFactor:{value:new Te(0,0,0)},outlineLightingMixFactor:{value:1},uvAnimationMaskTexture:{value:null},uvAnimationMaskTextureUvTransform:{value:new ze},uvAnimationScrollXOffset:{value:0},uvAnimationScrollYOffset:{value:0},uvAnimationRotationPhase:{value:0}},(t=e.uniforms)!=null?t:{}]),this.setValues(e),this._uploadUniformsWorkaround(),this.customProgramCacheKey=()=>[...Object.entries(this._generateDefines()).map(([n,i])=>`${n}:${i}`),this.matcapTexture?`matcapTextureColorSpace:${wu(this.matcapTexture)}`:"",this.shadeMultiplyTexture?`shadeMultiplyTextureColorSpace:${wu(this.shadeMultiplyTexture)}`:"",this.rimMultiplyTexture?`rimMultiplyTextureColorSpace:${wu(this.rimMultiplyTexture)}`:""].join(","),this.onBeforeCompile=(n)=>{let i=parseInt(Zn,10),s=Object.entries(sm(sm({},this._generateDefines()),this.defines)).filter(([r,o])=>!!o).map(([r,o])=>`#define ${r} ${o}`).join(`
`)+`
`;if(n.vertexShader=s+n.vertexShader,n.fragmentShader=s+n.fragmentShader,i<154)n.fragmentShader=n.fragmentShader.replace("#include <colorspace_fragment>","#include <encodings_fragment>")}}get color(){return this.uniforms.litFactor.value}set color(e){this.uniforms.litFactor.value=e}get map(){return this.uniforms.map.value}set map(e){this.uniforms.map.value=e}get normalMap(){return this.uniforms.normalMap.value}set normalMap(e){this.uniforms.normalMap.value=e}get normalScale(){return this.uniforms.normalScale.value}set normalScale(e){this.uniforms.normalScale.value=e}get emissive(){return this.uniforms.emissive.value}set emissive(e){this.uniforms.emissive.value=e}get emissiveIntensity(){return this.uniforms.emissiveIntensity.value}set emissiveIntensity(e){this.uniforms.emissiveIntensity.value=e}get emissiveMap(){return this.uniforms.emissiveMap.value}set emissiveMap(e){this.uniforms.emissiveMap.value=e}get shadeColorFactor(){return this.uniforms.shadeColorFactor.value}set shadeColorFactor(e){this.uniforms.shadeColorFactor.value=e}get shadeMultiplyTexture(){return this.uniforms.shadeMultiplyTexture.value}set shadeMultiplyTexture(e){this.uniforms.shadeMultiplyTexture.value=e}get shadingShiftFactor(){return this.uniforms.shadingShiftFactor.value}set shadingShiftFactor(e){this.uniforms.shadingShiftFactor.value=e}get shadingShiftTexture(){return this.uniforms.shadingShiftTexture.value}set shadingShiftTexture(e){this.uniforms.shadingShiftTexture.value=e}get shadingShiftTextureScale(){return this.uniforms.shadingShiftTextureScale.value}set shadingShiftTextureScale(e){this.uniforms.shadingShiftTextureScale.value=e}get shadingToonyFactor(){return this.uniforms.shadingToonyFactor.value}set shadingToonyFactor(e){this.uniforms.shadingToonyFactor.value=e}get giEqualizationFactor(){return this.uniforms.giEqualizationFactor.value}set giEqualizationFactor(e){this.uniforms.giEqualizationFactor.value=e}get matcapFactor(){return this.uniforms.matcapFactor.value}set matcapFactor(e){this.uniforms.matcapFactor.value=e}get matcapTexture(){return this.uniforms.matcapTexture.value}set matcapTexture(e){this.uniforms.matcapTexture.value=e}get parametricRimColorFactor(){return this.uniforms.parametricRimColorFactor.value}set parametricRimColorFactor(e){this.uniforms.parametricRimColorFactor.value=e}get rimMultiplyTexture(){return this.uniforms.rimMultiplyTexture.value}set rimMultiplyTexture(e){this.uniforms.rimMultiplyTexture.value=e}get rimLightingMixFactor(){return this.uniforms.rimLightingMixFactor.value}set rimLightingMixFactor(e){this.uniforms.rimLightingMixFactor.value=e}get parametricRimFresnelPowerFactor(){return this.uniforms.parametricRimFresnelPowerFactor.value}set parametricRimFresnelPowerFactor(e){this.uniforms.parametricRimFresnelPowerFactor.value=e}get parametricRimLiftFactor(){return this.uniforms.parametricRimLiftFactor.value}set parametricRimLiftFactor(e){this.uniforms.parametricRimLiftFactor.value=e}get outlineWidthMultiplyTexture(){return this.uniforms.outlineWidthMultiplyTexture.value}set outlineWidthMultiplyTexture(e){this.uniforms.outlineWidthMultiplyTexture.value=e}get outlineWidthFactor(){return this.uniforms.outlineWidthFactor.value}set outlineWidthFactor(e){this.uniforms.outlineWidthFactor.value=e}get outlineColorFactor(){return this.uniforms.outlineColorFactor.value}set outlineColorFactor(e){this.uniforms.outlineColorFactor.value=e}get outlineLightingMixFactor(){return this.uniforms.outlineLightingMixFactor.value}set outlineLightingMixFactor(e){this.uniforms.outlineLightingMixFactor.value=e}get uvAnimationMaskTexture(){return this.uniforms.uvAnimationMaskTexture.value}set uvAnimationMaskTexture(e){this.uniforms.uvAnimationMaskTexture.value=e}get uvAnimationScrollXOffset(){return this.uniforms.uvAnimationScrollXOffset.value}set uvAnimationScrollXOffset(e){this.uniforms.uvAnimationScrollXOffset.value=e}get uvAnimationScrollYOffset(){return this.uniforms.uvAnimationScrollYOffset.value}set uvAnimationScrollYOffset(e){this.uniforms.uvAnimationScrollYOffset.value=e}get uvAnimationRotationPhase(){return this.uniforms.uvAnimationRotationPhase.value}set uvAnimationRotationPhase(e){this.uniforms.uvAnimationRotationPhase.value=e}get ignoreVertexColor(){return this._ignoreVertexColor}set ignoreVertexColor(e){this._ignoreVertexColor=e,this.needsUpdate=!0}get v0CompatShade(){return this._v0CompatShade}set v0CompatShade(e){this._v0CompatShade=e,this.needsUpdate=!0}get debugMode(){return this._debugMode}set debugMode(e){this._debugMode=e,this.needsUpdate=!0}get outlineWidthMode(){return this._outlineWidthMode}set outlineWidthMode(e){this._outlineWidthMode=e,this.needsUpdate=!0}get isOutline(){return this._isOutline}set isOutline(e){this._isOutline=e,this.needsUpdate=!0}get isMToonMaterial(){return!0}update(e){this._uploadUniformsWorkaround(),this._updateUVAnimation(e)}copy(e){return super.copy(e),this.map=e.map,this.normalMap=e.normalMap,this.emissiveMap=e.emissiveMap,this.shadeMultiplyTexture=e.shadeMultiplyTexture,this.shadingShiftTexture=e.shadingShiftTexture,this.matcapTexture=e.matcapTexture,this.rimMultiplyTexture=e.rimMultiplyTexture,this.outlineWidthMultiplyTexture=e.outlineWidthMultiplyTexture,this.uvAnimationMaskTexture=e.uvAnimationMaskTexture,this.normalMapType=e.normalMapType,this.uvAnimationScrollXSpeedFactor=e.uvAnimationScrollXSpeedFactor,this.uvAnimationScrollYSpeedFactor=e.uvAnimationScrollYSpeedFactor,this.uvAnimationRotationSpeedFactor=e.uvAnimationRotationSpeedFactor,this.ignoreVertexColor=e.ignoreVertexColor,this.v0CompatShade=e.v0CompatShade,this.debugMode=e.debugMode,this.outlineWidthMode=e.outlineWidthMode,this.isOutline=e.isOutline,this.needsUpdate=!0,this}_updateUVAnimation(e){this.uniforms.uvAnimationScrollXOffset.value+=e*this.uvAnimationScrollXSpeedFactor,this.uniforms.uvAnimationScrollYOffset.value+=e*this.uvAnimationScrollYSpeedFactor,this.uniforms.uvAnimationRotationPhase.value+=e*this.uvAnimationRotationSpeedFactor,this.uniforms.alphaTest.value=this.alphaTest,this.uniformsNeedUpdate=!0}_uploadUniformsWorkaround(){this.uniforms.opacity.value=this.opacity,this._updateTextureMatrix(this.uniforms.map,this.uniforms.mapUvTransform),this._updateTextureMatrix(this.uniforms.normalMap,this.uniforms.normalMapUvTransform),this._updateTextureMatrix(this.uniforms.emissiveMap,this.uniforms.emissiveMapUvTransform),this._updateTextureMatrix(this.uniforms.shadeMultiplyTexture,this.uniforms.shadeMultiplyTextureUvTransform),this._updateTextureMatrix(this.uniforms.shadingShiftTexture,this.uniforms.shadingShiftTextureUvTransform),this._updateTextureMatrix(this.uniforms.matcapTexture,this.uniforms.matcapTextureUvTransform),this._updateTextureMatrix(this.uniforms.rimMultiplyTexture,this.uniforms.rimMultiplyTextureUvTransform),this._updateTextureMatrix(this.uniforms.outlineWidthMultiplyTexture,this.uniforms.outlineWidthMultiplyTextureUvTransform),this._updateTextureMatrix(this.uniforms.uvAnimationMaskTexture,this.uniforms.uvAnimationMaskTextureUvTransform),this.uniformsNeedUpdate=!0}_generateDefines(){let e=parseInt(Zn,10),t=this.outlineWidthMultiplyTexture!==null,n=this.map!==null||this.normalMap!==null||this.emissiveMap!==null||this.shadeMultiplyTexture!==null||this.shadingShiftTexture!==null||this.rimMultiplyTexture!==null||this.uvAnimationMaskTexture!==null;return{THREE_VRM_THREE_REVISION:e,OUTLINE:this._isOutline,MTOON_USE_UV:t||n,MTOON_UVS_VERTEX_ONLY:t&&!n,V0_COMPAT_SHADE:this._v0CompatShade,USE_SHADEMULTIPLYTEXTURE:this.shadeMultiplyTexture!==null,USE_SHADINGSHIFTTEXTURE:this.shadingShiftTexture!==null,USE_MATCAPTEXTURE:this.matcapTexture!==null,USE_RIMMULTIPLYTEXTURE:this.rimMultiplyTexture!==null,USE_OUTLINEWIDTHMULTIPLYTEXTURE:this._isOutline&&this.outlineWidthMultiplyTexture!==null,USE_UVANIMATIONMASKTEXTURE:this.uvAnimationMaskTexture!==null,IGNORE_VERTEX_COLOR:this._ignoreVertexColor===!0,DEBUG_NORMAL:this._debugMode==="normal",DEBUG_LITSHADERATE:this._debugMode==="litShadeRate",DEBUG_UV:this._debugMode==="uv",OUTLINE_WIDTH_SCREEN:this._isOutline&&this._outlineWidthMode===rm.ScreenCoordinates}}_updateTextureMatrix(e,t){if(e.value){if(e.value.matrixAutoUpdate)e.value.updateMatrix();t.value.copy(e.value.matrix)}}},US=new Set(["1.0","1.0-beta"]),Am=class e{get name(){return e.EXTENSION_NAME}constructor(t,n={}){var i,s,r,o;this.parser=t,this.materialType=(i=n.materialType)!=null?i:NS,this.renderOrderOffset=(s=n.renderOrderOffset)!=null?s:0,this.v0CompatShade=(r=n.v0CompatShade)!=null?r:!1,this.debugMode=(o=n.debugMode)!=null?o:"none",this._mToonMaterialSet=new Set}beforeRoot(){return Os(this,null,function*(){this._removeUnlitExtensionIfMToonExists()})}afterRoot(t){return Os(this,null,function*(){t.userData.vrmMToonMaterials=Array.from(this._mToonMaterialSet)})}getMaterialType(t){if(this._getMToonExtension(t))return this.materialType;return null}extendMaterialParams(t,n){let i=this._getMToonExtension(t);if(i)return this._extendMaterialParams(i,n);return null}loadMesh(t){return Os(this,null,function*(){var n;let i=this.parser,r=(n=i.json.meshes)==null?void 0:n[t];if(r==null)throw Error(`MToonMaterialLoaderPlugin: Attempt to use meshes[${t}] of glTF but the mesh doesn't exist`);let o=r.primitives,a=yield i.loadMesh(t);if(o.length===1){let l=a,c=o[0].material;if(c!=null)this._setupPrimitive(l,c)}else{let l=a;for(let c=0;c<o.length;c++){let u=l.children[c],h=o[c].material;if(h!=null)this._setupPrimitive(u,h)}}return a})}_removeUnlitExtensionIfMToonExists(){let i=this.parser.json.materials;i==null||i.map((s,r)=>{var o;if(this._getMToonExtension(r)&&((o=s.extensions)==null?void 0:o.KHR_materials_unlit))delete s.extensions.KHR_materials_unlit})}_getMToonExtension(t){var n,i;let o=(n=this.parser.json.materials)==null?void 0:n[t];if(o==null){console.warn(`MToonMaterialLoaderPlugin: Attempt to use materials[${t}] of glTF but the material doesn't exist`);return}let a=(i=o.extensions)==null?void 0:i[e.EXTENSION_NAME];if(a==null)return;let l=a.specVersion;if(!US.has(l)){console.warn(`MToonMaterialLoaderPlugin: Unknown ${e.EXTENSION_NAME} specVersion "${l}"`);return}return a}_extendMaterialParams(t,n){return Os(this,null,function*(){var i;delete n.metalness,delete n.roughness;let s=new RS(this.parser,n);s.assignPrimitive("transparentWithZWrite",t.transparentWithZWrite),s.assignColor("shadeColorFactor",t.shadeColorFactor),s.assignTexture("shadeMultiplyTexture",t.shadeMultiplyTexture,!0),s.assignPrimitive("shadingShiftFactor",t.shadingShiftFactor),s.assignTexture("shadingShiftTexture",t.shadingShiftTexture,!0),s.assignPrimitive("shadingShiftTextureScale",(i=t.shadingShiftTexture)==null?void 0:i.scale),s.assignPrimitive("shadingToonyFactor",t.shadingToonyFactor),s.assignPrimitive("giEqualizationFactor",t.giEqualizationFactor),s.assignColor("matcapFactor",t.matcapFactor),s.assignTexture("matcapTexture",t.matcapTexture,!0),s.assignColor("parametricRimColorFactor",t.parametricRimColorFactor),s.assignTexture("rimMultiplyTexture",t.rimMultiplyTexture,!0),s.assignPrimitive("rimLightingMixFactor",t.rimLightingMixFactor),s.assignPrimitive("parametricRimFresnelPowerFactor",t.parametricRimFresnelPowerFactor),s.assignPrimitive("parametricRimLiftFactor",t.parametricRimLiftFactor),s.assignPrimitive("outlineWidthMode",t.outlineWidthMode),s.assignPrimitive("outlineWidthFactor",t.outlineWidthFactor),s.assignTexture("outlineWidthMultiplyTexture",t.outlineWidthMultiplyTexture,!1),s.assignColor("outlineColorFactor",t.outlineColorFactor),s.assignPrimitive("outlineLightingMixFactor",t.outlineLightingMixFactor),s.assignTexture("uvAnimationMaskTexture",t.uvAnimationMaskTexture,!1),s.assignPrimitive("uvAnimationScrollXSpeedFactor",t.uvAnimationScrollXSpeedFactor),s.assignPrimitive("uvAnimationScrollYSpeedFactor",t.uvAnimationScrollYSpeedFactor),s.assignPrimitive("uvAnimationRotationSpeedFactor",t.uvAnimationRotationSpeedFactor),s.assignPrimitive("v0CompatShade",this.v0CompatShade),s.assignPrimitive("debugMode",this.debugMode),yield s.pending})}_setupPrimitive(t,n){let i=this._getMToonExtension(n);if(i){let s=this._parseRenderOrder(i);t.renderOrder=s+this.renderOrderOffset,this._generateOutline(t),this._addToMaterialSet(t);return}}_shouldGenerateOutline(t){return typeof t.outlineWidthMode==="string"&&t.outlineWidthMode!=="none"&&typeof t.outlineWidthFactor==="number"&&t.outlineWidthFactor>0}_generateOutline(t){let n=t.material;if(!(n instanceof _n))return;if(!this._shouldGenerateOutline(n))return;t.material=[n];let i=n.clone();i.name+=" (Outline)",i.isOutline=!0,i.side=dn,t.material.push(i);let s=t.geometry,r=s.index?s.index.count:s.attributes.position.count/3;s.addGroup(0,r,0),s.addGroup(0,r,1)}_addToMaterialSet(t){let n=t.material,i=new Set;if(Array.isArray(n))n.forEach((s)=>i.add(s));else i.add(n);for(let s of i)this._mToonMaterialSet.add(s)}_parseRenderOrder(t){var n;return(t.transparentWithZWrite?0:19)+((n=t.renderQueueOffsetNumber)!=null?n:0)}};Am.EXTENSION_NAME="VRMC_materials_mtoon";var DS=Am,OS=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())}),Rm=class e{get name(){return e.EXTENSION_NAME}constructor(t){this.parser=t}extendMaterialParams(t,n){return OS(this,null,function*(){let i=this._getHDREmissiveMultiplierExtension(t);if(i==null)return;console.warn("VRMMaterialsHDREmissiveMultiplierLoaderPlugin: `VRMC_materials_hdr_emissiveMultiplier` is archived. Use `KHR_materials_emissive_strength` instead.");let s=i.emissiveMultiplier;n.emissiveIntensity=s})}_getHDREmissiveMultiplierExtension(t){var n,i;let o=(n=this.parser.json.materials)==null?void 0:n[t];if(o==null){console.warn(`VRMMaterialsHDREmissiveMultiplierLoaderPlugin: Attempt to use materials[${t}] of glTF but the material doesn't exist`);return}let a=(i=o.extensions)==null?void 0:i[e.EXTENSION_NAME];if(a==null)return;return a}};Rm.EXTENSION_NAME="VRMC_materials_hdr_emissiveMultiplier";var FS=Rm,{defineProperty:BS,defineProperties:HS,getOwnPropertyDescriptors:kS,getOwnPropertySymbols:om}=Object,zS=Object.prototype.hasOwnProperty,VS=Object.prototype.propertyIsEnumerable,am=(e,t,n)=>(t in e)?BS(e,t,{enumerable:!0,configurable:!0,writable:!0,value:n}):e[t]=n,fi=(e,t)=>{for(var n in t||(t={}))if(zS.call(t,n))am(e,n,t[n]);if(om){for(var n of om(t))if(VS.call(t,n))am(e,n,t[n])}return e},lm=(e,t)=>HS(e,kS(t)),GS=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())});function br(e){return Math.pow(e,2.2)}var WS=class{get name(){return"VRMMaterialsV0CompatPlugin"}constructor(e){var t;this.parser=e,this._renderQueueMapTransparent=new Map,this._renderQueueMapTransparentZWrite=new Map;let n=this.parser.json;if(n.extensionsUsed=(t=n.extensionsUsed)!=null?t:[],n.extensionsUsed.indexOf("KHR_texture_transform")===-1)n.extensionsUsed.push("KHR_texture_transform")}beforeRoot(){return GS(this,null,function*(){var e;let t=this.parser.json,n=(e=t.extensions)==null?void 0:e.VRM,i=n==null?void 0:n.materialProperties;if(!i)return;this._populateRenderQueueMap(i),i.forEach((s,r)=>{var o,a;let l=(o=t.materials)==null?void 0:o[r];if(l==null){console.warn(`VRMMaterialsV0CompatPlugin: Attempt to use materials[${r}] of glTF but the material doesn't exist`);return}if(s.shader==="VRM/MToon"){let c=this._parseV0MToonProperties(s,l);t.materials[r]=c}else if((a=s.shader)==null?void 0:a.startsWith("VRM/Unlit")){let c=this._parseV0UnlitProperties(s,l);t.materials[r]=c}else if(s.shader==="VRM_USE_GLTFSHADER");else console.warn(`VRMMaterialsV0CompatPlugin: Unknown shader: ${s.shader}`)})})}_parseV0MToonProperties(e,t){var n,i,s,r,o,a,l,c,u,h,d,f,p,g,m,_,E,b,M,T,S,x,y,C,N,P,O,Z,I,J,z,B,ae,X,G,se,Me,ee,te,Ee,Pe,Ue,we,ut,je,We,lt,Ke,xt,St,kt,Vt,Ct,Tt,Ot;let zt=(i=(n=e.keywordMap)==null?void 0:n._ALPHABLEND_ON)!=null?i:!1,D=((s=e.floatProperties)==null?void 0:s._ZWrite)===1&&zt,Ht=this._v0ParseRenderQueue(e),nt=(o=(r=e.keywordMap)==null?void 0:r._ALPHATEST_ON)!=null?o:!1,At=zt?"BLEND":nt?"MASK":"OPAQUE",j=nt?(l=(a=e.floatProperties)==null?void 0:a._Cutoff)!=null?l:0.5:void 0,le=((u=(c=e.floatProperties)==null?void 0:c._CullMode)!=null?u:2)===0,de=this._portTextureTransform(e),_t=((d=(h=e.vectorProperties)==null?void 0:h._Color)!=null?d:[1,1,1,1]).map((ds,Lt)=>Lt===3?ds:br(ds)),R=(f=e.textureProperties)==null?void 0:f._MainTex,v=R!=null?{index:R,extensions:fi({},de)}:void 0,F=(g=(p=e.floatProperties)==null?void 0:p._BumpScale)!=null?g:1,ie=(m=e.textureProperties)==null?void 0:m._BumpMap,ne=ie!=null?{index:ie,scale:F,extensions:fi({},de)}:void 0,ce=((E=(_=e.vectorProperties)==null?void 0:_._EmissionColor)!=null?E:[0,0,0,1]).map(br),he=(b=e.textureProperties)==null?void 0:b._EmissionMap,Y=he!=null?{index:he,extensions:fi({},de)}:void 0,Q=((T=(M=e.vectorProperties)==null?void 0:M._ShadeColor)!=null?T:[0.97,0.81,0.86,1]).map(br),re=(S=e.textureProperties)==null?void 0:S._ShadeTexture,L=re!=null?{index:re,extensions:fi({},de)}:void 0,K=(y=(x=e.floatProperties)==null?void 0:x._ShadeShift)!=null?y:0,k=(N=(C=e.floatProperties)==null?void 0:C._ShadeToony)!=null?N:0.9;k=Ge.lerp(k,1,0.5+0.5*K),K=-K-(1-k);let oe=(O=(P=e.floatProperties)==null?void 0:P._IndirectLightIntensity)!=null?O:0.1,ue=oe?1-oe:void 0,pe=(Z=e.textureProperties)==null?void 0:Z._SphereAdd,De=pe!=null?[1,1,1]:void 0,Ne=pe!=null?{index:pe}:void 0,ve=(J=(I=e.floatProperties)==null?void 0:I._RimLightingMix)!=null?J:0,Ae=(z=e.textureProperties)==null?void 0:z._RimTexture,Qe=Ae!=null?{index:Ae,extensions:fi({},de)}:void 0,ye=((ae=(B=e.vectorProperties)==null?void 0:B._RimColor)!=null?ae:[0,0,0,1]).map(br),Je=(G=(X=e.floatProperties)==null?void 0:X._RimFresnelPower)!=null?G:1,V=(Me=(se=e.floatProperties)==null?void 0:se._RimLift)!=null?Me:0,fe=["none","worldCoordinates","screenCoordinates"][(te=(ee=e.floatProperties)==null?void 0:ee._OutlineWidthMode)!=null?te:0],qe=(Pe=(Ee=e.floatProperties)==null?void 0:Ee._OutlineWidth)!=null?Pe:0;qe=0.01*qe;let ct=(Ue=e.textureProperties)==null?void 0:Ue._OutlineWidthTexture,Ft=ct!=null?{index:ct,extensions:fi({},de)}:void 0,Ye=((ut=(we=e.vectorProperties)==null?void 0:we._OutlineColor)!=null?ut:[0,0,0]).map(br),et=((We=(je=e.floatProperties)==null?void 0:je._OutlineColorMode)!=null?We:0)===1?(Ke=(lt=e.floatProperties)==null?void 0:lt._OutlineLightingMix)!=null?Ke:1:0,gt=(xt=e.textureProperties)==null?void 0:xt._UvAnimMaskTexture,qt=gt!=null?{index:gt,extensions:fi({},de)}:void 0,bn=(kt=(St=e.floatProperties)==null?void 0:St._UvAnimScrollX)!=null?kt:0,gi=(Ct=(Vt=e.floatProperties)==null?void 0:Vt._UvAnimScrollY)!=null?Ct:0;if(gi!=null)gi=-gi;let Vs=(Ot=(Tt=e.floatProperties)==null?void 0:Tt._UvAnimRotation)!=null?Ot:0,_i={specVersion:"1.0",transparentWithZWrite:D,renderQueueOffsetNumber:Ht,shadeColorFactor:Q,shadeMultiplyTexture:L,shadingShiftFactor:K,shadingToonyFactor:k,giEqualizationFactor:ue,matcapFactor:De,matcapTexture:Ne,rimLightingMixFactor:ve,rimMultiplyTexture:Qe,parametricRimColorFactor:ye,parametricRimFresnelPowerFactor:Je,parametricRimLiftFactor:V,outlineWidthMode:fe,outlineWidthFactor:qe,outlineWidthMultiplyTexture:Ft,outlineColorFactor:Ye,outlineLightingMixFactor:et,uvAnimationMaskTexture:qt,uvAnimationScrollXSpeedFactor:bn,uvAnimationScrollYSpeedFactor:gi,uvAnimationRotationSpeedFactor:Vs};return lm(fi({},t),{pbrMetallicRoughness:{baseColorFactor:_t,baseColorTexture:v},normalTexture:ne,emissiveTexture:Y,emissiveFactor:ce,alphaMode:At,alphaCutoff:j,doubleSided:le,extensions:{VRMC_materials_mtoon:_i}})}_parseV0UnlitProperties(e,t){var n,i,s,r,o;let a=e.shader==="VRM/UnlitTransparentZWrite",l=e.shader==="VRM/UnlitTransparent"||a,c=this._v0ParseRenderQueue(e),u=e.shader==="VRM/UnlitCutout",h=l?"BLEND":u?"MASK":"OPAQUE",d=u?(i=(n=e.floatProperties)==null?void 0:n._Cutoff)!=null?i:0.5:void 0,f=this._portTextureTransform(e),p=((r=(s=e.vectorProperties)==null?void 0:s._Color)!=null?r:[1,1,1,1]).map(br),g=(o=e.textureProperties)==null?void 0:o._MainTex,m=g!=null?{index:g,extensions:fi({},f)}:void 0,_={specVersion:"1.0",transparentWithZWrite:a,renderQueueOffsetNumber:c,shadeColorFactor:p,shadeMultiplyTexture:m};return lm(fi({},t),{pbrMetallicRoughness:{baseColorFactor:p,baseColorTexture:m},alphaMode:h,alphaCutoff:d,extensions:{VRMC_materials_mtoon:_}})}_portTextureTransform(e){var t,n,i,s,r;let o=(t=e.vectorProperties)==null?void 0:t._MainTex;if(o==null)return{};let a=[(n=o==null?void 0:o[0])!=null?n:0,(i=o==null?void 0:o[1])!=null?i:0],l=[(s=o==null?void 0:o[2])!=null?s:1,(r=o==null?void 0:o[3])!=null?r:1];return a[1]=1-l[1]-a[1],{KHR_texture_transform:{offset:a,scale:l}}}_v0ParseRenderQueue(e){var t,n;let i=e.shader==="VRM/UnlitTransparentZWrite",s=((t=e.keywordMap)==null?void 0:t._ALPHABLEND_ON)!=null||e.shader==="VRM/UnlitTransparent"||i,r=((n=e.floatProperties)==null?void 0:n._ZWrite)===1||i,o=0;if(s){let a=e.renderQueue;if(a!=null)if(r)o=this._renderQueueMapTransparentZWrite.get(a);else o=this._renderQueueMapTransparent.get(a)}return o}_populateRenderQueueMap(e){let t=new Set,n=new Set;if(e.forEach((i)=>{var s,r;let o=i.shader==="VRM/UnlitTransparentZWrite",a=((s=i.keywordMap)==null?void 0:s._ALPHABLEND_ON)!=null||i.shader==="VRM/UnlitTransparent"||o,l=((r=i.floatProperties)==null?void 0:r._ZWrite)===1||o;if(a){let c=i.renderQueue;if(c!=null)if(l)n.add(c);else t.add(c)}}),t.size>10)console.warn(`VRMMaterialsV0CompatPlugin: This VRM uses ${t.size} render queues for Transparent materials while VRM 1.0 only supports up to 10 render queues. The model might not be rendered correctly.`);if(n.size>10)console.warn(`VRMMaterialsV0CompatPlugin: This VRM uses ${n.size} render queues for TransparentZWrite materials while VRM 1.0 only supports up to 10 render queues. The model might not be rendered correctly.`);Array.from(t).sort().forEach((i,s)=>{let r=Math.min(Math.max(s-t.size+1,-9),0);this._renderQueueMapTransparent.set(i,r)}),Array.from(n).sort().forEach((i,s)=>{let r=Math.min(Math.max(s,0),9);this._renderQueueMapTransparentZWrite.set(i,r)})}},cm=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())}),us=new A,Au=class extends wt{constructor(e){super();this._attrPosition=new Be(new Float32Array([0,0,0,0,0,0]),3),this._attrPosition.setUsage(Fc);let t=new $e;t.setAttribute("position",this._attrPosition);let n=new fn({color:16711935,depthTest:!1,depthWrite:!1});this._line=new ns(t,n),this.add(this._line),this.constraint=e}updateMatrixWorld(e){if(us.setFromMatrixPosition(this.constraint.destination.matrixWorld),this._attrPosition.setXYZ(0,us.x,us.y,us.z),this.constraint.source)us.setFromMatrixPosition(this.constraint.source.matrixWorld);this._attrPosition.setXYZ(1,us.x,us.y,us.z),this._attrPosition.needsUpdate=!0,super.updateMatrixWorld(e)}};function um(e,t){return t.set(e.elements[12],e.elements[13],e.elements[14])}var XS=new A,qS=new A;function YS(e,t){return e.decompose(XS,t,qS),t}function Ka(e){if(e.invert)e.invert();else e.inverse();return e}var Wu=class{constructor(e,t){this.destination=e,this.source=t,this.weight=1}},ZS=new A,$S=new A,jS=new A,KS=new _e,JS=new _e,QS=new _e,eE=class extends Wu{get aimAxis(){return this._aimAxis}set aimAxis(e){this._aimAxis=e,this._v3AimAxis.set(e==="PositiveX"?1:e==="NegativeX"?-1:0,e==="PositiveY"?1:e==="NegativeY"?-1:0,e==="PositiveZ"?1:e==="NegativeZ"?-1:0)}get dependencies(){let e=new Set([this.source]);if(this.destination.parent)e.add(this.destination.parent);return e}constructor(e,t){super(e,t);this._aimAxis="PositiveX",this._v3AimAxis=new A(1,0,0),this._dstRestQuat=new _e}setInitState(){this._dstRestQuat.copy(this.destination.quaternion)}update(){this.destination.updateWorldMatrix(!0,!1),this.source.updateWorldMatrix(!0,!1);let e=KS.identity(),t=JS.identity();if(this.destination.parent)YS(this.destination.parent.matrixWorld,e),Ka(t.copy(e));let n=ZS.copy(this._v3AimAxis).applyQuaternion(this._dstRestQuat).applyQuaternion(e),i=um(this.source.matrixWorld,$S).sub(um(this.destination.matrixWorld,jS)).normalize(),s=QS.setFromUnitVectors(n,i).premultiply(t).multiply(e).multiply(this._dstRestQuat);this.destination.quaternion.copy(this._dstRestQuat).slerp(s,this.weight)}};function tE(e,t){let n=[e],i=e.parent;while(i!==null)n.unshift(i),i=i.parent;n.forEach((s)=>{t(s)})}var nE=class{constructor(){this._constraints=new Set,this._objectConstraintsMap=new Map}get constraints(){return this._constraints}addConstraint(e){this._constraints.add(e);let t=this._objectConstraintsMap.get(e.destination);if(t==null)t=new Set,this._objectConstraintsMap.set(e.destination,t);t.add(e)}deleteConstraint(e){this._constraints.delete(e),this._objectConstraintsMap.get(e.destination).delete(e)}setInitState(){let e=new Set,t=new Set;for(let n of this._constraints)this._processConstraint(n,e,t,(i)=>i.setInitState())}update(){let e=new Set,t=new Set;for(let n of this._constraints)this._processConstraint(n,e,t,(i)=>i.update())}_processConstraint(e,t,n,i){if(n.has(e))return;if(t.has(e))throw Error("VRMNodeConstraintManager: Circular dependency detected while updating constraints");t.add(e);let s=e.dependencies;for(let r of s)tE(r,(o)=>{let a=this._objectConstraintsMap.get(o);if(a)for(let l of a)this._processConstraint(l,t,n,i)});i(e),n.add(e)}},iE=new _e,sE=new _e,rE=class extends Wu{get dependencies(){return new Set([this.source])}constructor(e,t){super(e,t);this._dstRestQuat=new _e,this._invSrcRestQuat=new _e}setInitState(){this._dstRestQuat.copy(this.destination.quaternion),Ka(this._invSrcRestQuat.copy(this.source.quaternion))}update(){let e=iE.copy(this._invSrcRestQuat).multiply(this.source.quaternion),t=sE.copy(this._dstRestQuat).multiply(e);this.destination.quaternion.copy(this._dstRestQuat).slerp(t,this.weight)}},oE=new A,aE=new _e,lE=new _e,cE=class extends Wu{get rollAxis(){return this._rollAxis}set rollAxis(e){this._rollAxis=e,this._v3RollAxis.set(e==="X"?1:0,e==="Y"?1:0,e==="Z"?1:0)}get dependencies(){return new Set([this.source])}constructor(e,t){super(e,t);this._rollAxis="X",this._v3RollAxis=new A(1,0,0),this._dstRestQuat=new _e,this._invDstRestQuat=new _e,this._invSrcRestQuatMulDstRestQuat=new _e}setInitState(){this._dstRestQuat.copy(this.destination.quaternion),Ka(this._invDstRestQuat.copy(this._dstRestQuat)),Ka(this._invSrcRestQuatMulDstRestQuat.copy(this.source.quaternion)).multiply(this._dstRestQuat)}update(){let e=aE.copy(this._invDstRestQuat).multiply(this.source.quaternion).multiply(this._invSrcRestQuatMulDstRestQuat),t=oE.copy(this._v3RollAxis).applyQuaternion(e),i=lE.setFromUnitVectors(t,this._v3RollAxis).premultiply(this._dstRestQuat).multiply(e);this.destination.quaternion.copy(this._dstRestQuat).slerp(i,this.weight)}},uE=new Set(["1.0","1.0-beta"]),Cm=class e{get name(){return e.EXTENSION_NAME}constructor(t,n){this.parser=t,this.helperRoot=n==null?void 0:n.helperRoot}afterRoot(t){return cm(this,null,function*(){t.userData.vrmNodeConstraintManager=yield this._import(t)})}_import(t){return cm(this,null,function*(){var n;let i=this.parser.json;if(((n=i.extensionsUsed)==null?void 0:n.indexOf(e.EXTENSION_NAME))===-1)return null;let r=new nE,o=yield this.parser.getDependencies("node");return o.forEach((a,l)=>{var c;let u=i.nodes[l],h=(c=u==null?void 0:u.extensions)==null?void 0:c[e.EXTENSION_NAME];if(h==null)return;let d=h.specVersion;if(!uE.has(d)){console.warn(`VRMNodeConstraintLoaderPlugin: Unknown ${e.EXTENSION_NAME} specVersion "${d}"`);return}let f=h.constraint;if(f.roll!=null){let p=this._importRollConstraint(a,o,f.roll);r.addConstraint(p)}else if(f.aim!=null){let p=this._importAimConstraint(a,o,f.aim);r.addConstraint(p)}else if(f.rotation!=null){let p=this._importRotationConstraint(a,o,f.rotation);r.addConstraint(p)}}),t.scene.updateMatrixWorld(),r.setInitState(),r})}_importRollConstraint(t,n,i){let{source:s,rollAxis:r,weight:o}=i,a=n[s],l=new cE(t,a);if(r!=null)l.rollAxis=r;if(o!=null)l.weight=o;if(this.helperRoot){let c=new Au(l);this.helperRoot.add(c)}return l}_importAimConstraint(t,n,i){let{source:s,aimAxis:r,weight:o}=i,a=n[s],l=new eE(t,a);if(r!=null)l.aimAxis=r;if(o!=null)l.weight=o;if(this.helperRoot){let c=new Au(l);this.helperRoot.add(c)}return l}_importRotationConstraint(t,n,i){let{source:s,weight:r}=i,o=n[s],a=new rE(t,o);if(r!=null)a.weight=r;if(this.helperRoot){let l=new Au(a);this.helperRoot.add(l)}return a}};Cm.EXTENSION_NAME="VRMC_node_constraint";var hE=Cm,Xa=(e,t,n)=>new Promise((i,s)=>{var r=(l)=>{try{a(n.next(l))}catch(c){s(c)}},o=(l)=>{try{a(n.throw(l))}catch(c){s(c)}},a=(l)=>l.done?i(l.value):Promise.resolve(l.value).then(r,o);a((n=n.apply(e,t)).next())}),Xu=class{},Ru=new A,Us=new A,Pm=class extends Xu{get type(){return"capsule"}constructor(e){var t,n,i,s;super();this.offset=(t=e==null?void 0:e.offset)!=null?t:new A(0,0,0),this.tail=(n=e==null?void 0:e.tail)!=null?n:new A(0,0,0),this.radius=(i=e==null?void 0:e.radius)!=null?i:0,this.inside=(s=e==null?void 0:e.inside)!=null?s:!1}calculateCollision(e,t,n,i){Ru.setFromMatrixPosition(e),Us.subVectors(this.tail,this.offset).applyMatrix4(e),Us.sub(Ru);let s=Us.lengthSq();i.copy(t).sub(Ru);let r=Us.dot(i);if(r<=0);else if(s<=r)i.sub(Us);else Us.multiplyScalar(r/s),i.sub(Us);let o=i.length(),a=this.inside?this.radius-n-o:o-n-this.radius;if(a<0){if(i.multiplyScalar(1/o),this.inside)i.negate()}return a}},Cu=new A,hm=new ze,Im=class extends Xu{get type(){return"plane"}constructor(e){var t,n;super();this.offset=(t=e==null?void 0:e.offset)!=null?t:new A(0,0,0),this.normal=(n=e==null?void 0:e.normal)!=null?n:new A(0,0,1)}calculateCollision(e,t,n,i){i.setFromMatrixPosition(e),i.negate().add(t),hm.getNormalMatrix(e),Cu.copy(this.normal).applyNormalMatrix(hm).normalize();let s=i.dot(Cu)-n;return i.copy(Cu),s}},dE=new A,Lm=class extends Xu{get type(){return"sphere"}constructor(e){var t,n,i;super();this.offset=(t=e==null?void 0:e.offset)!=null?t:new A(0,0,0),this.radius=(n=e==null?void 0:e.radius)!=null?n:0,this.inside=(i=e==null?void 0:e.inside)!=null?i:!1}calculateCollision(e,t,n,i){i.subVectors(t,dE.setFromMatrixPosition(e));let s=i.length(),r=this.inside?this.radius-n-s:s-n-this.radius;if(r<0){if(i.multiplyScalar(1/s),this.inside)i.negate()}return r}},pi=new A,fE=class extends $e{constructor(e){super();this.worldScale=1,this._currentRadius=0,this._currentOffset=new A,this._currentTail=new A,this._shape=e,this._attrPos=new Be(new Float32Array(396),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Be(new Uint16Array(264),1),this.setIndex(this._attrIndex),this._buildIndex(),this.update()}update(){let e=!1,t=this._shape.radius/this.worldScale;if(this._currentRadius!==t)this._currentRadius=t,e=!0;if(!this._currentOffset.equals(this._shape.offset))this._currentOffset.copy(this._shape.offset),e=!0;let n=pi.copy(this._shape.tail).divideScalar(this.worldScale);if(this._currentTail.distanceToSquared(n)>0.0000000001)this._currentTail.copy(n),e=!0;if(e)this._buildPosition()}_buildPosition(){pi.copy(this._currentTail).sub(this._currentOffset);let e=pi.length()/this._currentRadius;for(let i=0;i<=16;i++){let s=i/16*Math.PI;this._attrPos.setXYZ(i,-Math.sin(s),-Math.cos(s),0),this._attrPos.setXYZ(17+i,e+Math.sin(s),Math.cos(s),0),this._attrPos.setXYZ(34+i,-Math.sin(s),0,-Math.cos(s)),this._attrPos.setXYZ(51+i,e+Math.sin(s),0,Math.cos(s))}for(let i=0;i<32;i++){let s=i/16*Math.PI;this._attrPos.setXYZ(68+i,0,Math.sin(s),Math.cos(s)),this._attrPos.setXYZ(100+i,e,Math.sin(s),Math.cos(s))}let t=Math.atan2(pi.y,Math.sqrt(pi.x*pi.x+pi.z*pi.z)),n=-Math.atan2(pi.z,pi.x);this.rotateZ(t),this.rotateY(n),this.scale(this._currentRadius,this._currentRadius,this._currentRadius),this.translate(this._currentOffset.x,this._currentOffset.y,this._currentOffset.z),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<34;e++){let t=(e+1)%34;this._attrIndex.setXY(e*2,e,t),this._attrIndex.setXY(68+e*2,34+e,34+t)}for(let e=0;e<32;e++){let t=(e+1)%32;this._attrIndex.setXY(136+e*2,68+e,68+t),this._attrIndex.setXY(200+e*2,100+e,100+t)}this._attrIndex.needsUpdate=!0}},pE=class extends $e{constructor(e){super();this.worldScale=1,this._currentOffset=new A,this._currentNormal=new A,this._shape=e,this._attrPos=new Be(new Float32Array(18),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Be(new Uint16Array(10),1),this.setIndex(this._attrIndex),this._buildIndex(),this.update()}update(){let e=!1;if(!this._currentOffset.equals(this._shape.offset))this._currentOffset.copy(this._shape.offset),e=!0;if(!this._currentNormal.equals(this._shape.normal))this._currentNormal.copy(this._shape.normal),e=!0;if(e)this._buildPosition()}_buildPosition(){this._attrPos.setXYZ(0,-0.5,-0.5,0),this._attrPos.setXYZ(1,0.5,-0.5,0),this._attrPos.setXYZ(2,0.5,0.5,0),this._attrPos.setXYZ(3,-0.5,0.5,0),this._attrPos.setXYZ(4,0,0,0),this._attrPos.setXYZ(5,0,0,0.25),this.translate(this._currentOffset.x,this._currentOffset.y,this._currentOffset.z),this.lookAt(this._currentNormal),this._attrPos.needsUpdate=!0}_buildIndex(){this._attrIndex.setXY(0,0,1),this._attrIndex.setXY(2,1,2),this._attrIndex.setXY(4,2,3),this._attrIndex.setXY(6,3,0),this._attrIndex.setXY(8,4,5),this._attrIndex.needsUpdate=!0}},mE=class extends $e{constructor(e){super();this.worldScale=1,this._currentRadius=0,this._currentOffset=new A,this._shape=e,this._attrPos=new Be(new Float32Array(288),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Be(new Uint16Array(192),1),this.setIndex(this._attrIndex),this._buildIndex(),this.update()}update(){let e=!1,t=this._shape.radius/this.worldScale;if(this._currentRadius!==t)this._currentRadius=t,e=!0;if(!this._currentOffset.equals(this._shape.offset))this._currentOffset.copy(this._shape.offset),e=!0;if(e)this._buildPosition()}_buildPosition(){for(let e=0;e<32;e++){let t=e/16*Math.PI;this._attrPos.setXYZ(e,Math.cos(t),Math.sin(t),0),this._attrPos.setXYZ(32+e,0,Math.cos(t),Math.sin(t)),this._attrPos.setXYZ(64+e,Math.sin(t),0,Math.cos(t))}this.scale(this._currentRadius,this._currentRadius,this._currentRadius),this.translate(this._currentOffset.x,this._currentOffset.y,this._currentOffset.z),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<32;e++){let t=(e+1)%32;this._attrIndex.setXY(e*2,e,t),this._attrIndex.setXY(64+e*2,32+e,32+t),this._attrIndex.setXY(128+e*2,64+e,64+t)}this._attrIndex.needsUpdate=!0}},gE=new A,Pu=class extends wt{constructor(e){super();if(this.matrixAutoUpdate=!1,this.collider=e,this.collider.shape instanceof Lm)this._geometry=new mE(this.collider.shape);else if(this.collider.shape instanceof Pm)this._geometry=new fE(this.collider.shape);else if(this.collider.shape instanceof Im)this._geometry=new pE(this.collider.shape);else throw Error("VRMSpringBoneColliderHelper: Unknown collider shape type detected");let t=new fn({color:16711935,depthTest:!1,depthWrite:!1});this._line=new Ln(this._geometry,t),this.add(this._line)}dispose(){this._geometry.dispose()}updateMatrixWorld(e){this.collider.updateWorldMatrix(!0,!1),this.matrix.copy(this.collider.matrixWorld);let t=this.matrix.elements;this._geometry.worldScale=gE.set(t[0],t[1],t[2]).length(),this._geometry.update(),super.updateMatrixWorld(e)}},_E=class extends $e{constructor(e){super();this.worldScale=1,this._currentRadius=0,this._currentTail=new A,this._springBone=e,this._attrPos=new Be(new Float32Array(294),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Be(new Uint16Array(194),1),this.setIndex(this._attrIndex),this._buildIndex(),this.update()}update(){let e=!1,t=this._springBone.settings.hitRadius/this.worldScale;if(this._currentRadius!==t)this._currentRadius=t,e=!0;if(!this._currentTail.equals(this._springBone.initialLocalChildPosition))this._currentTail.copy(this._springBone.initialLocalChildPosition),e=!0;if(e)this._buildPosition()}_buildPosition(){for(let e=0;e<32;e++){let t=e/16*Math.PI;this._attrPos.setXYZ(e,Math.cos(t),Math.sin(t),0),this._attrPos.setXYZ(32+e,0,Math.cos(t),Math.sin(t)),this._attrPos.setXYZ(64+e,Math.sin(t),0,Math.cos(t))}this.scale(this._currentRadius,this._currentRadius,this._currentRadius),this.translate(this._currentTail.x,this._currentTail.y,this._currentTail.z),this._attrPos.setXYZ(96,0,0,0),this._attrPos.setXYZ(97,this._currentTail.x,this._currentTail.y,this._currentTail.z),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<32;e++){let t=(e+1)%32;this._attrIndex.setXY(e*2,e,t),this._attrIndex.setXY(64+e*2,32+e,32+t),this._attrIndex.setXY(128+e*2,64+e,64+t)}this._attrIndex.setXY(192,96,97),this._attrIndex.needsUpdate=!0}},xE=new A,yE=class extends wt{constructor(e){super();this.matrixAutoUpdate=!1,this.springBone=e,this._geometry=new _E(this.springBone);let t=new fn({color:16776960,depthTest:!1,depthWrite:!1});this._line=new Ln(this._geometry,t),this.add(this._line)}dispose(){this._geometry.dispose()}updateMatrixWorld(e){this.springBone.bone.updateWorldMatrix(!0,!1),this.matrix.copy(this.springBone.bone.matrixWorld);let t=this.matrix.elements;this._geometry.worldScale=xE.set(t[0],t[1],t[2]).length(),this._geometry.update(),super.updateMatrixWorld(e)}},vE=new A(1,0,0),ME=new A(0,1,0),SE=new A(0,-1,0),Iu=new _e,qu=class{get internalTotalRotationCache(){return this._totalRotationCache}constructor(){this.rotation=new _e,this._totalRotationCache=new _e,this._totalRotationInvCache=new _e}internalPrecalcRotation(e,t){if(t.equals(SE))Iu.setFromAxisAngle(vE,Math.PI);else Iu.setFromUnitVectors(ME,t);this._totalRotationCache.copy(e).multiply(Iu).multiply(this.rotation),this._totalRotationInvCache.copy(this._totalRotationCache).invert()}},EE=Math.sqrt(Number.EPSILON),Nm=class extends qu{constructor(e){var t,n;super();this.angle=Ge.clamp((t=e==null?void 0:e.angle)!=null?t:Math.PI,0,Math.PI),this.rotation=(n=e==null?void 0:e.rotation)!=null?n:new _e}calculateLimit(e){e.applyQuaternion(this._totalRotationInvCache);let t=Math.cos(this.angle),n=!1;if(e.y<t){n=!0;let i=1-e.y*e.y;if(i<EE)e.x=0,e.z=Math.sqrt(1-t*t);else{let s=Math.sqrt((1-t*t)/i);e.x*=s,e.z*=s}e.y=t}return e.applyQuaternion(this._totalRotationCache),n}},$a=4,xn=4*$a,bE=class extends $e{constructor(e){super();this._limit=e,this._currentAngle=e.angle,this._attrPos=new Be(new Float32Array(3*(xn+1)),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Be(new Uint16Array(2*(xn+4)),1),this.setIndex(this._attrIndex),this._buildIndex(),this._buildPosition()}update(){let e=!1;if(this._currentAngle!==this._limit.angle)this._currentAngle=this._limit.angle,e=!0;if(e)this._buildPosition()}_buildPosition(){let e=Math.cos(this._currentAngle),t=Math.sin(this._currentAngle);for(let n=0;n<xn;n++){let i=2*Math.PI*(n/xn);this._attrPos.setXYZ(n,t*Math.cos(i),e,t*Math.sin(i))}this._attrPos.setXYZ(xn,0,0,0),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<xn;e++){let t=(e+1)%xn;this._attrIndex.setXY(e*2,e,t)}this._attrIndex.setXY(xn*2,xn,0),this._attrIndex.setXY(xn*2+2,xn,$a),this._attrIndex.setXY(xn*2+4,xn,2*$a),this._attrIndex.setXY(xn*2+6,xn,3*$a),this._attrIndex.needsUpdate=!0}},TE=Math.sqrt(Number.EPSILON),Um=class extends qu{constructor(e){var t,n;super();this.angle=Ge.clamp((t=e==null?void 0:e.angle)!=null?t:Math.PI,0,Math.PI),this.rotation=(n=e==null?void 0:e.rotation)!=null?n:new _e}calculateLimit(e){e.applyQuaternion(this._totalRotationInvCache);let t=!1,n=e.y*e.y+e.z*e.z;if(n<TE)t=!0,e.set(0,1,0);else{if(e.x!==0){t=!0;let s=1/Math.sqrt(n);e.set(0,e.y*s,e.z*s)}let i=Math.cos(this.angle);if(e.y<i){t=!0;let s=Math.sqrt(1-i*i),r=e.z<0?-1:1;e.y=i,e.z=s*r}}return e.applyQuaternion(this._totalRotationCache),t}},ei=17,wE=class extends $e{constructor(e){super();this._limit=e,this._currentAngle=e.angle,this._attrPos=new Be(new Float32Array(3*(ei+1)),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Be(new Uint16Array(2*(ei+1)),1),this.setIndex(this._attrIndex),this._buildIndex(),this._buildPosition()}update(){let e=!1;if(this._currentAngle!==this._limit.angle)this._currentAngle=this._limit.angle,e=!0;if(e)this._buildPosition()}_buildPosition(){for(let e=0;e<ei;e++){let t=this._currentAngle*(2*(e/(ei-1))-1);this._attrPos.setXYZ(e,0,Math.cos(t),Math.sin(t))}this._attrPos.setXYZ(ei,0,0,0),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<ei-1;e++)this._attrIndex.setXY(e*2,e,e+1);this._attrIndex.setXY(ei*2-2,ei-1,ei),this._attrIndex.setXY(ei*2,ei,0),this._attrIndex.needsUpdate=!0}},dm=Math.sqrt(Number.EPSILON),Dm=class extends qu{constructor(e){var t,n,i;super();this.pitch=Ge.clamp((t=e==null?void 0:e.pitch)!=null?t:Math.PI,0,Math.PI),this.yaw=Ge.clamp((n=e==null?void 0:e.yaw)!=null?n:Math.PI/2,0,Math.PI/2),this.rotation=(i=e==null?void 0:e.rotation)!=null?i:new _e}calculateLimit(e){e.applyQuaternion(this._totalRotationInvCache);let t=!1,n;if(e.y<-1+dm)n=Math.PI;else if(Math.abs(e.x)>1-dm)n=0;else n=Math.atan2(e.z,e.y);let i=Math.asin(Ge.clamp(e.x,-1,1));if(Math.abs(n)>this.pitch)t=!0,n=this.pitch*Math.sign(n);if(Math.abs(i)>this.yaw)t=!0,i=this.yaw*Math.sign(i);let s=Math.cos(i),r=Math.sin(i);return e.set(r,s*Math.cos(n),s*Math.sin(n)),e.applyQuaternion(this._totalRotationCache),t}},Xe=17,AE=class extends $e{constructor(e){super();this._limit=e,this._currentPitch=e.pitch,this._currentYaw=e.yaw,this._attrPos=new Be(new Float32Array(3*(Xe+4*(Xe-1)+1)),3),this.setAttribute("position",this._attrPos),this._attrIndex=new Be(new Uint16Array(2*(5*(Xe-1)+6)),1),this.setIndex(this._attrIndex),this._buildIndex(),this._buildPosition()}update(){let e=!1;if(this._currentPitch!==this._limit.pitch)this._currentPitch=this._limit.pitch,e=!0;if(this._currentYaw!==this._limit.yaw)this._currentYaw=this._limit.yaw,e=!0;if(e)this._buildPosition()}_buildPosition(){for(let e=0;e<Xe;e++){let t=this._currentPitch*(2*(e/(Xe-1))-1);this._attrPos.setXYZ(e,0,Math.cos(t),Math.sin(t))}{let e=Math.cos(this._currentYaw),t=Math.sin(this._currentYaw);for(let n=0;n<Xe-1;n++){let i=this._currentPitch*(2*(n/(Xe-1))-1),s=Math.cos(i),r=Math.sin(i);this._attrPos.setXYZ(Xe+n,t,e*s,e*r),this._attrPos.setXYZ(Xe+2*(Xe-1)+n,-t,e*s,-e*r)}}{let e=Math.cos(this._currentPitch),t=Math.sin(this._currentPitch);for(let n=0;n<Xe-1;n++){let i=this._currentYaw*(2*(n/(Xe-1))-1),s=Math.cos(i),r=Math.sin(i);this._attrPos.setXYZ(Xe+Xe-1+n,-r,s*e,s*t),this._attrPos.setXYZ(Xe+3*(Xe-1)+n,r,s*e,-s*t)}}this._attrPos.setXYZ(Xe+4*(Xe-1),0,0,0),this._attrPos.needsUpdate=!0}_buildIndex(){for(let e=0;e<Xe-1;e++)this._attrIndex.setXY(e*2,e,e+1);for(let e=0;e<4*(Xe-1);e++){let t=(e+1)%(4*(Xe-1));this._attrIndex.setXY(2*(Xe-1+e),Xe+e,Xe+t)}this._attrIndex.setXY(2*(5*(Xe-1)),Xe+4*(Xe-1),0),this._attrIndex.setXY(2*(5*(Xe-1)+1),Xe+4*(Xe-1),Xe-1),this._attrIndex.setXY(2*(5*(Xe-1)+2),Xe+4*(Xe-1),Xe),this._attrIndex.setXY(2*(5*(Xe-1)+3),Xe+4*(Xe-1),Xe+(Xe-1)),this._attrIndex.setXY(2*(5*(Xe-1)+4),Xe+4*(Xe-1),Xe+2*(Xe-1)),this._attrIndex.setXY(2*(5*(Xe-1)+5),Xe+4*(Xe-1),Xe+3*(Xe-1)),this._attrIndex.needsUpdate=!0}},fm=new A,pm=new A,Lu=class extends wt{constructor(e,t){super();if(this.matrixAutoUpdate=!1,this.limit=e,this.joint=t,this.limit instanceof Nm)this._geometry=new bE(this.limit);else if(this.limit instanceof Um)this._geometry=new wE(this.limit);else if(this.limit instanceof Dm)this._geometry=new AE(this.limit);else throw Error("VRMSpringBoneLimitHelper: Unknown limit type detected");let n=new fn({color:65535,depthTest:!1,depthWrite:!1});this._line=new Ln(this._geometry,n),this.add(this._line)}dispose(){this._geometry.dispose()}updateMatrixWorld(e){this.joint.bone.updateWorldMatrix(!0,!1),this.joint.bone.getWorldPosition(fm),pm.setScalar(0.5*this.joint.worldSpaceBoneLength),this.matrix.compose(fm,this.limit.internalTotalRotationCache,pm),this._geometry.update(),super.updateMatrixWorld(e)}},Nu=class extends ot{constructor(e){super();this.colliderMatrix=new Ce,this.shape=e}updateWorldMatrix(e,t){super.updateWorldMatrix(e,t),RE(this.colliderMatrix,this.matrixWorld,this.shape.offset)}};function RE(e,t,n){let i=t.elements;if(e.copy(t),n)e.elements[12]=i[0]*n.x+i[4]*n.y+i[8]*n.z+i[12],e.elements[13]=i[1]*n.x+i[5]*n.y+i[9]*n.z+i[13],e.elements[14]=i[2]*n.x+i[6]*n.y+i[10]*n.z+i[14]}var CE=new Ce;function PE(e){if(e.invert)e.invert();else e.getInverse(CE.copy(e));return e}var IE=class{constructor(e){this._inverseCache=new Ce,this._shouldUpdateInverse=!0,this.matrix=e;let t={set:(n,i,s)=>(this._shouldUpdateInverse=!0,n[i]=s,!0)};this._originalElements=e.elements,e.elements=new Proxy(e.elements,t)}get inverse(){if(this._shouldUpdateInverse)PE(this._inverseCache.copy(this.matrix)),this._shouldUpdateInverse=!1;return this._inverseCache}revert(){this.matrix.elements=this._originalElements}},LE=new A,NE=new A;function UE(e,t){return e.matrixWorld.decompose(LE,t,NE),t}var Uu=new Ce,Tr=new A,yo=new A,qa=new _e,Du=new Ce,mm=new Ce,vo=new A,Ds=new A,DE=class{constructor(e,t,n={},i=[]){this._currentTail=new A,this._prevTail=new A,this._boneAxis=new A,this._worldSpaceBoneLength=0,this._center=null,this._initialLocalMatrix=new Ce,this._initialLocalRotation=new _e,this._initialLocalChildPosition=new A;var s,r,o,a,l,c;this.bone=e,this.bone.matrixAutoUpdate=!1,this.child=t,this.settings={hitRadius:(s=n.hitRadius)!=null?s:0,stiffness:(r=n.stiffness)!=null?r:1,gravityPower:(o=n.gravityPower)!=null?o:0,gravityDir:(l=(a=n.gravityDir)==null?void 0:a.clone())!=null?l:new A(0,-1,0),dragForce:(c=n.dragForce)!=null?c:0.4},this.limit=null,this.colliderGroups=i}get worldSpaceBoneLength(){return this._worldSpaceBoneLength}get dependencies(){let e=new Set,t=this.bone.parent;if(t)e.add(t);for(let n=0;n<this.colliderGroups.length;n++)for(let i=0;i<this.colliderGroups[n].colliders.length;i++)e.add(this.colliderGroups[n].colliders[i]);return e}get center(){return this._center}set center(e){var t;if((t=this._center)==null?void 0:t.userData.inverseCacheProxy)this._center.userData.inverseCacheProxy.revert(),delete this._center.userData.inverseCacheProxy;if(this._center=e,this._center){if(!this._center.userData.inverseCacheProxy)this._center.userData.inverseCacheProxy=new IE(this._center.matrixWorld)}}get initialLocalChildPosition(){return this._initialLocalChildPosition}get _parentMatrixWorld(){return this.bone.parent?this.bone.parent.matrixWorld:Uu}setInitState(){if(this._initialLocalMatrix.copy(this.bone.matrix),this._initialLocalRotation.copy(this.bone.quaternion),this.child)this._initialLocalChildPosition.copy(this.child.position);else this._initialLocalChildPosition.copy(this.bone.position).normalize().multiplyScalar(0.07);let e=this._getMatrixWorldToCenter();this.bone.localToWorld(this._currentTail.copy(this._initialLocalChildPosition)).applyMatrix4(e),this._prevTail.copy(this._currentTail),this._boneAxis.copy(this._initialLocalChildPosition).normalize()}reset(){this.bone.quaternion.copy(this._initialLocalRotation),this.bone.updateMatrix(),this.bone.matrixWorld.multiplyMatrices(this._parentMatrixWorld,this.bone.matrix);let e=this._getMatrixWorldToCenter();this.bone.localToWorld(this._currentTail.copy(this._initialLocalChildPosition)).applyMatrix4(e),this._prevTail.copy(this._currentTail)}update(e){var t;if(e<=0)return;if(this._calcWorldSpaceBoneLength(),Du.copy(this._parentMatrixWorld).multiply(this._initialLocalMatrix),mm.copy(Du).invert(),vo.setFromMatrixPosition(this.bone.matrixWorld),this.limit){if(this.bone.parent)UE(this.bone.parent,qa);else qa.identity();qa.multiply(this._initialLocalRotation).normalize(),this.limit.internalPrecalcRotation(qa,this._boneAxis)}let n=yo.copy(this._boneAxis).transformDirection(Du);Ds.copy(this._currentTail).add(Tr.subVectors(this._currentTail,this._prevTail).multiplyScalar(1-this.settings.dragForce)).applyMatrix4(this._getMatrixCenterToWorld()).addScaledVector(n,this.settings.stiffness*e).addScaledVector(this.settings.gravityDir,this.settings.gravityPower*e),Ds.sub(vo).normalize(),(t=this.limit)==null||t.calculateLimit(Ds),Ds.multiplyScalar(this._worldSpaceBoneLength).add(vo),this._collision(Ds),this._prevTail.copy(this._currentTail),this._currentTail.copy(Ds).applyMatrix4(this._getMatrixWorldToCenter()),this.bone.quaternion.setFromUnitVectors(this._boneAxis,Tr.copy(Ds).applyMatrix4(mm).normalize()).premultiply(this._initialLocalRotation),this.bone.updateMatrix(),this.bone.matrixWorld.multiplyMatrices(this._parentMatrixWorld,this.bone.matrix)}_collision(e){var t;for(let n=0;n<this.colliderGroups.length;n++)for(let i=0;i<this.colliderGroups[n].colliders.length;i++){let s=this.colliderGroups[n].colliders[i],r=s.shape.calculateCollision(s.colliderMatrix,e,this.settings.hitRadius,Tr);if(r<0)e.addScaledVector(Tr,-r),e.sub(vo).normalize(),(t=this.limit)==null||t.calculateLimit(e),e.multiplyScalar(this._worldSpaceBoneLength).add(vo)}}_calcWorldSpaceBoneLength(){if(Tr.setFromMatrixPosition(this.bone.matrixWorld),this.child)yo.setFromMatrixPosition(this.child.matrixWorld);else yo.copy(this._initialLocalChildPosition),yo.applyMatrix4(this.bone.matrixWorld);this._worldSpaceBoneLength=Tr.sub(yo).length()}_getMatrixCenterToWorld(){return this._center?this._center.matrixWorld:Uu}_getMatrixWorldToCenter(){return this._center?this._center.userData.inverseCacheProxy.inverse:Uu}};function OE(e,t){let n=[],i=e;while(i!==null)n.unshift(i),i=i.parent;n.forEach((s)=>{t(s)})}function Vu(e,t){e.children.forEach((n)=>{if(!t(n))Vu(n,t)})}function FE(e){var t;let n=new Map;for(let i of e){let s=i;do{let r=((t=n.get(s))!=null?t:0)+1;if(r===e.size)return s;n.set(s,r),s=s.parent}while(s!==null)}return null}var gm=class{constructor(){this._joints=new Set,this._sortedJoints=[],this._hasWarnedCircularDependency=!1,this._ancestors=[],this._objectSpringBonesMap=new Map,this._isSortedJointsDirty=!1,this._relevantChildrenUpdated=this._relevantChildrenUpdated.bind(this)}get joints(){return this._joints}get springBones(){return console.warn("VRMSpringBoneManager: springBones is deprecated. use joints instead."),this._joints}get colliderGroups(){let e=new Set;return this._joints.forEach((t)=>{t.colliderGroups.forEach((n)=>{e.add(n)})}),Array.from(e)}get colliders(){let e=new Set;return this.colliderGroups.forEach((t)=>{t.colliders.forEach((n)=>{e.add(n)})}),Array.from(e)}addJoint(e){this._joints.add(e);let t=this._objectSpringBonesMap.get(e.bone);if(t==null)t=new Set,this._objectSpringBonesMap.set(e.bone,t);t.add(e),this._isSortedJointsDirty=!0}addSpringBone(e){console.warn("VRMSpringBoneManager: addSpringBone() is deprecated. use addJoint() instead."),this.addJoint(e)}deleteJoint(e){this._joints.delete(e),this._objectSpringBonesMap.get(e.bone).delete(e),this._isSortedJointsDirty=!0}deleteSpringBone(e){console.warn("VRMSpringBoneManager: deleteSpringBone() is deprecated. use deleteJoint() instead."),this.deleteJoint(e)}setInitState(){this._sortJoints();for(let e=0;e<this._sortedJoints.length;e++){let t=this._sortedJoints[e];t.bone.updateMatrix(),t.bone.updateWorldMatrix(!1,!1),t.setInitState()}}reset(){this._sortJoints();for(let e=0;e<this._sortedJoints.length;e++){let t=this._sortedJoints[e];t.bone.updateMatrix(),t.bone.updateWorldMatrix(!1,!1),t.reset()}}update(e){this._sortJoints();for(let t=0;t<this._ancestors.length;t++)this._ancestors[t].updateWorldMatrix(t===0,!1);for(let t=0;t<this._sortedJoints.length;t++){let n=this._sortedJoints[t];n.bone.updateMatrix(),n.bone.updateWorldMatrix(!1,!1),n.update(e),Vu(n.bone,this._relevantChildrenUpdated)}}_sortJoints(){if(!this._isSortedJointsDirty)return;let e=[],t=new Set,n=new Set,i=new Set;for(let r of this._joints)this._insertJointSort(r,t,n,e,i);this._sortedJoints=e;let s=FE(i);if(this._ancestors=[],s)this._ancestors.push(s),Vu(s,(r)=>{var o,a;if(((a=(o=this._objectSpringBonesMap.get(r))==null?void 0:o.size)!=null?a:0)>0)return!0;return this._ancestors.push(r),!1});this._isSortedJointsDirty=!1}_insertJointSort(e,t,n,i,s){if(n.has(e))return;if(t.has(e)){if(!this._hasWarnedCircularDependency)console.warn("VRMSpringBoneManager: Circular dependency detected"),this._hasWarnedCircularDependency=!0;return}t.add(e);let r=e.dependencies;for(let o of r){let a=!1,l=null;if(OE(o,(c)=>{let u=this._objectSpringBonesMap.get(c);if(u)for(let h of u)a=!0,this._insertJointSort(h,t,n,i,s);else if(!a)l=c}),l)s.add(l)}i.push(e),n.add(e)}_relevantChildrenUpdated(e){var t,n;if(((n=(t=this._objectSpringBonesMap.get(e))==null?void 0:t.size)!=null?n:0)>0)return!0;return e.updateWorldMatrix(!1,!1),!1}},_m="VRMC_springBone_extended_collider",Ou="VRMC_springBone_limit",BE=new Set(["1.0","1.0-beta"]),HE=new Set(["1.0"]),kE=new Set(["1.0","1.0-draft"]),Om=class e{get name(){return e.EXTENSION_NAME}constructor(t,n){var i,s;this.parser=t,this.jointHelperRoot=n==null?void 0:n.jointHelperRoot,this.colliderHelperRoot=n==null?void 0:n.colliderHelperRoot,this.limitHelperRoot=n==null?void 0:n.limitHelperRoot,this.useExtendedColliders=(i=n==null?void 0:n.useExtendedColliders)!=null?i:!0,this.useLimits=(s=n==null?void 0:n.useLimits)!=null?s:!0}afterRoot(t){return Xa(this,null,function*(){t.userData.vrmSpringBoneManager=yield this._import(t)})}_import(t){return Xa(this,null,function*(){let n=yield this._v1Import(t);if(n!=null)return n;let i=yield this._v0Import(t);if(i!=null)return i;return null})}_v1Import(t){return Xa(this,null,function*(){var n,i,s,r,o;let a=t.parser.json;if(((n=a.extensionsUsed)==null?void 0:n.indexOf(e.EXTENSION_NAME))===-1)return null;let c=new gm,u=yield t.parser.getDependencies("node"),h=(i=a.extensions)==null?void 0:i[e.EXTENSION_NAME];if(!h)return null;let d=h.specVersion;if(!BE.has(d))return console.warn(`VRMSpringBoneLoaderPlugin: Unknown ${e.EXTENSION_NAME} specVersion "${d}"`),null;let f=(s=h.colliders)==null?void 0:s.map((g,m)=>{var _,E,b,M,T,S,x,y,C,N,P,O,Z,I,J;let z=u[g.node];if(z==null)return console.warn(`VRMSpringBoneLoaderPlugin: The collider #${m} attempted to reference a node #${g.node} but not found. Skipping the collider`),null;let B=g.shape,ae=(_=g.extensions)==null?void 0:_[_m];if(this.useExtendedColliders&&ae!=null){let X=ae.specVersion;if(!HE.has(X))console.warn(`VRMSpringBoneLoaderPlugin: Unknown ${_m} specVersion "${X}". Fallbacking to the ${e.EXTENSION_NAME} definition`);else{let G=ae.shape;if(G.sphere)return this._importSphereCollider(z,{offset:new A().fromArray((E=G.sphere.offset)!=null?E:[0,0,0]),radius:(b=G.sphere.radius)!=null?b:0,inside:(M=G.sphere.inside)!=null?M:!1});else if(G.capsule)return this._importCapsuleCollider(z,{offset:new A().fromArray((T=G.capsule.offset)!=null?T:[0,0,0]),radius:(S=G.capsule.radius)!=null?S:0,tail:new A().fromArray((x=G.capsule.tail)!=null?x:[0,0,0]),inside:(y=G.capsule.inside)!=null?y:!1});else if(G.plane)return this._importPlaneCollider(z,{offset:new A().fromArray((C=G.plane.offset)!=null?C:[0,0,0]),normal:new A().fromArray((N=G.plane.normal)!=null?N:[0,0,1])})}}if(B.sphere)return this._importSphereCollider(z,{offset:new A().fromArray((P=B.sphere.offset)!=null?P:[0,0,0]),radius:(O=B.sphere.radius)!=null?O:0,inside:!1});else if(B.capsule)return this._importCapsuleCollider(z,{offset:new A().fromArray((Z=B.capsule.offset)!=null?Z:[0,0,0]),radius:(I=B.capsule.radius)!=null?I:0,tail:new A().fromArray((J=B.capsule.tail)!=null?J:[0,0,0]),inside:!1});console.warn(`VRMSpringBoneLoaderPlugin: The collider #${m} has no valid shape. Skipping the collider`)}),p=(r=h.colliderGroups)==null?void 0:r.map((g,m)=>{var _;return{colliders:((_=g.colliders)!=null?_:[]).map((b)=>{let M=f==null?void 0:f[b];if(M==null)return console.warn(`VRMSpringBoneLoaderPlugin: The collider group #${m} attempted to reference a collider #${b} but not found. Skipping the collider`),null;return M}).filter((b)=>b!=null),name:g.name}});return(o=h.springs)==null||o.forEach((g,m)=>{var _;let E=g.joints;if(E==null){console.warn(`VRMSpringBoneLoaderPlugin: The spring #${m} has no joints. Skipping the spring`);return}let b=(_=g.colliderGroups)==null?void 0:_.map((S)=>{let x=p==null?void 0:p[S];if(x==null)return console.warn(`VRMSpringBoneLoaderPlugin: The spring #${m} attempted to reference a collider group #${S} but not found. Skipping the collider group`),null;return x}).filter((S)=>S!=null),M=g.center!=null?u[g.center]:void 0,T;E.forEach((S)=>{if(T){let x=T.node,y=u[x],C=S.node,N=u[C],P={hitRadius:T.hitRadius,dragForce:T.dragForce,gravityPower:T.gravityPower,stiffness:T.stiffness,gravityDir:T.gravityDir!=null?new A().fromArray(T.gravityDir):void 0},O=this._importJoint(y,N,P,b);if(M)O.center=M;let Z=this._tryImportLimitFromSchema(O,T);if(Z)O.limit=Z;c.addJoint(O)}T=S})}),c.setInitState(),c})}_v0Import(t){return Xa(this,null,function*(){var n,i,s;let r=t.parser.json;if(((n=r.extensionsUsed)==null?void 0:n.indexOf("VRM"))===-1)return null;let a=(i=r.extensions)==null?void 0:i.VRM,l=a==null?void 0:a.secondaryAnimation;if(!l)return null;let c=l==null?void 0:l.boneGroups;if(!c)return null;let u=new gm,h=yield t.parser.getDependencies("node"),d=(s=l.colliderGroups)==null?void 0:s.map((f,p)=>{var g;let m=h[f.node];if(m==null)return console.warn(`VRMSpringBoneLoaderPlugin: The collider group #${p} attempted to reference a node #${f.node} but not found. Skipping the collider group`),null;return{colliders:((g=f.colliders)!=null?g:[]).map((E,b)=>{var M,T,S;let x=new A(0,0,0);if(E.offset)x.set((M=E.offset.x)!=null?M:0,(T=E.offset.y)!=null?T:0,E.offset.z?-E.offset.z:0);return this._importSphereCollider(m,{offset:x,radius:(S=E.radius)!=null?S:0,inside:!1})})}});return c==null||c.forEach((f,p)=>{let g=f.bones;if(!g)return;g.forEach((m)=>{var _,E,b,M;let T=h[m];if(T==null){console.warn(`VRMSpringBoneLoaderPlugin: The spring bone group #${p} attempted to reference a node #${m} but not found. Skipping the node`);return}let S=new A;if(f.gravityDir)S.set((_=f.gravityDir.x)!=null?_:0,(E=f.gravityDir.y)!=null?E:0,(b=f.gravityDir.z)!=null?b:0);else S.set(0,-1,0);let x=f.center!=null?h[f.center]:void 0,y={hitRadius:f.hitRadius,dragForce:f.dragForce,gravityPower:f.gravityPower,stiffness:f.stiffiness,gravityDir:S},C=(M=f.colliderGroups)==null?void 0:M.map((N)=>{let P=d==null?void 0:d[N];if(P==null)return console.warn(`VRMSpringBoneLoaderPlugin: The spring #${p} attempted to reference a collider group #${N} but not found. Skipping the collider group`),null;return P}).filter((N)=>N!=null);T.traverse((N)=>{var P;let O=(P=N.children[0])!=null?P:null,Z=this._importJoint(N,O,y,C);if(x)Z.center=x;u.addJoint(Z)})})}),t.scene.updateMatrixWorld(),u.setInitState(),u})}_importJoint(t,n,i,s){let r=new DE(t,n,i,s);if(this.jointHelperRoot){let o=new yE(r);this.jointHelperRoot.add(o),o.renderOrder=this.jointHelperRoot.renderOrder}return r}_importSphereCollider(t,n){let i=new Lm(n),s=new Nu(i);if(t.add(s),this.colliderHelperRoot){let r=new Pu(s);this.colliderHelperRoot.add(r),r.renderOrder=this.colliderHelperRoot.renderOrder}return s}_importCapsuleCollider(t,n){let i=new Pm(n),s=new Nu(i);if(t.add(s),this.colliderHelperRoot){let r=new Pu(s);this.colliderHelperRoot.add(r),r.renderOrder=this.colliderHelperRoot.renderOrder}return s}_importPlaneCollider(t,n){let i=new Im(n),s=new Nu(i);if(t.add(s),this.colliderHelperRoot){let r=new Pu(s);this.colliderHelperRoot.add(r),r.renderOrder=this.colliderHelperRoot.renderOrder}return s}_importLimitCone(t,n){let i=new Nm(n);if(this.limitHelperRoot){let s=new Lu(i,t);this.limitHelperRoot.add(s),s.renderOrder=this.limitHelperRoot.renderOrder}return i}_importLimitHinge(t,n){let i=new Um(n);if(this.limitHelperRoot){let s=new Lu(i,t);this.limitHelperRoot.add(s),s.renderOrder=this.limitHelperRoot.renderOrder}return i}_importLimitSpherical(t,n){let i=new Dm(n);if(this.limitHelperRoot){let s=new Lu(i,t);this.limitHelperRoot.add(s),s.renderOrder=this.limitHelperRoot.renderOrder}return i}_tryImportLimitFromSchema(t,n){var i,s,r,o;if(!this.useLimits)return;let a=(i=n.extensions)==null?void 0:i[Ou];if(a!=null){let l=a.specVersion;if(!kE.has(l))console.warn(`VRMSpringBoneLoaderPlugin: Unknown ${Ou} specVersion "${l}". Ignoring the limit`);else{if(l==="1.0-draft")console.warn(`VRMSpringBoneLoaderPlugin: Using a draft spec version of ${Ou}: 1.0-draft. Some behaviors may be different. Consider updating the model file.`);let c=a.limit;if(c.cone)return this._importLimitCone(t,{angle:c.cone.angle,rotation:new _e().fromArray((s=c.cone.rotation)!=null?s:[0,0,0,1])});else if(c.hinge)return this._importLimitHinge(t,{angle:c.hinge.angle,rotation:new _e().fromArray((r=c.hinge.rotation)!=null?r:[0,0,0,1])});else if(c.spherical)return this._importLimitSpherical(t,{pitch:c.spherical.pitch,yaw:c.spherical.yaw,rotation:new _e().fromArray((o=c.spherical.rotation)!=null?o:[0,0,0,1])});else{console.warn("VRMSpringBoneLoaderPlugin: Unknown limit type. Ignoring the limit");return}}}}};Om.EXTENSION_NAME="VRMC_springBone";var zE=Om,Fm=class{get name(){return"VRMLoaderPlugin"}constructor(e,t){var n,i,s,r,o,a,l,c,u,h;this.parser=e;let d=t==null?void 0:t.helperRoot,f=t==null?void 0:t.autoUpdateHumanBones;this.expressionPlugin=(n=t==null?void 0:t.expressionPlugin)!=null?n:new YM(e),this.firstPersonPlugin=(i=t==null?void 0:t.firstPersonPlugin)!=null?i:new $M(e),this.humanoidPlugin=(s=t==null?void 0:t.humanoidPlugin)!=null?s:new nS(e,{helperRoot:d,autoUpdateHumanBones:f}),this.lookAtPlugin=(r=t==null?void 0:t.lookAtPlugin)!=null?r:new _S(e,{helperRoot:d}),this.metaPlugin=(o=t==null?void 0:t.metaPlugin)!=null?o:new vS(e),this.mtoonMaterialPlugin=(a=t==null?void 0:t.mtoonMaterialPlugin)!=null?a:new DS(e),this.materialsHDREmissiveMultiplierPlugin=(l=t==null?void 0:t.materialsHDREmissiveMultiplierPlugin)!=null?l:new FS(e),this.materialsV0CompatPlugin=(c=t==null?void 0:t.materialsV0CompatPlugin)!=null?c:new WS(e),this.springBonePlugin=(u=t==null?void 0:t.springBonePlugin)!=null?u:new zE(e,{colliderHelperRoot:d,jointHelperRoot:d}),this.nodeConstraintPlugin=(h=t==null?void 0:t.nodeConstraintPlugin)!=null?h:new hE(e,{helperRoot:d})}beforeRoot(){return Va(this,null,function*(){yield this.materialsV0CompatPlugin.beforeRoot(),yield this.mtoonMaterialPlugin.beforeRoot()})}loadMesh(e){return Va(this,null,function*(){return yield this.mtoonMaterialPlugin.loadMesh(e)})}getMaterialType(e){let t=this.mtoonMaterialPlugin.getMaterialType(e);if(t!=null)return t;return null}extendMaterialParams(e,t){return Va(this,null,function*(){yield this.materialsHDREmissiveMultiplierPlugin.extendMaterialParams(e,t),yield this.mtoonMaterialPlugin.extendMaterialParams(e,t)})}afterRoot(e){return Va(this,null,function*(){yield this.metaPlugin.afterRoot(e),yield this.humanoidPlugin.afterRoot(e),yield this.expressionPlugin.afterRoot(e),yield this.lookAtPlugin.afterRoot(e),yield this.firstPersonPlugin.afterRoot(e),yield this.springBonePlugin.afterRoot(e),yield this.nodeConstraintPlugin.afterRoot(e),yield this.mtoonMaterialPlugin.afterRoot(e);let t=e.userData.vrmMeta,n=e.userData.vrmHumanoid;if(t&&n){let i=new SS({scene:e.scene,expressionManager:e.userData.vrmExpressionManager,firstPerson:e.userData.vrmFirstPerson,humanoid:n,lookAt:e.userData.vrmLookAt,meta:t,materials:e.userData.vrmMToonMaterials,springBoneManager:e.userData.vrmSpringBoneManager,nodeConstraintManager:e.userData.vrmNodeConstraintManager});e.userData.vrm=i}})}};function VE(e){let t=new Set;return e.traverse((n)=>{if(!n.isMesh)return;let i=n;t.add(i)}),t}function xm(e,t,n){if(t.size===1){let o=t.values().next().value;if(o.weight===1)return e[o.index]}let i=new Float32Array(e[0].count*3),s=0;if(n)s=1;else for(let o of t)s+=o.weight;for(let o of t){let a=e[o.index],l=o.weight/s;for(let c=0;c<a.count;c++)i[c*3+0]+=a.getX(c)*l,i[c*3+1]+=a.getY(c)*l,i[c*3+2]+=a.getZ(c)*l}return new Be(i,3)}function GE(e){var t;let n=VE(e.scene),i=new Map,s=(t=e.expressionManager)==null?void 0:t.expressionMap;if(s!=null)for(let[r,o]of Object.entries(s)){let a=new Set;for(let l of o.binds)if(l instanceof ja){if(l.weight!==0)for(let c of l.primitives){let u=i.get(c);if(u==null)u=new Map,i.set(c,u);let h=u.get(r);if(h==null)h=new Set,u.set(r,h);h.add(l)}a.add(l)}for(let l of a)o.deleteBind(l)}for(let r of n){let o=i.get(r);if(o==null)continue;let a=r.geometry.morphAttributes;r.geometry.morphAttributes={};let l=r.geometry.clone();r.geometry=l;let c=l.morphTargetsRelative,u=a.position!=null,h=a.normal!=null,d={},f={},p=[];if(u||h){if(u)d.position=[];if(h)d.normal=[];let g=0;for(let[m,_]of o){if(u)d.position[g]=xm(a.position,_,c);if(h)d.normal[g]=xm(a.normal,_,c);s==null||s[m].addBind(new ja({index:g,weight:1,primitives:[r]})),f[m]=g,p.push(0),g++}}l.morphAttributes=d,r.morphTargetDictionary=f,r.morphTargetInfluences=p}}function Ja(e,t,n){if(e.getComponent)return e.getComponent(t,n);else{let i=e.array[t*e.itemSize+n];if(e.normalized)i=Ge.denormalize(i,e.array);return i}}function Bm(e,t,n,i){if(e.setComponent)e.setComponent(t,n,i);else{if(e.normalized)i=Ge.normalize(i,e.array);e.array[t*e.itemSize+n]=i}}function WE(e){var t;let n=XE(e),i=new Set;for(let h of n){if(i.has(h.geometry))h.geometry=KE(h.geometry);i.add(h.geometry)}let s=new Map;for(let h of i){let d=h.getAttribute("skinIndex"),f=(t=s.get(d))!=null?t:new Map;s.set(d,f);let p=h.getAttribute("skinWeight"),g=qE(d,p);f.set(p,g)}let r=new Map;for(let h of n){let d=YE(h,s);r.set(h,d)}let o=[];for(let[h,d]of r){let f=!1;for(let p of o)if(ZE(d,p.boneInverseMap)){f=!0,p.meshes.add(h);for(let[m,_]of d)p.boneInverseMap.set(m,_);break}if(!f)o.push({boneInverseMap:d,meshes:new Set([h])})}let a=new Map,l=new Fu,c=new Fu,u=new Fu;for(let h of o){let{boneInverseMap:d,meshes:f}=h,p=Array.from(d.keys()),g=Array.from(d.values()),m=new Jn(p,g),_=c.getOrCreate(m);for(let E of f){let b=E.geometry.getAttribute("skinIndex"),M=l.getOrCreate(b),T=E.skeleton.bones,S=T.map((C)=>u.getOrCreate(C)).join(","),x=`${M};${_};${S}`,y=a.get(x);if(y==null)y=b.clone(),$E(y,T,p),a.set(x,y);E.geometry.setAttribute("skinIndex",y)}for(let E of f)E.bind(m,new Ce)}}function XE(e){let t=new Set;return e.traverse((n)=>{if(!n.isSkinnedMesh)return;let i=n;t.add(i)}),t}function qE(e,t){let n=new Set;for(let i=0;i<e.count;i++)for(let s=0;s<e.itemSize;s++){let r=Ja(e,i,s);if(Ja(t,i,s)!==0)n.add(r)}return n}function YE(e,t){let n=new Map,{skeleton:i,geometry:s}=e,r=s.getAttribute("skinIndex"),o=s.getAttribute("skinWeight"),a=t.get(r),l=a==null?void 0:a.get(o);if(!l)throw Error("Unreachable. attributeUsedIndexSetMap does not know the skin index attribute or the skin weight attribute.");for(let c of l)n.set(i.bones[c],i.boneInverses[c]);return n}function ZE(e,t){for(let[n,i]of e.entries()){let s=t.get(n);if(s!=null){if(!jE(i,s))return!1}}return!0}function $E(e,t,n){let i=new Map;for(let r of t)i.set(r,i.size);let s=new Map;for(let[r,o]of n.entries()){let a=i.get(o);s.set(a,r)}for(let r=0;r<e.count;r++)for(let o=0;o<e.itemSize;o++){let a=Ja(e,r,o),l=s.get(a);Bm(e,r,o,l)}e.needsUpdate=!0}function jE(e,t,n){if(n=n||0.0001,e.elements.length!=t.elements.length)return!1;for(let i=0,s=e.elements.length;i<s;i++)if(Math.abs(e.elements[i]-t.elements[i])>n)return!1;return!0}var Fu=class{constructor(){this._objectIndexMap=new Map,this._index=0}get(e){return this._objectIndexMap.get(e)}getOrCreate(e){let t=this._objectIndexMap.get(e);if(t==null)t=this._index,this._objectIndexMap.set(e,t),this._index++;return t}};function KE(e){var t,n,i,s;let r=new $e;r.name=e.name,r.setIndex(e.index);for(let[o,a]of Object.entries(e.attributes))r.setAttribute(o,a);for(let[o,a]of Object.entries(e.morphAttributes)){let l=o;r.morphAttributes[l]=a.concat()}r.morphTargetsRelative=e.morphTargetsRelative,r.groups=[];for(let o of e.groups)r.addGroup(o.start,o.count,o.materialIndex);return r.boundingSphere=(n=(t=e.boundingSphere)==null?void 0:t.clone())!=null?n:null,r.boundingBox=(s=(i=e.boundingBox)==null?void 0:i.clone())!=null?s:null,r.drawRange.start=e.drawRange.start,r.drawRange.count=e.drawRange.count,r.userData=e.userData,r}function ym(e){if(Object.values(e).forEach((t)=>{if(t==null?void 0:t.isTexture)t.dispose()}),e.isShaderMaterial){let t=e.uniforms;if(t)Object.values(t).forEach((n)=>{let i=n.value;if(i==null?void 0:i.isTexture)i.dispose()})}e.dispose()}function JE(e){let t=e.geometry;if(t)t.dispose();let n=e.skeleton;if(n)n.dispose();let i=e.material;if(i){if(Array.isArray(i))i.forEach((s)=>ym(s));else if(i)ym(i)}}function QE(e){e.traverse(JE)}function eb(e,t){var n,i;console.warn("VRMUtils.removeUnnecessaryJoints: removeUnnecessaryJoints is deprecated. Use combineSkeletons instead. combineSkeletons contributes more to the performance improvement. This function will be removed in the next major version.");let s=(n=t==null?void 0:t.experimentalSameBoneCounts)!=null?n:!1,r=[];e.traverse((l)=>{if(l.type!=="SkinnedMesh")return;r.push(l)});let o=new Map,a=0;for(let l of r){let u=l.geometry.getAttribute("skinIndex");if(o.has(u))continue;let h=new Map,d=new Map;for(let f=0;f<u.count;f++)for(let p=0;p<u.itemSize;p++){let g=Ja(u,f,p),m=h.get(g);if(m==null)m=h.size,h.set(g,m),d.set(m,g);Bm(u,f,p,m)}u.needsUpdate=!0,o.set(u,d),a=Math.max(a,h.size)}for(let l of r){let u=l.geometry.getAttribute("skinIndex"),h=o.get(u),d=[],f=[],p=s?a:h.size;for(let m=0;m<p;m++){let _=(i=h.get(m))!=null?i:0;d.push(l.skeleton.bones[_]),f.push(l.skeleton.boneInverses[_])}let g=new Jn(d,f);l.bind(g,new Ce)}}function tb(e,t){let n=e.position.count,i=Array(n),s=0,r=t.array;for(let o=0;o<r.length;o++){let a=r[o];if(!i[a])i[a]=!0,s++}return{isVertexUsed:i,vertexCount:n,verticesUsed:s}}function nb(e){let t=[],n=[],i=0;for(let s=0;s<e.length;s++)if(e[s]){let r=i++;t[s]=r,n[r]=s}return{originalIndexNewIndexMap:t,newIndexOriginalIndexMap:n}}function ib(e,t){var n,i,s,r;t.name=e.name,t.morphTargetsRelative=e.morphTargetsRelative,e.groups.forEach((o)=>{t.addGroup(o.start,o.count,o.materialIndex)}),t.boundingBox=(i=(n=e.boundingBox)==null?void 0:n.clone())!=null?i:null,t.boundingSphere=(r=(s=e.boundingSphere)==null?void 0:s.clone())!=null?r:null,t.setDrawRange(e.drawRange.start,e.drawRange.count),t.userData=e.userData}function sb(e,t,n){let i=t.array,s=new i.constructor(i.length);for(let r=0;r<i.length;r++){let o=i[r];s[r]=n[o]}e.setIndex(new Be(s,t.itemSize,t.normalized))}function Qa(e,t,n){let s=new e.constructor(t.length*n),r=!0;for(let o=0;o<t.length;o++){let l=t[o]*n,c=o*n;for(let u=0;u<n;u++){let h=e[l+u];s[c+u]=h,r=r&&h===0}}return[s,r]}function rb(e){var t;let n=new Map,i=[];for(let[s,r]of Object.entries(e))if(r.isInterleavedBufferAttribute){let o=r,a=o.data,l=(t=n.get(a))!=null?t:[];n.set(a,l),l.push([s,o])}else{let o=r;i.push([s,o])}return[n,i]}function ob(e,t,n){let[i,s]=rb(t);for(let[r,o]of i){let a=r.array,{stride:l}=r,[c,u]=Qa(a,n,l),h=new ts(c,l);h.setUsage(r.usage);for(let[d,f]of o){let{itemSize:p,offset:g,normalized:m}=f,_=new Ci(h,p,g,m);e.setAttribute(d,_)}}for(let[r,o]of s){let a=o.array,{itemSize:l,normalized:c}=o,[u,h]=Qa(a,n,l);e.setAttribute(r,new Be(u,l,c))}}function ab(e){var t;let n=new Map,i=[];for(let[s,r]of Object.entries(e)){let o=s;for(let a=0;a<r.length;a++){let l=r[a];if(l.isInterleavedBufferAttribute){let c=l,u=c.data,h=(t=n.get(u))!=null?t:[];n.set(u,h),h.push([o,a,c])}else{let c=l;i.push([o,a,c])}}}return[n,i]}function lb(e,t,n){var i,s;let r=!0,[o,a]=ab(t),l={};for(let[c,u]of o){let h=c.array,{stride:d}=c,[f,p]=Qa(h,n,d);r=r&&p;let g=new ts(f,d);g.setUsage(c.usage);for(let[m,_,E]of u){let{itemSize:b,offset:M,normalized:T}=E,S=new Ci(g,b,M,T);(i=l[m])!=null||(l[m]=[]),l[m][_]=S}}for(let[c,u,h]of a){let d=h,f=d.array,{itemSize:p,normalized:g}=d,[m,_]=Qa(f,n,p);r=r&&_,(s=l[c])!=null||(l[c]=[]),l[c][u]=new Be(m,p,g)}e.morphAttributes=r?{}:l}function cb(e){let t=new Map;e.traverse((n)=>{if(!n.isMesh)return;let i=n,s=i.geometry,r=s.index;if(r==null)return;let o=t.get(s);if(o!=null){i.geometry=o;return}let{isVertexUsed:a,vertexCount:l,verticesUsed:c}=tb(s.attributes,r);if(c===l)return;let{originalIndexNewIndexMap:u,newIndexOriginalIndexMap:h}=nb(a),d=new $e;ib(s,d),t.set(s,d),sb(d,r,u),ob(d,s.attributes,h),lb(d,s.morphAttributes,h),i.geometry=d}),Array.from(t.keys()).forEach((n)=>{n.dispose()})}function ub(e){var t;if(((t=e.meta)==null?void 0:t.metaVersion)==="0")e.scene.rotation.y=Math.PI}var ti=class{constructor(){}};ti.combineMorphs=GE;ti.combineSkeletons=WE;ti.deepDispose=QE;ti.removeUnnecessaryJoints=eb;ti.removeUnnecessaryVertices=cb;ti.rotateVRM0=ub;/*!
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
 */var Hm={spine:"hips",chest:"spine",neck:"chest",head:"neck",leftShoulder:"chest",leftUpperArm:"leftShoulder",leftLowerArm:"leftUpperArm",leftHand:"leftLowerArm",rightShoulder:"chest",rightUpperArm:"rightShoulder",rightLowerArm:"rightUpperArm",rightHand:"rightLowerArm",leftUpperLeg:"hips",leftLowerLeg:"leftUpperLeg",leftFoot:"leftLowerLeg",rightUpperLeg:"hips",rightLowerLeg:"rightUpperLeg",rightFoot:"rightLowerLeg"};var hb=ul.filter((e)=>e.name!=="rest").map((e)=>e.vrm),ni=(e,t,n,i)=>e+(t-e)*(1-Math.exp(-n/i)),db={idle:{tiltZ:0,pitchX:0,lean:0,gazeX:0,gazeY:0,expr:{relaxed:0.12}},opening:{tiltZ:0.05,pitchX:0,lean:0.02,gazeX:0,gazeY:0,expr:{surprised:0.12}},listening:{tiltZ:0.14,pitchX:0.04,lean:0.05,gazeX:0,gazeY:0,expr:{happy:0.12}},hearing:{tiltZ:0.1,pitchX:0.02,lean:0.08,gazeX:0,gazeY:0,expr:{happy:0.3,surprised:0.12}},understanding:{tiltZ:-0.06,pitchX:-0.1,lean:0,gazeX:-0.5,gazeY:0.55,expr:{thinking:0.4}},thinking:{tiltZ:-0.12,pitchX:-0.12,lean:-0.02,gazeX:0.6,gazeY:0.6,expr:{thinking:0.75}},speaking:{tiltZ:0.02,pitchX:0,lean:0.03,gazeX:0,gazeY:0,expr:{happy:0.1}},error:{tiltZ:-0.08,pitchX:0.14,lean:-0.03,gazeX:0.1,gazeY:-0.4,expr:{sad:0.5}}},fb=Ge.degToRad(25),pb=Ge.degToRad(70),mb=Ge.degToRad(12);function gb(e){for(let t of["left","right"]){let n=e(`${t}UpperArm`),i=e(`${t}LowerArm`);if(!n||!i)continue;let s=Math.abs(i.position.x),r=Math.atan2(-i.position.y,s);if(!(s>0)||r>fb)continue;let o=Math.sign(i.position.x);n.rotateZ(-o*(pb-r)),i.rotateZ(-o*mb)}}async function km(e,t,n={}){let i=n.mouthMax??0.35,s=n.feelingScale??0.6,r=n.random??Math.random,o=new cu({canvas:e,antialias:!0,alpha:!0,powerPreference:"low-power"});o.outputColorSpace=Cn,o.setClearColor(0,0),o.setPixelRatio(Math.min(2,window.devicePixelRatio||1));let a=new Kn;a.add(new wa(16777215,8952234,1.6)),a.add(new Pa(16777215,0.35));let l=new vr(16777215,1.6);l.position.set(1,2,3),a.add(l);let c=new vu;c.register((j)=>new Fm(j));let u;try{u=await c.loadAsync(t,n.onProgress&&((j)=>n.onProgress(j.loaded,j.lengthComputable?j.total:0)))}catch(j){throw o.dispose(),j}let h=u.userData.vrm;if(!h)throw o.dispose(),Error(`${t} is not a VRM file`);ti.removeUnnecessaryVertices(u.scene),ti.combineSkeletons(u.scene),ti.rotateVRM0(h),h.scene.traverse((j)=>{j.frustumCulled=!1}),a.add(h.scene);let d;h.scene.traverse((j)=>{if(!d&&j.name==="NameTag"&&j.isMesh)d=j});let f=new $t({transparent:!0,depthWrite:!1}),p=(j)=>{if(!d)return;let be=j.trim();if(d.visible=!!be,!be)return;let le=document.createElement("canvas");le.width=512,le.height=200;let de=le.getContext("2d");if(!de)return;let _t=120,R=(F)=>`800 ${F}px ui-rounded, "Arial Rounded MT Bold", "Nunito", system-ui, sans-serif`;de.font=R(_t);while(_t>24&&de.measureText(be).width>470)_t-=4,de.font=R(_t);let v=de.createLinearGradient(0,0,le.width,0);v.addColorStop(0,"#f97316"),v.addColorStop(1,"#ec4899"),de.fillStyle=v,de.textAlign="center",de.textBaseline="middle",de.fillText(be,le.width/2,le.height/2+_t*0.04),f.map?.dispose(),f.map=new ya(le),f.map.colorSpace=Cn,f.map.anisotropy=4,f.needsUpdate=!0,d.material=f};p(n.name??"");let g=h.expressionManager,m=(j)=>!!g?.getExpression(j),_=new Set;for(let j of g?.expressions??[])if(j.overrideMouth!=="none")_.add(j.expressionName);let E=(j,be)=>{if(j==="neutral"||be<=0)return{};if(m(j))return{[j]:be};let le=oh[j],de={};if(le.preset!=="neutral"&&m(le.preset))de[le.preset]=le.intensity*be;if(le.plus&&m(le.plus))de[le.plus]=(de[le.plus]??0)+0.6*be;return de},b=(j)=>h.humanoid.getNormalizedBoneNode(j),M=b("head"),T=b("neck"),S=b("spine"),x=b("chest");if(n.restPose??!0)gb(b);h.update(0),h.scene.updateMatrixWorld(!0);let y=new sn(28,1,0.05,50),C=new vn().setFromObject(h.scene),N=new A;(h.humanoid.getRawBoneNode("head")??h.scene).getWorldPosition(N);let P=C.max.y,O=Math.max(0.05,P-N.y),Z=new A,I=(j)=>{let be=Math.tan(Ge.degToRad(y.fov/2));if(j==="full"){let le=P-C.min.y,de=C.max.x-C.min.x,_t=Math.max(le*1.1,de*1.1/Math.max(0.3,y.aspect))/(2*be);Z.set((C.min.x+C.max.x)/2,(P+C.min.y)/2,N.z),y.position.set(Z.x,Z.y+le*0.03,Z.z+_t)}else{let le=N.y-O*0.95,de=P-le,_t=de*1.6/(2*be);Z.set(N.x,(P+le)/2-de*0.02,N.z),y.position.set(Z.x,Z.y+de*0.04,Z.z+_t)}y.lookAt(Z)},J=new ot;if(a.add(J),h.lookAt)h.lookAt.target=J;let z={...Ir},B=performance.now(),ae=0,X=0,G={},se=performance.now()+1500,Me=-1,ee=!1,te={tiltZ:0,pitchX:0,lean:0,gazeX:0,gazeY:0,turnY:0},Ee=0,Pe=0,Ue=0,we=h.scene.position.y,ut=h.scene.rotation.y,je=520,We=-1,lt=0,Ke=0,xt=null,St=!1,kt=()=>{let j=e.clientWidth||1,be=e.clientHeight||1;o.setSize(j,be,!1),y.aspect=j/be,y.updateProjectionMatrix()};kt(),I(n.frame??"upper");let Vt=new ResizeObserver(kt);Vt.observe(e);let Ct=(j,be)=>{let le=z.phase,de=db[le],_t=220;te.tiltZ=ni(te.tiltZ,de.tiltZ,be,220),te.pitchX=ni(te.pitchX,de.pitchX,be,220),te.lean=ni(te.lean,de.lean,be,220);let R=le==="thinking"||le==="understanding";if(j>Ue){Ue=j+600+r()*1800;let re=R?0.18:0.05;Ee=(r()*2-1)*re,Pe=(r()*2-1)*re*0.6}let v=z.gaze,F=v===null||v==="user"?de.gazeX:v==="away"?0.6:v.x,ie=v===null||v==="user"?de.gazeY:v==="away"?0.4:v.y;te.gazeX=ni(te.gazeX,F+Ee,be,R?380:140),te.gazeY=ni(te.gazeY,ie+Pe,be,R?380:140),te.turnY=ni(te.turnY,te.gazeX*0.3,be,400),J.position.set(y.position.x+te.gazeX*1.2,y.position.y+te.gazeY*1.2,y.position.z);let ne=Math.sin(j/1100)*0.025,ce=Math.sin(j/2300)*0.03;ae=ni(ae,z.heard,be,60),X=ni(X,z.open,be,12);let he=(le==="hearing"?ae*0.06:0)+(le==="speaking"?X*0.03:0);if(S)S.rotation.x=ne*0.5+te.lean,S.rotation.z=ce*0.3;if(x)x.rotation.x=ne*0.6;if(T)T.rotation.set(0,te.turnY*0.5,te.tiltZ*0.4);if(M)M.rotation.z=te.tiltZ*0.6+ce*0.4,M.rotation.x=te.pitchX+he-te.gazeY*0.12,M.rotation.y=te.turnY*0.5+Math.sin(j/1700)*0.02;let Y=0;if(z.blink==="auto"){if(Me<0&&j>se)Me=0,ee=r()<0.18;if(Me>=0){Me+=be;let re=150;if(Y=Me<re?Math.sin(Me/re*Math.PI):0,Me>=re)Me=-1,se=ee?j+120:j+2000+r()*4000,ee=!1}}else Y=z.blink;if(g){let re={};for(let[k,oe]of Object.entries(de.expr)){let ue=k==="thinking"&&!m("thinking")?"relaxed":k;re[ue]=Math.max(re[ue]??0,oe)}if(le==="listening"||le==="hearing")re.happy=(re.happy??0)+ae*0.15;let L=le==="speaking"||X>0.02;if(z.feeling)for(let[k,oe]of Object.entries(E(z.feeling,(z.intensity??1)*s)))re[k]=Math.max(re[k]??0,L&&_.has(k)?oe*0.35:oe);let K={};if(z.weight>0.02&&z.viseme!=="rest")K[z.viseme]=z.weight*i;else K.aa=X*i;for(let[k,oe]of Object.entries(re))if(m(k))G[k]=ni(G[k]??0,oe,be,180);for(let k of Object.keys(G))if(!(k in re))G[k]=ni(G[k],0,be,180);for(let k of Object.keys(G))g.setValue(k,Math.min(1,G[k]));for(let k of hb)if(m(k))g.setValue(k,K[k]??0);if(m("blink"))g.setValue("blink",Y)}lt=ni(lt,Ke,be,Ke===0?260:60),h.scene.rotation.y=ut+lt;let Q=We<0?-1:j-We;if(Q>=je)We=-1;h.scene.position.y=we+(Q>=0?Math.sin(Q/je*Math.PI)*O*0.35:0),St=xt?.(be)===!0,h.update(be/1000),o.render(a,y)},Tt=0,Ot=0,zt=!1,en=!1,D=()=>!en&&!document.hidden&&!z.paused,Ht=(j)=>{if(Tt=0,!D())return;let be=Math.min(100,Ot?j-Ot:16);if(zt=!zt,!(z.phase==="idle"&&z.feeling===null&&j-B>1500&&We<0&&Ke===0&&Math.abs(lt)<0.002&&!St)||zt)Ot=j,Ct(j,be);Tt=requestAnimationFrame(Ht)},nt=()=>{if(!Tt&&D())Ot=0,Tt=requestAnimationFrame(Ht)},At=()=>{if(document.hidden)cancelAnimationFrame(Tt),Tt=0;else nt()};return document.addEventListener("visibilitychange",At),nt(),{get state(){return z},camera:y,target:Z,reframe(j){I(j),nt()},bone:(j)=>h.humanoid.getNormalizedBoneNode(j),get onPose(){return xt},set onPose(j){xt=j,St=!1,nt()},update(j){let be=fh(j).update,le=z.phase;if(z=Ro(z,be),z.phase!==le){if(B=performance.now(),z.phase==="listening"||z.phase==="hearing")se=Math.min(se,performance.now()+400)}h.scene.visible=z.visible,nt()},poke(){We=performance.now(),nt()},turn(j){Ke=Math.max(-1.2,Math.min(1.2,j)),nt()},setName(j){p(j),nt()},joints(){let{clientWidth:j,clientHeight:be}=e,le=new A,de=(v)=>h.humanoid.getRawBoneNode(v),_t=(v)=>{let F=Hm[v];while(F&&!de(F))F=Hm[F];return F??null},R=[];for(let{vrm:v}of Ws){let F=de(v);if(!F)continue;F.getWorldPosition(le).project(y),R.push({bone:v,parent:_t(v),x:(le.x+1)/2*j,y:(1-le.y)/2*be,depth:(le.z+1)/2})}return R},peek(){let j={mouth:X};for(let be of g?.expressions??[]){let le=g.getValue(be.expressionName)??0;if(le>0.001)j[be.expressionName]=Math.round(le*1000)/1000}return j},dispose(){en=!0,cancelAnimationFrame(Tt),document.removeEventListener("visibilitychange",At),Vt.disconnect(),f.map?.dispose(),f.dispose(),ti.deepDispose(h.scene),o.dispose()}}}var zm={POSITION:["byte","byte normalized","unsigned byte","unsigned byte normalized","short","short normalized","unsigned short","unsigned short normalized"],NORMAL:["byte normalized","short normalized"],TANGENT:["byte normalized","short normalized"],TEXCOORD:["byte","byte normalized","unsigned byte","short","short normalized","unsigned short"]};class Di{constructor(){this.textureUtils=null,this.pluginCallbacks=[],this.register(function(e){return new Ym(e)}),this.register(function(e){return new Zm(e)}),this.register(function(e){return new Jm(e)}),this.register(function(e){return new Qm(e)}),this.register(function(e){return new eg(e)}),this.register(function(e){return new tg(e)}),this.register(function(e){return new $m(e)}),this.register(function(e){return new jm(e)}),this.register(function(e){return new Km(e)}),this.register(function(e){return new ng(e)}),this.register(function(e){return new ig(e)}),this.register(function(e){return new sg(e)}),this.register(function(e){return new rg(e)}),this.register(function(e){return new og(e)})}register(e){if(this.pluginCallbacks.indexOf(e)===-1)this.pluginCallbacks.push(e);return this}unregister(e){if(this.pluginCallbacks.indexOf(e)!==-1)this.pluginCallbacks.splice(this.pluginCallbacks.indexOf(e),1);return this}setTextureUtils(e){return this.textureUtils=e,this}parse(e,t,n,i){let s=new qm,r=[];for(let o=0,a=this.pluginCallbacks.length;o<a;o++)r.push(this.pluginCallbacks[o](s));s.setPlugins(r),s.setTextureUtils(this.textureUtils),s.writeAsync(e,t,i).catch(n)}parseAsync(e,t){let n=this;return new Promise(function(i,s){n.parse(e,i,s,t)})}}var ht={POINTS:0,LINES:1,LINE_LOOP:2,LINE_STRIP:3,TRIANGLES:4,TRIANGLE_STRIP:5,TRIANGLE_FAN:6,BYTE:5120,UNSIGNED_BYTE:5121,SHORT:5122,UNSIGNED_SHORT:5123,INT:5124,UNSIGNED_INT:5125,FLOAT:5126,ARRAY_BUFFER:34962,ELEMENT_ARRAY_BUFFER:34963,NEAREST:9728,LINEAR:9729,NEAREST_MIPMAP_NEAREST:9984,LINEAR_MIPMAP_NEAREST:9985,NEAREST_MIPMAP_LINEAR:9986,LINEAR_MIPMAP_LINEAR:9987,CLAMP_TO_EDGE:33071,MIRRORED_REPEAT:33648,REPEAT:10497},Yu="KHR_mesh_quantization",Dn={};Dn[An]=ht.NEAREST;Dn[fr]=ht.NEAREST_MIPMAP_NEAREST;Dn[wi]=ht.NEAREST_MIPMAP_LINEAR;Dn[rn]=ht.LINEAR;Dn[Ki]=ht.LINEAR_MIPMAP_NEAREST;Dn[Rn]=ht.LINEAR_MIPMAP_LINEAR;Dn[ji]=ht.CLAMP_TO_EDGE;Dn[$i]=ht.REPEAT;Dn[dr]=ht.MIRRORED_REPEAT;var Vm={scale:"scale",position:"translation",quaternion:"rotation",morphTargetInfluences:"weights"},_b=new Te,Gm=12,xb=1179937895,yb=2,Wm=8,vb=1313821514,Mb=5130562;function Ui(e,t){return e.length===t.length&&e.every(function(n,i){return n===t[i]})}function Sb(e){return new TextEncoder().encode(e).buffer}function Eb(e){return Ui(e.elements,[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])}function bb(e,t,n){let i={min:Array(e.itemSize).fill(Number.POSITIVE_INFINITY),max:Array(e.itemSize).fill(Number.NEGATIVE_INFINITY)};for(let s=t;s<t+n;s++)for(let r=0;r<e.itemSize;r++){let o;if(e.itemSize>4)o=e.array[s*e.itemSize+r];else{if(r===0)o=e.getX(s);else if(r===1)o=e.getY(s);else if(r===2)o=e.getZ(s);else if(r===3)o=e.getW(s);if(e.normalized===!0)o=Ge.normalize(o,e.array)}i.min[r]=Math.min(i.min[r],o),i.max[r]=Math.max(i.max[r],o)}return i}function Xm(e){return Math.ceil(e/4)*4}function Zu(e,t=0){let n=Xm(e.byteLength);if(n!==e.byteLength){let i=new Uint8Array(n);if(i.set(new Uint8Array(e)),t!==0)for(let s=e.byteLength;s<n;s++)i[s]=t;return i.buffer}return e}function $u(){if(typeof document>"u"&&typeof OffscreenCanvas<"u")return new OffscreenCanvas(1,1);return document.createElement("canvas")}function Tb(e,t){if(typeof OffscreenCanvas<"u"&&e instanceof OffscreenCanvas){let n;if(t==="image/jpeg")n=0.92;else if(t==="image/webp")n=0.8;return e.convertToBlob({type:t,quality:n})}else return new Promise((n)=>e.toBlob(n,t))}class qm{constructor(){this.plugins=[],this.options={},this.pending=[],this.buffers=[],this.byteOffset=0,this.buffers=[],this.nodeMap=new Map,this.skins=[],this.extensionsUsed={},this.extensionsRequired={},this.uids=new Map,this.uid=0,this.json={asset:{version:"2.0",generator:"THREE.GLTFExporter r"+Zn}},this.cache={meshes:new Map,attributes:new Map,attributesNormalized:new Map,materials:new Map,textures:new Map,images:new Map,normalMaps:new Map},this.textureUtils=null}setPlugins(e){this.plugins=e}setTextureUtils(e){this.textureUtils=e}async writeAsync(e,t,n={}){if(this.options=Object.assign({binary:!1,trs:!1,onlyVisible:!0,maxTextureSize:1/0,animations:[],includeCustomExtensions:!1,copyright:null},n),this.options.animations.length>0)this.options.trs=!0;await this.processInputAsync(e),await Promise.all(this.pending);let i=this,{buffers:s,json:r}=i;n=i.options;let{extensionsUsed:o,extensionsRequired:a}=i,l=new Blob(s,{type:"application/octet-stream"}),c=Object.keys(o),u=Object.keys(a);if(c.length>0)r.extensionsUsed=c;if(u.length>0)r.extensionsRequired=u;if(r.buffers&&r.buffers.length>0)r.buffers[0].byteLength=l.size;if(n.copyright)r.asset.copyright=n.copyright;if(n.binary===!0){let h=new FileReader;h.readAsArrayBuffer(l),h.onloadend=function(){let d=Zu(h.result),f=new DataView(new ArrayBuffer(Wm));f.setUint32(0,d.byteLength,!0),f.setUint32(4,Mb,!0);let p=Zu(Sb(JSON.stringify(r)),32),g=new DataView(new ArrayBuffer(Wm));g.setUint32(0,p.byteLength,!0),g.setUint32(4,vb,!0);let m=new ArrayBuffer(Gm),_=new DataView(m);_.setUint32(0,xb,!0),_.setUint32(4,yb,!0);let E=Gm+g.byteLength+p.byteLength+f.byteLength+d.byteLength;_.setUint32(8,E,!0);let b=new Blob([m,g,p,f,d],{type:"application/octet-stream"}),M=new FileReader;M.readAsArrayBuffer(b),M.onloadend=function(){t(M.result)}}}else if(r.buffers&&r.buffers.length>0){let h=new FileReader;h.readAsDataURL(l),h.onloadend=function(){let d=h.result;r.buffers[0].uri=d,t(r)}}else t(r)}serializeUserData(e,t){if(Object.keys(e.userData).length===0)return;let n=this.options,i=this.extensionsUsed;try{let s=JSON.parse(JSON.stringify(e.userData));if(n.includeCustomExtensions&&s.gltfExtensions){if(t.extensions===void 0)t.extensions={};for(let r in s.gltfExtensions)t.extensions[r]=s.gltfExtensions[r],i[r]=!0;delete s.gltfExtensions}if(Object.keys(s).length>0)t.extras=s}catch(s){console.warn("THREE.GLTFExporter: userData of '"+e.name+"' won't be serialized because of JSON.stringify error - "+s.message)}}getUID(e,t=!1){if(this.uids.has(e)===!1){let i=new Map;i.set(!0,this.uid++),i.set(!1,this.uid++),this.uids.set(e,i)}return this.uids.get(e).get(t)}isNormalizedNormalAttribute(e){if(this.cache.attributesNormalized.has(e))return!1;let n=new A;for(let i=0,s=e.count;i<s;i++)if(Math.abs(n.fromBufferAttribute(e,i).length()-1)>0.0005)return!1;return!0}createNormalizedNormalAttribute(e){let t=this.cache;if(t.attributesNormalized.has(e))return t.attributesNormalized.get(e);let n=e.clone(),i=new A;for(let s=0,r=n.count;s<r;s++){if(i.fromBufferAttribute(n,s),i.x===0&&i.y===0&&i.z===0)i.setX(1);else i.normalize();n.setXYZ(s,i.x,i.y,i.z)}return t.attributesNormalized.set(e,n),n}applyTextureTransform(e,t){let n=!1,i={};if(t.offset.x!==0||t.offset.y!==0)i.offset=t.offset.toArray(),n=!0;if(t.rotation!==0)i.rotation=t.rotation,n=!0;if(t.repeat.x!==1||t.repeat.y!==1)i.scale=t.repeat.toArray(),n=!0;if(n)e.extensions=e.extensions||{},e.extensions.KHR_texture_transform=i,this.extensionsUsed.KHR_texture_transform=!0}async buildMetalRoughTextureAsync(e,t){if(e===t)return e;function n(d){if(d.colorSpace===Cn)return function(p){return p<0.04045?p*0.0773993808:Math.pow(p*0.9478672986+0.0521327014,2.4)};return function(p){return p}}if(e instanceof ws)e=await this.decompressTextureAsync(e);if(t instanceof ws)t=await this.decompressTextureAsync(t);let i=e?e.image:null,s=t?t.image:null,r=Math.max(i?i.width:0,s?s.width:0),o=Math.max(i?i.height:0,s?s.height:0),a=$u();a.width=r,a.height=o;let l=a.getContext("2d",{willReadFrequently:!0});l.fillStyle="#00ffff",l.fillRect(0,0,r,o);let c=l.getImageData(0,0,r,o);if(i){l.drawImage(i,0,0,r,o);let d=n(e),f=l.getImageData(0,0,r,o).data;for(let p=2;p<f.length;p+=4)c.data[p]=d(f[p]/256)*256}if(s){l.drawImage(s,0,0,r,o);let d=n(t),f=l.getImageData(0,0,r,o).data;for(let p=1;p<f.length;p+=4)c.data[p]=d(f[p]/256)*256}l.putImageData(c,0,0);let h=(e||t).clone();if(h.source=new es(a),h.colorSpace=Ri,h.channel=(e||t).channel,e&&t&&e.channel!==t.channel)console.warn("THREE.GLTFExporter: UV channels for metalnessMap and roughnessMap textures must match.");return console.warn("THREE.GLTFExporter: Merged metalnessMap and roughnessMap textures."),h}async buildNormalMapTextureAsync(e,t,n){if(e instanceof ws)e=await this.decompressTextureAsync(e);let i=e.image,s=$u();s.width=i.width,s.height=i.height;let r=s.getContext("2d",{willReadFrequently:!0});r.drawImage(i,0,0,s.width,s.height);let o=r.getImageData(0,0,s.width,s.height),a=o.data;for(let c=0;c<a.length;c+=4){if(t)a[c+0]=255-a[c+0];if(n)a[c+1]=255-a[c+1]}r.putImageData(o,0,0);let l=e.clone();return l.source=new es(s),l}async decompressTextureAsync(e,t=1/0){if(this.textureUtils===null)throw Error("THREE.GLTFExporter: setTextureUtils() must be called to process compressed textures.");return await this.textureUtils.decompress(e,t)}processBuffer(e){let t=this.json,n=this.buffers;if(!t.buffers)t.buffers=[{byteLength:0}];return n.push(e),0}processBufferView(e,t,n,i,s){let r=this.json;if(!r.bufferViews)r.bufferViews=[];let o;switch(t){case ht.BYTE:case ht.UNSIGNED_BYTE:o=1;break;case ht.SHORT:case ht.UNSIGNED_SHORT:o=2;break;default:o=4}let a=e.itemSize*o;if(s===ht.ARRAY_BUFFER)a=Math.ceil(a/4)*4;let l=Xm(i*a),c=new DataView(new ArrayBuffer(l)),u=0;for(let f=n;f<n+i;f++){for(let p=0;p<e.itemSize;p++){let g;if(e.itemSize>4)g=e.array[f*e.itemSize+p];else{if(p===0)g=e.getX(f);else if(p===1)g=e.getY(f);else if(p===2)g=e.getZ(f);else if(p===3)g=e.getW(f);if(e.normalized===!0)g=Ge.normalize(g,e.array)}if(t===ht.FLOAT)c.setFloat32(u,g,!0);else if(t===ht.INT)c.setInt32(u,g,!0);else if(t===ht.UNSIGNED_INT)c.setUint32(u,g,!0);else if(t===ht.SHORT)c.setInt16(u,g,!0);else if(t===ht.UNSIGNED_SHORT)c.setUint16(u,g,!0);else if(t===ht.BYTE)c.setInt8(u,g);else if(t===ht.UNSIGNED_BYTE)c.setUint8(u,g);u+=o}if(u%a!==0)u+=a-u%a}let h={buffer:this.processBuffer(c.buffer),byteOffset:this.byteOffset,byteLength:l};if(s!==void 0)h.target=s;if(s===ht.ARRAY_BUFFER)h.byteStride=a;return this.byteOffset+=l,r.bufferViews.push(h),{id:r.bufferViews.length-1,byteLength:0}}processBufferViewImage(e){let t=this,n=t.json;if(!n.bufferViews)n.bufferViews=[];return new Promise(function(i){let s=new FileReader;s.readAsArrayBuffer(e),s.onloadend=function(){let r=Zu(s.result),o={buffer:t.processBuffer(r),byteOffset:t.byteOffset,byteLength:r.byteLength};t.byteOffset+=r.byteLength,i(n.bufferViews.push(o)-1)}})}processAccessor(e,t,n,i){let s=this.json,r={1:"SCALAR",2:"VEC2",3:"VEC3",4:"VEC4",9:"MAT3",16:"MAT4"},o;if(e.array.constructor===Float32Array)o=ht.FLOAT;else if(e.array.constructor===Int32Array)o=ht.INT;else if(e.array.constructor===Uint32Array)o=ht.UNSIGNED_INT;else if(e.array.constructor===Int16Array)o=ht.SHORT;else if(e.array.constructor===Uint16Array)o=ht.UNSIGNED_SHORT;else if(e.array.constructor===Int8Array)o=ht.BYTE;else if(e.array.constructor===Uint8Array)o=ht.UNSIGNED_BYTE;else throw Error("THREE.GLTFExporter: Unsupported bufferAttribute component type: "+e.array.constructor.name);if(n===void 0)n=0;if(i===void 0||i===1/0)i=e.count;if(i===0)return null;let a=bb(e,n,i),l;if(t!==void 0)l=e===t.index?ht.ELEMENT_ARRAY_BUFFER:ht.ARRAY_BUFFER;let c=this.processBufferView(e,o,n,i,l),u={bufferView:c.id,byteOffset:c.byteOffset,componentType:o,count:i,max:a.max,min:a.min,type:r[e.itemSize]};if(e.normalized===!0)u.normalized=!0;if(!s.accessors)s.accessors=[];return s.accessors.push(u)-1}processImage(e,t,n,i="image/png"){if(e!==null){let s=this,{cache:r,json:o,options:a,pending:l}=s;if(!r.images.has(e))r.images.set(e,{});let c=r.images.get(e),u=i+":flipY/"+n.toString();if(c[u]!==void 0)return c[u];if(!o.images)o.images=[];let h={mimeType:i},d=$u();d.width=Math.min(e.width,a.maxTextureSize),d.height=Math.min(e.height,a.maxTextureSize);let f=d.getContext("2d",{willReadFrequently:!0});if(n===!0)f.translate(0,d.height),f.scale(1,-1);if(e.data!==void 0){if(t!==jn)console.error("GLTFExporter: Only RGBAFormat is supported.",t);if(e.width>a.maxTextureSize||e.height>a.maxTextureSize)console.warn("GLTFExporter: Image size is bigger than maxTextureSize",e);let g=new Uint8ClampedArray(e.height*e.width*4);for(let m=0;m<g.length;m+=4)g[m+0]=e.data[m+0],g[m+1]=e.data[m+1],g[m+2]=e.data[m+2],g[m+3]=e.data[m+3];f.putImageData(new ImageData(g,e.width,e.height),0,0)}else if(typeof HTMLImageElement<"u"&&e instanceof HTMLImageElement||typeof HTMLCanvasElement<"u"&&e instanceof HTMLCanvasElement||typeof ImageBitmap<"u"&&e instanceof ImageBitmap||typeof OffscreenCanvas<"u"&&e instanceof OffscreenCanvas)f.drawImage(e,0,0,d.width,d.height);else throw Error("THREE.GLTFExporter: Invalid image type. Use HTMLImageElement, HTMLCanvasElement, ImageBitmap or OffscreenCanvas.");if(a.binary===!0)l.push(Tb(d,i).then((g)=>s.processBufferViewImage(g)).then((g)=>{h.bufferView=g}));else h.uri=Kr.getDataURL(d,i);let p=o.images.push(h)-1;return c[u]=p,p}else throw Error("THREE.GLTFExporter: No valid image data found. Unable to process texture.")}processSampler(e){let t=this.json;if(!t.samplers)t.samplers=[];let n={magFilter:Dn[e.magFilter],minFilter:Dn[e.minFilter],wrapS:Dn[e.wrapS],wrapT:Dn[e.wrapT]};return t.samplers.push(n)-1}async processTextureAsync(e){let n=this.options,i=this.cache,s=this.json;if(i.textures.has(e))return i.textures.get(e);if(!s.textures)s.textures=[];if(e instanceof ws)e=await this.decompressTextureAsync(e,n.maxTextureSize);let r=e.userData.mimeType,o=this.processImage(e.image,e.format,e.flipY,r),a={sampler:this.processSampler(e)};if(r==="image/webp")a.extensions=a.extensions||{},a.extensions.EXT_texture_webp={source:o},this.extensionsUsed.EXT_texture_webp=!0,this.extensionsRequired.EXT_texture_webp=!0;else a.source=o;if(e.name)a.name=e.name;await this._invokeAllAsync(async function(c){c.writeTexture&&await c.writeTexture(e,a)});let l=s.textures.push(a)-1;return i.textures.set(e,l),l}async processMaterialAsync(e,t){let n=this.cache,i=this.json,s=t!==void 0&&t.hasAttribute("tangent"),r=e.normalMap?e.uuid+":"+s:e.uuid;if(n.materials.has(r))return n.materials.get(r);if(e.isShaderMaterial)return console.warn("GLTFExporter: THREE.ShaderMaterial not supported."),null;if(!i.materials)i.materials=[];let o={pbrMetallicRoughness:{}};if(e.isMeshStandardMaterial!==!0&&e.isMeshBasicMaterial!==!0)console.warn("GLTFExporter: Use MeshStandardMaterial or MeshBasicMaterial for best results.");let a=e.color.toArray().concat([e.opacity]);if(!Ui(a,[1,1,1,1]))o.pbrMetallicRoughness.baseColorFactor=a;if(e.isMeshStandardMaterial)o.pbrMetallicRoughness.metallicFactor=e.metalness,o.pbrMetallicRoughness.roughnessFactor=e.roughness;else o.pbrMetallicRoughness.metallicFactor=0,o.pbrMetallicRoughness.roughnessFactor=1;if(e.metalnessMap||e.roughnessMap){let c=await this.buildMetalRoughTextureAsync(e.metalnessMap,e.roughnessMap),u={index:await this.processTextureAsync(c),texCoord:c.channel};this.applyTextureTransform(u,c),o.pbrMetallicRoughness.metallicRoughnessTexture=u}if(e.map){let c={index:await this.processTextureAsync(e.map),texCoord:e.map.channel};this.applyTextureTransform(c,e.map),o.pbrMetallicRoughness.baseColorTexture=c}if(e.emissive){let c=e.emissive;if(Math.max(c.r,c.g,c.b)>0)o.emissiveFactor=e.emissive.toArray();if(e.emissiveMap){let h={index:await this.processTextureAsync(e.emissiveMap),texCoord:e.emissiveMap.channel};this.applyTextureTransform(h,e.emissiveMap),o.emissiveTexture=h}}if(e.normalMap){let c=e.normalScale,u=c.x<0,h=s?c.y<0:c.y>0,d=e.normalMap;if(u||h){if(n.normalMaps.has(e.normalMap)===!1)n.normalMaps.set(e.normalMap,{});let p=n.normalMaps.get(e.normalMap),g=`${u}:${h}`;if(p[g]===void 0)p[g]=await this.buildNormalMapTextureAsync(e.normalMap,u,h);d=p[g]}let f={index:await this.processTextureAsync(d),texCoord:e.normalMap.channel};if(Math.abs(c.x)!==1)f.scale=Math.abs(c.x);this.applyTextureTransform(f,e.normalMap),o.normalTexture=f}if(e.aoMap){let c={index:await this.processTextureAsync(e.aoMap),texCoord:e.aoMap.channel};if(e.aoMapIntensity!==1)c.strength=e.aoMapIntensity;this.applyTextureTransform(c,e.aoMap),o.occlusionTexture=c}if(e.transparent)o.alphaMode="BLEND";else if(e.alphaTest>0)o.alphaMode="MASK",o.alphaCutoff=e.alphaTest;if(e.side===jt)o.doubleSided=!0;if(e.name!=="")o.name=e.name;this.serializeUserData(e,o),await this._invokeAllAsync(async function(c){c.writeMaterialAsync&&await c.writeMaterialAsync(e,o)});let l=i.materials.push(o)-1;return n.materials.set(r,l),l}async processMeshAsync(e){let t=this.cache,n=this.json,i=[e.geometry.uuid];if(Array.isArray(e.material))for(let b=0,M=e.material.length;b<M;b++)i.push(e.material[b].uuid);else i.push(e.material.uuid);let s=i.join(":");if(t.meshes.has(s))return t.meshes.get(s);let r=e.geometry,o;if(e.isLineSegments)o=ht.LINES;else if(e.isLineLoop)o=ht.LINE_LOOP;else if(e.isLine)o=ht.LINE_STRIP;else if(e.isPoints)o=ht.POINTS;else o=e.material.wireframe?ht.LINES:ht.TRIANGLES;let a={},l={},c=[],u=[],h={uv:"TEXCOORD_0",uv1:"TEXCOORD_1",uv2:"TEXCOORD_2",uv3:"TEXCOORD_3",color:"COLOR_0",skinWeight:"WEIGHTS_0",skinIndex:"JOINTS_0"},d=r.getAttribute("normal");if(d!==void 0&&!this.isNormalizedNormalAttribute(d))console.warn("THREE.GLTFExporter: Creating normalized normal attribute from the non-normalized one."),r.setAttribute("normal",this.createNormalizedNormalAttribute(d));let f=null;for(let b in r.attributes){if(b.slice(0,5)==="morph")continue;let M=r.attributes[b];if(b=h[b]||b.toUpperCase(),!/^(POSITION|NORMAL|TANGENT|TEXCOORD_\d+|COLOR_\d+|JOINTS_\d+|WEIGHTS_\d+)$/.test(b)&&!b.startsWith("_"))b="_"+b;if(t.attributes.has(this.getUID(M))){l[b]=t.attributes.get(this.getUID(M));continue}f=null;let S=M.array;if(b==="JOINTS_0"&&!(S instanceof Uint16Array)&&!(S instanceof Uint8Array))console.warn('GLTFExporter: Attribute "skinIndex" converted to type UNSIGNED_SHORT.'),f=Di.Utils.toTypedBufferAttribute(M,Uint16Array);else if((S instanceof Uint32Array||S instanceof Int32Array)&&!b.startsWith("_"))console.warn(`GLTFExporter: Attribute "${b}" converted to type FLOAT.`),f=Di.Utils.toTypedBufferAttribute(M,Float32Array);let x=this.processAccessor(f||M,r);if(x!==null){if(!b.startsWith("_"))this.detectMeshQuantization(b,M);l[b]=x,t.attributes.set(this.getUID(M),x)}}if(d!==void 0)r.setAttribute("normal",d);if(Object.keys(l).length===0)return null;if(e.morphTargetInfluences!==void 0&&e.morphTargetInfluences.length>0){let b=[],M=[],T={};if(e.morphTargetDictionary!==void 0)for(let S in e.morphTargetDictionary)T[e.morphTargetDictionary[S]]=S;for(let S=0;S<e.morphTargetInfluences.length;++S){let x={},y=!1;for(let C in r.morphAttributes){if(C!=="position"&&C!=="normal"){if(!y)console.warn("GLTFExporter: Only POSITION and NORMAL morph are supported."),y=!0;continue}let N=r.morphAttributes[C][S],P=C.toUpperCase(),O=r.attributes[C];if(t.attributes.has(this.getUID(N,!0))){x[P]=t.attributes.get(this.getUID(N,!0));continue}let Z=N.clone();if(!r.morphTargetsRelative)for(let I=0,J=N.count;I<J;I++)for(let z=0;z<N.itemSize;z++){if(z===0)Z.setX(I,N.getX(I)-O.getX(I));if(z===1)Z.setY(I,N.getY(I)-O.getY(I));if(z===2)Z.setZ(I,N.getZ(I)-O.getZ(I));if(z===3)Z.setW(I,N.getW(I)-O.getW(I))}x[P]=this.processAccessor(Z,r),t.attributes.set(this.getUID(O,!0),x[P])}if(u.push(x),b.push(e.morphTargetInfluences[S]),e.morphTargetDictionary!==void 0)M.push(T[S])}if(a.weights=b,M.length>0)a.extras={},a.extras.targetNames=M}let p=Array.isArray(e.material);if(p&&r.groups.length===0)return null;let g=!1;if(p&&r.index===null){let b=[];for(let M=0,T=r.attributes.position.count;M<T;M++)b[M]=M;r.setIndex(b),g=!0}let m=p?e.material:[e.material],_=p?r.groups:[{materialIndex:0,start:void 0,count:void 0}];for(let b=0,M=_.length;b<M;b++){let T={mode:o,attributes:l};if(this.serializeUserData(r,T),u.length>0)T.targets=u;if(r.index!==null){let x=this.getUID(r.index);if(_[b].start!==void 0||_[b].count!==void 0)x+=":"+_[b].start+":"+_[b].count;if(t.attributes.has(x))T.indices=t.attributes.get(x);else T.indices=this.processAccessor(r.index,r,_[b].start,_[b].count),t.attributes.set(x,T.indices);if(T.indices===null)delete T.indices}let S=await this.processMaterialAsync(m[_[b].materialIndex],r);if(S!==null)T.material=S;c.push(T)}if(g===!0)r.setIndex(null);if(a.primitives=c,!n.meshes)n.meshes=[];await this._invokeAllAsync(function(b){b.writeMesh&&b.writeMesh(e,a)});let E=n.meshes.push(a)-1;return t.meshes.set(s,E),E}detectMeshQuantization(e,t){if(this.extensionsUsed[Yu])return;let n=void 0;switch(t.array.constructor){case Int8Array:n="byte";break;case Uint8Array:n="unsigned byte";break;case Int16Array:n="short";break;case Uint16Array:n="unsigned short";break;default:return}if(t.normalized)n+=" normalized";let i=e.split("_",1)[0];if(zm[i]&&zm[i].includes(n))this.extensionsUsed[Yu]=!0,this.extensionsRequired[Yu]=!0}processCamera(e){let t=this.json;if(!t.cameras)t.cameras=[];let n=e.isOrthographicCamera,i={type:n?"orthographic":"perspective"};if(n)i.orthographic={xmag:e.right,ymag:e.top,zfar:e.far<=0?0.001:e.far,znear:e.near<0?0:e.near};else i.perspective={aspectRatio:e.aspect,yfov:Ge.degToRad(e.fov),zfar:e.far<=0?0.001:e.far,znear:e.near<0?0:e.near};if(e.name!=="")i.name=e.type;return t.cameras.push(i)-1}processAnimation(e,t){let n=this.json,i=this.nodeMap;if(!n.animations)n.animations=[];e=Di.Utils.mergeMorphTargetTracks(e.clone(),t);let s=e.tracks,r=[],o=[];for(let l=0;l<s.length;++l){let c=s[l],u=pt.parseTrackName(c.name),h=pt.findNode(t,u.nodeName),d=Vm[u.propertyName];if(u.objectName==="bones")if(h.isSkinnedMesh===!0)h=h.skeleton.getBoneByName(u.objectIndex);else h=void 0;if(!h||!d){console.warn('THREE.GLTFExporter: Could not export animation track "%s".',c.name);continue}let f=1,p=c.values.length/c.times.length;if(d===Vm.morphTargetInfluences)p/=h.morphTargetInfluences.length;let g;if(c.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline===!0)g="CUBICSPLINE",p/=3;else if(c.getInterpolation()===Zr)g="STEP";else g="LINEAR";o.push({input:this.processAccessor(new Be(c.times,f)),output:this.processAccessor(new Be(c.values,p)),interpolation:g}),r.push({sampler:o.length-1,target:{node:i.get(h),path:d}})}let a={name:e.name||"clip_"+n.animations.length,samplers:o,channels:r};return this.serializeUserData(e,a),n.animations.push(a),n.animations.length-1}processSkin(e){let t=this.json,n=this.nodeMap,i=t.nodes[n.get(e)],s=e.skeleton;if(s===void 0)return null;let r=e.skeleton.bones[0];if(r===void 0)return null;let o=[],a=new Float32Array(s.bones.length*16),l=new Ce;for(let u=0;u<s.bones.length;++u)o.push(n.get(s.bones[u])),l.copy(s.boneInverses[u]),l.multiply(e.bindMatrix).toArray(a,u*16);if(t.skins===void 0)t.skins=[];return t.skins.push({inverseBindMatrices:this.processAccessor(new Be(a,16)),joints:o,skeleton:n.get(r)}),i.skin=t.skins.length-1}async processNodeAsync(e){let t=this.json,n=this.options,i=this.nodeMap;if(!t.nodes)t.nodes=[];if(e.pivot!==null)return await this._processNodeWithPivotAsync(e);let s={};if(n.trs){let o=e.quaternion.toArray(),a=e.position.toArray(),l=e.scale.toArray();if(!Ui(o,[0,0,0,1]))s.rotation=o;if(!Ui(a,[0,0,0]))s.translation=a;if(!Ui(l,[1,1,1]))s.scale=l}else{if(e.matrixAutoUpdate)e.updateMatrix();if(Eb(e.matrix)===!1)s.matrix=e.matrix.elements}if(e.name!=="")s.name=String(e.name);if(this.serializeUserData(e,s),e.isMesh||e.isLine||e.isPoints){let o=await this.processMeshAsync(e);if(o!==null)s.mesh=o}else if(e.isCamera)s.camera=this.processCamera(e);if(e.isSkinnedMesh)this.skins.push(e);let r=t.nodes.push(s)-1;if(i.set(e,r),e.children.length>0){let o=[];for(let a=0,l=e.children.length;a<l;a++){let c=e.children[a];if(c.visible||n.onlyVisible===!1){let u=await this.processNodeAsync(c);if(u!==null)o.push(u)}}if(o.length>0)s.children=o}return await this._invokeAllAsync(function(o){o.writeNode&&o.writeNode(e,s)}),r}async _processNodeWithPivotAsync(e){let t=this.json,n=this.options,i=this.nodeMap,s=e.pivot,r={},o=e.quaternion.toArray(),a=[e.position.x+s.x,e.position.y+s.y,e.position.z+s.z],l=e.scale.toArray();if(!Ui(o,[0,0,0,1]))r.rotation=o;if(!Ui(a,[0,0,0]))r.translation=a;if(!Ui(l,[1,1,1]))r.scale=l;if(r.extras={pivot:s.toArray()},e.name!=="")r.name=String(e.name);this.serializeUserData(e,r);let c=t.nodes.push(r)-1;i.set(e,c);let u={},h=[-s.x,-s.y,-s.z];if(!Ui(h,[0,0,0]))u.translation=h;if(e.isMesh||e.isLine||e.isPoints){let p=await this.processMeshAsync(e);if(p!==null)u.mesh=p}else if(e.isCamera)u.camera=this.processCamera(e);if(e.isSkinnedMesh)this.skins.push(e);let f=[t.nodes.push(u)-1];if(e.children.length>0){let p=[];for(let g=0,m=e.children.length;g<m;g++){let _=e.children[g];if(_.visible||n.onlyVisible===!1){let E=await this.processNodeAsync(_);if(E!==null)p.push(E)}}if(p.length>0)u.children=p}return r.children=f,await this._invokeAllAsync(function(p){p.writeNode&&p.writeNode(e,r)}),c}async processSceneAsync(e){let t=this.json,n=this.options;if(!t.scenes)t.scenes=[],t.scene=0;let i={};if(e.name!=="")i.name=e.name;t.scenes.push(i);let s=[];for(let r=0,o=e.children.length;r<o;r++){let a=e.children[r];if(a.visible||n.onlyVisible===!1){let l=await this.processNodeAsync(a);if(l!==null)s.push(l)}}if(s.length>0)i.nodes=s;this.serializeUserData(e,i)}async processObjectsAsync(e){let t=new Kn;t.name="AuxScene";for(let n=0;n<e.length;n++)t.children.push(e[n]);await this.processSceneAsync(t)}async processInputAsync(e){let t=this.options;e=e instanceof Array?e:[e],await this._invokeAllAsync(function(i){i.beforeParse&&i.beforeParse(e)});let n=[];for(let i=0;i<e.length;i++)if(e[i]instanceof Kn)await this.processSceneAsync(e[i]);else n.push(e[i]);if(n.length>0)await this.processObjectsAsync(n);for(let i=0;i<this.skins.length;++i)this.processSkin(this.skins[i]);if(e.length===1)for(let i=0;i<t.animations.length;++i)this.processAnimation(t.animations[i],e[0]);else for(let i=0;i<e.length;i++){let s=t.animations[i]||[];for(let r=0;r<s.length;++r)this.processAnimation(s[r],e[i])}await this._invokeAllAsync(function(i){i.afterParse&&i.afterParse(e)})}async _invokeAllAsync(e){for(let t=0,n=this.plugins.length;t<n;t++)await e(this.plugins[t])}}class Ym{constructor(e){this.writer=e,this.name="KHR_lights_punctual"}writeNode(e,t){if(!e.isLight)return;if(!e.isDirectionalLight&&!e.isPointLight&&!e.isSpotLight){console.warn("THREE.GLTFExporter: Only directional, point, and spot lights are supported.",e);return}let n=this.writer,{json:i,extensionsUsed:s}=n,r={};if(e.name)r.name=e.name;if(r.color=e.color.toArray(),r.intensity=e.intensity,e.isDirectionalLight)r.type="directional";else if(e.isPointLight){if(r.type="point",e.distance>0)r.range=e.distance}else if(e.isSpotLight){if(r.type="spot",e.distance>0)r.range=e.distance;r.spot={},r.spot.innerConeAngle=(1-e.penumbra)*e.angle,r.spot.outerConeAngle=e.angle}if(e.decay!==void 0&&e.decay!==2)console.warn("THREE.GLTFExporter: Light decay may be lost. glTF is physically-based, and expects light.decay=2.");if(e.target&&(e.target.parent!==e||e.target.position.x!==0||e.target.position.y!==0||e.target.position.z!==-1))console.warn("THREE.GLTFExporter: Light direction may be lost. For best results, make light.target a child of the light with position 0,0,-1.");if(!s[this.name])i.extensions=i.extensions||{},i.extensions[this.name]={lights:[]},s[this.name]=!0;let o=i.extensions[this.name].lights;o.push(r),t.extensions=t.extensions||{},t.extensions[this.name]={light:o.length-1}}}class Zm{constructor(e){this.writer=e,this.name="KHR_materials_unlit"}async writeMaterialAsync(e,t){if(!e.isMeshBasicMaterial)return;let i=this.writer.extensionsUsed;t.extensions=t.extensions||{},t.extensions[this.name]={},i[this.name]=!0,t.pbrMetallicRoughness.metallicFactor=0,t.pbrMetallicRoughness.roughnessFactor=0.9}}class $m{constructor(e){this.writer=e,this.name="KHR_materials_clearcoat"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.clearcoat===0)return;let n=this.writer,i=n.extensionsUsed,s={};if(s.clearcoatFactor=e.clearcoat,e.clearcoatMap){let r={index:await n.processTextureAsync(e.clearcoatMap),texCoord:e.clearcoatMap.channel};n.applyTextureTransform(r,e.clearcoatMap),s.clearcoatTexture=r}if(s.clearcoatRoughnessFactor=e.clearcoatRoughness,e.clearcoatRoughnessMap){let r={index:await n.processTextureAsync(e.clearcoatRoughnessMap),texCoord:e.clearcoatRoughnessMap.channel};n.applyTextureTransform(r,e.clearcoatRoughnessMap),s.clearcoatRoughnessTexture=r}if(e.clearcoatNormalMap){let r={index:await n.processTextureAsync(e.clearcoatNormalMap),texCoord:e.clearcoatNormalMap.channel};if(e.clearcoatNormalScale.x!==1)r.scale=e.clearcoatNormalScale.x;n.applyTextureTransform(r,e.clearcoatNormalMap),s.clearcoatNormalTexture=r}t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class jm{constructor(e){this.writer=e,this.name="KHR_materials_dispersion"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.dispersion===0)return;let i=this.writer.extensionsUsed,s={};s.dispersion=e.dispersion,t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class Km{constructor(e){this.writer=e,this.name="KHR_materials_iridescence"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.iridescence===0)return;let n=this.writer,i=n.extensionsUsed,s={};if(s.iridescenceFactor=e.iridescence,e.iridescenceMap){let r={index:await n.processTextureAsync(e.iridescenceMap),texCoord:e.iridescenceMap.channel};n.applyTextureTransform(r,e.iridescenceMap),s.iridescenceTexture=r}if(s.iridescenceIor=e.iridescenceIOR,s.iridescenceThicknessMinimum=e.iridescenceThicknessMinimum,s.iridescenceThicknessMaximum=e.iridescenceThicknessMaximum,e.iridescenceThicknessMap){let r={index:await n.processTextureAsync(e.iridescenceThicknessMap),texCoord:e.iridescenceThicknessMap.channel};n.applyTextureTransform(r,e.iridescenceThicknessMap),s.iridescenceThicknessTexture=r}t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class Jm{constructor(e){this.writer=e,this.name="KHR_materials_transmission"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.transmission===0)return;let n=this.writer,i=n.extensionsUsed,s={};if(s.transmissionFactor=e.transmission,e.transmissionMap){let r={index:await n.processTextureAsync(e.transmissionMap),texCoord:e.transmissionMap.channel};n.applyTextureTransform(r,e.transmissionMap),s.transmissionTexture=r}t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class Qm{constructor(e){this.writer=e,this.name="KHR_materials_volume"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.transmission===0)return;let n=this.writer,i=n.extensionsUsed,s={};if(s.thicknessFactor=e.thickness,e.thicknessMap){let r={index:await n.processTextureAsync(e.thicknessMap),texCoord:e.thicknessMap.channel};n.applyTextureTransform(r,e.thicknessMap),s.thicknessTexture=r}if(e.attenuationDistance!==1/0)s.attenuationDistance=e.attenuationDistance;s.attenuationColor=e.attenuationColor.toArray(),t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class eg{constructor(e){this.writer=e,this.name="KHR_materials_ior"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.ior===1.5)return;let i=this.writer.extensionsUsed,s={};s.ior=e.ior,t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class tg{constructor(e){this.writer=e,this.name="KHR_materials_specular"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.specularIntensity===1&&e.specularColor.equals(_b)&&!e.specularIntensityMap&&!e.specularColorMap)return;let n=this.writer,i=n.extensionsUsed,s={};if(e.specularIntensityMap){let r={index:await n.processTextureAsync(e.specularIntensityMap),texCoord:e.specularIntensityMap.channel};n.applyTextureTransform(r,e.specularIntensityMap),s.specularTexture=r}if(e.specularColorMap){let r={index:await n.processTextureAsync(e.specularColorMap),texCoord:e.specularColorMap.channel};n.applyTextureTransform(r,e.specularColorMap),s.specularColorTexture=r}s.specularFactor=e.specularIntensity,s.specularColorFactor=e.specularColor.toArray(),t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class ng{constructor(e){this.writer=e,this.name="KHR_materials_sheen"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.sheen==0)return;let n=this.writer,i=n.extensionsUsed,s={};if(e.sheenRoughnessMap){let r={index:await n.processTextureAsync(e.sheenRoughnessMap),texCoord:e.sheenRoughnessMap.channel};n.applyTextureTransform(r,e.sheenRoughnessMap),s.sheenRoughnessTexture=r}if(e.sheenColorMap){let r={index:await n.processTextureAsync(e.sheenColorMap),texCoord:e.sheenColorMap.channel};n.applyTextureTransform(r,e.sheenColorMap),s.sheenColorTexture=r}s.sheenRoughnessFactor=e.sheenRoughness,s.sheenColorFactor=e.sheenColor.toArray(),t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class ig{constructor(e){this.writer=e,this.name="KHR_materials_anisotropy"}async writeMaterialAsync(e,t){if(!e.isMeshPhysicalMaterial||e.anisotropy==0)return;let n=this.writer,i=n.extensionsUsed,s={};if(e.anisotropyMap){let r={index:await n.processTextureAsync(e.anisotropyMap)};n.applyTextureTransform(r,e.anisotropyMap),s.anisotropyTexture=r}s.anisotropyStrength=e.anisotropy,s.anisotropyRotation=e.anisotropyRotation,t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class sg{constructor(e){this.writer=e,this.name="KHR_materials_emissive_strength"}async writeMaterialAsync(e,t){if(!e.isMeshStandardMaterial||e.emissiveIntensity===1)return;let i=this.writer.extensionsUsed,s={};s.emissiveStrength=e.emissiveIntensity,t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class rg{constructor(e){this.writer=e,this.name="EXT_materials_bump"}async writeMaterialAsync(e,t){if(!e.isMeshStandardMaterial||e.bumpScale===1&&!e.bumpMap)return;let n=this.writer,i=n.extensionsUsed,s={};if(e.bumpMap){let r={index:await n.processTextureAsync(e.bumpMap),texCoord:e.bumpMap.channel};n.applyTextureTransform(r,e.bumpMap),s.bumpTexture=r}s.bumpFactor=e.bumpScale,t.extensions=t.extensions||{},t.extensions[this.name]=s,i[this.name]=!0}}class og{constructor(e){this.writer=e,this.name="EXT_mesh_gpu_instancing"}writeNode(e,t){if(!e.isInstancedMesh)return;let n=this.writer,i=e,s=new Float32Array(i.count*3),r=new Float32Array(i.count*4),o=new Float32Array(i.count*3),a=new Ce,l=new A,c=new _e,u=new A;for(let d=0;d<i.count;d++)i.getMatrixAt(d,a),a.decompose(l,c,u),l.toArray(s,d*3),c.toArray(r,d*4),u.toArray(o,d*3);let h={TRANSLATION:n.processAccessor(new Be(s,3)),ROTATION:n.processAccessor(new Be(r,4)),SCALE:n.processAccessor(new Be(o,3))};if(i.instanceColor)h._COLOR_0=n.processAccessor(i.instanceColor);t.extensions=t.extensions||{},t.extensions[this.name]={attributes:h},n.extensionsUsed[this.name]=!0,n.extensionsRequired[this.name]=!0}}Di.Utils={insertKeyframe:function(e,t){let i=e.getValueSize(),s=new e.TimeBufferType(e.times.length+1),r=new e.ValueBufferType(e.values.length+i),o=e.createInterpolant(new e.ValueBufferType(i)),a;if(e.times.length===0){s[0]=t;for(let l=0;l<i;l++)r[l]=0;a=0}else if(t<e.times[0]){if(Math.abs(e.times[0]-t)<0.001)return 0;s[0]=t,s.set(e.times,1),r.set(o.evaluate(t),0),r.set(e.values,i),a=0}else if(t>e.times[e.times.length-1]){if(Math.abs(e.times[e.times.length-1]-t)<0.001)return e.times.length-1;s[s.length-1]=t,s.set(e.times,0),r.set(e.values,0),r.set(o.evaluate(t),e.values.length),a=s.length-1}else for(let l=0;l<e.times.length;l++){if(Math.abs(e.times[l]-t)<0.001)return l;if(e.times[l]<t&&e.times[l+1]>t){s.set(e.times.slice(0,l+1),0),s[l+1]=t,s.set(e.times.slice(l+1),l+2),r.set(e.values.slice(0,(l+1)*i),0),r.set(o.evaluate(t),(l+1)*i),r.set(e.values.slice((l+1)*i),(l+2)*i),a=l+1;break}}return e.times=s,e.values=r,a},mergeMorphTargetTracks:function(e,t){let n=[],i={},s=e.tracks;for(let r=0;r<s.length;++r){let o=s[r],a=pt.parseTrackName(o.name),l=pt.findNode(t,a.nodeName);if(a.propertyName!=="morphTargetInfluences"||a.propertyIndex===void 0){n.push(o);continue}if(o.createInterpolant!==o.InterpolantFactoryMethodDiscrete&&o.createInterpolant!==o.InterpolantFactoryMethodLinear){if(o.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline)throw Error("THREE.GLTFExporter: Cannot merge tracks with glTF CUBICSPLINE interpolation.");console.warn("THREE.GLTFExporter: Morph target interpolation mode not yet supported. Using LINEAR instead."),o=o.clone(),o.setInterpolation(mr)}let c=l.morphTargetInfluences.length,u=l.morphTargetDictionary[a.propertyIndex];if(u===void 0)throw Error("THREE.GLTFExporter: Morph target name not found: "+a.propertyIndex);let h;if(i[l.uuid]===void 0){h=o.clone();let f=new h.ValueBufferType(c*h.times.length);for(let p=0;p<h.times.length;p++)f[p*c+u]=h.values[p];h.name=(a.nodeName||"")+".morphTargetInfluences",h.values=f,i[l.uuid]=h,n.push(h);continue}let d=o.createInterpolant(new o.ValueBufferType(1));h=i[l.uuid];for(let f=0;f<h.times.length;f++)h.values[f*c+u]=d.evaluate(h.times[f]);for(let f=0;f<o.times.length;f++){let p=this.insertKeyframe(h,o.times[f]);h.values[p*c+u]=o.values[f]}}return e.tracks=n,e},toTypedBufferAttribute:function(e,t){let n=new Be(new t(e.count*e.itemSize),e.itemSize,!1);if(!e.normalized&&!e.isInterleavedBufferAttribute)return n.array.set(e.array),n;for(let i=0,s=e.count;i<s;i++)for(let r=0;r<e.itemSize;r++)n.setComponent(i,r,e.getComponent(i,r));return n}};var ag=Ge.degToRad(62),el=(e)=>new A(e*Math.cos(ag),-Math.sin(ag),0),wb={hips:[null,new A(0,0.17,0)],spine:["hips",new A(0,0.045,0)],chest:["spine",new A(0,0.06,0)],neck:["chest",new A(0,0.055,0)],head:["neck",new A(0,0.035,0)],leftShoulder:["chest",new A(0.025,0.04,0)],rightShoulder:["chest",new A(-0.025,0.04,0)],leftUpperArm:["leftShoulder",new A(0.06,0,0)],rightUpperArm:["rightShoulder",new A(-0.06,0,0)],leftLowerArm:["leftUpperArm",el(1).multiplyScalar(0.085)],rightLowerArm:["rightUpperArm",el(-1).multiplyScalar(0.085)],leftHand:["leftLowerArm",el(1).multiplyScalar(0.075)],rightHand:["rightLowerArm",el(-1).multiplyScalar(0.075)],leftUpperLeg:["hips",new A(0.045,-0.015,0)],rightUpperLeg:["hips",new A(-0.045,-0.015,0)],leftLowerLeg:["leftUpperLeg",new A(0,-0.075,0)],rightLowerLeg:["rightUpperLeg",new A(0,-0.075,0)],leftFoot:["leftLowerLeg",new A(0,-0.068,0)],rightFoot:["rightLowerLeg",new A(0,-0.068,0)]},Mo=0.14,rl=0.12,Ab=0.05,tl=0.012,nl=0.024,il=0.03,Rb=-0.062;function Cb(e,t,n){return[e,rl+t,Math.sqrt(Math.max(0,Mo*Mo-e*e-t*t))+n]}function Pb(e=40,t=3){let n=[[0,0]],i=[];for(let r=1;r<=t;r++)for(let o=0;o<e;o++){let a=o/e*Math.PI*2,l=r/t;n.push([Math.cos(a)*l,Math.sin(a)*l])}let s=(r,o)=>r===0?0:1+(r-1)*e+o%e;for(let r=0;r<e;r++)i.push(s(0,0),s(1,r),s(1,r+1));for(let r=1;r<t;r++)for(let o=0;o<e;o++)i.push(s(r,o),s(r+1,o),s(r+1,o+1),s(r,o),s(r+1,o+1),s(r,o+1));return{unit:n,tris:i}}function sl(e,t,n,i,s){let r=Pb(),o=new $e,a=(c)=>new vt(r.unit.flatMap((u,h)=>Cb(...c(u,h),i)),3);o.setAttribute("position",a(t)),o.setIndex(r.tris),o.morphAttributes.position=Object.entries(n).map(([c,u])=>{let h=a(u);return h.name=c,h}),o.computeVertexNormals();let l=new Rt(o,s);return l.name=e,l.updateMorphTargets(),l}var Ku=()=>new $t({color:"#171a22"}),Ib=()=>new $t({color:"#ffffff"});function lg(e){let t=e==="L"?1:-1,n=t*Ab,i=(p,g=0,m=0,_=1)=>([E,b])=>{let[M,T]=p(E,b);return[n+g+M*nl*_,tl+m+T*il*_]},s=(p)=>(1-t*p)/2,r={blink:i((p,g)=>[p*1.05,g*0.08-0.25*(1-p*p)]),lookLeft:i((p,g)=>[p,g],0.012),lookRight:i((p,g)=>[p,g],-0.012),lookUp:i((p,g)=>[p,g],0,0.01),lookDown:i((p,g)=>[p,g],0,-0.01),happy:i((p,g)=>[p*1.05,g<0?g*0.1+0.05:g*0.6+0.05]),relaxed:i((p,g)=>[p,g>0?g*0.1-0.2:g*0.85-0.2]),sad:i((p,g)=>[p,g>0?g*0.6-0.7*(1-s(p))*g:g*0.8]),angry:i((p,g)=>[p,g>0?g*0.6-0.9*s(p)*g:g*0.7]),surprised:i((p,g)=>[p,g],0,0.004,1.25)},o=-0.32,a=0.38,l=0.28,c=(p,g=1)=>([m,_],E)=>{let b=-0.32+m*0.28*g,M=0.38+_*0.28*g,T=[n+b*nl,tl+M*il];if(!p)return T;let S=p([-0.32,0.38],E),x=[n+-0.32*nl,tl+0.38*il];return[T[0]+S[0]-x[0],T[1]+S[1]-x[1]]},u={};for(let[p,g]of Object.entries(r))u[p]=p==="blink"||p==="happy"?c(g,0):c(g);let h=tl+il+0.018,d=(p)=>([g,m])=>[n+g*nl*0.95,h+m*0.0035+p(g)],f={happy:d((p)=>0.006+0.004*(1-p*p)),relaxed:d(()=>-0.006),sad:d((p)=>0.014*s(p)-0.004),angry:d((p)=>-0.016*s(p)+0.002),surprised:d(()=>0.014)};return[sl(`Eye${e}`,i((p,g)=>[p,g]),r,0.002,Ku()),sl(`Glint${e}`,c(null),u,0.003,Ib()),sl(`Brow${e}`,d(()=>0),f,0.002,Ku())]}var Lb={aa:[0.024,0.022,0],ih:[0.034,0.009,0.003],ee:[0.036,0.011,0.004],oh:[0.02,0.019,0],ou:[0.014,0.014,0],happy:[0.036,0.007,0.014],sad:[0.026,0.004,-0.012],angry:[0.026,0.004,-0.007],relaxed:[0.03,0.004,0.008],surprised:[0.014,0.016,0]},Nb=[0.03,0.0035,0.008];function Ub(){let e=([n,i,s])=>([r,o])=>[r*n,Rb+o*i+s*r*r],t=Object.fromEntries(Object.entries(Lb).map(([n,i])=>[n,e(i)]));return sl("Mouth",e(Nb),t,0.002,Ku())}var cg=0.011,ju=0.017;function ug(e,t,n,i){let s=e.length(),r=new As(t,Math.max(0.001,s),4,12);r.translate(0,s/2,0);let o=new Rt(r,n);return o.quaternion.setFromUnitVectors(new A(0,1,0),e.clone().normalize()),o.name=i,o}function Db(e,t,n){let i=new Rt(new Ii(e,24,16),t);return i.name=n,i}function Ob(){let e=new wt;e.name="SkeletonBuddy";let t=new Nn({color:"#e9e6df",roughness:0.55,metalness:0}),n=new Nn({color:"#f97316",emissive:"#7c2d12",roughness:0.4,metalness:0}),i=new Nn({color:"#ec4899",emissive:"#6b1a43",roughness:0.4,metalness:0}),s=new Map,r=(u)=>wb[u]??(()=>{throw Error(`no rest position for ${u}`)})();for(let{vrm:u}of Ws){let[h,d]=r(u),f=new ot;f.name=u,f.position.copy(d),(h?s.get(h):e).add(f),s.set(u,f)}for(let{vrm:u}of Ws){let[h,d]=r(u),f=s.get(u);if(h)s.get(h).add(ug(d,cg,t,`Stick_${h}_${u}`));let p=u==="leftHand"||u==="rightHand";f.add(Db(p?ju*1.5:u==="hips"?ju*1.25:ju,p?i:n,`Joint_${u}`))}for(let u of["leftFoot","rightFoot"])s.get(u).add(ug(new A(0,-0.004,0.045),cg,t,`Toe_${u}`));let o=s.get("head"),a=new Rt(new Ii(Mo,48,32),new Nn({color:"#f4f2ec",roughness:0.6,metalness:0}));a.name="Skull",a.position.set(0,rl,0),o.add(a);let l=new Rt(new so(Mo*1.004,0.0028,8,96),n);l.name="HeadRing",l.position.set(0,rl,0),o.add(l);let c=new wt;c.name="Face";for(let u of[...lg("L"),...lg("R"),Ub()])c.add(u);return o.add(c),e}var Fb={happy:[{morph:"happy"}],angry:[{morph:"angry"}],sad:[{morph:"sad"}],relaxed:[{morph:"relaxed"}],surprised:[{morph:"surprised"}],aa:[{morph:"aa"}],ih:[{morph:"ih"}],ee:[{morph:"ee"}],oh:[{morph:"oh"}],ou:[{morph:"ou"}],blink:[{morph:"blink"}],blinkLeft:[{morph:"blink",nodes:/L$/}],blinkRight:[{morph:"blink",nodes:/R$/}],lookUp:[{morph:"lookUp"}],lookDown:[{morph:"lookDown"}],lookLeft:[{morph:"lookLeft"}],lookRight:[{morph:"lookRight"}]};function Bb(e){let n=new DataView(e).getUint32(12,!0),i=JSON.parse(new TextDecoder().decode(new Uint8Array(e,20,n))),s=new Uint8Array(e,20+n),r=(p)=>{let g=i.nodes.flatMap((m,_)=>m.name===p?[_]:[]);if(g.length!==1)throw Error(`node ${p}: ${g.length} matches`);return g[0]},o=(p)=>p.flatMap(({morph:g,nodes:m})=>i.nodes.flatMap((_,E)=>{if(_.mesh===void 0||m&&!m.test(_.name??""))return[];let b=i.meshes[_.mesh].extras?.targetNames?.indexOf(g)??-1;return b>=0?[{node:E,index:b,weight:1}]:[]})),a=Object.fromEntries(Object.entries(Fb).map(([p,g])=>{let m=o(g);if(!m.length)throw Error(`no morph for ${p}`);return[p,{morphTargetBinds:m,isBinary:!1,overrideBlink:"none",overrideLookAt:"none",overrideMouth:"none"}]})),l={inputMaxValue:25,outputScale:1};i.extensionsUsed=[...new Set([...i.extensionsUsed??[],"VRMC_vrm"])],i.extensions={...i.extensions??{},VRMC_vrm:{specVersion:"1.0",meta:{name:"Skeleton buddy",version:"1.0",authors:["seeyourai"],licenseUrl:"https://vrm.dev/licenses/1.0/",otherLicenseUrl:"https://www.apache.org/licenses/LICENSE-2.0",avatarPermission:"everyone",commercialUsage:"corporation",creditNotation:"unnecessary",allowRedistribution:!0,modification:"allowModificationRedistribution",allowExcessivelyViolentUsage:!1,allowExcessivelySexualUsage:!1,allowPoliticalOrReligiousUsage:!1,allowAntisocialOrHateUsage:!1},humanoid:{humanBones:Object.fromEntries(Ws.map(({vrm:p})=>[p,{node:r(p)}]))},expressions:{preset:a,custom:{}},lookAt:{type:"expression",offsetFromHeadBone:[0,rl,Mo],rangeMapHorizontalInner:l,rangeMapHorizontalOuter:l,rangeMapVerticalDown:l,rangeMapVerticalUp:l}}};let c=new TextEncoder().encode(JSON.stringify(i)),u=new Uint8Array(Math.ceil(c.length/4)*4).fill(32);u.set(c);let h=20+u.length+s.length,d=new Uint8Array(h),f=new DataView(d.buffer);return f.setUint32(0,1179937895,!0),f.setUint32(4,2,!0),f.setUint32(8,h,!0),f.setUint32(12,u.length,!0),f.setUint32(16,1313821514,!0),d.set(u,20),d.set(s,20+u.length),d.buffer}async function hg(){let e=new Kn;e.add(Ob()),e.updateMatrixWorld(!0);let t=await new Di().parseAsync(e,{binary:!0});return Bb(t)}var eh=new Te("#f97316"),th=new Te("#ec4899"),Vn={rx:0.26,ry:0.24,rz:0.21,cy:0.05},nh=0.19,Oi=0.03,Ju=0.1,dg=-0.12;function Hb(e,t,n){let i=1-(e/Vn.rx)**2-(t/Vn.ry)**2;return[e,Vn.cy+t,Vn.rz*Math.sqrt(Math.max(0,i))+n]}function Fs(e,t,n,i,s,r,o){let a=new $e,l=(u)=>new vt(t.flatMap((h,d)=>Hb(...u(h,d),i)),3);if(a.setAttribute("position",l((u)=>u)),a.setIndex(n),o)a.setAttribute("color",new vt(o.flatMap((u)=>[u.r,u.g,u.b]),3));a.morphAttributes.position=Object.entries(r).map(([u,h])=>{let d=l(h);return d.name=u,d}),a.computeVertexNormals();let c=new Rt(a,s);return c.name=e,c.updateMorphTargets(),c}function So(e,t,n,i,s=40,r=4){let o=[[0,0]],a=[[e,t]],l=[];for(let u=1;u<=r;u++)for(let h=0;h<s;h++){let d=h/s*Math.PI*2,f=u/r;o.push([Math.cos(d)*f,Math.sin(d)*f]),a.push([e+Math.cos(d)*f*n,t+Math.sin(d)*f*i])}let c=(u,h)=>u===0?0:1+(u-1)*s+h%s;for(let u=0;u<s;u++)l.push(c(0,0),c(1,u),c(1,u+1));for(let u=1;u<r;u++)for(let h=0;h<s;h++)l.push(c(u,h),c(u+1,h),c(u+1,h+1),c(u,h),c(u+1,h+1),c(u,h+1));return{unit:o,verts:a,tris:l}}function fg(e,t,n=24,i=10){let s=[],r=[];for(let c=0;c<=i;c++)for(let u=0;u<=n;u++)s.push([-e+2*e*u/n,c/i]);let o=(c,u)=>c*(n+1)+u;for(let c=0;c<i;c++)for(let u=0;u<n;u++)r.push(o(c,u),o(c+1,u),o(c,u+1),o(c,u+1),o(c+1,u),o(c+1,u+1));return{rest:s.map(([c])=>[c,t]),tris:r,shape:(c)=>(u,h)=>{let[d,f]=s[h],p=Oi+c(d)+(t-Oi-c(d))*f,g=Math.sqrt(Math.max(0,(nh-0.006)**2-p*p));return[Math.max(-g,Math.min(g,d)),p]}}}var Bs=(e,t=!1)=>new $t({color:t?16777215:e,vertexColors:t}),ol=(e,t=!1,n=0.35)=>new Nn({color:t?16777215:e,vertexColors:t,roughness:n,metalness:0}),kb={lookLeft:{du:0.035,dv:0},lookRight:{du:-0.035,dv:0},lookUp:{du:0,dv:0.03},lookDown:{du:0,dv:-0.03},surprised:{du:0,dv:0,s:1.15},thinking:{du:-0.03,dv:0.025}},zb=(e,t=!1)=>([n,i])=>{let s=t&&e.s?0.8:e.s??1;return[n*s+e.du,Oi+(i-Oi)*s+e.dv]},Qu=(e=!1)=>Object.fromEntries(Object.entries(kb).map(([t,n])=>[t,zb(n,e)]));function Vb(){let e=new wt;e.name="Face";let t=So(0,0,nh,nh,64,6);e.add(Fs("Screen",t.verts,t.tris,0.003,Bs("#141833"),{}));let n=So(0,Oi,Ju,Ju,48,6),i=n.unit.map(([S,x])=>eh.clone().lerp(th,(1-x)/2).lerp(new Te("#ffd6a8"),Math.max(0,0.35-Math.hypot(S,x)*0.5)));e.add(Fs("Iris",n.verts,n.tris,0.005,Bs(16777215,!0),Qu(),i));let s=So(0,Oi,0.045,0.045,32,2);e.add(Fs("Pupil",s.verts,s.tris,0.006,Bs("#0d1024"),Qu(!0)));for(let[S,[x,y,C]]of[[-0.036,0.036,0.02],[0.022,-0.022,0.009]].entries()){let N=So(x,Oi+y,C,C,20,1);e.add(Fs(`Shine${S}`,N.verts,N.tris,0.007,Bs("#ffffff"),Qu()))}let r=0.16,o=Oi+0.145,a=Oi-0.145,l=Bs("#141833"),c=(S)=>Math.min(1,Math.abs(S)/Ju),u=fg(r,o),h={blink:u.shape(()=>-0.14),sad:u.shape((S)=>0.06-0.05*c(S)),angry:u.shape((S)=>0.03+0.06*c(S)),relaxed:u.shape(()=>0.035),sleepy:u.shape(()=>-0.02),thinking:u.shape(()=>0.07)};e.add(Fs("LidUpper",u.rest,u.tris,0.009,l,h));let d=fg(r,a),f=(S,x)=>(y)=>x+S*(1-c(y)**2),p={happy:d.shape(f(0.07,-0.07)),laughing:d.shape(f(0.08,-0.05)),relaxed:d.shape(f(0.03,-0.08))};e.add(Fs("LidLower",d.rest,d.tris,0.009,l,p));let g={aa:[0.04,0.034,0],ih:[0.055,0.014,0.004],ee:[0.06,0.018,0.006],oh:[0.032,0.03,0],ou:[0.022,0.022,0],happy:[0.056,0.01,0.018],laughing:[0.05,0.028,0.012],sad:[0.04,0.006,-0.014],angry:[0.04,0.005,-0.008],surprised:[0.022,0.024,0],relaxed:[0.045,0.005,0.01],sleepy:[0.026,0.012,0],thinking:[0.024,0.005,-0.003]},m=[0.05,0.009,0.012],_=So(0,dg,1,1,32,3),E=([S,x,y])=>(C,N)=>{let[P,O]=_.unit[N];return[P*S,dg+O*x+y*P*P]},b=_.unit.map(([S])=>eh.clone().lerp(th,(S+1)/2).lerp(new Te("#ffffff"),0.15)),M=Object.fromEntries(Object.entries(g).map(([S,x])=>[S,E(x)])),T=_.unit.map((S,x)=>E(m)([0,0],x));return e.add(Fs("Mouth",T,_.tris,0.005,Bs(16777215,!0),M,b)),e}function wr(e,t,n,i,s,r){let o=new Ii(1,48,32);if(o.scale(e,t,n),r){let l=o.getAttribute("position"),c=[];for(let u=0;u<l.count;u++){let h=r[0].clone().lerp(r[1],(1-l.getY(u)/t)/2);c.push(h.r,h.g,h.b)}o.setAttribute("color",new vt(c,3))}let a=new Rt(o,i);return a.name=s,a}function Eo(e,t,n,i){let s=e.length(),r=new As(t,Math.max(0.001,s),6,16);r.translate(0,s/2,0);let o=new Rt(r,n);return o.quaternion.setFromUnitVectors(new A(0,1,0),e.clone().normalize()),o.name=i,o}function En(e,t,n,i,s=0){let r=new ot;return r.name=e,r.position.set(n,i,s),t?.add(r),r}function Gb(e,t,n){let l=[],c=[],u=[];for(let f=0;f<=8;f++)for(let p=0;p<=32;p++){let g=p/32,m=f/8,_=(g*2-1)*0.85,E=-0.005+0.10500000000000001*m,b=Math.sqrt(1-(E/t)**2)*1.035;l.push(e*b*Math.sin(_),E,n*b*Math.cos(_)),c.push(g,m)}for(let f=0;f<8;f++)for(let p=0;p<32;p++){let g=f*33+p,m=g+32+1;u.push(g,g+1,m,g+1,m+1,m)}let h=new $e;h.setAttribute("position",new vt(l,3)),h.setAttribute("uv",new vt(c,2)),h.setIndex(u),h.computeVertexNormals();let d=new Rt(h,new $t({color:16777215,transparent:!0,opacity:0,depthWrite:!1}));return d.name="NameTag",d}function Wb(){let e=new wt;e.name="Eyebot";let t=ol("#f4f1f6",!1,0.45),n=ol("#f472b6",!1,0.4),i=ol(16777215,!0,0.3),s=En("hips",e,0,0.16),r=En("spine",s,0,0.06),o=En("chest",r,0,0.08),a=En("neck",o,0,0.05),l=En("head",a,0,0.22);r.add(wr(0.17,0.16,0.15,t,"Body"));let c=ol("#17171c",!1,0.85);c.side=jt;let u=new Ii(1,48,32,0,Math.PI*2,0.42,Math.acos(-0.53125)-0.42);u.scale(0.17425,0.16399999999999998,0.15374999999999997);let h=new Rt(u,c);h.name="Shirt",r.add(h),r.add(Gb(0.17,0.16,0.15));let d=wr(Vn.rx,Vn.ry,Vn.rz,i,"Head",[eh,th]);d.position.set(0,Vn.cy,0),l.add(d),l.add(Vb());for(let _ of[-1,1]){let E=wr(0.035,0.05,0.05,t,_<0?"EarR":"EarL");E.position.set(_*(Vn.rx+0.005),Vn.cy,0),l.add(E)}let f=En("Antenna1",l,0,Vn.cy+Vn.ry-0.01),p=En("Antenna2",f,0,0.06),g=En("Antenna3",p,0,0.06);f.add(Eo(new A(0,0.06,0),0.008,t,"AntennaStem1")),p.add(Eo(new A(0,0.05,0),0.008,t,"AntennaStem2")),g.add(wr(0.025,0.025,0.025,Bs("#f97316"),"AntennaTip"));let m=Ge.degToRad(35);for(let[_,E]of[["left",1],["right",-1]]){let b=new A(E*Math.cos(m),-Math.sin(m),0),M=En(`${_}UpperArm`,o,E*0.15,-0.02),T=En(`${_}LowerArm`,M,...b.clone().multiplyScalar(0.07).toArray()),S=En(`${_}Hand`,T,...b.clone().multiplyScalar(0.05).toArray());M.add(Eo(b.clone().multiplyScalar(0.07),0.034,t,`${_}UpperArmMesh`)),M.add(Eo(b.clone().multiplyScalar(0.035),0.042,c,`${_}Sleeve`)),T.add(Eo(b.clone().multiplyScalar(0.05),0.032,t,`${_}LowerArmMesh`)),S.add(wr(0.045,0.045,0.045,n,`${_}HandMesh`));let x=En(`${_}UpperLeg`,s,E*0.075,-0.02),y=En(`${_}LowerLeg`,x,0,-0.05),C=En(`${_}Foot`,y,0,-0.05),N=wr(0.05,0.035,0.065,n,`${_}FootMesh`);N.position.set(0,0,0.012),C.add(N)}return e}var Xb=["hips","spine","chest","neck","head","leftUpperArm","leftLowerArm","leftHand","rightUpperArm","rightLowerArm","rightHand","leftUpperLeg","leftLowerLeg","leftFoot","rightUpperLeg","rightLowerLeg","rightFoot"],qb=["happy","angry","sad","relaxed","surprised","aa","ih","ou","ee","oh","blink","lookUp","lookDown","lookLeft","lookRight"],Yb=["laughing","sleepy","thinking","wink"],Zb={wink:"blink"};function $b(e){let n=new DataView(e).getUint32(12,!0),i=JSON.parse(new TextDecoder().decode(new Uint8Array(e,20,n))),s=new Uint8Array(e,20+n),r=(p)=>{let g=i.nodes.flatMap((m,_)=>m.name===p?[_]:[]);if(g.length!==1)throw Error(`node ${p}: ${g.length} matches`);return g[0]},o=(p)=>i.nodes.flatMap((g,m)=>{let _=g.mesh===void 0?void 0:i.meshes[g.mesh].extras?.targetNames,E=_?_.indexOf(p):-1;return E>=0?[{node:m,index:E,weight:1}]:[]}),a=(p)=>{let g=o(Zb[p]??p);if(!g.length)throw Error(`no morph for ${p}`);return{morphTargetBinds:g,isBinary:!1,overrideBlink:"none",overrideLookAt:"none",overrideMouth:"none"}},l={inputMaxValue:30,outputScale:1};i.extensionsUsed=[...new Set([...i.extensionsUsed??[],"VRMC_vrm","VRMC_springBone"])],i.extensions={...i.extensions??{},VRMC_vrm:{specVersion:"1.0",meta:{name:"Eye-bot",version:"1.0",authors:["seeyourai"],licenseUrl:"https://vrm.dev/licenses/1.0/",otherLicenseUrl:"https://www.apache.org/licenses/LICENSE-2.0",avatarPermission:"everyone",commercialUsage:"corporation",creditNotation:"unnecessary",allowRedistribution:!0,modification:"allowModificationRedistribution",allowExcessivelyViolentUsage:!1,allowExcessivelySexualUsage:!1,allowPoliticalOrReligiousUsage:!1,allowAntisocialOrHateUsage:!1},humanoid:{humanBones:Object.fromEntries(Xb.map((p)=>[p,{node:r(p)}]))},expressions:{preset:Object.fromEntries(qb.map((p)=>[p,a(p)])),custom:Object.fromEntries(Yb.map((p)=>[p,a(p)]))},lookAt:{type:"expression",offsetFromHeadBone:[0,0.08,0.2],rangeMapHorizontalInner:l,rangeMapHorizontalOuter:l,rangeMapVerticalDown:l,rangeMapVerticalUp:l}},VRMC_springBone:{specVersion:"1.0",springs:[{name:"Antenna",joints:["Antenna1","Antenna2","Antenna3"].map((p)=>({node:r(p),hitRadius:0.02,stiffness:0.8,gravityPower:0.05,gravityDir:[0,-1,0],dragForce:0.3}))}]}};let c=new TextEncoder().encode(JSON.stringify(i)),u=new Uint8Array(Math.ceil(c.length/4)*4).fill(32);u.set(c);let h=20+u.length+s.length,d=new Uint8Array(h),f=new DataView(d.buffer);return f.setUint32(0,1179937895,!0),f.setUint32(4,2,!0),f.setUint32(8,h,!0),f.setUint32(12,u.length,!0),f.setUint32(16,1313821514,!0),d.set(u,20),d.set(s,20+u.length),d.buffer}async function pg(){let e=new Kn;e.add(Wb()),e.updateMatrixWorld(!0);let t=await new Di().parseAsync(e,{binary:!0});return $b(t)}var Hs=[{id:"skeleton",label:"Skeleton (the standard)",about:"The 19 bones of the standard, a stick each, and a face made of the VRM presets.",make:hg},{id:"eyebot",label:"Eye-bot (sample)",about:"A sample buddy built from primitives, with a NameTag on its shirt.",make:pg}],al="skeleton";async function mg(e=al){let t=Hs.find((n)=>n.id===e)??Hs[0];if(t.url||!t.make)return t.url??"";return URL.createObjectURL(new Blob([await t.make()],{type:"model/gltf-binary"}))}function gg(e,t,n){let i=e.slice(Math.max(0,t));return(n&&n>0?i.slice(0,n):i.match(/^\S+/)?.[0]??"").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu,"")}function jb(e){let t=e.toLowerCase();if(/^(ee|ea|ie|ai|ay|ei|ey)/.test(t))return"ee";if(/^(oo|ou|ow|ew|u)/.test(t))return"ou";if(t[0]==="a")return"aa";if(t[0]==="o")return"oh";if(t[0]==="e")return"ee";return"ih"}var Kb={aa:0.95,oh:0.85,ou:0.7,ih:0.65,ee:0.6,rest:0};function _g(e,t=1,n=20){let i=e.toLowerCase(),s=i.match(/[aeiouy]+/g)??(/[\p{L}\p{N}]/u.test(i)?["a"]:[]),r=[],o=[];if(!s.length)return{envelope:{windowMs:n,envelope:r},visemes:o};let a=(150+12*Math.min(8,i.length/s.length))/Math.max(0.1,t);return s.forEach((l,c)=>{let u=jb(l),h=(i.charCodeAt(c%i.length)*7+c*13)%10/100,d=Kb[u]-h,f=Math.max(2,Math.round(a*(0.9+h)/n));for(let p=0;p<f;p++)r.push(d*Math.sin(Math.PI*((p+0.5)/f))),o.push(u)}),r.push(0),o.push("rest"),{envelope:{windowMs:n,envelope:r},visemes:o}}function xg(e,t,n={}){let i=2*Math.PI*(n.hz??2.4),s=Math.min(0.999,Math.max(0,n.damping??0.32)),r=Math.max(0,t)/1000,o=i*Math.sqrt(1-s*s);return e*Math.exp(-s*i*r)*(Math.cos(o*r)+s*i/o*Math.sin(o*r))}function yg(e,t,n={},i=0.002){let s=Math.min(0.999,Math.max(0,n.damping??0.32)),r=2*Math.PI*(n.hz??2.4);return Math.abs(e)*Math.exp(-s*r*Math.max(0,t)/1000)/Math.sqrt(1-s*s)<i}var mi=(e,t,n)=>({x:e,y:t,z:n}),hs=(e,t)=>mi(e.x-t.x,e.y-t.y,e.z-t.z),zs=(e,t)=>mi(e.x+t.x,e.y+t.y,e.z+t.z),Fi=(e,t)=>mi(e.x*t,e.y*t,e.z*t),Mg=(e,t)=>e.x*t.x+e.y*t.y+e.z*t.z,ks=(e)=>Math.sqrt(Mg(e,e)),vg=(e)=>{let t=ks(e);return t>0.000000000001?Fi(e,1/t):mi(0,0,0)},ih=(e,t)=>hs(e,Fi(t,Mg(e,t)));function Sg(e,t,n,i,s){let r=ks(hs(t,e)),o=ks(hs(n,t)),a=hs(i,e),l=ks(a),c=l>0.000000001?Fi(a,1/l):vg(hs(n,e)),u=Math.abs(r-o),h=r+o,d=Math.min(h,Math.max(u,l)),f=r>0&&d>0?Math.min(1,Math.max(-1,(r*r+d*d-o*o)/(2*r*d))):1,p=Math.sqrt(1-f*f),g=ih(s,c);if(ks(g)<0.000001)g=ih(hs(t,e),c);if(ks(g)<0.000001)g=ih(Math.abs(c.x)<0.9?mi(1,0,0):mi(0,1,0),c);return g=vg(g),{mid:zs(e,Fi(zs(Fi(c,f),Fi(g,p)),r)),end:zs(e,Fi(c,d)),reached:l>=u-0.000000001&&l<=h+0.000000001}}function Eg(e){return{yaw:Math.atan2(e.x,e.z),pitch:Math.atan2(-e.y,Math.hypot(e.x,e.z))}}function bg(e,t,n){let i=Math.hypot(e,t);return i>n?{yaw:e*n/i,pitch:t*n/i}:{yaw:e,pitch:t}}function Tg(e){let t=e.gravity??9.8,n=e.damping??5,s=Math.exp(-n*0.004166666666666667),r=mi(0,-e.length,0),o=r,a=0;return{reset(l){r=mi(l.x,l.y,l.z),o=r,a=0},step(l,c){a+=Math.min(100,Math.max(0,c))/1000;while(a>=0.004166666666666667){a-=0.004166666666666667;let u=Fi(hs(r,o),s);o=r,r=zs(zs(r,u),mi(0,-t*0.004166666666666667*0.004166666666666667,0));let h=hs(r,l),d=ks(h);r=d>0.000000001?zs(l,Fi(h,e.length/d)):zs(l,mi(0,-e.length,0))}return r}}}var Jb=(e,t)=>t?{upper:`${e}UpperLeg`,lower:`${e}LowerLeg`,end:`${e}Foot`,leg:t,side:e}:{upper:`${e}UpperArm`,lower:`${e}LowerArm`,end:`${e}Hand`,leg:t,side:e},ll={head:{kind:"look"},neck:{kind:"look"}};for(let e of["left","right"])for(let t of[!1,!0]){let n=Jb(e,t);ll[n.end]={kind:"reach",limb:n},ll[n.lower]={kind:"swing",limb:n}}var Qb=38*Math.PI/180,wg=0.4,eT=(e)=>{let t=e.side==="left"?1:-1;return e.leg?new A(0.15*t,0,1):new A(0.3*t,-1,-0.6)};function Ag(e,t,n=()=>performance.now()){let i=new Map,s=null,r=new La,o=new Fe,a=new A,l=new _e,c=new _e,u=new _e,h=new A,d=new A,f=new A,p=new A,g=new A,m=new hn(0,0,0,"YXZ"),_=(S,x)=>{let y=i.get(S);if(!y)y={node:S,rest:x?null:S.quaternion.clone(),offset:new _e,let:null,axis:new A(1,0,0),angle:0},i.set(S,y);return y.let=null,y},E=(S,x,y)=>{c.setFromUnitVectors(x,y),S.node.parent.getWorldQuaternion(l),S.offset.copy(l).invert().multiply(c).multiply(l),S.node.quaternion.copy(S.offset).multiply(S.rest),S.node.updateWorldMatrix(!1,!0)},b=(S,x,y,C)=>(o.set(S/(t.clientWidth||1)*2-1,-(x/(t.clientHeight||1))*2+1),r.setFromCamera(o,e.camera),r.ray.intersectPlane(y,C)!==null);function M(S,x,y){let[C,N]=S.bones,P=e.bone(x.end);if(C.node.quaternion.copy(C.rest),N.node.quaternion.copy(N.rest),C.node.updateWorldMatrix(!0,!0),C.node.getWorldPosition(h),N.node.getWorldPosition(d),P.getWorldPosition(f),S.grip.kind==="reach"){let O=e.bone("hips");if(O)O.getWorldQuaternion(u);else u.identity();let Z=Sg(h,d,f,S.target,eT(x).applyQuaternion(u));E(C,p.subVectors(d,h).normalize(),g.set(Z.mid.x,Z.mid.y,Z.mid.z).sub(h).normalize()),N.node.getWorldPosition(d),P.getWorldPosition(f),E(N,p.subVectors(f,d).normalize(),g.set(Z.end.x,Z.end.y,Z.end.z).sub(d).normalize())}else{E(C,p.subVectors(d,h).normalize(),g.subVectors(S.target,h).normalize()),N.node.getWorldPosition(d),P.getWorldPosition(f);let O=S.dangle.step(d,y);E(N,p.subVectors(f,d).normalize(),g.set(O.x,O.y,O.z).sub(d).normalize())}}function T(S){let[x,y]=S.bones;x.node.parent.getWorldQuaternion(l),a.set(0,0,1).applyQuaternion(l).multiplyScalar(S.reach).add(S.target).sub(S.from),a.applyQuaternion(l.invert());let C=Eg(a),N=bg(C.yaw,C.pitch,Qb);for(let[P,O]of[[x,wg],[y,1-wg]])P.offset.setFromEuler(m.set(N.pitch*O,N.yaw*O,0)),P.node.quaternion.premultiply(P.offset)}return{grab(S,x,y=24){let C=null,N=y;for(let G of e.joints()){let se=Math.hypot(G.x-S,G.y-x);if(ll[G.bone]&&se<N)N=se,C=G.bone}let P=C&&ll[C];if(!C||!P)return null;let Z=(P.kind==="look"?["neck","head"]:[P.limb.upper,P.limb.lower]).map((G)=>e.bone(G)),I=e.bone(P.kind==="look"?"head":C===P.limb.end?P.limb.end:P.limb.lower);if(Z.some((G)=>!G)||!I||P.kind!=="look"&&!e.bone(P.limb.end))return null;I.updateWorldMatrix(!0,!1);let J=I.getWorldPosition(new A);e.camera.getWorldDirection(a);let z=new yn().setFromNormalAndCoplanarPoint(a,J),B=new A,ae=b(S,x,z,B)?J.clone().sub(B):new A,X={grip:P,bones:Z.map((G)=>_(G,P.kind==="look")),joint:I,plane:z,target:J.clone(),grabOffset:ae,dangle:null,from:J.clone(),reach:0};if(P.kind==="swing"){let G=e.bone(P.limb.lower);e.bone(P.limb.end).getWorldPosition(f),X.dangle=Tg({length:G.getWorldPosition(d).distanceTo(f)}),X.dangle.reset(f)}if(P.kind==="look"){let G=e.bone("hips");X.reach=0.5*(G?J.distanceTo(G.getWorldPosition(d)):1)}return s=X,C},move(S,x){if(s&&b(S,x,s.plane,a))s.target.copy(a).add(s.grabOffset)},release(){if(!s)return;for(let S of s.bones){if(S.offset.w<0)S.offset.set(-S.offset.x,-S.offset.y,-S.offset.z,-S.offset.w);let x=Math.min(1,S.offset.w);S.angle=2*Math.acos(x);let y=Math.sqrt(1-x*x);if(y>0.000001)S.axis.set(S.offset.x/y,S.offset.y/y,S.offset.z/y);else S.angle=0;S.let=n()}s=null},get holding(){return s!==null},get busy(){return s!==null||i.size>0},frame(S=16){let x=n();for(let[y,C]of i){if(C.let===null)continue;let N=x-C.let;if(yg(C.angle,N)){if(C.rest)y.quaternion.copy(C.rest);i.delete(y);continue}if(C.offset.setFromAxisAngle(C.axis,xg(C.angle,N)),C.rest)y.quaternion.copy(C.offset).multiply(C.rest);else y.quaternion.premultiply(C.offset)}if(s)if(s.grip.kind==="look")T(s);else M(s,s.grip.limb,S);return this.busy},reset(){for(let S of i.values())if(S.rest)S.node.quaternion.copy(S.rest);i.clear(),s=null}}}function Ve(e,t={},...n){let i=document.createElement(e);for(let[s,r]of Object.entries(t))if(s.startsWith("on")&&typeof r==="function")i.addEventListener(s.slice(2),r);else if(s==="class")i.className=String(r);else if(r===!0)i.setAttribute(s,"");else if(r!==!1&&r!=null)i.setAttribute(s,String(r));for(let s of n)if(s)i.append(s);return i}var sh="http://www.w3.org/2000/svg",Gn=(e)=>`'${e}'`,cl=(e)=>String(Math.round(e*100)/100),Rg=document.getElementById("buddy-demo");if(Rg)tT(Rg);function tT(e){e.textContent="";let t=vh(),n=null,i=null,s=null,r="full",o=0,a=Ve("div",{class:"bd-stage"}),l=Ve("canvas",{class:"bd-canvas","aria-label":"The buddy. Tap to poke it, drag to look around it. Pull a hand, foot, elbow, knee or the head to move it."}),c=document.createElementNS(sh,"svg");c.setAttribute("class","bd-lines"),c.setAttribute("aria-hidden","true");let u=Ve("div",{class:"bd-labels","aria-hidden":"true"}),h=Ve("span",{},"Building the model…"),d=Ve("progress",{class:"bd-progress",max:"1"}),f=Ve("p",{class:"bd-status",role:"status"},h,d);function p(V,fe=!1){if(f.hidden=!1,h.textContent=V,d.hidden=fe===!1,fe===null)d.removeAttribute("value");else if(fe!==!1)d.value=fe}a.append(l,c,u,f);let m=new URLSearchParams(location.search).get("model"),_="own",E=Ve("select",{class:"bd-select","aria-label":"Model"},...Hs.map((V)=>Ve("option",{value:V.id},V.label)),Ve("option",{value:_},"Your own .vrm")),b=Ve("input",{class:"bd-input",type:"url",placeholder:"https://…/model.vrm","aria-label":"URL of a VRM file"}),M=Ve("input",{class:"bd-file",type:"file",accept:".vrm,model/gltf-binary","aria-label":"Open a .vrm file"}),T=Ve("div",{class:"bd-own",hidden:!0},Ve("form",{class:"bd-row",onsubmit:(V)=>{if(V.preventDefault(),b.value)C(b.value),S.replaceChildren("Your own VRM file: ",x(b.value)),de(b.value,b.value)}},b,Ve("button",{class:"bd-btn",type:"submit"},"Load")),Ve("label",{class:"bd-small"},"or open a file from this device: ",M));M.addEventListener("change",()=>{let V=M.files?.[0];if(V)de(URL.createObjectURL(V),V.name)});let S=Ve("p",{class:"bd-small bd-about"}),x=(V)=>/^https?:\/\//i.test(V)?Ve("a",{href:V,rel:"noopener"},V):V,y=["Free ones to try: ",Ve("a",{href:"https://www.opensourceavatars.com/en",target:"_blank",rel:"noopener"},"opensourceavatars.com")," (check each one’s licence)."];E.addEventListener("change",()=>{if(T.hidden=E.value!==_,E.value!==_)C(E.value===al?null:E.value),_t(E.value);else S.replaceChildren("Any VRM file, 1.0 or 0.x (a URL must allow cross-origin requests). It stays in this page. ",...y),b.focus()});function C(V){let fe=new URL(location.href);if(V===null)fe.searchParams.delete("model");else fe.searchParams.set("model",V);history.replaceState(null,"",fe)}let N=Ve("input",{type:"checkbox"});N.addEventListener("change",()=>{if(F=N.checked,!F)c.textContent="",u.textContent="";Je()});let P=Ve("button",{class:"bd-btn bd-primary",type:"button",onclick:()=>ue()},"Talk"),O=Ve("input",{type:"checkbox",checked:"speechSynthesis"in window}),Z=(V,fe)=>Ve("button",{class:"bd-chip",type:"button","aria-pressed":String(V===r),onclick:()=>R(V)},fe),I=[Z("full","Full body"),Z("upper","Head & shoulders")],J=Ve("div",{class:"bd-bar"},Ve("label",{class:"bd-field"},Ve("span",{},"Model"),E),Ve("span",{class:"bd-chips bd-view",role:"group","aria-label":"Camera"},...I,Ve("button",{class:"bd-chip",type:"button",onclick:()=>R(r)},"Reset view")),Ve("label",{class:"bd-check"},N,"Show bone names"),Ve("span",{class:"bd-talk"},P,"speechSynthesis"in window?Ve("label",{class:"bd-check"},O,"aloud"):null)),z=`followTalk(talk, brain) // in an app: the voice's own loudness moves the mouth
// here, aloud: each word the browser voice starts -> brain.envelope(wordMouth(word), clock)`,B=G(z),ae=Ve("div",{class:"bd-controls"});function X(V,fe,...qe){let ct=Ve("section",{class:"bd-group"},Ve("h3",{},V),fe?Ve("p",{class:"bd-small"},fe):null,...qe);return ae.append(ct),ct}function G(V){let fe=Ve("code",{},V);return Object.assign(Ve("pre",{class:"bd-code"},fe),{set:(qe)=>{fe.textContent=qe}})}function se(V,fe,qe,ct){let Ft=Ve("div",{class:"bd-chips",role:"group"}),Ye=new Map;for(let et of V){let gt=Ve("button",{class:"bd-chip",type:"button","aria-pressed":"false",title:et},fe(et));gt.addEventListener("click",()=>{k(),ct.set(qe(et)),mt(et),Je()}),Ye.set(et,gt),Ft.append(gt)}let mt=(et)=>{for(let[gt,qt]of Ye)qt.setAttribute("aria-pressed",String(gt===et))};return Object.assign(Ft,{mark:mt})}let Me=(V,fe,qe,ct,Ft)=>Ve("input",{class:"bd-range",type:"range",min:V,max:fe,step:qe,value:ct,"aria-label":Ft}),ee=G("brain.phase('idle')"),te=se(Cr,(V)=>V,(V)=>(t.phase(V),`brain.phase(${Gn(V)})`),ee);te.mark("idle"),X("Talk phase","What the conversation is doing. A buddy given only this and a mouth already looks alive.",te,ee);let Ee=G("brain.clearFeeling()"),Pe=Me(0,1,0.05,0.7,"Intensity"),Ue=Ve("output",{},"0.7"),we="neutral",ut=(V)=>{if(we=V,V==="neutral")return t.clearFeeling(),"brain.clearFeeling()";let fe=Number(Pe.value);return t.feel(V,{intensity:fe,holdMs:null}),`brain.feel(${Gn(V)}, { intensity: ${cl(fe)}, holdMs: null })`},je=new Map(wo.map((V)=>[V.name,V.label])),We=se(wo.map((V)=>V.name),(V)=>je.get(V)??V,ut,Ee);We.mark("neutral"),Pe.addEventListener("input",()=>{if(Ue.textContent=Pe.value,we!=="neutral")Ee.set(ut(we));Je()}),X("Feeling","Off unless an app turns one on. Without holdMs: null it fades out after 2.5 s.",We,Ve("label",{class:"bd-field"},Ve("span",{},"Intensity"),Pe,Ue),Ee);let lt=G("brain.viseme('rest', 0)"),Ke=Me(0,1,0.05,1,"Weight"),xt="rest",St=(V)=>{xt=V;let fe=V==="rest"?0:Number(Ke.value);return t.viseme(V,fe),`brain.viseme(${Gn(V)}, ${cl(fe)})`},kt=se(Ar,(V)=>V,St,lt);kt.mark("rest"),Ke.addEventListener("input",()=>{if(xt!=="rest")lt.set(St(xt));Je()}),X("Mouth","Talking moves the mouth from loudness on its own (try Talk). A viseme is for an app that knows the sound; rest gives the mouth back.",kt,Ve("label",{class:"bd-field"},Ve("span",{},"Weight"),Ke),lt);let Vt=G("brain.gaze(null)"),Ct=se(["phase","user","away"],(V)=>V==="phase"?"follow phase":V,(V)=>{let fe=V==="phase"?null:V;return t.gaze(fe),`brain.gaze(${fe?Gn(fe):"null"})`},Vt);Ct.mark("phase");let Tt=se(["auto","open","shut"],(V)=>V==="auto"?"blink on its own":`eyes ${V}`,(V)=>{let fe=V==="auto"?"auto":V==="open"?0:1;return t.blink(fe),`brain.blink(${typeof fe==="string"?Gn(fe):fe})`},Vt);Tt.mark("auto"),X("Eyes",null,Ct,Tt,Vt);let Ot=G("brain.emote('nod')"),zt=se(Xs,(V)=>V,(V)=>(t.emote(V),setTimeout(()=>zt.mark(null),900),`brain.emote(${Gn(V)})`),Ot),en=se(["phase",...Rr],(V)=>V==="phase"?"follow phase":V,(V)=>{let fe=V==="phase"?null:V;return t.posture(fe),`brain.posture(${fe?Gn(fe):"null"})`},Ot);en.mark("phase"),X("Moves","Emotes and postures are in the state (see Updates below). This three.js renderer does not play them yet.",zt,en,Ot);let D=G("buddy.poke()"),Ht=Me(-1.2,1.2,0.05,0,"Turn");Ht.addEventListener("input",()=>{n?.turn(Number(Ht.value)),D.set(`buddy.turn(${cl(Number(Ht.value))})`),Je()}),Ht.addEventListener("change",()=>{if(Math.abs(Number(Ht.value))<0.06)Ht.value="0",n?.turn(0),D.set("buddy.turn(0)")}),X("Touch","Tap the buddy to poke it. Pull a hand or a foot and the limb reaches for it, bending at the elbow or knee; pull an elbow or a knee and the rest hangs down; pull the head and it turns. Let go and it springs back. Drag anywhere else to look around (scroll or pinch to zoom; right-drag, shift-drag or two fingers to pan). Turn turns the figure itself. These belong to the page, not the bot.",Ve("div",{class:"bd-chips"},Ve("button",{class:"bd-chip",type:"button",onclick:()=>{n?.poke(),D.set("buddy.poke()"),Je()}},"poke")),Ve("label",{class:"bd-field"},Ve("span",{},"Turn"),Ht),D);let nt=G("buddy.setName('Buddy')"),At=Ve("input",{class:"bd-input",type:"text",value:"Buddy",maxlength:24,"aria-label":"Name"});At.addEventListener("input",()=>{n?.setName(At.value),nt.set(`buddy.setName(${JSON.stringify(At.value)})`),Je()}),X("Name tag","Printed on a model’s NameTag mesh, if it has one (Eye-bot does; the skeleton does not).",At,nt);let j=Ve("pre",{class:"bd-code bd-log"},Ve("code",{},"…")),be=[],le=Ve("details",{class:"bd-updates"},Ve("summary",{},"Updates (what brain.subscribe sends the renderer)"),Ve("p",{class:"bd-small"},"Only the fields that changed. The mouth’s open and heard levels stream while talking and are left out here."),j);e.append(a,S,T,J,B,ae,le),Object.assign(window,{buddyDemo:{brain:t,get buddy(){return n}}}),t.subscribe((V)=>{n?.update(V);let{open:fe,heard:qe,...ct}=V;if(L)delete ct.weight;if(Object.keys(ct).length)be.unshift(JSON.stringify(ct)),be.length=Math.min(be.length,8),j.firstElementChild.textContent=be.join(`
`)});async function de(V,fe){let qe=++o,ct=fe.replace(/ \(.*\)$/,"");p(`Loading ${ct}…`,null);let Ft=(et)=>(et/1e6).toFixed(1),Ye=(et,gt)=>{if(qe!==o||V.startsWith("blob:"))return;if(gt>0)p(`Loading ${ct}… ${Ft(et)} of ${Ft(gt)} MB`,et/gt);else p(`Loading ${ct}… ${Ft(et)} MB`,null)},mt=Ve("canvas",{class:"bd-canvas","aria-label":l.getAttribute("aria-label")});try{let et=await km(mt,V,{name:At.value,frame:r,onProgress:Ye});if(qe!==o){et.dispose();return}n?.dispose(),l.replaceWith(mt),l=mt,v(l),n=et;let gt=Ag(et,mt);i=gt,et.onPose=(qt)=>gt.frame(qt),s?.dispose(),s=new du(et.camera,mt),s.target.copy(et.target),s.enableDamping=!0,s.zoomToCursor=!0,s.minDistance=0.1,s.maxDistance=20,s.addEventListener("start",()=>{D.set(`new OrbitControls(buddy.camera, canvas) // the page's camera; buddy.reframe(${Gn(r)}) puts it back`),Je()}),s.update(),n.update(t.state),n.turn(Number(Ht.value)),f.hidden=!0}catch(et){if(qe!==o)return;p(`Could not load ${fe}: ${et instanceof Error?et.message:String(et)}`)}}async function _t(V){let fe=Hs.find((qe)=>qe.id===V)??Hs[0];S.replaceChildren(fe.about),p("Building the model…");try{await de(await mg(fe.id),fe.label)}catch(qe){p(`Could not build the model: ${String(qe)}`)}}function R(V){if(r=V,I.forEach((fe,qe)=>fe.setAttribute("aria-pressed",String((qe===0?"full":"upper")===V))),!n)return;if(s)s.enableDamping=!1,s.update();if(n.reframe(V),s)s.target.copy(n.target),s.update(),s.enableDamping=!0;D.set(`buddy.reframe(${Gn(V)})`),Je()}function v(V){let fe=new Set,qe=null,ct=null;V.addEventListener("pointerdown",(Ye)=>{if(fe.add(Ye.pointerId),qe!==null){if(qe=null,i?.release(),s)s.enabled=!0}let mt=fe.size===1?i?.grab(Ye.offsetX,Ye.offsetY,Ye.pointerType==="touch"?34:22):null;if(mt){if(Ye.stopImmediatePropagation(),qe=Ye.pointerId,V.setPointerCapture(Ye.pointerId),s)s.enabled=!1;D.set(`buddy.onPose = (dt) => drag.frame(dt) // the page turns buddy.bone(${Gn(mt)}) and its neighbours; they spring back when let go`),Je();return}ct=fe.size===1?{x:Ye.clientX,y:Ye.clientY,id:Ye.pointerId}:null},{capture:!0}),V.addEventListener("pointermove",(Ye)=>{if(ie={x:Ye.offsetX,y:Ye.offsetY},Ye.pointerId===qe){i?.move(Ye.offsetX,Ye.offsetY),Je();return}if(ct?.id===Ye.pointerId&&Math.hypot(Ye.clientX-ct.x,Ye.clientY-ct.y)>8)ct=null});let Ft=(Ye)=>{if(fe.delete(Ye.pointerId),Ye.pointerId===qe){if(qe=null,i?.release(),s)s.enabled=!0;Je();return}if(ct?.id===Ye.pointerId&&Ye.type==="pointerup")n?.poke(),D.set("buddy.poke()"),Je();ct=null};V.addEventListener("pointerup",Ft),V.addEventListener("pointercancel",Ft),V.addEventListener("pointerleave",()=>{ie=null})}let F=!1,ie=null;function ne(){if(c.textContent="",u.textContent="",!n)return;let V=n.joints(),fe=l.clientWidth,qe=l.clientHeight;if(!V.length)return;let ct=new Map(V.map((Lt)=>[Lt.bone,Lt])),Ft=(ct.get("head")??ct.get("hips")??V[0]).x,Ye=null,mt=26;if(ie)for(let Lt of V){let Pt=Math.hypot(Lt.x-ie.x,Lt.y-ie.y);if(Pt<mt)mt=Pt,Ye=Lt}let et=["hips","spine","chest","neck","head"],gt=[],qt=[];for(let Lt of V){let Pt=et.indexOf(Lt.bone);if(Pt>=0?Pt%2===0:Lt.x<Ft)gt.push(Lt);else qt.push(Lt)}let bn=Math.max(13,Math.min(18,qe/22)),gi=(Lt)=>{Lt.sort((Nt,fs)=>Nt.y-fs.y);let Pt=Lt.map((Nt)=>Nt.y);for(let Nt=1;Nt<Pt.length;Nt++)Pt[Nt]=Math.max(Pt[Nt],Pt[Nt-1]+bn);if((Pt.length?Pt[Pt.length-1]-(qe-bn/2):0)>0)for(let Nt=Pt.length-1;Nt>=0;Nt--)Pt[Nt]=Math.min(Pt[Nt],Nt===Pt.length-1?qe-bn/2:Pt[Nt+1]-bn);return Pt},Vs=Math.max(8,Ft-fe*0.24),_i=Math.min(fe-8,Ft+fe*0.24),ds=(Lt,Pt,Gs,Nt,fs)=>{let On=document.createElementNS(sh,"line");On.setAttribute("x1",String(Lt)),On.setAttribute("y1",String(Pt)),On.setAttribute("x2",String(Gs)),On.setAttribute("y2",String(Nt)),On.setAttribute("class",fs),c.append(On)};if(Ye?.parent&&ct.get(Ye.parent)){let Lt=ct.get(Ye.parent);ds(Lt.x,Lt.y,Ye.x,Ye.y,"bd-bone-hot")}for(let[Lt,Pt]of[[gt,"l"],[qt,"r"]]){let Gs=gi(Lt);Lt.forEach((Nt,fs)=>{let On=Gs[fs],w=Pt==="l"?Vs:_i,U=Nt===Ye;ds(Nt.x,Nt.y,w,On,U?"bd-lead bd-hot":"bd-lead");let q=document.createElementNS(sh,"circle");q.setAttribute("cx",String(Nt.x)),q.setAttribute("cy",String(Nt.y)),q.setAttribute("r",U?"5.5":"4"),q.setAttribute("class",U?"bd-dot bd-hot":"bd-dot"),c.append(q);let H=Ve("span",{class:`bd-label bd-${Pt}${U?" bd-hot":""}`},Nt.bone);if(H.style.top=`${On}px`,Pt==="l")H.style.right=`${fe-w+3}px`;else H.style.left=`${w+3}px`;u.append(H)})}}let ce="Hi! I listen, I think, and my mouth follows the voice that is playing.",he=1.05,Y=[],Q=!1,re=null,L=null,K=(V,fe)=>{Y.push(setTimeout(fe,V))};function k(){if(!Q)return;Q=!1;for(let V of Y)clearTimeout(V);if(Y=[],re=null,"speechSynthesis"in window)speechSynthesis.cancel();if(L)L=null,t.viseme("rest",0);t.heard(0),P.textContent="Talk",B.set(z)}function oe(V,fe=40){let qe=[],ct=7,Ft=()=>(ct=ct*16807%2147483647)/2147483647,Ye=(mt,et)=>{let gt=Math.max(1,Math.round(mt/fe));for(let qt=0;qt<gt;qt++)qe.push(et((qt+0.5)/gt))};for(let mt of V.split(/\s+/)){let et=Math.max(1,(mt.toLowerCase().match(/[aeiouy]+/g)??[]).length);for(let gt=0;gt<et;gt++){let qt=0.55+Ft()*0.4;Ye(170+Ft()*80,(bn)=>qt*Math.sin(Math.PI*bn))}Ye(/[.!?]$/.test(mt)?320:/,$/.test(mt)?180:60,()=>0.02)}return{windowMs:fe,envelope:qe}}function ue(){if(Q){k(),Ae("idle");return}if(Q=!0,P.textContent="Stop",Je(),xt!=="rest")lt.set(St("rest")),kt.mark("rest");Ae("listening"),K(700,()=>{Ae("hearing");let V=performance.now(),fe=()=>{if(!Q||t.state.phase!=="hearing")return;let qe=(performance.now()-V)/1000;t.heard(Math.max(0,0.45+0.35*Math.sin(qe*11)*Math.sin(qe*3.1))),K(50,fe)};fe()}),K(2200,()=>{t.heard(0),Ae("understanding")}),K(2800,()=>Ae("thinking")),K(4000,()=>{if(O.checked&&"speechSynthesis"in window)Ne();else De()})}let pe=(V,fe="")=>`brain.envelope({ windowMs: ${V.windowMs}, envelope: [${V.envelope.slice(0,5).map(cl).join(", ")}, …] }${fe}) // ${V.envelope.length} levels`;function De(){if(!Q)return;let V=oe(ce);Ae("speaking"),t.envelope(V),B.set(`brain.phase('speaking')
${pe(V)}`),K(V.envelope.length*V.windowMs+250,()=>{k(),Ae("idle")})}function Ne(){let V=new SpeechSynthesisUtterance(ce);V.rate=he,re=V;let fe=()=>Q&&re===V,qe=!1,ct=!1,Ft=()=>{re=null,speechSynthesis.cancel(),De()},Ye=()=>{if(!fe()||qe)return;qe=!0;let mt=performance.now();Ae("speaking"),K(400,()=>{if(!fe()||ct)return;let et=oe(ce),gt=et.envelope.length*et.windowMs;t.envelope(et,()=>(performance.now()-mt)%gt/1000),B.set(`// this voice gives no word timing: a made-up envelope until it ends
${pe(et,", clock")}`)})};V.onstart=Ye,V.onboundary=(mt)=>{if(!fe()||mt.name!=="word")return;Ye(),ct=!0;let et=gg(ce,mt.charIndex,mt.charLength),gt=_g(et,he);if(!gt.envelope.envelope.length)return;let qt=performance.now();t.envelope(gt.envelope,()=>(performance.now()-qt)/1000),L={visemes:gt.visemes,windowMs:gt.envelope.windowMs,t0:qt},B.set(`utterance.onboundary // "${et}"
brain.envelope(wordMouth(${JSON.stringify(et)}).envelope, clock)
brain.viseme(${Gn(gt.visemes[0]??"rest")}, open) // each frame, from the word's vowels`)},V.onend=()=>{if(fe())k(),Ae("idle")},V.onerror=()=>{if(!fe())return;if(qe)k(),Ae("idle");else Ft()},K(2500,()=>{if(fe()&&!qe)Ft()}),speechSynthesis.cancel(),speechSynthesis.speak(V)}function ve(){if(!L)return;let V=L.visemes[Math.floor((performance.now()-L.t0)/L.windowMs)]??"rest";t.viseme(V,V==="rest"?0:t.state.open)}function Ae(V){t.phase(V),te.mark(V),ee.set(`brain.phase(${Gn(V)})`)}let Qe=window.matchMedia?.("(prefers-reduced-motion: reduce)"),ye=performance.now();function Je(){if(ye=performance.now(),t.state.paused)t.paused(!1)}if(a.addEventListener("pointerdown",Je),function V(){if(s?.update(),Qe?.matches&&!t.state.paused&&!Q&&!i?.busy&&t.state.phase==="idle"&&t.state.feeling===null&&performance.now()-ye>4000)t.paused(!0);if(ve(),t.tick(),F)ne();requestAnimationFrame(V)}(),m&&!Hs.some((V)=>V.id===m))E.value=_,T.hidden=!1,b.value=m,S.replaceChildren("Your own VRM file, from ?model=: ",x(m)),de(m,m);else E.value=m??al,_t(E.value)}
