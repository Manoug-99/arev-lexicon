/**
 * Merges unique annotated lemmas from public/data/corpus-bundle.json that are not
 * already present in public/data/full-lemmas.json.
 * Never modifies original files in lexicon/ or corpus/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ARMENIAN_LOWER, charLength, isSingleArmenianWord, lettersOnly, normalizeSearch } from '../server/armenian.mjs';

const LEMMAS_PATH = path.resolve('public', 'data', 'full-lemmas.json');
const CORPUS_PATH = path.resolve('public', 'data', 'corpus-bundle.json');

const fullData = JSON.parse(fs.readFileSync(LEMMAS_PATH, 'utf8'));
const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8'));

const existingNorms = new Set();
for (const row of fullData.lemmas) {
  const norm = normalizeSearch(row[2] || '');
  if (norm) existingNorms.add(norm);
}

const VALID_POS = new Set(['NOUN', 'VERB', 'ADJECTIVE', 'ADVERB', 'ADPOSITION', 'CONJUNCTION', 'DETERMINER', 'INTERJECTION']);

// Collect unique new lemmas from corpus annotations (preserving most common POS if tagged)
const newCandidates = new Map(); // norm -> { word, posCounts: Map }
for (const doc of corpus.docs) {
  for (const [, lemma, pos] of doc.annotations) {
    if (!lemma) continue;
    const clean = lemma.trim();
    const norm = normalizeSearch(clean);
    if (!norm || !isSingleArmenianWord(clean) || existingNorms.has(norm)) continue;

    if (!newCandidates.has(norm)) {
      newCandidates.set(norm, { word: clean.toLowerCase(), posCounts: new Map() });
    }
    if (pos && VALID_POS.has(pos)) {
      const pc = newCandidates.get(norm).posCounts;
      pc.set(pos, (pc.get(pos) || 0) + 1);
    }
  }
}

let added = 0;
let idx = 0;
for (const [, info] of newCandidates.entries()) {
  let bestPos = null;
  let bestCnt = 0;
  for (const [p, c] of info.posCounts.entries()) {
    if (c > bestCnt) { bestCnt = c; bestPos = p; }
  }
  const id = `CRP_${idx++}`;
  fullData.lemmas.push([
    id,
    id,
    info.word,
    bestPos,
    null,
    null,
    null,
    1
  ]);
  added++;
}

// Recompute fullData.stats.lemmas
const dupMap = new Map();
const lengthDist = new Map();
const posDist = new Map();
const letterFreq = new Map();
let sumLen = 0, minLen = Infinity, maxLen = 0, singleWordCount = 0;
let shortestWords = [], longestWords = [];

for (const row of fullData.lemmas) {
  const word = row[2] || '';
  const pos = row[3];
  const len = charLength(word);
  const single = isSingleArmenianWord(word);
  const lets = lettersOnly(word);

  dupMap.set(word, (dupMap.get(word) || 0) + 1);
  sumLen += len;
  if (single) singleWordCount++;
  lengthDist.set(len, (lengthDist.get(len) || 0) + 1);
  if (pos) posDist.set(pos, (posDist.get(pos) || 0) + 1);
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

fullData.stats.lemmas = {
  totalWords: fullData.lemmas.length,
  uniqueWords: dupMap.size,
  singleWordCount,
  avgWordLength: fullData.lemmas.length ? Number((sumLen / fullData.lemmas.length).toFixed(2)) : 0,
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

if (fullData.metadata) fullData.metadata.numLemmas = fullData.lemmas.length;

fs.writeFileSync(LEMMAS_PATH, JSON.stringify(fullData), 'utf8');
console.log(`Added ${added} new corpus lemmas. Total lemmas in full-lemmas.json: ${fullData.lemmas.length}`);
