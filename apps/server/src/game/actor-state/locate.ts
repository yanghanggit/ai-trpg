import assert from "node:assert/strict";
import { GameError } from "../errors";
import type { ActorState } from "../kernel/actor-state";
import type { SignatureSeq } from "../kernel/addressing/refs";
import type { GameStateSlice } from "../kernel/game-state";
import { locateUnique } from "../kernel/identity-locate";
import type { StageState } from "../kernel/stage-state";

/**
 * actor 的状态层定位：按身份层或目标序号取 `ActorState`（连同所在舞台）。
 *
 * `id` / `key` / `seq` / `name` 是实体身份的不同层，`signatureSeq` 是观察者相对的目标序号；
 * 各入口并存，上层按目标语义选用。`seq` 是 actor 自己的实体序号，不等于签名的 `signatureSeq`。
 * 与行级读写（`persistence/actors.ts`）分开：这里只看已装载的状态，不碰数据库。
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
 * 默认可控角色：内容指定建局时默认绑定给玩家端的 actor。
 *
 * 内容校验保证恰好一个；这里对运行时状态再断言一次。
 */
export function defaultPlayerActor(state: GameStateSlice): ActorWithStage {
  const matches = allActors(state).filter(({ actor }) => actor.isDefaultPlayerActor);
  if (matches.length !== 1) {
    throw new GameError(
      "invalid_state",
      `世界必须恰好有一个默认可控角色，现在是 ${matches.length} 个`,
    );
  }
  const [match] = matches;
  assert(match, "默认可控角色定位结果为空");
  return match;
}

/** 按 actor id 定位。 */
export function findActorById(state: GameStateSlice, id: string): ActorWithStage {
  return locateUnique(allActors(state), ({ actor }) => actor.id === id, {
    missing: `actor 不存在: ${id}`,
    ambiguous: `actor id 不唯一: ${id}`,
  });
}

/** 按内容 key 定位 actor。 */
export function findActorByKey(state: GameStateSlice, key: string): ActorWithStage {
  return locateUnique(allActors(state), ({ actor }) => actor.key === key, {
    missing: `actor 不存在: ${key}`,
    ambiguous: `actor key 不唯一: ${key}`,
  });
}

/** 按 actor 实体序号定位；观察者目标的签名序号用 `findActorBySignatureSeq`。 */
export function findActorBySeq(state: GameStateSlice, seq: number): ActorWithStage {
  return locateUnique(allActors(state), ({ actor }) => actor.seq === seq, {
    missing: `actor 不存在: ${seq}`,
    ambiguous: `actor 序号不唯一: ${seq}`,
  });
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

/** 按当前签名的目标序号定位；角色面向观察者的目标引用用它。 */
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
