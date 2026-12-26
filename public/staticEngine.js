import {
  ARMENIAN_LOWER,
  ARMENIAN_UPPER,
  armenianCompare,
  charLength,
  isSingleArmenianWord,
  letterCounts,
  lettersOnly,
  normalizeSearch,
  suggestAlgorithmicStem
} from './armenian.js';

const lemmaCache = new Map(); // key -> { metadata, inflections, stats, lemmas, lemmaNormMap, lemmaByExactWord, lemmaByLength }
const formsCache = new Map(); // key -> { formWords, formLemmaIdx, formOcc, formInfId, formExactMap }
const shardCache = new Map(); // bucket -> object

const OVERRIDES_KEY = 'arev_admin_overrides_v1';

export function getAdminOverrides() {
  try {
    const raw = localStorage.getItem(OVERRIDES_KEY);
    if (!raw) return { added: [], edited: {}, deleted: [] };
    const parsed = JSON.parse(raw);
    return {
      added: Array.isArray(parsed.added) ? parsed.added : [],
      edited: parsed.edited && typeof parsed.edited === 'object' ? parsed.edited : {},
      deleted: Array.isArray(parsed.deleted) ? parsed.deleted : []
    };
  } catch {
    return { added: [], edited: {}, deleted: [] };
  }
}

export function saveAdminOverrides(overrides) {
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(overrides));
  lemmaCache.clear();
}

let progressListener = null;

export function setProgressListener(fn) {
  progressListener = fn;
}

function emitProgress(info) {
  if (progressListener) progressListener(info);
}

async function fetchTextWithProgress(url, label) {
  emitProgress({ phase: 'downloading', label, loaded: 0, total: 0, percent: 0 });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url} (${res.status})`);

  const encoding = (res.headers.get('content-encoding') || '').toLowerCase();
  const isCompressed = encoding === 'gzip' || encoding === 'br' || encoding === 'deflate';
  const totalHeader = res.headers.get('content-length');
  let total = !isCompressed && totalHeader ? Number(totalHeader) : 0;

  if (!res.body) {
    const text = await res.text();
    emitProgress({ phase: 'indexing', label, loaded: text.length, total: text.length, percent: 100 });
    return text;
  }

  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    // If server stripped Content-Encoding or compressed size < decompressed bytes, avoid showing x > y
    if (total > 0 && loaded > total) total = 0;
    const percent = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : null;
    emitProgress({ phase: 'downloading', label, loaded, total, percent });
  }

  emitProgress({ phase: 'indexing', label, loaded, total: total || loaded, percent: 100 });
  const all = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(all);
}

export async function loadCustomDatasetJson(jsonText, filename = 'custom-dataset.json') {
  const parsed = JSON.parse(jsonText);
  let rawRows = [];
  let metadata = { version: filename, attribution: `Custom Dataset (${filename})` };
  let inflections = {};

  if (Array.isArray(parsed)) {
    // Simple array of strings or objects
    rawRows = parsed.map((item, idx) => {
      if (typeof item === 'string') {
        return [`C_${idx}`, `C_${idx}`, item.trim(), null, null, null, null, 1];
      }
      const w = (item.word || item.lemmaString || '').trim();
      return [
        item.lexemeId || `C_${idx}`,
        item.lemmaId || `C_${idx}`,
        w,
        item.partOfSpeech || null,
        item.lemmaType || null,
        item.definition || null,
        item.displayString || null,
        item.numWordForms || 1
      ];
    }).filter((r) => r[2]);
  } else if (parsed && Array.isArray(parsed.lemmas)) {
    // Compact static-lemmas format
    metadata = parsed.metadata || metadata;
    inflections = parsed.inflections || {};
    rawRows = parsed.lemmas;
  } else if (parsed && Array.isArray(parsed.lexemes)) {
    // Full Nayiri-style lexemes format
    metadata = parsed.metadata || metadata;
    if (Array.isArray(parsed.inflections)) {
      for (const inf of parsed.inflections) {
        if (inf?.inflectionId) inflections[inf.inflectionId] = inf.displayName || { en: inf.inflectionId, hy: '' };
      }
    }
    for (const lx of parsed.lexemes) {
      const desc = lx.description || '';
      const pIdx = desc.indexOf('(');
      let def = pIdx !== -1 ? desc.slice(pIdx + 1).trim() : null;
      if (def && def.endsWith(')')) def = def.slice(0, -1).trim();
      for (const lm of lx.lemmas || []) {
        rawRows.push([
          lx.lexemeId,
          lm.lemmaId || lx.lexemeId,
          lm.lemmaString || '',
          lm.partOfSpeech || null,
          lx.lemmaType || null,
          def || null,
          lm.lemmaDisplayString || null,
          lm.numWordForms ?? (lm.wordForms?.length || 1)
        ]);
      }
    }
  } else {
    throw new Error('Unsupported JSON format. Expected { lexemes }, { lemmas }, or a word array.');
  }

  const lemmas = [];
  const lemmaNormMap = new Map();
  const lemmaByExactWord = new Map();
  const lemmaByLength = new Map();
  const dupMap = new Map();
  const lengthDist = new Map();
  const posDist = new Map();
  const letterFreq = new Map();
  let sumLen = 0, minLen = Infinity, maxLen = 0, singleWordCount = 0;
  let shortestWords = [], longestWords = [];

  for (let i = 0; i < rawRows.length; i++) {
    const [lexemeId, lemmaId, word, partOfSpeech, lemmaType, definition, displayString, numWordForms] = rawRows[i];
    const norm = normalizeSearch(word);
    const lets = lettersOnly(word);
    const len = charLength(word);
    const single = isSingleArmenianWord(word);

    lemmas.push({
      idx: i, lexemeId, lemmaId, word, norm, letters: lets, length: len,
      isSingleWord: single, partOfSpeech, lemmaType, definition, displayString, numWordForms, root: null
    });

    dupMap.set(word, (dupMap.get(word) || 0) + 1);
    if (!lemmaByExactWord.has(word)) lemmaByExactWord.set(word, []);
    lemmaByExactWord.get(word).push(i);
    if (!lemmaNormMap.has(norm)) lemmaNormMap.set(norm, []);
    lemmaNormMap.get(norm).push(i);
    if (!lemmaByLength.has(len)) lemmaByLength.set(len, []);
    lemmaByLength.get(len).push(i);

    sumLen += len;
    if (single) singleWordCount++;
    lengthDist.set(len, (lengthDist.get(len) || 0) + 1);
    if (partOfSpeech) posDist.set(partOfSpeech, (posDist.get(partOfSpeech) || 0) + 1);
    if (len > 0) {
      if (len < minLen) { minLen = len; shortestWords = [word]; }
      else if (len === minLen && shortestWords.length < 10 && !shortestWords.includes(word)) shortestWords.push(word);
      if (len > maxLen) { maxLen = len; longestWords = [word]; }
      else if (len === maxLen && longestWords.length < 10 && !longestWords.includes(word)) longestWords.push(word);
    }
    for (const ch of lets) letterFreq.set(ch, (letterFreq.get(ch) || 0) + 1);
  }

  let dupEntries = 0;
  const topDups = [];
  for (const [w, c] of dupMap.entries()) {
    if (c > 1) { dupEntries += c - 1; topDups.push({ word: w, count: c }); }
  }
  topDups.sort((a, b) => b.count - a.count);
  const totalLetters = Array.from(letterFreq.values()).reduce((a, b) => a + b, 0);

  const statsObj = {
    totalWords: lemmas.length,
    uniqueWords: dupMap.size,
    singleWordCount,
    avgWordLength: lemmas.length ? Number((sumLen / lemmas.length).toFixed(2)) : 0,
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
    duplicateEntriesCount: dupEntries,
    duplicateGroupsCount: topDups.length,
    topDuplicates: topDups.slice(0, 100)
  };

  const entry = {
    key: 'custom',
    metadata: { ...metadata, numLexemes: lemmas.length },
    inflections,
    stats: { lemmas: statsObj, forms: statsObj },
    lemmas,
    lemmaNormMap,
    lemmaByExactWord,
    lemmaByLength
  };
  lemmaCache.set('custom', entry);
  return entry;
}

export async function fetchPublishedOverrides() {
  try {
    const res = await fetch('./data/lexicon-overrides.json', { cache: 'no-cache' });
    if (!res.ok) return { added: [], edited: {}, deleted: [] };
    const parsed = await res.json();
    return {
      added: Array.isArray(parsed.added) ? parsed.added : [],
      edited: parsed.edited && typeof parsed.edited === 'object' ? parsed.edited : {},
      deleted: Array.isArray(parsed.deleted) ? parsed.deleted : []
    };
  } catch {
    return { added: [], edited: {}, deleted: [] };
  }
}

export function mergeOverrides(baseOv, topOv) {
  const seenAdded = new Set();
  const added = [];
  for (const item of [...(topOv.added || []), ...(baseOv.added || [])]) {
    if (!item || !item.lemmaId || seenAdded.has(item.lemmaId)) continue;
    seenAdded.add(item.lemmaId);
    added.push(item);
  }
  const edited = { ...(baseOv.edited || {}), ...(topOv.edited || {}) };
  const deleted = Array.from(new Set([...(baseOv.deleted || []), ...(topOv.deleted || [])]));
  return { added, edited, deleted };
}

export async function ensureLemmas(key = 'full') {
  if (key === 'custom' && lemmaCache.has('custom')) return lemmaCache.get('custom');
  const safeKey = key === 'corpus' ? 'corpus' : key === 'sample' ? 'sample' : 'full';
  if (lemmaCache.has(safeKey)) return lemmaCache.get(safeKey);

  const label = safeKey === 'corpus'
    ? 'Corpus Only (37,881 Words)'
    : safeKey === 'full'
      ? 'Full Lexicon (Lemmas)'
      : 'Sample Lexicon (Lemmas)';
  const [text, publishedOverrides] = await Promise.all([
    fetchTextWithProgress(`./data/${safeKey}-lemmas.json`, label),
    safeKey === 'full' ? fetchPublishedOverrides() : Promise.resolve({ added: [], edited: {}, deleted: [] })
  ]);
  const data = JSON.parse(text);

  const localOverrides = getAdminOverrides();
  const localAddedIds = new Set(localOverrides.added.map((a) => a.lemmaId));
  const localEditedIds = new Set(Object.keys(localOverrides.edited));
  const overrides = mergeOverrides(publishedOverrides, localOverrides);
  const deletedSet = new Set(overrides.deleted);
  const rawRows = [];

  for (let i = 0; i < data.lemmas.length; i++) {
    const row = [...data.lemmas[i]];
    const lemmaId = row[1];
    if (deletedSet.has(lemmaId)) continue;
    if (overrides.edited[lemmaId]) {
      const ed = overrides.edited[lemmaId];
      if (ed.word !== undefined) row[2] = ed.word;
      if (ed.partOfSpeech !== undefined) row[3] = ed.partOfSpeech;
      if (ed.lemmaType !== undefined) row[4] = ed.lemmaType;
      if (ed.definition !== undefined) row[5] = ed.definition;
      if (ed.displayString !== undefined) row[6] = ed.displayString;
    }
    rawRows.push(row);
  }
  for (const add of overrides.added) {
    if (!deletedSet.has(add.lemmaId)) {
      rawRows.push([
        add.lexemeId || add.lemmaId,
        add.lemmaId,
        add.word,
        add.partOfSpeech !== undefined ? add.partOfSpeech : null,
        add.lemmaType !== undefined ? add.lemmaType : null,
        add.definition !== undefined ? add.definition : null,
        add.displayString || null,
        add.numWordForms || 1
      ]);
    }
  }

  const lemmas = [];
  const lemmaNormMap = new Map();
  const lemmaByExactWord = new Map();
  const lemmaByLength = new Map();

  for (let i = 0; i < rawRows.length; i++) {
    const [lexemeId, lemmaId, word, partOfSpeech, lemmaType, definition, displayString, numWordForms] = rawRows[i];
    const norm = normalizeSearch(word);
    const lets = lettersOnly(word);
    const len = charLength(word);
    const single = isSingleArmenianWord(word);

    lemmas.push({
      idx: i,
      lexemeId,
      lemmaId,
      word,
      norm,
      letters: lets,
      length: len,
      isSingleWord: single,
      partOfSpeech,
      lemmaType,
      definition,
      displayString,
      numWordForms,
      root: null,
      isLocalAdded: localAddedIds.has(lemmaId),
      isLocalEdited: localEditedIds.has(lemmaId)
    });

    if (!lemmaByExactWord.has(word)) lemmaByExactWord.set(word, []);
    lemmaByExactWord.get(word).push(i);

    if (!lemmaNormMap.has(norm)) lemmaNormMap.set(norm, []);
    lemmaNormMap.get(norm).push(i);

    if (!lemmaByLength.has(len)) lemmaByLength.set(len, []);
    lemmaByLength.get(len).push(i);
  }

  const hasOverrides = overrides.added.length > 0 || Object.keys(overrides.edited).length > 0 || overrides.deleted.length > 0;
  let computedStats = data.stats;

  if (hasOverrides || lemmas.length !== data.stats?.lemmas?.totalWords) {
    const dupMap = new Map();
    const lengthDist = new Map();
    const posDist = new Map();
    const letterFreq = new Map();
    let sumLen = 0, minLen = Infinity, maxLen = 0, singleWordCount = 0;
    let shortestWords = [], longestWords = [];

    for (const lm of lemmas) {
      dupMap.set(lm.word, (dupMap.get(lm.word) || 0) + 1);
      sumLen += lm.length;
      if (lm.isSingleWord) singleWordCount++;
      lengthDist.set(lm.length, (lengthDist.get(lm.length) || 0) + 1);
      if (lm.partOfSpeech) posDist.set(lm.partOfSpeech, (posDist.get(lm.partOfSpeech) || 0) + 1);
      if (lm.length > 0) {
        if (lm.length < minLen) { minLen = lm.length; shortestWords = [lm.word]; }
        else if (lm.length === minLen && shortestWords.length < 10 && !shortestWords.includes(lm.word)) shortestWords.push(lm.word);
        if (lm.length > maxLen) { maxLen = lm.length; longestWords = [lm.word]; }
        else if (lm.length === maxLen && longestWords.length < 10 && !longestWords.includes(lm.word)) longestWords.push(lm.word);
      }
      for (const ch of lm.letters) letterFreq.set(ch, (letterFreq.get(ch) || 0) + 1);
    }

    let dupEntries = 0;
    const topDups = [];
    for (const [w, c] of dupMap.entries()) {
      if (c > 1) { dupEntries += c - 1; topDups.push({ word: w, count: c }); }
    }
    topDups.sort((a, b) => b.count - a.count);
    const totalLetters = Array.from(letterFreq.values()).reduce((a, b) => a + b, 0);

    computedStats = {
      ...data.stats,
      lemmas: {
        totalWords: lemmas.length,
        uniqueWords: dupMap.size,
        singleWordCount,
        avgWordLength: lemmas.length ? Number((sumLen / lemmas.length).toFixed(2)) : 0,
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
        duplicateEntriesCount: dupEntries,
        duplicateGroupsCount: topDups.length,
        topDuplicates: topDups.slice(0, 100)
      }
    };
  }

  const entry = {
    key: safeKey,
    metadata: { ...data.metadata, numLemmas: lemmas.length },
    inflections: data.inflections || {},
    stats: computedStats,
    lemmas,
    lemmaNormMap,
    lemmaByExactWord,
    lemmaByLength
  };
  lemmaCache.set(safeKey, entry);
  emitProgress({ phase: 'done', label });
  return entry;
}

export async function ensureForms(key = 'full') {
  if (key === 'corpus' || key === 'custom') {
    const ds = await ensureLemmas(key);
    const n = ds.lemmas.length;
    const formWords = ds.lemmas.map((l) => l.word);
    const formLemmaIdx = Int32Array.from({ length: n }, (_, i) => i);
    const formOcc = Uint32Array.from({ length: n }, (_, i) => ds.lemmas[i].numWordForms || 1);
    const formInfId = new Array(n).fill('');
    const formExactMap = new Map();
    formWords.forEach((w, i) => formExactMap.set(w, i));
    return { formWords, formLemmaIdx, formOcc, formInfId, formExactMap };
  }
  const safeKey = key === 'sample' ? 'sample' : 'full';
  if (formsCache.has(safeKey)) return formsCache.get(safeKey);

  await ensureLemmas(safeKey);
  const label = safeKey === 'full' ? 'Full Lexicon (1M+ Word Forms)' : 'Sample Lexicon (Word Forms)';
  const text = await fetchTextWithProgress(`./data/${safeKey}-forms.tsv`, label);

  // Yield briefly so UI renders "Indexing..." before parsing lines
  await new Promise((r) => setTimeout(r, 16));

  // Estimate row count by counting newlines without allocating a giant split() array
  const textLen = text.length;
  let estCount = 1;
  for (let p = 0; p < textLen; p++) {
    if (text.charCodeAt(p) === 10) estCount++;
  }

  const formWords = new Array(estCount);
  const formLemmaIdx = new Int32Array(estCount);
  const formOcc = new Uint32Array(estCount);
  const formInfId = new Array(estCount);
  const formExactMap = new Map();

  let validCount = 0;
  let pos = 0;
  let linesSinceYield = 0;
  const CHUNK_LINES = 25000;

  while (pos < textLen) {
    let nl = text.indexOf('\n', pos);
    if (nl === -1) nl = textLen;
    if (nl > pos) {
      const end = text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
      if (end > pos) {
        const t1 = text.indexOf('\t', pos);
        if (t1 !== -1 && t1 < end) {
          const w = text.slice(pos, t1);
          const t2 = text.indexOf('\t', t1 + 1);
          const t3 = t2 !== -1 && t2 < end ? text.indexOf('\t', t2 + 1) : -1;
          const lIdx = t2 !== -1 && t2 < end ? Number(text.slice(t1 + 1, t2)) || 0 : Number(text.slice(t1 + 1, end)) || 0;
          const occ = t2 !== -1 && t2 < end
            ? (t3 !== -1 && t3 < end ? Number(text.slice(t2 + 1, t3)) || 1 : Number(text.slice(t2 + 1, end)) || 1)
            : 1;
          const inf = t3 !== -1 && t3 < end ? text.slice(t3 + 1, end) : '';

          formWords[validCount] = w;
          formLemmaIdx[validCount] = lIdx;
          formOcc[validCount] = occ;
          formInfId[validCount] = inf;
          formExactMap.set(w, validCount);
          validCount++;
        }
      }
    }
    pos = nl + 1;
    linesSinceYield++;
    if (linesSinceYield >= CHUNK_LINES) {
      linesSinceYield = 0;
      emitProgress({
        phase: 'indexing',
        label,
        loaded: pos,
        total: textLen,
        percent: Math.min(99, Math.round((pos / textLen) * 100))
      });
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  emitProgress({ phase: 'indexing', label, loaded: textLen, total: textLen, percent: 100 });

  const entry = {
    formWords: validCount === estCount ? formWords : formWords.slice(0, validCount),
    formLemmaIdx: validCount === estCount ? formLemmaIdx : formLemmaIdx.subarray(0, validCount),
    formOcc: validCount === estCount ? formOcc : formOcc.subarray(0, validCount),
    formInfId: validCount === estCount ? formInfId : formInfId.slice(0, validCount),
    formExactMap
  };
  formsCache.set(safeKey, entry);
  emitProgress({ phase: 'done', label });
  return entry;
}

function getFormItem(ds, fStore, fIdx) {
  const word = fStore.formWords[fIdx];
  const lm = ds.lemmas[fStore.formLemmaIdx[fIdx]];
  const infId = fStore.formInfId[fIdx] || null;
  const inf = infId ? ds.inflections[infId] : null;
  return {
    word,
    length: charLength(word),
    isSingleWord: isSingleArmenianWord(word),
    lexemeId: lm.lexemeId,
    lemmaId: lm.lemmaId,
    partOfSpeech: lm.partOfSpeech,
    lemmaType: lm.lemmaType,
    definition: lm.definition,
    root: null,
    rootVerified: false,
    grammaticalInfo: inf ? inf.en || infId : lm.partOfSpeech,
    grammaticalInfoHy: inf ? inf.hy || null : null,
    occurrences: fStore.formOcc[fIdx] || 1
  };
}

function formatLemmaItem(lm) {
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
    occurrences: 1,
    isLocalAdded: Boolean(lm.isLocalAdded),
    isLocalEdited: Boolean(lm.isLocalEdited)
  };
}

function iterateScope(ds, fStore, scope, cb) {
  if (scope === 'forms') {
    const n = fStore.formWords.length;
    for (let i = 0; i < n; i++) {
      const word = fStore.formWords[i];
      const lm = ds.lemmas[fStore.formLemmaIdx[i]];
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

function buildPatternRegex(pattern, anchored = true) {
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
        out += `[${chars.slice(i + 1, closeIdx).join('')}]`;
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

function canFormFromCounts(wordLetters, availableCounts) {
  const needed = new Map();
  for (const ch of Array.from(wordLetters)) {
    const next = (needed.get(ch) || 0) + 1;
    if (next > (availableCounts.get(ch) || 0)) return false;
    needed.set(ch, next);
  }
  return true;
}

export async function staticRequest(endpoint, options = {}) {
  const urlObj = new URL(endpoint, 'http://local');
  const pathname = urlObj.pathname;
  const body = options.body ? JSON.parse(options.body) : {};
  const rawDs = body.dataset || urlObj.searchParams.get('dataset') || 'full';
  const dataset = rawDs === 'custom' ? 'custom' : rawDs === 'corpus' ? 'corpus' : rawDs === 'sample' ? 'sample' : 'full';
  const scope = body.scope || (urlObj.searchParams.get('scope') === 'forms' ? 'forms' : 'lemmas');

  if (pathname === '/api/alphabet') {
    return { upper: ARMENIAN_UPPER, lower: ARMENIAN_LOWER };
  }

  if (pathname === '/api/stats') {
    const ds = await ensureLemmas(dataset);
    return {
      dataset: ds.key,
      metadata: ds.metadata,
      lemmas: ds.stats.lemmas,
      forms: ds.stats.forms,
      activeStats: ds.stats[scope]
    };
  }

  if (pathname === '/api/compare-lists') {
    const setA = new Set((body.listA || []).map((w) => w.trim()).filter(Boolean));
    const setB = new Set((body.listB || []).map((w) => w.trim()).filter(Boolean));
    const shared = [], onlyA = [], onlyB = [];
    for (const w of setA) (setB.has(w) ? shared : onlyA).push(w);
    for (const w of setB) if (!setA.has(w)) onlyB.push(w);
    shared.sort(armenianCompare); onlyA.sort(armenianCompare); onlyB.sort(armenianCompare);
    return { countA: setA.size, countB: setB.size, sharedCount: shared.length, onlyACount: onlyA.length, onlyBCount: onlyB.length, shared, onlyA, onlyB };
  }

  if (pathname === '/api/compare-datasets') {
    const full = await ensureLemmas('full');
    const otherKey = lemmaCache.has('custom') ? 'custom' : 'full';
    const other = await ensureLemmas(otherKey);
    const fullWords = new Set(full.lemmaByExactWord.keys());
    const otherWords = new Set(other.lemmaByExactWord.keys());
    const shared = [], exclusiveToOther = [], exclusiveToFullSample = [];
    let exclusiveToFullCount = 0;
    for (const w of otherWords) (fullWords.has(w) ? shared : exclusiveToOther).push(w);
    for (const w of fullWords) {
      if (!otherWords.has(w)) {
        exclusiveToFullCount++;
        if (exclusiveToFullSample.length < 100) exclusiveToFullSample.push(w);
      }
    }
    shared.sort(armenianCompare); exclusiveToOther.sort(armenianCompare);
    return {
      fullMetadata: full.metadata,
      sampleMetadata: other.metadata,
      lemmas: {
        fullUnique: fullWords.size,
        sampleUnique: otherWords.size,
        sharedCount: shared.length,
        exclusiveToSampleCount: exclusiveToOther.length,
        exclusiveToFullCount,
        shared,
        exclusiveToSample: exclusiveToOther,
        exclusiveToFullSample
      },
      wordForms: {
        fullUnique: full.stats.forms.uniqueWords,
        sampleUnique: other.stats.forms.uniqueWords,
        sharedFromSampleCount: null,
        exclusiveToSampleCount: null
      },
      duplicates: {
        fullLemmaDuplicates: full.stats.lemmas.duplicateEntriesCount,
        sampleLemmaDuplicates: other.stats.lemmas.duplicateEntriesCount,
        fullFormDuplicates: full.stats.forms.duplicateEntriesCount,
        sampleFormDuplicates: other.stats.forms.duplicateEntriesCount
      }
    };
  }

  if (pathname.startsWith('/api/lexeme/')) {
    const lexemeId = decodeURIComponent(pathname.slice('/api/lexeme/'.length));
    const ds = await ensureLemmas(dataset);
    let lx = null;
    if (dataset === 'sample') {
      // Build from sample lemmas if needed
      const matchingLemmas = ds.lemmas.filter((l) => l.lexemeId === lexemeId);
      if (matchingLemmas.length === 0) throw new Error('Lexeme not found');
      const fStore = await ensureForms('sample');
      return {
        lexemeId,
        description: matchingLemmas[0].definition ? `${matchingLemmas[0].word} (${matchingLemmas[0].definition})` : matchingLemmas[0].word,
        definition: matchingLemmas[0].definition,
        lemmaType: matchingLemmas[0].lemmaType,
        root: null,
        lemmas: matchingLemmas.map((lm) => ({
          lemmaId: lm.lemmaId,
          lemmaString: lm.word,
          lemmaDisplayString: lm.displayString,
          partOfSpeech: lm.partOfSpeech,
          numWordForms: lm.numWordForms,
          wordForms: fStore.formWords
            .map((w, idx) => (fStore.formLemmaIdx[idx] === lm.idx ? { word: w, inflectionId: fStore.formInfId[idx], grammaticalEn: ds.inflections[fStore.formInfId[idx]]?.en || null } : null))
            .filter(Boolean)
            .slice(0, 200)
        }))
      };
    }

    let h = 0;
    for (let i = 0; i < lexemeId.length; i++) h = (h * 31 + lexemeId.charCodeAt(i)) & 63;
    const bucket = h.toString(16).padStart(2, '0');
    if (!shardCache.has(bucket)) {
      const text = await fetchTextWithProgress(`./data/lexemes/${bucket}.json`, `Lexeme Entry (${lexemeId})`);
      shardCache.set(bucket, JSON.parse(text));
      emitProgress({ phase: 'done' });
    }
    lx = shardCache.get(bucket)[lexemeId];
    if (!lx) throw new Error('Lexeme not found');
    return {
      ...lx,
      root: null,
      lemmas: lx.lemmas.map((lm) => ({
        ...lm,
        wordForms: lm.wordForms.map((wf) => ({
          ...wf,
          grammaticalEn: ds.inflections[wf.inflectionId]?.en || null,
          grammaticalHy: ds.inflections[wf.inflectionId]?.hy || null
        }))
      }))
    };
  }

  const ds = await ensureLemmas(dataset);
  const fStore = scope === 'forms' ? await ensureForms(dataset) : null;

  if (pathname === '/api/search') {
    const query = normalizeSearch(body.query || '');
    const matchMode = body.matchMode || 'partial';
    const singleWordOnly = Boolean(body.singleWordOnly);
    const exactLength = body.exactLength ? Number(body.exactLength) : null;
    const minLength = body.minLength ? Number(body.minLength) : null;
    const maxLength = body.maxLength ? Number(body.maxLength) : null;
    const firstLetter = normalizeSearch(body.firstLetter || '');
    const lastLetter = normalizeSearch(body.lastLetter || '');
    const requiredLetters = Array.from(lettersOnly(body.requiredLetters || ''));
    const excludedLetters = Array.from(lettersOnly(body.excludedLetters || ''));
    const includePattern = normalizeSearch(body.includePattern || '');
    const excludePattern = normalizeSearch(body.excludePattern || '');
    const partOfSpeech = body.partOfSpeech || '';
    const positions = Array.isArray(body.positions) ? body.positions : [];
    const patternStr = normalizeSearch(body.pattern || '');

    const patternRe = patternStr ? buildPatternRegex(patternStr, true) : null;
    const queryPatRe = matchMode === 'pattern' && query ? buildPatternRegex(query, true) : null;
    const includeRe = includePattern ? buildPatternRegex(includePattern, false) : null;
    const excludeRe = excludePattern ? buildPatternRegex(excludePattern, false) : null;

    const matched = [];
    const seenWords = new Set();
    const dedup = Boolean(body.dedup);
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
        norm,
        len,
        pos,
        rank: query ? (norm === query ? 0 : norm.startsWith(query) ? 1 : 2) : 0
      });
    };

    if (scope === 'lemmas' && exactLength !== null && !Number.isNaN(exactLength)) {
      for (const idx of ds.lemmaByLength.get(exactLength) || []) {
        const lm = ds.lemmas[idx];
        testAndPush(idx, lm.word, lm.norm, lm.letters, lm.length, lm.isSingleWord, lm.partOfSpeech);
      }
    } else if (scope === 'lemmas' && matchMode === 'exact' && query) {
      for (const idx of ds.lemmaNormMap.get(query) || []) {
        const lm = ds.lemmas[idx];
        testAndPush(idx, lm.word, lm.norm, lm.letters, lm.length, lm.isSingleWord, lm.partOfSpeech);
      }
    } else {
      iterateScope(ds, fStore, scope, testAndPush);
    }

    const fastNormCmp = (na, nb) => {
      if (na === nb) return 0;
      const len = na.length < nb.length ? na.length : nb.length;
      for (let i = 0; i < len; i++) {
        let ca = na.charCodeAt(i);
        let cb = nb.charCodeAt(i);
        if (ca !== cb) {
          // Place Armenian ligature և (0x0587) right after ե (0x0565)
          if (ca === 0x0587) ca = 0x0565 + 0.5;
          if (cb === 0x0587) cb = 0x0565 + 0.5;
          return ca - cb;
        }
      }
      return na.length - nb.length;
    };

    const sortBy = body.sortBy || 'alpha';
    const sortDir = body.sortDir === 'desc' ? -1 : 1;
    matched.sort((a, b) => {
      if (query && sortBy === 'alpha' && a.rank !== b.rank) return a.rank - b.rank;
      if (sortBy === 'length') return (a.len - b.len) * sortDir || fastNormCmp(a.norm, b.norm);
      if (sortBy === 'pos') {
        const pa = a.pos || '';
        const pb = b.pos || '';
        if (pa !== pb) return (pa < pb ? -1 : 1) * sortDir;
        return fastNormCmp(a.norm, b.norm);
      }
      return fastNormCmp(a.norm, b.norm) * sortDir;
    });

    const total = matched.length;
    const unlimited = Boolean(body.unlimited) || Number(body.pageSize) === 0;
    const page = unlimited ? 1 : Math.max(1, Number(body.page) || 1);
    const pageSize = unlimited ? Math.max(1, total) : Math.max(1, Number(body.pageSize) || 50);
    const start = (page - 1) * pageSize;
    const slice = unlimited ? matched : matched.slice(start, start + pageSize);

    return {
      total,
      page,
      pageSize,
      totalPages: unlimited ? 1 : Math.ceil(total / pageSize),
      unlimited,
      results: slice.map((m) => (scope === 'forms' ? getFormItem(ds, fStore, m.idx) : formatLemmaItem(ds.lemmas[m.idx])))
    };
  }

  if (pathname === '/api/patterns') {
    const cleanPatterns = (body.patterns || []).map((p) => normalizeSearch(p)).filter(Boolean);
    if (!cleanPatterns.length) return { total: 0, results: [], byPattern: {} };
    const compiledExcludes = (Array.isArray(body.excludePatterns) ? body.excludePatterns : [])
      .map((p) => normalizeSearch(p))
      .filter(Boolean)
      .map((p) => compileExcludePattern(p))
      .filter(Boolean);
    const posFilter = body.partOfSpeech || '';
    const maxResults = body.unlimited || Number(body.limit) === 0 ? Infinity : Math.max(1, Number(body.limit) || 200);
    const compiled = cleanPatterns.map((pat) => ({ pat, re: buildPatternRegex(pat, true), matches: [] }));
    const seen = new Set();
    const combined = [];

    iterateScope(ds, fStore, scope, (idx, word, norm, _l, _len, single, pos) => {
      if (body.singleWordOnly && !single) return;
      if (posFilter && pos !== posFilter) return;
      const testStr = maskExcludedMatches(norm, compiledExcludes);
      for (const c of compiled) {
        if (c.re.test(testStr)) {
          c.matches.push(word);
          if (!seen.has(word) && combined.length < maxResults) {
            seen.add(word);
            combined.push({ ...(scope === 'forms' ? getFormItem(ds, fStore, idx) : formatLemmaItem(ds.lemmas[idx])), matchedPattern: c.pat });
          }
        }
      }
    });
    const byPattern = {};
    for (const c of compiled) byPattern[c.pat] = { count: c.matches.length, sample: c.matches.slice(0, 50) };
    return { total: combined.length, results: combined, byPattern };
  }

  if (pathname === '/api/subwords') {
    const word = body.word || '';
    const norm = lettersOnly(word);
    const chars = Array.from(norm);
    if (chars.length < 2) return { input: word, total: 0, results: [] };
    const minL = Number(body.minLength) || 2;
    const maxL = Number(body.maxLength) || 20;
    const foundMap = new Map();

    for (let start = 0; start < chars.length; start++) {
      for (let end = start + minL; end <= Math.min(chars.length, start + maxL); end++) {
        const sub = chars.slice(start, end).join('');
        if (sub === norm) continue;
        let formatted = null;
        if (scope === 'lemmas') {
          const hits = ds.lemmaNormMap.get(sub);
          if (hits?.length) formatted = formatLemmaItem(ds.lemmas[hits[0]]);
        } else {
          const fIdx = fStore.formExactMap.get(sub);
          if (fIdx !== undefined) formatted = getFormItem(ds, fStore, fIdx);
        }
        if (formatted) {
          if (!foundMap.has(sub)) foundMap.set(sub, { ...formatted, positions: [{ start: start + 1, end }] });
          else foundMap.get(sub).positions.push({ start: start + 1, end });
        }
      }
    }
    if (!body.contiguousOnly) {
      const inputCounts = letterCounts(norm);
      iterateScope(ds, fStore, scope, (idx, _w, itNorm, itLets, itLen, single) => {
        if (!single || itLen < minL || itLen > Math.min(chars.length - 1, maxL) || itNorm === norm || foundMap.has(itNorm)) return;
        if (canFormFromCounts(itLets, inputCounts)) {
          foundMap.set(itNorm, { ...(scope === 'forms' ? getFormItem(ds, fStore, idx) : formatLemmaItem(ds.lemmas[idx])), positions: [] });
        }
      });
    }
    const results = Array.from(foundMap.values()).sort((a, b) => {
      const ac = a.positions.length > 0 ? 1 : 0, bc = b.positions.length > 0 ? 1 : 0;
      if (ac !== bc) return bc - ac;
      return (b.length - a.length) || armenianCompare(a.word, b.word);
    });
    return { input: word, total: results.length, results };
  }

  if (pathname === '/api/anagrams') {
    const clean = lettersOnly(body.letters || '');
    const inputLen = charLength(clean);
    if (!inputLen) return { letters: body.letters, total: 0, results: [] };
    const maxResults = body.unlimited || Number(body.limit) === 0 ? Infinity : Math.max(1, Number(body.limit) || 300);
    const inputCounts = letterCounts(clean);
    const minL = body.mode === 'exact' ? inputLen : Math.max(1, Number(body.minLength) || 2);
    const maxL = body.mode === 'exact' ? inputLen : Math.min(inputLen, Number(body.maxLength) || inputLen);
    const results = [];
    const seen = new Set();

    const posFilter = body.partOfSpeech || '';
    iterateScope(ds, fStore, scope, (idx, _w, itNorm, itLets, itLen, single, pos) => {
      if (!single || itLen < minL || itLen > maxL || seen.has(itNorm)) return;
      if (posFilter && pos !== posFilter) return;
      if (canFormFromCounts(itLets, inputCounts)) {
        seen.add(itNorm);
        results.push(scope === 'forms' ? getFormItem(ds, fStore, idx) : formatLemmaItem(ds.lemmas[idx]));
        if (results.length >= maxResults) return false;
      }
    });
    results.sort((a, b) => (b.length - a.length) || armenianCompare(a.word, b.word));
    return { letters: clean, mode: body.mode, total: results.length, results };
  }

  if (pathname === '/api/validate') {
    const words = body.words || [];
    const seenCounts = new Map(), valid = [], invalid = [], duplicates = [], spellingMismatches = [], cleanList = [], seenClean = new Set(), stemGroups = new Map();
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
        const fIdx = fStore.formExactMap.get(raw)
          ?? fStore.formExactMap.get(lower)
          ?? fStore.formExactMap.get(cap)
          ?? fStore.formExactMap.get(norm);
        if (fIdx !== undefined) exactItem = getFormItem(ds, fStore, fIdx);
      } else {
        const hits = ds.lemmaByExactWord.get(raw);
        if (hits?.length) exactItem = formatLemmaItem(ds.lemmas[hits[0]]);
        else {
          const nh = ds.lemmaNormMap.get(norm);
          if (nh?.length) exactItem = formatLemmaItem(ds.lemmas[nh[0]]);
        }
      }

      if (exactItem) {
        const stemInfo = suggestAlgorithmicStem(raw);
        if (!stemGroups.has(stemInfo.suggestedStem)) stemGroups.set(stemInfo.suggestedStem, []);
        stemGroups.get(stemInfo.suggestedStem).push(raw);
        valid.push({ word: raw, length: len, line: i + 1, partOfSpeech: exactItem.partOfSpeech, definition: exactItem.definition, root: null, suggestedStem: stemInfo.suggestedStem });
        if (!seenClean.has(norm)) { seenClean.add(norm); cleanList.push(raw); }
      } else {
        invalid.push({ word: raw, length: len, line: i + 1, suggestion: null });
      }
    }
    const repeatedSuggestedStems = Array.from(stemGroups.entries()).filter(([, l]) => l.length > 1).map(([stem, wordsList]) => ({ stem, words: wordsList }));
    return { totalInput: words.filter((w) => (w || '').trim()).length, validCount: valid.length, invalidCount: invalid.length, duplicateCount: duplicates.length, spellingMismatchCount: spellingMismatches.length, valid, invalid, duplicates, spellingMismatches, repeatedSuggestedStems, cleanList };
  }

  if (pathname === '/api/roots') {
    const query = urlObj.searchParams.get('query') || '';
    const norm = normalizeSearch(query);
    if (!norm) {
      const groups = new Map();
      for (const lm of ds.lemmas) {
        const { suggestedStem } = suggestAlgorithmicStem(lm.word);
        if (suggestedStem.length < 2) continue;
        if (!groups.has(suggestedStem)) groups.set(suggestedStem, []);
        groups.get(suggestedStem).push(lm);
      }
      const topGroups = Array.from(groups.entries()).filter(([, a]) => a.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 60)
        .map(([stem, arr]) => ({ suggestedStem: stem, verified: false, count: arr.length, words: arr.slice(0, 20).map(formatLemmaItem) }));
      return { datasetHasVerifiedRoots: false, groups: topGroups };
    }
    const stemInfo = suggestAlgorithmicStem(norm);
    const stem = stemInfo.suggestedStem;
    const exactMatches = (ds.lemmaNormMap.get(norm) || []).map((idx) => formatLemmaItem(ds.lemmas[idx]));
    const derivatives = [];
    if (stem.length >= 2) {
      for (const lm of ds.lemmas) {
        if (lm.letters.includes(stem)) {
          const lmStem = suggestAlgorithmicStem(lm.word).suggestedStem;
          derivatives.push({ ...formatLemmaItem(ds.lemmas[lm.idx]), suggestedStem: lmStem, sameSuggestedStem: lmStem === stem });
          if (derivatives.length >= 200) break;
        }
      }
    }
    return { query, datasetHasVerifiedRoots: false, verifiedRoot: null, algorithmicAnalysis: stemInfo, exactMatches, derivatives };
  }

  if (pathname === '/api/random') {
    const count = Number(urlObj.searchParams.get('count')) || 10;
    const minL = Number(urlObj.searchParams.get('minLength')) || 1;
    const maxL = Number(urlObj.searchParams.get('maxLength')) || 100;
    const posFilter = urlObj.searchParams.get('partOfSpeech') || '';
    const unlimited = urlObj.searchParams.get('unlimited') === 'true';
    const pool = [];
    iterateScope(ds, fStore, scope, (idx, _w, _n, _l, len, single, pos) => {
      if (!single || len < minL || len > maxL) return;
      if (posFilter && pos !== posFilter) return;
      pool.push(idx);
    });
    const n = unlimited ? Math.min(count, pool.length) : Math.min(count, pool.length, 200);
    const chosen = [], used = new Set();
    while (chosen.length < n && used.size < pool.length) {
      const pick = Math.floor(Math.random() * pool.length);
      if (!used.has(pick)) {
        used.add(pick);
        const idx = pool[pick];
        chosen.push(scope === 'forms' ? getFormItem(ds, fStore, idx) : formatLemmaItem(ds.lemmas[idx]));
      }
    }
    return { totalPool: pool.length, results: chosen };
  }

  if (pathname === '/api/browse') {
    const letter = normalizeSearch(urlObj.searchParams.get('letter') || 'ա');
    const posFilter = urlObj.searchParams.get('partOfSpeech') || '';
    const dedup = urlObj.searchParams.get('dedup') === 'true';
    const unlimited = urlObj.searchParams.get('unlimited') === 'true' || urlObj.searchParams.get('pageSize') === '0';
    const matched = [];
    const seen = new Set();
    iterateScope(ds, fStore, scope, (idx, word, norm, _l, _len, _s, pos) => {
      if (posFilter && pos !== posFilter) return;
      if (norm.startsWith(letter)) {
        if (dedup) {
          if (seen.has(norm)) return;
          seen.add(norm);
        }
        matched.push({ idx, word });
      }
    });
    matched.sort((a, b) => armenianCompare(a.word, b.word));
    const p = unlimited ? 1 : Math.max(1, Number(urlObj.searchParams.get('page')) || 1);
    const ps = unlimited ? Math.max(1, matched.length) : Math.max(1, Number(urlObj.searchParams.get('pageSize')) || 60);
    const start = (p - 1) * ps;
    const slice = unlimited ? matched : matched.slice(start, start + ps);
    return {
      letter,
      total: matched.length,
      page: p,
      pageSize: ps,
      totalPages: unlimited ? 1 : Math.ceil(matched.length / ps),
      results: slice.map((m) => (scope === 'forms' ? getFormItem(ds, fStore, m.idx) : formatLemmaItem(ds.lemmas[m.idx])))
    };
  }

  throw new Error(`Unknown static endpoint: ${pathname}`);
}
