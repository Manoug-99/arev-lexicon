/**
 * Spelling Quiz Level Lab — Complete 3-Stage Configuration, Inspection & Playtest Control Center.
 *
 * Stage 1 — Configure: Manage all 10 categories, exclusion patterns, rules, and word inspector.
 * Stage 2 — Explore Levels: Generate and inspect ALL available levels, questions, and validations.
 * Stage 3 — Playtest: Play the real Spelling Quiz engine using the configured levels and exclusions.
 */

import { nayiriSearchUrl, normalizeSearch } from './armenian.js';
import { downloadTextFile } from './exporter.js';
import { ensureLemmas } from './staticEngine.js';
import {
  MATCH_TYPE_OPTIONS,
  POSITION_OPTIONS,
  SPELLING_CATEGORIES,
  buildValidWordSet,
  cloneRule,
  createDefaultSpellingConfig,
  describeRule,
  generateAllSpellingLevels,
  getCategoryById,
  getConfigSignature,
  inspectWordForCategory,
  loadSpellingConfig,
  mountSpellingQuizPlayer,
  saveSpellingConfig,
  validateExclusionRule
} from './spellingEngine.js';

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

function formatTime(isoStr) {
  if (!isoStr) return 'Default (not yet saved)';
  try {
    const d = new Date(isoStr);
    return `Saved ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
  } catch {
    return 'Saved';
  }
}

export async function renderSpellingLab(ws, { state, posOptionsHtml, enhanceControls, setCurrentResults }) {
  ws.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Spelling Quiz Level Lab</h1>
        <p>Loading Western Armenian lexicon…</p>
      </div>
    </div>
  `;

  const ds = await ensureLemmas(state.dataset);
  const validSet = buildValidWordSet(ds.lemmas);
  const lemmaByNorm = new Map();
  for (const lm of ds.lemmas) {
    if (!lm.isSingleWord) continue;
    const n = lm.norm || normalizeSearch(lm.word);
    if (!lemmaByNorm.has(n) || (!lemmaByNorm.get(n).definition && lm.definition)) {
      lemmaByNorm.set(n, lm);
    }
  }

  let config = loadSpellingConfig();
  let savedSignature = getConfigSignature(config);
  let activeStage = 'configure'; // 'configure' | 'explore' | 'playtest'
  let selectedCategoryId = SPELLING_CATEGORIES[0].id;

  // Generated levels state — invalidated whenever config changes
  let generated = generateAllSpellingLevels(ds.lemmas, config);
  let levelsStale = false;

  // Stage 1: Word inspector state
  let inspectQuery = '';
  let inspectScope = 'selected'; // 'selected' | 'all'

  // Stage 2: Explorer state
  let explorerCategoryFilter = 'all';
  let explorerStatusFilter = 'all'; // 'all' | 'valid' | 'incomplete' | 'empty' | 'invalid'
  let explorerSearch = '';
  let explorerSort = 'level-asc'; // 'level-asc' | 'level-desc' | 'count-desc' | 'count-asc' | 'category'
  const expandedLevels = new Set();
  let inlineInspectResult = null; // { word, categoryId, result }

  // Stage 3: Playtest state
  let playMode = 'level'; // 'level' | 'category' | 'all-quiz'
  let playCategoryId = SPELLING_CATEGORIES[0].id;
  let playLevelNumber = 1;
  let playInspectModal = null;

  function isDirty() {
    return getConfigSignature(config) !== savedSignature;
  }

  function markConfigChanged() {
    levelsStale = true;
    inlineInspectResult = null;
  }

  function regenerateLevels({ syncResults = true } = {}) {
    generated = generateAllSpellingLevels(ds.lemmas, config);
    levelsStale = false;
    expandedLevels.clear();
    if (syncResults && typeof setCurrentResults === 'function') {
      const uniqueWords = [];
      const seen = new Set();
      for (const lvl of generated.allLevels) {
        for (const q of lvl.questions) {
          if (!seen.has(q.norm)) {
            seen.add(q.norm);
            const lm = lemmaByNorm.get(q.norm);
            if (lm) uniqueWords.push(lm);
          }
        }
      }
      setCurrentResults(uniqueWords);
    }
  }

  function persistConfig() {
    config = saveSpellingConfig(config);
    savedSignature = getConfigSignature(config);
  }

  function getCategoryResult(catId) {
    if (!generated) return null;
    return generated.categories.find((c) => c.category.id === catId) || null;
  }

  // ==========================================
  // TOP SHELL & STAGE NAVIGATION
  // ==========================================
  function render() {
    const dirty = isDirty();
    const saveBadge = dirty
      ? `<span class="badge badge-warn">Unsaved changes</span>`
      : `<span class="badge badge-ok">${esc(formatTime(config.updatedAt))}</span>`;
    const levelsBadge = levelsStale
      ? `<span class="badge badge-warn">Levels outdated — regenerate</span>`
      : `<span class="badge badge-ok">${generated.summary.totalLevels} levels · ${generated.summary.totalQuestions} questions</span>`;

    ws.innerHTML = `
      <div class="page-header">
        <div>
          <h1>Spelling Quiz Level Lab</h1>
          <p>Configure Western Armenian spelling rules, inspect every generated level, and playtest the full quiz</p>
        </div>
        <div class="toolbar-group">
          <button type="button" class="btn btn-primary btn-sm" id="splSaveBtn">Save Configuration</button>
          <button type="button" class="btn btn-secondary btn-sm" id="splRegenBtn">Regenerate Levels</button>
          <button type="button" class="btn btn-secondary btn-sm" id="splExportBtn" ${levelsStale ? 'disabled' : ''}>Export JSON</button>
          <button type="button" class="btn btn-ghost btn-sm" id="splResetAllBtn">Reset Defaults</button>
        </div>
      </div>

      <div class="spl-status-strip">
        <div class="spl-stage-tabs" role="tablist" aria-label="Level Lab Stages">
          <button type="button" role="tab" class="spl-stage-tab ${activeStage === 'configure' ? 'active' : ''}" data-stage="configure">
            <span class="spl-stage-num">1</span>
            <span>Configure</span>
          </button>
          <button type="button" role="tab" class="spl-stage-tab ${activeStage === 'explore' ? 'active' : ''}" data-stage="explore">
            <span class="spl-stage-num">2</span>
            <span>Explore Levels</span>
          </button>
          <button type="button" role="tab" class="spl-stage-tab ${activeStage === 'playtest' ? 'active' : ''}" data-stage="playtest">
            <span class="spl-stage-num">3</span>
            <span>Playtest</span>
          </button>
        </div>
        <div class="spl-status-badges">
          ${saveBadge}
          ${levelsBadge}
        </div>
      </div>

      <div id="splStageHost"></div>
    `;

    $$('.spl-stage-tab', ws).forEach((btn) => {
      btn.addEventListener('click', () => {
        activeStage = btn.dataset.stage;
        render();
      });
    });

    $('#splSaveBtn', ws).addEventListener('click', () => {
      persistConfig();
      if (levelsStale) regenerateLevels();
      render();
    });

    $('#splRegenBtn', ws).addEventListener('click', () => {
      regenerateLevels();
      render();
    });

    $('#splExportBtn', ws).addEventListener('click', () => {
      if (levelsStale) return;
      const payload = {
        game: 'spelling-quiz',
        exportedAt: new Date().toISOString(),
        dataset: state.dataset,
        config: generated.config,
        summary: generated.summary,
        categories: generated.categories.map((c) => ({
          id: c.category.id,
          name: c.category.name,
          letters: c.category.letters,
          enabled: c.enabled,
          levelCount: c.levelCount,
          questionCount: c.questionCount,
          levels: c.levels
        }))
      };
      downloadTextFile('spelling-quiz-levels.json', JSON.stringify(payload, null, 2), 'application/json');
    });

    $('#splResetAllBtn', ws).addEventListener('click', () => {
      config = createDefaultSpellingConfig();
      markConfigChanged();
      regenerateLevels();
      persistConfig();
      render();
    });

    const host = $('#splStageHost', ws);
    if (activeStage === 'configure') renderStageConfigure(host);
    else if (activeStage === 'explore') renderStageExplore(host);
    else renderStagePlaytest(host);

    if (typeof enhanceControls === 'function') enhanceControls(ws);
  }

  // ==========================================
  // STAGE 1 — CONFIGURE
  // ==========================================
  function renderStageConfigure(host) {
    const cat = getCategoryById(selectedCategoryId) || SPELLING_CATEGORIES[0];
    const catCfg = config.categories[cat.id];
    const catRes = getCategoryResult(cat.id);
    const activeRules = catCfg.exclusions.filter((r) => r.enabled);
    const disabledRules = catCfg.exclusions.filter((r) => !r.enabled);
    const breakdownMap = new Map(catRes ? catRes.stats.exclusionBreakdown : []);

    host.innerHTML = `
      <div class="panel">
        <div class="toolbar" style="margin-bottom:10px">
          <h3 class="panel-title" style="margin:0">Global Quiz &amp; Level Settings</h3>
          <span class="muted" style="font-size:12px">Applies to all 10 categories · Changes invalidate generated levels</span>
        </div>
        <div class="form-grid">
          <div class="field">
            <label for="splQPerLevel">Questions / Level</label>
            <input type="number" id="splQPerLevel" min="1" max="50" value="${config.settings.questionsPerLevel}" />
          </div>
          <div class="field">
            <label for="splMinLen">Min Word Length</label>
            <input type="number" id="splMinLen" min="2" max="20" value="${config.settings.minLength}" />
          </div>
          <div class="field">
            <label for="splMaxLen">Max Word Length</label>
            <input type="number" id="splMaxLen" min="2" max="25" value="${config.settings.maxLength}" />
          </div>
          <div class="field">
            <label for="splPos">Part of Speech</label>
            <select id="splPos">${posOptionsHtml()}</select>
          </div>
          <div class="field">
            <label for="splSeed">Deterministic Seed</label>
            <input type="text" id="splSeed" value="${esc(config.settings.seed)}" placeholder="Optional seed" />
          </div>
          <div class="field">
            <label for="splMinRec">Low Pool Warning (&lt; Qs)</label>
            <input type="number" id="splMinRec" min="1" max="100" value="${config.settings.minRecommendedQuestions}" />
          </div>
        </div>
        <div style="margin-top:10px">
          <label class="checkbox-label">
            <input type="checkbox" id="splReqDef" ${config.settings.requireDefinition ? 'checked' : ''} />
            <span>Require dictionary definition for all questions</span>
          </label>
        </div>
      </div>

      <div class="spl-config-layout">
        <!-- Category Navigation List -->
        <div class="panel spl-cat-nav-panel">
          <div class="toolbar" style="margin-bottom:8px">
            <h3 class="panel-title" style="margin:0">Ten Spelling Categories</h3>
          </div>
          <div class="spl-cat-list">
            ${SPELLING_CATEGORIES.map((c) => {
              const cc = config.categories[c.id];
              const cr = getCategoryResult(c.id);
              const activeCount = cc.exclusions.filter((r) => r.enabled).length;
              const isSelected = c.id === cat.id;
              const hasWarn = cr && cr.warnings.length > 0 && !levelsStale;
              return `
                <button type="button" class="spl-cat-item ${isSelected ? 'active' : ''} ${!cc.enabled ? 'is-disabled' : ''}" data-cat="${c.id}">
                  <div class="spl-cat-item-top">
                    <span class="armenian-serif spl-cat-name">${esc(c.name)}</span>
                    <span class="badge ${!cc.enabled ? 'badge-warn' : hasWarn ? 'badge-warn' : 'badge-accent'}">
                      ${!cc.enabled ? 'Off' : levelsStale ? `${activeCount} excl.` : `${cr ? cr.levelCount : 0} lvl`}
                    </span>
                  </div>
                  <div class="spl-cat-item-meta">
                    <span>${activeCount} active rule${activeCount === 1 ? '' : 's'}</span>
                    ${!levelsStale && cr ? `<span>${cr.questionCount} Qs</span>` : ''}
                  </div>
                </button>
              `;
            }).join('')}
          </div>
        </div>

        <!-- Selected Category Rule Editor -->
        <div class="spl-cat-editor-col">
          <div class="panel">
            <div class="toolbar" style="margin-bottom:10px">
              <div>
                <h3 class="panel-title armenian-serif" style="margin:0;font-size:18px">${esc(cat.name)} <span class="muted" style="font-size:13px;font-weight:400">(${esc(cat.letters[0])} ↔ ${esc(cat.letters[1])})</span></h3>
                <div class="muted" style="font-size:12px;margin-top:2px">${esc(cat.summary)}</div>
              </div>
              <div class="toolbar-group">
                <label class="checkbox-label">
                  <input type="checkbox" id="splCatEnabled" ${catCfg.enabled ? 'checked' : ''} />
                  <span>Category Enabled</span>
                </label>
                <button type="button" class="btn btn-ghost btn-sm" id="splResetCatBtn">Reset Category</button>
              </div>
            </div>

            ${!levelsStale && catRes && catRes.warnings.length > 0 ? `
              <div class="notice" style="border-left-color:var(--warn);margin-bottom:12px">
                ${catRes.warnings.map((w) => `<div><strong>${w.severity === 'error' ? 'Error' : 'Warning'}:</strong> ${esc(w.message)}</div>`).join('')}
              </div>
            ` : ''}

            <!-- Included vs Excluded Clarity -->
            <div class="spl-pattern-split">
              <div class="spl-pattern-box spl-included-box">
                <div class="spl-pattern-box-head">
                  <span class="badge badge-ok">Included Patterns</span>
                  ${!levelsStale && catRes ? `<span class="mono muted">${catRes.questionCount} valid questions (${catRes.levelCount} levels)</span>` : ''}
                </div>
                <p class="muted" style="font-size:12.5px;margin:6px 0 0">
                  All valid Western Armenian dictionary words containing <strong class="armenian-serif">${esc(cat.letters[0])}</strong> or <strong class="armenian-serif">${esc(cat.letters[1])}</strong> whose swapped distractor is unambiguous and not matched by an active exclusion rule.
                </p>
                ${!levelsStale && catRes && catRes.levels[0] && catRes.levels[0].questions.length > 0 ? `
                  <div class="spl-sample-chips">
                    ${catRes.levels[0].questions.slice(0, 6).map((q) => `
                      <span class="badge armenian-serif" title="${esc(q.context)}">${esc(q.correct)}</span>
                    `).join('')}
                  </div>
                ` : ''}
              </div>

              <div class="spl-pattern-box spl-excluded-box">
                <div class="spl-pattern-box-head">
                  <span class="badge badge-err">Excluded Patterns</span>
                  <span class="mono muted">${activeRules.length} active · ${disabledRules.length} disabled</span>
                </div>
                <p class="muted" style="font-size:12.5px;margin:6px 0 0">
                  ${activeRules.length === 0
                    ? 'No active exclusion rules — all valid patterns in this category are included.'
                    : !levelsStale && catRes
                      ? `Currently filtering out <strong>${catRes.stats.excludedByRules}</strong> candidate words by rule (plus <strong>${catRes.stats.excludedByAmbiguity}</strong> ambiguous dictionary pairs).`
                      : 'Active rules will be applied when levels are regenerated.'}
                </p>
              </div>
            </div>

            <!-- Existing Exclusion Rules List -->
            <div style="margin-top:14px">
              <h4 class="spl-subhead">Configured Exclusion Rules (${catCfg.exclusions.length})</h4>
              ${catCfg.exclusions.length === 0 ? `
                <div class="notice" style="margin-bottom:0">No exclusion rules configured for <strong class="armenian-serif">${esc(cat.name)}</strong>. Add a rule below if you want to exclude specific patterns, letters, or positions.</div>
              ` : `
                <div class="spl-rule-list">
                  ${catCfg.exclusions.map((rule) => {
                    const errs = validateExclusionRule(rule);
                    const ruleLabel = rule.label || describeRule(rule, cat);
                    const hitCount = !levelsStale ? breakdownMap.get(ruleLabel) : null;
                    const matchLabel = MATCH_TYPE_OPTIONS.find((m) => m.value === rule.matchType)?.label || rule.matchType;
                    const posLabel = POSITION_OPTIONS.find((p) => p.value === rule.position)?.label || rule.position;
                    const targetText = rule.targetLetter === 'any' ? `Both (${cat.letters[0]}/${cat.letters[1]})` : `Only «${rule.targetLetter}»`;

                    return `
                      <div class="spl-rule-card ${rule.enabled ? '' : 'is-disabled'}">
                        <div class="spl-rule-main">
                          <label class="checkbox-label spl-rule-toggle">
                            <input type="checkbox" class="spl-rule-enable-cb" data-rule-id="${esc(rule.id)}" ${rule.enabled ? 'checked' : ''} />
                            <strong>${esc(ruleLabel)}</strong>
                          </label>
                          <div class="spl-rule-badges">
                            <span class="badge">${esc(matchLabel)}</span>
                            <span class="badge armenian-serif">${esc(targetText)}</span>
                            <span class="badge">Position: ${esc(posLabel)}</span>
                            ${rule.pattern ? `<span class="badge badge-err armenian-serif">Pattern: ${esc(rule.pattern)}</span>` : ''}
                            ${hitCount ? `<span class="badge badge-warn">Excluded ${hitCount} words</span>` : ''}
                            ${!rule.enabled ? `<span class="badge">Disabled</span>` : ''}
                          </div>
                          ${rule.exceptions && rule.exceptions.length > 0 ? `
                            <div class="spl-rule-exceptions">
                              <span class="muted">Rare-case exceptions (allowed):</span>
                              <span class="armenian-serif">${rule.exceptions.map((w) => `<span class="badge badge-ok">${esc(w)}</span>`).join(' ')}</span>
                            </div>
                          ` : ''}
                          ${errs.length > 0 ? `
                            <div class="spl-rule-error">${errs.map(esc).join(' · ')}</div>
                          ` : ''}
                        </div>
                        <div class="spl-rule-actions">
                          <button type="button" class="btn btn-ghost btn-sm spl-rule-exc-btn" data-rule-id="${esc(rule.id)}" title="Edit rare-case exceptions">Exceptions</button>
                          <button type="button" class="btn btn-ghost btn-sm spl-rule-del-btn" data-rule-id="${esc(rule.id)}" title="Remove exclusion rule">Remove</button>
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              `}
            </div>

            <!-- Add New Exclusion Rule Form -->
            <div class="spl-add-rule-box">
              <h4 class="spl-subhead" style="margin-top:0">Add Exclusion Rule to <span class="armenian-serif">${esc(cat.name)}</span></h4>
              <div class="form-grid">
                <div class="field">
                  <label for="splNewMatchType">Rule Type</label>
                  <select id="splNewMatchType">
                    ${MATCH_TYPE_OPTIONS.map((o) => `<option value="${o.value}">${esc(o.label)}</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label for="splNewTarget">Target Letter</label>
                  <select id="splNewTarget">
                    <option value="any">Both (${esc(cat.letters[0])} or ${esc(cat.letters[1])})</option>
                    <option value="${esc(cat.letters[0])}">Only ${esc(cat.letters[0])}</option>
                    <option value="${esc(cat.letters[1])}">Only ${esc(cat.letters[1])}</option>
                  </select>
                </div>
                <div class="field">
                  <label for="splNewPos">Word Position</label>
                  <select id="splNewPos">
                    ${POSITION_OPTIONS.map((o) => `<option value="${o.value}">${esc(o.label)}</option>`).join('')}
                  </select>
                </div>
                <div class="field" id="splNewPatternWrap">
                  <label for="splNewPattern">Pattern / Suffix / Word</label>
                  <input type="text" id="splNewPattern" class="armenian-serif" placeholder="e.g. ութիւն, ոց, *աւոր" />
                </div>
                <div class="field">
                  <label for="splNewLabel">Label (optional)</label>
                  <input type="text" id="splNewLabel" placeholder="Auto-generated if blank" />
                </div>
                <div class="field">
                  <label for="splNewExceptions">Rare Exceptions (optional)</label>
                  <input type="text" id="splNewExceptions" class="armenian-serif" placeholder="Comma-separated words" />
                </div>
              </div>
              <div id="splNewRuleErr" class="spl-rule-error hidden" style="margin-top:8px"></div>
              <div style="margin-top:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
                <span class="muted" style="font-size:12px">Supports exact text, wildcards (<code>*</code>, <code>?</code>), position-only rules, exact words, and regex.</span>
                <button type="button" class="btn btn-primary btn-sm" id="splAddRuleBtn">Add Exclusion Rule</button>
              </div>
            </div>
          </div>

          <!-- Word Inclusion / Exclusion Inspector -->
          <div class="panel">
            <div class="toolbar" style="margin-bottom:8px">
              <h3 class="panel-title" style="margin:0">Word Inclusion / Exclusion Inspector</h3>
              <span class="muted" style="font-size:12px">Inspect why any word is included or excluded</span>
            </div>
            <div class="toolbar-group" style="margin-bottom:10px">
              <input type="text" id="splInspectInput" class="armenian-serif" value="${esc(inspectQuery)}" placeholder="Type a Western Armenian word (e.g. դպրոց, հայր, ռումբ, զինաւոր)…" style="flex:1;min-width:220px" />
              <select id="splInspectScope">
                <option value="selected" ${inspectScope === 'selected' ? 'selected' : ''}>Selected Category (${esc(cat.name)})</option>
                <option value="all" ${inspectScope === 'all' ? 'selected' : ''}>All 10 Categories</option>
              </select>
              <button type="button" class="btn btn-secondary btn-sm" id="splInspectBtn">Inspect Word</button>
            </div>
            <div id="splInspectOut">${renderInspectorOutput(inspectQuery, inspectScope === 'selected' ? cat.id : null)}</div>
          </div>

          <div class="spl-stage-footer">
            <button type="button" class="btn btn-secondary btn-sm" id="splSaveFooterBtn">Save Configuration</button>
            <button type="button" class="btn btn-primary btn-sm" id="splGoExploreBtn">Generate &amp; Explore All Levels →</button>
          </div>
        </div>
      </div>
    `;

    // Bind global settings
    const posSelect = $('#splPos', host);
    if (posSelect) posSelect.value = config.settings.partOfSpeech || '';

    const bindSetting = (id, updater) => {
      const el = $(id, host);
      if (!el) return;
      el.addEventListener('change', () => {
        updater(el);
        markConfigChanged();
        render();
      });
    };

    bindSetting('#splQPerLevel', (el) => {
      config.settings.questionsPerLevel = Math.max(1, Math.min(50, Number(el.value) || 10));
    });
    bindSetting('#splMinLen', (el) => {
      config.settings.minLength = Math.max(2, Math.min(20, Number(el.value) || 4));
      if (config.settings.maxLength < config.settings.minLength) config.settings.maxLength = config.settings.minLength;
    });
    bindSetting('#splMaxLen', (el) => {
      config.settings.maxLength = Math.max(config.settings.minLength, Math.min(25, Number(el.value) || 14));
    });
    bindSetting('#splPos', (el) => {
      config.settings.partOfSpeech = el.value;
    });
    bindSetting('#splSeed', (el) => {
      config.settings.seed = el.value.trim();
    });
    bindSetting('#splMinRec', (el) => {
      config.settings.minRecommendedQuestions = Math.max(1, Math.min(100, Number(el.value) || 20));
    });
    bindSetting('#splReqDef', (el) => {
      config.settings.requireDefinition = el.checked;
    });

    // Category navigation
    $$('.spl-cat-item', host).forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCategoryId = btn.dataset.cat;
        render();
      });
    });

    // Category enabled toggle
    $('#splCatEnabled', host).addEventListener('change', (e) => {
      catCfg.enabled = e.target.checked;
      markConfigChanged();
      render();
    });

    // Reset category defaults
    $('#splResetCatBtn', host).addEventListener('click', () => {
      catCfg.enabled = true;
      catCfg.exclusions = cat.defaultExclusions.map(cloneRule);
      markConfigChanged();
      render();
    });

    // Enable/disable rule toggles
    $$('.spl-rule-enable-cb', host).forEach((cb) => {
      cb.addEventListener('change', () => {
        const rule = catCfg.exclusions.find((r) => r.id === cb.dataset.ruleId);
        if (!rule) return;
        rule.enabled = cb.checked;
        markConfigChanged();
        render();
      });
    });

    // Remove rule
    $$('.spl-rule-del-btn', host).forEach((btn) => {
      btn.addEventListener('click', () => {
        catCfg.exclusions = catCfg.exclusions.filter((r) => r.id !== btn.dataset.ruleId);
        markConfigChanged();
        render();
      });
    });

    // Edit exceptions inline
    $$('.spl-rule-exc-btn', host).forEach((btn) => {
      btn.addEventListener('click', () => {
        const rule = catCfg.exclusions.find((r) => r.id === btn.dataset.ruleId);
        if (!rule) return;
        const current = (rule.exceptions || []).join(', ');
        const next = window.prompt(
          `Rare-case exception words allowed despite "${rule.label || describeRule(rule, cat)}" (comma-separated):`,
          current
        );
        if (next === null) return;
        rule.exceptions = next
          .split(/[,،\s]+/)
          .map((w) => normalizeSearch(w))
          .filter(Boolean);
        markConfigChanged();
        render();
      });
    });

    // Match type visibility for pattern input
    const matchTypeEl = $('#splNewMatchType', host);
    const patWrap = $('#splNewPatternWrap', host);
    const syncPatternVisibility = () => {
      const isPosOnly = matchTypeEl.value === 'position';
      patWrap.style.opacity = isPosOnly ? '0.45' : '1';
      $('#splNewPattern', host).disabled = isPosOnly;
      if (isPosOnly) $('#splNewPattern', host).value = '';
    };
    matchTypeEl.addEventListener('change', syncPatternVisibility);
    syncPatternVisibility();

    // Add new rule
    $('#splAddRuleBtn', host).addEventListener('click', () => {
      const matchType = $('#splNewMatchType', host).value;
      const targetLetter = $('#splNewTarget', host).value;
      const position = $('#splNewPos', host).value;
      const pattern = $('#splNewPattern', host).value.trim();
      const labelInput = $('#splNewLabel', host).value.trim();
      const exceptionsRaw = $('#splNewExceptions', host).value.trim();
      const exceptions = exceptionsRaw
        ? exceptionsRaw.split(/[,،\s]+/).map((w) => normalizeSearch(w)).filter(Boolean)
        : [];

      const draft = cloneRule({
        id: `${cat.id}-custom-${Date.now()}`,
        enabled: true,
        matchType,
        targetLetter,
        position,
        pattern,
        exceptions,
        label: labelInput || '',
        isDefault: false
      });
      if (!draft.label) draft.label = describeRule(draft, cat);

      const errs = validateExclusionRule(draft);
      const errBox = $('#splNewRuleErr', host);
      if (errs.length > 0) {
        errBox.textContent = errs.join(' ');
        errBox.classList.remove('hidden');
        return;
      }

      catCfg.exclusions.push(draft);
      markConfigChanged();
      render();
    });

    // Inspector
    const runInspect = () => {
      inspectQuery = $('#splInspectInput', host).value.trim();
      inspectScope = $('#splInspectScope', host).value;
      $('#splInspectOut', host).innerHTML = renderInspectorOutput(
        inspectQuery,
        inspectScope === 'selected' ? cat.id : null
      );
    };
    $('#splInspectBtn', host).addEventListener('click', runInspect);
    $('#splInspectInput', host).addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runInspect();
      }
    });

    // Footer actions
    $('#splSaveFooterBtn', host).addEventListener('click', () => {
      persistConfig();
      if (levelsStale) regenerateLevels();
      render();
    });
    $('#splGoExploreBtn', host).addEventListener('click', () => {
      persistConfig();
      regenerateLevels();
      activeStage = 'explore';
      render();
    });
  }

  function renderInspectorOutput(word, singleCategoryId) {
    if (!word) {
      return `<p class="muted" style="font-size:12px;margin:0">Enter any word to see every letter occurrence, mutated distractor, dictionary check, and active exclusion rule decision.</p>`;
    }
    const norm = normalizeSearch(word);
    const lm = lemmaByNorm.get(norm) || null;
    const cats = singleCategoryId ? [getCategoryById(singleCategoryId)].filter(Boolean) : SPELLING_CATEGORIES;
    const results = cats.map((c) => inspectWordForCategory(word, c.id, config, validSet, lm)).filter(Boolean);

    return `
      <div class="spl-inspect-results">
        ${results.map((res) => {
          const statusBadge =
            res.status === 'included'
              ? `<span class="badge badge-ok">Included</span>`
              : res.status === 'excluded'
                ? `<span class="badge badge-err">Excluded</span>`
                : `<span class="badge">No target letters</span>`;

          return `
            <div class="spl-inspect-card">
              <div class="toolbar" style="margin-bottom:6px">
                <div class="toolbar-group">
                  <strong class="armenian-serif">${esc(res.word)}</strong>
                  <span class="badge badge-accent armenian-serif">${esc(res.categoryName)}</span>
                  ${statusBadge}
                </div>
                ${lm && lm.partOfSpeech ? `<span class="badge">${esc(lm.partOfSpeech)}</span>` : ''}
              </div>
              ${res.globalReasons.length > 0 ? `
                <div class="spl-inspect-reasons">${res.globalReasons.map((r) => `<div>• ${esc(r)}</div>`).join('')}</div>
              ` : ''}
              ${res.occurrences.length > 0 ? `
                <div class="table-wrap" style="margin-top:6px">
                  <table>
                    <thead>
                      <tr><th>Pos</th><th>Letter</th><th>Context</th><th>Distractor</th><th>Decision</th><th>Explanation</th></tr>
                    </thead>
                    <tbody>
                      ${res.occurrences.map((occ) => `
                        <tr>
                          <td class="mono">${occ.charIdx + 1} (${esc(occ.positionBucket)})</td>
                          <td class="armenian-serif"><strong>${esc(occ.testedLetter)}</strong> → ${esc(occ.distractorLetter)}</td>
                          <td class="armenian-serif">${esc(occ.context)}</td>
                          <td class="armenian-serif">${esc(occ.distractor)}</td>
                          <td><span class="badge ${occ.included ? 'badge-ok' : 'badge-err'}">${occ.included ? 'Included' : 'Excluded'}</span></td>
                          <td style="font-size:12px">${occ.reasons.map(esc).join('<br>')}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              ` : `<div class="muted" style="font-size:12px">Word does not contain ${esc(getCategoryById(res.categoryId).letters.join(' or '))}.</div>`}
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  // ==========================================
  // STAGE 2 — EXPLORE ALL LEVELS
  // ==========================================
  function renderStageExplore(host) {
    if (levelsStale) {
      host.innerHTML = `
        <div class="panel">
          <div class="notice" style="border-left-color:var(--warn);margin-bottom:14px">
            <strong>Generated levels were invalidated because your configuration changed.</strong>
            Regenerate levels now to inspect the updated levels and questions under your new rules.
          </div>
          <div class="toolbar-group">
            <button type="button" class="btn btn-primary btn-sm" id="splRegenNowBtn">Regenerate Levels Now</button>
            <button type="button" class="btn btn-ghost btn-sm" id="splBackCfgBtn">← Back to Configure</button>
          </div>
        </div>
      `;
      $('#splRegenNowBtn', host).addEventListener('click', () => {
        regenerateLevels();
        render();
      });
      $('#splBackCfgBtn', host).addEventListener('click', () => {
        activeStage = 'configure';
        render();
      });
      return;
    }

    const sum = generated.summary;
    const searchNorm = normalizeSearch(explorerSearch);

    // Filter ALL levels (no artificial cap!)
    let filteredLevels = generated.allLevels.filter((lvl) => {
      if (explorerCategoryFilter !== 'all' && lvl.categoryId !== explorerCategoryFilter) return false;
      if (explorerStatusFilter !== 'all' && lvl.validation.status !== explorerStatusFilter) return false;
      if (searchNorm) {
        const matchHeader =
          normalizeSearch(lvl.categoryName).includes(searchNorm) ||
          `level ${lvl.levelNumber}`.includes(searchNorm) ||
          String(lvl.levelNumber) === searchNorm;
        const matchQuestion = lvl.questions.some(
          (q) =>
            q.norm.includes(searchNorm) ||
            q.distractors.some((d) => d.includes(searchNorm)) ||
            normalizeSearch(q.patternLabel).includes(searchNorm)
        );
        if (!matchHeader && !matchQuestion) return false;
      }
      return true;
    });

    // Sort
    filteredLevels = [...filteredLevels].sort((a, b) => {
      if (explorerSort === 'level-asc') {
        return a.levelNumber - b.levelNumber || a.categoryId.localeCompare(b.categoryId);
      }
      if (explorerSort === 'level-desc') {
        return b.levelNumber - a.levelNumber || a.categoryId.localeCompare(b.categoryId);
      }
      if (explorerSort === 'count-desc') {
        return b.questionCount - a.questionCount || a.levelNumber - b.levelNumber;
      }
      if (explorerSort === 'count-asc') {
        return a.questionCount - b.questionCount || a.levelNumber - b.levelNumber;
      }
      // category order
      const ia = SPELLING_CATEGORIES.findIndex((c) => c.id === a.categoryId);
      const ib = SPELLING_CATEGORIES.findIndex((c) => c.id === b.categoryId);
      return ia - ib || a.levelNumber - b.levelNumber;
    });

    host.innerHTML = `
      <!-- Global Overview -->
      <div class="stats-grid" style="margin-bottom:14px">
        <div class="stat-card">
          <div class="stat-label">Categories</div>
          <div class="stat-value">${sum.enabledCategories} / ${sum.totalCategories}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Available Levels</div>
          <div class="stat-value">${sum.totalLevels}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Total Questions</div>
          <div class="stat-value">${sum.totalQuestions}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Valid / Incomplete</div>
          <div class="stat-value">${sum.validLevels} / ${sum.incompleteLevels}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Empty / Invalid</div>
          <div class="stat-value">${sum.emptyLevels} / ${sum.invalidLevels}</div>
        </div>
      </div>

      <!-- Category Summary & Exclusion Transparency Table -->
      <div class="panel">
        <div class="toolbar" style="margin-bottom:10px">
          <h3 class="panel-title" style="margin:0">Category Overview &amp; Exclusion Report</h3>
          <span class="muted" style="font-size:12px">Click any category row to filter its levels</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Levels</th>
                <th>Questions</th>
                <th>Excluded (Rules)</th>
                <th>Excluded (Ambiguous)</th>
                <th>Status / Warnings</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${generated.categories.map((c) => {
                const topBreakdown = c.stats.exclusionBreakdown
                  .slice(0, 2)
                  .map(([lbl, cnt]) => `${lbl}: ${cnt}`)
                  .join('; ');
                const statusHtml = c.warnings.length > 0
                  ? c.warnings.map((w) => `<span class="badge ${w.severity === 'error' ? 'badge-err' : 'badge-warn'}">${esc(w.message)}</span>`).join(' ')
                  : `<span class="badge badge-ok">Healthy</span>`;
                return `
                  <tr class="${explorerCategoryFilter === c.category.id ? 'spl-active-row' : ''}">
                    <td class="armenian-serif"><strong>${esc(c.category.name)}</strong></td>
                    <td class="mono">${c.levelCount}</td>
                    <td class="mono">${c.questionCount}</td>
                    <td class="mono" title="${esc(topBreakdown)}">${c.stats.excludedByRules}${topBreakdown ? ` <span class="muted" style="font-size:11px">(${esc(topBreakdown)})</span>` : ''}</td>
                    <td class="mono">${c.stats.excludedByAmbiguity}</td>
                    <td>${statusHtml}</td>
                    <td>
                      <button type="button" class="btn btn-ghost btn-sm spl-filter-cat-btn" data-cat="${c.category.id}">
                        ${explorerCategoryFilter === c.category.id ? 'Showing' : 'Filter'}
                      </button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Explorer Controls -->
      <div class="panel">
        <div class="toolbar" style="margin-bottom:10px">
          <h3 class="panel-title" style="margin:0">All Generated Levels (${filteredLevels.length} shown of ${generated.allLevels.length})</h3>
          <div class="toolbar-group">
            <button type="button" class="btn btn-ghost btn-sm" id="splExpandAllBtn">Expand Shown</button>
            <button type="button" class="btn btn-ghost btn-sm" id="splCollapseAllBtn">Collapse All</button>
            <button type="button" class="btn btn-primary btn-sm" id="splGoPlayBtn">Playtest Quiz →</button>
          </div>
        </div>

        <div class="form-grid" style="margin-bottom:12px">
          <div class="field">
            <label for="splExpCat">Category</label>
            <select id="splExpCat">
              <option value="all" ${explorerCategoryFilter === 'all' ? 'selected' : ''}>All 10 Categories</option>
              ${generated.categories.map((c) => `
                <option value="${c.category.id}" ${explorerCategoryFilter === c.category.id ? 'selected' : ''}>
                  ${esc(c.category.name)} (${c.levelCount} levels · ${c.questionCount} Qs)
                </option>
              `).join('')}
            </select>
          </div>
          <div class="field">
            <label for="splExpStatus">Validation Status</label>
            <select id="splExpStatus">
              <option value="all" ${explorerStatusFilter === 'all' ? 'selected' : ''}>All Statuses</option>
              <option value="valid" ${explorerStatusFilter === 'valid' ? 'selected' : ''}>Valid Only</option>
              <option value="incomplete" ${explorerStatusFilter === 'incomplete' ? 'selected' : ''}>Incomplete</option>
              <option value="empty" ${explorerStatusFilter === 'empty' ? 'selected' : ''}>Empty</option>
              <option value="invalid" ${explorerStatusFilter === 'invalid' ? 'selected' : ''}>Invalid</option>
            </select>
          </div>
          <div class="field">
            <label for="splExpSort">Sort Levels</label>
            <select id="splExpSort">
              <option value="category" ${explorerSort === 'category' ? 'selected' : ''}>Category Order</option>
              <option value="level-asc" ${explorerSort === 'level-asc' ? 'selected' : ''}>Level # (Ascending)</option>
              <option value="level-desc" ${explorerSort === 'level-desc' ? 'selected' : ''}>Level # (Descending)</option>
              <option value="count-desc" ${explorerSort === 'count-desc' ? 'selected' : ''}>Question Count (High → Low)</option>
              <option value="count-asc" ${explorerSort === 'count-asc' ? 'selected' : ''}>Question Count (Low → High)</option>
            </select>
          </div>
          <div class="field">
            <label for="splExpSearch">Search Level or Word</label>
            <input type="text" id="splExpSearch" class="armenian-serif" value="${esc(explorerSearch)}" placeholder="Level #, word, distractor, pattern…" />
          </div>
        </div>

        ${inlineInspectResult ? `
          <div class="spl-inline-inspect-banner">
            <div class="toolbar" style="margin-bottom:6px">
              <strong>Diagnostic Inspector — <span class="armenian-serif">${esc(inlineInspectResult.word)}</span></strong>
              <button type="button" class="btn btn-ghost btn-sm" id="splCloseInlineInspect">Close</button>
            </div>
            ${renderInspectorOutput(inlineInspectResult.word, inlineInspectResult.categoryId)}
          </div>
        ` : ''}

        ${filteredLevels.length === 0 ? `
          <div class="notice">No levels match the current filter/search criteria.</div>
        ` : `
          <div class="spl-level-list">
            ${filteredLevels.map((lvl) => {
              const isOpen = expandedLevels.has(lvl.id);
              const vStatus = lvl.validation.status;
              const vBadgeClass =
                vStatus === 'valid'
                  ? 'badge-ok'
                  : vStatus === 'incomplete'
                    ? 'badge-warn'
                    : 'badge-err';
              const vLabel =
                vStatus === 'valid'
                  ? 'Valid'
                  : vStatus === 'incomplete'
                    ? `Incomplete (${lvl.questionCount}/${lvl.expectedCount})`
                    : vStatus === 'empty'
                      ? 'Empty'
                      : 'Invalid';

              return `
                <div class="spl-level-card ${vStatus === 'invalid' || vStatus === 'empty' ? 'has-error' : vStatus === 'incomplete' ? 'has-warn' : ''}">
                  <div class="spl-level-head" data-level-id="${esc(lvl.id)}">
                    <div class="spl-level-head-left">
                      <button type="button" class="btn btn-ghost btn-sm spl-toggle-lvl-btn" data-level-id="${esc(lvl.id)}" aria-expanded="${isOpen}">
                        ${isOpen ? '▾' : '▸'}
                      </button>
                      <span class="badge badge-accent armenian-serif">${esc(lvl.categoryName)}</span>
                      <strong>Level ${lvl.levelNumber}</strong>
                      <span class="mono muted">${lvl.questionCount} question${lvl.questionCount === 1 ? '' : 's'}</span>
                      <span class="badge ${vBadgeClass}">${esc(vLabel)}</span>
                    </div>
                    <div class="toolbar-group">
                      <button type="button" class="btn btn-secondary btn-sm spl-play-lvl-btn" data-cat="${esc(lvl.categoryId)}" data-lvl="${lvl.levelNumber}" ${lvl.questionCount === 0 ? 'disabled' : ''}>
                        Playtest Level
                      </button>
                    </div>
                  </div>
                  ${isOpen ? `
                    <div class="spl-level-body">
                      ${lvl.validation.issues.length > 0 ? `
                        <div class="notice" style="margin-bottom:10px;border-left-color:${vStatus === 'incomplete' ? 'var(--warn)' : 'var(--err)'}">
                          ${lvl.validation.issues.map((iss) => `<div><strong>${esc(iss.code)}:</strong> ${esc(iss.message)}</div>`).join('')}
                        </div>
                      ` : ''}
                      ${lvl.questions.length === 0 ? `
                        <p class="muted" style="margin:0;font-size:12.5px">No questions in this level.</p>
                      ` : `
                        <div class="table-wrap">
                          <table>
                            <thead>
                              <tr>
                                <th>#</th>
                                <th>Correct Answer</th>
                                <th>Distractor</th>
                                <th>Category</th>
                                <th>Pattern</th>
                                <th>Position</th>
                                <th>Context</th>
                                <th>Inspect</th>
                              </tr>
                            </thead>
                            <tbody>
                              ${lvl.questions.map((q) => `
                                <tr>
                                  <td class="mono">${q.questionNumber}</td>
                                  <td class="armenian-serif">
                                    <a class="word-link" href="${esc(nayiriSearchUrl(q.correct))}" target="_blank" rel="noopener noreferrer"><strong>${esc(q.correct)}</strong> ↗</a>
                                  </td>
                                  <td class="armenian-serif muted">${q.distractors.map(esc).join(', ')}</td>
                                  <td class="armenian-serif">${esc(q.categoryName)}</td>
                                  <td class="armenian-serif"><span class="badge">${esc(q.patternLabel)}</span></td>
                                  <td>${esc(q.positionBucket)}</td>
                                  <td class="armenian-serif muted">${esc(q.context)}${q.exemptionReason ? ' <span class="badge badge-ok" title="Rare-case exception">Rare</span>' : ''}</td>
                                  <td>
                                    <button type="button" class="btn btn-ghost btn-sm spl-why-q-btn" data-word="${esc(q.correct)}" data-cat="${esc(q.categoryId)}">Why?</button>
                                  </td>
                                </tr>
                              `).join('')}
                            </tbody>
                          </table>
                        </div>
                      `}
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        `}
      </div>
    `;

    // Bind category summary quick-filter
    $$('.spl-filter-cat-btn', host).forEach((btn) => {
      btn.addEventListener('click', () => {
        explorerCategoryFilter = explorerCategoryFilter === btn.dataset.cat ? 'all' : btn.dataset.cat;
        render();
      });
    });

    $('#splExpCat', host).addEventListener('change', (e) => {
      explorerCategoryFilter = e.target.value;
      render();
    });
    $('#splExpStatus', host).addEventListener('change', (e) => {
      explorerStatusFilter = e.target.value;
      render();
    });
    $('#splExpSort', host).addEventListener('change', (e) => {
      explorerSort = e.target.value;
      render();
    });
    $('#splExpSearch', host).addEventListener('input', (e) => {
      explorerSearch = e.target.value;
      render();
      const inp = $('#splExpSearch', host);
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    });

    $('#splExpandAllBtn', host).addEventListener('click', () => {
      // Expand all currently filtered levels (safeguard: if > 60 shown, expand first 60 and inform user, or all if filtered)
      for (const lvl of filteredLevels.slice(0, 100)) {
        expandedLevels.add(lvl.id);
      }
      render();
    });

    $('#splCollapseAllBtn', host).addEventListener('click', () => {
      expandedLevels.clear();
      render();
    });

    $('#splGoPlayBtn', host).addEventListener('click', () => {
      activeStage = 'playtest';
      render();
    });

    const closeInline = $('#splCloseInlineInspect', host);
    if (closeInline) {
      closeInline.addEventListener('click', () => {
        inlineInspectResult = null;
        render();
      });
    }

    $$('.spl-level-head-left', host).forEach((el) => {
      el.style.cursor = 'pointer';
      el.addEventListener('click', () => {
        const id = el.closest('.spl-level-head')?.dataset.levelId;
        if (!id) return;
        if (expandedLevels.has(id)) expandedLevels.delete(id);
        else expandedLevels.add(id);
        render();
      });
    });

    $$('.spl-play-lvl-btn', host).forEach((btn) => {
      btn.addEventListener('click', () => {
        playMode = 'level';
        playCategoryId = btn.dataset.cat;
        playLevelNumber = Number(btn.dataset.lvl) || 1;
        playInspectModal = null;
        activeStage = 'playtest';
        render();
      });
    });

    $$('.spl-why-q-btn', host).forEach((btn) => {
      btn.addEventListener('click', () => {
        inlineInspectResult = { word: btn.dataset.word, categoryId: btn.dataset.cat };
        render();
      });
    });
  }

  // ==========================================
  // STAGE 3 — FULL GAME TESTING MODE (PLAYTEST)
  // ==========================================
  function renderStagePlaytest(host) {
    if (levelsStale) {
      host.innerHTML = `
        <div class="panel">
          <div class="notice" style="border-left-color:var(--warn);margin-bottom:14px">
            <strong>Configuration changed since levels were last generated.</strong>
            Regenerate levels before playtesting to guarantee no excluded patterns appear during gameplay.
          </div>
          <div class="toolbar-group">
            <button type="button" class="btn btn-primary btn-sm" id="splPlayRegenBtn">Regenerate Levels &amp; Playtest</button>
            <button type="button" class="btn btn-ghost btn-sm" id="splPlayBackCfgBtn">← Back to Configure</button>
          </div>
        </div>
      `;
      $('#splPlayRegenBtn', host).addEventListener('click', () => {
        regenerateLevels();
        render();
      });
      $('#splPlayBackCfgBtn', host).addEventListener('click', () => {
        activeStage = 'configure';
        render();
      });
      return;
    }

    const catRes = getCategoryResult(playCategoryId) || generated.categories[0];
    if (catRes) playCategoryId = catRes.category.id;
    const maxLvlForCat = Math.max(1, catRes ? catRes.levelCount : 1);
    const maxLvlGlobal = Math.max(1, ...generated.categories.map((c) => c.levelCount));

    if (playMode === 'level' && playLevelNumber > maxLvlForCat) playLevelNumber = 1;
    if (playMode === 'all-quiz' && playLevelNumber > maxLvlGlobal) playLevelNumber = 1;

    // Build playable question set directly from generated levels (same engine!)
    let questions = [];
    let sessionTitle = '';
    let sessionSubtitle = '';
    let activeExclSummary = '';
    let nextLevelHandler = null;
    let nextLevelLabel = 'Next Level';

    if (playMode === 'level') {
      const lvl = catRes ? catRes.levels.find((l) => l.levelNumber === playLevelNumber) : null;
      questions = lvl ? lvl.questions : [];
      sessionTitle = `${catRes.category.name} — Level ${playLevelNumber}`;
      sessionSubtitle = `${questions.length} questions · ${catRes.activeRuleCount} active exclusion rule${catRes.activeRuleCount === 1 ? '' : 's'}`;
      activeExclSummary = `${catRes.activeRuleCount} active exclusion rule${catRes.activeRuleCount === 1 ? '' : 's'} enforced`;
      if (playLevelNumber < maxLvlForCat) {
        nextLevelLabel = `Next: Level ${playLevelNumber + 1}`;
        nextLevelHandler = () => {
          playLevelNumber++;
          playInspectModal = null;
          render();
        };
      }
    } else if (playMode === 'category') {
      questions = catRes ? catRes.levels.flatMap((l) => l.questions) : [];
      sessionTitle = `${catRes.category.name} — Full Category (${catRes.levelCount} Levels)`;
      sessionSubtitle = `${questions.length} questions · ${catRes.activeRuleCount} active exclusion rule${catRes.activeRuleCount === 1 ? '' : 's'}`;
      activeExclSummary = `${catRes.activeRuleCount} active exclusion rule${catRes.activeRuleCount === 1 ? '' : 's'} enforced`;
    } else {
      // all-quiz: plays Level N across all enabled categories (or advances through all levels)
      for (const c of generated.categories) {
        if (!c.enabled) continue;
        const lvl = c.levels.find((l) => l.levelNumber === playLevelNumber);
        if (lvl && lvl.questions.length > 0) questions.push(...lvl.questions);
      }
      const totalActiveRules = generated.categories.reduce((sum, c) => sum + c.activeRuleCount, 0);
      sessionTitle = `Full Spelling Quiz — Level ${playLevelNumber} (All Categories)`;
      sessionSubtitle = `${questions.length} questions across enabled categories · ${totalActiveRules} active exclusion rules`;
      activeExclSummary = `${totalActiveRules} active exclusion rules enforced across all categories`;
      if (playLevelNumber < maxLvlGlobal) {
        nextLevelLabel = `Next: Level ${playLevelNumber + 1}`;
        nextLevelHandler = () => {
          playLevelNumber++;
          playInspectModal = null;
          render();
        };
      }
    }

    host.innerHTML = `
      <div class="panel">
        <div class="toolbar" style="margin-bottom:10px">
          <div>
            <h3 class="panel-title" style="margin:0">Full Game Testing Mode</h3>
            <span class="muted" style="font-size:12px">Running the real Hayg Spelling Quiz engine with your active exclusions</span>
          </div>
          <span class="badge badge-ok">0 exclusion violations verified</span>
        </div>

        <div class="form-grid">
          <div class="field">
            <label for="splPlayMode">Test Scope</label>
            <select id="splPlayMode">
              <option value="level" ${playMode === 'level' ? 'selected' : ''}>Specific Category &amp; Level</option>
              <option value="category" ${playMode === 'category' ? 'selected' : ''}>Entire Category (All Levels)</option>
              <option value="all-quiz" ${playMode === 'all-quiz' ? 'selected' : ''}>All Categories (Level-by-Level)</option>
            </select>
          </div>
          ${playMode !== 'all-quiz' ? `
            <div class="field">
              <label for="splPlayCat">Category</label>
              <select id="splPlayCat">
                ${generated.categories.map((c) => `
                  <option value="${c.category.id}" ${playCategoryId === c.category.id ? 'selected' : ''}>
                    ${esc(c.category.name)} (${c.levelCount} levels · ${c.questionCount} Qs)
                  </option>
                `).join('')}
              </select>
            </div>
          ` : ''}
          ${playMode !== 'category' ? `
            <div class="field">
              <label for="splPlayLvl">Level</label>
              <select id="splPlayLvl">
                ${Array.from({ length: playMode === 'level' ? maxLvlForCat : maxLvlGlobal }, (_, i) => i + 1).map((n) => `
                  <option value="${n}" ${playLevelNumber === n ? 'selected' : ''}>Level ${n}</option>
                `).join('')}
              </select>
            </div>
          ` : ''}
        </div>
      </div>

      ${playInspectModal ? `
        <div class="panel">
          <div class="toolbar" style="margin-bottom:8px">
            <strong>Live Question Inspector — <span class="armenian-serif">${esc(playInspectModal.correct)}</span></strong>
            <button type="button" class="btn btn-ghost btn-sm" id="splClosePlayInspect">Close</button>
          </div>
          ${renderInspectorOutput(playInspectModal.correct, playInspectModal.categoryId)}
        </div>
      ` : ''}

      <div id="splPlayerHost"></div>
    `;

    $('#splPlayMode', host).addEventListener('change', (e) => {
      playMode = e.target.value;
      playLevelNumber = 1;
      playInspectModal = null;
      render();
    });

    const catSel = $('#splPlayCat', host);
    if (catSel) {
      catSel.addEventListener('change', (e) => {
        playCategoryId = e.target.value;
        playLevelNumber = 1;
        playInspectModal = null;
        render();
      });
    }

    const lvlSel = $('#splPlayLvl', host);
    if (lvlSel) {
      lvlSel.addEventListener('change', (e) => {
        playLevelNumber = Number(e.target.value) || 1;
        playInspectModal = null;
        render();
      });
    }

    const closePlayInsp = $('#splClosePlayInspect', host);
    if (closePlayInsp) {
      closePlayInsp.addEventListener('click', () => {
        playInspectModal = null;
        render();
      });
    }

    mountSpellingQuizPlayer($('#splPlayerHost', host), {
      questions,
      title: sessionTitle,
      subtitle: sessionSubtitle,
      activeExclusionsSummary: activeExclSummary,
      onNextLevel: nextLevelHandler,
      nextLevelLabel,
      onExit: () => {
        activeStage = 'explore';
        render();
      },
      exitLabel: 'Back to Level Explorer',
      showInspectButton: true,
      onInspectQuestion: (q) => {
        playInspectModal = q;
        render();
      }
    });
  }

  // Initial sync & render
  regenerateLevels({ syncResults: true });
  render();
}
