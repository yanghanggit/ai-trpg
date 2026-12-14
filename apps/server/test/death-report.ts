import type { Database } from "../src/db/pool";
import type { DropBehavior } from "../src/game/agents/drop";
import type { DeathReport } from "../src/game/kernel/types";
import type { ActorTurnOutput } from "../src/game-ops";
import { submitPlayerAction } from "../src/game-ops";
import type { ChatCompletionService } from "../src/llm";

/** 死亡报告的断言助手；击杀走服务层编排，收尾由它按调度方式跑。 */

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

/** 走玩家入口打一刀：登记、宣布与收尾都挂在这次回合之后。 */
export async function strike(
  db: Database,
  gameRef: string,
  actorRef: string,
  targetActorRef: string,
  service: ChatCompletionService,
  options: { drop?: DropBehavior | null } = {},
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
