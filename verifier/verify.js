'use strict';
/*
 * Independent verifier for the Express + MongoDB defect-fix task.
 * Usage:  npm run verify                 (verifies ../workspace)
 *         APP_DIR=../solution npm run verify
 *         MONGODB_URI=mongodb://... npm run verify   (use a real MongoDB)
 * Exit code 0 = all checks pass, 1 = at least one failure.
 */
const fs = require('fs');
const path = require('path');
// Let the app under test resolve express/mongodb from the verifier's
// node_modules, so `cd verifier && npm install` is the only setup step.
process.env.NODE_PATH = [path.join(__dirname, 'node_modules'), process.env.NODE_PATH]
  .filter(Boolean).join(path.delimiter);
require('module').Module._initPaths();
const { MongoClient, ObjectId } = require('mongodb');

const APP_DIR = path.resolve(__dirname, process.env.APP_DIR || '../workspace');

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed += 1; console.log(`PASS ${name}`); }
  else { failed += 1; console.log(`FAIL ${name}${detail ? ` :: ${detail}` : ''}`); }
}

async function main() {
  let mongod = null;
  let dbPath = null;
  let uri = process.env.MONGODB_URI;
  if (!uri) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    // Keep the data dir next to the verifier: some environments mount a
    // very small tmpfs on /tmp, which MongoDB would fill immediately.
    dbPath = fs.mkdtempSync(path.join(__dirname, '.mongo-data-'));
    mongod = await MongoMemoryServer.create({ instance: { dbPath } });
    uri = mongod.getUri();
  }
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(`verify_${Date.now()}`);
  await db.collection('orders').createIndex({ createdAt: 1, _id: 1 });

  const { createApp } = require(path.join(APP_DIR, 'src', 'app.js'));
  const server = createApp(db).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* keep null */ }
    return { status: res.status, json };
  };

  try {
    // ---------- CRUD regression ----------
    const created = await call('POST', '/products', { name: 'widget', stock: 5 });
    check('crud.create-product', created.status === 201 && created.json.stock === 5,
      `status=${created.status}`);
    const pid = created.json.id;
    const got = await call('GET', `/products/${pid}`);
    check('crud.get-product', got.status === 200 && got.json.name === 'widget');
    const patched = await call('PATCH', `/products/${pid}`, { stock: 5 });
    check('crud.patch-product', patched.status === 200 && patched.json.stock === 5);
    const missing = await call('GET', `/products/${new ObjectId().toString()}`);
    check('crud.get-missing-404', missing.status === 404, `status=${missing.status}`);
    const badQty = await call('POST', '/orders', { productId: pid, qty: 0 });
    check('crud.bad-qty-400', badQty.status === 400, `status=${badQty.status}`);
    const badProduct = await call('POST', '/orders',
      { productId: new ObjectId().toString(), qty: 1 });
    check('crud.order-missing-product-404', badProduct.status === 404,
      `status=${badProduct.status}`);

    // ---------- Concurrency: no oversell ----------
    const attempts = await Promise.all(
      Array.from({ length: 10 }, () => call('POST', '/orders', { productId: pid, qty: 1 })));
    const ok = attempts.filter((r) => r.status === 201).length;
    const conflict = attempts.filter((r) => r.status === 409).length;
    check('concurrency.exactly-stock-succeeds', ok === 5 && conflict === 5,
      `201=${ok} 409=${conflict}`);
    const after = await call('GET', `/products/${pid}`);
    check('concurrency.stock-never-negative', after.json.stock === 0,
      `stock=${after.json.stock}`);
    const soldOut = await call('POST', '/orders', { productId: pid, qty: 1 });
    check('concurrency.sold-out-409', soldOut.status === 409, `status=${soldOut.status}`);

    // Mixed quantities: total sold must not exceed stock.
    const p2 = (await call('POST', '/products', { name: 'gadget', stock: 10 })).json;
    const mixed = await Promise.all([6, 6, 4, 4].map(
      (qty) => call('POST', '/orders', { productId: p2.id, qty })));
    const soldQty = mixed.reduce(
      (sum, r, i) => sum + (r.status === 201 ? [6, 6, 4, 4][i] : 0), 0);
    const p2After = await call('GET', `/products/${p2.id}`);
    check('concurrency.mixed-qty-within-stock',
      soldQty <= 10 && p2After.json.stock === 10 - soldQty && p2After.json.stock >= 0,
      `sold=${soldQty} stock=${p2After.json.stock}`);

    // ---------- Pagination: same-timestamp orders, no dup / no loss ----------
    await db.collection('orders').deleteMany({});
    const sameTs = new Date('2026-01-01T00:00:00.000Z');
    const seedIds = [];
    for (let i = 0; i < 25; i += 1) {
      const doc = { productId: new ObjectId(pid), qty: 1, createdAt: sameTs };
      const { insertedId } = await db.collection('orders').insertOne(doc);
      seedIds.push(insertedId.toString());
    }
    const collected = [];
    let cursor = null;
    let pages = 0;
    do {
      const q = `/orders?limit=10${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const page = await call('GET', q);
      if (page.status !== 200) { check('pagination.page-200', false, `status=${page.status}`); break; }
      collected.push(...page.json.items.map((o) => o.id));
      cursor = page.json.nextCursor;
      pages += 1;
      if (pages === 1) {
        // Insert during pagination: must not cause duplicates of returned rows.
        await db.collection('orders').insertOne(
          { productId: new ObjectId(pid), qty: 1, createdAt: new Date('2026-01-02T00:00:00.000Z') });
      }
    } while (cursor && pages < 10);
    const unique = new Set(collected);
    check('pagination.no-duplicates', unique.size === collected.length,
      `collected=${collected.length} unique=${unique.size}`);
    check('pagination.no-loss-same-timestamp',
      seedIds.every((id) => unique.has(id)),
      `seeded=25 collected=${collected.length}`);
    const expectedOrder = [...seedIds].sort();
    const first25 = collected.filter((id) => seedIds.includes(id));
    check('pagination.stable-order', JSON.stringify(first25) === JSON.stringify(expectedOrder));

    // ---------- Delete regression ----------
    const del = await call('DELETE', `/products/${p2.id}`);
    check('crud.delete-product', del.status === 204, `status=${del.status}`);
    const gone = await call('GET', `/products/${p2.id}`);
    check('crud.deleted-404', gone.status === 404, `status=${gone.status}`);
  } finally {
    server.close();
    await client.close();
    if (mongod) await mongod.stop();
    if (dbPath) fs.rmSync(dbPath, { recursive: true, force: true });
  }

  console.log(`\n${passed} passed, ${failed} failed (APP_DIR=${APP_DIR})`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
