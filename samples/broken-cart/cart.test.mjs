import assert from 'node:assert/strict';
import test from 'node:test';
import { createCart } from './cart.mjs';

function sampleCart() {
  return createCart([
    { id: 'notebook', priceCents: 450, quantity: 1 },
    { id: 'pen', priceCents: 125, quantity: 2 },
  ]);
}

test('initial total includes the quantity of each product', () => {
  assert.equal(sampleCart().getTotalCents(), 700);
});

test('changing a quantity updates both the cart line and the total', () => {
  const cart = sampleCart();

  cart.setQuantity('notebook', 3);

  assert.equal(cart.getItems().find((item) => item.id === 'notebook').quantity, 3);
  assert.equal(cart.getTotalCents(), 1600);
});
