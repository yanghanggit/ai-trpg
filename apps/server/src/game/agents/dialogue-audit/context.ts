import { isDialogueKind } from "../../actions";
import type {
  ActorAction,
  AnnounceAction,
  CallAction,
  SayAction,
  WhisperAction,
} from "../../kernel/actor-action";
import type { ActorState } from "../../kernel/actor-state";
import type { GameStateSlice } from "../../kernel/game-state";
import type { DialogueContext } from "./types";

/**
 * 玩家入口的适配：哪一条动作需要审核，审核之前要准备什么上下文。
 *
 * 审核器不认识动作计划，只认识一句台词与它的来处；这两件事在这里翻译一次，
 * 其余地方不再重复判断「哪些动作算对话」。
 */

export function isDialogueAction(
  action: ActorAction,
): action is SayAction | WhisperAction | AnnounceAction | CallAction {
  return isDialogueKind(action.kind);
}

/** 供玩家入口使用的上下文构造：一个回合里要审的对话动作全部在这里，按落账顺序。 */
export function dialogueContextFor(input: {
  state: GameStateSlice;
  actor: ActorState;
  stageName: string;
  lines: readonly {
    action: SayAction | WhisperAction | AnnounceAction | CallAction;
    targetActorId?: string | null;
  }[];
}): DialogueContext {
  const { state, actor, stageName, lines } = input;
  return {
    gameId: state.game.id,
    playerId: state.player.id,
    actorId: actor.id,
    actorName: actor.name,
    stageName,
    world: state.world,
    lines: lines.map(({ action, targetActorId }) => ({
      actionKind: action.kind,
      message: action.message,
      ...(targetActorId === undefined ? {} : { targetActorId }),
    })),
  };
}
