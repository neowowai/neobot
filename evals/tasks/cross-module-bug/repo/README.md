# shop-checkout

Checkout for a small online shop.

Money values are plain numbers in dollars. Every amount the shop shows or charges is
rounded to whole cents with `roundCents` from `src/money.js`, halves rounding up, at
each step of a checkout:

1. Each line total: unit price × quantity.
2. The subtotal: the sum of the line totals.
3. The discount, if a code is used (see `src/discounts.js`).
4. The taxable amount: subtotal − discount.
5. The tax: taxable amount × the region's rate (see `src/tax.js`).
6. The total: taxable amount + tax.

`formatMoney(amount)` renders an amount as `$12.34`.

Run the tests with `npm test`.
