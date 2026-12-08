/**
 * Builds compact static dataset bundles in public/data/ from the original Nayiri JSON files.
 * Never modifies original files in lexicon/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getDataset } from '../server/lexiconEngine.mjs';
import { parseDescription } from '../server/armenian.mjs';

const OUT_DIR = path.resolve('public', 'data');
const SHARD_DIR = path.join(OUT_DIR, 'lexemes');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(SHARD_DIR, { recursive: true });

function writeJson(filePath, obj) {
  fs.writeFileSync(filePath, JSON.stringify(obj), 'utf8');
  const sizeKB = Math.round(fs.statSync(filePath).size / 1024);
  console.log(`Wrote ${path.relative(process.cwd(), filePath)} (${sizeKB} KB)`);
}

function buildStaticDataset(key) {
  const ds = getDataset(key);

  // Compact lemma rows: [lexemeId, lemmaId, word, partOfSpeech, lemmaType, definition, displayString, numWordForms]
  const compactLemmas = ds.lemmas.map((lm) => [
    lm.lexemeId,
    lm.lemmaId,
    lm.word,
    lm.partOfSpeech,
    lm.lemmaType,
    lm.definition,
    lm.displayString,
    lm.numWordForms
  ]);

  const inflectionsObj = {};
  for (const [id, inf] of ds.inflectionsMap.entries()) {
    inflectionsObj[id] = inf.displayName || { en: id, hy: '' };
  }

  writeJson(path.join(OUT_DIR, `${key}-lemmas.json`), {
    key,
    metadata: ds.metadata,
    inflections: inflectionsObj,
    stats: ds.stats,
    lemmas: compactLemmas
  });

  // Compact TSV for forms: word\tlemmaIdx\tocc\tinfId
  const lines = new Array(ds.formWords.length);
  for (let i = 0; i < ds.formWords.length; i++) {
    lines[i] = `${ds.formWords[i]}\t${ds.formLemmaIdx[i]}\t${ds.formOcc[i]}\t${ds.formInfId[i] || ''}`;
  }
  const formsPath = path.join(OUT_DIR, `${key}-forms.tsv`);
  fs.writeFileSync(formsPath, lines.join('\n'), 'utf8');
  const formsMB = (fs.statSync(formsPath).size / (1024 * 1024)).toFixed(2);
  console.log(`Wrote ${path.relative(process.cwd(), formsPath)} (${formsMB} MB)`);

  // Build lexeme detail shards (64 buckets by first 2 chars hash) for on-demand modal inspection
  if (key === 'full') {
    const shards = new Map();
    const fd = fs.openSync(ds.filePath, 'r');
    try {
      for (const [lexemeId, [start, end]] of ds.lexemeOffsets.entries()) {
        const len = end - start;
        const buf = Buffer.allocUnsafe(len);
        fs.readSync(fd, buf, 0, len, start);
        const lx = JSON.parse(buf.toString('utf8'));
        const { definition } = parseDescription(lx.description);

        let h = 0;
        for (let i = 0; i < lexemeId.length; i++) h = (h * 31 + lexemeId.charCodeAt(i)) & 63;
        const bucket = h.toString(16).padStart(2, '0');
        if (!shards.has(bucket)) shards.set(bucket, {});
        shards.get(bucket)[lexemeId] = {
          lexemeId: lx.lexemeId,
          description: lx.description,
          definition,
          lemmaType: lx.lemmaType,
          lemmas: (lx.lemmas || []).map((lm) => ({
            lemmaId: lm.lemmaId,
            lemmaString: lm.lemmaString,
            lemmaDisplayString: lm.lemmaDisplayString || null,
            partOfSpeech: lm.partOfSpeech,
            numWordForms: lm.numWordForms,
            wordForms: (lm.wordForms || []).slice(0, 200).map((wf) => ({
              word: wf.s,
              inflectionId: wf.i
            }))
          }))
        };
      }
    } finally {
      fs.closeSync(fd);
    }
    for (const [bucket, mapObj] of shards.entries()) {
      fs.writeFileSync(path.join(SHARD_DIR, `${bucket}.json`), JSON.stringify(mapObj), 'utf8');
    }
    console.log(`Wrote ${shards.size} lexeme shards in public/data/lexemes/`);
  }
}

buildStaticDataset('sample');
buildStaticDataset('full');
console.log('Static build complete!');
