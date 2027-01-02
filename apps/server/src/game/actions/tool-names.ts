import type { ActionKind } from "../kernel/actor-action";
import type { DeathActionKind } from "../kernel/death-action";
import type { WorldActionKind } from "../kernel/plan/world";
import type { StageActionKind } from "../kernel/stage-action";

/**
 * 动作工具名：工具定义、提示词与错误文案共用一份。
 *
 * 名字与 `kind` 是两件事：`kind` 是引擎的动作种类，名字是模型要调用的函数名。
 * 今天两者恰好一致，但两者可以分开走——改名字只改这张表。
 * 只登记动作工具；`finish_*`、`look_stage` 等查询与终结工具名留在各自 agent。
 */
export const ACTION_TOOL_NAMES = {
  say: "say",
  whisper: "whisper",
  announce: "announce",
  emanate: "emanate",
  call: "call",
  move: "move",
  teleport: "teleport",
  wait: "wait",
  hide: "hide",
  reveal: "reveal",
  strike: "strike",
  cleave: "cleave",
  brawl: "brawl",
  steal: "steal",
  examine: "examine",
  loot: "loot",
  give: "give",
  pickup: "pickup",
  use: "use",
  fit: "fit",
  equip: "equip",
  unequip: "unequip",
} as const satisfies Record<ActionKind, string>;

/** 舞台回合的动作工具名，按 kind 排，提示词按 kind 取名字。 */
export const STAGE_ACTION_TOOL_NAMES = {
  submit_environment: "submit_environment",
  add_status_effect: "add_status_effect",
  notify_world: "notify_world",
  open_passage: "open_passage",
  update_zone: "update_zone",
  update_gate: "update_gate",
} as const satisfies Record<StageActionKind, string>;

/** 世界回合的动作工具名。 */
export const WORLD_ACTION_TOOL_NAMES = {
  notify_stage: "notify_stage",
} as const satisfies Record<WorldActionKind, string>;

/** 死亡动作的工具名。 */
export const DEATH_ACTION_TOOL_NAMES = {
  drop_materials: "drop_materials",
} as const satisfies Record<DeathActionKind, string>;
