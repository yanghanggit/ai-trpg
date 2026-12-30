# 行动轮时刻（roundClock）与回合时刻（turnClock）

给局加一个按**行动轮**递增的粗粒度时间 `roundClock`，并把现有按**回合**递增的细粒度时钟正名为 `turnClock`。二者并存并都归局所有：

- `turnClock`：每落账一个回合 +1（原 `games.clock` / 读模型 `gameClock`；细粒度逻辑时间）
- `roundClock`：每收一个行动轮 +1（新增；粗粒度时间）

用途：供之后「1 天 = 24 行动轮」这类日程/昼夜规则使用；引擎只提供计数，不内置 24 小时、时段或昼夜规则。命名口径是**按计数单位**而不是按归属，避免出现 `game > round` 却 `gameClock` 更细的误读；两者都存于 `games` 行，「时刻归局」不体现在字段名前缀里。

## 口径

- 库列：`games.turn_clock`（原 `games.clock`）、`games.round_clock`（新）；`game_messages.turn_clock`、`round_turns.turn_clock` 同批改名。开局均为 0。
- `roundClock` 只在行动轮真正**收轮**（`active` → `completed`）时 +1，且与收轮标记在同一次条件更新、同一个事务里。手动 `round-complete` 与 world 回合落账共用这一收轮入口。
- 开轮不涨；未收轮就删、提前删、被拒的 world 回合不涨；对已完成轮的收轮重放幂等，不重复涨。
- world 占位回合与真实 world 回合都走同一收轮入口，各 +1 一次。
- `turnClock` 继续每落账一个回合 +1（含 actor / empty / stage / world 回合），规则不变；`roundClock` 与 `turnClock` 独立。
- 快照恢复原样保留两个时钟；落点 `at` 仍表示写下时的 `turnClock` 值。

## 要做

- 定名落文档：`docs/terminology.md` 写清「回合时刻 `turnClock`」与「行动轮时刻 `roundClock`」，同步 `docs/round.md` 的时间口径。
- 表结构：`games` 的 `clock` → `turn_clock`、加 `round_clock`；`game_messages.clock`、`round_turns.clock` → `turn_clock`；更新 baseline/迁移，重建开发库与种子。
- 落账：收轮事务里推进 `round_clock`，读回的 `RoundState` 带 `roundClock` 与 `turnClock`；确保重放不重复。
- 全链路正名：`gameClock` → `turnClock`，覆盖 kernel/read、方案 schema、CLI、web/admin mock 与 fixture、测试；`clock` 字段在 API/读模型统一为 `turnClock`（`/state`、games、graph、messages、round 读数）。
- 读模型与投影：`/state` 与 graph 的 game 带 `turnClock` 与 `roundClock`；round 读数带两者；snapshot/restore 的 `game.json` 与 rounds 快照校验/恢复两个字段；`pnpm gen:api` 更新契约。
- 客户端/管理端：把 `turnClock`（刻）与 `roundClock`（行动轮）分开显示，顺带修掉把旧 `clock` 写成「回合」的旧文案。
- 测试：开局两个时钟都为 0；开轮/删轮/未收轮不涨；收轮 `roundClock` +1；手动收轮与 world 占位都只 +1；重复收轮/重复 world 占位不涨；被拒 world 不涨；快照恢复保留；`turnClock` 仍按回合涨。
- 文档：同步 `docs/round.md`、`docs/turn-flow.md`、`docs/game-jobs.md`、`docs/database.md`；`24 行动轮 = 1 天` 只作规则示例，不写死进引擎。

## 待定

- 收轮推进 `roundClock` 时是否顺带 bump `games.version` 推给客户端（当前 world 占位不 bump version）。
