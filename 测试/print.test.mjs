import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import '../源码/print.js';

const root = import.meta.dirname;
// Exercise the shared geometry with a narrow OCR fragment, a hand-drawn
// rectangle, and an untranslated sibling that limits further expansion.
const raster=new Uint8ClampedArray(300*400*4).fill(255);
for(let x=25;x<190;x++)if(x%8<3)for(let y=120;y<126;y++)raster.fill(10,(y*300+x)*4,(y*300+x)*4+3);
const image={width:300,height:400,data:raster};
const fragment={box:[140,297,175,324]};
const sibling={box:[650,294,900,324],text:''};
assert(ATPrint.recoverBox(image,fragment,[fragment,sibling])[2]<=sibling.box[0]);
assert.equal(ATPrint.recoverBox(image,{...fragment,manual:true},[]),null);
assert.equal(ATPrint.recoverBox(image,{...fragment,original:{box:fragment.box}},[]),null);
const scratch = fs.mkdtempSync(path.join(root, 'print-test-'));
const edge = process.env.AT_TEST_EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const python = process.env.AT_TEST_PYTHON || 'python';
const pngScript = String.raw`
import sys, pathlib
from PIL import Image, ImageDraw
root=pathlib.Path(sys.argv[1])
for n, (w, h) in enumerate([(620, 880), (880, 620), (620, 880)], 1):
    img=Image.new('RGB',(w,h),'#ffffff')
    draw=ImageDraw.Draw(img)
    draw.rectangle((30,30,w-30,h-30),outline='#adc1b6',width=2)
    draw.rectangle((48,48,w-48,150),fill='#ecf4ec')
    draw.rectangle((int(.08*w), int(.19*h), int(.9*w), int(.21*h)),fill='#313d3d')
    draw.rectangle((70,int(h*.52),int(w*.74),int(h*.66)),fill='#487b5e')
    draw.ellipse((int(w*.5),int(h*.53),int(w*.58),int(h*.65)), fill='#e7cb82')
    draw.text((50,h-62),'SYNTHETIC SOURCE   '+str(n),fill='#275039')
    img.save(root/f'{n}.png')
`;
const verifyScript = String.raw`
from pathlib import Path
import json, sys, re, base64, io
from PIL import Image
import pymupdf as pdf
root=Path(sys.argv[1])
with pdf.open(root/'without-appendix.pdf') as normal:
    assert len(normal)==3
    assert re.sub(r'\s','',normal[2].get_text())=='第三张竖版标题'
with pdf.open(root/'combined.pdf') as document:
    pages=list(document)
    raw=[p.get_text().strip() for p in pages]
    normalized=[re.sub(r'\s','', text) for text in raw]
    assert len(pages)==3, [(p.rect,text[:100]) for p,text in zip(pages,raw)]
    assert '第一张竖版标题' in normalized[0],raw
    assert '第二张横版标题' in normalized[1],raw
    assert '第三张竖版标题' in normalized[2],raw
    assert '不会省略最后一行。' in normalized[2],raw
    assert 'OCR未入译层' not in normalized[1],raw
    assert '跨栏与跨行' in normalized[1],raw
    assert '图表保留' not in normalized[1],raw
    assert pages[0].rect.width < pages[0].rect.height and pages[1].rect.width > pages[1].rect.height
    assert sum(p.rect.width>p.rect.height for p in pages)==1
    sheets=[]
    for p in pages:
        for b in p.get_text('blocks'):
            assert p.rect.contains(pdf.Rect(b[:4])), (p.number,b)
        pix=p.get_pixmap(matrix=pdf.Matrix(.48,.48),alpha=False)
        img=Image.frombytes('RGB',(pix.width,pix.height),pix.samples)
        assert sum(n for n in img.convert('L').histogram()[:245]) > 100, p.number
        if p.number==1:
            # Sample far from all overlays to verify the original chart survived.
            r,g,b=img.getpixel((int(img.width*.22),int(img.height*.58)))
            assert abs(r-72)<10 and abs(g-123)<10 and abs(b-94)<10,(r,g,b)
            pixel=img.getpixel((int(img.width*.70),int(img.height*.76)))
            assert pixel[2]>180 and pixel[0]<80 and pixel[1]<160,pixel
            mask=img.getpixel((int(img.width*.88),int(img.height*.63)))
            assert mask[0]>200 and mask[1]<80 and mask[2]<80,mask
        sheets.append(img)
    width=sum(x.width for x in sheets)+18*(len(sheets)-1)
    preview=Image.new('RGB',(width,max(x.height for x in sheets)),'#dddddd')
    left=0
    for img in sheets:
        preview.paste(img,(left,0))
        left+=img.width+18
    print(json.dumps({'pages':len(pages),'dimensions':[[round(p.rect.width,1),round(p.rect.height,1)] for p in pages],
      'rendered_bytes':(root/'combined.pdf').stat().st_size},ensure_ascii=False))
    if len(sys.argv)>2:
        buf=io.BytesIO()
        preview.save(buf,format='PNG')
        print('PREVIEW '+base64.b64encode(buf.getvalue()).decode('ascii'))
`;

function runPython(script, args) {
  const result = spawnSync(python, ['-B', '-c', script, ...args], {
    encoding:'utf8', maxBuffer:5_000_000, env:{...process.env, PYTHONIOENCODING:'utf-8'}
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return result.stdout;
}

async function waitFor(check, label, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error('等待超时：' + label);
}

let browser, socket;
try {
  runPython(pngScript, [scratch]);
  function fixture(number, width, height, blocks) {
    return {number, width, height, blocks,
      image:'data:image/png;base64,' + fs.readFileSync(path.join(scratch,number+'.png')).toString('base64')};
  }
  const titleBox = [78, 80, 850, 163];
  const first = fixture(1, 620, 880, [
    {id:'p1b1',box:titleBox,text:'第一张竖版标题',size:4},
    {id:'p1b2',box:[80,190,895,420],text:'这是能够在页面中换行的译文。'.repeat(8),size:6}
  ]);
  const second = {
    ...fixture(2, 880, 620, [
      {id:'p2b1',box:[78,105,910,216],text:'OCR未入译层'},
      {id:'p2b2',box:[70,480,800,720],text:'',source:'图表保留'}
    ]),
    fills:[
      {id:'p2f1',box:[78,105,910,216],text:'第二张横版标题',size:4,sourceIds:['p2b1']},
      {id:'p2f2',box:[75,202,915,459],text:'跨栏与跨行',color:'#112233',background:'transparent',size:3,sourceIds:[]},
      {id:'p2f3',box:[810,570,960,700],text:'',background:'#e52b24'}
    ],
    strokes:[{width:20,points:[[600,760],[800,760]],color:'#154de2'}]
  };
  const third = fixture(3, 620, 880, [
    {id:'p3b1',box:titleBox,text:'第三张竖版标题',size:4},
    {id:'p3b2',box:[80,190,175,217],text:'保留原图并标记。'.repeat(80)+'不会省略最后一行。'}
  ]);
  const fittedThird={...third,fills:third.blocks.map((b,i)=>({...b,id:'p3f'+(i+1)}))};
  assert.throws(() => ATPrint.html([first,first]), /重复/);
  assert.throws(() => ATPrint.html([{...first,image:'https://example.invalid'}]), /格式/);
  assert.throws(() => ATPrint.html([{...first,blocks:[{box:[0,0,5,NaN],text:'无效'}]}]), /坐标/);
  assert.throws(() => ATPrint.html([{...first,fills:[],strokes:[{points:[[0,1200]]}]}]), /笔画坐标/);
  assert(!ATPrint.html([{...first,fills:[]}]).includes('第一张竖版标题'));
  const injection = '</script><img src="https://example.invalid">';
  const safe = ATPrint.html([{...first,blocks:[{box:titleBox,text:injection}]}],injection);
  assert(!safe.includes(injection) && safe.includes('&lt;img'));
  const file = path.join(scratch,'combined.html');
  const normalFile = path.join(scratch,'without-appendix.html');
  fs.writeFileSync(file, ATPrint.html([fittedThird,second,first], '自制论文试页'));
  fs.writeFileSync(normalFile, ATPrint.html([{...third,blocks:third.blocks.slice(0,1)},second,first], '自制论文试页'));

  const profile = path.join(scratch,'edge');
  browser = spawn(edge, [
    '--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,
    '--disable-extensions','--disable-sync','--disable-background-networking',
    '--disable-component-update','--no-first-run','--no-default-browser-check',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=127.0.0.1','about:blank'
  ], {stdio:'ignore',windowsHide:true});
  const marker = path.join(profile,'DevToolsActivePort');
  const port = await waitFor(() => fs.existsSync(marker) && fs.readFileSync(marker,'utf8').split(/\r?\n/)[0], 'Edge');
  const page = await waitFor(async () => (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json())
    .find(target => target.type === 'page' && target.url === 'about:blank'), '独立标签页');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok,no) => {socket.onopen=ok;socket.onerror=no;});
  const pending = new Map();
  let seq = 0;
  socket.onmessage = event => {
    const response = JSON.parse(event.data), waiting = pending.get(response.id);
    if (!waiting) return;
    pending.delete(response.id);
    clearTimeout(waiting.timer);
    if (response.error) waiting.no(new Error(response.error.message));
    else waiting.ok(response.result);
  };
  const command = (method,params={}) => new Promise((ok,no) => {
    const id=++seq;
    const timer=setTimeout(()=>{pending.delete(id);no(Error('CDP timeout: '+method));},15_000);
    pending.set(id,{ok,no,timer});
    socket.send(JSON.stringify({id,method,params}));
  });
  try {
    const read = async expression => (await command('Runtime.evaluate',{expression,returnByValue:true})).result.value;
    for (const [filePath,pdfName,scaledCount] of [
      [normalFile,'without-appendix.pdf',0],
      [file,'combined.pdf',1]
    ]) {
      const url=pathToFileURL(filePath).href;
      await command('Page.navigate',{url});
      await waitFor(() => read("location.href==="+JSON.stringify(url)+" && document.documentElement?.dataset.atPrintReady==='true'"), '字号与版面');
      assert.equal(await read("Number(document.documentElement.dataset.atScaledCount)"),scaledCount);
      assert.equal(await read("document.querySelectorAll('.sheet').length"),3);
      if(scaledCount){
        assert.equal(await read('ATPrintReport.reduced[0].id'),'p3f2');
        assert.equal(await read("document.querySelector('[data-label=p3f2] .words').textContent.endsWith('不会省略最后一行。')"),true);
      }
      assert.equal(await read("document.querySelectorAll('.mark,.badge,.appendix,.review,[data-label=p2b1],.overlay[hidden]').length"),0);
      assert.equal(await read("document.querySelector('[data-label=p2f2]').style.top"),'20.2%');
      assert.equal(await read("[...document.querySelectorAll('.overlay')].filter(o=>{const r=o.firstElementChild.getBoundingClientRect(),b=o.getBoundingClientRect();return r.bottom>b.bottom+.2||r.right>b.right+.2}).length"),0);
      const printed=await command('Page.printToPDF',{preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false});
      fs.writeFileSync(path.join(scratch,pdfName),Buffer.from(printed.data,'base64'));
    }
    process.stdout.write(runPython(verifyScript,[scratch,...(process.argv.includes('--preview')?['--preview']:[])]));
  } finally {
    await command('Browser.close').catch(()=>{});
    socket.close();
  }
} finally {
  if (browser) {
    await waitFor(() => browser.exitCode!==null || browser.signalCode!==null,'浏览器退出').catch(()=>{browser.kill()});
  }
  assert.equal(fs.realpathSync(path.dirname(scratch)),fs.realpathSync(root));
  assert.match(path.basename(scratch), /^print-test-[\w-]+$/);
  fs.rmSync(scratch,{recursive:true,maxRetries:8,retryDelay:200});
}
