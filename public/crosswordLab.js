import { armenianCompare, isSingleArmenianWord, normalizeSearch } from './armenian.js';
import { downloadTextFile } from './exporter.js';
import { ensureLemmas } from './staticEngine.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const PHONETIC_ROWS = [
  ['է', 'թ', 'փ', 'ձ', 'ջ', 'ր', 'չ', 'ճ', 'ժ', 'ծ'],
  ['ք', 'ո', 'ե', 'ռ', 'տ', 'ը', 'ւ', 'ի', 'օ', 'պ'],
  ['ա', 'ս', 'դ', 'ֆ', 'գ', 'հ', 'յ', 'կ', 'լ'],
  ['զ', 'խ', 'ց', 'վ', 'բ', 'ն', 'մ', 'շ', 'ղ']
];

function generateCrosswordLayout(pool, { size = 9, targetWords = 12, seeds = [] } = {}) {
  const grid = Array.from({ length: size }, () => Array(size).fill(''));
  const placed = []; // { word, norm, chars, row, col, dir: 'across'|'down', definition, partOfSpeech }
  const usedNorms = new Set();

  const inBounds = (r, c) => r >= 0 && r < size && c >= 0 && c < size;

  function canPlace(chars, row, col, dir) {
    const dr = dir === 'down' ? 1 : 0;
    const dc = dir === 'across' ? 1 : 0;
    const endR = row + dr * (chars.length - 1);
    const endC = col + dc * (chars.length - 1);
    if (!inBounds(row, col) || !inBounds(endR, endC)) return { ok: false, intersections: 0 };

    // Cell immediately before start and after end must be empty
    if (inBounds(row - dr, col - dc) && grid[row - dr][col - dc] !== '') return { ok: false, intersections: 0 };
    if (inBounds(endR + dr, endC + dc) && grid[endR + dr][endC + dc] !== '') return { ok: false, intersections: 0 };

    let intersections = 0;
    for (let i = 0; i < chars.length; i++) {
      const r = row + dr * i;
      const c = col + dc * i;
      const existing = grid[r][c];
      if (existing !== '') {
        if (existing !== chars[i]) return { ok: false, intersections: 0 };
        intersections++;
      } else {
        // Perpendicular neighbors must be empty to prevent accidental side-by-side words
        const pr1 = r + (dir === 'across' ? -1 : 0);
        const pc1 = c + (dir === 'down' ? -1 : 0);
        const pr2 = r + (dir === 'across' ? 1 : 0);
        const pc2 = c + (dir === 'down' ? 1 : 0);
        if (inBounds(pr1, pc1) && grid[pr1][pc1] !== '') return { ok: false, intersections: 0 };
        if (inBounds(pr2, pc2) && grid[pr2][pc2] !== '') return { ok: false, intersections: 0 };
      }
    }
    return { ok: true, intersections };
  }

  function doPlace(item, row, col, dir) {
    const dr = dir === 'down' ? 1 : 0;
    const dc = dir === 'across' ? 1 : 0;
    for (let i = 0; i < item.chars.length; i++) {
      grid[row + dr * i][col + dc * i] = item.chars[i];
    }
    placed.push({ ...item, row, col, dir });
    usedNorms.add(item.norm);
  }

  // Place first word horizontally near center
  const firstPool = seeds.length > 0 ? seeds : pool.filter((p) => p.chars.length >= 4 && p.chars.length <= Math.min(8, size));
  if (firstPool.length === 0) return { grid, placed: [], numbers: new Map() };
  const first = firstPool[Math.floor(Math.random() * firstPool.length)];
  const startRow = Math.floor(size / 2);
  const startCol = Math.max(0, Math.floor((size - first.chars.length) / 2));
  doPlace(first, startRow, startCol, 'across');

  const candidates = [...seeds.filter((s) => s.norm !== first.norm), ...pool];

  for (let pass = 0; pass < 3 && placed.length < targetWords; pass++) {
    for (let idx = 0; idx < candidates.length && placed.length < targetWords; idx++) {
      const item = candidates[idx];
      if (usedNorms.has(item.norm)) continue;

      let bestPlacement = null;
      for (const p of placed) {
        const tryDir = p.dir === 'across' ? 'down' : 'across';
        for (let pi = 0; pi < p.chars.length; pi++) {
          for (let ci = 0; ci < item.chars.length; ci++) {
            if (p.chars[pi] !== item.chars[ci]) continue;
            const r = p.dir === 'across' ? p.row - ci : p.row + pi;
            const c = p.dir === 'across' ? p.col + pi : p.col - ci;
            const chk = canPlace(item.chars, r, c, tryDir);
            if (chk.ok && chk.intersections > 0) {
              if (!bestPlacement || chk.intersections > bestPlacement.intersections) {
                bestPlacement = { row: r, col: c, dir: tryDir, intersections: chk.intersections };
              }
            }
          }
        }
      }

      if (bestPlacement) {
        doPlace(item, bestPlacement.row, bestPlacement.col, bestPlacement.dir);
      }
    }
  }

  // Number cells in reading order
  const numbers = new Map(); // "r,c" -> number
  let num = 1;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const startsHere = placed.some((p) => p.row === r && p.col === c);
      if (startsHere) {
        numbers.set(`${r},${c}`, num);
        for (const p of placed) {
          if (p.row === r && p.col === c) p.number = num;
        }
        num++;
      }
    }
  }

  return { grid, placed, numbers };
}

export async function renderCrosswordLab(ws, { state, posOptionsHtml, enhanceControls, setCurrentResults }) {
  ws.innerHTML = `<div class="page-header"><div><h1>Crossword Level Lab</h1><p>Loading lexicon for crossword generation…</p></div></div>`;

  const ds = await ensureLemmas(state.dataset);

  let mode = 'lab'; // 'lab' | 'play'
  let size = 9;
  let targetWords = 12;
  let minLen = 3;
  let maxLen = 8;
  let posFilter = '';
  let seedWordsText = '';

  let layout = { grid: [], placed: [], numbers: new Map() };
  let activeClue = null;

  // Test Play state
  let userGrid = [];
  let selectedCell = null; // { r, c }
  let playDir = 'across';
  let checkResults = null; // Map<"r,c", 'ok'|'err'>

  function buildPool() {
    const raw = ds.lemmas.filter((l) => {
      if (!l.isSingleWord) return false;
      if (l.length < minLen || l.length > Math.min(maxLen, size)) return false;
      if (posFilter && l.partOfSpeech !== posFilter) return false;
      return true;
    });
    // Prefer words with definitions for clues, shuffled
    const withDef = raw.filter((l) => l.definition).sort(() => Math.random() - 0.5);
    const noDef = raw.filter((l) => !l.definition).sort(() => Math.random() - 0.5);
    return [...withDef.slice(0, 600), ...noDef.slice(0, 150)].map((l) => ({
      word: l.word,
      norm: l.norm,
      chars: Array.from(l.norm),
      length: l.length,
      partOfSpeech: l.partOfSpeech,
      definition: l.definition || '(No definition in dataset)'
    }));
  }

  function generate() {
    const pool = buildPool();
    const seedNorms = seedWordsText
      .split(/[\s,]+/)
      .map((s) => normalizeSearch(s))
      .filter((s) => s.length >= 3 && s.length <= size && isSingleArmenianWord(s));
    const seeds = seedNorms.map((sn) => {
      const hit = ds.lemmas.find((l) => l.norm === sn);
      return {
        word: hit ? hit.word : sn,
        norm: sn,
        chars: Array.from(sn),
        length: Array.from(sn).length,
        partOfSpeech: hit?.partOfSpeech || null,
        definition: hit?.definition || '(Custom seed word)'
      };
    });

    let best = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const shuffledPool = [...pool].sort(() => Math.random() - 0.5);
      const res = generateCrosswordLayout(shuffledPool, { size, targetWords, seeds });
      if (!best || res.placed.length > best.placed.length) best = res;
      if (res.placed.length >= targetWords) break;
    }

    layout = best || { grid: Array.from({ length: size }, () => Array(size).fill('')), placed: [], numbers: new Map() };
    activeClue = layout.placed[0] || null;
    resetPlay();
    setCurrentResults(layout.placed);
    draw();
  }

  function resetPlay() {
    userGrid = Array.from({ length: size }, () => Array(size).fill(''));
    checkResults = null;
    selectedCell = activeClue ? { r: activeClue.row, c: activeClue.col } : null;
    playDir = activeClue ? activeClue.dir : 'across';
  }

  function buildExportJson() {
    const across = layout.placed.filter((p) => p.dir === 'across').sort((a, b) => a.number - b.number);
    const down = layout.placed.filter((p) => p.dir === 'down').sort((a, b) => a.number - b.number);
    return {
      type: 'crossword',
      size,
      totalWords: layout.placed.length,
      grid: layout.grid,
      across: across.map((p) => ({ number: p.number, word: p.word, row: p.row, col: p.col, length: p.length, clue: p.definition, partOfSpeech: p.partOfSpeech })),
      down: down.map((p) => ({ number: p.number, word: p.word, row: p.row, col: p.col, length: p.length, clue: p.definition, partOfSpeech: p.partOfSpeech }))
    };
  }

  function isCellInActiveClue(r, c) {
    if (!activeClue) return false;
    const dr = activeClue.dir === 'down' ? 1 : 0;
    const dc = activeClue.dir === 'across' ? 1 : 0;
    for (let i = 0; i < activeClue.chars.length; i++) {
      if (activeClue.row + dr * i === r && activeClue.col + dc * i === c) return true;
    }
    return false;
  }

  function handlePlayKey(ch) {
    if (mode !== 'play' || !selectedCell) return;
    const { r, c } = selectedCell;
    if (layout.grid[r]?.[c] === '') return;

    const dr = playDir === 'down' ? 1 : 0;
    const dc = playDir === 'across' ? 1 : 0;

    if (ch === 'BACK') {
      if (userGrid[r][c] !== '') {
        userGrid[r][c] = '';
      } else if (r - dr >= 0 && c - dc >= 0 && layout.grid[r - dr][c - dc] !== '') {
        selectedCell = { r: r - dr, c: c - dc };
        userGrid[selectedCell.r][selectedCell.c] = '';
      }
      checkResults = null;
      draw();
      return;
    }

    userGrid[r][c] = ch;
    checkResults = null;
    if (r + dr < size && c + dc < size && layout.grid[r + dr][c + dc] !== '') {
      selectedCell = { r: r + dr, c: c + dc };
    }
    draw();
  }

  function draw() {
    const across = layout.placed.filter((p) => p.dir === 'across').sort((a, b) => a.number - b.number);
    const down = layout.placed.filter((p) => p.dir === 'down').sort((a, b) => a.number - b.number);

    const gridHtml = `
      <div class="cw-grid" style="--cw-size:${size}">
        ${layout.grid.map((rowArr, r) => rowArr.map((val, c) => {
          if (!val) return `<div class="cw-cell block"></div>`;
          const num = layout.numbers.get(`${r},${c}`);
          const inActive = isCellInActiveClue(r, c);
          const isSel = mode === 'play' && selectedCell && selectedCell.r === r && selectedCell.c === c;
          const chkCls = checkResults ? (checkResults.get(`${r},${c}`) || '') : '';
          const displayChar = mode === 'lab' ? val : (userGrid[r]?.[c] || '');
          return `
            <button type="button" class="cw-cell open ${inActive ? 'active-clue' : ''} ${isSel ? 'selected-cell' : ''} ${chkCls}" data-r="${r}" data-c="${c}">
              ${num ? `<span class="cw-num">${num}</span>` : ''}
              <span class="cw-letter armenian-serif">${esc(displayChar)}</span>
            </button>
          `;
        }).join('')).join('')}
      </div>
    `;

    const cluesHtml = `
      <div class="two-col" style="gap:12px">
        <div>
          <h4 class="panel-title">Across (${across.length})</h4>
          <div class="cw-clue-list">
            ${across.map((p) => `
              <button type="button" class="cw-clue-btn ${activeClue === p ? 'active' : ''}" data-dir="across" data-num="${p.number}">
                <strong>${p.number}.</strong> ${esc(p.definition)} <span class="muted">(${p.length})</span>
              </button>
            `).join('') || '<span class="muted">None</span>'}
          </div>
        </div>
        <div>
          <h4 class="panel-title">Down (${down.length})</h4>
          <div class="cw-clue-list">
            ${down.map((p) => `
              <button type="button" class="cw-clue-btn ${activeClue === p ? 'active' : ''}" data-dir="down" data-num="${p.number}">
                <strong>${p.number}.</strong> ${esc(p.definition)} <span class="muted">(${p.length})</span>
              </button>
            `).join('') || '<span class="muted">None</span>'}
          </div>
        </div>
      </div>
    `;

    const keyboardHtml = mode === 'play' ? `
      <div class="hy-keyboard" style="margin-top:12px">
        ${PHONETIC_ROWS.map((row, ri) => `
          <div class="hy-key-row">
            ${row.map((ch) => `<button type="button" class="hy-key" data-k="${ch}">${ch}</button>`).join('')}
            ${ri === PHONETIC_ROWS.length - 1 ? `<button type="button" class="hy-key wide" data-k="BACK">⌫</button>` : ''}
          </div>
        `).join('')}
      </div>
    ` : '';

    ws.innerHTML = `
      <div class="page-header">
        <div>
          <h1>Crossword Level Lab</h1>
          <p>Generate, inspect, test-play, and export intersecting Western Armenian crossword levels</p>
        </div>
        <div class="toolbar-group">
          <button type="button" class="btn btn-primary btn-sm" id="cwModeBtn">${mode === 'lab' ? 'Test Play Level' : 'Back to Level Lab'}</button>
          <button type="button" class="btn btn-secondary btn-sm" id="cwCopyBtn">Copy JSON</button>
          <button type="button" class="btn btn-secondary btn-sm" id="cwDownloadBtn">Download JSON</button>
        </div>
      </div>

      ${mode === 'lab' ? `
        <div class="panel">
          <div class="form-grid">
            <div class="field">
              <label>Grid Size</label>
              <select id="cwSize">
                <option value="7" ${size === 7 ? 'selected' : ''}>7 × 7</option>
                <option value="9" ${size === 9 ? 'selected' : ''}>9 × 9</option>
                <option value="11" ${size === 11 ? 'selected' : ''}>11 × 11</option>
                <option value="13" ${size === 13 ? 'selected' : ''}>13 × 13</option>
              </select>
            </div>
            <div class="field">
              <label>Target Words</label>
              <input type="number" id="cwTarget" min="4" max="30" value="${targetWords}" />
            </div>
            <div class="field">
              <label>Min / Max Length</label>
              <div class="toolbar-group">
                <input type="number" id="cwMinLen" min="3" max="10" value="${minLen}" style="width:80px" />
                <input type="number" id="cwMaxLen" min="4" max="13" value="${maxLen}" style="width:80px" />
              </div>
            </div>
            <div class="field">
              <label>Grammar (POS)</label>
              <select id="cwPos">${posOptionsHtml(posFilter)}</select>
            </div>
            <div class="field" style="grid-column:span 2">
              <label>Seed Words (optional)</label>
              <input type="text" id="cwSeeds" class="armenian-serif" value="${esc(seedWordsText)}" placeholder="e.g. արեւ տուն գիրք" />
            </div>
          </div>
          <div class="toolbar" style="margin-bottom:0">
            <span class="muted">Placed <strong>${layout.placed.length}</strong> intersecting words (${across.length} Across, ${down.length} Down)</span>
            <button type="button" class="btn btn-primary" id="cwGenBtn">Generate Crossword</button>
          </div>
        </div>
      ` : `
        <div class="panel">
          <div class="toolbar" style="margin-bottom:0">
            <div>
              <strong>Active Clue:</strong>
              ${activeClue ? `<span class="badge badge-accent">${activeClue.number} ${activeClue.dir.toUpperCase()}</span> ${esc(activeClue.definition)}` : 'Tap a cell or clue'}
            </div>
            <div class="toolbar-group">
              <button type="button" class="btn btn-secondary btn-sm" id="cwCheckBtn">Check Answers</button>
              <button type="button" class="btn btn-ghost btn-sm" id="cwRevealBtn">Reveal All</button>
              <button type="button" class="btn btn-ghost btn-sm" id="cwClearPlayBtn">Clear</button>
            </div>
          </div>
        </div>
      `}

      <div class="two-col">
        <div class="panel" style="text-align:center">
          ${gridHtml}
          <div id="cwStatus" class="status-msg"></div>
          ${keyboardHtml}
        </div>
        <div class="panel">
          ${cluesHtml}
        </div>
      </div>
    `;

    enhanceControls(ws);

    $('#cwModeBtn', ws).addEventListener('click', () => {
      mode = mode === 'lab' ? 'play' : 'lab';
      if (mode === 'play') resetPlay();
      draw();
    });

    $('#cwCopyBtn', ws).addEventListener('click', async () => {
      await navigator.clipboard.writeText(JSON.stringify(buildExportJson(), null, 2));
      $('#cwStatus', ws).textContent = 'Crossword JSON copied to clipboard.';
    });

    $('#cwDownloadBtn', ws).addEventListener('click', () => {
      downloadTextFile(`arev-crossword-${size}x${size}-${Date.now()}.json`, JSON.stringify(buildExportJson(), null, 2), 'application/json;charset=utf-8');
      $('#cwStatus', ws).textContent = 'Downloaded Crossword JSON.';
    });

    if (mode === 'lab') {
      $('#cwSize', ws).addEventListener('change', (e) => { size = Number(e.target.value); });
      $('#cwTarget', ws).addEventListener('change', (e) => { targetWords = Math.max(4, Number(e.target.value) || 12); });
      $('#cwMinLen', ws).addEventListener('change', (e) => { minLen = Math.max(3, Number(e.target.value) || 3); });
      $('#cwMaxLen', ws).addEventListener('change', (e) => { maxLen = Math.max(4, Number(e.target.value) || 8); });
      $('#cwPos', ws).addEventListener('change', (e) => { posFilter = e.target.value; });
      $('#cwSeeds', ws).addEventListener('input', (e) => { seedWordsText = e.target.value; });
      $('#cwGenBtn', ws).addEventListener('click', generate);
    } else {
      $('#cwCheckBtn', ws).addEventListener('click', () => {
        checkResults = new Map();
        for (let r = 0; r < size; r++) {
          for (let c = 0; c < size; c++) {
            if (!layout.grid[r][c]) continue;
            checkResults.set(`${r},${c}`, userGrid[r][c] === layout.grid[r][c] ? 'cw-ok' : 'cw-err');
          }
        }
        draw();
      });
      $('#cwRevealBtn', ws).addEventListener('click', () => {
        userGrid = layout.grid.map((row) => [...row]);
        checkResults = null;
        draw();
      });
      $('#cwClearPlayBtn', ws).addEventListener('click', () => { resetPlay(); draw(); });
      $$('.hy-key', ws).forEach((b) => b.addEventListener('click', () => handlePlayKey(b.dataset.k)));
    }

    $$('.cw-clue-btn', ws).forEach((btn) => {
      btn.addEventListener('click', () => {
        const dir = btn.dataset.dir;
        const num = Number(btn.dataset.num);
        const found = layout.placed.find((p) => p.dir === dir && p.number === num);
        if (found) {
          activeClue = found;
          selectedCell = { r: found.row, c: found.col };
          playDir = found.dir;
          draw();
        }
      });
    });

    $$('.cw-cell.open', ws).forEach((cell) => {
      cell.addEventListener('click', () => {
        const r = Number(cell.dataset.r);
        const c = Number(cell.dataset.c);
        const matching = layout.placed.filter((p) => {
          const dr = p.dir === 'down' ? 1 : 0;
          const dc = p.dir === 'across' ? 1 : 0;
          for (let i = 0; i < p.chars.length; i++) {
            if (p.row + dr * i === r && p.col + dc * i === c) return true;
          }
          return false;
        });
        if (matching.length > 0) {
          if (selectedCell && selectedCell.r === r && selectedCell.c === c && matching.length > 1) {
            activeClue = matching.find((m) => m !== activeClue) || matching[0];
          } else {
            activeClue = matching.find((m) => m.dir === playDir) || matching[0];
          }
          playDir = activeClue.dir;
        }
        selectedCell = { r, c };
        draw();
      });
    });
  }

  generate();
}
