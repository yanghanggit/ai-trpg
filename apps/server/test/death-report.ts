import type { Database } from "../src/db/pool";
import type { DeathPlanBehavior } from "../src/game/agents/death-plan/turn";
import type { DeathReport } from "../src/game/kernel/death";
import type { SettledCorpse } from "../src/game-ops/corpse-repair";
import { settlePendingCorpses } from "../src/game-ops/corpse-repair";
import { declareDeaths } from "../src/game-ops/death-declare";
import type { ActorTurnOutput } from "../src/game-ops/play";
import { submitPlayerAction } from "../src/game-ops/play";
import type { ChatCompletionService } from "../src/llm/protocol";

/** 死亡流程的测试助手：断言、击杀、直驱补跑。 */

/** 认领并宣布成功的死者名。 */
export function declaredNames(reports: readonly DeathReport[]): string[] {
  return reports.filter((report) => report.declaration.declared).map(({ actorName }) => actorName);
}

/** 各段没做成的死者与原因，供用例断言「这一具在哪一段失败」。 */
export function failureReasons(
  reports: readonly DeathReport[],
  phase: "announce" | "appearance" | "drop",
): { actorName: string; reason: string }[] {
  return reports.flatMap((report) => {
    const reason =
      phase === "announce"
        ? report.declaration.failure
        : phase === "appearance"
          ? report.settlement?.corpseAppearanceFailure
          : report.settlement?.dropFailure;
    return reason === undefined ? [] : [{ actorName: report.actorName, reason }];
  });
}

/**
 * 直驱补跑：宣布未宣布的死者，再收完已宣布还没到终态的。
 *
 * 与 `agent:game deaths` 同一组合；没有 `service` 就只宣布，也不开收尾任务行。
 */
export async function settleAllDeaths(
  db: Database,
  gameRef: string,
  options: { service?: ChatCompletionService; drop?: DeathPlanBehavior | null } = {},
): Promise<{ deaths: DeathReport[]; repaired: string[]; settlements: SettledCorpse[] }> {
  const { service } = options;
  const declared = await declareDeaths(db, gameRef, { openTasks: service !== undefined });
  if (service === undefined) {
    return { ...declared, repaired: [], settlements: [] };
  }
  const settlements = await settlePendingCorpses(db, gameRef, service, {
    ...(options.drop === undefined ? {} : { drop: options.drop }),
  });
  return {
    deaths: declared.deaths,
    repaired: settlements.map((entry) => entry.actorName),
    settlements,
  };
}

/** 走玩家入口打一刀：登记、宣布与收尾都挂在这次回合之后。 */
export async function strike(
  db: Database,
  gameRef: string,
  actorRef: string,
  targetActorRef: string,
  service: ChatCompletionService,
  options: { drop?: DeathPlanBehavior | null } = {},
): Promise<ActorTurnOutput> {
  return submitPlayerAction(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "strike", target: targetActorRef }] },
    {
      service,
      inferenceService: service,
      ...(options.drop === undefined ? {} : { drop: options.drop }),
    },
  );
}
