# 动作即能力边界：drop

口径：`drop` 是声明在角色 `actions` 里的事件动作，不是回合动作；掉落仍走现有 `agents/drop` 旁路，不改世界职能；没有 `drop` 只是跳过材料推理，不算失败。

- `actions` 增事件动作 `drop`：可写进角色 `actions`，不进 `ACTOR_ACTIONS`、工具表、行动额度与客户端动作清单。
- 尸体收尾在材料掉落前检查死者 `actions` 含 `drop`，不含就不调 drop agent。
- seeds 只给非人角色（小狗“煤渣”、小鼠“坏运气”、鼠王）加 `drop`，其余角色不加。
- 测试世界的死者补 `drop`（或换非人目标），并补一条「无 `drop` 不调 drop agent」用例。
- 同步文档：`items` / `seed-authoring` / `actor-actions-memory` 与两个 seed 的验收表。
