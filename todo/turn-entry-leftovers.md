# 回合入口与落账之后段的遗留

## 半截的回合入口

- `runAgentTurn` / `player*` 糖只到落账为止；词缀、效果结算、外观、死亡宣布在 `game-ops`。误用不会报错，只是静默不跑。
- 要硬约束就改会提示的名字（如 `settlePlayerTurn`）或不再导出；测试 60+ 处直接用，代价不小。现在只在两个文件头写了说明。

## `settleAfterCommit` 的签名

- 6 个位置参数，`trace` 在最后且常传 `undefined`（cleave 用例传了字面量）。出现第三个调用方时改成输入对象 `{ actorId, affixFollowUps }`。

## `passTurn` 没有阶段回调

- `PassTurnOptions` 不含 `onStep`，空回合永远不报 `finalizing`。
- 目前空回合没有作业进度需求；`/turns/pass` 走作业要进度时补。
