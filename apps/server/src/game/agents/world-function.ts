/** 世界职能宪法的读取入口：内容层定档，建局时随世界存库。 */

import type { FunctionPromptKey, WorldFunction } from "../kernel/world-function";
import type { WorldState } from "../kernel/world-state";
import type { MemoryOwnerType } from "../memory/types";

/**
 * 取职能宪法；压缩必须按记忆主体取对应那一份，缺失即报错，不做回落。
 */
export function worldFunctionPrompt(
  world: WorldState,
  fn: "compact",
  ownerType: MemoryOwnerType,
): string;
export function worldFunctionPrompt(
  world: WorldState,
  fn: Exclude<WorldFunction, "compact">,
): string;
export function worldFunctionPrompt(
  world: WorldState,
  fn: WorldFunction,
  ownerType?: MemoryOwnerType,
): string {
  if (fn === "compact" && ownerType === undefined) {
    throw new Error(`缺少世界职能宪法: ${world.name} / compact.<主体>`);
  }
  const key: FunctionPromptKey = fn === "compact" ? `compact.${ownerType as MemoryOwnerType}` : fn;
  const prompt = world.functionPrompts[key];
  if (typeof prompt !== "string" || prompt.trim().length === 0) {
    throw new Error(`缺少世界职能宪法: ${world.name} / ${key}`);
  }
  return prompt;
}
