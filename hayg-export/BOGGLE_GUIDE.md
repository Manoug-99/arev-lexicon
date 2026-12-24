# Armenian Boggle Guide (3×3, 4×4, 5×5) — Hayg Integration

This guide explains how to build a Western Armenian Boggle game for **3×3**, **4×4**, and **5×5** grids using [hayg-headwords.json](./hayg-headwords.json) (11,213 headwords) and [hayg-lexicon.js](./hayg-lexicon.js).

---

## 1. Board Sizes & Recommended Rules

| Mode | Grid Cells | Total Tiles | Min Word Length | Recommended Timer | Target Valid Words |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **3×3 (Mini)** | 3 rows × 3 cols | `9` | `3` letters | `60s – 90s` | `10 – 25` words |
| **4×4 (Classic)** | 4 rows × 4 cols | `16` | `3` letters | `120s – 180s` | `25 – 60` words |
| **5×5 (Big)** | 5 rows × 5 cols | `25` | `3` or `4` letters | `180s` | `40 – 100+` words |

### Standard Scoring
- **3 letters:** 1 pt
- **4 letters:** 2 pts
- **5 letters:** 3 pts
- **6 letters:** 5 pts
- **7 letters:** 8 pts
- **8+ letters:** 11 pts

---

## 2. Adjacency Rules (8-Directional)

A player can move from cell `(r, c)` to any of its **8 neighbors** (horizontal, vertical, or diagonal):

```js
function isAdjacent(idxA, idxB, size) {
  const rA = Math.floor(idxA / size), cA = idxA % size;
  const rB = Math.floor(idxB / size), cB = idxB % size;
  return Math.abs(rA - rB) <= 1 && Math.abs(cA - cB) <= 1 && idxA !== idxB;
}
```

- A single cell **cannot be visited twice** within the same word.
- Words are validated against the lexicon **and** must exist as a valid path on the current board.

---

## 3. Generating Good Boards (Not Pure Random)

Purely random Armenian letters often produce boards with very few valid words or rare letters (`ֆ`, `օ`, `ղ`). Use **seeded board generation** instead:

1. **Seed 1–2 Anchor Words:** Pick 1–2 words from `lex.getWordsInRange(5, 7)` and place them along a random valid path on the grid.
2. **Fill Remaining Empty Cells with Weighted Letters:** Sample from frequent Western Armenian letters (e.g., `ա, ե, ի, ն, ր, ս, կ, տ, մ, ո, լ, դ, գ, յ, պ, հ, վ, զ, բ, ը`).
3. **Ensure Minimum Vowels (`ա, ե, է, ը, ի, ո, օ, ւ`):**
   - **3×3:** at least `2–3` vowels
   - **4×4:** at least `4–5` vowels
   - **5×5:** at least `6–8` vowels
4. **Solve & Verify:** Call `lex.solveBoggleGrid(grid, minLen)` and re-roll if total valid words is below your minimum threshold.

### Example Generator + Solver

```js
import { loadHaygLexicon } from './hayg-lexicon.js';

const WEIGHTED_LETTERS = Array.from(
  'աաաաաեեեեիիիինննրրրսսսկկտտմմոոոլլդդգգյյպպհհվզբըթչշխծջփք'
);
const VOWELS = new Set(['ա', 'ե', 'է', 'ը', 'ի', 'ո', 'օ', 'ւ']);

function getNeighbors(total, size) {
  return Array.from({ length: total }, (_, idx) => {
    const r = Math.floor(idx / size), c = idx % size;
    const list = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < size && nc >= 0 && nc < size) list.push(nr * size + nc);
      }
    }
    return list;
  });
}

function tryPlaceWord(grid, chars, neighbors) {
  const total = grid.length;
  const order = Array.from({ length: total }, (_, i) => i).sort(() => Math.random() - 0.5);

  function dfs(pos, charIdx, used) {
    if (grid[pos] !== null && grid[pos] !== chars[charIdx]) return false;
    if (charIdx === chars.length - 1) {
      grid[pos] = chars[charIdx];
      return true;
    }
    const prev = grid[pos];
    grid[pos] = chars[charIdx];
    used.add(pos);

    const nbs = [...neighbors[pos]].sort(() => Math.random() - 0.5);
    for (const nb of nbs) {
      if (!used.has(nb) && dfs(nb, charIdx + 1, used)) return true;
    }

    used.delete(pos);
    grid[pos] = prev;
    return false;
  }

  for (const start of order) {
    if (dfs(start, 0, new Set())) return true;
  }
  return false;
}

export async function createBoggleBoard(size = 4, minLen = 3, minWords = 15) {
  const lex = await loadHaygLexicon('./hayg-headwords.json');
  const total = size * size;
  const neighbors = getNeighbors(total, size);
  const anchors = lex.getWordsInRange(Math.min(5, size + 1), Math.min(8, size + 3));
  const minVowels = size === 3 ? 2 : size === 4 ? 4 : 6;

  for (let attempt = 0; attempt < 40; attempt++) {
    const grid = Array(total).fill(null);

    // Place 1 anchor word (2 on 5x5)
    const anchorCount = size === 5 ? 2 : 1;
    for (let a = 0; a < anchorCount && anchors.length > 0; a++) {
      const word = anchors[Math.floor(Math.random() * anchors.length)];
      tryPlaceWord(grid, Array.from(word), neighbors);
    }

    // Fill remaining cells
    for (let i = 0; i < total; i++) {
      if (!grid[i]) {
        grid[i] = WEIGHTED_LETTERS[Math.floor(Math.random() * WEIGHTED_LETTERS.length)];
      }
    }

    const vowelCount = grid.filter((c) => VOWELS.has(c)).length;
    if (vowelCount < minVowels) continue;

    const solutions = lex.solveBoggleGrid(grid, minLen);
    if (solutions.length >= minWords || attempt === 39) {
      return {
        size,
        grid,
        solutions // [{ word, path: [cellIdx, ...] }, ...]
      };
    }
  }
}
```

---

## 4. Handling Drag / Swipe Input (Desktop + Mobile)

Use **Pointer Events** (`pointerdown`, `pointermove`, `pointerup`) with `touch-action: none` on the grid container so mobile browsers don't scroll while swiping across letters:

1. **`pointerdown` on a cell:** Start `path = [cellIdx]`.
2. **`pointermove`:** Find the cell under the pointer using `document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-cell]')`.
   - If the cell is **not** in `path` and is adjacent to `path[path.length - 1]`, push it to `path`.
   - **Backtrack UX:** If the user drags back onto `path[path.length - 2]`, pop the last cell (`path.pop()`).
3. **`pointerup` / `pointercancel`:** If `path.length >= minLen`, submit `path.map(i => grid[i]).join('')` and check it against `solutions` (or `lex.isValidSingleWord(word)`), then clear `path`.

> **Tip:** Make the hit target for `pointermove` slightly inset (e.g., ignore the outer 15% corners of each cell) so diagonal swipes don't accidentally clip neighboring horizontal/vertical tiles.

---

## 5. Exporting Pre-Generated Boards from Արեւ

If you want curated boards instead of generating them at runtime:
1. Open **Boggle Level Lab** in Արեւ.
2. Choose **3×3**, **4×4**, or **5×5** and tune your word-length focus & advanced settings.
3. Click **Export Pack JSON** to download ready-to-use boards with all solved words and paths precomputed.
