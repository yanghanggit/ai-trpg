import assert from "node:assert/strict";
import { GameError } from "../errors";
import type { SignatureSeq } from "../kernel/addressing";
import type { ActorState, GameStateSlice, StageState } from "../kernel/types";

/**
 * actor 的状态层定位：把引用解析成 `ActorState`（连同他所在的舞台）。
 *
 * 与行级读写（`persistence/actors.ts`）分开：这里只看已装载的状态，不碰数据库。
 * 包里两件事：这里认「哪一个 actor」，`visit.ts` 记「他去过哪些舞台」。
 *
 * 检索只保留两种语义入口：真名（这里）与签名序号（这里和 `lookup/`）。
 * id 是控制面的稳定身份，不作为 actor-facing 的检索键——只有 `stageOfActor`
 * 与控制面的 actorRef 入口走它；玩家动作目标用结构化签名序号。
 */

/** actor 与它所在舞台：定位的结果总是成对出现，免得调用方再查一次。 */
export type ActorWithStage = {
  actor: ActorState;
  stage: StageState;
};

export function allActors(state: GameStateSlice): ActorWithStage[] {
  return state.world.stages.flatMap((stage) => stage.actors.map((actor) => ({ actor, stage })));
}

/**
 * 主角：内容里指认的那个 actor（设计上的主角，也是叙事主角）。
 *
 * 内容校验保证恰好一个；这里对运行时状态再断言一次。
 */
export function defaultPlayerActor(state: GameStateSlice): ActorWithStage {
  const matches = allActors(state).filter(({ actor }) => actor.isDefaultPlayerActor);
  if (matches.length !== 1) {
    throw new GameError("invalid_state", `世界必须恰好有一个主角，现在是 ${matches.length} 个`);
  }
  const [match] = matches;
  assert(match, "主角定位结果为空");
  return match;
}

/** 按真名定位；重名直接拒绝，不退回 id 或目标序号。 */
export function findActorByName(state: GameStateSlice, name: string): ActorWithStage {
  const matches = allActors(state).filter(({ actor }) => actor.name === name);
  if (matches.length === 0) {
    throw new GameError("not_found", `actor 不存在: ${name}`);
  }
  if (matches.length > 1) {
    throw new GameError("invalid_action", `actor 名称不唯一: ${name}`);
  }
  const [match] = matches;
  assert(match, `actor 定位结果为空: ${name}`);
  return match;
}

/** 按签名序号定位。 */
export function findActorBySignatureSeq(state: GameStateSlice, seq: SignatureSeq): ActorWithStage {
  const matches = allActors(state).filter(({ actor }) => actor.signature.seq === seq);
  if (matches.length === 0) {
    throw new GameError("not_found", `世界内没有这个目标序号: ${seq}`);
  }
  if (matches.length > 1) {
    throw new GameError("invalid_state", `签名序号不唯一: ${seq}`);
  }
  const [match] = matches;
  assert(match, `签名定位结果为空: ${seq}`);
  return match;
}

/** 从 actor 定位他所在的舞台；同一 actor 出现在两个舞台是状态错误。 */
export function stageOfActor(state: GameStateSlice, actorId: string): ActorWithStage {
  const matches = allActors(state).filter(({ actor }) => actor.id === actorId);
  if (matches.length === 0) {
    throw new GameError("invalid_state", `actor 不属于任何舞台: ${actorId}`);
  }
  if (matches.length > 1) {
    throw new GameError("invalid_state", `actor 同时出现在多个舞台: ${actorId}`);
  }
  const [match] = matches;
  assert(match, `actor 舞台定位结果为空: ${actorId}`);
  return match;
}

/** 控制面解析：actor id 或真名，不解析序号。 */
export function findActorByRef(state: GameStateSlice, ref: string): ActorState {
  const value = ref.trim();
  const byId = allActors(state).filter(({ actor }) => actor.id === value);
  if (byId.length === 1 && byId[0]) {
    return byId[0].actor;
  }
  return findActorByName(state, value).actor;
}
