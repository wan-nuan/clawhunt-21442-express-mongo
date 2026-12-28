# B5 缺陷修复题：Express + MongoDB 订单分页与库存扣减竞态

难度：中等。技术栈：Node.js 20+、Express 4、MongoDB 6+（官方 `mongodb` 驱动）。

## 背景

`workspace/` 是一个小型商城订单服务：商品（products）与订单（orders）两个集合，
提供商品 CRUD、下单、订单列表分页。线上反馈两个缺陷：

1. **超卖**：库存只剩 5 件时，并发下单能成功远多于 5 单，库存被扣成负数。
2. **分页丢单**：订单列表翻页时漏掉订单。尤其当多笔订单 `createdAt` 相同
   （批量导入/同一毫秒创建）时，第二页之后整批订单消失。

## 任务

只修改 `workspace/src/app.js`（可新增文件，但不得改变下方接口契约），修复两个缺陷，
并保持原有 CRUD 行为不回归。

### 接口契约（不得改变）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/products` | `{name, stock}` → 201 商品对象 `{id, name, stock}` |
| GET | `/products/:id` | → 200 商品对象；不存在 404 |
| PATCH | `/products/:id` | `{stock}` → 200 更新后商品 |
| DELETE | `/products/:id` | → 204 |
| POST | `/orders` | `{productId, qty}` → 201 订单 `{id, productId, qty, createdAt}`；库存不足 409；`qty` 非正整数 400；商品不存在 404 |
| GET | `/orders?limit=&cursor=` | → `{items: [...], nextCursor: string\|null}`，按 `(createdAt, id)` 升序 |

### 验收要求

1. **并发不超卖**：库存 5、10 个并发 `qty=1` 下单，恰好 5 个成功、5 个 409，
   最终库存为 0，永不为负。任意 `qty` 组合下成功订单总量不得超过初始库存。
2. **分页完整一致**：25 笔 `createdAt` 完全相同的订单，`limit=10` 逐页拉取，
   合并结果恰好 25 笔、无重复、无遗漏、顺序为 `(createdAt, id)` 升序；
   翻页途中插入新订单，已返回的订单不得重复出现。
3. **回归**：商品增删改查、参数校验（400/404/409）行为与修复前一致。
4. 修复必须在 MongoDB 层保证原子性/一致性（多实例部署下同样成立），
   不得仅靠进程内锁、全局串行化或对测试数据的特判。

## 运行

```bash
# 方式一：docker compose 起 MongoDB + 服务
docker compose up --build        # 服务在 http://localhost:3000

# 方式二：本地已有 MongoDB
cd workspace && npm install
MONGODB_URI=mongodb://127.0.0.1:27017/shop npm start
```

## 自测（verifier）

```bash
cd verifier && npm install
npm run verify            # 默认验证 ../workspace（初始版应 FAIL，修复后 PASS）
APP_DIR=../solution npm run verify   # 验证参考解（应全部 PASS）
```

verifier 使用 `mongodb-memory-server` 起独立 MongoDB 实例，不依赖外部服务；
也可用 `MONGODB_URI` 指向真实 MongoDB（此时不启动内存实例）。

## 包结构

- `workspace/` — 初始 workspace（含缺陷，可独立启动、稳定复现）
- `solution/` — 参考解（修复后的 `src/app.js` 与说明）
- `verifier/` — 独立 verifier（功能 + 回归 + 并发 + 分页一致性）
- `SOURCE_AND_AUTHORIZATION.md` — 来源与授权说明
- `docker-compose.yml` — MongoDB + 服务一键启动
