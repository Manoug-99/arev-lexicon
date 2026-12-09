import { downloadTextFile } from './exporter.js';
import { ensureLemmas, getAdminOverrides, saveAdminOverrides } from './staticEngine.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

// 12-digit admin passcode
const ADMIN_PASSCODE = '191520260425';
const AUTH_SESSION_KEY = 'arev_admin_unlocked';

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export async function renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects }) {
  const unlocked = sessionStorage.getItem(AUTH_SESSION_KEY) === '1';

  if (!unlocked) {
    ws.innerHTML = `
      <div class="page-header">
        <div>
          <h1>Edit Lexicon (Admin)</h1>
          <p>Protected area — enter the 12-digit administrator passcode</p>
        </div>
      </div>
      <div class="game-container">
        <form class="panel" id="adminAuthForm">
          <div class="field">
            <label>12-Digit Passcode</label>
            <input type="password" id="adminPinInput" inputmode="numeric" maxlength="12" pattern="\\d{12}" placeholder="Enter 12-digit passcode…" required />
          </div>
          <div id="adminAuthErr" class="muted" style="color:var(--err);min-height:18px;margin-bottom:8px"></div>
          <button type="submit" class="btn btn-primary">Unlock Lexicon Editor</button>
        </form>
      </div>
    `;
    $('#adminAuthForm', ws).addEventListener('submit', (e) => {
      e.preventDefault();
      const pin = $('#adminPinInput', ws).value.trim();
      if (pin === ADMIN_PASSCODE) {
        sessionStorage.setItem(AUTH_SESSION_KEY, '1');
        renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects });
      } else {
        $('#adminAuthErr', ws).textContent = 'Incorrect 12-digit passcode.';
      }
    });
    return;
  }

  const ds = await ensureLemmas(state.dataset);
  const ov = getAdminOverrides();

  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Edit Lexicon (Admin)</h1>
        <p>Add, edit, or remove words, definitions, and grammatical metadata (${state.dataset === 'full' ? 'Full Lexicon' : 'Sample Lexicon'})</p>
      </div>
      <div class="toolbar-group">
        <button class="btn btn-secondary btn-sm" id="admExportBtn">Download Updated JSON</button>
        <button class="btn btn-ghost btn-sm" id="admResetBtn">Reset Overrides</button>
        <button class="btn btn-ghost btn-sm" id="admLockBtn">Lock</button>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-card"><div class="stat-label">Added Words</div><div class="stat-value">${ov.added.length}</div></div>
      <div class="stat-card"><div class="stat-label">Edited Words</div><div class="stat-value">${Object.keys(ov.edited).length}</div></div>
      <div class="stat-card"><div class="stat-label">Removed Words</div><div class="stat-value">${ov.deleted.length}</div></div>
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
    </form>

    <div class="panel">
      <h3 class="panel-title">Search, Edit &amp; Remove Existing Words</h3>
      <form class="toolbar" id="admSearchForm">
        <input type="text" id="admQuery" placeholder="Search word or definition…" style="flex:1;min-width:200px" />
        <button type="submit" class="btn btn-secondary btn-sm">Find</button>
      </form>
      <div id="admList"></div>
    </div>
  `;

  enhanceSelects(ws);

  $('#admLockBtn', ws).addEventListener('click', () => {
    sessionStorage.removeItem(AUTH_SESSION_KEY);
    renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects });
  });

  $('#admResetBtn', ws).addEventListener('click', () => {
    saveAdminOverrides({ added: [], edited: {}, deleted: [] });
    renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects });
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

  $('#admAddForm', ws).addEventListener('submit', (e) => {
    e.preventDefault();
    const word = $('#admAddWord', ws).value.trim();
    if (!word) return;
    const nextOv = getAdminOverrides();
    const id = 'ADM_' + Date.now().toString(36);
    nextOv.added.unshift({
      lexemeId: id,
      lemmaId: id,
      word,
      partOfSpeech: $('#admAddPos', ws).value || 'NOUN',
      lemmaType: $('#admAddType', ws).value || 'NOMINAL',
      definition: $('#admAddDef', ws).value.trim() || null,
      displayString: $('#admAddDisp', ws).value.trim() || null,
      numWordForms: 1
    });
    saveAdminOverrides(nextOv);
    renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects });
  });

  function renderResults(q = '') {
    const query = q.trim().toLowerCase();
    const matches = ds.lemmas.filter((lm) =>
      !query || lm.word.toLowerCase().includes(query) || (lm.definition || '').toLowerCase().includes(query)
    ).slice(0, 40);

    $('#admList', ws).innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Word</th><th>Grammar</th><th>Type</th><th>Definition</th><th>Actions</th></tr></thead>
          <tbody>
            ${matches.map((lm) => `
              <tr data-lid="${esc(lm.lemmaId)}">
                <td><input type="text" class="adm-w armenian-serif" value="${esc(lm.word)}" style="width:140px" /></td>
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
            `).join('')}
          </tbody>
        </table>
      </div>
    `;

    enhanceSelects($('#admList', ws));

    $$('.adm-save', ws).forEach((btn) => {
      btn.addEventListener('click', () => {
        const row = btn.closest('tr');
        const lid = row.dataset.lid;
        const nextOv = getAdminOverrides();
        nextOv.edited[lid] = {
          word: $('.adm-w', row).value.trim(),
          partOfSpeech: $('.adm-p', row).value,
          lemmaType: $('.adm-t', row).value,
          definition: $('.adm-d', row).value.trim() || null
        };
        saveAdminOverrides(nextOv);
        renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects });
      });
    });

    $$('.adm-del', ws).forEach((btn) => {
      btn.addEventListener('click', () => {
        const lid = btn.closest('tr').dataset.lid;
        const nextOv = getAdminOverrides();
        if (!nextOv.deleted.includes(lid)) nextOv.deleted.push(lid);
        saveAdminOverrides(nextOv);
        renderAdminLexicon(ws, { state, posOptionsHtml, enhanceSelects });
      });
    });
  }

  $('#admSearchForm', ws).addEventListener('submit', (e) => {
    e.preventDefault();
    renderResults($('#admQuery', ws).value);
  });

  renderResults('');
}
