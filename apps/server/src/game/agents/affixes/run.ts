import { randomUUID } from "node:crypto";
import type { Database } from "../../../db/pool";
import { type TraceContext, traceEvent } from "../../../debug/trace";
import type { ChatCompletionService } from "../../../llm/protocol";
import type { Logger } from "../../../logging";
import { describeError, GameError } from "../../errors";
import { getGameStateSlice } from "../../game-state";
import { applyHitSettlement } from "../../hit-settlement/apply";
import { settleAdditionalHitDamage } from "../../hit-settlement/settle";
import { buildHitActorSnapshot } from "../../hit-settlement/snapshot";
import { findTextLeaks } from "../../kernel/addressing/guard";
import {
  type AffixFollowUp,
  type AffixStaticEntry,
  type AffixStaticResult,
  agentAffixes,
  observationTemplateAudience,
} from "../../kernel/affixes";
import {
  OBSERVATION_TEMPLATE_REFS,
  observationTemplateText,
  parseObservationTemplate,
} from "../../kernel/observation-template";
import type { ObservationTarget } from "../../kernel/observation-text/types";
import { isAlive, stageAddressLookup } from "../../lookup";
import { MEMORY_KINDS } from "../../memory/kinds";
import { appendMemoryMessages, loadAgentMemory } from "../../memory/store";
import { appendTemplatedObservation } from "../../observations/templated";
import { loadActorInStageById, loadActorWithStageById } from "../../persistence/actors";
import { bumpGameVersion, lockGameRow } from "../../persistence/games";
import { loadActorItemById, loadStageGateItemBySeq } from "../../persistence/items";
import type { Executor, StageRow } from "../../persistence/rows";
import { loadWorldByGame } from "../../persistence/worlds";
import { combatReadoutOf } from "../../values/readout";
import { resolveRuleSnapshot } from "../../values/rule-snapshot";
import { DEFAULT_AFFIX_MAX_ROUNDS } from "../loop-defaults";
import { runTurnLoop } from "../turn-loop/turn";
import { buildAffixPrompt, buildAffixSystemPrompt } from "./prompt";
import { AFFIX_TOOL_NAMES } from "./tool-names";
import { buildAffixTools } from "./tools";
import type { AgentAffixOperation } from "./types";

/** 一次词缀判定的结果；只有 `applied` 才需要落账。 */
type AffixEvaluation =
  | { kind: "applied"; operations: AgentAffixOperation[] }
  | { kind: "noop"; reason: string }
  | { kind: "failed"; reason: string; detail?: Record<string, unknown> };

/** 按角色对齐静态结果：多目标不靠顺序，只认 actorId。 */
function findStaticEntry(
  result: AffixStaticResult | undefined,
  actorId: string,
): { staticEntry?: AffixStaticEntry } {
  const entry = result?.entries.find((candidate) => candidate.targetActorId === actorId);
  return entry ? { staticEntry: entry } : {};
}

type EvaluatedAffix = {
  actorName?: string;
  itemName?: string;
  evaluation: AffixEvaluation;
};

/** 读状态、跑 LLM、得出「要不要落账」；不写库。 */
async function evaluateAffix(
  db: Database,
  gameId: string,
  request: AffixFollowUp,
  service: ChatCompletionService | undefined,
  trace?: TraceContext,
): Promise<EvaluatedAffix> {
  if (!service) {
    return { evaluation: { kind: "noop", reason: "未配置 LLM service" } };
  }
  const state = await getGameStateSlice(db, gameId);
  if (state.game.status !== "active") {
    return { evaluation: { kind: "noop", reason: "游戏已结束" } };
  }
  const actor = state.world.stages
    .flatMap((stage) => stage.actors)
    .find((candidate) => candidate.id === request.actorId);
  const stage = state.world.stages.find((candidate) =>
    candidate.actors.some((entry) => entry.id === request.actorId),
  );
  const item = actor?.items.find((candidate) => candidate.id === request.itemId);
  if (!actor || !stage || !item) {
    return { evaluation: { kind: "noop", reason: "道具或持有者已不存在" } };
  }
  const affixes = agentAffixes(item, request.trigger);
  if (affixes.length === 0) {
    return {
      actorName: actor.name,
      itemName: item.name,
      evaluation: { kind: "noop", reason: "没有需要 LLM 的词缀" },
    };
  }
  // 目标是一份名单：单体动作传一项，多目标动作传全部；文案与事实按名单渲染。
  const targets = (request.targetActorIds ?? []).flatMap((id) => {
    const found = state.world.stages
      .flatMap((candidate) => candidate.actors)
      .find((candidate) => candidate.id === id);
    return found ? [found] : [];
  });
  // 名单里的人必须仍在这个舞台：一次动作的后果不跨舞台兑现。
  if (targets.length !== (request.targetActorIds ?? []).length) {
    return { evaluation: { kind: "noop", reason: "目标已不在本舞台" } };
  }
  const actorNames = stage.actors.map((candidate) => candidate.name);
  if (stage.actors.length === 0) {
    return {
      actorName: actor.name,
      itemName: item.name,
      evaluation: { kind: "noop", reason: "舞台里没有可结算的角色" },
    };
  }
  const stageActorsByKey = new Map(stage.actors.map((candidate) => [candidate.key, candidate]));

  const stageScenery = stage.gates.flatMap((gate) =>
    gate.scenery === undefined ? [] : [{ seq: gate.scenery.seq, name: gate.scenery.name }],
  );
  const tools = buildAffixTools(
    stage.actors.map((candidate) => candidate.key),
    affixes.map((affix) => affix.name),
    stage.anchors.map((anchor) => anchor.key),
    stageScenery,
  );
  const actorReadout = combatReadoutOf(actor, state.world.gameplayRules);
  const operations: AgentAffixOperation[] = [];
  let submitted = false;
  const loop = await runTurnLoop(
    {
      site: "affixes",
      name: `${item.name}词缀`,
      inputMessage: buildAffixPrompt({
        actorName: actor.name,
        // 面板给源属性；终值不在角色身上，伤害由静态结算现算。
        actorStats: actorReadout.sources,
        itemName: item.name,
        itemLook: item.look,
        ...(item.description === undefined ? {} : { itemDescription: item.description }),
        itemStats: item.stats,
        trigger: request.trigger,
        affixes,
        defaultFeedback: request.defaultFeedback,
        ...(request.staticResult ? { staticResult: request.staticResult } : {}),
        terminalToolName: tools.submitAffix.function.name,
        stageName: stage.name,
        stageActors: stage.actors.map(({ key, name }) => ({ key, name })),
        stageAnchors: stage.anchors.map(({ key, name }) => ({ key, name })),
        stageScenery,
        targets: targets.map((target) => {
          const readout = combatReadoutOf(target, state.world.gameplayRules);
          return {
            name: target.name,
            key: target.key,
            form: target.signature.form,
            appearance: target.appearance.text,
            block: readout.stats.block,
            hp: `${target.hp}/${readout.stats.maxHp}`,
            ...findStaticEntry(request.staticResult, target.id),
          };
        }),
      }),
      messages: [{ type: "system", content: buildAffixSystemPrompt(state.world) }],
      tools: [tools.damageTarget, tools.recordObservation, tools.submitAffix],
      handlers: {
        [tools.damageTarget.function.name]: (args) => {
          if (submitted) {
            throw new GameError("invalid_action", "计划已提交");
          }
          const affixName = typeof args.affixName === "string" ? args.affixName.trim() : "";
          const targetActorKey =
            typeof args.targetActorKey === "string" ? args.targetActorKey.trim() : "";
          const targetActor = stageActorsByKey.get(targetActorKey);
          const damageAmount = Number(args.damageAmount);
          if (
            !affixes.some((affix) => affix.name === affixName) ||
            !targetActor ||
            !Number.isInteger(damageAmount) ||
            damageAmount <= 0
          ) {
            throw new GameError("invalid_action", `${AFFIX_TOOL_NAMES.damageTarget} 参数无效`);
          }
          operations.push({
            kind: "damage",
            affixName,
            targetActorId: targetActor.id,
            damageAmount,
            reason: typeof args.reason === "string" ? args.reason : "",
          });
          return `已记录对 ${targetActor.name} 的 ${damageAmount} 点补充伤害`;
        },
        [tools.recordObservation.function.name]: (args) => {
          if (submitted) {
            throw new GameError("invalid_action", "计划已提交");
          }
          const affixName = typeof args.affixName === "string" ? args.affixName.trim() : "";
          const targetActorKey =
            typeof args.targetActorKey === "string" ? args.targetActorKey.trim() : "";
          const targetActor =
            targetActorKey.length > 0 ? stageActorsByKey.get(targetActorKey) : undefined;
          const targetAnchorKey =
            typeof args.targetAnchorKey === "string" ? args.targetAnchorKey.trim() : "";
          const targetItemSeq =
            typeof args.targetItemSeq === "number" && Number.isInteger(args.targetItemSeq)
              ? args.targetItemSeq
              : undefined;
          const template = parseObservationTemplate(args.template);
          const visibility = args.visibility === "target" ? "target" : "stage";
          if (!affixes.some((affix) => affix.name === affixName)) {
            throw new GameError(
              "invalid_action",
              `${AFFIX_TOOL_NAMES.recordObservation} 的 affixName 不在本次词缀里`,
            );
          }
          const targetCount =
            (targetActorKey.length > 0 ? 1 : 0) +
            (targetAnchorKey.length > 0 ? 1 : 0) +
            (targetItemSeq !== undefined ? 1 : 0);
          if (targetCount !== 1) {
            throw new GameError(
              "invalid_action",
              `${AFFIX_TOOL_NAMES.recordObservation} 需要角色、锚点或布景三选一`,
            );
          }
          if (visibility === "target" && targetActorKey.length === 0) {
            throw new GameError(
              "invalid_action",
              `${AFFIX_TOOL_NAMES.recordObservation} 的 target 可见范围需要角色目标`,
            );
          }
          if (targetActorKey.length > 0 && !targetActor) {
            throw new GameError(
              "invalid_action",
              `${AFFIX_TOOL_NAMES.recordObservation} 的目标不在当前舞台`,
            );
          }
          const targetAnchor =
            targetAnchorKey.length > 0
              ? stage.anchors.find((anchor) => anchor.key === targetAnchorKey)
              : undefined;
          if (targetAnchorKey.length > 0 && !targetAnchor) {
            throw new GameError(
              "invalid_action",
              `${AFFIX_TOOL_NAMES.recordObservation} 的锚点不存在`,
            );
          }
          const targetScenery =
            targetItemSeq === undefined
              ? undefined
              : stageScenery.find((item) => item.seq === targetItemSeq);
          if (targetItemSeq !== undefined && !targetScenery) {
            throw new GameError(
              "invalid_action",
              `${AFFIX_TOOL_NAMES.recordObservation} 的布景道具不存在`,
            );
          }
          if (template === null) {
            throw new GameError(
              "invalid_action",
              `${AFFIX_TOOL_NAMES.recordObservation} 的 template 必须是分段数组，每段只含 text 或 ref（${OBSERVATION_TEMPLATE_REFS.join(" / ")}）`,
            );
          }
          const leaks = findTextLeaks(observationTemplateText(template), actorNames);
          if (leaks.length > 0) {
            throw new GameError(
              "invalid_action",
              `观察模板文本不能包含名字: ${leaks.map((leak) => leak.token).join("、")}`,
            );
          }
          const operation: AgentAffixOperation = {
            kind: "observe",
            affixName,
            ...(targetActor ? { targetActorId: targetActor.id } : {}),
            ...(targetAnchor ? { targetAnchorName: targetAnchor.name } : {}),
            ...(targetScenery ? { targetItemSeq: targetScenery.seq } : {}),
            template,
            audience: observationTemplateAudience(visibility),
          };
          const index = operations.findIndex(
            (item) =>
              item.kind === "observe" &&
              item.affixName === operation.affixName &&
              item.targetActorId === operation.targetActorId &&
              item.targetAnchorName === operation.targetAnchorName &&
              item.targetItemSeq === operation.targetItemSeq,
          );
          if (index >= 0) {
            operations[index] = operation;
          } else {
            operations.push(operation);
          }
          return "已记录可见后果";
        },
        [tools.submitAffix.function.name]: () => {
          submitted = true;
          return "词缀补充效果已提交";
        },
      },
      service,
    },
    [tools.submitAffix],
    {
      maxRounds: DEFAULT_AFFIX_MAX_ROUNDS,
      // 词缀是静态结算后的补充：失败只等于少一次追加，不为它额外等待重试。
      errorRetries: 0,
      loopId: randomUUID(),
      ...(trace ? { trace } : {}),
    },
  );

  if (!loop.success) {
    const failure = loop.rounds
      .flatMap((round) => (round.completion.error ? [round.completion.error] : []))
      .at(-1);
    return {
      actorName: actor.name,
      itemName: item.name,
      evaluation: {
        kind: "failed",
        reason: failure?.message ?? "词缀判定未完成",
        ...(failure ? { detail: { kind: failure.kind } } : {}),
      },
    };
  }
  if (operations.length === 0) {
    return {
      actorName: actor.name,
      itemName: item.name,
      evaluation: { kind: "noop", reason: "判定为不生效" },
    };
  }
  return {
    actorName: actor.name,
    itemName: item.name,
    evaluation: { kind: "applied", operations },
  };
}

/**
 * 落账判定结果，返回真正生效的条数。
 *
 * 约束：结果只写进出手者自己的记忆——目标的感知是延迟的（见 `docs/affixes.md`）。
 */
async function settleAffix(
  db: Database,
  gameId: string,
  request: AffixFollowUp,
  operations: readonly AgentAffixOperation[],
  trace?: TraceContext,
): Promise<{ damage: number; observations: number }> {
  // 追加在自己的事务里落账，所以「这次追加落不了地」要留痕：丢追加是允许的
  // （见 `docs/affixes.md`），静默不是。reason 用稳定短标识，便于按原因聚合。
  const drop = async (reason: string) =>
    traceEvent(trace, {
      event: "phase",
      name: "affix",
      status: "skipped",
      detail: { reason, itemId: request.itemId, trigger: request.trigger },
    });
  // 单条 op 落不了地是另一个层面：批次还在，只是这一条的目标没了。
  const dropOperation = async (reason: string, affixName: string) =>
    traceEvent(trace, {
      event: "phase",
      name: "affix",
      status: "skipped",
      detail: { reason, affixName, itemId: request.itemId, trigger: request.trigger },
    });

  return db.transaction(async (tx) => {
    const game = await lockGameRow(tx, gameId);
    if (game?.status !== "active") {
      await drop("game-ended");
      return { damage: 0, observations: 0 };
    }
    const world = await loadWorldByGame(tx, gameId);
    if (!world) {
      await drop("world-missing");
      return { damage: 0, observations: 0 };
    }
    const actorRow = await loadActorWithStageById(tx, world.id, request.actorId);
    if (!actorRow) {
      await drop("actor-gone");
      return { damage: 0, observations: 0 };
    }
    const itemRow = await loadActorItemById(tx, request.actorId, request.itemId);
    if (!itemRow) {
      // 静态阶段提交之后道具被转手或消耗：这次追加跟着失效。
      await drop("item-gone");
      return { damage: 0, observations: 0 };
    }
    const now = new Date();
    const address = await stageAddressLookup(tx, gameId, request.actorId, actorRow.stage.id);
    const rules = resolveRuleSnapshot({ switches: world.gameplayRules ?? undefined });
    const initiator = await buildHitActorSnapshot({
      executor: tx as Executor,
      actor: actorRow.actor,
      role: "initiator",
      mode: "armed",
      concealed: false,
      rules,
      instrument: itemRow,
    });
    const feedbacks: string[] = [];
    let damage = 0;
    let observations = 0;
    // 同一目标的多次追加先求和：减防与截断在引擎里只发生一次。
    const pendingDamage = new Map<
      string,
      { targetActorId: string; affixName: string; raw: number }
    >();
    for (const operation of operations) {
      if (operation.kind === "observe") {
        const targetSceneryRow =
          operation.targetItemSeq === undefined
            ? undefined
            : await loadStageGateItemBySeq(tx, actorRow.stage.id, operation.targetItemSeq);
        const target: ObservationTarget | undefined = operation.targetActorId
          ? await resolveObservationTarget(tx, actorRow.stage, operation.targetActorId)
          : operation.targetAnchorName
            ? { kind: "anchor", name: operation.targetAnchorName }
            : operation.targetItemSeq !== undefined && targetSceneryRow?.kind === "scenery"
              ? { kind: "scenery", name: targetSceneryRow.name }
              : undefined;
        if (!target) {
          await dropOperation("observation-target-gone", operation.affixName);
          continue;
        }
        const feedback = await appendTemplatedObservation({
          executor: tx as Executor,
          gameId,
          action: request.trigger,
          stage: actorRow.stage,
          source: { id: actorRow.actor.id, name: actorRow.actor.name },
          itemName: itemRow.name,
          observation: {
            affixName: operation.affixName,
            sourceActorId: actorRow.actor.id,
            target,
            template: operation.template,
          },
          audience: operation.audience,
          address,
          ...(trace ? { trace } : {}),
        });
        feedbacks.push(feedback);
        observations += 1;
        continue;
      }
      const targetRow = await loadActorInStageById(tx, actorRow.stage.id, operation.targetActorId);
      if (!targetRow) {
        await dropOperation("target-gone", operation.affixName);
        continue;
      }
      if (!isAlive(targetRow)) {
        await dropOperation("target-dead", operation.affixName);
        continue;
      }
      const pending = pendingDamage.get(targetRow.id);
      if (pending) {
        pending.raw += operation.damageAmount;
      } else {
        pendingDamage.set(targetRow.id, {
          targetActorId: targetRow.id,
          affixName: operation.affixName,
          raw: operation.damageAmount,
        });
      }
    }

    for (const pending of pendingDamage.values()) {
      const targetRow = await loadActorInStageById(tx, actorRow.stage.id, pending.targetActorId);
      if (!targetRow) {
        await dropOperation("target-gone", pending.affixName);
        continue;
      }
      const affected = await buildHitActorSnapshot({
        executor: tx as Executor,
        actor: targetRow,
        role: "affected",
        mode: "armed",
        concealed: false,
        rules,
      });
      const outcome = settleAdditionalHitDamage({
        initiator,
        affected,
        rawDamage: pending.raw,
        rules,
      });
      const applied = await applyHitSettlement({
        executor: tx as Executor,
        gameId,
        stage: actorRow.stage,
        address,
        now,
        action: request.trigger,
        itemName: itemRow.name,
        via: "affix",
        initiator,
        affected,
        outcome,
        ...(trace ? { trace } : {}),
      });
      if (applied.feedback.length > 0) {
        feedbacks.push(applied.feedback);
      }
      damage += 1;
    }
    if (feedbacks.length > 0) {
      // 版本由事务层统一推：这一批追加对它自己的可见性负责。
      await bumpGameVersion(tx, gameId, now);
      const memory = await loadAgentMemory(tx, gameId, "actor", request.actorId);
      if (memory) {
        await appendMemoryMessages(
          tx,
          memory.row.id,
          feedbacks.map((sentence) => ({
            type: "human" as const,
            // 一条追加一条记忆：标题由这里补，与计划落账同形。
            content: `# 行动结果\n${sentence}`,
            metadata: { kind: MEMORY_KINDS.actionFeedback },
          })),
        );
      }
    }
    return { damage, observations };
  });
}

async function resolveObservationTarget(
  executor: Executor,
  stage: StageRow,
  actorId: string,
): Promise<ObservationTarget | undefined> {
  const target = await loadActorInStageById(executor, stage.id, actorId);
  return target ? { kind: "actor", actorId: target.id } : undefined;
}

/**
 * 执行一个道具的补充 affix agent；静态词缀已提交后调用。
 *
 * 约束：任何失败都只等于「这次没有补伤害」，不外抛，也不影响已提交的静态结果。
 */
export async function runAffixPhase(
  db: Database,
  gameId: string,
  request: AffixFollowUp,
  service: ChatCompletionService | undefined,
  trace?: TraceContext,
  logger?: Logger,
): Promise<void> {
  try {
    const { actorName, itemName, evaluation } = await evaluateAffix(
      db,
      gameId,
      request,
      service,
      trace,
    );
    const head = actorName === undefined ? {} : { actorName };
    const subject = itemName === undefined ? {} : { itemName };

    if (evaluation.kind === "failed") {
      await traceEvent(trace, {
        event: "phase",
        name: "affix",
        status: "failed",
        ...head,
        detail: { reason: evaluation.reason, ...subject, ...(evaluation.detail ?? {}) },
      });
      return;
    }
    if (evaluation.kind === "noop") {
      await traceEvent(trace, {
        event: "phase",
        name: "affix",
        status: "skipped",
        ...head,
        detail: { reason: evaluation.reason, ...subject },
      });
      return;
    }

    const applied = await settleAffix(db, gameId, request, evaluation.operations, trace);
    if (applied.damage === 0 && applied.observations === 0) {
      await traceEvent(trace, {
        event: "phase",
        name: "affix",
        status: "skipped",
        ...head,
        detail: { reason: "判定成立但落账为空", ...subject },
      });
      return;
    }
    await traceEvent(trace, {
      event: "phase",
      name: "affix",
      status: "ok",
      ...head,
      detail: { ...subject, ...applied },
    });
  } catch (error) {
    // 推理端的失败只等于「这次没有补伤害」：不外抛，也不影响已提交的静态结果。
    logger?.warn(`词缀阶段失败，不影响已结算的结果: ${request.itemId}`, error);
    await traceEvent(trace, {
      event: "phase",
      name: "affix",
      status: "failed",
      detail: { reason: describeError(error) },
    });
  }
}
