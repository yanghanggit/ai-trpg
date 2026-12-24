# 用户 - 玩家 - 角色命名对齐

目标三层：**用户**（账号，`users`）→ **玩家**（与局同生命周期的 `game_players`）→ **角色**（局内运行实体 `actors`）。当前结构已如此，问题在术语、注释、标识符与文案把三者混用。

## 术语契约

- **用户 / 局主**：账号与局的所有者；权限只看 `games.ownerId`。不再用「玩家」指账号。
- **玩家**：`game_players` 一局一条，绑定账号；当前一局只有一名玩家。
- **角色控制绑定**：`actor_controls`，玩家绑定某位 actor 的回合控制权；无绑定即 agent 控制。不叫「玩家绑定」。
- **控制者**：`agent` / `player`；`player` 指玩家实体通过绑定控制该演员。
- **前端视图类**：代码用 `self` / `npc`（未来扩展 `monster` / `boss`），中文展示保留 主角 / NPC；服务器 `agent` 可在前端显示为任何非 `self` 类，前端不以 `player` 命名视图轴。
- **默认可控角色**（描述性说法）：`isDefaultPlayerActor` 只表示建局时默认绑定给玩家端、并作为默认读取目标的 actor；死亡通知按实际 `actor_controls` 绑定判断。
- **席位**：退役；代码与文案中的「席位」改按语义写玩家或角色控制绑定。
- **记忆主体**：memory 的 `ownerType/ownerId`，不再用「owner」泛指。

## 待改

1. `docs/terminology.md`：补「用户 → 玩家 → 角色」层与玩家 / 控制绑定定义；改掉 actor 行「玩家不是实体」与席位行。
2. 文档与注释：`actor-actions-memory.md` 的「玩家不是实体」；`database.md` 的「玩家绑定」；`debug-workflow.md` 的 owner 歧义；各处把账号 / 局主误写成玩家的表述。
3. 术语收口：`docs/action-order.md`、`turn-flow.md`、`debug-workflow.md` 与后台/CLI 文案里的「玩家席位」改成玩家控制或角色控制绑定。
4. 标识符与文案：`actor-controls.ts` 的 `releaseOtherSeats` 等与「席位」相关命名；admin 控制轴 `NPC` 标签改 `agent`。
