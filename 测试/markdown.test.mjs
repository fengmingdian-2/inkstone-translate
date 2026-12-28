import {test} from 'node:test';
import assert from 'node:assert/strict';
import '../源码/markdown.js';

const {exportMarkdown, importMarkdown} = globalThis.ATMarkdown;
const document = () => [
  {number: 1, documentId: 'fixture-A', image: 'test-image', fills: [], strokes: [], blocks: [
    {id: 'p1b1', source: 'The air temperature fell', text: '', box: [10, 20, 70, 40], column: 1},
    {id: 'p1b2', source: 'Code \x60 and fence:\n\x60\x60\x60\x60\x60\n<!-- literal -->', text: '', box: [80, 20, 140, 40]}
  ]},
  {number: 2, documentId: 'fixture-A', fills: [], strokes: [], blocks: [
    {id: 'p2b1', source: 'at the end of the day.', text: '', box: [0, 0, 80, 10]}
  ]},
  {number: 3, documentId: 'fixture-A', fills: [], strokes: [], blocks: []}
];

test('原文、多页、空译文、零块页和围栏原样保留', () => {
  const pages = document();
  const md = exportMarkdown(pages);
  assert.match(md, /^# AT 全文翻译稿/);
  assert.match(md, /The air temperature fell/);
  assert.match(md, /第 3 页/);
  const returned = importMarkdown(md, pages);
  assert.deepEqual(returned, pages);
  assert.notEqual(returned, pages);
  assert.notEqual(returned[0].blocks[0].box, pages[0].blocks[0].box);
});

test('只更新译文字段，接受 BOM、CRLF、空字符串和多行文字', () => {
  const pages = document();
  const marker = '**译文**\n\n\x60\x60\x60text\n';
  const edited = exportMarkdown(pages).replace(marker, marker + '\n降温\n保留两行\n');
  const returned = importMarkdown('\uFEFF' + edited.replaceAll('\n', '\r\n'), pages);
  assert.equal(returned[0].blocks[0].text, '\n降温\n保留两行\n');
  assert.equal(returned[1].blocks[0].text, '');
  assert.equal(returned[0].image, pages[0].image);
  assert.equal(returned[0].blocks[0].column, 1);
  assert.equal(pages[0].blocks[0].text, '');
});

test('同一页重排区块后按保存顺序恢复，文字和坐标仍按编号对应', () => {
  const pages = document();
  const md = exportMarkdown(pages);
  const first = md.indexOf('### p1b1');
  const second = md.indexOf('### p1b2');
  const next = md.indexOf('### 填写区');
  const edited = md.slice(0, first) + md.slice(second, next) + md.slice(first, second) + md.slice(next);
  const restored = importMarkdown(edited, pages);
  assert.deepEqual(restored[0].blocks, [...pages[0].blocks].reverse());
  assert.deepEqual(restored.slice(1), pages.slice(1));
});

test('拒绝编辑 OCR 基准或文档标识，失败时不修改当前稿件', () => {
  const pages = document();
  const md = exportMarkdown(pages);
  for (const [before, after, error] of [
    ['The air', 'The surface', /原文/],
    ['"original":{"box":[10,20,70,40]', '"original":{"box":[11,20,70,40]', /坐标/],
    ['fixture-A', 'fixture-B', /文档识别编号/]
  ]) {
    assert.throws(() => importMarkdown(md.replace(before, after), pages), error);
    assert.deepEqual(pages, document());
  }
  const copy = pages.map(page => ({...page, documentId: 'different-document'}));
  assert.throws(() => importMarkdown(md, copy), /文档识别编号/);
});

test('拒绝漏页、漏块、新块、重复块和换页错填', () => {
  const pages = document();
  const md = exportMarkdown(pages);
  const chunks = md.split('### p1b2');
  const next = chunks[1].indexOf('### 填写区');
  const block = '### p1b2' + chunks[1].slice(0, next);
  assert.throws(() => importMarkdown(md.slice(0, md.indexOf('## 第 3 页')), pages), /缺少第 3 页/);
  assert.throws(() => importMarkdown(md.replace(block, ''), pages), /缺少区块/);
  assert.throws(() => importMarkdown(md.replace('### p1b2', '### added'), pages), /不属于本页/);
  assert.throws(() => importMarkdown(md.replace('### p1b2', '### p1b1'), pages), /重复/);
  assert.throws(() => importMarkdown(md.replace('### p2b1', '### p1b1'), pages), /不属于本页/);
});

test('拒绝错误格式，允许译文中的 Markdown 符号和围栏字面量', () => {
  const pages = document();
  pages[0].fills.push({id: 'p1f1', box: [25, 30, 55, 65], text: '## 第 4 页\n<img src=x>\n\x60\x60\x60\x60'});
  const md = exportMarkdown(pages);
  assert.deepEqual(importMarkdown(md, pages), pages);
  assert.throws(() => importMarkdown(md.replace('AT-MARKDOWN 3', 'AT-MARKDOWN 4'), pages), /不支持/);
  assert.throws(() => importMarkdown(md.replace('**译文**', '**内容**'), pages), /缺少 译文/);
  assert.throws(() => importMarkdown(md + '<script>x</script>', pages), /页标题/);
});

test('可核对没有文件标识的已有页面', () => {
  const pages = document();
  for (const page of pages) delete page.documentId;
  assert.deepEqual(importMarkdown(exportMarkdown(pages), pages), pages);
  assert.throws(() => exportMarkdown([{number: 1, blocks: pages[0].blocks.concat(pages[0].blocks[0])}]), /重复/);
});

test('兼容原始 V1 工作稿，仍验证原文、页码、块编号与坐标', () => {
  const page = {number: 1, documentId: 'fixture-A', image: 'current', blocks: document()[0].blocks.slice(0, 1),
    fills: [{id:'p1f1',box:[0,0,7,9],text:'待替换'}], strokes:[{points:[[1,2],[3,4]]}]};
  const old = [
    '# AT 全文翻译稿', '<!-- AT-MARKDOWN 1 -->', '',
    '编辑各块的“译文”文本区。原文、编号和坐标用于核对，请保留。', '',
    '## 第 1 页', '<!-- AT-PAGE {"documentId":"fixture-A"} -->',
    '### p1b1', '<!-- AT-BOX [10,20,70,40] -->',
    '**原文**', '\x60\x60\x60text', 'The air temperature fell', '\x60\x60\x60',
    '**译文**', '\x60\x60\x60text', '旧工作稿中的翻译', '\x60\x60\x60'
  ].join('\n');
  const restored = importMarkdown(old, [page])[0];
  assert.equal(restored.image, page.image);
  assert.equal(restored.blocks[0].text, '旧工作稿中的翻译');
  assert.equal(restored.blocks[0].source, page.blocks[0].source);
  assert.deepEqual(restored.fills, []);
  assert.deepEqual(restored.strokes, []);
  assert.throws(() => importMarkdown(old.replace('fell', 'rose'), [page]), /原文/);
  assert.throws(() => importMarkdown(old.replace('10,20', '11,20'), [page]), /坐标/);
});

function revisedDocument() {
  const working = document();
  const block = working[0].blocks[0];
  block.original = {box: [...block.box], source: block.source};
  block.box = [2, 3.5, 100, 200];
  block.source = 'Revised original\nSecond line';
  block.text = '';
  block.size = 3.25;
  working[0].blocks.unshift({id: 'p1m2', manual: true, box: [0, 0, 10, 10], source: '', text: '', size: 1.1});
  working[0].blocks.push({id: 'p1m4', manual: true, box: [60, 500, 1000, 750], source: 'Graphic\nlabel', text: '', size: 2});
  working[2].blocks.push({id: 'p3m1', manual: true, box: [200, 400, 251, 460], source: 'label', text: ''});
  return working;
}

test('在重新解析的作业中恢复已重画 OCR、修改原文、手工块与保存顺序', () => {
  const working = revisedDocument();
  const fresh = document();
  fresh[0].image = 'new page image';
  fresh[0].width = 450;
  fresh[0].blocks[1].size = 1.45;
  const restored = importMarkdown(exportMarkdown(working), fresh);
  const expected = working.map(p => structuredClone(p.blocks));
  expected[0].find(b => b.id === 'p1b2').size = 1.45;
  assert.deepEqual(restored.map(p => p.blocks), expected);
  assert.equal(restored[0].image, 'new page image');
  assert.equal(restored[0].width, 450);
  assert.deepEqual(importMarkdown(exportMarkdown(restored), fresh), restored);
  assert.deepEqual(fresh[0].blocks.map(({size, ...b}) => b), document()[0].blocks);
});

test('重新导入完整工作稿可删除已移除手工块、重置 OCR 与恢复空译文', () => {
  const prior = revisedDocument();
  const later = revisedDocument();
  later[0].blocks = later[0].blocks.filter(b => b.id !== 'p1m2');
  const reset = document()[0].blocks[0];
  later[0].blocks[0] = {...reset, text: ''};
  later[2].blocks = [];
  assert.deepEqual(importMarkdown(exportMarkdown(later), prior), later);
});

test('V3 的原文可编辑，OCR 基准原样核验', () => {
  const pages = document();
  const md = exportMarkdown(pages)
    .replace('\nThe air temperature fell\n', '\nThe road surface was wet.\nAfter rain.\n');
  const restored = importMarkdown(md, pages)[0].blocks[0];
  assert.deepEqual(restored.original, {box: [10, 20, 70, 40], source: 'The air temperature fell'});
  assert.equal(restored.source, 'The road surface was wet.\nAfter rain.');
  const alteredSource = structuredClone(pages);
  alteredSource[0].blocks[0].source = 'A different OCR result';
  assert.throws(() => importMarkdown(md, alteredSource), /OCR 基准原文/);
  const alteredBox = structuredClone(pages);
  alteredBox[0].blocks[0].box[0]++;
  assert.throws(() => importMarkdown(md, alteredBox), /OCR 基准坐标/);
});

test('V2 导入保留旧译文和重画数据，清空当前填写与笔画', () => {
  const page = document()[0];
  page.fills = [{id:'p1f1',box:[10,10,30,30],text:'不合并'}];
  page.strokes = [{points:[[0,0],[20,20]],color:'#121212'}];
  const baseline = {...page.blocks[0]};
  const v2 = [
    '# AT 全文翻译稿', '<!-- AT-MARKDOWN 2 -->',
    '可编辑各块的“原文”和“译文”文本区。页码、块编号、坐标和 OCR 基准由工作台管理。',
    '## 第 1 页', '<!-- AT-PAGE {"documentId":"fixture-A"} -->',
    '### p1b1', '<!-- AT-BLOCK '+JSON.stringify({manual:false,box:[15,21,100,60],size:2.2,
      original:{box:baseline.box,source:baseline.source}})+' -->',
    '**原文**', '\x60\x60\x60text', 'Corrected text', '\x60\x60\x60',
    '**译文**', '\x60\x60\x60text', 'V2 译文', '\x60\x60\x60',
    '### p1m1', '<!-- AT-BLOCK {"manual":true,"box":[5,7,11,13],"size":1.5} -->',
    '**原文**', '\x60\x60\x60text', '', '\x60\x60\x60',
    '**译文**', '\x60\x60\x60text', 'V2 手工块', '\x60\x60\x60'
  ].join('\n');
  const restored = importMarkdown(v2, [{...page,blocks:[baseline]}])[0];
  assert.equal(restored.blocks[0].text, 'V2 译文');
  assert.equal(restored.blocks[1].text, 'V2 手工块');
  assert.deepEqual(restored.blocks[0].box, [15,21,100,60]);
  assert.deepEqual(restored.fills, []);
  assert.deepEqual(restored.strokes, []);
});

test('独立填写支持自由放置、多对一和一对多，笔画结构原样恢复', () => {
  const pages = document();
  pages[0].fills = [
    {id:'p1f1',box:[200,300,800,950],text:'自由文字',background:'transparent'},
    {id:'p1f2',box:[0,0,1000,1000],text:'合并文字',sourceIds:['p1b1','p1b2'],size:1.5,background:'#ffffff',color:'#111111',align:'right'},
    {id:'p1f3',box:[5,5,10,20],text:'分开的注解',sourceIds:['p1b1']},
    {id:'p1f4',box:[10,10,14,24],text:'',sourceIds:[]}
  ];
  pages[0].strokes = [
    {points:[[0,1000],[14.2,0],[1000,35]],color:'#112233',width:2},
    {points:[[23,34]]}
  ];
  pages[2].fills.push({id:'p3f1',box:[1,1,236,246],text:'没有 OCR 的页也可填写'});
  const fresh = document();
  const saved = exportMarkdown(pages);
  assert.deepEqual(importMarkdown(saved, fresh), pages);
  const edited = saved.replace('自由文字', '手动编辑\n第二行');
  assert.equal(importMarkdown(edited, fresh)[0].fills[0].text,'手动编辑\n第二行');
  assert.equal(fresh[0].fills.length,0);
});

test('拒绝重复或换页的填写编号、跨页引用、颜色和笔画越界', () => {
  const pages = document();
  pages[0].fills = [
    {id:'p1f1',box:[20,30,210,90],text:'x',sourceIds:['p1b1'],color:'#112233'},
    {id:'p1f2',box:[15,20,80,90],text:'y'}
  ];
  pages[0].strokes = [{points:[[12,21],[23,26]],width:2}];
  const md = exportMarkdown(pages);
  for (const [a,b] of [
    ['#### p1f2','#### p1f1'], ['#### p1f1','#### p2f1'], ['"p1b1"]','"p2b1"]'],
    ['[20,30,210,90]','[20,30,210,1001]'], ['#112233','url(https://example.invalid)']
  ]) assert.throws(()=>importMarkdown(md.replace(a,b), pages), /填写框/);
  assert.throws(()=>importMarkdown(md.replace('[12,21]','[12,-1]'), pages), /笔画位置/);
  assert.throws(()=>importMarkdown(md.replace('"width":2','"width":0'), pages), /笔画位置/);
});

test('识别层的译文占位导出为空，人工填入后的译文可导回供迁移', () => {
  const pages = document();
  pages[0].blocks[0].text = '不应放入识别层';
  const md = exportMarkdown(pages);
  assert(!md.includes('不应放入识别层'));
  const marker = '**译文**\n\n\x60\x60\x60text\n';
  assert.equal(importMarkdown(md.replace(marker, marker+'待迁移'), pages)[0].blocks[0].text,'待迁移');
});

test('拒绝超出页框、非正面积、无效字号与跨页手工编号', () => {
  const working = revisedDocument();
  const fresh = document();
  const md = exportMarkdown(working);
  for (const box of ['[-1,3.5,100,200]', '[2,3.5,1001,200]', '[2,3.5,2,200]', '[2,5,100,3]', '[2,3.5,null,200]']) {
    assert.throws(() => importMarkdown(md.replace('[2,3.5,100,200]', box), fresh), /坐标/);
  }
  assert.throws(() => importMarkdown(md.replace('"size":3.25', '"size":-1'), fresh), /字号/);
  assert.throws(() => importMarkdown(md.replace('### p1m2', '### p2m2'), fresh), /页码/);
  assert.throws(() => importMarkdown(md.replace('### p1m2', '### p1m0'), fresh), /手工区块/);
  assert.throws(() => importMarkdown(md.replace('### p1b1', '### p1m3'), fresh), /不属于本页/);
  working[0].blocks[0].box[0] = -1;
  assert.throws(() => exportMarkdown(working), /坐标/);
});

test('基准里的 HTML 注释符号在文件中安全转义，编号和原文仍能往返', () => {
  const pages = document();
  pages[0].blocks[0].source = 'Objective <!-- note -->';
  const md = exportMarkdown(pages);
  const firstMetadata = md.split('\n').find(l => l.startsWith('<!-- AT-BLOCK '));
  assert(!firstMetadata.includes('<!-- note -->'));
  assert.match(firstMetadata, /\\u003c!-- note --\\u003e/);
  assert.deepEqual(importMarkdown(md, pages), pages);
});
