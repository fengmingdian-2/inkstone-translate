/* Editable UTF-8 handoff for a document and its saved page revisions. */
(() => {
  'use strict';

  const title = '# AT 全文翻译稿';
  const guides = {
    1: '编辑各块的“译文”文本区。原文、编号和坐标用于核对，请保留。',
    2: '可编辑各块的“原文”和“译文”文本区。页码、块编号、坐标和 OCR 基准由工作台管理。',
    3: '可编辑“译文”和“填写文字”文本区。识别、填写和笔画分别保存。'
  };
  const originalHeading = '**原文**';
  const translationHeading = '**译文**';
  const fillHeading = '**填写文字**';
  const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
  const manualIdPattern = /^p[1-9][0-9]*m[1-9][0-9]*$/;
  const sameBox = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
  const normalize = value => value.replace(/\r\n?/g, '\n');
  const validSize = size => typeof size === 'number' && Number.isFinite(size) && size > 0;

  function validBox(box) {
    return Array.isArray(box) && box.length === 4 && box.every(n => Number.isFinite(n) && n >= 0 && n <= 1000) &&
      box[0] < box[2] && box[1] < box[3];
  }

  function originalOf(block) {
    const original = block.original ?? block;
    return {box: [...original.box], source: normalize(original.source)};
  }

  function validOriginal(original) {
    return original && typeof original.source === 'string' && validBox(original.box);
  }

  function isManualId(id, page) {
    return manualIdPattern.test(id) && id.startsWith('p' + page + 'm');
  }

  const fillIdPattern = /^p[1-9][0-9]*f[1-9][0-9]*$/;
  const colorPattern = /^#[a-fA-F0-9]{6}$/;
  const point = coordinate => Number.isFinite(coordinate) && coordinate >= 0 && coordinate <= 1000;
  const validColor = color => color === undefined || typeof color === 'string' && colorPattern.test(color);

  function fillMetadata(fill) {
    const {box, size, sourceIds, background, color, align} = fill;
    return {box, size, sourceIds, background, color, align};
  }

  function validFill(fill, number, blockIds, seen) {
    return fill &&
      typeof fill.id === 'string' && fillIdPattern.test(fill.id) && fill.id.startsWith('p' + number + 'f') &&
      !seen.has(fill.id) && !blockIds.has(fill.id) && validBox(fill.box) && typeof fill.text === 'string' &&
      (fill.size === undefined || validSize(fill.size)) &&
      (fill.sourceIds === undefined || Array.isArray(fill.sourceIds) &&
        new Set(fill.sourceIds).size === fill.sourceIds.length && fill.sourceIds.every(id => blockIds.has(id))) &&
      (fill.background === 'transparent' || validColor(fill.background)) && validColor(fill.color) &&
      (fill.align === undefined || ['left', 'center', 'right'].includes(fill.align));
  }

  function validStrokes(strokes) {
    return Array.isArray(strokes) && strokes.every(stroke => stroke && Array.isArray(stroke.points) &&
      stroke.points.length > 0 && stroke.points.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(point)) &&
      validColor(stroke.color) && (stroke.width === undefined || validSize(stroke.width) && stroke.width <= 1000));
  }

  function strokeData(strokes) {
    return strokes.map(({points, color, width}) => ({
      points: points.map(pair => [...pair]),
      ...(color === undefined ? {} : {color}),
      ...(width === undefined ? {} : {width})
    }));
  }

  function indexPages(pages) {
    if (!Array.isArray(pages) || !pages.length) throw new Error('没有可导出或回填的页面。');
    const pageIndex = new Map();
    const blockIds = new Set();
    for (const page of pages) {
      if (!page || !Number.isSafeInteger(page.number) || page.number < 1 || pageIndex.has(page.number)) {
        throw new Error('当前文档中的页码无效或重复。');
      }
      if (!Array.isArray(page.blocks)) throw new Error('第 ' + page.number + ' 页缺少区块。');
      const documentId = page.documentId ?? null;
      if (documentId !== null && (typeof documentId !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(documentId))) {
        throw new Error('当前文档的识别编号无效。');
      }
      const ocr = new Map();
      const manual = new Map();
      for (const block of page.blocks) {
        if (!block || typeof block.id !== 'string' || !idPattern.test(block.id) || blockIds.has(block.id)) {
          throw new Error('第 ' + page.number + ' 页包含无效或重复的块编号。');
        }
        if (typeof block.source !== 'string' || typeof block.text !== 'string' || !validBox(block.box) ||
            (block.size != null && !validSize(block.size))) {
          throw new Error('区块 ' + block.id + ' 的原文、译文、坐标或字号无效。');
        }
        if (block.manual === true) {
          if (!isManualId(block.id, page.number) || block.original != null) {
            throw new Error('手工区块 ' + block.id + ' 的编号或基准无效。');
          }
          manual.set(block.id, block);
        } else {
          if (manualIdPattern.test(block.id) || (block.original != null && !validOriginal(block.original))) {
            throw new Error('区块 ' + block.id + ' 的 OCR 基准无效。');
          }
          ocr.set(block.id, block);
        }
        blockIds.add(block.id);
      }
      pageIndex.set(page.number, {documentId, ocr, manual});
    }
    return pageIndex;
  }

  function fenced(text) {
    const value = normalize(text);
    let size = 3;
    for (const match of value.matchAll(/\x60+/g)) size = Math.max(size, match[0].length + 1);
    const delimiter = '\x60'.repeat(size);
    return [delimiter + 'text', value, delimiter];
  }

  function comment(label, data) {
    const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
    return '<!-- ' + label + ' ' + json + ' -->';
  }

  function exportMarkdown(pages) {
    const index = indexPages(pages);
    const lines = [title, '<!-- AT-MARKDOWN 3 -->', '', guides[3], ''];
    for (const page of pages) {
      lines.push('## 第 ' + page.number + ' 页', '');
      lines.push(comment('AT-PAGE', {documentId: index.get(page.number).documentId}), '');
      for (const block of page.blocks) {
        const metadata = {manual: block.manual === true, box: block.box, size: block.size ?? null};
        if (!metadata.manual) metadata.original = originalOf(block);
        lines.push('### ' + block.id, '', comment('AT-BLOCK', metadata), '');
        lines.push(originalHeading, '', ...fenced(block.source), '');
        lines.push(translationHeading, '', ...fenced(''), '');
      }
      lines.push('### 填写区', '');
      const fills = page.fills ?? [];
      if (!Array.isArray(fills)) throw new Error('第 ' + page.number + ' 页的填写区格式无效。');
      const blockIds = new Set(page.blocks.map(block => block.id));
      const seen = new Set();
      for (const fill of fills) {
        if (!validFill(fill, page.number, blockIds, seen)) {
          throw new Error('第 ' + page.number + ' 页的填写框编号、位置、样式或引用无效。');
        }
        seen.add(fill.id);
        lines.push('#### ' + fill.id, '', comment('AT-FILL', fillMetadata(fill)), '');
        lines.push(fillHeading, '', ...fenced(fill.text), '');
      }
      const strokes = page.strokes ?? [];
      if (!validStrokes(strokes)) throw new Error('第 ' + page.number + ' 页的笔画位置或样式无效。');
      lines.push('### 笔画', '', comment('AT-STROKES', strokeData(strokes)), '');
    }
    return lines.join('\n');
  }

  function importMarkdown(text, pages) {
    const index = indexPages(pages);
    if (typeof text !== 'string') throw new Error('请提供 UTF-8 Markdown 文本。');
    const lines = normalize(text).replace(/^\uFEFF/, '').split('\n');
    let cursor = 0;
    const loaded = new Map();

    function fail(message) {
      throw new Error('第 ' + Math.min(cursor + 1, lines.length) + ' 行。' + message);
    }

    function blanks() {
      while (cursor < lines.length && !lines[cursor].trim()) cursor++;
    }

    function expect(line, message) {
      blanks();
      if (lines[cursor]?.trimEnd() !== line) fail(message);
      cursor++;
    }

    function metadata(name) {
      blanks();
      const prefix = '<!-- ' + name + ' ';
      const line = lines[cursor]?.trimEnd();
      if (!line?.startsWith(prefix) || !line.endsWith(' -->')) fail('缺少 ' + name + ' 校验信息。');
      let result;
      try {
        result = JSON.parse(line.slice(prefix.length, -4));
      } catch {
        fail(name + ' 校验信息格式无效。');
      }
      cursor++;
      return result;
    }

    function readText(heading) {
      expect(heading, '缺少 ' + heading.slice(2, -2) + ' 文本区。');
      blanks();
      const opening = /^(\x60{3,})text[ \t]*$/.exec(lines[cursor] ?? '');
      if (!opening) fail('请保留文本区的边界。');
      const start = ++cursor;
      while (cursor < lines.length && lines[cursor].trimEnd() !== opening[1]) cursor++;
      if (cursor === lines.length) fail('文本区没有闭合。');
      return lines.slice(start, cursor++).join('\n');
    }

    function readLegacyBlock(id, page) {
      const current = page.ocr.get(id);
      if (!current) fail('区块 ' + id + ' 不属于本页。');
      const original = originalOf(current);
      const box = metadata('AT-BOX');
      if (!validBox(box) || !sameBox(box, original.box)) fail('区块 ' + id + ' 的坐标与当前文档不符。');
      if (readText(originalHeading) !== original.source) fail('区块 ' + id + ' 的原文与当前文档不符。');
      return {...current, box: [...current.box], text: readText(translationHeading)};
    }

    function readBlock(id, page, number) {
      const info = metadata('AT-BLOCK');
      if (!info || typeof info.manual !== 'boolean' || !validBox(info.box) ||
          (info.size !== null && !validSize(info.size))) {
        fail('区块 ' + id + ' 的类型、坐标或字号无效。');
      }
      const source = readText(originalHeading);
      const translation = readText(translationHeading);
      if (info.manual) {
        if (!isManualId(id, number) || page.ocr.has(id) || Object.hasOwn(info, 'original')) {
          fail('手工区块 ' + id + ' 的编号、页码或基准无效。');
        }
        const manual = {...page.manual.get(id), id, manual: true, box: [...info.box], source, text: translation};
        if (info.size !== null) manual.size = info.size;
        else delete manual.size;
        return manual;
      }

      const current = page.ocr.get(id);
      if (!current) fail('区块 ' + id + ' 不属于本页。');
      const original = originalOf(current);
      const baseline = info.original;
      if (!validOriginal(baseline) || !sameBox(baseline.box, original.box)) {
        fail('区块 ' + id + ' 的 OCR 基准坐标与当前文档不符。');
      }
      if (baseline.source !== original.source) fail('区块 ' + id + ' 的 OCR 基准原文与当前文档不符。');

      const restored = {...current, box: [...info.box], source, text: translation};
      if (info.size !== null) restored.size = info.size;
      else if (current.original != null) delete restored.size;
      if (source !== original.source || !sameBox(info.box, original.box)) restored.original = original;
      else delete restored.original;
      return restored;
    }

    expect(title, '无法识别 AT 全文翻译稿标题。');
    blanks();
    const match = /^<!-- AT-MARKDOWN ([123]) -->$/.exec(lines[cursor]?.trimEnd() ?? '');
    if (!match) fail('不支持此版本的 Markdown 格式。');
    const format = Number(match[1]);
    cursor++;
    expect(guides[format], 'AT 全文翻译稿开头已改变。');
    blanks();
    while (cursor < lines.length) {
      const heading = /^## 第 ([1-9][0-9]*) 页[ \t]*$/.exec(lines[cursor]);
      if (!heading) fail('需要有效的页标题。');
      const number = Number(heading[1]);
      const page = index.get(number);
      if (!page || loaded.has(number)) fail('页码 ' + heading[1] + ' 不存在或重复。');
      cursor++;
      const pageMeta = metadata('AT-PAGE');
      if (!pageMeta || pageMeta.documentId !== page.documentId) fail('文档识别编号不匹配。');
      const seen = new Map();
      blanks();
      while (cursor < lines.length && !lines[cursor].startsWith('## ') &&
             !(format === 3 && lines[cursor].trimEnd() === '### 填写区')) {
        const blockHeading = /^### ([A-Za-z0-9][A-Za-z0-9_.-]{0,127})[ \t]*$/.exec(lines[cursor]);
        if (!blockHeading) fail('需要包含块编号的标题。');
        const id = blockHeading[1];
        if (seen.has(id)) fail('区块 ' + id + ' 重复。');
        cursor++;
        seen.set(id, format === 1 ? readLegacyBlock(id, page) : readBlock(id, page, number));
        blanks();
      }
      const missing = [...page.ocr.keys()].find(id => !seen.has(id));
      if (missing) fail('第 ' + number + ' 页缺少区块 ' + missing + '。');
      const fills = [];
      let strokes = [];
      if (format === 3) {
        expect('### 填写区', '缺少填写区标题。');
        blanks();
        const fillIds = new Set();
        while (cursor < lines.length && lines[cursor].trimEnd() !== '### 笔画') {
          const heading = /^#### ([A-Za-z0-9_.-]+)[ \t]*$/.exec(lines[cursor]);
          if (!heading) fail('缺少填写框编号或笔画标题。');
          const id = heading[1];
          cursor++;
          const info = metadata('AT-FILL');
          if (!info || typeof info !== 'object' || Array.isArray(info)) fail('填写框 ' + id + ' 的参数无效。');
          const fields = fillMetadata(info);
          const text = readText(fillHeading);
          const fill = {id, text};
          for (const [name, value] of Object.entries(fields)) if (value !== undefined) fill[name] = value;
          if (!validFill(fill, number, seen, fillIds)) fail('填写框 ' + id + ' 的编号、位置、样式或引用无效。');
          fillIds.add(id);
          fills.push(fill);
          blanks();
        }
        expect('### 笔画', '缺少笔画标题。');
        strokes = metadata('AT-STROKES');
        if (!validStrokes(strokes)) fail('第 ' + number + ' 页的笔画位置或样式无效。');
        strokes = strokeData(strokes);
        blanks();
      }
      loaded.set(number, {blocks: seen, fills, strokes});
    }
    if (loaded.size !== index.size) {
      const missing = [...index.keys()].find(number => !loaded.has(number));
      fail('缺少第 ' + missing + ' 页。');
    }
    return pages.map(page => {
      const {blocks: saved, fills, strokes} = loaded.get(page.number);
      const blocks = format === 1
        ? page.blocks.map(block => saved.get(block.id) ?? {...block, box: [...block.box]})
        : [...saved.values()];
      return {...page, blocks, fills, strokes};
    });
  }

  globalThis.ATMarkdown = Object.freeze({exportMarkdown, importMarkdown});
})();
