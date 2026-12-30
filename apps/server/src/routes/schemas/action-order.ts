/**
 * 行动顺位的线上契约：`ActionOrderState` 的逐个字段。
 *
 * 形状的源在引擎（`kernel/action-order`），这里只负责序列化与文档；`satisfies` 让引擎加字段
 * 或改可空性时这里编译不过，而不是等客户端拿到一个它不认识的 JSON。
 *
 * 顺位只下发一份：快照（槽位与次序）+ 从账上折出来的读数。没有「第几轮」。
 */

import { z } from "zod";
import type { ActionOrderSlotState, ActionOrderState } from "../../game/kernel/action-order";

/** 谁执行：引擎跑循环，还是客户端直接提交一个已决定好的动作。 */
const controlSchema = z.enum(["agent", "player"]);

const actionOrderSlotSchema = z
  .object({
    actorId: z.string(),
    actorName: z.string(),
    /** `stats.agility` 的读出投影：排序依据与留证，之后不回写。 */
    agility: z.number(),
    /** 哪条车道；`line` 没有车道。 */
    laneId: z.string().nullable(),
    /** 当下事实：还能不能轮到他。 */
    alive: z.boolean(),
    control: controlSchema,
    /** 这一遍走过没有。 */
    acted: z.boolean(),
    /** 走过但没动手。 */
    empty: z.boolean(),
  })
  .meta({ id: "ActionOrderSlot" }) satisfies z.ZodType<ActionOrderSlotState>;

export const actionOrderSchema = z
  .object({
    layout: z.enum(["line", "lanes"]),
    id: z.string(),
    status: z.enum(["active", "completed"]),
    createdAt: z.string(),
    completedAt: z.string().nullable(),
    /** 局的时刻：回合落账时 +1。 */
    gameClock: z.number(),
    gameVersion: z.number(),
    /** 槽位快照，按执行次序展开；`line` 的下标即名次。 */
    slots: z.array(actionOrderSlotSchema),
    /** 此刻可以推进的人：每条车道一个；`line` 的长度恒不超过一。 */
    nextActors: z.array(
      z
        .object({
          actorId: z.string(),
          actorName: z.string(),
          control: controlSchema,
          /** 已经死了：轮到他也是一回合，客户端记空回合即可。 */
          alive: z.boolean(),
          /** 哪条车道；`line` 为 null。 */
          laneId: z.string().nullable(),
        })
        .meta({ id: "ActionOrderNextActor" }),
    ),
    /** 每条车道的槽位都走过、world 还没收：true 时补一次 world，它落账即收尾。 */
    worldTurnPending: z.boolean(),
    /** 这一遍推过的舞台与次数。 */
    stageTurns: z.array(z.object({ stageId: z.string(), name: z.string(), turns: z.number() })),
  })
  .meta({ id: "ActionOrder" }) satisfies z.ZodType<ActionOrderState>;
