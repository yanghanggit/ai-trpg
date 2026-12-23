/**
 * 玩家回合的请求形状：至多 1 个非对话动作 + 4 句对话，不含认知。
 *
 * 与 `agent-game` 的子命令一一对应；换装就是普通动作，与对话同车走同一个回合落账。
 * 认知（称呼与问路）走各自的直接写入口，不随回合提交。
 */

import { z } from "zod";
import { countTurnActions } from "../actions";
import { MAX_DIALOGUE_ACTIONS_PER_TURN, MAX_NON_DIALOGUE_ACTIONS_PER_TURN } from "../kernel/limits";
import { type ActionKind, EQUIPMENT_SLOTS } from "../kernel/types";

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

/**
 * 道具名：一个名字或一组名字。
 *
 * 换装的命令式入口（`equip` / `unequip`）能收一批，但单件是最常见的写法——两种都收，
 * 老调用方一个字都不用改；批量只是「同一个字段多给几个」，不另开一个字段名。
 */
const nameOrNames = z.union([text("item"), z.array(text("item")).min(1)]);
const slotOrSlots = z.union([z.enum(EQUIPMENT_SLOTS), z.array(z.enum(EQUIPMENT_SLOTS)).min(1)]);

/** 一种写法 → 一个数组：批量能力在内部只有一种形状。 */
export const asList = <T>(value: T | T[] | undefined): T[] | undefined =>
  value === undefined ? undefined : Array.isArray(value) ? value : [value];

/** 穿上：按道具名，一件或多件；形状与 `playerActionSchema` 的那一支共用。 */
const equipActionSchema = z.object({ kind: z.literal("equip"), item: nameOrNames });

/** 脱下：道具名与槽位至少给一个，可以混着给。 */
const unequipActionSchema = z.object({
  kind: z.literal("unequip"),
  item: nameOrNames.optional(),
  slot: slotOrSlots.optional(),
});

/** 草稿命令只收换装动作。 */
export const playerWearActionSchema = z
  .discriminatedUnion("kind", [equipActionSchema, unequipActionSchema])
  .superRefine((action, ctx) => {
    if (action.kind === "unequip" && action.item === undefined && action.slot === undefined) {
      ctx.addIssue({ code: "custom", message: "unequip 需要道具名或槽位" });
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
  z.object({
    kind: z.literal("move"),
    targetStageSeq: seq("targetStageSeq").optional(),
    to: text("to").optional(),
    fromAnchor: text("fromAnchor").optional(),
  }),
  z.object({ kind: z.literal("teleport"), to: text("to") }),
  z.object({ kind: z.literal("wait") }),
  z.object({ kind: z.literal("hide") }),
  z.object({ kind: z.literal("reveal") }),
  z.object({ kind: z.literal("strike"), ...actorTargetFields }),
  z.object({ kind: z.literal("brawl"), ...actorTargetFields }),
  z.object({ kind: z.literal("inspect"), ...actorTargetFields }),
  z.object({
    kind: z.literal("steal"),
    ...actorTargetFields,
    item: text("item"),
  }),
  z.object({
    kind: z.literal("give"),
    ...actorTargetFields,
    item: text("item"),
  }),
  z.object({
    kind: z.literal("loot"),
    ...actorTargetFields,
    items: z.array(text("item")).optional(),
  }),
  z.object({ kind: z.literal("pickup"), anchor: text("anchor"), item: text("item") }),
  z.object({
    kind: z.literal("use"),
    item: text("item"),
    ...actorTargetFields,
    stage: z.string().trim().min(1).optional(),
    anchor: z.string().trim().min(1).optional(),
  }),
  z.object({ kind: z.literal("fit"), item: text("item"), anchor: text("anchor") }),
  // 命令式：一次说清穿什么或脱什么。模型那边用的是同样这两条。
  equipActionSchema,
  unequipActionSchema,
]);

export type PlayerActionRequest = z.infer<typeof playerActionSchema>;

/**
 * 组合规则（与 CLI 的 zod refine 对齐）：`use` 的 `targetSignatureSeq` / `stage` 二选一，
 * `anchor` 只能跟 `stage` 一起给；`unequip` 的道具名与槽位至少给一个。
 */
export const playerActionBodySchema = playerActionSchema.superRefine((action, ctx) => {
  if (action.kind === "unequip") {
    if (action.item === undefined && action.slot === undefined) {
      ctx.addIssue({ code: "custom", message: "unequip 需要道具名或槽位" });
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
    if (action.anchor !== undefined && action.stage === undefined) {
      ctx.addIssue({ code: "custom", message: "use 的 anchor 只能与 stage 一起使用" });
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
    action.kind === "inspect" ||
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

/** 一个回合最多提交的动作条数：两类额度相加。 */
export const MAX_TURN_ACTIONS = MAX_NON_DIALOGUE_ACTIONS_PER_TURN + MAX_DIALOGUE_ACTIONS_PER_TURN;

export const playerTurnFields = {
  /** 有序动作列表：顺序即落账顺序，所以「走过去再说」与「说完再走」是两件事。 */
  actions: z.array(playerActionBodySchema).min(1).max(MAX_TURN_ACTIONS).optional(),
};

/** 回合整体的组合规则：至少一条动作；两类动作额度各自成立。 */
export function requireTurnContent(
  turn: { actions?: readonly { kind: ActionKind }[] },
  ctx: z.RefinementCtx,
): void {
  const actions = turn.actions ?? [];
  if (actions.length === 0) {
    ctx.addIssue({ code: "custom", message: "需要一条动作" });
    return;
  }
  const { dialogues, others } = countTurnActions(actions);
  if (dialogues > MAX_DIALOGUE_ACTIONS_PER_TURN) {
    ctx.addIssue({
      code: "custom",
      path: ["actions"],
      message: `本轮最多 ${MAX_DIALOGUE_ACTIONS_PER_TURN} 句对话，实际提交 ${dialogues} 句`,
    });
  }
  if (others > MAX_NON_DIALOGUE_ACTIONS_PER_TURN) {
    ctx.addIssue({
      code: "custom",
      path: ["actions"],
      message: `本轮最多 ${MAX_NON_DIALOGUE_ACTIONS_PER_TURN} 个非对话动作，实际提交 ${others} 个`,
    });
  }
}

export const playerTurnSchema = z.object(playerTurnFields).superRefine(requireTurnContent);

export type PlayerTurnRequest = z.infer<typeof playerTurnSchema>;

/** 直接写称呼：目标可以是玩家视角里的真名/id，或直接给签名序号。 */
export const playerIdentityCognitionSchema = z
  .object({
    identities: z
      .array(
        z.object({
          target: text("target").optional(),
          targetSignatureSeq: seq("targetSignatureSeq").optional(),
          name: text("name"),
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
