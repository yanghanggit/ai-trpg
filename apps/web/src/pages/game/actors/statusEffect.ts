import type { GameView } from "../../../features/games/useGameView";

/** 面板与手牌里的状态效果：投影里观看者那一条。 */
export type ViewerStatusEffect = GameView["viewer"]["statusEffects"][number];

/** 状态效果按 `key` 排，与外观公式一致，不依赖服务端数组顺序。 */
export function sortedStatusEffects(
  statusEffects: readonly ViewerStatusEffect[],
): ViewerStatusEffect[] {
  return [...statusEffects].sort((left, right) =>
    left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
  );
}

/** 属性调整带正负：正数也写「+」，才看得出这是在往上加。 */
export function signed(value: number): string {
  return value > 0 ? `+${value}` : `${value}`;
}

/** 还剩几个自己的回合；`-1` 是永久，`0` 是这一回合过完就散。 */
export function statusEffectTime(duration: number): string {
  if (duration < 0) {
    return "永久";
  }
  return duration === 0 ? "即将消散" : `还剩 ${duration} 回合`;
}
