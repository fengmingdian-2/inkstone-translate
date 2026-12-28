'use strict';
editor=(()=>{
 const paper=$('paper'),rubber=$('rubber'),tip=$('cacheNote');
 let drawing='',drag=null,undo=[],lastInput='',lastTime=0,cacheTimer,saveChain=Promise.resolve(),changes=0;
 let liveInk=null,ownCache=false;
 function checkpoint(field='',p=current()){
  markEdit(p);
  const target=field&&n+':'+k+':'+fi+':'+field;
  if(!field||target!==lastInput||Date.now()-lastTime>900){
   undo.push({n:p.number-1,k,fi,layer,blocks:structuredClone(p.blocks),fills:structuredClone(p.fills),strokes:structuredClone(p.strokes),done:donePages.has(p.number)});
   if(undo.length>16)undo.shift();
  }
  lastInput=target;lastTime=Date.now();$('undo').disabled=false;
 }
 function clearUndo(){undo=[];lastInput='';$('undo').disabled=true}
 function original(b){
  if(!b.manual&&!b.original)b.original={box:b.box.slice(),source:b.source};
 }
 function add(row){
  const blocks=current().blocks;
  let seq=1;
  const prefix='p'+current().number+'m';
  while(blocks.some(b=>b.id===prefix+seq))seq++;
  const b={id:prefix+seq,manual:true,box:row.box.slice(),source:row.source||'',text:row.text||'',size:Math.min(2.3,(row.box[3]-row.box[1])*current().height/current().width/12)};
  const after=blocks.findIndex(a=>a.box[1]>b.box[1]&&a.box[0]<b.box[2]&&a.box[2]>b.box[0]);
  if(after<0)blocks.push(b);else blocks.splice(after,0,b);
  return b;
 }
 function changed(){
  review.changed();
  changedReview();
 }
 function changedReview(){
  dirty=true;changes++;$('quickSaved').textContent='未保存';
  if($('autoCache').checked&&ready()){
   clearTimeout(cacheTimer);tip.textContent='修改待保存…';
   cacheTimer=setTimeout(()=>flush().catch(e=>tip.textContent=e.message),650);
  }
 }
 function cachePost(route,data){
  const headers={'X-AT':'1','Content-Type':'application/json'};
  if(documentId)headers['X-AT-Document']=documentId;
  return fetch('./'+route,{method:'POST',headers,body:data,redirect:'error',cache:'no-store',mode:'same-origin'}).then(async r=>{
   const value=await r.json();
   if(!r.ok)throw Error(value.error||'缓存操作失败。');
   return value;
  });
 }
 async function save(){
  if(!ready())throw Error('请先完成解析。');
  clearTimeout(cacheTimer);cacheTimer=null;
  const id=documentId,revision=changes;
  const record={id,md:ATMarkdown.exportMarkdown(pages),terms:$('terms').value,history:chat.history(),progress:progressState(),saved:new Date().toISOString(),name:file.name};
  const json=JSON.stringify(record),key=$('key').value.trim();
  if((key&&json.includes(JSON.stringify(key).slice(1,-1)))||/sk-[a-zA-Z0-9_-]{16,}/.test(json))throw Error('工作稿疑似包含密钥，请移除后再保存。');
  tip.textContent='正在写入本机缓存…';
  const task=saveChain.catch(()=>{}).then(()=>{
   if(documentId!==id)throw Error('文档已切换，未保存。');
   return cachePost('save-cache',json);
  });
  saveChain=task;
  await task;
  if(documentId===id){ownCache=true;$('loadExisting').hidden=true}
  monitor.event('工作稿与进度已保存到本机 · '+donePages.size+' / '+expected+' 页',false,true);
  if(id===documentId&&revision===changes){
   dirty=false;
   $('quickSaved').textContent='已保存 '+new Date(record.saved).toLocaleTimeString();
   tip.textContent='已保存 · '+new Date(record.saved).toLocaleTimeString()+' · '+id.slice(0,8)+'…';
  }
 }
 async function flush(){
  if(cacheTimer&&$('autoCache').checked)await save();
  else if($('autoCache').checked)await saveChain;
 }
 $('openCache').onclick=async()=>{
  try{const item=await cachePost('open-cache');tip.textContent='已打开 '+item.path}
  catch(e){tip.textContent=e.message}
 };
 async function findCheckpoint(){
  if(!ready()||ownCache||dirty)return;
  const id=documentId;
  try{
    const {jobs}=await cachePost('recent-cache');
    const found=jobs.find(x=>x.id===id);
    if(found&&documentId===id&&!dirty&&!ownCache){
     const info=found.total?' · '+found.completed+'/'+found.total+' 页':'';
     $('loadExisting').textContent='恢复上次工作稿'+info;
     $('loadExisting').hidden=false;
    }
  }catch{tip.textContent='历史列表暂不可用，仍可手动恢复。'}
 }
 async function prepareCheckpoints(){
  if($('autoCache').checked||ownCache)return true;
  const previous=await cachePost('read-cache');
  return previous.empty||confirm('已有本机工作稿。确定用当前内容开始新的翻译？如需接续，取消后打开历史任务。');
 }

 $('recent').ontoggle=async()=>{
  $('historyToggle').setAttribute('aria-expanded',String($('recent').open));
  if(!$('recent').open)return;
  const area=$('recentList');area.textContent='正在读取…';
  try{
   const {jobs}=await cachePost('recent-cache');
   area.replaceChildren();if(!jobs.length)area.textContent='暂无本机工作稿。';
   for(const item of jobs){
    const btn=document.createElement('button');
    const name=document.createElement('b'),meta=document.createElement('small');
    name.textContent=item.name;meta.textContent=item.completed+'/'+item.total+' 页';
    btn.title=item.name+' · '+new Date(item.saved).toLocaleString();btn.append(name,meta);
    btn.onclick=()=>{
     if(frozenDocument()){notice('请等当前操作完成后再切换文档。');return}
     $('recent').open=false;
     if(documentId===item.id&&ready())return run(restore);
     restoreId=item.id;notice('请选择原 PDF：'+item.name);$('file').click();
    };
    area.append(btn);
   }
  }catch(e){area.textContent=e.message}
 };
 $('saveCache').onclick=()=>run(async()=>{
  const previous=await cachePost('read-cache');
  if(!previous.empty&&!confirm('已有 '+new Date(previous.saved).toLocaleString()+' 保存的工作稿，确认使用当前内容更新它？'))return;
  await save();notice('工作稿、词表和最近对话已保存。可点击“显示本地缓存文件”。')
 },'save','保存本机工作稿');
 $('autoCache').onchange=()=>{
  if($('autoCache').checked){
   if(!confirm('将自动保存识别原文、译文、词表、首条要求和最近 8 轮问答，更新这份 PDF 的本机工作稿。确认目前的内容可以覆盖已有缓存吗？')){
    $('autoCache').checked=false;return;
   }
   changed();
  }else{clearTimeout(cacheTimer);cacheTimer=null;tip.textContent='已关闭自动保存。已存文件仍在本机。'}
  progressUI();
 };
 $('loadExisting').onclick=$('restoreCache').onclick=()=>run(restore);
 async function restore(){
  const payload=await cachePost('read-cache');
  if(payload.empty){notice('本机还没有这份文档的缓存。');return}
  if(payload.id!==documentId||typeof payload.md!=='string'||typeof payload.terms!=='string')throw Error('工作稿校验失败。');
  const restored=ATMarkdown.importMarkdown(payload.md,pages);
  if((dirty||proposals.length)&&!confirm('载入 '+new Date(payload.saved).toLocaleString()+' 的本机工作稿、词表与对话，替换当前内容？'))return false;
  clearTimeout(cacheTimer);cacheTimer=null;changes++;clearUndo();cancel();
  ownCache=true;$('loadExisting').hidden=true;$('autoCache').checked=!!payload.progress?.autoSave;$('quickSaved').textContent='已恢复';
  resetProgress(payload.progress);n=pages[payload.progress?.page-1]?payload.progress.page-1:0;
  pages=migrate(restored);$('terms').value=payload.terms;review.restore(payload.progress?.review);chat.restore(payload.history,payload.progress?.opening,payload.progress?.started);layer=current().fills.length?'fill':'ocr';fi=k=0;paint();dirty=false;
  monitor.event('已恢复本机断点 · 已完成 '+donePages.size+' / '+expected+' 页');
  notice('已恢复 '+counts().translated+' 个填写框，已完成 '+donePages.size+' 页。'+(payload.progress?'':'旧缓存无逐页进度，可用“从本页接续”。'));tip.textContent='已恢复 · '+documentId.slice(0,8)+'…';
  return true;
 }
 const chat=ATChat.mount({
  isResume:()=>!$('continueBox').hidden,begin:()=>translate($('continueBox').hidden?'all':'resume'),canBegin:()=>ready()&&!active('model'),reviewing:review.waiting,closed:()=>closed,
  ended:review.ended,translatorNote:review.currentNote,
  getPage:current,getBlock:()=>layer==='fill'?filling():layer==='ocr'?block():null,run:fn=>run(fn,'chat','本页对话 · 第 '+current().number+' 页'),ask,glossary:()=>$('terms').value,vision:()=>$('vision').checked,
  confirm(){
   if(!endpoint()||!/^[!-~]{1,2048}$/.test($('key').value.trim())||!/^[A-Za-z0-9._:/+-]{1,180}$/.test($('model').value.trim())||keyBase!==$('base').value.trim()){
    $('settings').open=true;notice('请先填写模型连接信息。',true);(!endpoint()?$('base'):!$('key').value.trim()?$('key'):$('model')).focus();return false;
   }
   notice('正在请求回复，等待期间可继续输入。');
   const ok=confirm('发送第 '+current().number+' 页的文字、译文、词表、初始要求和文档近期对话'+($('vision').checked?'和页图':'')+'至 '+endpoint()+'？仅本次请求，可能计费。');
   if(!ok)notice('已取消发送。');
   return ok;
  },
  apply:applyDrawing,
  changed(){
   if($('status').textContent.startsWith('正在请求回复')){notice('已回复，页面内容未改动。');monitor.event('翻译员已回复，画布未改动')}
   changed();
  }
 });
 function refresh(off){
  const locked=off||!current();
  chat.refresh(locked||review.ended());

  for(const id of ['source','reread','resetBlock','redraw'])$(id).disabled=locked||!block();
  $('drawNew').disabled=locked;
  $('autoCache').disabled=off||!ready();
  $('saveCache').disabled=off||!ready()||active('save');
  $('loadExisting').disabled=$('restoreCache').disabled=frozenDocument()||!ready();
  $('undo').disabled=locked||!undo.length;
  $('resetBlock').textContent=block()?.manual?'删除手工框':'还原原框';
  $('resetBlock').disabled||=!block()?.manual&&!block()?.original;
  for(const id of ['drawFill','pen','original','ocr','overlay'])$(id).disabled=locked;
  $('openCache').disabled=closed;
  for(const id of ['fillPick','moveFill','dropFill','text','transparent'])$(id).disabled=locked||!filling();
  $('text').disabled||=layer!=='fill';
  $('source').disabled||=layer!=='ocr';
  $('erase').disabled=locked||!current()?.strokes.length;
 }
 function reset(keepDraft=false){
  cancel();clearUndo();chat.reset(keepDraft);clearTimeout(cacheTimer);cacheTimer=null;changes++;
  ownCache=false;$('loadExisting').hidden=true;liveInk=null;$('autoCache').checked=false;$('quickSaved').textContent='';
  tip.textContent='选择“恢复缓存”可找回同一 PDF 的本机工作稿。';
 }
 $('source').oninput=()=>{
  const b=block();if(!b)return;
  checkpoint('source');original(b);b.source=$('source').value;changed();
  $('block').options[k].text=b.id+' · '+b.source.slice(0,20);$('overlays').children[k].title=b.source;
  fit();refresh(false);
 };
 $('undo').onclick=()=>{
  cancel();const snap=undo.pop();if(!snap)return;
  n=snap.n;k=snap.k;fi=snap.fi;layer=snap.layer;markEdit(current());if(!snap.done)donePages.delete(n+1);Object.assign(current(),{blocks:snap.blocks,fills:snap.fills,strokes:snap.strokes});lastInput='';paint();changed();
  notice('已撤销一次页面修改。');
 };
 $('resetBlock').onclick=()=>{
  const b=block();if(!b)return;
  cancel();checkpoint();
  if(b.manual){for(const f of current().fills)if(f.sourceIds)f.sourceIds=f.sourceIds.filter(id=>id!==b.id);current().blocks.splice(k,1);k=Math.max(0,k-1)}
  else if(b.original){Object.assign(b,b.original);delete b.original}
  paint();changed();notice('已更新本页，可撤销。');
 };
 function cancel(){
  liveInk?.remove();liveInk=null;drawing='';drag=null;rubber.hidden=true;paper.classList.remove('draw');
  for(const id of ['drawNew','redraw','drawFill','moveFill','pen'])$(id).classList.remove('on');
 }
 function mode(id){
  const toggle=drawing===id;
  cancel();
  if(toggle){notice('已取消画框');return}
  drawing=id;paper.classList.add('draw');$(id).classList.add('on');
  if(layer==='fill'){
   const text=id==='pen'?'在整页自由画线，松开完成一笔，Esc 退出。':'拖出任意填写范围，可跨行、跨栏或覆盖原有内容，Esc 取消。';
   notice(text);$('quality').textContent=text;return;
  }
  notice('请在原图上拖动选择'+(id==='drawNew'?'漏识别的区域':'当前文字的完整范围')+'，按 Esc 取消。');
  $('quality').textContent='拖动选区，松开后本机重新识别。Esc 取消。不调用模型。';
 }
 $('drawNew').onclick=()=>mode('drawNew');$('redraw').onclick=()=>mode('redraw');
 for(const id of ['drawFill','moveFill','pen'])$(id).onclick=()=>mode(id);
 $('dropFill').onclick=()=>{cancel();checkpoint();current().fills.splice(fi,1);fi=Math.max(fi-1,0);changed();paint()};
 $('erase').onclick=()=>{cancel();checkpoint();current().strokes.pop();changed();paint()};
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&drawing){cancel();fit();notice('已取消画框。')}});
 function point(e){
  const r=paper.getBoundingClientRect();
  return [(e.clientX-r.x)/r.width,(e.clientY-r.y)/r.height].map(x=>Math.round(1000*Math.min(1,Math.max(0,x))));
 }
 function rectangle(e){
  const [x,y]=point(e),[a,b]=drag.start;
  return [Math.min(a,x),Math.min(b,y),Math.max(a,x),Math.max(b,y)];
 }
 paper.onpointerdown=e=>{
  if(!drawing||editingBlocked()||drag||e.button!==0||!e.isPrimary)return;
  e.preventDefault();paper.setPointerCapture(e.pointerId);
  drag={id:e.pointerId,start:point(e)};
  if(drawing==='pen'){
   drag.stroke={points:[drag.start],color:$('penColor').value,width:Math.min(100,Math.max(.2,Number($('penWidth').value)||2))};
   liveInk=strokeNode(drag.stroke);
  }
 };
 paper.onpointermove=e=>{
  if(drag?.id!==e.pointerId)return;
  if(drag.stroke){drag.stroke.points.push(point(e));liveInk.setAttribute('points',drag.stroke.points.join(' '));return}
  rubber.hidden=false;rubber.style.cssText=position({box:rectangle(e)});
 };
 paper.onpointercancel=cancel;
 const reads=new WeakMap();
 async function reread(b,p){
  const input=JSON.stringify(b),token={};
  reads.set(b,token);
  const img=new Image();img.src=p.image;await img.decode();
  const [x,y,r,d]=b.box;
  const w=(r-x)*img.naturalWidth/1000,h=(d-y)*img.naturalHeight/1000;
  const scale=Math.min(5,3000/Math.max(w,h),Math.max(1,80/h));
  const canvas=document.createElement('canvas');
  canvas.width=Math.ceil(w*scale)+24;canvas.height=Math.ceil(h*scale)+24;
  const c=canvas.getContext('2d');c.fillStyle='white';c.fillRect(0,0,canvas.width,canvas.height);
  c.drawImage(img,x*img.naturalWidth/1000,y*img.naturalHeight/1000,w,h,12,12,w*scale,h*scale);
  const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
  const result=await(await post('./crop',{'Content-Type':'image/png'},blob)).json();
  if(!p.blocks.includes(b)||reads.get(b)!==token||JSON.stringify(b)!==input){notice('选区已变，已保留最新手工修改。');return}
  if(result.text?.trim()){original(b);b.source=result.text.trim();markEdit(p);changed();
   if(current()===p&&layer==='ocr'){
    const i=p.blocks.indexOf(b);
    $('block').options[i].text=b.id+' · '+b.source.slice(0,16);
    $('overlays').children[i].title=b.source;
    if(block()===b)$('source').value=b.source;
   }
   notice('已在本机识别 '+b.id+'，请核对原文。现有译文已保留，可直接编辑或对话修改。')}
  else notice('该区域未识别出文字，选框已保留。可以手填原文和译文。',true);
 }
 paper.onpointerup=e=>{
  if(drag?.id!==e.pointerId)return;
  if(drag.stroke){
   checkpoint();drag.stroke.points.push(point(e));current().strokes.push(drag.stroke);
   drag=null;liveInk=null;changed();paint();return;
  }
  const box=rectangle(e),action=drawing;
  cancel();
  if(box[2]<=box[0]||box[3]<=box[1]){notice('框太小，请重新拖动。',true);return}
  checkpoint();
  if(layer==='fill'&&(action==='drawFill'||action==='moveFill')){
   if(action==='moveFill')filling().box=box;
   else{appendFill(current(),{box,text:'',size:2,background:$('transparent').checked?'transparent':'#ffffff'});fi=current().fills.length-1}
   paint();changed();$('text').focus({preventScroll:true});notice('填写框已就位。直接输入文字或在左侧给模型提要求。');return;
  }
  if(action==='drawNew'){
   const b=add({box});k=current().blocks.indexOf(b);
  }else{original(block());block().box=box}
  paint();changed();notice('正在本机识别选区…');
  startRead(block());
 };
 $('reread').onclick=()=>{cancel();checkpoint();startRead(block())};
 let counter=0;
 function startRead(b){const page=current();monitor.event('第 '+page.number+' 页 · 本机识别选区');run(()=>reread(b,page),'crop'+(++counter),'选区识别 · 第 '+page.number+' 页')}
 return {findCheckpoint,conversation:chat, handoff:chat.handoff,refresh,cancel,reset,checkpoint,clearUndo,changed,changedReview,flush,restore,save,prepareCheckpoints,drawing:()=>!!drawing||!!drag};
})();
controls();
