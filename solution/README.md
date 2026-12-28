# 参考解说明

只改 `src/app.js` 两处，其余接口与行为不变：

1. **库存扣减改为原子操作**：原实现先 `findOne` 读库存、校验、再 `$inc` 扣减，
   校验与扣减之间存在竞态窗口，并发请求读到同一库存全部通过校验导致超卖。
   参考解用单次 `findOneAndUpdate({ _id, stock: { $gte: qty } }, { $inc: { stock: -qty } })`
   把「库存足够」放进更新过滤条件，由 MongoDB 单文档原子性保证不超卖，
   多实例部署同样成立。更新未命中时再查一次区分 404（商品不存在）与 409（库存不足）。
   （若还需订单插入与扣库存严格同事务，可在副本集上用 session 事务包裹两步；
   本题验收只要求不超卖，原子扣减已满足。）

2. **分页游标改为复合键**：原实现游标只含 `createdAt`，过滤 `createdAt > cursor`，
   与游标同毫秒的订单整批被跳过；且排序键不唯一，顺序不稳定。
   参考解按 `(createdAt, _id)` 复合排序，游标同时携带两者，
   过滤条件为 `createdAt > c OR (createdAt = c AND _id > i)`，
   翻页不重不漏，途中插入也不影响已返回部分。

验证：`cd ../verifier && npm install && APP_DIR=../solution npm run verify`（应全部 PASS）；
对初始 workspace 运行同一 verifier 应在并发与分页两项 FAIL，证明缺陷可稳定复现。
