/**
 * Unicode-aware Western Armenian linguistic utilities.
 * Preserves original spelling; provides separate normalization for search/indexing.
 */

export const ARMENIAN_UPPER = [
  'Ա', 'Բ', 'Գ', 'Դ', 'Ե', 'Զ', 'Է', 'Ը', 'Թ', 'Ժ',
  'Ի', 'Լ', 'Խ', 'Ծ', 'Կ', 'Հ', 'Ձ', 'Ղ', 'Ճ', 'Մ',
  'Յ', 'Ն', 'Շ', 'Ո', 'Չ', 'Պ', 'Ջ', 'Ռ', 'Ս', 'Վ',
  'Տ', 'Ր', 'Ց', 'Ւ', 'Փ', 'Ք', 'Օ', 'Ֆ'
];

export const ARMENIAN_LOWER = [
  'ա', 'բ', 'գ', 'դ', 'ե', 'զ', 'է', 'ը', 'թ', 'ժ',
  'ի', 'լ', 'խ', 'ծ', 'կ', 'հ', 'ձ', 'ղ', 'ճ', 'մ',
  'յ', 'ն', 'շ', 'ո', 'չ', 'պ', 'ջ', 'ռ', 'ս', 'վ',
  'տ', 'ր', 'ց', 'ւ', 'փ', 'ք', 'օ', 'ֆ'
];

const ALPHA_ORDER = new Map();
ARMENIAN_LOWER.forEach((ch, idx) => ALPHA_ORDER.set(ch, idx));
ARMENIAN_UPPER.forEach((ch, idx) => ALPHA_ORDER.set(ch, idx));
ALPHA_ORDER.set('և', 4.5); // Between ե and զ if encountered

// Armenian punctuation/diacritics that shouldn't break search matching
const STRIP_MARKS_RE = /[\u055A-\u055F\u0589\u058A]/g; // ՚ ՛ ՜ ՝ ՞ ՟ ։ ֊
const NON_ARMENIAN_LETTER_RE = /[^\u0561-\u0586\u0587]/g;

/**
 * Normalize a string for search without mutating the original spelling.
 * - NFC normalization
 * - Case-folded (Armenian uppercase -> lowercase)
 * - Strips Armenian emphasis/punctuation marks (՛, ՜, ՞, ՝, ՚, ։, ֊)
 */
export function normalizeSearch(str) {
  if (!str) return '';
  return str
    .normalize('NFC')
    .toLowerCase()
    .replace(STRIP_MARKS_RE, '')
    .trim();
}

/**
 * Extract only Armenian lowercase letters (ա-ֆ, և) as a string.
 */
export function lettersOnly(str) {
  if (!str) return '';
  return str
    .normalize('NFC')
    .toLowerCase()
    .replace(NON_ARMENIAN_LETTER_RE, '');
}

/**
 * True if string contains only Armenian letters (no spaces, hyphens, or punctuation).
 */
export function isSingleArmenianWord(str) {
  if (!str) return false;
  return /^[\u0531-\u0556\u0561-\u0587]+$/u.test(str.normalize('NFC'));
}

/**
 * Character count (Unicode code points).
 */
export function charLength(str) {
  if (!str) return 0;
  return Array.from(str).length;
}

/**
 * Compare two Armenian strings using traditional 38-letter alphabetical order.
 */
export function armenianCompare(a, b) {
  const la = Array.from(normalizeSearch(a));
  const lb = Array.from(normalizeSearch(b));
  const len = Math.min(la.length, lb.length);
  for (let i = 0; i < len; i++) {
    const oa = ALPHA_ORDER.get(la[i]);
    const ob = ALPHA_ORDER.get(lb[i]);
    if (oa !== undefined && ob !== undefined) {
      if (oa !== ob) return oa - ob;
    } else if (la[i] !== lb[i]) {
      return la[i] < lb[i] ? -1 : 1;
    }
  }
  return la.length - lb.length;
}

/**
 * Parse description string from Nayiri format:
 * e.g. "արտացոլել (to reflect)" -> { head: "արտացոլել", gloss: "to reflect" }
 */
export function parseDescription(desc) {
  if (!desc) return { head: '', definition: null };
  const idx = desc.indexOf('(');
  if (idx === -1) return { head: desc.trim(), definition: null };
  const head = desc.slice(0, idx).trim();
  let def = desc.slice(idx + 1).trim();
  if (def.endsWith(')')) def = def.slice(0, -1).trim();
  return { head, definition: def || null };
}

/**
 * Algorithmic Western Armenian stem/affix analyzer.
 * IMPORTANT: Results are explicitly marked as algorithmic suggestions, NOT verified dataset roots.
 */
const COMMON_PREFIXES = ['ան', 'ապ', 'դժ', 'տ', 'չ', 'հակա', 'ենթա', 'գեր', 'նախա', 'վեր', 'փոխ'];
const COMMON_SUFFIXES = [
  'ութիւն', 'ականութիւն', 'ական', 'աւոր', 'ային', 'եղէն', 'անոց', 'արան',
  'ացնել', 'եցնել', 'նել', 'ել', 'իլ', 'ալ', 'ուիլ', 'ում', 'ումն',
  'իչ', 'ող', 'ած', 'ելի', 'ելիք', 'ներ', 'եր', 'ապէս', 'օրէն'
];

export function suggestAlgorithmicStem(word) {
  const norm = lettersOnly(word);
  if (norm.length < 4) {
    return { suggestedStem: norm, prefixes: [], suffixes: [] };
  }
  let stem = norm;
  const prefixes = [];
  const suffixes = [];

  for (const p of COMMON_PREFIXES) {
    if (stem.startsWith(p) && stem.length - p.length >= 3) {
      prefixes.push(p);
      stem = stem.slice(p.length);
      break;
    }
  }
  for (const s of COMMON_SUFFIXES) {
    if (stem.endsWith(s) && stem.length - s.length >= 2) {
      suffixes.push(s);
      stem = stem.slice(0, stem.length - s.length);
      break;
    }
  }
  return { suggestedStem: stem, prefixes, suffixes };
}

/**
 * Count letter frequencies in a string (Armenian letters only).
 */
export function letterCounts(str) {
  const counts = new Map();
  for (const ch of Array.from(lettersOnly(str))) {
    counts.set(ch, (counts.get(ch) || 0) + 1);
  }
  return counts;
}
