import { Suspense } from "react";
import { requireHousehold } from "@/core/auth/session";
import { requireModule } from "@/core/modules/guard";
import { ModuleId } from "@prisma/client";
import { getCatalog, getShoppingLists, getStores } from "@/modules/shopping/actions";
import { ShoppingClient } from "./ShoppingClient";
import { ToastProvider } from "@/components/ui/toast";
import { EmptyState } from "@/components/ui/empty-state";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslations } from "next-intl/server";

export default async function ShoppingPage({
  searchParams,
}: {
  searchParams: Promise<{ store?: string; mode?: string }>;
}) {
  const { householdId, role } = await requireHousehold();
  await requireModule(householdId, ModuleId.SHOPPING);
  const { store: storeFilter } = await searchParams;
  const [lists, stores, catalog] = await Promise.all([
    getShoppingLists(),
    getStores(),
    getCatalog(),
  ]);
  const list = lists[0];
  const t = await getTranslations("shopping");
  const tUi = await getTranslations("ui.loading");

  const items =
    list?.items.filter((i) => !storeFilter || i.storeId === storeFilter) ?? [];

  if (!list) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">{t("title")}</h1>
          <p className="text-muted-foreground">{t("subtitle")}</p>
        </div>
        <EmptyState title={t("noList")} description={t("noListHint")} />
      </div>
    );
  }

  return (
    <Suspense fallback={<PageSkeleton label={tUi("label")} />}>
      <ToastProvider>
        <ShoppingClient
          listId={list.id}
          listName={list.name}
          catalog={catalog}
          items={items}
          stores={stores}
          storeFilter={storeFilter}
          canEdit={role !== "GUEST"}
        />
      </ToastProvider>
    </Suspense>
  );
}
