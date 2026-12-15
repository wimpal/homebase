import type { CatalogProduct } from "@/domain/shopping";
import { parseQuickAdd } from "@/domain/shopping/quantity";

export interface ShoppingStore {
  id: string;
  name: string;
}

export interface ShoppingNeededItem {
  id: string;
  productId: string;
  name: string;
  quantity: number;
  checked: boolean;
  autoAdded: boolean;
  tags: string[];
  storeId: string | null;
  store: { name: string } | null;
}

/**
 * What a search box means for adding (T-165). A full exact product name wins
 * ("Bier 0.0"); otherwise "3 melk" searches "melk" with a typed count of 3.
 */
export function resolveQuickAdd(
  query: string,
  catalog: CatalogProduct[],
): { searchName: string; typedCount: number | null } {
  const trimmed = query.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || catalog.some((p) => p.name.toLowerCase() === lower)) {
    return { searchName: trimmed, typedCount: null };
  }
  const parsed = parseQuickAdd(trimmed);
  return {
    searchName: parsed.name,
    typedCount: parsed.quantity > 1 || parsed.name !== trimmed ? parsed.quantity : null,
  };
}

export interface ShoppingViewProps {
  listId: string;
  listName: string;
  catalog: CatalogProduct[];
  items: ShoppingNeededItem[];
  stores: ShoppingStore[];
  storeFilter?: string;
  /** False for GUEST: list is read-only, no write controls render. */
  canEdit: boolean;
}

export function shoppingHref(opts: {
  storeId?: string;
  mode?: "trip" | "shop";
}): string {
  const params = new URLSearchParams();
  if (opts.storeId) params.set("store", opts.storeId);
  if (opts.mode === "trip") params.set("mode", "trip");
  const qs = params.toString();
  return qs ? `/shopping?${qs}` : "/shopping";
}
