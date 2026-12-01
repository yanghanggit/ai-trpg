import type { GameView } from "../../features/games/useGameView";

/**
 * 三个装备槽：与引擎的 `EQUIPMENT_SLOTS` 同序。
 *
 * 真实响应里由服务端下发（槽位枚举值 + 展示名），fixture 只是把同一份抄一份静态表——
 * 客户端从不自己翻译枚举，这里也一样，展示名照抄。
 */
export const equipmentSlots: GameView["viewer"]["equipmentSlots"] = [
  { key: "weapon", label: "武器" },
  { key: "armor", label: "护甲" },
  { key: "accessory", label: "饰品" },
];
