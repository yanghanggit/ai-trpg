import {
  GAMEPLAY_RULES,
  orderActorsWith,
  statusEffectStatKeysOf,
} from "@ai-trpg/engine/rule-slots";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import type { Stats } from "@ai-trpg/engine/stats";
import { sourcePoolOf, type Wearer } from "./effective";

/**
 * 回合顺位排序：只算次序，不落库；回合顺位与推进归 `../round`。
 */

export type TurnOrderCandidate = Wearer & {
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
  actors: readonly TurnOrderCandidate[],
  rules: GameplayRules = GAMEPLAY_RULES,
): OrderedActor[] {
  return orderActorsWith(
    {
      candidates: actors.map((actor) => ({
        id: actor.id,
        seq: actor.seq,
        hp: actor.hp,
        stats: sourcePoolOf(
          actor,
          statusEffectStatKeysOf(rules.statusEffectStats),
          undefined,
          rules.sourcePool,
        ).sources,
      })),
    },
    rules.turnOrder,
  ).map(({ actorId, stats }) => ({ actorId, stats }));
}
