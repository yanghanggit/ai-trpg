/**
 * 玩家回合的请求形状：对话段 + 动作段（自身 / 换装 / 对外 / 位置四类互斥），不含认知。
 *
 * 与 `agent-game` 的子命令一一对应；换装是独立的动作段类别，与对话同车走同一个回合落账。
 * 认知（称呼与问路）走各自的直接写入口，不随回合提交。
 */

import { z } from "zod";
import { turnActionViolation } from "../actions/catalog";
import type { ActionKind } from "../kernel/actor-action";
import { EQUIPMENT_SLOTS } from "../kernel/item-kinds";

const text = (label: string) => z.string().trim().min(1, `需要 ${label}`);

/** 结构化目标：签名序号 / 舞台序号必须是正整数。 */
const seq = (label: string) => z.number().int().positive(`${label} 必须是正整数`);

const tags = z.array(text("tag")).optional();

const actorTargetFields = {
  target: text("target").optional(),
  targetSignatureSeq: seq("targetSignatureSeq").optional(),
};

const talk = (kind: "say" | "whisper") =>
  z.object({
    kind: z.literal(kind),
    ...actorTargetFields,
    message: text("message"),
    tags,
  });

/** 道具序号：玩家入口只按序号指认道具，换装能收单件或一批。 */
const itemSeq = z.number().int().positive("item 必须是道具序号");
const itemSeqOrSeqs = z.union([itemSeq, z.array(itemSeq).min(1)]);
const slotOrSlots = z.union([z.enum(EQUIPMENT_SLOTS), z.array(z.enum(EQUIPMENT_SLOTS)).min(1)]);

/** 一种写法 → 一个数组：批量能力在内部只有一种形状。 */
export const asList = <T>(value: T | T[] | undefined): T[] | undefined =>
  value === undefined ? undefined : Array.isArray(value) ? value : [value];

/** 穿上：按道具序号，一件或多件；形状与 `playerActionSchema` 的那一支共用。 */
const equipActionSchema = z.object({ kind: z.literal("equip"), item: itemSeqOrSeqs });

/** 脱下：道具序号与槽位至少给一个，可以混着给。 */
const unequipActionSchema = z.object({
  kind: z.literal("unequip"),
  item: itemSeqOrSeqs.optional(),
  slot: slotOrSlots.optional(),
});

/** 草稿命令只收换装动作。 */
export const playerWearActionSchema = z
  .discriminatedUnion("kind", [equipActionSchema, unequipActionSchema])
  .superRefine((action, ctx) => {
    if (action.kind === "unequip" && action.item === undefined && action.slot === undefined) {
      ctx.addIssue({ code: "custom", message: "unequip 需要道具序号或槽位" });
    }
  });

export type PlayerWearActionRequest = z.infer<typeof playerWearActionSchema>;

export const playerActionSchema = z.discriminatedUnion("kind", [
  talk("say"),
  talk("whisper"),
  z.object({
    kind: z.literal("call"),
    target: text("target"),
    message: text("message"),
    tags,
  }),
  z.object({ kind: z.literal("announce"), message: text("message"), tags }),
  z.object({ kind: z.literal("emanate"), message: text("message"), tags }),
  z.object({
    kind: z.literal("move"),
    targetStageSeq: seq("targetStageSeq").optional(),
    to: text("to").optional(),
    fromGate: text("fromGate").optional(),
  }),
  z.object({ kind: z.literal("teleport"), to: text("to") }),
  z.object({ kind: z.literal("wait") }),
  z.object({ kind: z.literal("hide") }),
  z.object({ kind: z.literal("reveal") }),
  z.object({ kind: z.literal("strike"), ...actorTargetFields, item: itemSeq.optional() }),
  // 上限与重复由结算层复核；入口只收目标列表与可选来源，不写死上限。
  z.object({
    kind: z.literal("cleave"),
    targets: z.array(text("target")).min(1).optional(),
    targetSignatureSeqs: z.array(seq("targetSignatureSeq")).min(1).optional(),
    item: itemSeq.optional(),
  }),
  z.object({ kind: z.literal("brawl"), ...actorTargetFields }),
  z.object({ kind: z.literal("examine"), ...actorTargetFields }),
  z.object({
    kind: z.literal("steal"),
    ...actorTargetFields,
    item: itemSeq,
  }),
  z.object({
    kind: z.literal("give"),
    ...actorTargetFields,
    item: itemSeq,
  }),
  z.object({
    kind: z.literal("loot"),
    ...actorTargetFields,
  }),
  z.object({ kind: z.literal("pickup"), item: itemSeq }),
  z.object({
    kind: z.literal("use"),
    item: itemSeq,
    ...actorTargetFields,
    stage: z.string().trim().min(1).optional(),
    targetItem: itemSeq.optional(),
  }),
  z.object({
    kind: z.literal("fit"),
    item: itemSeq,
    targetItem: itemSeq,
  }),
  // 命令式：一次说清穿什么或脱什么。模型那边用的是同样这两条。
  equipActionSchema,
  unequipActionSchema,
]);

export type PlayerActionRequest = z.infer<typeof playerActionSchema>;

/**
 * 组合规则（与 CLI 的 zod refine 对齐）：`use` 的 `targetSignatureSeq` / `stage` 二选一，
 * `targetItem` 只能跟 `stage` 一起给；`unequip` 的道具序号与槽位至少给一个。
 */
export const playerActionBodySchema = playerActionSchema.superRefine((action, ctx) => {
  if (action.kind === "unequip") {
    if (action.item === undefined && action.slot === undefined) {
      ctx.addIssue({ code: "custom", message: "unequip 需要道具序号或槽位" });
    }
    return;
  }
  if (action.kind === "move") {
    if ((action.to === undefined) === (action.targetStageSeq === undefined)) {
      ctx.addIssue({ code: "custom", message: "move 需要 to 或 targetStageSeq 二选一" });
    }
    return;
  }
  if (action.kind === "use") {
    const hasActorTarget = action.target !== undefined || action.targetSignatureSeq !== undefined;
    if (action.target !== undefined && action.targetSignatureSeq !== undefined) {
      ctx.addIssue({ code: "custom", message: "use 的 target 与 targetSignatureSeq 只能给一个" });
    }
    if (hasActorTarget === (action.stage !== undefined)) {
      ctx.addIssue({ code: "custom", message: "use 需要目标 actor 或 stage 二选一" });
    }
    if (action.targetItem !== undefined && action.stage === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "use 的 targetItem 只能与 stage 一起使用",
      });
    }
    return;
  }
  if (action.kind === "cleave") {
    if ((action.targets === undefined) === (action.targetSignatureSeqs === undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "cleave 需要 targets 或 targetSignatureSeqs 二选一",
      });
    }
    return;
  }
  if (
    action.kind === "say" ||
    action.kind === "whisper" ||
    action.kind === "strike" ||
    action.kind === "brawl" ||
    action.kind === "steal" ||
    action.kind === "give" ||
    action.kind === "examine" ||
    action.kind === "loot"
  ) {
    if ((action.target === undefined) === (action.targetSignatureSeq === undefined)) {
      ctx.addIssue({
        code: "custom",
        message: `${action.kind} 需要 target 或 targetSignatureSeq 二选一`,
      });
    }
  }
});

export const playerTurnFields = {
  /** 动作列表：结算按对话段在前、动作段在后稳定分区，段内保持提交顺序。 */
  actions: z.array(playerActionBodySchema).min(1).optional(),
};

/** 回合整体的组合规则：至少一条动作；动作段只取四类之一。 */
export function requireTurnContent(
  turn: { actions?: readonly { kind: ActionKind }[] },
  ctx: z.RefinementCtx,
): void {
  const actions = turn.actions ?? [];
  if (actions.length === 0) {
    ctx.addIssue({ code: "custom", message: "需要一条动作" });
    return;
  }
  const violation = turnActionViolation(actions);
  if (violation !== undefined) {
    ctx.addIssue({ code: "custom", path: ["actions"], message: violation });
  }
}

export const playerTurnSchema = z.object(playerTurnFields).superRefine(requireTurnContent);

export type PlayerTurnRequest = z.infer<typeof playerTurnSchema>;

/** 直接写称呼：目标可以是玩家视角里的真名/id，或直接给签名序号；注释可选，省略即空串。 */
export const playerIdentityCognitionSchema = z
  .object({
    identities: z
      .array(
        z.object({
          target: text("target").optional(),
          targetSignatureSeq: seq("targetSignatureSeq").optional(),
          name: text("name"),
          note: z.string().optional(),
        }),
      )
      .min(1),
  })
  .superRefine((value, ctx) => {
    value.identities.forEach((item, index) => {
      if ((item.target === undefined) === (item.targetSignatureSeq === undefined)) {
        ctx.addIssue({
          code: "custom",
          path: ["identities", index],
          message: "需要 target 或 targetSignatureSeq 二选一",
        });
      }
    });
  });

export type PlayerIdentityCognitionRequest = z.infer<typeof playerIdentityCognitionSchema>;

/** 直接问路：起点与终点按玩家视角写舞台名，省略起点即调用时的当前舞台。 */
export const playerRouteCognitionSchema = z.object({
  routes: z.array(z.object({ from: text("from").optional(), to: text("to") })).min(1),
});

export type PlayerRouteCognitionRequest = z.infer<typeof playerRouteCognitionSchema>;
