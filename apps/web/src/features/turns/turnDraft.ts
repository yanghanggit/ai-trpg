/**
 * 这一回合攒下的计划：与服务端请求体同构（`actions[]` 按落账顺序，`identities[]` 是称呼，
 * 不占动作名额）。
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

/** 拾起哪一件：服务端只认锚点标签与道具名，所以存的也是这两个字。 */
export type DraftPickup = { anchor: string; item: string };

/** 一条动作：`key` 是清单上的身份（撤销按它找），也是列表的 React key。 */
export type DraftAction =
  | { key: string; kind: "move"; move: DraftMove }
  | { key: string; kind: "pickup"; pickup: DraftPickup };

/**
 * 一条称呼：与请求体里的 `identities` 同形。
 *
 * `target` 是那个人的地址（`token`），不是名字——称呼随时会被改掉，地址不变。
 */
export type DraftIdentity = {
  target: string;
  name: string;
};

export type TurnDraft = {
  actions: DraftAction[];
  identities: DraftIdentity[];
};

export const EMPTY_DRAFT: TurnDraft = { actions: [], identities: [] };

export function plannedMoveOf(draft: TurnDraft): DraftMove | null {
  const action = draft.actions.find((entry) => entry.kind === "move");
  return action === undefined ? null : action.move;
}

export function plannedPickupOf(draft: TurnDraft): DraftPickup | null {
  const action = draft.actions.find((entry) => entry.kind === "pickup");
  return action === undefined ? null : action.pickup;
}

export function pickupKey(pickup: DraftPickup): string {
  return `pickup:${pickup.anchor}:${pickup.item}`;
}

/**
 * 非对话动作只有一格：先占的赢，后到的写不进来（已在的那一条原样保留）。
 *
 * 同一格再写一次是替换：动作的键带目标，所以键会跟着换。
 */
export function planMove(draft: TurnDraft, move: DraftMove): TurnDraft {
  if (plannedPickupOf(draft) !== null) {
    return draft;
  }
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

/** 与 `planMove` 同一格：已经定了走，这一件就写不进来。 */
export function planPickup(draft: TurnDraft, pickup: DraftPickup): TurnDraft {
  if (plannedMoveOf(draft) !== null) {
    return draft;
  }
  const rest = draft.actions.filter((entry) => entry.kind !== "pickup");
  return {
    ...draft,
    actions: [...rest, { key: pickupKey(pickup), kind: "pickup", pickup }],
  };
}

/** 撤掉拾取这一项；没写进去就原样交回。 */
export function unplanPickup(draft: TurnDraft): TurnDraft {
  const actions = draft.actions.filter((entry) => entry.kind !== "pickup");
  return actions.length === draft.actions.length ? draft : { ...draft, actions };
}

/** 同一个人再记一次是覆盖，不是两行（与服务端 `addIdentity` 同一规矩）。 */
export function addIdentity(draft: TurnDraft, target: string, name: string): TurnDraft {
  return {
    ...draft,
    identities: [...draft.identities.filter((entry) => entry.target !== target), { target, name }],
  };
}

/** 按 `key` 撤一项：动作与称呼共用一套。 */
export function removePlanned(draft: TurnDraft, key: string): TurnDraft {
  if (draft.actions.some((entry) => entry.key === key)) {
    return { ...draft, actions: draft.actions.filter((entry) => entry.key !== key) };
  }
  const target = key.startsWith(IDENTITY_KEY_PREFIX) ? key.slice(IDENTITY_KEY_PREFIX.length) : null;
  return target === null
    ? draft
    : { ...draft, identities: draft.identities.filter((entry) => entry.target !== target) };
}

export const IDENTITY_KEY_PREFIX = "identity:";
