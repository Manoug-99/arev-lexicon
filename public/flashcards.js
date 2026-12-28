import { charLength, nayiriSearchUrl, normalizeSearch } from './armenian.js';
import { downloadTextFile } from './exporter.js';
import { ensureLemmas, getAdminOverrides, mergeOverrides, saveAdminOverrides } from './staticEngine.js';

const SESSION_KEY = 'arev_flashcards_session_v1';

const $ = (sel, root = document) => root.querySelector(sel);

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showLocalToast(message) {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'toast-msg';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  }, 2400);
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToUtf8(b64) {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

function loadSavedSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.queue)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveSession(session) {
  if (!session) {
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function parseWordList(rawText, { dedup = true, skipExisting = true, existingNorms = new Set() } = {}) {
  const tokens = String(rawText || '')
    .trim()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const seen = new Set();
  const items = [];
  let dupCount = 0;
  let existingCount = 0;

  for (const word of tokens) {
    const norm = normalizeSearch(word);
    if (!norm) continue;
    if (dedup && seen.has(norm)) {
      dupCount += 1;
      continue;
    }
    seen.add(norm);
    const inLexicon = existingNorms.has(norm);
    if (inLexicon) existingCount += 1;
    if (skipExisting && inLexicon) continue;
    items.push({ word, norm, inLexicon });
  }

  return {
    totalTokens: tokens.length,
    dupCount,
    existingCount,
    items
  };
}

export async function renderFlashcards(ws, { state, posOptionsHtml, enhanceControls }) {
  const ds = await ensureLemmas(state.dataset);
  const existingNorms = new Set(ds.lemmas.map((lm) => lm.norm));

  const addWordLocally = (word, { partOfSpeech = null, definition = null } = {}) => {
    const clean = String(word || '').trim();
    if (!clean) return null;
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
    existingNorms.add(normalizeSearch(clean));
    delete state.statsCache[state.dataset];
    return id;
  };

  const removeAddedWordLocally = (lemmaId) => {
    if (!lemmaId) return;
    const nextOv = getAdminOverrides();
    nextOv.added = nextOv.added.filter((a) => a.lemmaId !== lemmaId);
    saveAdminOverrides(nextOv);
    delete state.statsCache[state.dataset];
  };

  let session = loadSavedSession();
  let mode = session && session.active ? 'session' : session && session.stopped ? 'summary' : 'setup';
  let keyListener = null;

  const cleanupListeners = () => {
    if (keyListener) {
      document.removeEventListener('keydown', keyListener);
      keyListener = null;
    }
  };

  const renderSetup = () => {
    cleanupListeners();
    const ov = getAdminOverrides();
    const pendingCount = ov.added.length + Object.keys(ov.edited).length + ov.deleted.length;
    const saved = loadSavedSession();
    const draftText = localStorage.getItem('arev_flashcards_draft_v1') || '';

    ws.innerHTML = `
      <div class="fc-page">
        <div class="page-header fc-header">
          <div>
            <h1>Flashcard Review</h1>
            <p>Paste words (one per line or space-separated), swipe to add to dictionary, and check Nayiri.</p>
          </div>
        </div>

        ${saved && saved.queue?.length ? `
          <div class="panel fc-resume-banner">
            <div class="fc-resume-info">
              <strong>Saved session</strong>
              <span class="muted">${saved.index} / ${saved.queue.length} reviewed · ${saved.added.length} added · ${saved.skipped.length} skipped</span>
            </div>
            <div class="fc-resume-actions">
              <button type="button" class="btn btn-primary btn-sm" id="fcResumeSavedBtn">Resume</button>
              <button type="button" class="btn btn-ghost btn-sm" id="fcDiscardSavedBtn">Discard</button>
            </div>
          </div>
        ` : ''}

        <div class="panel fc-setup-panel">
          <div class="field">
            <label for="fcInput">Word List (one word per line or separated by spaces)</label>
            <textarea id="fcInput" class="armenian-serif fc-textarea" rows="7" placeholder="արեւ&#10;լուսին&#10;ծով երկինք սար">${esc(draftText)}</textarea>
          </div>

          <div class="fc-file-row">
            <label class="btn btn-secondary btn-sm fc-file-label">
              Import .txt
              <input type="file" id="fcFileInput" accept=".txt,.csv,text/plain" hidden />
            </label>
            <button type="button" class="btn btn-ghost btn-sm" id="fcClearInputBtn">Clear</button>
            <span class="muted fc-parse-summary" id="fcParseSummary">0 words ready</span>
          </div>

          <div class="fc-options-row">
            <label class="checkbox-label"><input type="checkbox" id="fcOptDedup" checked /> <span>Remove duplicates</span></label>
            <label class="checkbox-label"><input type="checkbox" id="fcOptSkipExisting" checked /> <span>Skip words already in lexicon</span></label>
          </div>

          <button type="button" class="btn btn-primary fc-start-btn" id="fcStartBtn" disabled>
            Start Flashcard Session
          </button>
        </div>

        ${pendingCount > 0 ? `
          <div class="panel fc-pending-panel">
            <div class="fc-pending-row">
              <div>
                <strong>${pendingCount} local change${pendingCount === 1 ? '' : 's'}</strong>
                <div class="muted" style="font-size:12px">Saved locally in this browser — ready to upload</div>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" id="fcSetupGoSummaryBtn">Upload / View</button>
            </div>
          </div>
        ` : ''}
      </div>
    `;

    const inputEl = $('#fcInput', ws);
    const dedupEl = $('#fcOptDedup', ws);
    const skipExistingEl = $('#fcOptSkipExisting', ws);
    const summaryEl = $('#fcParseSummary', ws);
    const startBtn = $('#fcStartBtn', ws);

    const updateParsePreview = () => {
      const val = inputEl.value;
      localStorage.setItem('arev_flashcards_draft_v1', val);
      const parsed = parseWordList(val, {
        dedup: dedupEl.checked,
        skipExisting: skipExistingEl.checked,
        existingNorms
      });
      if (parsed.totalTokens === 0) {
        summaryEl.textContent = '0 words ready';
        startBtn.disabled = true;
        startBtn.textContent = 'Start Flashcard Session';
      } else {
        const parts = [`${parsed.items.length} to review`];
        if (parsed.existingCount > 0) parts.push(`${parsed.existingCount} in lexicon`);
        if (parsed.dupCount > 0) parts.push(`${parsed.dupCount} duplicates`);
        summaryEl.textContent = parts.join(' · ');
        startBtn.disabled = parsed.items.length === 0;
        startBtn.textContent = parsed.items.length > 0
          ? `Start Flashcards (${parsed.items.length})`
          : 'All words already in lexicon';
      }
      return parsed;
    };

    inputEl.addEventListener('input', updateParsePreview);
    dedupEl.addEventListener('change', updateParsePreview);
    skipExistingEl.addEventListener('change', updateParsePreview);
    updateParsePreview();

    $('#fcClearInputBtn', ws).addEventListener('click', () => {
      inputEl.value = '';
      updateParsePreview();
      inputEl.focus();
    });

    $('#fcFileInput', ws).addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      inputEl.value = inputEl.value.trim() ? `${inputEl.value.trim()}\n${text}` : text;
      updateParsePreview();
      e.target.value = '';
    });

    $('#fcResumeSavedBtn', ws)?.addEventListener('click', () => {
      session = loadSavedSession();
      if (!session) return;
      session.active = session.index < session.queue.length;
      session.stopped = !session.active;
      saveSession(session);
      mode = session.active ? 'session' : 'summary';
      render();
    });

    $('#fcDiscardSavedBtn', ws)?.addEventListener('click', () => {
      saveSession(null);
      renderSetup();
    });

    $('#fcSetupGoSummaryBtn', ws)?.addEventListener('click', () => {
      session = {
        queue: [],
        index: 0,
        added: [],
        skipped: [],
        history: [],
        active: false,
        stopped: true
      };
      mode = 'summary';
      render();
    });

    startBtn.addEventListener('click', () => {
      const parsed = updateParsePreview();
      if (!parsed.items.length) return;
      session = {
        queue: parsed.items,
        index: 0,
        added: [],
        skipped: [],
        history: [],
        active: true,
        stopped: false,
        startedAt: Date.now()
      };
      saveSession(session);
      mode = 'session';
      render();
    });
  };

  const renderSession = () => {
    cleanupListeners();
    if (!session || session.index >= session.queue.length) {
      if (session) {
        session.active = false;
        session.stopped = true;
        saveSession(session);
      }
      mode = 'summary';
      renderSummary();
      return;
    }

    const total = session.queue.length;
    const current = session.queue[session.index];
    const next = session.queue[session.index + 1] || null;
    const pct = Math.round((session.index / total) * 100);
    const inLexiconNow = current.inLexicon || existingNorms.has(current.norm);

    ws.innerHTML = `
      <div class="fc-page fc-session-page">
        <div class="fc-session-topbar">
          <div class="fc-session-counts">
            <span class="fc-counter"><strong>${session.index + 1}</strong> / ${total}</span>
            <span class="badge badge-ok">+${session.added.length} added</span>
            <span class="badge">${session.skipped.length} skipped</span>
          </div>
          <button type="button" class="btn btn-secondary btn-sm fc-stop-btn" id="fcStopBtn">Stop Session</button>
        </div>

        <div class="fc-progress-track">
          <div class="fc-progress-fill" style="width:${pct}%"></div>
        </div>

        <div class="fc-stage" id="fcStage">
          ${next ? `
            <div class="fc-card fc-card-next" aria-hidden="true">
              <div class="fc-word armenian-serif">${esc(next.word)}</div>
            </div>
          ` : ''}

          <div class="fc-card fc-card-active" id="fcActiveCard">
            <div class="fc-stamp fc-stamp-add" id="fcStampAdd">ADD ✓</div>
            <div class="fc-stamp fc-stamp-skip" id="fcStampSkip">SKIP ✕</div>

            <div class="fc-card-top">
              <span class="badge ${inLexiconNow ? 'badge-warn' : 'badge-ok'}">
                ${inLexiconNow ? 'Already in lexicon' : 'New word'}
              </span>
              <span class="muted mono" style="font-size:12px">${charLength(current.word)} chars</span>
            </div>

            <div class="fc-card-center">
              <div class="fc-word armenian-serif">${esc(current.word)}</div>
              <a
                class="btn btn-secondary fc-nayiri-btn"
                id="fcNayiriLink"
                href="${esc(nayiriSearchUrl(current.word))}"
                target="_blank"
                rel="noopener noreferrer"
              >
                View in Nayiri Dictionary ↗
              </a>
            </div>

            <div class="fc-card-meta">
              <button type="button" class="fc-meta-toggle" id="fcMetaToggle">+ Optional grammar &amp; meaning</button>
              <div class="fc-meta-fields hidden" id="fcMetaFields">
                <select id="fcCardPos" aria-label="Grammar (Part of Speech)">
                  ${posOptionsHtml('')}
                </select>
                <input type="text" id="fcCardDef" placeholder="Optional definition / gloss…" autocomplete="off" />
              </div>
            </div>
          </div>
        </div>

        <div class="fc-swipe-hint muted">
          ← Swipe left to skip · Swipe right to add →
        </div>

        <div class="fc-action-bar">
          <button type="button" class="btn fc-btn-skip" id="fcSkipBtn" aria-label="Skip word">
            <span class="fc-btn-icon">✕</span>
            <span>Skip</span>
          </button>
          <button type="button" class="btn btn-secondary fc-btn-undo" id="fcUndoBtn" ${session.history.length === 0 ? 'disabled' : ''} aria-label="Undo last card">
            <span class="fc-btn-icon">↶</span>
            <span>Undo</span>
          </button>
          <button type="button" class="btn fc-btn-add" id="fcAddBtn" aria-label="Add word to dictionary">
            <span class="fc-btn-icon">✓</span>
            <span>Add</span>
          </button>
        </div>
      </div>
    `;

    if (enhanceControls) enhanceControls(ws);

    const card = $('#fcActiveCard', ws);
    const stampAdd = $('#fcStampAdd', ws);
    const stampSkip = $('#fcStampSkip', ws);
    const metaToggle = $('#fcMetaToggle', ws);
    const metaFields = $('#fcMetaFields', ws);
    let animating = false;

    metaToggle.addEventListener('click', () => {
      const hidden = metaFields.classList.toggle('hidden');
      metaToggle.textContent = hidden ? '+ Optional grammar & meaning' : '− Hide grammar & meaning';
    });

    const commitAction = (action) => {
      if (animating) return;
      animating = true;

      if (action === 'add') {
        const pos = $('#fcCardPos', ws)?.value || null;
        const def = $('#fcCardDef', ws)?.value.trim() || null;
        const lemmaId = addWordLocally(current.word, { partOfSpeech: pos, definition: def });
        session.added.push({ word: current.word, lemmaId, partOfSpeech: pos, definition: def });
        session.history.push({ action: 'add', index: session.index, lemmaId });
      } else {
        session.skipped.push({ word: current.word });
        session.history.push({ action: 'skip', index: session.index });
      }

      session.index += 1;
      if (session.index >= session.queue.length) {
        session.active = false;
        session.stopped = true;
      }
      saveSession(session);

      card.style.transition = 'transform 0.22s ease-out, opacity 0.22s ease-out';
      const dir = action === 'add' ? 1 : -1;
      card.style.transform = `translateX(${dir * 120}%) rotate(${dir * 14}deg)`;
      card.style.opacity = '0';

      setTimeout(() => {
        renderSession();
      }, 190);
    };

    const undoLast = () => {
      if (animating || !session.history.length) return;
      const last = session.history.pop();
      if (last.action === 'add') {
        session.added.pop();
        removeAddedWordLocally(last.lemmaId);
        showLocalToast('Undid last add');
      } else {
        session.skipped.pop();
      }
      session.index = last.index;
      session.active = true;
      session.stopped = false;
      saveSession(session);
      renderSession();
    };

    $('#fcAddBtn', ws).addEventListener('click', () => commitAction('add'));
    $('#fcSkipBtn', ws).addEventListener('click', () => commitAction('skip'));
    $('#fcUndoBtn', ws).addEventListener('click', undoLast);

    $('#fcStopBtn', ws).addEventListener('click', () => {
      session.active = false;
      session.stopped = true;
      saveSession(session);
      mode = 'summary';
      render();
    });

    // Touch / Pointer swipe gesture handling
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let currentDx = 0;
    let lockedAxis = null; // 'x' | 'y' | null

    card.addEventListener('pointerdown', (e) => {
      if (animating) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (e.target.closest('a, button, input, select, textarea, .custom-select-wrap')) return;
      dragging = true;
      lockedAxis = null;
      startX = e.clientX;
      startY = e.clientY;
      currentDx = 0;
      card.style.transition = 'none';
      try { card.setPointerCapture(e.pointerId); } catch {}
    });

    card.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      if (!lockedAxis) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        lockedAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      }
      if (lockedAxis === 'y') return;

      currentDx = dx;
      const rot = Math.max(-14, Math.min(14, dx * 0.045));
      card.style.transform = `translateX(${dx}px) rotate(${rot}deg)`;

      const progress = Math.min(1, Math.abs(dx) / 90);
      if (dx > 0) {
        stampAdd.style.opacity = String(progress);
        stampSkip.style.opacity = '0';
        card.style.borderColor = `rgba(88, 166, 116, ${0.3 + progress * 0.7})`;
      } else if (dx < 0) {
        stampSkip.style.opacity = String(progress);
        stampAdd.style.opacity = '0';
        card.style.borderColor = `rgba(224, 108, 117, ${0.3 + progress * 0.7})`;
      } else {
        stampAdd.style.opacity = '0';
        stampSkip.style.opacity = '0';
        card.style.borderColor = '';
      }
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      const threshold = Math.min(95, card.offsetWidth * 0.28);
      if (lockedAxis === 'x' && currentDx >= threshold) {
        commitAction('add');
      } else if (lockedAxis === 'x' && currentDx <= -threshold) {
        commitAction('skip');
      } else {
        card.style.transition = 'transform 0.2s ease-out, border-color 0.2s ease-out';
        card.style.transform = '';
        card.style.borderColor = '';
        stampAdd.style.opacity = '0';
        stampSkip.style.opacity = '0';
      }
      currentDx = 0;
      lockedAxis = null;
    };

    card.addEventListener('pointerup', endDrag);
    card.addEventListener('pointercancel', endDrag);

    // Keyboard shortcuts on desktop
    keyListener = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault();
        commitAction('add');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        commitAction('skip');
      } else if (e.key === 'z' || e.key === 'Backspace') {
        e.preventDefault();
        undoLast();
      } else if (e.key === 'n') {
        e.preventDefault();
        window.open(nayiriSearchUrl(current.word), '_blank', 'noopener,noreferrer');
      }
    };
    document.addEventListener('keydown', keyListener);
  };

  const renderSummary = () => {
    cleanupListeners();
    const s = session || { queue: [], index: 0, added: [], skipped: [] };
    const total = s.queue.length;
    const reviewed = s.index;
    const remaining = Math.max(0, total - reviewed);
    const ov = getAdminOverrides();
    const pendingTotal = ov.added.length + Object.keys(ov.edited).length + ov.deleted.length;
    const hasToken = Boolean(localStorage.getItem('arev_gh_token'));

    ws.innerHTML = `
      <div class="fc-page">
        <div class="page-header fc-header">
          <div>
            <h1>${remaining > 0 ? 'Session Stopped' : 'Session Complete'}</h1>
            <p>${remaining > 0 ? `Stopped early with ${remaining} word${remaining === 1 ? '' : 's'} remaining.` : 'All words in your list have been reviewed.'}</p>
          </div>
        </div>

        <div class="stats-grid fc-stats-grid">
          <div class="stat-card">
            <div class="stat-label">Words Added</div>
            <div class="stat-value" style="color:var(--ok)">${s.added.length}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Words Skipped</div>
            <div class="stat-value">${s.skipped.length}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Reviewed</div>
            <div class="stat-value">${reviewed}${total ? ` / ${total}` : ''}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Pending Upload</div>
            <div class="stat-value" style="color:var(--warn)">${pendingTotal}</div>
          </div>
        </div>

        <div class="panel">
          <div class="toolbar" style="margin-bottom:8px">
            <div>
              <h3 class="panel-title" style="margin:0">Upload Dictionary Changes</h3>
              <p class="muted" style="margin:2px 0 0;font-size:12px">
                ${pendingTotal} local change${pendingTotal === 1 ? '' : 's'} ready to publish to GitHub
              </p>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" id="fcToggleGhSettingsBtn">
              ${hasToken ? 'GitHub Settings' : 'Configure Token'}
            </button>
          </div>

          <div class="${hasToken ? 'hidden' : ''}" id="fcGhSettingsBox" style="margin-bottom:12px">
            <div class="form-grid">
              <div class="field">
                <label>Repository (owner/repo)</label>
                <input type="text" id="fcGhRepo" value="${esc(localStorage.getItem('arev_gh_repo') || 'Manoug-99/arev-lexicon')}" />
              </div>
              <div class="field">
                <label>Branch</label>
                <input type="text" id="fcGhBranch" value="${esc(localStorage.getItem('arev_gh_branch') || 'main')}" />
              </div>
              <div class="field">
                <label>GitHub Fine-Grained Token</label>
                <input type="password" id="fcGhToken" value="${esc(localStorage.getItem('arev_gh_token') || '')}" placeholder="github_pat_..." />
              </div>
            </div>
          </div>

          <div class="fc-summary-upload-actions">
            <button type="button" class="btn btn-primary" id="fcPublishBtn" ${pendingTotal === 0 ? 'disabled' : ''}>
              Upload to GitHub (${pendingTotal})
            </button>
            <button type="button" class="btn btn-secondary" id="fcDownloadOvBtn" ${pendingTotal === 0 ? 'disabled' : ''}>
              Download Overrides JSON
            </button>
          </div>
          <div id="fcPublishStatus" class="status-msg" style="margin-top:8px"></div>
        </div>

        <div class="panel">
          <h3 class="panel-title">Added in This Session (${s.added.length})</h3>
          ${s.added.length === 0 ? `
            <p class="muted" style="margin:0">No words were added during this session.</p>
          ` : `
            <div class="fc-added-list">
              ${s.added.map((item, idx) => `
                <div class="fc-added-row">
                  <div class="fc-added-word-wrap">
                    <span class="armenian-serif fc-added-word">${esc(item.word)}</span>
                    ${item.partOfSpeech || item.definition ? `
                      <span class="muted" style="font-size:12px">
                        ${[item.partOfSpeech, item.definition].filter(Boolean).map(esc).join(' · ')}
                      </span>
                    ` : ''}
                  </div>
                  <div class="fc-added-row-actions">
                    <a class="btn btn-ghost btn-sm" href="${esc(nayiriSearchUrl(item.word))}" target="_blank" rel="noopener noreferrer">Nayiri ↗</a>
                    <button type="button" class="btn btn-ghost btn-sm fc-remove-added" data-idx="${idx}" style="color:var(--err)">Remove</button>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        <div class="fc-summary-footer-actions">
          ${remaining > 0 ? `
            <button type="button" class="btn btn-primary" id="fcResumeRemainingBtn">
              Resume Session (${remaining} left)
            </button>
          ` : ''}
          <button type="button" class="btn btn-secondary" id="fcNewSessionBtn">New Word List</button>
        </div>
      </div>
    `;

    $('#fcToggleGhSettingsBtn', ws)?.addEventListener('click', () => {
      $('#fcGhSettingsBox', ws).classList.toggle('hidden');
    });

    $('#fcGhRepo', ws)?.addEventListener('input', (e) => {
      localStorage.setItem('arev_gh_repo', e.target.value.trim());
    });
    $('#fcGhBranch', ws)?.addEventListener('input', (e) => {
      localStorage.setItem('arev_gh_branch', e.target.value.trim() || 'main');
    });
    $('#fcGhToken', ws)?.addEventListener('input', (e) => {
      const val = e.target.value.trim();
      if (val) localStorage.setItem('arev_gh_token', val);
      else localStorage.removeItem('arev_gh_token');
    });

    $('#fcPublishBtn', ws)?.addEventListener('click', async () => {
      const repo = ($('#fcGhRepo', ws)?.value || localStorage.getItem('arev_gh_repo') || 'Manoug-99/arev-lexicon').trim();
      const branch = ($('#fcGhBranch', ws)?.value || localStorage.getItem('arev_gh_branch') || 'main').trim() || 'main';
      const token = ($('#fcGhToken', ws)?.value || localStorage.getItem('arev_gh_token') || '').trim();
      const statusEl = $('#fcPublishStatus', ws);

      if (!repo || !token) {
        $('#fcGhSettingsBox', ws)?.classList.remove('hidden');
        statusEl.innerHTML = `<span class="badge badge-err">Enter your GitHub Fine-Grained Token first.</span>`;
        $('#fcGhToken', ws)?.focus();
        return;
      }

      const localOv = getAdminOverrides();
      if (localOv.added.length === 0 && Object.keys(localOv.edited).length === 0 && localOv.deleted.length === 0) {
        statusEl.innerHTML = `<span class="badge badge-warn">No local edits to upload.</span>`;
        return;
      }

      const btn = $('#fcPublishBtn', ws);
      btn.disabled = true;
      statusEl.textContent = 'Uploading to GitHub…';

      try {
        const apiUrl = `https://api.github.com/repos/${repo}/contents/public/data/lexicon-overrides.json`;
        const headers = {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json'
        };

        let sha = null;
        let remoteOv = { added: [], edited: {}, deleted: [] };
        const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
        if (getRes.ok) {
          const meta = await getRes.json();
          sha = meta.sha;
          if (meta.content) {
            try {
              remoteOv = JSON.parse(base64ToUtf8(meta.content));
            } catch {}
          }
        } else if (getRes.status !== 404) {
          const errJson = await getRes.json().catch(() => ({}));
          throw new Error(errJson.message || `GitHub GET failed (${getRes.status})`);
        }

        const merged = mergeOverrides(remoteOv, localOv);
        const body = {
          message: `Publish flashcard lexicon edits (${localOv.added.length} added, ${Object.keys(localOv.edited).length} edited, ${localOv.deleted.length} removed)`,
          content: utf8ToBase64(JSON.stringify(merged, null, 2) + '\n'),
          branch
        };
        if (sha) body.sha = sha;

        const putRes = await fetch(apiUrl, { method: 'PUT', headers, body: JSON.stringify(body) });
        const putData = await putRes.json().catch(() => ({}));
        if (!putRes.ok) throw new Error(putData.message || `GitHub PUT failed (${putRes.status})`);

        saveAdminOverrides({ added: [], edited: {}, deleted: [] });
        statusEl.innerHTML = `<span class="badge badge-ok">Uploaded!</span> Commit <a class="word-link" href="${esc(putData.commit?.html_url || '#')}" target="_blank" rel="noopener noreferrer">${esc((putData.commit?.sha || '').slice(0, 7))} ↗</a>`;
        btn.textContent = 'Upload to GitHub (0)';
      } catch (err) {
        statusEl.innerHTML = `<span class="badge badge-err">Upload failed: ${esc(err.message)}</span>`;
        btn.disabled = false;
      }
    });

    $('#fcDownloadOvBtn', ws)?.addEventListener('click', () => {
      const ovNow = getAdminOverrides();
      downloadTextFile('lexicon-overrides.json', JSON.stringify(ovNow, null, 2), 'application/json;charset=utf-8');
    });

    ws.querySelectorAll('.fc-remove-added').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        const item = s.added[idx];
        if (!item) return;
        removeAddedWordLocally(item.lemmaId);
        s.added.splice(idx, 1);
        saveSession(s);
        showLocalToast(`Removed “${item.word}”`);
        renderSummary();
      });
    });

    $('#fcResumeRemainingBtn', ws)?.addEventListener('click', () => {
      session.active = true;
      session.stopped = false;
      saveSession(session);
      mode = 'session';
      render();
    });

    $('#fcNewSessionBtn', ws)?.addEventListener('click', () => {
      saveSession(null);
      session = null;
      mode = 'setup';
      render();
    });
  };

  function render() {
    if (mode === 'session') renderSession();
    else if (mode === 'summary') renderSummary();
    else renderSetup();
  }

  render();
}
