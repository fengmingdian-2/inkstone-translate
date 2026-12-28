// Selection and rendering are separate from recognition. Only geometry belongs to the sheet.
let layer='ocr',fi=0;
const filling=()=>current()?.fills?.[fi];
function nextId(p){
 const used=new Set(p.fills.map(b=>b.id));
 let i=1;while(used.has('p'+p.number+'f'+i))i++;
 return 'p'+p.number+'f'+i;
}
function appendFill(p,row){
 const b={id:nextId(p),box:structuredClone(row.box),text:row.text??''};
 for(const field of ['size','align','background','color','sourceIds'])if(row[field]!=null)b[field]=structuredClone(row[field]);
 p.fills.push(b);return b;
}
function migrate(data){
 for(const p of data){
  p.fills??=[];p.strokes??=[];
  for(const b of p.blocks)if(b.text){
   appendFill(p,{text:b.text,box:b.box,size:b.size,sourceIds:[b.id]});b.text='';
  }
 }
 return data;
}
function position(b){
 const [x,y,r,d]=b.box;
 return 'left:'+x/10+'%;top:'+y/10+'%;width:'+(r-x)/10+'%;height:'+(d-y)/10+'%';
}
function strokeNode(s){
 const el=document.createElementNS('http://www.w3.org/2000/svg','polyline');
 el.setAttribute('points',s.points.map(p=>p.join(',')).join(' '));
 el.setAttribute('stroke',s.color||'#bd3526');el.setAttribute('stroke-width',s.width||2);
 el.setAttribute('stroke-linecap','round');el.setAttribute('stroke-linejoin','round');el.setAttribute('fill','none');
 $('ink').append(el);return el;
}
function fit(){
 const p=current();if(!p)return;
 let small=0;
 if(layer==='fill')for(const [i,node] of [...$('overlays').children].entries()){
  const f=p.fills[i],words=node.firstElementChild;
  if(!f||!words||!node.clientWidth||!node.clientHeight)continue;
  words.style.transformOrigin='top left';words.style.transform='';words.style.width='100%';
  let size=Math.min(12,f.size||2);
  words.style.fontSize=size+'cqw';
  const over=()=>words.scrollWidth>node.clientWidth||words.scrollHeight>node.clientHeight;
  while(over()&&size>.65){
   size=Math.max(.65,size-.1);words.style.fontSize=size.toFixed(3)+'cqw';
  }
  const tiny=over();node.classList.toggle('warn',tiny);
  if(tiny){
   const factor=Math.min(node.clientWidth/words.scrollWidth,node.clientHeight/words.scrollHeight);
   words.style.transform='scale('+factor+')';small++;
  }
 }
 $('quality').textContent='本页　识别 '+p.blocks.length+'　填写 '+p.fills.length+'　笔画 '+p.strokes.length+(small?'　有 '+small+' 个小字框，建议放大查看。':'');
}
function select(i){
 k=i;const b=block();$('block').value=b?.id||'';$('source').value=b?.source||'';
 if(layer==='ocr')[...$('overlays').children].forEach((el,j)=>el.classList.toggle('sel',j===k));
 editor?.refresh(editingBlocked());
}
function pickFill(i){
 fi=i;const b=filling();
 $('fillPick').value=b?.id||'';$('text').value=b?.text||'';
 $('transparent').checked=b?.background==='transparent';
 if(layer==='fill')[...$('overlays').children].forEach((el,j)=>el.classList.toggle('sel',j===fi));
 editor?.refresh(editingBlocked());
}
function paint(){
 const p=current();$('edit').hidden=$('paper').hidden=!p;$('blank').hidden=!!p;
 $('nav').replaceChildren(...pages.map((p,i)=>new Option('第 '+p.number+' 页',i)));
 if(!p){$('image').removeAttribute('src');$('overlays').replaceChildren();$('ink').replaceChildren();return}
 $('nav').value=n;$('block').replaceChildren(...p.blocks.map(b=>new Option(b.id+' · '+b.source.slice(0,16),b.id)));
 $('fillPick').replaceChildren(...p.fills.map(f=>new Option(f.id+' · '+(f.text.slice(0,16)||'空白'),f.id)));
 $('title').textContent=file.name;
 $('image').style.aspectRatio=p.width+'/'+p.height;
 if($('image').src!==p.image)$('image').src=p.image;
 const ocr=layer==='ocr',fill=layer==='fill';
 $('inkTools').hidden=!fill;$('ocrTools').hidden=!ocr;
 $('paper').classList.toggle('ocr',ocr);
 $('overlays').replaceChildren(...(ocr?p.blocks:p.fills).map((b,i)=>{
  const el=document.createElement('div');el.className='box';el.style.cssText=position(b);el.title=b.id+' · '+(ocr?b.source:b.text);
  if(ocr){el.classList.add('recognize');el.classList.toggle('extra',!!b.manual)}
  else{
   const words=document.createElement('div');words.textContent=b.text;
   words.style.textAlign=b.align||'left';words.style.color=b.color||'#151b19';
   el.style.background=b.background||'#fff';el.append(words);
  }
  el.onclick=()=>{if(!editingBlocked()&&!$('paper').classList.contains('draw')){if(ocr)select(i);else pickFill(i);$(ocr?'source':'text').focus({preventScroll:true})}};
  return el;
 }));
 $('ink').replaceChildren();if(fill)p.strokes.forEach(strokeNode);
 $('overlays').hidden=layer==='original';$('ink').style.display=fill?'block':'none';
 for(const id of ['original','ocr','overlay'])$(id).classList.toggle('on',(id==='overlay'?'fill':id)===layer);
 select(p.blocks[k]?k:0);pickFill(p.fills[fi]?fi:0);fit();controls();
}
function go(i){if(!editingBlocked()&&pages[i]){editor.cancel();n=i;k=fi=0;paint()}}
$('prev').onclick=()=>go(n-1);$('next').onclick=()=>go(n+1);$('nav').onchange=()=>go(+$('nav').value);
$('block').onchange=()=>{editor.cancel();layer='ocr';k=$('block').selectedIndex;paint()};
$('fillPick').onchange=()=>{editor.cancel();layer='fill';fi=$('fillPick').selectedIndex;paint()};
for(const [id,mode] of [['original','original'],['ocr','ocr'],['overlay','fill']]){
 $(id).onclick=()=>{editor.cancel();layer=mode;paint()};
}
$('image').onload=fit;new ResizeObserver(fit).observe($('paper'));
$('text').oninput=()=>{
 const b=filling();if(!b)return;
 editor.checkpoint('fill');b.text=$('text').value;editor.changed();
 const el=$('overlays').children[fi];el.firstElementChild.textContent=b.text;
 $('fillPick').options[fi].text=b.id+' · '+(b.text.slice(0,16)||'空白');fit();counts();
};
$('transparent').onchange=()=>{
 if(!filling())return;
 editor.checkpoint();filling().background=$('transparent').checked?'transparent':'#ffffff';editor.changed();paint();
};
function applyDrawing(updates=[],adds=[],strokes=[],remove=[],clearStrokes=false,p=current(),before=null,kind='chat'){
 if(!p||pages[p.number-1]!==p)return false;
 const visible=p===current();
 const typing=visible&&['source','text'].includes(document.activeElement?.id)&&document.activeElement?.matches(':focus-visible');
 const defer=kind!=='accept'&&(moved(p,before)||(visible&&(editor.drawing()||typing)));
 if(defer){
  // The old reply may refer to an object deleted while awaiting the model.
  // Keep it for review instead of rejecting or writing into the current page.
  if(!updates.every(x=>typeof x?.id==='string')||!adds.every(a=>Array.isArray(a?.box)))throw Error('画布操作格式有误。');
  hold(p,[updates,adds,strokes,remove,clearStrokes],kind==='translation');
  return false;
 }
 const copy={...p,fills:structuredClone(p.fills),strokes:clearStrokes?[]:structuredClone(p.strokes)};
 const changed=[];
 for(const id of remove){
  const i=copy.fills.findIndex(f=>f.id===id);
  if(i<0)throw Error('找不到填写框 '+id);
  copy.fills.splice(i,1);
 }
 for(const patch of updates){
  const f=copy.fills.find(f=>f.id===patch.id);
  if(!f)throw Error('未找到指定填写框，请核对编号。');
  for(const name of ['box','text','size','background','color','align','sourceIds'])if(patch[name]!=null)f[name]=patch[name];
  changed.push(f.id);
 }
 for(const row of adds)changed.push(appendFill(copy,row).id);
 for(const {points,color,width} of strokes)copy.strokes.push({points,color,width});
 ATMarkdown.exportMarkdown([copy]); // validate the new state before changing the canvas
 const selected=visible?filling()?.id:null;
 editor.checkpoint('',p);
 p.fills=copy.fills;p.strokes=copy.strokes;
 if(visible&&(kind!=='translation'||layer==='fill')){
  const next=kind==='translation'?selected:changed[0];
  fi=Math.max(0,p.fills.findIndex(f=>f.id===next));
  if(kind!=='translation')layer='fill';
  paint();
  if(layer==='fill')for(const [i,f] of p.fills.entries())if(changed.includes(f.id))$('overlays').children[i].classList.add('changed');
 }else {counts();controls()}
 editor.changed();
 if(kind!=='translation')monitor.event('第 '+p.number+' 页 · 已应用'+(kind==='accept'?'待核对回复':'对话修改')+'，新增 '+adds.length+' 框、更新 '+updates.length+' 框、删除 '+remove.length+' 框、绘制 '+strokes.length+' 笔');
 if(kind!=='translation')notice('第 '+p.number+' 页 · 更新 '+updates.length+'　新增 '+adds.length+'　删除 '+remove.length+'　绘制 '+strokes.length+' 笔。可撤销。');
 return true;
}
