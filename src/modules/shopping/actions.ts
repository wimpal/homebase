"use server";

import { prisma } from "@/core/db";
import { requireHousehold, requireMutationAccess } from "@/core/auth/session";
import { assertShoppingList, assertStore } from "@/core/tenancy/assertHouseholdResource";
import {
  addShoppingListItem,
  listCatalogProducts,
  markProductNeeded,
  markShoppingItemBought,
  unmarkShoppingItemBought,
  updateCatalogProduct,
  updateShoppingItem,
  removeShoppingItem as removeShoppingItemDomain,
  restoreShoppingItem,
  deleteCatalogProduct,
  mergeCatalogProducts,
} from "@/domain/shopping";
import { isDomainError } from "@/domain/error";
import {
  type ActionResult,
  failResult,
  fromDomainError,
  okResult,
} from "@/lib/action-result";
import { ModuleId } from "@prisma/client";
import { revalidatePath } from "next/cache";

export async function getShoppingLists() {
  const { householdId } = await requireHousehold();
  return prisma.shoppingList.findMany({
    where: { householdId },
    include: {
      items: {
        where: { checked: false },
        include: { store: true, product: true },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { createdAt: "asc" },
  });
}

export async function getCatalog() {
  const { householdId } = await requireHousehold();
  const result = await listCatalogProducts(householdId);
  if (isDomainError(result)) {
    throw new Error(result.message);
  }
  return result;
}

export async function getStores() {
  const { householdId } = await requireHousehold();
  return prisma.store.findMany({ where: { householdId } });
}

export async function addShoppingItem(
  formData: FormData,
): Promise<ActionResult> {
  const { householdId } = await requireMutationAccess(ModuleId.SHOPPING);
  const listId = formData.get("listId") as string;
  const name = formData.get("name") as string;
  const quantity = parseInt((formData.get("quantity") as string) || "1", 10);
  const tags = ((formData.get("tags") as string) || "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const storeId = (formData.get("storeId") as string) || undefined;
  await assertShoppingList(householdId, listId);
  if (storeId) await assertStore(householdId, storeId);

  const result = await addShoppingListItem(householdId, {
    name,
    quantity,
    tags,
    shopping_list_id: listId,
    store_id: storeId,
  });
  if (isDomainError(result)) {
    return fromDomainError(result);
  }
  revalidatePath("/shopping");
  return okResult();
}

export async function markProductNeededAction(
  formData: FormData,
): Promise<ActionResult> {
  const { householdId } = await requireMutationAccess(ModuleId.SHOPPING);
  const productId = formData.get("productId") as string;
  const listId = formData.get("listId") as string;
  const quantity = parseInt((formData.get("quantity") as string) || "1", 10);
  await assertShoppingList(householdId, listId);

  const result = await markProductNeeded(householdId, {
    productId,
    quantity,
    shopping_list_id: listId,
  });
  if (isDomainError(result)) {
    return fromDomainError(result);
  }
  revalidatePath("/shopping");
  return okResult();
}

/**
 * Edit a needed entry (T-165). Only fields present in the form change:
 * `quantity`, `storeId` ("" clears), `tags` (comma-separated).
 */
export async function updateShoppingItemAction(
  formData: FormData,
): Promise<ActionResult> {
  const { householdId } = await requireMutationAccess(ModuleId.SHOPPING);
  const id = (formData.get("id") as string) || "";

  const quantityRaw = formData.get("quantity");
  const storeRaw = formData.get("storeId");
  const tagsRaw = formData.get("tags");

  const result = await updateShoppingItem(householdId, {
    id,
    ...(quantityRaw !== null ? { quantity: Number(quantityRaw) } : {}),
    ...(storeRaw !== null
      ? { store_id: storeRaw === "" ? null : String(storeRaw) }
      : {}),
    ...(tagsRaw !== null ? { tags: String(tagsRaw).split(",") } : {}),
  });
  if (isDomainError(result)) {
    return fromDomainError(result);
  }
  revalidatePath("/shopping");
  return okResult();
}

export async function markItemBought(
  formData: FormData,
): Promise<ActionResult> {
  const { householdId } = await requireMutationAccess(ModuleId.SHOPPING);
  const id = formData.get("id") as string;
  const result = await markShoppingItemBought(householdId, {
    id,
    update_inventory: true,
    source: "manual",
  });
  if (isDomainError(result)) {
    return fromDomainError(result);
  }
  revalidatePath("/shopping");
  revalidatePath("/inventory");
  return okResult();
}

export async function unmarkItemBought(
  formData: FormData,
): Promise<ActionResult> {
  const { householdId } = await requireMutationAccess(ModuleId.SHOPPING);
  const id = formData.get("id") as string;
  if (!id) return okResult();
  const result = await unmarkShoppingItemBought(householdId, id);
  if (isDomainError(result)) {
    return fromDomainError(result);
  }
  revalidatePath("/shopping");
  revalidatePath("/inventory");
  return okResult();
}

export async function updateCatalogProductAction(
  formData: FormData,
): Promise<ActionResult> {
  const { householdId } = await requireMutationAccess(ModuleId.SHOPPING);
  const id = formData.get("id") as string;
  const name = formData.get("name") as string;
  const categoryRaw = formData.get("category");
  const category =
    categoryRaw === null || categoryRaw === undefined
      ? undefined
      : String(categoryRaw);

  if (!id) {
    return failResult("Product id is required", "invalid_input");
  }

  const result = await updateCatalogProduct(householdId, {
    id,
    name,
    category,
  });
  if (isDomainError(result)) {
    return fromDomainError(result);
  }
  revalidatePath("/shopping");
  revalidatePath("/inventory");
  return okResult();
}

/** Delete a catalog product from Shopping (T-167). Works with Inventory off. */
export async function deleteCatalogProductAction(
  formData: FormData,
): Promise<ActionResult> {
  const { householdId } = await requireMutationAccess(ModuleId.SHOPPING);
  const id = (formData.get("id") as string) || "";
  const result = await deleteCatalogProduct(householdId, id);
  if (isDomainError(result)) {
    return fromDomainError(result);
  }
  revalidatePath("/shopping");
  revalidatePath("/inventory");
  return okResult();
}

/** Fold a duplicate product into another (T-167). */
export async function mergeCatalogProductsAction(
  formData: FormData,
): Promise<ActionResult> {
  const { householdId } = await requireMutationAccess(ModuleId.SHOPPING);
  const result = await mergeCatalogProducts(householdId, {
    sourceId: (formData.get("sourceId") as string) || "",
    targetId: (formData.get("targetId") as string) || "",
  });
  if (isDomainError(result)) {
    return fromDomainError(result);
  }
  revalidatePath("/shopping");
  revalidatePath("/inventory");
  revalidatePath("/recipes");
  return okResult();
}

export async function createStore(formData: FormData) {
  const { householdId } = await requireMutationAccess(ModuleId.SHOPPING);
  const name = formData.get("name") as string;
  await prisma.store.create({ data: { householdId, name } });
  revalidatePath("/shopping");
}

export async function removeShoppingItem(
  formData: FormData,
): Promise<ActionResult> {
  const { householdId } = await requireMutationAccess(ModuleId.SHOPPING);
  const id = formData.get("id") as string;
  if (!id) return okResult();
  const result = await removeShoppingItemDomain(householdId, id);
  if (isDomainError(result)) {
    return fromDomainError(result);
  }
  revalidatePath("/shopping");
  return okResult();
}

/** Undo a remove (T-166): put the entry back from its snapshot. */
export async function restoreShoppingItemAction(
  formData: FormData,
): Promise<ActionResult> {
  const { householdId } = await requireMutationAccess(ModuleId.SHOPPING);
  const listId = (formData.get("listId") as string) || "";
  const productId = (formData.get("productId") as string) || "";
  const storeId = (formData.get("storeId") as string) || null;
  await assertShoppingList(householdId, listId);

  const result = await restoreShoppingItem(householdId, {
    shopping_list_id: listId,
    product_id: productId,
    quantity: Number(formData.get("quantity") || "1"),
    store_id: storeId,
    tags: String(formData.get("tags") ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
    auto_added: formData.get("autoAdded") === "true",
  });
  if (isDomainError(result)) {
    return fromDomainError(result);
  }
  revalidatePath("/shopping");
  return okResult();
}

export async function deleteStore(formData: FormData): Promise<ActionResult> {
  const { householdId } = await requireMutationAccess(ModuleId.SHOPPING);
  const id = formData.get("id") as string;
  if (!id) return okResult();
  await assertStore(householdId, id);
  const inUse = await prisma.shoppingItem.count({
    where: { storeId: id, checked: false },
  });
  if (inUse > 0) {
    return failResult(
      "Cannot delete a store that still has needed items.",
      "store_has_needed_items",
    );
  }
  await prisma.store.delete({ where: { id } });
  revalidatePath("/shopping");
  return okResult();
}

export async function getFilteredItems(listId: string, storeId?: string) {
  const { householdId } = await requireHousehold();
  const list = await prisma.shoppingList.findFirst({
    where: { id: listId, householdId },
    include: {
      items: {
        where: {
          checked: false,
          ...(storeId ? { storeId } : {}),
        },
        include: { store: true },
      },
    },
  });
  return list?.items ?? [];
}
