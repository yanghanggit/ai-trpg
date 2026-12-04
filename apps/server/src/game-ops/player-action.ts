/**
 * 玩家动作的请求形状：一个 `kind` + 该动作自己的参数。
 *
 * 与 `agent-game` 的子命令一一对应（`say` ↔ `player-say`，`ask-route` ↔ `ask-route`），
 * 所以路由 schema、HTTP 客户端与落账分派共用这一份定义，不各写一套。
 */

import { z } from "zod";
import { EQUIPMENT_SLOTS } from "../game/kernel/types";

const text = (label: string) => z.string().trim().min(1, `需要 ${label}`);
const reason = z.string().trim().min(1).optional();

const talk = (kind: "say" | "whisper" | "call") =>
  z.object({ kind: z.literal(kind), target: text("target"), message: text("message"), reason });

/**
 * 道具名：一个名字或一组名字。
 *
 * 换装的动作本身能收一批，但单件是最常见的写法——两种都收，老调用方一个字都不用改；
 * 批量只是「同一个字段多给几个」，不另开一个字段名。下面的 `slotOrSlots` 同理。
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
  z.object({ kind: z.literal("announce"), message: text("message"), reason }),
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
  // 换装一次可以给多件，但**一个名字或一组名字都收**：老调用方只发一个名字，不必改。
  // 槽位一律由大类推出（穿上），所以 `slot` 只在脱下时有意义。
  z.object({ kind: z.literal("equip"), item: nameOrNames }),
  z.object({
    kind: z.literal("unequip"),
    item: nameOrNames.optional(),
    slot: slotOrSlots.optional(),
  }),
  z.object({
    kind: z.literal("recognize-identity"),
    target: text("target"),
    name: text("name"),
  }),
  z.object({
    kind: z.literal("ask-route"),
    from: z.string().trim().min(1).optional(),
    to: text("to"),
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
