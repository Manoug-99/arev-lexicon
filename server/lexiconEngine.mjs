import fs from 'node:fs';
import path from 'node:path';
import {
  ARMENIAN_LOWER,
  armenianCompare,
  charLength,
  isSingleArmenianWord,
  letterCounts,
  lettersOnly,
  normalizeSearch,
  parseDescription,
  suggestAlgorithmicStem
} from './armenian.mjs';

const DATASET_FILES = {
  full: path.resolve('lexicon', 'full lexicon', 'nayiri-armenian-lexicon-2026-04-25-v3.json'),
  sample: path.resolve('lexicon', 'sample lexicon', 'nayiri-armenian-lexicon-2026-04-25-v3-sample.json')
};

const cache = new Map();

/**
 * Stream-parses a Nayiri JSON file without loading the entire 73MB AST into V8 heap.
 * Calls onLexeme(lexemeObj, byteStart, byteEnd) for each lexeme, and returns { metadata, inflections }.
 */
function streamParseNayiriFile(filePath, onLexeme) {
  const buf = fs.readFileSync(filePath); // 73MB Buffer (outside V8 JS heap)
  const len = buf.length;
  let pos = 0;

  const skipWs = () => {
    while (pos < len && (buf[pos] === 0x20 || buf[pos] === 0x0a || buf[pos] === 0x0d || buf[pos] === 0x09)) pos++;
  };

  const readString = () => {
    pos++; // skip opening "
    const start = pos;
    while (pos < len) {
      const b = buf[pos++];
      if (b === 0x5c) { // backslash
        pos++;
      } else if (b === 0x22) { // closing "
        return JSON.parse(buf.subarray(start - 1, pos).toString('utf8'));
      }
    }
    throw new Error('Unterminated string in JSON');
  };

  const skipValueAndGetEnd = () => {
    skipWs();
    const ch = buf[pos];
    if (ch === 0x22) { // string
      pos++;
      while (pos < len) {
        const b = buf[pos++];
        if (b === 0x5c) pos++;
        else if (b === 0x22) return pos;
      }
    } else if (ch === 0x7b || ch === 0x5b) { // { or [
      let depth = 0;
      let inStr = false;
      while (pos < len) {
        const b = buf[pos++];
        if (inStr) {
          if (b === 0x5c) pos++;
          else if (b === 0x22) inStr = false;
        } else {
          if (b === 0x22) inStr = true;
          else if (b === 0x7b || b === 0x5b) depth++;
          else if (b === 0x7d || b === 0x5d) {
            depth--;
            if (depth === 0) return pos;
          }
        }
      }
    } else {
      while (pos < len && buf[pos] !== 0x2c && buf[pos] !== 0x7d && buf[pos] !== 0x5d) pos++;
      return pos;
    }
    return pos;
  };

  let metadata = {};
  let inflections = [];

  skipWs();
  if (buf[pos] !== 0x7b) throw new Error('Expected top-level {');
  pos++;

  while (pos < len) {
    skipWs();
    if (buf[pos] === 0x7d) break;
    if (buf[pos] === 0x2c) { pos++; continue; }

    const key = readString();
    skipWs();
    if (buf[pos] === 0x3a) pos++; // :
    skipWs();

    if (key === 'lexemes') {
      if (buf[pos] !== 0x5b) throw new Error('Expected [ for lexemes');
      pos++;
      while (pos < len) {
        skipWs();
        if (buf[pos] === 0x5d) { pos++; break; }
        if (buf[pos] === 0x2c) { pos++; continue; }
        const itemStart = pos;
        const itemEnd = skipValueAndGetEnd();
        const lx = JSON.parse(buf.subarray(itemStart, itemEnd).toString('utf8'));
        onLexeme(lx, itemStart, itemEnd);
      }
    } else if (key === 'metadata') {
      const valStart = pos;
      const valEnd = skipValueAndGetEnd();
      metadata = JSON.parse(buf.subarray(valStart, valEnd).toString('utf8'));
    } else if (key === 'inflections') {
      const valStart = pos;
      const valEnd = skipValueAndGetEnd();
      inflections = JSON.parse(buf.subarray(valStart, valEnd).toString('utf8'));
    } else {
      skipValueAndGetEnd();
    }
  }

  return { metadata, inflections };
}

function buildDatasetIndex(key) {
  const filePath = DATASET_FILES[key];
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`Dataset file not found for key: ${key}`);
  }

  const t0 = performance.now();

  // Byte offsets for on-demand getLexemeDetail (saves ~300MB RAM)
  const lexemeOffsets = new Map(); // lexemeId -> [start, end]

  // Lemma-level structures (only ~8.5k items)
  const lemmas = [];
  const lemmaNormMap = new Map();
  const lemmaByExactWord = new Map();
  const lemmaByLength = new Map();
  const lemmaDupMap = new Map();

  // Compact WordForm-level structures (1M unique strings without 1M JS objects)
  const formWords = [];
  const formLemmaIdx = [];
  const formOcc = [];
  const formInfId = [];
  const formExactMap = new Map(); // exact string -> formIdx

  // Precomputed form stats during streaming so we don't need extra 1M-entry Maps
  let totalWordFormsRaw = 0;
  let duplicateWordFormOccurrences = 0;
  let formSumLen = 0;
  let formMinLen = Infinity;
  let formMaxLen = 0;
  let formSingleCount = 0;
  let formShortest = [];
  let formLongest = [];
  const formLengthDist = new Map();
  const formPosDist = new Map();
  const formLetterFreq = new Map();

  const { metadata, inflections } = streamParseNayiriFile(filePath, (lx, byteStart, byteEnd) => {
    lexemeOffsets.set(lx.lexemeId, [byteStart, byteEnd]);
    const { definition } = parseDescription(lx.description);
    const lxLemmas = Array.isArray(lx.lemmas) ? lx.lemmas : [];

    for (const lm of lxLemmas) {
      const word = lm.lemmaString || '';
      const norm = normalizeSearch(word);
      const lets = lettersOnly(word);
      const len = charLength(word);
      const single = isSingleArmenianWord(word);
      const wfs = Array.isArray(lm.wordForms) ? lm.wordForms : [];

      const lemmaIdx = lemmas.length;
      lemmas.push({
        idx: lemmaIdx,
        lexemeId: lx.lexemeId,
        lemmaId: lm.lemmaId || null,
        word,
        norm,
        letters: lets,
        length: len,
        isSingleWord: single,
        partOfSpeech: lm.partOfSpeech || null,
        lemmaType: lx.lemmaType || null,
        definition: definition || null,
        displayString: lm.lemmaDisplayString || null,
        numWordForms: lm.numWordForms ?? wfs.length,
        root: null
      });

      lemmaDupMap.set(word, (lemmaDupMap.get(word) || 0) + 1);
      if (!lemmaByExactWord.has(word)) lemmaByExactWord.set(word, []);
      lemmaByExactWord.get(word).push(lemmaIdx);

      if (!lemmaNormMap.has(norm)) lemmaNormMap.set(norm, []);
      lemmaNormMap.get(norm).push(lemmaIdx);

      if (!lemmaByLength.has(len)) lemmaByLength.set(len, []);
      lemmaByLength.get(len).push(lemmaIdx);

      for (let wi = 0; wi < wfs.length; wi++) {
        const wf = wfs[wi];
        const s = wf.s || '';
        if (!s) continue;
        totalWordFormsRaw++;

        let fIdx = formExactMap.get(s);
        if (fIdx === undefined) {
          fIdx = formWords.length;
          formWords.push(s);
          formLemmaIdx.push(lemmaIdx);
          formOcc.push(1);
          formInfId.push(wf.i || '');
          formExactMap.set(s, fIdx);

          const fLen = charLength(s);
          formSumLen += fLen;
          if (isSingleArmenianWord(s)) formSingleCount++;
          formLengthDist.set(fLen, (formLengthDist.get(fLen) || 0) + 1);
          if (lm.partOfSpeech) {
            formPosDist.set(lm.partOfSpeech, (formPosDist.get(lm.partOfSpeech) || 0) + 1);
          }
          if (fLen > 0) {
            if (fLen < formMinLen) { formMinLen = fLen; formShortest = [s]; }
            else if (fLen === formMinLen && formShortest.length < 10) formShortest.push(s);
            if (fLen > formMaxLen) { formMaxLen = fLen; formLongest = [s]; }
            else if (fLen === formMaxLen && formLongest.length < 10) formLongest.push(s);
          }
          for (const ch of lettersOnly(s)) {
            formLetterFreq.set(ch, (formLetterFreq.get(ch) || 0) + 1);
          }
        } else {
          duplicateWordFormOccurrences++;
          formOcc[fIdx]++;
        }
      }
    }
  });

  const inflectionsMap = new Map();
  for (const inf of inflections) {
    if (inf && inf.inflectionId) inflectionsMap.set(inf.inflectionId, inf);
  }

  const statsLemmas = computeScopeStats(lemmas, lemmas.length, lemmaDupMap);

  // Build forms stats from streamed accumulators
  const topFormDups = [];
  let dupFormGroups = 0;
  for (let i = 0; i < formOcc.length; i++) {
    if (formOcc[i] > 1) {
      dupFormGroups++;
      if (topFormDups.length < 500) topFormDups.push({ word: formWords[i], count: formOcc[i] });
    }
  }
  topFormDups.sort((a, b) => b.count - a.count);

  const totalFormLetters = Array.from(formLetterFreq.values()).reduce((a, b) => a + b, 0);
  const statsForms = {
    totalWords: totalWordFormsRaw,
    uniqueWords: formWords.length,
    singleWordCount: formSingleCount,
    avgWordLength: formWords.length > 0 ? Number((formSumLen / formWords.length).toFixed(2)) : 0,
    minLength: formMinLen === Infinity ? 0 : formMinLen,
    maxLength: formMaxLen,
    shortestWords: formShortest,
    longestWords: formLongest,
    lengthDistribution: Array.from(formLengthDist.entries()).sort((a, b) => a[0] - b[0]).map(([length, count]) => ({ length, count })),
    partOfSpeechDistribution: Array.from(formPosDist.entries()).sort((a, b) => b[1] - a[1]).map(([partOfSpeech, count]) => ({ partOfSpeech, count })),
    letterFrequencies: ARMENIAN_LOWER.map((ch) => {
      const count = formLetterFreq.get(ch) || 0;
      return { letter: ch, count, percentage: totalFormLetters > 0 ? Number(((count / totalFormLetters) * 100).toFixed(2)) : 0 };
    }),
    totalLetters: totalFormLetters,
    duplicateEntriesCount: duplicateWordFormOccurrences,
    duplicateGroupsCount: dupFormGroups,
    topDuplicates: topFormDups.slice(0, 100)
  };

  const elapsedMs = Math.round(performance.now() - t0);

  return {
    key,
    filePath,
    loadTimeMs: elapsedMs,
    metadata,
    inflectionsMap,
    lexemeOffsets,
    lemmas,
    lemmaNormMap,
    lemmaByExactWord,
    lemmaByLength,
    lemmaDupMap,
    formWords,
    formLemmaIdx: Int32Array.from(formLemmaIdx),
    formOcc: Uint32Array.from(formOcc),
    formInfId,
    formExactMap,
    totalWordFormsRaw,
    duplicateWordFormOccurrences,
    stats: {
      lemmas: statsLemmas,
      forms: statsForms
    }
  };
}

function computeScopeStats(items, totalRaw, dupMap) {
  const uniqueCount = dupMap.size;
  let duplicateEntriesCount = 0;
  const duplicateWords = [];
  for (const [w, count] of dupMap.entries()) {
    if (count > 1) {
      duplicateEntriesCount += count - 1;
      duplicateWords.push({ word: w, count });
    }
  }
  duplicateWords.sort((a, b) => b.count - a.count);

  let sumLen = 0;
  let minLen = Infinity;
  let maxLen = 0;
  let shortestWords = [];
  let longestWords = [];
  const lengthDist = new Map();
  const posDist = new Map();
  const letterFreq = new Map();
  let singleWordCount = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const l = it.length;
    sumLen += l;
    if (it.isSingleWord) singleWordCount++;
    lengthDist.set(l, (lengthDist.get(l) || 0) + 1);
    if (it.partOfSpeech) posDist.set(it.partOfSpeech, (posDist.get(it.partOfSpeech) || 0) + 1);
    if (l > 0) {
      if (l < minLen) { minLen = l; shortestWords = [it.word]; }
      else if (l === minLen && shortestWords.length < 10 && !shortestWords.includes(it.word)) shortestWords.push(it.word);
      if (l > maxLen) { maxLen = l; longestWords = [it.word]; }
      else if (l === maxLen && longestWords.length < 10 && !longestWords.includes(it.word)) longestWords.push(it.word);
    }
    for (const ch of it.letters) letterFreq.set(ch, (letterFreq.get(ch) || 0) + 1);
  }

  const totalLetters = Array.from(letterFreq.values()).reduce((a, b) => a + b, 0);
  return {
    totalWords: totalRaw,
    uniqueWords: uniqueCount,
    singleWordCount,
    avgWordLength: items.length > 0 ? Number((sumLen / items.length).toFixed(2)) : 0,
    minLength: minLen === Infinity ? 0 : minLen,
    maxLength: maxLen,
    shortestWords,
    longestWords,
    lengthDistribution: Array.from(lengthDist.entries()).sort((a, b) => a[0] - b[0]).map(([length, count]) => ({ length, count })),
    partOfSpeechDistribution: Array.from(posDist.entries()).sort((a, b) => b[1] - a[1]).map(([partOfSpeech, count]) => ({ partOfSpeech, count })),
    letterFrequencies: ARMENIAN_LOWER.map((ch) => {
      const count = letterFreq.get(ch) || 0;
      return { letter: ch, count, percentage: totalLetters > 0 ? Number(((count / totalLetters) * 100).toFixed(2)) : 0 };
    }),
    totalLetters,
    duplicateEntriesCount,
    duplicateGroupsCount: duplicateWords.length,
    topDuplicates: duplicateWords.slice(0, 100)
  };
}

export function getDataset(key = 'full') {
  const safeKey = key === 'sample' ? 'sample' : 'full';
  if (!cache.has(safeKey)) {
    cache.set(safeKey, buildDatasetIndex(safeKey));
  }
  return cache.get(safeKey);
}

export function preloadDefaultDataset() {
  return getDataset('full');
}

function getFormItem(ds, fIdx) {
  const word = ds.formWords[fIdx];
  const lm = ds.lemmas[ds.formLemmaIdx[fIdx]];
  const infId = ds.formInfId[fIdx] || null;
  const inf = infId ? ds.inflectionsMap.get(infId) : null;
  return {
    word,
    norm: normalizeSearch(word),
    letters: lettersOnly(word),
    length: charLength(word),
    isSingleWord: isSingleArmenianWord(word),
    lexemeId: lm.lexemeId,
    lemmaId: lm.lemmaId,
    partOfSpeech: lm.partOfSpeech,
    lemmaType: lm.lemmaType,
    definition: lm.definition,
    root: null,
    rootVerified: false,
    grammaticalInfo: inf ? inf.displayName?.en || inf.inflectionId : lm.partOfSpeech,
    grammaticalInfoHy: inf ? inf.displayName?.hy || null : null,
    occurrences: ds.formOcc[fIdx] || 1
  };
}

function formatLemmaItem(ds, lm) {
  return {
    word: lm.word,
    length: lm.length,
    isSingleWord: lm.isSingleWord,
    lexemeId: lm.lexemeId,
    lemmaId: lm.lemmaId,
    partOfSpeech: lm.partOfSpeech,
    lemmaType: lm.lemmaType,
    definition: lm.definition,
    root: null,
    rootVerified: false,
    grammaticalInfo: lm.partOfSpeech,
    grammaticalInfoHy: null,
    occurrences: 1
  };
}

function iterateScope(ds, scope, cb) {
  if (scope === 'forms') {
    const n = ds.formWords.length;
    for (let i = 0; i < n; i++) {
      const word = ds.formWords[i];
      const lm = ds.lemmas[ds.formLemmaIdx[i]];
      if (cb(i, word, normalizeSearch(word), lettersOnly(word), charLength(word), isSingleArmenianWord(word), lm.partOfSpeech) === false) break;
    }
  } else {
    const n = ds.lemmas.length;
    for (let i = 0; i < n; i++) {
      const lm = ds.lemmas[i];
      if (cb(i, lm.word, lm.norm, lm.letters, lm.length, lm.isSingleWord, lm.partOfSpeech) === false) break;
    }
  }
}

function compileWildcardPattern(pattern, anchored = true) {
  const chars = Array.from(pattern);
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '?' || ch === '_') {
      out += '[^\\u0001]';
    } else if (ch === '*') {
      out += '.*';
    } else if (ch === '[') {
      const closeIdx = chars.indexOf(']', i + 1);
      if (closeIdx !== -1) {
        const inner = chars.slice(i + 1, closeIdx).join('');
        out += `[${inner}]`;
        i = closeIdx;
      } else {
        out += '\\[';
      }
    } else {
      out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(anchored ? `^${out}$` : out, 'u');
}

function compileExcludePattern(pattern) {
  const literal = pattern.trim();
  if (!literal) return null;
  const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped, 'gu');
}

function maskExcludedMatches(norm, compiledExcludes) {
  if (!compiledExcludes.length) return norm;
  let masked = norm;
  for (const exRe of compiledExcludes) {
    exRe.lastIndex = 0;
    masked = masked.replace(exRe, (m) => '\u0001'.repeat(m.length));
  }
  return masked;
}

function buildPatternRegex(pattern) {
  return compileWildcardPattern(pattern, true);
}

function buildPartialRegex(pattern) {
  return compileWildcardPattern(pattern, false);
}

export function searchWords(datasetKey, params = {}) {
  const ds = getDataset(datasetKey);
  const scope = params.scope === 'forms' ? 'forms' : 'lemmas';

  const query = normalizeSearch(params.query || '');
  const matchMode = params.matchMode || 'partial';
  const singleWordOnly = Boolean(params.singleWordOnly);
  const exactLength = params.exactLength ? Number(params.exactLength) : null;
  const minLength = params.minLength ? Number(params.minLength) : null;
  const maxLength = params.maxLength ? Number(params.maxLength) : null;
  const firstLetter = normalizeSearch(params.firstLetter || '');
  const lastLetter = normalizeSearch(params.lastLetter || '');
  const requiredLetters = Array.from(lettersOnly(params.requiredLetters || ''));
  const excludedLetters = Array.from(lettersOnly(params.excludedLetters || ''));
  const includePattern = normalizeSearch(params.includePattern || '');
  const excludePattern = normalizeSearch(params.excludePattern || '');
  const partOfSpeech = params.partOfSpeech || '';
  const positions = Array.isArray(params.positions) ? params.positions : [];
  const patternStr = normalizeSearch(params.pattern || '');

  const patternRe = patternStr ? buildPatternRegex(patternStr) : null;
  const queryPatRe = matchMode === 'pattern' && query ? buildPatternRegex(query) : null;
  const includeRe = includePattern ? buildPartialRegex(includePattern) : null;
  const excludeRe = excludePattern ? buildPartialRegex(excludePattern) : null;

  const matched = [];
  const seenWords = new Set();
  const dedup = Boolean(params.dedup);

  const testAndPush = (idx, word, norm, lets, len, single, pos) => {
    if (singleWordOnly && !single) return;
    if (partOfSpeech && pos !== partOfSpeech) return;
    if (exactLength !== null && len !== exactLength) return;
    if (minLength !== null && len < minLength) return;
    if (maxLength !== null && len > maxLength) return;

    if (query) {
      if (matchMode === 'exact' && norm !== query) return;
      if ((matchMode === 'partial' || matchMode === 'contains') && !norm.includes(query)) return;
      if (matchMode === 'startsWith' && !norm.startsWith(query)) return;
      if (matchMode === 'endsWith' && !norm.endsWith(query)) return;
      if (queryPatRe && !queryPatRe.test(norm)) return;
    }

    if (patternRe && !patternRe.test(norm)) return;
    if (includeRe && !includeRe.test(norm)) return;
    if (excludeRe && excludeRe.test(norm)) return;

    if (firstLetter || lastLetter || positions.length > 0) {
      const chars = Array.from(norm);
      if (firstLetter && chars[0] !== firstLetter) return;
      if (lastLetter && chars[chars.length - 1] !== lastLetter) return;
      for (const cond of positions) {
        const p = Number(cond.position) - 1;
        const l = normalizeSearch(cond.letter || '');
        if (!l || p < 0) continue;
        if (cond.negate ? chars[p] === l : chars[p] !== l) return;
      }
    }

    for (const rl of requiredLetters) if (!lets.includes(rl)) return;
    for (const el of excludedLetters) if (lets.includes(el)) return;

    if (dedup) {
      if (seenWords.has(norm)) return;
      seenWords.add(norm);
    }

    matched.push({
      idx,
      word,
      len,
      pos,
      rank: query ? (norm === query ? 0 : norm.startsWith(query) ? 1 : 2) : 0
    });
  };

  if (scope === 'lemmas' && exactLength !== null && !Number.isNaN(exactLength)) {
    const bucket = ds.lemmaByLength.get(exactLength) || [];
    for (const idx of bucket) {
      const lm = ds.lemmas[idx];
      testAndPush(idx, lm.word, lm.norm, lm.letters, lm.length, lm.isSingleWord, lm.partOfSpeech);
    }
  } else if (scope === 'lemmas' && matchMode === 'exact' && query) {
    const bucket = ds.lemmaNormMap.get(query) || [];
    for (const idx of bucket) {
      const lm = ds.lemmas[idx];
      testAndPush(idx, lm.word, lm.norm, lm.letters, lm.length, lm.isSingleWord, lm.partOfSpeech);
    }
  } else {
    iterateScope(ds, scope, testAndPush);
  }

  const sortBy = params.sortBy || 'alpha';
  const sortDir = params.sortDir === 'desc' ? -1 : 1;
  matched.sort((a, b) => {
    if (query && sortBy === 'alpha' && a.rank !== b.rank) {
      return a.rank - b.rank;
    }
    if (sortBy === 'length') {
      const diff = a.len - b.len;
      return diff !== 0 ? diff * sortDir : armenianCompare(a.word, b.word);
    }
    if (sortBy === 'pos') {
      const diff = (a.pos || '').localeCompare(b.pos || '');
      return diff !== 0 ? diff * sortDir : armenianCompare(a.word, b.word);
    }
    return armenianCompare(a.word, b.word) * sortDir;
  });

  const total = matched.length;
  const unlimited = Boolean(params.unlimited) || Number(params.pageSize) === 0;
  const page = unlimited ? 1 : Math.max(1, Number(params.page) || 1);
  const pageSize = unlimited ? Math.max(1, total) : Math.max(1, Number(params.pageSize) || 50);
  const start = (page - 1) * pageSize;
  const slice = unlimited ? matched : matched.slice(start, start + pageSize);

  return {
    total,
    page,
    pageSize,
    totalPages: unlimited ? 1 : Math.ceil(total / pageSize),
    unlimited,
    results: slice.map((m) => (scope === 'forms' ? getFormItem(ds, m.idx) : formatLemmaItem(ds, ds.lemmas[m.idx])))
  };
}

export function searchPatterns(datasetKey, { patterns = [], excludePatterns = [], scope = 'lemmas', singleWordOnly = true, partOfSpeech = '', limit = 200, unlimited = false } = {}) {
  const ds = getDataset(datasetKey);
  const cleanPatterns = patterns.map((p) => normalizeSearch(p)).filter(Boolean);
  if (cleanPatterns.length === 0) return { total: 0, results: [], byPattern: {} };

  const compiledExcludes = (Array.isArray(excludePatterns) ? excludePatterns : [])
    .map((p) => normalizeSearch(p))
    .filter(Boolean)
    .map((p) => compileExcludePattern(p))
    .filter(Boolean);

  const maxResults = unlimited || Number(limit) === 0 ? Infinity : Math.max(1, Number(limit) || 200);
  const compiled = cleanPatterns.map((pat) => ({
    pat,
    re: buildPatternRegex(pat),
    matches: []
  }));

  const seen = new Set();
  const combined = [];

  iterateScope(ds, scope, (idx, word, norm, _lets, _len, single, pos) => {
    if (singleWordOnly && !single) return;
    if (partOfSpeech && pos !== partOfSpeech) return;
    const testStr = maskExcludedMatches(norm, compiledExcludes);
    for (const c of compiled) {
      if (c.re.test(testStr)) {
        c.matches.push(word);
        if (!seen.has(word) && combined.length < maxResults) {
          seen.add(word);
          const formatted = scope === 'forms' ? getFormItem(ds, idx) : formatLemmaItem(ds, ds.lemmas[idx]);
          combined.push({ ...formatted, matchedPattern: c.pat });
        }
      }
    }
  });

  const byPattern = {};
  for (const c of compiled) {
    byPattern[c.pat] = { count: c.matches.length, sample: c.matches.slice(0, 50) };
  }

  return { total: combined.length, results: combined, byPattern };
}

function canFormFromCounts(wordLetters, availableCounts) {
  const needed = new Map();
  for (const ch of Array.from(wordLetters)) {
    const next = (needed.get(ch) || 0) + 1;
    if (next > (availableCounts.get(ch) || 0)) return false;
    needed.set(ch, next);
  }
  return true;
}

export function findSubwords(datasetKey, { word = '', minLength = 2, maxLength = 20, scope = 'lemmas', contiguousOnly = false } = {}) {
  const ds = getDataset(datasetKey);
  const norm = lettersOnly(word);
  const chars = Array.from(norm);
  if (chars.length < 2) return { input: word, total: 0, results: [] };

  const foundMap = new Map();

  // Build quick lookup if lemmas, or check formExactMap if forms
  for (let start = 0; start < chars.length; start++) {
    for (let end = start + minLength; end <= Math.min(chars.length, start + maxLength); end++) {
      const sub = chars.slice(start, end).join('');
      if (sub === norm) continue;

      let formatted = null;
      if (scope === 'lemmas') {
        const hits = ds.lemmaNormMap.get(sub);
        if (hits && hits.length > 0) formatted = formatLemmaItem(ds, ds.lemmas[hits[0]]);
      } else {
        const fIdx = ds.formExactMap.get(sub);
        if (fIdx !== undefined) formatted = getFormItem(ds, fIdx);
      }

      if (formatted) {
        if (!foundMap.has(sub)) {
          foundMap.set(sub, { ...formatted, positions: [{ start: start + 1, end }] });
        } else {
          foundMap.get(sub).positions.push({ start: start + 1, end });
        }
      }
    }
  }

  if (!contiguousOnly) {
    const inputCounts = letterCounts(norm);
    iterateScope(ds, scope, (idx, _w, itNorm, itLets, itLen, single) => {
      if (!single || itLen < minLength || itLen > Math.min(chars.length - 1, maxLength)) return;
      if (itNorm === norm || foundMap.has(itNorm)) return;
      if (canFormFromCounts(itLets, inputCounts)) {
        const formatted = scope === 'forms' ? getFormItem(ds, idx) : formatLemmaItem(ds, ds.lemmas[idx]);
        foundMap.set(itNorm, { ...formatted, positions: [] });
      }
    });
  }

  const results = Array.from(foundMap.values()).sort((a, b) => {
    const aContig = a.positions.length > 0 ? 1 : 0;
    const bContig = b.positions.length > 0 ? 1 : 0;
    if (aContig !== bContig) return bContig - aContig;
    if (b.length !== a.length) return b.length - a.length;
    return armenianCompare(a.word, b.word);
  });

  return { input: word, total: results.length, results };
}

export function findAnagrams(datasetKey, { letters = '', mode = 'exact', minLength = 2, maxLength = 20, partOfSpeech = '', scope = 'lemmas', limit = 300, unlimited = false } = {}) {
  const ds = getDataset(datasetKey);
  const clean = lettersOnly(letters);
  const inputLen = charLength(clean);
  if (inputLen === 0) return { letters, total: 0, results: [] };

  const maxResults = unlimited || Number(limit) === 0 ? Infinity : Math.max(1, Number(limit) || 300);
  const inputCounts = letterCounts(clean);
  const minL = mode === 'exact' ? inputLen : Math.max(1, Number(minLength) || 2);
  const maxL = mode === 'exact' ? inputLen : Math.min(inputLen, Number(maxLength) || inputLen);

  const results = [];
  const seen = new Set();

  iterateScope(ds, scope, (idx, _w, itNorm, itLets, itLen, single, pos) => {
    if (!single || itLen < minL || itLen > maxL || seen.has(itNorm)) return;
    if (partOfSpeech && pos !== partOfSpeech) return;
    if (canFormFromCounts(itLets, inputCounts)) {
      seen.add(itNorm);
      results.push(scope === 'forms' ? getFormItem(ds, idx) : formatLemmaItem(ds, ds.lemmas[idx]));
      if (results.length >= maxResults) return false;
    }
  });

  results.sort((a, b) => (b.length - a.length) || armenianCompare(a.word, b.word));
  return { letters: clean, mode, total: results.length, results };
}

export function validateWordList(datasetKey, { words = [], scope = 'lemmas' } = {}) {
  const ds = getDataset(datasetKey);
  const seenCounts = new Map();
  const valid = [];
  const invalid = [];
  const duplicates = [];
  const spellingMismatches = [];
  const cleanList = [];
  const seenClean = new Set();
  const stemGroups = new Map();

  for (let i = 0; i < words.length; i++) {
    const raw = (words[i] || '').trim();
    if (!raw) continue;
    const norm = normalizeSearch(raw);
    const len = charLength(raw);
    const occ = (seenCounts.get(norm) || 0) + 1;
    seenCounts.set(norm, occ);
    if (occ > 1) duplicates.push({ word: raw, normalized: norm, length: len, line: i + 1, occurrence: occ });

    let exactItem = null;

    if (scope === 'forms') {
      const lower = raw.normalize('NFC').toLowerCase();
      const cap = lower ? lower.charAt(0).toUpperCase() + lower.slice(1) : '';
      const fIdx = ds.formExactMap.get(raw)
        ?? ds.formExactMap.get(lower)
        ?? ds.formExactMap.get(cap)
        ?? ds.formExactMap.get(norm);
      if (fIdx !== undefined) exactItem = getFormItem(ds, fIdx);
    } else {
      const exactHits = ds.lemmaByExactWord.get(raw);
      if (exactHits && exactHits.length > 0) {
        exactItem = formatLemmaItem(ds, ds.lemmas[exactHits[0]]);
      } else {
        const normHits = ds.lemmaNormMap.get(norm);
        if (normHits && normHits.length > 0) {
          exactItem = formatLemmaItem(ds, ds.lemmas[normHits[0]]);
        }
      }
    }

    if (exactItem) {
      const stemInfo = suggestAlgorithmicStem(raw);
      if (!stemGroups.has(stemInfo.suggestedStem)) stemGroups.set(stemInfo.suggestedStem, []);
      stemGroups.get(stemInfo.suggestedStem).push(raw);
      valid.push({
        word: raw,
        length: len,
        line: i + 1,
        partOfSpeech: exactItem.partOfSpeech,
        definition: exactItem.definition,
        root: null,
        suggestedStem: stemInfo.suggestedStem
      });
      if (!seenClean.has(norm)) { seenClean.add(norm); cleanList.push(raw); }
    } else {
      invalid.push({ word: raw, length: len, line: i + 1, suggestion: null });
    }
  }

  const repeatedSuggestedStems = Array.from(stemGroups.entries())
    .filter(([, list]) => list.length > 1)
    .map(([stem, list]) => ({ stem, words: list, note: 'Algorithmic stem grouping (dataset has no verified roots)' }));

  return {
    totalInput: words.filter((w) => (w || '').trim()).length,
    validCount: valid.length,
    invalidCount: invalid.length,
    duplicateCount: duplicates.length,
    spellingMismatchCount: spellingMismatches.length,
    valid,
    invalid,
    duplicates,
    spellingMismatches,
    repeatedSuggestedStems,
    cleanList
  };
}

export function exploreRoot(datasetKey, { query = '' } = {}) {
  const ds = getDataset(datasetKey);
  const norm = normalizeSearch(query);

  if (!norm) {
    const groups = new Map();
    for (const lm of ds.lemmas) {
      const { suggestedStem } = suggestAlgorithmicStem(lm.word);
      if (suggestedStem.length < 2) continue;
      if (!groups.has(suggestedStem)) groups.set(suggestedStem, []);
      groups.get(suggestedStem).push(lm);
    }
    const topGroups = Array.from(groups.entries())
      .filter(([, arr]) => arr.length >= 2)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 60)
      .map(([stem, arr]) => ({
        suggestedStem: stem,
        verified: false,
        count: arr.length,
        words: arr.slice(0, 20).map((lm) => formatLemmaItem(ds, lm))
      }));

    return {
      datasetHasVerifiedRoots: false,
      notice: 'The active dataset does not contain a verified root field. Algorithmic stem groupings below are heuristic suggestions only.',
      groups: topGroups
    };
  }

  const stemInfo = suggestAlgorithmicStem(norm);
  const stem = stemInfo.suggestedStem;
  const exactHits = (ds.lemmaNormMap.get(norm) || []).map((idx) => formatLemmaItem(ds, ds.lemmas[idx]));
  const derivatives = [];
  if (stem.length >= 2) {
    for (const lm of ds.lemmas) {
      if (lm.letters.includes(stem)) {
        const lmStem = suggestAlgorithmicStem(lm.word).suggestedStem;
        derivatives.push({
          ...formatLemmaItem(ds, lm),
          suggestedStem: lmStem,
          sameSuggestedStem: lmStem === stem
        });
        if (derivatives.length >= 200) break;
      }
    }
  }

  return {
    query,
    datasetHasVerifiedRoots: false,
    verifiedRoot: null,
    algorithmicAnalysis: stemInfo,
    notice: 'No verified root in dataset. Showing algorithmically suggested stem and potential derivatives containing that stem.',
    exactMatches: exactHits,
    derivatives
  };
}

export function getRandomWords(datasetKey, { count = 10, minLength = 2, maxLength = 30, partOfSpeech = '', scope = 'lemmas', unlimited = false } = {}) {
  const ds = getDataset(datasetKey);
  const pool = [];
  const minL = Number(minLength) || 1;
  const maxL = Number(maxLength) || 100;

  iterateScope(ds, scope, (idx, _w, _n, _l, len, single, pos) => {
    if (!single || len < minL || len > maxL) return;
    if (partOfSpeech && pos !== partOfSpeech) return;
    pool.push(idx);
  });

  const requested = Math.max(1, Number(count) || 10);
  const n = unlimited ? Math.min(requested, pool.length) : Math.min(requested, pool.length, 200);
  const chosen = [];
  const used = new Set();
  while (chosen.length < n && used.size < pool.length) {
    const pick = Math.floor(Math.random() * pool.length);
    if (!used.has(pick)) {
      used.add(pick);
      const idx = pool[pick];
      chosen.push(scope === 'forms' ? getFormItem(ds, idx) : formatLemmaItem(ds, ds.lemmas[idx]));
    }
  }
  return { totalPool: pool.length, results: chosen };
}

export function browseAlphabetical(datasetKey, { letter = 'ա', partOfSpeech = '', dedup = false, scope = 'lemmas', page = 1, pageSize = 60, unlimited = false } = {}) {
  const ds = getDataset(datasetKey);
  const target = normalizeSearch(letter);

  const matched = [];
  const seen = new Set();
  iterateScope(ds, scope, (idx, word, norm, _l, _len, _s, pos) => {
    if (partOfSpeech && pos !== partOfSpeech) return;
    if (norm.startsWith(target)) {
      if (dedup) {
        if (seen.has(norm)) return;
        seen.add(norm);
      }
      matched.push({ idx, word });
    }
  });
  matched.sort((a, b) => armenianCompare(a.word, b.word));

  const isUnlimited = Boolean(unlimited) || Number(pageSize) === 0;
  const p = isUnlimited ? 1 : Math.max(1, Number(page) || 1);
  const ps = isUnlimited ? Math.max(1, matched.length) : Math.max(1, Number(pageSize) || 60);
  const start = (p - 1) * ps;
  const slice = isUnlimited ? matched : matched.slice(start, start + ps);

  return {
    letter: target,
    total: matched.length,
    page: p,
    pageSize: ps,
    totalPages: isUnlimited ? 1 : Math.ceil(matched.length / ps),
    results: slice.map((m) => (scope === 'forms' ? getFormItem(ds, m.idx) : formatLemmaItem(ds, ds.lemmas[m.idx])))
  };
}

export function getLexemeDetail(datasetKey, lexemeId) {
  const ds = getDataset(datasetKey);
  const range = ds.lexemeOffsets.get(lexemeId);
  if (!range) return null;

  const [start, end] = range;
  const fd = fs.openSync(ds.filePath, 'r');
  try {
    const len = end - start;
    const buf = Buffer.allocUnsafe(len);
    fs.readSync(fd, buf, 0, len, start);
    const lx = JSON.parse(buf.toString('utf8'));
    const { definition } = parseDescription(lx.description);

    return {
      lexemeId: lx.lexemeId,
      description: lx.description,
      definition,
      lemmaType: lx.lemmaType,
      root: null,
      lemmas: (lx.lemmas || []).map((lm) => ({
        lemmaId: lm.lemmaId,
        lemmaString: lm.lemmaString,
        lemmaDisplayString: lm.lemmaDisplayString || null,
        partOfSpeech: lm.partOfSpeech,
        numWordForms: lm.numWordForms,
        wordForms: (lm.wordForms || []).slice(0, 200).map((wf) => {
          const inf = ds.inflectionsMap.get(wf.i);
          return {
            word: wf.s,
            inflectionId: wf.i,
            grammaticalEn: inf?.displayName?.en || null,
            grammaticalHy: inf?.displayName?.hy || null
          };
        })
      }))
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function compareWordLists({ listA = [], listB = [] } = {}) {
  const setA = new Set(listA.map((w) => w.trim()).filter(Boolean));
  const setB = new Set(listB.map((w) => w.trim()).filter(Boolean));
  const shared = [];
  const onlyA = [];
  const onlyB = [];
  for (const w of setA) {
    if (setB.has(w)) shared.push(w);
    else onlyA.push(w);
  }
  for (const w of setB) {
    if (!setA.has(w)) onlyB.push(w);
  }
  shared.sort(armenianCompare);
  onlyA.sort(armenianCompare);
  onlyB.sort(armenianCompare);
  return { countA: setA.size, countB: setB.size, sharedCount: shared.length, onlyACount: onlyA.length, onlyBCount: onlyB.length, shared, onlyA, onlyB };
}

export function compareDatasets() {
  const full = getDataset('full');
  const sample = getDataset('sample');
  const fullWords = new Set(full.lemmaByExactWord.keys());
  const sampleWords = new Set(sample.lemmaByExactWord.keys());

  const shared = [];
  const exclusiveToSample = [];
  let exclusiveToFullCount = 0;
  const exclusiveToFullSample = [];

  for (const w of sampleWords) {
    if (fullWords.has(w)) shared.push(w);
    else exclusiveToSample.push(w);
  }
  for (const w of fullWords) {
    if (!sampleWords.has(w)) {
      exclusiveToFullCount++;
      if (exclusiveToFullSample.length < 100) exclusiveToFullSample.push(w);
    }
  }
  shared.sort(armenianCompare);
  exclusiveToSample.sort(armenianCompare);

  let sharedFormsCount = 0;
  let sampleOnlyFormsCount = 0;
  for (const f of sample.formExactMap.keys()) {
    if (full.formExactMap.has(f)) sharedFormsCount++;
    else sampleOnlyFormsCount++;
  }

  return {
    fullMetadata: full.metadata,
    sampleMetadata: sample.metadata,
    lemmas: {
      fullUnique: fullWords.size,
      sampleUnique: sampleWords.size,
      sharedCount: shared.length,
      exclusiveToSampleCount: exclusiveToSample.length,
      exclusiveToFullCount,
      shared,
      exclusiveToSample,
      exclusiveToFullSample
    },
    wordForms: {
      fullUnique: full.formWords.length,
      sampleUnique: sample.formWords.length,
      sharedFromSampleCount: sharedFormsCount,
      exclusiveToSampleCount: sampleOnlyFormsCount
    },
    duplicates: {
      fullLemmaDuplicates: full.stats.lemmas.duplicateEntriesCount,
      sampleLemmaDuplicates: sample.stats.lemmas.duplicateEntriesCount,
      fullFormDuplicates: full.stats.forms.duplicateEntriesCount,
      sampleFormDuplicates: sample.stats.forms.duplicateEntriesCount
    }
  };
}
