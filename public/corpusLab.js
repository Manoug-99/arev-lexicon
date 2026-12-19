import { armenianCompare, normalizeSearch } from './armenian.js';
import { ensureLemmas, setProgressListener } from './staticEngine.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

let corpusCache = null;

async function ensureCorpus() {
  if (corpusCache) return corpusCache;
  const res = await fetch('./data/corpus-bundle.json');
  if (!res.ok) throw new Error(`Failed to load corpus bundle (${res.status})`);
  corpusCache = await res.json();
  return corpusCache;
}

export async function renderCorpusLab(ws, { state, enhanceControls, setCurrentResults }) {
  ws.innerHTML = `<div class="page-header"><div><h1>Corpus &amp; Concordance Lab</h1><p>Loading 399 Western Armenian corpus documents…</p></div></div>`;

  const corpus = await ensureCorpus();
  let activeTab = 'kwic'; // 'kwic' | 'ngrams' | 'coverage' | 'docs'
  let filterPub = '';
  let filterAuthor = '';
  let readingDoc = null;
  let readerView = 'plain'; // 'plain' | 'annotated'

  const pubOptions = Object.entries(corpus.publications)
    .sort((a, b) => (a[1].name || '').localeCompare(b[1].name || ''))
    .map(([id, p]) => `<option value="${esc(id)}">${esc(p.name)}</option>`)
    .join('');

  const authorOptions = Object.entries(corpus.authors)
    .sort((a, b) => (a[1].name || '').localeCompare(b[1].name || ''))
    .map(([id, a]) => `<option value="${esc(id)}">${esc(a.name)}</option>`)
    .join('');

  function getFilteredDocs() {
    return corpus.docs.filter((d) => {
      if (filterPub && d.publicationId !== filterPub) return false;
      if (filterAuthor && d.authorId !== filterAuthor) return false;
      return true;
    });
  }

  function docMetaLabel(d) {
    const pub = corpus.publications[d.publicationId]?.name || d.publicationId || '—';
    const auth = corpus.authors[d.authorId]?.name || d.authorId || '—';
    return `${pub} · ${auth}${d.year ? ` · ${d.year}` : ''}`;
  }

  function openReader(doc) {
    readingDoc = doc;
    draw();
  }

  async function draw() {
    const docs = getFilteredDocs();

    if (readingDoc) {
      const d = readingDoc;
      ws.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="armenian-serif">${esc(d.title)}</h1>
            <p>${esc(docMetaLabel(d))}${d.category ? ` · ${esc(d.category)}` : ''}</p>
          </div>
          <div class="toolbar-group">
            <button type="button" class="btn btn-sm ${readerView === 'plain' ? 'btn-primary' : 'btn-secondary'}" id="crReadPlain">Plain Text</button>
            <button type="button" class="btn btn-sm ${readerView === 'annotated' ? 'btn-primary' : 'btn-secondary'}" id="crReadAnn">Annotations (${d.annotations.length})</button>
            <button type="button" class="btn btn-ghost btn-sm" id="crBackBtn">← Back to Corpus Lab</button>
          </div>
        </div>
        <div class="panel">
          ${readerView === 'plain' ? `
            <div class="armenian-serif" style="white-space:pre-wrap;line-height:1.8;font-size:15.5px">${esc(d.plainText)}</div>
          ` : `
            <div class="table-wrap" style="max-height:520px;overflow-y:auto">
              <table>
                <thead><tr><th>Surface Token</th><th>Annotated Lemma</th><th>Grammar (POS)</th></tr></thead>
                <tbody>
                  ${d.annotations.slice(0, 500).map(([surf, lem, pos]) => `
                    <tr>
                      <td class="word-cell">${esc(surf)}</td>
                      <td class="word-cell">${lem ? esc(lem) : '<span class="muted">—</span>'}</td>
                      <td>${pos ? `<span class="badge">${esc(pos)}</span>` : '<span class="muted">—</span>'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      `;
      $('#crBackBtn', ws).addEventListener('click', () => { readingDoc = null; draw(); });
      $('#crReadPlain', ws).addEventListener('click', () => { readerView = 'plain'; draw(); });
      $('#crReadAnn', ws).addEventListener('click', () => { readerView = 'annotated'; draw(); });
      return;
    }

    ws.innerHTML = `
      <div class="page-header">
        <div>
          <h1>Corpus &amp; Concordance Lab</h1>
          <p>${corpus.stats.totalDocs.toLocaleString()} documents · ${corpus.stats.totalTokens.toLocaleString()} tokens · ${corpus.stats.uniqueWords.toLocaleString()} unique words</p>
        </div>
      </div>

      <div class="panel">
        <div class="toolbar" style="margin-bottom:10px">
          <div class="toolbar-group">
            <button type="button" class="btn btn-sm ${activeTab === 'kwic' ? 'btn-primary' : 'btn-secondary'}" data-tab="kwic">Concordance (KWIC)</button>
            <button type="button" class="btn btn-sm ${activeTab === 'ngrams' ? 'btn-primary' : 'btn-secondary'}" data-tab="ngrams">N-grams &amp; Frequency</button>
            <button type="button" class="btn btn-sm ${activeTab === 'coverage' ? 'btn-primary' : 'btn-secondary'}" data-tab="coverage">Lexicon Coverage</button>
            <button type="button" class="btn btn-sm ${activeTab === 'docs' ? 'btn-primary' : 'btn-secondary'}" data-tab="docs">Documents (${docs.length})</button>
          </div>
        </div>

        <div class="form-grid">
          <div class="field">
            <label>Filter by Publication</label>
            <select id="crPubFilter"><option value="">All Publications</option>${pubOptions}</select>
          </div>
          <div class="field">
            <label>Filter by Author</label>
            <select id="crAuthFilter"><option value="">All Authors</option>${authorOptions}</select>
          </div>
        </div>
      </div>

      <div id="crTabBody"></div>
    `;

    $('#crPubFilter', ws).value = filterPub;
    $('#crAuthFilter', ws).value = filterAuthor;
    enhanceControls(ws);

    $$('[data-tab]', ws).forEach((b) => b.addEventListener('click', () => { activeTab = b.dataset.tab; draw(); }));
    $('#crPubFilter', ws).addEventListener('change', (e) => { filterPub = e.target.value; draw(); });
    $('#crAuthFilter', ws).addEventListener('change', (e) => { filterAuthor = e.target.value; draw(); });

    const body = $('#crTabBody', ws);

    if (activeTab === 'kwic') {
      renderKwicTab(body, docs);
    } else if (activeTab === 'ngrams') {
      renderNgramsTab(body, docs);
    } else if (activeTab === 'coverage') {
      await renderCoverageTab(body, docs);
    } else {
      renderDocsTab(body, docs);
    }
  }

  function renderKwicTab(body, docs) {
    body.innerHTML = `
      <form class="panel" id="kwicForm">
        <div class="form-grid">
          <div class="field">
            <label>Search Word / Lemma</label>
            <input type="text" id="kwicQuery" class="armenian-serif" value="արեւ" placeholder="բառ…" />
          </div>
          <div class="field">
            <label>Match Mode</label>
            <select id="kwicMode">
              <option value="exact">Exact Word</option>
              <option value="lemma">Annotated Lemma</option>
              <option value="substring">Substring / Prefix</option>
            </select>
          </div>
          <div class="field">
            <label>Context Window (chars)</label>
            <input type="number" id="kwicWin" min="20" max="140" value="55" />
          </div>
        </div>
        <button type="submit" class="btn btn-primary btn-sm">Search Corpus</button>
      </form>
      <div class="toolbar" id="kwicMeta"></div>
      <div id="kwicResults"></div>
    `;
    enhanceControls(body);

    const runKwic = () => {
      const q = normalizeSearch($('#kwicQuery', body).value);
      const mode = $('#kwicMode', body).value;
      const win = Number($('#kwicWin', body).value) || 55;
      if (!q) return;

      const hits = [];
      const matchedSurfaceWords = new Set();

      for (const d of docs) {
        if (mode === 'lemma') {
          for (const [surf, lem, pos] of d.annotations) {
            if (lem && normalizeSearch(lem) === q) {
              const idx = d.plainText.indexOf(surf);
              const left = idx !== -1 ? d.plainText.slice(Math.max(0, idx - win), idx) : '';
              const right = idx !== -1 ? d.plainText.slice(idx + surf.length, idx + surf.length + win) : '';
              hits.push({ doc: d, match: surf, left, right, extra: `${lem}${pos ? ` · ${pos}` : ''}` });
              matchedSurfaceWords.add(surf);
              if (hits.length >= 250) break;
            }
          }
        } else {
          const text = d.plainText;
          const re = mode === 'exact'
            ? new RegExp(`(?<![\\u0531-\\u0587])${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\u0531-\\u0587])`, 'giu')
            : new RegExp(`[\\u0531-\\u0587]*${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\u0531-\\u0587]*`, 'giu');
          let m;
          while ((m = re.exec(text)) !== null) {
            const matchStr = m[0];
            const left = text.slice(Math.max(0, m.index - win), m.index);
            const right = text.slice(m.index + matchStr.length, m.index + matchStr.length + win);
            hits.push({ doc: d, match: matchStr, left, right, extra: '' });
            matchedSurfaceWords.add(matchStr);
            if (hits.length >= 250) break;
          }
        }
        if (hits.length >= 250) break;
      }

      setCurrentResults(Array.from(matchedSurfaceWords).map((w) => ({ word: w, length: Array.from(w).length, root: null })));
      $('#kwicMeta', body).innerHTML = `<span><strong>${hits.length}</strong> concordance hits${hits.length >= 250 ? ' (showing first 250)' : ''} across ${docs.length} documents</span>`;
      $('#kwicResults', body).innerHTML = hits.length ? `
        <div class="table-wrap">
          <table>
            <thead><tr><th>Left Context</th><th>Match</th><th>Right Context</th><th>Source</th></tr></thead>
            <tbody>
              ${hits.map((h, i) => `
                <tr class="kwic-row" data-hidx="${i}" style="cursor:pointer">
                  <td style="text-align:right;color:var(--text-muted)">…${esc(h.left)}</td>
                  <td class="word-cell" style="color:var(--accent);text-align:center">${esc(h.match)}</td>
                  <td style="color:var(--text-muted)">${esc(h.right)}…</td>
                  <td><div style="font-weight:600">${esc(h.doc.title)}</div><div class="muted" style="font-size:11.5px">${esc(docMetaLabel(h.doc))}</div></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : `<div class="empty-state">No concordance hits found for "${esc(q)}".</div>`;

      $$('.kwic-row', body).forEach((row) => {
        row.addEventListener('click', () => openReader(hits[Number(row.dataset.hidx)].doc));
      });
    };

    $('#kwicForm', body).addEventListener('submit', (e) => { e.preventDefault(); runKwic(); });
    runKwic();
  }

  function renderNgramsTab(body, docs) {
    body.innerHTML = `
      <div class="panel">
        <div class="toolbar" style="margin-bottom:0">
          <div class="toolbar-group">
            <label style="font-size:12px;color:var(--text-muted)">Unit</label>
            <select id="ngType">
              <option value="words">Unigrams (Surface Words)</option>
              <option value="lemmas">Annotated Lemmas</option>
              <option value="bigrams">Bigrams (2-word collocations)</option>
              <option value="trigrams">Trigrams (3-word collocations)</option>
            </select>
            <label style="font-size:12px;color:var(--text-muted)">Min Length</label>
            <input type="number" id="ngMinLen" min="1" max="15" value="2" style="width:74px" />
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="ngRunBtn">Analyze</button>
        </div>
      </div>
      <div class="toolbar" id="ngMeta"></div>
      <div id="ngResults"></div>
    `;
    enhanceControls(body);

    const runNgrams = () => {
      const type = $('#ngType', body).value;
      const minL = Number($('#ngMinLen', body).value) || 2;
      const counts = new Map();

      if (type === 'lemmas') {
        for (const d of docs) {
          for (const [, lem] of d.annotations) {
            if (!lem) continue;
            const n = normalizeSearch(lem);
            if (Array.from(n).length >= minL) counts.set(n, (counts.get(n) || 0) + 1);
          }
        }
      } else {
        const nSize = type === 'trigrams' ? 3 : type === 'bigrams' ? 2 : 1;
        for (const d of docs) {
          const toks = (d.plainText.match(/[\u0531-\u0556\u0561-\u0587]+/gu) || []).map(normalizeSearch).filter(Boolean);
          for (let i = 0; i <= toks.length - nSize; i++) {
            if (nSize === 1) {
              if (Array.from(toks[i]).length >= minL) counts.set(toks[i], (counts.get(toks[i]) || 0) + 1);
            } else {
              const gram = toks.slice(i, i + nSize).join(' ');
              counts.set(gram, (counts.get(gram) || 0) + 1);
            }
          }
        }
      }

      const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 200);
      setCurrentResults(sorted.map(([word]) => ({ word, length: Array.from(word).length, root: null })));
      $('#ngMeta', body).innerHTML = `<span><strong>${counts.size.toLocaleString()}</strong> unique ${type} found (top 200 shown)</span>`;
      $('#ngResults', body).innerHTML = `
        <div class="table-wrap">
          <table>
            <thead><tr><th>#</th><th>Token / N-gram</th><th>Frequency</th></tr></thead>
            <tbody>
              ${sorted.map(([gram, cnt], idx) => `
                <tr><td class="mono">${idx + 1}</td><td class="word-cell">${esc(gram)}</td><td class="mono">${cnt.toLocaleString()}</td></tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    };

    $('#ngRunBtn', body).addEventListener('click', runNgrams);
    $('#ngType', body).addEventListener('change', runNgrams);
    runNgrams();
  }

  async function renderCoverageTab(body, docs) {
    body.innerHTML = `<p class="muted">Comparing corpus vocabulary against active lexicon…</p>`;
    const ds = await ensureLemmas(state.dataset);
    const lexNorms = new Set(ds.lemmas.map((l) => l.norm));

    const corpusWords = new Map();
    const corpusLemmas = new Map();
    for (const d of docs) {
      const toks = d.plainText.match(/[\u0531-\u0556\u0561-\u0587]+/gu) || [];
      for (const tok of toks) {
        const n = normalizeSearch(tok);
        if (Array.from(n).length >= 2) corpusWords.set(n, (corpusWords.get(n) || 0) + 1);
      }
      for (const [, lem] of d.annotations) {
        if (lem) {
          const nl = normalizeSearch(lem);
          if (nl) corpusLemmas.set(nl, (corpusLemmas.get(nl) || 0) + 1);
        }
      }
    }

    const missingLemmas = [];
    for (const [lem, cnt] of corpusLemmas.entries()) {
      if (!lexNorms.has(lem)) missingLemmas.push({ word: lem, count: cnt });
    }
    missingLemmas.sort((a, b) => b.count - a.count || armenianCompare(a.word, b.word));

    const coveredLemmas = corpusLemmas.size - missingLemmas.length;
    const pct = corpusLemmas.size > 0 ? Math.round((coveredLemmas / corpusLemmas.size) * 100) : 0;
    setCurrentResults(missingLemmas.slice(0, 500).map((m) => ({ word: m.word, length: Array.from(m.word).length, root: null })));

    body.innerHTML = `
      <div class="stats-grid">
        <div class="stat-card"><div class="stat-label">Corpus Unique Surface Words</div><div class="stat-value">${corpusWords.size.toLocaleString()}</div></div>
        <div class="stat-card"><div class="stat-label">Corpus Annotated Lemmas</div><div class="stat-value">${corpusLemmas.size.toLocaleString()}</div></div>
        <div class="stat-card"><div class="stat-label">Covered in Active Lexicon</div><div class="stat-value" style="color:var(--ok)">${coveredLemmas.toLocaleString()} (${pct}%)</div></div>
        <div class="stat-card"><div class="stat-label">Missing Annotated Lemmas</div><div class="stat-value" style="color:var(--warn)">${missingLemmas.length.toLocaleString()}</div></div>
      </div>
      <div class="panel">
        <h3 class="panel-title">Corpus Lemmas Missing from Active Lexicon (Top 200 by Frequency)</h3>
        <div class="table-wrap" style="max-height:360px;overflow-y:auto">
          <table>
            <thead><tr><th>Lemma</th><th>Corpus Occurrences</th></tr></thead>
            <tbody>
              ${missingLemmas.slice(0, 200).map((m) => `
                <tr><td class="word-cell">${esc(m.word)}</td><td class="mono">${m.count}</td></tr>
              `).join('') || `<tr><td colspan="2" class="muted">100% of annotated lemmas are in the active lexicon!</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderDocsTab(body, docs) {
    body.innerHTML = `
      <div class="panel">
        <div class="toolbar">
          <input type="text" id="crDocSearch" placeholder="Filter documents by title…" style="flex:1;min-width:200px" />
        </div>
        <div id="crDocList"></div>
      </div>
    `;

    const drawDocs = (q = '') => {
      const ql = q.trim().toLowerCase();
      const filtered = docs.filter((d) => !ql || d.title.toLowerCase().includes(ql)).slice(0, 120);
      $('#crDocList', body).innerHTML = `
        <div class="table-wrap" style="max-height:420px;overflow-y:auto">
          <table>
            <thead><tr><th>Title</th><th>Publication</th><th>Author</th><th>Year</th><th>Annotations</th></tr></thead>
            <tbody>
              ${filtered.map((d, i) => `
                <tr class="cr-doc-row" data-didx="${i}" style="cursor:pointer">
                  <td class="word-cell">${esc(d.title)}</td>
                  <td>${esc(corpus.publications[d.publicationId]?.name || d.publicationId || '—')}</td>
                  <td>${esc(corpus.authors[d.authorId]?.name || d.authorId || '—')}</td>
                  <td class="mono">${d.year || '—'}</td>
                  <td class="mono">${d.annotations.length}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
      $$('.cr-doc-row', body).forEach((row) => {
        row.addEventListener('click', () => openReader(filtered[Number(row.dataset.didx)]));
      });
    };

    $('#crDocSearch', body).addEventListener('input', (e) => drawDocs(e.target.value));
    drawDocs();
  }

  draw();
}
