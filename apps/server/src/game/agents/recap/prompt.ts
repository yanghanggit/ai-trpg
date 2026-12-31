import type { WorldState } from "../../kernel/world-state";
import { worldFunctionPrompt } from "../world-function";
import { RECAP_TOOL_NAMES } from "./tool-names";

/** 一次回顾请求的结构化输入：本局标识与实体数量；事实经工具读取。 */
export type RecapInput = {
  game: {
    name: string;
    slug: string;
    status: string;
    contentVersion: string;
    version: number;
  };
  memoryCount: number;
};

/** 本局回顾的宪法：建局时装配好的完整文本。 */
export function buildRecapSystemPrompt(world: WorldState): string {
  return worldFunctionPrompt(world, "recap");
}

/** 通用回顾任务提示词：只消费结构化通用输入，不含内容口径。 */
export function buildRecapInput(input: RecapInput): string {
  return `# 本局回顾任务

## 本局

- 游戏：${input.game.name}
- slug：${input.game.slug}
- 状态：${input.game.status}
- 内容版本：${input.game.contentVersion}
- 版本号：${input.game.version}
- 实体记忆数：${input.memoryCount}

先调用 ${RECAP_TOOL_NAMES.listMemories} 查看实体清单，再读取全部实体记忆与事件流，最后调用 ${RECAP_TOOL_NAMES.submit} 提交回顾正文。`;
}
