/**
 * Shared Western Armenian Spelling Quiz Engine, Configurable Exclusion System,
 * Level Generator, Automatic Validator, and Playable Game Controller.
 *
 * Used by both the real Spelling Quiz game (`games.js`) and the Spelling Quiz
 * Level Lab (`spellingLab.js`) so configuration, validation, and gameplay
 * always share one single source of truth.
 */

import { isSingleArmenianWord, nayiriSearchUrl, normalizeSearch } from './armenian.js';

export const SPELLING_CONFIG_STORAGE_KEY = 'arev_spelling_quiz_config_v2';
export const SPELLING_CONFIG_VERSION = 2;

export const POSITION_OPTIONS = [
  { value: 'anywhere', label: 'Anywhere' },
  { value: 'beginning', label: 'Beginning' },
  { value: 'middle', label: 'Middle' },
  { value: 'ending', label: 'Ending' }
];

export const MATCH_TYPE_OPTIONS = [
  { value: 'pattern', label: 'Text / Wildcard Pattern' },
  { value: 'position', label: 'Letter Position Only' },
  { value: 'exact_word', label: 'Exact Word' },
  { value: 'regex', label: 'Regex Pattern' }
];

/**
 * The 10 canonical Western Armenian spelling quiz categories.
 */
export const SPELLING_CATEGORIES = [
  {
    id: 'bp',
    name: 'Բ թէ Փ',
    letters: ['բ', 'փ'],
    upperLetters: ['Բ', 'Փ'],
    summary: 'Include all valid patterns.',
    defaultExclusions: []
  },
  {
    id: 'gq',
    name: 'Գ թէ Ք',
    letters: ['գ', 'ք'],
    upperLetters: ['Գ', 'Ք'],
    summary: 'Include all valid patterns.',
    defaultExclusions: []
  },
  {
    id: 'dt',
    name: 'Դ թէ Թ',
    letters: ['դ', 'թ'],
    upperLetters: ['Դ', 'Թ'],
    summary: 'Include all, except questions about Թ in the ending ութիւն.',
    defaultExclusions: [
      {
        id: 'dt-utyun-t',
        enabled: true,
        label: 'Թ in -ութիւն ending',
        matchType: 'pattern',
        pattern: 'ութիւն',
        position: 'ending',
        targetLetter: 'թ',
        exceptions: [],
        isDefault: true
      }
    ]
  },
  {
    id: 'ee',
    name: 'Ե թէ Է',
    letters: ['ե', 'է'],
    upperLetters: ['Ե', 'Է'],
    summary: 'Exclude questions asking whether the first or last letter is Ե or Է.',
    defaultExclusions: [
      {
        id: 'ee-first-letter',
        enabled: true,
        label: 'First letter (Ե or Է)',
        matchType: 'position',
        pattern: '',
        position: 'beginning',
        targetLetter: 'any',
        exceptions: [],
        isDefault: true
      },
      {
        id: 'ee-last-letter',
        enabled: true,
        label: 'Last letter (Ե or Է)',
        matchType: 'position',
        pattern: '',
        position: 'ending',
        targetLetter: 'any',
        exceptions: [],
        isDefault: true
      }
    ]
  },
  {
    id: 'dzts',
    name: 'Ձ թէ Ց',
    letters: ['ձ', 'ց'],
    upperLetters: ['Ձ', 'Ց'],
    summary: 'Exclude questions about the ց / ոց ending.',
    defaultExclusions: [
      {
        id: 'dzts-ots-ending',
        enabled: true,
        label: 'Ց in -ոց ending',
        matchType: 'pattern',
        pattern: 'ոց',
        position: 'ending',
        targetLetter: 'ց',
        exceptions: [],
        isDefault: true
      },
      {
        id: 'dzts-ts-ending',
        enabled: true,
        label: 'Word-final -ց ending',
        matchType: 'pattern',
        pattern: 'ց',
        position: 'ending',
        targetLetter: 'ց',
        exceptions: [],
        isDefault: true
      }
    ]
  },
  {
    id: 'yh',
    name: 'Յ թէ Հ',
    letters: ['յ', 'հ'],
    upperLetters: ['Յ', 'Հ'],
    summary: 'Exclude Յ in այ patterns. Exclude questions about the last letter.',
    defaultExclusions: [
      {
        id: 'yh-ay-pattern',
        enabled: true,
        label: 'Յ in այ pattern',
        matchType: 'pattern',
        pattern: 'այ',
        position: 'anywhere',
        targetLetter: 'յ',
        exceptions: [],
        isDefault: true
      },
      {
        id: 'yh-last-letter',
        enabled: true,
        label: 'Last letter (Յ or Հ)',
        matchType: 'position',
        pattern: '',
        position: 'ending',
        targetLetter: 'any',
        exceptions: [],
        isDefault: true
      }
    ]
  },
  {
    id: 'rr',
    name: 'Ռ թէ Ր',
    letters: ['ռ', 'ր'],
    upperLetters: ['Ռ', 'Ր'],
    summary: 'Exclude questions asking about the first letter when the answer is Ռ, except in very rare cases.',
    defaultExclusions: [
      {
        id: 'rr-first-r',
        enabled: true,
        label: 'First letter when answer is Ռ (except rare cases)',
        matchType: 'position',
        pattern: '',
        position: 'beginning',
        targetLetter: 'ռ',
        exceptions: ['ռումբ', 'ռահվիրայ', 'ռատիօ'],
        isDefault: true
      }
    ]
  },
  {
    id: 'oo',
    name: 'Ո թէ Օ',
    letters: ['ո', 'օ'],
    upperLetters: ['Ո', 'Օ'],
    summary: 'Exclude Ո in the patterns աւոր and ութիւն.',
    defaultExclusions: [
      {
        id: 'oo-avor',
        enabled: true,
        label: 'Ո in աւոր pattern',
        matchType: 'pattern',
        pattern: 'աւոր',
        position: 'anywhere',
        targetLetter: 'ո',
        exceptions: [],
        isDefault: true
      },
      {
        id: 'oo-utyun',
        enabled: true,
        label: 'Ո in ութիւն pattern',
        matchType: 'pattern',
        pattern: 'ութիւն',
        position: 'anywhere',
        targetLetter: 'ո',
        exceptions: [],
        isDefault: true
      }
    ]
  },
  {
    id: 'vw',
    name: 'Վ թէ Ւ',
    letters: ['վ', 'ւ'],
    upperLetters: ['Վ', 'Ւ'],
    summary: 'Exclude patterns involving ու, ութիւն and իւն.',
    defaultExclusions: [
      {
        id: 'vw-ou',
        enabled: true,
        label: 'Patterns involving ու',
        matchType: 'pattern',
        pattern: 'ու',
        position: 'anywhere',
        targetLetter: 'any',
        exceptions: [],
        isDefault: true
      },
      {
        id: 'vw-utyun',
        enabled: true,
        label: 'Patterns involving ութիւն',
        matchType: 'pattern',
        pattern: 'ութիւն',
        position: 'anywhere',
        targetLetter: 'any',
        exceptions: [],
        isDefault: true
      },
      {
        id: 'vw-iwn',
        enabled: true,
        label: 'Patterns involving իւն',
        matchType: 'pattern',
        pattern: 'իւն',
        position: 'anywhere',
        targetLetter: 'any',
        exceptions: [],
        isDefault: true
      }
    ]
  },
  {
    id: 'chj',
    name: 'Չ թէ Ջ',
    letters: ['չ', 'ջ'],
    upperLetters: ['Չ', 'Ջ'],
    summary: 'Include all valid patterns.',
    defaultExclusions: []
  }
];

export const CATEGORY_MAP = new Map(SPELLING_CATEGORIES.map((c) => [c.id, c]));

export function getCategoryById(id) {
  return CATEGORY_MAP.get(id) || null;
}

export function cloneRule(rule) {
  return {
    id: String(rule.id || `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
    enabled: rule.enabled !== false,
    label: String(rule.label || '').trim(),
    matchType: MATCH_TYPE_OPTIONS.some((o) => o.value === rule.matchType) ? rule.matchType : 'pattern',
    pattern: String(rule.pattern || '').trim(),
    position: POSITION_OPTIONS.some((o) => o.value === rule.position) ? rule.position : 'anywhere',
    targetLetter: String(rule.targetLetter || 'any'),
    exceptions: Array.isArray(rule.exceptions)
      ? rule.exceptions.map((w) => normalizeSearch(w)).filter(Boolean)
      : [],
    isDefault: Boolean(rule.isDefault)
  };
}

export function createDefaultSpellingConfig() {
  const categories = {};
  for (const cat of SPELLING_CATEGORIES) {
    categories[cat.id] = {
      enabled: true,
      exclusions: cat.defaultExclusions.map(cloneRule)
    };
  }
  return {
    version: SPELLING_CONFIG_VERSION,
    updatedAt: null,
    settings: {
      questionsPerLevel: 10,
      minLength: 4,
      maxLength: 14,
      partOfSpeech: '',
      requireDefinition: false,
      seed: 'hayg-spelling-v1',
      minRecommendedQuestions: 20
    },
    categories
  };
}

export function normalizeSpellingConfig(raw) {
  const base = createDefaultSpellingConfig();
  if (!raw || typeof raw !== 'object') return base;

  if (raw.settings && typeof raw.settings === 'object') {
    const s = raw.settings;
    base.settings.questionsPerLevel = Math.max(1, Math.min(50, Number(s.questionsPerLevel) || 10));
    base.settings.minLength = Math.max(2, Math.min(20, Number(s.minLength) || 4));
    base.settings.maxLength = Math.max(base.settings.minLength, Math.min(25, Number(s.maxLength) || 14));
    base.settings.partOfSpeech = typeof s.partOfSpeech === 'string' ? s.partOfSpeech : '';
    base.settings.requireDefinition = Boolean(s.requireDefinition);
    base.settings.seed = typeof s.seed === 'string' ? s.seed : 'hayg-spelling-v1';
    base.settings.minRecommendedQuestions = Math.max(1, Math.min(100, Number(s.minRecommendedQuestions) || 20));
  }

  base.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;

  if (raw.categories && typeof raw.categories === 'object') {
    for (const cat of SPELLING_CATEGORIES) {
      const incoming = raw.categories[cat.id];
      if (!incoming || typeof incoming !== 'object') continue;
      base.categories[cat.id] = {
        enabled: incoming.enabled !== false,
        exclusions: Array.isArray(incoming.exclusions)
          ? incoming.exclusions.map(cloneRule)
          : cat.defaultExclusions.map(cloneRule)
      };
    }
  }

  return base;
}

export function loadSpellingConfig() {
  try {
    const text = localStorage.getItem(SPELLING_CONFIG_STORAGE_KEY);
    if (!text) return createDefaultSpellingConfig();
    return normalizeSpellingConfig(JSON.parse(text));
  } catch {
    return createDefaultSpellingConfig();
  }
}

export function saveSpellingConfig(config) {
  const normalized = normalizeSpellingConfig(config);
  normalized.updatedAt = new Date().toISOString();
  try {
    localStorage.setItem(SPELLING_CONFIG_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage quota errors
  }
  return normalized;
}

export function getConfigSignature(config) {
  const normalized = normalizeSpellingConfig(config);
  const stable = {
    settings: normalized.settings,
    categories: normalized.categories
  };
  return JSON.stringify(stable);
}

// ==========================================
// DETERMINISTIC SEEDED PRNG
// ==========================================
export function makeSeededRng(seedStr) {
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

// ==========================================
// EXCLUSION RULE EVALUATION
// ==========================================
function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wildcardToRegExpSource(pattern) {
  return Array.from(pattern)
    .map((ch) => {
      if (ch === '*') return '.*';
      if (ch === '?') return '.';
      return escapeRegExp(ch);
    })
    .join('');
}

function spanMatchesPosition(start, end, totalLen, position) {
  if (position === 'beginning') return start === 0;
  if (position === 'ending') return end === totalLen;
  if (position === 'middle') return start > 0 && end < totalLen;
  return true; // 'anywhere'
}

export function validateExclusionRule(rule) {
  const errors = [];
  if (!rule) return ['Rule object is missing'];
  if (rule.matchType === 'pattern' && !normalizeSearch(rule.pattern)) {
    errors.push('Pattern cannot be empty for a text/wildcard pattern rule.');
  }
  if (rule.matchType === 'exact_word' && !normalizeSearch(rule.pattern)) {
    errors.push('Word cannot be empty for an exact word rule.');
  }
  if (rule.matchType === 'regex') {
    if (!rule.pattern) {
      errors.push('Regex pattern cannot be empty.');
    } else {
      try {
        new RegExp(rule.pattern, 'gu');
      } catch (e) {
        errors.push(`Invalid regex: ${e.message}`);
      }
    }
  }
  return errors;
}

/**
 * Evaluates a single exclusion rule against a candidate letter occurrence
 * `(wordNorm, chars, charIdx, testedLetter)` in `category`.
 *
 * Returns:
 *   { excluded: boolean, exempted?: boolean, reason?: string, ruleId: string, ruleLabel: string }
 */
export function evaluateRuleOnOccurrence(rule, category, wordNorm, chars, charIdx, testedLetter) {
  const ruleLabel = rule.label || describeRule(rule, category);
  if (!rule.enabled) {
    return { excluded: false, disabled: true, ruleId: rule.id, ruleLabel };
  }

  if (rule.targetLetter && rule.targetLetter !== 'any' && rule.targetLetter !== testedLetter) {
    return { excluded: false, ruleId: rule.id, ruleLabel };
  }

  const len = chars.length;
  let matched = false;
  let detail = '';

  if (rule.matchType === 'position') {
    if (rule.position === 'beginning') matched = charIdx === 0;
    else if (rule.position === 'ending') matched = charIdx === len - 1;
    else if (rule.position === 'middle') matched = charIdx > 0 && charIdx < len - 1;
    else matched = true;

    if (matched) {
      detail = `Tested letter «${testedLetter}» at ${rule.position} position (index ${charIdx + 1}/${len})`;
    }
  } else if (rule.matchType === 'exact_word') {
    const targetWord = normalizeSearch(rule.pattern);
    if (targetWord && wordNorm === targetWord) {
      matched = true;
      detail = `Exact word match «${targetWord}»`;
    }
  } else if (rule.matchType === 'pattern') {
    const normPat = normalizeSearch(rule.pattern);
    if (normPat) {
      const hasWildcard = normPat.includes('*') || normPat.includes('?');
      const patContainsTarget =
        normPat.includes(testedLetter) ||
        category.letters.some((l) => normPat.includes(l)) ||
        hasWildcard;

      if (!hasWildcard) {
        const patChars = Array.from(normPat);
        const patLen = patChars.length;
        for (let start = 0; start <= len - patLen; start++) {
          let ok = true;
          for (let j = 0; j < patLen; j++) {
            if (chars[start + j] !== patChars[j]) {
              ok = false;
              break;
            }
          }
          if (!ok) continue;
          const end = start + patLen;
          if (!spanMatchesPosition(start, end, len, rule.position)) continue;
          if (!patContainsTarget || (charIdx >= start && charIdx < end)) {
            matched = true;
            detail = `Matches pattern «${normPat}» (${rule.position}) covering letter «${testedLetter}» at position ${charIdx + 1}`;
            break;
          }
        }
      } else {
        try {
          const re = new RegExp(wildcardToRegExpSource(normPat), 'gu');
          let m;
          while ((m = re.exec(wordNorm)) !== null) {
            if (m[0].length === 0) {
              re.lastIndex++;
              continue;
            }
            const start = Array.from(wordNorm.slice(0, m.index)).length;
            const end = start + Array.from(m[0]).length;
            if (!spanMatchesPosition(start, end, len, rule.position)) continue;
            if (charIdx >= start && charIdx < end) {
              matched = true;
              detail = `Matches wildcard «${normPat}» (${rule.position}) on «${m[0]}»`;
              break;
            }
          }
        } catch {
          // ignore malformed pattern
        }
      }
    }
  } else if (rule.matchType === 'regex') {
    if (rule.pattern) {
      try {
        const re = new RegExp(rule.pattern, 'gu');
        let m;
        while ((m = re.exec(wordNorm)) !== null) {
          if (m[0].length === 0) {
            re.lastIndex++;
            continue;
          }
          const start = Array.from(wordNorm.slice(0, m.index)).length;
          const end = start + Array.from(m[0]).length;
          if (!spanMatchesPosition(start, end, len, rule.position)) continue;
          const matchText = m[0];
          const matchContainsCategoryLetter =
            matchText.includes(testedLetter) ||
            category.letters.some((l) => matchText.includes(l));
          if (!matchContainsCategoryLetter || (charIdx >= start && charIdx < end)) {
            matched = true;
            detail = `Matches regex /${rule.pattern}/ (${rule.position}) on «${matchText}»`;
            break;
          }
        }
      } catch {
        // invalid regex handled by validateExclusionRule
      }
    }
  }

  if (!matched) {
    return { excluded: false, ruleId: rule.id, ruleLabel };
  }

  if (Array.isArray(rule.exceptions) && rule.exceptions.length > 0) {
    const excSet = new Set(rule.exceptions.map((w) => normalizeSearch(w)).filter(Boolean));
    if (excSet.has(wordNorm)) {
      return {
        excluded: false,
        exempted: true,
        ruleId: rule.id,
        ruleLabel,
        reason: `Allowed by rare-case exception on rule "${ruleLabel}"`
      };
    }
  }

  return {
    excluded: true,
    ruleId: rule.id,
    ruleLabel,
    reason: `${ruleLabel}: ${detail}`
  };
}

export function describeRule(rule, category) {
  const letterText =
    rule.targetLetter && rule.targetLetter !== 'any'
      ? `«${rule.targetLetter}»`
      : category
        ? `«${category.letters[0]}/${category.letters[1]}»`
        : 'any letter';
  const posText = POSITION_OPTIONS.find((p) => p.value === rule.position)?.label.toLowerCase() || rule.position;

  if (rule.matchType === 'position') {
    return `${letterText} at ${posText} position`;
  }
  if (rule.matchType === 'exact_word') {
    return `Exact word «${rule.pattern}»`;
  }
  if (rule.matchType === 'regex') {
    return `${letterText} matching /${rule.pattern}/ (${posText})`;
  }
  return `${letterText} in «${rule.pattern}» (${posText})`;
}

export function getPositionBucket(charIdx, totalLen) {
  if (charIdx === 0) return 'beginning';
  if (charIdx === totalLen - 1) return 'ending';
  return 'middle';
}

export function buildContextSnippet(chars, charIdx) {
  const start = Math.max(0, charIdx - 2);
  const end = Math.min(chars.length, charIdx + 3);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < chars.length ? '…' : '';
  const mid = chars
    .slice(start, end)
    .map((c, i) => (start + i === charIdx ? `[${c}]` : c))
    .join('');
  return `${prefix}${mid}${suffix}`;
}

export function buildMaskedPrompt(chars, charIdx) {
  return chars.map((c, i) => (i === charIdx ? '_' : c)).join('');
}

// ==========================================
// WORD / QUESTION DIAGNOSTIC INSPECTOR
// ==========================================
/**
 * Inspects a single word against a category (or all categories) using the
 * current configuration and dictionary `validSet`, explaining exactly why
 * every candidate letter occurrence was included or excluded.
 */
export function inspectWordForCategory(wordInput, categoryId, config, validSet, lemmaObj = null) {
  const category = getCategoryById(categoryId);
  if (!category) return null;

  const normConfig = normalizeSpellingConfig(config);
  const catCfg = normConfig.categories[categoryId];
  const word = lemmaObj ? lemmaObj.word : String(wordInput || '').trim();
  const norm = normalizeSearch(word);
  const chars = Array.from(norm);
  const len = chars.length;

  const globalReasons = [];
  if (!word || !norm) {
    globalReasons.push('Empty word.');
  } else {
    if (!isSingleArmenianWord(word)) {
      globalReasons.push('Not a valid single Western Armenian word (contains non-Armenian characters or spaces).');
    }
    if (validSet && !validSet.has(norm)) {
      globalReasons.push('Word is not present in the active Western Armenian dictionary.');
    }
    if (len < normConfig.settings.minLength) {
      globalReasons.push(`Word length (${len}) is below minimum length (${normConfig.settings.minLength}).`);
    }
    if (len > normConfig.settings.maxLength) {
      globalReasons.push(`Word length (${len}) exceeds maximum length (${normConfig.settings.maxLength}).`);
    }
    if (normConfig.settings.partOfSpeech && lemmaObj && lemmaObj.partOfSpeech !== normConfig.settings.partOfSpeech) {
      globalReasons.push(`Part of speech (${lemmaObj.partOfSpeech || 'none'}) does not match filter (${normConfig.settings.partOfSpeech}).`);
    }
    if (normConfig.settings.requireDefinition && lemmaObj && !lemmaObj.definition) {
      globalReasons.push('Missing definition while "Require Definition" is enabled.');
    }
    if (!catCfg.enabled) {
      globalReasons.push(`Category ${category.name} is currently disabled.`);
    }
  }

  const [letterA, letterB] = category.letters;
  const occurrences = [];

  for (let idx = 0; idx < len; idx++) {
    const ch = chars[idx];
    if (ch !== letterA && ch !== letterB) continue;

    const altLetter = ch === letterA ? letterB : letterA;
    const mutated = [...chars];
    mutated[idx] = altLetter;
    const distractor = mutated.join('');

    const matchedExclusions = [];
    const matchedExemptions = [];

    for (const rule of catCfg.exclusions) {
      const res = evaluateRuleOnOccurrence(rule, category, norm, chars, idx, ch);
      if (res.excluded) {
        matchedExclusions.push(res);
      } else if (res.exempted) {
        matchedExemptions.push(res);
      }
    }

    const ambiguous = validSet ? validSet.has(distractor) : false;
    const included =
      globalReasons.length === 0 &&
      matchedExclusions.length === 0 &&
      !ambiguous &&
      distractor !== norm;

    const reasons = [];
    if (globalReasons.length > 0) reasons.push(...globalReasons);
    for (const ex of matchedExclusions) reasons.push(`Excluded by rule — ${ex.reason}`);
    if (ambiguous) reasons.push(`Ambiguous answer: distractor «${distractor}» is also a valid Western Armenian dictionary word.`);
    if (included) {
      if (matchedExemptions.length > 0) {
        reasons.push(...matchedExemptions.map((m) => m.reason));
      } else {
        reasons.push(`Valid ${category.name} distinction («${ch}» vs «${altLetter}») at ${getPositionBucket(idx, len)} position (${idx + 1}/${len}).`);
      }
    }

    occurrences.push({
      charIdx: idx,
      positionBucket: getPositionBucket(idx, len),
      testedLetter: ch,
      distractorLetter: altLetter,
      distractor,
      context: buildContextSnippet(chars, idx),
      masked: buildMaskedPrompt(chars, idx),
      included,
      ambiguous,
      matchedExclusions,
      matchedExemptions,
      reasons
    });
  }

  const validOccurrences = occurrences.filter((o) => o.included);
  const status =
    occurrences.length === 0
      ? 'no-target-letters'
      : validOccurrences.length > 0
        ? 'included'
        : 'excluded';

  return {
    word,
    norm,
    categoryId: category.id,
    categoryName: category.name,
    status,
    globalReasons,
    occurrences,
    validOccurrences
  };
}

// ==========================================
// LEVEL GENERATION & AUTOMATIC VALIDATION
// ==========================================
export function buildValidWordSet(lemmas) {
  const validSet = new Set();
  for (const lm of lemmas) {
    if (lm && lm.isSingleWord && isSingleArmenianWord(lm.word)) {
      validSet.add(lm.norm || normalizeSearch(lm.word));
    }
  }
  return validSet;
}

/**
 * Validates a single generated level against every reliability invariant:
 * - No question violates an active exclusion rule
 * - No duplicate questions within a level
 * - No invalid or non-Western Armenian words
 * - No ambiguous answers (distractors in validSet)
 * - Correct answer matches actual spelling distinction
 */
export function validateLevel(level, category, config, validSet) {
  const issues = [];
  const normConfig = normalizeSpellingConfig(config);
  const catCfg = normConfig.categories[category.id];
  const expectedSize = normConfig.settings.questionsPerLevel;

  if (!level.questions || level.questions.length === 0) {
    issues.push({ severity: 'error', code: 'EMPTY_LEVEL', message: 'Level has 0 questions.' });
    return { status: 'empty', issues };
  }

  const seenWords = new Set();
  let hasHardError = false;

  for (const q of level.questions) {
    const norm = normalizeSearch(q.correct);
    const chars = Array.from(norm);

    if (!isSingleArmenianWord(q.correct) || !validSet.has(norm)) {
      hasHardError = true;
      issues.push({
        severity: 'error',
        code: 'INVALID_WORD',
        word: q.correct,
        message: `«${q.correct}» is not a valid single Western Armenian dictionary word.`
      });
    }

    if (seenWords.has(norm)) {
      hasHardError = true;
      issues.push({
        severity: 'error',
        code: 'DUPLICATE_QUESTION',
        word: q.correct,
        message: `Duplicate question «${q.correct}» within Level ${level.levelNumber}.`
      });
    }
    seenWords.add(norm);

    if (chars[q.charIdx] !== q.testedLetter) {
      hasHardError = true;
      issues.push({
        severity: 'error',
        code: 'ANSWER_MISMATCH',
        word: q.correct,
        message: `Correct answer «${q.correct}» does not have «${q.testedLetter}» at index ${q.charIdx}.`
      });
    }

    if (!q.options.includes(norm) || new Set(q.options).size !== q.options.length || q.options.length < 2) {
      hasHardError = true;
      issues.push({
        severity: 'error',
        code: 'INVALID_OPTIONS',
        word: q.correct,
        message: `Question «${q.correct}» has malformed or duplicate answer options.`
      });
    }

    for (const d of q.distractors) {
      if (validSet.has(d) || d === norm) {
        hasHardError = true;
        issues.push({
          severity: 'error',
          code: 'AMBIGUOUS_DISTRACTOR',
          word: q.correct,
          message: `Distractor «${d}» for «${q.correct}» is ambiguous (valid dictionary word).`
        });
      }
    }

    for (const rule of catCfg.exclusions) {
      const res = evaluateRuleOnOccurrence(rule, category, norm, chars, q.charIdx, q.testedLetter);
      if (res.excluded) {
        hasHardError = true;
        issues.push({
          severity: 'error',
          code: 'EXCLUSION_VIOLATION',
          word: q.correct,
          message: `«${q.correct}» violates active exclusion rule: ${res.reason}`
        });
      }
    }
  }

  if (hasHardError) {
    return { status: 'invalid', issues };
  }

  if (level.questions.length < expectedSize) {
    issues.push({
      severity: 'warn',
      code: 'INCOMPLETE_LEVEL',
      message: `Incomplete level: ${level.questions.length} of ${expectedSize} questions.`
    });
    return { status: 'incomplete', issues };
  }

  return { status: 'valid', issues };
}

/**
 * Generates ALL available levels across all 10 categories using the given
 * configuration and dataset lemmas.
 */
export function generateAllSpellingLevels(lemmas, config) {
  const normConfig = normalizeSpellingConfig(config);
  const { questionsPerLevel, minLength, maxLength, partOfSpeech, requireDefinition, seed, minRecommendedQuestions } = normConfig.settings;
  const validSet = buildValidWordSet(lemmas);

  // Deduplicate lemmas by normalized form while keeping the richest entry
  const uniqueLemmaMap = new Map();
  for (const lm of lemmas) {
    if (!lm || !lm.isSingleWord || !isSingleArmenianWord(lm.word)) continue;
    const norm = lm.norm || normalizeSearch(lm.word);
    if (!norm) continue;
    const existing = uniqueLemmaMap.get(norm);
    if (!existing || (!existing.definition && lm.definition)) {
      uniqueLemmaMap.set(norm, { ...lm, norm });
    }
  }

  const eligibleLemmas = [];
  for (const lm of uniqueLemmaMap.values()) {
    const len = Array.from(lm.norm).length;
    if (len < minLength || len > maxLength) continue;
    if (partOfSpeech && lm.partOfSpeech !== partOfSpeech) continue;
    if (requireDefinition && !lm.definition) continue;
    eligibleLemmas.push(lm);
  }

  const categoryResults = [];
  const allLevels = [];
  let totalQuestions = 0;
  let totalValidLevels = 0;
  let totalIncompleteLevels = 0;
  let totalInvalidLevels = 0;
  let totalEmptyLevels = 0;

  for (const category of SPELLING_CATEGORIES) {
    const catCfg = normConfig.categories[category.id];
    const [letterA, letterB] = category.letters;
    const catRng = makeSeededRng(`${seed || 'default'}::${category.id}`);
    const shuffledLemmas = shuffleWithRng(eligibleLemmas, catRng);

    const ruleErrors = [];
    for (const rule of catCfg.exclusions) {
      if (!rule.enabled) continue;
      const errs = validateExclusionRule(rule);
      for (const e of errs) ruleErrors.push(`${rule.label || rule.pattern || rule.id}: ${e}`);
    }

    const stats = {
      candidatesWithLetters: 0,
      includedQuestions: 0,
      excludedByRules: 0,
      excludedByAmbiguity: 0,
      exclusionBreakdown: new Map() // ruleLabel -> count
    };

    const questions = [];

    if (catCfg.enabled) {
      for (const lm of shuffledLemmas) {
        const chars = Array.from(lm.norm);
        const len = chars.length;

        let hasCatLetter = false;
        const validOccurrences = [];
        let sawRuleExclusion = false;
        let sawAmbiguity = false;
        const triggeredRuleLabels = new Set();

        for (let idx = 0; idx < len; idx++) {
          const ch = chars[idx];
          if (ch !== letterA && ch !== letterB) continue;
          hasCatLetter = true;

          const altLetter = ch === letterA ? letterB : letterA;
          const mutated = [...chars];
          mutated[idx] = altLetter;
          const distractor = mutated.join('');

          let blockedByRule = false;
          let exemptionReason = null;

          for (const rule of catCfg.exclusions) {
            const res = evaluateRuleOnOccurrence(rule, category, lm.norm, chars, idx, ch);
            if (res.excluded) {
              blockedByRule = true;
              sawRuleExclusion = true;
              triggeredRuleLabels.add(res.ruleLabel);
              break;
            }
            if (res.exempted) {
              exemptionReason = res.reason;
            }
          }

          if (blockedByRule) continue;

          if (validSet.has(distractor) || distractor === lm.norm) {
            sawAmbiguity = true;
            continue;
          }

          validOccurrences.push({
            charIdx: idx,
            testedLetter: ch,
            distractorLetter: altLetter,
            distractor,
            positionBucket: getPositionBucket(idx, len),
            context: buildContextSnippet(chars, idx),
            masked: buildMaskedPrompt(chars, idx),
            exemptionReason
          });
        }

        if (!hasCatLetter) continue;
        stats.candidatesWithLetters++;

        if (validOccurrences.length === 0) {
          if (sawRuleExclusion) {
            stats.excludedByRules++;
            for (const lbl of triggeredRuleLabels) {
              stats.exclusionBreakdown.set(lbl, (stats.exclusionBreakdown.get(lbl) || 0) + 1);
            }
          } else if (sawAmbiguity) {
            stats.excludedByAmbiguity++;
          }
          continue;
        }

        const picked =
          validOccurrences.length === 1
            ? validOccurrences[0]
            : validOccurrences[Math.floor(catRng() * validOccurrences.length)];

        const flip = catRng() < 0.5;
        const options = flip ? [lm.norm, picked.distractor] : [picked.distractor, lm.norm];

        questions.push({
          id: `${category.id}-${lm.norm}-${picked.charIdx}`,
          categoryId: category.id,
          categoryName: category.name,
          correct: lm.word,
          norm: lm.norm,
          distractors: [picked.distractor],
          options,
          charIdx: picked.charIdx,
          testedLetter: picked.testedLetter,
          distractorLetter: picked.distractorLetter,
          patternLabel: `${picked.testedLetter} / ${picked.distractorLetter}`,
          positionBucket: picked.positionBucket,
          context: picked.context,
          masked: picked.masked,
          exemptionReason: picked.exemptionReason,
          partOfSpeech: lm.partOfSpeech || null,
          definition: lm.definition || null
        });
      }
    }

    stats.includedQuestions = questions.length;

    const levels = [];
    if (questions.length === 0) {
      const emptyLevel = {
        id: `${category.id}-L1`,
        categoryId: category.id,
        categoryName: category.name,
        levelNumber: 1,
        questionCount: 0,
        expectedCount: questionsPerLevel,
        questions: [],
        validation: {
          status: 'empty',
          issues: [
            {
              severity: 'error',
              code: 'EMPTY_LEVEL',
              message: catCfg.enabled
                ? `No valid questions available for ${category.name} under current exclusions.`
                : `Category ${category.name} is disabled.`
            }
          ]
        }
      };
      levels.push(emptyLevel);
      allLevels.push(emptyLevel);
      totalEmptyLevels++;
    } else {
      for (let i = 0; i < questions.length; i += questionsPerLevel) {
        const chunk = questions.slice(i, i + questionsPerLevel).map((q, qIdx) => ({
          ...q,
          questionNumber: qIdx + 1,
          levelNumber: Math.floor(i / questionsPerLevel) + 1
        }));
        const level = {
          id: `${category.id}-L${Math.floor(i / questionsPerLevel) + 1}`,
          categoryId: category.id,
          categoryName: category.name,
          levelNumber: Math.floor(i / questionsPerLevel) + 1,
          questionCount: chunk.length,
          expectedCount: questionsPerLevel,
          questions: chunk,
          validation: null
        };
        level.validation = validateLevel(level, category, normConfig, validSet);
        if (level.validation.status === 'valid') totalValidLevels++;
        else if (level.validation.status === 'incomplete') totalIncompleteLevels++;
        else if (level.validation.status === 'invalid') totalInvalidLevels++;
        else if (level.validation.status === 'empty') totalEmptyLevels++;

        levels.push(level);
        allLevels.push(level);
      }
    }

    totalQuestions += questions.length;

    const warnings = [];
    if (!catCfg.enabled) {
      warnings.push({ severity: 'warn', message: 'Category is disabled.' });
    } else if (questions.length === 0) {
      warnings.push({ severity: 'error', message: 'No valid questions generated. Loosen exclusions or length filters.' });
    } else if (questions.length < questionsPerLevel) {
      warnings.push({
        severity: 'warn',
        message: `Only ${questions.length} valid question${questions.length === 1 ? '' : 's'} — fewer than 1 full level (${questionsPerLevel}).`
      });
    } else if (questions.length < minRecommendedQuestions) {
      warnings.push({
        severity: 'warn',
        message: `Low pool: ${questions.length} valid questions (recommended ≥ ${minRecommendedQuestions}).`
      });
    }
    for (const re of ruleErrors) {
      warnings.push({ severity: 'error', message: re });
    }

    categoryResults.push({
      category,
      enabled: catCfg.enabled,
      activeRuleCount: catCfg.exclusions.filter((r) => r.enabled).length,
      totalRuleCount: catCfg.exclusions.length,
      levelCount: questions.length === 0 ? 0 : levels.length,
      levels,
      questionCount: questions.length,
      stats: {
        ...stats,
        exclusionBreakdown: Array.from(stats.exclusionBreakdown.entries()).sort((a, b) => b[1] - a[1])
      },
      warnings
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    configSignature: getConfigSignature(normConfig),
    config: normConfig,
    validSet,
    categories: categoryResults,
    allLevels,
    summary: {
      totalCategories: SPELLING_CATEGORIES.length,
      enabledCategories: categoryResults.filter((c) => c.enabled).length,
      totalLevels: allLevels.filter((l) => l.questionCount > 0).length,
      totalLevelSlots: allLevels.length,
      totalQuestions,
      validLevels: totalValidLevels,
      incompleteLevels: totalIncompleteLevels,
      invalidLevels: totalInvalidLevels,
      emptyLevels: totalEmptyLevels,
      warningCount: categoryResults.reduce((sum, c) => sum + c.warnings.length, 0)
    }
  };
}

// ==========================================
// SHARED PLAYABLE SPELLING QUIZ ENGINE UI
// ==========================================
function escHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Mounts the real Hayg Spelling Quiz gameplay into `container`.
 * Used by BOTH `games.js` (the main Spelling Quiz game) and Stage 3 of
 * the Spelling Quiz Level Lab, ensuring 100% identical logic, exclusions,
 * feedback, scoring, and visual identity.
 */
export function mountSpellingQuizPlayer(
  container,
  {
    questions,
    title = 'Spelling Quiz',
    subtitle = '',
    activeExclusionsSummary = '',
    onRestart = null,
    onNextLevel = null,
    nextLevelLabel = 'Next Level',
    onExit = null,
    exitLabel = 'Change Selection',
    showInspectButton = false,
    onInspectQuestion = null
  }
) {
  if (!container) return;

  if (!Array.isArray(questions) || questions.length === 0) {
    container.innerHTML = `
      <div class="notice" style="border-left-color:var(--warn)">
        <strong>No playable questions available</strong> for this selection under the current spelling configuration.
      </div>
    `;
    return;
  }

  let index = 0;
  let score = 0;
  let streak = 0;
  let bestStreak = 0;
  let answered = null;
  let finished = false;
  const history = [];

  function resetSession() {
    index = 0;
    score = 0;
    streak = 0;
    bestStreak = 0;
    answered = null;
    finished = false;
    history.length = 0;
    draw();
  }

  function choose(opt) {
    if (answered !== null || finished) return;
    const q = questions[index];
    answered = opt;
    const isCorrect = opt === q.norm;
    if (isCorrect) {
      score++;
      streak++;
      if (streak > bestStreak) bestStreak = streak;
    } else {
      streak = 0;
    }
    history.push({
      question: q,
      chosen: opt,
      isCorrect
    });
    draw();
  }

  function advance() {
    if (index + 1 >= questions.length) {
      finished = true;
      answered = null;
      draw();
      return;
    }
    index++;
    answered = null;
    draw();
  }

  function draw() {
    const total = questions.length;
    const answeredCount = history.length;
    const pct = total > 0 ? Math.round((answeredCount / total) * 100) : 0;

    if (finished) {
      const accuracy = total > 0 ? Math.round((score / total) * 100) : 0;
      const missed = history.filter((h) => !h.isCorrect);

      container.innerHTML = `
        <div class="game-container">
          <div class="panel">
            <div class="toolbar" style="margin-bottom:14px">
              <div>
                <h3 class="panel-title" style="margin:0">Quiz Complete — ${escHtml(title)}</h3>
                ${subtitle ? `<div class="muted" style="font-size:12px;margin-top:2px">${escHtml(subtitle)}</div>` : ''}
              </div>
              <div class="toolbar-group">
                <button type="button" class="btn btn-primary btn-sm" id="sqRestartBtn">Play Again</button>
                ${onNextLevel ? `<button type="button" class="btn btn-secondary btn-sm" id="sqNextLevelBtn">${escHtml(nextLevelLabel)}</button>` : ''}
                ${onExit ? `<button type="button" class="btn btn-ghost btn-sm" id="sqExitBtn">${escHtml(exitLabel)}</button>` : ''}
              </div>
            </div>

            <div class="stats-grid">
              <div class="stat-card">
                <div class="stat-label">Final Score</div>
                <div class="stat-value">${score} / ${total}</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">Accuracy</div>
                <div class="stat-value">${accuracy}%</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">Best Streak</div>
                <div class="stat-value">${bestStreak}</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">Missed</div>
                <div class="stat-value">${missed.length}</div>
              </div>
            </div>

            <div class="table-wrap" style="max-height:420px;overflow:auto;margin-top:14px">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Category</th>
                    <th>Pattern</th>
                    <th>Your Answer</th>
                    <th>Correct Word</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  ${history.map((h, i) => `
                    <tr>
                      <td class="mono">${i + 1}</td>
                      <td class="armenian-serif">${escHtml(h.question.categoryName)}</td>
                      <td class="armenian-serif">${escHtml(h.question.patternLabel)} <span class="muted">(${escHtml(h.question.positionBucket)})</span></td>
                      <td class="armenian-serif">${escHtml(h.chosen)}</td>
                      <td class="armenian-serif">
                        <a class="word-link" href="${escHtml(nayiriSearchUrl(h.question.correct))}" target="_blank" rel="noopener noreferrer"><strong>${escHtml(h.question.correct)}</strong> ↗</a>
                      </td>
                      <td>
                        <span class="badge ${h.isCorrect ? 'badge-ok' : 'badge-err'}">${h.isCorrect ? 'Correct' : 'Incorrect'}</span>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;

      const restartBtn = container.querySelector('#sqRestartBtn');
      if (restartBtn) restartBtn.addEventListener('click', () => (onRestart ? onRestart() : resetSession()));
      const nextLvlBtn = container.querySelector('#sqNextLevelBtn');
      if (nextLvlBtn && onNextLevel) nextLvlBtn.addEventListener('click', onNextLevel);
      const exitBtn = container.querySelector('#sqExitBtn');
      if (exitBtn && onExit) exitBtn.addEventListener('click', onExit);
      return;
    }

    const q = questions[index];
    const isLast = index === total - 1;

    container.innerHTML = `
      <div class="game-container">
        <div class="stats-grid">
          <div class="stat-card">
            <div class="stat-label">Progress</div>
            <div class="stat-value">${index + 1} / ${total}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Score</div>
            <div class="stat-value">${score} / ${answeredCount}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Streak</div>
            <div class="stat-value">${streak}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Category</div>
            <div class="stat-value armenian-serif">${escHtml(q.categoryName)}</div>
          </div>
        </div>

        <div class="sp-progress-bar" aria-label="Quiz progress">
          <div class="sp-progress-fill" style="width:${pct}%"></div>
        </div>

        <div class="panel">
          <div class="toolbar" style="margin-bottom:10px">
            <div class="toolbar-group">
              <span class="badge badge-accent armenian-serif">${escHtml(q.categoryName)}</span>
              <span class="badge armenian-serif">${escHtml(q.patternLabel)}</span>
              <span class="badge">${escHtml(q.positionBucket)}</span>
              ${q.partOfSpeech ? `<span class="badge">${escHtml(q.partOfSpeech)}</span>` : ''}
            </div>
            <div class="toolbar-group">
              ${showInspectButton && onInspectQuestion ? `<button type="button" class="btn btn-ghost btn-sm" id="sqInspectBtn">Why this word?</button>` : ''}
              <button type="button" class="btn btn-ghost btn-sm" id="sqRestartInlineBtn">Restart</button>
            </div>
          </div>

          <p class="muted" style="text-align:center;margin:4px 0 8px">
            Which Western Armenian spelling is correct?
          </p>

          <div class="spell-options">
            ${q.options.map((opt) => {
              let cls = '';
              if (answered !== null) {
                if (opt === q.norm) cls = 'correct';
                else if (opt === answered) cls = 'wrong';
              }
              return `<button type="button" class="spell-card ${cls}" data-opt="${escHtml(opt)}" ${answered !== null ? 'disabled' : ''}>${escHtml(opt)}</button>`;
            }).join('')}
          </div>

          ${answered !== null ? `
            <div class="notice" style="margin-bottom:12px;border-left-color:${answered === q.norm ? 'var(--ok)' : 'var(--err)'}">
              <strong>${answered === q.norm ? 'Correct!' : 'Incorrect.'}</strong>
              <a class="word-link armenian-serif" href="${escHtml(nayiriSearchUrl(q.correct))}" target="_blank" rel="noopener noreferrer" title="Search meaning in Nayiri Dictionary"><strong>${escHtml(q.correct)}</strong> ↗</a>
              <span class="muted"> (${escHtml(q.categoryName)} · ${escHtml(q.context)})</span>
              ${q.definition ? `<div style="margin-top:4px">${escHtml(q.definition)}</div>` : ''}
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px">
              <button type="button" class="btn btn-primary btn-sm" id="sqNextBtn">${isLast ? 'View Final Results' : 'Next Question'}</button>
            </div>
          ` : `
            <p class="muted" style="text-align:center;font-size:12px;margin:0">
              Select the correctly spelled word.${activeExclusionsSummary ? ` · ${escHtml(activeExclusionsSummary)}` : ''}
            </p>
          `}
        </div>
      </div>
    `;

    container.querySelectorAll('.spell-card').forEach((btn) => {
      btn.addEventListener('click', () => choose(btn.dataset.opt));
    });

    const nextBtn = container.querySelector('#sqNextBtn');
    if (nextBtn) nextBtn.addEventListener('click', advance);

    const restartInline = container.querySelector('#sqRestartInlineBtn');
    if (restartInline) restartInline.addEventListener('click', () => (onRestart ? onRestart() : resetSession()));

    const inspectBtn = container.querySelector('#sqInspectBtn');
    if (inspectBtn && onInspectQuestion) {
      inspectBtn.addEventListener('click', () => onInspectQuestion(q));
    }
  }

  draw();
}
