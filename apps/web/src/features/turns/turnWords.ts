import { stageContainerLabel } from "../games/stageContainer";
import { stageTargetLabel } from "../games/stageName";
import type { DraftDialogue, DraftMove, DraftPickup } from "./turnDraft";

/**
 * 攒下的那一趟怎么说：画布与浮窗说「通着 / 封着」（`pages/game/stage/passageWords.ts`），
 * 这里说「去哪儿」。
 */

/** 目的地，不是卡槽；那头还没名字时写展示占位，调试真名由调用方给。 */
export function moveLabel(move: DraftMove, trueName: string | null = null): string {
  return `去 ${stageTargetLabel(move, trueName)}`;
}

/** 从哪扇门出去（键上的第二段）。 */
export function moveRoute(move: DraftMove): string {
  return `从${move.gateName}出去`;
}

/** 悬停说明：同一件事。收本回合的那一句由 `describePlan` 统一加在末尾。 */
export function moveHint(move: DraftMove, trueName: string | null = null): string {
  return `${moveRoute(move)}，走到${stageTargetLabel(move, trueName)}`;
}

/** 拾起哪一件：键上的那一段。 */
export function pickupLabel(pickup: DraftPickup): string {
  return `拾起 ${pickup.itemName}`;
}

/** 从哪个容器（区域或通路）上拾起。 */
export function pickupHint(pickup: DraftPickup): string {
  return `从${stageContainerLabel(pickup.containerKind, pickup.containerName)}上拾起${pickup.itemName}，放进随身道具里`;
}

/** 宣告那一句：键上的那一段。 */
export function announceLabel(): string {
  return "宣告";
}

/** 说给谁听：这一舞台上的人，不指名。 */
export function announceHint(): string {
  return "向这一舞台上的人公开说一句";
}

export function emanateLabel(): string {
  return "发出";
}

export function emanateHint(): string {
  return "向这一舞台发出一次无语言语义的表示";
}

/** 对话那一句：键上的那一段。 */
export function dialogueLabel(dialogue: DraftDialogue): string {
  return dialogue.kind === "say" ? "说话" : "耳语";
}

/** 这一句写了什么：放下还没写就说「还没写」。 */
export function dialogueText(dialogue: DraftDialogue): string {
  return dialogue.message.trim() === "" ? "还没写" : dialogue.message.trim();
}

/** 说给谁听：公开的，还是只有那一个人。 */
export function dialogueHint(dialogue: DraftDialogue): string {
  return dialogue.kind === "say"
    ? "对这个人说一句，这一舞台上的人都听得见"
    : "对这个人说一句，只有他听得见";
}
