"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useFormError } from "@/components/ui/form-error-context";
import { useToast } from "@/components/ui/toast";
import {
  markItemBought,
  removeShoppingItem,
  restoreShoppingItemAction,
  unmarkItemBought,
} from "@/modules/shopping/actions";
import type { ShoppingNeededItem } from "./types";

function idForm(id: string): FormData {
  const fd = new FormData();
  fd.set("id", id);
  return fd;
}

/** Remove and mark-bought with an Undo toast (T-166). */
export function useNeedListActions(listId: string) {
  const t = useTranslations("shopping");
  const router = useRouter();
  const { handleActionResult } = useFormError();
  const { showToast } = useToast();
  const [pending, startTransition] = useTransition();

  function restore(item: ShoppingNeededItem) {
    startTransition(async () => {
      const fd = new FormData();
      fd.set("listId", listId);
      fd.set("productId", item.productId);
      fd.set("quantity", String(item.quantity));
      fd.set("storeId", item.storeId ?? "");
      fd.set("tags", item.tags.join(","));
      fd.set("autoAdded", String(item.autoAdded));
      const result = await restoreShoppingItemAction(fd);
      if (handleActionResult(result, "restoreShoppingItem")) return;
      router.refresh();
    });
  }

  function remove(item: ShoppingNeededItem) {
    startTransition(async () => {
      const result = await removeShoppingItem(idForm(item.id));
      if (handleActionResult(result, "removeShoppingItem")) return;
      router.refresh();
      showToast({
        message: t("removedNamed", { name: item.name }),
        actionLabel: t("undo"),
        onAction: () => restore(item),
      });
    });
  }

  function markBought(item: ShoppingNeededItem) {
    startTransition(async () => {
      const result = await markItemBought(idForm(item.id));
      if (handleActionResult(result, "markItemBought")) return;
      router.refresh();
      showToast({
        message: t("boughtNamed", { name: item.name }),
        actionLabel: t("undo"),
        onAction: () =>
          startTransition(async () => {
            const undo = await unmarkItemBought(idForm(item.id));
            if (handleActionResult(undo, "unmarkItemBought")) return;
            router.refresh();
          }),
      });
    });
  }

  return { remove, markBought, pending };
}
