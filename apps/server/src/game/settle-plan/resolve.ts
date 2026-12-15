import { allowedActionKinds, assertActionAllowed } from "../actions";
import { actionSpec, type ResolveContext } from "../actions/registry";
import { GameError } from "../errors";
import type { ActorPlan } from "../kernel/types";
import { findSignatureByHandleInWorld, resolveActionSources, resolveVisibleActor } from "../lookup";
import type {
  ActorRow,
  ActorWithStageRow,
  Executor,
  StageRow,
  WorldRow,
} from "../persistence/rows";
import { isMovementAction } from "./normalize";
import type { ResolvedAction, ResolvedIdentity, ResolvedPlan } from "./types";

/**
 * 顺序校验计划里的动作，并模拟移动后的舞台，不写数据库。
 *
 * 任何一条校验失败都会抛出 GameError，让整份计划不落地。
 */
export type PlanVisibleLookup = (stageId: string, ref: string) => Promise<ActorRow>;

export async function resolvePlan(
  executor: Executor,
  world: WorldRow,
  actorRow: ActorWithStageRow,
  plan: ActorPlan,
  lookupVisible: PlanVisibleLookup = (stageId, ref) =>
    resolveVisibleActor(executor, {
      gameId: world.gameId,
      observerId: actorRow.actor.id,
      stageId,
      ref,
    }),
): Promise<ResolvedPlan> {
  let stage: StageRow = actorRow.stage;
  const resolved: ResolvedAction[] = [];
  // actor-facing 目标只走签名或观察者当前称呼；id 与未命名的名字都不命中。
  const visibleTarget = (ref: string) => lookupVisible(stage.id, ref);
  // 归属与装备在本轮解析期不回灌：本回合的卸下/换上要到下一回合才影响可用动作。
  const sources = await resolveActionSources(executor, actorRow.actor);
  const allowed = allowedActionKinds(actorRow.actor.actions, sources.slot, sources.held);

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

  // 名字更新不设条数上限：每个编号都必须是世界内已存在的签名，天然被世界规模约束；
  // 同一个编号在一份计划里重复出现时，后一次覆盖前一次。
  const bindings = new Map(
    (plan.identities ?? []).map((binding) => [binding.handle, binding] as const),
  );
  const identities: ResolvedIdentity[] = [];
  for (const binding of bindings.values()) {
    const view = await findSignatureByHandleInWorld(executor, world.id, binding.handle);
    if (!view) {
      throw new GameError("not_found", `世界内没有这个编号: ${binding.handle}`);
    }
    if (view.actor.id === actorRow.actor.id) {
      throw new GameError("invalid_action", "不能给自己起名");
    }
    // 舞台与隐匿都不拦：名字是写给自己看的认知，写哪一条由调用方决定。
    identities.push({
      handle: binding.handle,
      name: binding.name,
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
