export function createInventory(stock = {}) {
  return new Map(Object.entries(stock));
}

export function reserve(inventory, sku, quantity) {
  const available = inventory.get(sku) ?? 0;
  if (available < quantity) return false;
  inventory.set(sku, available - quantity);
  return true;
}

export function restock(inventory, sku, quantity) {
  inventory.set(sku, (inventory.get(sku) ?? 0) + quantity);
}
