const DB_NAME = 'hayg_lexicon_cache';
const STORE_NAME = 'datasets';
const CACHE_KEY = 'headwords_v1';
const STRIP_MARKS_RE = /[\u055A-\u055F\u0589\u058A]/g;
const SINGLE_ARMENIAN_WORD_RE = /^[\u0561-\u0586\u0587]+$/;

export function normalizeWord(str) {
  if (!str) return '';
  return String(str).normalize('NFC').toLowerCase().replace(STRIP_MARKS_RE, '').trim();
}

function openCacheDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readCachedPayload() {
  try {
    const db = await openCacheDb();
    if (!db) return null;
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(CACHE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeCachedPayload(payload) {
  try {
    const db = await openCacheDb();
    if (!db) return;
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(payload, CACHE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore storage quota errors
  }
}

function buildIndex(words) {
  const wordSet = new Set();
  const singleWordSet = new Set();
  const byLength = new Map();
  const trieRoot = { ch: new Map(), word: null };

  for (const raw of words) {
    const norm = normalizeWord(raw);
    if (!norm) continue;
    wordSet.add(norm);

    if (!SINGLE_ARMENIAN_WORD_RE.test(norm)) continue;
    if (singleWordSet.has(norm)) continue;
    singleWordSet.add(norm);

    const chars = Array.from(norm);
    const len = chars.length;
    if (!byLength.has(len)) byLength.set(len, []);
    byLength.get(len).push(norm);

    let node = trieRoot;
    for (const c of chars) {
      let next = node.ch.get(c);
      if (!next) {
        next = { ch: new Map(), word: null };
        node.ch.set(c, next);
      }
      node = next;
    }
    node.word = norm;
  }

  return {
    count: words.length,
    words,
    wordSet,
    singleWordSet,
    byLength,
    trieRoot,

    isValidWord(word) {
      return wordSet.has(normalizeWord(word));
    },

    isValidSingleWord(word) {
      return singleWordSet.has(normalizeWord(word));
    },

    getWordsByLength(length) {
      return byLength.get(Number(length)) || [];
    },

    getWordsInRange(minLen, maxLen) {
      const out = [];
      for (let l = minLen; l <= maxLen; l++) {
        const list = byLength.get(l);
        if (list) out.push(...list);
      }
      return out;
    },

    hasPrefix(prefix) {
      let node = trieRoot;
      for (const c of Array.from(normalizeWord(prefix))) {
        node = node.ch.get(c);
        if (!node) return false;
      }
      return true;
    },

    solveBoggleGrid(gridChars, minLen = 3) {
      const total = gridChars.length;
      const size = Math.round(Math.sqrt(total));
      if (size * size !== total) throw new Error('Grid must be square (e.g. 9, 16, or 25 cells).');

      const normGrid = gridChars.map((c) => normalizeWord(c));
      const found = new Map();
      const visited = new Uint8Array(total);
      const path = [];

      const neighbors = Array.from({ length: total }, (_, idx) => {
        const r = Math.floor(idx / size);
        const c = idx % size;
        const list = [];
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nr = r + dr;
            const nc = c + dc;
            if (nr >= 0 && nr < size && nc >= 0 && nc < size) list.push(nr * size + nc);
          }
        }
        return list;
      });

      function dfs(cellIdx, node) {
        const next = node.ch.get(normGrid[cellIdx]);
        if (!next) return;
        visited[cellIdx] = 1;
        path.push(cellIdx);

        if (next.word && Array.from(next.word).length >= minLen && !found.has(next.word)) {
          found.set(next.word, { word: next.word, path: [...path] });
        }
        for (const nb of neighbors[cellIdx]) {
          if (!visited[nb]) dfs(nb, next);
        }

        path.pop();
        visited[cellIdx] = 0;
      }

      for (let i = 0; i < total; i++) dfs(i, trieRoot);
      return Array.from(found.values());
    },

    findSubwords(lettersOrWord, minLen = 3) {
      const avail = {};
      const chars = Array.isArray(lettersOrWord)
        ? lettersOrWord.map(normalizeWord)
        : Array.from(normalizeWord(lettersOrWord));
      for (const c of chars) if (c) avail[c] = (avail[c] || 0) + 1;

      const results = [];
      for (const word of singleWordSet) {
        const wChars = Array.from(word);
        if (wChars.length < minLen || wChars.length > chars.length) continue;
        const need = {};
        let ok = true;
        for (const c of wChars) {
          need[c] = (need[c] || 0) + 1;
          if (need[c] > (avail[c] || 0)) { ok = false; break; }
        }
        if (ok) results.push(word);
      }
      return results;
    }
  };
}

let memoryInstance = null;

/**
 * Loads the headwords JSON (from IndexedDB cache if available, otherwise network)
 * and returns the indexed lexicon object for Wordle, Boggle, Unscramble, Hangman, etc.
 */
export async function loadHaygLexicon(url = './hayg-headwords.json', { forceRefresh = false } = {}) {
  if (memoryInstance && !forceRefresh) return memoryInstance;

  if (!forceRefresh) {
    const cached = await readCachedPayload();
    if (cached && Array.isArray(cached.words) && cached.words.length > 0) {
      memoryInstance = buildIndex(cached.words);
      return memoryInstance;
    }
  }

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load Hayg lexicon (${res.status})`);
  const payload = await res.json();
  const words = Array.isArray(payload) ? payload : payload.words;

  await writeCachedPayload({ version: payload.version || '1', words });
  memoryInstance = buildIndex(words);
  return memoryInstance;
}
