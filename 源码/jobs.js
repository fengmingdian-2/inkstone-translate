'use strict';
// Local parsing, model jobs and page conversations have independent lifetimes.
const tasks=new Map(),donePages=new Set(),uncertain=new Set(),unresolved=new Set(),proposals=[];
let busy=false,serial=0,restoreId='';
const active=name=>tasks.has(name);
const editingBlocked=()=>closed||active('restore')||!!restoreId&&active('parse');
const frozenDocument=()=>busy||closed;
const stamp=p=>JSON.stringify([p.blocks,p.fills,p.strokes]);
const pageChanges=new WeakMap();
const revision=p=>pageChanges.get(p)||0;
function markEdit(p){if(p)pageChanges.set(p,revision(p)+1)}
function snapshot(p){return {data:stamp(p),revision:revision(p)}}
function moved(p,before){
 return typeof before==='string'?stamp(p)!==before:!!before&&(revision(p)!==before.revision||stamp(p)!==before.data);
}
function activity(){
 const labels=Array.from(tasks.values(),r=>r.label).filter(Boolean);
 $('runState').textContent=labels.join('　·　');
 $('cancel').hidden=!active('model')&&!active('parse');
 $('cancel').textContent=active('parse')?'停止解析':'停止翻译';
 $('cancelChat').hidden=!active('chat');
}
async function run(fn,name='restore',label=''){
 if(closed||active(name)||active('restore')||(name==='restore'&&busy))return;
 const task={label,abort:new AbortController()};
 tasks.set(name,task);busy=true;controls();
 try{await fn(task.abort.signal,t=>{task.label=t;activity()})}
 catch(e){
  const type=name==='model'?'批量任务':name==='chat'?'对话':name==='parse'?'解析':name==='save'?'保存':name.startsWith('crop')?'局部识别':'本机操作';
  monitor.event(type+(e.name==='AbortError'?'已停止':'失败，请查看工作台提示'),true);
  notice(e.name==='AbortError'?'已停止'+(name==='chat'?'对话':name==='parse'?'解析':'翻译')+'。已完成内容保留，已发送的请求可能计费。':e.message||'操作失败。',true)
 }finally{tasks.delete(name);busy=tasks.size>0;controls()}
}
function progressState(){
 return {total:expected,page:n+1,autoSave:$('autoCache').checked,opening:editor.conversation.context().request,started:editor.conversation.started(),review:review.phase(),done:[...donePages],uncertain:[...uncertain],
   pending:[...new Set([...unresolved,...proposals.filter(x=>x.translation).map(x=>x.p.number)])]};
}
function resetProgress(state){
 donePages.clear();uncertain.clear();unresolved.clear();proposals.length=0;
 if(state?.total===expected){
  for(const [name,set] of [['done',donePages],['uncertain',uncertain],['pending',unresolved]])
   for(const number of state[name]||[])if(Number.isInteger(number)&&pages[number-1])set.add(number);
 }
 renderProposals();progressUI();
}
function unfinished(){
 return pages.filter(p=>(!donePages.has(p.number)||uncertain.has(p.number)||unresolved.has(p.number))&&!proposals.some(x=>x.translation&&x.p===p));
}
function progressUI(){
 const has=donePages.size||uncertain.size||unresolved.size||proposals.some(q=>q.translation);
 const remain=unfinished().length;
 if(ready()&&!active('parse')&&(has||review.waiting()||review.ended())){
  $('progress').value=donePages.size/expected;
  $('progress').setAttribute('aria-label','翻译进度');
  $('progress').title='翻译进度 '+donePages.size+' / '+expected+' 页';
 }
 const resumable=!!has&&remain>0&&ready()&&!active('model')&&!review.ended();
 $('continueBox').hidden=!resumable;
 $('restart').hidden=!has;
 $('all').hidden=!!has||!!editor?.conversation.initial();
 $('restart').disabled=$('all').disabled;
 $('continue').disabled=!resumable||editingBlocked();
 $('continue').textContent='继续翻译 · 剩 '+remain+' 页';
 $('markDone').disabled=!ready()||active('model')||editingBlocked()||proposals.some(q=>q.p===current()&&q.translation);
 $('startHere').disabled=!ready()||active('model')||editingBlocked()||proposals.some(q=>q.translation);
 $('markDone').textContent=donePages.has(n+1)&&!uncertain.has(n+1)&&!unresolved.has(n+1)?'将本页列回待译':'标记本页已完成';
 review.refresh();
 $('resumeInfo').textContent=resumable?'已完成 '+donePages.size+' / '+expected+' 页':'';
}
function renderProposals(){
 const activeId=$('choice').value;
 $('pending').hidden=!proposals.length;
 $('choice').replaceChildren(...proposals.map(r=>new Option('第 '+r.p.number+' 页 · '+(r.translation?'翻译':'对话')+' #'+r.id,r.id)));
 if(proposals.some(r=>String(r.id)===activeId))$('choice').value=activeId;
 describeProposal();
}
function picked(){return proposals.find(r=>String(r.id)===$('choice').value)}
function describeProposal(){
 const q=picked();
 if(!q){$('diff').textContent='';return}
 const [u,a,s,r,c]=q.ops;
 $('diff').textContent=['请求后页面有新操作，这份回复未自动写入。',...u.map(x=>'修改 '+x.id+'　'+(x.text??'位置或样式')),
 ...a.map(x=>'新增 '+x.box.join(',')+'　'+x.text),'新增笔画 '+s.length+'　删除 '+r.join('、')+(c?'　清除原笔画':'')].join('\n');
}
$('choice').onchange=describeProposal;
$('inspect').onclick=()=>{if(picked())go(picked().p.number-1)};
function resolveProposal(apply){
 const q=picked();if(!q||editingBlocked()||editor.drawing())return;
 if(apply&&!confirm('将回复应用到第 '+q.p.number+' 页，涉及同一对象时会覆盖该对象的修改。继续？'))return;
 try{
  if(apply)applyDrawing(...q.ops,q.p,null,'accept');
  if(q.translation){donePages.add(q.p.number);unresolved.delete(q.p.number)}
  proposals.splice(proposals.indexOf(q),1);renderProposals();progressUI();editor.changed();
  if(!apply)notice('已保留第 '+q.p.number+' 页现稿。');
  if(q.translation&&donePages.size===expected&&!proposals.length&&!active('model')&&!review.ended())review.wait();
 }catch(e){notice(e.message,true)}
}
$('accept').onclick=()=>resolveProposal(true);
$('reject').onclick=()=>resolveProposal(false);
function hold(p,ops,translation){
 proposals.push({id:++serial,p,ops,translation});
 monitor.event('第 '+p.number+' 页 · 回复等待核对，现稿未覆盖');
 renderProposals();progressUI();
 notice('第 '+p.number+' 页在请求期间有新操作，回复在顶部等待核对。');
}
$('cancel').onclick=()=>{(tasks.get('model')||tasks.get('parse'))?.abort.abort()};
$('cancelChat').onclick=()=>tasks.get('chat')?.abort.abort();
$('markDone').onclick=()=>{
 const num=n+1;
 if(donePages.has(num)&&!uncertain.has(num)&&!unresolved.has(num))donePages.delete(num);
 else{donePages.add(num);uncertain.delete(num);unresolved.delete(num)}
 progressUI();editor.changed();
};
$('startHere').onclick=()=>{
 if(!confirm('把第 '+(n+1)+' 页起至文末列为待译，前面各页标为已完成。保留现稿，不会立即发请求。确定吗？'))return;
 donePages.clear();
 for(let i=1;i<=n;i++){donePages.add(i);uncertain.delete(i);unresolved.delete(i)}
 progressUI();editor.changed();
 notice('已设起点为第 '+(n+1)+' 页。请核对地址、密钥后点击'+(n?'“继续翻译”。':'“开始翻译”。'));
};
