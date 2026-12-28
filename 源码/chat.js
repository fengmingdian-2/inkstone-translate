'use strict';

(() => {
  const MAX_TURNS = 8;
  const MAX_QUESTION = 1600;
  const MAX_TEXT = 8000;
  const DEFAULT_ERROR = '请求失败，已保留当前译稿。';
  const PROTOCOL = [
    'Reply with plain text or a JSON object. For JSON, put reply first for live display.',
    'All fields are optional: reply:string, updates:[{id,text?,box?,size?,color?,background?,align?,sourceIds?}], adds:[{box,text,size?,color?,background?,align?,sourceIds?}], strokes:[{points:[[x,y],...],color,width}], remove:[fillId,...], clearStrokes:boolean.',
    'Colors use #rrggbb or transparent for backgrounds. Size is percent of page width. For updates and remove use IDs in fills. Page coordinates run 0–1000 from the upper left, box is [left,top,right,bottom].',
    'blocks are reference OCR; fills and strokes form the independent writing and drawing layers. A fill may span any part of the page.',
  ].join('\n');

  function cleanReply(value) {
    return typeof value === 'string' && value.length <= MAX_TEXT && value.trim();
  }

  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const list = (value, check) => Array.isArray(value) && value.every(check);
  function actionResponse(result) {
    if (typeof result === 'string') return {reply: result.trim().slice(0, MAX_TEXT), operations: null};
    const invalid = '模型回复结构有误，页面未修改。';
    if (!object(result)) throw Error(invalid);
    const {reply = '', updates = [], adds = [], strokes = [], remove = [], clearStrokes = false} = result;
    if (typeof reply !== 'string' || !list(updates, object) || !list(adds, object) ||
        !list(strokes, object) || !list(remove, id => typeof id === 'string') || typeof clearStrokes !== 'boolean') {
      throw Error(invalid);
    }
    const apply = updates.length || adds.length || strokes.length || remove.length || clearStrokes;
    return {reply: reply.trim().slice(0, MAX_TEXT), operations: apply ? [updates, adds, strokes, remove, clearStrokes] : null};
  }

  // As soon as complete escape sequences arrive, decode the first JSON string.
  function streamingReply(raw) {
    if (typeof raw !== 'string') return '';
    const prefix = /^\s*(?:\x60{3}(?:json)?\s*)?\{\s*"reply"\s*:\s*"/i.exec(raw);
    if (!prefix) {
      const plain = raw.trimStart();
      return /^[{[\x60]/.test(plain) ? '' : plain.slice(0, MAX_TEXT);
    }
    const start = prefix[0].length;
    let end = start;
    while (end < raw.length) {
      const char = raw[end];
      if (char === '"') break;
      if (char === '\\') {
        const size = raw[end + 1] === 'u' ? 6 : 2;
        if (end + size > raw.length) break;
        if (size === 6 && !/^[a-f\d]{4}$/i.test(raw.slice(end + 2, end + 6))) return '';
        end += size;
      } else {
        end++;
      }
    }
    try {
      const text = JSON.parse('"' + raw.slice(start, end) + '"');
      return text.slice(0, MAX_TEXT).replace(/[\uD800-\uDBFF]$/u, '');
    } catch {
      return '';
    }
  }

  function mount(api) {
    const dialog = document.getElementById('dialog');
    if (!dialog) throw Error('找不到页面对话区。');
    const el = (tag, text = '', className = '') => {
      const node = document.createElement(tag);
      node.textContent = text;
      if (className) node.className = className;
      return node;
    };
    const heading = el('h2', '与翻译员对话');
    const pageHint = el('p', '', 'hint');
    const log = el('div', '', 'spaced');
    log.setAttribute('role', 'log');
    log.setAttribute('aria-label', '文档对话记录');
    log.style.maxHeight = '18rem';
    log.style.overflowY = 'auto';
    log.style.overflowWrap = 'anywhere';
    const label = el('label', '翻译要求');
    const question = el('textarea');
    question.id = 'at-chat-input';
    question.rows = 2;
    question.maxLength = MAX_QUESTION;
    question.placeholder = '例如把两栏标题合成一行，或在图中标出重点';
    label.htmlFor = question.id;
    const actions = el('div', '', 'row spaced');
    const send = el('button', '发送', 'primary');
    send.type = 'button';
    const shortcut = el('small', 'Ctrl + Enter 发送');
    actions.append(send, shortcut);
    const status = el('p', '', 'hint');
    status.setAttribute('role', 'status');
    dialog.replaceChildren(heading, pageHint, log, label, question, actions, status);

    let records = [], first = '', started = false, pending = null, disabled = false;
    let sendingPage = null, generation = 0, errorText = '', lastNote = '';
    const initial = () => !started && !api.reviewing?.() && !!api.begin;
    const context = () => ({request:first,history:records.slice(-MAX_TURNS).map(t=>({...t}))});
    function begin(text) {
      if (!started) {
        first=text.trim();started=true;
        if(question.value.trim()===first)question.value='';
      }
      lastNote='';render();
    }
    function handoff(text) {started=true;lastNote=text;render()}

    function render() {
      const page = api.getPage()?.number ?? null;
      const scrolledToEnd = !log.childElementCount || log.scrollHeight - log.scrollTop - log.clientHeight < 26;
      const opening=initial();
      label.textContent=opening?'翻译要求（可选）':'继续对话';
      question.setAttribute('aria-label',label.textContent);
      question.placeholder=opening?'例如保留专业术语的英文原名':'继续提问、补充要求或修改译稿';
      send.textContent=opening?'开始翻译':'发送';
      send.hidden=!!(opening&&api.isResume?.());
      if(send.hidden)question.placeholder='补充翻译要求后点“继续翻译”';
      shortcut.textContent=opening?'Ctrl + Enter 开始':'Ctrl + Enter 发送';
      shortcut.hidden=send.hidden;
      pageHint.textContent=opening?'要求会作为第一条消息，随翻译一起提交。':page?'第 '+page+' 页 · '+(api.getBlock()?.id || '未选中对象')+' · 翻页保留对话':'请选择文档';
      const rows = records.slice();
      if(pending)rows.push(pending);
      const turns = [];
      if(first){
        const lead=el('p','你　'+first,'compact');
        lead.style.whiteSpace='pre-wrap';turns.push(lead);
      }
      for (const turn of rows) {
        const row = el('div', '', 'spaced');
        const user = el('p', '你 · 第 '+turn.page+' 页　' + turn.question, 'compact');
        user.style.whiteSpace = 'pre-wrap';
        const answer = el('p', '砚台　' + (turn.reply || '等待回复…'), 'hint');
        answer.style.whiteSpace = 'pre-wrap';
        row.append(user, answer);
        turns.push(row);
      }
      if(lastNote&&!pending){
        const handover=el('p',lastNote,'hint');
        handover.style.whiteSpace='pre-wrap';turns.push(handover);
      }
      log.replaceChildren(...turns);
      log.hidden = turns.length === 0;
      if (scrolledToEnd) log.scrollTop = log.scrollHeight;
      question.disabled = !!api.ended?.() || !!api.closed?.();
      send.disabled = !page || question.disabled || disabled || sendingPage !== null ||
        (opening ? !api.canBegin() : !question.value.trim());
      status.textContent = sendingPage === null ? errorText : '第 ' + sendingPage + ' 页正在回复，可以继续输入。';
    }

    async function submit() {
      const page = api.getPage();
      if(!send.disabled&&initial())return api.begin();
      const draft = question.value;
      const text = draft.trim();
      if (send.disabled || !page || sendingPage !== null || !text || text.length > MAX_QUESTION) return;
      const number = page.number;
      const started = generation;
      const selected = api.getBlock()?.id;
      const image = api.vision() ? page.image : null;
      const snapshot = JSON.stringify([page.blocks,page.fills,page.strokes]);
      const [blocks, fills, strokes] = JSON.parse(snapshot);
      const packet = {
        page: number,
        selected: selected ?? null,
        glossary: api.glossary(),
        blocks: blocks.map(({id, source, box}) => ({id, source, box})),
        fills: fills ?? [],
        strokes: strokes ?? [],
        ...context(),
        ...(api.translatorNote?.(number)?{lastPageReply:api.translatorNote(number)}:{}),
        question: text,
      };
      sendingPage = number;
      errorText='';
      render();
      try {
        if (!(await api.confirm())) return;
        if (generation !== started) return;
        await api.run(async () => {
          if (generation !== started) return;
          const turn = {page: number, question: text, reply: ''};
          pending = turn;
          if(question.value===draft)question.value='';
          render();
          try {
            const result = await api.ask(PROTOCOL, packet, image, raw => {
              if (generation !== started || pending !== turn) return;
              const preview = streamingReply(raw);
              if (preview && turn.reply !== preview) {
                turn.reply = preview;
                render();
              }
            });
            if (generation !== started) return;
            const {reply, operations} = actionResponse(result);
            const applied=operations?await api.apply(...operations,page,snapshot):true;
            if (generation === started) {
              const message = reply || (operations ? '已更新本页。' : '本轮没有文字回复或页面操作。');
              records.push({page:number,question:text,reply:applied===false?message+'（操作待核对）':message});
              records=records.slice(-MAX_TURNS);
              lastNote='';
              
              api.changed?.();
            }
          } catch (error) {
            if (generation === started) {
              if(!question.value)question.value=draft;
              errorText=error?.name==='AbortError'?'已停止对话请求。':error?.message||DEFAULT_ERROR;
            }
            throw error;
          } finally {
            if (pending === turn) pending = null;
          }
        });
      } catch (error) {
        if (generation === started) errorText=error?.message || DEFAULT_ERROR;
      } finally {
        if (generation === started) {
          sendingPage = null;
          render();
        }
      }
    }
    function requestSubmit() {
      const started = generation;
      const number = api.getPage()?.number;
      return submit().catch(error => {
        if (generation === started) {
          errorText=error?.message || DEFAULT_ERROR;
          render();
        }
      });
    }
    send.onclick = requestSubmit;
    question.oninput = render;
    question.onkeydown = event => {
      if (event.ctrlKey && event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        return requestSubmit();
      }
    };

    function history() {
      return records.map(({page,question,reply})=>({page,turns:[{question,reply}]}));
    }
    function reset(keepDraft=false) {
      generation++;sendingPage=null;pending=null;
      first='';started=false;lastNote='';errorText='';records=[];
      if(!keepDraft)question.value='';
      render();
    }
    function restore(data,opening='',begun=false) {
      reset();
      first=typeof opening==='string'?opening.slice(0,MAX_QUESTION):'';
      if(Array.isArray(data))for(const row of data){
        if(!Number.isSafeInteger(row?.page)||row.page<1||!Array.isArray(row.turns))continue;
        for(const t of row.turns)if(typeof t?.question==='string'&&t.question.length<=MAX_QUESTION&&t.question.trim()&&cleanReply(t.reply))
          records.push({page:row.page,question:t.question,reply:t.reply});
      }
      records=records.slice(-MAX_TURNS);started=!!(begun||first||records.length||api.reviewing?.());render();
    }
    function refresh(blocked) {
      disabled = Boolean(blocked);
      render();
    }
    render();
    return {reset, refresh, history, restore, context, begin, handoff, initial, draft:()=>question.value.trim(),started:()=>started};
  }

  globalThis.ATChat = {mount};
})();
