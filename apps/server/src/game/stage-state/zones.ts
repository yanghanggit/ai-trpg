import { itemChoiceOf } from "../item-state/choice";
import { locateUnique } from "../kernel/identity-locate";
import type { ItemChoice } from "../kernel/item-state";
import type { StageState } from "../kernel/stage-state";
import type { StageZoneState } from "../kernel/stage-zone";
import {
  type AttachedItemLevel,
  describeAttachedItems,
  describeAttachedItemsIndex,
  nonSceneryItems,
  sceneryItems,
} from "./attached-items";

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

/** 区域的统一文本：名字与 key、现状与挂载道具。 */
export function describeStageZones(
  zones: readonly StageZoneState[],
  options: { items?: AttachedItemLevel } = {},
): string {
  if (zones.length === 0) {
    return "无";
  }
  return zones
    .flatMap((zone) => {
      const lines = [`- ${zone.name}（key：${zone.key}）`];
      if (zone.situation !== undefined) {
        lines.push(`  现状：${zone.situation}`);
      }
      lines.push(
        ...(options.items === "index"
          ? describeAttachedItemsIndex(zone.items)
          : describeAttachedItems(zone.items)),
      );
      return lines;
    })
    .join("\n");
}

type StageContainers = Pick<StageState, "zones"> & Partial<Pick<StageState, "gates">>;

/** 当前舞台（区域与通路）里的可拾取道具，按实体序号排序。 */
function stagePickupItems(stage: StageContainers) {
  return [
    ...stage.zones.flatMap((zone) => nonSceneryItems(zone.items)),
    ...(stage.gates ?? []).flatMap((gate) => nonSceneryItems(gate.items)),
  ].sort((left, right) => left.seq - right.seq);
}

/** 当前舞台里可拾取的道具名，顺序沿用稳定序号。 */
export function stageItemNames(stage: StageContainers): string[] {
  return stagePickupItems(stage).map((item) => item.name);
}

/** 当前舞台里可拾取的道具候选：拾取工具按道具序号枚举。 */
export function stageItemChoices(stage: StageContainers): ItemChoice[] {
  return stagePickupItems(stage).map(itemChoiceOf);
}

/** 当前舞台上的布景候选：区域与通路上的全部 scenery。 */
export function stageSceneryChoices(stage: Pick<StageState, "zones" | "gates">): ItemChoice[] {
  return [
    ...stage.zones.flatMap((zone) => sceneryItems(zone.items).map(itemChoiceOf)),
    ...stage.gates.flatMap((gate) => sceneryItems(gate.items).map(itemChoiceOf)),
  ];
}

/** 带标题的区域小节，供 world / actor 工具输出。 */
export function describeStageZonesSection(
  zones: readonly StageZoneState[],
  options: { items?: AttachedItemLevel } = {},
): string {
  return zones.length === 0 ? "区域：无" : `区域：\n${describeStageZones(zones, options)}`;
}
