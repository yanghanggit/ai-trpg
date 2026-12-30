# 道具组合树：替换 material 的 source

## 设计结论

- 删除 `source: string`（材料源自哪个角色）这套「从谁身上掉落」的写法。
- 道具根部（所有大类共有，不是 `material` 专属）新增组合字段（暂名 `components`）：`list[Item]`，表示这件道具由哪些道具组合而成，没有就不填。
- 数组元素本身也是道具，可继续带自己的组合字段，形成可无限延伸的组合树。
- 组合字段属于道具内容与状态，随道具搬运保留；`key`、身份判定与堆叠规则不变。

## 要做的

- [ ] 定字段名与节点形状（含数量、递归上限、与身份/唯一性校验的关系）。
- [ ] 引擎：`world-definition/types.ts` 与 `item-schema.ts` 移除 `source` 的 material 专用校验，新增道具根部组合字段的递归形状与内容校验。
- [ ] 运行期：`kernel/item-state.ts` 把组合字段放入公共基态并删除 `MaterialState.source`；`persistence/item-values.ts`、`item-state/project.ts` 同步归一化与投影。
- [ ] 持久化：三张道具表去掉 `source` 列、增加组合字段列，重建基线迁移；`restore.ts` 快照形状同步。
- [ ] 掉落：`parseDrops` / `writeDropBagItems` / `corpse-settle.ts` 不再传入或写入死者名；按确认结果决定掉落材料是否携带组合字段。
- [ ] 文本投影：删除 `itemSourceNote` 的「源自 X」；按确认结果实现组合字段的展示（或不展示）。
- [ ] 测试：更新 `drop.test.ts`、`world-definition.test.ts`、`snapshot-restore.test.ts`、`game-plan.test.ts`、`item-identity.test.ts` 等对 `source` 与材料来源的断言，补组合树的校验与搬运保留用例。
- [ ] 文档：更新 `docs/items.md`（材料与掉落、字段归属），按需更新 `docs/terminology.md`、`docs/README.md` 索引；跑 `check-docs.mjs` 与 `check-terms.mjs`。
- [ ] 验证：`tsc --noEmit`、`biome check`、相关单测与 `pnpm lint:md`。

## 待确认

1. 字段名：`components`、`composition`、`parts` 还是其它？
2. 数组元素是完整 `Item`（带 `key` / `name` / `look` / `description` / `kind` / `count` / `components` 甚至 `stats` / `affixes`），还是单独的精简「组成项」形状？组合树要不要设最大深度/节点数上限？
3. 数量怎么表达：元素自身的 `count`，还是每个元素重复出现，或 `{ item, count }`？
4. 没有组合时写空数组还是省略字段？库中归一为 `[]` 还是 `NULL`？
5. 运行时掉落是否仍只产出空组合的材料，不允许掉落推理填写组合？还是允许它写「这具尸体留下的材料由什么组成」？
6. 文本投影要不要展示组合关系（例如「由 A、B 组成」或树形缩进），还是只保留结构化字段、不在清单与观察里渲染？
7. 同 `key` 合并进已有堆叠行时，已有行与闯入行的组合字段如何处理：保留已有行、要求一致，还是合并？
8. 组合节点是否参与世界道具的 `key` / 名字唯一性、身份表和文本泄漏检查？旧 `source` 不参与泄漏检查，新字段是否沿用？
