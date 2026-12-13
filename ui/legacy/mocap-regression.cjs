/* Runs the shipped bundle. Canvas is recorded, not rasterized; no browser QA is implied. */
const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
let code=fs.readFileSync(__dirname+'/dist/app.js','utf8').replace(/\nboot\(\);/,`\nwindow.test={S,H,VEC,TOOLS,VECTOR_DRAW,VECTOR_FILL,TOOL_GROUPS,Stage,TL,M,newDoc,mkLayer,addPoint,addShape,vectorAddPath,vectorPrimitive,vectorSplitSelected,vectorInsert,vectorCubic,vectorBezier,vectorSamples,vectorPathPoints,vectorWeldCrossings,vectorSimplify,vectorCleanup,vectorDeleteEdge,vectorWeld,vectorStrokePieces,vectorProfileWidth,vectorRunAction,vectorNumericChange,vectorOptionsHTML,vectorHandles,vectorAutoHandle,vectorInside,vectorSelectShape,vectorHitShape,vectorSelectedPaths,drawContent,renderScene,drawOverlays,lcOf,hitSegment,toolAvail,setVal,val,baseGet,baseSet,edit,beginEdit,commitEdit,undo,redo,validateProject,snapshot,restore,channelGroups,buildRows,keyCurrentTimelinePose,renderToolOpts,setTool,finishPen,cloneLayer,CMDS,newBone,vectorDeleteEdgeSmart,vectorPenTarget,viewM,fitView,hitPoint,bindingInfo,findLayer,liquidClusters,liquidMerge,liquidContours,liquidEDT,lsApply,LS_FIELDS,maskRole,depthSorted,shapeStyle,styleNew,styleDelete,styleSetShape,STY,renderStyle,actCreate,actOpen,actActive,actInsertCopy,actDelete,smartDialCreate,serialize,orderAt,actSubtree,renderActions,parentOf,setMode,convertGroupLayer,actCreateForSelectedBone,timelineContextTheme};`);
const calls=[],stack=[];
const canvas=new Proxy({globalAlpha:1,lineWidth:1,save(){stack.push({globalAlpha:this.globalAlpha,lineWidth:this.lineWidth});calls.push(['save']);},restore(){Object.assign(this,stack.pop());calls.push(['restore']);},createRadialGradient(){return{addColorStop(){}};},isPointInPath(){return false;},isPointInStroke(){return false;},measureText(){return{width:20};}}, {get:(o,k)=>k in o?o[k]:(...a)=>calls.push([k,...a]),set:(o,k,v)=>(o[k]=v,true)});
class Element{
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.dataset={};this.style={setProperty(){}};this.classList={add(){},remove(){},toggle(){},contains(){return false;}};this.children=[];this._html='';this.value='';}
  set innerHTML(v){this._html=v;this.children=[];for(const match of v.matchAll(/<(input|button|select)\b([^>]*)>/g)){const n=new Element(match[1]);for(const a of match[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)){const key=a[1],value=a[2]||'';if(key.startsWith('data-'))n.dataset[key.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=value;else n[key]=value;}n.checked=/\bchecked\b/.test(match[2]);this.children.push(n);}}
  get innerHTML(){return this._html;}
  contains(){return false;}blur(){}focus(){}select(){}appendChild(n){this.children.push(n);}remove(){}addEventListener(){}setPointerCapture(){}getContext(){return canvas;}getBoundingClientRect(){return{width:800,height:600,left:0,top:0};}
  querySelectorAll(s){const m=s.match(/^\[data-([\w-]+)(?:="([^"]*)")?\]$/);if(!m)return[];const k=m[1].replace(/-([a-z])/g,(_,c)=>c.toUpperCase());return this.children.filter(n=>k in n.dataset&&(m[2]===undefined||n.dataset[k]===m[2]));}
  querySelector(s){return this.querySelectorAll(s)[0]||null;}
}
const nodes=new Map(),element=s=>{if(!nodes.has(s))nodes.set(s,new Element());return nodes.get(s);},errors=[];
const ctx={window:{addEventListener(){},devicePixelRatio:1},document:{activeElement:null,querySelector:element,querySelectorAll:()=>[],createElement:t=>new Element(t),body:new Element(),documentElement:new Element(),addEventListener(){}},Path2D:class{moveTo(){}lineTo(){}bezierCurveTo(){}closePath(){}},console:{...console,error:e=>errors.push(e.message)},performance,Blob,TextEncoder,TextDecoder,URL,Float32Array,Uint8Array,Uint32Array,DataView,ArrayBuffer,Set,Map,localStorage:{getItem(){return null;},setItem(){}},requestAnimationFrame:()=>0,cancelAnimationFrame(){},setTimeout:()=>0,clearTimeout(){},setInterval(){}};
vm.createContext(ctx);vm.runInContext(code,ctx,{timeout:5000});const A=ctx.window.test,defaults=JSON.stringify(A.VEC),styleDefaults=JSON.stringify(A.S.newStyle);let passed=0;
function reset(){Object.assign(A.VEC,JSON.parse(defaults));A.S.newStyle=JSON.parse(styleDefaults);A.S.doc=A.newDoc();A.S.frame=0;A.S.mode='setup';A.S.tool='points';A.S.camSel=false;A.S.selPts=new Set();A.S.selLayers=[];A.S.selKeys=new Set();A.S.selBones=new Set();A.S.selBone=null;A.S.selShape=null;A.S.autoKey=true;A.S.media={};A.S.view={zoom:1,panX:0,panY:0};A.H.undo=[];A.H.redo=[];A.H.pending=null;A.Stage.cv={width:800,height:600,style:{},getBoundingClientRect:()=>({width:800,height:600})};A.Stage.ctx=canvas;A.Stage.rec=[];A.Stage.drag=null;A.Stage.pen=null;A.Stage.preview=null;A.Stage.mouse=[0,0];A.Stage.dpr=1;A.TL.pins.clear();A.TL.contextKey='';calls.length=0;errors.length=0;stack.length=0;canvas.globalAlpha=1;}
function layer(type='vector'){const L=A.mkLayer(type,'Drawing');A.S.doc.layers.push(L);A.S.selLayers=[L.id];return L;}
function path(L,coords,closed=false){return A.vectorAddPath(L,coords,closed);}
function near(a,b,t=1e-7){assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);}
function point(a,b){near(a[0],b[0]);near(a[1],b[1]);}
const event=(extra={})=>({shiftKey:false,altKey:false,ctrlKey:false,metaKey:false,pointerType:'mouse',pressure:.5,...extra});
function down(tool,x,y,e=event()){A.S.tool=tool;A.Stage.mouse=[x,y];A.TOOLS[tool].down(e,x,y);}
function move(tool,x,y,e=event()){A.Stage.mouse=[x,y];if(A.Stage.drag)A.Stage.drag.moved=true;A.TOOLS[tool].move(e,x,y);}
function up(tool,e=event()){A.TOOLS[tool].up(e);A.Stage.drag=null;A.Stage.preview=null;}
function render(L,f=0){const lc=A.lcOf(L);A.drawContent(canvas,L,{f},lc);}
function test(name,fn){reset();try{fn();assert.equal(errors.length,0);passed++;console.log('PASS',name);}catch(e){console.error('FAIL',name);throw e;}}
/* ---------------- Mocap: Moho rig round trip, baking, tracking maths ---------------- */
const MC=ctx.window.PopaiMocap,E=MC._engine,DEG=Math.PI/180;
// Moho forward kinematics (y up, radians): world frame of every bone, children relative to the parent's base
function mohoWorld(bones){const W=[];bones.forEach((b,i)=>{const P=b.parent>=0?W[b.parent]:{x:0,y:0,a:0};const c=Math.cos(P.a),s=Math.sin(P.a);W[i]={x:P.x+c*b.x-s*b.y,y:P.y+s*b.x+c*b.y,a:P.a+b.angle};});return W;}
const RIG={format:'popairig',version:1,layer:'Tawanda',document:'walk.moho',fps:24,width:1280,height:720,bones:[
 {name:'B1',parent:-1,x:0.1,y:-0.2,angle:1.2,length:0.4,pin:false},
 {name:'B2',parent:0,x:0.4,y:0,angle:-0.5,length:0.3,pin:false},
 {name:'B3',parent:1,x:0.3,y:0.05,angle:0.7,length:0.2,pin:false},
 {name:'Pin',parent:0,x:0.2,y:0.1,angle:0,length:0,pin:true}]};
function rig(){const B=MC.mcImportRigText(JSON.stringify(RIG));return B;}
function world(B,f,name){const fr=E.boneFrames(B,f,null,true),b=B.bones.find(x=>x.name===name),F=fr[b.id].F,W=E.evalLC(B,f).world;const o=A.M.ap(W,F[4],F[5]),t=A.M.ap(W,...A.M.ap(F,fr[b.id].len,0));return{x:o[0],y:o[1],a:Math.atan2(t[1]-o[1],t[0]-o[0]),tip:t};}
function series(fn){return f=>fn(f);}
test('Moho rig imports with the same world pose as in Moho',()=>{const B=rig();assert.equal(A.S.doc.w,1280);assert.equal(A.S.doc.h,720);assert.equal(B.bones.length,4);const k=360,W=mohoWorld(RIG.bones);
 RIG.bones.forEach((m,i)=>{const w=world(B,0,m.name);near(w.x,W[i].x*k,1e-3);near(w.y,-W[i].y*k,1e-3);if(!m.pin)near(Math.cos(w.a+W[i].a),1,1e-6);});
 assert.ok(B.bones.find(b=>b.name==='Pin').pin);assert.equal(A.S.doc.mocap.rig,B.id);E.validateProject(JSON.parse(E.serialize()));});
test('Aim links point bones at the tracked point, children after parents',()=>{const B=rig(),id=n=>B.bones.find(b=>b.name===n).id;
 const P=f=>[200*Math.cos(f/5),200*Math.sin(f/5)-50],Q=f=>[P(f)[0]+120*Math.cos(f/3),P(f)[1]+120*Math.sin(f/3)];
 const links=[{id:'l2',bone:id('B2'),mode:'aim',to:'q',from:'p',offset:false},{id:'l1',bone:id('B1'),mode:'aim',to:'p',from:null,offset:false}];
 const n=MC.mcBakeInto(B,links,{p:series(P),q:series(Q)},1,20,{});assert.equal(n,40);
 for(const f of [1,7,13,20]){const b1=world(B,f,'B1'),pp=P(f);near(Math.atan2(pp[1]-b1.y,pp[0]-b1.x),b1.a,1e-4);const b2=world(B,f,'B2'),q=Q(f);near(Math.cos(Math.atan2(q[1]-pp[1],q[0]-pp[0])-b2.a),1,1e-6);}
 assert.equal(B.ch['bone:'+id('B1')+':a'].keys[0].f,0);});
test('Move links follow the point; with offset they move relative to the pose',()=>{const B=rig(),pin=B.bones.find(b=>b.name==='Pin'),root=B.bones[0];
 const P=f=>[30+5*f,-40+2*f];MC.mcBakeInto(B,[{id:'m',bone:pin.id,mode:'move',to:'p',offset:false}],{p:series(P)},1,10,{});
 for(const f of [1,5,10]){const w=world(B,f,'Pin');near(w.x,P(f)[0],1e-3);near(w.y,P(f)[1],1e-3);}
 const before=world(B,1,'B1');MC.mcBakeInto(B,[{id:'r',bone:root.id,mode:'move',to:'p',offset:true}],{p:series(P)},1,10,{scale:2});
 const after=world(B,10,'B1');near(after.x-before.x,2*(P(10)[0]-P(1)[0]),1e-3);near(after.y-before.y,2*(P(10)[1]-P(1)[1]),1e-3);});
test('Aim offset keeps the bone’s angle relative to the tracked direction',()=>{const B=rig(),b=B.bones[0],a0=world(B,1,'B1').a;const P=f=>[Math.cos(f*0.1)*100,Math.sin(f*0.1)*100];
 MC.mcBakeInto(B,[{id:'o',bone:b.id,mode:'aim',to:'p',from:null,offset:true}],{p:series(f=>{const o=world(B,0,'B1');return [o.x+P(f)[0],o.y+P(f)[1]];})},1,11,{});
 near(Math.cos(world(B,1,'B1').a-a0),1,1e-6);near(Math.cos(world(B,11,'B1').a-(a0+1.0)),1,1e-6);});
test('Baking replaces keys only in range and keys every N frames',()=>{const B=rig(),b=B.bones[0],path='bone:'+b.id+':a';E.setVal(B,path,10,30,true);
 MC.mcBakeInto(B,[{id:'s',bone:b.id,mode:'aim',to:'p',offset:false}],{p:series(f=>[f*10,100])},1,10,{step:4});
 assert.equal(JSON.stringify(B.ch[path].keys.map(k=>k.f)),'[0,1,5,9,10,30]');});
test('Angles unwrap instead of spinning through 360',()=>{const B=rig(),b=B.bones[0];const P=f=>{const w=world(B,0,'B1');const t=Math.PI-0.05+f*0.02;return [w.x+100*Math.cos(t),w.y+100*Math.sin(t)];};
 MC.mcBakeInto(B,[{id:'u',bone:b.id,mode:'aim',to:'p',offset:false}],{p:series(P)},1,10,{});const ks=B.ch['bone:'+b.id+':a'].keys.filter(k=>k.f>0);for(let i=1;i<ks.length;i++)assert.ok(Math.abs(ks[i].v-ks[i-1].v)<5);});
test('Export to Moho: local angles in radians and positions in Moho units',()=>{const B=rig(),pin=B.bones.find(b=>b.name==='Pin');const b1=B.bones[0];
 E.setVal(B,'bone:'+b1.id+':a',-90,5,true);E.setVal(B,'bone:'+pin.id+':p',[72,-36],5,true);const r=MC.mcExportText(B),L=r.text.trim().split('\n');
 assert.equal(L[0],'popaianim 1');assert.equal(r.tracks,2);const ia=L.indexOf('angle B1'),ip=L.indexOf('lpos Pin');assert.ok(ia>0&&ip>0);
 const a5=L.slice(ia+1).find(l=>l.startsWith('5 '));near(+a5.split(' ')[1],Math.PI/2,1e-5);const p5=L.slice(ip+1).find(l=>l.startsWith('5 ')).split(' ');near(+p5[1],0.2,1e-6);near(+p5[2],0.1,1e-6);
 assert.ok(!L.some(l=>l.startsWith('0 ')));});
test('Rig import then export reproduces the Moho rest angles',()=>{const B=rig();const b=B.bones[1];E.setVal(B,'bone:'+b.id+':a',b.a,3,true);const L=MC.mcExportText(B).text.split('\n');const i=L.indexOf('angle B2');near(+L[i+1].split(' ')[1],-0.5,1e-5);});
test('Tracks fill gaps, hold ends and smooth',()=>{const m=MC.mcDefault();m.video.vw=1280;m.video.vh=720;const p={k:{3:[640,360],7:[680,400]}};const s=MC.mcSeries(p,1,9,0,m);
 point(s(1),[0,0]);point(s(5),[20,20]);point(s(9),[40,40]);const sm=MC.mcSeries(p,1,9,2,m);assert.ok(sm(5)[0]>0&&sm(5)[0]<40);assert.equal(MC.mcSeries({k:{}},1,5,0,m),null);
 m.video.scale=0.5;m.video.x=10;const d=MC.mcV2D(1280,0,m);point(d,[330,-180]);point(MC.mcD2V(...d,m),[1280,0]);});
test('YOLO pose output decodes, maps back to the image and keeps one box per person',()=>{const A_=4,out=new Float32Array(56*A_);const put=(a,c,box,kp)=>{out[a]=box[0];out[A_+a]=box[1];out[2*A_+a]=box[2];out[3*A_+a]=box[3];out[4*A_+a]=c;for(let j=0;j<17;j++){out[(5+j*3)*A_+a]=kp[0]+j;out[(6+j*3)*A_+a]=kp[1];out[(7+j*3)*A_+a]=0.9;}};
 put(0,0.9,[320,320,100,200],[300,250]);put(1,0.8,[322,318,100,200],[0,0]);put(2,0.1,[100,100,50,50],[0,0]);put(3,0.7,[100,100,60,60],[90,90]);
 const ppl=MC.mcDecodePose(out,A_,(x,y)=>[(x-20)*2,(y-0)*2]);assert.equal(ppl.length,2);point(ppl[0].kp[0].slice(0,2),[560,500]);near(ppl[0].c,0.9,1e-6);
 const J=MC.mcBodyJoints(ppl[0].kp);point(J.neck,[(ppl[0].kp[5][0]+ppl[0].kp[6][0])/2,500]);point(J.head,ppl[0].kp[0].slice(0,2));});
test('Point tracker finds a moved feature with sub-pixel accuracy',()=>{const w=120,h=90,img=(cx,cy)=>{const g=new Float32Array(w*h);for(let y=0;y<h;y++)for(let x=0;x<w;x++)g[y*w+x]=200*Math.exp(-((x-cx)**2+(y-cy)**2)/18)+60*Math.exp(-((x-cx-6)**2+(y-cy+4)**2)/8)+20;return{g,w,h};};
 const T=MC.mcPatch(img(50,40),50,40,8),r=MC.mcMatch(img(57.4,36.7),T,50,40,14);near(r.x,57.4,0.35);near(r.y,36.7,0.35);assert.ok(r.score>0.95);});
console.log(`${passed} mocap regression checks passed`);
