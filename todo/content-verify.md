# 内容与验收

## 1. 收尾路径

断桥客栈的舞台只声明 `submit_environment`（炉厅另有 `notify_world` 与 `apply_status_effect`，后院另有 `apply_status_effect`），结局由 world 裁决。所以完整走查必须真的推到 world，否则永远收不了尾。

- 验收：推完一条顺位的全部槽位 → world 收尾落账 → 局的状态从 `active` 变掉（或 world 明确判「还没到时候」）。
- 相关：`docs/stage.md`、`docs/action-order.md`。
