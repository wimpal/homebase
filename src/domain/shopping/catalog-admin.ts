import { prisma } from "@/core/db";
import { DomainError, isDomainError } from "@/domain/error";
import { canDeleteProduct } from "./product-catalog";

/**
 * Delete a catalog product (T-167). Refused while it has stock on hand or is
 * needed on the list. Recipe ingredients keep their text (productId → null).
 */
export async function deleteCatalogProduct(
  householdId: string,
  productId: string,
): Promise<{ id: string } | DomainError> {
  const allowed = await canDeleteProduct(householdId, productId);
  if (isDomainError(allowed)) return allowed;
  await prisma.product.delete({ where: { id: productId } });
  return { id: productId };
}

export interface MergeCatalogProductsInput {
  /** Product that disappears. */
  sourceId: string;
  /** Product that stays. */
  targetId: string;
}

export interface MergeCatalogProductsResult {
  id: string;
  name: string;
  moved: {
    barcodes: number;
    stock_items: number;
    purchase_events: number;
    recipe_ingredients: number;
    shopping_items: number;
  };
}

/**
 * Fold a duplicate product into another (T-167), in one transaction:
 * barcodes, stock rows, purchase history, recipe links and need-list entries
 * move to the target; then the source is deleted.
 *
 * Need-list entries on the same list combine: two needed entries add up;
 * a needed source replaces a bought target entry; a bought source is dropped.
 */
export async function mergeCatalogProducts(
  householdId: string,
  input: MergeCatalogProductsInput,
): Promise<MergeCatalogProductsResult | DomainError> {
  if (!input.sourceId || !input.targetId) {
    return DomainError.notFound("Product not found.", "product_not_found");
  }
  if (input.sourceId === input.targetId) {
    return DomainError.invalidInput(
      "Pick a different product to merge into.",
      "product_merge_same",
    );
  }

  const [source, target] = await Promise.all([
    prisma.product.findFirst({ where: { id: input.sourceId, householdId } }),
    prisma.product.findFirst({ where: { id: input.targetId, householdId } }),
  ]);
  if (!source || !target) {
    return DomainError.notFound("Product not found.", "product_not_found");
  }

  return prisma.$transaction(async (tx) => {
    const barcodes = await tx.barcode.updateMany({
      where: { productId: source.id },
      data: { productId: target.id },
    });
    const stockItems = await tx.stockItem.updateMany({
      where: { productId: source.id, householdId },
      data: { productId: target.id },
    });
    const purchaseEvents = await tx.purchaseEvent.updateMany({
      where: { productId: source.id, householdId },
      data: { productId: target.id },
    });
    const recipeIngredients = await tx.recipeIngredient.updateMany({
      where: { productId: source.id, recipe: { householdId } },
      data: { productId: target.id },
    });

    const sourceSlots = await tx.shoppingItem.findMany({
      where: { productId: source.id, shoppingList: { householdId } },
    });
    let shoppingItems = 0;
    for (const slot of sourceSlots) {
      const targetSlot = await tx.shoppingItem.findUnique({
        where: {
          shoppingListId_productId: {
            shoppingListId: slot.shoppingListId,
            productId: target.id,
          },
        },
      });

      if (!targetSlot) {
        await tx.shoppingItem.update({
          where: { id: slot.id },
          data: { productId: target.id, name: target.name },
        });
        shoppingItems++;
        continue;
      }

      if (!slot.checked && !targetSlot.checked) {
        await tx.shoppingItem.update({
          where: { id: targetSlot.id },
          data: {
            quantity: targetSlot.quantity + slot.quantity,
            storeId: targetSlot.storeId ?? slot.storeId,
            tags: [...new Set([...targetSlot.tags, ...slot.tags])],
            autoAdded: targetSlot.autoAdded && slot.autoAdded,
          },
        });
        shoppingItems++;
      } else if (!slot.checked && targetSlot.checked) {
        await tx.shoppingItem.update({
          where: { id: targetSlot.id },
          data: {
            checked: false,
            quantity: slot.quantity,
            storeId: slot.storeId,
            tags: slot.tags,
            autoAdded: slot.autoAdded,
          },
        });
        shoppingItems++;
      }
      await tx.shoppingItem.delete({ where: { id: slot.id } });
    }

    const lastPurchasedAt =
      [source.lastPurchasedAt, target.lastPurchasedAt]
        .filter((d): d is Date => d !== null)
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

    await tx.product.update({
      where: { id: target.id },
      data: {
        lastPurchasedAt,
        category: target.category ?? source.category,
        description: target.description ?? source.description,
        autoAddWhenLowStock: target.autoAddWhenLowStock || source.autoAddWhenLowStock,
      },
    });

    await tx.product.delete({ where: { id: source.id } });

    return {
      id: target.id,
      name: target.name,
      moved: {
        barcodes: barcodes.count,
        stock_items: stockItems.count,
        purchase_events: purchaseEvents.count,
        recipe_ingredients: recipeIngredients.count,
        shopping_items: shoppingItems,
      },
    };
  });
}
