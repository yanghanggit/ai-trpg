/**
 * world 回合的非动作工具名：读舞台与终结。
 *
 * 动作工具名在 `actions/tool-names.ts`；提示词、工具表与错误文案共用各自那张表。
 */
export const WORLD_TURN_TOOL_NAMES = {
  lookStage: "look_stage",
  finishTurn: "finish_world_turn",
} as const;
