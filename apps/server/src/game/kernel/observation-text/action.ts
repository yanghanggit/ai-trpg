import { MEMORY_KINDS } from "../../memory/kinds";
import { type Address, mentionOf } from "../addressing/projection";
import type { ObservationView } from "./types";

/**
 * 不带数值的舞台级观察：进入舞台、舞台自身变化、外观变化。
 *
 * 它们的共同点是没有「当事人视角」——观察者是谁不影响措词，所以只需要舞台 id。
 */

/** 环境观察：进入舞台、舞台自身变化这类没有当事人视角的事实。 */
export function renderEnvironmentChange(content: string, stageId: string): ObservationView {
  return { content, metadata: { kind: MEMORY_KINDS.environmentObservation, stageId } };
}

/** 可见行动观察：旁观者只知道舞台里发生了什么，不带数值。 */
export function renderAction(content: string, stageId: string): ObservationView {
  return { content, metadata: { kind: MEMORY_KINDS.actionObservation, stageId } };
}

/**
 * 状态变化的自述：当事人视角，被施予与再被施予各一句。
 *
 * 这条事实没有旁人版本——旁人看得见的只有外观，那走外观变化那条路。
 */
export function statusEffectChangeText(
  statusEffectName: string,
  content: string,
  change: "added" | "refreshed",
): string {
  const verb =
    change === "added"
      ? `你身上多了「${statusEffectName}」`
      : `你身上的「${statusEffectName}」又续上了`;
  return `# 状态变化\n${verb}：${content}`;
}

/**
 * 外观变化的两面：自己看是「你」，旁人看是观察者相对的引用。
 *
 * 外观本身在提交时已过世界面守卫，不含名字；这里只换主语。
 */
/** 效果离场时的自述：只说这条事实，不带被移除效果的规则文本。 */
export function statusEffectRemovalText(statusEffectName: string): string {
  return `# 状态变化\n你身上没了「${statusEffectName}」。`;
}

export function appearanceChangeText(subject: string, appearance: string): string {
  return `# 舞台动态\n${subject}的可见外观变了：\n${appearance}`;
}

/**
 * 外观变化观察：句子只给观察者视角的引用，新外观另起一行。
 *
 * 没有名字的观察者只会看到“未命名者”。
 */
export function renderAppearanceChange(
  address: Address,
  appearance: string,
  stageId: string,
): ObservationView {
  return renderAction(appearanceChangeText(mentionOf(address), appearance), stageId);
}
