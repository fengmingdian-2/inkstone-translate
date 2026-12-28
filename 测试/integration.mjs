import fs from 'node:fs';
import {join, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {setTimeout as pause} from 'node:timers/promises';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const root=dirname(import.meta.dirname),out=join(root,'样例');
const path=fs.mkdtempSync(join(import.meta.dirname,'tmp-check-'));
const profile=join(path,'edge');
const sample=join(out,'sample.pdf');
const code=spawnSync('python',['-B','-c','import sample,json;sample.create();print(json.dumps(sample.sheets))'],{cwd:import.meta.dirname,encoding:'utf8'});
assert.equal(code.status,0,code.stderr);
const sheets=JSON.parse(code.stdout);
let calls=0,terms=0,blocked,parallel=false;
const order=[];
const mock=createServer(async(req,res)=>{
 try{
  assert.equal(req.headers.authorization,'Bearer demo-private-only');
  const bytes=[];for await(const part of req)bytes.push(part);
  const data=JSON.parse(Buffer.concat(bytes)),chat=!!data.messages;
  const content=(data.input||data.messages)[1].content;
  const pkt=JSON.parse(content[0].text);let json;
 if(parallel){
   assert.equal(pkt.request,'全文统一用语');
   if(pkt.page>=2)assert(pkt.history.some(h=>h.question==='后台翻译中提问'));
   if(pkt.question){
    assert.equal(pkt.page,1);
    assert.equal(pkt.blocks.length,7);
    assert.equal(typeof blocked,'function');
    json={reply:'并行对话已处理',adds:[{box:[112,807,490,854],text:'对话草稿'}]};
   }else{
    order.push(pkt.page);
    if(order.length<=2){
     await new Promise(resolve=>{blocked=resolve});blocked=null;
    }
    json={adds:[{box:[40,50,900,120],text:'批次页'+pkt.page}]};
   }
 }else if(pkt.question==='全页自由书写'){
   assert.equal(pkt.blocks.length,0);
   assert.equal(pkt.fills.length,0);
   assert.equal(content[1].type,'image_url');
   json={reply:'已绘制',adds:[{box:[0,0,1000,1000],text:'无识别框的跨页宽文字',background:'transparent'},
     {box:[0,0,580,140],text:'允许重叠'}],strokes:[{points:[[0,0],[500,870],[1000,1000]],color:'#3344ee',width:4}]};
 }else if(pkt.question){
   assert.equal(pkt.page,1);
   assert.equal(pkt.blocks[0].source,'Urban shade');
   const reply=JSON.stringify({reply:'已核对完毕',updates:[{id:pkt.fills.at(-1).id,text:'单独修订区域'}],adds:[{text:'补充区域',box:[20,240,978,760],background:'transparent'}],strokes:[{points:[[34,43],[907,893]],color:'#347985',width:3}]});
   res.writeHead(200,{'Content-Type':'text/event-stream'});
   for(const part of [reply.slice(0,13),reply.slice(13)]){
    res.write('data: '+JSON.stringify({choices:[{delta:{content:part},finish_reason:null}]})+'\n\n');
    await pause(480);
   }
   const report={choices:[],usage:{prompt_tokens:800,completion_tokens:45,prompt_tokens_details:{cached_tokens:300}}};
   res.end('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: '+JSON.stringify(report)+'\n\ndata: [DONE]\n\n');return;
 }else if(!pkt.page){
   assert.equal(pkt.blocks.length,18);
   assert.equal(content.length,1);
   json={terms:[{source:'surface temperature',target:'路表温度'}]};terms++;
  }else{
   assert.equal(pkt.request,'统一术语');
   assert(pkt.glossary.includes('路表温度'));
   assert.equal(content.length,2);
   assert((chat?content[1].image_url.url:content[1].image_url).startsWith('data:image/png;'));
   assert.equal(pkt.blocks.length,6);
   if(pkt.page>1)assert(pkt.before.length&&pkt.previousWriting.length);
   if(pkt.page<3)assert(pkt.after.length>0);
   json={reply:'示例页已生成，请核对标题和图示。',adds:pkt.blocks.map((b,i)=>({box:b.box,text:sheets[pkt.page-1][i][1],size:i===0?4:2,sourceIds:[b.id]}))};calls++;
   if(calls===4)json.adds[0].box=[100,20,10,0];
  }
  const result=JSON.stringify(json);
  res.writeHead(200,{'Content-Type':'application/json'});
  const usage=chat?{prompt_tokens:2000,completion_tokens:30,...(calls===3?{}:{prompt_tokens_details:{cached_tokens:1000}})}
    :{input_tokens:1000,output_tokens:10,input_tokens_details:{cached_tokens:0,cache_write_tokens:100}};
  if(chat)assert.equal(data.stream_options.include_usage,true);
  res.end(JSON.stringify(chat?{usage,choices:[{message:{content:result},finish_reason:'stop'}]}:{usage,status:'completed',output_text:result}));
 }catch(e){console.error(e.message);res.writeHead(400);res.end('{}')}
});
let bridge,browser,socket,url;
async function wait(f,label){for(let i=0;i<300;i++){if(await f())return;await pause(100)}throw Error('Timeout '+label)}
try{
 await new Promise(r=>mock.listen(0,'127.0.0.1',r));
 bridge=spawn(process.argv[2],['--no-open'],{windowsHide:true,env:{...process.env,AT_FIXTURE:'1',TEMP:path,TMP:path},stdio:['ignore','pipe','inherit']});
 let info='';bridge.stdout.on('data',b=>info+=b.toString());
 await wait(()=>info.includes('\n')||bridge.exitCode!==null,'bridge');
 url=info.trim();assert(/^http:\/\/127.0.0.1:\d+\/[a-zA-Z0-9_-]+\/$/.test(url));
 browser=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',[
  '--headless=new','--user-data-dir='+profile,'--remote-debugging-port=0','--disable-extensions','--disable-sync',
  '--disable-background-networking','--disable-component-update','--no-first-run','--no-default-browser-check',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--proxy-server=http://127.0.0.1:1',
  '--proxy-bypass-list=127.0.0.1','--window-size=1260,940','about:blank'],{windowsHide:true,stdio:'ignore'});
 const marker=join(profile,'DevToolsActivePort');await wait(()=>fs.existsSync(marker),'Edge');
 const port=fs.readFileSync(marker,'utf8').split(/\r?\n/)[0];
 const p=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.url==='about:blank'&&x.type==='page');
 socket=new WebSocket(p.webSocketDebuggerUrl);await new Promise((a,b)=>{socket.onopen=a;socket.onerror=b});
 let seq=0;const pending=new Map();
 let errors=0;
 socket.onmessage=e=>{const x=JSON.parse(e.data);if(x.method==='Runtime.exceptionThrown'){errors++;console.error('Browser error',x.params.exceptionDetails.exception?.description)}
  const h=pending.get(x.id);if(h){pending.delete(x.id);if(x.error)h.no(Error(x.error.message));else h.ok(x.result)}};
 const cmd=(method,params={})=>new Promise((ok,no)=>{const id=++seq;pending.set(id,{ok,no});socket.send(JSON.stringify({id,method,params}))});
 const js=async expression=>{
  const r=await cmd('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||'script error');return r.result.value;
 };
 const open=async target=>{await cmd('Page.navigate',{url:target});await wait(()=>js('location.href==='+JSON.stringify(target)+'&&document.readyState==="complete"'),'open')};
 const select=async(selector,name)=>{
  const doc=await cmd('DOM.getDocument');const q=await cmd('DOM.querySelector',{nodeId:doc.root.nodeId,selector});
  await cmd('DOM.setFileInputFiles',{nodeId:q.nodeId,files:[name]});
 };
 const check=async()=>{
  await wait(()=>js('!busy'),'busy');
  const t=await js("$('status').textContent");console.log(t);
  assert.equal(await js("$('status').dataset.error"),'false',t);
 };
 await cmd('Runtime.enable');
 await cmd('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:path});
 await open(pathToFileURL(process.argv[3]||join(root,'发布文件','Inkstone-Translate.html')).href);
 const embedded=await js("readBridge().then(x=>hash(x))");
 assert.equal(embedded,createHash('sha256').update(fs.readFileSync(process.argv[2])).digest('hex'));
 await open(url);
 await js("window.confirm=()=>true;");
 await select('#file',sample);await check();
 assert.deepEqual(await js("[layer,$('drawNew').disabled,document.querySelectorAll('.recognize').length]"),['ocr',false,6]);
 const texts=await js('pages.map(p=>p.blocks.map(b=>b.source))');console.log(texts);
 assert.deepEqual(texts.map(x=>x.length),[6,6,6]);
 await js("window.scrollTo(0,0)");
 await pause(150);
 fs.writeFileSync(join(out,'开始翻译.png'),Buffer.from((await cmd('Page.captureScreenshot')).data,'base64'));
 await js("$('saveMD').click()");
 await wait(()=>fs.existsSync(join(path,'sample-工作稿.md')),'md');
 fs.copyFileSync(join(path,'sample-工作稿.md'),join(out,'01 解析工作稿.md'));
 await js("$('base').value='http://127.0.0.1:"+mock.address().port+"/v1';baseChanged();$('model').value='sample';$('key').value='demo-private-only';controls();$('glossary').click()");
 await check();assert.equal(terms,1);
 assert.equal(await js("document.querySelectorAll('#dialog textarea').length"),1);
 assert.equal(await js("!!$('note')"),false);
 await js("$('protocol').value='chat';$('protocol').onchange();$('at-chat-input').value='统一术语';$('at-chat-input').oninput();$('dialog').querySelector('button').click()");await check();
 assert.equal(await js("$('at-chat-input').value"),'');
 assert(await js("$('dialog').textContent.includes('统一术语')"));
 assert.equal(calls,3);
 assert.equal(await js('review.waiting()'),true);
 assert.equal(await js("$('at-chat-input').disabled"),false);
 assert.equal(await js("$('pageReply').textContent.includes('示例页已生成')"),true);
 await js("$('export').click()");
 await wait(()=>fs.existsSync(join(path,'sample-全文.html')),'review draft');
 fs.renameSync(join(path,'sample-全文.html'),join(path,'fixture-draft.html'));
 await pause(1100);
 assert.equal(calls,3);assert.equal(terms,1);
 assert.equal(await js('review.waiting()'),true);
 await js("window.confirm=()=>false;$('finishReview').click()");
 assert.equal(await js('review.waiting()'),true);
 await js("window.confirm=()=>true;$('finishReview').click()");
 assert.deepEqual(await js("[review.ended(),$('at-chat-input').disabled,$('export').disabled]"),[true,true,false]);
 await js("$('reopenReview').click();scrollTo(0,0);$('sidebar').scrollTop=0");
 assert.deepEqual(await js("[review.waiting(),$('at-chat-input').disabled]"),[true,false]);
 console.log('PASS: draft downloaded before approval, idle generated no calls, cancel, confirm, reopen');
 await wait(()=>js("$('reqCount').textContent==='4'"),'usage metrics');
 assert.deepEqual(await js("['sumIn','sumOut','sumRead','sumMiss','hitRate'].map(k=>$(k).textContent)"),['7,000','100','2,000','3,000','40.0%']);
 await js("$('monitorToggle').click()");
 await wait(()=>js("$('bridgeRows').children.length===4"),'real relay trace');
 assert.equal(await js("$('reqRows').children.length"),4);
 await js("$('exportTrace').click()");
 const diagnostic=join(path,'Inkstone-运行诊断.json');
 await wait(()=>fs.existsSync(diagnostic),'export diagnostics');
 const diag=fs.readFileSync(diagnostic,'utf8');
 assert(!/demo-private-only|127\.0\.0\.1|sample\.pdf|城市树荫|surface temperature|data:image/i.test(diag));
 assert.equal(JSON.parse(diag).summary.reported,3);
 assert.equal(JSON.parse(diag).bridge.length,4);
 await js("$('detach').click()");
 await wait(async()=> (await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).some(x=>x.title.includes('后台监控')),'monitor popup');
 await js("if(!$('monitorPanel').hidden)$('monitorToggle').click()");
 console.log('PASS: real relay and provider counters, unknown cache, private JSON, detached monitor');
 assert.deepEqual(await js("pages.map(p=>p.fills.map(b=>b.text))"),sheets.map(p=>p.map(a=>a[1])));
 await js("$('again').click()");await wait(()=>js('!busy'),'invalid');
 assert.equal(await js("$('status').dataset.error"),'true');
 assert.deepEqual(await js("pages.map(p=>p.fills.map(b=>b.text))"),sheets.map(p=>p.map(a=>a[1])));
 const draft=await js('ATMarkdown.exportMarkdown(pages)');
 assert(!draft.includes('demo-private-only'));
 const revised=join(out,'02 校订译稿.md');
 fs.writeFileSync(revised,draft.replace('结果解读','怎样解读结果'));
 await select('#md',revised);await check();
 assert.equal(await js('pages[2].fills[0].text'),'怎样解读结果');
 const wrong=join(path,'wrong.md');fs.writeFileSync(wrong,draft.replace('p1b1','p2b1'));
 await select('#md',wrong);await wait(()=>js('!busy'),'bad md');
 assert.equal(await js("$('status').dataset.error"),'true');
 assert.equal(await js('pages[2].fills[0].text'),'怎样解读结果');
 await js("go(0);notice('三页已回填。示例使用离线模拟服务。');$('key').value='';$('base').value='';$('model').value='';baseChanged();$('settings').open=false");
 await pause(500);await js('window.scrollTo(0,0)');await pause(120);
 fs.writeFileSync(join(out,'工作台.png'),Buffer.from((await cmd('Page.captureScreenshot')).data,'base64'));
 await js("$('export').click()");
 const html=join(path,'sample-全文.html');
 await wait(()=>fs.existsSync(html),'html');
 const source=fs.readFileSync(html,'utf8');assert(!source.includes('demo-private-only'));
 fs.copyFileSync(html,join(out,'03 全文.html'));
 const draw=async(id,box,during=false)=>{
  const rect=await js("(()=>{$('"+id+"').click();scrollBy(0,$('paper').getBoundingClientRect().top-398);const r=$('paper').getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()");
  for(const [type,x,y] of [['mousePressed',box[0],box[1]],['mouseMoved',box[2],box[3]],['mouseReleased',box[2],box[3]]]){
   await cmd('Input.dispatchMouseEvent',{type,x:rect[0]+rect[2]*x/1000,y:rect[1]+rect[3]*y/1000,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
  }
  if(!during)await check();
  else await wait(()=>js("!Array.from(tasks.keys()).some(x=>x.startsWith('crop'))"),'crop while translating');
 };
 await js("scrollTo(0,0);$('sidebar').scrollTop=0");
 await js("$('ocr').click()");
 await draw('drawNew',[70,76,546,144]);
 assert.equal(await js('block().manual'),true);
 assert.match(await js('block().source'),/shade/i);
 await js("$('resetBlock').click();select(0)");
 assert.equal(await js('current().blocks.length'),6);
 await draw('redraw',[72,80,522,140]);
 assert.equal(await js('!!block().original'),true);
 await js("$('undo').click();window.scrollTo(0,0)");
 assert.equal(await js('!!block().original'),false);
 await js("$('overlay').click()");
 await draw('drawFill',[42,140,965,405]);
 assert.equal(await js('current().fills.length'),7);
 assert.equal(await js('current().blocks.length'),6);
 await js("$('text').value='跨栏填写';$('text').oninput();$('dropFill').click()");
 await draw('pen',[70,92,922,255]);
 assert.equal(await js('current().strokes.length'),1);
 await js("$('pen').click();$('erase').click();");
 assert.equal(await js('current().strokes.length'),0);
 await js("$('base').value='http://127.0.0.1:"+mock.address().port+"/v1';baseChanged();$('key').value='demo-private-only';$('model').value='sample';controls();$('at-chat-input').focus();$('at-chat-input').value='核查对应位置';$('at-chat-input').oninput();$('dialog').querySelector('button').click()");
 await wait(()=>js("busy&&$('dialog').textContent.includes('已核')"),'reply stream');
 assert.equal(await js("current().blocks.length"),6);
 await check();
 assert.equal(await js("current().fills.length"),7);
 assert.equal(await js("current().fills[0].text"),'城市树荫');
 assert.equal(await js("current().fills[5].text"),'单独修订区域');
 await js("$('saveCache').click()");await check();
 const cached=fs.readdirSync(path).find(x=>x.startsWith('AT-check-'));assert(cached);
 const cd=join(path,cached);
 const record=fs.readFileSync(join(cd,fs.readdirSync(cd)[0],'工作稿.json'),'utf8');
 assert(record.includes('核查对应位置')&&!record.includes('demo-private-only'));
 await js("if(!$('autoCache').checked)$('autoCache').click();$('terms').value+='\\npage = 页';$('terms').oninput()");
 await wait(()=>js("!dirty&&$('cacheNote').textContent.includes('已保存')"),'automatic local save');
 assert(fs.readFileSync(join(cd,fs.readdirSync(cd)[0],'工作稿.json'),'utf8').includes('page = 页'));
 await js("$('openCache').click()");
 await wait(()=>js("$('cacheNote').textContent.includes('已打开')"),'open cache');
 await js("dirty=false;window.onbeforeunload=null");
 await open('about:blank');await open(url);
 assert.equal(await js("$('key').value"),'');
 await select('#file',sample);await check();
 assert.equal(await js('counts().translated'),0);
 assert.equal(await js("$('loadExisting').hidden"),false);
 await js("window.confirm=()=>true;$('loadExisting').click()");await check();
 assert.equal(await js('counts().translated'),19);
 assert.equal(await js('review.waiting()'),true);
 assert.equal(await js('current().strokes.length'),1);
 assert.equal(await js('current().blocks.length'),6);
 assert.equal(await js("$('dialog').textContent.includes('已核对完毕')"),true);
 assert.equal(await js("$('terms').value.includes('路表温度')"),true);
 assert.equal(await js("$('terms').value.includes('page = 页')"),true);
 await select('#md',revised);await check();
 assert.equal(await js('counts().translated'),18);
 assert.equal(await js("pages[2].fills[0].text"),'怎样解读结果');
 assert.equal(terms,1);assert.equal(calls,4);
 await js("pages[0].blocks=[];pages[0].fills=[];pages[0].strokes=[];paint();$('base').value='http://127.0.0.1:"+mock.address().port+"/v1';baseChanged();$('key').value='demo-private-only';$('model').value='sample';$('protocol').value='chat';controls();$('at-chat-input').value='全页自由书写';$('at-chat-input').oninput();$('dialog').querySelector('button').click()");
 await check();
 assert.deepEqual(await js("[current().blocks.length,current().fills.length,current().strokes.length]"),[0,2,1]);
 assert.deepEqual(await js('current().fills[0].box'),[0,0,1000,1000]);
 assert.equal(await js("ATMarkdown.importMarkdown(ATMarkdown.exportMarkdown(pages),pages)[0].fills[1].text"),'允许重叠');
 const canvasFile=join(path,'canvas.html');
 fs.writeFileSync(canvasFile,await js('ATPrint.html(pages,"画布回归")'));
 console.log('PASS: no OCR blocks, two overlapping fills and a cross-page-width stroke');
 const legacy=await js(`(()=>{
  const sample=[{number:1,documentId:"demo",blocks:[{id:"p1b1",source:"ABC",text:"",box:[5,10,50,100]}]}];
  const fence=String.fromCharCode(96).repeat(3);
  const raw=['# AT 全文翻译稿','<!-- AT-MARKDOWN 1 -->','编辑各块的“译文”文本区。原文、编号和坐标用于核对，请保留。','## 第 1 页','<!-- AT-PAGE {"documentId":"demo"} -->','### p1b1','<!-- AT-BOX [5,10,50,100] -->','**原文**',fence+'text','ABC',fence,'**译文**',fence+'text','旧稿',fence].join('\\n');
  const doc=migrate(ATMarkdown.importMarkdown(raw,sample));
  doc[0].fills[0].box[2]=950;
  return [doc[0].fills[0].text,doc[0].blocks[0].box[2]];
 })()`);
 assert.deepEqual(legacy,['旧稿',50]);
 console.log('PASS: new browser view restored 18 blocks without another model request');
 parallel=true;
 await js("dirty=false;window.onbeforeunload=null");
 await open('about:blank');await open(url);
 const setup="window.confirm=()=>true;$('base').value='http://127.0.0.1:"+mock.address().port+"/v1';baseChanged();$('model').value='test';$('key').value='demo-private-only';$('protocol').value='chat';controls()";
 await js(setup);
 await select('#file',sample);await check();
 await js("$('autoCache').click();$('at-chat-input').value='全文统一用语';$('at-chat-input').oninput();$('dialog').querySelector('button').click()");
 await wait(()=>!!blocked,'first translate');
 await js("$('monitorToggle').click()");
 await wait(()=>js("$('bridgeRows').textContent.includes('等待供应商')&&$('liveAction').textContent.includes('第 1 页')"),'waiting status');
 await js("$('monitorToggle').click()");
 assert.deepEqual(await js("[active('model'),$('drawNew').disabled,$('at-chat-input').disabled,$('all').disabled]"),[true,false,false,true]);
 await draw('drawNew',[70,76,546,144],true);
 assert.match(await js('block().source'),/shade/i);
 await js("$('at-chat-input').value='后台翻译中提问';$('at-chat-input').oninput();$('dialog').querySelector('button').click()");
 await wait(()=>js("!active('chat')&&$('dialog').textContent.includes('并行对话已处理')"),'parallel reply');
 assert.equal(await js('current().fills[0].text'),'对话草稿');
 await wait(()=>js("$('reqCount').textContent==='2'&&$('liveAction').textContent.includes('等待响应')"),'parallel meter');
 await js("$('next').click()");
 assert(await js("$('dialog').textContent.includes('并行对话已处理')"));
 await js("$('at-chat-input').value='第二页草稿';$('at-chat-input').oninput()");
 blocked();
 await wait(()=>order.length===2&&!!blocked,'second page');
 assert.deepEqual(await js("[n,current().fills.length,pages[0].fills[0].text,proposals.length,$('at-chat-input').value]"),[1,0,'对话草稿',1,'第二页草稿']);
 await js("$('reject').click();$('cancel').click()");
 await wait(()=>js('!busy'),'stop');
 blocked();await pause(900);
 assert.deepEqual(await js("[...donePages]"),[1]);
 assert.deepEqual(await js("[...uncertain]"),[2]);
 await js("window.onbeforeunload=null");await open('about:blank');await open(url);
 await js(setup+";$('historyToggle').click()");
 await wait(()=>js("!!$('recentList').querySelector('button')"),'recent');
 assert(await js("$('recentList').textContent.includes('1/3')"));
 await js("$('file').click=()=>{};$('recentList').querySelector('button').click()");
 await select('#file',sample);await check();
 assert.deepEqual(await js("[[...donePages],[...uncertain],pages[0].blocks.length,pages[0].fills[0].text]"),[[1],[2],7,'对话草稿']);
 assert.equal(await js("$('continue').textContent"),'继续翻译 · 剩 2 页');
 assert(Math.abs((await js("$('progress').value"))-1/3)<.001);
 assert.deepEqual(await js("[$('recent').open,$('continueBox').hidden,$('more').open,$('continue').disabled]"),[false,false,false,false]);
 assert.equal(await js("$('dialog').textContent.includes('全文统一用语')"),true);
 await js("window.scrollTo(0,0);$('sidebar').scrollTop=0");
 await pause(200);
 fs.writeFileSync(join(out,'继续翻译.png'),Buffer.from((await cmd('Page.captureScreenshot')).data,'base64'));
 await js("window.confirm=msg=>!msg.includes('重复计费');$('continue').click()");
 await pause(300);assert.deepEqual(order,[1,2]);
 await js("window.confirm=()=>true;$('continue').click()");await check();
 assert.deepEqual(order,[1,2,2,3]);
 assert.deepEqual(await js("[...donePages]"),[1,2,3]);
 assert.equal(await js("$('progress').value"),1);
 assert.equal(await js('review.waiting()'),true);
 await js("scrollTo(0,0);$('sidebar').scrollTop=0;$('recent').open=false;$('settings').open=false;$('key').value='';$('base').value='';$('model').value='';baseChanged();notice('演示数据 · 本机模拟服务，未调用付费模型。');$('overlay').click()");
 await pause(350);
 fs.writeFileSync(join(out,'工作台.png'),Buffer.from((await cmd('Page.captureScreenshot')).data,'base64'));
 await js("$('monitorToggle').click()");
 await pause(350);
 fs.writeFileSync(join(out,'后台监控.png'),Buffer.from((await cmd('Page.captureScreenshot')).data,'base64'));
 await js("$('monitorToggle').click()");
 assert.equal(await js('n'),1);
 await js("$('startHere').click()");
 assert.deepEqual(await js('unfinished().map(p=>p.number)'),[2,3]);
 assert.deepEqual(order,[1,2,2,3]);
 await js("window.scrollTo(0,0);$('sidebar').scrollTop=0; $('ocr').click();$('recent').open=false");
 await pause(300);
 fs.writeFileSync(join(out,'识别层.png'),Buffer.from((await cmd('Page.captureScreenshot')).data,'base64'));
 console.log('PASS: overlapping OCR, chat and translation, conflict held, reload, no unsolicited retry, resume pages 2 and 3.');
 await js('window.confirm=()=>true');
 await js("$('shutdown').click()");await wait(()=>bridge.exitCode===0,'shutdown');
 await open(pathToFileURL(canvasFile).href);
 await wait(()=>js("document.documentElement.dataset.atPrintReady==='true'"),'canvas');
 assert.equal(await js("document.querySelectorAll('.sheet:first-child .overlay').length"),2);
 assert.equal(await js("document.querySelectorAll('.sheet:first-child .ink polyline').length"),1);
 await open(pathToFileURL(html).href);
 await wait(()=>js("document.documentElement.dataset.atPrintReady==='true'"),'ready');
 assert.equal(await js("ATPrintReport.reviewCount"),0);
 assert.equal(errors,0);
 const pdf=await cmd('Page.printToPDF',{preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false});
 fs.writeFileSync(join(out,'04 全文.pdf'),Buffer.from(pdf.data,'base64'));
 console.log('PASS Real bridge: embedded binary, 3 native-rendered pages, glossary, 3 translated pages, cross-page context, invalid reply, MD round trip, wrong ID, HTML, print, shutdown.');
}finally{
 if(socket?.readyState===1){socket.send(JSON.stringify({id:9999,method:'Browser.close'}));await pause(500);socket.close()}
 if(browser&&browser.exitCode===null){for(let i=0;i<40&&browser.exitCode===null;i++)await pause(100);if(browser.exitCode===null)browser.kill()}
 if(bridge&&bridge.exitCode===null)bridge.kill();
 mock.closeAllConnections();mock.close();
 assert(dirname(path)===import.meta.dirname&&fs.realpathSync(path)===path);
 fs.rmSync(path,{recursive:true,maxRetries:10,retryDelay:150});
}
