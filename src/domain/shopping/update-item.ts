import { prisma } from "@/core/db";
import { DomainError } from "@/domain/error";
import { toShoppingListItem } from "./map-item";
import type { ShoppingListItem } from "./types";

export interface UpdateShoppingItemInput {
  id: string;
  /** Positive whole count. */
  quantity?: number;
  /** null clears the store. */
  store_id?: string | null;
  tags?: string[];
}

const MAX_QUANTITY = 999;

/**
 * Edit a needed (unchecked) need-list entry: quantity, store, tags (T-165).
 * Bought entries are not edited here; undo the buy first.
 */
export async function updateShoppingItem(
  householdId: string,
  input: UpdateShoppingItemInput,
): Promise<ShoppingListItem | DomainError> {
  if (!input.id) {
    return DomainError.notFound("Shopping item not found.", "shopping_item_not_found");
  }

  const slot = await prisma.shoppingItem.findFirst({
    where: { id: input.id, shoppingList: { householdId } },
    select: { id: true, checked: true },
  });
  if (!slot) {
    return DomainError.notFound("Shopping item not found.", "shopping_item_not_found");
  }
  if (slot.checked) {
    return DomainError.invalidInput(
      "This item is already bought. Mark it needed again first.",
      "shopping_item_bought",
    );
  }

  const data: { quantity?: number; storeId?: string | null; tags?: string[] } = {};

  if (input.quantity !== undefined) {
    const q = input.quantity;
    if (!Number.isInteger(q) || q < 1 || q > MAX_QUANTITY) {
      return DomainError.invalidInput(
        `quantity must be a whole number from 1 to ${MAX_QUANTITY}.`,
        "quantity_not_positive",
      );
    }
    data.quantity = q;
  }

  if (input.store_id !== undefined) {
    if (input.store_id === null || input.store_id === "") {
      data.storeId = null;
    } else {
      const store = await prisma.store.findFirst({
        where: { id: input.store_id, householdId },
        select: { id: true },
      });
      if (!store) {
        return DomainError.notFound("Store not found.", "store_not_found");
      }
      data.storeId = store.id;
    }
  }

  if (input.tags !== undefined) {
    data.tags = [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))];
  }

  const updated = await prisma.shoppingItem.update({
    where: { id: slot.id },
    data,
    include: { store: true },
  });

  return toShoppingListItem(updated);
}
