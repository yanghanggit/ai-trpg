import type { GameView } from "../features/games/useGameView";

/** 一位在场者此刻的面板读数（`stage.actors[].sheet`）。 */
type Sheet = GameView["stage"]["actors"][number]["sheet"];

/** 三个装备槽：与引擎的 `EQUIPMENT_SLOTS` 同序，展示名照抄。 */
export const equipmentSlots: Sheet["equipmentSlots"] = [
  { key: "weapon", label: "武器" },
  { key: "armor", label: "护甲" },
  { key: "accessory", label: "饰品" },
];

/**
 * fixture 用的面板读数：血量与属性给一组定值，道具留空。剧本要写随身物就在 `items` 上补。
 */
export function sheetFixture(overrides: Partial<Sheet> = {}): Sheet {
  return {
    hp: 20,
    stats: [
      { key: "maxHp", label: "最大生命", value: 20 },
      { key: "strength", label: "力量", value: 8 },
      { key: "wisdom", label: "智慧", value: 6 },
      { key: "agility", label: "敏捷", value: 6 },
    ],
    finals: [
      { key: "damage", label: "伤害", value: 8 },
      { key: "block", label: "格挡", value: 0 },
    ],
    items: [],
    equipmentSlots,
    statusEffects: [],
    concealed: false,
    appearanceStale: false,
    ...overrides,
  };
}

/** 主角在名单里的那一份：与 `viewer` 同一组读数。 */
export function selfSheet(viewer: GameView["viewer"]): Sheet {
  const {
    hp,
    stats,
    finals,
    items,
    equipmentSlots: slots,
    statusEffects,
    concealed,
    appearanceStale,
  } = viewer;
  return {
    hp,
    stats,
    finals,
    items,
    equipmentSlots: slots,
    statusEffects,
    concealed,
    appearanceStale,
  };
}
