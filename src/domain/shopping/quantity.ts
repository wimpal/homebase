/**
 * Pure quantity helpers for the Groceries need list (T-164, T-165).
 * No database access: safe to import from selftests and client components.
 *
 * Need-list quantity is a count of things to pick up. Recipe amounts such as
 * "500 g" or "2 el" are measures, not counts, and must never become ×500.
 */

/** Words that keep a leading number a count ("3 stuks", "2 blikken", "2 grote"). */
const COUNT_WORDS = new Set([
  "x",
  "×",
  "st",
  "st.",
  "stuk",
  "stuks",
  "piece",
  "pieces",
  "pc",
  "pcs",
  "blik",
  "blikken",
  "can",
  "cans",
  "pak",
  "pakken",
  "pack",
  "packs",
  "zak",
  "zakken",
  "bag",
  "bags",
  "fles",
  "flessen",
  "bottle",
  "bottles",
  "pot",
  "potten",
  "jar",
  "jars",
  "bos",
  "bossen",
  "bunch",
  "bunches",
  "krop",
  "kroppen",
  "head",
  "heads",
  "groot",
  "grote",
  "klein",
  "kleine",
  "middelgroot",
  "middelgrote",
  "large",
  "small",
  "medium",
]);

const MAX_COUNT = 99;

function clampCount(n: number): number {
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(MAX_COUNT, Math.ceil(n));
}

/**
 * Need-list count from a free-text recipe quantity.
 *
 * - Bare number ("3", "1,5", "2-3") → that count, rounded up (range → upper).
 * - Number + count word ("3 stuks", "2 blikken", "2 grote") → that count.
 * - Anything with a measure ("500 g", "2 el", "3 tenen") or no number → 1.
 */
export function parseRecipeShoppingQuantity(quantity: string): number {
  const text = quantity.trim().toLowerCase();
  if (!text) return 1;

  const match = text.match(
    /^(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*(\d+(?:[.,]\d+)?))?\s*(.*)$/,
  );
  if (!match) return 1;

  const first = Number(match[1].replace(",", "."));
  const upper = match[2] ? Number(match[2].replace(",", ".")) : first;
  const rest = match[3].trim();

  if (rest === "") return clampCount(upper);

  const firstWord = rest.split(/\s+/)[0];
  if (COUNT_WORDS.has(firstWord)) return clampCount(upper);

  return 1;
}

export interface QuickAddParse {
  name: string;
  quantity: number;
}

/**
 * Split a typed quick-add into name and count: "3 melk", "3x melk", "melk 3",
 * "melk x3" → {name: "melk", quantity: 3}. Text without a whole leading or
 * trailing count stays one name with quantity 1 ("7up", "Bier 0.0", "pasta 500g").
 */
export function parseQuickAdd(input: string): QuickAddParse {
  const text = input.trim().replace(/\s+/g, " ");

  const leading = text.match(/^(\d{1,2})\s*(?:x|×)?\s+(.+)$/i);
  if (leading) {
    const n = Number(leading[1]);
    if (n >= 1) return { name: leading[2].trim(), quantity: n };
  }

  const trailing = text.match(/^(.+?)\s+(?:x|×)?\s*(\d{1,2})$/i);
  if (trailing) {
    const n = Number(trailing[2]);
    if (n >= 1) return { name: trailing[1].trim(), quantity: n };
  }

  return { name: text, quantity: 1 };
}
