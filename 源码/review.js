'use strict';
// The person reviewing the draft controls completion. No extra model call to wait or confirm.
const review=(()=>{
 let phase='none',notes=new Map();
 const waiting=()=>phase==='waiting';
 const ended=()=>phase==='confirmed';
 function refresh(){
  const display=phase!=='none'&&ready();
  $('reviewCard').hidden=!display;
  if(!display)return;
  const complete=ended();
  const extra=proposals.length+' 条回复待核对';
  $('reviewCard').dataset.ended=String(complete);
  $('reviewTitle').textContent=complete?'已确认交付':'等你复核';
  $('handoff').textContent=complete
    ?'已确认当前工作稿。仍可下载、打印或重新打开对话。'
    :'砚台译稿 · '+(donePages.size?donePages.size+' / '+expected+' 页已处理，':'')+counts().translated+' 个填写框。'+
     (proposals.length?extra+'。':'')+(uncertain.size?'有 '+uncertain.size+' 页的请求未确认。':'')+
     '可在左栏底部导出，或继续提修改。等待不调用模型。';
  $('finishReview').hidden=$('discuss').hidden=complete;
  $('reopenReview').hidden=!complete;
  $('finishReview').disabled=closed||busy;
  $('reopenReview').disabled=$('discuss').disabled=closed||active('restore');
  $('translatorNotes').hidden=!notes.size;
 }
 function note(page,text){
  if(typeof text!=='string'||!text.trim())return;
  notes.set(page,text.trim());
  $('pageReply').textContent=[...notes].map(([n,r])=>'第 '+n+' 页　'+r).join('\n\n');

 }
 function currentNote(page){return notes.get(page)||''}
 function reset(){
  phase='none';notes.clear();
  $('pageReply').textContent='';$('translatorNotes').open=false;
  refresh();
 }
 function wait(){
  phase='waiting';refresh();
  $('translatorNotes').open=false;
  monitor.event('本轮已交稿 · 等你复核，可继续对话');
 }
 function reopen(){
  phase='waiting';refresh();controls();
  monitor.event('对话已重新打开，等待修改意见');
 }
 function changed(){if(ended())reopen();else refresh()}
 function restore(value){
  reset();
  if(value==='confirmed'||value==='waiting')phase=value;
  else if(expected&&donePages.size===expected)phase='waiting';
  refresh();
 }
 function focusChat(){
  if(ended())reopen();
  const el=$('at-chat-input');el.scrollIntoView({block:'center'});el.focus({preventScroll:true});
 }
 $('discuss').onclick=focusChat;
 $('reopenReview').onclick=()=>{reopen();editor.changedReview();focusChat()};


 $('finishReview').onclick=()=>{
  if(!waiting()||busy||closed)return;
  const caution=(proposals.length?'\n仍有未处理的回复，确认时保留当前画布。':'')+
    (donePages.size<expected?'\n部分页面尚未处理。':'')+
    ($('at-chat-input').value.trim()?'\n输入框里的草稿尚未发送。':'');
  if(!confirm('确认当前稿并结束对话？本操作不会调用模型。'+caution+'\n需要留存文件时请使用下载或打印。'))return;
  phase='confirmed';editor.changedReview();controls();monitor.event('用户已确认交付，结束对话');
  notice('已确认交付。可下载、打印或重新打开对话。');
 };
 return {waiting,ended,refresh,note,currentNote,reset,wait,restore,changed,phase:()=>phase};
})();
