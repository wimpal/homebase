"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormAction } from "@/components/ui/form-action";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { updateShoppingItemAction } from "@/modules/shopping/actions";
import type { ShoppingNeededItem, ShoppingStore } from "./types";

const NO_STORE = "__none__";
export const MAX_ADD_QUANTITY = 99;

/** Client-only −/+ counter for the next add. */
export function QuantityStepper({
  value,
  onChange,
  max = MAX_ADD_QUANTITY,
}: {
  value: number;
  onChange: (next: number) => void;
  max?: number;
}) {
  const t = useTranslations("shopping");
  return (
    <div
      className="inline-flex shrink-0 items-center rounded-md border border-input"
      role="group"
      aria-label={t("quantityFor")}
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-9 w-9 p-0"
        disabled={value <= 1}
        onClick={() => onChange(Math.max(1, value - 1))}
        aria-label={t("decrease")}
      >
        <Minus className="h-4 w-4" />
      </Button>
      <span className="w-7 text-center text-sm tabular-nums" aria-live="polite">
        {value}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-9 w-9 p-0"
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        aria-label={t("increase")}
      >
        <Plus className="h-4 w-4" />
      </Button>
    </div>
  );
}

/** −/+ on a list row; each tap saves straight away. */
export function ItemQuantityButtons({ item }: { item: ShoppingNeededItem }) {
  const t = useTranslations("shopping");
  return (
    <div className="flex shrink-0 items-center">
      <FormAction action={updateShoppingItemAction} actionName="updateShoppingItem">
        <input type="hidden" name="id" value={item.id} />
        <input type="hidden" name="quantity" value={item.quantity - 1} />
        <Button
          type="submit"
          variant="ghost"
          size="sm"
          className="h-8 w-8 p-0 text-muted-foreground"
          disabled={item.quantity <= 1}
          aria-label={t("decreaseNamed", { name: item.name })}
        >
          <Minus className="h-3.5 w-3.5" />
        </Button>
      </FormAction>
      <span className="w-6 text-center text-sm tabular-nums">{item.quantity}</span>
      <FormAction action={updateShoppingItemAction} actionName="updateShoppingItem">
        <input type="hidden" name="id" value={item.id} />
        <input type="hidden" name="quantity" value={item.quantity + 1} />
        <Button
          type="submit"
          variant="ghost"
          size="sm"
          className="h-8 w-8 p-0 text-muted-foreground"
          aria-label={t("increaseNamed", { name: item.name })}
        >
          <Plus className="h-3.5 w-3.5" />
        </Button>
      </FormAction>
    </div>
  );
}

/** Edit quantity, store and tags of a needed entry. */
export function NeedItemEditDialog({
  item,
  stores,
  onClose,
}: {
  item: ShoppingNeededItem | null;
  stores: ShoppingStore[];
  onClose: () => void;
}) {
  return (
    <Dialog
      open={!!item}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        {item && (
          <NeedItemEditForm key={item.id} item={item} stores={stores} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NeedItemEditForm({
  item,
  stores,
  onClose,
}: {
  item: ShoppingNeededItem;
  stores: ShoppingStore[];
  onClose: () => void;
}) {
  const t = useTranslations("shopping");
  const tc = useTranslations("common");
  const [quantity, setQuantity] = useState(item.quantity);
  const [storeId, setStoreId] = useState(item.storeId ?? NO_STORE);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("editItem", { name: item.name })}</DialogTitle>
      </DialogHeader>
      <FormAction
        action={updateShoppingItemAction}
        actionName="updateShoppingItem"
        className="space-y-4"
        onSuccess={onClose}
      >
        <input type="hidden" name="id" value={item.id} />
        <input type="hidden" name="quantity" value={quantity} />
        <input
          type="hidden"
          name="storeId"
          value={storeId === NO_STORE ? "" : storeId}
        />
        <div className="grid gap-2">
          <Label>{tc("quantity")}</Label>
          <QuantityStepper value={quantity} onChange={setQuantity} max={999} />
        </div>
        <div className="grid gap-2">
          <Label>{t("store")}</Label>
          <Select value={storeId} onValueChange={setStoreId}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_STORE}>{t("anyStore")}</SelectItem>
              {stores.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`tags-${item.id}`}>{t("tagsComma")}</Label>
          <Input
            id={`tags-${item.id}`}
            name="tags"
            defaultValue={item.tags.join(", ")}
            autoComplete="off"
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {tc("cancel")}
          </Button>
          <Button type="submit">{tc("save")}</Button>
        </div>
      </FormAction>
    </>
  );
}
