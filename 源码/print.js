(function () {
  'use strict';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
  const fixed = number => number.toFixed(4);
  const text = value => typeof value === 'string' ? value : '';
  const png = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

  function prepare(pages) {
    if (!Array.isArray(pages) || !pages.length) throw new Error('没有可导出的页面。');
    const ordered = [...pages].sort((a, b) => (a?.number ?? 0) - (b?.number ?? 0));
    const numbers = new Set();
    for (const page of ordered) {
      if (!page || !Number.isSafeInteger(page.number) || page.number < 1 || numbers.has(page.number) ||
          ![page.width, page.height].every(v => Number.isFinite(v) && v > 0) ||
          !png.test(text(page.image)) || !Array.isArray(page.fills??page.blocks) ||
          (page.strokes!=null && !Array.isArray(page.strokes)))
        throw new Error('页面数据缺失、重复或格式有误。');
      numbers.add(page.number);
    }
    return ordered;
  }

  function recoverBox(image, block, siblings=[]) {
    if (!image || block?.manual || block?.original || !block?.box || block.box[3]-block.box[1]>28) return null;
    const box=block.box, others=siblings.filter(other=>other!==block && other?.box).map(item=>item.box);
    const {width,height,data} = image;
    const y1 = Math.ceil(box[1]*height/1000), y2 = Math.floor(box[3]*height/1000);
    const x1 = box[0]*width/1000, x2 = box[2]*width/1000;
    if (y2-y1 < 4) return null;
    let low = Math.max(0,x1-width*.34), high = Math.min(width,x2+width*.34);
    for (const b of others) {
      if (Math.min(b[3],box[3])-Math.max(b[1],box[1])<2) continue;
      const a=b[0]*width/1000, z=b[2]*width/1000;
      if (z<=x1) low=Math.max(low,z);
      else if (a>=x2) high=Math.min(high,a);
    }
    const spans = [];
    let beginning = -1;
    for (let x=Math.ceil(low);x<Math.floor(high);x++) {
      let ink=0;
      for (let y=y1+1;y<y2-1;y++) {
        const i=4*(y*width+x);
        if ((data[i]*3+data[i+1]*6+data[i+2])/10<166) ink++;
      }
      if (ink>=2 && beginning<0) beginning=x;
      if (ink<2 && beginning>=0) {spans.push([beginning,x]);beginning=-1;}
    }
    if (beginning>=0) spans.push([beginning,Math.floor(high)]);
    const close = Math.max(3,(y2-y1)*.85);
    const first = spans.findIndex(s=>s[1]>x1 && s[0]<x2);
    if (first<0) return null;
    let left=first, right=spans.findLastIndex(s=>s[1]>x1 && s[0]<x2);
    while (left>0 && spans[left][0]-spans[left-1][1]<=close) left--;
    while (right<spans.length-1 && spans[right+1][0]-spans[right][1]<=close) right++;
    const start=Math.max(low,Math.min(x1,spans[left][0]-2));
    const nextInk=spans[right+1]?.[0] ?? high;
    // A narrow strip of known white space can accommodate slightly wider
    // translations of single lines, such as email addresses. Stop before any
    // further ink or a same-row sibling box.
    const slack=Math.min(25,(y2-y1)*1.5);
    const end=Math.min(high,Math.max(x2,Math.min(nextInk-2,spans[right][1]+2+slack)));
    if (end-start < x2-x1+5) return null;
    // A dark photo or ruled box can produce continuous ink. Require most
    // pixels in the recovered band to be light before painting a fill.
    let light=0,count=0;
    for (let x=Math.ceil(start);x<end;x+=2) {
      for (let y=y1;y<y2;y+=2) {
        const i=4*(y*width+x);
        if (data[i]>218 && data[i+1]>218 && data[i+2]>218) light++;
        count++;
      }
    }
    return light>count*.57 ? [start*1000/width,box[1],end*1000/width,box[3]] : null;
  }

  function readPixels(bg) {
    if (!bg?.naturalWidth) return null;
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,1600/Math.max(bg.naturalWidth,bg.naturalHeight));
    canvas.width=Math.max(1,Math.round(bg.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(bg.naturalHeight*scale));
    try {
      const context=canvas.getContext('2d',{willReadFrequently:true});
      context.fillStyle='white';
      context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(bg,0,0,canvas.width,canvas.height);
      return context.getImageData(0,0,canvas.width,canvas.height);
    } catch { return null; }
    finally { canvas.width=1; }
  }

  function fitDocument(recoverBox,readPixels) {
    const report={pages:0,fitted:0,extended:0,scaled:0,reviewCount:0,pagesWithReview:0,items:[],recovered:[],reduced:[]};
    const floor=5.5*96/72;
    const overlap=(a,b)=>
      Math.min(a[2],b[2])-Math.max(a[0],b[0])>1.1 &&
      Math.min(a[3],b[3])-Math.max(a[1],b[1])>1.1;

    function setBox(element,box) {
      const [l,t,r,b]=box;
      Object.assign(element.style,{left:l/10+'%',top:t/10+'%',width:(r-l)/10+'%',height:(b-t)/10+'%'});
    }

    function fit(overlay) {
      const words=overlay.firstElementChild, frame=overlay.getBoundingClientRect();
      const initial=Math.max(.1,overlay.closest('.sheet').clientWidth*Number(overlay.dataset.size)/100);
      const smallest=Math.min(initial,floor);
      const range=document.createRange();
      range.selectNodeContents(words);
      words.style.transform='none';
      words.style.lineHeight='';
      words.style.letterSpacing='';
      let y=0;
      function measure(font,scale=1) {
        words.style.fontSize=font+'px';
        words.style.width=frame.width/scale+'px';
        const content=words.getBoundingClientRect();
        let left=0, right=0, bottom=content.height;
        y=0;
        for(const rect of range.getClientRects()){
          left=Math.min(left,rect.left-content.left);
          right=Math.max(right,rect.right-content.left);
          y=Math.min(y,rect.top-content.top);
          bottom=Math.max(bottom,rect.bottom-content.top);
        }
        return left*scale>=-.2 && right*scale<=frame.width+.1 && (bottom-y)*scale<=frame.height+.1;
      }
      function commit(font, scale=1) {
        measure(font,scale);
        words.style.transform='translateY('+(-y*scale)+'px) scale('+scale+')';
        return scale;
      }
      if(measure(initial))return commit(initial);
      words.style.lineHeight='1.06';
      words.style.letterSpacing='-.014em';
      if(measure(initial))return commit(initial);
      if(measure(smallest)){
        let lo=smallest,hi=initial;
        while(hi-lo>.1){
          const mid=(lo+hi)/2;
          if(measure(mid))lo=mid;else hi=mid;
        }
        return commit(lo);
      }
      // Keep all glyphs and adjust the virtual column width so the original
      // box keeps its aspect ratio even when a long paragraph has to shrink.
      let lo=.5,hi=1;
      while(!measure(smallest,lo) && lo>1e-12){hi=lo;lo/=2;}
      for(let i=0;i<13;i++){
        const mid=(lo+hi)/2;
        if(measure(smallest,mid))lo=mid;else hi=mid;
      }
      return commit(smallest,lo);
    }

    for(const sheet of document.querySelectorAll('.sheet')){
      report.pages++;
      const page=Number(sheet.dataset.page), independent=sheet.dataset.independent==='true';
      const items=Array.from(sheet.querySelectorAll('[data-box]'),el=>({el,box:JSON.parse(el.dataset.box)}));
      let bitmap,attempted=false;
      function sourcePixels(){
        if(!attempted){attempted=true;bitmap=readPixels(sheet.querySelector('img'));}
        return bitmap;
      }
      let scaled=0;
      for(const {el,box} of items){
        if(!el.classList.contains('overlay'))continue;
        const label=el.dataset.label;
        setBox(el,box);
        if(!el.firstElementChild.textContent.trim())continue;
        if(!independent && el.dataset.light==='true' && el.dataset.fixed!=='true'){
          const others=items.filter(item=>item.el!==el).map(item=>item.box);
          const proposed=!others.some(other=>overlap(other,box))
            ? recoverBox(sourcePixels(),{box},others.map(box=>({box}))) : null;
          if(proposed && !others.some(other=>overlap(other,proposed))){
            setBox(el,proposed);
            report.extended++;
            report.recovered.push({page,id:label,box:proposed});
          }
        }
        const scale=fit(el);
        el.dataset.atScale=String(scale);
        report.fitted++;
        if(scale<1){
          scaled++;
          report.scaled++;
          report.reduced.push({page,id:label,scale});
        }
      }
      sheet.dataset.atScaledCount=String(scaled);
    }
    document.documentElement.dataset.atScaledCount=String(report.scaled);
    window.ATPrintReport=report;
  }

  function html(pages, title = '译文') {
    const ordered = prepare(pages);
    const rules = [], children = [];
    for (const [index, page] of ordered.entries()) {
      // Screen and print use identical physical dimensions so text fit is
      // predictable. A narrow page border absorbs sub-pixel print rounding.
      const ratio = 285 / Math.max(page.width, page.height);
      const width = fixed(page.width * ratio), height = fixed(page.height * ratio);
      const name = 'sheet' + index;
      rules.push('.' + name + '{width:' + width + 'mm;height:' + height + 'mm;page:' + name + '}',
        '@page ' + name + '{size:' + fixed(+width + .8) + 'mm ' + fixed(+height + .8) + 'mm;margin:.4mm}');
      const independent=Array.isArray(page.fills);
      const validColor=value=>/^#[0-9a-f]{6}$/i.test(text(value));
      const overlays = (independent?page.fills:page.blocks).map((block, blockIndex) => {
        const translated = text(block?.text);
        const box = block?.box;
        const background=block?.background;
        const hasBackground=background==='transparent'||validColor(background);
        if (!Array.isArray(box) || box.length !== 4 ||
            !box.every(x => Number.isFinite(x) && x >= 0 && x <= 1000) || box[2] <= box[0] || box[3] <= box[1]) {
          if (!translated.trim() && !hasBackground) return '';
          throw new Error('第 ' + page.number + ' 页的译文区域坐标有误。');
        }
        const dataBox = ' data-box="' + escape(JSON.stringify(box)) + '"';
        if (!translated.trim() && !(independent&&hasBackground)){
          return independent?'':'<span'+dataBox+' hidden></span>';
        }
        const size = Number.isFinite(block.size) ? Math.max(.5, Math.min(12, block.size)) : 2;
        const align = ['left', 'center', 'right', 'justify'].includes(block.align) ? block.align : 'left';
        const color = hasBackground ? background : '#ffffff';
        const ink=validColor(block.color)?block.color:'#101815';
        const label = escape(text(block.id) || '区块 ' + (blockIndex + 1));
        const style = 'left:' + fixed(box[0]/10) + '%;top:' + fixed(box[1]/10) + '%;width:' +
          fixed((box[2]-box[0])/10) + '%;height:' + fixed((box[3]-box[1])/10) +
          '%;text-align:' + align + ';background:' + color+';color:'+ink;
        const light=color!=='transparent' && color.slice(1).match(/../g).every(hex=>parseInt(hex,16)>218);
        return '<div class="overlay"' + dataBox + ' data-fixed="' + Boolean(block.manual || block.original) +
          '" data-light="' + light + '" data-label="' + label + '" data-size="' + fixed(size) +
          '" style="' + style + '"><div class="words">' + escape(translated) + '</div></div>';
      }).join('');
      const inkPaths=(page.strokes??[]).map(stroke=>{
        if(!Array.isArray(stroke?.points) || !stroke.points.length ||
           !stroke.points.every(p=>Array.isArray(p) && p.length===2 && p.every(v=>Number.isFinite(v) && v>=0 && v<=1000)))
          throw new Error('第 '+page.number+' 页的笔画坐标有误。');
        const color=validColor(stroke.color)?stroke.color:'#112233';
        const weight=Number.isFinite(stroke.width)&&stroke.width>0?stroke.width:2;
        const points=stroke.points.length===1?[stroke.points[0],stroke.points[0]]:stroke.points;
        return '<polyline points="'+points.map(p=>p.join(',')).join(' ')+'" fill="none" stroke="'+color+
          '" stroke-width="'+weight+'" stroke-linejoin="round" stroke-linecap="round"/>';
      }).join('');
      const inkLayer=inkPaths?'<svg class="ink" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">'+inkPaths+'</svg>':'';
      children.push('<section class="sheet ' + name + '" data-page="' + page.number + '" data-independent="'+independent+'" aria-label="第 ' + page.number +
        ' 页"><img src="' + page.image + '" alt="第 ' + page.number + ' 页底图">' + overlays + inkLayer + '</section>');
    }
    const printScript = '(' + function (fit, recover, pixels) {
      const button = document.querySelector('button');
      const ready = () => {
        fit(recover,pixels);
        document.documentElement.dataset.atPrintReady = 'true';
        button.disabled = false;
      };
      addEventListener('beforeprint', () => fit(recover,pixels));
      button.onclick = () => { fit(recover,pixels); print(); };
      Promise.allSettled([...Array.from(document.images, image => image.decode()), document.fonts.ready]).then(ready);
    } + ')(' + fitDocument + ',' + recoverBox + ',' + readPixels + ');';
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
      '<title>' + escape(title) + '</title><style>' +
      '[hidden]{display:none!important}*{box-sizing:border-box}' +
      'html{color:#172420;background:#edf2ef;font-family:"Microsoft YaHei UI","Microsoft YaHei","Noto Sans CJK SC",sans-serif}' +
      'body{margin:0}.toolbar{display:flex;align-items:center;gap:1em;padding:12px 20px;background:#ffffff}' +
      '.toolbar strong{overflow-wrap:anywhere}.toolbar button{flex:none;background:#11654c;color:white;padding:.5em 1em;border:0;border-radius:5px;font:inherit;cursor:pointer}' +
      'main{display:grid;justify-items:start;justify-content:safe center;gap:16px;overflow-x:auto;padding:16px}' +
      '.sheet{position:relative;background:white;overflow:hidden;break-inside:avoid;break-before:page}' +
      '.sheet:first-child{break-before:auto}.sheet img{display:block;width:100%;height:100%;position:absolute;inset:0}' +
      '.overlay{position:absolute;color:#101815;overflow:visible}' +
      '.words{white-space:pre-wrap;line-height:1.15;overflow-wrap:anywhere;letter-spacing:normal;transform-origin:top left}' +
      '.ink{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}' + rules.join('') +
      '@media print{html{background:white}.toolbar{display:none}main{display:block;overflow:visible;padding:0}' +
      '.sheet,.overlay,.ink{print-color-adjust:exact;-webkit-print-color-adjust:exact}}' +
      '</style></head><body><div class="toolbar"><strong>' + escape(title) +
      '</strong><button type="button" disabled>打印或另存 PDF</button></div><main>' +
      children.join('') + '</main><script>' + printScript + '</script></body></html>';
  }

  globalThis.ATPrint = Object.freeze({html,readPixels,recoverBox});
})();
