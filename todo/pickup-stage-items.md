# pickup 面向整个舞台取物

`pickup` 从「按区域 key 拾取」改成「按当前舞台的道具序号拾取非 `scenery` 道具」；通路与区域同为舞台容器。待确认后再动代码。

## 待确认

- 是否同时放开通路存放非 `scenery` 道具（`GATE_ITEM_KINDS`，内容校验与运行时读模型各一处）？不放开则通路仍无物可拾，泛化只是空转。
- `pickup` 文案是否统一标出容器类型（「从区域 X / 从通路 X 上拾取」）？区域与通路名字各自唯一、彼此可重名，不标则可能歧义。
- 是否直接移除玩家接口与 CLI 的 `zone` / `--zone` 参数（破坏性），还是短期保留做一致性校验？推荐移除。
- web 端通路卡（`GateCard`）是否本轮一起补道具抽屉与拾取落点？不补则服务端通了 UI 仍不可达。

## 动作与寻址

- `PickupAction` 去掉 `targetZoneKey`，只留 `itemSeq`；`ResolvedPickup` 的 `zoneName` 换成容器名字 + 区域/通路类型。
- `resolvePickup` 改为舞台级解析：按 `(stageId, seq)` 查（`persistence/items.ts` 补不带 `zoneKey` 的查询），仍拒绝 `scenery`；缺失报错改成舞台级。
- `stageItemChoices` / `stageItemNames` 展开 `zones` + `gates` 的非布景道具；`buildPickupTool` 只枚举 `itemSeq`；`client-view/actions.ts` 去掉 `pickup` 的 `zones` 候选。

## 入口与展示

- 玩家请求 `playerActionSchema`、`player/turn.ts` 的 `pickup` 分支去掉 `zone`；`agent-game` / `agent-api` 的 `pickupInput` 去掉 `--zone`。
- 观察与事件文案（`observation-text/items.ts` 的 `event: "pickup"` 与 metadata）跟容器文案统一。
- web：`DraftPickup`、`turnWords`、`turnPlan`、`planPickup` 去掉 `zone`；`ZoneCard` 的拾取落点同步；`GateCard` 补道具展示与落点。

## 内容与文档

- 放开通路 `items`：`kernel/stage-gate.ts` 的 `GATE_ITEM_KINDS` 及 `world-definition/invariants.ts`、`game-state.ts` 两处校验。
- 更新 `docs/items.md`、`docs/stage.md`、`docs/terminology.md`、`docs/seed-authoring.md` 里「通路只允许 scenery」与「pickup 只从区域取」的措辞。

## 测试

- `pickup-zone.test.ts` 反过来验同一舞台区域与通路的道具都按序号可取、跨舞台或布景仍拒。
- `game-plan.test.ts`（`buildPickupTool` / `parsePickup`）、`StagePage.pickup.test.tsx`、`available-actions`、观察文本与 fixtures 同步。
