import type { TraceContext } from "../../var-files/trace";
import { effectRemovalText } from "../kernel/observation-text/action";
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
    effect: Pick<StatusEffect, "key" | "name">;
    trace?: TraceContext;
  },
): Promise<void> {
  const { gameId, stageId, actor, effect, trace } = input;
  await appendPublicMessage(executor, gameId, null, {
    kind: "effect_change",
    stageId,
    targetActorId: actor.id,
    content: `${actor.name}身上的「${effect.name}」消退了。`,
    payload: { effectKey: effect.key, effectChange: "removed" },
  });
  await appendSelfObservation(
    executor,
    gameId,
    stageId,
    actor.id,
    effectRemovalText(effect.name),
    { effectName: effect.name, effectChange: "removed" },
    trace,
  );
}
