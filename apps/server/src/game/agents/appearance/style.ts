import type { WorldState } from "../../kernel/world-state";

/**
 * 外观渲染的静态样式包：只由内容层决定，随局冻结。
 *
 * 外观是无状态渲染，不借任何人的记忆，所以它需要一个自己的「宪法」：
 * 战役设定与全局规则决定题材与边界，任务文本只放本次任务的四个量。
 * 它按 `contentVersion` 变化，因此可以作为锁定公式里一个稳定的输入。
 */
export function buildAppearanceStylePrompt(
  world: Pick<WorldState, "name" | "campaignSetting" | "globalRules">,
): string {
  return `# ${world.name} / 外观渲染

你在为这个世界的角色写可见外观：只按给定的形态、穿戴与当前状态合成一段第三人称描写。

## 战役设定

${world.campaignSetting}

## 全局规则

${world.globalRules}`;
}
