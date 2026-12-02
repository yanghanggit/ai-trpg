import type { Database } from "../../../db/pool";
import { findActorByName } from "../../actor-state";
import { GameError } from "../../errors";
import { getGameStateSlice } from "../../game-state";
import type {
  ActorState,
  AppearanceWornItem,
  GameStateSlice,
  StageState,
} from "../../kernel/types";
import { appearanceKey, styleHashOf } from "./key";
import { buildAppearanceInput } from "./prompt";
import { buildAppearanceStylePrompt } from "./style";

/**
 * 一次外观渲染要读的全部东西。
 *
 * 与旁路不同，这里没有记忆：外观是锁定公式 `f(stylePack, form, worn[], conditions)`
 * 的产物，输入全部来自状态切片。`key` 是这四项的哈希，命中即不需要重算。
 */
export type AppearanceSubject = {
  state: GameStateSlice;
  actor: ActorState;
  stage: StageState;
  /** 这一轮的静态样式包；内容层变化会改变它。 */
  stylePack: string;
  styleHash: string;
  inputMessage: string;
  worn: AppearanceWornItem[];
  key: string;
};

/**
 * 从状态里装配锁定公式的输入。
 *
 * 调用方只给「谁」；形态、穿戴与情景条件都由状态提供，任务文本按同一套模板渲染。
 * 这样 key 与输入的关系是结构性的，不靠调用方自觉。
 */
export async function loadAppearanceSubject(
  db: Database,
  gameRef: string,
  actorRef: string,
): Promise<AppearanceSubject> {
  const state = await getGameStateSlice(db, gameRef);
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  const { actor, stage } = findActorByName(state, actorRef);
  const stylePack = buildAppearanceStylePrompt(state.world);
  const styleHash = styleHashOf(stylePack);
  const input = buildAppearanceInput(actor, actor.conditions);
  return {
    state,
    actor,
    stage,
    stylePack,
    styleHash,
    inputMessage: input.inputMessage,
    worn: input.worn,
    key: appearanceKey({ styleHash, inputMessage: input.inputMessage }),
  };
}
