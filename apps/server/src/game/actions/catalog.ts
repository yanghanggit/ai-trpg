import type {
  ActionClass,
  ActionKind,
  CarriedActionKind,
  DeclaredActionKind,
  DialogueKind,
  InnateActionKind,
  SlotActionKind,
} from "../kernel/actor-action";
import type { DeathActionKind } from "../kernel/death-action";
import type { ItemKind } from "../kernel/item-kinds";
import type { WorldActionKind } from "../kernel/plan/world";
import type { StageActionKind } from "../kernel/stage-action";
import { TURN_LIMITS } from "./actor/turn-limits";

/**
 * 动作目录：种类清单、动作类别与名额、文案与隐匿规则、携带来源表。
 *
 * 归属游戏级动作能力目录 `game/actions/`；这里是静态表，具体动作实现与调度见同目录各阶段子目录。
 * 死亡动作（`drop_materials`）只登记声明，只在死亡计划里执行，不进角色回合计划与工具。
 */

/** 槽位携带：穿戴中的道具借给穿戴者，卸下即收回。 */
export const SLOT_ACTION_KINDS = ["strike", "cleave"] as const;

/** 持有携带：身上声明了 `affixes.use` / `affixes.fit` 的道具借给持有者，与是否穿在槽里无关。 */
export const HELD_ACTION_KINDS = ["use", "fit"] as const;

/** 两类都不写进角色 `actions`。 */
export const CARRIED_ACTION_KINDS = [...SLOT_ACTION_KINDS, ...HELD_ACTION_KINDS] as const;

/** 角色固有动作：内容层逐角色显式声明。`wait` 也在这里，实际由 `ENGINE_ACTION_KINDS` 授予。 */
export const INNATE_ACTION_KINDS = [
  "say",
  "whisper",
  "announce",
  "emanate",
  "call",
  "move",
  "teleport",
  "wait",
  "hide",
  "reveal",
  "brawl",
  "steal",
  "examine",
  "loot",
  "give",
  "pickup",
  "equip",
  "unequip",
] as const satisfies readonly InnateActionKind[];

/** 死亡动作：只在死亡阶段检查角色声明，不进角色回合计划与工具。 */
export const DEATH_ACTION_KINDS = ["drop_materials"] as const satisfies readonly DeathActionKind[];

/** 内容层可声明的全部动作：回合固有动作 ∪ 死亡动作。 */
export const DECLARED_ACTION_KINDS = [
  ...INNATE_ACTION_KINDS,
  ...DEATH_ACTION_KINDS,
] as const satisfies readonly DeclaredActionKind[];

/** 动作段四类，按展示顺序；动作段只取其中一类。 */
export const ACTION_SEGMENT_CLASSES = ["self", "wear", "external", "position"] as const;

export const ACTION_CLASS_LABELS: Record<ActionClass, string> = {
  dialogue: "对话",
  self: "自身",
  wear: "换装",
  external: "对外",
  position: "位置",
};

/** 按 kind 静态归类；新增动作漏归类编译不过。 */
const ACTION_CLASSES: Record<ActionKind, ActionClass> = {
  say: "dialogue",
  whisper: "dialogue",
  announce: "dialogue",
  emanate: "dialogue",
  call: "dialogue",
  hide: "self",
  reveal: "self",
  equip: "wear",
  unequip: "wear",
  strike: "external",
  cleave: "external",
  brawl: "external",
  steal: "external",
  examine: "external",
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

export function isDialogueKind(kind: ActionKind): kind is DialogueKind {
  return ACTION_CLASSES[kind] === "dialogue";
}

/** 一回合动作的额度与互斥校验；无问题返回 undefined，否则返回拒绝文案。 */
export function turnActionViolation(actions: readonly { kind: ActionKind }[]): string | undefined {
  const dialogues = actions.filter((action) => actionClassOf(action.kind) === "dialogue").length;
  if (dialogues > TURN_LIMITS.dialogue) {
    return `本回合最多 ${TURN_LIMITS.dialogue} 句对话，实际提交 ${dialogues} 句`;
  }
  const segment = actions.filter((action) => actionClassOf(action.kind) !== "dialogue");
  const classes = [...new Set(segment.map((action) => actionClassOf(action.kind)))];
  if (classes.length > 1) {
    const labels = classes.map((actionClass) => ACTION_CLASS_LABELS[actionClass]).join("与");
    const allowed = ACTION_SEGMENT_CLASSES.map(
      (actionClass) => ACTION_CLASS_LABELS[actionClass],
    ).join("、");
    return `动作段只能取${allowed}中的一类：本回合不能混提交${labels}`;
  }
  const only = classes[0];
  if (only !== undefined) {
    const limit = TURN_LIMITS[only];
    if (limit !== null && segment.length > limit) {
      return `本回合${ACTION_CLASS_LABELS[only]}类最多 ${limit} 个动作，实际提交 ${segment.length} 个`;
    }
  }
  return undefined;
}

/** 全部动作 kind；顺序与提示词里的列举保持一致，供测试与文档引用。 */
export const ACTION_KINDS = [
  "say",
  "whisper",
  "announce",
  "emanate",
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
  "examine",
  "loot",
  "give",
  "pickup",
  "use",
  "fit",
  "equip",
  "unequip",
] as const satisfies readonly ActionKind[];

/** 舞台回合的全部动作 kind；顺序与工具表、提示词列举一致。 */
export const STAGE_ACTION_KINDS = [
  "submit_environment",
  "add_status_effect",
  "notify_world",
  "open_passage",
  "update_zone",
  "update_gate",
] as const satisfies readonly StageActionKind[];

/** 世界回合的全部动作 kind。 */
export const WORLD_ACTION_KINDS = ["notify_stage"] as const satisfies readonly WorldActionKind[];

/**
 * 编译期穷尽检查：两个来源的并集必须正好覆盖全部动作，新增 kind 忘了归类就报错。
 *
 * 导出不是给调用方用的，是让这两个类型真正参与检查（未使用的类型别名不报错）。
 */
type AssertNever<T extends never> = T;
export type ActionKindSourceCoverage = [
  AssertNever<Exclude<InnateActionKind, (typeof INNATE_ACTION_KINDS)[number]>>,
  AssertNever<Exclude<CarriedActionKind, (typeof CARRIED_ACTION_KINDS)[number]>>,
  AssertNever<Exclude<DeathActionKind, (typeof DEATH_ACTION_KINDS)[number]>>,
];

/** 动作执行阶段：在哪个回合或场合执行；`death` 不属于任何回合。与回合内类别正交。 */
export type ActionPhase = "actor-turn" | "stage-turn" | "world-turn" | "death";

/** 登记执行阶段的全部动作种类：三个实体回合的动作与死亡动作。 */
export type PhasedActionKind = ActionKind | DeathActionKind | StageActionKind | WorldActionKind;

/** 每个动作的阶段标记；新增动作漏标编译不过。 */
export const ACTION_PHASES = {
  say: "actor-turn",
  whisper: "actor-turn",
  announce: "actor-turn",
  emanate: "actor-turn",
  call: "actor-turn",
  move: "actor-turn",
  teleport: "actor-turn",
  wait: "actor-turn",
  hide: "actor-turn",
  reveal: "actor-turn",
  strike: "actor-turn",
  cleave: "actor-turn",
  brawl: "actor-turn",
  steal: "actor-turn",
  examine: "actor-turn",
  loot: "actor-turn",
  give: "actor-turn",
  pickup: "actor-turn",
  use: "actor-turn",
  fit: "actor-turn",
  equip: "actor-turn",
  unequip: "actor-turn",
  submit_environment: "stage-turn",
  add_status_effect: "stage-turn",
  notify_world: "stage-turn",
  open_passage: "stage-turn",
  update_zone: "stage-turn",
  update_gate: "stage-turn",
  notify_stage: "world-turn",
  drop_materials: "death",
} as const satisfies Record<PhasedActionKind, ActionPhase>;

export function actionPhaseOf(kind: PhasedActionKind): ActionPhase {
  return ACTION_PHASES[kind];
}

/** 只保留属于指定执行阶段的动作；规划阶段用它限定本实体能暴露的动作。 */
export function actionsInPhase<T extends PhasedActionKind>(
  kinds: readonly T[],
  phase: ActionPhase,
): T[] {
  return kinds.filter((kind) => ACTION_PHASES[kind] === phase);
}

/** 该动作属于指定阶段，且实体已声明；用于单点能力判断。 */
export function actionAllowedInPhase(
  declared: readonly PhasedActionKind[],
  kind: PhasedActionKind,
  phase: ActionPhase,
): boolean {
  return ACTION_PHASES[kind] === phase && declared.includes(kind);
}

/** 会用到多目标上限的动作；上限本身属于道具，这里只声明谁读它。 */
export const MULTI_TARGET_ACTION_KINDS = ["cleave"] as const satisfies readonly ActionKind[];

/** 槽位携带者表：没登记的大类不能授予任何槽位动作；持有携带不看这张表。 */
export const CARRIED_ACTIONS_BY_ITEM_KIND = {
  weapon: SLOT_ACTION_KINDS,
  accessory: SLOT_ACTION_KINDS,
} as const satisfies Partial<Record<ItemKind, readonly SlotActionKind[]>>;

export function carriedActionsForKind(kind: ItemKind): readonly SlotActionKind[] {
  const table: Partial<Record<ItemKind, readonly SlotActionKind[]>> = CARRIED_ACTIONS_BY_ITEM_KIND;
  return table[kind] ?? [];
}

/** 槽位携带的判定：持有动作（`use` / `fit`）不由槽位授予。 */
export function isSlotActionKind(kind: CarriedActionKind): kind is SlotActionKind {
  return (SLOT_ACTION_KINDS as readonly string[]).includes(kind);
}

/** 引擎授予的动作：不看内容声明，凡是活人都能用。`wait` 是「什么都不做」的唯一合法表达。 */
export const ENGINE_ACTION_KINDS = ["wait"] as const satisfies readonly InnateActionKind[];

export const ACTION_SUMMARIES: Record<ActionKind, string> = {
  say: "对目标公开说话，舞台内所有角色都会听见",
  whisper: "对目标耳语，只有对方听见",
  announce: "不指定目标地公开说话，舞台内所有角色都会听见",
  emanate: "向当前舞台发出无语言语义的公开表示，舞台内所有角色都会察觉",
  call: "用真名向另一个有传音能力的角色传话，只有对方听见",
  move: "从当前舞台的一条通路移动到相邻舞台",
  teleport: "传送到真名对应的舞台",
  wait: "留在原地",
  hide: "隐入暗处，旁人不再被动看见你",
  reveal: "从暗处现身，让同舞台旁人看见你",
  strike: "用提供挥击的装备攻击同舞台目标",
  cleave: "用提供横扫的装备同时攻击同舞台的多个目标",
  brawl: "用身体攻击同舞台目标，不使用武器",
  steal: "从活着的目标身上取物，旁人不察觉",
  examine: "查看同舞台目标随身携带的全部道具，目标与在场者会察觉",
  loot: "从同舞台的尸体上搜走道具（默认全部）",
  give: "把自己的道具交给目标",
  pickup: "拾起舞台道具",
  use: "用自己的道具作用于角色、当前舞台或布景",
  fit: "用随身携带的道具匹配舞台内道具",
  equip: "穿上一件随身道具，同槽那件被换下",
  unequip: "脱下身上穿着的一件道具",
};

/** 死亡阶段动作的说明；死亡计划任务提示词用它。 */
export const DEATH_ACTION_SUMMARIES: Record<DeathActionKind, string> = {
  drop_materials: "留下能从这具尸体上搜走的材料",
};

/** 动作的短名：牌面与标题用它，`ACTION_SUMMARIES` 才是那句说明。 */
export const ACTION_NAMES: Record<ActionKind, string> = {
  say: "说话",
  whisper: "耳语",
  announce: "宣告",
  emanate: "发出",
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
  examine: "查看",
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
 * `isDialogueKind` 正交：`call` 是对话类但不现身，`emanate` 是公开表示会先现身。
 */
const CONCEALMENT_RULES: Record<ActionKind, { reveals: boolean; revealEvent?: boolean }> = {
  say: { reveals: true },
  whisper: { reveals: true, revealEvent: true },
  announce: { reveals: true },
  emanate: { reveals: true },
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
  examine: { reveals: false },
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

/** 隐匿中的动作边界句：只由任务提示词展示。 */
export const CONCEALMENT_BOUNDARY_SENTENCE = `你在隐匿中：${CONCEALMENT_REVEALING_LABELS}会先现身；${CONCEALMENT_QUIET_LABELS}不会自动现身。`;
