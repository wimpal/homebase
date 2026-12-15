/**
 * T-164 / T-165 self-test: need-list quantity parsing and low-stock tracking.
 * No database access. Run: npm run shopping:selftest
 */
import {
  parseQuickAdd,
  parseRecipeShoppingQuantity,
} from "../src/domain/shopping/quantity";
import { isLowStock } from "../src/domain/inventory/low-stock";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function eq<T>(actual: T, expected: T, msg: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  assert(a === e, `${msg}: expected ${e}, got ${a}`);
}

// parseRecipeShoppingQuantity — counts stay counts
eq(parseRecipeShoppingQuantity("3"), 3, "bare count");
eq(parseRecipeShoppingQuantity(" 2 "), 2, "padded count");
eq(parseRecipeShoppingQuantity("3 stuks"), 3, "stuks");
eq(parseRecipeShoppingQuantity("3x"), 3, "3x");
eq(parseRecipeShoppingQuantity("2 pieces"), 2, "pieces");
eq(parseRecipeShoppingQuantity("2 blikken"), 2, "blikken");
eq(parseRecipeShoppingQuantity("2 grote"), 2, "grote");
eq(parseRecipeShoppingQuantity("1,5"), 2, "decimal count rounds up");
eq(parseRecipeShoppingQuantity("2-3"), 3, "range takes upper");
eq(parseRecipeShoppingQuantity("2 – 3 stuks"), 3, "en-dash range with count word");

// measures never become counts
eq(parseRecipeShoppingQuantity("500 g"), 1, "500 g");
eq(parseRecipeShoppingQuantity("200g"), 1, "200g no space");
eq(parseRecipeShoppingQuantity("1.5 kg"), 1, "1.5 kg");
eq(parseRecipeShoppingQuantity("250 ml"), 1, "250 ml");
eq(parseRecipeShoppingQuantity("2 el"), 1, "2 el");
eq(parseRecipeShoppingQuantity("3 tenen"), 1, "3 tenen knoflook");
eq(parseRecipeShoppingQuantity("2 tbsp"), 1, "2 tbsp");
eq(parseRecipeShoppingQuantity("1/2"), 1, "fraction");
eq(parseRecipeShoppingQuantity("½"), 1, "unicode fraction");
eq(parseRecipeShoppingQuantity(""), 1, "empty");
eq(parseRecipeShoppingQuantity("snufje"), 1, "no number");
eq(parseRecipeShoppingQuantity("0"), 1, "zero");
eq(parseRecipeShoppingQuantity("1000"), 99, "absurd count capped");

// parseQuickAdd
eq(parseQuickAdd("3 melk"), { name: "melk", quantity: 3 }, "leading count");
eq(parseQuickAdd("3x melk"), { name: "melk", quantity: 3 }, "leading 3x");
eq(parseQuickAdd("3 × melk"), { name: "melk", quantity: 3 }, "leading ×");
eq(parseQuickAdd("melk 3"), { name: "melk", quantity: 3 }, "trailing count");
eq(parseQuickAdd("melk x3"), { name: "melk", quantity: 3 }, "trailing x3");
eq(parseQuickAdd("  halfvolle   melk  "), { name: "halfvolle melk", quantity: 1 }, "plain name");
eq(parseQuickAdd("7up"), { name: "7up", quantity: 1 }, "digit in name");
eq(parseQuickAdd("Bier 0.0"), { name: "Bier 0.0", quantity: 1 }, "decimal in name");
eq(parseQuickAdd("pasta 500g"), { name: "pasta 500g", quantity: 1 }, "measure in name");
eq(parseQuickAdd("melk 0"), { name: "melk 0", quantity: 1 }, "zero is not a count");
eq(parseQuickAdd("3"), { name: "3", quantity: 1 }, "number alone is a name");

// isLowStock — shopping-only products are never low
eq(isLowStock({ lowStockAt: 1, stockItems: [] }), false, "no stock rows");
eq(isLowStock({ lowStockAt: 1, stockItems: [{ quantity: 0 }] }), true, "tracked at zero");
eq(isLowStock({ lowStockAt: 1, stockItems: [{ quantity: 1 }] }), true, "tracked at threshold");
eq(isLowStock({ lowStockAt: 1, stockItems: [{ quantity: 2 }] }), false, "tracked above");

console.log("shopping selftest: ok");
