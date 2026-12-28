'use strict';

(() => {
  const valid = value => Number.isSafeInteger(value) && value >= 0;
  const first = (...values) => values.find(valid);
  const empty = () => ({input: null, output: null, cached: null, written: null});

  function normalize(usage) {
    const inputDetails = usage?.input_tokens_details;
    const promptDetails = usage?.prompt_tokens_details;
    return {
      input: first(usage?.input_tokens, usage?.prompt_tokens),
      output: first(usage?.output_tokens, usage?.completion_tokens),
      cached: first(inputDetails?.cached_tokens, promptDetails?.cached_tokens,
        usage?.cached_tokens, usage?.prompt_cache_hit_tokens, usage?.cached_input_tokens),
      written: first(inputDetails?.cache_write_tokens, promptDetails?.cache_write_tokens,
        usage?.cache_write_tokens, usage?.cache_creation_input_tokens),
    };
  }

  function create() {
    const counts = empty();
    function merge(usage) {
      const next = normalize(usage);
      // Usage frames are per-request snapshots. Providers may repeat a counter
      // or send only some of its fields in a different frame.
      for (const key of Object.keys(next)) {
        if (next[key] !== undefined) counts[key] = next[key];
      }
    }
    function feed(event) {
      if (!event || typeof event !== 'object' || Array.isArray(event)) return;
      if (event.type === 'response.metadata') merge(event.metadata?.usage ?? event.metadata);
      merge(event);
      merge(event.usage);
      merge(event.response?.usage);
    }
    function read() {
      const usage = {...counts};
      if (usage.input !== null && usage.cached !== null && usage.cached > usage.input) {
        usage.cached = null;
      }
      return usage;
    }
    return {feed, read};
  }

  function summary(records) {
    const result = {...empty(), miss: null, rate: null, reported: 0};
    let eligibleInput = 0;
    for (const record of records) {
      for (const key of ['input', 'output', 'written']) {
        if (valid(record?.[key])) result[key] = (result[key] ?? 0) + record[key];
      }
      if (valid(record?.input) && valid(record?.cached) && record.cached <= record.input) {
        result.reported++;
        eligibleInput += record.input;
        result.cached = (result.cached ?? 0) + record.cached;
      }
    }
    if (result.reported > 0) result.miss = eligibleInput - result.cached;
    if (eligibleInput > 0) result.rate = result.cached / eligibleInput * 100;
    return result;
  }

  globalThis.ATUsage = {create, summary};
})();
