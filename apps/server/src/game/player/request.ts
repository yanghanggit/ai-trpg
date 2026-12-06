/**
 * 玩家回合的请求形状：至多 1 个非对话动作 + 4 句对话，加上一批认知。
 *
 * 与 `agent-game` 的子命令一一对应（`say` ↔ `player-say`，`identities` ↔ `player-recognize-identity`），
 * 所以路由 schema、HTTP 客户端与落账分派共用这一份定义，不各写一套。
 *
 * 认知不是动作：它不占行动名额，因此可以和动作同车走同一个回合。对话动作是单独一类额度，
 * 所以「说一句就走」是一个回合；额度与模型侧同源，都读 `kernel/limits`。
 */

import { z } from "zod";
import { countTurnActions, WEAR_ACTION_KINDS } from "../actions";
import { MAX_DIALOGUE_ACTIONS_PER_TURN, MAX_NON_DIALOGUE_ACTIONS_PER_TURN } from "../kernel/limits";
import { type ActionKind, EQUIPMENT_SLOTS } from "../kernel/types";

const text = (label: string) => z.string().trim().min(1, `需要 ${label}`);

const talk = (kind: "say" | "whisper" | "call") =>
  z.object({ kind: z.literal(kind), target: text("target"), message: text("message") });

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

export const playerActionSchema = z.discriminatedUnion("kind", [
  talk("say"),
  talk("whisper"),
  talk("call"),
  z.object({ kind: z.literal("announce"), message: text("message") }),
  z.object({ kind: z.literal("move"), to: text("to") }),
  z.object({ kind: z.literal("teleport"), to: text("to") }),
  z.object({ kind: z.literal("wait") }),
  z.object({ kind: z.literal("hide") }),
  z.object({ kind: z.literal("reveal") }),
  z.object({ kind: z.literal("strike"), target: text("target") }),
  z.object({ kind: z.literal("brawl"), target: text("target") }),
  z.object({ kind: z.literal("inspect"), target: text("target") }),
  z.object({ kind: z.literal("steal"), target: text("target"), item: text("item") }),
  z.object({ kind: z.literal("give"), target: text("target"), item: text("item") }),
  z.object({
    kind: z.literal("loot"),
    target: text("target"),
    items: z.array(text("item")).optional(),
  }),
  z.object({ kind: z.literal("pickup"), anchor: text("anchor"), item: text("item") }),
  z.object({
    kind: z.literal("use"),
    item: text("item"),
    target: z.string().trim().min(1).optional(),
    stage: z.string().trim().min(1).optional(),
    anchor: z.string().trim().min(1).optional(),
  }),
  z.object({ kind: z.literal("fit"), item: text("item"), anchor: text("anchor") }),
  // 命令式：一次说清穿什么或脱什么。模型那边用的是同样这两条。
  z.object({ kind: z.literal("equip"), item: nameOrNames }),
  z.object({
    kind: z.literal("unequip"),
    item: nameOrNames.optional(),
    slot: slotOrSlots.optional(),
  }),
]);

export type PlayerActionRequest = z.infer<typeof playerActionSchema>;

/**
 * 组合规则（与 CLI 的 zod refine 对齐）：`use` 的 `target` / `stage` 二选一，
 * `anchor` 只能跟 `stage` 一起给；`unequip` 的道具名与槽位至少给一个。
 */
export const playerActionBodySchema = playerActionSchema.superRefine((action, ctx) => {
  if (action.kind === "unequip") {
    if (action.item === undefined && action.slot === undefined) {
      ctx.addIssue({ code: "custom", message: "unequip 需要道具名或槽位" });
    }
    return;
  }
  if (action.kind !== "use") {
    return;
  }
  if ((action.target === undefined) === (action.stage === undefined)) {
    ctx.addIssue({ code: "custom", message: "use 需要 target 或 stage 二选一" });
  }
  if (action.anchor !== undefined && action.stage === undefined) {
    ctx.addIssue({ code: "custom", message: "use 的 anchor 只能与 stage 一起使用" });
  }
});

/** 一个回合最多提交的动作条数：两类额度相加。 */
export const MAX_TURN_ACTIONS = MAX_NON_DIALOGUE_ACTIONS_PER_TURN + MAX_DIALOGUE_ACTIONS_PER_TURN;

/** 认知：目标与舞台都按玩家视角写（真名、`#编号` 或 id），由引擎归一。 */
export const playerTurnFields = {
  /** 有序动作列表：顺序即落账顺序，所以「走过去再说」与「说完再走」是两件事。 */
  actions: z.array(playerActionBodySchema).min(1).max(MAX_TURN_ACTIONS).optional(),
  /** 单条写法：等价于 `actions: [action]`，与 `actions` 不能同时给。单条动作的包装函数用它。 */
  action: playerActionBodySchema.optional(),
  identities: z
    .array(z.object({ target: text("target"), name: text("name") }))
    .min(1)
    .optional(),
  routes: z
    .array(z.object({ from: text("from").optional(), to: text("to") }))
    .min(1)
    .optional(),
};

/** 换装编辑带认知的拒绝文案：契约层与落账前各校验一次，措辞只有这一份。 */
export const WEAR_WITH_COGNITION = "换装编辑不能带认知：编辑不是回合";

/** 请求里的动作列表：`actions` 优先，单条写法补齐。 */
export function turnActions(turn: {
  action?: PlayerActionRequest;
  actions?: readonly PlayerActionRequest[];
}): readonly PlayerActionRequest[] {
  if (turn.actions !== undefined) {
    return turn.actions;
  }
  return turn.action === undefined ? [] : [turn.action];
}

/**
 * 回合整体的组合规则：至少一样内容；两类动作额度各自成立；换装编辑不能带认知。
 *
 * 空回合不是这里的事：`/turns/pass` 才是「没有动作也没有认知」的那一回合。
 * 这三条都看的是整个回合（动作与认知都在请求里），所以挂在回合层而不是单条动作层。
 */
export function requireTurnContent(
  turn: {
    action?: { kind: ActionKind };
    actions?: readonly { kind: ActionKind }[];
    identities?: unknown[] | undefined;
    routes?: unknown[] | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  const actions: readonly { kind: ActionKind }[] =
    turn.actions ?? (turn.action === undefined ? [] : [turn.action]);
  if (actions.length === 0 && turn.identities === undefined && turn.routes === undefined) {
    ctx.addIssue({ code: "custom", message: "需要一条动作或一批认知" });
    return;
  }
  if (turn.action !== undefined && turn.actions !== undefined) {
    ctx.addIssue({ code: "custom", path: ["actions"], message: "action 与 actions 只能给一个" });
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
  const wear =
    actions.length > 0 &&
    actions.every((action) => (WEAR_ACTION_KINDS as readonly string[]).includes(action.kind));
  if (wear && (turn.identities !== undefined || turn.routes !== undefined)) {
    ctx.addIssue({ code: "custom", path: ["identities"], message: WEAR_WITH_COGNITION });
  }
}

export const playerTurnSchema = z.object(playerTurnFields).superRefine(requireTurnContent);

export type PlayerTurnRequest = z.infer<typeof playerTurnSchema>;
