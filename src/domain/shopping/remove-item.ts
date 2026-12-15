import { prisma } from "@/core/db";
import { DomainError } from "@/domain/error";
import { markProductNeeded } from "./mark-needed";
import type { ShoppingListItem } from "./types";

/** What is needed to put a removed need entry back (T-166 undo). */
export interface RemovedShoppingItem {
  id: string;
  shopping_list_id: string;
  product_id: string;
  name: string;
  quantity: number;
  store_id: string | null;
  tags: string[];
  auto_added: boolean;
}

/** Remove a needed (unchecked) entry from the list. Product stays in the catalog. */
export async function removeShoppingItem(
  householdId: string,
  id: string,
): Promise<RemovedShoppingItem | DomainError> {
  const item = await prisma.shoppingItem.findFirst({
    where: { id, shoppingList: { householdId }, checked: false },
  });
  if (!item) {
    return DomainError.notFound("Shopping item not found.", "shopping_item_not_found");
  }
  await prisma.shoppingItem.delete({ where: { id: item.id } });
  return {
    id: item.id,
    shopping_list_id: item.shoppingListId,
    product_id: item.productId,
    name: item.name,
    quantity: item.quantity,
    store_id: item.storeId,
    tags: item.tags,
    auto_added: item.autoAdded,
  };
}

/**
 * Put a removed entry back. If the product was needed again in the meantime,
 * the restored quantity adds to it.
 */
export async function restoreShoppingItem(
  householdId: string,
  removed: Omit<RemovedShoppingItem, "id" | "name">,
): Promise<ShoppingListItem | DomainError> {
  if (removed.store_id) {
    const store = await prisma.store.findFirst({
      where: { id: removed.store_id, householdId },
      select: { id: true },
    });
    if (!store) removed = { ...removed, store_id: null };
  }

  return markProductNeeded(householdId, {
    productId: removed.product_id,
    shopping_list_id: removed.shopping_list_id,
    quantity: removed.quantity,
    store_id: removed.store_id ?? undefined,
    tags: removed.tags,
    autoAdded: removed.auto_added,
    addQuantity: true,
  });
}
