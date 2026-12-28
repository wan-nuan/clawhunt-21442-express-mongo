'use strict';
const express = require('express');
const { ObjectId } = require('mongodb');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function productView(doc) {
  return { id: doc._id.toString(), name: doc.name, stock: doc.stock };
}
function orderView(doc) {
  return {
    id: doc._id.toString(),
    productId: doc.productId.toString(),
    qty: doc.qty,
    createdAt: doc.createdAt.toISOString(),
  };
}
function parseId(raw) {
  return ObjectId.isValid(raw) ? new ObjectId(raw) : null;
}

function createApp(db) {
  const products = db.collection('products');
  const orders = db.collection('orders');
  const app = express();
  app.use(express.json());

  app.post('/products', async (req, res, next) => {
    try {
      const { name, stock } = req.body || {};
      if (typeof name !== 'string' || !name || !Number.isInteger(stock) || stock < 0) {
        return res.status(400).json({ error: 'name and non-negative integer stock required' });
      }
      const doc = { name, stock };
      const { insertedId } = await products.insertOne(doc);
      res.status(201).json(productView({ _id: insertedId, ...doc }));
    } catch (e) { next(e); }
  });

  app.get('/products/:id', async (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const doc = id && await products.findOne({ _id: id });
      if (!doc) return res.status(404).json({ error: 'product not found' });
      res.json(productView(doc));
    } catch (e) { next(e); }
  });

  app.patch('/products/:id', async (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const { stock } = req.body || {};
      if (!Number.isInteger(stock) || stock < 0) {
        return res.status(400).json({ error: 'non-negative integer stock required' });
      }
      const doc = id && await products.findOneAndUpdate(
        { _id: id }, { $set: { stock } }, { returnDocument: 'after' });
      if (!doc) return res.status(404).json({ error: 'product not found' });
      res.json(productView(doc));
    } catch (e) { next(e); }
  });

  app.delete('/products/:id', async (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const { deletedCount } = id
        ? await products.deleteOne({ _id: id }) : { deletedCount: 0 };
      if (!deletedCount) return res.status(404).json({ error: 'product not found' });
      res.status(204).end();
    } catch (e) { next(e); }
  });

  app.post('/orders', async (req, res, next) => {
    try {
      const { productId, qty } = req.body || {};
      if (!Number.isInteger(qty) || qty <= 0) {
        return res.status(400).json({ error: 'qty must be a positive integer' });
      }
      const pid = parseId(productId);
      const product = pid && await products.findOne({ _id: pid });
      if (!product) return res.status(404).json({ error: 'product not found' });
      if (product.stock < qty) {
        return res.status(409).json({ error: 'insufficient stock' });
      }
      // Simulated downstream work (pricing / risk check) between check and deduct.
      await sleep(50);
      await products.updateOne({ _id: pid }, { $inc: { stock: -qty } });
      const doc = { productId: pid, qty, createdAt: new Date() };
      const { insertedId } = await orders.insertOne(doc);
      res.status(201).json(orderView({ _id: insertedId, ...doc }));
    } catch (e) { next(e); }
  });

  app.get('/orders', async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
      const filter = {};
      if (req.query.cursor) {
        const cursor = JSON.parse(Buffer.from(req.query.cursor, 'base64url').toString());
        filter.createdAt = { $gt: new Date(cursor.createdAt) };
      }
      const docs = await orders.find(filter)
        .sort({ createdAt: 1 }).limit(limit + 1).toArray();
      const page = docs.slice(0, limit);
      let nextCursor = null;
      if (docs.length > limit) {
        const last = page[page.length - 1];
        nextCursor = Buffer.from(JSON.stringify({
          createdAt: last.createdAt.toISOString(),
        })).toString('base64url');
      }
      res.json({ items: page.map(orderView), nextCursor });
    } catch (e) { next(e); }
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => res.status(500).json({ error: 'internal error' }));
  return app;
}

module.exports = { createApp };
