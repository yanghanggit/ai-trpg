import type { StageActionKind } from "../../kernel/stage-action";

/**
 * 舞台回合的工具名：五个仲裁动作 + 收尾。
 *
 * 工具表、提示词、拒绝文案都从这里取。动作工具的键按 kind 排，好让「按能力出现」
 * 的那部分提示词按 kind 取名字。
 */
export const STAGE_TOOL_NAMES = {
  submitEnvironment: "submit_environment",
  applyStatusEffect: "apply_status_effect",
  notifyWorld: "notify_world",
  openPassage: "open_passage",
  updateZone: "update_zone",
  updateGate: "update_gate",
  finishTurn: "finish_stage_turn",
} as const;

/** kind → 工具名：动作工具的显示名与工具表同源。 */
export const STAGE_ACTION_TOOL_NAMES = {
  submit_environment: STAGE_TOOL_NAMES.submitEnvironment,
  apply_status_effect: STAGE_TOOL_NAMES.applyStatusEffect,
  notify_world: STAGE_TOOL_NAMES.notifyWorld,
  open_passage: STAGE_TOOL_NAMES.openPassage,
  update_zone: STAGE_TOOL_NAMES.updateZone,
  update_gate: STAGE_TOOL_NAMES.updateGate,
} as const satisfies Record<StageActionKind, string>;
