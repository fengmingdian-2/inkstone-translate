'use strict';
// This is an observer. It never sends model requests, document data or browser logs.
const monitor=(()=>{
 const fmt=x=>Number.isFinite(x)?x.toLocaleString('zh-CN'):'—';
 const pct=x=>Number.isFinite(x)?x.toFixed(1)+'%':'—';
 const duration=ms=>ms<1000?ms+' ms':(ms/1000).toFixed(1)+' s';
 const time=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false});
 const stages={starting:'正在连接',uploading:'发送中',waiting:'等待供应商',streaming:'接收中',completed:'传输完成',failed:'传输失败'};
 const write=(id,str)=>{const el=$(id);if(el.textContent!==String(str))el.textContent=str};
 let rows=[],events=[],bridge=[],last=null,number=0,external=null,checking=false,nextPoll=0,timer=0;
 const live=new Set();
 const opened=()=>!$('monitorPanel').hidden||(external&&!external.closed);
 function event(label,error=false,background=false){
  events.unshift({at:new Date().toISOString(),label,error,background});
  if(events.length>100)events.pop();
  draw();
 }
 function totals(){return ATUsage.summary(rows.map(r=>r.usage))}
 function table(id,data,count){
  const frag=document.createDocumentFragment();
  if(!data.length){
   const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=count;td.textContent='暂无请求';tr.append(td);frag.append(tr);
  }
  for(const {values,bad} of data){
   const tr=document.createElement('tr');if(bad)tr.className='bad';
   for(const value of values){const td=document.createElement('td');td.textContent=value;tr.append(td)}
   frag.append(tr);
  }
  $(id).replaceChildren(frag);
 }
 function draw(){
  if(timer)return;
  timer=setTimeout(()=>{timer=0;refresh()},50);
 }
 function refresh(){
  const now=performance.now(),sum=totals();
  for(const [id,v] of Object.entries({reqCount:number,sumIn:sum.input,sumOut:sum.output,sumRead:sum.cached,sumMiss:sum.miss}))write(id,fmt(v));
  write('hitRate',pct(sum.rate));
  write('reported',number?'Token · 缓存已报 '+sum.reported+'/'+number+' 轮':'Token');
  const waiting=[...live].map(r=>r.label+' · '+r.stage+' '+duration(Math.round(now-r.start)));
  const latest=events.find(e=>!e.background)??events[0];
  write('liveAction',waiting.join('　｜　')||latest?.label||'等待打开文档');
  $('liveAction').dataset.alert=String(!live.size&&!!latest?.error);
  $('signal').dataset.active=String(!!live.size||busy);
  write('lastRound',last?'上轮 #'+last.id+' · '+(last.usage.cached==null?'缓存未报告':'读取 '+fmt(last.usage.cached)+' / '+fmt(last.usage.input))+' · '+duration(last.ms):'');
  const short=document.createDocumentFragment();
  for(const item of events.filter(e=>!e.background).slice(0,5)){
    const li=document.createElement('li'),t=document.createElement('time');
    t.textContent=time(item.at);li.append(t,item.label);if(item.error)li.style.color='#ac3721';short.append(li);
  }
  $('quickEvents').replaceChildren(short);
  if(closed)write('bridgeInfo','服务已关闭 · 保留最后一次读取结果');
  if(!opened())return;
  write('reqInfo','展示最近 100 条 · 缓存写入 '+fmt(sum.written)+' token');
  table('reqRows',rows.slice(-100).reverse().map(r=>({
   bad:r.error,values:[r.id,time(r.at),r.label,r.protocol,r.image?'有':'无',r.stage,
    duration(r.ms??Math.round(now-r.start)),fmt(r.usage.input),fmt(r.usage.output),fmt(r.usage.cached),fmt(r.usage.written),pct(ATUsage.summary([r.usage]).rate)]
  })),12);
  table('bridgeRows',bridge.map(r=>({bad:r.stage==='failed',values:[r.id,time(r.started),r.channel==='chat'?'对话':'翻译 / 术语',
   stages[r.stage]||'未知',fmt(r.http),fmt(r.sent)+' B',fmt(r.received)+' B',duration(r.ms)]})),8);
  const log=document.createDocumentFragment();
  for(const item of events){
   const li=document.createElement('li'),t=document.createElement('time');t.textContent=time(item.at);
   li.append(t,item.label);if(item.error)li.style.color='#9f3a23';log.append(li);
  }
  $('eventRows').replaceChildren(log);
  if(external&&!external.closed){
   try{
    const doc=external.document;
    for(const id of ['summaryMirror','actionMirror','panelMirror']){
     const content=id==='summaryMirror'?document.querySelector('.meter'):id==='actionMirror'?$('liveAction'):$('watchBody');
     const slot=doc.getElementById(id);
     if(!slot)continue;
     const offsets=Array.from(slot.querySelectorAll('.scroll'),el=>[el.scrollTop,el.scrollLeft]);
     const copy=content.cloneNode(true);
     copy.querySelectorAll('button').forEach(b=>b.remove());
     slot.replaceChildren(copy);
     slot.querySelectorAll('.scroll').forEach((el,i)=>{if(offsets[i])[el.scrollTop,el.scrollLeft]=offsets[i]});
    }
   }catch{external=null}
  }
 }
 async function poll(force=false){
  if(checking||closed||!opened()||(!force&&Date.now()<nextPoll))return;
  checking=true;
  try{
   const res=await fetch('./monitor',{method:'POST',headers:{'X-AT':'1'},cache:'no-store',mode:'same-origin',redirect:'error',signal:AbortSignal.timeout(4000)});
   if(!res.ok)throw Error();
   const payload=await res.json();
   bridge=payload.rows.slice(0,100).map(({id,channel,stage,http,sent,received,ms,started})=>({id,channel,stage,http,sent,received,ms,started}));
   write('bridgeInfo','已连接 · 更新于 '+time(Date.now()));
  }catch{write('bridgeInfo','暂时无法连接 · 保留上次记录')}
  finally{nextPoll=Date.now()+900;checking=false;draw()}
 }
 function start(protocol,channel,page,image){
  const count=ATUsage.create();
  const label=channel==='terms'?'提取术语':(channel==='chat'?'对话':'翻译')+' · 第 '+page+' 页';
  const row={id:++number,at:new Date().toISOString(),start:performance.now(),ms:null,
   label,protocol:protocol==='chat'?'Chat':'Responses',image:!!image,http:null,stage:'等待响应',error:false,usage:count.read()};
  rows.push(row);live.add(row);
  event('#'+row.id+' '+label+' · 已提交'+(image?'，附页图':'，纯文字'));poll(true);
  return {
   response(status){row.http=status;row.stage='正在接收';draw()},
   feed(data){
    count.feed(data);
    const fresh=count.read();
    if(Object.keys(fresh).some(k=>row.usage[k]!==fresh[k])){row.usage=fresh;draw()}
   },
   parsing(){row.stage='解析回复';draw()},
   finish(err){
    if(!live.delete(row))return;
    row.ms=Math.round(performance.now()-row.start);
    if(Number.isInteger(err?.http))row.http=err.http;
    row.error=!!err;
    row.stage=!err?'已收到回复':err.name==='AbortError'?'已停止':row.http===200?'回复解析失败':row.http?'HTTP '+row.http:'通信失败';
    last=row;
    event('#'+row.id+' '+label+' · '+row.stage+' · '+duration(row.ms),row.error);
    poll(true);
   }
  };
 }
 function reset(){
  if(live.size)return;
  rows=[];events=[];last=null;number=0;
  event('正在打开文档');
 }
 function exportLog(){
  const log={created:new Date().toISOString(),summary:totals(),requests:rows.map(({start,...r})=>({...r,ms:r.ms??Math.round(performance.now()-start)})),events,bridge};
  saveAs('Inkstone-运行诊断.json',JSON.stringify(log,null,2),'application/json');
 }
 $('monitorToggle').onclick=()=>{
  const open=$('monitorPanel').hidden;
  $('monitorPanel').hidden=!open;$('activity').classList.toggle('expanded',open);
  $('monitorToggle').setAttribute('aria-expanded',String(open));write('monitorToggle',open?'收起监控':'后台监控');
  if(open){refresh();poll(true);$('monitorPanel').scrollIntoView({block:'start'})}
 };
 $('closeMonitor').onclick=()=>$('monitorToggle').click();
 $('detach').onclick=()=>{
  if(external&&!external.closed){external.focus();return}
  external=window.open('about:blank','_blank','popup,width=1080,height=750');
  if(!external){notice('独立窗口未打开，可直接在此查看后台监控。');return}
  const doc=external.document;
  external.opener=null;
  doc.title='Inkstone · 后台监控';
  doc.head.append(document.querySelector('style').cloneNode(true));
  const card=doc.createElement('section');card.className='panel watch';
  const h=doc.createElement('h2');h.textContent='Inkstone · 后台监控';card.append(h);
  for(const id of ['summaryMirror','actionMirror','panelMirror']){
   const el=doc.createElement('div');el.id=id;el.className='spaced';card.append(el);
  }
  doc.body.replaceChildren(card);
  $('monitorToggle').click();refresh();poll(true);
 };
 $('exportTrace').onclick=exportLog;
 window.addEventListener('pagehide',()=>{if(external&&!external.closed)external.close()});
 setInterval(()=>{if(live.size||opened()||busy||$('signal').dataset.active==='true')refresh();if(opened())poll()},1000);
 return {start,event,reset};
})();
