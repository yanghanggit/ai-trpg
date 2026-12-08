/**
 * 这一回合攒下的计划：与服务端请求体同构（`actions[]` 按落账顺序，认知不占动作名额）。
 * 加动作时在 `DraftAction` 加一个成员，再补 `turnPlan.ts` 的两个 switch。
 */

/** 攒下的一趟：卡槽的地址与目的地。 */
export type DraftMove = {
  /** 卡槽自身的地址（锚点 key）：我那张卡嵌在它里面。 */
  anchorKey: string;
  stageId: string;
  /** 卡槽的标签（「店门」）：它是路径，不是目的地。 */
  anchorLabel: string;
  /** 没去过那头时为空，只剩 `ref`。 */
  name: string | null;
  ref: string;
};

/** 一条动作：`key` 是清单上的身份（撤销按它找），也是列表的 React key。 */
export type DraftAction = {
  key: string;
  kind: "move";
  move: DraftMove;
};

/** 一条认知：`target` 是那个人的地址（`token`），不是名字。 */
export type DraftCognition = {
  target: string;
  name: string;
};

export type TurnDraft = {
  actions: DraftAction[];
  cognition: DraftCognition[];
};

export const EMPTY_DRAFT: TurnDraft = { actions: [], cognition: [] };

export function plannedMoveOf(draft: TurnDraft): DraftMove | null {
  const action = draft.actions.find((entry) => entry.kind === "move");
  return action === undefined ? null : action.move;
}

/** 非对话动作只有一格：新的替换旧的。 */
export function planMove(draft: TurnDraft, move: DraftMove): TurnDraft {
  const rest = draft.actions.filter((entry) => entry.kind !== "move");
  return {
    ...draft,
    actions: [...rest, { key: `move:${move.stageId}`, kind: "move", move }],
  };
}

/** 拖到空地就是它。 */
export function unplanMove(draft: TurnDraft): TurnDraft {
  const actions = draft.actions.filter((entry) => entry.kind !== "move");
  return actions.length === draft.actions.length ? draft : { ...draft, actions };
}

/** 同一个人再记一次是覆盖，不是两行。 */
export function addCognition(draft: TurnDraft, target: string, name: string): TurnDraft {
  return {
    ...draft,
    cognition: [...draft.cognition.filter((entry) => entry.target !== target), { target, name }],
  };
}

/** 按 `key` 撤一项：动作与认知共用一套。 */
export function removePlanned(draft: TurnDraft, key: string): TurnDraft {
  if (draft.actions.some((entry) => entry.key === key)) {
    return { ...draft, actions: draft.actions.filter((entry) => entry.key !== key) };
  }
  const target = key.startsWith(COGNITION_KEY_PREFIX)
    ? key.slice(COGNITION_KEY_PREFIX.length)
    : null;
  return target === null
    ? draft
    : { ...draft, cognition: draft.cognition.filter((entry) => entry.target !== target) };
}

export const COGNITION_KEY_PREFIX = "cognition:";

export function cognitionKey(target: string): string {
  return `${COGNITION_KEY_PREFIX}${target}`;
}
