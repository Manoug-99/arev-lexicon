import { nayiriSearchUrl } from './armenian.js';
import { downloadTextFile, formatExportData } from './exporter.js';
import { ensureLemmas, getAdminOverrides, loadCustomDatasetJson, saveAdminOverrides, setProgressListener, staticRequest } from './staticEngine.js';
import { renderHangmanGame, renderSpellingGame, renderUnscrambleGame, renderWordleGame } from './games.js';
import { renderAdminLexicon } from './adminLexicon.js';
import { renderBoggleLab } from './boggleLab.js';
import { renderCrosswordLab } from './crosswordLab.js';
import { renderAdvCrosswordLab } from './advCrosswordLab.js';
import { renderHangmanLab, renderSpellingLab, renderUnscrambleLab, renderWordleLab } from './gameLabs.js';
import { renderCorpusLab } from './corpusLab.js';
import { renderTranslator } from './translator.js';
import { renderFlashcards } from './flashcards.js';

let useStaticMode = false;

const TOOL_TITLES = {
  dashboard: 'Dashboard',
  explorer: 'Word Explorer',
  translator: 'Translator (EN ↔ HY)',
  browser: 'Alphabetical Browser',
  roots: 'Root Explorer',
  'corpus-lab': 'Corpus & Concordance Lab',
  'length-gen': 'Word Length Generator',
  patterns: 'Word Pattern Search',
  subwords: 'Subwords & Anagrams',
  random: 'Random Word Generator',
  validator: 'Word List Validator',
  statistics: 'Lexicon Statistics',
  'compare-lists': 'Word List Comparison',
  'compare-datasets': 'Dataset Comparison',
  'upload-dataset': 'Upload Custom Dataset',
  'game-wordle': 'Wordle',
  'game-hangman': 'Hangman',
  'game-unscramble': 'Unscramble',
  'game-boggle': 'Boggle',
  'game-spelling': 'Spelling Quiz',
  flashcards: 'Flashcard Review',
  'boggle-lab': 'Boggle Level Lab',
  'crossword-lab': 'Crossword Level Lab',
  'adv-crossword-lab': 'Advanced Crossword Lab',
  'wordle-lab': 'Wordle Level Lab',
  'hangman-lab': 'Hangman Level Lab',
  'unscramble-lab': 'Unscramble Level Lab',
  'spelling-lab': 'Spelling Level Lab',
  'admin-lexicon': 'Edit Lexicon',
  shortcuts: 'Keyboard Shortcuts',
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

function focusResultsContainer(container) {
  if (!container) return;
  if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
    document.activeElement.blur();
  }
  const firstRow = $('tbody tr', container);
  if (firstRow) {
    $$('tbody tr.kb-active-row', container).forEach((r) => r.classList.remove('kb-active-row'));
    firstRow.classList.add('kb-active-row');
    firstRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const link = $('.word-link', firstRow);
    if (link) link.focus({ preventScroll: true });
  } else {
    container.setAttribute('tabindex', '-1');
    container.scrollIntoView({ behavior: 'smooth', block: 'start' });
    container.focus({ preventScroll: true });
  }
}

function buildTableRowHtml(it, idx, { showCheckbox = true, extraCol = null } = {}) {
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
        ${it.isLocalAdded ? '<span class="badge badge-warn" style="margin-left:6px;font-size:10px" title="Local unverified word — publish to GitHub to verify">Unverified</span>' : ''}
      </td>
      <td class="mono">${it.length}</td>
      <td>${it.definition ? esc(it.definition) : '<span class="muted">—</span>'}</td>
      <td>${rootHtml}</td>
      <td>${it.grammaticalInfo ? `<span class="badge">${esc(it.grammaticalInfo)}</span>` : '<span class="muted">—</span>'}</td>
      ${extraCol ? `<td>${extraCol.render(it)}</td>` : ''}
    </tr>
  `;
}

const TABLE_INITIAL_CHUNK = 150;
const TABLE_STEP_CHUNK = 250;

function renderResultsTable(items, { showCheckbox = true, sortable = false, sortBy = 'alpha', sortDir = 'asc', onSort = null, extraCol = null, emptyQuery = '' } = {}) {
  if (!items || items.length === 0) {
    const cleanQ = String(emptyQuery || '').trim();
    const nayiriBtn = cleanQ
      ? `<div class="toolbar-group" style="justify-content:center;margin-top:12px">
          <a class="btn btn-secondary btn-sm" href="${esc(nayiriSearchUrl(cleanQ))}" target="_blank" rel="noopener noreferrer">Search “${esc(cleanQ)}” in Nayiri Dictionary ↗</a>
          <button type="button" class="btn btn-primary btn-sm quick-add-word-btn" data-word="${esc(cleanQ)}" title="Tap to quick-add · Long-tap to add grammar &amp; definition">+ Add “${esc(cleanQ)}”</button>
        </div>`
      : '';
    return `<div class="empty-state">No matching Western Armenian words found in the active dataset.${nayiriBtn}</div>`;
  }

  const sortArrow = (col) => (sortable && sortBy === col ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');
  const initialCount = Math.min(items.length, TABLE_INITIAL_CHUNK);
  let rows = '';
  for (let idx = 0; idx < initialCount; idx++) {
    rows += buildTableRowHtml(items[idx], idx, { showCheckbox, extraCol });
  }

  const hasMore = items.length > initialCount;

  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            ${showCheckbox ? `<th style="width:36px"><input type="checkbox" id="selectAllRows" title="Select all" /></th>` : ''}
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
    ${hasMore ? `
      <div class="toolbar table-chunk-bar" style="margin-top:8px;margin-bottom:0">
        <span class="muted table-chunk-status" style="font-size:12px">Showing ${initialCount.toLocaleString()} of ${items.length.toLocaleString()} rows</span>
        <div class="toolbar-group">
          <button type="button" class="btn btn-secondary btn-sm table-load-more-btn">Load Next ${Math.min(TABLE_STEP_CHUNK, items.length - initialCount)}</button>
          <button type="button" class="btn btn-ghost btn-sm table-load-all-btn">Load All (${items.length.toLocaleString()})</button>
        </div>
      </div>
    ` : ''}
  `;
}

function bindTableEvents(container, items, onSort, { showCheckbox = true, extraCol = null } = {}) {
  if (!container) return;
  let renderedCount = $$('tbody tr', container).length;
  let chunkObserver = null;
  let loadingAll = false;

  const tbody = $('tbody', container);
  const bar = $('.table-chunk-bar', container);
  const statusEl = $('.table-chunk-status', container);
  const moreBtn = $('.table-load-more-btn', container);
  const allBtn = $('.table-load-all-btn', container);

  const appendChunk = (chunkSize = TABLE_STEP_CHUNK) => {
    if (!tbody || renderedCount >= items.length) {
      bar?.remove();
      chunkObserver?.disconnect();
      return;
    }
    const end = Math.min(items.length, renderedCount + chunkSize);
    let html = '';
    for (let idx = renderedCount; idx < end; idx++) {
      html += buildTableRowHtml(items[idx], idx, { showCheckbox, extraCol });
    }
    tbody.insertAdjacentHTML('beforeend', html);
    renderedCount = end;

    if (renderedCount >= items.length) {
      bar?.remove();
      chunkObserver?.disconnect();
    } else if (statusEl && moreBtn) {
      statusEl.textContent = `Showing ${renderedCount.toLocaleString()} of ${items.length.toLocaleString()} rows`;
      moreBtn.textContent = `Load Next ${Math.min(TABLE_STEP_CHUNK, items.length - renderedCount)}`;
    }
  };

  if (bar && typeof IntersectionObserver !== 'undefined') {
    chunkObserver = new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting) && !loadingAll) {
        requestAnimationFrame(() => appendChunk(TABLE_STEP_CHUNK));
      }
    }, { rootMargin: '250px' });
    chunkObserver.observe(bar);
  }

  moreBtn?.addEventListener('click', () => appendChunk(TABLE_STEP_CHUNK));
  allBtn?.addEventListener('click', async () => {
    if (loadingAll) return;
    loadingAll = true;
    allBtn.disabled = true;
    moreBtn && (moreBtn.disabled = true);
    while (renderedCount < items.length && container.isConnected) {
      appendChunk(400);
      if (statusEl) statusEl.textContent = `Loading rows… ${renderedCount.toLocaleString()} / ${items.length.toLocaleString()}`;
      await new Promise((r) => setTimeout(r, 12));
    }
    loadingAll = false;
  });

  const selectAll = $('#selectAllRows', container);
  if (selectAll) {
    selectAll.addEventListener('change', async (e) => {
      const checked = e.target.checked;
      $$('.row-select', container).forEach((cb) => { cb.checked = checked; });
      if (items.length > 1500) {
        selectAll.disabled = true;
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (checked) state.selectedWords.set(it.word, it);
          else state.selectedWords.delete(it.word);
          if (i > 0 && i % 2000 === 0) {
            updateSelectionBadges();
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        selectAll.disabled = false;
      } else {
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (checked) state.selectedWords.set(it.word, it);
          else state.selectedWords.delete(it.word);
        }
      }
      updateSelectionBadges();
    });
  }

  // Delegated row-select & word-link handlers (O(1) listeners regardless of row count)
  if (container.dataset.delegated !== '1') {
    container.dataset.delegated = '1';
    container.addEventListener('change', (e) => {
      const cb = e.target.closest?.('.row-select');
      if (!cb) return;
      const list = container._boundItems || [];
      const item = list[Number(cb.dataset.idx)];
      if (item) toggleSelectWord(item, cb.checked);
    });
    container.addEventListener('click', (e) => {
      const btn = e.target.closest?.('.word-link[data-lexeme]');
      if (!btn) return;
      openLexemeModal(btn.dataset.lexeme);
    });
  }
  container._boundItems = items;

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
    let data;
    try {
      data = await api(`/api/lexeme/${encodeURIComponent(lexemeId)}?dataset=${state.dataset}`);
    } catch {
      const ds = await ensureLemmas(state.dataset);
      const matched = ds.lemmas.filter((l) => l.lexemeId === lexemeId || l.lemmaId === lexemeId);
      if (!matched.length) throw new Error('Lexeme not found');
      data = {
        lexemeId,
        description: matched[0].definition ? `${matched[0].word} (${matched[0].definition})` : matched[0].word,
        lemmaType: matched[0].lemmaType,
        lemmas: matched.map((m) => ({
          lemmaId: m.lemmaId,
          lemmaString: m.word,
          lemmaDisplayString: m.displayString,
          partOfSpeech: m.partOfSpeech,
          numWordForms: m.numWordForms || 1,
          wordForms: []
        }))
      };
    }

    $('#lexemeModalTitle').textContent = data.description || data.lexemeId;
    $('#lexemeModalSub').textContent = `Lexeme ID: ${data.lexemeId} · Type: ${data.lemmaType || '—'} · Verified Root: Not provided in dataset`;

    body.innerHTML = data.lemmas.map((lm) => `
      <div class="panel">
        <div class="toolbar">
          <div>
            <strong class="armenian-serif" style="font-size:17px">${esc(lm.lemmaString)}</strong>
            <span class="badge badge-accent" style="margin-left:8px">${esc(lm.partOfSpeech || 'Unspecified')}</span>
          </div>
          <div class="toolbar-group">
            <span class="muted">${lm.numWordForms} word forms</span>
            <a class="btn btn-secondary btn-sm" href="${esc(nayiriSearchUrl(lm.lemmaString))}" target="_blank" rel="noopener noreferrer">Nayiri ↗</a>
            <button type="button" class="btn btn-primary btn-sm lex-edit-btn" data-word="${esc(lm.lemmaString)}">Edit Word</button>
          </div>
        </div>
        ${lm.lemmaDisplayString ? `<p class="muted" style="margin-top:0">${esc(lm.lemmaDisplayString)}</p>` : ''}
        ${lm.wordForms.length ? `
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
        ` : '<p class="muted" style="margin:0">No inflected word-form table for this entry.</p>'}
      </div>
    `).join('');

    $$('.lex-edit-btn', body).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editPrefill = btn.dataset.word;
        backdrop.classList.add('hidden');
        navigate('admin-lexicon', { forceRefresh: true });
      });
    });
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
        <h1>Armenian Linguistic Research</h1>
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
          <button class="quick-card" data-goto="patterns">
            <div class="quick-card-title">Word Pattern Search</div>
            <div class="quick-card-desc">Wildcard &amp; positional pattern search</div>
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
          <input type="text" id="exQuery" enterkeyhint="search" value="${esc(preQuery)}" placeholder="բառ…" />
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

  async function runSearch(newPage = 1, shouldFocus = false) {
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
      pageSize: 0,
      unlimited: true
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
      sortDir,
      emptyQuery: payload.query
    });
    bindTableEvents($('#exResults'), data.results, (col) => {
      if (sortBy === col) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
      else { sortBy = col; sortDir = 'asc'; }
      $('#exResults').innerHTML = '<p class="muted">Sorting…</p>';
      requestAnimationFrame(() => runSearch(1));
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

    if (shouldFocus) {
      focusResultsContainer($('#exResults'));
    }
  }

  $('#explorerForm').addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(1, true);
  });
  $('#exReset').addEventListener('click', () => setTimeout(() => runSearch(1), 10));
  const autoFocusOnLoad = Boolean(state.explorerFocusResults || preQuery);
  state.explorerFocusResults = false;
  runSearch(1, autoFocusOnLoad);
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
      </div>
      <div class="toolbar" style="margin-bottom:0">
        <div class="toolbar-group checkbox-row">
          <label><input type="checkbox" id="lgSingle" checked /> Single-word entries only</label>
          <label><input type="checkbox" id="lgDedup" /> Exclude duplicate words</label>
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
        pageSize: 0,
        unlimited: true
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

async function renderPatternSearch() {
  const ws = $('#workspace');
  const wildcards = [
    { label: '? (Single letter)', insert: '?' },
    { label: '* (Any letters)', insert: '*' },
    { label: '[...] (Letter set)', insert: '[]', cursorOffset: -1 },
    { label: '[^...] (Exclude set)', insert: '[^]', cursorOffset: -1 },
    { label: '[աեէըիոօ] (Vowels)', insert: '[աեէըիոօ]' }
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
        <label>Wildcard Shortcuts (click to insert at cursor)</label>
        <div class="chip-row">
          ${wildcards.map((w, idx) => `<button type="button" class="chip-btn pat-wc-btn" data-widx="${idx}">${esc(w.label)}</button>`).join('')}
        </div>
      </div>
      <div class="form-grid" style="margin-bottom:8px">
        <div class="field">
          <label>Include Patterns (one per line)</label>
          <textarea id="patInput" rows="4" class="armenian-serif" placeholder="e.g. Ա???Ր&#10;?Ա??&#10;*ՈՒԹԻՒՆ"></textarea>
        </div>
        <div class="field">
          <label>Exclude Sequences (literal, no wildcards)</label>
          <textarea id="patExcludeInput" rows="4" class="armenian-serif" placeholder="e.g. ու&#10;ոյ"></textarea>
        </div>
        <div class="field">
          <label>Grammar (Part of Speech)</label>
          <select id="patPos">${posOptionsHtml()}</select>
        </div>
      </div>
      <div class="toolbar" style="margin-bottom:0">
        <div class="toolbar-group checkbox-row">
          <label><input type="checkbox" id="patSingle" checked /> Single-word entries only</label>
        </div>
        <button type="submit" class="btn btn-primary">Search Patterns</button>
      </div>
    </form>

    <div id="patSummary" class="stats-grid"></div>
    <div id="patResults"></div>
  `;

  $$('.pat-wc-btn', ws).forEach((btn) => {
    btn.addEventListener('click', () => {
      const wc = wildcards[Number(btn.dataset.widx)];
      const box = $('#patInput', ws);
      const start = box.selectionStart ?? box.value.length;
      const end = box.selectionEnd ?? box.value.length;
      box.value = box.value.slice(0, start) + wc.insert + box.value.slice(end);
      const nextPos = start + wc.insert.length + (wc.cursorOffset || 0);
      box.focus();
      box.setSelectionRange(nextPos, nextPos);
    });
  });

  async function run() {
    const patterns = $('#patInput').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const excludePatterns = $('#patExcludeInput').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const data = await api('/api/patterns', {
      method: 'POST',
      body: JSON.stringify({
        dataset: state.dataset,
        scope: state.scope,
        patterns,
        excludePatterns,
        partOfSpeech: $('#patPos').value,
        singleWordOnly: $('#patSingle').checked,
        limit: 0,
        unlimited: true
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

async function renderSubwordsAndAnagrams() {
  const ws = $('#workspace');
  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Subwords &amp; Anagrams</h1>
        <p>Find contiguous subwords, letter-subset words, or exact anagrams verified against the active lexicon</p>
      </div>
    </div>

    <form class="panel" id="saForm">
      <div class="form-grid">
        <div class="field">
          <label>Word or Letters</label>
          <input type="text" id="saInput" placeholder="e.g. բառարան" class="armenian-serif" />
        </div>
        <div class="field">
          <label>Mode</label>
          <select id="saMode">
            <option value="contiguous">Contiguous Subwords (exact position)</option>
            <option value="subset">Letter Subset (any subwords)</option>
            <option value="exact">Exact Anagrams (all letters)</option>
          </select>
        </div>
        <div class="field">
          <label>Min Length</label>
          <input type="number" id="saMin" min="1" max="25" value="2" />
        </div>
        <div class="field">
          <label>Max Length</label>
          <input type="number" id="saMax" min="2" max="30" value="15" />
        </div>
        <div class="field">
          <label>Grammar (Part of Speech)</label>
          <select id="saPos">${posOptionsHtml()}</select>
        </div>
      </div>
      <div class="toolbar" style="margin-bottom:0">
        <div class="toolbar-group"></div>
        <button type="submit" class="btn btn-primary">Find Words</button>
      </div>
    </form>

    <div class="toolbar" id="saMeta"></div>
    <div id="saResults"></div>
  `;

  async function run() {
    const input = $('#saInput').value;
    const mode = $('#saMode').value;
    const minLength = Number($('#saMin').value) || 2;
    const maxLength = Number($('#saMax').value) || 15;
    const partOfSpeech = $('#saPos').value;
    const limit = 0;
    const unlimited = true;

    let data;
    if (mode === 'contiguous') {
      data = await api('/api/subwords', {
        method: 'POST',
        body: JSON.stringify({
          dataset: state.dataset,
          scope: state.scope,
          word: input,
          minLength,
          maxLength,
          contiguousOnly: true
        })
      });
      if (partOfSpeech) {
        data.results = data.results.filter((r) => r.partOfSpeech === partOfSpeech);
        data.total = data.results.length;
      }
    } else {
      data = await api('/api/anagrams', {
        method: 'POST',
        body: JSON.stringify({
          dataset: state.dataset,
          scope: state.scope,
          letters: input,
          mode,
          minLength,
          maxLength,
          partOfSpeech,
          limit,
          unlimited
        })
      });
    }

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
      $('#saResults').innerHTML = renderResultsTable(list, {
        sortable: true,
        sortBy,
        sortDir,
        extraCol: mode === 'contiguous' ? {
          header: 'Position',
          render: (it) => it.positions?.length
            ? it.positions.map((p) => `<span class="badge mono">${p.start}–${p.end}</span>`).join(' ')
            : '<span class="muted">—</span>'
        } : null
      });
      bindTableEvents($('#saResults'), list, (col) => {
        if (sortBy === col) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        else { sortBy = col; sortDir = col === 'length' ? 'desc' : 'asc'; }
        drawTable();
      });
    };

    $('#saMeta').innerHTML = `<span><strong>${data.total}</strong> matching words</span>`;
    drawTable();
  }

  $('#saForm').addEventListener('submit', (e) => { e.preventDefault(); run(); });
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
        <textarea id="valInput" rows="7" class="armenian-serif" placeholder="բառ&#10;արտացոլել&#10;անհատ"></textarea>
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
                    <td class="word-cell"><a class="word-link" href="${esc(nayiriSearchUrl(v.word))}" target="_blank" rel="noopener noreferrer" title="Search ${esc(v.word)} in Nayiri Dictionary">${esc(v.word)} ↗</a></td>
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
            <p><strong>Invalid / Not in Dataset:</strong> <span class="muted" style="font-size:12px">(Click word for Nayiri · Tap <strong>+ Add</strong> to quick-add · Long-tap <strong>+ Add</strong> for details)</span></p>
            <div>${data.invalid.map((inv) => `<span class="invalid-word-chip"><a class="badge badge-err" href="${esc(nayiriSearchUrl(inv.word))}" target="_blank" rel="noopener noreferrer" title="Search ${esc(inv.word)} in Nayiri Dictionary">${esc(inv.word)} (line ${inv.line})${inv.suggestion ? ` → ${esc(inv.suggestion)}` : ''} ↗</a><button type="button" class="btn btn-secondary btn-sm quick-add-word-btn" data-word="${esc(inv.word)}" title="Tap to quick-add · Long-tap to add grammar &amp; definition">+ Add</button></span>`).join('')}</div>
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

  let brPos = '';
  let brDedup = false;

  async function load(newPage = 1) {
    page = newPage;
    const data = await api(`/api/browse?dataset=${state.dataset}&scope=${state.scope}&letter=${encodeURIComponent(activeLetter)}&partOfSpeech=${encodeURIComponent(brPos)}&dedup=${brDedup}&page=1&pageSize=0&unlimited=true`);
    setCurrentResults(data.results);
    $('#brMeta').innerHTML = `
      <span><strong>${data.total.toLocaleString()}</strong> entries starting with <strong>${esc(activeLetter)}</strong></span>
      <div class="toolbar-group checkbox-row">
        <label><input type="checkbox" id="brDedupCheck" ${brDedup ? 'checked' : ''} /> Exclude duplicates</label>
        <select id="brPosSelect">${posOptionsHtml(brPos)}</select>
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
        <div class="checkbox-row"></div>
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
      unlimited: 'true'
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

async function renderStatistics() {
  const ws = $('#workspace');
  const data = await api(`/api/stats?dataset=${state.dataset}&scope=${state.scope}`);
  const st = data.activeStats;
  const maxLenC = Math.max(1, ...st.lengthDistribution.map((d) => d.count));
  const freqs = [...st.letterFrequencies].sort((a, b) => b.count - a.count);
  const maxFreqC = Math.max(1, freqs[0]?.count || 1);
  const posList = st.partOfSpeechDistribution || [];
  const maxPosC = Math.max(1, ...posList.map((p) => p.count));

  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Lexicon Statistics</h1>
        <p>Word lengths, grammar distribution, 38-letter frequencies, and duplicate analysis</p>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-card"><div class="stat-label">Total Entries</div><div class="stat-value">${st.totalWords.toLocaleString()}</div></div>
      <div class="stat-card"><div class="stat-label">Unique Words</div><div class="stat-value">${st.uniqueWords.toLocaleString()}</div></div>
      <div class="stat-card"><div class="stat-label">Average Length</div><div class="stat-value">${st.avgWordLength}</div></div>
      <div class="stat-card"><div class="stat-label">Shortest / Longest</div><div class="stat-value">${st.minLength} / ${st.maxLength}</div></div>
      <div class="stat-card"><div class="stat-label">Duplicate Occurrences</div><div class="stat-value">${st.duplicateEntriesCount.toLocaleString()}</div></div>
    </div>

    <div class="two-col">
      <div class="panel">
        <h3 class="panel-title">Word Length Distribution</h3>
        ${st.lengthDistribution.map((d) => `
          <div class="bar-row">
            <span class="mono">${d.length} ch</span>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.round((d.count / maxLenC) * 100)}%"></div></div>
            <span class="mono" style="text-align:right">${d.count.toLocaleString()}</span>
          </div>
        `).join('')}
        <p style="margin-top:14px"><strong>Shortest (${st.minLength} ch):</strong></p>
        <div>${st.shortestWords.map((w) => `<span class="badge armenian-serif" style="margin:2px">${esc(w)}</span>`).join('')}</div>
        <p style="margin-top:12px"><strong>Longest (${st.maxLength} ch):</strong></p>
        <div>${st.longestWords.map((w) => `<span class="badge armenian-serif" style="margin:2px">${esc(w)}</span>`).join('')}</div>
      </div>

      <div class="panel">
        <h3 class="panel-title">Letter Frequency Analyzer (${st.totalLetters.toLocaleString()} letters)</h3>
        <div style="max-height:420px;overflow-y:auto;padding-right:4px">
          ${freqs.map((f) => `
            <div class="bar-row">
              <span class="armenian-serif" style="font-size:16px;font-weight:600">${esc(f.letter)}</span>
              <div class="bar-track"><div class="bar-fill" style="width:${Math.round((f.count / maxFreqC) * 100)}%"></div></div>
              <span class="mono" style="text-align:right">${f.percentage}% (${f.count.toLocaleString()})</span>
            </div>
          `).join('')}
        </div>
      </div>
    </div>

    <div class="two-col">
      <div class="panel">
        <h3 class="panel-title">Grammar (Part of Speech) Distribution</h3>
        ${posList.length ? posList.map((p) => `
          <div class="bar-row" style="grid-template-columns:110px 1fr 72px">
            <span class="badge">${esc(p.partOfSpeech)}</span>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.round((p.count / maxPosC) * 100)}%"></div></div>
            <span class="mono" style="text-align:right">${p.count.toLocaleString()}</span>
          </div>
        `).join('') : '<p class="muted">No grammar tags in this scope.</p>'}
      </div>

      <div class="panel">
        <h3 class="panel-title">Duplicate Detector (${st.duplicateGroupsCount.toLocaleString()} repeated forms)</h3>
        <div class="table-wrap" style="max-height:300px;overflow-y:auto">
          <table>
            <thead><tr><th>Word</th><th>Occurrences</th></tr></thead>
            <tbody>
              ${st.topDuplicates.length ? st.topDuplicates.map((d) => `
                <tr><td class="word-cell">${esc(d.word)}</td><td class="mono">${d.count}</td></tr>
              `).join('') : '<tr><td colspan="2" class="muted">No duplicate entries found.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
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
        <div class="field"><label>List A</label><textarea id="cmpA" rows="6" class="armenian-serif" placeholder="բառ&#10;արեւ&#10;տուն&#10;գիրք"></textarea></div>
        <div class="field"><label>List B</label><textarea id="cmpB" rows="6" class="armenian-serif" placeholder="տուն&#10;գիրք&#10;լոյս&#10;ծով"></textarea></div>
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

const DEFAULT_GO_MAP = {
  d: 'dashboard',
  x: 'explorer',
  t: 'translator',
  a: 'browser',
  c: 'corpus-lab',
  l: 'length-gen',
  p: 'patterns',
  s: 'subwords',
  v: 'validator',
  k: 'statistics',
  b: 'boggle-lab',
  w: 'crossword-lab',
  e: 'admin-lexicon'
};

const SHORTCUT_LABELS = {
  dashboard: 'Dashboard',
  explorer: 'Word Explorer',
  translator: 'Translator (EN ↔ HY)',
  browser: 'Alphabetical Browser',
  'corpus-lab': 'Corpus & Concordance Lab',
  'length-gen': 'Word Length Generator',
  patterns: 'Word Pattern Search',
  subwords: 'Subwords & Anagrams',
  validator: 'Word List Validator',
  statistics: 'Lexicon Statistics',
  'boggle-lab': 'Boggle Level Lab',
  'crossword-lab': 'Crossword Level Lab',
  'adv-crossword-lab': 'Advanced Crossword Lab',
  'wordle-lab': 'Wordle Level Lab',
  'hangman-lab': 'Hangman Level Lab',
  'unscramble-lab': 'Unscramble Level Lab',
  'spelling-lab': 'Spelling Level Lab',
  'admin-lexicon': 'Edit Lexicon',
  flashcards: 'Flashcard Review'
};

function getGoMap() {
  try {
    const saved = JSON.parse(localStorage.getItem('arev_shortcuts_v1') || 'null');
    if (saved && typeof saved === 'object') return saved;
  } catch {}
  return { ...DEFAULT_GO_MAP };
}

function saveGoMap(mapObj) {
  localStorage.setItem('arev_shortcuts_v1', JSON.stringify(mapObj));
}

function physicalKeyLetter(e) {
  if (e.code && e.code.startsWith('Key') && e.code.length === 4) {
    return e.code.slice(3).toLowerCase();
  }
  return e.key ? e.key.toLowerCase() : '';
}

async function renderShortcuts() {
  const ws = $('#workspace');
  const goMap = getGoMap();
  const viewToKey = {};
  for (const [k, v] of Object.entries(goMap)) viewToKey[v] = k;

  const rows = (items) => items.map(([keys, desc]) => `
    <tr>
      <td style="white-space:nowrap">${keys.map((k) => `<kbd>${esc(k)}</kbd>`).join(' ')}</td>
      <td>${esc(desc)}</td>
    </tr>
  `).join('');

  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Keyboard Shortcuts</h1>
        <p>Works on both Armenian and English keyboards (physical key layout). Edit chords below.</p>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="scResetBtn">Reset to Defaults</button>
    </div>

    <div class="two-col">
      <div class="panel">
        <h3 class="panel-title">Zone Focus &amp; Mouse-Free Navigation</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Shortcut</th><th>Action</th></tr></thead>
            <tbody>
              ${rows([
                [['Alt', '1'], 'Focus Global Word Search'],
                [['Alt', '2'], 'Focus Sidebar Menu (use ↑ / ↓ then Enter)'],
                [['Alt', '3'], 'Focus Current Page Main Input / Workspace'],
                [['F6'], 'Cycle Focus: Search → Sidebar → Main Page'],
                [['/'], 'Focus Global Word Search'],
                [['?'], 'Open Keyboard Shortcuts Guide'],
                [['Esc'], 'Close drawers, modals, dropdowns, or mobile menu'],
                [['Alt', 'I'], 'Toggle Auto-Armenian phonetic typing (HY / EN)'],
                [['Alt', 'E'], 'Open / close Developer Export Toolkit'],
                [['Alt', 'S'], 'Toggle Scope (Lemmas ↔ All Word Forms)'],
                [['Ctrl', 'Alt'], 'Toggle inline shortcut badges on buttons'],
                [['Ctrl', 'Enter'], 'Run / submit active search, validator, or translator']
              ])}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <h3 class="panel-title">Scrolling &amp; Word Selection</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Shortcut</th><th>Action</th></tr></thead>
            <tbody>
              ${rows([
                [['j', '/', 'k'], 'Scroll workspace down / up'],
                [['PageDown', '/', 'PageUp'], 'Scroll page down / up'],
                [['Home', '/', 'End'], 'Jump to top / bottom of page'],
                [['n', '/', 'p'], 'Highlight next / previous word row in table'],
                [['Alt', '↓', '/', '↑'], 'Highlight next / previous word row (works anywhere)'],
                [['x'], 'Select / deselect highlighted word for Export'],
                [['o'], 'Open Lexeme Detail modal for highlighted word'],
                [['Shift', 'A'], 'Select / deselect all visible words on page'],
                [['[', '/', ']'], 'Previous / Next page of results']
              ])}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="toolbar">
        <h3 class="panel-title" style="margin:0">Editable Navigation Chords (<kbd>g</kbd> + key)</h3>
        <button type="button" class="btn btn-primary btn-sm" id="scSaveBtn">Save Shortcuts</button>
      </div>
      <div id="scStatus" class="status-msg" style="margin-bottom:8px"></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Chord</th><th>Page</th></tr></thead>
          <tbody>
            ${Object.entries(SHORTCUT_LABELS).map(([viewId, label]) => `
              <tr>
                <td style="white-space:nowrap">
                  <kbd>g</kbd> +
                  <input type="text" class="sc-key-input mono" data-view="${esc(viewId)}" maxlength="1" value="${esc(viewToKey[viewId] || '')}" style="width:38px;text-align:center;padding:3px 4px;text-transform:lowercase" />
                </td>
                <td>${esc(label)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel">
      <h3 class="panel-title">Games &amp; Puzzle Labs</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Context</th><th>Shortcut</th><th>Behavior</th></tr></thead>
          <tbody>
            <tr><td><strong>Wordle / Hangman / Unscramble</strong></td><td><kbd>A–Z</kbd> or Armenian keys</td><td>Type directly using physical keyboard (auto-mapped via Western Armenian phonetic layout)</td></tr>
            <tr><td><strong>Wordle / Unscramble</strong></td><td><kbd>Enter</kbd> / <kbd>Backspace</kbd></td><td>Submit guess/word or delete last letter</td></tr>
            <tr><td><strong>Crossword Test Play</strong></td><td><kbd>←</kbd> <kbd>→</kbd> <kbd>↑</kbd> <kbd>↓</kbd></td><td>Move between open crossword cells</td></tr>
            <tr><td><strong>Boggle Play Demo</strong></td><td>Click &amp; Drag</td><td>Swipe across adjacent cells (auto-submits on release for 2+ letters)</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  $$('.sc-key-input', ws).forEach((inp) => {
    inp.addEventListener('keydown', (e) => {
      const lk = physicalKeyLetter(e);
      if (/^[a-z]$/.test(lk)) {
        e.preventDefault();
        inp.value = lk;
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        inp.value = '';
      }
    });
  });

  $('#scSaveBtn', ws).addEventListener('click', () => {
    const nextMap = {};
    $$('.sc-key-input', ws).forEach((inp) => {
      const k = inp.value.trim().toLowerCase();
      if (/^[a-z]$/.test(k)) {
        nextMap[k] = inp.dataset.view;
      }
    });
    saveGoMap(nextMap);
    applyShortcutHints();
    $('#scStatus', ws).textContent = 'Shortcuts saved.';
  });

  $('#scResetBtn', ws).addEventListener('click', () => {
    localStorage.removeItem('arev_shortcuts_v1');
    applyShortcutHints();
    renderShortcuts();
  });
}

async function renderAbout() {
  const ws = $('#workspace');
  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>About Արեւ</h1>
        <p>Armenian Linguistic Research — Lexicon Analysis, Level Design &amp; Developer Utilities</p>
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
  translator: (ws) => renderTranslator(ws || $('#workspace'), { state, enhanceControls, setCurrentResults }),
  'length-gen': renderLengthGenerator,
  patterns: renderPatternSearch,
  subwords: renderSubwordsAndAnagrams,
  roots: renderRoots,
  'corpus-lab': (ws) => renderCorpusLab(ws || $('#workspace'), { state, enhanceControls, setCurrentResults }),
  validator: renderValidator,
  browser: renderBrowser,
  random: renderRandom,
  statistics: renderStatistics,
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
  'adv-crossword-lab': (ws) => renderAdvCrosswordLab(ws || $('#workspace'), { state, posOptionsHtml, enhanceControls, setCurrentResults }),
  'wordle-lab': (ws) => renderWordleLab(ws || $('#workspace'), { state, posOptionsHtml, enhanceControls, setCurrentResults }),
  'hangman-lab': (ws) => renderHangmanLab(ws || $('#workspace'), { state, posOptionsHtml, enhanceControls, setCurrentResults }),
  'unscramble-lab': (ws) => renderUnscrambleLab(ws || $('#workspace'), { state, posOptionsHtml, enhanceControls, setCurrentResults }),
  'spelling-lab': (ws) => renderSpellingLab(ws || $('#workspace'), { state, posOptionsHtml, enhanceControls, setCurrentResults }),
  'admin-lexicon': (ws) => renderAdminLexicon(ws || $('#workspace'), { state, posOptionsHtml, enhanceSelects: enhanceControls, updateSelectionBadges, openExportDrawer }),
  flashcards: (ws) => renderFlashcards(ws || $('#workspace'), { state, posOptionsHtml, enhanceControls }),
  shortcuts: () => renderShortcuts(),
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

function applyShortcutHints() {
  const goMap = getGoMap();
  const viewToKey = {};
  for (const [k, v] of Object.entries(goMap)) viewToKey[v] = k;

  const setHint = (el, text) => {
    if (!el) return;
    let badge = $('.kbd-hint', el);
    if (!text) {
      badge?.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'kbd-hint';
      el.appendChild(badge);
    }
    badge.textContent = text;
  };

  // Sidebar items
  $$('.nav-item[data-view]').forEach((btn) => {
    const view = btn.dataset.view;
    if (view === 'shortcuts') setHint(btn, '?');
    else setHint(btn, viewToKey[view] ? `g ${viewToKey[view]}` : '');
  });

  // Topbar controls
  setHint($('#globalSearchForm button[type="submit"]'), '/');
  setHint($('#imeToggleBtn'), 'Alt+I');
  setHint($('#openExportBtn'), 'Alt+E');

  // Workspace primary action & pagination buttons
  const ws = $('#workspace');
  if (ws) {
    setHint($('button[type="submit"], #trRunBtn, #bgGenBtn', ws), 'Ctrl+↵');
    setHint($('#prevPageBtn, #brPrev', ws), '[');
    setHint($('#nextPageBtn, #brNext', ws), ']');
  }
}

const tabCache = new Map(); // view -> { nodes: Node[], scrollTop: number, currentResults: Array }
let activeCachedView = null;

function clearTabCache(view = null) {
  if (view) {
    tabCache.delete(view);
    if (activeCachedView === view) activeCachedView = null;
  } else {
    tabCache.clear();
    activeCachedView = null;
  }
}

async function navigate(view, { forceRefresh = false } = {}) {
  const ws = $('#workspace');
  if (activeCachedView && activeCachedView !== view && ws.childNodes.length > 0) {
    tabCache.set(activeCachedView, {
      nodes: Array.from(ws.childNodes),
      scrollTop: ws.scrollTop,
      currentResults: state.currentResults
    });
  }

  state.view = view;
  recordRecentTool(view);
  $$('.nav-item').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === view));
  $('#sidebar').classList.remove('open');
  $('#sidebarBackdrop')?.classList.add('hidden');
  document.body.classList.remove('sidebar-open');

  if (view === 'admin-lexicon' || view === 'flashcards') forceRefresh = true;
  if (!forceRefresh && tabCache.has(view)) {
    const cached = tabCache.get(view);
    ws.replaceChildren(...cached.nodes);
    ws.scrollTop = cached.scrollTop || 0;
    state.currentResults = cached.currentResults || [];
    $$('.row-select', ws).forEach((cb) => {
      const idx = Number(cb.dataset.idx);
      const item = state.currentResults[idx];
      if (item) cb.checked = state.selectedWords.has(item.word);
    });
    activeCachedView = view;
    applyShortcutHints();
    return;
  }

  if (forceRefresh) tabCache.delete(view);
  ws.innerHTML = '';
  ws.scrollTop = 0;
  activeCachedView = view;

  const fn = VIEW_RENDERERS[view] || renderDashboard;
  try {
    await fn(ws);
    enhanceControls(ws);
    applyShortcutHints();
  } catch (err) {
    ws.innerHTML = `<div class="notice">Error: ${esc(err.message)}</div>`;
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
  const PREVIEW_CAP = 250;
  if (items.length > PREVIEW_CAP) {
    const { text } = formatExportData(items.slice(0, PREVIEW_CAP), format, dedup);
    $('#exportPreview').value = `${text}\n\n/* Previewing first ${PREVIEW_CAP} of ${items.length.toLocaleString()} items. Copy & Download include all ${items.length.toLocaleString()} items. */`;
  } else {
    const { text } = formatExportData(items, format, dedup);
    $('#exportPreview').value = text;
  }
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
    $('#globalSearchInput')?.blur();
    state.explorerPrefill = $('#globalSearchInput').value.trim();
    state.explorerFocusResults = true;
    navigate('explorer', { forceRefresh: true });
  });

  // Dataset & scope switches
  $('#datasetSelect').addEventListener('change', (e) => {
    state.dataset = e.target.value;
    $('#sidebarDatasetLabel').textContent = state.dataset === 'custom'
      ? 'Custom Dataset'
      : state.dataset === 'corpus'
        ? 'Corpus Only'
        : 'Full Lexicon';
    clearTabCache();
    navigate(state.view, { forceRefresh: true });
  });
  $('#scopeSelect').addEventListener('change', (e) => {
    state.scope = e.target.value;
    clearTabCache();
    navigate(state.view, { forceRefresh: true });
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
  applyShortcutHints();

  // Shortcut hints toggle (Ctrl + Alt)
  const setHintsEnabled = (on) => {
    document.body.classList.toggle('show-shortcut-hints', on);
    localStorage.setItem('arev_show_hints', on ? '1' : '0');
  };
  setHintsEnabled(localStorage.getItem('arev_show_hints') === '1');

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
    clearTabCache();
    navigate(state.view, { forceRefresh: true });
  });

  // Lexeme modal
  $('#closeLexemeModalBtn').addEventListener('click', () => $('#lexemeModalBackdrop').classList.add('hidden'));
  $('#lexemeModalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'lexemeModalBackdrop') $('#lexemeModalBackdrop').classList.add('hidden');
  });

  // Toast helper & Quick-Add Word (one-tap add, long-tap opens details menu)
  const showToast = (message) => {
    const container = $('#toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast-msg';
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s';
      setTimeout(() => el.remove(), 220);
    }, 2600);
  };

  const quickAddWord = (word, { partOfSpeech = null, definition = null } = {}) => {
    const clean = String(word || '').trim();
    if (!clean) return false;
    const nextOv = getAdminOverrides();
    const id = `ADM_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    nextOv.added.unshift({
      lexemeId: id,
      lemmaId: id,
      word: clean,
      partOfSpeech: partOfSpeech || null,
      lemmaType: null,
      definition: definition || null,
      displayString: null,
      numWordForms: 1
    });
    saveAdminOverrides(nextOv);
    delete state.statsCache[state.dataset];
    clearTabCache('admin-lexicon');
    return true;
  };

  let quickAddTargetBtn = null;
  let quickAddWordValue = '';

  const openQuickAddMenu = (word, btnEl) => {
    quickAddWordValue = word;
    quickAddTargetBtn = btnEl;
    $('#quickAddWordLabel').textContent = word;
    $('#quickAddPos').value = '';
    $('#quickAddDef').value = '';
    enhanceControls($('#quickAddForm'));
    $('#quickAddModalBackdrop').classList.remove('hidden');
    setTimeout(() => $('#quickAddDef')?.focus(), 30);
  };

  const closeQuickAddMenu = () => {
    $('#quickAddModalBackdrop').classList.add('hidden');
    quickAddTargetBtn = null;
    quickAddWordValue = '';
  };

  $('#closeQuickAddBtn')?.addEventListener('click', closeQuickAddMenu);
  $('#cancelQuickAddBtn')?.addEventListener('click', closeQuickAddMenu);
  $('#quickAddModalBackdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'quickAddModalBackdrop') closeQuickAddMenu();
  });

  $('#quickAddForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!quickAddWordValue) return;
    const pos = $('#quickAddPos').value || null;
    const def = $('#quickAddDef').value.trim() || null;
    if (quickAddWord(quickAddWordValue, { partOfSpeech: pos, definition: def })) {
      if (quickAddTargetBtn) {
        quickAddTargetBtn.textContent = 'Added ✓';
        quickAddTargetBtn.disabled = true;
      }
      showToast(`“${quickAddWordValue}” added successfully.`);
    }
    closeQuickAddMenu();
  });

  let qaLongTimer = null;
  let qaStart = null;
  let qaLongFired = false;

  const clearQaLong = () => {
    if (qaLongTimer) { clearTimeout(qaLongTimer); qaLongTimer = null; }
    qaStart = null;
  };

  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const btn = e.target.closest?.('.quick-add-word-btn');
    if (!btn || btn.disabled) return;
    const word = btn.dataset.word;
    if (!word) return;

    qaLongFired = false;
    clearQaLong();
    qaStart = { x: e.clientX, y: e.clientY };
    qaLongTimer = setTimeout(() => {
      qaLongTimer = null;
      qaStart = null;
      qaLongFired = true;
      openQuickAddMenu(word, btn);
    }, 480);
  });

  document.addEventListener('pointermove', (e) => {
    if (!qaLongTimer || !qaStart) return;
    if (Math.hypot(e.clientX - qaStart.x, e.clientY - qaStart.y) > 8) clearQaLong();
  });
  document.addEventListener('pointerup', clearQaLong);
  document.addEventListener('pointercancel', clearQaLong);

  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.('.quick-add-word-btn');
    if (!btn || btn.disabled) return;
    if (qaLongFired) {
      qaLongFired = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const word = btn.dataset.word;
    if (!word) return;
    if (quickAddWord(word)) {
      btn.textContent = 'Added ✓';
      btn.disabled = true;
      showToast(`“${word}” added successfully.`);
    }
  });

  // Long-tap (hold ~500ms) on any word to jump directly to Edit Lexicon focused on that word
  let longTapTimer = null;
  let longTapStart = null;
  let suppressNextClick = false;

  const extractCleanWord = (el) => {
    if (!el) return '';
    if (el.dataset?.word) return el.dataset.word.trim();
    const clone = el.cloneNode(true);
    clone.querySelectorAll?.('a, button, .badge').forEach((n) => n.remove());
    let text = (clone.textContent || el.textContent || '').trim();
    text = text.replace(/\s*\([^)]*\)/g, '').replace(/[↗★]/g, '').replace(/→.*$/, '').trim();
    return text;
  };

  const clearLongTap = () => {
    if (longTapTimer) {
      clearTimeout(longTapTimer);
      longTapTimer = null;
    }
    longTapStart = null;
  };

  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (state.view === 'admin-lexicon') return;
    const target = e.target.closest?.('.word-link, .word-cell, .badge.armenian-serif');
    if (!target) return;
    const word = extractCleanWord(target);
    if (!word) return;

    clearLongTap();
    longTapStart = { x: e.clientX, y: e.clientY };
    longTapTimer = setTimeout(() => {
      longTapTimer = null;
      longTapStart = null;
      suppressNextClick = true;
      setTimeout(() => { suppressNextClick = false; }, 400);
      $('#lexemeModalBackdrop')?.classList.add('hidden');
      closeExportDrawer();
      state.editPrefill = word;
      navigate('admin-lexicon', { forceRefresh: true });
    }, 500);
  });

  document.addEventListener('pointermove', (e) => {
    if (!longTapTimer || !longTapStart) return;
    if (Math.hypot(e.clientX - longTapStart.x, e.clientY - longTapStart.y) > 8) {
      clearLongTap();
    }
  });
  document.addEventListener('pointerup', clearLongTap);
  document.addEventListener('pointercancel', clearLongTap);

  document.addEventListener('click', (e) => {
    if (suppressNextClick) {
      suppressNextClick = false;
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  document.addEventListener('contextmenu', (e) => {
    if (longTapTimer || suppressNextClick) {
      if (e.target.closest?.('.word-link, .word-cell, .badge.armenian-serif')) {
        e.preventDefault();
      }
    }
  });

  // Pro Keyboard Shortcuts (layout-independent via e.code so Armenian & English keyboards both work)
  let gPending = false;
  let gTimer = null;
  let kbRowIdx = -1;

  const focusZone = (zone) => {
    if (zone === 'search') {
      const inp = $('#globalSearchInput');
      inp?.focus();
      inp?.select?.();
    } else if (zone === 'sidebar') {
      if (window.innerWidth <= 860) {
        $('#sidebar').classList.add('open');
        $('#sidebarBackdrop')?.classList.remove('hidden');
        document.body.classList.add('sidebar-open');
      }
      const activeNav = $('.nav-item.active') || $('.nav-item');
      activeNav?.focus();
    } else if (zone === 'main') {
      const ws = $('#workspace');
      const mainTarget = $('input:not([type="hidden"]):not(.file-upload-native):not(.custom-select-native), textarea, .custom-select-trigger, button.btn-primary', ws);
      if (mainTarget) {
        mainTarget.focus();
      } else {
        ws.setAttribute('tabindex', '-1');
        ws.focus();
      }
    }
  };

  const moveTableRow = (delta) => {
    const rows = $$('#workspace table tbody tr');
    if (!rows.length) return;
    rows.forEach((r) => r.classList.remove('kb-active-row'));
    if (kbRowIdx < 0 || kbRowIdx >= rows.length) kbRowIdx = delta > 0 ? 0 : rows.length - 1;
    else kbRowIdx = Math.max(0, Math.min(rows.length - 1, kbRowIdx + delta));
    const active = rows[kbRowIdx];
    active.classList.add('kb-active-row');
    active.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  // Sidebar arrow-key navigation
  $('#navMenu')?.addEventListener('keydown', (e) => {
    const items = $$('.nav-item', $('#navMenu'));
    const idx = items.indexOf(document.activeElement);
    if (idx === -1) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(idx + 1) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[idx].click();
      setTimeout(() => focusZone('main'), 60);
    }
  });

  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    const lk = physicalKeyLetter(e);

    if (e.key === 'Escape') {
      closeExportDrawer();
      $('#lexemeModalBackdrop').classList.add('hidden');
      $('#quickAddModalBackdrop')?.classList.add('hidden');
      $('#sidebar').classList.remove('open');
      $('#sidebarBackdrop')?.classList.add('hidden');
      document.body.classList.remove('sidebar-open');
      $$('.custom-select-wrap.open').forEach((w) => w.classList.remove('open'));
      return;
    }

    // F6 cycles Focus Zones: Search -> Sidebar -> Main -> Search
    if (e.key === 'F6') {
      e.preventDefault();
      const active = document.activeElement;
      if (active?.id === 'globalSearchInput') focusZone('sidebar');
      else if (active?.closest('#sidebar')) focusZone('main');
      else focusZone('search');
      return;
    }

    // Ctrl+Alt toggles inline shortcut hints
    if (!e.repeat && !e.metaKey && !e.shiftKey && ((e.key === 'Alt' && e.ctrlKey) || (e.key === 'Control' && e.altKey))) {
      e.preventDefault();
      const next = !document.body.classList.contains('show-shortcut-hints');
      document.body.classList.toggle('show-shortcut-hints', next);
      localStorage.setItem('arev_show_hints', next ? '1' : '0');
      return;
    }

    // Ctrl+Enter submits active form/action even while typing
    if (e.ctrlKey && (e.key === 'Enter' || e.code === 'Enter')) {
      const ws = $('#workspace');
      const submitBtn = $('button[type="submit"], #trRunBtn, #cwCheckBtn, #bgGenBtn, #ngRunBtn', ws);
      if (submitBtn) {
        e.preventDefault();
        submitBtn.click();
      }
      return;
    }

    // Alt shortcuts work anywhere on both Armenian & English keyboards
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.code === 'Digit1') { e.preventDefault(); focusZone('search'); return; }
      if (e.code === 'Digit2') { e.preventDefault(); focusZone('sidebar'); return; }
      if (e.code === 'Digit3') { e.preventDefault(); focusZone('main'); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); moveTableRow(1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); moveTableRow(-1); return; }
      if (lk === 'i') {
        e.preventDefault();
        $('#imeToggleBtn')?.click();
        return;
      }
      if (lk === 'e') {
        e.preventDefault();
        if ($('#exportDrawer').classList.contains('hidden')) openExportDrawer();
        else closeExportDrawer();
        return;
      }
      if (lk === 's') {
        e.preventDefault();
        const sc = $('#scopeSelect');
        sc.value = sc.value === 'lemmas' ? 'forms' : 'lemmas';
        sc.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
    }

    if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;
    if (state.view.startsWith('game-') || state.view === 'crossword-lab' || state.view === 'adv-crossword-lab') return;

    if (gPending) {
      gPending = false;
      clearTimeout(gTimer);
      const goMap = getGoMap();
      if (goMap[lk]) {
        e.preventDefault();
        navigate(goMap[lk]);
      }
      return;
    }
    if (lk === 'g') {
      gPending = true;
      clearTimeout(gTimer);
      gTimer = setTimeout(() => { gPending = false; }, 900);
      return;
    }

    if (e.key === '/' || (e.code === 'Slash' && !e.shiftKey)) {
      e.preventDefault();
      focusZone('search');
      return;
    }
    if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) {
      e.preventDefault();
      navigate('shortcuts');
      return;
    }

    // Workspace Scrolling (j / k)
    const scrollTarget = window.innerWidth <= 860 ? window : $('#workspace');
    if (lk === 'j') {
      e.preventDefault();
      scrollTarget.scrollBy({ top: 140, behavior: 'smooth' });
      return;
    }
    if (lk === 'k') {
      e.preventDefault();
      scrollTarget.scrollBy({ top: -140, behavior: 'smooth' });
      return;
    }

    // Word Row Navigation & Selection (n/p/x/o/Shift+A/[/])
    if (lk === 'n') { e.preventDefault(); moveTableRow(1); return; }
    if (lk === 'p') { e.preventDefault(); moveTableRow(-1); return; }
    if (lk === 'x') {
      const row = $('#workspace table tbody tr.kb-active-row');
      const cb = $('.row-select', row || document);
      if (row && cb) {
        e.preventDefault();
        cb.checked = !cb.checked;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return;
    }
    if (lk === 'o') {
      const row = $('#workspace table tbody tr.kb-active-row');
      const link = row ? $('.word-link', row) : null;
      if (link) { e.preventDefault(); link.click(); }
      return;
    }
    if (e.shiftKey && lk === 'a') {
      const allCb = $('#selectAllRows');
      if (allCb) {
        e.preventDefault();
        allCb.checked = !allCb.checked;
        allCb.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return;
    }
    if (e.code === 'BracketLeft') {
      const prev = $('#prevPageBtn, #brPrev');
      if (prev && !prev.disabled) { e.preventDefault(); prev.click(); }
      return;
    }
    if (e.code === 'BracketRight') {
      const next = $('#nextPageBtn, #brNext');
      if (next && !next.disabled) { e.preventDefault(); next.click(); }
      return;
    }
  });

  const splash = $('#launchSplash');
  navigate('dashboard').finally(() => {
    if (splash) {
      setTimeout(() => {
        splash.classList.add('fade-out');
        setTimeout(() => splash.remove(), 420);
      }, 650);
    }
  });
}

init();
