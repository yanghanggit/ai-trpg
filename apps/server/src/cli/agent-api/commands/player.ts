/**
 * 玩家接管与回合提交：与 `agent-game` 的 `player-*` 一一对应。
 *
 * 动作命令提交一个回合作业；称呼与问路走各自的直接写入口，不随回合提交。
 */

import type { Command, Option } from "commander";
import { z } from "zod";
import { EQUIPMENT_SLOTS } from "../../../game/kernel/item-kinds";
import type { PlayerActionRequest } from "../../../game/player/request";
import {
  actorOption,
  actorRef,
  gameOption,
  gameRef,
  itemSeqArg,
  nonEmptyText,
  optionalOption,
  requiredOption,
} from "../../args";
import { turnOf } from "../../player-turn";
import {
  parseWearDraftActions,
  wearDraftAction,
  wearDraftActionOptions,
  wearDraftConfirmSchema,
  wearDraftCreateSchema,
  wearDraftDraftOption,
  wearDraftDraftSchema,
  wearDraftEditAction,
  wearDraftEditSchema,
} from "../../wear-draft";
import { addApiCommand } from "../command";
import { runJob } from "../jobs";

const GROUP = "玩家动作";

const gameAndActor = { game: gameRef, actor: actorRef };

const message = () => requiredOption("--message <text>", "内容文本");
const tags = () => optionalOption("--tags <tags...>", "可选：台词标签，可重复传入");
const target = (flags = "--target <actorName|id>", description = "目标真名或 id") =>
  requiredOption(flags, description);
const targetSeq = actorRef;
const item = () => requiredOption("--item <seq>", "道具序号");
/** 命令式：`--item` 可重复，一次说清穿什么或脱什么（模型那边用的是同两条）。 */
const items = () => requiredOption("--item <seqs...>", "道具序号；可重复用或一次给多个");

const slots = () =>
  optionalOption("--slot <slots...>", "可选：要脱下的槽位（weapon / armor / accessory），可重复");

const talkInput = z.object({
  ...gameAndActor,
  target: targetSeq,
  message: nonEmptyText("--message"),
  tags: z.array(z.string().trim().min(1)).optional(),
});
const callInput = z.object({
  ...gameAndActor,
  target: actorRef,
  message: nonEmptyText("--message"),
  tags: z.array(z.string().trim().min(1)).optional(),
});
const announceInput = z.object({
  ...gameAndActor,
  message: nonEmptyText("--message"),
  tags: z.array(z.string().trim().min(1)).optional(),
});
const controlInput = z.object({ ...gameAndActor });
const targetInput = z.object({ ...gameAndActor, target: targetSeq });
const strikeInput = targetInput.extend({ item: itemSeqArg.optional() });
/** 横扫一次指多个目标：`--target` 可重复，也可一次给多个。 */
const targetsInput = z.object({
  ...gameAndActor,
  target: z.array(z.string().trim().min(1)).min(1),
});
const cleaveInput = targetsInput.extend({ item: itemSeqArg.optional() });
const targetItemInput = z.object({ ...gameAndActor, target: targetSeq, item: itemSeqArg });
const moveInput = z.object({
  ...gameAndActor,
  to: nonEmptyText("--to <stageName|id>"),
  fromGate: nonEmptyText("--from-gate <name>"),
});
const teleportInput = z.object({ ...gameAndActor, to: nonEmptyText("--to <stageId|stageName>") });
const pickupInput = z.object({
  ...gameAndActor,
  item: itemSeqArg,
});
const fitInput = z.object({
  ...gameAndActor,
  item: itemSeqArg,
  targetItem: itemSeqArg,
});
const useInput = z
  .object({
    ...gameAndActor,
    item: itemSeqArg,
    target: z.string().trim().min(1).optional(),
    stage: z.string().trim().min(1).optional(),
    targetItem: itemSeqArg.optional(),
  })
  .refine((input) => (input.target === undefined) !== (input.stage === undefined), {
    message: "player-use 需要 --target 或 --stage 二选一",
  })
  .refine((input) => input.targetItem === undefined || input.stage !== undefined, {
    message: "player-use 的 --target-item 只能与 --stage 一起使用",
  });
const lootInput = z.object({
  ...gameAndActor,
  target: targetSeq,
});
const equipInput = z.object({
  ...gameAndActor,
  item: z.array(itemSeqArg).min(1),
});
const unequipInput = z
  .object({
    ...gameAndActor,
    item: z.array(itemSeqArg).min(1).optional(),
    slot: z.array(z.enum(EQUIPMENT_SLOTS)).min(1).optional(),
  })
  .refine((input) => input.item !== undefined || input.slot !== undefined, {
    message: "player-unequip 需要 --item 或 --slot",
  });

const recognizeInput = z.object({
  ...gameAndActor,
  target: targetSeq,
  as: nonEmptyText("--as <name>"),
});

type PlayerSpec<T extends z.ZodType> = {
  command: string;
  kind: PlayerActionRequest["kind"];
  summary: string;
  options: Option[];
  schema: T;
  body?: (input: z.infer<T>) => Record<string, unknown>;
};

/** 提交一个回合：所有 `player-*` 共用的执行体；一次提交就是一个回合作业。 */
function actionCommand<T extends z.ZodType>(program: Command, spec: PlayerSpec<T>): void {
  addApiCommand(program, {
    name: spec.command,
    group: GROUP,
    summary: spec.summary,
    options: [...spec.options, optionalOption("--expected-version <n>", "执行开始时比对")],
    schema: spec.schema.and(
      z.object({ expectedVersion: z.coerce.number().int().min(0).optional() }),
    ),
    run: async (input, client) => {
      const parsed = input as z.infer<T> & {
        game: string;
        actor: string;
        expectedVersion?: number;
      };
      // 动作参数的合法形状由服务端的 zod 契约校验，CLI 只负责装包。
      const action = { kind: spec.kind, ...spec.body?.(input) } as PlayerActionRequest;
      return {
        job: await runJob(
          client,
          parsed.game,
          `/actors/${encodeURIComponent(parsed.actor)}/actions`,
          {
            ...turnOf(action),
            ...(parsed.expectedVersion === undefined
              ? {}
              : { expectedVersion: parsed.expectedVersion }),
          },
        ),
      };
    },
  });
}

export function registerPlayerCommands(program: Command): void {
  addApiCommand(program, {
    name: "take-control",
    group: GROUP,
    summary: "把 actor 标记为玩家接管",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: async (input, client) =>
      (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/actors/${encodeURIComponent(input.actor)}/control`,
        body: {},
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "release-control",
    group: GROUP,
    summary: "解除玩家接管",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: async (input, client) =>
      (await client.call({
        method: "DELETE",
        path: `/games/${encodeURIComponent(input.game)}/actors/${encodeURIComponent(input.actor)}/control`,
      })) as Record<string, unknown>,
  });

  actionCommand(program, {
    command: "player-say",
    kind: "say",
    summary: "对同舞台目标说一句（对话，与别的对话可同回合）",
    options: [gameOption(), actorOption(), target(), message(), tags()],
    schema: talkInput,
    body: (input) => ({
      target: input.target,
      message: input.message,
      ...(input.tags === undefined ? {} : { tags: input.tags }),
    }),
  });

  actionCommand(program, {
    command: "player-whisper",
    kind: "whisper",
    summary: "私语：只有目标听见",
    options: [gameOption(), actorOption(), target(), message(), tags()],
    schema: talkInput,
    body: (input) => ({
      target: input.target,
      message: input.message,
      ...(input.tags === undefined ? {} : { tags: input.tags }),
    }),
  });

  actionCommand(program, {
    command: "player-announce",
    kind: "announce",
    summary: "对全场宣告",
    options: [gameOption(), actorOption(), message(), tags()],
    schema: announceInput,
    body: (input) => ({
      message: input.message,
      ...(input.tags === undefined ? {} : { tags: input.tags }),
    }),
  });

  actionCommand(program, {
    command: "player-emanate",
    kind: "emanate",
    summary: "非语言公开表示：向全场发出无语言语义的表示",
    options: [gameOption(), actorOption(), message(), tags()],
    schema: announceInput,
    body: (input) => ({
      message: input.message,
      ...(input.tags === undefined ? {} : { tags: input.tags }),
    }),
  });

  actionCommand(program, {
    command: "player-call",
    kind: "call",
    summary: "跨舞台传音：双方需会 call，目标必须用真名",
    options: [
      gameOption(),
      actorOption(),
      target("--target <trueName>", "目标的真名"),
      message(),
      tags(),
    ],
    schema: callInput,
    body: (input) => ({
      target: input.target,
      message: input.message,
      ...(input.tags === undefined ? {} : { tags: input.tags }),
    }),
  });

  actionCommand(program, {
    command: "player-move",
    kind: "move",
    summary: "从当前舞台的一条通路移动到相邻舞台",
    options: [
      gameOption(),
      actorOption(),
      requiredOption("--to <stageName|id>", "stageId 或 stageName"),
      requiredOption("--from-gate <name>", "当前舞台的通路名字，例如 店门"),
    ],
    schema: moveInput,
    body: (input) => ({ to: input.to, fromGate: input.fromGate }),
  });

  actionCommand(program, {
    command: "player-teleport",
    kind: "teleport",
    summary: "瞬移到任意舞台（不校验相邻）",
    options: [
      gameOption(),
      actorOption(),
      requiredOption("--to <stageName|id>", "stageId 或 stageName"),
    ],
    schema: teleportInput,
    body: (input) => ({ to: input.to }),
  });

  actionCommand(program, {
    command: "player-wait",
    kind: "wait",
    summary: "原地等待：不改变任何状态",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    body: () => ({}),
  });

  actionCommand(program, {
    command: "player-hide",
    kind: "hide",
    summary: "隐入暗处：旁人不再被动看见你",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    body: () => ({}),
  });

  actionCommand(program, {
    command: "player-reveal",
    kind: "reveal",
    summary: "从暗处现身，让同舞台旁人看见",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    body: () => ({}),
  });

  actionCommand(program, {
    command: "player-strike",
    kind: "strike",
    summary: "用提供挥击的道具攻击目标",
    options: [
      gameOption(),
      actorOption(),
      target(),
      optionalOption("--item <seq>", "可选：用来挥击的道具序号；只有一件提供时省略"),
    ],
    schema: strikeInput,
    body: (input) => ({
      target: input.target,
      ...(input.item === undefined ? {} : { item: input.item }),
    }),
  });

  actionCommand(program, {
    command: "player-cleave",
    kind: "cleave",
    summary: "用提供横扫的道具同时攻击同舞台的多个目标",
    options: [
      gameOption(),
      actorOption(),
      requiredOption("--target <actorName|id...>", "目标真名或 id，可重复用或一次给多个"),
      optionalOption("--item <seq>", "可选：用来横扫的道具序号；只有一件提供时省略"),
    ],
    schema: cleaveInput,
    body: (input) => ({
      targets: input.target,
      ...(input.item === undefined ? {} : { item: input.item }),
    }),
  });

  actionCommand(program, {
    command: "player-brawl",
    kind: "brawl",
    summary: "空手攻击目标（不读道具）",
    options: [gameOption(), actorOption(), target()],
    schema: targetInput,
    body: (input) => ({ target: input.target }),
  });

  actionCommand(program, {
    command: "player-steal",
    kind: "steal",
    summary: "从目标身上偷一件道具",
    options: [gameOption(), actorOption(), target(), item()],
    schema: targetItemInput,
    body: (input) => ({ target: input.target, item: input.item }),
  });

  actionCommand(program, {
    command: "player-examine",
    kind: "examine",
    summary: "查看目标随身携带的全部道具（占一次行动；会惊动对方）",
    options: [gameOption(), actorOption(), target()],
    schema: targetInput,
    body: (input) => ({ target: input.target }),
  });

  actionCommand(program, {
    command: "player-loot",
    kind: "loot",
    summary: "把同舞台尸体的掉落道具整批搬空",
    options: [gameOption(), actorOption(), target()],
    schema: lootInput,
    body: (input) => ({ target: input.target }),
  });

  actionCommand(program, {
    command: "player-give",
    kind: "give",
    summary: "把自己的道具给目标",
    options: [gameOption(), actorOption(), target(), item()],
    schema: targetItemInput,
    body: (input) => ({ target: input.target, item: input.item }),
  });

  actionCommand(program, {
    command: "player-pickup",
    kind: "pickup",
    summary: "从当前舞台的区域或通路上拾取道具",
    options: [gameOption(), actorOption(), item()],
    schema: pickupInput,
    body: (input) => ({ item: input.item }),
  });

  actionCommand(program, {
    command: "player-use",
    kind: "use",
    summary: "使用道具：作用于目标角色或当前舞台",
    options: [
      gameOption(),
      actorOption(),
      item(),
      optionalOption("--target <actorName>", "作用目标 actor"),
      optionalOption("--stage <ref>", "作用目标舞台（stageId 或 stageName）"),
      optionalOption("--target-item <seq>", "舞台上的布景道具序号，只能与 --stage 一起用"),
    ],
    schema: useInput,
    body: (input) => ({
      item: input.item,
      ...(input.target === undefined ? {} : { target: input.target }),
      ...(input.stage === undefined ? {} : { stage: input.stage }),
      ...(input.targetItem === undefined ? {} : { targetItem: input.targetItem }),
    }),
  });

  actionCommand(program, {
    command: "player-fit",
    kind: "fit",
    summary: "对上：用一件自己带着的道具匹配当前舞台内的一件道具",
    options: [
      gameOption(),
      actorOption(),
      item(),
      requiredOption("--target-item <seq>", "当前舞台内要对上的道具序号"),
    ],
    schema: fitInput,
    body: (input) => ({ item: input.item, targetItem: input.targetItem }),
  });

  actionCommand(program, {
    command: "player-equip",
    kind: "equip",
    summary: "穿上一件或多件道具（同槽原有的会被换下）",
    options: [gameOption(), actorOption(), items()],
    schema: equipInput,
    body: (input) => ({ item: input.item }),
  });

  actionCommand(program, {
    command: "player-unequip",
    kind: "unequip",
    summary: "脱下一件或多件道具（给道具序号或槽位）",
    options: [
      gameOption(),
      actorOption(),
      optionalOption("--item <seqs...>", "要脱下的道具序号，可重复"),
      slots(),
    ],
    schema: unequipInput,
    body: (input) => ({
      ...(input.item === undefined ? {} : { item: input.item }),
      ...(input.slot === undefined ? {} : { slot: input.slot }),
    }),
  });

  addApiCommand(program, {
    name: "player-recognize-identity",
    group: GROUP,
    summary: "把目标记成某个名字（只改自己的记忆，不占行动）",
    options: [
      gameOption(),
      actorOption(),
      target(),
      requiredOption("--as <name>", "自己记下的名字"),
    ],
    schema: recognizeInput,
    run: async (input, client) =>
      (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/actors/${encodeURIComponent(input.actor)}/identities`,
        body: { identities: [{ target: input.target, name: input.as }] },
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "ask-route",
    group: GROUP,
    summary: "回忆从 A 到 B 怎么走（只写自己的认知，不占行动）",
    options: [
      gameOption(),
      actorOption(),
      optionalOption("--from <name>", "起点舞台名，省略则用当前舞台"),
      requiredOption("--to <name>", "终点舞台名"),
    ],
    schema: z.object({
      ...gameAndActor,
      from: z.string().trim().min(1).optional(),
      to: nonEmptyText("--to"),
    }),
    run: async (input, client) =>
      (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/actors/${encodeURIComponent(input.actor)}/routes`,
        body: {
          routes: [{ to: input.to, ...(input.from === undefined ? {} : { from: input.from }) }],
        },
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "visited-stages",
    group: GROUP,
    summary: "列出 actor 去过的舞台",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}/actors/${encodeURIComponent(input.actor)}/visited-stages`,
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "available-actions",
    group: GROUP,
    summary: "读取 actor 此刻可用的动作清单",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: async (input, client) =>
      (await client.call({
        method: "GET",
        path: `/games/${encodeURIComponent(input.game)}/actors/${encodeURIComponent(input.actor)}/actions`,
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "wear-draft-create",
    group: GROUP,
    summary: "新建换装草稿，可带第一条穿脱命令",
    options: [gameOption(), actorOption(), ...wearDraftActionOptions()],
    schema: wearDraftCreateSchema,
    run: async (input, client) => {
      const action = wearDraftAction(input);
      return (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/actors/${encodeURIComponent(input.actor)}/wear-drafts`,
        body: action === undefined ? {} : { action },
      })) as Record<string, unknown>;
    },
  });

  addApiCommand(program, {
    name: "wear-draft-edit",
    group: GROUP,
    summary: "在换装草稿上执行一条穿脱命令",
    options: [gameOption(), actorOption(), wearDraftDraftOption(), ...wearDraftActionOptions()],
    schema: wearDraftEditSchema,
    run: async (input, client) =>
      (await client.call({
        method: "POST",
        path: `/games/${encodeURIComponent(input.game)}/actors/${encodeURIComponent(input.actor)}/wear-drafts/${encodeURIComponent(input.draft)}/edits`,
        body: { action: wearDraftEditAction(input) },
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "wear-draft-abandon",
    group: GROUP,
    summary: "放弃换装草稿",
    options: [gameOption(), actorOption(), wearDraftDraftOption()],
    schema: wearDraftDraftSchema,
    run: async (input, client) =>
      (await client.call({
        method: "DELETE",
        path: `/games/${encodeURIComponent(input.game)}/actors/${encodeURIComponent(input.actor)}/wear-drafts/${encodeURIComponent(input.draft)}`,
      })) as Record<string, unknown>,
  });

  addApiCommand(program, {
    name: "wear-draft-confirm",
    group: GROUP,
    summary: "确认换装草稿并入队普通回合",
    options: [
      gameOption(),
      actorOption(),
      wearDraftDraftOption(),
      optionalOption("--actions <json>", "同车动作 JSON 数组，不含换装动作"),
      optionalOption("--expected-version <n>", "执行开始时比对"),
    ],
    schema: wearDraftConfirmSchema.extend({
      expectedVersion: z.coerce.number().int().min(0).optional(),
    }),
    run: async (input, client) => {
      const actions = parseWearDraftActions(input.actions);
      return {
        job: await runJob(
          client,
          input.game,
          `/actors/${encodeURIComponent(input.actor)}/wear-drafts/${encodeURIComponent(input.draft)}/confirm`,
          {
            ...(actions === undefined ? {} : { actions }),
            ...(input.expectedVersion === undefined
              ? {}
              : { expectedVersion: input.expectedVersion }),
          },
        ),
      };
    },
  });
}
