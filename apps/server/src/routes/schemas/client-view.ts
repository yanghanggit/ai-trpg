/**
 * 客户端读模型的线上契约：`game/client-view` 的 `ActorView` 逐个字段写成 schema。
 *
 * 形状的源在引擎（`ActorView`），这里只负责序列化与文档；两边的对应关系由
 * `satisfies z.ZodType<ActorView>` 守住——引擎加字段、改可空性，这里会编译不过，
 * 而不是等客户端拿到一个它不认识的 JSON。
 *
 * 命名（`.meta({ id })`）让 OpenAPI 把它放进 `components.schemas`，
 * 客户端因此拿到一个有名字的类型，而不是内联展开的一坨。
 */

import { z } from "zod";
import { ACTION_KINDS } from "../../game/actions/catalog";
import type { ViewerAction } from "../../game/client-view/actions";
import type {
  ActorLogView,
  ActorView,
  ViewerGate,
  ViewerGatePassage,
  ViewerItem,
  ViewerLogEntry,
  ViewerSlot,
  ViewerStatusEffect,
  ViewerZone,
} from "../../game/client-view/types";
import { EQUIPMENT_SLOTS } from "../../game/kernel/item-kinds";
import type { MessageState } from "../../game/kernel/world-state";

export const viewerSlotSchema = z.object({
  key: z.enum(EQUIPMENT_SLOTS),
  label: z.string(),
}) satisfies z.ZodType<ViewerSlot>;

const viewerReadSchema = z.object({ label: z.string(), value: z.number() });

export const viewerItemSchema = z.object({
  itemSeq: z.number().int().positive(),
  name: z.string(),
  kind: z.string(),
  kindLabel: z.string(),
  look: z.string(),
  description: z.string().optional(),
  // 有数的项才在；展示名由服务端给，客户端不按大类自己列字段。
  reads: z.array(viewerReadSchema),
  // 穿戴读数：能穿就给槽位，穿着就给穿的槽。两者都没有就是穿不上。
  wearableSlot: viewerSlotSchema.optional(),
  wornSlot: viewerSlotSchema.optional(),
}) satisfies z.ZodType<ViewerItem>;

/** 一条状态效果：名字、规则文本、剩余时长、看不看得见、改了哪些数。 */
const viewerStatusEffectSchema = z
  .object({
    key: z.string(),
    name: z.string(),
    content: z.string(),
    // 还能撑几个自己的回合；-1 是永久。
    duration: z.number(),
    // 看见的样子；没声明可见文本时省略。
    appearance: z.string().optional(),
    // 谁来结算：引擎按 ops，或推理端按规则文本追加后果。
    mode: z.enum(["static", "agent"]),
    participatesInAppearance: z.boolean(),
    // 属性调整带正负，逐回合效果是正的量；两边分开给，客户端不按标签猜。
    stats: z.array(viewerReadSchema),
    turnReads: z.array(viewerReadSchema),
  })
  .meta({ id: "ViewerStatusEffect" }) satisfies z.ZodType<ViewerStatusEffect>;

export const viewerStatSchema = z
  .object({
    key: z.string(),
    label: z.string(),
    value: z.number(),
  })
  .meta({ id: "ViewerStat" });

/** 通路上的一条联通：通向哪，此刻通不通。 */
const viewerGatePassageSchema = z
  .object({
    stageId: z.string(),
    stageSeq: z.number(),
    name: z.string().nullable(),
    displayLabel: z.string(),
    passage: z.enum(["open", "sealed"]),
  })
  .meta({ id: "ViewerGatePassage" }) satisfies z.ZodType<ViewerGatePassage>;

const viewerZoneSchema = z.object({
  key: z.string(),
  name: z.string(),
  situation: z.string().optional(),
  items: z.array(viewerItemSchema),
}) satisfies z.ZodType<ViewerZone>;

const viewerGateSchema = z
  .object({
    key: z.string(),
    name: z.string(),
    situation: z.string().optional(),
    items: z.array(viewerItemSchema),
    passages: z.array(viewerGatePassageSchema),
  })
  .meta({ id: "ViewerGate" }) satisfies z.ZodType<ViewerGate>;

/** 已知世界里的一个地方：去过的有名字，没去过的只有舞台序号与展示占位。 */
const viewerPlaceSchema = z
  .object({
    stageId: z.string(),
    name: z.string().nullable(),
    stageSeq: z.number(),
    displayLabel: z.string(),
    headcount: z.number().nullable(),
    visited: z.boolean(),
  })
  .meta({ id: "ViewerPlace" });

/** 一条已知的通路：按方向给，两头各自可以通、可以封。 */
const viewerPassageSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    passage: z.enum(["open", "sealed"]),
  })
  .meta({ id: "ViewerPassage" });

const viewerSheetSchema = z
  .object({
    hp: z.number(),
    stats: z.array(viewerStatSchema),
    // 结算期读数：伤害与格挡，与动手那条公式同源。
    finals: z.array(viewerStatSchema),
    items: z.array(viewerItemSchema),
    // 固定的三个槽：只给槽位与展示名，穿着状态在道具上。
    equipmentSlots: z.array(viewerSlotSchema),
    statusEffects: z.array(viewerStatusEffectSchema),
    concealed: z.boolean(),
  })
  .meta({ id: "ViewerSheet" });

const viewerAddressSchema = z.object({
  actorId: z.string(),
  signatureId: z.string(),
  signatureSeq: z.number(),
  unnamed: z.boolean(),
  name: z.string(),
  appearance: z.string(),
  form: z.string(),
  self: z.boolean(),
  alive: z.boolean(),
  sheet: viewerSheetSchema,
});

const viewerStageSchema = z.object({
  id: z.string(),
  stageSeq: z.number(),
  name: z.string(),
  environment: z.string(),
  zones: z.array(viewerZoneSchema),
  gates: z.array(viewerGateSchema),
  actors: z.array(viewerAddressSchema),
  exits: z.array(
    z.object({
      stageId: z.string(),
      stageSeq: z.number(),
      name: z.string().nullable(),
      displayLabel: z.string(),
      headcount: z.number().nullable(),
    }),
  ),
  sealedExits: z.array(
    z.object({
      stageId: z.string(),
      stageSeq: z.number(),
      name: z.string(),
    }),
  ),
});

const viewerGameSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    status: z.enum(["active", "closed"]),
    version: z.number(),
    contentVersion: z.string(),
  })
  .meta({ id: "ViewerGame" });

const viewerLogEntrySchema = z
  .object({
    sequence: z.number(),
    kind: z.string(),
    content: z.string(),
    createdAt: z.string(),
  })
  .meta({ id: "ViewerLogEntry" }) satisfies z.ZodType<ViewerLogEntry>;

/** 观看者视角：一局在某个角色眼里是什么样。 */
export const actorViewSchema = z
  .object({
    game: viewerGameSchema,
    viewer: z.object({
      actorId: z.string(),
      signatureId: z.string(),
      name: z.string(),
      appearance: z.string(),
      ...viewerSheetSchema.shape,
    }),
    // 公共事件流的最新序号；客户端用自己的读数去减，得到未读条数。
    messageCursor: z.number().int(),
    stage: viewerStageSchema,
    names: z.array(
      z.object({
        name: z.string(),
        note: z.string(),
        signatureSeq: z.number(),
        form: z.string(),
        source: z.enum(["content", "self"]),
        learnedAt: z.string().nullable(),
      }),
    ),
    knownWorld: z.object({
      places: z.array(viewerPlaceSchema),
      passages: z.array(viewerPassageSchema),
    }),
  })
  .meta({ id: "ActorView" }) satisfies z.ZodType<ActorView>;

/**
 * 公共事件的附加参数（`GameMessage.payload`）。
 *
 * 不按 `kind` 展开成联合：`kind` 归业务、随时会加，契约只保证「一层平铺的标量」；
 * 具体字段见服务端 `kernel/message-payload.ts`。
 */
export const messagePayloadSchema = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
  .meta({ id: "MessagePayload" });

/**
 * 公共事件流的一行。
 *
 * 它进契约是给「消息历史」用的：客户端要能按字段读，而不是把 `state` 那种不透明投影
 * 拆开猜。字段与 `MessageState` 一一对应，同样由 `satisfies` 守住。
 */
export const gameMessageSchema = z
  .object({
    id: z.string(),
    sequence: z.number(),
    turnClock: z.number(),
    kind: z.string(),
    stageId: z.string().nullable(),
    sourceActorId: z.string().nullable(),
    targetActorId: z.string().nullable(),
    payload: messagePayloadSchema,
    content: z.string(),
    createdAt: z.string(),
  })
  .meta({ id: "GameMessage" }) satisfies z.ZodType<MessageState>;

/**
 * 一个动作在客户端手里的样子：动作、说明、来源、候选与目标上限。
 *
 * 候选字段按动作给（目标 / 道具 / 槽位 / 舞台 / 区域 / 舞台道具），没给就是这个动作不需要它。
 * 表单级参数（台词、数量）不在这里：这一份回答「能做什么」，不回答「怎么填」。
 */
export const viewerActionSchema = z
  .object({
    kind: z.enum(ACTION_KINDS),
    name: z.string(),
    summary: z.string(),
    sources: z.array(
      z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("innate") }),
        z.object({
          kind: z.literal("slot"),
          slot: z.enum(EQUIPMENT_SLOTS),
          slotLabel: z.string(),
          itemSeq: z.number().int().positive(),
          item: z.string(),
          maxTargets: z.number(),
        }),
        z.object({
          kind: z.literal("held"),
          itemSeq: z.number().int().positive(),
          item: z.string(),
          maxTargets: z.number(),
        }),
      ]),
    ),
    maxTargets: z.number(),
    targets: z.array(z.object({ signatureSeq: z.number(), label: z.string() })).optional(),
    stages: z.array(z.object({ stageSeq: z.number(), label: z.string() })).optional(),
    sceneryItems: z.array(z.object({ itemSeq: z.number(), label: z.string() })).optional(),
    stageItems: z.array(z.string()).optional(),
  })
  .meta({ id: "ViewerAction" }) satisfies z.ZodType<ViewerAction>;

/** 感知日志：这个角色经历过的事，单独一个端点，不跟着投影一起发。 */
export const actorLogSchema = z
  .object({
    owner: z.object({
      actorId: z.string(),
      name: z.string(),
    }),
    entries: z.array(viewerLogEntrySchema),
  })
  .meta({ id: "ActorLog" }) satisfies z.ZodType<ActorLogView>;
