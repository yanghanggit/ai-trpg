# Key 与 name 的全局身份统一

## 已定原则

- `key` 是机器名（代码变量名、小写 slug），`name` 是展示字面值；同一份定义的两者一一对应。
- `key` 与 `name` 在同一作用域内都要求唯一；同一份定义的多个实例共用二者，运行时实例靠 `seq` 区分。
- 世界内容级定义（世界、舞台、角色、道具、状态效果、词缀）共用一个定义空间；锚点在舞台内唯一，技艺在角色内唯一。
- 签名称呼是观察者相对的认知，不是定义名，不参与这套唯一性。

## 待办

1. **世界内容级共用定义空间**：世界、舞台、角色、道具、状态效果、词缀的 `key` 之间唯一，`name` 之间也唯一；同一份定义跨实例共享二者。
2. **局部定义成对唯一**：锚点在舞台内 `key`/`name` 都唯一；技艺在角色内 `key`/`name` 都唯一。
3. **统一 key 形状**：所有定义 `key` 都走小写 slug 规则，不再只有锚点校验。
4. **状态效果全局 key 判重**：让 `key` 和 `name` 一样按定义标识。
5. **技艺 name 判重**：角色内按归一化名字判重。
6. **词缀补显式 key**：schema、类型、种子、夹具一起补；`affixDefinitionKey` 改为直接用 `affix.key`，并让词缀 key/name 进入全局定义空间。
7. **待定决策**：
   - 世界字段 `contentKey` / `worldName` 是否改名为 `key` / `name`（影响面大）。
   - 开场简报 `label` 是否要求唯一（影响面大）。

入口：`apps/server/src/game/world-definition/`、`apps/server/src/game/name-integrity/`、`apps/server/src/game/kernel/types.ts`、`apps/server/src/game/kernel/affixes.ts`、`apps/server/seeds/`、`apps/server/test/`、`docs/naming.md`。
