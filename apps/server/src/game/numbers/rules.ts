/**
 * 玩法规则开关：改「哪个属性影响什么」只动这里。
 *
 * 换算实现见 `combat.ts` / `ordering.ts`；关掉规则时换算与其对外表述同步退化。
 */
export const GAMEPLAY_RULES = {
  /** 力量是否计入攻击力。 */
  strengthAddsToAttack: true,
  /** 行动顺位是否按敏捷排。 */
  actionOrderByAgility: true,
} as const;

/** 可覆盖的规则表；测试按需覆盖单条。 */
export type GameplayRules = { readonly [Key in keyof typeof GAMEPLAY_RULES]: boolean };
