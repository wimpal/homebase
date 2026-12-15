"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmFormAction } from "@/components/ui/confirm-form-action";
import { FormAction } from "@/components/ui/form-action";
import {
  deleteCatalogProductAction,
  mergeCatalogProductsAction,
} from "@/modules/shopping/actions";
import type { CatalogProduct } from "@/domain/shopping";

/** Delete and merge controls under the Edit product form (T-167). */
export function CatalogProductActions({
  product,
  catalog,
  onDone,
}: {
  product: CatalogProduct;
  catalog: CatalogProduct[];
  onDone: () => void;
}) {
  const t = useTranslations("shopping");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [query, setQuery] = useState("");

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog
      .filter((p) => p.id !== product.id)
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .slice(0, 8);
  }, [catalog, product.id, query]);

  return (
    <div className="space-y-3 border-t border-border pt-4">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={mergeOpen}
          onClick={() => setMergeOpen((o) => !o)}
        >
          {t("mergeInto")}
        </Button>
        <ConfirmFormAction
          action={deleteCatalogProductAction}
          actionName="deleteCatalogProduct"
          message={t("confirmDeleteProductNamed", { name: product.name })}
          onSuccess={onDone}
        >
          <input type="hidden" name="id" value={product.id} />
          <Button type="submit" variant="destructive" size="sm">
            {t("deleteProduct")}
          </Button>
        </ConfirmFormAction>
      </div>

      {mergeOpen && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t("mergeHint")}</p>
          <Input
            placeholder={t("mergeSearch")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
          />
          {candidates.length === 0 ? (
            <p className="px-1 text-sm text-muted-foreground">{t("mergeNoMatches")}</p>
          ) : (
            <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border">
              {candidates.map((p) => (
                <li key={p.id}>
                  <FormAction
                    action={mergeCatalogProductsAction}
                    actionName="mergeCatalogProducts"
                    confirmIf={() =>
                      t("confirmMerge", { source: product.name, target: p.name })
                    }
                    onSuccess={onDone}
                  >
                    <input type="hidden" name="sourceId" value={product.id} />
                    <input type="hidden" name="targetId" value={p.id} />
                    <button
                      type="submit"
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-muted"
                    >
                      <span className="min-w-0 truncate">{p.name}</span>
                      {p.category && (
                        <span className="ml-2 shrink-0 text-xs text-muted-foreground">
                          {p.category}
                        </span>
                      )}
                    </button>
                  </FormAction>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
