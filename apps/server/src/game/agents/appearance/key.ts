import { createHash } from "node:crypto";
import { SUBMIT_APPEARANCE_TOOL_FINGERPRINT } from "./prompt";

/**
 * 外观快照的输入哈希。
 *
 * 参与哈希的四样：键格式版本、工具契约指纹、样式包哈希、渲染后的任务文本。
 * 任务文本已经完整包含 `stylePack` 之外的三个分量（形态、穿戴、情景条件），所以：
 *
 * - 改模板、改守卫、改公式 → 任务文本变 → 新 key；
 * - 改工具描述 → 工具指纹变 → 新 key；
 * - 改内容 → 样式包或任务文本变 → 新 key。
 *
 * 不需要人工维护「提示词版本号」，也不会在发版后把旧文本永久粘住。
 */
const KEY_VERSION = "appearance:v1";

export function appearanceKey(input: { styleHash: string; inputMessage: string }): string {
  return digest(KEY_VERSION, [
    SUBMIT_APPEARANCE_TOOL_FINGERPRINT,
    input.styleHash,
    input.inputMessage,
  ]);
}

/** 样式包的哈希：内容版本一变，旧外观就不再是同一张快照。 */
export function styleHashOf(stylePack: string): string {
  return digest("style:v1", [stylePack]);
}

function digest(prefix: string, parts: readonly string[]): string {
  return createHash("sha256")
    .update([prefix, ...parts].join("\n"))
    .digest("hex");
}
