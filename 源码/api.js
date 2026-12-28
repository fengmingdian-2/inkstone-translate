const routes={responses:'/responses',chat:'/chat/completions'};
const endPath=/\/(responses|chat\/completions)\/?$/i;
function endpoint(){
  const raw=$('base').value.trim();
  if(!/^https?:\/\/(?:[a-z0-9.-]+|\[::1\])(?::\d+)?(?:\/[a-z0-9._~/-]*)?$/i.test(raw)
     ||/\/\.{1,2}(?:\/|$)/.test(raw))return '';
  try{
    const url=new URL(raw);
    if(url.protocol==='http:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname))return '';
    if(url.username||url.password||url.port==='0')return '';
    const path=url.pathname.replace(/\/+$/,'');
    const base=path?path.replace(endPath,''):'/v1';
    return url.origin+base+routes[$('protocol').value];
  }catch{return ''}
}
let keyBase='';
function baseChanged(){
  const raw=$('base').value.trim();
  if(keyBase!==raw){
    const hadKey=!!$('key').value;
    $('key').value='';keyBase=raw;
    if(hadKey)notice('地址已更改，原密钥已清空。请核对新地址和模型。');
    const match=raw.match(endPath);
    if(match)$('protocol').value=match[1].toLowerCase()==='responses'?'responses':'chat';
    cacheId=crypto.randomUUID().replaceAll('-','');
  }
  controls();
}

async function post(path,headers={},body,signal){
  const response=await fetch(path,{method:'POST',headers:{'X-AT':'1',...headers},body,signal,redirect:'error',cache:'no-store'});
  if(!response.ok){
    let error='请求失败，HTTP '+response.status+'。';
    try{const data=await response.json();if(typeof data.error==='string')error=data.error.slice(0,200);}catch{}
    throw Object.assign(Error(error),{http:response.status});
  }
  return response;
}

function outputText(obj){
  if(typeof obj?.output_text==='string')return obj.output_text;
  return (obj?.output||[]).flatMap(x=>Array.isArray(x.content)?x.content:[]).filter(x=>x.type==='output_text'&&typeof x.text==='string').map(x=>x.text).join('');
}
function chatText(item){
  if(typeof item==='string')return item;
  return Array.isArray(item)?item.filter(p=>p.type==='text'&&typeof p.text==='string').map(p=>p.text).join(''):'';
}
async function responseText(response,protocol){
  const raw=await response.text();
  if(raw.length>2_500_000)throw Error('模型响应过大。');
  if(raw.trimStart().startsWith('{')){
    const data=JSON.parse(raw);
    if(data.error||['failed','incomplete','cancelled'].includes(data.status))throw Error('模型未完成翻译。');
    if(protocol==='chat'){
      const c=data.choices?.[0];
      if(!c||(c.finish_reason&&c.finish_reason!=='stop'))throw Error('对话接口未返回完整译文。');
      return chatText(c.message?.content);
    }
    return outputText(data);
  }
  let delta='',final,finished=false;
  for(const line of raw.split(/\r?\n/)){
    if(!line.startsWith('data:'))continue;
    const value=line.slice(5).trim();if(!value||value==='[DONE]')continue;
    const event=JSON.parse(value);
    if(protocol==='chat'){
      if(event.error)throw Error('对话接口返回错误。');
      const c=event.choices?.[0];
      if(!c)continue;
      if(c.finish_reason&&c.finish_reason!=='stop')throw Error('译文被截断或服务拒绝生成。');
      delta+=chatText(c.delta?.content);
      if(c.finish_reason==='stop')finished=true;
      continue;
    }
    if(event.type==='response.output_text.delta')delta+=event.delta;
    if(event.type==='response.completed')final=event.response;
    if(event.error||event.type==='error'||/^response\.(failed|incomplete|cancelled)$/.test(event.type))throw Error('模型未完成翻译。');
  }
  if(protocol==='chat'&&finished)return delta;
  if(!final||final.error||final.status&&final.status!=='completed')throw Error('响应中断，未取得完整译文。');
  return outputText(final)||delta;
}
