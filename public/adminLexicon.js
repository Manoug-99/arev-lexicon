import { downloadTextFile } from './exporter.js';
import { ensureLemmas, getAdminOverrides, mergeOverrides, saveAdminOverrides } from './staticEngine.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export async function renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects, updateSelectionBadges, openExportDrawer }) {
  const ds = await ensureLemmas(state.dataset);
  const ov = getAdminOverrides();

  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Edit Lexicon</h1>
        <p>Add, edit, or remove words, definitions, and grammatical metadata (${state.dataset === 'full' ? 'Full Lexicon' : state.dataset === 'corpus' ? 'Corpus Only' : 'Custom Dataset'})</p>
      </div>
      <div class="toolbar-group">
        <button class="btn btn-primary btn-sm" id="admPublishBtn">Publish to GitHub</button>
        <button class="btn btn-secondary btn-sm" id="admExportBtn">Download Updated JSON</button>
        <button class="btn btn-ghost btn-sm" id="admResetBtn">Reset Overrides</button>
      </div>
    </div>

    <div class="panel" id="admGhPanel" style="margin-bottom:14px">
      <div class="toolbar" style="margin-bottom:8px">
        <h3 class="panel-title" style="margin:0">GitHub Publish Settings</h3>
        <span class="muted" style="font-size:12px">Token is saved only in this browser (never uploaded)</span>
      </div>
      <div class="form-grid">
        <div class="field">
          <label>Repository (owner/repo)</label>
          <input type="text" id="admGhRepo" value="${esc(localStorage.getItem('arev_gh_repo') || 'Manoug-99/arev-lexicon')}" />
        </div>
        <div class="field">
          <label>Branch</label>
          <input type="text" id="admGhBranch" value="${esc(localStorage.getItem('arev_gh_branch') || 'main')}" />
        </div>
        <div class="field">
          <label>GitHub Fine-Grained Token (Contents: Read &amp; Write)</label>
          <input type="password" id="admGhToken" value="${esc(localStorage.getItem('arev_gh_token') || '')}" placeholder="github_pat_..." />
        </div>
      </div>
      <div id="admPublishStatus" class="status-msg" style="margin-top:6px"></div>
    </div>

    <div class="stats-grid">
      <div class="stat-card"><div class="stat-label">Added Words</div><div class="stat-value">${ov.added.length}</div></div>
      <div class="stat-card"><div class="stat-label">Edited Words</div><div class="stat-value">${Object.keys(ov.edited).length}</div></div>
      <div class="stat-card"><div class="stat-label">Removed Words</div><div class="stat-value">${ov.deleted.length}</div></div>
    </div>

    <div class="panel">
      <h3 class="panel-title">Changes Log (Added / Edited / Removed)</h3>
      <div id="admChangesList"></div>
    </div>

    <form class="panel" id="admAddForm">
      <h3 class="panel-title">Add New Word</h3>
      <div class="form-grid">
        <div class="field"><label>Word (Armenian)</label><input type="text" id="admAddWord" class="armenian-serif" required placeholder="բառ" /></div>
        <div class="field"><label>Grammar (POS)</label><select id="admAddPos">${posOptionsHtml('NOUN')}</select></div>
        <div class="field">
          <label>Lemma Type</label>
          <select id="admAddType">
            <option value="NOMINAL">NOMINAL</option>
            <option value="VERBAL">VERBAL</option>
            <option value="UNINFLECTED">UNINFLECTED</option>
          </select>
        </div>
        <div class="field"><label>Definition</label><input type="text" id="admAddDef" placeholder="meaning / gloss" /></div>
        <div class="field"><label>Display String (optional)</label><input type="text" id="admAddDisp" placeholder="optional display label" /></div>
      </div>
      <button type="submit" class="btn btn-primary btn-sm">Add Word to Lexicon</button>
      <div id="admAddPreview" style="margin-top:10px"></div>
    </form>

    <form class="panel" id="admBulkForm">
      <h3 class="panel-title">Bulk Add Word List (with Optional Grammar &amp; Definition)</h3>
      <div class="form-grid" style="margin-bottom:8px">
        <div class="field">
          <label>Default Grammar (when omitted on line)</label>
          <select id="admBulkDefaultPos">${posOptionsHtml('')}</select>
        </div>
        <div class="field">
          <label>Default Definition (when omitted on line)</label>
          <input type="text" id="admBulkDefaultDef" placeholder="Leave blank for unspecified" />
        </div>
      </div>
      <div class="field">
        <label>Paste Lines: <code>word</code> or <code>word | GRAMMAR | definition</code> (or CSV/TSV) or Upload TXT/CSV</label>
        <textarea id="admBulkInput" rows="5" class="armenian-serif" placeholder="արեւ | NOUN | sun&#10;գրել | VERB | to write&#10;նորբառ"></textarea>
      </div>
      <div class="toolbar" style="margin-bottom:0">
        <input type="file" id="admBulkFile" accept=".txt,.csv" />
        <button type="submit" class="btn btn-primary btn-sm">Analyze &amp; Add Word List</button>
      </div>
      <div id="admBulkPreview" style="margin-top:12px"></div>
      <div id="admBulkStatus" class="status-msg"></div>
    </form>

    <div class="panel">
      <h3 class="panel-title">Search, Edit &amp; Remove Existing Words</h3>
      <form class="toolbar" id="admSearchForm">
        <input type="text" id="admQuery" enterkeyhint="search" placeholder="Search word or definition…" style="flex:1;min-width:200px" />
        <div class="toolbar-group checkbox-row">
          <label><input type="checkbox" id="admFilterLocalOnly" /> Added / Unverified Only</label>
          <label><input type="checkbox" id="admFilterNoGrammar" /> Unspecified Grammar</label>
          <label><input type="checkbox" id="admFilterNoGloss" /> Unspecified Gloss</label>
        </div>
        <button type="submit" class="btn btn-secondary btn-sm">Find</button>
      </form>
      <div id="admList"></div>
    </div>
  `;

  enhanceSelects(ws);

  // Render Admin Changes Log (flagging ADDED entries that already exist in base lexicon in yellow warning)
  const baseNormCounts = new Map();
  for (const lm of ds.lemmas) {
    baseNormCounts.set(lm.norm, (baseNormCounts.get(lm.norm) || 0) + 1);
  }

  const changesRows = [];
  for (const item of ov.added) {
    const norm = (item.word || '').normalize('NFC').toLowerCase();
    const existsInBase = (baseNormCounts.get(norm) || 0) > 1;
    changesRows.push({
      kind: existsInBase ? 'ADDED (EXISTS)' : 'ADDED',
      badge: existsInBase ? 'badge-warn' : 'badge-ok',
      warnRow: existsInBase,
      id: item.lemmaId,
      word: item.word,
      detail: `${item.partOfSpeech || 'Unspecified'} · ${item.definition || 'Unspecified'}${existsInBase ? ' · Already exists in lexicon' : ''}`
    });
  }
  for (const [lid, ed] of Object.entries(ov.edited)) {
    const norm = (ed.word || '').normalize('NFC').toLowerCase();
    const existsDuplicate = (baseNormCounts.get(norm) || 0) > 1;
    changesRows.push({
      kind: existsDuplicate ? 'EDITED (EXISTS)' : 'EDITED',
      badge: 'badge-warn',
      warnRow: existsDuplicate,
      id: lid,
      word: ed.word || lid,
      detail: `${ed.partOfSpeech || 'Unspecified'} · ${ed.definition || 'Unspecified'}${existsDuplicate ? ' · Duplicate of existing word' : ''}`
    });
  }
  for (const lid of ov.deleted) {
    changesRows.push({
      kind: 'REMOVED',
      badge: 'badge-err',
      warnRow: false,
      id: lid,
      word: lid,
      detail: 'Hidden from active dataset'
    });
  }

  const changesEl = $('#admChangesList', ws);
  if (changesRows.length === 0) {
    changesEl.innerHTML = `<p class="muted" style="margin:0">No local unverified edits yet.</p>`;
  } else {
    changesEl.innerHTML = `
      <div class="toolbar" style="margin-bottom:8px">
        <div class="toolbar-group">
          <label class="checkbox-label"><input type="checkbox" id="admChgSelectAll" /> <span>Select All</span></label>
          <button type="button" class="btn btn-ghost btn-sm" id="admChgSelAdded">Select Added</button>
          <button type="button" class="btn btn-ghost btn-sm" id="admChgSelEdited">Select Edited</button>
        </div>
        <div class="toolbar-group">
          <button type="button" class="btn btn-secondary btn-sm" id="admChgBasketBtn">Send to Export</button>
          <button type="button" class="btn btn-secondary btn-sm" id="admChgExportJsonBtn">Export JSON</button>
          <button type="button" class="btn btn-secondary btn-sm" id="admChgExportTxtBtn">Export TXT</button>
          <button type="button" class="btn btn-ghost btn-sm" id="admChgUndoSelBtn" style="color:var(--err)">Undo Selected</button>
        </div>
      </div>
      <div class="table-wrap" style="max-height:260px;overflow:auto">
        <table>
          <thead><tr><th style="width:32px"></th><th>Action</th><th>Word / ID</th><th>Details</th><th>Revert</th></tr></thead>
          <tbody>
            ${changesRows.map((c, idx) => `
              <tr style="${c.warnRow ? 'background:var(--warn-soft)' : ''}">
                <td><input type="checkbox" class="adm-chg-cb" data-idx="${idx}" /></td>
                <td><span class="badge ${c.badge}">${c.kind}</span></td>
                <td class="word-cell">${esc(c.word)}</td>
                <td>${esc(c.detail)}</td>
                <td><button type="button" class="btn btn-ghost btn-sm adm-undo" data-kind="${c.kind.startsWith('ADDED') ? 'ADDED' : c.kind.startsWith('EDITED') ? 'EDITED' : 'REMOVED'}" data-id="${esc(c.id)}">Undo</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
    enhanceSelects(changesEl);

    const getSelectedChanges = () => $$('.adm-chg-cb:checked', changesEl).map((cb) => changesRows[Number(cb.dataset.idx)]).filter(Boolean);

    $('#admChgSelectAll', changesEl)?.addEventListener('change', (e) => {
      $$('.adm-chg-cb', changesEl).forEach((cb) => { cb.checked = e.target.checked; });
    });
    $('#admChgSelAdded', changesEl)?.addEventListener('click', () => {
      $$('.adm-chg-cb', changesEl).forEach((cb) => {
        const row = changesRows[Number(cb.dataset.idx)];
        cb.checked = Boolean(row && row.kind.startsWith('ADDED'));
      });
    });
    $('#admChgSelEdited', changesEl)?.addEventListener('click', () => {
      $$('.adm-chg-cb', changesEl).forEach((cb) => {
        const row = changesRows[Number(cb.dataset.idx)];
        cb.checked = Boolean(row && row.kind.startsWith('EDITED'));
      });
    });
    $('#admChgBasketBtn', changesEl)?.addEventListener('click', () => {
      const sel = getSelectedChanges();
      if (!sel.length) return;
      for (const c of sel) {
        if (!c.word || c.kind === 'REMOVED') continue;
        state.selectedWords.set(c.word, { word: c.word, length: Array.from(c.word).length, root: null });
      }
      if (updateSelectionBadges) updateSelectionBadges();
      if (openExportDrawer) openExportDrawer();
    });
    $('#admChgExportJsonBtn', changesEl)?.addEventListener('click', () => {
      const sel = getSelectedChanges();
      const target = sel.length ? sel : changesRows;
      downloadTextFile('arev-changes-selected.json', JSON.stringify(target, null, 2), 'application/json;charset=utf-8');
    });
    $('#admChgExportTxtBtn', changesEl)?.addEventListener('click', () => {
      const sel = getSelectedChanges();
      const target = sel.length ? sel : changesRows;
      downloadTextFile('arev-changes-selected.txt', target.map((c) => c.word).join('\n'), 'text/plain;charset=utf-8');
    });
    $('#admChgUndoSelBtn', changesEl)?.addEventListener('click', () => {
      const sel = getSelectedChanges();
      if (!sel.length) return;
      const nextOv = getAdminOverrides();
      for (const c of sel) {
        if (c.kind.startsWith('ADDED')) nextOv.added = nextOv.added.filter((a) => a.lemmaId !== c.id);
        else if (c.kind.startsWith('EDITED')) delete nextOv.edited[c.id];
        else nextOv.deleted = nextOv.deleted.filter((d) => d !== c.id);
      }
      saveAdminOverrides(nextOv);
      renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects, updateSelectionBadges, openExportDrawer });
    });

    $$('.adm-undo', changesEl).forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextOv = getAdminOverrides();
        const kind = btn.dataset.kind;
        const id = btn.dataset.id;
        if (kind === 'ADDED') nextOv.added = nextOv.added.filter((a) => a.lemmaId !== id);
        else if (kind === 'EDITED') delete nextOv.edited[id];
        else if (kind === 'REMOVED') nextOv.deleted = nextOv.deleted.filter((d) => d !== id);
        saveAdminOverrides(nextOv);
        renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects, updateSelectionBadges, openExportDrawer });
      });
    });
  }

  $('#admResetBtn', ws).addEventListener('click', () => {
    saveAdminOverrides({ added: [], edited: {}, deleted: [] });
    renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects, updateSelectionBadges, openExportDrawer });
  });

  // Publish local overrides directly to GitHub (public/data/lexicon-overrides.json)
  const utf8ToBase64 = (str) => {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  };

  const base64ToUtf8 = (b64) => {
    const bin = atob(b64.replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  };

  $('#admGhRepo', ws).addEventListener('input', (e) => {
    localStorage.setItem('arev_gh_repo', e.target.value.trim());
  });
  $('#admGhBranch', ws).addEventListener('input', (e) => {
    localStorage.setItem('arev_gh_branch', e.target.value.trim() || 'main');
  });
  $('#admGhToken', ws).addEventListener('input', (e) => {
    const val = e.target.value.trim();
    if (val) {
      localStorage.setItem('arev_gh_token', val);
      $('#admPublishStatus', ws).innerHTML = `<span class="badge badge-ok">Token saved in browser</span>`;
    } else {
      localStorage.removeItem('arev_gh_token');
      $('#admPublishStatus', ws).textContent = '';
    }
  });

  $('#admPublishBtn', ws).addEventListener('click', async () => {
    const repo = $('#admGhRepo', ws).value.trim();
    const branch = $('#admGhBranch', ws).value.trim() || 'main';
    const token = $('#admGhToken', ws).value.trim();
    const statusEl = $('#admPublishStatus', ws);

    localStorage.setItem('arev_gh_repo', repo);
    localStorage.setItem('arev_gh_branch', branch);
    if (token) localStorage.setItem('arev_gh_token', token);

    if (!repo || !token) {
      statusEl.innerHTML = `<span class="badge badge-err">Enter your GitHub Fine-Grained Token first.</span>`;
      $('#admGhToken', ws).focus();
      return;
    }

    const localOv = getAdminOverrides();
    if (localOv.added.length === 0 && Object.keys(localOv.edited).length === 0 && localOv.deleted.length === 0) {
      statusEl.innerHTML = `<span class="badge badge-warn">No local edits to publish.</span>`;
      return;
    }

    const btn = $('#admPublishBtn', ws);
    btn.disabled = true;
    statusEl.textContent = 'Publishing overrides to GitHub…';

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
        message: `Publish lexicon edits (${localOv.added.length} added, ${Object.keys(localOv.edited).length} edited, ${localOv.deleted.length} removed)`,
        content: utf8ToBase64(JSON.stringify(merged, null, 2) + '\n'),
        branch
      };
      if (sha) body.sha = sha;

      const putRes = await fetch(apiUrl, { method: 'PUT', headers, body: JSON.stringify(body) });
      const putData = await putRes.json().catch(() => ({}));
      if (!putRes.ok) throw new Error(putData.message || `GitHub PUT failed (${putRes.status})`);

      saveAdminOverrides({ added: [], edited: {}, deleted: [] });
      statusEl.innerHTML = `<span class="badge badge-ok">Published!</span> Commit <a class="word-link" href="${esc(putData.commit?.html_url || '#')}" target="_blank" rel="noopener noreferrer">${esc((putData.commit?.sha || '').slice(0, 7))} ↗</a> · GitHub Pages will update in ~30–60s.`;
    } catch (err) {
      statusEl.innerHTML = `<span class="badge badge-err">Publish failed: ${esc(err.message)}</span>`;
    } finally {
      btn.disabled = false;
    }
  });

  $('#admExportBtn', ws).addEventListener('click', async () => {
    const fresh = await ensureLemmas(state.dataset);
    const out = {
      key: fresh.key,
      metadata: fresh.metadata,
      inflections: fresh.inflections,
      stats: fresh.stats,
      lemmas: fresh.lemmas.map((l) => [l.lexemeId, l.lemmaId, l.word, l.partOfSpeech, l.lemmaType, l.definition, l.displayString, l.numWordForms])
    };
    downloadTextFile(`${state.dataset}-lemmas-updated.json`, JSON.stringify(out), 'application/json;charset=utf-8');
  });

  $('#admBulkFile', ws).addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    $('#admBulkInput', ws).value = await file.text();
  });

  $('#admBulkForm', ws).addEventListener('submit', (e) => {
    e.preventDefault();
    const defaultPos = $('#admBulkDefaultPos', ws).value || null;
    const defaultDef = $('#admBulkDefaultDef', ws).value.trim() || null;
    const rawLines = $('#admBulkInput', ws).value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawLines.length === 0) return;

    const parsedItems = [];
    for (const line of rawLines) {
      if (line.includes('|') || line.includes('\t') || line.includes(',')) {
        const sep = line.includes('|') ? '|' : line.includes('\t') ? '\t' : ',';
        const parts = line.split(sep).map((p) => p.trim());
        const word = parts[0];
        if (!word) continue;
        const pos = parts[1] ? parts[1].toUpperCase() : defaultPos;
        const def = parts[2] || defaultDef;
        parsedItems.push({ word, partOfSpeech: pos, definition: def });
      } else {
        for (const w of line.split(/\s+/).filter(Boolean)) {
          parsedItems.push({ word: w, partOfSpeech: defaultPos, definition: defaultDef });
        }
      }
    }
    if (parsedItems.length === 0) return;

    const existingByNorm = new Map();
    for (const lm of ds.lemmas) {
      if (!existingByNorm.has(lm.norm)) existingByNorm.set(lm.norm, []);
      existingByNorm.get(lm.norm).push(lm);
    }

    const classifyDiff = (existingList, item) => {
      const inPos = item.partOfSpeech || null;
      const inDef = (item.definition || '').trim() || null;
      const target = existingList[0];

      const hasSameGrammar = inPos ? existingList.some((e) => e.partOfSpeech === inPos) : true;
      const addedGrammar = Boolean(inPos && !target.partOfSpeech);
      const changedGrammar = Boolean(inPos && target.partOfSpeech && !hasSameGrammar);

      const hasSameDef = inDef ? existingList.some((e) => (e.definition || '').trim().toLowerCase() === inDef.toLowerCase()) : true;
      const addedDef = Boolean(inDef && !existingList.some((e) => e.definition));
      const newDef = Boolean(inDef && existingList.some((e) => e.definition) && !hasSameDef);

      return {
        target,
        addedGrammar,
        changedGrammar,
        addedDef,
        newDef,
        hasUpdates: addedGrammar || changedGrammar || addedDef || newDef
      };
    };

    const seenInput = new Set();
    const newItems = [];
    const existingUpdated = [];
    const existingExact = [];
    const inputDuplicates = [];

    for (const item of parsedItems) {
      const norm = item.word.normalize('NFC').toLowerCase();
      if (seenInput.has(norm)) {
        inputDuplicates.push(item);
        continue;
      }
      seenInput.add(norm);
      const existingList = existingByNorm.get(norm);
      if (existingList && existingList.length > 0) {
        const diff = classifyDiff(existingList, item);
        if (diff.hasUpdates) existingUpdated.push({ ...item, diff });
        else existingExact.push({ ...item, diff });
      } else {
        newItems.push(item);
      }
    }

    const previewEl = $('#admBulkPreview', ws);
    previewEl.innerHTML = `
      <div class="stats-grid" style="margin-bottom:10px">
        <div class="stat-card"><div class="stat-label">Total Input</div><div class="stat-value">${parsedItems.length}</div></div>
        <div class="stat-card"><div class="stat-label">New Words</div><div class="stat-value" style="color:var(--ok)">${newItems.length}</div></div>
        <div class="stat-card"><div class="stat-label">Existing w/ New Def/Grammar</div><div class="stat-value" style="color:var(--accent)">${existingUpdated.length}</div></div>
        <div class="stat-card"><div class="stat-label">Exact Duplicates</div><div class="stat-value" style="color:var(--warn)">${existingExact.length}</div></div>
      </div>
      ${existingUpdated.length ? `
        <div class="panel" style="padding:12px;margin-bottom:10px;border-color:var(--accent)">
          <strong>Existing Words with New Definition or Changed Grammar (${existingUpdated.length}):</strong>
          <div class="table-wrap" style="max-height:180px;overflow-y:auto;margin-top:6px">
            <table>
              <thead><tr><th>Word</th><th>Existing → Incoming</th><th>Changes Detected</th></tr></thead>
              <tbody>
                ${existingUpdated.slice(0, 60).map((it) => {
                  const d = it.diff;
                  const tags = [];
                  if (d.addedDef) tags.push('<span class="badge badge-ok">+ Added Definition</span>');
                  if (d.newDef) tags.push('<span class="badge badge-accent">+ New Definition</span>');
                  if (d.addedGrammar) tags.push('<span class="badge badge-ok">+ Added Grammar</span>');
                  if (d.changedGrammar) tags.push('<span class="badge badge-warn">Changed Grammar</span>');
                  return `
                    <tr>
                      <td class="word-cell">${esc(it.word)}</td>
                      <td>
                        <div class="muted" style="font-size:11.5px">Existing: ${esc(d.target.partOfSpeech || 'Unspecified')} · ${esc(d.target.definition || 'Unspecified')}</div>
                        <div style="font-size:12px">Incoming: ${esc(it.partOfSpeech || 'Unspecified')} · ${esc(it.definition || 'Unspecified')}</div>
                      </td>
                      <td>${tags.join(' ')}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}
      ${existingExact.length ? `
        <div class="notice" style="border-left-color:var(--warn);background:var(--warn-soft)">
          <strong>Exact Duplicates (No New Info — ${existingExact.length}):</strong>
          <div style="margin-top:6px">${existingExact.slice(0, 60).map((it) => `<span class="badge badge-warn armenian-serif" style="margin:2px">${esc(it.word)}</span>`).join('')}</div>
        </div>
      ` : ''}
      ${newItems.length ? `
        <div style="margin-bottom:10px">
          <strong>New Entries (${newItems.length}):</strong>
          <div class="table-wrap" style="max-height:180px;overflow-y:auto;margin-top:6px">
            <table>
              <thead><tr><th>Word</th><th>Grammar</th><th>Definition</th></tr></thead>
              <tbody>
                ${newItems.slice(0, 60).map((it) => `
                  <tr>
                    <td class="word-cell">${esc(it.word)}</td>
                    <td>${it.partOfSpeech ? `<span class="badge">${esc(it.partOfSpeech)}</span>` : '<span class="muted">Unspecified</span>'}</td>
                    <td>${it.definition ? esc(it.definition) : '<span class="muted">Unspecified</span>'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}
      <div class="toolbar-group">
        <button type="button" class="btn btn-primary btn-sm" id="admCommitNewBtn" ${newItems.length === 0 ? 'disabled' : ''}>Add Only New (${newItems.length})</button>
        <button type="button" class="btn btn-secondary btn-sm" id="admCommitNewAndUpdateBtn" ${newItems.length + existingUpdated.length === 0 ? 'disabled' : ''}>Add New + Update Existing (${newItems.length + existingUpdated.length})</button>
        <button type="button" class="btn btn-ghost btn-sm" id="admCommitAllBtn" ${newItems.length + existingUpdated.length + existingExact.length === 0 ? 'disabled' : ''}>Add All as Separate (${newItems.length + existingUpdated.length + existingExact.length})</button>
        <button type="button" class="btn btn-ghost btn-sm" id="admBulkCancelBtn">Cancel</button>
      </div>
    `;

    const commitList = (listToCommit, updatesToApply, label) => {
      const nextOv = getAdminOverrides();
      const baseTs = Date.now().toString(36);
      listToCommit.forEach((item, idx) => {
        const id = `ADM_${baseTs}_${idx}`;
        nextOv.added.unshift({
          lexemeId: id,
          lemmaId: id,
          word: item.word,
          partOfSpeech: item.partOfSpeech || null,
          lemmaType: null,
          definition: item.definition || null,
          displayString: null,
          numWordForms: 1
        });
      });
      updatesToApply.forEach((item) => {
        const t = item.diff.target;
        const mergedDef = item.definition
          ? (t.definition && item.diff.newDef ? `${t.definition}; ${item.definition}` : item.definition)
          : t.definition;
        nextOv.edited[t.lemmaId] = {
          word: t.word,
          partOfSpeech: item.partOfSpeech || t.partOfSpeech || null,
          lemmaType: t.lemmaType || null,
          definition: mergedDef || null
        };
      });
      saveAdminOverrides(nextOv);
      sessionStorage.setItem('arev_bulk_msg', `${label}: ${listToCommit.length} added, ${updatesToApply.length} updated.`);
      renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects, updateSelectionBadges, openExportDrawer });
    };

    $('#admCommitNewBtn', previewEl)?.addEventListener('click', () => commitList(newItems, [], 'Added only new'));
    $('#admCommitNewAndUpdateBtn', previewEl)?.addEventListener('click', () => commitList(newItems, existingUpdated, 'Added new & updated existing'));
    $('#admCommitAllBtn', previewEl)?.addEventListener('click', () => commitList([...newItems, ...existingUpdated, ...existingExact], [], 'Added all as separate'));
    $('#admBulkCancelBtn', previewEl)?.addEventListener('click', () => { previewEl.innerHTML = ''; });
  });

  const lastBulkMsg = sessionStorage.getItem('arev_bulk_msg');
  if (lastBulkMsg) {
    $('#admBulkStatus', ws).textContent = lastBulkMsg;
    sessionStorage.removeItem('arev_bulk_msg');
  }

  $('#admAddForm', ws).addEventListener('submit', (e) => {
    e.preventDefault();
    const word = $('#admAddWord', ws).value.trim();
    if (!word) return;
    const inPos = $('#admAddPos', ws).value || null;
    const inType = $('#admAddType', ws).value || null;
    const inDef = $('#admAddDef', ws).value.trim() || null;
    const inDisp = $('#admAddDisp', ws).value.trim() || null;
    const norm = word.normalize('NFC').toLowerCase();

    const existingList = ds.lemmas.filter((l) => l.norm === norm);
    if (existingList.length === 0) {
      const nextOv = getAdminOverrides();
      const id = 'ADM_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
      nextOv.added.unshift({
        lexemeId: id,
        lemmaId: id,
        word,
        partOfSpeech: inPos,
        lemmaType: inType,
        definition: inDef,
        displayString: inDisp,
        numWordForms: 1
      });
      saveAdminOverrides(nextOv);
      renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects, updateSelectionBadges, openExportDrawer });
      return;
    }

    // Existing word found: compare definition & grammar
    const target = existingList[0];
    const hasSameGrammar = inPos ? existingList.some((x) => x.partOfSpeech === inPos) : true;
    const addedGrammar = Boolean(inPos && !target.partOfSpeech);
    const changedGrammar = Boolean(inPos && target.partOfSpeech && !hasSameGrammar);
    const hasSameDef = inDef ? existingList.some((x) => (x.definition || '').trim().toLowerCase() === inDef.toLowerCase()) : true;
    const addedDef = Boolean(inDef && !existingList.some((x) => x.definition));
    const newDef = Boolean(inDef && existingList.some((x) => x.definition) && !hasSameDef);

    const badges = [];
    if (addedDef) badges.push('<span class="badge badge-ok">+ Added Definition</span>');
    if (newDef) badges.push('<span class="badge badge-accent">+ New Definition</span>');
    if (addedGrammar) badges.push('<span class="badge badge-ok">+ Added Grammar</span>');
    if (changedGrammar) badges.push('<span class="badge badge-warn">Changed Grammar</span>');
    if (badges.length === 0) badges.push('<span class="badge badge-warn">Exact Duplicate (No New Info)</span>');

    const prev = $('#admAddPreview', ws);
    prev.innerHTML = `
      <div class="notice" style="border-left-color:var(--warn);background:var(--warn-soft);margin-bottom:0">
        <div style="margin-bottom:6px"><strong>"${esc(word)}" already exists in the lexicon:</strong> ${badges.join(' ')}</div>
        <div class="muted" style="font-size:12px">Existing: <strong>${esc(target.partOfSpeech || 'Unspecified')}</strong> · ${esc(target.definition || 'Unspecified')}</div>
        <div style="font-size:12px;margin-bottom:8px">Incoming: <strong>${esc(inPos || 'Unspecified')}</strong> · ${esc(inDef || 'Unspecified')}</div>
        <div class="toolbar-group">
          <button type="button" class="btn btn-primary btn-sm" id="admSingleUpdateBtn">Update Existing Entry</button>
          <button type="button" class="btn btn-secondary btn-sm" id="admSingleAddSepBtn">Add as Separate Entry</button>
          <button type="button" class="btn btn-ghost btn-sm" id="admSingleCancelBtn">Cancel</button>
        </div>
      </div>
    `;

    $('#admSingleUpdateBtn', prev).addEventListener('click', () => {
      const nextOv = getAdminOverrides();
      const mergedDef = inDef ? (target.definition && newDef ? `${target.definition}; ${inDef}` : inDef) : target.definition;
      nextOv.edited[target.lemmaId] = {
        word: target.word,
        partOfSpeech: inPos || target.partOfSpeech || null,
        lemmaType: inType || target.lemmaType || null,
        definition: mergedDef || null
      };
      saveAdminOverrides(nextOv);
      renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects, updateSelectionBadges, openExportDrawer });
    });

    $('#admSingleAddSepBtn', prev).addEventListener('click', () => {
      const nextOv = getAdminOverrides();
      const id = 'ADM_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
      nextOv.added.unshift({
        lexemeId: id, lemmaId: id, word,
        partOfSpeech: inPos, lemmaType: inType, definition: inDef, displayString: inDisp, numWordForms: 1
      });
      saveAdminOverrides(nextOv);
      renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects, updateSelectionBadges, openExportDrawer });
    });

    $('#admSingleCancelBtn', prev).addEventListener('click', () => { prev.innerHTML = ''; });
  });

  let admPage = 1;

  function renderResults(q = '', page = 1) {
    admPage = page;
    const query = q.trim().toLowerCase();
    const onlyLocal = $('#admFilterLocalOnly', ws)?.checked;
    const onlyNoGrammar = $('#admFilterNoGrammar', ws)?.checked;
    const onlyNoGloss = $('#admFilterNoGloss', ws)?.checked;
    const pageSize = 0;

    const filtered = ds.lemmas.filter((lm) => {
      if (onlyLocal && !lm.isLocalAdded && !lm.isLocalEdited) return false;
      if (onlyNoGrammar && lm.partOfSpeech) return false;
      if (onlyNoGloss && lm.definition) return false;
      if (query && !lm.word.toLowerCase().includes(query) && !(lm.definition || '').toLowerCase().includes(query)) return false;
      return true;
    });
    // Prioritize local unverified additions/edits at the top so they are always easy to see
    filtered.sort((a, b) => ((b.isLocalAdded ? 2 : b.isLocalEdited ? 1 : 0) - (a.isLocalAdded ? 2 : a.isLocalEdited ? 1 : 0)));

    const total = filtered.length;
    const totalPages = pageSize > 0 ? Math.max(1, Math.ceil(total / pageSize)) : 1;
    const safePage = Math.max(1, Math.min(admPage, totalPages));
    admPage = safePage;
    const startIdx = pageSize > 0 ? (safePage - 1) * pageSize : 0;
    const matches = pageSize > 0 ? filtered.slice(startIdx, startIdx + pageSize) : filtered;

    const ADM_INITIAL = 60;
    const ADM_STEP = 60;
    const selectedAdmIndices = new Set();
    const buildAdmRow = (lm, idx) => `
      <tr data-lid="${esc(lm.lemmaId)}" data-idx="${idx}">
        <td><input type="checkbox" class="adm-row-cb" data-idx="${idx}" ${selectedAdmIndices.has(idx) ? 'checked' : ''} /></td>
        <td>
          <input type="text" class="adm-w armenian-serif" value="${esc(lm.word)}" style="width:140px" />
          ${lm.isLocalAdded ? '<span class="badge badge-warn" style="margin-left:4px;font-size:10px">Unverified</span>' : ''}
        </td>
        <td><select class="adm-p">${posOptionsHtml(lm.partOfSpeech)}</select></td>
        <td>
          <select class="adm-t">
            <option value="NOMINAL" ${lm.lemmaType === 'NOMINAL' ? 'selected' : ''}>NOMINAL</option>
            <option value="VERBAL" ${lm.lemmaType === 'VERBAL' ? 'selected' : ''}>VERBAL</option>
            <option value="UNINFLECTED" ${lm.lemmaType === 'UNINFLECTED' ? 'selected' : ''}>UNINFLECTED</option>
          </select>
        </td>
        <td><input type="text" class="adm-d" value="${esc(lm.definition || '')}" style="width:200px" /></td>
        <td class="toolbar-group">
          <button type="button" class="btn btn-primary btn-sm adm-save">Save</button>
          <button type="button" class="btn btn-ghost btn-sm adm-del" style="color:var(--err)">Remove</button>
        </td>
      </tr>
    `;

    const initCount = Math.min(matches.length, ADM_INITIAL);
    let initRowsHtml = '';
    for (let i = 0; i < initCount; i++) initRowsHtml += buildAdmRow(matches[i], i);

    const listEl = $('#admList', ws);
    listEl.innerHTML = `
      <div class="toolbar" style="margin-bottom:8px">
        <div class="toolbar-group">
          <label class="checkbox-label"><input type="checkbox" id="admListSelectAll" /> <span>Select All (${matches.length.toLocaleString()})</span></label>
          <span class="muted" style="font-size:12px">Showing ${total === 0 ? 0 : startIdx + 1}–${startIdx + matches.length} of ${total.toLocaleString()}</span>
        </div>
        <div class="toolbar-group">
          <button type="button" class="btn btn-secondary btn-sm" id="admListBasketBtn">Send Selected to Export</button>
          <button type="button" class="btn btn-secondary btn-sm" id="admListExportJsonBtn">Export Selected JSON</button>
          <button type="button" class="btn btn-secondary btn-sm" id="admListExportTxtBtn">Export Selected TXT</button>
          <button type="button" class="btn btn-ghost btn-sm" id="admListDelSelBtn" style="color:var(--err)">Remove Selected</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th style="width:32px"></th><th>Word</th><th>Grammar</th><th>Type</th><th>Definition</th><th>Actions</th></tr></thead>
          <tbody>${initRowsHtml}</tbody>
        </table>
      </div>
      ${matches.length > initCount ? `
        <div class="toolbar adm-chunk-bar" style="margin-top:8px;margin-bottom:0">
          <span class="muted adm-chunk-status" style="font-size:12px">Rendered ${initCount} of ${matches.length} rows on page…</span>
          <button type="button" class="btn btn-secondary btn-sm adm-load-more-btn">Load Next ${Math.min(ADM_STEP, matches.length - initCount)}</button>
        </div>
      ` : ''}
    `;

    enhanceSelects(listEl);

    let admRendered = initCount;
    const admTbody = $('tbody', listEl);
    const admBar = $('.adm-chunk-bar', listEl);
    const admStatus = $('.adm-chunk-status', listEl);
    const admMoreBtn = $('.adm-load-more-btn', listEl);
    let admObserver = null;

    const appendAdmChunk = () => {
      if (!admTbody || admRendered >= matches.length) {
        admBar?.remove();
        admObserver?.disconnect();
        return;
      }
      const end = Math.min(matches.length, admRendered + ADM_STEP);
      let html = '';
      for (let i = admRendered; i < end; i++) html += buildAdmRow(matches[i], i);
      const startRowCount = admTbody.children.length;
      admTbody.insertAdjacentHTML('beforeend', html);
      for (let r = startRowCount; r < admTbody.children.length; r++) {
        enhanceSelects(admTbody.children[r]);
      }
      admRendered = end;
      if (admRendered >= matches.length) {
        admBar?.remove();
        admObserver?.disconnect();
      } else if (admStatus && admMoreBtn) {
        admStatus.textContent = `Rendered ${admRendered} of ${matches.length} rows on page…`;
        admMoreBtn.textContent = `Load Next ${Math.min(ADM_STEP, matches.length - admRendered)}`;
      }
    };

    if (admBar && typeof IntersectionObserver !== 'undefined') {
      admObserver = new IntersectionObserver((entries) => {
        if (entries.some((en) => en.isIntersecting)) requestAnimationFrame(appendAdmChunk);
      }, { rootMargin: '250px' });
      admObserver.observe(admBar);
    }
    admMoreBtn?.addEventListener('click', appendAdmChunk);

    const getSelectedRows = () => Array.from(selectedAdmIndices, (i) => matches[i]).filter(Boolean);

    $('#admListSelectAll', ws)?.addEventListener('change', (e) => {
      const checked = e.target.checked;
      selectedAdmIndices.clear();
      if (checked) {
        for (let i = 0; i < matches.length; i++) selectedAdmIndices.add(i);
      }
      $$('.adm-row-cb', ws).forEach((cb) => { cb.checked = checked; });
    });

    admTbody?.addEventListener('change', (e) => {
      const cb = e.target.closest?.('.adm-row-cb');
      if (!cb) return;
      const idx = Number(cb.dataset.idx);
      if (cb.checked) selectedAdmIndices.add(idx);
      else selectedAdmIndices.delete(idx);
      const allCb = $('#admListSelectAll', ws);
      if (allCb) allCb.checked = selectedAdmIndices.size === matches.length && matches.length > 0;
    });
    $('#admListBasketBtn', ws)?.addEventListener('click', () => {
      const sel = getSelectedRows();
      if (!sel.length) return;
      for (const lm of sel) {
        state.selectedWords.set(lm.word, { word: lm.word, length: lm.length, partOfSpeech: lm.partOfSpeech, definition: lm.definition, root: null });
      }
      if (updateSelectionBadges) updateSelectionBadges();
      if (openExportDrawer) openExportDrawer();
    });
    $('#admListExportJsonBtn', ws)?.addEventListener('click', () => {
      const sel = getSelectedRows();
      if (!sel.length) return;
      const out = sel.map((lm) => ({ word: lm.word, partOfSpeech: lm.partOfSpeech, lemmaType: lm.lemmaType, definition: lm.definition, unverified: Boolean(lm.isLocalAdded) }));
      downloadTextFile('arev-selected-words.json', JSON.stringify(out, null, 2), 'application/json;charset=utf-8');
    });
    $('#admListExportTxtBtn', ws)?.addEventListener('click', () => {
      const sel = getSelectedRows();
      if (!sel.length) return;
      downloadTextFile('arev-selected-words.txt', sel.map((lm) => lm.word).join('\n'), 'text/plain;charset=utf-8');
    });
    $('#admListDelSelBtn', ws)?.addEventListener('click', () => {
      const sel = getSelectedRows();
      if (!sel.length) return;
      const nextOv = getAdminOverrides();
      for (const lm of sel) {
        if (!nextOv.deleted.includes(lm.lemmaId)) nextOv.deleted.push(lm.lemmaId);
      }
      saveAdminOverrides(nextOv);
      renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects, updateSelectionBadges, openExportDrawer });
    });

    // Delegated save & remove handlers for chunked rows
    admTbody?.addEventListener('click', (e) => {
      const saveBtn = e.target.closest?.('.adm-save');
      if (saveBtn) {
        const row = saveBtn.closest('tr');
        const lid = row.dataset.lid;
        const nextOv = getAdminOverrides();
        nextOv.edited[lid] = {
          word: $('.adm-w', row).value.trim(),
          partOfSpeech: $('.adm-p', row).value || null,
          lemmaType: $('.adm-t', row).value || null,
          definition: $('.adm-d', row).value.trim() || null
        };
        saveAdminOverrides(nextOv);
        renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects, updateSelectionBadges, openExportDrawer });
        return;
      }
      const delBtn = e.target.closest?.('.adm-del');
      if (delBtn) {
        const lid = delBtn.closest('tr').dataset.lid;
        const nextOv = getAdminOverrides();
        if (!nextOv.deleted.includes(lid)) nextOv.deleted.push(lid);
        saveAdminOverrides(nextOv);
        renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects, updateSelectionBadges, openExportDrawer });
      }
    });

    if (totalPages > 1) {
      const pag = document.createElement('div');
      pag.className = 'pagination';
      pag.innerHTML = `
        <span>Page ${safePage} of ${totalPages}</span>
        <div class="toolbar-group">
          <button type="button" class="btn btn-secondary btn-sm" id="admPrevPage" ${safePage <= 1 ? 'disabled' : ''}>Previous</button>
          <button type="button" class="btn btn-secondary btn-sm" id="admNextPage" ${safePage >= totalPages ? 'disabled' : ''}>Next</button>
        </div>
      `;
      $('#admList', ws).appendChild(pag);
      $('#admPrevPage', pag)?.addEventListener('click', () => renderResults($('#admQuery', ws).value, safePage - 1));
      $('#admNextPage', pag)?.addEventListener('click', () => renderResults($('#admQuery', ws).value, safePage + 1));
    }
  }

  $('#admSearchForm', ws).addEventListener('submit', (e) => {
    e.preventDefault();
    $('#admQuery', ws)?.blur();
    renderResults($('#admQuery', ws).value, 1);
    const listEl = $('#admList', ws);
    if (listEl) {
      listEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const firstRow = $('tbody tr', listEl);
      if (firstRow) $('.adm-w', firstRow)?.focus({ preventScroll: true });
    }
  });
  $('#admFilterLocalOnly', ws).addEventListener('change', () => renderResults($('#admQuery', ws).value, 1));
  $('#admFilterNoGrammar', ws).addEventListener('change', () => renderResults($('#admQuery', ws).value, 1));
  $('#admFilterNoGloss', ws).addEventListener('change', () => renderResults($('#admQuery', ws).value, 1));

  const initialQuery = state.editPrefill || '';
  state.editPrefill = null;
  if (initialQuery) $('#admQuery', ws).value = initialQuery;
  renderResults(initialQuery);
  if (initialQuery) {
    const defInput = $('#admList .adm-d', ws);
    if (defInput) {
      defInput.focus();
      const len = defInput.value.length;
      defInput.setSelectionRange(len, len);
    }
  }
}
