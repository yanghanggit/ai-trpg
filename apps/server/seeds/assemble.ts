import type { World } from "../src/game/world-definition/types";
import { GLOBAL_RULES } from "./global-rules";
import {
  renderFunctionPrompts,
  type WorldFunctionSource,
  type WorldFunctions,
} from "./world-function-prompts";
import { WORLD_FUNCTIONS } from "./world-functions";

/**
 * 世界前提：同一内容家族剧本共用的题材、边界与生成约束。
 * 世界职能口径在 `./world-functions/` 共享，需要的覆盖项由剧本按条提供。
 */
export type WorldPremiseSource = {
  worldPremise: string;
};

/**
 * 一个剧本 = 世界前提下的一段故事切片。
 *
 * 它**不能**写 `worldPremise` / `globalRules` / `functionPrompts`：世界前提由调用方传入，
 * 全局规则由引擎补齐，职能宪法由 `assembleWorld` 用同一来源渲染。
 */
export type Script = Omit<World, "worldPremise" | "globalRules" | "functionPrompts"> & {
  /**
   * 按职能覆盖共享口径的扩展点：省略项继续使用 `WORLD_FUNCTIONS`。
   * 内置剧本暂不覆盖，留作特殊题材单独设防时按条传入。
   */
  functionSpecs?: Partial<WorldFunctions>;
};

/** 用同一份世界前提与全局规则装配剧本并渲染职能宪法。 */
export function assembleWorld(source: WorldPremiseSource, script: Script): World {
  const { functionSpecs, ...rest } = script;
  const worldPremise = source.worldPremise;
  const globalRules = GLOBAL_RULES;
  const specs: WorldFunctions = { ...WORLD_FUNCTIONS, ...functionSpecs };
  const functionSource: WorldFunctionSource = { worldPremise, globalRules };
  return {
    ...rest,
    worldPremise,
    globalRules,
    functionPrompts: renderFunctionPrompts(specs, functionSource),
  };
}
