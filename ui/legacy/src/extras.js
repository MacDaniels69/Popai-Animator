// ---------- Popai extras on top of the Nov 17 editor: logo, minimal icons, Select Bone layout ----------
var POPAI_WORDMARK = (typeof window !== 'undefined' && window.__POPAI_WORDMARK__) || '';
// physics and force live in the Select bone bar now
{ const g = TOOL_GROUPS.find((x) => x[0] === 'Bone'); if (g) g[1] = g[1].filter((id) => id !== 'physics' && id !== 'force'); }
for (const id in TOOL_ICONS) if (TOOLS[id]) TOOLS[id].icon = TOOL_ICONS[id];

/* Additive shape/workspace features on the complete 0.4.0 editor.
   Keep its Actions, native file services, vector/brush renderer, styles, masks and camera intact. */
const SHX={mode:'both',selection:new Set(),owner:'',primary:null,altRemoves:false,lastPick:null};
S.clipOutput=false;
const shxCubic=vectorCubic;
vectorCubic=function(L,path,index,P,f=S.frame,lc=null){
 const source=path.sourcePath&&L.paths.find(p=>p.id===path.sourcePath);
 if(source){const a=path.pts[index],b=path.pts[(index+1)%path.pts.length],i=source.pts.findIndex((id,j)=>id===a&&source.pts[(j+1)%source.pts.length]===b);if(i>=0)return shxCubic(L,source,i,P,f,lc);}
 return shxCubic(L,path,index,P,f,lc);
};
function shxLayer(){const L=selLayer();return L?.type==='vector'?L:null;}
function shxIDs(L=shxLayer()){
  if(!L)return new Set();
  if(SHX.owner!==L.id||SHX.primary!==S.selShape){SHX.selection=new Set(S.selShape?[S.selShape]:[]);SHX.owner=L.id;SHX.primary=S.selShape;}
  return new Set([...SHX.selection].filter(id=>L.shapes.some(sh=>sh.id===id)));
}
function shxSelect(ids){SHX.selection=new Set(ids);S.selShape=[...SHX.selection].at(-1)||null;SHX.primary=S.selShape;SHX.owner=shxLayer()?.id||'';S.selPts=new Set();}
const shxBaseGet=baseGet;
baseGet=function(o,path){if(path==='shapeOrder'&&o.shapes)return o.p.shapeOrder??o.shapes.map(sh=>sh.id).join(',');if(path.startsWith('sh:')){const value=shxBaseGet(o,path);if(value!==undefined)return value;return {fillOpacity:1,strokeOpacity:1,fxX:0,fxY:0,fxScale:100,fxAngle:0,fillType:'solid',gradientColor:'#ffffff'}[path.split(':')[2]];}return shxBaseGet(o,path);};
function shxOrder(L,f=S.frame){if(!L.animatedShapeOrder)return L.shapes;const value=val(L,'shapeOrder',f);return PopaiShapeModel.orderedShapes(L,typeof value==='string'?value.split(','):value);}
function shxBoundary(L=shxLayer()){return L?PopaiShapeModel.selectedBoundary(L,S.selPts):{paths:[],fillable:false,reason:'Select a vector drawing.'};}
function shxCreate(L,connect=false){
  let boundary=shxBoundary(L);
  if(!boundary.paths.length)return toast(boundary.reason,'err');
  if(connect&&!boundary.fillable){
    const runs=boundary.paths.map(p=>[...p.pts]);let points=runs.shift()||[];
    while(runs.length){const end=L.pts[points.at(-1)];runs.sort((a,b)=>Math.min(...[a[0],a.at(-1)].map(id=>Math.hypot(L.pts[id].x-end.x,L.pts[id].y-end.y)))-Math.min(...[b[0],b.at(-1)].map(id=>Math.hypot(L.pts[id].x-end.x,L.pts[id].y-end.y))));const next=runs.shift(),first=L.pts[next[0]],last=L.pts[next.at(-1)];if(Math.hypot(first.x-end.x,first.y-end.y)>Math.hypot(last.x-end.x,last.y-end.y))next.reverse();points.push(...next.filter(id=>id!==points.at(-1)));}
    if(points.length<3)return toast('Select at least three points to connect a boundary.','err');
    boundary={paths:[{id:'',pts:points,closed:true,shapeOwned:true}],fillable:true};
  }
  const fill=SHX.mode!=='stroke'&&S.newStyle.fillOn,stroke=SHX.mode!=='fill'&&S.newStyle.strokeOn;
  if(!fill&&!stroke)return toast('Enable Fill or Stroke for the new shape','err');
  if(fill&&!stroke&&!boundary.fillable)return toast(boundary.reason,'err');
  const pathIDs=boundary.paths.map(p=>{if(p.id)return p.id;const path={...p,id:uid('a')};L.paths.push(path);return path.id;});
  const sh=addShape(L,pathIDs,{...S.newStyle,fillOn:fill&&boundary.fillable,strokeOn:stroke});sh.name='Shape '+L.shapes.length;
  shxSelect([sh.id]);return sh.id;
}
vectorCreateShape=function(L){return shxCreate(L);};
const shxCreateOriginal={...TOOLS.createshape};
TOOLS.createshape={...TOOLS.createshape,cursor:'crosshair',hint:'Select boundary points · preview · Space creates · Shift+Space connects and creates',
 down(e,x,y){TOOLS.points.down(e,x,y);},move(e,x,y){TOOLS.points.move(e,x,y);},up(e){TOOLS.points.up(e);}};
function shxHits(L,x,y){
  const lc=lcOf(L),ctx=_hitCtx;M.set(ctx,lc.full);
  return [...shxOrder(L)].reverse().filter(sh=>{
    const st=shapeStyle(L,sh,S.frame),p=new Path2D();for(const id of sh.paths){const path=L.paths.find(p=>p.id===id);if(path)tracePath(p,L,path,lc.P,S.frame,lc);}
    if(st.fillOn&&ctx.isPointInPath(p,x,y,'evenodd'))return true;if(!st.strokeOn)return false;
    ctx.lineWidth=Math.max(st.width,6*(Stage.dpr||1)/M.scaleOf(lc.full));
    return ctx.isPointInStroke(p,x,y);
  });
}
function shxEffectHandles(L){
  const sh=L.shapes.find(s=>s.id===S.selShape);if(!sh||!['linear','radial'].includes(sh.fillType))return null;
  const lc=lcOf(L),x=val(L,'sh:'+sh.id+':fxX',S.frame),y=val(L,'sh:'+sh.id+':fxY',S.frame),r=val(L,'sh:'+sh.id+':fxScale',S.frame),a=val(L,'sh:'+sh.id+':fxAngle',S.frame)*DEG;
  return {sh,screen:[[x,y],[x+Math.cos(a)*r,y+Math.sin(a)*r]].map(p=>M.ap(lc.full,...p))};
}
const shxPickOriginal=TOOLS.shapeselect.down;
TOOLS.shapeselect={...TOOLS.shapeselect,hint:'Click shape · Shift adds · Ctrl picks style · legacy Alt picks style (or enable Alt removes)',
 down(e,x,y){
  const L=shxLayer();if(!L)return;const handles=shxEffectHandles(L);
  if(handles)for(const [i,p]of handles.screen.entries())if(Math.hypot(x-p[0],y-p[1])<8*(Stage.dpr||1)){beginEdit('Move gradient effect');startDrag(e,{mode:'shape-effect',L,sh:handles.sh,index:i,inv:M.inv(lcOf(L).full)});return;}
  SHX.lastPick=[x,y];const sh=shxHits(L,x,y)[0];
  if(e.altKey&&!SHX.altRemoves){shxPickOriginal.call(TOOLS.shapeselect,e,x,y);SHX.primary=S.selShape;SHX.selection=new Set(sh?[sh.id]:[]);return;}
  if((e.ctrlKey||e.metaKey)&&sh){const st=shapeStyle(L,sh,S.frame);Object.assign(S.newStyle,{fill:st.fill,stroke:st.stroke,width:st.width,fillOn:st.fillOn,strokeOn:st.strokeOn});refreshAll();return;}
  if(VEC.lasso&&!e.shiftKey&&!e.altKey){TOOLS.points.down({...e,ctrlKey:!VEC.lasso},x,y);Stage.drag.shxShapes=true;return;}
  const ids=e.shiftKey||e.altKey?shxIDs(L):new Set();if(sh){if(e.altKey)ids.delete(sh.id);else ids.add(sh.id);}shxSelect(ids);refreshAll();
 },
 move(e,x,y){const d=Stage.drag;if(d?.shxShapes){TOOLS.points.move(e,x,y);return;}if(d?.mode!=='shape-effect')return;
   const p=M.ap(d.inv,x,y),prefix='sh:'+d.sh.id+':',cx=val(d.L,prefix+'fxX',S.frame),cy=val(d.L,prefix+'fxY',S.frame);
   if(d.index===0){setVal(d.L,prefix+'fxX',p[0]);setVal(d.L,prefix+'fxY',p[1]);}
   else{let angle=Math.atan2(p[1]-cy,p[0]-cx)/DEG;if(e.shiftKey)angle=Math.round(angle/45)*45;setVal(d.L,prefix+'fxAngle',angle);if(!e.ctrlKey)setVal(d.L,prefix+'fxScale',Math.max(1,Math.hypot(p[0]-cx,p[1]-cy)));}requestDraw();
 },
 up(e){if(Stage.drag?.shxShapes){const L=shxLayer();TOOLS.points.up(e);shxSelect(L.shapes.filter(sh=>vectorPathPointIDs(L,sh.paths).every(id=>S.selPts.has(id))).map(sh=>sh.id));}if(Stage.drag?.mode==='shape-effect')commitEdit();refreshAll();}
};
function shxReorder(direction){
 const L=shxLayer();if(!L||writeReason(L))return;edit('Shape order',()=>{
  const ordered=PopaiShapeModel.moveShapeOrder(shxOrder(L).map(sh=>sh.id),shxIDs(L),direction);
  if(L.animatedShapeOrder)setVal(L,'shapeOrder',ordered.join(','),S.frame,true);else L.shapes=PopaiShapeModel.orderedShapes(L,ordered);
 });
}
const shxOrderDraw=drawVectorContent;
drawVectorContent=function(ctx,L,R,lc){return shxOrderDraw(ctx,{...L,shapes:shxOrder(L,R.f)},R,lc);};
const shxStyle=shapeStyle;
shapeStyle=function(L,sh,f){
 const style=shxStyle(L,sh,f);
 for(const key of ['fillOpacity','strokeOpacity','fillType','gradientColor'])style[key]=val(L,'sh:'+sh.id+':'+key,f);
 return style;
};
function shxFillPaint(ctx,L,sh,f){
 const type=sh.fillType;if(!['linear','radial'].includes(type))return shapeStyle(L,sh,f).fill;
 const get=k=>val(L,'sh:'+sh.id+':'+k,f),x=get('fxX'),y=get('fxY'),r=Math.max(1,get('fxScale')),a=get('fxAngle')*DEG;
 const gradient=type==='radial'?ctx.createRadialGradient(x,y,0,x,y,r):ctx.createLinearGradient(x,y,x+Math.cos(a)*r,y+Math.sin(a)*r);
 gradient.addColorStop(0,shapeStyle(L,sh,f).fill);gradient.addColorStop(1,get('gradientColor'));return gradient;
}
function shxSetProperty(key,value){
 const L=shxLayer();if(!L||writeReason(L))return;
 if(key==='fillOpacity'||key==='strokeOpacity')value=clamp(Number(value)||0,0,1);
 edit('Shape '+key,()=>{for(const sh of L.shapes.filter(sh=>shxIDs(L).has(sh.id))){
   if(key==='fillOn'&&value&&sh.paths.some(id=>!L.paths.find(p=>p.id===id)?.closed))continue;
   if(['name','fillType','gradientColor','liquid','fillOn','strokeOn'].includes(key))sh[key]=value;
   else setVal(L,'sh:'+sh.id+':'+key,value);
 }});
}
function shxControls(L){
 if(!L||L.type!=='vector')return '';
 const button=(id,label)=>'<button class="btn" data-shx="'+id+'">'+label+'</button>';
 if(S.tool==='createshape')return '<span class="sep"></span><label>Shape <select data-shx-mode>'+['both','fill','stroke'].map(k=>'<option '+(SHX.mode===k?'selected':'')+'>'+k+'</option>').join('')+'</select></label>'+button('create','Create · Space')+button('connect','Connect And Create')+'<span class="chip">'+esc(shxBoundary(L).reason)+'</span>';
 if(S.tool!=='shapeselect')return '';
 return '<span class="sep"></span>'+button('all','Select All')+button('front','To front')+button('back','To back')+'<label><input type="checkbox" data-shx-alt '+(SHX.altRemoves?'checked':'')+'>Alt removes</label><label><input type="checkbox" data-shx-lasso '+(VEC.lasso?'checked':'')+'>Lasso shapes</label>';
}
const shxOptionsHTML=vectorOptionsHTML;
vectorOptionsHTML=function(L){return shxOptionsHTML(L)+shxControls(L);};
function shxWire(root){
 root.querySelectorAll('[data-shx]').forEach(b=>b.onclick=()=>{const action=b.dataset.shx,L=shxLayer();if(!L)return;
  if(action==='create'||action==='connect')return vectorAction(action==='create'?'Create shape':'Connect and create',L=>shxCreate(L,action==='connect'),true);
  if(action==='all'){shxSelect(L.shapes.map(sh=>sh.id));refreshAll();return;}shxReorder(action);
 });
 root.querySelectorAll('[data-shx-prop]').forEach(i=>i.onchange=()=>shxSetProperty(i.dataset.shxProp,i.type==='number'?+i.value:i.value));
 const mode=root.querySelector('[data-shx-mode]');if(mode)mode.onchange=()=>{SHX.mode=mode.value;renderToolOpts();requestDraw();};
 const alt=root.querySelector('[data-shx-alt]');if(alt)alt.onchange=()=>SHX.altRemoves=alt.checked;
 const lasso=root.querySelector('[data-shx-lasso]');if(lasso)lasso.onchange=()=>{VEC.lasso=lasso.checked;refreshAll();};
}
const shxOptions=renderToolOpts;
renderToolOpts=function(){shxOptions();shxWire($('#toolopts'));};
const shxStylePanel=renderStyle;
renderStyle=function(){
 shxStylePanel();const L=shxLayer();if(!L)return;const root=$('#tabBody'),extra=document.createElement('div'),sh=L.shapes.find(sh=>sh.id===S.selShape),st=sh&&shapeStyle(L,sh,S.frame);
 extra.innerHTML=sec('Shape order and appearances','<div class="shape-list">'+[...shxOrder(L)].reverse().map(s=>'<button class="btn '+(shxIDs(L).has(s.id)?'on':'')+'" data-shx-pick="'+s.id+'">'+esc(s.name||s.id)+'</button>').join('')+'</div><label style="grid-column:1/-1"><input type="checkbox" data-shx-order '+(L.animatedShapeOrder?'checked':'')+'>Animated shape order</label>');
 if(sh)extra.innerHTML+=sec('Gradient and transparency',fieldRow('Name','<input type="text" data-shx-prop="name" value="'+esc(sh.name||'')+'">')+
 fieldRow('Fill opacity','<input type="number" min="0" max="1" step=".05" data-shx-prop="fillOpacity" value="'+st.fillOpacity+'">')+
 fieldRow('Stroke opacity','<input type="number" min="0" max="1" step=".05" data-shx-prop="strokeOpacity" value="'+st.strokeOpacity+'">')+
 fieldRow('Fill effect','<select data-shx-prop="fillType">'+['solid','linear','radial'].map(k=>'<option '+(st.fillType===k?'selected':'')+'>'+k+'</option>').join('')+'</select>')+
 fieldRow('Second color','<input type="color" data-shx-prop="gradientColor" value="'+st.gradientColor+'">'));
 root.appendChild(extra);shxWire(extra);const orderToggle=extra.querySelector('[data-shx-order]');if(orderToggle)orderToggle.onchange=e=>edit('Animated shape order',()=>L.animatedShapeOrder=e.target.checked);
 extra.querySelectorAll('[data-shx-pick]').forEach(b=>b.onclick=e=>{const ids=e.shiftKey?shxIDs(L):new Set();ids.add(b.dataset.shxPick);shxSelect(ids);setTool('shapeselect');refreshAll();});
};
const shxOverlays=drawOverlays;
drawOverlays=function(ctx){
 shxOverlays(ctx);const L=shxLayer();if(!L||S.outputOnly)return;const lc=lcOf(L);if(!lc.P||lc.H)return;ctx.save();M.set(ctx,lc.full);
 if(S.tool==='createshape'){const boundary=shxBoundary(L);ctx.beginPath();for(const p of boundary.paths)tracePath(ctx,L,p,lc.P,S.frame,lc);
  if(boundary.fillable&&SHX.mode!=='stroke'){ctx.fillStyle='rgba(255,180,70,.25)';ctx.fill('evenodd');}
  ctx.strokeStyle='#ffd166';ctx.lineWidth=2*(Stage.dpr||1)/M.scaleOf(lc.full);ctx.stroke();}
 if(S.tool==='shapeselect')for(const sh of L.shapes.filter(sh=>shxIDs(L).has(sh.id))){ctx.beginPath();for(const id of sh.paths){const p=L.paths.find(p=>p.id===id);if(p)tracePath(ctx,L,p,lc.P,S.frame,lc);}ctx.fillStyle='rgba(255,180,70,.12)';ctx.fill('evenodd');ctx.strokeStyle='#ffd166';ctx.lineWidth=2*(Stage.dpr||1)/M.scaleOf(lc.full);ctx.stroke();}
 ctx.setTransform(1,0,0,1,0,0);const effect=S.tool==='shapeselect'&&shxEffectHandles(L);if(effect){ctx.strokeStyle='#ffd166';ctx.beginPath();ctx.moveTo(...effect.screen[0]);ctx.lineTo(...effect.screen[1]);ctx.stroke();for(const p of effect.screen){ctx.beginPath();ctx.arc(...p,5*(Stage.dpr||1),0,Math.PI*2);ctx.fillStyle='#ffd166';ctx.fill();}}ctx.restore();
};
// Mask only the editor display, after the full original camera / 3D / overlay renderer runs.
const shxStage=renderStage;
renderStage=function(){shxStage();if(!S.clipOutput||CAMERA_VIEW.mode!=='camera')return;const ctx=Stage.ctx,cv=Stage.cv,V=viewM(),d=S.doc,points=[[-d.w/2,-d.h/2],[d.w/2,-d.h/2],[d.w/2,d.h/2],[-d.w/2,d.h/2]].map(p=>M.ap(V,...p));ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';ctx.beginPath();ctx.rect(0,0,cv.width,cv.height);ctx.moveTo(...points[0]);for(const p of points.slice(1))ctx.lineTo(...p);ctx.closePath();ctx.fillStyle='#2b2e35';ctx.fill('evenodd');ctx.restore();};
for(const [id,direction]of [['shape.up','up'],['shape.down','down']])CMDS.find(c=>c.id===id).run=()=>shxReorder(direction);
cmd('shape.front','Draw','Bring selected shapes to front',()=>shxReorder('front'));
cmd('shape.back','Draw','Send selected shapes to back',()=>shxReorder('back'));
cmd('shape.connect','Draw','Connect and create shape',()=>vectorAction('Connect and create',L=>shxCreate(L,true),true));
cmd('view.clipoutput','View','Show Output Only · camera frame',()=>{S.clipOutput=!S.clipOutput;document.querySelector('[data-view=clip]')?.classList.toggle('on',S.clipOutput);requestDraw();},{k:'Ctrl+J',keys:'ctrl+j'});
function shxFocus(selection=false){
 const L=selLayer();if(!L)return;cameraView('camera');renderStage();
 const b=selection&&S.selPts.size?ptsBBox(L,S.selPts):screenBBox(L);if(!b)return;
 const width=Stage.cv.width,height=Stage.cv.height,k=Math.min((width-80*Stage.dpr)/Math.max(1,b[2]-b[0]),(height-80*Stage.dpr)/Math.max(1,b[3]-b[1]));
 S.view.panX=(S.view.panX*Stage.dpr-((b[0]+b[2])/2-width/2))*k/Stage.dpr;S.view.panY=(S.view.panY*Stage.dpr-((b[1]+b[3])/2-height/2))*k/Stage.dpr;S.view.zoom*=k;requestDraw();
}
cmd('view.focuslayer','View','Zoom To Layer',()=>shxFocus());
cmd('view.focuspoints','View','Zoom To Selection',()=>shxFocus(true));
const shxInitStage=initStage;
initStage=function(){shxInitStage();const button=document.querySelector('[data-view=clip]');if(button)button.onclick=()=>runCmd('view.clipoutput');};
Object.assign(CMDS.find(c=>c.id==='ai.panel'),{keys:'ctrl+shift+j',k:'Ctrl+Shift+J'});
if(!LS_TAB_ORDER.includes('Vectors'))LS_TAB_ORDER.push('Vectors');
LS_FIELDS.push({k:'animatedShapeOrder',tab:'Vectors',label:'Animated shape order',type:'check',when:L=>L.type==='vector',get:L=>!!L.animatedShapeOrder,set:(L,v)=>L.animatedShapeOrder=!!v});
for(const p of [{id:'toolbar',title:'Tools',home:'left'},{id:'layersPanel',title:'Layers',home:'right'},{id:'sidePanel',title:'Inspector',home:'right'},{id:'timeline',title:'Timeline',home:'bottom'}]){
 for(const [suffix,label,place]of [['float','Float','floating'],['home','Dock / show',p.home],['hide','Hide','hidden']])cmd('dock.'+p.id+'.'+suffix,'Window',label+' '+p.title,()=>window.PopaiApp.docking?.place(p.id,place));
}
for(const id of ['win.props','win.style','win.switch','win.ai','win.jobs','win.actions','ai.panel']){
 const command=CMDS.find(c=>c.id===id);if(!command)continue;const original=command.run;
 command.run=()=>{const docks=window.PopaiApp.docking;if(docks?.state().sidePanel.place==='hidden')docks.place('sidePanel','right');return original();};
}
cmd('dock.reset','Window','Reset panel docking',()=>window.PopaiApp.docking?.reset());
// Accept projects saved by the earlier 0.2 feature build without discarding their geometry or animation.
const shxValidateProject=validateProject;
validateProject=function(project){
 const doc=project?.doc||project;
 function migrate(layer){
  if(!layer||typeof layer!=='object')return;
  if(Array.isArray(layer.p?.shapeOrder))layer.p.shapeOrder=layer.p.shapeOrder.join(',');
  const channels=[layer.ch,...Object.values(layer.actions||{}).map(a=>a?.ch)];
  for(const ch of channels)if(ch&&typeof ch==='object'){
   for(const [path,value]of Object.entries(ch)){
    if(path.startsWith('pw:')||path.startsWith('pc:')){const key='pv:'+path.slice(3)+':'+(path.startsWith('pw:')?'width':'c');if(!ch[key])ch[key]=value;delete ch[path];}
    if(path==='shapeOrder')for(const key of value.keys||[])if(Array.isArray(key.v))key.v=key.v.join(',');
   }
  }
  for(const point of Object.values(layer.pts||{}))if(point.w!==undefined&&point.width===undefined)point.width=point.w;
  for(const group of layer.pointGroups||[])if(Array.isArray(group.pts)&&!group.points)group.points=[...group.pts];
  for(const shape of layer.shapes||[]){
   if(shape.styleId2&&shape.style2Id===undefined){const first=shape.styleId;shape.styleId=shape.styleId2;shape.style2Id=first;}
   if(shape.overrides&&!shape.over)shape.over={...shape.overrides};
   if(shape.combine&&shape.combine!=='normal'&&!shape.liquid)shape.liquid={add:'add',subtract:'sub',clip:'clip'}[shape.combine];
   if(shape.comboBlend!==undefined&&shape.blend===undefined)shape.blend=clamp(Number(shape.comboBlend)||0,0,1)*100;
  }
  for(const path of layer.paths||[])for(let i=0;i<(path.closed?path.pts.length:path.pts.length-1);i++)if(path.hiddenEdges?.includes([path.pts[i],path.pts[(i+1)%path.pts.length]].sort().join('|')))path['hide_'+path.pts[i]]=true;
  for(const child of layer.children||[])migrate(child);
 }
 if(Array.isArray(doc?.layers))doc.layers.forEach(migrate);
 return shxValidateProject(project);
};
document.addEventListener('keydown',e=>{
 if(window.__popaiCompositionOpen||$('#modal')?.classList.contains('show')||/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName||''))return;
 const L=shxLayer();if(!L)return;const key=e.key.toLowerCase();
 if(key==='u'&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();e.stopImmediatePropagation();setTool('createshape');return;}
 if(S.tool==='createshape'&&e.key===' '){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)vectorAction('Create shape',L=>shxCreate(L,e.shiftKey),true);return;}
 if(S.tool==='shapeselect'&&['ArrowUp','ArrowDown','Delete','Backspace'].includes(e.key)){
  e.preventDefault();e.stopImmediatePropagation();
  if(e.key==='Delete'||e.key==='Backspace')return vectorAction('Delete selected shapes',L=>{const ids=shxIDs(L);L.shapes=L.shapes.filter(sh=>!ids.has(sh.id));deleteChannelsMatching(L,k=>k.startsWith('sh:')&&ids.has(k.split(':')[1]));shxSelect([]);},true);
  if(e.ctrlKey||e.metaKey){if(SHX.lastPick){const hits=shxHits(L,...SHX.lastPick),i=hits.findIndex(sh=>sh.id===S.selShape),next=hits[i+(e.key==='ArrowDown'?1:-1)];if(next){shxSelect([next.id]);refreshAll();}}}
  else shxReorder(e.shiftKey?(e.key==='ArrowUp'?'front':'back'):(e.key==='ArrowUp'?'up':'down'));
 }
},true);
Object.assign(window.PopaiApp,{requestDraw,renderStage,validateProject,shapes:{create:(connect=false)=>vectorAction('Create shape',L=>shxCreate(L,connect),true),select:shxSelect,order:shxOrder,boundary:shxBoundary,reorder:shxReorder,state:SHX,setProperty:shxSetProperty,paint(ctx,L,f,full){const lc=evalLC(L,f);lc.full=full;drawVectorContent(ctx,L,{f},lc);}},restoration:{baseline:'0.4.0',featureVersion:1}});
