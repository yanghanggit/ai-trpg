import {
  addIdentity,
  type DraftMove,
  EMPTY_DRAFT,
  planMove,
  type TurnDraft,
} from "../features/turns/turnDraft";

/** 用例里的草稿：只写攒下的内容，key 由 `turnDraft` 的纯函数生成。 */
export function draftWith(
  plan: { move?: DraftMove | null; identities?: readonly { target: string; name: string }[] } = {},
): TurnDraft {
  const withMove = plan.move == null ? EMPTY_DRAFT : planMove(EMPTY_DRAFT, plan.move);
  return (plan.identities ?? []).reduce(
    (draft, entry) => addIdentity(draft, entry.target, entry.name),
    withMove,
  );
}

/** 一趟：默认从塔门走去 #4，只交目的地。 */
export function moveTo(overrides: Partial<DraftMove> & Pick<DraftMove, "stageId">): DraftMove {
  return {
    anchorKey: "tower-door",
    anchorLabel: "塔门",
    name: null,
    ref: "#4",
    ...overrides,
  };
}
