# 角色状态效果显示重构

## 审阅发现

- 卡面数量与 NPC 面板条数不一致：`ActorCard.tsx` 统计 `sheet.statusEffects.length`（全部），`NpcActorDetail.tsx` 只画 `participatesInAppearance` 的条目。fixture 里卡尔两条效果，卡面写「2 个状态效果」，面板只剩「石灰粉」；现有测试同时锁住了这两种行为。
- 服务端对旁人仍全量下发 `statusEffects`（含隐藏效果的 `content`、`stats`、`duration`），只在客户端面板过滤；隐藏效果的存在仍会从卡面数量漏出来。与 `docs/information-disclosure.md` 的口径不一致。
- `ViewerEffect` 只有 `participatesInAppearance` 布尔值，没有 `effect.appearance` 文本；面板现在展示的是 `content`（规则/表现文本），不是写进外观的可见描述。
- 完整信息打开后，死亡 NPC 不再显示「没有站起来」；收起态里的「状态」指生死，`ActorBody` 里的「状态」指状态效果，两处同名。
- 状态效果顺序直接读服务端数组顺序；外观公式按 `key` 排序，两边口径不同。
- 过滤、计数、渲染分散在 `ActorCard`、`NpcActorDetail`、`ActorBody` 三处；`Effect` 类型别名也重复声明，适合收口。

## 建议步骤

1. 定口径：NPC 隐藏效果是否下发客户端；卡面数量是「我能看见的条数」还是「全部条数」；外人面板展示 `content` 还是可见外观文本。先改 `docs/information-disclosure.md` 与契约说明，再动代码。
2. 收口过滤与计数：提供一个按观察者取可见效果的单一入口，卡面计数和 NPC 面板列表共用；确保卡面数量与面板条数一致。
3. 决定服务端投影：要么在 `actorSheetOf` 按观察者裁掉不可见效果，要么保留全量并明确记录「信息差只在渲染层」；若保留 `effect.appearance` 供面板显示，同步扩展 `ViewerEffect` 与 `client-view.ts` schema。
4. 抽组件：把状态效果列表与 `effectTime` 从 `ActorBody` 拆成独立组件，清理重复类型；明确显示排序（建议按 `key` 或名字稳定排序）。
5. 处理收起态/完整信息态的一致性：完整信息下保留死亡表达，拆开「生死状态」与「状态效果」的用词。
6. 更新测试：修掉「卡面 2 / 面板 1」的旧断言，补「卡面数量 == 面板条数」及隐藏效果不外露的回归用例；按新口径补 mock fixture 与文档。

## 待确认
