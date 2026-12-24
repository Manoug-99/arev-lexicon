import { armenianCompare, nayiriSearchUrl, normalizeSearch } from './armenian.js';
import { downloadTextFile } from './exporter.js';
import { ensureLemmas } from './staticEngine.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const ARMENIAN_VOWELS = new Set(['ա', 'ե', 'է', 'ը', 'ի', 'ո', 'օ', 'ւ']);
const RARE_ARMENIAN_LETTERS = new Set(['ֆ', 'օ', 'ղ', 'ծ', 'ճ', 'ձ', 'ջ', 'չ', 'փ', 'ք', 'ժ']);

const PHONETIC_ROWS = [
  ['է', 'թ', 'փ', 'ձ', 'ջ', 'ր', 'չ', 'ճ', 'ժ', 'ծ'],
  ['ք', 'ո', 'ե', 'ռ', 'տ', 'ը', 'ւ', 'ի', 'օ', 'պ'],
  ['ա', 'ս', 'դ', 'ֆ', 'գ', 'հ', 'յ', 'կ', 'լ'],
  ['զ', 'խ', 'ց', 'վ', 'բ', 'ն', 'մ', 'շ', 'ղ']
];

function renderPhoneticKeyboard(keyStates = {}, { includeActions = false, disabledSet = null } = {}) {
  const rows = PHONETIC_ROWS.map((row, rIdx) => {
    const keys = row.map((ch) => {
      const cls = keyStates[ch] || '';
      const dis = disabledSet && disabledSet.has(ch) ? 'disabled' : '';
      return `<button type="button" class="hy-key ${cls}" data-k="${ch}" ${dis}>${ch}</button>`;
    }).join('');
    const extras = includeActions && rIdx === PHONETIC_ROWS.length - 1
      ? `<button type="button" class="hy-key wide" data-k="ENTER">Enter</button><button type="button" class="hy-key wide" data-k="BACK">⌫</button>`
      : '';
    return `<div class="hy-key-row">${keys}${extras}</div>`;
  }).join('');
  return `<div class="hy-keyboard">${rows}</div>`;
}

// Deterministic seeded PRNG (Mulberry32)
function makeRng(seedStr) {
  const clean = String(seedStr || '').trim();
  if (!clean) return Math.random;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < clean.length; i++) {
    h ^= clean.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng(arr, rng) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function countVowels(chars) {
  let v = 0;
  for (const c of chars) if (ARMENIAN_VOWELS.has(c)) v++;
  return v;
}

function countDuplicates(chars) {
  return chars.length - new Set(chars).size;
}

function scoreWordDifficulty(chars) {
  let rare = 0;
  for (const c of chars) if (RARE_ARMENIAN_LETTERS.has(c)) rare++;
  const dups = countDuplicates(chars);
  const vowels = countVowels(chars);
  const score = rare * 2 + dups * 1.5 + (vowels === 0 ? 3 : 0) + Math.max(0, chars.length - 5) * 0.6;
  if (score <= 1.8) return { tier: 'easy', score: Number(score.toFixed(1)) };
  if (score <= 4.0) return { tier: 'medium', score: Number(score.toFixed(1)) };
  return { tier: 'hard', score: Number(score.toFixed(1)) };
}

function matchesPatternMask(norm, mask) {
  if (!mask) return true;
  const mChars = Array.from(normalizeSearch(mask));
  const wChars = Array.from(norm);
  if (mChars.length !== wChars.length) return false;
  for (let i = 0; i < mChars.length; i++) {
    if (mChars[i] !== '?' && mChars[i] !== '*' && mChars[i] !== wChars[i]) return false;
  }
  return true;
}

function matchesLetterFilters(lm, { pos = '', startLetter = '', endLetter = '', reqLetters = '', excLetters = '', pattern = '', requireDef = false }) {
  if (!lm.isSingleWord) return false;
  if (pos && lm.partOfSpeech !== pos) return false;
  if (requireDef && (!lm.definition || !lm.definition.trim())) return false;
  const norm = lm.norm;
  if (startLetter && !norm.startsWith(normalizeSearch(startLetter))) return false;
  if (endLetter && !norm.endsWith(normalizeSearch(endLetter))) return false;
  if (reqLetters) {
    const reqs = Array.from(normalizeSearch(reqLetters)).filter(Boolean);
    for (const r of reqs) if (!norm.includes(r)) return false;
  }
  if (excLetters) {
    const excs = Array.from(normalizeSearch(excLetters)).filter(Boolean);
    for (const e of excs) if (norm.includes(e)) return false;
  }
  if (pattern && !matchesPatternMask(norm, pattern)) return false;
  return true;
}

function pickBalancedByDifficulty(candidates, count, difficulty, rng) {
  if (candidates.length === 0) return [];
  const tagged = candidates.map((c) => {
    const chars = Array.from(c.norm);
    const diff = scoreWordDifficulty(chars);
    return { item: c, chars, diff };
  });

  let pool = tagged;
  if (difficulty === 'easy' || difficulty === 'medium' || difficulty === 'hard') {
    const exact = tagged.filter((t) => t.diff.tier === difficulty);
    if (exact.length > 0) pool = exact;
  }

  if (difficulty === 'mixed') {
    const easy = shuffleWithRng(tagged.filter((t) => t.diff.tier === 'easy'), rng);
    const med = shuffleWithRng(tagged.filter((t) => t.diff.tier === 'medium'), rng);
    const hard = shuffleWithRng(tagged.filter((t) => t.diff.tier === 'hard'), rng);
    const eCount = Math.round(count * 0.4);
    const mCount = Math.round(count * 0.4);
    const hCount = Math.max(0, count - eCount - mCount);
    const picked = [
      ...easy.slice(0, eCount),
      ...med.slice(0, mCount),
      ...hard.slice(0, hCount)
    ];
    if (picked.length < count) {
      const used = new Set(picked.map((p) => p.item.norm));
      const rest = shuffleWithRng(tagged.filter((t) => !used.has(t.item.norm)), rng);
      picked.push(...rest.slice(0, count - picked.length));
    }
    return picked.slice(0, count);
  }

  return shuffleWithRng(pool, rng).slice(0, count);
}

// ==========================================
// 1. WORDLE LEVEL LAB
// ==========================================
export async function renderWordleLab(ws, { state, posOptionsHtml, enhanceControls, setCurrentResults }) {
  const ds = await ensureLemmas(state.dataset);

  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Wordle Level Lab</h1>
        <p>Generate, tune, test-play, and export Western Armenian Wordle level packs</p>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn btn-primary btn-sm" id="wlGenBtn">Generate Levels</button>
        <button type="button" class="btn btn-secondary btn-sm" id="wlExportBtn" disabled>Export Pack JSON</button>
      </div>
    </div>

    <div class="panel">
      <h3 class="panel-title">Core Level Settings</h3>
      <div class="form-grid">
        <div class="field">
          <label>Word Length</label>
          <select id="wlLength">
            <option value="3">3 Letters</option>
            <option value="4">4 Letters</option>
            <option value="5" selected>5 Letters</option>
            <option value="6">6 Letters</option>
            <option value="7">7 Letters</option>
            <option value="8">8 Letters</option>
          </select>
        </div>
        <div class="field">
          <label>Level Count</label>
          <input type="number" id="wlCount" min="1" max="500" value="30" />
        </div>
        <div class="field">
          <label>Part of Speech</label>
          <select id="wlPos">${posOptionsHtml()}</select>
        </div>
        <div class="field">
          <label>Difficulty Curve</label>
          <select id="wlDiff">
            <option value="mixed" selected>Mixed (Easy → Hard)</option>
            <option value="easy">Easy (Common Letters)</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard (Rare / Repeated)</option>
          </select>
        </div>
      </div>

      <div style="margin-top:12px">
        <label class="checkbox-label">
          <input type="checkbox" id="wlAdvToggle" />
          <span>Enable Advanced Developer Options</span>
        </label>
      </div>

      <div id="wlAdvBox" class="hidden" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
        <div class="form-grid">
          <div class="field">
            <label>Max Duplicate Letters</label>
            <select id="wlMaxDup">
              <option value="any" selected>Balanced (Any)</option>
              <option value="0">0 (All Unique Letters)</option>
              <option value="1">Max 1 Repeat</option>
              <option value="2">Max 2 Repeats</option>
            </select>
          </div>
          <div class="field">
            <label>Min Armenian Vowels</label>
            <select id="wlMinVowels">
              <option value="any" selected>Balanced</option>
              <option value="1">At least 1</option>
              <option value="2">At least 2</option>
              <option value="3">At least 3</option>
            </select>
          </div>
          <div class="field">
            <label>Pattern Mask (? for any)</label>
            <input type="text" id="wlPattern" placeholder="e.g. ?ա??ր" />
          </div>
          <div class="field">
            <label>Deterministic Seed</label>
            <input type="text" id="wlSeed" placeholder="Optional seed (e.g. pack-1)" />
          </div>
          <div class="field">
            <label>Required Letters</label>
            <input type="text" id="wlReq" placeholder="e.g. ար" />
          </div>
          <div class="field">
            <label>Excluded Letters</label>
            <input type="text" id="wlExc" placeholder="e.g. ֆօ" />
          </div>
          <div class="field">
            <label>Starts With</label>
            <input type="text" id="wlStart" maxlength="3" placeholder="Optional" />
          </div>
          <div class="field">
            <label>Ends With</label>
            <input type="text" id="wlEnd" maxlength="3" placeholder="Optional" />
          </div>
        </div>
        <div class="toolbar-group" style="margin-top:10px">
          <label class="checkbox-label">
            <input type="checkbox" id="wlRequireDef" />
            <span>Require Definition</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" id="wlIncludeDict" />
            <span>Include Valid Guess Dictionary in JSON Export</span>
          </label>
        </div>
      </div>
    </div>

    <div id="wlStatus" class="status-msg" style="margin-bottom:10px"></div>
    <div id="wlOutput"></div>
  `;

  enhanceControls(ws);

  const advToggle = $('#wlAdvToggle', ws);
  const advBox = $('#wlAdvBox', ws);
  advToggle.addEventListener('change', () => {
    advBox.classList.toggle('hidden', !advToggle.checked);
  });

  let generatedLevels = [];
  let validDictionary = [];

  function generate() {
    const length = Number($('#wlLength', ws).value) || 5;
    const count = Math.max(1, Math.min(500, Number($('#wlCount', ws).value) || 30));
    const pos = $('#wlPos', ws).value;
    const diff = $('#wlDiff', ws).value;
    const adv = advToggle.checked;

    const maxDup = adv ? $('#wlMaxDup', ws).value : 'any';
    const minVowels = adv ? $('#wlMinVowels', ws).value : 'any';
    const pattern = adv ? $('#wlPattern', ws).value.trim() : '';
    const seed = adv ? $('#wlSeed', ws).value.trim() : '';
    const reqLetters = adv ? $('#wlReq', ws).value.trim() : '';
    const excLetters = adv ? $('#wlExc', ws).value.trim() : '';
    const startLetter = adv ? $('#wlStart', ws).value.trim() : '';
    const endLetter = adv ? $('#wlEnd', ws).value.trim() : '';
    const requireDef = adv ? $('#wlRequireDef', ws).checked : false;

    const allOfLen = ds.lemmas.filter((lm) => lm.isSingleWord && lm.length === length);
    validDictionary = allOfLen.map((lm) => lm.norm);

    const candidates = allOfLen.filter((lm) => {
      if (!matchesLetterFilters(lm, { pos, startLetter, endLetter, reqLetters, excLetters, pattern, requireDef })) return false;
      const chars = Array.from(lm.norm);
      if (maxDup !== 'any' && countDuplicates(chars) > Number(maxDup)) return false;
      if (minVowels !== 'any' && countVowels(chars) < Number(minVowels)) return false;
      return true;
    });

    const rng = makeRng(seed);
    const picked = pickBalancedByDifficulty(candidates, count, diff, rng);

    generatedLevels = picked.map((entry, idx) => ({
      level: idx + 1,
      word: entry.item.word,
      norm: entry.item.norm,
      length,
      partOfSpeech: entry.item.partOfSpeech || null,
      definition: entry.item.definition || null,
      uniqueLetters: new Set(entry.chars).size,
      vowels: countVowels(entry.chars),
      difficulty: entry.diff.tier,
      difficultyScore: entry.diff.score
    }));

    setCurrentResults(picked.map((p) => p.item));
    $('#wlExportBtn', ws).disabled = generatedLevels.length === 0;
    $('#wlStatus', ws).textContent = `Matched ${candidates.length.toLocaleString()} candidate ${length}-letter words; generated ${generatedLevels.length} levels (valid guess dictionary: ${validDictionary.length.toLocaleString()} words).`;

    renderOutput();
  }

  function renderOutput() {
    const out = $('#wlOutput', ws);
    if (generatedLevels.length === 0) {
      out.innerHTML = `<div class="notice">No matching words found. Try relaxing your filters or switching dataset.</div>`;
      return;
    }

    out.innerHTML = `
      <div class="two-col">
        <div class="panel">
          <h3 class="panel-title">Generated Levels (${generatedLevels.length})</h3>
          <div class="table-wrap" style="max-height:520px;overflow:auto">
            <table>
              <thead>
                <tr><th>#</th><th>Word</th><th>POS</th><th>Vowels</th><th>Diff</th><th>Action</th></tr>
              </thead>
              <tbody>
                ${generatedLevels.map((lv, idx) => `
                  <tr>
                    <td class="mono">${lv.level}</td>
                    <td class="armenian-serif"><strong>${esc(lv.word)}</strong></td>
                    <td><span class="badge">${esc(lv.partOfSpeech || '—')}</span></td>
                    <td class="mono">${lv.vowels}</td>
                    <td><span class="badge ${lv.difficulty === 'easy' ? 'badge-ok' : lv.difficulty === 'hard' ? 'badge-err' : 'badge-warn'}">${esc(lv.difficulty)}</span></td>
                    <td><button type="button" class="btn btn-ghost btn-sm wl-play-btn" data-idx="${idx}">Test Play</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="panel" id="wlTestPlayPanel">
          <h3 class="panel-title">Interactive Test Play</h3>
          <div id="wlPlayArea">
            <p class="muted">Click <strong>Test Play</strong> on any generated level to test it here.</p>
          </div>
        </div>
      </div>
    `;

    $$('.wl-play-btn', out).forEach((btn) => {
      btn.addEventListener('click', () => startTestPlay(generatedLevels[Number(btn.dataset.idx)]));
    });
    startTestPlay(generatedLevels[0]);
  }

  function startTestPlay(level) {
    const area = $('#wlPlayArea', ws);
    if (!area || !level) return;
    const validSet = new Set(validDictionary);
    const targetChars = Array.from(level.norm);
    const wordLength = level.length;
    let guesses = [];
    let current = [];
    let status = 'playing';
    let keyStates = {};
    let msg = '';
    let missingWord = '';

    function scoreGuess(guessChars) {
      const res = Array(wordLength).fill('absent');
      const counts = {};
      for (const c of targetChars) counts[c] = (counts[c] || 0) + 1;
      for (let i = 0; i < wordLength; i++) {
        if (guessChars[i] === targetChars[i]) {
          res[i] = 'correct';
          counts[guessChars[i]]--;
        }
      }
      for (let i = 0; i < wordLength; i++) {
        if (res[i] === 'correct') continue;
        if (counts[guessChars[i]] > 0) {
          res[i] = 'present';
          counts[guessChars[i]]--;
        }
      }
      return res;
    }

    function submit() {
      if (status !== 'playing') return;
      if (current.length < wordLength) { msg = 'Not enough letters.'; drawPlay(); return; }
      const word = current.join('');
      if (!validSet.has(word)) { msg = 'Not in valid guess dictionary.'; missingWord = word; drawPlay(); return; }
      const evalRes = scoreGuess(current);
      guesses.push({ chars: [...current], eval: evalRes });
      current.forEach((ch, idx) => {
        const st = evalRes[idx];
        const prev = keyStates[ch];
        if (st === 'correct' || (st === 'present' && prev !== 'correct') || (!prev && st === 'absent')) {
          keyStates[ch] = st;
        }
      });
      current = [];
      msg = '';
      missingWord = '';
      if (word === level.norm) status = 'won';
      else if (guesses.length >= 6) status = 'lost';
      drawPlay();
    }

    function drawPlay() {
      const rowsHtml = Array.from({ length: 6 }, (_, r) => {
        const g = guesses[r];
        const isCur = r === guesses.length && status === 'playing';
        const cells = Array.from({ length: wordLength }, (__, c) => {
          const ch = g ? g.chars[c] : (isCur ? (current[c] || '') : '');
          const st = g ? g.eval[c] : (ch ? 'filled' : '');
          return `<div class="wordle-cell ${st}">${esc(ch)}</div>`;
        }).join('');
        return `<div class="wordle-row">${cells}</div>`;
      }).join('');

      area.innerHTML = `
        <div class="toolbar" style="margin-bottom:8px">
          <span>Level <strong>#${level.level}</strong> (${esc(level.difficulty)})</span>
          <button type="button" class="btn btn-ghost btn-sm" id="wlRevealBtn">Reveal Answer</button>
        </div>
        <div class="wordle-grid" style="--wordle-cols:${wordLength}">${rowsHtml}</div>
        <div style="text-align:center;min-height:20px;margin:8px 0;font-size:12px" class="muted">${esc(msg)}${missingWord ? ` <a class="btn btn-ghost btn-sm" href="${esc(nayiriSearchUrl(missingWord))}" target="_blank" rel="noopener noreferrer" style="margin-left:6px">Search “${esc(missingWord)}” in Nayiri ↗</a> <button type="button" class="btn btn-secondary btn-sm quick-add-word-btn" data-word="${esc(missingWord)}" title="Tap to quick-add · Long-tap for details">+ Add</button>` : ''}</div>
        ${status !== 'playing' ? `
          <div class="notice" style="margin-bottom:10px;border-left-color:${status === 'won' ? 'var(--ok)' : 'var(--err)'}">
            <strong>${status === 'won' ? 'Solved!' : 'Out of guesses.'}</strong>
            <a class="word-link armenian-serif" href="${esc(nayiriSearchUrl(level.word))}" target="_blank" rel="noopener noreferrer" title="Search meaning in Nayiri Dictionary"><strong>${esc(level.word)}</strong> ↗</a>
            ${level.definition ? ` — ${esc(level.definition)}` : ''}
          </div>
        ` : ''}
        ${renderPhoneticKeyboard(keyStates, { includeActions: true })}
      `;

      $('#wlRevealBtn', area)?.addEventListener('click', () => {
        msg = `Answer: ${level.word}`;
        drawPlay();
      });
      $$('.hy-key', area).forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.k;
          if (k === 'ENTER') submit();
          else if (k === 'BACK') { if (status === 'playing' && current.length) { current.pop(); msg = ''; missingWord = ''; drawPlay(); } }
          else if (status === 'playing' && current.length < wordLength) { current.push(k); msg = ''; missingWord = ''; drawPlay(); }
        });
      });
    }

    drawPlay();
  }

  $('#wlGenBtn', ws).addEventListener('click', generate);
  $('#wlExportBtn', ws).addEventListener('click', () => {
    const includeDict = advToggle.checked && $('#wlIncludeDict', ws).checked;
    const payload = {
      game: 'wordle',
      generatedAt: new Date().toISOString(),
      dataset: state.dataset,
      levelCount: generatedLevels.length,
      levels: generatedLevels
    };
    if (includeDict) payload.validGuesses = validDictionary;
    downloadTextFile('wordle-levels.json', JSON.stringify(payload, null, 2), 'application/json');
  });

  generate();
}

// ==========================================
// 2. HANGMAN LEVEL LAB
// ==========================================
export async function renderHangmanLab(ws, { state, posOptionsHtml, enhanceControls, setCurrentResults }) {
  const ds = await ensureLemmas(state.dataset);

  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Hangman Level Lab</h1>
        <p>Design, balance, test-play, and export Armenian Hangman level packs</p>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn btn-primary btn-sm" id="hmGenBtn">Generate Levels</button>
        <button type="button" class="btn btn-secondary btn-sm" id="hmExportBtn" disabled>Export Pack JSON</button>
      </div>
    </div>

    <div class="panel">
      <h3 class="panel-title">Core Level Settings</h3>
      <div class="form-grid">
        <div class="field">
          <label>Min Length</label>
          <input type="number" id="hmMinLen" min="3" max="20" value="5" />
        </div>
        <div class="field">
          <label>Max Length</label>
          <input type="number" id="hmMaxLen" min="3" max="25" value="10" />
        </div>
        <div class="field">
          <label>Level Count</label>
          <input type="number" id="hmCount" min="1" max="500" value="30" />
        </div>
        <div class="field">
          <label>Max Wrong Guesses</label>
          <input type="number" id="hmMaxWrong" min="4" max="10" value="7" />
        </div>
        <div class="field">
          <label>Part of Speech</label>
          <select id="hmPos">${posOptionsHtml()}</select>
        </div>
        <div class="field">
          <label>Difficulty Curve</label>
          <select id="hmDiff">
            <option value="mixed" selected>Mixed (Easy → Hard)</option>
            <option value="easy">Easy (Common Letters)</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard (Rare Letters)</option>
          </select>
        </div>
      </div>

      <div style="margin-top:12px">
        <label class="checkbox-label">
          <input type="checkbox" id="hmAdvToggle" />
          <span>Enable Advanced Developer Options</span>
        </label>
      </div>

      <div id="hmAdvBox" class="hidden" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
        <div class="form-grid">
          <div class="field">
            <label>Min Unique Letters</label>
            <input type="number" id="hmMinUnique" min="2" max="20" value="3" />
          </div>
          <div class="field">
            <label>Max Unique Letters</label>
            <input type="number" id="hmMaxUnique" min="3" max="25" value="12" />
          </div>
          <div class="field">
            <label>Initial Reveal Strategy</label>
            <select id="hmReveal">
              <option value="none" selected>None (All Blank)</option>
              <option value="first">Reveal First Letter</option>
              <option value="first_last">Reveal First &amp; Last</option>
              <option value="vowel">Reveal One Vowel</option>
            </select>
          </div>
          <div class="field">
            <label>Deterministic Seed</label>
            <input type="text" id="hmSeed" placeholder="Optional seed" />
          </div>
          <div class="field">
            <label>Required Letters</label>
            <input type="text" id="hmReq" placeholder="e.g. ե" />
          </div>
          <div class="field">
            <label>Excluded Letters</label>
            <input type="text" id="hmExc" placeholder="e.g. ֆ" />
          </div>
        </div>
        <div class="toolbar-group" style="margin-top:10px">
          <label class="checkbox-label">
            <input type="checkbox" id="hmRequireDef" checked />
            <span>Require Definition (for Hint)</span>
          </label>
        </div>
      </div>
    </div>

    <div id="hmStatus" class="status-msg" style="margin-bottom:10px"></div>
    <div id="hmOutput"></div>
  `;

  enhanceControls(ws);

  const advToggle = $('#hmAdvToggle', ws);
  const advBox = $('#hmAdvBox', ws);
  advToggle.addEventListener('change', () => {
    advBox.classList.toggle('hidden', !advToggle.checked);
  });

  let generatedLevels = [];

  function computeInitialReveals(chars, strategy, rng) {
    if (strategy === 'none') return [];
    if (strategy === 'first') return [chars[0]];
    if (strategy === 'first_last') return Array.from(new Set([chars[0], chars[chars.length - 1]]));
    if (strategy === 'vowel') {
      const vowels = chars.filter((c) => ARMENIAN_VOWELS.has(c));
      if (vowels.length > 0) return [vowels[Math.floor(rng() * vowels.length)]];
    }
    return [];
  }

  function generate() {
    const minLen = Math.max(3, Number($('#hmMinLen', ws).value) || 5);
    const maxLen = Math.max(minLen, Number($('#hmMaxLen', ws).value) || 10);
    const count = Math.max(1, Math.min(500, Number($('#hmCount', ws).value) || 30));
    const maxWrong = Math.max(4, Math.min(10, Number($('#hmMaxWrong', ws).value) || 7));
    const pos = $('#hmPos', ws).value;
    const diff = $('#hmDiff', ws).value;
    const adv = advToggle.checked;

    const minUnique = adv ? Math.max(2, Number($('#hmMinUnique', ws).value) || 3) : 2;
    const maxUnique = adv ? Math.max(minUnique, Number($('#hmMaxUnique', ws).value) || 25) : 25;
    const revealStrategy = adv ? $('#hmReveal', ws).value : 'none';
    const seed = adv ? $('#hmSeed', ws).value.trim() : '';
    const reqLetters = adv ? $('#hmReq', ws).value.trim() : '';
    const excLetters = adv ? $('#hmExc', ws).value.trim() : '';
    const requireDef = adv ? $('#hmRequireDef', ws).checked : false;

    const candidates = ds.lemmas.filter((lm) => {
      if (lm.length < minLen || lm.length > maxLen) return false;
      if (!matchesLetterFilters(lm, { pos, reqLetters, excLetters, requireDef })) return false;
      const uniq = new Set(Array.from(lm.norm)).size;
      if (uniq < minUnique || uniq > maxUnique) return false;
      return true;
    });

    const rng = makeRng(seed);
    const picked = pickBalancedByDifficulty(candidates, count, diff, rng);

    generatedLevels = picked.map((entry, idx) => ({
      level: idx + 1,
      word: entry.item.word,
      norm: entry.item.norm,
      length: entry.chars.length,
      uniqueLetters: new Set(entry.chars).size,
      maxWrongGuesses: maxWrong,
      revealedLetters: computeInitialReveals(entry.chars, revealStrategy, rng),
      partOfSpeech: entry.item.partOfSpeech || null,
      hint: entry.item.definition || null,
      difficulty: entry.diff.tier,
      difficultyScore: entry.diff.score
    }));

    setCurrentResults(picked.map((p) => p.item));
    $('#hmExportBtn', ws).disabled = generatedLevels.length === 0;
    $('#hmStatus', ws).textContent = `Matched ${candidates.length.toLocaleString()} words; generated ${generatedLevels.length} Hangman levels.`;
    renderOutput();
  }

  function renderOutput() {
    const out = $('#hmOutput', ws);
    if (generatedLevels.length === 0) {
      out.innerHTML = `<div class="notice">No matching words found. Adjust length or filters.</div>`;
      return;
    }

    out.innerHTML = `
      <div class="two-col">
        <div class="panel">
          <h3 class="panel-title">Generated Levels (${generatedLevels.length})</h3>
          <div class="table-wrap" style="max-height:520px;overflow:auto">
            <table>
              <thead>
                <tr><th>#</th><th>Word</th><th>Len</th><th>Uniq</th><th>Diff</th><th>Action</th></tr>
              </thead>
              <tbody>
                ${generatedLevels.map((lv, idx) => `
                  <tr>
                    <td class="mono">${lv.level}</td>
                    <td class="armenian-serif"><strong>${esc(lv.word)}</strong></td>
                    <td class="mono">${lv.length}</td>
                    <td class="mono">${lv.uniqueLetters}</td>
                    <td><span class="badge ${lv.difficulty === 'easy' ? 'badge-ok' : lv.difficulty === 'hard' ? 'badge-err' : 'badge-warn'}">${esc(lv.difficulty)}</span></td>
                    <td><button type="button" class="btn btn-ghost btn-sm hm-play-btn" data-idx="${idx}">Test Play</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <h3 class="panel-title">Interactive Test Play</h3>
          <div id="hmPlayArea"></div>
        </div>
      </div>
    `;

    $$('.hm-play-btn', out).forEach((btn) => {
      btn.addEventListener('click', () => startTestPlay(generatedLevels[Number(btn.dataset.idx)]));
    });
    startTestPlay(generatedLevels[0]);
  }

  function startTestPlay(level) {
    const area = $('#hmPlayArea', ws);
    if (!area || !level) return;
    const chars = Array.from(level.norm);
    const guessed = new Set(level.revealedLetters || []);
    let wrong = 0;

    function drawPlay() {
      const won = chars.every((c) => guessed.has(c));
      const lost = wrong >= level.maxWrongGuesses;
      const done = won || lost;
      const keyStates = {};
      for (const g of guessed) keyStates[g] = chars.includes(g) ? 'correct' : 'absent';

      area.innerHTML = `
        <div class="toolbar" style="margin-bottom:8px">
          <span>Level <strong>#${level.level}</strong> (${esc(level.partOfSpeech || '—')})</span>
          <span class="badge ${wrong >= level.maxWrongGuesses - 1 ? 'badge-err' : ''}">Mistakes: ${wrong} / ${level.maxWrongGuesses}</span>
        </div>
        <div class="hangman-word" style="margin:14px 0">
          ${chars.map((c) => {
            const show = guessed.has(c) || lost;
            const miss = lost && !guessed.has(c);
            return `<div class="hangman-slot" style="${miss ? 'color:var(--err)' : ''}">${show ? esc(c) : ''}</div>`;
          }).join('')}
        </div>
        ${level.hint ? `<p class="muted" style="text-align:center;font-size:12px">Hint: ${esc(level.hint)}</p>` : ''}
        ${done ? `
          <div class="notice" style="margin-bottom:10px;border-left-color:${won ? 'var(--ok)' : 'var(--err)'}">
            <strong>${won ? 'Solved!' : 'Game Over.'}</strong> <a class="word-link armenian-serif" href="${esc(nayiriSearchUrl(level.word))}" target="_blank" rel="noopener noreferrer" title="Search meaning in Nayiri Dictionary"><strong>${esc(level.word)}</strong> ↗</a>
          </div>
        ` : ''}
        ${renderPhoneticKeyboard(keyStates, { disabledSet: done ? new Set(PHONETIC_ROWS.flat()) : guessed })}
      `;

      $$('.hy-key', area).forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.k;
          if (done || guessed.has(k)) return;
          guessed.add(k);
          if (!chars.includes(k)) wrong++;
          drawPlay();
        });
      });
    }

    drawPlay();
  }

  $('#hmGenBtn', ws).addEventListener('click', generate);
  $('#hmExportBtn', ws).addEventListener('click', () => {
    const payload = {
      game: 'hangman',
      generatedAt: new Date().toISOString(),
      dataset: state.dataset,
      levelCount: generatedLevels.length,
      levels: generatedLevels
    };
    downloadTextFile('hangman-levels.json', JSON.stringify(payload, null, 2), 'application/json');
  });

  generate();
}

// ==========================================
// 3. UNSCRAMBLE LEVEL LAB
// ==========================================
export async function renderUnscrambleLab(ws, { state, posOptionsHtml, enhanceControls, setCurrentResults }) {
  const ds = await ensureLemmas(state.dataset);

  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Unscramble Level Lab</h1>
        <p>Build scrambled-letter word puzzles with verified subwords and bonus words</p>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn btn-primary btn-sm" id="unGenBtn">Generate Levels</button>
        <button type="button" class="btn btn-secondary btn-sm" id="unExportBtn" disabled>Export Pack JSON</button>
      </div>
    </div>

    <div class="panel">
      <h3 class="panel-title">Core Level Settings</h3>
      <div class="form-grid">
        <div class="field">
          <label>Main Word Min Length</label>
          <input type="number" id="unMinLen" min="4" max="12" value="6" />
        </div>
        <div class="field">
          <label>Main Word Max Length</label>
          <input type="number" id="unMaxLen" min="5" max="14" value="9" />
        </div>
        <div class="field">
          <label>Level Count</label>
          <input type="number" id="unCount" min="1" max="150" value="20" />
        </div>
        <div class="field">
          <label>Min Subwords per Level</label>
          <input type="number" id="unMinSub" min="1" max="50" value="4" />
        </div>
        <div class="field">
          <label>Max Subwords per Level</label>
          <input type="number" id="unMaxSub" min="2" max="100" value="30" />
        </div>
        <div class="field">
          <label>Part of Speech</label>
          <select id="unPos">${posOptionsHtml()}</select>
        </div>
      </div>

      <div style="margin-top:12px">
        <label class="checkbox-label">
          <input type="checkbox" id="unAdvToggle" />
          <span>Enable Advanced Developer Options</span>
        </label>
      </div>

      <div id="unAdvBox" class="hidden" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
        <div class="form-grid">
          <div class="field">
            <label>Subword Min Length</label>
            <select id="unSubMinLen">
              <option value="2">2 Letters</option>
              <option value="3" selected>3 Letters</option>
              <option value="4">4 Letters</option>
            </select>
          </div>
          <div class="field">
            <label>Core Target Subwords Cap</label>
            <input type="number" id="unCoreCap" min="1" max="30" value="8" />
          </div>
          <div class="field">
            <label>Scramble Guarantee</label>
            <select id="unScrambleMode">
              <option value="derange" selected>No Letter in Original Spot</option>
              <option value="shuffle">Standard Random Shuffle</option>
            </select>
          </div>
          <div class="field">
            <label>Deterministic Seed</label>
            <input type="text" id="unSeed" placeholder="Optional seed" />
          </div>
          <div class="field">
            <label>Required Letters</label>
            <input type="text" id="unReq" placeholder="Optional" />
          </div>
          <div class="field">
            <label>Excluded Letters</label>
            <input type="text" id="unExc" placeholder="Optional" />
          </div>
        </div>
        <div class="toolbar-group" style="margin-top:10px">
          <label class="checkbox-label">
            <input type="checkbox" id="unRequireDef" />
            <span>Require Main Word Definition</span>
          </label>
        </div>
      </div>
    </div>

    <div id="unStatus" class="status-msg" style="margin-bottom:10px"></div>
    <div id="unOutput"></div>
  `;

  enhanceControls(ws);

  const advToggle = $('#unAdvToggle', ws);
  const advBox = $('#unAdvBox', ws);
  advToggle.addEventListener('change', () => {
    advBox.classList.toggle('hidden', !advToggle.checked);
  });

  // Pre-index single-word norms with letter counts for fast subword lookup
  const singleLemmas = ds.lemmas.filter((lm) => lm.isSingleWord && lm.length >= 2 && lm.length <= 14);
  const lemmaCounts = singleLemmas.map((lm) => {
    const counts = {};
    for (const c of Array.from(lm.norm)) counts[c] = (counts[c] || 0) + 1;
    return { lm, counts };
  });

  function findValidSubwords(mainNorm, minSubLen) {
    const mainCounts = {};
    for (const c of Array.from(mainNorm)) mainCounts[c] = (mainCounts[c] || 0) + 1;
    const subs = [];
    for (const entry of lemmaCounts) {
      const lm = entry.lm;
      if (lm.length < minSubLen || lm.length >= Array.from(mainNorm).length) continue;
      if (lm.norm === mainNorm) continue;
      let ok = true;
      for (const [ch, cnt] of Object.entries(entry.counts)) {
        if ((mainCounts[ch] || 0) < cnt) { ok = false; break; }
      }
      if (ok) subs.push(lm.word);
    }
    return subs.sort((a, b) => (Array.from(b).length - Array.from(a).length) || armenianCompare(a, b));
  }

  function scrambleChars(chars, mode, rng) {
    for (let attempt = 0; attempt < 25; attempt++) {
      const s = shuffleWithRng(chars, rng);
      if (s.join('') === chars.join('')) continue;
      if (mode === 'derange') {
        const hasFixed = s.some((c, i) => c === chars[i]);
        if (!hasFixed || attempt === 24) return s;
      } else {
        return s;
      }
    }
    return shuffleWithRng(chars, rng);
  }

  let generatedLevels = [];

  function generate() {
    const minLen = Math.max(4, Number($('#unMinLen', ws).value) || 6);
    const maxLen = Math.max(minLen, Number($('#unMaxLen', ws).value) || 9);
    const count = Math.max(1, Math.min(150, Number($('#unCount', ws).value) || 20));
    const minSub = Math.max(1, Number($('#unMinSub', ws).value) || 4);
    const maxSub = Math.max(minSub, Number($('#unMaxSub', ws).value) || 30);
    const pos = $('#unPos', ws).value;
    const adv = advToggle.checked;

    const subMinLen = adv ? Number($('#unSubMinLen', ws).value) || 3 : 3;
    const coreCap = adv ? Math.max(1, Number($('#unCoreCap', ws).value) || 8) : 8;
    const scrambleMode = adv ? $('#unScrambleMode', ws).value : 'derange';
    const seed = adv ? $('#unSeed', ws).value.trim() : '';
    const reqLetters = adv ? $('#unReq', ws).value.trim() : '';
    const excLetters = adv ? $('#unExc', ws).value.trim() : '';
    const requireDef = adv ? $('#unRequireDef', ws).checked : false;

    const pool = shuffleWithRng(
      ds.lemmas.filter((lm) => lm.length >= minLen && lm.length <= maxLen && matchesLetterFilters(lm, { pos, reqLetters, excLetters, requireDef })),
      makeRng(seed)
    );

    const rng = makeRng(seed ? `${seed}-scramble` : '');
    const levels = [];
    const pickedItems = [];

    for (const lm of pool) {
      if (levels.length >= count) break;
      const subs = findValidSubwords(lm.norm, subMinLen);
      if (subs.length < minSub || subs.length > maxSub) continue;

      const chars = Array.from(lm.norm);
      const scrambled = scrambleChars(chars, scrambleMode, rng);
      const coreTargets = subs.slice(0, coreCap);
      const bonusWords = subs.slice(coreCap);

      levels.push({
        level: levels.length + 1,
        mainWord: lm.word,
        norm: lm.norm,
        length: chars.length,
        scrambledLetters: scrambled,
        scrambledString: scrambled.join(''),
        partOfSpeech: lm.partOfSpeech || null,
        definition: lm.definition || null,
        subwordCount: subs.length,
        targetSubwords: coreTargets,
        bonusWords
      });
      pickedItems.push(lm);
    }

    generatedLevels = levels;
    setCurrentResults(pickedItems);
    $('#unExportBtn', ws).disabled = levels.length === 0;
    $('#unStatus', ws).textContent = `Generated ${levels.length} Unscramble levels from ${pool.length.toLocaleString()} candidate words.`;
    renderOutput();
  }

  function renderOutput() {
    const out = $('#unOutput', ws);
    if (generatedLevels.length === 0) {
      out.innerHTML = `<div class="notice">No levels matched your subword count constraints. Try lowering Min Subwords or raising Max Length.</div>`;
      return;
    }

    out.innerHTML = `
      <div class="two-col">
        <div class="panel">
          <h3 class="panel-title">Generated Levels (${generatedLevels.length})</h3>
          <div class="table-wrap" style="max-height:520px;overflow:auto">
            <table>
              <thead>
                <tr><th>#</th><th>Main Word</th><th>Scramble</th><th>Subwords</th><th>Action</th></tr>
              </thead>
              <tbody>
                ${generatedLevels.map((lv, idx) => `
                  <tr>
                    <td class="mono">${lv.level}</td>
                    <td class="armenian-serif"><strong>${esc(lv.mainWord)}</strong></td>
                    <td class="armenian-serif muted">${esc(lv.scrambledString)}</td>
                    <td class="mono">${lv.subwordCount}</td>
                    <td><button type="button" class="btn btn-ghost btn-sm un-play-btn" data-idx="${idx}">Test Play</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <h3 class="panel-title">Interactive Test Play</h3>
          <div id="unPlayArea"></div>
        </div>
      </div>
    `;

    $$('.un-play-btn', out).forEach((btn) => {
      btn.addEventListener('click', () => startTestPlay(generatedLevels[Number(btn.dataset.idx)]));
    });
    startTestPlay(generatedLevels[0]);
  }

  function startTestPlay(level) {
    const area = $('#unPlayArea', ws);
    if (!area || !level) return;

    const allValid = new Set([level.norm, ...level.targetSubwords.map(normalizeSearch), ...level.bonusWords.map(normalizeSearch)]);
    let tiles = level.scrambledLetters.map((ch, idx) => ({ id: idx, ch, used: false }));
    let placed = [];
    let found = new Set();
    let feedback = '';

    function drawPlay() {
      const solvedMain = found.has(level.norm);
      area.innerHTML = `
        <div class="toolbar" style="margin-bottom:8px">
          <span>Level <strong>#${level.level}</strong> — Found: <strong>${found.size} / ${allValid.size}</strong></span>
          <span>${solvedMain ? `<span class="badge badge-ok">Main Solved</span>` : `<span class="badge">Main: ${level.length} letters</span>`}</span>
        </div>
        <div class="unscramble-slots">
          ${placed.length > 0
            ? placed.map((id, idx) => `<button type="button" class="letter-tile-btn placed" data-slot="${idx}">${esc(tiles[id].ch)}</button>`).join('')
            : `<span class="muted" style="align-self:center;font-size:12px">Tap letters below to test level…</span>`}
        </div>
        <div class="unscramble-pool">
          ${tiles.map((t) => `<button type="button" class="letter-tile-btn" data-id="${t.id}" ${t.used ? 'disabled' : ''}>${esc(t.ch)}</button>`).join('')}
        </div>
        <div class="toolbar-group" style="justify-content:center;margin-top:10px">
          <button type="button" class="btn btn-secondary btn-sm" id="unPlayClear">Clear</button>
          <button type="button" class="btn btn-primary btn-sm" id="unPlaySubmit">Submit</button>
          <button type="button" class="btn btn-ghost btn-sm" id="unPlayReveal">Reveal All</button>
        </div>
        <div style="text-align:center;margin-top:8px;min-height:20px;font-size:12px">${feedback}</div>
        <div style="margin-top:10px;font-size:12px">
          <strong>Target Subwords (${level.targetSubwords.length}):</strong>
          <div style="margin-top:4px">${level.targetSubwords.map((w) => `<a class="badge ${found.has(normalizeSearch(w)) ? 'badge-ok' : ''} armenian-serif" href="${esc(nayiriSearchUrl(w))}" target="_blank" rel="noopener noreferrer" title="Search in Nayiri Dictionary" style="margin:2px">${esc(w)} ↗</a>`).join('')}</div>
        </div>
      `;

      $$('[data-id]', area).forEach((b) => b.addEventListener('click', () => {
        const id = Number(b.dataset.id);
        if (tiles[id].used) return;
        tiles[id].used = true;
        placed.push(id);
        feedback = '';
        drawPlay();
      }));
      $$('[data-slot]', area).forEach((b) => b.addEventListener('click', () => {
        const slot = Number(b.dataset.slot);
        const [id] = placed.splice(slot, 1);
        tiles[id].used = false;
        drawPlay();
      }));
      $('#unPlayClear', area).addEventListener('click', () => {
        placed.forEach((id) => { tiles[id].used = false; });
        placed = [];
        drawPlay();
      });
      $('#unPlaySubmit', area).addEventListener('click', () => {
        const w = normalizeSearch(placed.map((id) => tiles[id].ch).join(''));
        placed.forEach((id) => { tiles[id].used = false; });
        placed = [];
        if (allValid.has(w)) {
          found.add(w);
          feedback = `<span class="badge badge-ok">Accepted: ${esc(w)}</span>`;
        } else {
          feedback = `<span class="badge badge-err">Not a valid target word</span> <a class="btn btn-ghost btn-sm" href="${esc(nayiriSearchUrl(w))}" target="_blank" rel="noopener noreferrer" style="margin-left:6px">Search “${esc(w)}” in Nayiri ↗</a> <button type="button" class="btn btn-secondary btn-sm quick-add-word-btn" data-word="${esc(w)}" title="Tap to quick-add · Long-tap for details">+ Add</button>`;
        }
        drawPlay();
      });
      $('#unPlayReveal', area).addEventListener('click', () => {
        allValid.forEach((w) => found.add(w));
        feedback = `<span class="badge badge-warn">Main: <strong class="armenian-serif">${esc(level.mainWord)}</strong></span>`;
        drawPlay();
      });
    }

    drawPlay();
  }

  $('#unGenBtn', ws).addEventListener('click', generate);
  $('#unExportBtn', ws).addEventListener('click', () => {
    const payload = {
      game: 'unscramble',
      generatedAt: new Date().toISOString(),
      dataset: state.dataset,
      levelCount: generatedLevels.length,
      levels: generatedLevels
    };
    downloadTextFile('unscramble-levels.json', JSON.stringify(payload, null, 2), 'application/json');
  });

  generate();
}

// ==========================================
// 4. SPELLING QUIZ LEVEL LAB
// ==========================================
const SPELLING_PAIR_GROUPS = [
  { id: 'bp', label: 'բ / փ', pairs: [['բ', 'փ'], ['փ', 'բ']] },
  { id: 'dt', label: 'դ / թ', pairs: [['դ', 'թ'], ['թ', 'դ']] },
  { id: 'gq', label: 'գ / ք', pairs: [['գ', 'ք'], ['ք', 'գ']] },
  { id: 'dzts', label: 'ձ / ց', pairs: [['ձ', 'ց'], ['ց', 'ձ']] },
  { id: 'jch', label: 'ջ / չ', pairs: [['ջ', 'չ'], ['չ', 'ջ']] },
  { id: 'vw', label: 'վ / ւ', pairs: [['վ', 'ւ'], ['ւ', 'վ']] },
  { id: 'oo', label: 'ո / օ', pairs: [['ո', 'օ'], ['օ', 'ո']] },
  { id: 'ee', label: 'ե / է', pairs: [['ե', 'է'], ['է', 'ե']] }
];

export async function renderSpellingLab(ws, { state, posOptionsHtml, enhanceControls, setCurrentResults }) {
  const ds = await ensureLemmas(state.dataset);

  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Spelling Quiz Level Lab</h1>
        <p>Generate orthographic quiz packs with tricky Western Armenian distractors</p>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn btn-primary btn-sm" id="spGenBtn">Generate Quiz Pack</button>
        <button type="button" class="btn btn-secondary btn-sm" id="spExportBtn" disabled>Export Pack JSON</button>
      </div>
    </div>

    <div class="panel">
      <h3 class="panel-title">Core Quiz Settings</h3>
      <div class="form-grid">
        <div class="field">
          <label>Min Length</label>
          <input type="number" id="spMinLen" min="4" max="15" value="4" />
        </div>
        <div class="field">
          <label>Max Length</label>
          <input type="number" id="spMaxLen" min="4" max="20" value="11" />
        </div>
        <div class="field">
          <label>Question Count</label>
          <input type="number" id="spCount" min="1" max="500" value="30" />
        </div>
        <div class="field">
          <label>Options per Question</label>
          <select id="spChoices">
            <option value="2" selected>2 Choices (Classic Pair)</option>
            <option value="3">3 Choices (2 Distractors)</option>
            <option value="4">4 Choices (3 Distractors)</option>
          </select>
        </div>
        <div class="field">
          <label>Part of Speech</label>
          <select id="spPos">${posOptionsHtml()}</select>
        </div>
        <div class="field">
          <label>Deterministic Seed</label>
          <input type="text" id="spSeed" placeholder="Optional seed" />
        </div>
      </div>

      <div style="margin-top:12px">
        <label class="checkbox-label">
          <input type="checkbox" id="spAdvToggle" />
          <span>Enable Advanced Developer Options</span>
        </label>
      </div>

      <div id="spAdvBox" class="hidden" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
        <div style="margin-bottom:10px">
          <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px">Target Orthography Pairs</div>
          <div class="toolbar-group">
            ${SPELLING_PAIR_GROUPS.map((g) => `
              <label class="checkbox-label">
                <input type="checkbox" class="sp-pair-cb" value="${g.id}" checked />
                <span class="armenian-serif">${esc(g.label)}</span>
              </label>
            `).join('')}
          </div>
        </div>
        <div class="toolbar-group">
          <label class="checkbox-label">
            <input type="checkbox" id="spSkipVerbEnd" checked />
            <span>Skip Obvious Verb Endings (-ել, -իլ, -ալ)</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" id="spSkipUtyun" checked />
            <span>Skip -ութիւն Suffix</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" id="spSkipInitial" checked />
            <span>Skip Word-Initial վ/ւ, ե/է, ո/օ</span>
          </label>
          <label class="checkbox-label">
            <input type="checkbox" id="spRequireDef" />
            <span>Require Definition</span>
          </label>
        </div>
      </div>
    </div>

    <div id="spStatus" class="status-msg" style="margin-bottom:10px"></div>
    <div id="spOutput"></div>
  `;

  enhanceControls(ws);

  const advToggle = $('#spAdvToggle', ws);
  const advBox = $('#spAdvBox', ws);
  advToggle.addEventListener('change', () => {
    advBox.classList.toggle('hidden', !advToggle.checked);
  });

  const validSet = new Set(ds.lemmas.filter((lm) => lm.isSingleWord).map((lm) => lm.norm));
  let generatedQuestions = [];

  function generate() {
    const minLen = Math.max(4, Number($('#spMinLen', ws).value) || 4);
    const maxLen = Math.max(minLen, Number($('#spMaxLen', ws).value) || 11);
    const count = Math.max(1, Math.min(500, Number($('#spCount', ws).value) || 30));
    const choicesCount = Number($('#spChoices', ws).value) || 2;
    const pos = $('#spPos', ws).value;
    const seed = $('#spSeed', ws).value.trim();
    const adv = advToggle.checked;

    const enabledGroupIds = adv
      ? new Set($$('.sp-pair-cb:checked', ws).map((c) => c.value))
      : new Set(SPELLING_PAIR_GROUPS.map((g) => g.id));
    const activePairs = SPELLING_PAIR_GROUPS.filter((g) => enabledGroupIds.has(g.id)).flatMap((g) => g.pairs);

    const skipVerbEnd = adv ? $('#spSkipVerbEnd', ws).checked : true;
    const skipUtyun = adv ? $('#spSkipUtyun', ws).checked : true;
    const skipInitial = adv ? $('#spSkipInitial', ws).checked : true;
    const requireDef = adv ? $('#spRequireDef', ws).checked : false;

    const rng = makeRng(seed);
    const candidates = shuffleWithRng(
      ds.lemmas.filter((lm) => lm.length >= minLen && lm.length <= maxLen && matchesLetterFilters(lm, { pos, requireDef })),
      rng
    );

    const questions = [];
    const pickedItems = [];

    for (const lm of candidates) {
      if (questions.length >= count) break;
      if (activePairs.length === 0) break;

      const chars = Array.from(lm.norm);
      const len = chars.length;
      const distractors = new Map();

      chars.forEach((ch, idx) => {
        if (skipVerbEnd && lm.partOfSpeech === 'VERB' && idx >= len - 2) return;
        if (skipUtyun && lm.norm.endsWith('ութիւն') && idx >= len - 6) return;
        for (const [from, to] of activePairs) {
          if (ch !== from) continue;
          if (skipInitial && idx === 0 && (from === 'վ' || from === 'ւ' || from === 'ե' || from === 'է' || from === 'ո' || from === 'օ')) continue;
          const mutated = [...chars];
          mutated[idx] = to;
          const fake = mutated.join('');
          if (!validSet.has(fake) && !distractors.has(fake)) {
            distractors.set(fake, `${from} / ${to}`);
          }
        }
      });

      const neededDistractors = choicesCount - 1;
      if (distractors.size < neededDistractors) continue;

      const distEntries = shuffleWithRng(Array.from(distractors.entries()), rng).slice(0, neededDistractors);
      const options = shuffleWithRng([lm.norm, ...distEntries.map((d) => d[0])], rng);

      questions.push({
        question: questions.length + 1,
        correct: lm.word,
        norm: lm.norm,
        distractors: distEntries.map((d) => d[0]),
        focusPairs: Array.from(new Set(distEntries.map((d) => d[1]))),
        options,
        partOfSpeech: lm.partOfSpeech || null,
        definition: lm.definition || null
      });
      pickedItems.push(lm);
    }

    generatedQuestions = questions;
    setCurrentResults(pickedItems);
    $('#spExportBtn', ws).disabled = questions.length === 0;
    $('#spStatus', ws).textContent = `Generated ${questions.length} Spelling Quiz questions (${choicesCount} options each).`;
    renderOutput();
  }

  function renderOutput() {
    const out = $('#spOutput', ws);
    if (generatedQuestions.length === 0) {
      out.innerHTML = `<div class="notice">No valid questions matched those criteria. Enable more orthography pairs or lower options per question.</div>`;
      return;
    }

    out.innerHTML = `
      <div class="two-col">
        <div class="panel">
          <h3 class="panel-title">Generated Questions (${generatedQuestions.length})</h3>
          <div class="table-wrap" style="max-height:520px;overflow:auto">
            <table>
              <thead>
                <tr><th>#</th><th>Correct</th><th>Distractors</th><th>Pairs</th><th>Action</th></tr>
              </thead>
              <tbody>
                ${generatedQuestions.map((q, idx) => `
                  <tr>
                    <td class="mono">${q.question}</td>
                    <td class="armenian-serif"><strong>${esc(q.correct)}</strong></td>
                    <td class="armenian-serif muted">${q.distractors.map(esc).join(', ')}</td>
                    <td class="armenian-serif">${q.focusPairs.map(esc).join(', ')}</td>
                    <td><button type="button" class="btn btn-ghost btn-sm sp-play-btn" data-idx="${idx}">Test Play</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <h3 class="panel-title">Interactive Test Play</h3>
          <div id="spPlayArea"></div>
        </div>
      </div>
    `;

    $$('.sp-play-btn', out).forEach((btn) => {
      btn.addEventListener('click', () => startTestPlay(generatedQuestions[Number(btn.dataset.idx)]));
    });
    startTestPlay(generatedQuestions[0]);
  }

  function startTestPlay(q) {
    const area = $('#spPlayArea', ws);
    if (!area || !q) return;
    let chosen = null;

    function drawPlay() {
      area.innerHTML = `
        <div class="toolbar" style="margin-bottom:10px">
          <span>Question <strong>#${q.question}</strong></span>
          <span class="badge armenian-serif">${esc(q.focusPairs.join(', '))}</span>
        </div>
        <div class="spell-options">
          ${q.options.map((opt) => {
            let cls = '';
            if (chosen) {
              if (opt === q.norm) cls = 'correct';
              else if (opt === chosen) cls = 'wrong';
            }
            return `<button type="button" class="spell-card ${cls}" data-opt="${esc(opt)}">${esc(opt)}</button>`;
          }).join('')}
        </div>
        ${chosen ? `
          <div class="notice" style="margin-bottom:0;border-left-color:${chosen === q.norm ? 'var(--ok)' : 'var(--err)'}">
            <strong>${chosen === q.norm ? 'Correct!' : 'Incorrect.'}</strong>
            <a class="word-link armenian-serif" href="${esc(nayiriSearchUrl(q.correct))}" target="_blank" rel="noopener noreferrer" title="Search meaning in Nayiri Dictionary"><strong>${esc(q.correct)}</strong> ↗</a>
            ${q.definition ? ` — ${esc(q.definition)}` : ''}
          </div>
        ` : `<p class="muted" style="text-align:center;font-size:12px">Select the correctly spelled word.</p>`}
      `;

      $$('.spell-card', area).forEach((b) => {
        b.addEventListener('click', () => {
          if (chosen) return;
          chosen = b.dataset.opt;
          drawPlay();
        });
      });
    }

    drawPlay();
  }

  $('#spGenBtn', ws).addEventListener('click', generate);
  $('#spExportBtn', ws).addEventListener('click', () => {
    const payload = {
      game: 'spelling-quiz',
      generatedAt: new Date().toISOString(),
      dataset: state.dataset,
      questionCount: generatedQuestions.length,
      questions: generatedQuestions
    };
    downloadTextFile('spelling-levels.json', JSON.stringify(payload, null, 2), 'application/json');
  });

  generate();
}
