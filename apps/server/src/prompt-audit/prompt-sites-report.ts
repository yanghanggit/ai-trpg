/** 提示词站点清单：按层平铺成表，给人也给 agent 读。 */

import { PROMPT_INJECTIONS, PROMPT_SITE_KEYS, PROMPT_SITES } from "./prompt-sites";

export type PromptLayer = "task" | "system" | "tools" | "inject";

export type PromptSiteRow = {
  layer: PromptLayer;
  /** 站点名；注入行写 `→ actor` 这类收件人。 */
  site: string;
  /** `file:export` 或模块文件。 */
  entry: string;
  /** 站点行是发起 / 装配的位置；注入行是它怎么进上下文。 */
  detail: string;
};

/** 把登记表摊平成「层 / 站点 / 入口 / 消费方」四列。 */
export function promptSiteRows(): PromptSiteRow[] {
  const rows: PromptSiteRow[] = [];
  for (const key of PROMPT_SITE_KEYS) {
    const site = PROMPT_SITES[key];
    if (site.task !== undefined) {
      rows.push({ layer: "task", site: key, entry: site.task, detail: site.consumer });
    }
    for (const task of site.tasks ?? []) {
      rows.push({ layer: "task", site: key, entry: task.task, detail: task.builtAt });
      if (task.tools !== undefined) {
        rows.push({ layer: "tools", site: key, entry: task.tools, detail: task.builtAt });
      }
    }
    if (site.system !== undefined) {
      rows.push({ layer: "system", site: key, entry: site.system, detail: site.consumer });
    }
    if (site.tools !== undefined) {
      rows.push({ layer: "tools", site: key, entry: site.tools, detail: site.consumer });
    }
  }
  for (const injection of PROMPT_INJECTIONS) {
    rows.push({
      layer: "inject",
      site: `→ ${injection.targets.join("/")}`,
      entry: injection.entry,
      detail: injection.note,
    });
  }
  return rows;
}

const LAYER_ORDER: readonly PromptLayer[] = ["task", "system", "inject", "tools"];

/** 按 `<层> <站点>` 排：同一站点的各层挨着，层内按入口路径排。 */
export function sortRows(rows: readonly PromptSiteRow[]): PromptSiteRow[] {
  return [...rows].sort(
    (a, b) =>
      LAYER_ORDER.indexOf(a.layer) - LAYER_ORDER.indexOf(b.layer) ||
      a.site.localeCompare(b.site) ||
      a.entry.localeCompare(b.entry),
  );
}

/** 宽表输出；对齐按本次输出最长的一格算，不写死列宽。 */
export function formatRows(rows: readonly PromptSiteRow[]): string {
  const columns: readonly (keyof PromptSiteRow)[] = ["layer", "site", "entry", "detail"];
  const width = (key: keyof PromptSiteRow): number =>
    Math.max(key.length, ...rows.map((row) => row[key].length));
  const widths = columns.map(width);
  return rows
    .map((row) =>
      columns
        .map((key, index) => row[key].padEnd(widths[index] ?? 0))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
