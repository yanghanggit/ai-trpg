/** 世界职能宪法的读取入口：内容层定档，建局时随世界存库。 */

import type { FunctionPromptVariant, WorldFunction } from "../kernel/world-function";
import type { WorldState } from "../kernel/world-state";
import type { MemoryOwnerType } from "../memory/types";

/**
 * 取职能宪法；带 `ownerType` 时优先细分口径，缺失回落主宪法；空文本直接报错。
 */
export function worldFunctionPrompt(
  world: WorldState,
  fn: WorldFunction,
  ownerType?: MemoryOwnerType,
): string {
  const variant =
    ownerType === undefined ? undefined : (`${fn}.${ownerType}` as FunctionPromptVariant);
  const prompt =
    (variant === undefined ? undefined : world.functionPrompts[variant]) ??
    world.functionPrompts[fn];
  if (prompt.trim().length === 0) {
    throw new Error(`缺少世界职能宪法: ${world.name} / ${variant ?? fn}`);
  }
  return prompt;
}
