import { resolveAppearance } from "../agents/appearance/form";
import { GameError } from "../errors";
import { type AddressSubject, makeAddressLookup, refOf } from "../kernel/addressing/projection";
import { signatureSeqOf } from "../kernel/addressing/refs";
import { MEMORY_KINDS } from "../memory/kinds";
import { buildActorOpeningObservation } from "../memory/prompts";
import { appendMemoryMessages, loadAgentMemory } from "../memory/store";
import type { Executor } from "../persistence/rows";
import type { World } from "../world-definition/types";
import type { OpeningActorRef } from "./types";

/**
 * 开局观察：第 0 刻的所在与同舞台名单，写进每个 actor 自己的记忆。
 *
 * 名单按观察者称呼渲染：有称呼写称呼，没有写未命名者与外观。
 */
export async function bindOpeningObservations(
  tx: Executor,
  input: {
    gameId: string;
    world: World;
    actorRefs: Map<string, OpeningActorRef>;
  },
): Promise<void> {
  const { gameId, world, actorRefs } = input;
  const namesByObserver = new Map<string, Map<string, string>>();
  for (const binding of world.signatureNames ?? []) {
    const names = namesByObserver.get(binding.observer) ?? new Map<string, string>();
    names.set(binding.subject, binding.name);
    namesByObserver.set(binding.observer, names);
  }

  for (const actor of world.actors) {
    const ref = actorRefs.get(actor.key);
    const stage = world.stages.find((candidate) => candidate.key === actor.stageKey);
    if (!ref || !stage) {
      throw new GameError("invalid_state", `actor 缺少开局引用或舞台: ${actor.key}`);
    }
    const others = world.actors.filter(
      (other) =>
        other.key !== actor.key && other.stageKey === actor.stageKey && other.concealed !== true,
    );

    // 称呼按观察者自己的绑定；其余退回未命名者。
    const subjects = new Map<string, AddressSubject>();
    const listed: OpeningActorRef[] = [];
    for (const other of others) {
      const otherRef = actorRefs.get(other.key);
      if (!otherRef) {
        throw new GameError("invalid_state", `actor 缺少开局引用: ${other.key}`);
      }
      subjects.set(otherRef.actorId, {
        signatureId: otherRef.signatureId,
        signatureSeq: signatureSeqOf(otherRef.signatureSeq),
        appearance: resolveAppearance(other.signature),
      });
      listed.push(otherRef);
    }
    const boundNames = namesByObserver.get(actor.key) ?? new Map<string, string>();
    const names = new Map<string, string>();
    for (const [subjectKey, name] of boundNames) {
      const subjectRef = actorRefs.get(subjectKey);
      if (subjectRef) {
        names.set(subjectRef.signatureId, name);
      }
    }
    const address = makeAddressLookup(names, subjects, [actor.name]);
    const roster = listed.map((other) => refOf(address(other.actorId)));

    const memory = await loadAgentMemory(tx, gameId, "actor", ref.actorId);
    if (!memory) {
      throw new GameError("invalid_state", `actor 缺少 memory: ${actor.name}`);
    }
    await appendMemoryMessages(
      tx,
      memory.row.id,
      [
        {
          type: "human",
          content: buildActorOpeningObservation({
            stageName: stage.name,
            others: roster,
            statusEffects: actor.statusEffects ?? [],
          }),
          metadata: { kind: MEMORY_KINDS.actorOpeningObservation },
        },
      ],
      { at: 0 },
    );
  }
}
