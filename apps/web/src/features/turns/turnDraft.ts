/**
 * 这一回合攒下的计划：与服务端请求体同构（动作按落账顺序，`identities[]` 是称呼，不占名额）。
 *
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

/**
 * 桌上那张宣告牌写了什么。
 *
 * 空串是「牌放下了、还没写」：这一回合不说，也不进请求体（服务端要非空 message）。
 */
export type DraftAnnounce = { message: string };

/** 这一句谁听得见：说话是这一舞台的人，耳语只有他。 */
export type DialogueKind = "say" | "whisper";

export function isDialogueKind(kind: string): kind is DialogueKind {
  return kind === "say" || kind === "whisper";
}

/**
 * 一条对话：`target` 是那个人的地址（`token`），空 message 是「牌放下了、还没写」。
 *
 * 说话与耳语各一格，都占对话额度，与非对话动作可以同车。
 */
export type DraftDialogue = { kind: DialogueKind; target: string; message: string };

/** 一条动作：`key` 是清单上的身份（撤销按它找），也是列表的 React key。 */
export type DraftAction =
  | { key: string; kind: "move"; move: DraftMove }
  | { key: string; kind: "pickup"; pickup: DraftPickup }
  | { key: string; kind: "announce"; announce: DraftAnnounce }
  | { key: string; kind: "dialogue"; dialogue: DraftDialogue };

/** 宣告只有一格：键固定，改写是替换而不是追加。 */
const ANNOUNCE_KEY = "announce";

/** 一条称呼：`target` 是那个人的地址（`token`），不是名字。 */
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

export function plannedAnnounceOf(draft: TurnDraft): DraftAnnounce | null {
  const action = draft.actions.find((entry) => entry.kind === "announce");
  return action === undefined ? null : action.announce;
}

export function pickupKey(pickup: DraftPickup): string {
  return `pickup:${pickup.anchor}:${pickup.item}`;
}

export function dialogueKey(kind: DialogueKind): string {
  return `dialogue:${kind}`;
}

/** 攒下的对话，按草稿顺序。 */
export function plannedDialoguesOf(draft: TurnDraft): DraftDialogue[] {
  return draft.actions.flatMap((entry) => (entry.kind === "dialogue" ? [entry.dialogue] : []));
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

/**
 * 放下或改写那一句：有牌就原地改，没牌就追加到末位（顺序就是落账顺序）。
 * 与 `planMove` / `planPickup` 不同格：对话与非对话各有额度，可以同车。
 */
export function planAnnounce(draft: TurnDraft, message: string): TurnDraft {
  const at = draft.actions.findIndex((entry) => entry.kind === "announce");
  const announce: DraftAction = { key: ANNOUNCE_KEY, kind: "announce", announce: { message } };
  if (at === -1) {
    return { ...draft, actions: [...draft.actions, announce] };
  }
  const actions = [...draft.actions];
  actions[at] = announce;
  return { ...draft, actions };
}

/** 撤回那一句：牌也一并取走。 */
export function unplanAnnounce(draft: TurnDraft): TurnDraft {
  const actions = draft.actions.filter((entry) => entry.kind !== "announce");
  return actions.length === draft.actions.length ? draft : { ...draft, actions };
}

/** 同一种只有一格：再放一次整条替换（换了目标也走它）。 */
export function planDialogue(draft: TurnDraft, dialogue: DraftDialogue): TurnDraft {
  const at = draft.actions.findIndex(
    (entry) => entry.kind === "dialogue" && entry.dialogue.kind === dialogue.kind,
  );
  const action: DraftAction = { key: dialogueKey(dialogue.kind), kind: "dialogue", dialogue };
  if (at === -1) {
    return { ...draft, actions: [...draft.actions, action] };
  }
  const actions = [...draft.actions];
  actions[at] = action;
  return { ...draft, actions };
}

/** 撤一条：另一种不动。 */
export function unplanDialogue(draft: TurnDraft, kind: DialogueKind): TurnDraft {
  const actions = draft.actions.filter(
    (entry) => !(entry.kind === "dialogue" && entry.dialogue.kind === kind),
  );
  return actions.length === draft.actions.length ? draft : { ...draft, actions };
}

/** 那一摞整组换目标：写好的那几句都留着。 */
export function retargetDialogues(draft: TurnDraft, from: string, to: string): TurnDraft {
  if (!draft.actions.some((entry) => entry.kind === "dialogue" && entry.dialogue.target === from)) {
    return draft;
  }
  return {
    ...draft,
    actions: draft.actions.map((entry) =>
      entry.kind === "dialogue" && entry.dialogue.target === from
        ? { ...entry, dialogue: { ...entry.dialogue, target: to } }
        : entry,
    ),
  };
}

/** 那一摞整组撤回。 */
export function unplanDialoguesAt(draft: TurnDraft, target: string): TurnDraft {
  const actions = draft.actions.filter(
    (entry) => !(entry.kind === "dialogue" && entry.dialogue.target === target),
  );
  return actions.length === draft.actions.length ? draft : { ...draft, actions };
}

/** 同一个人再记一次是覆盖，不是两行。 */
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
