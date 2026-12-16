export function createCart(products) {
  const items = products.map((product) => ({ ...product }));
  const totalCents = items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);

  return {
    getItems() {
      return items.map((item) => ({ ...item }));
    },

    getTotalCents() {
      return totalCents;
    },

    setQuantity(productId, quantity) {
      const item = items.find((product) => product.id === productId);
      if (!item) throw new Error(`Unknown product: ${productId}`);
      if (!Number.isInteger(quantity) || quantity < 0) {
        throw new RangeError('Quantity must be a non-negative integer');
      }
      item.quantity = quantity;
    },
  };
}
