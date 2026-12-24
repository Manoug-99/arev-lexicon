import { nayiriSearchUrl, normalizeSearch } from './armenian.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Western Armenian on-screen keyboard (all 38 letters in 4 rows)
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

// ==========================================
// 1. WORDLE (3, 4, 5, 6, 7 letter choice)
// ==========================================
export async function renderWordleGame(ws, { api, state }) {
  let selectedLength = null;

  function renderLengthPicker() {
    ws.innerHTML = `
      <div class="page-header">
        <div><h1>Wordle</h1><p>Choose word length before starting</p></div>
      </div>
      <div class="game-container">
        <div class="panel" style="text-align:center">
          <h3 class="panel-title">Select Word Length</h3>
          <div class="toolbar-group" style="justify-content:center;margin:18px 0">
            ${[3, 4, 5, 6, 7].map((len) => `
              <button type="button" class="btn btn-secondary wd-len-btn" data-len="${len}" style="min-width:64px;height:48px;font-size:16px;font-weight:600">
                ${len} Letters
              </button>
            `).join('')}
          </div>
          <p class="muted" style="margin-bottom:0">Uses single-word entries from the active lexicon.</p>
        </div>
      </div>
    `;
    $$('.wd-len-btn', ws).forEach((btn) => {
      btn.addEventListener('click', () => startWithLength(Number(btn.dataset.len)));
    });
  }

  async function startWithLength(wordLength) {
    selectedLength = wordLength;
    ws.innerHTML = `<div class="page-header"><div><h1>Wordle</h1><p>Loading ${wordLength}-letter words…</p></div></div>`;

    const poolRes = await api('/api/search', {
      method: 'POST',
      body: JSON.stringify({ dataset: state.dataset, scope: 'lemmas', exactLength: wordLength, singleWordOnly: true, unlimited: true })
    });
    const pool = poolRes.results.filter((r) => Array.from(normalizeSearch(r.word)).length === wordLength);
    const validSet = new Set(pool.map((r) => normalizeSearch(r.word)));

    if (pool.length === 0) {
      ws.innerHTML = `
        <div class="page-header"><div><h1>Wordle</h1></div><button class="btn btn-secondary btn-sm" id="wdBackBtn">Choose Length</button></div>
        <div class="notice">No ${wordLength}-letter single words found in this dataset. Switch to Full Lexicon or pick another length.</div>
      `;
      $('#wdBackBtn', ws).addEventListener('click', renderLengthPicker);
      return;
    }

    let target = null;
    let guesses = [];
    let current = [];
    let status = 'playing';
    let keyStates = {};

    function newGame() {
      target = pool[Math.floor(Math.random() * pool.length)];
      guesses = [];
      current = [];
      status = 'playing';
      keyStates = {};
      draw();
    }

    function scoreGuess(guessChars, targetChars) {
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

    function submitGuess() {
      if (status !== 'playing') return;
      if (current.length !== wordLength) return showMsg(`Enter ${wordLength} Armenian letters.`);
      const word = current.join('');
      if (!validSet.has(word)) return showMsg(`Word not found in ${wordLength}-letter lexicon.`, word);

      const tChars = Array.from(normalizeSearch(target.word));
      const evals = scoreGuess(current, tChars);
      guesses.push({ chars: [...current], evals });

      const prio = { correct: 3, present: 2, absent: 1 };
      current.forEach((ch, idx) => {
        const next = evals[idx];
        if (!keyStates[ch] || prio[next] > prio[keyStates[ch]]) keyStates[ch] = next;
      });

      current = [];
      if (evals.every((e) => e === 'correct')) status = 'won';
      else if (guesses.length >= 6) status = 'lost';
      draw();
    }

    function pressKey(ch) {
      if (status !== 'playing') return;
      if (ch === 'BACK') {
        current.pop();
        draw();
      } else if (ch === 'ENTER') {
        submitGuess();
      } else if (current.length < wordLength) {
        current.push(ch);
        draw();
      }
    }

    function showMsg(msg, missingWord = '') {
      const el = $('#wdMsg', ws);
      if (!el) return;
      if (missingWord) {
        el.innerHTML = `${esc(msg)} <a class="btn btn-ghost btn-sm" href="${esc(nayiriSearchUrl(missingWord))}" target="_blank" rel="noopener noreferrer" style="margin-left:6px">Search “${esc(missingWord)}” in Nayiri ↗</a> <button type="button" class="btn btn-secondary btn-sm quick-add-word-btn" data-word="${esc(missingWord)}" title="Tap to quick-add · Long-tap for details">+ Add</button>`;
      } else {
        el.textContent = msg;
      }
    }

    function draw() {
      const rowsHtml = Array.from({ length: 6 }, (_, r) => {
        const g = guesses[r];
        const cells = Array.from({ length: wordLength }, (_, c) => {
          if (g) return `<div class="wordle-tile ${g.evals[c]}">${esc(g.chars[c])}</div>`;
          if (r === guesses.length && current[c]) return `<div class="wordle-tile filled">${esc(current[c])}</div>`;
          return `<div class="wordle-tile"></div>`;
        }).join('');
        return `<div class="wordle-row" style="--cols:${wordLength}">${cells}</div>`;
      }).join('');

      const banner = status === 'won'
        ? `<div class="notice" style="border-left-color:var(--ok)"><strong>Well done!</strong> Found <a class="word-link armenian-serif" href="${esc(nayiriSearchUrl(target.word))}" target="_blank" rel="noopener noreferrer" title="Search in Nayiri Dictionary"><strong>${esc(target.word)}</strong> ↗</a>${target.definition ? ` — ${esc(target.definition)}` : ''}</div>`
        : status === 'lost'
          ? `<div class="notice"><strong>Game Over.</strong> The word was <a class="word-link armenian-serif" href="${esc(nayiriSearchUrl(target.word))}" target="_blank" rel="noopener noreferrer" title="Search in Nayiri Dictionary"><strong>${esc(target.word)}</strong> ↗</a>${target.definition ? ` — ${esc(target.definition)}` : ''}</div>`
          : '';

      ws.innerHTML = `
        <div class="page-header">
          <div><h1>Wordle</h1><p>${selectedLength}-letter words (${pool.length.toLocaleString()} in pool)</p></div>
          <div class="toolbar-group">
            <button class="btn btn-secondary btn-sm" id="wdChangeLenBtn">Change Length</button>
            <button class="btn btn-primary btn-sm" id="wdNewBtn">New Word</button>
          </div>
        </div>
        <div class="game-container">
          ${banner}
          <div id="wdMsg" class="muted" style="text-align:center;min-height:20px"></div>
          <div class="wordle-board">${rowsHtml}</div>
          ${renderPhoneticKeyboard(keyStates, { includeActions: true })}
        </div>
      `;

      $('#wdNewBtn', ws).addEventListener('click', newGame);
      $('#wdChangeLenBtn', ws).addEventListener('click', renderLengthPicker);
      $$('.hy-key', ws).forEach((b) => b.addEventListener('click', () => pressKey(b.dataset.k)));
    }

    newGame();
  }

  renderLengthPicker();
}

// ==========================================
// 2. HANGMAN
// ==========================================
export async function renderHangmanGame(ws, { api, state }) {
  const res = await api(`/api/random?dataset=${state.dataset}&count=1&minLength=5&maxLength=10`);
  if (!res.results.length) {
    ws.innerHTML = `<div class="notice">Not enough words in active dataset.</div>`;
    return;
  }

  let target = res.results[0];
  let targetChars = Array.from(normalizeSearch(target.word));
  let guessed = new Set();
  let wrong = 0;
  const maxWrong = 7;

  async function nextWord() {
    const r = await api(`/api/random?dataset=${state.dataset}&count=1&minLength=5&maxLength=10`);
    target = r.results[0];
    targetChars = Array.from(normalizeSearch(target.word));
    guessed = new Set();
    wrong = 0;
    draw();
  }

  function guessLetter(ch) {
    if (guessed.has(ch) || wrong >= maxWrong || targetChars.every((c) => guessed.has(c))) return;
    guessed.add(ch);
    if (!targetChars.includes(ch)) wrong++;
    draw();
  }

  function draw() {
    const won = targetChars.every((c) => guessed.has(c));
    const lost = wrong >= maxWrong;

    const slotsHtml = targetChars.map((c) =>
      `<div class="hangman-slot">${guessed.has(c) || lost ? esc(c) : ''}</div>`
    ).join('');

    const keyStates = {};
    const disabledSet = new Set();
    for (const row of PHONETIC_ROWS) {
      for (const ch of row) {
        if (guessed.has(ch)) {
          keyStates[ch] = targetChars.includes(ch) ? 'correct' : 'absent';
          disabledSet.add(ch);
        } else if (won || lost) {
          disabledSet.add(ch);
        }
      }
    }

    ws.innerHTML = `
      <div class="page-header">
        <div><h1>Hangman</h1><p>Guess the Western Armenian word before 7 wrong letters</p></div>
        <button class="btn btn-primary btn-sm" id="hmNewBtn">New Word</button>
      </div>
      <div class="game-container">
        <div class="panel" style="text-align:center">
          <div class="toolbar">
            <span>Wrong guesses: <strong>${wrong} / ${maxWrong}</strong></span>
            <span>Grammar: <span class="badge">${esc(target.partOfSpeech || '—')}</span></span>
          </div>
          ${won ? `<div class="notice" style="border-left-color:var(--ok)"><strong>You Won!</strong> <a class="word-link armenian-serif" href="${esc(nayiriSearchUrl(target.word))}" target="_blank" rel="noopener noreferrer" title="Search in Nayiri Dictionary"><strong>${esc(target.word)}</strong> ↗</a> ${target.definition ? `— ${esc(target.definition)}` : ''}</div>` : ''}
          ${lost ? `<div class="notice"><strong>Game Over!</strong> Word: <a class="word-link armenian-serif" href="${esc(nayiriSearchUrl(target.word))}" target="_blank" rel="noopener noreferrer" title="Search in Nayiri Dictionary"><strong>${esc(target.word)}</strong> ↗</a> ${target.definition ? `— ${esc(target.definition)}` : ''}</div>` : ''}
          <div class="hangman-word">${slotsHtml}</div>
          ${renderPhoneticKeyboard(keyStates, { disabledSet })}
        </div>
      </div>
    `;

    $('#hmNewBtn', ws).addEventListener('click', nextWord);
    $$('.hy-key', ws).forEach((b) => b.addEventListener('click', () => guessLetter(b.dataset.k)));
  }

  draw();
}

// ==========================================
// 3. UNSCRAMBLE (Unified clickable-tile subwords + main word)
// ==========================================
export async function renderUnscrambleGame(ws, { api, state }) {
  let target = null;
  let tiles = []; // [{ id, ch, used }]
  let placed = []; // tile ids in order
  let validSubwords = [];
  let foundWords = new Set();
  let solvedMain = false;
  let feedback = '';

  function shuffle(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  async function loadRound() {
    ws.innerHTML = `<div class="page-header"><div><h1>Unscramble</h1><p>Finding a long word with subwords…</p></div></div>`;

    // Try up to 10 random long words (7-9 letters) to ensure rich subwords
    for (let attempt = 0; attempt < 10; attempt++) {
      const rnd = await api(`/api/random?dataset=${state.dataset}&count=1&minLength=7&maxLength=9`);
      if (!rnd.results.length) break;
      const candidate = rnd.results[0];
      const subRes = await api('/api/subwords', {
        method: 'POST',
        body: JSON.stringify({ dataset: state.dataset, scope: 'lemmas', word: candidate.word, minLength: 3, maxLength: 8, contiguousOnly: false })
      });
      if (subRes.results.length >= 3 || attempt === 9) {
        target = candidate;
        const chars = Array.from(normalizeSearch(target.word));
        let shuffled = shuffle(chars);
        if (shuffled.join('') === chars.join('')) shuffled = shuffle(chars);
        tiles = shuffled.map((ch, idx) => ({ id: idx, ch, used: false }));
        placed = [];
        validSubwords = subRes.results.map((r) => normalizeSearch(r.word));
        foundWords = new Set();
        solvedMain = false;
        feedback = '';
        draw();
        return;
      }
    }
    ws.innerHTML = `<div class="notice">Not enough long words in active dataset. Switch to Full Lexicon.</div>`;
  }

  function clickPoolTile(id) {
    const t = tiles[id];
    if (!t || t.used) return;
    t.used = true;
    placed.push(id);
    feedback = '';
    draw();
  }

  function clickPlacedSlot(slotIdx) {
    const id = placed[slotIdx];
    if (id === undefined) return;
    tiles[id].used = false;
    placed.splice(slotIdx, 1);
    feedback = '';
    draw();
  }

  function clearPlaced() {
    placed.forEach((id) => { tiles[id].used = false; });
    placed = [];
    draw();
  }

  function submitCurrent() {
    const word = placed.map((id) => tiles[id].ch).join('');
    if (word.length < 3) {
      feedback = `<span class="badge badge-warn">Select at least 3 letters.</span>`;
      draw();
      return;
    }
    const mainNorm = normalizeSearch(target.word);
    if (word === mainNorm) {
      solvedMain = true;
      foundWords.add(word);
      feedback = `<span class="badge badge-ok">Main Word Solved: <strong class="armenian-serif">${esc(target.word)}</strong></span>`;
      clearPlaced();
      return;
    }
    if (validSubwords.includes(word)) {
      if (foundWords.has(word)) {
        feedback = `<span class="badge badge-warn">Already found: ${esc(word)}</span>`;
      } else {
        foundWords.add(word);
        feedback = `<span class="badge badge-ok">Found subword: ${esc(word)}</span>`;
      }
      clearPlaced();
      return;
    }
    feedback = `<span class="badge badge-err">Not a valid lexicon word from these letters.</span> <a class="btn btn-ghost btn-sm" href="${esc(nayiriSearchUrl(word))}" target="_blank" rel="noopener noreferrer" style="margin-left:6px">Search “${esc(word)}” in Nayiri ↗</a> <button type="button" class="btn btn-secondary btn-sm quick-add-word-btn" data-word="${esc(word)}" title="Tap to quick-add · Long-tap for details">+ Add</button>`;
    draw();
  }

  function draw() {
    const totalPossible = validSubwords.length + 1;
    const subFoundList = Array.from(foundWords).filter((w) => w !== normalizeSearch(target.word));

    ws.innerHTML = `
      <div class="page-header">
        <div><h1>Unscramble</h1><p>Tap the scrambled letters to form valid subwords and find the full ${tiles.length}-letter main word</p></div>
        <button class="btn btn-primary btn-sm" id="unNewBtn">New Word</button>
      </div>
      <div class="game-container">
        <div class="panel">
          <div class="toolbar">
            <span>Found: <strong>${foundWords.size} / ${totalPossible}</strong></span>
            <span>Main Word (${tiles.length} letters): ${solvedMain ? `<span class="badge badge-ok armenian-serif">${esc(target.word)}</span>` : `<span class="badge">Locked</span>`}</span>
          </div>

          <div class="unscramble-slots" id="unSlots">
            ${placed.length > 0
              ? placed.map((id, idx) => `<button type="button" class="letter-tile-btn placed" data-slot="${idx}">${esc(tiles[id].ch)}</button>`).join('')
              : `<span class="muted" style="align-self:center">Tap letters below to build a word…</span>`}
          </div>

          <div class="unscramble-pool" id="unPool">
            ${tiles.map((t) => `<button type="button" class="letter-tile-btn" data-id="${t.id}" ${t.used ? 'disabled' : ''}>${esc(t.ch)}</button>`).join('')}
          </div>

          <div class="toolbar-group" style="justify-content:center;margin-top:10px">
            <button type="button" class="btn btn-secondary btn-sm" id="unClearBtn">Clear</button>
            <button type="button" class="btn btn-secondary btn-sm" id="unShuffleBtn">Shuffle</button>
            <button type="button" class="btn btn-primary" id="unSubmitBtn">Submit Word</button>
            <button type="button" class="btn btn-ghost btn-sm" id="unRevealBtn">Reveal Main</button>
          </div>

          <div style="text-align:center;margin-top:10px;min-height:22px">${feedback}</div>

          ${solvedMain && target.definition ? `<div class="notice" style="margin-top:12px;margin-bottom:0"><a class="word-link armenian-serif" href="${esc(nayiriSearchUrl(target.word))}" target="_blank" rel="noopener noreferrer" title="Search in Nayiri Dictionary"><strong>${esc(target.word)}</strong> ↗</a> — ${esc(target.definition)}</div>` : ''}

          <div style="margin-top:14px">
            <strong>Discovered Words (${foundWords.size}):</strong> <span class="muted" style="font-size:12px">(Click any word for Nayiri)</span>
            <div style="margin-top:6px">
              ${solvedMain ? `<a class="badge badge-accent armenian-serif" href="${esc(nayiriSearchUrl(target.word))}" target="_blank" rel="noopener noreferrer" title="Search in Nayiri Dictionary" style="margin:2px">${esc(target.word)} ★ ↗</a>` : ''}
              ${subFoundList.map((w) => `<a class="badge badge-ok armenian-serif" href="${esc(nayiriSearchUrl(w))}" target="_blank" rel="noopener noreferrer" title="Search in Nayiri Dictionary" style="margin:2px">${esc(w)} ↗</a>`).join('')}
              ${foundWords.size === 0 ? '<span class="muted">None yet</span>' : ''}
            </div>
          </div>
        </div>
      </div>
    `;

    $('#unNewBtn', ws).addEventListener('click', loadRound);
    $('#unClearBtn', ws).addEventListener('click', clearPlaced);
    $('#unSubmitBtn', ws).addEventListener('click', submitCurrent);
    $('#unShuffleBtn', ws).addEventListener('click', () => {
      clearPlaced();
      tiles = shuffle(tiles).map((t, idx) => ({ ...t, id: idx, used: false }));
      draw();
    });
    $('#unRevealBtn', ws).addEventListener('click', () => {
      solvedMain = true;
      foundWords.add(normalizeSearch(target.word));
      feedback = `<span class="badge badge-warn">Main Word: <strong class="armenian-serif">${esc(target.word)}</strong></span>`;
      draw();
    });

    $$('[data-id]', ws).forEach((b) => b.addEventListener('click', () => clickPoolTile(Number(b.dataset.id))));
    $$('[data-slot]', ws).forEach((b) => b.addEventListener('click', () => clickPlacedSlot(Number(b.dataset.slot))));
  }

  await loadRound();
}

// ==========================================
// 4. SPELLING QUIZ (Tricky Western Armenian orthography only)
// ==========================================
const TRICKY_PAIRS = [
  ['բ', 'փ'], ['փ', 'բ'],
  ['դ', 'թ'], ['թ', 'դ'],
  ['գ', 'ք'], ['ք', 'գ'],
  ['ձ', 'ց'], ['ց', 'ձ'],
  ['ջ', 'չ'], ['չ', 'ջ'],
  ['վ', 'ւ'], ['ւ', 'վ'],
  ['ո', 'օ'], ['օ', 'ո'],
  ['ե', 'է'], ['է', 'ե']
];

function isTrickyPosition(chars, idx, from, partOfSpeech) {
  const len = chars.length;
  // Never mutate obvious verb infinitive endings (-ել, -իլ, -ալ)
  if (partOfSpeech === 'VERB' && idx >= len - 2) return false;
  // Never mutate obvious -ութիւն noun suffix
  const word = chars.join('');
  if (word.endsWith('ութիւն') && idx >= len - 6) return false;
  // Never test ւ/վ, ե/է, ո/օ at word start (initial position is phonetically distinct, not tricky)
  if (idx === 0 && (from === 'վ' || from === 'ւ' || from === 'ե' || from === 'է' || from === 'ո' || from === 'օ')) {
    return false;
  }
  return true;
}

export async function renderSpellingGame(ws, { api, state }) {
  ws.innerHTML = `<div class="page-header"><div><h1>Spelling Quiz</h1><p>Preparing tricky Western Armenian spelling questions…</p></div></div>`;

  const poolRes = await api('/api/search', {
    method: 'POST',
    body: JSON.stringify({ dataset: state.dataset, scope: 'lemmas', minLength: 4, maxLength: 10, singleWordOnly: true, unlimited: true })
  });
  const validSet = new Set(poolRes.results.map((r) => normalizeSearch(r.word)));

  let score = 0;
  let streak = 0;
  let totalPlayed = 0;
  let question = null;
  let answered = null;

  function makeQuestion() {
    for (let attempt = 0; attempt < 250; attempt++) {
      const item = poolRes.results[Math.floor(Math.random() * poolRes.results.length)];
      const chars = Array.from(normalizeSearch(item.word));
      const candidates = [];

      chars.forEach((ch, idx) => {
        for (const [from, to] of TRICKY_PAIRS) {
          if (ch === from && isTrickyPosition(chars, idx, from, item.partOfSpeech)) {
            const mutated = [...chars];
            mutated[idx] = to;
            const fake = mutated.join('');
            if (!validSet.has(fake)) {
              candidates.push({ fake, pairLabel: `${from} / ${to}` });
            }
          }
        }
      });

      if (candidates.length > 0) {
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        const flip = Math.random() < 0.5;
        question = {
          correct: normalizeSearch(item.word),
          definition: item.definition,
          partOfSpeech: item.partOfSpeech,
          pairLabel: pick.pairLabel,
          options: flip ? [normalizeSearch(item.word), pick.fake] : [pick.fake, normalizeSearch(item.word)]
        };
        answered = null;
        draw();
        return;
      }
    }
    ws.innerHTML = `<div class="notice">Could not generate spelling pairs from the current dataset. Switch to Full Lexicon.</div>`;
  }

  function choose(opt) {
    if (answered) return;
    answered = opt;
    totalPlayed++;
    if (opt === question.correct) {
      score++;
      streak++;
    } else {
      streak = 0;
    }
    draw();
  }

  function draw() {
    ws.innerHTML = `
      <div class="page-header">
        <div><h1>Spelling Quiz</h1><p>Tricky Western Armenian orthography (${esc(question.pairLabel)})</p></div>
        <button class="btn btn-primary btn-sm" id="spNextBtn">Next Question</button>
      </div>
      <div class="game-container">
        <div class="stats-grid">
          <div class="stat-card"><div class="stat-label">Score</div><div class="stat-value">${score} / ${totalPlayed}</div></div>
          <div class="stat-card"><div class="stat-label">Streak</div><div class="stat-value">${streak}</div></div>
          <div class="stat-card"><div class="stat-label">Focus Pair</div><div class="stat-value armenian-serif">${esc(question.pairLabel)}</div></div>
        </div>

        <div class="panel">
          <p class="muted" style="text-align:center;margin-top:0">Which spelling is correct? <span class="badge">${esc(question.partOfSpeech || '—')}</span></p>
          <div class="spell-options">
            ${question.options.map((opt) => {
              let cls = '';
              if (answered) {
                if (opt === question.correct) cls = 'correct';
                else if (opt === answered) cls = 'wrong';
              }
              return `<button type="button" class="spell-card ${cls}" data-opt="${esc(opt)}">${esc(opt)}</button>`;
            }).join('')}
          </div>
          ${answered ? `
            <div class="notice" style="margin-bottom:0;border-left-color:${answered === question.correct ? 'var(--ok)' : 'var(--err)'}">
              <strong>${answered === question.correct ? 'Correct!' : 'Incorrect.'}</strong>
              <a class="word-link armenian-serif" href="${esc(nayiriSearchUrl(question.correct))}" target="_blank" rel="noopener noreferrer" title="Search meaning in Nayiri Dictionary"><strong>${esc(question.correct)}</strong> ↗</a>
              ${question.definition ? ` — ${esc(question.definition)}` : ''}
            </div>
          ` : ''}
        </div>
      </div>
    `;

    $('#spNextBtn', ws).addEventListener('click', makeQuestion);
    $$('.spell-card', ws).forEach((b) => b.addEventListener('click', () => choose(b.dataset.opt)));
  }

  makeQuestion();
}
