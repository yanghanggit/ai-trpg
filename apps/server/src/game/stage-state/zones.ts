import { itemChoiceOf } from "../item-state/choice";
import { describeItemText, itemSourceNote } from "../item-state/describe";
import type { StageState } from "../kernel/actor-state";
import { locateUnique } from "../kernel/identity-locate";
import { ITEM_KIND_LABELS } from "../kernel/item-kinds";
import type { ItemChoice } from "../kernel/item-state";
import type { StageZoneState } from "../kernel/stage-zone";

/**
 * 舞台内区域的状态层定位。
 *
 * 区域没有独立表，始终随所在舞台读出；三个入口按 `id` / `key` / `name` 并存，
 * 上层按目标语义选用。名字只在舞台内唯一，不复用为全局引用。
 */
type ZoneIdentity = Pick<StageZoneState, "id" | "key" | "name">;

/** 区域所属的舞台；`StageState` 与数据库 `StageRow` 都有 `zones` 字段。 */
export type ZoneHolder<Z extends ZoneIdentity = StageZoneState> = {
  zones: readonly Z[];
};

/** 按区域 id 定位。 */
export function findZoneById<Z extends ZoneIdentity>(stage: ZoneHolder<Z>, id: string): Z {
  return locateUnique(stage.zones, (zone) => zone.id === id, {
    missing: `区域不存在: ${id}`,
    ambiguous: `区域 id 不唯一: ${id}`,
  });
}

/** 按舞台内稳定 key 定位；道具挂载用它。 */
export function findZoneByKey<Z extends ZoneIdentity>(stage: ZoneHolder<Z>, key: string): Z {
  return locateUnique(stage.zones, (zone) => zone.key === key, {
    missing: `区域不存在: ${key}`,
    ambiguous: `区域 key 不唯一: ${key}`,
  });
}

/** 按区域展示名定位；名字只在舞台内唯一。 */
export function findZoneByName<Z extends ZoneIdentity>(stage: ZoneHolder<Z>, name: string): Z {
  return locateUnique(stage.zones, (zone) => zone.name === name, {
    missing: `区域不存在: ${name}`,
    ambiguous: `区域名称不唯一: ${name}`,
  });
}

/** 区域的统一文本：名字与 key、现状、挂载道具与可选布景。 */
export function describeStageZones(zones: readonly StageZoneState[]): string {
  if (zones.length === 0) {
    return "无";
  }
  return zones
    .flatMap((zone) => {
      const lines = [`- ${zone.name}（key：${zone.key}）`];
      if (zone.situation !== undefined) {
        lines.push(`  现状：${zone.situation}`);
      }
      for (const item of zone.items) {
        lines.push(
          `  - ${item.name}（道具序号 ${item.seq}，${ITEM_KIND_LABELS[item.kind]}${itemSourceNote(item)}）：${describeItemText(item)}`,
        );
      }
      if (zone.scenery !== undefined) {
        const scenery = zone.scenery;
        lines.push(
          `  布景：${scenery.name}（道具序号 ${scenery.seq}，${ITEM_KIND_LABELS[scenery.kind]}）：${describeItemText(scenery)}`,
        );
      }
      return lines;
    })
    .join("\n");
}

/** 舞台里可拾取的道具名：道具挂在区域上，顺序沿用区域与道具的稳定序号。 */
export function stageItemNames(stage: Pick<StageState, "zones">): string[] {
  return stage.zones.flatMap((zone) =>
    zone.items.filter((item) => item.kind !== "scenery").map((item) => item.name),
  );
}

/** 舞台里可拾取的道具候选：拾取工具按道具序号枚举。 */
export function stageItemChoices(stage: Pick<StageState, "zones">): ItemChoice[] {
  return stage.zones.flatMap((zone) =>
    zone.items.filter((item) => item.kind !== "scenery").map(itemChoiceOf),
  );
}

/** 当前舞台上的布景候选：区域与通路上的 scenery 都可供 use / fit 指认。 */
export function stageSceneryChoices(stage: Pick<StageState, "zones" | "gates">): ItemChoice[] {
  return [
    ...stage.zones.flatMap((zone) => (zone.scenery ? [itemChoiceOf(zone.scenery)] : [])),
    ...stage.gates.flatMap((gate) => (gate.scenery ? [itemChoiceOf(gate.scenery)] : [])),
  ];
}

/** 带标题的区域小节，供 world / actor 工具输出。 */
export function describeStageZonesSection(zones: readonly StageZoneState[]): string {
  return zones.length === 0 ? "区域：无" : `区域：\n${describeStageZones(zones)}`;
}
