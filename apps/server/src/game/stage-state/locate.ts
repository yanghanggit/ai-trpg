import assert from "node:assert/strict";
import { GameError } from "../errors";
import type { GameStateSlice } from "../kernel/game-state";
import { locateUnique } from "../kernel/identity-locate";
import type { StageState } from "../kernel/stage-state";

/**
 * 舞台的状态层定位：按身份层取 `StageState`。
 *
 * `id` / `key` / `seq` / `name` 是同一舞台的不同身份层；各入口并存，上层按目标语义选用。
 * `findStage` 是控制面入口（id 与真名都认），`resolveStageName` 是 actor-facing 的真名入口；
 * 真名知识有边界，不能用 id 或序号替代，否则站位会倒过来变成地名知识。
 * 与行级读写（`persistence/stages.ts`）分开：这里只看已装载的状态，不碰数据库。
 */

/**
 * 按舞台真名定位：序号与 id 一律不算名字。
 *
 * 「能指名」是种权利而不是便利，所以解析失败不抛错，而是把原因交给调用方回话：
 * 问路要把「认不出这个名字」当成一次回忆的结论，而不是一次异常。
 */
export type StageNameResolution =
  | { ok: true; stage: StageState }
  | { ok: false; reason: "empty" | "unknown_stage" | "ambiguous" };

export function resolveStageName(state: GameStateSlice, ref: string): StageNameResolution {
  const name = ref.trim();
  if (name.length === 0) {
    return { ok: false, reason: "empty" };
  }
  const matches = state.world.stages.filter((stage) => stage.name === name);
  if (matches.length === 0) {
    return { ok: false, reason: "unknown_stage" };
  }
  if (matches.length > 1) {
    return { ok: false, reason: "ambiguous" };
  }
  const [match] = matches;
  assert(match, `舞台定位结果为空: ${name}`);
  return { ok: true, stage: match };
}

/** 按舞台 id 定位。 */
export function findStageById(state: GameStateSlice, id: string): StageState {
  return locateUnique(state.world.stages, (stage) => stage.id === id, {
    missing: `舞台不存在: ${id}`,
    ambiguous: `舞台 id 不唯一: ${id}`,
  });
}

/** 按舞台内容 key 定位；key 只在 world 内唯一。 */
export function findStageByKey(state: GameStateSlice, key: string): StageState {
  return locateUnique(state.world.stages, (stage) => stage.key === key, {
    missing: `舞台不存在: ${key}`,
    ambiguous: `舞台 key 不唯一: ${key}`,
  });
}

/** 按舞台实体序号定位；协议舞台目标同样使用 `seq`。 */
export function findStageBySeq(state: GameStateSlice, seq: number): StageState {
  return locateUnique(state.world.stages, (stage) => stage.seq === seq, {
    missing: `舞台不存在: ${seq}`,
    ambiguous: `舞台序号不唯一: ${seq}`,
  });
}

/** 控制面定位：id 或真名都接受；名字重复时提示改用 id。 */
export function findStage(state: GameStateSlice, ref: string): StageState {
  const matches = state.world.stages.filter((stage) => stage.id === ref || stage.name === ref);
  if (matches.length === 0) {
    throw new GameError("not_found", `舞台不存在: ${ref}`);
  }
  if (matches.length > 1) {
    throw new GameError("invalid_action", `舞台名称不唯一，请使用 id: ${ref}`);
  }
  const [match] = matches;
  assert(match, `舞台定位结果为空: ${ref}`);
  return match;
}

/** 名字精确匹配；查不到返回 undefined，供「可能没有这个舞台」的只读用途。 */
export function findStageByName(state: GameStateSlice, name: string): StageState | undefined {
  return state.world.stages.find((stage) => stage.name === name);
}
