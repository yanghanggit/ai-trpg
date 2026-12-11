import type { Stats } from "../kernel/attributes";
import type { GameplayRules } from "../kernel/gameplay-rules";
import { GAMEPLAY_RULES } from "../rules";
import { orderActorsWith } from "../rules/agility-order";
import { effectStatKeysOf } from "../rules/effect-stats";
import { sourcePoolOf, type Wearer } from "./effective";

/**
 * 行动顺位排序：只算次序，不落库；快照与推进归 `../action-order`。
 */

export type ActionOrderCandidate = Wearer & {
  readonly id: string;
  /** 本局内唯一的实体序号；并列兜底，关掉敏捷口径后也是唯一先后。 */
  readonly seq: number;
  /** 小于等于 0 时不参与排序。 */
  readonly hp: number;
};

export type OrderedActor = {
  readonly actorId: string;
  /** 排序时读到的源属性现值；开关关掉也照实返回。 */
  readonly stats: Stats;
};

export function orderActors(
  actors: readonly ActionOrderCandidate[],
  rules: GameplayRules = GAMEPLAY_RULES,
): OrderedActor[] {
  return orderActorsWith(
    actors.map((actor) => ({
      id: actor.id,
      seq: actor.seq,
      hp: actor.hp,
      stats: sourcePoolOf(actor, effectStatKeysOf(rules.effectStats), undefined, rules.sourcePool)
        .sources,
    })),
    rules.actionOrder,
  ).map(({ actorId, stats }) => ({ actorId, stats }));
}
