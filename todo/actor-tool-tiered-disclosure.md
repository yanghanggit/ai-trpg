# actor 工具分层披露（观察第三层）

- 观察演示与线上的实际输出长度（`look_stage` 单次输出、自身道具索引行数），判断是否触发第三层披露。
- 触发后按此顺序补工具：`look_self_item(itemSeq)`（enum 取自自己道具，展开单件完整行含 `look`）→ 舞台定点展开（单轴单参数 `zoneKey` / `gateKey` / `itemSeq`，需要时拆小工具）→ `look_actor(targetSignatureSeq)`（在场者可见细节，不暴露原背包）。
- 第三层工具一律：单轴参数、enum 取自本回合可见范围、返回上级索引未给的字段；builder 名符合 `test/tool-naming.test.ts`，不与动作工具 `inspect` 重名。
