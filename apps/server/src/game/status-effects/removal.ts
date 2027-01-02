import type { TraceContext } from "../../var-files/trace";
import { statusEffectRemovalText } from "../kernel/observation-text/action";
import type { StatusEffect } from "../kernel/status-effects";
import { appendSelfObservation } from "../observations/direct";
import { appendPublicMessage } from "../persistence/game-messages";
import type { Executor } from "../persistence/rows";

/** 一条效果离场：写公共事件与当事人自述，不写舞台记忆。 */
export async function recordStatusEffectRemoval(
  executor: Executor,
  input: {
    gameId: string;
    stageId: string;
    actor: { id: string; name: string };
    statusEffect: Pick<StatusEffect, "key" | "name">;
    trace?: TraceContext;
  },
): Promise<void> {
  const { gameId, stageId, actor, statusEffect, trace } = input;
  await appendPublicMessage(executor, gameId, null, {
    kind: "status_effect_change",
    stageId,
    targetActorId: actor.id,
    content: `${actor.name}身上的「${statusEffect.name}」消退了。`,
    payload: { statusEffectKey: statusEffect.key, statusEffectChange: "removed" },
  });
  await appendSelfObservation(
    executor,
    gameId,
    stageId,
    actor.id,
    statusEffectRemovalText(statusEffect.name),
    { statusEffectName: statusEffect.name, statusEffectChange: "removed" },
    trace,
  );
}
