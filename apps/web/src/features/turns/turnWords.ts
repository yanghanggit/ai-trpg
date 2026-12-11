import type { DraftMove, DraftPickup } from "./turnDraft";

/**
 * 攒下的那一趟怎么说：画布与浮窗说「通着 / 封着」（`pages/game/stage/passageWords.ts`），
 * 这里说「去哪儿」。
 */

/** 目的地，不是卡槽；那头还没名字时就写编号。 */
export function moveLabel(move: DraftMove): string {
  return `去 ${move.name ?? move.ref}`;
}

/** 从哪扇门出去（键上的第二段）。 */
export function moveRoute(move: DraftMove): string {
  return `从${move.anchorLabel}出去`;
}

/** 悬停说明：同一件事。收本回合的那一句由 `describePlan` 统一加在末尾。 */
export function moveHint(move: DraftMove): string {
  return `${moveRoute(move)}，走到${move.name ?? move.ref}`;
}

/** 拾起哪一件：键上的那一段。 */
export function pickupLabel(pickup: DraftPickup): string {
  return `拾起 ${pickup.item}`;
}

/** 从哪张交互点上拾起。 */
export function pickupHint(pickup: DraftPickup): string {
  return `从${pickup.anchor}上拾起${pickup.item}，放进背包`;
}

/** 宣告那一句：键上的那一段。 */
export function announceLabel(): string {
  return "宣告";
}

/** 说给谁听：这一舞台上的人，不指名。 */
export function announceHint(): string {
  return "向这一舞台上的人公开说一句";
}
