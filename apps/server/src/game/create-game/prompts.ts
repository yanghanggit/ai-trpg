import { FUNCTION_PROMPT_KEYS } from "../kernel/world-function";
import type { World } from "../world-definition/types";
import type { PromptDump } from "./types";

/**
 * 建局时导出的 system prompt 清单；只取已定档的那份，不再重算。
 *
 * 世界职能宪法在解析内容时已经生成，这里只是按职能挑出文件名。
 */

/** 文件名沿用职能的中文短名之外的习惯写法：dialogueAudit 落到 dialogue-audit。 */
function dumpFileName(fn: string): string {
  return fn === "dialogueAudit" ? "dialogue-audit" : fn;
}

/** 世界职能宪法在建局前已定档，导出按宪法键顺序取对应那一份。 */
export function buildFunctionPromptDumps(world: World): PromptDump[] {
  return FUNCTION_PROMPT_KEYS.map((key) => ({
    name: dumpFileName(key),
    prompt: world.functionPrompts[key],
  }));
}
