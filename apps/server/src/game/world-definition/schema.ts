import { statsSchema } from "@ai-trpg/engine/stats/schema";
import { z } from "zod";
import { DECLARED_ACTION_KINDS } from "../actions";
import { isValidForm } from "../agents/appearance/form";
import type { StageActionKind } from "../kernel/actor-action";
import { entityTextError } from "../kernel/entity-text";
import type { WorldActionKind } from "../kernel/plan/world";
import {
  FUNCTION_PROMPT_VARIANTS,
  WORLD_FUNCTION_TYPES,
  type WorldFunction,
} from "../kernel/world-function";

import { equipmentSchema, itemSchema } from "./item-schema";
import { definitionKeySchema } from "./key-schema";

/**
 * 世界内容的 zod 形状：舞台、角色、连接与世界本身。
 *
 * 只描述「单看一个实体就能判」的约束。要看整张世界图才能判的规则在 `invariants.ts`，
 * 两者由 `index.ts` 串成一次解析。
 */

/** 角色可声明的动作；携带者动作由道具授予，写进这里会在建局前被拒。 */
const actionKindSchema = z.enum(DECLARED_ACTION_KINDS);

const stageActionSchema = z.enum([
  "submit_environment",
  "apply_status_effect",
  "notify_world",
  "open_passage",
  "update_zone",
  "update_gate",
] satisfies readonly StageActionKind[]);
const worldActionSchema = z.enum(["notify_stage"] satisfies readonly WorldActionKind[]);
/** 内容层给开局关系指定的当前称呼；必须显式写出，不接受隐藏的真名默认值。 */
const signatureNameSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !/\p{Cc}/u.test(value), "名字不能包含控制字符");

const worldVisitedStageSchema = z.strictObject({
  actor: z.string().min(1),
  stage: z.string().min(1),
});

const worldSignatureNameSchema = z.strictObject({
  observer: z.string().min(1),
  subject: z.string().min(1),
  name: signatureNameSchema,
});

/** 舞台面文本（区域、通路、布景）与运行时共用同一条形状规则：trim 后非空、不含换行。 */
function stageTextSchema(what: string) {
  return z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      const error = entityTextError(value, what);
      if (error !== undefined) {
        ctx.addIssue({ code: "custom", message: error });
      }
    });
}

const stageZoneSchema = z
  .object({
    key: definitionKeySchema("区域 key"),
    name: stageTextSchema("区域 name"),
    situation: stageTextSchema("区域 situation").optional(),
    items: z.array(itemSchema).optional(),
    scenery: itemSchema.optional(),
  })
  .strict()
  .superRefine((zone, ctx) => {
    if (zone.scenery !== undefined && zone.scenery.kind !== "scenery") {
      ctx.addIssue({
        code: "custom",
        message: "区域的 scenery 必须是 scenery 大类道具",
        path: ["scenery", "kind"],
      });
    }
  });

/** 状态效果可见文本是一句「看见的样子」，长度按一句话收紧。 */
const MAX_STATUS_EFFECT_APPEARANCE = 60;

/**
 * 状态效果：静态属性调整、剩余时长与每回合固定数值后果，角色带开局状态。
 * `duration` 省略即永久（-1），非负整数按 actor 回合递减；`invariants` 收紧可调的属性。
 */
const statusEffectSchema = z
  .object({
    key: definitionKeySchema("状态效果 key"),
    name: z.string().trim().min(1),
    content: z.string().trim().min(1),
    duration: z.number().int().min(-1).optional(),
    stats: statsSchema.optional(),
    mode: z.enum(["static", "agent"]).optional(),
    ops: z
      .array(
        z.discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("damage"), damageAmount: z.number().int().positive() }),
          z.strictObject({ kind: z.literal("heal"), healAmount: z.number().int().positive() }),
        ]),
      )
      .optional(),
    /** 看见的样子：一句可见文本，进外观公式；不写就是看不见的效果。 */
    appearance: z.string().trim().min(1).max(MAX_STATUS_EFFECT_APPEARANCE).optional(),
  })
  .strict()
  .superRefine((effect, ctx) => {
    // agent 效果由工具决定后果，带 ops 一定是写错了；static 允许没有 ops（只维护时长）。
    if (effect.mode === "agent" && effect.ops !== undefined) {
      ctx.addIssue({ code: "custom", message: "agent 效果不能声明 ops", path: ["ops"] });
    }
  });

/** 规则插件引用：实现与版本在代码里，内容只选名字与参数。 */
const pluginRefSchema = z
  .object({
    plugin: z.string().trim().min(1),
    version: z.number().int().positive(),
    params: z.unknown(),
  })
  .strict();

/** 玩法规则只开放已知字段；插件参数在 `parseWorldContent` 之后由建局解析器校验。 */
const gameplayRulesSchema = z
  .object({
    strengthDamage: pluginRefSchema.optional(),
    actionOrder: pluginRefSchema.optional(),
    actorDamage: pluginRefSchema.optional(),
    block: pluginRefSchema.optional(),
    hpCap: pluginRefSchema.optional(),
    mitigation: pluginRefSchema.optional(),
    effectStats: pluginRefSchema.optional(),
    itemDamage: pluginRefSchema.optional(),
    sourcePool: pluginRefSchema.optional(),
  })
  .strict();

/** 舞台开场简报：一行「标签：值」；效果定义也写在值里。 */
const stageOpeningBriefingEntrySchema = z
  .object({
    key: definitionKeySchema("舞台开场简报 key"),
    label: z.string().trim().min(1),
    value: z.string().trim().min(1),
  })
  .strict();

const stageGateSchema = z
  .object({
    key: definitionKeySchema("通路 key"),
    name: stageTextSchema("通路 name"),
    situation: stageTextSchema("通路 situation").optional(),
    scenery: itemSchema.optional(),
  })
  .strict()
  .superRefine((gate, ctx) => {
    if (gate.scenery !== undefined && gate.scenery.kind !== "scenery") {
      ctx.addIssue({
        code: "custom",
        message: "通路的 scenery 必须是 scenery 大类道具",
        path: ["scenery", "kind"],
      });
    }
  });

const stageSchema = z
  .object({
    key: definitionKeySchema("舞台 key"),
    name: z.string().min(1),
    profile: z.string(),
    environment: z.string(),
    zones: z.array(stageZoneSchema).optional(),
    gates: z.array(stageGateSchema).optional(),
    actions: z.array(stageActionSchema),
    /** 这一场的开场简报；`environment` 只写现象。 */
    openingBriefing: z.array(stageOpeningBriefingEntrySchema).optional(),
    teleportBlocked: z.boolean().optional(),
  })
  .strict();

/**
 * 技艺：把几个动作捆在一个名字下的内容单元。
 *
 * 动作只含无携带者的动作：`strike` / `cleave` 由武器借出、`use` 由身上的道具借出。
 */
const skillSchema = z
  .object({
    key: definitionKeySchema("技艺 key"),
    name: z.string().trim().min(1),
    description: z.string().trim().min(1),
    actions: z.array(actionKindSchema).min(1),
  })
  .strict();

const actorSchema = z.object({
  key: definitionKeySchema("角色 key"),
  stageKey: z.string().min(1),
  name: z.string().min(1),
  profile: z.string(),
  openingBriefing: z.string().optional(),
  equipment: equipmentSchema.optional(),
  signature: z.object({
    /** 稳定形态，统一写成 `种族:描述`；它是辨认与外观推理的输入。 */
    form: z.string().refine(isValidForm, "form 必须写成 种族:描述"),
    /** 预制外观快照；省略时回退到 form。 */
    appearance: z.string().optional(),
  }),
  stats: statsSchema,
  hp: z.number().optional(),
  /** 默认可控角色标记；每个世界恰好一个，由跨实体不变量校验。 */
  isDefaultPlayerActor: z.boolean().optional(),
  /** 开局是否对旁人隐匿；省略为 false。 */
  concealed: z.boolean().optional(),
  inventory: z.array(itemSchema),
  /** 该角色出身带来的知识标签；空/缺省 = 只读无门槛知识。 */
  knowledgeAccess: z
    .array(z.string().trim().min(1))
    .refine((tags) => new Set(tags).size === tags.length, "knowledgeAccess 不能重复")
    .optional(),
  proficiencies: z.array(skillSchema).optional(),
  statusEffects: z.array(statusEffectSchema).optional(),
  actions: z.array(actionKindSchema),
});

export const worldSchema = z.object({
  contentVersion: z.string().min(1),
  key: definitionKeySchema("世界 key"),
  name: z.string().min(1),
  profile: z.string().min(1),
  campaignSetting: z.string(),
  globalRules: z.string(),
  /**
   * 世界职能宪法：内容层在剧本构建时定档，每个职能恰好一段；缺一个就是解析失败。
   * 细分键（`compact.<主体>`）可选，不写就回落到该职能的主宪法。
   */
  functionPrompts: z.object({
    ...(Object.fromEntries(WORLD_FUNCTION_TYPES.map((fn) => [fn, z.string().min(1)])) as {
      [K in WorldFunction]: z.ZodString;
    }),
    ...(Object.fromEntries(
      FUNCTION_PROMPT_VARIANTS.map((key) => [key, z.string().min(1).optional()]),
    ) as { [K in (typeof FUNCTION_PROMPT_VARIANTS)[number]]: z.ZodOptional<z.ZodString> }),
  }),
  gameplayRules: gameplayRulesSchema.optional(),
  stages: z.array(stageSchema).min(1),
  passages: z.array(
    z.object({
      from: z.string().min(1),
      to: z.string().min(1),
      /** 两端通路的 key；存在性与归属在 `invariants.ts` 校验。 */
      fromGate: z.string().trim().min(1),
      toGate: z.string().trim().min(1),
      /** from → to；省略即 open。 */
      forward: z.enum(["open", "sealed", "none"]).optional(),
      /** to → from；省略即 open。 */
      backward: z.enum(["open", "sealed", "none"]).optional(),
    }),
  ),
  actors: z.array(actorSchema),
  signatureNames: z.array(worldSignatureNameSchema).optional(),
  visitedStages: z.array(worldVisitedStageSchema).optional(),
  actions: z.array(worldActionSchema),
});
