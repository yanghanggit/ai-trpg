import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import type { StageStatusEffectOutcome } from "../../kernel/game-state";
import type { StageAction } from "../../kernel/stage-action";
import type { Executor, StageRow, WorldRow } from "../../persistence/rows";
import {
  applyStatusEffectChange,
  type StageStatusEffectChange,
  type StageStatusEffectState,
} from "./add-status-effect";
import { applyNotifyWorld } from "./notify-world";
import { applyOpenPassage } from "./open-passage";
import { applySubmitEnvironment } from "./submit-environment";
import { applyUpdateGate, type GateEntry, type GateWrite, isGateWrite } from "./update-gate";
import { applyUpdateZone, isZoneWrite, type ZoneChange, type ZoneWrite } from "./update-zone";

/** 落账一条仲裁动作；上游已经校验过能力、上限与目标存在性。 */
export async function applyStageAction(
  tx: Executor,
  input: {
    gameId: string;
    world: WorldRow;
    stage: StageRow;
    stageBySeq: ReadonlyMap<number, StageRow>;
    zoneChanges: ReadonlyMap<ZoneWrite, ZoneChange>;
    gateChanges: ReadonlyMap<GateWrite, { gates: GateEntry[]; summary: string }>;
    statusEffectChanges: readonly StageStatusEffectChange[];
    statusEffectState: StageStatusEffectState;
    action: StageAction;
    trace: TraceContext | undefined;
  },
): Promise<StageStatusEffectOutcome | undefined> {
  const {
    gameId,
    world,
    stage,
    stageBySeq,
    zoneChanges,
    gateChanges,
    statusEffectChanges,
    statusEffectState,
    action,
    trace,
  } = input;

  if (action.kind === "submit_environment") {
    await applySubmitEnvironment(tx, { gameId, stage, action, trace });
    return;
  }

  if (action.kind === "add_status_effect") {
    const change = statusEffectChanges.find((candidate) => candidate.action === action);
    if (!change) {
      throw new GameError("invalid_state", "状态效果没有通过校验");
    }
    return applyStatusEffectChange(tx, { gameId, stage, change, statusEffectState, trace });
  }

  if (action.kind === "open_passage") {
    const target = stageBySeq.get(action.targetStageSeq);
    if (!target) {
      throw new GameError(
        "invalid_state",
        `通道目标舞台不存在（舞台序号 ${action.targetStageSeq}）`,
      );
    }
    await applyOpenPassage(tx, { gameId, world, stage, target, action, trace });
    return;
  }

  if (isZoneWrite(action)) {
    const zoneChange = zoneChanges.get(action);
    if (!zoneChange) {
      throw new GameError("invalid_state", "区域变更没有通过校验");
    }
    await applyUpdateZone(tx, { gameId, stage, action, zoneChange, trace });
    return;
  }

  if (isGateWrite(action)) {
    const gateChange = gateChanges.get(action);
    if (!gateChange) {
      throw new GameError("invalid_state", "通路更新没有通过校验");
    }
    await applyUpdateGate(tx, { gameId, stage, action, gateChange, trace });
    return;
  }

  await applyNotifyWorld(tx, { gameId, world, stage, action, trace });
}
