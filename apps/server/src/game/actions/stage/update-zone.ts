import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import { entityTextError } from "../../kernel/entity-text";
import type { StageAction } from "../../kernel/stage-action";
import type { Executor, StageRow } from "../../persistence/rows";
import { setStageZones } from "../../persistence/stages";
import { STAGE_ACTION_TOOL_NAMES } from "../tool-names";
import { recordStageEvent } from "./record-event";

export type ZoneEntry = {
  id: string;
  key: string;
  name: string;
  situation?: string;
};
export type ZoneWrite = Extract<StageAction, { kind: "update_zone" }>;

export type ZoneChange = {
  zones: ZoneEntry[];
  summary: string;
  itemsByZone: ReadonlyMap<string, readonly string[]>;
};

export function isZoneWrite(action: StageAction): action is ZoneWrite {
  return action.kind === "update_zone";
}

export function buildUpdateZoneTool(availableZoneKeys: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_ACTION_TOOL_NAMES.update_zone,
      description:
        "改写一个区域的现状：区域由内容层固定，key、名字与道具都不可改；只提交 situation 的完整快照，省略或空串表示没有现状。",
      parameters: {
        type: "object",
        properties: {
          targetZoneKey: {
            type: "string",
            description: "要改写的区域 key",
            ...(availableZoneKeys.length > 0 ? { enum: [...availableZoneKeys] } : {}),
          },
          situation: {
            type: "string",
            description:
              "改写后的区域现状；把当前状态与本回合变化合成一句完整快照，省略或空串表示没有现状",
          },
        },
        required: ["targetZoneKey"],
      },
    },
  };
}

export function parseUpdateZone(args: Record<string, unknown>): StageAction {
  const targetZoneKey = typeof args.targetZoneKey === "string" ? args.targetZoneKey.trim() : "";
  if (targetZoneKey.length === 0) {
    throw new GameError(
      "invalid_action",
      `${STAGE_ACTION_TOOL_NAMES.update_zone} 需要非空 targetZoneKey`,
    );
  }
  const situation = typeof args.situation === "string" ? args.situation.trim() : "";
  return {
    kind: "update_zone",
    targetZoneKey,
    ...(situation.length > 0 ? { situation } : {}),
  };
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

export async function applyUpdateZone(
  tx: Executor,
  input: {
    gameId: string;
    stage: StageRow;
    action: ZoneWrite;
    zoneChange: ZoneChange;
    trace: TraceContext | undefined;
  },
): Promise<void> {
  const { gameId, stage, action, zoneChange, trace } = input;
  await setStageZones(tx, stage.id, zoneChange.zones);
  await recordStageEvent(tx, {
    gameId,
    stageId: stage.id,
    content: `${stage.name}的区域发生了变化。\n${zoneChange.summary}\n${describeZoneEntries(zoneChange.zones, zoneChange.itemsByZone)}`,
    meta: { eventKind: "zone_change" },
    actionKind: action.kind,
    trace,
  });
}
