# 通道独立为锚点的同级概念

目标：把通道（passage）从锚点上切开，成为与锚点平级的数据结构；锚点不再承载通行语义，通道口也不再借锚点的身份与文本。重构后现有能力不减。

## 现状评估

- `stage_passages` 已经是独立表，但只存联系，不存实体：只有 `id`，没有 `key` / `seq` / `name` / `look` / `situation`；两端用 `fromAnchorKey` / `toAnchorKey` 指回舞台 `anchors`。
- 通道口的名字、外观与现状全部借自锚点；「通道口锚点」是锚点的隐含角色：内容校验禁止它挂道具，运行时 `remove_anchor` 拒绝删除它，舞台提示词按 `anchor.key` 给它加通道注释。
- 一个锚点可邻接多条通道（同一门面），例如 `bell-monastery` 铁闸门的 `lock` 同时是 `graveyard ↔ gate` 与 `gate ↔ mountain-path` 的通道口；`crow-grave` 的 `lock-stone` 既是通道口又是 `fit` 的目标。
- 角色侧同样按锚点走：`move` 的 `fromAnchorKey`、`use` / `fit` 的 `targetAnchorKey`、`client-view` 的 `ViewerAnchor.passages`、网页舞台的「有 passages 的锚点就是门」、地图与移动事件里的 `fromAnchorKey` / `toAnchorKey`。
- 因此「锚点」现在同时承担三种语义：可放道具的交互点、通道口的门面、可被 `use` / `fit` 指认的作用对象。拆分点主要在身份与文本、寻址方式、投影形状与 UI 分组，而不是底层连接表是否存在。

## 影响面

- 内容定义与校验：`world-definition/types.ts`、`schema.ts`、`invariants.ts`；舞台锚点的 key/name 唯一性、文本泄漏守卫、`MAX_STAGE_ANCHORS`，以及通道两端存在性、方向、成对唯一、封闭方向需 `open_passage`。
- 持久化与状态：`db/schema.ts`、建局物化、`game-state.ts` 水合、`kernel/world-state.ts`、`kernel/stage-anchor.ts`、`stage-state/`、`persistence/edges.ts`、`entity-seq`、快照恢复与 `game-ops/graph.ts`。
- 舞台回合：`agents/stage-turn/` 的锚点工具与上限、`update_anchor`、`open_passage`、提示词中的通道注释、落账事件与文本守卫。
- 角色动作与入口：`actions/move.ts`、`use.ts`、`fit.ts`、`registry.ts`、`player/request.ts`、`player/turn.ts`、`kernel/actor-action.ts`、移动事件 `message-payload.ts` / `observation-text` 与 CLI 命令。
- 客户端投影与契约：`client-view/types.ts`、`project.ts`、`passages.ts`、`actor.ts`、`stage.ts`、`routes/schemas/`、生成的 `api-client`。
- 网页：`pages/game/stage/`（画布排布、门卡槽、拖动落点、锚点卡）、`AnchorPanel`、`passageWords`、`dropIntent`、`turnDraft` / `turnPlan`、地图与 known-world。
- 测试与内容：`test-world.ts`、`stage-passage`、`stage-anchor-tools`、`directed-passages`、`world-definition`、`move-memory`、`snapshot-restore`、`game-plan` 等；三套 `dark-fantasy` seeds 与其随附 md。

## 推荐方案

- 新增舞台级「通道口」（暂记 passage face，最终中文名见待确认问题）实体，与 `anchor` 同级：内容给出 `key` / `name` / `look` / 可选 `situation`，建局分配 `id` / `seq`，运行时只有 `name` 与 `situation` 可改，`look` 冻结。
- 通道口固定由内容声明，运行时不能新增或移除；它没有 `items`，道具仍然只能挂在锚点上。通道口是否计入锚点容量单独定。
- 舞台上拆成两份列表：`anchors` 与通道口；世界级 `passages` 改为连接两端通道口（保留两端舞台 + 两个方向 `open` / `sealed` / `none`）。同一通道口仍可被多条通道引用，保住「同一门面」。
- 舞台提示词分开展示锚点与通道口；通道的开合仍由 `open_passage` 按目标舞台序号完成，结果只改本侧方向、只写本舞台事件。
- 角色移动按通道口寻址；`use` / `fit` 是否可指向通道口是待确认问题，若保持现有剧本用法则需要目标引用支持通道口，或内容把机关锚点与门面拆成两处。
- 备选：每条通道自己带两端描述，不设独立通道口实体。结构更少一层，但同一门面被多条通道共用时要靠重复文本或额外 `faceKey` 分组，等于把独立实体补回来。

## 能力保持清单

- 门面有 `name` / `look` / `situation`；舞台可改名、改现状，`look` 冻结；文本写入继续拒绝角色名与尚未打通的舞台名。
- 通道口不能移除、不能新增、不能挂道具；`pickup` 只认锚点。
- 一个门面可邻接多条通道。
- 两个方向独立；运行时只能把本侧已有 `sealed` 打开，不能新建、反向、改对面；开通道不通知 world。
- 角色看到的出口按到访遮蔽对面舞台名；舞台能看到全部通道、未开启方向与对面舞台序号；`open_passage` 工具候选只列本舞台未开启方向。
- 网页舞台仍是上方一排门卡槽、左侧交互点列；可拖角色到通着的门攒移动计划；锚点浮窗与地图展示门面文本与连通状态。
- 移动事件与舞台记忆仍记两端门面的 key / 名字，起点只记本端出口、终点只记本端入口；快照恢复与图谱仍带通道与方向。
- 未探明舞台、封闭门只有去过才显示等既有披露规则不变。

## 步骤

1. 先定待确认问题，尤其是 `use` / `fit` 目标、通道口归属与共享门面、对外字段是否改名。
2. 内容层：定义通道口类型与 schema；改 `passages` 端点引用；迁移三套 seeds（把门面从 `anchors` 挪到通道口，保留机关锚点或用新目标能力）；补不变量与文本守卫。
3. 存储与读模型：改 `stage_passages` 与舞台行形状，重建基线迁移；建局物化、序号分配、水合、快照恢复、图谱同步改。
4. 图与移动：边解析、`stage-state` 邻接、`actions/move.ts`、玩家请求与 CLI 改用通道口寻址；更新移动事件与观察 metadata。
5. 舞台回合：锚点工具不再负责通道口；补通道口改名/现状更新动作与能力声明；`open_passage` 与提示词改用新实体；移除「通道口锚点不能删」的特殊判断。
6. 角色侧：`use` / `fit` / `pickup` 的候选与解析按最终目标方案调整；提示词与工具描述分开列锚点与通道口。
7. 投影与 API：拆 `ViewerAnchor.passages` 为舞台通道口/出口投影；改图谱契约并重生成 `api-client`；同步 `routes/schemas`。
8. 网页：舞台排布与门卡、锚点浮窗、拖动落点与计划、地图、known-world 与测试夹具改用新字段。
9. 文档与术语：更新 `docs/stage.md`、`terminology.md`、`naming.md`、`state-model.md`、`items.md`、`information-disclosure.md`、`seed-authoring.md` 与随附内容 md。
10. 验证：按能力清单补回归测试；跑 `pnpm typecheck`、`pnpm lint`、`pnpm gen:api`、服务端完整测试（含 DB）与 web 测试；开发库按仓库约定重建基线并重置重灌。

## 待确认问题

- `use` / `fit` 是否保持能指向门面（现有 `lock`、`lock-stone` 既是门又是机关作用对象）：把目标引用扩成锚点或通道口、允许通道口声明可作用，还是把机关拆成单独锚点？这决定 `fit` 词缀、观察模板引用与术语。
- 通道口是舞台级实体（推荐），还是通道自带两端文本？若要保留「一个门面服务多条通道」，两种方案各自怎么表达？
- 通道口的中文正名与字段名：继续用「通道口」，还是「门」/「出口」？引擎与文档中的 `passage` 是否只指世界级连接？
- 名字与 key 的作用域：通道口与锚点共用舞台内命名空间，还是各自判重？`MAX_STAGE_ANCHORS` 是否包含通道口（现状包含）？
- 舞台改写通道口用什么动作：新增 `update_passage` / `update_exit` 能力与工具，还是让 `update_anchor` 兼顾？对应事件种类是否新增，避免和开通道的 `passage_change` 混淆。
- 运行时是否要给通道口完整身份（`id` / `seq` / `key`），以及快照恢复与实体序号是否登记；现状通道只有 `id`。
- 对外契约是否允许破坏性改名：玩家请求 `fromAnchor`、CLI `--from-anchor`、`ViewerAnchor.passages`、图谱 `fromAnchorKey` / `toAnchorKey` 是否改名，还是保留兼容别名？
- `open_passage` 是否仍只看目标舞台序号；门面共享时事件里记哪一扇门按本端通道口确定，是否需要额外校验触发锚点？
- 旧快照是否需要兼容；按 `database.md` 开发期只保留一份基线，默认不写数据迁移，确认可以随重置重灌。
