export interface StockItemLike {
  quantity: number;
}

export interface ProductLike {
  lowStockAt: number;
  stockItems: StockItemLike[];
}

export function totalQuantity(product: ProductLike): number {
  return product.stockItems.reduce((sum, item) => sum + item.quantity, 0);
}

/**
 * A product tracks stock only when it has at least one stock row. Shopping-only
 * catalog products (no rows) are never low stock: they have no on-hand count.
 */
export function tracksStock(product: ProductLike): boolean {
  return product.stockItems.length > 0;
}

export function isLowStock(product: ProductLike): boolean {
  return tracksStock(product) && totalQuantity(product) <= product.lowStockAt;
}
