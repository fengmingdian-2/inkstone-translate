import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const sandbox = {};
runInNewContext(readFileSync(new URL('../源码/usage.js', import.meta.url), 'utf8'), sandbox);
const {create, summary} = sandbox.ATUsage;
const plain = value => JSON.parse(JSON.stringify(value));
const unknown = {input: null, output: null, cached: null, written: null};

const responses = create();
for (const ordinary of [{type: 'response.output_text.delta', delta: 'test'}, null, 1, 'text', []]) {
  responses.feed(ordinary);
}
assert.deepEqual(plain(responses.read()), unknown);
responses.feed({type: 'response.metadata', metadata: {usage: {
  input_tokens_details: {cached_tokens: 90, cache_write_tokens: 7},
}}});
assert.deepEqual(plain(responses.read()), {...unknown, cached: 90, written: 7});
const completed = {
  type: 'response.completed',
  response: {usage: {input_tokens: 150, output_tokens: 15, input_tokens_details: {cached_tokens: 100}}},
};
responses.feed(completed);
responses.feed(completed);
responses.feed(completed.response);
assert.deepEqual(plain(responses.read()), {input: 150, output: 15, cached: 100, written: 7});
responses.read().input = 1000;
assert.equal(responses.read().input, 150);

const chat = create();
const chunk = {
  object: 'chat.completion.chunk',
  choices: [],
  usage: {
    prompt_tokens: 120, completion_tokens: 12, prompt_tokens_details: {cached_tokens: 0},
    cached_tokens: 74, cache_write_tokens: 0,
  },
};
chat.feed({usage: null});
chat.feed(chunk);
chat.feed(chunk);
assert.deepEqual(plain(chat.read()), {input: 120, output: 12, cached: 0, written: 0});
chat.feed({usage: {prompt_tokens_details: {cached_tokens: '70', cache_write_tokens: -1}}});
assert.equal(chat.read().cached, 0);
assert.equal(chat.read().written, 0);

const compatible = create();
compatible.feed({usage: {prompt_tokens: 100, completion_tokens: 8, prompt_cache_hit_tokens: 25, cache_creation_input_tokens: 1}});
assert.deepEqual(plain(compatible.read()), {input: 100, output: 8, cached: 25, written: 1});
compatible.feed({usage: {cached_tokens: 101}});
assert.equal(compatible.read().cached, null);
compatible.feed({usage: {cached_tokens: 0}});
assert.equal(compatible.read().cached, 0);
compatible.feed({usage: {input_tokens: 94, completion_tokens: 1, cached_input_tokens: 50}});
assert.deepEqual(plain(compatible.read()), {input: 94, output: 1, cached: 50, written: 1});

const records = [
  responses.read(),
  chat.read(),
  {input: 500, output: 20},
  {input: -1, cached: 20, written: 2},
  {input: 11, cached: 12, output: 8, written: -6},
  {input: 0, cached: 0},
  null,
];
const report = summary(records);
assert.equal(report.rate.toFixed(2), '37.04');
assert.deepEqual(plain({...report, rate: null}), {
  input: 781, output: 55, cached: 100, written: 9, miss: 170, rate: null, reported: 3,
});
assert.deepEqual(plain(summary([{input: 20, cached: 0}])), {
  input: 20, output: null, cached: 0, written: null, miss: 20, rate: 0, reported: 1,
});
assert.deepEqual(plain(summary([{input: 0, cached: 0}])), {
  input: 0, output: null, cached: 0, written: null, miss: 0, rate: null, reported: 1,
});
assert.deepEqual(plain(summary([unknown, {cached: 50}])), {
  ...unknown, miss: null, rate: null, reported: 0,
});
console.log('用量测试通过，覆盖 Chat/Responses、兼容字段、重复回报、真实零值与有效计费分母。');
