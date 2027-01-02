# 称呼注释（recognize_identity 的 note）

给「观察者 → 签名」的称呼补一个注释：agent 调 `recognize_identity` 时可按需写，player 手动提交时为空串。注释只属于观察者自己的认知，不参与寻址、不产生公共事件。

## 待定（动手前先定）

1. 参数名：`note`（工具描述写「注释」）／ `remark` ／ `comment`。
2. 覆盖语义：同一目标序号重新记录时，省略 `note` 是**清空旧注释**（倾向，行 = 当前状态）还是**保留旧注释**。
3. 长度上限：`parseSignatureName` 现无长度限制；`note` 建议允许空串、trim、禁控制字符，再加一个上限（如 200 字符，放 `TURN_LIMITS` 或就近常量）。
4. 读回位置：默认只做「玩家 UI 的称呼面板 + 落账记忆句子」；要不要进每回合提示词的名单（`describeActorRosterIndex`），会加 token 并可能让模型把注释当事实复述。

## 改动清单

| 层 | 文件 | 做什么 |
| --- | --- | --- |
| 存储 | `apps/server/src/db/schema.ts` | `actor_signature_names` 加 `note` 列（`notNull().default("")`） |
| 迁移 | `apps/server/drizzle/0001_*.sql` | `pnpm --filter @ai-trpg/server db:generate` |
| 状态 | `kernel/signature-name.ts`、`game-state.ts`、`persistence/signature-names.ts` | 类型加 `note`；读列；`SignatureNameWrite` 加 `note`；`signatureNamesFor` 若名单要读则改带 note 的结构 |
| 播种 | `create-game/actors.ts` | 世界定义 `signatureNames` 播种时 `note: ""`（世界定义 schema 不加字段） |
| agent | `actor-turn/tools.ts`（`buildRecognizeIdentityTool`、`parseRecognizeIdentity`）、`kernel/plan/actor.ts`（`IdentityBinding`）、`actor-turn/plan-session.ts` | 工具加可选 `note`；解析：trim、禁控制字符、长度上限、缺省 `""` |
| 落账 | `actor-plan/resolve.ts`、`actor-plan/apply.ts` | 透传 `note`；写库；记忆句子 `# 认知\n你把目标序号 N 记作「X」` 是否拼注释（见风险） |
| player | `player/request.ts`（`playerIdentityCognitionSchema`）、`game-ops/cognition.ts`（`submitIdentityCognition`） | 请求体加可选 `note`，缺省 `""`；写库与记忆同 agent 路径 |
| 恢复 | `game-ops/restore.ts` | snapshot schema 加 `note`（`.default("")` 或 optional 以兼容旧快照）；回灌 |
| 读回 | `client-view/actor.ts`、`client-view/types.ts`、`routes/schemas/client-view.ts`、`apps/web/src/pages/game/panels/NamesPanel.tsx` | `ViewerName` 加 `note`；面板在「名字#序号」行内展示注释 |
| 前端夹具 | `apps/web/src/mock/pages/mockGame.ts`、`mock/fixtures/brokenBridgeInn.ts`、`test/gameViews.ts` | `ViewerName` 形状补 `note: ""` |
| 文档 | `docs/` 里称呼／认知相关页（先看 `docs/README.md`） | 说明注释的语义：自己写、不参与寻址、可读回 |

## 注意

- 注释**不参与** `refOf` / `unnamedOrAmbiguous` / 目标解析，也不进公共事件流。
- 注释若拼进 actor 记忆文本，`name-audit` 会扫到其中的真名（「他真名是 X」会被判泄漏）；若不希望被扫，注释只进 UI 与存储、不进记忆文本。
- 玩家 UI 的 `view` 是角色认知视角，展示注释不会多给信息；调试真名开关（`trueNameOf`）不变。
- 迁移会让所有旧行拿到 `""`，无需数据回填。

## 验收

- agent 调 `recognize_identity` 带 `note`，完成并应用计划后 `actor_signature_names` 该行有 note，`GET .../view` 的 `names[]` 带 note，称呼面板显示。
- player 走 `/identities` 提交，note 落空串（或保留其传入值）。
- 只改名不传 note：按第 2 条约定之一表现，并有测试。
- 旧快照恢复（无 note 字段）不炸。
- `test/recognition.test.ts`、`name-audit`、client-view 相关测试与 typecheck 全绿。
