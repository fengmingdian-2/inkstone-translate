'use strict';
const $=id=>document.getElementById(id);
let file=null,pages=[],expected=0,n=0,k=0,closed=false,documentId='',cacheId='',dirty=false,editor=null;
const current=()=>pages[n],block=()=>current()?.blocks[k],ready=()=>expected>0&&pages.length===expected;
function notice(s,fail=false){$('status').textContent=s;$('status').dataset.error=String(fail)}
function controls(){
 const p=current(),dest=endpoint(),off=editingBlocked();
 for(const id of ['file','pickLabel','shutdown','loadMD'])$(id).disabled=frozenDocument();
 $('loadMD').disabled||=!ready();
 for(const id of ['terms','vision'])$(id).disabled=off;
 for(const id of ['model','key','base','protocol','askUsage'])$(id).disabled=off||active('model')||active('chat');
 $('usageOption').hidden=$('usageHelp').hidden=$('protocol').value!=='chat';
 for(const id of ['saveMD','export','print'])$(id).disabled=off||!ready();
 for(const id of ['all','again','glossary'])$(id).disabled=off||active('model')||!ready()||!dest||!$('key').value.trim()||!$('model').value.trim();
 $('dest').textContent=dest?'将发送至 '+dest:$('base').value.trim()?'请填写 HTTPS 或本机 HTTP 地址。':'';
 $('block').disabled=off||!block();
 $('saveGloss').disabled=off||!$('terms').value.trim();
 $('resume').hidden=busy||!file||ready();
 $('nav').disabled=off||!p;
 $('prev').disabled=off||n<=0;
 $('next').disabled=off||n+1>=pages.length;
 activity();counts();progressUI();
 editor?.refresh(off);
}
function counts(){
 let translated=0,total=0,empty=0;
 for(const p of pages){total+=p.blocks.length;translated+=p.fills.length;if(!p.blocks.length)empty++}
 $('stats').textContent=file?'解析 '+pages.length+' / '+(expected||'…')+' 页　识别 '+total+'　填写 '+translated+(empty?'　无识别块 '+empty+' 页':''):'';
 return {total,translated,empty};
}
function makePage(data,number){
 const {image,width,height,lines}=data;
 if(!/^data:image\/png;base64,/.test(image)||!(width>0&&height>0)||!Array.isArray(lines))throw Error('页面数据不完整。');
 // OCR boxes can omit the antialiased edge or an ascender. Do not grow
 // into a neighbouring text line when allowing a small white margin.
 const blocks=[];
 function padding(box,side){
  const y=side===1||side===3,lo=y?0:1;
  let pad=Math.max(2,Math.min(10,(box[3]-box[1])*(y ? .18 : .1)));
  for(const l of lines){
   const other=l.box;
   if(other===box||box[lo]>=other[lo+2]||other[lo]>=box[lo+2])continue;
   const gap=side<2?box[side]-other[side+2]:other[side-2]-box[side];
   if(gap>=0)pad=Math.min(pad,Math.max(0,gap/2-1));
  }
  return pad;
 }
 for(const l of lines){
  if(!l.text?.trim())continue;
  const box=l.box.map((v,i)=>{
    const pad=padding(l.box,i);
    const c=(v+(i<2?-pad:pad))*1000/(i%2?height:width);
    return Math.min(1000,Math.max(0,i<2?Math.floor(c):Math.ceil(c)));
  });
  if(!(box[0]<box[2]&&box[1]<box[3]))continue;
  blocks.push({id:'p'+number+'b'+(blocks.length+1),source:l.text.trim(),text:'',box,size:Math.min(5,(l.box[3]-l.box[1])*100/width)});
 }
 return {number,documentId,width,height,blocks,image,fills:[],strokes:[]};
}
async function parse(signal,report){
 if(!documentId){
  if(file.size>128*1024*1024)throw Error('文件超过 128 MiB，请分卷处理。');
  documentId=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
 }
 if(restoreId&&restoreId!==documentId){restoreId='';file=null;throw Error('这份 PDF 与所选断点不匹配，请在历史任务中重新选择。')}
 do{
  signal.throwIfAborted();
  const i=pages.length+1;
  $('progress').title='本机解析进度';
  $('progress').setAttribute('aria-label','解析进度');
  report('正在本机解析第 '+i+' 页…');
  const res=await post('./page?n='+i,{'Content-Type':'application/pdf','X-AT-Document':documentId},i===1?file:undefined,signal);
  const data=await res.json();
  if(!Number.isSafeInteger(data.pages)||data.pages<i||expected&&data.pages!==expected)throw Error('页数发生变化，请重新选择文档。');
  expected=data.pages;pages.push(makePage(data,i));$('progress').value=i/expected;
  monitor.event('第 '+i+' / '+expected+' 页 · 本机识别 '+pages[i-1].blocks.length+' 个文字框');
  if(i===1){paint();notice('已显示识别框。后续页解析期间可在已加载页上补画。')}
  else{$('nav').add(new Option('第 '+i+' 页',i-1));controls()}
 }while(!ready());
 controls();
 if(restoreId){try{await editor.restore()}finally{restoreId=''}return}
 await editor.findCheckpoint();
 const summary=counts();
 notice(summary.total===0?'未识别出文字，仍可在填写层自由书写或用页图翻译。':
  summary.empty?'解析完成。部分页面没有识别到文字，仍可自由填写。':'全文解析完成。请核对 OCR 后再翻译，也可以导出 Markdown 工作稿。',!summary.total);
}
$('pickLabel').onclick=()=>{restoreId='';$('file').click()};
$('file').onchange=()=>{
 const chosen=$('file').files[0];$('file').value='';if(!chosen)return;
 if((dirty||proposals.length||review.waiting())&&!confirm('切换文件会离开当前对话，并清空未保存的工作稿、词表和对话。已保存需要的内容吗？'))return;
 const keepDraft=!file;
 file=chosen;documentId='';cacheId=crypto.randomUUID();layer="ocr";expected=n=k=fi=0;pages=[];dirty=false;review.reset();editor?.reset(keepDraft);resetProgress();monitor.reset();
 $('terms').value='';$('title').textContent=file.name;$('pickLabel').textContent='更换 PDF';$('progress').value=0;paint();run(parse,"parse","准备文档");
};
$('resume').onclick=()=>run(parse,"parse","准备文档");

$('terms').oninput=()=>{dirty=true;editor?.changed();controls()};
$('shutdown').onclick=async()=>{
 if((dirty||proposals.length||review.waiting())&&!confirm((review.waiting()?'还在等你复核，关闭服务不会记为确认交付。':'')+'关闭后未处理的回复和未保存的修改会丢失。确定退出？'))return;
 try{await editor?.flush();await post('./shutdown');closed=true;$('key').value='';dirty=false;controls();notice('本机服务已关闭，可关闭标签页。')}catch(e){notice(e.message,true)}
};
window.onbeforeunload=e=>{if(!closed&&(dirty||busy||proposals.length||review.waiting())){e.preventDefault();e.returnValue=''}};
window.onpagehide=()=>{$('key').value=''};
function saveAs(name,content,type){
 const url=URL.createObjectURL(new Blob([content],{type:type+';charset=utf-8'}));
 const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
const stem=()=>file?.name.replace(/\.pdf$/i,'')||'AT';
$('saveGloss').onclick=()=>saveAs(stem()+'-术语表.txt',$('terms').value,'text/plain');
$('saveMD').onclick=()=>{saveAs(stem()+'-工作稿.md',ATMarkdown.exportMarkdown(pages),'text/markdown');notice('已请求保存全文工作稿。术语表可单独保存。')};
$('loadMD').onclick=()=>$('md').click();
$('md').onchange=()=>{
 const f=$('md').files[0];$('md').value='';if(!f)return;
 run(async()=>{
  const incoming=ATMarkdown.importMarkdown(await f.text(),pages);
  if((counts().translated||proposals.length||dirty)&&!confirm('回填将替换当前译文，包括空白项。确认已保存现稿？'))return;
  resetProgress();pages=migrate(incoming);layer="fill";fi=k=0;dirty=true;editor?.clearUndo();editor?.changed();paint();review.reset();review.wait();editor.handoff("工作稿已载入，可以继续提问或修改。");notice('已按编号回填 '+counts().translated+' 块。');
  monitor.event('已载入工作稿 · '+counts().translated+' 个填写框，等你复核');
 });
};
function output(preview){
 try{
  const html=ATPrint.html(pages,stem()+' · 全文译稿');
  monitor.event('已生成 '+pages.length+' 页'+(preview?'打印预览':'全文 HTML'));
  if(preview){
   const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
   window.open(url,'_blank','noopener,noreferrer');
   setTimeout(()=>URL.revokeObjectURL(url),120000);
   notice('在预览标签页点击“打印或另存 PDF”。未打开时请保存 HTML 后双击。');
  }else{saveAs(stem()+'-全文.html',html,'text/html');notice('已请求保存全文 HTML。在 Edge 中打开后可一次打印所有页。')}
 }catch(e){notice(e.message,true)}
}
$('export').onclick=()=>output(false);$('print').onclick=()=>output(true);
$('base').oninput=$('base').onchange=baseChanged;
$('protocol').onchange=()=>{
 if(endPath.test($('base').value.trim())){
  $('base').value=$('base').value.trim().replace(endPath,routes[$('protocol').value]);
  keyBase=$('base').value;
 }
 controls();
};
$('key').oninput=$('model').oninput=controls;
