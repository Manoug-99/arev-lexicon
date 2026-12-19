import { downloadTextFile, formatExportData } from './exporter.js';
import { loadCustomDatasetJson, setProgressListener, staticRequest } from './staticEngine.js';
import { renderHangmanGame, renderSpellingGame, renderUnscrambleGame, renderWordleGame } from './games.js';
import { renderAdminLexicon } from './adminLexicon.js';
import { renderBoggleLab } from './boggleLab.js';
import { renderCrosswordLab } from './crosswordLab.js';
import { renderCorpusLab } from './corpusLab.js';

let useStaticMode = false;

const TOOL_TITLES = {
  dashboard: 'Dashboard',
  explorer: 'Word Explorer',
  browser: 'Alphabetical Browser',
  roots: 'Root Explorer',
  'corpus-lab': 'Corpus & Concordance Lab',
  'length-gen': 'Word Length Generator',
  positions: 'Letter Position Finder',
  patterns: 'Word Pattern Search',
  subwords: 'Subword Finder',
  anagrams: 'Anagram Finder',
  random: 'Random Word Generator',
  validator: 'Word List Validator',
  duplicates: 'Duplicate Detector',
  'length-stats': 'Word Length Statistics',
  'letter-freq': 'Letter Frequency Analyzer',
  'compare-lists': 'Word List Comparison',
  'compare-datasets': 'Dataset Comparison',
  'upload-dataset': 'Upload Custom Dataset',
  'game-wordle': 'Wordle',
  'game-hangman': 'Hangman',
  'game-unscramble': 'Unscramble',
  'game-boggle': 'Boggle (4×4)',
  'game-spelling': 'Spelling Quiz',
  'boggle-lab': '4×4 Boggle Level Lab',
  'crossword-lab': 'Crossword Level Lab',
  'admin-lexicon': 'Edit Lexicon (Admin)',
  about: 'About Արեւ'
};

const state = {
  dataset: 'full',
  scope: 'lemmas',
  view: 'dashboard',
  alphabet: [],
  statsCache: {},
  selectedWords: new Map(), // word -> item object
  currentResults: [],       // current view's result items
  recentTools: JSON.parse(localStorage.getItem('arev_recent_tools') || '["explorer","length-gen","patterns","validator"]'),
  explorerPrefill: null
};

// Helpers
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function api(url, options = {}) {
  if (useStaticMode || state.dataset === 'corpus' || state.dataset === 'custom') {
    return staticRequest(url, options);
  }
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function formatBytes(bytes) {
  if (!bytes) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function setupDownloadProgress() {
  const banner = $('#downloadBanner');
  const labelEl = $('#downloadLabel');
  const metaEl = $('#downloadMeta');
  const fillEl = $('#downloadFill');

  setProgressListener((info) => {
    if (!banner) return;
    if (info.phase === 'done') {
      fillEl.style.width = '100%';
      setTimeout(() => banner.classList.add('hidden'), 250);
      return;
    }
    banner.classList.remove('hidden');
    if (info.phase === 'indexing') {
      labelEl.textContent = `Indexing ${info.label} in browser…`;
      metaEl.textContent = 'Almost ready';
      fillEl.style.width = '100%';
    } else {
      labelEl.textContent = `Downloading ${info.label}…`;
      if (info.total > 0) {
        metaEl.textContent = `${formatBytes(info.loaded)} / ${formatBytes(info.total)} (${info.percent}%)`;
        fillEl.style.width = `${info.percent}%`;
      } else {
        metaEl.textContent = `${formatBytes(info.loaded)} downloaded`;
        fillEl.style.width = '60%';
      }
    }
  });
}

function recordRecentTool(view) {
  if (view === 'dashboard') return;
  state.recentTools = [view, ...state.recentTools.filter((v) => v !== view)].slice(0, 6);
  localStorage.setItem('arev_recent_tools', JSON.stringify(state.recentTools));
}

function updateSelectionBadges() {
  const count = state.selectedWords.size;
  $('#selectedCountBadge').textContent = count;
  $('#exportSelectedCount').textContent = count;
  $('#exportCurrentCount').textContent = state.currentResults.length;
}

function setCurrentResults(items) {
  state.currentResults = Array.isArray(items) ? items : [];
  updateSelectionBadges();
}

function toggleSelectWord(item, checked) {
  if (checked) {
    state.selectedWords.set(item.word, item);
  } else {
    state.selectedWords.delete(item.word);
  }
  updateSelectionBadges();
}

function renderResultsTable(items, { showCheckbox = true, sortable = false, sortBy = 'alpha', sortDir = 'asc', onSort = null, extraCol = null } = {}) {
  if (!items || items.length === 0) {
    return `<div class="empty-state">No matching Western Armenian words found in the active dataset.</div>`;
  }

  const sortArrow = (col) => (sortable && sortBy === col ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');

  const rows = items.map((it, idx) => {
    const checked = state.selectedWords.has(it.word) ? 'checked' : '';
    const rootHtml = it.root
      ? `<span class="badge badge-ok">${esc(it.root)}</span>`
      : `<span class="muted" title="Dataset does not provide root data">—</span>`;

    return `
      <tr data-idx="${idx}">
        ${showCheckbox ? `<td><input type="checkbox" class="row-select" data-idx="${idx}" ${checked} /></td>` : ''}
        <td class="word-cell">
          ${it.lexemeId
            ? `<button class="word-link" data-lexeme="${esc(it.lexemeId)}">${esc(it.word)}</button>`
            : esc(it.word)}
        </td>
        <td class="mono">${it.length}</td>
        <td>${it.definition ? esc(it.definition) : '<span class="muted">—</span>'}</td>
        <td>${rootHtml}</td>
        <td>${it.grammaticalInfo ? `<span class="badge">${esc(it.grammaticalInfo)}</span>` : '<span class="muted">—</span>'}</td>
        ${extraCol ? `<td>${extraCol.render(it)}</td>` : ''}
      </tr>
    `;
  }).join('');

  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            ${showCheckbox ? `<th style="width:36px"><input type="checkbox" id="selectAllRows" title="Select all visible" /></th>` : ''}
            <th class="${sortable ? 'sortable' : ''}" data-sort="alpha">Word${sortArrow('alpha')}</th>
            <th class="${sortable ? 'sortable' : ''}" data-sort="length">Length${sortArrow('length')}</th>
            <th>Definition</th>
            <th>Root</th>
            <th class="${sortable ? 'sortable' : ''}" data-sort="pos">Grammar${sortArrow('pos')}</th>
            ${extraCol ? `<th>${esc(extraCol.header)}</th>` : ''}
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function bindTableEvents(container, items, onSort) {
  const selectAll = $('#selectAllRows', container);
  if (selectAll) {
    selectAll.addEventListener('change', (e) => {
      const checked = e.target.checked;
      $$('.row-select', container).forEach((cb) => {
        cb.checked = checked;
        const item = items[Number(cb.dataset.idx)];
        if (item) toggleSelectWord(item, checked);
      });
    });
  }

  $$('.row-select', container).forEach((cb) => {
    cb.addEventListener('change', (e) => {
      const item = items[Number(cb.dataset.idx)];
      if (item) toggleSelectWord(item, e.target.checked);
    });
  });

  $$('.word-link', container).forEach((btn) => {
    btn.addEventListener('click', () => openLexemeModal(btn.dataset.lexeme));
  });

  if (onSort) {
    $$('th.sortable', container).forEach((th) => {
      th.addEventListener('click', () => onSort(th.dataset.sort));
    });
  }
}

async function openLexemeModal(lexemeId) {
  const backdrop = $('#lexemeModalBackdrop');
  const body = $('#lexemeModalBody');
  backdrop.classList.remove('hidden');
  body.innerHTML = '<p class="muted">Loading lexeme entry…</p>';

  try {
    const data = await api(`/api/lexeme/${encodeURIComponent(lexemeId)}?dataset=${state.dataset}`);
    $('#lexemeModalTitle').textContent = data.description || data.lexemeId;
    $('#lexemeModalSub').textContent = `Lexeme ID: ${data.lexemeId} · Type: ${data.lemmaType || '—'} · Verified Root: Not provided in dataset`;

    body.innerHTML = data.lemmas.map((lm) => `
      <div class="panel">
        <div class="toolbar">
          <div>
            <strong class="armenian-serif" style="font-size:17px">${esc(lm.lemmaString)}</strong>
            <span class="badge badge-accent" style="margin-left:8px">${esc(lm.partOfSpeech)}</span>
          </div>
          <span class="muted">${lm.numWordForms} word forms</span>
        </div>
        ${lm.lemmaDisplayString ? `<p class="muted" style="margin-top:0">${esc(lm.lemmaDisplayString)}</p>` : ''}
        <div class="table-wrap" style="max-height:240px;overflow-y:auto">
          <table>
            <thead><tr><th>Form</th><th>Inflection</th><th>Grammatical Details</th></tr></thead>
            <tbody>
              ${lm.wordForms.map((wf) => `
                <tr>
                  <td class="word-cell">${esc(wf.word)}</td>
                  <td class="mono">${esc(wf.inflectionId)}</td>
                  <td>${esc(wf.grammaticalEn || '—')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `).join('');
  } catch (err) {
    body.innerHTML = `<div class="notice">${esc(err.message)}</div>`;
  }
}

const POS_VALUES = [
  'NOUN',
  'VERB',
  'ADJECTIVE',
  'ADVERB',
  'ADPOSITION',
  'CONJUNCTION',
  'DETERMINER',
  'INTERJECTION'
];

function posOptionsHtml(selected = '') {
  return `<option value="">All Grammar Types</option>` + POS_VALUES.map((pos) =>
    `<option value="${pos}" ${pos === selected ? 'selected' : ''}>${pos}</option>`
  ).join('');
}

function letterOptionsHtml(selected = '') {
  return `<option value="">Any</option>` + state.alphabet.map((ch) =>
    `<option value="${ch}" ${ch === selected ? 'selected' : ''}>${ch}</option>`
  ).join('');
}

// ==========================================
// VIEWS
// ==========================================

async function renderDashboard() {
  const ws = $('#workspace');
  ws.innerHTML = `<div class="page-header"><div><h1>Dashboard</h1><p>Loading active lexicon statistics…</p></div></div>`;

  const data = await api(`/api/stats?dataset=${state.dataset}&scope=${state.scope}`);
  const st = data.activeStats;
  const dsLabel = state.dataset === 'custom'
    ? (data.metadata.version || 'Custom Dataset')
    : state.dataset === 'corpus'
      ? 'Corpus Only (399 Docs)'
      : 'Full Lexicon';
  const scopeLabel = state.scope === 'forms' ? 'Unique Word Forms' : 'Lemmas (Headwords)';
  const maxLenCount = Math.max(1, ...st.lengthDistribution.map((d) => d.count));

  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Արեւ — ${dsLabel}</h1>
        <p>Active Dataset: <strong>${dsLabel}</strong> · Scope: <strong>${scopeLabel}</strong></p>
      </div>
      <div class="toolbar-group">
        <button class="btn btn-primary btn-sm" data-goto="explorer">Open Word Explorer</button>
        <button class="btn btn-secondary btn-sm" data-goto="validator">Validate Word List</button>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">Total Entries (${scopeLabel})</div>
        <div class="stat-value">${st.totalWords.toLocaleString()}</div>
        <div class="stat-sub">${data.metadata.numLexemes?.toLocaleString() || '—'} lexemes</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Unique Words</div>
        <div class="stat-value">${st.uniqueWords.toLocaleString()}</div>
        <div class="stat-sub">${st.singleWordCount.toLocaleString()} single-word</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Average Word Length</div>
        <div class="stat-value">${st.avgWordLength}</div>
        <div class="stat-sub">characters</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Shortest / Longest</div>
        <div class="stat-value">${st.minLength} / ${st.maxLength}</div>
        <div class="stat-sub armenian-serif">${esc(st.shortestWords[0] || '—')} · ${esc((st.longestWords[0] || '—').slice(0, 14))}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Duplicate Entries</div>
        <div class="stat-value">${st.duplicateEntriesCount.toLocaleString()}</div>
        <div class="stat-sub">${st.duplicateGroupsCount.toLocaleString()} repeated forms</div>
      </div>
    </div>

    <div class="two-col">
      <div class="panel">
        <h3 class="panel-title">Words by Length</h3>
        ${st.lengthDistribution.slice(0, 16).map((d) => `
          <div class="bar-row">
            <span class="mono">${d.length} ch</span>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.round((d.count / maxLenCount) * 100)}%"></div></div>
            <span class="mono" style="text-align:right">${d.count.toLocaleString()}</span>
          </div>
        `).join('')}
      </div>

      <div class="panel">
        <h3 class="panel-title">Recently Used &amp; Quick Tools</h3>
        <div class="quick-grid">
          ${state.recentTools.map((t) => `
            <button class="quick-card" data-goto="${t}">
              <div class="quick-card-title">${esc(TOOL_TITLES[t] || t)}</div>
              <div class="quick-card-desc">Open ${esc(TOOL_TITLES[t] || t)}</div>
            </button>
          `).join('')}
          <button class="quick-card" data-goto="positions">
            <div class="quick-card-title">Letter Position Finder</div>
            <div class="quick-card-desc">Find words by exact letter slots</div>
          </button>
          <button class="quick-card" data-goto="compare-datasets">
            <div class="quick-card-title">Dataset Comparison</div>
            <div class="quick-card-desc">Compare Full vs Sample Lexicon</div>
          </button>
        </div>
      </div>
    </div>
  `;

  $$('[data-goto]', ws).forEach((el) => {
    el.addEventListener('click', () => navigate(el.dataset.goto));
  });
}

async function renderExplorer() {
  const ws = $('#workspace');
  const preQuery = state.explorerPrefill || '';
  state.explorerPrefill = null;

  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Word Explorer</h1>
        <p>Advanced multi-criteria search across Western Armenian vocabulary</p>
      </div>
    </div>

    <form class="panel" id="explorerForm">
      <div class="form-grid">
        <div class="field">
          <label>Search Query</label>
          <input type="text" id="exQuery" value="${esc(preQuery)}" placeholder="բառ…" />
        </div>
        <div class="field">
          <label>Match Mode</label>
          <select id="exMode">
            <option value="partial">Partial / Contains</option>
            <option value="exact">Exact Match</option>
            <option value="startsWith">Starts With</option>
            <option value="endsWith">Ends With</option>
            <option value="pattern">Pattern (? wildcard)</option>
          </select>
        </div>
        <div class="field">
          <label>Grammar (Part of Speech)</label>
          <select id="exPos">${posOptionsHtml()}</select>
        </div>
        <div class="field">
          <label>Min Length</label>
          <input type="number" id="exMinLen" min="1" placeholder="Any" />
        </div>
        <div class="field">
          <label>Max Length</label>
          <input type="number" id="exMaxLen" min="1" placeholder="Any" />
        </div>
        <div class="field">
          <label>First Letter</label>
          <select id="exFirst">${letterOptionsHtml()}</select>
        </div>
        <div class="field">
          <label>Last Letter</label>
          <select id="exLast">${letterOptionsHtml()}</select>
        </div>
        <div class="field">
          <label>Required Letters</label>
          <input type="text" id="exReq" placeholder="e.g. ա ր" />
        </div>
        <div class="field">
          <label>Excluded Letters</label>
          <input type="text" id="exExc" placeholder="e.g. ղ ծ" />
        </div>
        <div class="field">
          <label>Position Filter (e.g. 2:ա)</label>
          <input type="text" id="exPosCond" placeholder="pos:letter, e.g. 1:բ,4:ր" />
        </div>
        <div class="field">
          <label>Include Pattern</label>
          <input type="text" id="exIncPat" placeholder="e.g. ու?ն" />
        </div>
        <div class="field">
          <label>Exclude Pattern</label>
          <input type="text" id="exExcPat" placeholder="e.g. չ" />
        </div>
        <div class="field">
          <label>Results Per Page</label>
          <select id="exPageSize">
            <option value="50" selected>50</option>
            <option value="100">100</option>
            <option value="250">250</option>
            <option value="500">500</option>
            <option value="0">All (No Cap)</option>
          </select>
        </div>
      </div>

      <div class="toolbar" style="margin-top:8px;margin-bottom:0">
        <div class="toolbar-group checkbox-row">
          <label><input type="checkbox" id="exSingle" checked /> Single-word entries only</label>
          <label><input type="checkbox" id="exDedup" /> Exclude duplicate words</label>
        </div>
        <div class="toolbar-group">
          <button type="reset" class="btn btn-ghost btn-sm" id="exReset">Reset</button>
          <button type="submit" class="btn btn-primary">Search Lexicon</button>
        </div>
      </div>
    </form>

    <div class="toolbar" id="exMeta"></div>
    <div id="exResults"></div>
    <div class="pagination" id="exPagination"></div>
  `;

  let sortBy = 'alpha';
  let sortDir = 'asc';
  let page = 1;

  function parsePosConds(str) {
    return str
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((part) => {
        const [p, l] = part.split(':').map((x) => x.trim());
        return { position: Number(p), letter: l };
      })
      .filter((c) => c.position > 0 && c.letter);
  }

  async function runSearch(newPage = 1) {
    page = newPage;
    const payload = {
      dataset: state.dataset,
      scope: state.scope,
      query: $('#exQuery').value,
      matchMode: $('#exMode').value,
      partOfSpeech: $('#exPos').value,
      minLength: $('#exMinLen').value || null,
      maxLength: $('#exMaxLen').value || null,
      firstLetter: $('#exFirst').value,
      lastLetter: $('#exLast').value,
      requiredLetters: $('#exReq').value,
      excludedLetters: $('#exExc').value,
      positions: parsePosConds($('#exPosCond').value),
      includePattern: $('#exIncPat').value,
      excludePattern: $('#exExcPat').value,
      singleWordOnly: $('#exSingle').checked,
      dedup: $('#exDedup').checked,
      sortBy,
      sortDir,
      page,
      pageSize: Number($('#exPageSize').value),
      unlimited: $('#exPageSize').value === '0'
    };

    $('#exResults').innerHTML = '<p class="muted">Searching…</p>';
    const data = await api('/api/search', { method: 'POST', body: JSON.stringify(payload) });
    setCurrentResults(data.results);

    $('#exMeta').innerHTML = `
      <div><strong>${data.total.toLocaleString()}</strong> matching entries</div>
      <div class="toolbar-group">
        <button class="btn btn-secondary btn-sm" id="exExportAllBtn">Export Page Results</button>
      </div>
    `;
    $('#exExportAllBtn').addEventListener('click', openExportDrawer);

    $('#exResults').innerHTML = renderResultsTable(data.results, {
      sortable: true,
      sortBy,
      sortDir
    });
    bindTableEvents($('#exResults'), data.results, (col) => {
      if (sortBy === col) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
      else { sortBy = col; sortDir = 'asc'; }
      runSearch(1);
    });

    $('#exPagination').innerHTML = data.totalPages > 1 ? `
      <span>Page ${data.page} of ${data.totalPages}</span>
      <div class="toolbar-group">
        <button class="btn btn-secondary btn-sm" id="prevPageBtn" ${data.page <= 1 ? 'disabled' : ''}>Previous</button>
        <button class="btn btn-secondary btn-sm" id="nextPageBtn" ${data.page >= data.totalPages ? 'disabled' : ''}>Next</button>
      </div>
    ` : '';
    if ($('#prevPageBtn')) $('#prevPageBtn').addEventListener('click', () => runSearch(page - 1));
    if ($('#nextPageBtn')) $('#nextPageBtn').addEventListener('click', () => runSearch(page + 1));
  }

  $('#explorerForm').addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(1);
  });
  $('#exReset').addEventListener('click', () => setTimeout(() => runSearch(1), 10));
  runSearch(1);
}

async function renderLengthGenerator() {
  const ws = $('#workspace');
  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Word Length Generator</h1>
        <p>Generate Western Armenian word lists by exact length or length range</p>
      </div>
    </div>

    <form class="panel" id="lenForm">
      <div class="form-grid">
        <div class="field">
          <label>Exact Length</label>
          <input type="number" id="lgExact" min="1" max="40" value="5" />
        </div>
        <div class="field">
          <label>Min Length (if Exact empty)</label>
          <input type="number" id="lgMin" min="1" max="40" />
        </div>
        <div class="field">
          <label>Max Length (if Exact empty)</label>
          <input type="number" id="lgMax" min="1" max="40" />
        </div>
        <div class="field">
          <label>First Letter</label>
          <select id="lgFirst">${letterOptionsHtml()}</select>
        </div>
        <div class="field">
          <label>Last Letter</label>
          <select id="lgLast">${letterOptionsHtml()}</select>
        </div>
        <div class="field">
          <label>Required Letters</label>
          <input type="text" id="lgReq" placeholder="e.g. ա ր" />
        </div>
        <div class="field">
          <label>Excluded Letters</label>
          <input type="text" id="lgExc" placeholder="e.g. զ" />
        </div>
        <div class="field">
          <label>Position (pos:letter)</label>
          <input type="text" id="lgPos" placeholder="e.g. 2:ա" />
        </div>
        <div class="field">
          <label>Grammar (Part of Speech)</label>
          <select id="lgPosFilter">${posOptionsHtml()}</select>
        </div>
        <div class="field">
          <label>Sort By</label>
          <select id="lgSort">
            <option value="alpha">Alphabetical</option>
            <option value="length">Length</option>
          </select>
        </div>
        <div class="field">
          <label>Result Limit</label>
          <input type="number" id="lgLimit" min="1" value="100" />
        </div>
      </div>
      <div class="toolbar" style="margin-bottom:0">
        <div class="toolbar-group checkbox-row">
          <label><input type="checkbox" id="lgSingle" checked /> Single-word entries only</label>
          <label><input type="checkbox" id="lgDedup" /> Exclude duplicate words</label>
          <label><input type="checkbox" id="lgUnlimited" /> Remove maximum results cap</label>
        </div>
        <button type="submit" class="btn btn-primary">Generate Words</button>
      </div>
    </form>

    <div class="toolbar" id="lgMeta"></div>
    <div id="lgResults"></div>
  `;

  async function run() {
    const posList = $('#lgPos').value.split(',').map((s) => s.trim()).filter(Boolean).map((p) => {
      const [pos, letter] = p.split(':').map((x) => x.trim());
      return { position: Number(pos), letter };
    }).filter((c) => c.position > 0 && c.letter);

    const data = await api('/api/search', {
      method: 'POST',
      body: JSON.stringify({
        dataset: state.dataset,
        scope: state.scope,
        exactLength: $('#lgExact').value || null,
        minLength: $('#lgMin').value || null,
        maxLength: $('#lgMax').value || null,
        firstLetter: $('#lgFirst').value,
        lastLetter: $('#lgLast').value,
        partOfSpeech: $('#lgPosFilter').value,
        requiredLetters: $('#lgReq').value,
        excludedLetters: $('#lgExc').value,
        positions: posList,
        sortBy: $('#lgSort').value,
        singleWordOnly: $('#lgSingle').checked,
        dedup: $('#lgDedup').checked,
        pageSize: $('#lgUnlimited').checked ? 0 : (Number($('#lgLimit').value) || 100),
        unlimited: $('#lgUnlimited').checked
      })
    });
    setCurrentResults(data.results);
    $('#lgMeta').innerHTML = `<span><strong>${data.total.toLocaleString()}</strong> matching words (showing ${data.results.length})</span>`;
    $('#lgResults').innerHTML = renderResultsTable(data.results);
    bindTableEvents($('#lgResults'), data.results);
  }

  $('#lenForm').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  run();
}

async function renderPositionsFinder() {
  const ws = $('#workspace');
  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Letter Position Finder</h1>
        <p>Combine exact positional include/exclude conditions across the Western Armenian alphabet</p>
      </div>
    </div>

    <div class="panel">
      <div class="form-grid" style="margin-bottom:12px">
        <div class="field">
          <label>Word Length (optional)</label>
          <input type="number" id="posWordLen" min="1" max="30" value="5" />
        </div>
        <div class="field">
          <label>Grammar (Part of Speech)</label>
          <select id="posGrammar">${posOptionsHtml()}</select>
        </div>
        <div class="field">
          <label>Result Limit</label>
          <input type="number" id="posLimit" min="1" value="150" />
        </div>
        <div class="field" style="justify-content:flex-end">
          <div class="checkbox-row" style="padding-bottom:6px">
            <label><input type="checkbox" id="posUnlimited" /> Remove maximum results cap</label>
          </div>
        </div>
      </div>

      <div id="posConditions"></div>
      <div class="toolbar" style="margin-top:10px;margin-bottom:0">
        <button type="button" class="btn btn-secondary btn-sm" id="addPosCondBtn">+ Add Position Condition</button>
        <button type="button" class="btn btn-primary" id="runPosSearchBtn">Find Matching Words</button>
      </div>
    </div>

    <div class="toolbar" id="posMeta"></div>
    <div id="posResults"></div>
  `;

  const conditions = [
    { position: 1, letter: 'բ', negate: false },
    { position: 4, letter: 'ր', negate: false }
  ];

  function renderConds() {
    $('#posConditions').innerHTML = conditions.map((c, idx) => `
      <div class="toolbar-group" style="margin-bottom:8px">
        <select class="cond-negate" data-idx="${idx}">
          <option value="false" ${!c.negate ? 'selected' : ''}>Must have letter</option>
          <option value="true" ${c.negate ? 'selected' : ''}>Must NOT have letter</option>
        </select>
        <select class="cond-letter" data-idx="${idx}">${letterOptionsHtml(c.letter)}</select>
        <span>at position</span>
        <input type="number" class="cond-pos" data-idx="${idx}" min="1" max="30" value="${c.position}" style="width:74px" />
        <button type="button" class="btn btn-ghost btn-sm cond-del" data-idx="${idx}">Remove</button>
      </div>
    `).join('');

    $$('.cond-negate').forEach((el) => el.addEventListener('change', (e) => {
      conditions[Number(e.target.dataset.idx)].negate = e.target.value === 'true';
    }));
    $$('.cond-letter').forEach((el) => el.addEventListener('change', (e) => {
      conditions[Number(e.target.dataset.idx)].letter = e.target.value;
    }));
    $$('.cond-pos').forEach((el) => el.addEventListener('change', (e) => {
      conditions[Number(e.target.dataset.idx)].position = Number(e.target.value);
    }));
    $$('.cond-del').forEach((el) => el.addEventListener('click', (e) => {
      conditions.splice(Number(e.target.dataset.idx), 1);
      renderConds();
    }));
    enhanceControls($('#posConditions'));
  }

  async function run() {
    const data = await api('/api/search', {
      method: 'POST',
      body: JSON.stringify({
        dataset: state.dataset,
        scope: state.scope,
        exactLength: $('#posWordLen').value || null,
        partOfSpeech: $('#posGrammar').value,
        positions: conditions,
        singleWordOnly: true,
        pageSize: $('#posUnlimited').checked ? 0 : (Number($('#posLimit').value) || 150),
        unlimited: $('#posUnlimited').checked
      })
    });
    setCurrentResults(data.results);
    $('#posMeta').innerHTML = `<span><strong>${data.total.toLocaleString()}</strong> matching words</span>`;
    $('#posResults').innerHTML = renderResultsTable(data.results);
    bindTableEvents($('#posResults'), data.results);
  }

  $('#addPosCondBtn').addEventListener('click', () => {
    conditions.push({ position: 2, letter: 'ա', negate: false });
    renderConds();
  });
  $('#runPosSearchBtn').addEventListener('click', run);
  renderConds();
  run();
}

async function renderPatternSearch() {
  const ws = $('#workspace');
  const presets = [
    { label: 'Ա???Ր', pat: 'Ա???Ր' },
    { label: '?Ա??', pat: '?Ա??' },
    { label: '???ԵՍ', pat: '???ԵՍ' },
    { label: 'ԱՆ*ՈՒԹԻՒՆ', pat: 'ԱՆ*ՈՒԹԻՒՆ' },
    { label: '*ԱԿԱՆ', pat: '*ԱԿԱՆ' },
    { label: '*ԵԼ (Verbs)', pat: '*ԵԼ' },
    { label: '[բպփ]ա??', pat: '[բպփ]ա??' },
    { label: '??Ա?Ա?', pat: '??Ա?Ա?' },
    { label: 'Զ*Ն', pat: 'Զ*Ն' }
  ];

  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Word Pattern Search</h1>
        <p>Wildcards: <code>?</code> single letter, <code>*</code> zero or more letters, <code>[աեիո]</code> letter set, <code>[^աե]</code> exclude set</p>
      </div>
    </div>

    <form class="panel" id="patForm">
      <div class="field">
        <label>Quick Pattern Presets (click to add)</label>
        <div class="chip-row">
          ${presets.map((p) => `<button type="button" class="chip-btn armenian-serif pat-preset" data-pat="${esc(p.pat)}">${esc(p.label)}</button>`).join('')}
        </div>
      </div>
      <div class="form-grid" style="margin-bottom:8px">
        <div class="field" style="grid-column:span 2">
          <label>Patterns (one per line)</label>
          <textarea id="patInput" rows="4" class="armenian-serif">Ա???Ր
?Ա??
???ԵՍ
ԱՆ*ՈՒԹԻՒՆ
*ԱԿԱՆ</textarea>
        </div>
        <div class="field">
          <label>Grammar (Part of Speech)</label>
          <select id="patPos">${posOptionsHtml()}</select>
        </div>
      </div>
      <div class="toolbar" style="margin-bottom:0">
        <div class="toolbar-group checkbox-row">
          <label><input type="checkbox" id="patSingle" checked /> Single-word entries only</label>
          <label><input type="checkbox" id="patUnlimited" /> Remove maximum results cap</label>
          <label>Limit <input type="number" id="patLimit" min="1" value="300" style="width:82px;margin-left:4px" /></label>
        </div>
        <button type="submit" class="btn btn-primary">Search Patterns</button>
      </div>
    </form>

    <div id="patSummary" class="stats-grid"></div>
    <div id="patResults"></div>
  `;

  $$('.pat-preset', ws).forEach((btn) => {
    btn.addEventListener('click', () => {
      const box = $('#patInput');
      const lines = box.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (!lines.includes(btn.dataset.pat)) {
        box.value = [...lines, btn.dataset.pat].join('\n');
      }
      run();
    });
  });

  async function run() {
    const patterns = $('#patInput').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const data = await api('/api/patterns', {
      method: 'POST',
      body: JSON.stringify({
        dataset: state.dataset,
        scope: state.scope,
        patterns,
        partOfSpeech: $('#patPos').value,
        singleWordOnly: $('#patSingle').checked,
        limit: Number($('#patLimit').value) || 300,
        unlimited: $('#patUnlimited').checked
      })
    });
    setCurrentResults(data.results);

    $('#patSummary').innerHTML = Object.entries(data.byPattern).map(([pat, info]) => `
      <div class="stat-card">
        <div class="stat-label armenian-serif">${esc(pat)}</div>
        <div class="stat-value">${info.count.toLocaleString()}</div>
        <div class="stat-sub">matches</div>
      </div>
    `).join('');

    $('#patResults').innerHTML = renderResultsTable(data.results, {
      extraCol: { header: 'Pattern', render: (it) => `<span class="badge badge-accent armenian-serif">${esc(it.matchedPattern)}</span>` }
    });
    bindTableEvents($('#patResults'), data.results);
  }

  $('#patForm').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  run();
}

async function renderSubwords() {
  const ws = $('#workspace');
  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Subword Finder</h1>
        <p>Identify shorter lexicon-verified words contained within a longer Western Armenian word</p>
      </div>
    </div>

    <form class="panel" id="subForm">
      <div class="form-grid">
        <div class="field">
          <label>Main Word</label>
          <input type="text" id="subWord" value="բառարան" class="armenian-serif" />
        </div>
        <div class="field">
          <label>Min Subword Length</label>
          <input type="number" id="subMin" min="1" max="20" value="2" />
        </div>
        <div class="field">
          <label>Max Subword Length</label>
          <input type="number" id="subMax" min="2" max="30" value="15" />
        </div>
      </div>
      <div class="toolbar" style="margin-bottom:0">
        <div class="checkbox-row">
          <label><input type="checkbox" id="subContig" checked /> Contiguous substrings only (exact position)</label>
        </div>
        <button type="submit" class="btn btn-primary">Find Verified Subwords</button>
      </div>
    </form>

    <div class="toolbar" id="subMeta"></div>
    <div id="subResults"></div>
  `;

  async function run() {
    const data = await api('/api/subwords', {
      method: 'POST',
      body: JSON.stringify({
        dataset: state.dataset,
        scope: state.scope,
        word: $('#subWord').value,
        minLength: Number($('#subMin').value) || 2,
        maxLength: Number($('#subMax').value) || 15,
        contiguousOnly: $('#subContig').checked
      })
    });
    let list = [...data.results];
    let sortBy = 'length';
    let sortDir = 'desc';

    const drawTable = () => {
      const dir = sortDir === 'asc' ? 1 : -1;
      list.sort((a, b) => {
        if (sortBy === 'length') return (a.length - b.length) * dir || a.word.localeCompare(b.word);
        if (sortBy === 'pos') return (a.partOfSpeech || '').localeCompare(b.partOfSpeech || '') * dir || a.word.localeCompare(b.word);
        return a.word.localeCompare(b.word) * dir;
      });
      setCurrentResults(list);
      $('#subResults').innerHTML = renderResultsTable(list, {
        sortable: true,
        sortBy,
        sortDir,
        extraCol: {
          header: 'Position',
          render: (it) => it.positions?.length
            ? it.positions.map((p) => `<span class="badge mono">${p.start}–${p.end}</span>`).join(' ')
            : '<span class="muted">letter subset</span>'
        }
      });
      bindTableEvents($('#subResults'), list, (col) => {
        if (sortBy === col) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        else { sortBy = col; sortDir = col === 'length' ? 'desc' : 'asc'; }
        drawTable();
      });
    };

    $('#subMeta').innerHTML = `<span><strong>${data.total}</strong> verified subwords found in <strong>${esc(data.input)}</strong></span>`;
    drawTable();
  }

  $('#subForm').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  run();
}

async function renderAnagrams() {
  const ws = $('#workspace');
  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Anagram Finder</h1>
        <p>Find exact anagrams or subset words from a pool of Armenian letters</p>
      </div>
    </div>

    <form class="panel" id="anaForm">
      <div class="form-grid">
        <div class="field">
          <label>Available Letters</label>
          <input type="text" id="anaLetters" value="բառարան" class="armenian-serif" />
        </div>
        <div class="field">
          <label>Mode</label>
          <select id="anaMode">
            <option value="subset">Subset (any valid shorter words)</option>
            <option value="exact">Exact Anagrams (all letters)</option>
          </select>
        </div>
        <div class="field">
          <label>Min Length</label>
          <input type="number" id="anaMin" min="1" max="25" value="2" />
        </div>
        <div class="field">
          <label>Max Length</label>
          <input type="number" id="anaMax" min="2" max="25" value="15" />
        </div>
        <div class="field">
          <label>Grammar (Part of Speech)</label>
          <select id="anaPos">${posOptionsHtml()}</select>
        </div>
      </div>
      <div class="toolbar" style="margin-bottom:0">
        <div class="toolbar-group checkbox-row">
          <label><input type="checkbox" id="anaUnlimited" /> Remove maximum results cap</label>
          <label>Limit <input type="number" id="anaLimit" min="1" value="300" style="width:82px;margin-left:4px" /></label>
        </div>
        <button type="submit" class="btn btn-primary">Find Anagrams</button>
      </div>
    </form>

    <div class="toolbar" id="anaMeta"></div>
    <div id="anaResults"></div>
  `;

  async function run() {
    const data = await api('/api/anagrams', {
      method: 'POST',
      body: JSON.stringify({
        dataset: state.dataset,
        scope: state.scope,
        letters: $('#anaLetters').value,
        mode: $('#anaMode').value,
        minLength: Number($('#anaMin').value) || 2,
        maxLength: Number($('#anaMax').value) || 15,
        partOfSpeech: $('#anaPos').value,
        limit: Number($('#anaLimit').value) || 300,
        unlimited: $('#anaUnlimited').checked
      })
    });
    let list = [...data.results];
    let sortBy = 'length';
    let sortDir = 'desc';

    const drawTable = () => {
      const dir = sortDir === 'asc' ? 1 : -1;
      list.sort((a, b) => {
        if (sortBy === 'length') return (a.length - b.length) * dir || a.word.localeCompare(b.word);
        if (sortBy === 'pos') return (a.partOfSpeech || '').localeCompare(b.partOfSpeech || '') * dir || a.word.localeCompare(b.word);
        return a.word.localeCompare(b.word) * dir;
      });
      setCurrentResults(list);
      $('#anaResults').innerHTML = renderResultsTable(list, {
        sortable: true,
        sortBy,
        sortDir
      });
      bindTableEvents($('#anaResults'), list, (col) => {
        if (sortBy === col) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        else { sortBy = col; sortDir = col === 'length' ? 'desc' : 'asc'; }
        drawTable();
      });
    };

    $('#anaMeta').innerHTML = `<span><strong>${data.total}</strong> matching words</span>`;
    drawTable();
  }

  $('#anaForm').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  run();
}

async function renderRoots() {
  const ws = $('#workspace');
  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Root Explorer</h1>
        <p>Inspect root metadata and algorithmic stem groupings</p>
      </div>
    </div>

    <div class="notice">
      <strong>Linguistic Accuracy Notice:</strong> The active dataset does not contain a verified root field. Any stem/derivative groupings below are <strong>algorithmically suggested</strong> heuristics and are explicitly labeled as unverified.
    </div>

    <form class="panel" id="rootForm">
      <div class="toolbar" style="margin-bottom:0">
        <input type="text" id="rootQuery" placeholder="Enter a word to inspect stem &amp; derivatives (leave blank for top groups)…" style="flex:1" />
        <button type="submit" class="btn btn-primary">Analyze</button>
      </div>
    </form>

    <div id="rootOutput"></div>
  `;

  async function run() {
    const q = $('#rootQuery').value.trim();
    const data = await api(`/api/roots?dataset=${state.dataset}&query=${encodeURIComponent(q)}`);
    if (!q) {
      $('#rootOutput').innerHTML = data.groups.map((g) => `
        <div class="panel">
          <div class="toolbar">
            <div>
              <strong class="armenian-serif" style="font-size:16px">${esc(g.suggestedStem)}</strong>
              <span class="badge badge-warn" style="margin-left:8px">Algorithmic Stem (Unverified)</span>
            </div>
            <span class="muted">${g.count} lemmas</span>
          </div>
          <div>${g.words.map((w) => `<span class="badge" style="margin:2px">${esc(w.word)}</span>`).join('')}</div>
        </div>
      `).join('');
      return;
    }

    setCurrentResults(data.derivatives);
    $('#rootOutput').innerHTML = `
      <div class="panel">
        <div class="toolbar">
          <div>
            <strong>Query:</strong> <span class="armenian-serif">${esc(data.query)}</span> ·
            <strong>Verified Dataset Root:</strong> <span class="muted">None</span> ·
            <strong>Algorithmic Stem:</strong> <span class="badge badge-warn armenian-serif">${esc(data.algorithmicAnalysis.suggestedStem)}</span>
          </div>
          <span class="muted">${data.derivatives.length} candidate derivatives</span>
        </div>
      </div>
      ${renderResultsTable(data.derivatives, {
        extraCol: { header: 'Suggested Stem', render: (it) => `<span class="badge badge-warn armenian-serif">${esc(it.suggestedStem)}</span>` }
      })}
    `;
    bindTableEvents($('#rootOutput'), data.derivatives);
  }

  $('#rootForm').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  run();
}

async function renderValidator() {
  const ws = $('#workspace');
  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Word List Validator</h1>
        <p>Validate game vocabulary lists against the active Western Armenian lexicon</p>
      </div>
    </div>

    <form class="panel" id="valForm">
      <div class="field">
        <label>Paste Words (one per line or comma-separated) or Upload TXT/CSV</label>
        <textarea id="valInput" rows="7" class="armenian-serif" placeholder="բառ&#10;արտացոլել&#10;անհատ">զսպումն
արտացոլել
արտացոլել
կազմակերպական
անհատ
ՍխալԲառ</textarea>
      </div>
      <div class="toolbar" style="margin-bottom:0">
        <input type="file" id="valFile" accept=".txt,.csv" />
        <button type="submit" class="btn btn-primary">Validate Word List</button>
      </div>
    </form>

    <div id="valReport"></div>
  `;

  $('#valFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    $('#valInput').value = await file.text();
  });

  async function run() {
    const words = $('#valInput').value.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
    const data = await api('/api/validate', {
      method: 'POST',
      body: JSON.stringify({ dataset: state.dataset, scope: state.scope, words })
    });

    setCurrentResults(data.cleanList.map((w) => ({ word: w, length: Array.from(w).length, root: null })));

    $('#valReport').innerHTML = `
      <div class="stats-grid">
        <div class="stat-card"><div class="stat-label">Total Input</div><div class="stat-value">${data.totalInput}</div></div>
        <div class="stat-card"><div class="stat-label">Valid Words</div><div class="stat-value" style="color:var(--ok)">${data.validCount}</div></div>
        <div class="stat-card"><div class="stat-label">Invalid / Missing</div><div class="stat-value" style="color:var(--err)">${data.invalidCount}</div></div>
        <div class="stat-card"><div class="stat-label">Duplicates</div><div class="stat-value" style="color:var(--warn)">${data.duplicateCount}</div></div>
        <div class="stat-card"><div class="stat-label">Clean Unique List</div><div class="stat-value">${data.cleanList.length}</div></div>
      </div>

      <div class="two-col">
        <div class="panel">
          <div class="toolbar">
            <h3 class="panel-title" style="margin:0">Valid Words (${data.valid.length})</h3>
          </div>
          <div class="table-wrap" style="max-height:280px;overflow-y:auto">
            <table>
              <thead><tr><th>Word</th><th>Len</th><th>POS</th><th>Algorithmic Stem</th></tr></thead>
              <tbody>
                ${data.valid.map((v) => `
                  <tr>
                    <td class="word-cell">${esc(v.word)}</td>
                    <td class="mono">${v.length}</td>
                    <td><span class="badge">${esc(v.partOfSpeech || '—')}</span></td>
                    <td><span class="badge badge-warn">${esc(v.suggestedStem)}</span></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <h3 class="panel-title">Invalid &amp; Duplicate Report</h3>
          ${data.invalid.length ? `
            <p><strong>Invalid / Not in Dataset:</strong></p>
            <div>${data.invalid.map((inv) => `<span class="badge badge-err" style="margin:2px">${esc(inv.word)} (line ${inv.line})${inv.suggestion ? ` → ${esc(inv.suggestion)}` : ''}</span>`).join('')}</div>
          ` : '<p class="muted">No invalid words.</p>'}
          ${data.duplicates.length ? `
            <p style="margin-top:12px"><strong>Duplicates:</strong></p>
            <div>${data.duplicates.map((d) => `<span class="badge badge-warn" style="margin:2px">${esc(d.word)} (×${d.occurrence})</span>`).join('')}</div>
          ` : ''}
          ${data.repeatedSuggestedStems.length ? `
            <p style="margin-top:12px"><strong>Repeated Algorithmic Stems (Unverified):</strong></p>
            <div>${data.repeatedSuggestedStems.map((s) => `<span class="badge" style="margin:2px">${esc(s.stem)}: ${esc(s.words.join(', '))}</span>`).join('')}</div>
          ` : ''}
        </div>
      </div>

      <div class="panel">
        <div class="toolbar">
          <h3 class="panel-title" style="margin:0">Clean Validated List (${data.cleanList.length} unique words)</h3>
          <button class="btn btn-primary btn-sm" id="valExportCleanBtn">Open in Export Toolkit</button>
        </div>
        <textarea class="code-box" rows="5" readonly>${esc(data.cleanList.join('\n'))}</textarea>
      </div>
    `;
    $('#valExportCleanBtn').addEventListener('click', openExportDrawer);
  }

  $('#valForm').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  run();
}

async function renderBrowser() {
  const ws = $('#workspace');
  let activeLetter = state.alphabet[0] || 'ա';
  let page = 1;

  ws.innerHTML = `
    <div class="page-header">
      <div><h1>Alphabetical Word Browser</h1><p>Browse Western Armenian entries letter by letter</p></div>
    </div>
    <div class="alpha-grid" id="alphaBar">
      ${state.alphabet.map((ch) => `<button class="alpha-btn ${ch === activeLetter ? 'active' : ''}" data-ch="${ch}">${ch}</button>`).join('')}
    </div>
    <div class="toolbar" id="brMeta"></div>
    <div id="brResults"></div>
    <div class="pagination" id="brPagination"></div>
  `;

  let brPageSize = 60;
  let brPos = '';
  let brDedup = false;

  async function load(newPage = 1) {
    page = newPage;
    const unlimited = brPageSize === 0;
    const data = await api(`/api/browse?dataset=${state.dataset}&scope=${state.scope}&letter=${encodeURIComponent(activeLetter)}&partOfSpeech=${encodeURIComponent(brPos)}&dedup=${brDedup}&page=${page}&pageSize=${brPageSize}&unlimited=${unlimited}`);
    setCurrentResults(data.results);
    $('#brMeta').innerHTML = `
      <span><strong>${data.total.toLocaleString()}</strong> entries starting with <strong>${esc(activeLetter)}</strong></span>
      <div class="toolbar-group checkbox-row">
        <label><input type="checkbox" id="brDedupCheck" ${brDedup ? 'checked' : ''} /> Exclude duplicates</label>
        <select id="brPosSelect">${posOptionsHtml(brPos)}</select>
        <label class="muted" style="font-size:12px">Per page</label>
        <select id="brSizeSelect">
          <option value="60" ${brPageSize === 60 ? 'selected' : ''}>60</option>
          <option value="150" ${brPageSize === 150 ? 'selected' : ''}>150</option>
          <option value="300" ${brPageSize === 300 ? 'selected' : ''}>300</option>
          <option value="0" ${brPageSize === 0 ? 'selected' : ''}>All (No Cap)</option>
        </select>
      </div>
    `;
    $('#brDedupCheck').addEventListener('change', (e) => {
      brDedup = e.target.checked;
      load(1);
    });
    $('#brPosSelect').addEventListener('change', (e) => {
      brPos = e.target.value;
      load(1);
    });
    $('#brSizeSelect').addEventListener('change', (e) => {
      brPageSize = Number(e.target.value);
      load(1);
    });
    enhanceControls($('#brMeta'));
    $('#brResults').innerHTML = renderResultsTable(data.results);
    bindTableEvents($('#brResults'), data.results);
    $('#brPagination').innerHTML = data.totalPages > 1 ? `
      <span>Page ${data.page} of ${data.totalPages}</span>
      <div class="toolbar-group">
        <button class="btn btn-secondary btn-sm" id="brPrev" ${page <= 1 ? 'disabled' : ''}>Previous</button>
        <button class="btn btn-secondary btn-sm" id="brNext" ${page >= data.totalPages ? 'disabled' : ''}>Next</button>
      </div>
    ` : '';
    if ($('#brPrev')) $('#brPrev').addEventListener('click', () => load(page - 1));
    if ($('#brNext')) $('#brNext').addEventListener('click', () => load(page + 1));
  }

  $$('.alpha-btn', ws).forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('.alpha-btn', ws).forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeLetter = btn.dataset.ch;
      load(1);
    });
  });
  load(1);
}

async function renderRandom() {
  const ws = $('#workspace');
  ws.innerHTML = `
    <div class="page-header">
      <div><h1>Random Word Generator</h1><p>Sample random single-word Western Armenian entries</p></div>
    </div>
    <form class="panel" id="rndForm">
      <div class="form-grid">
        <div class="field"><label>Count</label><input type="number" id="rndCount" min="1" value="15" /></div>
        <div class="field"><label>Min Length</label><input type="number" id="rndMin" min="1" max="30" value="3" /></div>
        <div class="field"><label>Max Length</label><input type="number" id="rndMax" min="2" max="30" value="12" /></div>
        <div class="field">
          <label>Grammar (Part of Speech)</label>
          <select id="rndPos">${posOptionsHtml()}</select>
        </div>
      </div>
      <div class="toolbar" style="margin-bottom:0">
        <div class="checkbox-row">
          <label><input type="checkbox" id="rndUnlimited" /> Remove 200-word cap</label>
        </div>
        <button type="submit" class="btn btn-primary">Generate Random Words</button>
      </div>
    </form>
    <div class="toolbar" id="rndMeta"></div>
    <div id="rndResults"></div>
  `;

  async function run() {
    const qs = new URLSearchParams({
      dataset: state.dataset,
      scope: state.scope,
      count: $('#rndCount').value,
      minLength: $('#rndMin').value,
      maxLength: $('#rndMax').value,
      partOfSpeech: $('#rndPos').value,
      unlimited: $('#rndUnlimited').checked
    });
    const data = await api(`/api/random?${qs}`);
    setCurrentResults(data.results);
    $('#rndMeta').innerHTML = `<span>Sampled ${data.results.length} from ${data.totalPool.toLocaleString()} eligible words</span>`;
    $('#rndResults').innerHTML = renderResultsTable(data.results);
    bindTableEvents($('#rndResults'), data.results);
  }
  $('#rndForm').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  run();
}

async function renderDuplicates() {
  const ws = $('#workspace');
  const data = await api(`/api/stats?dataset=${state.dataset}&scope=${state.scope}`);
  const st = data.activeStats;
  ws.innerHTML = `
    <div class="page-header">
      <div><h1>Duplicate Detector</h1><p>Repeated entries detected in the active dataset</p></div>
    </div>
    <div class="stats-grid">
      <div class="stat-card"><div class="stat-label">Duplicate Occurrences</div><div class="stat-value">${st.duplicateEntriesCount.toLocaleString()}</div></div>
      <div class="stat-card"><div class="stat-label">Repeated Word Forms</div><div class="stat-value">${st.duplicateGroupsCount.toLocaleString()}</div></div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Word</th><th>Occurrences</th></tr></thead>
        <tbody>
          ${st.topDuplicates.map((d) => `
            <tr><td class="word-cell">${esc(d.word)}</td><td class="mono">${d.count}</td></tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

async function renderLengthStats() {
  const ws = $('#workspace');
  const data = await api(`/api/stats?dataset=${state.dataset}&scope=${state.scope}`);
  const st = data.activeStats;
  const maxC = Math.max(1, ...st.lengthDistribution.map((d) => d.count));

  ws.innerHTML = `
    <div class="page-header">
      <div><h1>Word Length Statistics</h1><p>Character-length distribution for the active dataset</p></div>
    </div>
    <div class="two-col">
      <div class="panel">
        <h3 class="panel-title">Distribution</h3>
        ${st.lengthDistribution.map((d) => `
          <div class="bar-row">
            <span class="mono">${d.length} ch</span>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.round((d.count / maxC) * 100)}%"></div></div>
            <span class="mono" style="text-align:right">${d.count.toLocaleString()}</span>
          </div>
        `).join('')}
      </div>
      <div class="panel">
        <h3 class="panel-title">Extremes</h3>
        <p><strong>Shortest (${st.minLength} ch):</strong></p>
        <div>${st.shortestWords.map((w) => `<span class="badge armenian-serif" style="margin:2px">${esc(w)}</span>`).join('')}</div>
        <p style="margin-top:14px"><strong>Longest (${st.maxLength} ch):</strong></p>
        <div>${st.longestWords.map((w) => `<span class="badge armenian-serif" style="margin:2px">${esc(w)}</span>`).join('')}</div>
      </div>
    </div>
  `;
}

async function renderLetterFreq() {
  const ws = $('#workspace');
  const data = await api(`/api/stats?dataset=${state.dataset}&scope=${state.scope}`);
  const freqs = [...data.activeStats.letterFrequencies].sort((a, b) => b.count - a.count);
  const maxC = Math.max(1, freqs[0]?.count || 1);

  ws.innerHTML = `
    <div class="page-header">
      <div><h1>Letter Frequency Analyzer</h1><p>Frequency of all 38 Western Armenian letters (${data.activeStats.totalLetters.toLocaleString()} total letters)</p></div>
    </div>
    <div class="panel">
      ${freqs.map((f) => `
        <div class="bar-row">
          <span class="armenian-serif" style="font-size:16px;font-weight:600">${esc(f.letter)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.round((f.count / maxC) * 100)}%"></div></div>
          <span class="mono" style="text-align:right">${f.percentage}% (${f.count.toLocaleString()})</span>
        </div>
      `).join('')}
    </div>
  `;
}

async function renderCompareLists() {
  const ws = $('#workspace');
  ws.innerHTML = `
    <div class="page-header">
      <div><h1>Word List Comparison</h1><p>Compare two custom Western Armenian word lists</p></div>
    </div>
    <form class="panel" id="cmpListForm">
      <div class="two-col">
        <div class="field"><label>List A</label><textarea id="cmpA" rows="6" class="armenian-serif">բառ
արեւ
տուն
գիրք</textarea></div>
        <div class="field"><label>List B</label><textarea id="cmpB" rows="6" class="armenian-serif">տուն
գիրք
լոյս
ծով</textarea></div>
      </div>
      <button type="submit" class="btn btn-primary">Compare Lists</button>
    </form>
    <div id="cmpListOut"></div>
  `;

  async function run() {
    const listA = $('#cmpA').value.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
    const listB = $('#cmpB').value.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
    const data = await api('/api/compare-lists', { method: 'POST', body: JSON.stringify({ listA, listB }) });
    $('#cmpListOut').innerHTML = `
      <div class="stats-grid">
        <div class="stat-card"><div class="stat-label">Shared</div><div class="stat-value">${data.sharedCount}</div></div>
        <div class="stat-card"><div class="stat-label">Only in List A</div><div class="stat-value">${data.onlyACount}</div></div>
        <div class="stat-card"><div class="stat-label">Only in List B</div><div class="stat-value">${data.onlyBCount}</div></div>
      </div>
      <div class="two-col">
        <div class="panel"><h3 class="panel-title">Shared (${data.sharedCount})</h3><div>${data.shared.map((w) => `<span class="badge badge-ok" style="margin:2px">${esc(w)}</span>`).join('') || '—'}</div></div>
        <div class="panel"><h3 class="panel-title">Only in A (${data.onlyACount})</h3><div>${data.onlyA.map((w) => `<span class="badge" style="margin:2px">${esc(w)}</span>`).join('') || '—'}</div></div>
        <div class="panel"><h3 class="panel-title">Only in B (${data.onlyBCount})</h3><div>${data.onlyB.map((w) => `<span class="badge" style="margin:2px">${esc(w)}</span>`).join('') || '—'}</div></div>
      </div>
    `;
  }
  $('#cmpListForm').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  run();
}

async function renderCompareDatasets() {
  const ws = $('#workspace');
  ws.innerHTML = `<div class="page-header"><div><h1>Dataset Comparison</h1><p>Comparing Full Lexicon and Custom Dataset…</p></div></div>`;
  const d = await api('/api/compare-datasets');
  const otherLabel = d.sampleMetadata?.version && d.sampleMetadata.version !== d.fullMetadata?.version
    ? `Custom (${d.sampleMetadata.version})`
    : 'Full Lexicon (Upload a Custom JSON to compare)';
  ws.innerHTML = `
    <div class="page-header">
      <div><h1>Dataset Comparison</h1><p>Structural and vocabulary comparison between Full Lexicon and ${esc(otherLabel)}</p></div>
    </div>
    <div class="stats-grid">
      <div class="stat-card"><div class="stat-label">Full Unique Lemmas</div><div class="stat-value">${d.lemmas.fullUnique.toLocaleString()}</div></div>
      <div class="stat-card"><div class="stat-label">${esc(otherLabel)}</div><div class="stat-value">${d.lemmas.sampleUnique.toLocaleString()}</div></div>
      <div class="stat-card"><div class="stat-label">Shared Lemmas</div><div class="stat-value">${d.lemmas.sharedCount.toLocaleString()}</div></div>
      <div class="stat-card"><div class="stat-label">Exclusive to Full</div><div class="stat-value">${d.lemmas.exclusiveToFullCount.toLocaleString()}</div></div>
      <div class="stat-card"><div class="stat-label">Exclusive to Custom</div><div class="stat-value">${d.lemmas.exclusiveToSampleCount.toLocaleString()}</div></div>
    </div>
    <div class="two-col">
      <div class="panel">
        <h3 class="panel-title">Shared Lemmas (${d.lemmas.sharedCount})</h3>
        <div>${d.lemmas.shared.slice(0, 120).map((w) => `<span class="badge badge-ok armenian-serif" style="margin:2px">${esc(w)}</span>`).join('')}</div>
      </div>
      <div class="panel">
        <h3 class="panel-title">Exclusive to Custom (${d.lemmas.exclusiveToSampleCount})</h3>
        <div>${d.lemmas.exclusiveToSample.slice(0, 120).map((w) => `<span class="badge badge-accent armenian-serif" style="margin:2px">${esc(w)}</span>`).join('') || '<span class="muted">None (upload a custom JSON dataset to compare)</span>'}</div>
      </div>
    </div>
  `;
}

async function renderUploadDataset() {
  const ws = $('#workspace');
  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Upload Custom Dataset</h1>
        <p>Load your own Armenian vocabulary JSON to use across all search, analysis, and game tools</p>
      </div>
    </div>

    <div class="panel">
      <h3 class="panel-title">Upload or Paste JSON Dataset</h3>
      <div class="field">
        <label>Select a <code>.json</code> file</label>
        <input type="file" id="upDsFile" accept=".json" />
      </div>
      <div class="field">
        <label>Or paste JSON directly</label>
        <textarea id="upDsText" rows="6" class="code-box" placeholder='["արեւ", "բառ", "տուն"]'></textarea>
      </div>
      <div class="toolbar" style="margin-bottom:0">
        <div id="upDsStatus" class="status-msg" style="margin-top:0"></div>
        <button type="button" class="btn btn-primary" id="upDsLoadBtn">Load Custom Dataset</button>
      </div>
    </div>

    <div class="panel">
      <h3 class="panel-title">Supported Input Formats</h3>
      <p class="muted" style="margin-top:0">Upload any UTF-8 <code>.json</code> file matching one of the three formats below:</p>

      <div class="two-col">
        <div>
          <p><strong>1. Simple Word Array</strong></p>
          <pre class="code-box" style="padding:10px;background:var(--bg-subtle);border:1px solid var(--border);border-radius:var(--radius);overflow-x:auto">[
  "արեւ",
  "բառ",
  "տուն"
]</pre>
        </div>
        <div>
          <p><strong>2. Object Array (with optional metadata)</strong></p>
          <pre class="code-box" style="padding:10px;background:var(--bg-subtle);border:1px solid var(--border);border-radius:var(--radius);overflow-x:auto">[
  {
    "word": "արեւ",
    "partOfSpeech": "NOUN",
    "definition": "sun"
  }
]</pre>
        </div>
      </div>

      <div style="margin-top:12px">
        <p><strong>3. Lexicon Schema (<code>{ "lexemes": [...] }</code> or <code>{ "lemmas": [...] }</code>)</strong></p>
        <pre class="code-box" style="padding:10px;background:var(--bg-subtle);border:1px solid var(--border);border-radius:var(--radius);overflow-x:auto">{
  "lexemes": [
    {
      "lexemeId": "ID1",
      "lemmaType": "NOMINAL",
      "description": "արեւ (sun)",
      "lemmas": [
        { "lemmaId": "ID1a", "lemmaString": "արեւ", "partOfSpeech": "NOUN" }
      ]
    }
  ]
}</pre>
      </div>
    </div>
  `;

  enhanceControls(ws);

  const activateCustom = async (text, name) => {
    const statusEl = $('#upDsStatus', ws);
    try {
      const entry = await loadCustomDatasetJson(text, name);
      useStaticMode = true;

      const dsSelect = $('#datasetSelect');
      let customOpt = dsSelect.querySelector('option[value="custom"]');
      if (!customOpt) {
        customOpt = document.createElement('option');
        customOpt.value = 'custom';
        dsSelect.appendChild(customOpt);
      }
      customOpt.textContent = `Custom: ${name}`;
      dsSelect.value = 'custom';
      state.dataset = 'custom';
      $('#sidebarDatasetLabel').textContent = `Custom: ${name}`;

      const wrap = dsSelect.closest('.custom-select-wrap');
      if (wrap) {
        delete dsSelect.dataset.enhanced;
        wrap.parentNode.insertBefore(dsSelect, wrap);
        wrap.remove();
        enhanceSelects(dsSelect.parentNode);
      }

      statusEl.style.color = 'var(--ok)';
      statusEl.textContent = `Loaded "${name}" (${entry.lemmas.length.toLocaleString()} words). Active across all tools.`;
    } catch (err) {
      statusEl.style.color = 'var(--err)';
      statusEl.textContent = `Error: ${err.message}`;
    }
  };

  $('#upDsFile', ws).addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    $('#upDsText', ws).value = text.slice(0, 20000);
    await activateCustom(text, file.name);
  });

  $('#upDsLoadBtn', ws).addEventListener('click', async () => {
    const text = $('#upDsText', ws).value.trim();
    if (!text) return;
    await activateCustom(text, 'pasted-dataset.json');
  });
}

async function renderAbout() {
  const ws = $('#workspace');
  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>About Արեւ</h1>
        <p>Armenian Lexicon Toolkit — Linguistic Research, Level Design &amp; Developer Utilities</p>
      </div>
    </div>

    <div class="two-col">
      <div class="panel">
        <h3 class="panel-title">The Developer</h3>
        <p style="font-size:15px;font-weight:600;margin-top:0">Manoug Chouljian</p>
        <p class="muted">
          Արեւ was designed and built by <strong>Manoug Chouljian</strong> as a specialized linguistic workbench and productivity toolkit for Armenian language research, vocabulary validation, and word-game development.
        </p>
      </div>

      <div class="panel">
        <h3 class="panel-title">Project &amp; Goals</h3>
        <p>
          Unlike a conventional dictionary website, Արեւ is engineered for researchers, educators, and game developers who need fast, programmatic access to Western Armenian vocabulary:
        </p>
        <ul style="margin:8px 0 0;padding-left:18px;color:var(--text-muted)">
          <li>High-speed search by pattern, letter position, length, anagram, and subword</li>
          <li>Vocabulary list validation and developer-ready UTF-8 exports (JSON, JS, CSV, TXT)</li>
          <li>Interactive level labs for 4×4 Boggle and Crossword puzzle creation</li>
          <li>Offline-capable PWA with interactive Western Armenian word games</li>
        </ul>
      </div>
    </div>

    <div class="panel">
      <h3 class="panel-title">About the Dataset</h3>
      <p>
        The default dataset indexes over <strong>8,500+ headword lemmas</strong> and <strong>1,000,000+ unique inflected word forms</strong> while strictly preserving original Western Armenian Unicode spelling and orthography.
      </p>
      <p class="muted" style="margin-bottom:0">
        Search normalization (case-folding and diacritic stripping) operates separately from stored words so original spelling is never altered, and you can also upload your own custom JSON dataset at any time from the Dataset selector.
      </p>
    </div>
  `;
}

// ==========================================
// NAVIGATION & SHELL CONTROLS
// ==========================================

const VIEW_RENDERERS = {
  dashboard: renderDashboard,
  explorer: renderExplorer,
  'length-gen': renderLengthGenerator,
  positions: renderPositionsFinder,
  patterns: renderPatternSearch,
  subwords: renderSubwords,
  anagrams: renderAnagrams,
  roots: renderRoots,
  'corpus-lab': (ws) => renderCorpusLab(ws || $('#workspace'), { state, enhanceControls, setCurrentResults }),
  validator: renderValidator,
  browser: renderBrowser,
  random: renderRandom,
  duplicates: renderDuplicates,
  'length-stats': renderLengthStats,
  'letter-freq': renderLetterFreq,
  'compare-lists': renderCompareLists,
  'compare-datasets': renderCompareDatasets,
  'upload-dataset': renderUploadDataset,
  'game-wordle': (ws) => renderWordleGame(ws || $('#workspace'), { api, state }),
  'game-hangman': (ws) => renderHangmanGame(ws || $('#workspace'), { api, state }),
  'game-unscramble': (ws) => renderUnscrambleGame(ws || $('#workspace'), { api, state }),
  'game-boggle': (ws) => renderBoggleLab(ws || $('#workspace'), { state, posOptionsHtml, enhanceControls, setCurrentResults, initialMode: 'play' }),
  'game-spelling': (ws) => renderSpellingGame(ws || $('#workspace'), { api, state }),
  'boggle-lab': (ws) => renderBoggleLab(ws || $('#workspace'), { state, posOptionsHtml, enhanceControls, setCurrentResults }),
  'crossword-lab': (ws) => renderCrosswordLab(ws || $('#workspace'), { state, posOptionsHtml, enhanceControls, setCurrentResults }),
  'admin-lexicon': (ws) => renderAdminLexicon(ws || $('#workspace'), { state, posOptionsHtml, enhanceSelects: enhanceControls }),
  about: () => renderAbout()
};

function enhanceNumberInputs(root = document) {
  $$('input[type="number"]', root).forEach((inp) => {
    if (inp.dataset.numEnhanced === '1') return;
    inp.dataset.numEnhanced = '1';

    const wrap = document.createElement('div');
    wrap.className = 'num-stepper';
    if (inp.style.width) {
      const parsed = parseInt(inp.style.width, 10);
      wrap.style.width = !Number.isNaN(parsed) ? `${Math.max(112, parsed + 40)}px` : inp.style.width;
      inp.style.width = '';
    }
    inp.parentNode.insertBefore(wrap, inp);

    const dec = document.createElement('button');
    dec.type = 'button';
    dec.className = 'num-step-btn';
    dec.textContent = '−';
    dec.setAttribute('aria-label', 'Decrease');

    const inc = document.createElement('button');
    inc.type = 'button';
    inc.className = 'num-step-btn';
    inc.textContent = '+';
    inc.setAttribute('aria-label', 'Increase');

    wrap.append(dec, inp, inc);

    const stepVal = (delta) => {
      const step = Number(inp.step) || 1;
      const min = inp.min !== '' ? Number(inp.min) : -Infinity;
      const max = inp.max !== '' ? Number(inp.max) : Infinity;
      const cur = inp.value === '' ? (min !== -Infinity ? min : 0) : Number(inp.value);
      const next = Math.min(max, Math.max(min, cur + delta * step));
      inp.value = String(next);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    };

    dec.addEventListener('click', () => stepVal(-1));
    inc.addEventListener('click', () => stepVal(1));
  });
}

function enhanceFileInputs(root = document) {
  $$('input[type="file"]', root).forEach((inp) => {
    if (inp.dataset.fileEnhanced === '1') return;
    inp.dataset.fileEnhanced = '1';

    const wrap = document.createElement('div');
    wrap.className = 'file-upload-wrap';
    inp.parentNode.insertBefore(wrap, inp);
    inp.classList.add('file-upload-native');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'file-upload-btn';
    btn.textContent = 'Choose File (.txt / .csv)';

    const nameEl = document.createElement('span');
    nameEl.className = 'file-upload-name';
    nameEl.textContent = 'No file selected';

    wrap.append(inp, btn, nameEl);

    btn.addEventListener('click', () => inp.click());
    inp.addEventListener('change', () => {
      nameEl.textContent = inp.files?.[0]?.name || 'No file selected';
    });
  });
}

function enhanceControls(root = document) {
  enhanceSelects(root);
  enhanceNumberInputs(root);
  enhanceFileInputs(root);
}

function enhanceSelects(root = document) {
  $$('select', root).forEach((sel) => {
    if (sel.dataset.enhanced === '1') return;
    sel.dataset.enhanced = '1';

    const wrap = document.createElement('div');
    wrap.className = 'custom-select-wrap';
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.classList.add('custom-select-native');

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'custom-select-trigger';
    const labelSpan = document.createElement('span');
    const arrowSpan = document.createElement('span');
    arrowSpan.className = 'custom-select-arrow';
    trigger.append(labelSpan, arrowSpan);
    wrap.appendChild(trigger);

    const menu = document.createElement('div');
    menu.className = 'custom-select-menu';
    wrap.appendChild(menu);

    const syncLabel = () => {
      const opt = sel.options[sel.selectedIndex];
      labelSpan.textContent = opt ? opt.textContent : '';
      $$('.custom-select-option', menu).forEach((btn, idx) => {
        btn.classList.toggle('selected', idx === sel.selectedIndex);
      });
    };

    const buildMenu = () => {
      menu.innerHTML = '';
      Array.from(sel.options).forEach((opt, idx) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'custom-select-option';
        item.textContent = opt.textContent;
        if (idx === sel.selectedIndex) item.classList.add('selected');
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          sel.selectedIndex = idx;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          syncLabel();
          wrap.classList.remove('open');
        });
        menu.appendChild(item);
      });
      syncLabel();
    };

    buildMenu();

    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasOpen = wrap.classList.contains('open');
      $$('.custom-select-wrap.open').forEach((w) => w.classList.remove('open'));
      if (!wasOpen) wrap.classList.add('open');
    });

    sel.addEventListener('change', syncLabel);
  });
}

document.addEventListener('click', () => {
  $$('.custom-select-wrap.open').forEach((w) => w.classList.remove('open'));
});

async function navigate(view) {
  state.view = view;
  recordRecentTool(view);
  $$('.nav-item').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === view));
  $('#sidebar').classList.remove('open');
  $('#sidebarBackdrop')?.classList.add('hidden');
  document.body.classList.remove('sidebar-open');
  const fn = VIEW_RENDERERS[view] || renderDashboard;
  try {
    await fn($('#workspace'));
    enhanceControls($('#workspace'));
  } catch (err) {
    $('#workspace').innerHTML = `<div class="notice">Error: ${esc(err.message)}</div>`;
  }
}

function getExportItems() {
  const source = $('input[name="exportSource"]:checked')?.value || 'selected';
  return source === 'current' ? state.currentResults : Array.from(state.selectedWords.values());
}

function refreshExportPreview() {
  const items = getExportItems();
  const format = $('#exportFormat').value;
  const dedup = $('#exportDedup').checked;
  const { text } = formatExportData(items, format, dedup);
  $('#exportPreview').value = text;
}

function openExportDrawer() {
  updateSelectionBadges();
  refreshExportPreview();
  $('#exportBackdrop').classList.remove('hidden');
  $('#exportDrawer').classList.remove('hidden');
}

function closeExportDrawer() {
  $('#exportBackdrop').classList.add('hidden');
  $('#exportDrawer').classList.add('hidden');
  $('#exportStatus').textContent = '';
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const metaTheme = $('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#161412' : '#FAF8F4');
}

function setupPWA() {
  const pill = $('#netStatusPill');
  const pillText = $('#netStatusText');
  let waitingWorker = null;
  let swReg = null;

  const updateNetUI = () => {
    if (!pill || !pillText) return;
    if (waitingWorker) {
      pill.className = 'net-pill update';
      pillText.textContent = 'Update Ready · Reload';
      return;
    }
    if (!navigator.onLine) {
      pill.className = 'net-pill offline';
      pillText.textContent = 'Offline · Cached';
    } else {
      pill.className = 'net-pill online';
      pillText.textContent = 'Online';
    }
  };

  pill?.addEventListener('click', () => {
    if (waitingWorker) {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } else if (swReg && navigator.onLine) {
      pillText.textContent = 'Checking…';
      swReg.update().finally(() => setTimeout(updateNetUI, 500));
    }
  });

  window.addEventListener('online', () => {
    updateNetUI();
    swReg?.update().catch(() => {});
  });
  window.addEventListener('offline', updateNetUI);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      swReg?.update().catch(() => {});
    }
  });

  updateNetUI();

  if ('serviceWorker' in navigator) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!refreshing) {
        refreshing = true;
        window.location.reload();
      }
    });

    navigator.serviceWorker.register('./sw.js').then((reg) => {
      swReg = reg;
      if (reg.waiting) {
        waitingWorker = reg.waiting;
        updateNetUI();
      }
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            waitingWorker = newWorker;
            updateNetUI();
          }
        });
      });
      if (navigator.onLine) reg.update().catch(() => {});
    }).catch(() => {});
  }

  let deferredPrompt = null;
  const installBtn = $('#pwaInstallBtn');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    installBtn?.classList.remove('hidden');
  });
  installBtn?.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    installBtn.classList.add('hidden');
  });
}

async function init() {
  applyTheme('dark');
  setupPWA();
  setupDownloadProgress();

  // Detect whether Node.js backend API is available; otherwise run 100% static in browser
  try {
    const health = await fetch('/api/health');
    if (!health.ok) useStaticMode = true;
  } catch {
    useStaticMode = true;
  }

  const alphaData = await api('/api/alphabet');
  state.alphabet = alphaData.lower;

  // Nav clicks
  $$('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.view));
  });

  // Global search
  $('#globalSearchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    state.explorerPrefill = $('#globalSearchInput').value.trim();
    navigate('explorer');
  });

  // Dataset & scope switches
  $('#datasetSelect').addEventListener('change', (e) => {
    state.dataset = e.target.value;
    $('#sidebarDatasetLabel').textContent = state.dataset === 'custom'
      ? 'Custom Dataset'
      : state.dataset === 'corpus'
        ? 'Corpus Only'
        : 'Full Lexicon';
    navigate(state.view);
  });
  $('#scopeSelect').addEventListener('change', (e) => {
    state.scope = e.target.value;
    navigate(state.view);
  });

  // Mobile sidebar
  const closeMobileSidebar = () => {
    $('#sidebar').classList.remove('open');
    $('#sidebarBackdrop').classList.add('hidden');
    document.body.classList.remove('sidebar-open');
  };
  $('#openSidebarBtn').addEventListener('click', () => {
    $('#sidebar').classList.add('open');
    $('#sidebarBackdrop').classList.remove('hidden');
    document.body.classList.add('sidebar-open');
  });
  $('#closeSidebarBtn').addEventListener('click', closeMobileSidebar);
  $('#sidebarBackdrop').addEventListener('click', closeMobileSidebar);

  enhanceControls(document);

  // Export drawer
  $('#openExportBtn').addEventListener('click', openExportDrawer);
  $('#closeExportBtn').addEventListener('click', closeExportDrawer);
  $('#exportBackdrop').addEventListener('click', closeExportDrawer);
  $$('input[name="exportSource"]').forEach((r) => r.addEventListener('change', refreshExportPreview));
  $('#exportFormat').addEventListener('change', refreshExportPreview);
  $('#exportDedup').addEventListener('change', refreshExportPreview);

  $('#copyExportBtn').addEventListener('click', async () => {
    await navigator.clipboard.writeText($('#exportPreview').value);
    $('#exportStatus').textContent = 'Copied to clipboard (UTF-8 Armenian Unicode preserved).';
  });

  $('#downloadExportBtn').addEventListener('click', () => {
    const items = getExportItems();
    const format = $('#exportFormat').value;
    const dedup = $('#exportDedup').checked;
    const { text, ext, mime } = formatExportData(items, format, dedup);
    downloadTextFile(`arev-export-${state.dataset}.${ext}`, text, mime);
    $('#exportStatus').textContent = `Downloaded arev-export-${state.dataset}.${ext}`;
  });

  $('#clearSelectionBtn').addEventListener('click', () => {
    state.selectedWords.clear();
    updateSelectionBadges();
    refreshExportPreview();
    navigate(state.view);
  });

  // Lexeme modal
  $('#closeLexemeModalBtn').addEventListener('click', () => $('#lexemeModalBackdrop').classList.add('hidden'));
  $('#lexemeModalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'lexemeModalBackdrop') $('#lexemeModalBackdrop').classList.add('hidden');
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
      e.preventDefault();
      $('#globalSearchInput').focus();
    } else if (e.key === 'Escape') {
      closeExportDrawer();
      $('#lexemeModalBackdrop').classList.add('hidden');
      $('#sidebar').classList.remove('open');
      $('#sidebarBackdrop')?.classList.add('hidden');
      document.body.classList.remove('sidebar-open');
      $$('.custom-select-wrap.open').forEach((w) => w.classList.remove('open'));
    }
  });

  const splash = $('#launchSplash');
  const splashStatus = $('#launchStatus');
  const isLexiconCached = localStorage.getItem('arev_lexicon_cached') === '1';

  if (isLexiconCached && splashStatus) {
    splashStatus.classList.add('hidden');
  }

  const splashMessages = [
    'Preparing Western Armenian lexicon…',
    'Loading headwords & grammatical metadata…',
    'Building Unicode-aware search index…',
    'Initializing word generators & puzzle labs…',
    'Almost ready…'
  ];
  let msgIdx = 0;
  const splashStart = performance.now();
  const splashTimer = !isLexiconCached && splashStatus ? setInterval(() => {
    msgIdx = (msgIdx + 1) % splashMessages.length;
    splashStatus.style.opacity = '0';
    setTimeout(() => {
      splashStatus.textContent = splashMessages[msgIdx];
      splashStatus.style.opacity = '1';
    }, 200);
  }, 1400) : null;

  navigate('dashboard').then(() => {
    localStorage.setItem('arev_lexicon_cached', '1');
  }).finally(() => {
    if (splashTimer) clearInterval(splashTimer);
    if (splash) {
      const elapsed = performance.now() - splashStart;
      const waitMs = Math.max(0, (isLexiconCached ? 700 : 900) - elapsed);
      setTimeout(() => {
        splash.classList.add('fade-out');
        setTimeout(() => splash.remove(), 420);
      }, waitMs);
    }
  });
}

init();
