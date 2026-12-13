import { ARMENIAN_LOWER, armenianCompare, isSingleArmenianWord, normalizeSearch } from './armenian.js';
import { downloadTextFile } from './exporter.js';
import { ensureLemmas } from './staticEngine.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const NEIGHBORS = Array.from({ length: 16 }, (_, idx) => {
  const r = Math.floor(idx / 4);
  const c = idx % 4;
  const list = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < 4 && nc >= 0 && nc < 4) list.push(nr * 4 + nc);
    }
  }
  return list;
});

function buildLexiconTrie(lemmas, posFilter = '') {
  const root = { ch: new Map(), word: null };
  for (const lm of lemmas) {
    if (!lm.isSingleWord) continue;
    if (posFilter && lm.partOfSpeech !== posFilter) continue;
    const norm = lm.norm;
    const chars = Array.from(norm);
    if (chars.length < 3 || chars.length > 16) continue;

    let node = root;
    for (const c of chars) {
      let next = node.ch.get(c);
      if (!next) {
        next = { ch: new Map(), word: null };
        node.ch.set(c, next);
      }
      node = next;
    }
    if (!node.word) {
      node.word = {
        word: lm.word,
        norm,
        length: chars.length,
        partOfSpeech: lm.partOfSpeech,
        definition: lm.definition,
        lexemeId: lm.lexemeId
      };
    }
  }
  return root;
}

function solveBoggle4x4(gridChars, trieRoot, minLen = 3) {
  const found = new Map();
  const visited = new Uint8Array(16);
  const path = [];

  function dfs(cellIdx, node) {
    const ch = gridChars[cellIdx];
    if (!ch) return;
    const next = node.ch.get(ch);
    if (!next) return;

    visited[cellIdx] = 1;
    path.push(cellIdx);

    if (next.word && next.word.length >= minLen && !found.has(next.word.norm)) {
      found.set(next.word.norm, {
        ...next.word,
        points: scoreWord(next.word.length),
        path: [...path]
      });
    }

    for (const nb of NEIGHBORS[cellIdx]) {
      if (!visited[nb]) dfs(nb, next);
    }

    path.pop();
    visited[cellIdx] = 0;
  }

  for (let i = 0; i < 16; i++) dfs(i, trieRoot);

  return Array.from(found.values()).sort((a, b) => (b.length - a.length) || armenianCompare(a.word, b.word));
}

function scoreWord(len) {
  if (len <= 3) return 1;
  if (len === 4) return 2;
  if (len === 5) return 3;
  if (len === 6) return 5;
  if (len === 7) return 8;
  return 11;
}

function buildWeightedPool(ds) {
  const freqs = ds.stats?.lemmas?.letterFrequencies || [];
  const pool = [];
  for (const f of freqs) {
    const weight = Math.max(1, Math.round(f.percentage * 4));
    for (let i = 0; i < weight; i++) pool.push(f.letter);
  }
  return pool.length ? pool : ARMENIAN_LOWER;
}

function placeWordOnGrid(grid, chars) {
  const order = Array.from({ length: 16 }, (_, i) => i).sort(() => Math.random() - 0.5);

  function tryPlace(cellIdx, charIdx, tempGrid) {
    const cur = tempGrid[cellIdx];
    if (cur !== '' && cur !== chars[charIdx]) return false;
    const prev = cur;
    tempGrid[cellIdx] = chars[charIdx];
    if (charIdx === chars.length - 1) return true;

    const nbs = [...NEIGHBORS[cellIdx]].sort(() => Math.random() - 0.5);
    for (const nb of nbs) {
      if (tryPlace(nb, charIdx + 1, tempGrid)) return true;
    }
    tempGrid[cellIdx] = prev;
    return false;
  }

  for (const start of order) {
    const copy = [...grid];
    if (tryPlace(start, 0, copy)) return copy;
  }
  return grid;
}

export async function renderBoggleLab(ws, { state, posOptionsHtml, enhanceControls, setCurrentResults, initialMode = 'lab' }) {
  const isGameOnly = initialMode === 'play';
  ws.innerHTML = `<div class="page-header"><div><h1>${isGameOnly ? 'Boggle (4×4)' : '4×4 Boggle Level Lab'}</h1><p>Loading lexicon…</p></div></div>`;

  const ds = await ensureLemmas(state.dataset);
  const weightedPool = buildWeightedPool(ds);

  let mode = initialMode; // 'lab' | 'play'
  let grid = Array(16).fill('');
  let minLen = 3;
  let posFilter = '';
  let minBoardWords = 15;
  let seedWordsText = '';
  let focusMode = 'short'; // 'short' | 'balanced' | 'medium' | 'long'
  let advEnabled = true;
  let noUnusedLetters = true;
  let maxSameLetter = 'auto'; // 'auto' | number
  let minVowels = 'auto'; // 'auto' | number
  let advOpen = false;
  let solvedWords = [];
  let activeWordNorm = null;
  let activePath = [];
  let sortBy = 'length';
  let sortDir = 'desc';

  const VOWELS = new Set(['ա', 'ե', 'է', 'ը', 'ի', 'ո', 'օ']);

  // Play Demo state
  let playPath = [];
  let foundByPlayer = new Map();
  let playFeedback = '';
  let revealedAll = false;

  function sortSolvedWords() {
    const dir = sortDir === 'asc' ? 1 : -1;
    solvedWords.sort((a, b) => {
      if (sortBy === 'length') return (a.length - b.length) * dir || armenianCompare(a.word, b.word);
      if (sortBy === 'points') return (a.points - b.points) * dir || armenianCompare(a.word, b.word);
      if (sortBy === 'pos') return (a.partOfSpeech || '').localeCompare(b.partOfSpeech || '') * dir || armenianCompare(a.word, b.word);
      return armenianCompare(a.word, b.word) * dir;
    });
  }

  function getUsedCellsSet(words) {
    const used = new Set();
    for (const w of words) {
      for (const c of w.path) used.add(c);
    }
    return used;
  }

  function repairUnusedCells(g, trie) {
    let curGrid = [...g];
    let curWords = solveBoggle4x4(curGrid, trie, minLen);
    let used = getUsedCellsSet(curWords);

    for (let pass = 0; pass < 3 && used.size < 16; pass++) {
      for (let idx = 0; idx < 16; idx++) {
        if (used.has(idx)) continue;
        // Try replacing this unused cell with a weighted letter that makes it part of a valid word
        let bestCh = curGrid[idx];
        let bestWords = curWords;
        for (let tries = 0; tries < 18; tries++) {
          const candidateCh = weightedPool[Math.floor(Math.random() * weightedPool.length)];
          const testGrid = [...curGrid];
          testGrid[idx] = candidateCh;
          const testWords = solveBoggle4x4(testGrid, trie, minLen);
          const testUsed = getUsedCellsSet(testWords);
          if (testUsed.has(idx) && testUsed.size >= used.size) {
            bestCh = candidateCh;
            bestWords = testWords;
            if (testWords.length >= curWords.length) break;
          }
        }
        curGrid[idx] = bestCh;
        curWords = bestWords;
        used = getUsedCellsSet(curWords);
      }
    }
    return { grid: curGrid, words: curWords };
  }

  function countVowels(g) {
    let v = 0;
    for (const ch of g) if (VOWELS.has(ch)) v++;
    return v;
  }

  function pickRespectingMax(g, pool) {
    if (maxSameLetter === 'auto') {
      return pool[Math.floor(Math.random() * pool.length)];
    }
    const limit = Number(maxSameLetter) || 3;
    const counts = {};
    for (const ch of g) if (ch) counts[ch] = (counts[ch] || 0) + 1;
    for (let k = 0; k < 15; k++) {
      const ch = pool[Math.floor(Math.random() * pool.length)];
      if ((counts[ch] || 0) < limit) return ch;
    }
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function generateBoard() {
    const seeds = seedWordsText
      .split(/[\s,]+/)
      .map((s) => normalizeSearch(s))
      .filter((s) => s.length >= 3 && s.length <= 12 && isSingleArmenianWord(s));

    const easyPool = ds.lemmas.filter((l) => l.isSingleWord && l.length >= 3 && l.length <= 4 && (!posFilter || l.partOfSpeech === posFilter));
    const medPool = ds.lemmas.filter((l) => l.isSingleWord && l.length >= 5 && l.length <= 6 && (!posFilter || l.partOfSpeech === posFilter));
    const longPool = ds.lemmas.filter((l) => l.isSingleWord && l.length >= 7 && l.length <= 9 && (!posFilter || l.partOfSpeech === posFilter));

    const trie = buildLexiconTrie(ds.lemmas, posFilter);
    let bestGrid = null;
    let bestSolved = [];
    let bestScore = -1;

    const activeFocus = advEnabled ? focusMode : 'short';
    const activeNoUnused = advEnabled ? noUnusedLetters : false;
    const activeMinVowels = advEnabled && minVowels !== 'auto' ? Number(minVowels) : 0;

    for (let t = 0; t < 30; t++) {
      let g = Array(16).fill('');
      if (seeds.length > 0) {
        for (const sw of seeds) g = placeWordOnGrid(g, Array.from(sw));
      } else if (activeFocus === 'short') {
        for (let e = 0; e < 4 && easyPool.length > 0; e++) {
          g = placeWordOnGrid(g, Array.from(easyPool[Math.floor(Math.random() * easyPool.length)].norm));
        }
        if (medPool.length > 0) g = placeWordOnGrid(g, Array.from(medPool[Math.floor(Math.random() * medPool.length)].norm));
      } else if (activeFocus === 'medium') {
        for (let m = 0; m < 2 && medPool.length > 0; m++) {
          g = placeWordOnGrid(g, Array.from(medPool[Math.floor(Math.random() * medPool.length)].norm));
        }
        for (let e = 0; e < 2 && easyPool.length > 0; e++) {
          g = placeWordOnGrid(g, Array.from(easyPool[Math.floor(Math.random() * easyPool.length)].norm));
        }
      } else if (activeFocus === 'long') {
        for (let l = 0; l < 2 && longPool.length > 0; l++) {
          g = placeWordOnGrid(g, Array.from(longPool[Math.floor(Math.random() * longPool.length)].norm));
        }
        if (medPool.length > 0) g = placeWordOnGrid(g, Array.from(medPool[Math.floor(Math.random() * medPool.length)].norm));
      } else {
        if (longPool.length > 0) g = placeWordOnGrid(g, Array.from(longPool[Math.floor(Math.random() * longPool.length)].norm));
        if (medPool.length > 0) g = placeWordOnGrid(g, Array.from(medPool[Math.floor(Math.random() * medPool.length)].norm));
        for (let e = 0; e < 2 && easyPool.length > 0; e++) {
          g = placeWordOnGrid(g, Array.from(easyPool[Math.floor(Math.random() * easyPool.length)].norm));
        }
      }

      const vowelArr = Array.from(VOWELS);
      for (let i = 0; i < 16; i++) {
        if (!g[i]) {
          if (activeMinVowels > 0 && countVowels(g) < activeMinVowels) {
            g[i] = advEnabled ? pickRespectingMax(g, vowelArr) : vowelArr[Math.floor(Math.random() * vowelArr.length)];
          } else {
            g[i] = advEnabled ? pickRespectingMax(g, weightedPool) : weightedPool[Math.floor(Math.random() * weightedPool.length)];
          }
        }
      }

      let res = solveBoggle4x4(g, trie, minLen);
      if (activeNoUnused) {
        const repaired = repairUnusedCells(g, trie);
        g = repaired.grid;
        res = repaired.words;
      }

      const easyCount = res.filter((w) => w.length <= 4).length;
      const medCount = res.filter((w) => w.length >= 5 && w.length <= 6).length;
      const longCount = res.filter((w) => w.length >= 7).length;
      const usedCount = getUsedCellsSet(res).size;

      let boardScore = res.length + (activeNoUnused ? usedCount * 10 : 0);
      if (activeFocus === 'short') boardScore += easyCount * 4;
      else if (activeFocus === 'medium') boardScore += medCount * 5;
      else if (activeFocus === 'long') boardScore += longCount * 8;
      else boardScore += easyCount * 2 + medCount * 2 + longCount * 3;

      if (boardScore > bestScore) {
        bestScore = boardScore;
        bestGrid = g;
        bestSolved = res;
      }
      if ((!activeNoUnused || usedCount === 16) && res.length >= minBoardWords) {
        if (activeFocus === 'short' && easyCount >= 8) break;
        if (activeFocus === 'medium' && medCount >= 4) break;
        if (activeFocus === 'long' && longCount >= 2) break;
        if (activeFocus === 'balanced') break;
      }
    }

    grid = bestGrid || grid;
    solvedWords = bestSolved;
    sortSolvedWords();
    activePath = [];
    activeWordNorm = null;
    resetPlayState();
    setCurrentResults(solvedWords);
    draw();
  }

  function resetPlayState() {
    playPath = [];
    foundByPlayer = new Map();
    playFeedback = '';
    revealedAll = false;
  }

  function solveCurrentBoard() {
    const trie = buildLexiconTrie(ds.lemmas, posFilter);
    solvedWords = solveBoggle4x4(grid, trie, minLen);
    sortSolvedWords();
    activePath = [];
    activeWordNorm = null;
    resetPlayState();
    setCurrentResults(solvedWords);
    draw();
  }

  function buildLevelJson() {
    const matrix = [grid.slice(0, 4), grid.slice(4, 8), grid.slice(8, 12), grid.slice(12, 16)];
    return {
      type: 'boggle-4x4',
      dataset: state.dataset,
      minWordLength: minLen,
      grammarFilter: posFilter || null,
      grid: matrix,
      flatGrid: [...grid],
      totalWords: solvedWords.length,
      easyWordsCount: solvedWords.filter((w) => w.length <= 4).length,
      totalPoints: solvedWords.reduce((s, w) => s + w.points, 0),
      words: solvedWords.map((w) => ({
        word: w.word,
        length: w.length,
        points: w.points,
        partOfSpeech: w.partOfSpeech,
        definition: w.definition,
        path: w.path
      }))
    };
  }

  // In-place DOM update for Play Mode (preserves pointer/touch drag without re-rendering)
  function syncPlayGridUI() {
    const gridEl = $('#bgPlayGrid', ws);
    if (!gridEl) return;
    $$('.boggle-play-cell', gridEl).forEach((btn) => {
      const idx = Number(btn.dataset.pcell);
      const stepIdx = playPath.indexOf(idx);
      const selected = stepIdx !== -1;
      btn.classList.toggle('selected', selected);
      let badge = $('.boggle-step', btn);
      if (selected) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'boggle-step';
          btn.prepend(badge);
        }
        badge.textContent = String(stepIdx + 1);
      } else if (badge) {
        badge.remove();
      }
    });
    const curWordEl = $('#bgPlayCurrentWord', ws);
    if (curWordEl) {
      const word = playPath.map((i) => grid[i]).join('');
      curWordEl.innerHTML = word ? esc(word) : '<span class="muted" style="font-size:14px;font-family:var(--font-sans)">Drag or tap adjacent letters…</span>';
    }
  }

  function submitPlayWord() {
    const word = playPath.map((i) => grid[i]).join('');
    if (Array.from(word).length < minLen) {
      playFeedback = `<span class="badge badge-warn">Minimum ${minLen} letters.</span>`;
      playPath = [];
      draw();
      return;
    }
    const match = solvedWords.find((w) => w.norm === word);
    if (!match) {
      playFeedback = `<span class="badge badge-err">Not a valid word on this board.</span>`;
      playPath = [];
      draw();
      return;
    }
    if (foundByPlayer.has(match.norm)) {
      playFeedback = `<span class="badge badge-warn">Already found: ${esc(match.word)}</span>`;
      playPath = [];
      draw();
      return;
    }
    foundByPlayer.set(match.norm, match);
    playFeedback = `<span class="badge badge-ok">+${match.points} pts · ${esc(match.word)}</span>`;
    playPath = [];
    draw();
  }

  // In-place Lab highlight update (no scroll jump!)
  function syncLabHighlights() {
    $$('#bgGrid .boggle-cell', ws).forEach((cell) => {
      const idx = Number(cell.dataset.cell);
      const stepIdx = activePath.indexOf(idx);
      const isHighlighted = stepIdx !== -1;
      cell.classList.toggle('highlighted', isHighlighted);
      let badge = $('.boggle-step', cell);
      if (isHighlighted) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'boggle-step';
          cell.prepend(badge);
        }
        badge.textContent = String(stepIdx + 1);
      } else if (badge) {
        badge.remove();
      }
    });

    $$('.boggle-word-row', ws).forEach((row) => {
      row.classList.toggle('active-row', row.dataset.norm === activeWordNorm);
    });
  }

  function renderLabTableOnly() {
    const wrap = $('#bgSolvedTableWrap', ws);
    if (!wrap) return;
    const arrow = (col) => (sortBy === col ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');
    wrap.innerHTML = `
      <table>
        <thead>
          <tr>
            <th class="sortable" data-sort="alpha">Word${arrow('alpha')}</th>
            <th class="sortable" data-sort="length">Len${arrow('length')}</th>
            <th class="sortable" data-sort="points">Pts${arrow('points')}</th>
            <th class="sortable" data-sort="pos">Grammar${arrow('pos')}</th>
            <th>Definition</th>
          </tr>
        </thead>
        <tbody>
          ${solvedWords.length ? solvedWords.map((w, i) => `
            <tr class="boggle-word-row ${w.norm === activeWordNorm ? 'active-row' : ''}" data-widx="${i}" data-norm="${esc(w.norm)}" style="cursor:pointer">
              <td class="word-cell">${esc(w.word)}</td>
              <td class="mono">${w.length}</td>
              <td class="mono">${w.points}</td>
              <td><span class="badge">${esc(w.partOfSpeech || '—')}</span></td>
              <td>${w.definition ? esc(w.definition) : '<span class="muted">—</span>'}</td>
            </tr>
          `).join('') : `<tr><td colspan="5" class="muted">No matching words found on this board.</td></tr>`}
        </tbody>
      </table>
    `;

    $$('th.sortable', wrap).forEach((th) => {
      th.addEventListener('click', () => {
        const col = th.dataset.sort;
        if (sortBy === col) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        else {
          sortBy = col;
          sortDir = col === 'length' || col === 'points' ? 'desc' : 'asc';
        }
        sortSolvedWords();
        renderLabTableOnly();
      });
    });

    $$('.boggle-word-row', wrap).forEach((row) => {
      row.addEventListener('click', () => {
        const w = solvedWords[Number(row.dataset.widx)];
        if (!w) return;
        activePath = w.path;
        activeWordNorm = w.norm;
        syncLabHighlights();
      });
    });
  }

  function draw() {
    const easyCount = solvedWords.filter((w) => w.length <= 4).length;
    const totalPts = solvedWords.reduce((s, w) => s + w.points, 0);

    if (mode === 'play') {
      const playerPts = Array.from(foundByPlayer.values()).reduce((s, w) => s + w.points, 0);
      const currentWord = playPath.map((i) => grid[i]).join('');

      ws.innerHTML = `
        <div class="page-header">
          <div>
            <h1>Boggle (4×4)</h1>
            <p>Drag across or tap adjacent letters to form Armenian words</p>
          </div>
          <div class="toolbar-group">
            <button type="button" class="btn btn-secondary btn-sm" id="bgToLabBtn">Level Lab</button>
            <button type="button" class="btn btn-primary btn-sm" id="bgNewPlayBtn">New Board</button>
          </div>
        </div>

        <div class="game-container">
          <div class="stats-grid">
            <div class="stat-card"><div class="stat-label">Found Words</div><div class="stat-value">${foundByPlayer.size} / ${solvedWords.length}</div></div>
            <div class="stat-card"><div class="stat-label">Score</div><div class="stat-value">${playerPts} / ${totalPts}</div></div>
            <div class="stat-card"><div class="stat-label">3–4 Letter Words</div><div class="stat-value">${easyCount}</div></div>
          </div>

          <div class="panel" style="text-align:center">
            <div class="boggle-current-word armenian-serif" id="bgPlayCurrentWord">${esc(currentWord) || '<span class="muted" style="font-size:14px;font-family:var(--font-sans)">Drag or tap adjacent letters…</span>'}</div>

            <div class="boggle-grid play-drag" id="bgPlayGrid">
              ${grid.map((ch, idx) => {
                const stepIdx = playPath.indexOf(idx);
                const selected = stepIdx !== -1;
                return `
                  <button type="button" class="boggle-play-cell ${selected ? 'selected' : ''}" data-pcell="${idx}">
                    ${selected ? `<span class="boggle-step">${stepIdx + 1}</span>` : ''}
                    <span class="armenian-serif">${esc(ch)}</span>
                  </button>
                `;
              }).join('')}
            </div>

            <div class="toolbar-group" style="justify-content:center;margin-top:10px">
              <button type="button" class="btn btn-secondary btn-sm" id="bgPlayClearBtn">Clear</button>
              <button type="button" class="btn btn-primary" id="bgPlaySubmitBtn">Submit Word</button>
              <button type="button" class="btn btn-ghost btn-sm" id="bgPlayRevealBtn">${revealedAll ? 'Hide Answers' : 'Reveal All'}</button>
            </div>

            <div style="margin-top:10px;min-height:22px">${playFeedback}</div>

            <div style="text-align:left;margin-top:14px">
              <strong>Found (${foundByPlayer.size}):</strong>
              <div style="margin-top:6px">
                ${Array.from(foundByPlayer.values()).map((w) => `<span class="badge badge-ok armenian-serif" style="margin:2px">${esc(w.word)} (+${w.points})</span>`).join('') || '<span class="muted">None yet</span>'}
              </div>
            </div>

            ${revealedAll ? `
              <div style="text-align:left;margin-top:14px">
                <strong>All Possible Words (${solvedWords.length}):</strong>
                <div style="margin-top:6px">
                  ${solvedWords.map((w) => `<span class="badge ${foundByPlayer.has(w.norm) ? 'badge-ok' : ''} armenian-serif" style="margin:2px">${esc(w.word)}</span>`).join('')}
                </div>
              </div>
            ` : ''}
          </div>
        </div>
      `;

      $('#bgToLabBtn', ws).addEventListener('click', () => { mode = 'lab'; draw(); });
      $('#bgNewPlayBtn', ws).addEventListener('click', generateBoard);
      $('#bgPlayClearBtn', ws).addEventListener('click', () => { playPath = []; playFeedback = ''; syncPlayGridUI(); });
      $('#bgPlaySubmitBtn', ws).addEventListener('click', submitPlayWord);
      $('#bgPlayRevealBtn', ws).addEventListener('click', () => { revealedAll = !revealedAll; draw(); });

      // Pointer drag + tap support (desktop & mobile)
      const playGridEl = $('#bgPlayGrid', ws);
      let isDragging = false;
      let draggedCellsCount = 0;

      playGridEl.addEventListener('pointerdown', (e) => {
        const cell = e.target.closest('.boggle-play-cell');
        if (!cell) return;
        e.preventDefault();
        isDragging = true;
        draggedCellsCount = 1;
        const idx = Number(cell.dataset.pcell);
        const last = playPath[playPath.length - 1];
        if (last === idx) {
          playPath.pop();
        } else if (!playPath.includes(idx) && (last === undefined || NEIGHBORS[last].includes(idx))) {
          playPath.push(idx);
        }
        syncPlayGridUI();
      });

      playGridEl.addEventListener('pointermove', (e) => {
        if (!isDragging) return;
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const cell = el?.closest('.boggle-play-cell');
        if (!cell) return;
        const idx = Number(cell.dataset.pcell);
        const last = playPath[playPath.length - 1];
        if (idx === last) return;

        // Backtrack to previous cell
        if (playPath.length >= 2 && idx === playPath[playPath.length - 2]) {
          playPath.pop();
          syncPlayGridUI();
          return;
        }
        if (!playPath.includes(idx) && (last === undefined || NEIGHBORS[last].includes(idx))) {
          playPath.push(idx);
          draggedCellsCount++;
          syncPlayGridUI();
        }
      });

      const finishDrag = () => {
        if (!isDragging) return;
        isDragging = false;
        if (draggedCellsCount >= 2 && playPath.length >= minLen) {
          submitPlayWord();
        }
      };
      window.addEventListener('pointerup', finishDrag, { once: false });
      playGridEl.addEventListener('pointercancel', () => { isDragging = false; });
      return;
    }

    // LEVEL LAB MODE
    ws.innerHTML = `
      <div class="page-header">
        <div>
          <h1>4×4 Boggle Level Lab</h1>
          <p>Generate boards weighted for easy 3–4 letter words, edit cells, test-play, and export JSON</p>
        </div>
        <div class="toolbar-group">
          <button type="button" class="btn btn-primary btn-sm" id="bgPlayDemoBtn">Play This Board</button>
          <button type="button" class="btn btn-secondary btn-sm" id="bgCopyJsonBtn">Copy Level JSON</button>
          <button type="button" class="btn btn-secondary btn-sm" id="bgDownloadJsonBtn">Download JSON</button>
        </div>
      </div>

      <div class="panel">
        <div class="form-grid">
          <div class="field">
            <label>Min Word Length</label>
            <input type="number" id="bgMinLen" min="3" max="10" value="${minLen}" />
          </div>
          <div class="field">
            <label>Target Min Words</label>
            <input type="number" id="bgMinWords" min="1" max="100" value="${minBoardWords}" />
          </div>
          <div class="field">
            <label>Grammar (POS)</label>
            <select id="bgPos">${posOptionsHtml(posFilter)}</select>
          </div>
          <div class="field" style="grid-column:span 2">
            <label>Seed Words (optional, space/comma separated)</label>
            <input type="text" id="bgSeeds" class="armenian-serif" value="${esc(seedWordsText)}" placeholder="e.g. բառ արեւ տուն" />
          </div>
        </div>
        <div class="toolbar" style="margin-bottom:0">
          <span class="muted">Click any solved word below to highlight its path on the 4×4 grid.</span>
          <div class="toolbar-group">
            <button type="button" class="btn btn-secondary btn-sm" id="bgSolveBtn">Solve Current Board</button>
            <button type="button" class="btn btn-primary" id="bgGenBtn">Generate Balanced Board</button>
          </div>
        </div>

        <details class="adv-details" id="bgAdvDetails" ${advOpen ? 'open' : ''}>
          <summary class="adv-summary">Advanced Level Settings (${advEnabled ? 'Enabled' : 'Disabled'})</summary>
          <div class="checkbox-row" style="margin-top:10px">
            <label><input type="checkbox" id="bgAdvEnabled" ${advEnabled ? 'checked' : ''} /> Enable Advanced Level Settings</label>
          </div>
          <div class="form-grid" style="margin-top:10px;${advEnabled ? '' : 'opacity:0.45;pointer-events:none'}">
            <div class="field">
              <label>Word Length Focus</label>
              <select id="bgFocusMode">
                <option value="short" ${focusMode === 'short' ? 'selected' : ''}>Short Words (3–4 letters)</option>
                <option value="balanced" ${focusMode === 'balanced' ? 'selected' : ''}>Balanced (Mix)</option>
                <option value="medium" ${focusMode === 'medium' ? 'selected' : ''}>Medium Words (5–6 letters)</option>
                <option value="long" ${focusMode === 'long' ? 'selected' : ''}>Long Words (7+ letters)</option>
              </select>
            </div>
            <div class="field">
              <label>Max Same Letter per Board</label>
              <select id="bgMaxSame">
                <option value="auto" ${maxSameLetter === 'auto' ? 'selected' : ''}>Balanced (Algorithm decides)</option>
                <option value="1" ${String(maxSameLetter) === '1' ? 'selected' : ''}>1</option>
                <option value="2" ${String(maxSameLetter) === '2' ? 'selected' : ''}>2</option>
                <option value="3" ${String(maxSameLetter) === '3' ? 'selected' : ''}>3</option>
                <option value="4" ${String(maxSameLetter) === '4' ? 'selected' : ''}>4</option>
                <option value="5" ${String(maxSameLetter) === '5' ? 'selected' : ''}>5</option>
              </select>
            </div>
            <div class="field">
              <label>Min Armenian Vowels</label>
              <select id="bgMinVowels">
                <option value="auto" ${minVowels === 'auto' ? 'selected' : ''}>Balanced (Algorithm decides)</option>
                <option value="2" ${String(minVowels) === '2' ? 'selected' : ''}>2</option>
                <option value="3" ${String(minVowels) === '3' ? 'selected' : ''}>3</option>
                <option value="4" ${String(minVowels) === '4' ? 'selected' : ''}>4</option>
                <option value="5" ${String(minVowels) === '5' ? 'selected' : ''}>5</option>
                <option value="6" ${String(minVowels) === '6' ? 'selected' : ''}>6</option>
              </select>
            </div>
            <div class="field" style="justify-content:flex-end">
              <div class="checkbox-row" style="padding-bottom:6px">
                <label><input type="checkbox" id="bgNoUnused" ${noUnusedLetters ? 'checked' : ''} /> No unused (dead) letters</label>
              </div>
            </div>
          </div>
        </details>
      </div>

      <div class="two-col">
        <div class="panel">
          <div class="toolbar">
            <h3 class="panel-title" style="margin:0">4×4 Board (Editable)</h3>
            <span class="badge">${getUsedCellsSet(solvedWords).size}/16 used · ${easyCount} easy · ${solvedWords.length} total</span>
          </div>
          <div class="boggle-grid" id="bgGrid">
            ${(() => {
              const usedSet = getUsedCellsSet(solvedWords);
              return grid.map((ch, idx) => {
                const stepIdx = activePath.indexOf(idx);
                const isHighlighted = stepIdx !== -1;
                const isDead = !usedSet.has(idx);
                return `
                  <div class="boggle-cell ${isHighlighted ? 'highlighted' : ''} ${isDead ? 'dead-cell' : ''}" data-cell="${idx}" title="${isDead ? 'Unused cell (0 words)' : 'Used in valid words'}">
                    ${isHighlighted ? `<span class="boggle-step">${stepIdx + 1}</span>` : ''}
                    <input type="text" maxlength="1" class="boggle-input armenian-serif" data-cell="${idx}" value="${esc(ch)}" aria-label="Cell ${idx + 1}" />
                  </div>
                `;
              }).join('');
            })()}
          </div>
          <div id="bgStatus" class="status-msg" style="text-align:center"></div>
        </div>

        <div class="panel">
          <div class="toolbar">
            <h3 class="panel-title" style="margin:0">Valid Words (${solvedWords.length})</h3>
            <span class="muted">8-directional · ${minLen}+ letters</span>
          </div>
          <div class="table-wrap" id="bgSolvedTableWrap" style="max-height:360px;overflow-y:auto"></div>
        </div>
      </div>
    `;

    enhanceControls(ws);
    renderLabTableOnly();

    $('#bgMinLen', ws).addEventListener('change', (e) => { minLen = Math.max(3, Number(e.target.value) || 3); });
    $('#bgMinWords', ws).addEventListener('change', (e) => { minBoardWords = Math.max(1, Number(e.target.value) || 15); });
    $('#bgPos', ws).addEventListener('change', (e) => { posFilter = e.target.value; });
    $('#bgSeeds', ws).addEventListener('input', (e) => { seedWordsText = e.target.value; });
    $('#bgAdvDetails', ws).addEventListener('toggle', (e) => { advOpen = e.target.open; });
    $('#bgAdvEnabled', ws).addEventListener('change', (e) => { advEnabled = e.target.checked; advOpen = true; draw(); });
    $('#bgFocusMode', ws).addEventListener('change', (e) => { focusMode = e.target.value; });
    $('#bgMaxSame', ws).addEventListener('change', (e) => { maxSameLetter = e.target.value; });
    $('#bgMinVowels', ws).addEventListener('change', (e) => { minVowels = e.target.value; });
    $('#bgNoUnused', ws).addEventListener('change', (e) => { noUnusedLetters = e.target.checked; });

    $('#bgGenBtn', ws).addEventListener('click', generateBoard);
    $('#bgSolveBtn', ws).addEventListener('click', solveCurrentBoard);
    $('#bgPlayDemoBtn', ws).addEventListener('click', () => { resetPlayState(); mode = 'play'; draw(); });

    $$('.boggle-input', ws).forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.cell);
        const val = normalizeSearch(e.target.value);
        grid[idx] = val ? Array.from(val)[0] : '';
        e.target.value = grid[idx];
      });
    });

    $('#bgCopyJsonBtn', ws).addEventListener('click', async () => {
      await navigator.clipboard.writeText(JSON.stringify(buildLevelJson(), null, 2));
      $('#bgStatus', ws).textContent = 'Level JSON copied to clipboard.';
    });

    $('#bgDownloadJsonBtn', ws).addEventListener('click', () => {
      downloadTextFile(`arev-boggle-4x4-level-${Date.now()}.json`, JSON.stringify(buildLevelJson(), null, 2), 'application/json;charset=utf-8');
      $('#bgStatus', ws).textContent = 'Downloaded 4×4 Boggle level JSON.';
    });
  }

  generateBoard();
}
