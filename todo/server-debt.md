# 服务器遗留

- 定 `audit:prompts` 的取文边界：工具回执模板（`item-state/describe`、`stage-state/describe`、`values/readout`、`kernel/status-effects`、`route/describe`、`actor-turn/observed-stage`）审不审；现在只有 `observation-text` 在范围内。
- 给站点登记表的核对加一条判据：`tools:` 指向的文件必须含工具定义；现在只核对文件存在与符号已导出，指错模块不会被发现。
- 多业务共用 `jobs` 表时，把 `turn:<gameId>` 换成正式的 `game_id` / scope 列。
- 多签名（伪装／变身）落地前还差两条：开新签名必须同时写一条当前外观行；切回旧签名后重跑一次外观渲染。
- 定「半份世界」的处置后，再考虑把执行中取消的窗口开到落账之前。
