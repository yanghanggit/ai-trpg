import { type DraftMove, EMPTY_DRAFT, planMove, type TurnDraft } from "../features/turns/turnDraft";

/** 用例里的草稿：只写攒下的一趟，key 由 `turnDraft` 的纯函数生成。 */
export function draftWith(plan: { move?: DraftMove | null } = {}): TurnDraft {
  return plan.move == null ? EMPTY_DRAFT : planMove(EMPTY_DRAFT, plan.move);
}

/** 一趟：默认从塔门走去目标序号 4，只交目的地。 */
export function moveTo(overrides: Partial<DraftMove> & Pick<DraftMove, "stageId">): DraftMove {
  return {
    anchorKey: "tower-door",
    anchorLabel: "塔门",
    name: null,
    stageSeq: 4,
    displayLabel: "未探明地点",
    ...overrides,
  };
}
