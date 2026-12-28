import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

class Element {
  textContent = '';
  children = [];
  attributes = {};
  style = {};
  disabled = false;
  value = '';
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  get childElementCount() { return this.children.length; }
  focus() { assert.fail('对话不应抢焦点'); }
}

const dialog = new Element();
const sandbox = {document: {
  getElementById(id) { return id === 'dialog' ? dialog : null; },
  createElement() { return new Element(); },
}};
runInNewContext(readFileSync(new URL('../源码/chat.js', import.meta.url), 'utf8'), sandbox);
const fixture = number => ({
  number,
  image: 'fixture-image',
  blocks: [{id: 'p' + number + 'b1', source: 'Methods', text: '方法', box: [0, 1, 10, 20]}],
  fills: [{id: 'f' + number, box: [10, 25, 800, 200], text: '方法', color: '#000000'}],
  strokes: [{points: [[1, 1], [500, 500]], color: '#000000', width: 2}],
});
const first = fixture(1);
const second = fixture(2);
let page = first;
let confirm = true;
let vision = true;
let ask;
let applied = [];
let saves = 0;
const copy = value => JSON.parse(JSON.stringify(value));
const errors = [];
const chat = sandbox.ATChat.mount({
  getPage: () => page,
  getBlock: () => page.fills[0],
  vision: () => vision,
  glossary: () => 'methods = 方法',
  confirm: () => confirm,
  ask: (...args) => ask(...args),
  run: async fn => {
    chat.refresh(true);
    try { await fn(); } catch (e) { errors.push(e.message); } finally { chat.refresh(false); }
  },
  apply: (...operations) => applied.push(operations),
  changed: () => saves++,
});
const [heading, pageHint, log, label, input, actions, status] = dialog.children;
const [send] = actions.children;
const replyText = () => log.children.at(-1)?.children[1]?.textContent;
async function post(message, hotkey = false) {
  input.value = message;
  input.oninput();
  assert.equal(send.disabled, false);
  if (hotkey) {
    let prevented = false;
    await input.onkeydown({key: 'Enter', ctrlKey: true, preventDefault() { prevented = true; }});
    assert(prevented);
  } else {
    await send.onclick();
  }
}

assert.equal(heading.textContent, '与翻译员对话');
assert.equal(label.htmlFor, input.id);
chat.refresh(true);
input.value = '尚未发送的草稿';
input.oninput();
assert.equal(input.disabled, false);
assert.equal(send.disabled, true);
chat.refresh(false);
assert.equal(input.value, '尚未发送的草稿');
assert.equal(send.disabled, false);
confirm = false;
ask = () => assert.fail('取消确认后仍发出了请求');
await post('请核对原文');
assert.equal(input.value, '请核对原文');
confirm = true;
ask = async (instruction, packet, image, onProgress) => {
  assert(instruction.includes('put reply first'));
  assert.equal(packet.page, 1);
  assert.equal(packet.selected, 'f1');
  assert.deepEqual(copy(packet.blocks), [{id:'p1b1', source:'Methods', box:[0,1,10,20]}]);
  assert.deepEqual(copy(packet.fills), first.fills);
  assert.deepEqual(copy(packet.strokes), first.strokes);
  assert.equal(packet.glossary, 'methods = 方法');
  assert.equal(packet.history.length, 0);
  assert.equal(packet.question, '这里的标题怎么译？');
  assert.equal(image, first.image);
  onProgress('{"reply":"开始\\u4e2');
  assert.equal(replyText(), '砚台　开始');
  onProgress('{"reply":"开始\\u4e2d\\uD83D');
  assert.equal(replyText(), '砚台　开始中');
  onProgress('{"reply":"开始\\u4e2d\\uD83D\\uDE00');
  assert.equal(replyText(), '砚台　开始中😀');
  return {reply: '这里是方法部分。'};
};
await post('这里的标题怎么译？', true);
assert.equal(replyText(), '砚台　这里是方法部分。');
assert.equal(applied.length, 0);
assert.equal(saves, 1);
assert.equal(input.value, '');

const updatedFill = [{id: 'f1', color: '#123456', box: [1, 1, 880, 590], sourceIds: ['p1b1']}];
const addedFill = [{box: [1, 1, 880, 590], text: '跨栏图注', background: '#ffffff', align: 'center'}];
const drawn = [{points: [[1, 25], [950, 900], [5, 700]], color: '#ee0000', width: 5}];
const removed = ['f1'];
vision = false;
ask = async (_, packet, image) => {
  assert.equal(image, null);
  assert.deepEqual(copy(packet.history), [{page:1, question: '这里的标题怎么译？', reply: '这里是方法部分。'}]);
  return {
    updates: updatedFill, adds: addedFill, strokes: drawn, remove: removed, clearStrokes: true,
  };
};
await post('撤掉标题覆盖，补上图注');
assert.equal(applied[0][0], updatedFill);
assert.equal(applied[0][1], addedFill);
assert.equal(applied[0][2], drawn);
assert.equal(applied[0][3], removed);
assert.equal(applied[0][4], true);
assert.equal(applied[0][5], first);
assert.equal(applied[0][6], JSON.stringify([first.blocks,first.fills,first.strokes]));
assert.equal(replyText(), '砚台　已更新本页。');
assert.equal(saves, 2);

for (const invalid of [{updates:{}}, {adds:[null]}, {strokes:[false]}, {remove:[1]}, {clearStrokes:'no'}]) {
  ask = async () => ({reply: '无效响应', updates: [], adds: [], ...invalid});
  const count = errors.length;
  await post('再试一次');
  assert.equal(applied.length, 1);
  assert.equal(errors.length, count + 1);
  assert.equal(input.value, '再试一次');
  assert(status.textContent.includes('页面未修改'));
}

page = second;
chat.refresh(false);
assert.equal(log.hidden, false);
ask = async (_, packet, image, onProgress) => {
  assert.equal(packet.page, 2);
  assert.equal(packet.history.length, 2);
  onProgress('这是第');
  assert.equal(replyText(), '砚台　这是第');
  return '这是第二页。';
};
await post('这是哪一页？');
assert.equal(replyText(), '砚台　这是第二页。');
const backup = copy(chat.history());
assert.deepEqual(backup.map(item => item.page), [1, 1, 2]);
chat.restore([null, {page: -1, turns: []}, {page: 2, turns: [null, {question: '错误'}]}, ...backup]);
assert.equal(replyText(), '砚台　这是第二页。');
page = first;
chat.refresh(false);
assert.equal(replyText(), '砚台　这是第二页。');

let resolveRequest;
let stream;
ask = (_, packet, _image, progress) => new Promise(resolve => {
  assert.equal(packet.page, 1);
  assert.equal(packet.fills[0].text, '方法');
  resolveRequest = resolve;
  stream = progress;
});
const originalSnapshot = JSON.stringify([first.blocks,first.fills,first.strokes]);
const work = post('发给第一页的问题');
await Promise.resolve();
assert(resolveRequest);
assert.equal(input.disabled, false);
assert.equal(send.disabled, true);
input.value = '第一页的下一条草稿';
input.oninput();
stream('{"reply":"先看一下');
assert.equal(replyText(), '砚台　先看一下');
page = second;
chat.refresh(false);
assert.equal(input.value, '第一页的下一条草稿');
assert(status.textContent.includes('第 1 页正在回复'));
input.value = '第二页的不同草稿';
input.oninput();
stream('{"reply":"继续看第一页');
assert.equal(replyText(), '砚台　继续看第一页');
first.fills[0].text = '用户同时手改';
resolveRequest({reply: '第一页修改完毕。', updates: [{id: 'f1', text: '已完成'}]});
await work;
assert.equal(applied.length, 2);
assert.equal(applied[1][5],first);
assert.equal(applied[1][6],originalSnapshot);
assert.equal(input.value, '第二页的不同草稿');
assert.equal(replyText(), '砚台　第一页修改完毕。');
page = first;
chat.refresh(false);
assert.equal(input.value, '第二页的不同草稿');
assert.equal(replyText(), '砚台　第一页修改完毕。');

let rejectRequest;
ask = () => new Promise((_, reject) => { rejectRequest = reject; });
const failed = post('稍后失败的请求');
await Promise.resolve();
input.value = '失败也要保留的新草稿';
input.oninput();
rejectRequest(new Error('模拟网络中断'));
await failed;
assert.equal(input.value, '失败也要保留的新草稿');
assert.equal(status.textContent, '模拟网络中断');

resolveRequest = null;
ask = () => new Promise(resolve => { resolveRequest = resolve; });
const wait = post('等待中的问题');
await Promise.resolve();
assert(resolveRequest);
chat.reset();
resolveRequest({reply: '旧文档的回复', updates: [{id: 'p1b1', text: '不该写入'}], adds: []});
await wait;
assert.equal(applied.length, 2);
assert.deepEqual(copy(chat.history()), []);
assert.equal(log.hidden, true);
assert.equal(input.value, '');
console.log('文档对话测试通过，覆盖增量回复、绑定原页和快照、翻页共享对话和草稿、等待时输入、出错保留新草稿及重置后丢弃旧回复。');
