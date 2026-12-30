import { GameError } from "../../errors";
import { entityTextError } from "../../kernel/entity-text";
import type { StageAction } from "../../kernel/stage-action";

export type ZoneEntry = {
  id: string;
  key: string;
  name: string;
  situation?: string;
};
export type ZoneWrite = Extract<StageAction, { kind: "update_zone" }>;

export function isZoneWrite(action: StageAction): action is ZoneWrite {
  return action.kind === "update_zone";
}

function zoneText(
  text: string,
  guard: (text: string, label: string) => void,
  what: string,
): string {
  const value = text.trim();
  const error = entityTextError(value, what);
  if (error !== undefined) {
    throw new GameError("invalid_action", error);
  }
  guard(value, what);
  return value;
}

/** 区域变更：只改现状，不改冻结的 key / name，也不动挂载道具。 */
export function computeZoneChange(
  current: readonly ZoneEntry[],
  action: ZoneWrite,
  guard: (text: string, label: string) => void,
): { zones: ZoneEntry[]; summary: string } {
  const zones = current.map((zone) => ({ ...zone }));
  const index = zones.findIndex((zone) => zone.key === action.targetZoneKey);
  const target = zones[index];
  if (!target) {
    throw new GameError("invalid_action", `当前舞台没有这个区域: ${action.targetZoneKey}`);
  }
  const situation =
    action.situation === undefined
      ? undefined
      : zoneText(action.situation, guard, "区域 situation");
  zones[index] = {
    id: target.id,
    key: target.key,
    name: target.name,
    ...(situation === undefined ? {} : { situation }),
  };
  return {
    zones,
    summary: `更新区域：${target.name}`,
  };
}

/** 区域列表的文本投影；给了道具映射就按 key 追加该区域现有的道具名。 */
export function describeZoneEntries(
  zones: readonly ZoneEntry[],
  itemsByZone?: ReadonlyMap<string, readonly string[]>,
): string {
  if (zones.length === 0) {
    return "无";
  }
  return zones
    .flatMap((zone) => {
      const lines = [`- ${zone.name}`];
      if (zone.situation !== undefined) {
        lines.push(`  现状：${zone.situation}`);
      }
      const items = itemsByZone?.get(zone.key) ?? [];
      if (items.length > 0) {
        lines.push(`  道具：${items.join("、")}`);
      }
      return lines;
    })
    .join("\n");
}
