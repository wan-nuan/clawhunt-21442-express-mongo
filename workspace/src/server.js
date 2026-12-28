'use strict';
const { MongoClient } = require('mongodb');
const { createApp } = require('./app');

async function main() {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/shop';
  const port = Number(process.env.PORT || 3000);
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db();
  await db.collection('orders').createIndex({ createdAt: 1, _id: 1 });
  const app = createApp(db);
  app.listen(port, () => console.log(`listening on ${port}`));
}

main().catch((err) => { console.error(err); process.exit(1); });
