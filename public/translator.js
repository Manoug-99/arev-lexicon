import { armenianCompare, normalizeSearch, suggestAlgorithmicStem } from './armenian.js';
import { ensureLemmas } from './staticEngine.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function hasArmenian(str) {
  return /[\u0531-\u0587]/u.test(str);
}

function splitGlosses(def) {
  if (!def) return [];
  return def
    .split(/[;,]+/)
    .map((g) => g.trim())
    .filter(Boolean);
}

function cleanEnglishToken(tok) {
  return tok.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
}

export async function renderTranslator(ws, { state, enhanceControls, setCurrentResults }) {
  ws.innerHTML = `<div class="page-header"><div><h1>Translator (EN ↔ HY)</h1><p>Loading lexicon for offline English ↔ Western Armenian translation…</p></div></div>`;

  const ds = await ensureLemmas(state.dataset);

  // Build fast English gloss index: lowercase gloss word/phrase -> lemma[]
  const enExactMap = new Map();
  const enWordMap = new Map();
  for (const lm of ds.lemmas) {
    if (!lm.definition) continue;
    const glosses = splitGlosses(lm.definition);
    for (const g of glosses) {
      const gl = g.toLowerCase();
      if (!enExactMap.has(gl)) enExactMap.set(gl, []);
      enExactMap.get(gl).push(lm);

      const strippedTo = gl.startsWith('to ') ? gl.slice(3).trim() : gl;
      if (strippedTo !== gl) {
        if (!enExactMap.has(strippedTo)) enExactMap.set(strippedTo, []);
        enExactMap.get(strippedTo).push(lm);
      }

      for (const w of strippedTo.split(/\s+/)) {
        const cw = cleanEnglishToken(w);
        if (cw.length >= 2) {
          if (!enWordMap.has(cw)) enWordMap.set(cw, []);
          enWordMap.get(cw).push(lm);
        }
      }
    }
  }

  let direction = 'auto'; // 'auto' | 'en-hy' | 'hy-en'
  let inputText = '';

  function lookupHyToEn(word) {
    const norm = normalizeSearch(word);
    if (!norm) return [];
    const exactIdxs = ds.lemmaNormMap.get(norm) || [];
    if (exactIdxs.length > 0) {
      return exactIdxs.map((i) => ({ ...ds.lemmas[i], matchType: 'Exact' }));
    }
    // Algorithmic stem fallback
    const stem = suggestAlgorithmicStem(norm).suggestedStem;
    if (stem && stem.length >= 3) {
      const stemIdxs = ds.lemmaNormMap.get(stem) || [];
      if (stemIdxs.length > 0) {
        return stemIdxs.map((i) => ({ ...ds.lemmas[i], matchType: `Stem (${stem})` }));
      }
    }
    // Prefix fallback
    const partial = [];
    for (const lm of ds.lemmas) {
      if (lm.definition && lm.norm.startsWith(norm)) {
        partial.push({ ...lm, matchType: 'Prefix' });
        if (partial.length >= 12) break;
      }
    }
    return partial;
  }

  function lookupEnToHy(phrase) {
    const q = phrase.trim().toLowerCase();
    if (!q) return [];
    const cleanQ = q.startsWith('to ') ? q.slice(3).trim() : q;
    const seen = new Set();
    const results = [];

    const pushList = (list, rank, matchType) => {
      for (const lm of list) {
        if (seen.has(lm.lemmaId)) continue;
        seen.add(lm.lemmaId);
        results.push({ ...lm, rank, matchType });
      }
    };

    if (enExactMap.has(q)) pushList(enExactMap.get(q), 0, 'Exact Gloss');
    if (enExactMap.has(cleanQ)) pushList(enExactMap.get(cleanQ), 0, 'Exact Gloss');

    const cw = cleanEnglishToken(cleanQ);
    if (cw && enWordMap.has(cw)) pushList(enWordMap.get(cw), 1, 'Keyword Match');

    if (results.length < 30 && cleanQ.length >= 3) {
      for (const lm of ds.lemmas) {
        if (!lm.definition || seen.has(lm.lemmaId)) continue;
        if (lm.definition.toLowerCase().includes(cleanQ)) {
          seen.add(lm.lemmaId);
          results.push({ ...lm, rank: 2, matchType: 'Substring' });
          if (results.length >= 60) break;
        }
      }
    }

    results.sort((a, b) => (a.rank - b.rank) || (a.length - b.length) || armenianCompare(a.word, b.word));
    return results.slice(0, 60);
  }

  function translateText(raw) {
    const text = raw.trim();
    if (!text) return { dir: 'en-hy', primaryOutput: '', matches: [], tokenBreakdown: [] };

    const activeDir = direction === 'auto'
      ? (hasArmenian(text) ? 'hy-en' : 'en-hy')
      : direction;

    if (activeDir === 'hy-en') {
      const tokens = text.match(/[\u0531-\u0556\u0561-\u0587]+/gu) || [];
      if (tokens.length <= 1) {
        const matches = lookupHyToEn(tokens[0] || text);
        const primaryOutput = matches.filter((m) => m.definition).map((m) => m.definition).slice(0, 3).join(' | ') || 'No definition found in active lexicon.';
        return { dir: activeDir, primaryOutput, matches, tokenBreakdown: [] };
      }
      const breakdown = tokens.map((tok) => {
        const hits = lookupHyToEn(tok).filter((h) => h.definition);
        return { token: tok, hits, best: hits[0]?.definition ? splitGlosses(hits[0].definition)[0] : `[${tok}]` };
      });
      const allMatches = breakdown.flatMap((b) => b.hits).slice(0, 60);
      return {
        dir: activeDir,
        primaryOutput: breakdown.map((b) => b.best).join(' '),
        matches: allMatches,
        tokenBreakdown: breakdown
      };
    }

    // EN -> HY
    const matches = lookupEnToHy(text);
    const words = text.split(/\s+/).filter(Boolean);
    if (matches.length > 0 || words.length <= 1) {
      const primaryOutput = matches.slice(0, 4).map((m) => m.word).join(' / ') || 'No Armenian match found in active lexicon.';
      return { dir: activeDir, primaryOutput, matches, tokenBreakdown: [] };
    }

    const breakdown = words.map((w) => {
      const hits = lookupEnToHy(w);
      return { token: w, hits, best: hits[0]?.word || `[${w}]` };
    });
    return {
      dir: activeDir,
      primaryOutput: breakdown.map((b) => b.best).join(' '),
      matches: breakdown.flatMap((b) => b.hits).slice(0, 60),
      tokenBreakdown: breakdown
    };
  }

  function draw() {
    const res = translateText(inputText);
    setCurrentResults(res.matches.map((m) => ({
      word: m.word,
      length: m.length,
      partOfSpeech: m.partOfSpeech,
      definition: m.definition,
      root: null
    })));

    ws.innerHTML = `
      <div class="page-header">
        <div>
          <h1>Translator (EN ↔ HY)</h1>
          <p>Offline lexicon-backed English ↔ Western Armenian word &amp; phrase translator</p>
        </div>
      </div>

      <div class="panel">
        <div class="toolbar">
          <div class="toolbar-group">
            <label style="font-size:12px;color:var(--text-muted)">Direction</label>
            <select id="trDir">
              <option value="auto" ${direction === 'auto' ? 'selected' : ''}>Auto-Detect (EN ↔ HY)</option>
              <option value="en-hy" ${direction === 'en-hy' ? 'selected' : ''}>English → Armenian</option>
              <option value="hy-en" ${direction === 'hy-en' ? 'selected' : ''}>Armenian → English</option>
            </select>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="trSwapBtn">⇄ Swap</button>
        </div>

        <div class="two-col">
          <div class="field">
            <label>Input (${res.dir === 'hy-en' ? 'Armenian' : 'English'})</label>
            <textarea id="trInput" rows="5" placeholder="Type English (e.g. sun, to reflect) or Armenian (e.g. արեւ)…">${esc(inputText)}</textarea>
          </div>
          <div class="field">
            <label>Translation (${res.dir === 'hy-en' ? 'English Gloss' : 'Western Armenian'})</label>
            <textarea id="trOutput" rows="5" class="${res.dir === 'en-hy' ? 'armenian-serif' : ''}" readonly placeholder="Translation output…">${esc(res.primaryOutput)}</textarea>
          </div>
        </div>

        <div class="toolbar" style="margin-bottom:0">
          <span class="muted" style="font-size:12px">Powered offline by the active lexicon (${ds.lemmas.length.toLocaleString()} entries).</span>
          <div class="toolbar-group">
            <button type="button" class="btn btn-secondary btn-sm" id="trCopyBtn">Copy Translation</button>
            <button type="button" class="btn btn-primary btn-sm" id="trRunBtn">Translate</button>
          </div>
        </div>
        <div id="trStatus" class="status-msg"></div>
      </div>

      ${res.tokenBreakdown.length > 0 ? `
        <div class="panel">
          <h3 class="panel-title">Word-by-Word Gloss Breakdown</h3>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Token</th><th>Best Match</th><th>Alternatives</th></tr></thead>
              <tbody>
                ${res.tokenBreakdown.map((b) => `
                  <tr>
                    <td class="word-cell">${esc(b.token)}</td>
                    <td class="word-cell" style="color:var(--accent)">${esc(b.best)}</td>
                    <td>${b.hits.slice(1, 5).map((h) => `<span class="badge" style="margin:2px">${esc(res.dir === 'hy-en' ? (h.definition || h.word) : h.word)}</span>`).join('') || '<span class="muted">—</span>'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}

      ${res.matches.length > 0 ? `
        <div class="panel">
          <h3 class="panel-title">Lexicon Matches (${res.matches.length})</h3>
          <div class="table-wrap" style="max-height:360px;overflow-y:auto">
            <table>
              <thead><tr><th>Armenian</th><th>English Definition</th><th>Grammar</th><th>Match</th></tr></thead>
              <tbody>
                ${res.matches.map((m) => `
                  <tr>
                    <td class="word-cell">${esc(m.word)}</td>
                    <td>${m.definition ? esc(m.definition) : '<span class="muted">—</span>'}</td>
                    <td>${m.partOfSpeech ? `<span class="badge">${esc(m.partOfSpeech)}</span>` : '<span class="muted">—</span>'}</td>
                    <td><span class="badge badge-accent">${esc(m.matchType)}</span></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}
    `;

    enhanceControls(ws);

    $('#trDir', ws).addEventListener('change', (e) => {
      inputText = $('#trInput', ws).value;
      direction = e.target.value;
      draw();
    });
    $('#trInput', ws).addEventListener('input', (e) => {
      inputText = e.target.value;
    });
    $('#trRunBtn', ws).addEventListener('click', () => {
      inputText = $('#trInput', ws).value;
      draw();
    });
    $('#trInput', ws).addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey)) {
        e.preventDefault();
        inputText = $('#trInput', ws).value;
        draw();
      }
    });
    $('#trSwapBtn', ws).addEventListener('click', () => {
      const curIn = $('#trInput', ws).value.trim();
      const curOut = $('#trOutput', ws).value.trim();
      const currentDir = direction === 'auto' ? res.dir : direction;
      direction = currentDir === 'hy-en' ? 'en-hy' : 'hy-en';
      if (curOut && !curOut.startsWith('No ')) {
        inputText = curOut.split('/')[0].split('|')[0].trim();
      } else {
        inputText = curIn;
      }
      draw();
    });
    $('#trCopyBtn', ws).addEventListener('click', async () => {
      await navigator.clipboard.writeText($('#trOutput', ws).value);
      $('#trStatus', ws).textContent = 'Translation copied to clipboard.';
    });
  }

  draw();
}
