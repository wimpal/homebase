"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Pencil, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmFormAction } from "@/components/ui/confirm-form-action";
import { FormAction } from "@/components/ui/form-action";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  addShoppingItem,
  createStore,
  markProductNeededAction,
  deleteStore,
  updateCatalogProductAction,
} from "@/modules/shopping/actions";
import type { CatalogProduct } from "@/domain/shopping";
import {
  resolveQuickAdd,
  shoppingHref,
  type ShoppingNeededItem,
  type ShoppingViewProps,
} from "./types";
import {
  ItemQuantityButtons,
  NeedItemEditDialog,
  QuantityStepper,
} from "./NeedItemControls";
import { useNeedListActions } from "./useNeedListActions";
import { CatalogProductActions } from "./CatalogProductActions";

type NeededFilter = "all" | "available" | "on_list";

export function ShoppingPlanningView({
  listId,
  listName,
  catalog,
  items,
  stores,
  storeFilter,
  canEdit,
}: ShoppingViewProps) {
  const t = useTranslations("shopping");
  const tc = useTranslations("common");
  const { remove, markBought, pending } = useNeedListActions(listId);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [neededFilter, setNeededFilter] = useState<NeededFilter>("all");
  const [mobileTab, setMobileTab] = useState<"need" | "browse">("browse");
  const [storeManageOpen, setStoreManageOpen] = useState(false);
  const [editing, setEditing] = useState<CatalogProduct | null>(null);
  const [editingItem, setEditingItem] = useState<ShoppingNeededItem | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [addQty, setAddQty] = useState(1);

  const { searchName, typedCount } = resolveQuickAdd(catalogQuery, catalog);

  function onQueryChange(value: string) {
    setCatalogQuery(value);
    const next = resolveQuickAdd(value, catalog);
    if (next.typedCount !== null) setAddQty(next.typedCount);
  }

  function afterAdd() {
    setAddQty(1);
    if (typedCount !== null) setCatalogQuery("");
  }

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of catalog) {
      if (p.category?.trim()) set.add(p.category.trim());
    }
    return [...set].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" }),
    );
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = searchName.toLowerCase();
    return catalog.filter((p) => {
      if (categoryFilter && (p.category?.trim() ?? "") !== categoryFilter) {
        return false;
      }
      if (neededFilter === "available" && p.needed) return false;
      if (neededFilter === "on_list" && !p.needed) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.category?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [catalog, searchName, categoryFilter, neededFilter]);

  const qTrim = searchName;
  const hasExact = catalog.some(
    (p) => p.name.toLowerCase() === qTrim.toLowerCase(),
  );
  const showCreateRow = canEdit && qTrim.length > 0 && !hasExact;
  const filtersActive =
    !!catalogQuery.trim() || categoryFilter !== null || neededFilter !== "all";

  const storeChips = (
    <div className="flex flex-wrap items-center gap-2">
      <a
        href={shoppingHref({})}
        className={`rounded-full px-3 py-1 text-xs ${!storeFilter ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`}
      >
        {t("all")}
      </a>
      {stores.map((s) => (
        <a
          key={s.id}
          href={shoppingHref({ storeId: s.id })}
          className={`rounded-full px-3 py-1 text-xs ${storeFilter === s.id ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`}
        >
          {s.name}
        </a>
      ))}
      {canEdit && (
        <button
          type="button"
          className="text-xs text-muted-foreground underline"
          onClick={() => setStoreManageOpen((o) => !o)}
        >
          {storeManageOpen ? t("hideStores") : t("stores")}
        </button>
      )}
    </div>
  );

  function needItemLabel(item: ShoppingNeededItem, showQuantity: boolean) {
    return (
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">
          {item.name}
          {showQuantity && item.quantity !== 1 && (
            <span className="text-muted-foreground"> ×{item.quantity}</span>
          )}
        </span>
        {(item.autoAdded || item.store || item.tags.length > 0) && (
          <span className="block truncate text-xs text-muted-foreground">
            {item.autoAdded && t("autoAdded")}
            {item.store && ` @ ${item.store.name}`}
            {item.tags.length > 0 && ` · ${item.tags.join(", ")}`}
          </span>
        )}
      </span>
    );
  }

  const needPanel = (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{listName}</h2>
        <span className="text-sm text-muted-foreground">{items.length}</span>
      </div>
      {storeChips}
      {storeManageOpen && (
        <div className="mt-2 space-y-2 rounded-lg border border-dashed border-input p-2">
          <form action={createStore} className="flex gap-2">
            <Input name="name" placeholder={t("storeName")} required />
            <Button type="submit" size="sm">
              {tc("add")}
            </Button>
          </form>
          {stores.map((s) => (
            <ConfirmFormAction
              key={s.id}
              action={deleteStore}
              actionName="deleteStore"
              message={t("confirmDeleteStore")}
            >
              <input type="hidden" name="id" value={s.id} />
              <Button type="submit" variant="ghost" size="sm" className="h-7 text-xs">
                {tc("delete")} {s.name}
              </Button>
            </ConfirmFormAction>
          ))}
        </div>
      )}
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
        {items.length === 0 ? (
          <EmptyState
            title={t("nothingNeeded")}
            description={t("nothingNeededHint")}
          />
        ) : (
          <ul className="divide-y divide-border">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex items-center justify-between gap-2 py-2.5"
              >
                {canEdit ? (
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    aria-label={t("markBought")}
                    disabled={pending}
                    onClick={() => markBought(item)}
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-xs border-border" />
                    {needItemLabel(item, false)}
                  </button>
                ) : (
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {needItemLabel(item, true)}
                  </div>
                )}
                {canEdit && (
                  <>
                    <ItemQuantityButtons item={item} />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 w-8 shrink-0 p-0 text-muted-foreground"
                      aria-label={t("editItem", { name: item.name })}
                      onClick={() => setEditingItem(item)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground"
                      disabled={pending}
                      onClick={() => remove(item)}
                    >
                      {tc("remove")}
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );

  function catalogRow(p: CatalogProduct) {
    return (
      <li
        key={p.id}
        className={`flex items-center gap-1 px-1 py-2${p.needed ? "opacity-60" : ""}`}
      >
        {p.needed || !canEdit ? (
          <div className="flex min-w-0 flex-1 items-center justify-between px-2 py-1.5">
            <div className="min-w-0">
              <p className="truncate text-sm">{p.name}</p>
              {p.category && (
                <p className="truncate text-xs text-muted-foreground">{p.category}</p>
              )}
            </div>
            {p.needed && <span className="text-xs text-primary">{t("onList")}</span>}
          </div>
        ) : (
          <FormAction
            action={markProductNeededAction}
            actionName="markProductNeeded"
            className="min-w-0 flex-1"
            onSuccess={afterAdd}
          >
            <input type="hidden" name="listId" value={listId} />
            <input type="hidden" name="productId" value={p.id} />
            <input type="hidden" name="quantity" value={addQty} />
            <button
              type="submit"
              className="flex w-full items-center justify-between px-2 py-1.5 text-left hover:bg-muted"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{p.name}</span>
                {p.category && (
                  <span className="block truncate text-xs text-muted-foreground">
                    {p.category}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-xs text-primary">
                {addQty > 1 ? t("needCount", { count: addQty }) : t("need")}
              </span>
            </button>
          </FormAction>
        )}
        {canEdit && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 w-8 shrink-0 p-0 text-muted-foreground"
            aria-label={t("editProduct")}
            onClick={() => setEditing(p)}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        )}
      </li>
    );
  }

  const browsePanel = (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{t("catalog")}</h2>
        <span className="text-xs text-muted-foreground">
          {filteredCatalog.length}
          {filtersActive ? ` / ${catalog.length}` : ""}
        </span>
      </div>

      <div className="mb-3 flex items-center gap-2">
        <Input
          placeholder={t("searchProducts")}
          value={catalogQuery}
          onChange={(e) => onQueryChange(e.target.value)}
          autoComplete="off"
        />
        {canEdit && <QuantityStepper value={addQty} onChange={setAddQty} />}
      </div>

      <div className="flex flex-wrap gap-1">
        {(
          [
            ["all", t("all")],
            ["available", t("notOnList")],
            ["on_list", t("onList")],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            type="button"
            size="sm"
            variant={neededFilter === key ? "default" : "outline"}
            onClick={() => setNeededFilter(key)}
          >
            {label}
          </Button>
        ))}
        {filtersActive && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setCatalogQuery("");
              setAddQty(1);
              setCategoryFilter(null);
              setNeededFilter("all");
            }}
          >
            {t("clearFilters")}
          </Button>
        )}
      </div>

      {categories.length > 0 && (
        <>
          <div className="my-3 border-t border-border" />
          <button
            type="button"
            className="mb-2 flex w-full items-center gap-2 text-left text-sm text-muted-foreground hover:text-foreground"
            onClick={() => setCategoriesOpen((o) => !o)}
            aria-expanded={categoriesOpen}
          >
            <ChevronDown
              className={`h-4 w-4 shrink-0 transition-transform ${categoriesOpen ? "" : "-rotate-90"}`}
            />
            <span className="font-medium">{t("categories")}</span>
            {categoryFilter && !categoriesOpen && (
              <span className="truncate text-xs text-primary">
                · {categoryFilter}
              </span>
            )}
            {!categoryFilter && (
              <span className="text-xs text-muted-foreground">
                ({categories.length})
              </span>
            )}
          </button>
          {categoriesOpen && (
            <div className="mb-1 flex max-h-36 flex-wrap gap-1 overflow-y-auto pb-1">
              <Button
                type="button"
                size="sm"
                variant={categoryFilter === null ? "default" : "outline"}
                onClick={() => setCategoryFilter(null)}
              >
                {t("all")}
              </Button>
              {categories.map((cat) => (
                <Button
                  key={cat}
                  type="button"
                  size="sm"
                  variant={categoryFilter === cat ? "default" : "outline"}
                  onClick={() =>
                    setCategoryFilter((prev) => (prev === cat ? null : cat))
                  }
                >
                  {cat}
                </Button>
              ))}
            </div>
          )}
        </>
      )}

      <div className="my-3 border-t border-border" />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <ul className="divide-y divide-border">
          {showCreateRow && (
            <li>
              <FormAction
                action={addShoppingItem}
                actionName="addShoppingItem"
                onSuccess={() => {
                  setCatalogQuery("");
                  setAddQty(1);
                }}
              >
                <input type="hidden" name="listId" value={listId} />
                <input type="hidden" name="name" value={qTrim} />
                <input type="hidden" name="quantity" value={addQty} />
                <button
                  type="submit"
                  className="flex w-full items-center gap-2 px-2 py-2.5 text-left text-sm text-primary hover:bg-primary/10"
                >
                  {addQty > 1
                    ? t("addNamedCount", { name: qTrim, count: addQty })
                    : t("addNamed", { name: qTrim })}
                </button>
              </FormAction>
            </li>
          )}
          {filteredCatalog.length === 0 && !showCreateRow ? (
            <li className="px-2 py-4 text-sm text-muted-foreground">
              {t("noProductsMatch")}
            </li>
          ) : (
            filteredCatalog.map((p) => catalogRow(p))
          )}
        </ul>
      </div>
    </section>
  );

  return (
    <div
      className="flex min-h-[20rem] flex-col"
      style={{ height: "calc(var(--shell-vh, 100dvh) - 12rem)" }}
    >
      <div className="mb-3 flex gap-1 rounded-lg bg-muted p-1 lg:hidden">
        <button
          type="button"
          className={`flex-1 rounded-md py-2 text-sm font-medium${mobileTab === "browse" ? "shadow bg-muted" : ""}`}
          onClick={() => setMobileTab("browse")}
        >
          {t("browse")}
        </button>
        <button
          type="button"
          className={`flex-1 rounded-md py-2 text-sm font-medium${mobileTab === "need" ? "shadow bg-muted" : ""}`}
          onClick={() => setMobileTab("need")}
        >
          {t("needTab", { count: items.length })}
        </button>
      </div>

      <div className="hidden min-h-0 flex-1 gap-6 lg:grid lg:grid-cols-5">
        <div className="col-span-3 flex min-h-0 flex-col border-r border-border pr-6">
          {browsePanel}
        </div>
        <div className="col-span-2 flex min-h-0 flex-col">{needPanel}</div>
      </div>

      <div className="min-h-0 flex-1 lg:hidden">
        {mobileTab === "browse" ? browsePanel : needPanel}
      </div>

      <Dialog
        open={!!editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("editProduct")}</DialogTitle>
          </DialogHeader>
          {editing && (
            <FormAction
              action={updateCatalogProductAction}
              actionName="updateCatalogProduct"
              className="space-y-3"
              diagnosticsFromForm={(fd) => ({
                name: String(fd.get("name") ?? ""),
              })}
              onSuccess={() => setEditing(null)}
            >
              <input type="hidden" name="id" value={editing.id} />
              <div className="grid gap-2">
                <Label>{tc("name")}</Label>
                <Input
                  name="name"
                  required
                  defaultValue={editing.name}
                  autoFocus
                />
              </div>
              <div className="grid gap-2">
                <Label>{tc("category")}</Label>
                <Input
                  name="category"
                  defaultValue={editing.category ?? ""}
                  placeholder={t("categoryPlaceholder")}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditing(null)}
                >
                  {tc("cancel")}
                </Button>
                <Button type="submit">{tc("save")}</Button>
              </div>
            </FormAction>
          )}
          {editing && (
            <CatalogProductActions
              key={editing.id}
              product={editing}
              catalog={catalog}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      <NeedItemEditDialog
        item={editingItem}
        stores={stores}
        onClose={() => setEditingItem(null)}
      />
    </div>
  );
}
