import { armenianCompare, nayiriSearchUrl, normalizeSearch } from './armenian.js';
import { downloadTextFile } from './exporter.js';
import { ensureLemmas } from './staticEngine.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export async function renderAdvCrosswordLab(ws, { state, posOptionsHtml, enhanceControls, setCurrentResults }) {
  const ds = await ensureLemmas(state.dataset);

  // Pre-index single-word lemmas once for fast slot matching
  const singlePool = ds.lemmas
    .filter((lm) => lm.isSingleWord && lm.length >= 2 && lm.length <= 20)
    .map((lm) => ({
      word: lm.word,
      norm: lm.norm,
      chars: Array.from(lm.norm),
      partOfSpeech: lm.partOfSpeech || null,
      definition: lm.definition || null
    }));

  const poolByLen = new Map();
  for (const item of singlePool) {
    const len = item.chars.length;
    if (!poolByLen.has(len)) poolByLen.set(len, []);
    poolByLen.get(len).push(item);
  }

  let width = 11;
  let height = 9;
  let grid = Array.from({ length: height }, () => Array(width).fill('')); // '' | '#' | letter
  let placedWords = []; // { id, word, norm, chars, row, col, dir, partOfSpeech, definition }
  let selRow = Math.floor(height / 2);
  let selCol = Math.floor(width / 2);
  let selDir = 'across'; // 'across' | 'down'
  let blockTool = false;
  let scanMode = 'cursor'; // 'cursor' | 'intersections'
  let sugSortBy = 'cross'; // 'cross' | 'alpha' | 'length'
  let sugSortDir = 'desc'; // 'asc' | 'desc'
  let previewSug = null; // suggested word currently previewed on grid
  let selectedPlacedId = null;
  let mode = 'design'; // 'design' | 'play'
  let statusMsg = '';

  // Test play state
  let playGrid = null;
  let playFeedback = '';

  const inBounds = (r, c) => r >= 0 && r < height && c >= 0 && c < width;

  function rebuildGridFromPlaced() {
    // Keep '#' blocks, clear letters, then stamp placedWords
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        if (grid[r][c] !== '#') grid[r][c] = '';
      }
    }
    for (const pw of placedWords) {
      const dr = pw.dir === 'down' ? 1 : 0;
      const dc = pw.dir === 'across' ? 1 : 0;
      for (let i = 0; i < pw.chars.length; i++) {
        const r = pw.row + dr * i;
        const c = pw.col + dc * i;
        if (inBounds(r, c) && grid[r][c] !== '#') {
          grid[r][c] = pw.chars[i];
        }
      }
    }
  }

  function resizeGrid(newW, newH) {
    const nextW = Math.max(4, Math.min(20, newW));
    const nextH = Math.max(4, Math.min(20, newH));
    const nextGrid = Array.from({ length: nextH }, (_, r) =>
      Array.from({ length: nextW }, (__, c) => (r < height && c < width && grid[r][c] === '#' ? '#' : ''))
    );
    width = nextW;
    height = nextH;
    grid = nextGrid;
    placedWords = placedWords.filter((pw) => {
      const dr = pw.dir === 'down' ? 1 : 0;
      const dc = pw.dir === 'across' ? 1 : 0;
      const endR = pw.row + dr * (pw.chars.length - 1);
      const endC = pw.col + dc * (pw.chars.length - 1);
      if (endR >= height || endC >= width) return false;
      for (let i = 0; i < pw.chars.length; i++) {
        if (grid[pw.row + dr * i][pw.col + dc * i] === '#') return false;
      }
      return true;
    });
    rebuildGridFromPlaced();
    selRow = Math.min(selRow, height - 1);
    selCol = Math.min(selCol, width - 1);
  }

  function canPlaceWord(chars, row, col, dir, { strictPerpendicular = true } = {}) {
    const dr = dir === 'down' ? 1 : 0;
    const dc = dir === 'across' ? 1 : 0;
    const endR = row + dr * (chars.length - 1);
    const endC = col + dc * (chars.length - 1);
    if (!inBounds(row, col) || !inBounds(endR, endC)) return { ok: false, intersections: 0, reason: 'Out of grid bounds' };

    // Before start and after end must be empty or '#'
    const br = row - dr;
    const bc = col - dc;
    if (inBounds(br, bc) && grid[br][bc] !== '' && grid[br][bc] !== '#') {
      return { ok: false, intersections: 0, reason: 'Cell before start is occupied' };
    }
    const ar = endR + dr;
    const ac = endC + dc;
    if (inBounds(ar, ac) && grid[ar][ac] !== '' && grid[ar][ac] !== '#') {
      return { ok: false, intersections: 0, reason: 'Cell after end is occupied' };
    }

    let intersections = 0;
    for (let i = 0; i < chars.length; i++) {
      const r = row + dr * i;
      const c = col + dc * i;
      const cell = grid[r][c];
      if (cell === '#') return { ok: false, intersections: 0, reason: 'Blocked cell (#) in path' };
      if (cell !== '') {
        if (cell !== chars[i]) return { ok: false, intersections: 0, reason: `Letter mismatch at (${r + 1}, ${c + 1})` };
        intersections++;
      } else if (strictPerpendicular) {
        const pr1 = r + (dir === 'across' ? -1 : 0);
        const pc1 = c + (dir === 'down' ? -1 : 0);
        const pr2 = r + (dir === 'across' ? 1 : 0);
        const pc2 = c + (dir === 'down' ? 1 : 0);
        if (inBounds(pr1, pc1) && grid[pr1][pc1] !== '' && grid[pr1][pc1] !== '#') {
          return { ok: false, intersections: 0, reason: 'Touches parallel word' };
        }
        if (inBounds(pr2, pc2) && grid[pr2][pc2] !== '' && grid[pr2][pc2] !== '#') {
          return { ok: false, intersections: 0, reason: 'Touches parallel word' };
        }
      }
    }
    return { ok: true, intersections };
  }

  function placeWordAt(item, row, col, dir, { strictPerpendicular = true } = {}) {
    const check = canPlaceWord(item.chars, row, col, dir, { strictPerpendicular });
    if (!check.ok) {
      statusMsg = `<span class="badge badge-err">${esc(check.reason)}</span>`;
      return false;
    }
    if (placedWords.some((pw) => pw.norm === item.norm && pw.row === row && pw.col === col && pw.dir === dir)) {
      statusMsg = `<span class="badge badge-warn">Already placed there.</span>`;
      return false;
    }
    placedWords.push({
      id: `cw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      word: item.word,
      norm: item.norm,
      chars: [...item.chars],
      row,
      col,
      dir,
      partOfSpeech: item.partOfSpeech || null,
      definition: item.definition || null
    });
    rebuildGridFromPlaced();
    statusMsg = `<span class="badge badge-ok">Placed <strong class="armenian-serif">${esc(item.word)}</strong> at (${row + 1}, ${col + 1}) ${dir}</span>`;
    syncResultsForExport();
    return true;
  }

  function syncResultsForExport() {
    setCurrentResults(placedWords.map((pw) => ({
      word: pw.word,
      length: pw.chars.length,
      partOfSpeech: pw.partOfSpeech,
      definition: pw.definition,
      root: null
    })));
  }

  function computeNumbers() {
    const numbers = new Map();
    let num = 1;
    const sorted = [...placedWords].sort((a, b) => (a.row - b.row) || (a.col - b.col));
    for (const pw of sorted) {
      const key = `${pw.row},${pw.col}`;
      if (!numbers.has(key)) numbers.set(key, num++);
    }
    return numbers;
  }

  function findPossibleAtCursor({ pos = '', minLen = 2, maxLen = 20, queryFilter = '', reqDef = false, strict = true } = {}) {
    const maxFit = selDir === 'across' ? width - selCol : height - selRow;
    const upperLen = Math.min(maxLen, maxFit);
    const dr = selDir === 'down' ? 1 : 0;
    const dc = selDir === 'across' ? 1 : 0;
    const usedNorms = new Set(placedWords.map((p) => p.norm));
    const qNorm = normalizeSearch(queryFilter);

    // Check before start cell
    if (inBounds(selRow - dr, selCol - dc) && grid[selRow - dr][selCol - dc] !== '' && grid[selRow - dr][selCol - dc] !== '#') {
      return [];
    }

    const out = [];
    for (let len = Math.max(2, minLen); len <= upperLen; len++) {
      // Quick precheck for fixed letters & blocked cells at this length
      const endR = selRow + dr * (len - 1);
      const endC = selCol + dc * (len - 1);
      if (inBounds(endR + dr, endC + dc) && grid[endR + dr][endC + dc] !== '' && grid[endR + dr][endC + dc] !== '#') continue;

      let blocked = false;
      const fixed = [];
      let hasAnyFixed = false;
      for (let i = 0; i < len; i++) {
        const cell = grid[selRow + dr * i][selCol + dc * i];
        if (cell === '#') { blocked = true; break; }
        fixed.push(cell);
        if (cell !== '') hasAnyFixed = true;
      }
      if (blocked) continue;

      const list = poolByLen.get(len) || [];
      for (const item of list) {
        if (usedNorms.has(item.norm)) continue;
        if (pos && item.partOfSpeech !== pos) continue;
        if (reqDef && !item.definition) continue;
        if (qNorm && !item.norm.includes(qNorm)) continue;

        if (hasAnyFixed) {
          let match = true;
          for (let i = 0; i < len; i++) {
            if (fixed[i] !== '' && fixed[i] !== item.chars[i]) { match = false; break; }
          }
          if (!match) continue;
        }

        const check = canPlaceWord(item.chars, selRow, selCol, selDir, { strictPerpendicular: strict });
        if (check.ok) {
          out.push({ ...item, row: selRow, col: selCol, dir: selDir, intersections: check.intersections });
          if (out.length >= 250) break;
        }
      }
      if (out.length >= 250) break;
    }

    return out.sort((a, b) => (b.intersections - a.intersections) || (b.chars.length - a.chars.length) || armenianCompare(a.word, b.word));
  }

  function findPossibleIntersections({ pos = '', minLen = 2, maxLen = 20, queryFilter = '', reqDef = false, strict = true } = {}) {
    if (placedWords.length === 0) return [];
    const usedNorms = new Set(placedWords.map((p) => p.norm));
    const qNorm = normalizeSearch(queryFilter);
    const results = [];
    const seenPlacements = new Set();

    // Index placed letters on the grid
    const anchorCells = [];
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        if (grid[r][c] && grid[r][c] !== '#') anchorCells.push({ r, c, ch: grid[r][c] });
      }
    }

    for (const anchor of anchorCells) {
      for (const tryDir of ['across', 'down']) {
        const dr = tryDir === 'down' ? 1 : 0;
        const dc = tryDir === 'across' ? 1 : 0;
        for (let len = Math.max(2, minLen); len <= Math.min(maxLen, tryDir === 'across' ? width : height); len++) {
          const list = poolByLen.get(len) || [];
          for (const item of list) {
            if (usedNorms.has(item.norm)) continue;
            if (pos && item.partOfSpeech !== pos) continue;
            if (reqDef && !item.definition) continue;
            if (qNorm && !item.norm.includes(qNorm)) continue;

            for (let ci = 0; ci < len; ci++) {
              if (item.chars[ci] !== anchor.ch) continue;
              const startR = anchor.r - dr * ci;
              const startC = anchor.c - dc * ci;
              const key = `${item.norm}@${startR},${startC},${tryDir}`;
              if (seenPlacements.has(key)) continue;

              const check = canPlaceWord(item.chars, startR, startC, tryDir, { strictPerpendicular: strict });
              if (check.ok && check.intersections > 0) {
                seenPlacements.add(key);
                results.push({ ...item, row: startR, col: startC, dir: tryDir, intersections: check.intersections });
                if (results.length >= 250) {
                  return results.sort((a, b) => (b.intersections - a.intersections) || (b.chars.length - a.chars.length) || armenianCompare(a.word, b.word));
                }
              }
            }
          }
        }
      }
    }

    return results.sort((a, b) => (b.intersections - a.intersections) || (b.chars.length - a.chars.length) || armenianCompare(a.word, b.word));
  }

  function autoFillBoard(pos, minLen, maxLen, reqDef) {
    const candidates = singlePool
      .filter((item) => (!pos || item.partOfSpeech === pos) && item.chars.length >= minLen && item.chars.length <= maxLen && (!reqDef || item.definition))
      .sort(() => Math.random() - 0.5);

    let added = 0;
    if (placedWords.length === 0) {
      const first = candidates.find((c) => canPlaceWord(c.chars, selRow, selCol, selDir).ok);
      if (first && placeWordAt(first, selRow, selCol, selDir)) added++;
    }

    for (let pass = 0; pass < 2 && added < 15; pass++) {
      for (const item of candidates) {
        if (placedWords.some((p) => p.norm === item.norm)) continue;
        let placedOne = false;
        for (const pw of [...placedWords]) {
          const tryDir = pw.dir === 'across' ? 'down' : 'across';
          for (let pi = 0; pi < pw.chars.length && !placedOne; pi++) {
            for (let ci = 0; ci < item.chars.length && !placedOne; ci++) {
              if (pw.chars[pi] !== item.chars[ci]) continue;
              const r = pw.dir === 'across' ? pw.row - ci : pw.row + pi;
              const c = pw.dir === 'across' ? pw.col + pi : pw.col - ci;
              if (canPlaceWord(item.chars, r, c, tryDir).ok) {
                placedWords.push({
                  id: `cw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                  ...item,
                  row: r,
                  col: c,
                  dir: tryDir
                });
                rebuildGridFromPlaced();
                added++;
                placedOne = true;
              }
            }
          }
          if (placedOne) break;
        }
        if (added >= 15) break;
      }
    }

    statusMsg = added > 0
      ? `<span class="badge badge-ok">Auto-filled ${added} intersecting word(s).</span>`
      : `<span class="badge badge-warn">No additional crossing words could fit cleanly.</span>`;
    syncResultsForExport();
  }

  function render() {
    const numbers = computeNumbers();
    const minLen = Number($('#acwMinLen', ws)?.value || 3);
    const maxLen = Number($('#acwMaxLen', ws)?.value || 12);
    const pos = $('#acwPos', ws)?.value || '';
    const filterQ = $('#acwSugFilter', ws)?.value || '';
    const reqDef = Boolean($('#acwReqDef', ws)?.checked);
    const strict = $('#acwStrict', ws) ? $('#acwStrict', ws).checked : true;

    const suggestions = mode === 'design'
      ? (scanMode === 'intersections'
        ? findPossibleIntersections({ pos, minLen, maxLen, queryFilter: filterQ, reqDef, strict })
        : findPossibleAtCursor({ pos, minLen, maxLen, queryFilter: filterQ, reqDef, strict }))
      : [];

    if (suggestions.length > 1) {
      const dirMult = sugSortDir === 'asc' ? 1 : -1;
      suggestions.sort((a, b) => {
        if (sugSortBy === 'alpha') return armenianCompare(a.word, b.word) * dirMult;
        if (sugSortBy === 'length') return ((a.chars.length - b.chars.length) * dirMult) || armenianCompare(a.word, b.word);
        return ((a.intersections - b.intersections) * dirMult) || (b.chars.length - a.chars.length) || armenianCompare(a.word, b.word);
      });
    }
    const sugArrow = (col) => (sugSortBy === col ? (sugSortDir === 'asc' ? ' ▲' : ' ▼') : '');

    const acrossList = placedWords.filter((p) => p.dir === 'across').sort((a, b) => (numbers.get(`${a.row},${a.col}`) || 0) - (numbers.get(`${b.row},${b.col}`) || 0));
    const downList = placedWords.filter((p) => p.dir === 'down').sort((a, b) => (numbers.get(`${a.row},${a.col}`) || 0) - (numbers.get(`${b.row},${b.col}`) || 0));

    // Map previewed suggestion cells and selected placed word cells
    const previewCellMap = new Map();
    if (mode === 'design' && previewSug) {
      const pdr = previewSug.dir === 'down' ? 1 : 0;
      const pdc = previewSug.dir === 'across' ? 1 : 0;
      for (let i = 0; i < previewSug.chars.length; i++) {
        previewCellMap.set(`${previewSug.row + pdr * i},${previewSug.col + pdc * i}`, previewSug.chars[i]);
      }
    }
    const selectedWordCells = new Set();
    if (mode === 'design' && selectedPlacedId) {
      const spw = placedWords.find((p) => p.id === selectedPlacedId);
      if (spw) {
        const sdr = spw.dir === 'down' ? 1 : 0;
        const sdc = spw.dir === 'across' ? 1 : 0;
        for (let i = 0; i < spw.chars.length; i++) {
          selectedWordCells.add(`${spw.row + sdr * i},${spw.col + sdc * i}`);
        }
      }
    }

    // Highlight active placement line in design mode
    const activeLineCells = new Set();
    const dr = selDir === 'down' ? 1 : 0;
    const dc = selDir === 'across' ? 1 : 0;
    for (let i = 0; i < Math.max(width, height); i++) {
      const r = selRow + dr * i;
      const c = selCol + dc * i;
      if (!inBounds(r, c) || grid[r][c] === '#') break;
      activeLineCells.add(`${r},${c}`);
    }

    ws.innerHTML = `
      <div class="page-header">
        <div>
          <h1>Advanced Crossword Lab</h1>
          <p>Custom Width × Height grid builder — place your own words and explore all valid crossing words</p>
        </div>
        <div class="toolbar-group">
          <button type="button" class="btn ${mode === 'design' ? 'btn-primary' : 'btn-secondary'} btn-sm" id="acwModeDesign">Design Grid</button>
          <button type="button" class="btn ${mode === 'play' ? 'btn-primary' : 'btn-secondary'} btn-sm" id="acwModePlay" ${placedWords.length === 0 ? 'disabled' : ''}>Test Play</button>
          <button type="button" class="btn btn-secondary btn-sm" id="acwExportBtn" ${placedWords.length === 0 ? 'disabled' : ''}>Export Pack JSON</button>
        </div>
      </div>

      <div class="panel">
        <div class="form-grid">
          <div class="field">
            <label>Grid Width (Cols)</label>
            <input type="number" id="acwWidth" min="4" max="20" value="${width}" />
          </div>
          <div class="field">
            <label>Grid Height (Rows)</label>
            <input type="number" id="acwHeight" min="4" max="20" value="${height}" />
          </div>
          <div class="field">
            <label>Part of Speech</label>
            <select id="acwPos">${posOptionsHtml(pos)}</select>
          </div>
          <div class="field">
            <label>Min Word Length</label>
            <input type="number" id="acwMinLen" min="2" max="15" value="${minLen}" />
          </div>
          <div class="field">
            <label>Max Word Length</label>
            <input type="number" id="acwMaxLen" min="3" max="20" value="${maxLen}" />
          </div>
        </div>
        <div class="toolbar" style="margin-top:8px;margin-bottom:0">
          <div class="toolbar-group">
            <button type="button" class="btn btn-secondary btn-sm" id="acwResizeBtn">Apply Width × Height</button>
            <button type="button" class="btn btn-secondary btn-sm" id="acwAutoFillBtn">Auto-Fill Intersections</button>
            <button type="button" class="btn btn-ghost btn-sm" id="acwBlockToolBtn">${blockTool ? 'Block Tool: ON (#)' : 'Block Tool: OFF'}</button>
            <button type="button" class="btn btn-ghost btn-sm" id="acwClearBtn" style="color:var(--err)">Clear Grid</button>
          </div>
          <div class="toolbar-group checkbox-row">
            <label><input type="checkbox" id="acwReqDef" ${reqDef ? 'checked' : ''} /> Require Definition</label>
            <label><input type="checkbox" id="acwStrict" ${strict ? 'checked' : ''} /> Strict Spacing</label>
          </div>
        </div>
      </div>

      ${mode === 'design' ? `
        <div class="two-col">
          <div class="panel">
            <div class="toolbar" style="margin-bottom:8px">
              <h3 class="panel-title" style="margin:0">Interactive Grid (${width} × ${height})</h3>
              <span class="badge">Cursor: Row ${selRow + 1}, Col ${selCol + 1} · ${selDir === 'across' ? 'Across →' : 'Down ↓'}</span>
            </div>
            <p class="muted" style="font-size:12px;margin-top:0">Click a cell to select start &amp; toggle Across/Down. Type a word below or click any possible word on the right.</p>

            <div class="cw-board-frame" id="acwBoardFrame">
              <div class="cw-grid" style="--cw-size:${width}">
                ${grid.map((rowArr, r) => rowArr.map((ch, c) => {
                  const key = `${r},${c}`;
                  const num = numbers.get(key);
                  const isSel = r === selRow && c === selCol;
                  const isLine = activeLineCells.has(key);
                  const isBlk = ch === '#';
                  const previewCh = previewCellMap.get(key);
                  const isWordSel = selectedWordCells.has(key);
                  const displayCh = isBlk ? '' : (ch || previewCh || '');
                  const cls = [
                    'cw-cell',
                    isBlk ? 'block' : 'open',
                    ch && !isBlk ? 'cw-filled' : '',
                    isWordSel ? 'cw-selected-word' : (previewCh ? 'cw-preview' : (isLine ? 'cw-highlight' : '')),
                    isSel ? 'cw-active' : ''
                  ].filter(Boolean).join(' ');
                  return `
                    <button type="button" class="${cls}" data-r="${r}" data-c="${c}">
                      ${num ? `<span class="cw-num">${num}</span>` : ''}
                      <span>${esc(displayCh)}</span>
                      ${isSel && !isBlk ? `<span class="cw-dir-badge">${selDir === 'across' ? '→' : '↓'}</span>` : ''}
                    </button>
                  `;
                }).join('')).join('')}
              </div>
            </div>

            ${previewSug ? `
              <div class="toolbar" style="margin-top:8px;margin-bottom:0;padding:8px 10px;background:var(--accent-soft);border:1px solid var(--accent);border-radius:4px">
                <span style="font-size:12px">Previewing <strong class="armenian-serif">${esc(previewSug.word)}</strong> at (${previewSug.row + 1}, ${previewSug.col + 1}) ${previewSug.dir === 'across' ? '→' : '↓'}</span>
                <div class="toolbar-group">
                  <button type="button" class="btn btn-primary btn-sm" id="acwConfirmPreviewBtn">Place Now</button>
                  <button type="button" class="btn btn-ghost btn-sm" id="acwClearPreviewBtn">Clear</button>
                </div>
              </div>
            ` : ''}

            <form class="toolbar" id="acwPlaceForm" style="margin-top:12px;margin-bottom:6px">
              <input type="text" id="acwCustomWord" class="armenian-serif" placeholder="Type word to place at (${selRow + 1}, ${selCol + 1}) ${selDir}…" style="flex:1;min-width:170px" />
              <button type="button" class="btn btn-secondary btn-sm" id="acwToggleDirBtn">${selDir === 'across' ? 'Across →' : 'Down ↓'}</button>
              <button type="submit" class="btn btn-primary btn-sm">Place Word</button>
            </form>
            <div style="min-height:22px;font-size:12px">${statusMsg}</div>

            <div style="margin-top:12px">
              <h4 style="margin:0 0 6px;font-size:12px;text-transform:uppercase;color:var(--text-muted)">Placed Words (${placedWords.length})</h4>
              ${placedWords.length ? `
                <div class="table-wrap" style="max-height:220px;overflow-y:auto">
                  <table>
                    <thead><tr><th>#</th><th>Dir</th><th>Word</th><th>Pos</th><th>Remove</th></tr></thead>
                    <tbody>
                      ${placedWords.map((pw) => `
                        <tr class="acw-placed-row ${selectedPlacedId === pw.id ? 'active-row' : ''}" data-id="${esc(pw.id)}" style="cursor:pointer">
                          <td class="mono">${numbers.get(`${pw.row},${pw.col}`) || '—'}</td>
                          <td>${pw.dir === 'across' ? '→' : '↓'}</td>
                          <td class="armenian-serif"><a class="word-link" href="${esc(nayiriSearchUrl(pw.word))}" target="_blank" rel="noopener noreferrer" title="Search in Nayiri Dictionary"><strong>${esc(pw.word)}</strong> ↗</a></td>
                          <td class="mono">(${pw.row + 1},${pw.col + 1})</td>
                          <td><button type="button" class="btn btn-ghost btn-sm acw-rm-word" data-id="${esc(pw.id)}" style="color:var(--err)">×</button></td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              ` : '<p class="muted" style="margin:0;font-size:12px">No words placed yet. Pick a cell and place your first word.</p>'}
            </div>
          </div>

          <div class="panel">
            <div class="toolbar" style="margin-bottom:8px">
              <h3 class="panel-title" style="margin:0">Possible Other Words (${suggestions.length}${suggestions.length >= 250 ? '+' : ''})</h3>
              <div class="toolbar-group">
                <button type="button" class="btn ${scanMode === 'cursor' ? 'btn-primary' : 'btn-secondary'} btn-sm" id="acwScanCursor">At Cursor</button>
                <button type="button" class="btn ${scanMode === 'intersections' ? 'btn-primary' : 'btn-secondary'} btn-sm" id="acwScanCross">All Intersections</button>
              </div>
            </div>
            <div class="toolbar" style="margin-bottom:8px">
              <input type="text" id="acwSugFilter" class="armenian-serif" value="${esc(filterQ)}" placeholder="Filter possible words…" style="flex:1;min-width:150px" />
              <button type="button" class="btn btn-secondary btn-sm" id="acwRefreshSug">Refresh</button>
            </div>
            <div class="table-wrap" style="max-height:480px;overflow-y:auto">
              <table>
                <thead>
                  <tr>
                    <th class="sortable acw-sort" data-sort="alpha">Word${sugArrow('alpha')}</th>
                    <th class="sortable acw-sort" data-sort="length">Len${sugArrow('length')}</th>
                    <th class="sortable acw-sort" data-sort="cross">Cross${sugArrow('cross')}</th>
                    <th>Where</th>
                    <th>Definition</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  ${suggestions.length ? suggestions.map((s, i) => `
                    <tr class="acw-sug-row ${previewSug && previewSug.norm === s.norm && previewSug.row === s.row && previewSug.col === s.col && previewSug.dir === s.dir ? 'active-row' : ''}" data-sidx="${i}" style="cursor:pointer" title="Click row to preview on grid">
                      <td class="armenian-serif"><a class="word-link" href="${esc(nayiriSearchUrl(s.word))}" target="_blank" rel="noopener noreferrer" title="Search in Nayiri Dictionary"><strong>${esc(s.word)}</strong> ↗</a></td>
                      <td class="mono">${s.chars.length}</td>
                      <td class="mono">${s.intersections}</td>
                      <td class="mono" style="font-size:11px">(${s.row + 1},${s.col + 1}) ${s.dir === 'across' ? '→' : '↓'}</td>
                      <td style="font-size:12px">${s.definition ? esc(s.definition) : '<span class="muted">—</span>'}</td>
                      <td><button type="button" class="btn btn-primary btn-sm acw-place-sug" data-sidx="${i}">Place</button></td>
                    </tr>
                  `).join('') : `<tr><td colspan="6" class="muted">${scanMode === 'intersections' && placedWords.length === 0 ? 'Place at least 1 word first to scan intersections.' : 'No fitting words found at this spot with current filters.'}</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ` : `
        <div class="two-col">
          <div class="panel">
            <div class="toolbar" style="margin-bottom:10px">
              <h3 class="panel-title" style="margin:0">Test Play (${width} × ${height})</h3>
              <div class="toolbar-group">
                <button type="button" class="btn btn-primary btn-sm" id="acwCheckPlayBtn">Check Answers</button>
                <button type="button" class="btn btn-ghost btn-sm" id="acwRevealPlayBtn">Reveal All</button>
              </div>
            </div>
            <div class="cw-board-frame">
              <div class="cw-grid" style="--cw-size:${width}">
                ${grid.map((rowArr, r) => rowArr.map((ch, c) => {
                  if (ch === '' || ch === '#') return `<div class="cw-cell block"></div>`;
                  const num = numbers.get(`${r},${c}`);
                  const val = playGrid?.[r]?.[c] || '';
                  return `
                    <div class="cw-cell open cw-filled">
                      ${num ? `<span class="cw-num">${num}</span>` : ''}
                      <input type="text" maxlength="1" class="cw-input acw-play-inp" data-r="${r}" data-c="${c}" value="${esc(val)}" />
                    </div>
                  `;
                }).join('')).join('')}
              </div>
            </div>
            <div style="margin-top:10px;text-align:center">${playFeedback}</div>
          </div>

          <div class="panel">
            <h3 class="panel-title">Clues</h3>
            <div style="max-height:420px;overflow-y:auto">
              <strong>Across →</strong>
              <ul style="padding-left:18px;margin:6px 0 12px">
                ${acrossList.map((p) => `<li><strong>${numbers.get(`${p.row},${p.col}`)}.</strong> ${esc(p.definition || `${p.chars.length}-letter ${p.partOfSpeech || 'word'}`)}</li>`).join('') || '<li class="muted">None</li>'}
              </ul>
              <strong>Down ↓</strong>
              <ul style="padding-left:18px;margin:6px 0 0">
                ${downList.map((p) => `<li><strong>${numbers.get(`${p.row},${p.col}`)}.</strong> ${esc(p.definition || `${p.chars.length}-letter ${p.partOfSpeech || 'word'}`)}</li>`).join('') || '<li class="muted">None</li>'}
              </ul>
            </div>
          </div>
        </div>
      `}
    `;

    enhanceControls(ws);

    $('#acwModeDesign', ws).addEventListener('click', () => { mode = 'design'; render(); });
    $('#acwModePlay', ws).addEventListener('click', () => {
      mode = 'play';
      playGrid = Array.from({ length: height }, () => Array(width).fill(''));
      playFeedback = '';
      render();
    });
    $('#acwResizeBtn', ws).addEventListener('click', () => {
      resizeGrid(Number($('#acwWidth', ws).value) || 11, Number($('#acwHeight', ws).value) || 9);
      render();
    });
    $('#acwAutoFillBtn', ws).addEventListener('click', () => {
      autoFillBoard($('#acwPos', ws).value, Number($('#acwMinLen', ws).value) || 3, Number($('#acwMaxLen', ws).value) || 12, $('#acwReqDef', ws).checked);
      render();
    });
    $('#acwBlockToolBtn', ws).addEventListener('click', () => {
      blockTool = !blockTool;
      render();
    });
    $('#acwClearBtn', ws).addEventListener('click', () => {
      placedWords = [];
      grid = Array.from({ length: height }, () => Array(width).fill(''));
      statusMsg = '';
      syncResultsForExport();
      render();
    });
    $('#acwExportBtn', ws).addEventListener('click', () => {
      const nums = computeNumbers();
      const payload = {
        game: 'crossword-custom',
        generatedAt: new Date().toISOString(),
        dataset: state.dataset,
        width,
        height,
        grid,
        words: placedWords.map((pw) => ({
          number: nums.get(`${pw.row},${pw.col}`) || null,
          word: pw.word,
          row: pw.row,
          col: pw.col,
          dir: pw.dir,
          length: pw.chars.length,
          partOfSpeech: pw.partOfSpeech,
          definition: pw.definition
        }))
      };
      downloadTextFile(`crossword-${width}x${height}.json`, JSON.stringify(payload, null, 2), 'application/json');
    });

    if (mode === 'design') {
      $$('.cw-cell', ws).forEach((cellBtn) => {
        cellBtn.addEventListener('click', () => {
          const r = Number(cellBtn.dataset.r);
          const c = Number(cellBtn.dataset.c);
          if (blockTool) {
            if (grid[r][c] === '#') {
              grid[r][c] = '';
              rebuildGridFromPlaced();
            } else {
              // Remove any placed word passing through (r, c)
              placedWords = placedWords.filter((pw) => {
                const dr = pw.dir === 'down' ? 1 : 0;
                const dc = pw.dir === 'across' ? 1 : 0;
                for (let i = 0; i < pw.chars.length; i++) {
                  if (pw.row + dr * i === r && pw.col + dc * i === c) return false;
                }
                return true;
              });
              grid[r][c] = '#';
              rebuildGridFromPlaced();
            }
            render();
            return;
          }
          if (selRow === r && selCol === c) selDir = selDir === 'across' ? 'down' : 'across';
          else { selRow = r; selCol = c; }
          previewSug = null;
          selectedPlacedId = null;
          render();
        });
      });

      $('#acwToggleDirBtn', ws)?.addEventListener('click', () => {
        selDir = selDir === 'across' ? 'down' : 'across';
        render();
      });

      $('#acwPlaceForm', ws)?.addEventListener('submit', (e) => {
        e.preventDefault();
        const raw = $('#acwCustomWord', ws).value.trim();
        const norm = normalizeSearch(raw);
        if (!norm) return;
        const chars = Array.from(norm);
        const lexMatch = singlePool.find((p) => p.norm === norm);
        const item = lexMatch || { word: raw, norm, chars, partOfSpeech: null, definition: null };
        const strictFlag = $('#acwStrict', ws).checked;
        if (placeWordAt(item, selRow, selCol, selDir, { strictPerpendicular: strictFlag })) {
          render();
        } else {
          render();
        }
      });

      $$('.acw-rm-word', ws).forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          placedWords = placedWords.filter((pw) => pw.id !== btn.dataset.id);
          if (selectedPlacedId === btn.dataset.id) selectedPlacedId = null;
          rebuildGridFromPlaced();
          syncResultsForExport();
          render();
        });
      });

      $$('.acw-placed-row', ws).forEach((row) => {
        row.addEventListener('click', (e) => {
          if (e.target.closest('a, button')) return;
          const pw = placedWords.find((p) => p.id === row.dataset.id);
          if (!pw) return;
          selectedPlacedId = pw.id;
          previewSug = null;
          selRow = pw.row;
          selCol = pw.col;
          selDir = pw.dir;
          render();
          $('#acwBoardFrame', ws)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      });

      $('#acwConfirmPreviewBtn', ws)?.addEventListener('click', () => {
        if (!previewSug) return;
        const strictFlag = $('#acwStrict', ws).checked;
        if (placeWordAt(previewSug, previewSug.row, previewSug.col, previewSug.dir, { strictPerpendicular: strictFlag })) {
          previewSug = null;
        }
        render();
      });
      $('#acwClearPreviewBtn', ws)?.addEventListener('click', () => {
        previewSug = null;
        render();
      });

      $('#acwScanCursor', ws)?.addEventListener('click', () => { scanMode = 'cursor'; previewSug = null; render(); });
      $('#acwScanCross', ws)?.addEventListener('click', () => { scanMode = 'intersections'; previewSug = null; render(); });
      $('#acwRefreshSug', ws)?.addEventListener('click', render);
      $('#acwPos', ws)?.addEventListener('change', render);
      $('#acwMinLen', ws)?.addEventListener('change', render);
      $('#acwMaxLen', ws)?.addEventListener('change', render);
      $('#acwReqDef', ws)?.addEventListener('change', render);
      $('#acwStrict', ws)?.addEventListener('change', render);

      $$('.acw-sort', ws).forEach((th) => {
        th.addEventListener('click', () => {
          const col = th.dataset.sort;
          if (sugSortBy === col) sugSortDir = sugSortDir === 'asc' ? 'desc' : 'asc';
          else { sugSortBy = col; sugSortDir = col === 'alpha' ? 'asc' : 'desc'; }
          render();
        });
      });

      $$('.acw-sug-row', ws).forEach((row) => {
        row.addEventListener('click', (e) => {
          if (e.target.closest('a, button')) return;
          const s = suggestions[Number(row.dataset.sidx)];
          if (!s) return;
          previewSug = s;
          selectedPlacedId = null;
          render();
          $('#acwBoardFrame', ws)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      });

      $$('.acw-place-sug', ws).forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const s = suggestions[Number(btn.dataset.sidx)];
          if (!s) return;
          const strictFlag = $('#acwStrict', ws).checked;
          placeWordAt(s, s.row, s.col, s.dir, { strictPerpendicular: strictFlag });
          previewSug = null;
          render();
        });
      });
    } else {
      $$('.acw-play-inp', ws).forEach((inp) => {
        inp.addEventListener('input', (e) => {
          const r = Number(inp.dataset.r);
          const c = Number(inp.dataset.c);
          playGrid[r][c] = normalizeSearch(e.target.value).slice(-1);
          e.target.value = playGrid[r][c];
        });
      });
      $('#acwCheckPlayBtn', ws)?.addEventListener('click', () => {
        let totalOpen = 0;
        let correct = 0;
        for (let r = 0; r < height; r++) {
          for (let c = 0; c < width; c++) {
            if (grid[r][c] && grid[r][c] !== '#') {
              totalOpen++;
              if ((playGrid[r][c] || '') === grid[r][c]) correct++;
            }
          }
        }
        playFeedback = correct === totalOpen
          ? `<span class="badge badge-ok">Solved! All ${totalOpen} letters match.</span>`
          : `<span class="badge badge-warn">${correct} / ${totalOpen} letters correct.</span>`;
        render();
      });
      $('#acwRevealPlayBtn', ws)?.addEventListener('click', () => {
        playGrid = grid.map((row) => row.map((ch) => (ch === '#' ? '' : ch)));
        playFeedback = `<span class="badge badge-ok">Revealed full solution.</span>`;
        render();
      });
    }
  }

  render();
}
