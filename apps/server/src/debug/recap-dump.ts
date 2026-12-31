/**
 * 开发期本局回顾导出。
 *
 * recap agent 本身只读；CLI 在拿到结果后把回顾写到 `var/recaps/<user>/<gameSlug>/`，
 * 便于设计者直接阅读与比较。目录内容被 gitignore。
 */

import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { varRoot } from "../paths";
import { safeFileName, timestampName } from "./prompt-dump";

export const RECAPS_DIR_ENV = "RECAPS_DIR";

export type RecapDumpInput = {
  user: string;
  gameName: string;
  gameSlug: string;
  gameStatus: string;
  contentVersion: string;
  version: number;
  recap: string;
  iterations?: number;
  memoriesRead?: readonly string[];
  eventsRead?: boolean;
  now?: Date;
};

/** 导出根目录：`RECAPS_DIR` > `<repo>/var/recaps`。 */
export function recapsRoot(root?: string): string {
  if (root !== undefined) {
    return join(root);
  }
  const overridden = process.env[RECAPS_DIR_ENV]?.trim();
  if (overridden) {
    return join(overridden);
  }
  return join(varRoot(), "recaps");
}

function uniqueFile(root: string, base: string): string {
  let candidate = `${base}.md`;
  let index = 2;
  while (existsSync(join(root, candidate))) {
    candidate = `${base}_${index}.md`;
    index += 1;
  }
  return candidate;
}

function recapMarkdown(input: RecapDumpInput): string {
  const generatedAt = (input.now ?? new Date()).toISOString();
  const memories = input.memoriesRead ?? [];
  return `# ${input.gameName} · 本局回顾

- slug: ${input.gameSlug}
- 状态: ${input.gameStatus}
- 内容版本: ${input.contentVersion}
- 游戏版本: ${input.version}
- 生成时间: ${generatedAt}
- agent 迭代数: ${input.iterations ?? "-"}
- 读取记忆: ${memories.length}
- 读取事件流: ${input.eventsRead === true ? "是" : "否"}

## 读取的记忆

${memories.length > 0 ? memories.map((item) => `- ${item}`).join("\n") : "- 无"}

---

${input.recap.trim()}
`;
}

/** 写入失败时抛错，由调用方决定是否降级。 */
export async function dumpRecap(
  input: RecapDumpInput,
  options: { root?: string } = {},
): Promise<string> {
  const dir = join(
    recapsRoot(options.root),
    safeFileName(input.user),
    safeFileName(input.gameSlug),
  );
  await mkdir(dir, { recursive: true });
  const now = input.now ?? new Date();
  const path = join(dir, uniqueFile(dir, timestampName(now)));
  await writeFile(path, recapMarkdown(input), "utf8");
  return path;
}
