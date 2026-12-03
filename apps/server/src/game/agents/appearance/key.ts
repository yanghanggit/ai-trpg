import { createHash } from "node:crypto";

/**
 * 外观快照的输入哈希：键格式版本、渲染器指纹、样式包哈希、渲染后的任务文本。
 *
 * 改模板、守卫、公式、渲染器或内容，key 都会自然变化，不需要人工版本号。
 * 渲染器指纹由实现给：LLM 用工具契约哈希，模板类用模板哈希。
 */
const KEY_VERSION = "appearance:v1";

export function appearanceKey(input: {
  rendererId: string;
  styleHash: string;
  inputMessage: string;
}): string {
  return digest(KEY_VERSION, [input.rendererId, input.styleHash, input.inputMessage]);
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
