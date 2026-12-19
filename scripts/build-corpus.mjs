/**
 * Parses corpus/data-store/*.txt, authors.properties, and publications.properties
 * into a compact static bundle at public/data/corpus-bundle.json.
 * Never modifies original files in corpus/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalizeSearch } from '../server/armenian.mjs';

const CORPUS_DIR = path.resolve('corpus');
const DATA_DIR = path.join(CORPUS_DIR, 'data-store');
const OUT_FILE = path.resolve('public', 'data', 'corpus-bundle.json');

function parsePropertiesJson(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const rawVal = line.slice(eq + 1).trim();
    // Java .properties escapes ':', '=', etc. with backslash
    const unescaped = rawVal
      .replace(/\\:/g, ':')
      .replace(/\\=/g, '=')
      .replace(/\\n/g, '\n');
    try {
      const obj = JSON.parse(unescaped);
      out[key] = {
        name: obj.name || key,
        location: obj.location || null,
        yearFounded: obj.yearFounded || null
      };
    } catch {
      out[key] = { name: key };
    }
  }
  return out;
}

const POS_NORMALIZE = {
  N: 'NOUN', NOUN: 'NOUN',
  V: 'VERB', VERB: 'VERB',
  ADJ: 'ADJECTIVE', ADJECTIVE: 'ADJECTIVE',
  ADV: 'ADVERB', ADVERB: 'ADVERB',
  PREP: 'ADPOSITION', PREPOSITION: 'ADPOSITION', ADPOSITION: 'ADPOSITION',
  CON: 'CONJUNCTION', CONJ: 'CONJUNCTION', CONJUNCTION: 'CONJUNCTION',
  DET: 'DETERMINER', DETERMINER: 'DETERMINER',
  PRO: 'PRONOUN', PRONOUN: 'PRONOUN',
  INT: 'INTERJECTION', INTERJECTION: 'INTERJECTION'
};

function parseDocument(rawText) {
  const marker = 'BEGIN_DOCUMENT_CONTENT';
  const idx = rawText.indexOf(marker);
  const headerPart = idx !== -1 ? rawText.slice(0, idx) : '';
  const bodyPart = idx !== -1 ? rawText.slice(idx + marker.length).trim() : rawText.trim();

  const meta = {};
  for (const line of headerPart.split(/\r?\n/)) {
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim();
    meta[k] = v;
  }

  // Extract [[...]] annotations and build clean plainText
  const annotations = [];
  const plainText = bodyPart.replace(/\[\[([^\]]+)\]\]/g, (_m, inner) => {
    let surface = inner;
    let lemma = null;
    let pos = null;

    const tripleIdx = inner.indexOf('>>>');
    if (tripleIdx !== -1) {
      const left = inner.slice(0, tripleIdx).trim();
      const right = inner.slice(tripleIdx + 3).trim();
      const gtIdx = left.indexOf('>');
      surface = gtIdx !== -1 ? left.slice(0, gtIdx).trim() : left;

      const atIdx = right.indexOf('@');
      if (atIdx !== -1) {
        lemma = right.slice(0, atIdx).trim();
        const rawPos = right.slice(atIdx + 1).trim().toUpperCase();
        pos = POS_NORMALIZE[rawPos] || rawPos;
      } else {
        lemma = right;
      }
    }

    annotations.push([surface, lemma, pos]);
    return surface;
  });

  return {
    id: meta.id || '',
    title: meta.title || meta.id || 'Untitled',
    subTitle: meta.subTitle || '',
    authorId: meta.authorId || '',
    publicationId: meta.publicationId || '',
    year: meta.yearPublished ? Number(meta.yearPublished) : null,
    category: meta.category || '',
    variant: meta.writtenLanguageVariant || 'WA',
    plainText,
    annotations
  };
}

const authors = parsePropertiesJson(path.join(CORPUS_DIR, 'authors.properties'));
const publications = parsePropertiesJson(path.join(CORPUS_DIR, 'publications.properties'));

const files = fs.readdirSync(DATA_DIR).filter((f) => f.endsWith('.txt') && !f.startsWith('._'));
const docs = [];
let totalTokens = 0;
let totalAnnotations = 0;
const lemmaCounts = new Map();
const wordCounts = new Map();

for (const file of files) {
  const raw = fs.readFileSync(path.join(DATA_DIR, file), 'utf8');
  const doc = parseDocument(raw);
  if (!doc.id) doc.id = file.replace(/\.txt$/, '');
  docs.push(doc);

  const tokens = doc.plainText.match(/[\u0531-\u0556\u0561-\u0587]+/gu) || [];
  totalTokens += tokens.length;
  for (const tok of tokens) {
    const n = normalizeSearch(tok);
    if (n) wordCounts.set(n, (wordCounts.get(n) || 0) + 1);
  }
  totalAnnotations += doc.annotations.length;
  for (const [, lemma] of doc.annotations) {
    if (lemma) {
      const nl = normalizeSearch(lemma);
      if (nl) lemmaCounts.set(nl, (lemmaCounts.get(nl) || 0) + 1);
    }
  }
}

docs.sort((a, b) => (b.year || 0) - (a.year || 0));

const bundle = {
  stats: {
    totalDocs: docs.length,
    totalTokens,
    uniqueWords: wordCounts.size,
    totalAnnotations,
    uniqueAnnotatedLemmas: lemmaCounts.size
  },
  authors,
  publications,
  docs
};

fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
fs.writeFileSync(OUT_FILE, JSON.stringify(bundle), 'utf8');
const mb = (fs.statSync(OUT_FILE).size / (1024 * 1024)).toFixed(2);
console.log(`Wrote ${path.relative(process.cwd(), OUT_FILE)} (${mb} MB) — ${docs.length} docs, ${totalTokens} tokens, ${wordCounts.size} unique words.`);
