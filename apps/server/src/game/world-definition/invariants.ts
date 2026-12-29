import { effectStatKeysOf, GAMEPLAY_RULES } from "@ai-trpg/engine/rule-slots";
import { FINAL_STAT_KEYS, STAT_KEYS } from "@ai-trpg/engine/stats";
import type { z } from "zod";
import { auditEntityIdentities, formatIdentityCollision } from "../entity-identity/collisions";
import { collectWorldIdentityEntries } from "../entity-identity/content";
import { normalizeEntityName } from "../entity-identity/normalize";
import { findStageNameLeaks, findTextLeaks } from "../kernel/addressing/guard";
import { createNameMatcher } from "../kernel/addressing/name-match";
import { EQUIPMENT_SLOT_KINDS, EQUIPMENT_SLOTS } from "../kernel/item-kinds";
import type { StatusEffectInput } from "../kernel/status-effects";
import type { Actor, World } from "./types";

/**
 * 跨实体的内容不变量：名字、文本泄漏、区域与能力清单。
 *
 * 这些规则都要看整张世界图，所以不塞回 `schema.ts` 的 zod 形状里；
 * 由 `index.ts` 接在形状之后执行。
 */
export function checkWorldInvariants(world: World, ctx: z.RefinementCtx): void {
  // 职能宪法由内容层定档，但框架要确认它真的带上了这一局的设定与规则。
  checkFunctionPrompts(world, ctx);
  // 同类型内名字与 key 按定义唯一；跨类型不限，道具不参与。
  checkNamesUnique(world, ctx);
  // 设定里写了别人的真名，就必须同时把这条认知写成称呼：真名不是自动知识。
  checkActorCognitionNames(world, ctx);
  // key 是内容引用的稳定标识：同类型重复会静默指向另一样东西。
  checkKeysUnique(world, ctx);
  // 默认可控角色恰好一个。
  checkDefaultPlayerActor(world, ctx);
  // 两端舞台、通路与方向都必须成立。
  checkPassages(world, ctx);
  const actorNames = world.actors.map((actor) => actor.name);
  const stageNames = world.stages.map((stage) => stage.name);
  const effectStatKeys = effectStatKeysOf(
    world.gameplayRules?.effectStats ?? GAMEPLAY_RULES.effectStats,
  );
  // 环境文本只能点名「从本舞台走得到的舞台」；未通的通道对面叫什么，要靠发现与对话浮出来。
  const visibleStageNames = (stageKey: string): Set<string> => {
    const visible = new Set<string>();
    for (const stage of world.stages) {
      if (stage.key === stageKey) {
        visible.add(stage.name);
      }
    }
    for (const passage of world.passages) {
      const forward = passage.forward ?? "open";
      const backward = passage.backward ?? "open";
      // 任一方向开放，两端就彼此可见：环境可以写看得见的邻居，但不因此获得通行权。
      if (forward !== "open" && backward !== "open") {
        continue;
      }
      const neighborKey =
        passage.from === stageKey ? passage.to : passage.to === stageKey ? passage.from : undefined;
      const neighbor = world.stages.find((stage) => stage.key === neighborKey);
      if (neighbor) {
        visible.add(neighbor.name);
      }
    }
    return visible;
  };
  world.stages.forEach((stage, index) => {
    checkEntityName(stage.name, ["stages", index, "name"], ctx);
    const leaks = [
      ...findTextLeaks(stage.environment, actorNames),
      ...findStageNameLeaks(stage.environment, stageNames, visibleStageNames(stage.key)),
    ];
    if (leaks.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: `environment 不能包含角色名或尚未打通的舞台名: ${leaks
          .map((leak) => leak.token)
          .join("、")}`,
        path: ["stages", index, "environment"],
      });
    }
    const entryKeys = new Set<string>();
    const entryLabels = new Set<string>();
    (stage.openingBriefing ?? []).forEach((entry, entryIndex) => {
      if (entryKeys.has(entry.key)) {
        ctx.addIssue({
          code: "custom",
          message: `舞台开场简报的 key 重复: ${entry.key}`,
          path: ["stages", index, "openingBriefing", entryIndex, "key"],
        });
      }
      entryKeys.add(entry.key);
      const label = normalizeEntityName(entry.label);
      if (entryLabels.has(label)) {
        ctx.addIssue({
          code: "custom",
          message: `舞台开场简报的 label 重复: ${entry.label}`,
          path: ["stages", index, "openingBriefing", entryIndex, "label"],
        });
      }
      entryLabels.add(label);
      // 开场简报是舞台面的全知文本；若里面写了要施予的效果定义，它会被抄进
      // 「写给当事人」的规则文本与旁人看得见的外观，那两处不许出现角色名。
      const leaks = findTextLeaks(entry.value, actorNames);
      if (leaks.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: `舞台开场简报不能包含角色名（会被抄进给角色看的文本）: ${leaks
            .map((leak) => leak.token)
            .join("、")}`,
          path: ["stages", index, "openingBriefing", entryIndex, "value"],
        });
      }
    });
    if (!stage.actions.includes("submit_environment")) {
      ctx.addIssue({
        code: "custom",
        message: "每个舞台都必须声明 submit_environment",
        path: ["stages", index, "actions"],
      });
    }
    const zoneNames = new Set<string>();
    const zoneKeys = new Set<string>();
    stage.zones?.forEach((zone, zoneIndex) => {
      if (zoneKeys.has(zone.key)) {
        ctx.addIssue({
          code: "custom",
          message: `区域 key 重复: ${zone.key}`,
          path: ["stages", index, "zones", zoneIndex, "key"],
        });
      }
      zoneKeys.add(zone.key);
      checkItemNames(zone.items ?? [], ["stages", index, "zones", zoneIndex, "items"], ctx);
      for (const [itemIndex, item] of (zone.items ?? []).entries()) {
        if (item.kind === "scenery") {
          ctx.addIssue({
            code: "custom",
            message: "区域 items 不能放 scenery 布景；请挂到区域的 scenery 位",
            path: ["stages", index, "zones", zoneIndex, "items", itemIndex, "kind"],
          });
        }
      }
      const zoneScenery = zone.scenery;
      if (zoneScenery !== undefined) {
        checkItemNames([zoneScenery], ["stages", index, "zones", zoneIndex, "scenery"], ctx);
        if (zoneScenery.kind !== "scenery") {
          ctx.addIssue({
            code: "custom",
            message: "区域的 scenery 必须是 scenery 大类道具",
            path: ["stages", index, "zones", zoneIndex, "scenery", "kind"],
          });
        }
      }
      const zoneName = normalizeEntityName(zone.name);
      if (zoneNames.has(zoneName)) {
        ctx.addIssue({
          code: "custom",
          message: `区域名字重复: ${zone.name}`,
          path: ["stages", index, "zones", zoneIndex, "name"],
        });
      }
      zoneNames.add(zoneName);
      const zoneText = [
        zone.name,
        zone.situation ?? "",
        zoneScenery?.name ?? "",
        zoneScenery?.look ?? "",
        zoneScenery?.description ?? "",
      ].join("\n");
      const zoneLeaks = [
        ...findTextLeaks(zoneText, actorNames),
        ...findStageNameLeaks(zoneText, stageNames, visibleStageNames(stage.key)),
      ];
      if (zoneLeaks.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: `区域与布景不能包含角色名或尚未打通的舞台名: ${zoneLeaks
            .map((leak) => leak.token)
            .join("、")}`,
          path: ["stages", index, "zones", zoneIndex],
        });
      }
    });
    stage.gates?.forEach((gate, gateIndex) => {
      checkEntityName(gate.name, ["stages", index, "gates", gateIndex, "name"], ctx);
      const scenery = gate.scenery;
      const gateText = [
        gate.name,
        gate.situation ?? "",
        scenery?.name ?? "",
        scenery?.look ?? "",
        scenery?.description ?? "",
      ].join("\n");
      const gateLeaks = [
        ...findTextLeaks(gateText, actorNames),
        ...findStageNameLeaks(gateText, stageNames, visibleStageNames(stage.key)),
      ];
      if (gateLeaks.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: `通路与布景不能包含角色名或尚未打通的舞台名: ${gateLeaks
            .map((leak) => leak.token)
            .join("、")}`,
          path: ["stages", index, "gates", gateIndex],
        });
      }
      if (scenery !== undefined) {
        checkItemNames([scenery], ["stages", index, "gates", gateIndex, "scenery"], ctx);
        if (scenery.kind !== "scenery") {
          ctx.addIssue({
            code: "custom",
            message: "通路的 scenery 必须是 scenery 大类道具",
            path: ["stages", index, "gates", gateIndex, "scenery", "kind"],
          });
        }
      }
    });
  });
  world.actors.forEach((actor, index) => {
    checkEntityName(actor.name, ["actors", index, "name"], ctx);
    checkItemNames(actor.inventory, ["actors", index, "inventory"], ctx);
    for (const [itemIndex, item] of actor.inventory.entries()) {
      if (item.kind === "scenery") {
        ctx.addIssue({
          code: "custom",
          message: "scenery 布景只能挂在通路或区域的布景位上，不能出现在角色背包里",
          path: ["actors", index, "inventory", itemIndex, "kind"],
        });
      }
    }
    checkProficiencies(actor, index, ctx);
    checkActorSourcesOnly(actor, index, ctx);
    checkActorEquipment(actor, index, ctx);
    checkStatusEffects(
      actor.statusEffects,
      ["actors", index, "statusEffects"],
      { actorNames, stageNames, effectStatKeys },
      ctx,
    );
    checkActorStageNames(actor, index, visitedStageKeys(world), visibleStageNames, stageNames, ctx);
  });
}

/** 初始穿戴只能指向自己背包里的道具 key，且大类要进得去这个槽。 */
function checkActorEquipment(actor: Actor, index: number, ctx: z.RefinementCtx): void {
  const byKey = new Map(actor.inventory.map((item) => [item.key.trim(), item] as const));
  for (const slot of EQUIPMENT_SLOTS) {
    const key = actor.equipment?.[slot];
    if (key === undefined) {
      continue;
    }
    const item = byKey.get(key.trim());
    if (!item) {
      ctx.addIssue({
        code: "custom",
        message: `穿戴引用的道具不在背包里: ${key}`,
        path: ["actors", index, "equipment", slot],
      });
      continue;
    }
    if (!EQUIPMENT_SLOT_KINDS[slot].includes(item.kind)) {
      ctx.addIssue({
        code: "custom",
        message: `道具不能放进${slot}槽: ${key}`,
        path: ["actors", index, "equipment", slot],
      });
    }
  }
}

/**
 * 角色自己的文本（设定、开局简报）只能点名它去过或看得见的相邻舞台。
 *
 * 与舞台 environment 同一条规则，只是允许集从「这个舞台」换成「这个角色」：起点算去过，
 * 开局到访算去过，其余只到看得见的相邻舞台为止。再远的地名得靠走到、听到或查到，
 * 不能让设定替它宣布发现。同名是常用词时，写清楚它看得见的样子即可。
 *
 * 匹配与守卫同口径（归一化与文字边界），同义说法仍会漏过去。它回答的是「名字有没有越界」，
 * 不回答「这句话该不该写」。外观与形态更严：谁都能看见，所以一个舞台名都不能有。
 */
function checkActorStageNames(
  actor: Actor,
  actorIndex: number,
  visited: ReadonlyMap<string, ReadonlySet<string>>,
  visibleStageNames: (stageKey: string) => Set<string>,
  stageNames: readonly string[],
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>([actor.stageKey, ...(visited.get(actor.key) ?? [])]);
  const allowed = new Set<string>();
  for (const stageKey of seen) {
    for (const name of visibleStageNames(stageKey)) {
      allowed.add(name);
    }
  }
  const fields = [
    { key: "profile" as const, text: actor.profile },
    { key: "openingBriefing" as const, text: actor.openingBriefing ?? "" },
  ];
  for (const field of fields) {
    const leaks = findStageNameLeaks(field.text, stageNames, allowed);
    if (leaks.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: `actor「${actor.name}」的 ${field.key} 提到了它没去过、也看不见的舞台: ${leaks
          .map((leak) => leak.token)
          .join("、")}；先补 visitedStages，或改写成它看得见的样子`,
        path: ["actors", actorIndex, field.key],
      });
    }
  }

  // 外观与形态是所有看见它的人都会读到的一句话：没有允许集，任何舞台名都不行，
  // 否则一个人站在那里就能替旁人宣布地名。
  const appearanceLeaks = findStageNameLeaks(
    [actor.signature.form, actor.signature.appearance ?? ""].join("\n"),
    stageNames,
    new Set<string>(),
  );
  if (appearanceLeaks.length > 0) {
    ctx.addIssue({
      code: "custom",
      message: `actor「${actor.name}」的形态与外观不能包含舞台名: ${appearanceLeaks
        .map((leak) => leak.token)
        .join("、")}；外观谁都能看见，不能替旁人宣布地名`,
      path: ["actors", actorIndex, "signature"],
    });
  }
}

/** 通道的两端舞台、通路实体、方向与无序唯一性。 */
function checkPassages(world: World, ctx: z.RefinementCtx): void {
  const stagesByKey = new Map(world.stages.map((stage) => [stage.key, stage]));
  const pairs = new Set<string>();
  const referencedGates = new Map<string, Set<string>>();
  for (const stage of world.stages) {
    referencedGates.set(stage.key, new Set<string>());
  }

  world.passages.forEach((passage, index) => {
    const path = ["passages", index];
    const from = stagesByKey.get(passage.from);
    if (!from) {
      ctx.addIssue({
        code: "custom",
        message: `通道引用了不存在的起点舞台: ${passage.from}`,
        path: [...path, "from"],
      });
    }
    const to = stagesByKey.get(passage.to);
    if (!to) {
      ctx.addIssue({
        code: "custom",
        message: `通道引用了不存在的终点舞台: ${passage.to}`,
        path: [...path, "to"],
      });
    }
    if (from && to && from.key === to.key) {
      ctx.addIssue({
        code: "custom",
        message: "通道两端不能是同一座舞台",
        path: [...path, "to"],
      });
    }
    if (from && !from.gates?.some((gate) => gate.key === passage.fromGate)) {
      ctx.addIssue({
        code: "custom",
        message: `通路不在起点舞台「${from.name}」: ${passage.fromGate}`,
        path: [...path, "fromGate"],
      });
    }
    if (to && !to.gates?.some((gate) => gate.key === passage.toGate)) {
      ctx.addIssue({
        code: "custom",
        message: `通路不在终点舞台「${to.name}」: ${passage.toGate}`,
        path: [...path, "toGate"],
      });
    }
    if (from) {
      referencedGates.get(from.key)?.add(passage.fromGate);
    }
    if (to) {
      referencedGates.get(to.key)?.add(passage.toGate);
    }
    const forward = passage.forward ?? "open";
    const backward = passage.backward ?? "open";
    if (forward === "none" && backward === "none") {
      ctx.addIssue({
        code: "custom",
        message: "通道至少需要一个方向",
        path,
      });
    }
    if (forward === "sealed" && from && !from.actions.includes("open_passage")) {
      ctx.addIssue({
        code: "custom",
        message: `封闭方向需要起点舞台声明 open_passage: ${passage.from}`,
        path: [...path, "forward"],
      });
    }
    if (backward === "sealed" && to && !to.actions.includes("open_passage")) {
      ctx.addIssue({
        code: "custom",
        message: `封闭方向需要终点舞台声明 open_passage: ${passage.to}`,
        path: [...path, "backward"],
      });
    }
    const pair = [passage.from, passage.to].sort().join("\u0000");
    if (pairs.has(pair)) {
      ctx.addIssue({
        code: "custom",
        message: `同一对舞台只能有一条通道: ${passage.from} ↔ ${passage.to}`,
        path,
      });
    }
    pairs.add(pair);
  });

  // 每个声明出来的通路都应被至少一条通道引用；悬空声明说明内容写漏了端点。
  world.stages.forEach((stage, stageIndex) => {
    (stage.gates ?? []).forEach((gate, gateIndex) => {
      if (!referencedGates.get(stage.key)?.has(gate.key)) {
        ctx.addIssue({
          code: "custom",
          message: `通路没有被任何通道引用: ${gate.key}`,
          path: ["stages", stageIndex, "gates", gateIndex],
        });
      }
    });
  });
}

/** `visitedStages` 按 actor 分组；只用作内容校验的允许集。 */
function visitedStageKeys(world: World): Map<string, Set<string>> {
  const visited = new Map<string, Set<string>>();
  for (const visit of world.visitedStages ?? []) {
    const stages = visited.get(visit.actor) ?? new Set<string>();
    stages.add(visit.stage);
    visited.set(visit.actor, stages);
  }
  return visited;
}

/**
 * 状态效果的内容约束：只调有读点的源属性；`content` 与 `appearance` 不点名角色与舞台，
 * 可见文本一句一行；`key` 的唯一性由 `checkKeysUnique` 负责。
 */
function checkStatusEffects(
  effects: readonly StatusEffectInput[] | undefined,
  path: readonly (string | number)[],
  names: {
    actorNames: readonly string[];
    stageNames: readonly string[];
    effectStatKeys: readonly string[];
  },
  ctx: z.RefinementCtx,
): void {
  const allowed = new Set<string>(names.effectStatKeys);
  effects?.forEach((effect, index) => {
    const effectPath = [...path, index];
    for (const field of ["appearance", "content"] as const) {
      const text = effect[field];
      if (text === undefined) {
        continue;
      }
      const leaks = [
        ...findTextLeaks(text, names.actorNames),
        ...findStageNameLeaks(text, names.stageNames, new Set<string>()),
      ];
      if (leaks.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: `状态效果的${field === "appearance" ? "可见文本" : "规则文本"}不能包含角色名或舞台名: ${leaks
            .map((leak) => leak.token)
            .join("、")}；效果文本里不点名`,
          path: [...effectPath, field],
        });
      }
      if (field === "appearance" && text.includes("\n")) {
        ctx.addIssue({
          code: "custom",
          message: "状态效果的可见文本只能写一行",
          path: [...effectPath, field],
        });
      }
    }
    for (const key of STAT_KEYS) {
      if (allowed.has(key) || (effect.stats?.[key] ?? 0) === 0) {
        continue;
      }
      ctx.addIssue({
        code: "custom",
        message: `状态效果不能调整 ${key}：本局白名单是（${names.effectStatKeys.join("/")}）`,
        path: [...effectPath, "stats", key],
      });
    }
  });
}

/**
 * 角色只带源属性：`damage` / `block` 是终值，结算期由源属性现算，只有道具能声明。
 *
 * 允许内容写下去会得到「写了却不生效」的静默错，所以直接拒绝——防御来自穿戴、
 * 力量进伤害这类口径归玩法层，不归内容。
 */
function checkActorSourcesOnly(actor: Actor, actorIndex: number, ctx: z.RefinementCtx): void {
  for (const key of FINAL_STAT_KEYS) {
    if (actor.stats[key] === 0) {
      continue;
    }
    ctx.addIssue({
      code: "custom",
      message: `角色不能自带终值 ${key}：它由源属性现算，终值只属于道具`,
      path: ["actors", actorIndex, "stats", key],
    });
  }
}

/**
 * 技艺是动作的第二个来源，所以一个动作只能有一个出处。
 *
 * 写在 `actions` 里的动作不能再被技艺带一遍，两项技艺也不能带同一个动作：
 * 重复不产生额外授权，只让「谁给了这个动作」变得说不清。
 */
function checkProficiencies(actor: Actor, actorIndex: number, ctx: z.RefinementCtx): void {
  const owner = new Map<string, string>();
  for (const action of actor.actions) {
    if (owner.has(action)) {
      ctx.addIssue({
        code: "custom",
        message: `动作 ${action} 在 actions 里重复声明`,
        path: ["actors", actorIndex, "actions"],
      });
    }
    owner.set(action, "actions");
  }
  const seen = new Set<string>();
  const seenNames = new Set<string>();
  actor.proficiencies?.forEach((skill, index) => {
    const path = ["actors", actorIndex, "proficiencies", index];
    if (seen.has(skill.key)) {
      ctx.addIssue({
        code: "custom",
        message: `技艺 key 重复: ${skill.key}`,
        path: [...path, "key"],
      });
    }
    seen.add(skill.key);
    const skillName = normalizeEntityName(skill.name);
    if (seenNames.has(skillName)) {
      ctx.addIssue({
        code: "custom",
        message: `技艺名字重复: ${skill.name}`,
        path: [...path, "name"],
      });
    }
    seenNames.add(skillName);
    for (const action of skill.actions) {
      const existing = owner.get(action);
      if (existing !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: `动作 ${action} 已经有来源（${existing}），不能重复声明`,
          path: [...path, "actions"],
        });
      }
      owner.set(action, skill.name);
    }
  });

  // 隐匿或藏身是内容给的状态/能力；主动现身必须同时由内容声明，运行时不会补动作。
  const merged = new Set([
    ...actor.actions,
    ...(actor.proficiencies ?? []).flatMap((skill) => skill.actions),
  ]);
  if (((actor.concealed ?? false) || merged.has("hide")) && !merged.has("reveal")) {
    ctx.addIssue({
      code: "custom",
      message: "声明了 concealed 或 hide，就必须同时声明 reveal：运行时不会补动作",
      path: ["actors", actorIndex, "actions"],
    });
  }
}

/**
 * 名字要在句子里被当成一个整体扫出来：不能含空白与 `.`，它们会把名字切成两半或与句读混在一起。
 */
function checkEntityName(raw: string, path: (string | number)[], ctx: z.RefinementCtx): void {
  if (/[\s.]/.test(raw)) {
    ctx.addIssue({
      code: "custom",
      message: "名称不能包含空白或 .",
      path,
    });
  }
}

/** 道具名只校验写法。 */
function checkItemNames(
  items: readonly { name: string }[],
  path: (string | number)[],
  ctx: z.RefinementCtx,
): void {
  items.forEach((item, index) => {
    checkEntityName(item.name, [...path, index, "name"], ctx);
  });
}

/** 内容 key 按类型各自判重；跨类型与道具不参与。词缀、状态效果同 key 同名视为同一份定义。 */
function checkKeysUnique(world: World, ctx: z.RefinementCtx): void {
  type EntryLabel = "世界" | "舞台" | "通路" | "角色" | "状态效果" | "词缀";
  type KeyEntry = {
    kind: "world" | "stage" | "gate" | "actor" | "affix" | "statusEffect";
    key: string;
    name: string;
    path: (string | number)[];
    label: EntryLabel;
  };
  const entries: KeyEntry[] = [
    { kind: "world", key: world.key, name: world.name, path: ["key"], label: "世界" },
  ];

  const pushAffixes = (
    affixes: World["actors"][number]["inventory"][number]["affixes"] | undefined,
    path: (string | number)[],
  ): void => {
    for (const [trigger, list] of Object.entries(affixes ?? {})) {
      (list ?? []).forEach((affix, index) => {
        entries.push({
          kind: "affix",
          key: affix.key,
          name: affix.name,
          path: [...path, trigger, index, "key"],
          label: "词缀",
        });
      });
    }
  };

  world.stages.forEach((stage, stageIndex) => {
    entries.push({
      kind: "stage",
      key: stage.key,
      name: stage.name,
      path: ["stages", stageIndex, "key"],
      label: "舞台",
    });
    (stage.zones ?? []).forEach((zone, zoneIndex) => {
      (zone.items ?? []).forEach((item, itemIndex) => {
        pushAffixes(item.affixes, [
          "stages",
          stageIndex,
          "zones",
          zoneIndex,
          "items",
          itemIndex,
          "affixes",
        ]);
      });
      if (zone.scenery !== undefined) {
        pushAffixes(zone.scenery.affixes, [
          "stages",
          stageIndex,
          "zones",
          zoneIndex,
          "scenery",
          "affixes",
        ]);
      }
    });
    (stage.gates ?? []).forEach((gate, gateIndex) => {
      entries.push({
        kind: "gate",
        key: `${stage.key}/${gate.key}`,
        name: gate.name,
        path: ["stages", stageIndex, "gates", gateIndex, "key"],
        label: "通路",
      });
      if (gate.scenery !== undefined) {
        pushAffixes(gate.scenery.affixes, [
          "stages",
          stageIndex,
          "gates",
          gateIndex,
          "scenery",
          "affixes",
        ]);
      }
    });
  });

  world.actors.forEach((actor, actorIndex) => {
    entries.push({
      kind: "actor",
      key: actor.key,
      name: actor.name,
      path: ["actors", actorIndex, "key"],
      label: "角色",
    });
    actor.inventory.forEach((item, itemIndex) => {
      pushAffixes(item.affixes, ["actors", actorIndex, "inventory", itemIndex, "affixes"]);
    });
    (actor.statusEffects ?? []).forEach((effect, effectIndex) => {
      entries.push({
        kind: "statusEffect",
        key: effect.key,
        name: effect.name,
        path: ["actors", actorIndex, "statusEffects", effectIndex, "key"],
        label: "状态效果",
      });
    });
  });

  const groups = new Map<string, KeyEntry[]>();
  for (const entry of entries) {
    const key = entry.key.trim();
    if (key.length === 0) {
      ctx.addIssue({
        code: "custom",
        message: `${entry.label} key 不能为空`,
        path: entry.path,
      });
      continue;
    }
    const groupKey = `${entry.kind}\u0000${key}`;
    groups.set(groupKey, [...(groups.get(groupKey) ?? []), { ...entry, key }]);
  }

  for (const group of groups.values()) {
    const first = group[0];
    if (!first || group.length < 2) {
      continue;
    }
    const reusable = first.kind === "affix" || first.kind === "statusEffect";
    for (const entry of group.slice(1)) {
      if (reusable && normalizeEntityName(entry.name) === normalizeEntityName(first.name)) {
        continue;
      }
      ctx.addIssue({
        code: "custom",
        message: duplicateKeyMessage(first.label, first.key),
        path: entry.path,
      });
    }
  }
}

function duplicateKeyMessage(
  label: "世界" | "舞台" | "通路" | "角色" | "状态效果" | "词缀",
  key: string,
): string {
  if (label === "舞台") {
    return `重复的 stage key: ${key}`;
  }
  if (label === "通路") {
    return `重复的 gate key: ${key}`;
  }
  if (label === "角色") {
    return `重复的 actor key: ${key}`;
  }
  return `${label} key 重复: ${key}`;
}

/** 默认可控角色恰好一个；缺省报错点出旧名改名。 */
function checkDefaultPlayerActor(world: World, ctx: z.RefinementCtx): void {
  const players = world.actors.filter((actor) => actor.isDefaultPlayerActor === true);
  if (players.length === 1) {
    return;
  }
  if (players.length === 0) {
    ctx.addIssue({
      code: "custom",
      message:
        "世界没有默认可控角色：恰好一个 actor 需要 `isDefaultPlayerActor: true`（旧名 `isDefaultPlayer` 已改名）",
      path: ["actors"],
    });
    return;
  }
  ctx.addIssue({
    code: "custom",
    message: `世界有多个默认可控角色：${players.map((actor) => actor.key).join("、")}；isDefaultPlayerActor 只能标一个`,
    path: ["actors"],
  });
}

/**
 * 角色设定与开局简报里出现别人的真名，必须有对应的开局称呼。
 *
 * 设定是 actor 会读到的内容：写下真名等于直接告诉它这个名字。真名的合法来源只有
 * 开局称呼声明（内容层授权）与世界内告知（运行时写进记忆），所以这里要求
 * 「用了谁的真名，就有一条观察者→该签名、名字等于真名的 `signatureNames`」。
 * 只想保留关系、不想给名字时，改写成它自己的叫法（称号、相貌），
 * 让名字留到自我介绍或互动里再获得。
 *
 * 匹配与守卫同口径（归一化与文字边界），同义说法、缩写与别名改得掉检查。它挡的是常见笔误，
 * 不构成「角色真的知道这个名字」的证明；写对了结构不等于写对了设定。
 */
function checkActorCognitionNames(world: World, ctx: z.RefinementCtx): void {
  const boundNames = new Set(
    (world.signatureNames ?? []).map(
      (binding) => `${binding.observer}\u0000${binding.subject}\u0000${binding.name}`,
    ),
  );
  world.actors.forEach((actor, actorIndex) => {
    const fields = [
      { key: "profile" as const, text: actor.profile },
      { key: "openingBriefing" as const, text: actor.openingBriefing ?? "" },
    ];
    for (const field of fields) {
      const matcher = createNameMatcher(field.text);
      for (const subject of world.actors) {
        if (subject.key === actor.key || matcher.find(subject.name).length === 0) {
          continue;
        }
        if (boundNames.has(`${actor.key}\u0000${subject.key}\u0000${subject.name}`)) {
          continue;
        }
        ctx.addIssue({
          code: "custom",
          message: `actor「${actor.name}」的 ${field.key} 写了「${subject.name}」，但没有对应的开局称呼；补一条 { observer: "${actor.key}", subject: "${subject.key}", name: "${subject.name}" }，或改写成它自己的叫法（称号、相貌），把名字留给自我介绍与互动`,
          path: ["actors", actorIndex, field.key],
        });
      }
    }
  });
}

/** 同类型内按定义判重；跨类型与道具不参与。 */
function checkNamesUnique(world: World, ctx: z.RefinementCtx): void {
  const audit = auditEntityIdentities(collectWorldIdentityEntries(world));
  for (const collision of audit.collisions) {
    if (collision.reason !== "name") {
      continue;
    }
    const first = collision.entries[0];
    ctx.addIssue({
      code: "custom",
      message: formatIdentityCollision(collision),
      path: first?.path ?? ["actors"],
    });
  }
}

/**
 * 世界职能宪法是内容层定档的成品，框架只确认它真的带上了这一局的设定与规则。
 *
 * 「每个职能恰好一段」由形状保证（`functionPrompts` 是每键必填的记录），这里守的是
 * 「宪法必须吃世界设定」——否则材质名与术语会退回模型的世界外常识，而下游看不出题材越界。
 */
function checkFunctionPrompts(world: World, ctx: z.RefinementCtx): void {
  for (const [fn, prompt] of Object.entries(world.functionPrompts)) {
    const missing = [
      prompt.includes("## 职责") ? null : "职责",
      prompt.includes(world.campaignSetting) ? null : "战役设定",
      prompt.includes(world.globalRules) ? null : "全局规则",
      prompt.includes("## 本职能") ? null : "本职能",
    ].filter((item): item is string => item !== null);
    if (missing.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: `世界职能宪法缺少 ${missing.join("、")}: ${fn}`,
        path: ["functionPrompts"],
      });
    }
  }
}
