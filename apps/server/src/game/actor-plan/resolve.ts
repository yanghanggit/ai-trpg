import { actionSpec, type ResolveContext } from "../actions/actor/registry";
import type { ResolvedAction } from "../actions/actor/types";
import { allowedActionKinds, assertActionAllowed } from "../actions/availability";
import { GameError } from "../errors";
import type { SignatureSeq } from "../kernel/addressing/refs";
import type { ActorPlan } from "../kernel/plan/actor";
import { resolveActionSources, resolveSignatureBySeqInWorld, resolveVisibleActor } from "../lookup";
import type {
  ActorRow,
  ActorWithStageRow,
  Executor,
  StageRow,
  WorldRow,
} from "../persistence/rows";
import { isMovementAction } from "./normalize";
import type { ResolvedIdentity, ResolvedPlan } from "./types";

/**
 * 顺序校验计划里的动作，并模拟移动后的舞台，不写数据库。
 *
 * 任何一条校验失败都会抛出 GameError，让整份计划不落地。
 */
export type PlanVisibleLookup = (stageId: string, signatureSeq: SignatureSeq) => Promise<ActorRow>;

export async function resolvePlan(
  executor: Executor,
  world: WorldRow,
  actorRow: ActorWithStageRow,
  plan: ActorPlan,
  lookupVisible: PlanVisibleLookup = (stageId, signatureSeq) =>
    resolveVisibleActor(executor, {
      gameId: world.gameId,
      observerId: actorRow.actor.id,
      stageId,
      signatureSeq,
    }),
): Promise<ResolvedPlan> {
  let stage: StageRow = actorRow.stage;
  const resolved: ResolvedAction[] = [];
  // actor-facing 目标只走当前舞台的签名序号；名字与 id 都不从解析器进入。
  const visibleTarget = (signatureSeq: SignatureSeq) => lookupVisible(stage.id, signatureSeq);
  // 归属与装备在本回合解析期不回灌：本回合的卸下/换上要到下一回合才影响可用动作。
  const grants = await resolveActionSources(executor, actorRow.actor);
  const allowed = allowedActionKinds(actorRow.actor.actions, grants);

  // 同一计划可有多条换装动作：顺序模拟索引，避免后一条从旧索引算而覆盖前一条。
  let simulatedEquipment = actorRow.actor.equipment;
  for (const action of plan.actions) {
    const spec = actionSpec(action.kind);
    assertActionAllowed(
      allowed,
      action.kind,
      actorRow.actor.name,
      spec.blockedReason?.(actorRow.actor.name),
    );
    const effectiveActorRow =
      simulatedEquipment === actorRow.actor.equipment
        ? actorRow
        : { ...actorRow, actor: { ...actorRow.actor, equipment: simulatedEquipment } };
    const context: ResolveContext = {
      executor,
      world,
      actorRow: effectiveActorRow,
      stage,
      actionGrants: grants,
      visible: visibleTarget,
    };
    const resolvedAction = await spec.resolve(context, action);
    resolved.push(resolvedAction);
    if (resolvedAction.kind === "equip" || resolvedAction.kind === "unequip") {
      simulatedEquipment = resolvedAction.wear.equipment;
    }
    // 位移动作改写后续动作的当前舞台；call 的 targetActorStage 是目标所在舞台，不是落点。
    if (isMovementAction(resolvedAction)) {
      stage = resolvedAction.targetStage;
    }
  }

  // 名字更新不设条数上限：每个目标序号都必须是世界内已存在的签名，天然被世界规模约束；
  // 同一个目标序号在一份计划里重复出现时，后一次覆盖前一次。
  const bindings = new Map(
    (plan.identities ?? []).map((binding) => [binding.targetSignatureSeq, binding] as const),
  );
  const identities: ResolvedIdentity[] = [];
  for (const binding of bindings.values()) {
    const view = await resolveSignatureBySeqInWorld(executor, world.id, binding.targetSignatureSeq);
    if (!view) {
      throw new GameError("not_found", `世界内没有这个目标序号: ${binding.targetSignatureSeq}`);
    }
    if (view.actor.id === actorRow.actor.id) {
      throw new GameError("invalid_action", "不能给自己起名");
    }
    // 舞台与隐匿都不拦：名字是写给自己看的认知，写哪一条由调用方决定。
    identities.push({
      targetSignatureSeq: binding.targetSignatureSeq,
      name: binding.name,
      note: binding.note,
      actorId: view.actor.id,
      signatureId: view.signature.id,
    });
  }

  return {
    actions: resolved,
    identities,
    routes: plan.routes ?? [],
    routeFailures: plan.routeFailures ?? [],
  };
}
