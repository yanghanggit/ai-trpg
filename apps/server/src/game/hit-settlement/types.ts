import type { Stats } from "@ai-trpg/engine/stats";
import type { AffixesByTriggerKind, AffixTriggerKind } from "../kernel/affixes";
import type { ObservationOp } from "../kernel/observation-template";
import type { RuleSnapshot } from "../values/rule-snapshot";

/**
 * 命中快照：一次动作里「瞬时脱离角色行」的只读值，生成后不回库、不写回。
 * `stats` 是属性块；生命、隐匿与死亡宣布标记也是规则会读的事实，一并进来。
 */

/** 角色在命中结算里的位置：`initiator` 是出手者，`affected` 是受影响者；治疗与反伤同样是这两个位置。 */
export type HitRole = "initiator" | "affected";

export type HitActorSnapshot = Readonly<{
  role: HitRole;
  actorId: string;
  name: string;
  /** `damage` 是按规则现算的伤害终值，`block` 是格挡，`maxHp` 是本局规则算出的上限。 */
  stats: Stats;
  /** 当前生命；伤害截断、吸血与「血量差」类规则都读它。 */
  hp: number;
  /** 动作发生前的隐匿状态：快照必须在现身之前生成。 */
  concealed: boolean;
  /** 死亡是否已宣布；治疗只认这个标记，不认 `hp`。 */
  deathDeclared: boolean;
}>;

export type HitItemSnapshot = Readonly<{
  seq: number;
  name: string;
  stats: Stats;
  affixes: AffixesByTriggerKind;
}>;

export type HitInput = Readonly<{
  /** `brawl` 没有词缀触发，但走同一条结算：`intended` 取快照 `damage`；`fit` 只出观察模板。 */
  action: AffixTriggerKind | "brawl";
  initiator: HitActorSnapshot;
  affected?: HitActorSnapshot;
  item?: HitItemSnapshot;
  rules: RuleSnapshot;
  /** 本次是否为伏击出手；静态词缀的 `ambush` 条件只读这个动作事实。 */
  ambush: boolean;
}>;

/** 一条写生命的效果；`hpDelta` 带符号，负 = 伤害，正 = 治疗。 */
export type HpEffect = Readonly<{
  kind: "damage" | "heal";
  role: HitRole;
  actorId: string;
  hpDelta: number;
}>;

/** 静态观察模板：模板与目标由落账层补齐后渲染。 */
export type HitTemplatedObservation = Readonly<{ affixName: string } & ObservationOp>;

/** 一个目标的实际命中结果；供落账之后的结算按角色对齐。 */
export type HitResult = Readonly<{
  actorId: string;
  dealtDamage: number;
  targetDied: boolean;
}>;

export type HitOutcome = Readonly<{
  /** 是否出一次命中：触发恒命中，或声明了 damage op。 */
  hit: boolean;
  hasDamageOps: boolean;
  /** 减防前的伤害；`brawl` 取快照 `damage`，`strike` / `cleave` 是词缀求和。 */
  intended: number;
  /** 减一次 `affected.stats.block` 之后的伤害。 */
  mitigated: number;
  /** 按快照 `hp` 截断后的值；吸血与反伤从这里派生。 */
  actual: number;
  /** 快照时目标 `hp <= 0`：伤害空转，`effects` 里没有伤害项。 */
  affectedWasDead: boolean;
  /** 有序、逐条落账，不求和。 */
  effects: readonly HpEffect[];
  templatedObservations: readonly HitTemplatedObservation[];
  /** 逐条渲染后的词缀文本，供 agent prompt 使用。 */
  rendered: readonly string[];
  /** 含 damage op 的词缀文本，供舞台记忆分解。 */
  damageLines: readonly string[];
}>;
