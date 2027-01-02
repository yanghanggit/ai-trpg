/**
 * 角色与道具共用的属性容器：只放恒定配置，不放运行时状态（当前生命是 `ActorState.hp`）。
 *
 * 计算与存储整块进出；只有渲染给模型的文本与界面投影才按字段展开。
 *
 * 增删字段：先归入 `SOURCE_STAT_KEYS` 或 `FINAL_STAT_KEYS`，再补 `STAT_LABELS`、
 * `statsSchema`、`EMPTY_STATS`、`toStats`；漏改会编译失败。
 *
 * 字段怎么读归 `./rule-slots/` 与 `docs/attributes.md`；`wisdom` 目前无读点。
 */

/** 角色拥有、可由内容写进角色（或作为穿戴加成）的字段。 */
const SOURCE_STAT_KEYS = ["maxHp", "strength", "wisdom", "agility"] as const;

/** 终值字段：角色本体与道具都可声明，结算期统一核算。 */
const FINAL_STAT_KEYS = ["damage", "block"] as const;

/** 属性顺序，只读渲染（prompt、面板）按此列字段。 */
const STAT_KEYS = [...SOURCE_STAT_KEYS, ...FINAL_STAT_KEYS] as const;

export { FINAL_STAT_KEYS, SOURCE_STAT_KEYS, STAT_KEYS };

export type StatKey = (typeof STAT_KEYS)[number];
export type SourceStatKey = (typeof SOURCE_STAT_KEYS)[number];
export type FinalStatKey = (typeof FINAL_STAT_KEYS)[number];
export type Stats = Record<StatKey, number>;

/** 属性的中文名；面向 agent 的渲染与工具契约只从这里取。 */
export const STAT_LABELS: Record<StatKey, string> = {
  maxHp: "最大生命",
  strength: "力量",
  wisdom: "智慧",
  agility: "敏捷",
  damage: "伤害",
  block: "格挡",
};

/** 全 0 属性；`addStats` 与归一化的起点。 */
export const EMPTY_STATS: Stats = {
  maxHp: 0,
  strength: 0,
  wisdom: 0,
  agility: 0,
  damage: 0,
  block: 0,
};

/** 默认允许状态效果调整的属性；运行时可被 `status-effect-stats` 插件覆盖。 */
export const STATUS_EFFECT_STAT_KEYS = ["strength", "agility"] as const;

/** 归一化成完整 `Stats`：缺字段补 0，多余字段丢弃。 */
export function toStats(stats: Partial<Stats> | undefined): Stats {
  return {
    maxHp: stats?.maxHp ?? 0,
    strength: stats?.strength ?? 0,
    wisdom: stats?.wisdom ?? 0,
    agility: stats?.agility ?? 0,
    damage: stats?.damage ?? 0,
    block: stats?.block ?? 0,
  };
}

/** 取一份属性里的源属性，终值清零。 */
export function sourcesOf(stats: Stats): Stats {
  const result = { ...EMPTY_STATS };
  for (const key of SOURCE_STAT_KEYS) {
    result[key] = stats[key];
  }
  return result;
}

/** 取一份属性里的终值，源属性清零。 */
export function finalsOf(stats: Stats): Stats {
  const result = { ...EMPTY_STATS };
  for (const key of FINAL_STAT_KEYS) {
    result[key] = stats[key];
  }
  return result;
}

/**
 * 逐字段相加，全局唯一的加法规则。
 *
 * 每个入参先过 `toStats`，调用方无需预先归一。
 */
export function addStats(...list: readonly (Partial<Stats> | undefined)[]): Stats {
  const total: Stats = { ...EMPTY_STATS };
  for (const stats of list) {
    const normalized = toStats(stats);
    for (const key of STAT_KEYS) {
      total[key] += normalized[key];
    }
  }
  return total;
}
