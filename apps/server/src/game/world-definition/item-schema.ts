import { statsSchema } from "@ai-trpg/engine/stats/schema";
import { z } from "zod";
import { triggerDamageAllowedAt, triggerTargetsActor } from "../actions/affix-triggers";
import {
  CARRIED_ACTION_KINDS,
  CARRIED_ACTIONS_BY_ITEM_KIND,
  carriedActionsForKind,
  isSlotActionKind,
  MULTI_TARGET_ACTION_KINDS,
  SLOT_ACTION_KINDS,
} from "../actions/catalog";
import type { ActionKind } from "../kernel/actor-action";
import {
  AFFIX_TRIGGER_KINDS,
  type AffixesByTriggerKind,
  type AffixStatRef,
  affixHasDamageOp,
} from "../kernel/affixes";
import { entityTextError } from "../kernel/entity-text";
import { ITEM_KINDS, isStackableKind } from "../kernel/item-kinds";
import type { Item } from "../kernel/item-state";
import { OBSERVATION_TEMPLATE_REFS } from "../kernel/observation-template";
import { definitionKeySchema } from "./key-schema";

/**
 * 道具定义的内容校验：只查这件道具自己的字段是否自洽。
 *
 * 需要看整张世界的规则（名字、文本泄漏、能力清单）在 `./invariants.ts`。
 */

const itemKindSchema = z.enum(ITEM_KINDS);

function itemTextSchema(what: string) {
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

/** 道具动作字段只写槽位动作；`use` / `fit` 由对应词缀派生，写进 `actions` 会被拒绝。 */
const affixActionKindSchema = z.enum(CARRIED_ACTION_KINDS satisfies readonly ActionKind[]);

/** 静态词缀文本能引用的数值全集：宿主 `Stats.damage`，角色侧结算期现算，词缀侧是局部值。 */
const statRefValues = [
  "actor.damage",
  "item.damage",
  "affix.damage",
] as const satisfies readonly AffixStatRef[];

const damagePluginRefSchema = z.strictObject({
  kind: z.literal("damage"),
  plugin: z.string().min(1),
  version: z.number().int().positive(),
  params: z.unknown().refine((value) => value !== undefined, "插件参数必填"),
});

/** 观察模板按段组织：文本段写可见事实，引用段只指引擎事实；角色名由运行时守卫拦截。 */
const observationTemplateSegmentSchema = z.union([
  z.strictObject({
    text: z
      .string()
      .min(1)
      .refine((text) => text.trim().length > 0, "观察模板文本片段不能为空"),
  }),
  z.strictObject({ ref: z.enum(OBSERVATION_TEMPLATE_REFS) }),
]);

const observationTemplateSchema = z.array(observationTemplateSegmentSchema).min(1);

const affixOpSchema = z.discriminatedUnion("kind", [
  damagePluginRefSchema,
  z.strictObject({
    kind: z.literal("observe"),
    template: observationTemplateSchema,
    visibility: z.enum(["stage", "target"]).optional(),
  }),
]);

const affixModeSchema = z.enum(["static", "agent"]);

const affixDefinitionSchema = z
  .object({
    key: definitionKeySchema("词缀 key"),
    name: z.string().min(1),
    content: z.string().min(1),
    mode: affixModeSchema.optional(),
    stats: statsSchema.optional(),
    ops: z.array(affixOpSchema).optional(),
  })
  .strict()
  .superRefine((affix, ctx) => {
    const mode = affix.mode ?? "static";
    // 静态词缀必须给出可执行的 op；agent 词缀的效果由工具决定，带 ops 一定是写错了。
    if (mode === "static" && (affix.ops?.length ?? 0) === 0) {
      ctx.addIssue({ code: "custom", message: "static 词缀必须至少声明一个 op", path: ["ops"] });
    }
    if (mode === "agent" && affix.ops !== undefined) {
      ctx.addIssue({ code: "custom", message: "agent 词缀不能声明 ops", path: ["ops"] });
    }
    if (mode === "static") {
      // content 只做展示与 prompt 渲染：引用的属性必须能被结算侧解析。
      const allowed = new Set<string>(statRefValues);
      allowed.add("item.name");
      for (const match of affix.content.matchAll(/\{\{([^}]+)\}\}/g)) {
        const token = match[1]?.trim() ?? "";
        if (!allowed.has(token)) {
          ctx.addIssue({
            code: "custom",
            message: `词缀文本引用了未知属性: ${token}`,
            path: ["content"],
          });
        }
      }
    }
  });

const affixListSchema = z.array(affixDefinitionSchema);

/** 触发清单与类型同源：加一个触发只需要改 `AFFIX_TRIGGER_KINDS`。 */
const affixTriggersSchema = z
  .object(
    Object.fromEntries(AFFIX_TRIGGER_KINDS.map((trigger) => [trigger, affixListSchema.optional()])),
  )
  .strict() as unknown as z.ZodType<AffixesByTriggerKind>;

/** 递归组合：每个组成项本身也是完整 Item，可继续携带 components。 */
export const itemSchema: z.ZodType<Item> = z.lazy(() => itemObjectSchema);

const itemObjectSchema = z
  .object({
    key: definitionKeySchema("道具 key"),
    name: z.string().min(1),
    look: itemTextSchema("道具 look"),
    description: itemTextSchema("道具 description").optional(),
    kind: itemKindSchema,
    count: z.number().int().positive().optional(),
    stats: statsSchema.optional(),
    /** 这件道具授予的动作最多指向几个目标；省略时物化为 1，大于 1 需要多目标动作。 */
    maxTargets: z.number().int().min(1).optional(),
    affixes: affixTriggersSchema.optional(),
    actions: z.array(affixActionKindSchema).optional(),
    /** 组成这件道具的道具；无组合为空数组，缺省归一为 []。 */
    components: z.array(itemSchema).default([]),
    /** 饰品是否让旁人被动感知；accessory 必填，其它大类不得声明。 */
    participatesInAppearance: z.boolean().optional(),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.kind === "scenery") {
      if (item.stats !== undefined) {
        ctx.addIssue({ code: "custom", message: "scenery 不能声明 stats", path: ["stats"] });
      }
      if (item.affixes !== undefined) {
        ctx.addIssue({ code: "custom", message: "scenery 不能声明 affixes", path: ["affixes"] });
      }
      if (item.actions !== undefined) {
        ctx.addIssue({ code: "custom", message: "scenery 不能声明 actions", path: ["actions"] });
      }
      if (item.maxTargets !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: "scenery 不能声明 maxTargets",
          path: ["maxTargets"],
        });
      }
      if (item.participatesInAppearance !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: "scenery 不能声明 participatesInAppearance",
          path: ["participatesInAppearance"],
        });
      }
    }
    if (item.count !== undefined && item.count > 1 && !isStackableKind(item.kind)) {
      ctx.addIssue({
        code: "custom",
        message: `不可堆叠的道具 count 只能为 1: ${item.kind}`,
        path: ["count"],
      });
    }
    // 饰品在题材之间的语义不固定：项链看得见，植入物看不见。要不要被旁人感知归内容，
    // 因此没有默认值——漏写会报错，而不是静默生成一个看不见的饰品。
    if (item.participatesInAppearance !== undefined && item.kind !== "accessory") {
      ctx.addIssue({
        code: "custom",
        message: "只有 accessory 可以声明 participatesInAppearance",
        path: ["participatesInAppearance"],
      });
    }
    if (item.kind === "accessory" && item.participatesInAppearance === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "accessory 必须声明 participatesInAppearance",
        path: ["participatesInAppearance"],
      });
    }
    const declared = item.actions ?? [];
    if (new Set(declared).size !== declared.length) {
      ctx.addIssue({
        code: "custom",
        message: "item.actions 不能重复声明同一个动作",
        path: ["actions"],
      });
    }
    const heldInActions = declared.filter((kind) => !isSlotActionKind(kind));
    if (heldInActions.length > 0) {
      const triggers = heldInActions.map((kind) => `affixes.${kind}`).join(" / ");
      ctx.addIssue({
        code: "custom",
        message: `${heldInActions.join("、")} 由 ${triggers} 派生，不要写进 actions：持有这件道具的角色会自动获得它`,
        path: ["actions"],
      });
    }
    // 指不到角色的触发：不能声明伤害（没有角色目标），观察模板也不能只写给目标。
    for (const trigger of AFFIX_TRIGGER_KINDS) {
      const triggerAffixes = item.affixes?.[trigger] ?? [];
      if (triggerAffixes.some(affixHasDamageOp) && !triggerDamageAllowedAt(trigger, "actor")) {
        ctx.addIssue({
          code: "custom",
          message: `affixes.${trigger} 只能声明 observe：它指不到角色，没有伤害目标`,
          path: ["affixes", trigger],
        });
      }
      if (triggerTargetsActor(trigger)) {
        continue;
      }
      triggerAffixes.forEach((affix, affixIndex) => {
        (affix.ops ?? []).forEach((op, opIndex) => {
          if (op.kind === "observe" && op.visibility === "target") {
            ctx.addIssue({
              code: "custom",
              message: `affixes.${trigger} 指不到角色，观察模板的 visibility 只能是 stage`,
              path: ["affixes", trigger, affixIndex, "ops", opIndex, "visibility"],
            });
          }
        });
      });
    }
    // 没登记的大类声明槽位动作一定是内容写错了，而不是“暂时不生效”。
    const grantable = carriedActionsForKind(item.kind);
    const unknown = declared.filter((kind) => isSlotActionKind(kind) && !grantable.includes(kind));
    if (unknown.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: `${item.kind} 不能声明动作 ${unknown.join("、")}；携带者只有 ${Object.keys(
          CARRIED_ACTIONS_BY_ITEM_KIND,
        ).join(" / ")}`,
        path: ["actions"],
      });
    }
    // 目标数是「这个动作能指向几个目标」的上限：不授予动作的道具没有可说的目标数。
    if (item.maxTargets !== undefined && declared.length === 0) {
      ctx.addIssue({
        code: "custom",
        message: "maxTargets 只对声明了 actions 的道具成立",
        path: ["maxTargets"],
      });
    }
    // 每个槽位动作都自带一套词缀：没有对应列表就会变成“能打但打不出伤害”。
    // 无条件是两回事：挥击与横扫各自声明，互不借用。
    for (const trigger of SLOT_ACTION_KINDS) {
      if (item.actions?.includes(trigger) && (item.affixes?.[trigger]?.length ?? 0) === 0) {
        ctx.addIssue({
          code: "custom",
          message: `声明 ${trigger} 的道具必须声明 affixes.${trigger}`,
          path: ["affixes", trigger],
        });
      }
    }
    // 上限与动作要互相成立：多目标动作至少容得下两个，没有多目标动作就不该有上限。
    const multiTarget = declared.filter((kind) =>
      (MULTI_TARGET_ACTION_KINDS as readonly ActionKind[]).includes(kind),
    );
    if (multiTarget.length > 0 && (item.maxTargets ?? 1) < 2) {
      ctx.addIssue({
        code: "custom",
        message: `声明 ${multiTarget.join("、")} 必须声明 maxTargets ≥ 2`,
        path: ["maxTargets"],
      });
    }
    if (multiTarget.length === 0 && (item.maxTargets ?? 1) > 1) {
      ctx.addIssue({
        code: "custom",
        message: "maxTargets > 1 需要同时声明多目标动作",
        path: ["maxTargets"],
      });
    }
  });

/** 槽位键固定为 weapon / armor / accessory；值是该 actor 随身道具的 key。 */
export const equipmentSchema = z.strictObject({
  weapon: z.string().min(1).optional(),
  armor: z.string().min(1).optional(),
  accessory: z.string().min(1).optional(),
});
