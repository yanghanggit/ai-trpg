/**
 * 行动轮的线上契约：`RoundState` 的逐个字段。
 *
 * 形状的源在引擎（`kernel/round`），这里只负责序列化与文档；`satisfies` 让引擎加字段
 * 或改可空性时这里编译不过，而不是等客户端拿到一个它不认识的 JSON。
 *
 * 一次下发整份读数：回合顺位（槽位与次序）+ 从账上折出来的事实；行动轮不编号，读数带局上的两只时钟。
 */

import { z } from "zod";
import type { RoundSlotState, RoundState } from "../../game/kernel/round";

/** 谁执行：引擎跑循环，还是客户端直接提交一个已决定好的动作。 */
const controlSchema = z.enum(["agent", "player"]);

const roundSlotSchema = z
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
    /** 这一轮走过没有。 */
    acted: z.boolean(),
    /** 走过但没动手。 */
    empty: z.boolean(),
  })
  .meta({ id: "RoundSlot" }) satisfies z.ZodType<RoundSlotState>;

export const roundSchema = z
  .object({
    layout: z.enum(["line", "lanes"]),
    id: z.string(),
    status: z.enum(["active", "completed"]),
    createdAt: z.string(),
    completedAt: z.string().nullable(),
    /** 回合时刻：回合落账时 +1。 */
    turnClock: z.number(),
    /** 行动轮时刻：收轮时 +1。 */
    roundClock: z.number(),
    gameVersion: z.number(),
    /** 槽位快照，按执行次序展开；`line` 的下标即名次。 */
    slots: z.array(roundSlotSchema),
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
        .meta({ id: "RoundNextActor" }),
    ),
    /** 每条车道的槽位都走过、world 还没收：true 时补一次 world，它落账即收轮。 */
    worldTurnPending: z.boolean(),
    /** 这一轮推过的舞台与次数。 */
    stageTurns: z.array(z.object({ stageId: z.string(), name: z.string(), turns: z.number() })),
  })
  .meta({ id: "Round" }) satisfies z.ZodType<RoundState>;
