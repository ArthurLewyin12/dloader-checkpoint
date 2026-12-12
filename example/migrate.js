// A small DLoader-style pipeline: extract -> transform -> map -> verify
// Run with: node example/migrate.js
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = path.join(__dirname, 'data');
const OUTPUT_DIR = path.join(__dirname, 'output');

// 1. Extract: the rows exported from each SQL table
const extract = (table) =>
  JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${table}.json`), 'utf8'));

// 2. Transform: clean and standardize the values
const toDate = (sqlTimestamp) => new Date(`${sqlTimestamp.replace(' ', 'T')}Z`).toISOString();
const toCents = (decimal) => Math.round(Number(decimal) * 100);

const cleanCustomer = (row) => ({
  legacyId: row.ID,
  fullName: row.FULL_NAME.trim(),
  email: row.EMAIL.trim().toLowerCase(),
  // a NULL column becomes a missing field, not a field set to null
  ...(row.CITY && { city: row.CITY }),
  createdAt: toDate(row.CREATED_AT),
});

// 3. Map: tables -> documents
// The order items are embedded in their order, with a copy of the product
// name and of the price paid, because an order is always read with its items
function buildOrders(orders, items, productsById) {
  return orders.map((order) => {
    const lines = items
      .filter((item) => item.ORDER_ID === order.ID)
      .map((item) => ({
        productId: item.PRODUCT_ID,
        name: productsById.get(item.PRODUCT_ID).NAME,
        quantity: item.QUANTITY,
        unitPriceCents: toCents(item.UNIT_PRICE),
      }));

    return {
      legacyId: order.ID,
      customerId: order.CUSTOMER_ID,
      status: order.STATUS.toLowerCase(),
      orderedAt: toDate(order.ORDERED_AT),
      items: lines,
      totalCents: lines.reduce((sum, l) => sum + l.quantity * l.unitPriceCents, 0),
    };
  });
}

// 4. Verify: compare the source and the result before loading anything
function verify(source, target) {
  const sqlTotal = source.items.reduce(
    (sum, i) => sum + i.QUANTITY * toCents(i.UNIT_PRICE),
    0,
  );
  const mongoTotal = target.orders.reduce((sum, o) => sum + o.totalCents, 0);

  const checks = [
    ['customers count', source.customers.length, target.customers.length],
    ['products count', source.products.length, target.products.length],
    ['orders count', source.orders.length, target.orders.length],
    ['order items count', source.items.length, target.orders.flatMap((o) => o.items).length],
    ['total amount (cents)', sqlTotal, mongoTotal],
    ['unique emails', source.customers.length, new Set(target.customers.map((c) => c.email)).size],
  ];

  for (const [name, expected, actual] of checks) {
    const status = expected === actual ? 'OK  ' : 'FAIL';
    console.log(`${status} ${name}: SQL ${expected} / MongoDB ${actual}`);
  }
  return checks.every(([, expected, actual]) => expected === actual);
}

function main() {
  const source = {
    customers: extract('customers'),
    products: extract('products'),
    orders: extract('orders'),
    items: extract('order_items'),
  };

  const productsById = new Map(source.products.map((p) => [p.ID, p]));
  const target = {
    customers: source.customers.map(cleanCustomer),
    products: source.products.map((p) => ({
      legacyId: p.ID,
      name: p.NAME,
      priceCents: toCents(p.PRICE),
    })),
    orders: buildOrders(source.orders, source.items, productsById),
  };

  if (!verify(source, target)) {
    process.exitCode = 1;
    return;
  }

  // 5. Load: here written to JSON files, ready for mongoimport --jsonArray
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  for (const [collection, docs] of Object.entries(target)) {
    fs.writeFileSync(path.join(OUTPUT_DIR, `${collection}.json`), `${JSON.stringify(docs, null, 2)}\n`);
  }
  console.log(`Documents written to ${path.relative(process.cwd(), OUTPUT_DIR)}/`);
}

main();
