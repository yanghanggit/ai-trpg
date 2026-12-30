import type { ActorWithStage } from "../../actor-state/locate";
import type { GameStateSlice } from "../../kernel/game-state";
import type { IdentityBinding } from "../../kernel/plan/actor";

/** 同名不阻止，只在本回合结果里提醒冲突；重名时展示退回未命名者，各自保留目标序号。 */
export function describeNameCollision(input: {
  state: GameStateSlice;
  current: ActorWithStage;
  /** 本回合已经记下的称呼，用来发现同一批次内的重名。 */
  pending: readonly IdentityBinding[];
  binding: IdentityBinding;
}): string {
  const { state, current, pending, binding } = input;
  const observerNames = new Map(
    state.signatureNames
      .filter((row) => row.observerActorId === current.actor.id)
      .map((row) => [row.signatureId, row.name] as const),
  );
  const seqToActor = new Map(
    current.stage.actors.map((actor) => [actor.signature.seq, actor] as const),
  );
  const target = seqToActor.get(binding.targetSignatureSeq);
  const clashes: string[] = [];
  if (binding.name === current.actor.name) {
    clashes.push(`「${binding.name}」是你自己的真名`);
  }
  for (const actor of current.stage.actors) {
    if (actor.id === target?.id || actor.id === current.actor.id) {
      continue;
    }
    if (observerNames.get(actor.signature.id) === binding.name) {
      clashes.push(`目标序号 ${actor.signature.seq}`);
    }
  }
  for (const item of pending) {
    if (item.targetSignatureSeq !== binding.targetSignatureSeq && item.name === binding.name) {
      clashes.push(`目标序号 ${item.targetSignatureSeq}`);
    }
  }
  if (clashes.length === 0) {
    return "";
  }
  const who = [...new Set(clashes)].join("、");
  return `\n注意：${who} 也叫「${binding.name}」。同名会让展示称呼退回“未命名者”，行动时填各自的目标序号；想让称呼唯一就给其中一个换个称呼。`;
}
