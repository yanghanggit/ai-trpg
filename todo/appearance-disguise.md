# 伪装与变身

- 开新签名：切换事务内一并写它的当前外观行，先有行再切成当前。
- 切回旧签名后重推一次外观（`updateAppearance` 按 key 幂等，没漂移就不花调用）。
- 给身份变化登记一种公共事件 `kind`（`MessagePayloadByKind`）。
- 切签名时清 `appearance_stale`：这个标记是 actor 级，只在「一局一张脸」时成立。
- 内容侧（面具、法术、诅咒）写成道具与设定，引擎不加「本相 / 变体」语义。

入口写完后补一条 `expectSignatureInvariants` 断言（`apps/server/test/signature-invariants.ts`）。
