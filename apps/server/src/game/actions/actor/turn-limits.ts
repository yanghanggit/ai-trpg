import type { ActionClass } from "../../kernel/actor-action";

/** 一回合的额度上限（动作类别与认知）；`null` 表示不设上限，改它就是改玩法。 */
export const TURN_LIMITS = {
  dialogue: 4,
  self: 1,
  wear: null,
  external: 1,
  position: 1,
  cognition: 8,
} as const satisfies Record<ActionClass | "cognition", number | null>;
