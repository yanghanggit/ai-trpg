import type { Database } from "../../../db/pool";
import { findActorByName } from "../../actor-state/locate";
import { GameError } from "../../errors";
import { getGameStateSlice } from "../../game-state";
import type { ActorState } from "../../kernel/actor-state";
import type { GameStateSlice } from "../../kernel/game-state";
import type { AppearanceVisibleState } from "../../kernel/item-kinds";
import type { StageState } from "../../kernel/stage-state";
import { styleHashOf } from "./key";
import { buildAppearanceFormula } from "./prompt";
import { buildAppearanceStylePrompt } from "./style";
import type { AppearanceRenderInput } from "./types";

/** 一次外观渲染要读的全部东西：状态切片与结构输入。 */
export type AppearanceSubject = {
  state: GameStateSlice;
  actor: ActorState;
  stage: StageState;
  /** 可直接交给渲染器的结构输入；key 取决于渲染器，不在里面。 */
  input: AppearanceRenderInput;
};

/** 从状态装配锁定公式的输入；调用方给「谁」与动态那一格从哪来。 */
export async function loadAppearanceSubject(
  db: Database,
  gameRef: string,
  actorRef: string,
  visibleState: AppearanceVisibleState,
): Promise<AppearanceSubject> {
  const state = await getGameStateSlice(db, gameRef);
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  const { actor, stage } = findActorByName(state, actorRef);
  const stylePack = buildAppearanceStylePrompt(state.world);
  const styleHash = styleHashOf(stylePack);
  const formula = buildAppearanceFormula(actor, visibleState);
  return { state, actor, stage, input: { stylePack, styleHash, ...formula } };
}
