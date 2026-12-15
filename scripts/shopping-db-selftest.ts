/**
 * T-165 / T-166 / T-167 DB self-test against the LOCAL dev database:
 * update entry, remove + restore, add onto a bought slot, delete guard, merge.
 *
 * Creates rows prefixed "selftest-shop-" in the first household and deletes
 * them in `finally`, pass or fail. Refuses to run against a non-local DB.
 * Run: npm run shopping:db-selftest
 */
import { prisma } from "../src/core/db";
import { type DomainError, isDomainError } from "../src/domain/error";
import {
  addShoppingListItem,
  deleteCatalogProduct,
  markShoppingItemBought,
  mergeCatalogProducts,
  removeShoppingItem,
  resolvePrimaryListId,
  restoreShoppingItem,
  updateShoppingItem,
} from "../src/domain/shopping";

const PREFIX = "selftest-shop-";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function ok<T>(value: T, msg: string): Exclude<T, DomainError> {
  if (isDomainError(value)) throw new Error(`${msg}: ${value.message}`);
  return value as Exclude<T, DomainError>;
}

async function slotFor(listId: string, productName: string) {
  return prisma.shoppingItem.findFirst({
    where: { shoppingListId: listId, product: { name: productName } },
  });
}

async function cleanup(householdId: string) {
  await prisma.recipe.deleteMany({
    where: { householdId, title: { startsWith: PREFIX } },
  });
  await prisma.product.deleteMany({
    where: { householdId, name: { startsWith: PREFIX } },
  });
  await prisma.store.deleteMany({
    where: { householdId, name: { startsWith: PREFIX } },
  });
}

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error("Refusing to run: DATABASE_URL is not a local database.");
  }

  const household = await prisma.household.findFirst({ orderBy: { createdAt: "asc" } });
  assert(household, "no household in the local database (run db:seed)");
  const hid = household.id;
  await cleanup(hid);

  try {
    const listId = ok(await resolvePrimaryListId(hid), "primary list");
    const store = await prisma.store.create({
      data: { householdId: hid, name: `${PREFIX}store` },
    });

    // T-165: update quantity, store, tags
    const melk = ok(
      await addShoppingListItem(hid, { name: `${PREFIX}melk`, quantity: 1 }),
      "add melk",
    );
    const edited = ok(
      await updateShoppingItem(hid, {
        id: melk.id,
        quantity: 3,
        store_id: store.id,
        tags: [" halfvol ", "halfvol", ""],
      }),
      "update melk",
    );
    assert(edited.quantity === 3, "update sets quantity");
    assert(edited.store === `${PREFIX}store`, "update sets store");
    const melkRow = await prisma.shoppingItem.findUniqueOrThrow({ where: { id: melk.id } });
    assert(
      JSON.stringify(melkRow.tags) === JSON.stringify(["halfvol"]),
      "tags trimmed and deduped",
    );
    assert(
      isDomainError(await updateShoppingItem(hid, { id: melk.id, quantity: 0 })),
      "quantity 0 rejected",
    );
    const cleared = ok(
      await updateShoppingItem(hid, { id: melk.id, store_id: null }),
      "clear store",
    );
    assert(cleared.store === undefined, "store cleared");

    // T-166: remove + restore keeps quantity and tags
    const removed = ok(await removeShoppingItem(hid, melk.id), "remove melk");
    assert(!(await slotFor(listId, `${PREFIX}melk`)), "melk slot gone");
    ok(await restoreShoppingItem(hid, removed), "restore melk");
    const restored = await slotFor(listId, `${PREFIX}melk`);
    assert(restored && !restored.checked, "melk back and needed");
    assert(restored.quantity === 3, "restored quantity 3");
    assert(restored.tags.includes("halfvol"), "restored tags");

    // Adding onto a bought slot starts fresh (no 3 + 1 = 4)
    ok(
      await markShoppingItemBought(hid, { id: restored.id, update_inventory: false }),
      "buy melk",
    );
    const again = ok(
      await addShoppingListItem(hid, { name: `${PREFIX}melk`, quantity: 1 }),
      "re-add melk",
    );
    assert(again.quantity === 1, `re-add after buy is ×1, got ×${again.quantity}`);

    // T-167: delete guard + delete
    const needed = await prisma.product.findFirstOrThrow({
      where: { householdId: hid, name: `${PREFIX}melk` },
    });
    assert(
      isDomainError(await deleteCatalogProduct(hid, needed.id)),
      "delete refused while needed",
    );
    const typo = await prisma.product.create({
      data: { householdId: hid, name: `${PREFIX}mlek` },
    });
    ok(await deleteCatalogProduct(hid, typo.id), "delete typo");
    assert(
      !(await prisma.product.findUnique({ where: { id: typo.id } })),
      "typo gone",
    );

    // T-167: merge — both needed → quantities add; stock and history move
    const dupe = ok(
      await addShoppingListItem(hid, { name: `${PREFIX}melk halfvol`, quantity: 2 }),
      "add dupe",
    );
    const dupeProduct = await prisma.product.findFirstOrThrow({
      where: { householdId: hid, name: `${PREFIX}melk halfvol` },
    });
    await prisma.stockItem.create({
      data: { householdId: hid, productId: dupeProduct.id, quantity: 4 },
    });
    await prisma.purchaseEvent.create({
      data: { householdId: hid, productId: dupeProduct.id, quantity: 1 },
    });
    const recipe = await prisma.recipe.create({
      data: {
        householdId: hid,
        title: `${PREFIX}pannenkoeken`,
        instructions: "",
        ingredients: {
          create: [{ name: "melk halfvol", quantity: "500 ml", productId: dupeProduct.id }],
        },
      },
      include: { ingredients: true },
    });

    const merged = ok(
      await mergeCatalogProducts(hid, { sourceId: dupeProduct.id, targetId: needed.id }),
      "merge",
    );
    assert(merged.moved.stock_items === 1, "stock moved");
    assert(merged.moved.purchase_events === 1, "purchase event moved");
    assert(
      !(await prisma.product.findUnique({ where: { id: dupeProduct.id } })),
      "source deleted",
    );
    assert(
      !(await prisma.shoppingItem.findUnique({ where: { id: dupe.id } })),
      "source slot gone",
    );
    const target = await slotFor(listId, `${PREFIX}melk`);
    assert(target && !target.checked, "target needed");
    assert(target.quantity === 3, `merged quantity 1 + 2 = 3, got ${target.quantity}`);
    const stock = await prisma.stockItem.findMany({ where: { productId: needed.id } });
    assert(stock.length === 1 && stock[0].quantity === 4, "target owns the stock");
    assert(merged.moved.recipe_ingredients === 1, "recipe link moved");
    const ingredient = await prisma.recipeIngredient.findUniqueOrThrow({
      where: { id: recipe.ingredients[0].id },
    });
    assert(ingredient.productId === needed.id, "ingredient now links to target");
    assert(ingredient.name === "melk halfvol", "ingredient text untouched");

    assert(
      isDomainError(
        await mergeCatalogProducts(hid, { sourceId: needed.id, targetId: needed.id }),
      ),
      "merge into self refused",
    );

    console.log("shopping db selftest: ok");
  } finally {
    await cleanup(hid);
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
