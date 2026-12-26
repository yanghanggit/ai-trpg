import { GameError } from "../errors";
import { MAX_DIALOGUE_ACTIONS_PER_TURN, MAX_NON_DIALOGUE_ACTIONS_PER_TURN } from "../kernel/limits";
import type {
  ActionKind,
  CarriedActionKind,
  CommunicationKind,
  DeclaredActionKind,
  EventActionKind,
  HeldActionKind,
  InnateActionKind,
  ItemKind,
  SlotActionKind,
} from "../kernel/types";

/** 槽位携带：穿戴中的道具借给穿戴者，卸下即收回。 */
export const SLOT_ACTION_KINDS = ["strike", "cleave"] as const;

/** 持有携带：身上声明了 `affixes.use` 的道具借给持有者，与是否穿在槽里无关。 */
export const HELD_ACTION_KINDS = ["use"] as const;

/** 两类都不写进角色 `actions`。 */
export const CARRIED_ACTION_KINDS = [...SLOT_ACTION_KINDS, ...HELD_ACTION_KINDS] as const;

/** 角色固有动作：内容层逐角色显式声明。`wait` 也在这里，实际由 `ENGINE_ACTION_KINDS` 授予。 */
export const INNATE_ACTION_KINDS = [
  "say",
  "whisper",
  "announce",
  "call",
  "move",
  "teleport",
  "wait",
  "hide",
  "reveal",
  "brawl",
  "steal",
  "inspect",
  "loot",
  "give",
  "pickup",
  "fit",
  "equip",
  "unequip",
] as const satisfies readonly InnateActionKind[];

/** 事件动作：只在对应事件检查角色声明，不进回合计划与工具。 */
export const EVENT_ACTION_KINDS = ["drop"] as const satisfies readonly EventActionKind[];

/** 内容层可声明的全部动作：回合固有动作 ∪ 事件动作。 */
export const DECLARED_ACTION_KINDS = [
  ...INNATE_ACTION_KINDS,
  ...EVENT_ACTION_KINDS,
] as const satisfies readonly DeclaredActionKind[];

/**
 * 动作类别：对话独立成段；动作段四类互斥（自身 / 换装 / 对外 / 位置）。
 *
 * 分类按 kind 静态定死，不看目标参数；`Record<ActionKind, …>` 穷尽登记，
 * 新增动作漏归类编译不过。
 */
export type ActionClass = "dialogue" | "self" | "wear" | "external" | "position";

export const ACTION_SEGMENT_CLASSES = ["self", "wear", "external", "position"] as const;

export const ACTION_CLASS_LABELS: Record<ActionClass, string> = {
  dialogue: "对话",
  self: "自身",
  wear: "换装",
  external: "对外",
  position: "位置",
};

const ACTION_CLASSES: Record<ActionKind, ActionClass> = {
  say: "dialogue",
  whisper: "dialogue",
  announce: "dialogue",
  call: "dialogue",
  hide: "self",
  reveal: "self",
  equip: "wear",
  unequip: "wear",
  strike: "external",
  cleave: "external",
  brawl: "external",
  steal: "external",
  inspect: "external",
  loot: "external",
  give: "external",
  pickup: "external",
  use: "external",
  fit: "external",
  move: "position",
  teleport: "position",
  wait: "position",
};

export function actionClassOf(kind: ActionKind): ActionClass {
  return ACTION_CLASSES[kind];
}

export function isDialogueKind(kind: ActionKind): kind is CommunicationKind {
  return ACTION_CLASSES[kind] === "dialogue";
}

/** 一回合动作的额度与互斥校验；无问题返回 undefined，否则返回拒绝文案。 */
export function turnActionViolation(actions: readonly { kind: ActionKind }[]): string | undefined {
  const dialogues = actions.filter((action) => actionClassOf(action.kind) === "dialogue").length;
  if (dialogues > MAX_DIALOGUE_ACTIONS_PER_TURN) {
    return `本轮最多 ${MAX_DIALOGUE_ACTIONS_PER_TURN} 句对话，实际提交 ${dialogues} 句`;
  }
  const segment = actions.filter((action) => actionClassOf(action.kind) !== "dialogue");
  const classes = [...new Set(segment.map((action) => actionClassOf(action.kind)))];
  if (classes.length > 1) {
    const labels = classes.map((actionClass) => ACTION_CLASS_LABELS[actionClass]).join("与");
    const allowed = ACTION_SEGMENT_CLASSES.map(
      (actionClass) => ACTION_CLASS_LABELS[actionClass],
    ).join("、");
    return `动作段只能取${allowed}中的一类，不能同时提交${labels}`;
  }
  const only = classes[0];
  if (only !== undefined && only !== "wear" && segment.length > MAX_NON_DIALOGUE_ACTIONS_PER_TURN) {
    return `本轮${ACTION_CLASS_LABELS[only]}类最多 ${MAX_NON_DIALOGUE_ACTIONS_PER_TURN} 个动作，实际提交 ${segment.length} 个`;
  }
  return undefined;
}

/** 全部动作 kind；顺序与提示词里的列举保持一致，供测试与文档引用。 */
export const ACTION_KINDS = [
  "say",
  "whisper",
  "announce",
  "call",
  "move",
  "teleport",
  "wait",
  "hide",
  "reveal",
  "strike",
  "cleave",
  "brawl",
  "steal",
  "inspect",
  "loot",
  "give",
  "pickup",
  "use",
  "fit",
  "equip",
  "unequip",
] as const satisfies readonly ActionKind[];

/**
 * 编译期穷尽检查：两个来源的并集必须正好覆盖全部动作，新增 kind 忘了归类就报错。
 *
 * 导出不是给调用方用的，是让这两个类型真正参与检查（未使用的类型别名不报错）。
 */
type AssertNever<T extends never> = T;
export type ActionKindSourceCoverage = [
  AssertNever<Exclude<InnateActionKind, (typeof INNATE_ACTION_KINDS)[number]>>,
  AssertNever<Exclude<CarriedActionKind, (typeof CARRIED_ACTION_KINDS)[number]>>,
  AssertNever<Exclude<EventActionKind, (typeof EVENT_ACTION_KINDS)[number]>>,
];

/** 会用到多目标上限的动作；上限本身属于道具，这里只声明谁读它。 */
export const MULTI_TARGET_ACTION_KINDS = ["cleave"] as const satisfies readonly ActionKind[];

/** 槽位携带者表：没登记的大类不能授予任何槽位动作；持有携带不看这张表。 */
export const CARRIED_ACTIONS_BY_ITEM_KIND = {
  weapon: SLOT_ACTION_KINDS,
} as const satisfies Partial<Record<ItemKind, readonly SlotActionKind[]>>;

export function carriedActionsForKind(kind: ItemKind): readonly SlotActionKind[] {
  const table: Partial<Record<ItemKind, readonly SlotActionKind[]>> = CARRIED_ACTIONS_BY_ITEM_KIND;
  return table[kind] ?? [];
}

/** 槽位携带的判定：`use` 永不由槽位授予。 */
export function isSlotActionKind(kind: CarriedActionKind): kind is SlotActionKind {
  return (SLOT_ACTION_KINDS as readonly string[]).includes(kind);
}

export { ACTION_TOOL_NAMES } from "./tool-names";
export { assertWearAllowed, type WearKind, wearBlockedReason } from "./wear";

/** 引擎授予的动作：不看内容声明，凡是活人都能用。`wait` 是「什么都不做」的唯一合法表达。 */
export const ENGINE_ACTION_KINDS = ["wait"] as const satisfies readonly InnateActionKind[];

export const ACTION_SUMMARIES: Record<ActionKind, string> = {
  say: "对目标公开说话，舞台内所有角色都会听见",
  whisper: "对目标耳语，只有对方听见",
  announce: "不指定目标地公开说话，舞台内所有角色都会听见",
  call: "用真名向另一个有传音能力的角色传话，只有对方听见",
  move: "从当前舞台的一扇通道口移动到相邻舞台",
  teleport: "传送到真名对应的舞台",
  wait: "留在原地",
  hide: "隐入暗处，旁人不再被动看见你",
  reveal: "从暗处现身，让同舞台旁人看见你",
  strike: "用装备的武器攻击同舞台目标",
  cleave: "用装备的武器同时攻击同舞台的多个目标",
  brawl: "用身体攻击同舞台目标，不使用武器",
  steal: "从活着的目标身上取物，旁人不察觉",
  inspect: "查看同舞台目标随身携带的全部道具，目标与在场者会察觉",
  loot: "从同舞台的尸体上搜走道具（默认全部）",
  give: "把自己的道具交给目标",
  pickup: "拾起舞台道具",
  use: "用自己的道具作用于角色或舞台",
  fit: "把自己的一件道具对上舞台锚点",
  equip: "穿上背包里的一件道具，同槽那件被换下",
  unequip: "脱下身上穿着的一件道具",
};

/** 动作的短名：牌面与标题用它，`ACTION_SUMMARIES` 才是那句说明。 */
export const ACTION_NAMES: Record<ActionKind, string> = {
  say: "说话",
  whisper: "耳语",
  announce: "宣告",
  call: "传音",
  move: "移动",
  teleport: "传送",
  wait: "空过",
  hide: "藏身",
  reveal: "现身",
  strike: "挥击",
  cleave: "横扫",
  brawl: "肉搏",
  steal: "窃取",
  inspect: "查看",
  loot: "搜刮",
  give: "递交",
  pickup: "拾取",
  use: "使用",
  fit: "对上",
  equip: "穿上",
  unequip: "脱下",
};

/**
 * 动作本身的隐匿边界：执行前是否先现身（`reveals`），以及是否另补一条舞台可见的现身事件
 *（`revealEvent`）。只覆盖动作本身：道具、装备与状态效果造成的隐匿变化归各自规则；与
 * `isDialogueKind` 正交，`call` 是对话动作但不现身。
 */
const CONCEALMENT_RULES: Record<ActionKind, { reveals: boolean; revealEvent?: boolean }> = {
  say: { reveals: true },
  whisper: { reveals: true, revealEvent: true },
  announce: { reveals: true },
  call: { reveals: false },
  move: { reveals: false },
  teleport: { reveals: false },
  wait: { reveals: false },
  hide: { reveals: false },
  reveal: { reveals: false },
  strike: { reveals: true },
  cleave: { reveals: true },
  brawl: { reveals: true },
  steal: { reveals: true, revealEvent: true },
  inspect: { reveals: false },
  loot: { reveals: true },
  give: { reveals: true },
  pickup: { reveals: true },
  use: { reveals: true },
  fit: { reveals: true },
  equip: { reveals: false },
  unequip: { reveals: false },
};

export function concealmentRuleOf(kind: ActionKind): { reveals: boolean; revealEvent: boolean } {
  const rule = CONCEALMENT_RULES[kind];
  return { reveals: rule.reveals, revealEvent: rule.revealEvent ?? false };
}

function labelsWhere(predicate: (kind: ActionKind) => boolean): string {
  return ACTION_KINDS.filter(predicate)
    .map((kind) => ACTION_NAMES[kind])
    .join("、");
}

/** 会先现身的动作短名。 */
export const CONCEALMENT_REVEALING_LABELS = labelsWhere((kind) => CONCEALMENT_RULES[kind].reveals);

/** 不进「不会自动现身」清单的动作：`hide` / `reveal` 是显式开关；`equip` / `unequip` 可能换掉带来隐匿的道具。 */
const UNLISTED_QUIET_ACTION_KINDS: readonly ActionKind[] = ["hide", "reveal", "equip", "unequip"];

/** 不会自动现身的动作短名。 */
export const CONCEALMENT_QUIET_LABELS = labelsWhere(
  (kind) => !CONCEALMENT_RULES[kind].reveals && !UNLISTED_QUIET_ACTION_KINDS.includes(kind),
);

/** 隐匿中的动作边界句：提示词与 `hide` 工具描述共用。 */
export const CONCEALMENT_BOUNDARY_SENTENCE = `你在隐匿中：${CONCEALMENT_REVEALING_LABELS}会先现身；${CONCEALMENT_QUIET_LABELS}不会自动现身。`;

/**
 * 角色可用的行动：固有动作 ∪ 槽位携带 ∪ 持有携带；顺序固定，不随合并顺序变化。
 *
 * 工具列表、提示词里的动作列举、结算前的授权都用这一份结果，避免三处各自算。
 */
export function allowedActionKinds(
  innateActions: readonly DeclaredActionKind[],
  slotCarriedActions: readonly SlotActionKind[] = [],
  heldActions: readonly HeldActionKind[] = [],
): ActionKind[] {
  const available = new Set<ActionKind | EventActionKind>([
    ...ENGINE_ACTION_KINDS,
    ...innateActions,
    ...slotCarriedActions,
    ...heldActions,
  ]);
  return ACTION_KINDS.filter((kind) => available.has(kind));
}

/** 结算前的权威校验：`allowedActions` 是已经合并过携带者动作的可用清单。 */
export function assertActionAllowed(
  allowedActions: readonly ActionKind[],
  kind: ActionKind,
  actorName: string,
  /** 这个动作为什么不可用；省略时用通用文案。 */
  reason?: string,
): void {
  if (allowedActions.includes(kind)) {
    return;
  }
  // actorName 就是实体的名字，CLI 与日志直接用它定位。
  throw new GameError("invalid_action", reason ?? `${actorName}不能使用动作: ${kind}`);
}
