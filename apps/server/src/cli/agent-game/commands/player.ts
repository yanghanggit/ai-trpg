/**
 * 玩家接管与回合提交：`take-control` / `release-control` / `player-*`。
 *
 * 参数与帮助在这里，回合 → 服务层调用的映射在 `game-ops` 的动作分派里，
 * 与 HTTP 的动作端点共用同一份；本文件不重复挑选依赖。
 *
 * 动作命令提交回合；`player-recognize-identity` / `ask-route` 直接写自己的认知。
 */

import type { Command } from "commander";
import { z } from "zod";
import { DEEPSEEK_SERVICE } from "../../../deepseek/client";
import { EQUIPMENT_SLOTS } from "../../../game/kernel/item-kinds";
import type { PlayerActionRequest } from "../../../game/player/request";
import { submitIdentityCognition, submitRouteCognition } from "../../../game-ops/cognition";
import {
  readVisitedStages,
  releaseControlOp,
  submitPlayerAction,
  takeControlOp,
} from "../../../game-ops/play";
import { readActorActions } from "../../../game-ops/view";
import {
  abandonWearDraft,
  createWearDraft,
  editWearDraft,
  wearDraftTurn,
} from "../../../game-ops/wear-draft";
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
import { addCommand } from "../command";
import type { CommandContext } from "../context";

const GROUP = "玩家动作";

const gameAndActor = { game: gameRef, actor: actorRef };

const messageOption = () => requiredOption("--message <text>", "内容文本");
const tagsOption = () => optionalOption("--tags <tags...>", "可选：台词标签，可重复传入");

const targetOption = (flags = "--target <actorName|id>", description = "目标真名或 id") =>
  requiredOption(flags, description);
const targetSeq = actorRef;

const itemOption = () => requiredOption("--item <seq>", "道具序号");

/** 命令式：`--item` 可重复，一次说清穿什么或脱什么（模型那边用的是同两条）。 */
const itemsOption = () => requiredOption("--item <seqs...>", "道具序号；可重复用或一次给多个");

const slotsOption = () =>
  optionalOption("--slot <slots...>", "可选：要脱下的槽位（weapon / armor / accessory），可重复");

const controlInput = z.object({ ...gameAndActor });

/** 不带参数的动作（等待 / 藏 / 现身）。 */
const actionOnlyInput = z.object({ ...gameAndActor });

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

const moveInput = z.object({
  ...gameAndActor,
  to: nonEmptyText("--to <stageName|id>"),
  fromGate: nonEmptyText("--from-gate <name>"),
});

const teleportInput = z.object({
  ...gameAndActor,
  to: nonEmptyText("--to <stageId|stageName>"),
});

const targetInput = z.object({
  ...gameAndActor,
  target: targetSeq,
});
const strikeInput = targetInput.extend({ item: itemSeqArg.optional() });

/** 横扫一次指多个目标：`--target` 可重复，也可一次给多个。 */
const targetsInput = z.object({
  ...gameAndActor,
  target: z.array(z.string().trim().min(1)).min(1),
});
const cleaveInput = targetsInput.extend({ item: itemSeqArg.optional() });

const pickupInput = z.object({
  ...gameAndActor,
  item: itemSeqArg,
});

const targetItemInput = z.object({
  ...gameAndActor,
  target: targetSeq,
  item: itemSeqArg,
});

/** 搜刮就是把尸体的掉落道具整批搬空。 */
const lootInput = z.object({
  ...gameAndActor,
  target: targetSeq,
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

const fitInput = z.object({
  ...gameAndActor,
  item: itemSeqArg,
  targetItem: itemSeqArg,
});

const equipInput = z.object({
  ...gameAndActor,
  item: z.array(itemSeqArg).min(1),
});

/** 脱下：道具序号与槽位至少给一个，可以混着给。 */
const unequipInput = z
  .object({
    ...gameAndActor,
    item: z.array(itemSeqArg).min(1).optional(),
    slot: z.array(z.enum(EQUIPMENT_SLOTS)).min(1).optional(),
  })
  .refine((input) => input.item !== undefined || input.slot !== undefined, {
    message: "需要 --item 或 --slot",
  });

const recognizeInput = z.object({
  ...gameAndActor,
  target: targetSeq,
  as: nonEmptyText("--as <name>"),
});

const routeInput = z.object({
  ...gameAndActor,
  from: z.string().optional(),
  to: nonEmptyText("--to"),
});

/** 玩家动作共用同一组服务：词缀用 `service`，落账之后的结算用 `inferenceService`。 */
const services = { service: DEEPSEEK_SERVICE, inferenceService: DEEPSEEK_SERVICE };

export function registerPlayerCommands(program: Command, ctx: CommandContext): void {
  addCommand(program, ctx, {
    name: "take-control",
    group: GROUP,
    summary: "把 actor 标记为玩家接管",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: async (input, ctx) => ctx.db((db) => takeControlOp(db, input.game, input.actor)),
  });

  addCommand(program, ctx, {
    name: "release-control",
    group: GROUP,
    summary: "解除玩家接管",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: async (input, ctx) => ctx.db((db) => releaseControlOp(db, input.game, input.actor)),
  });

  addCommand(program, ctx, {
    name: "player-say",
    group: GROUP,
    summary: "对同舞台目标说一句（对话，与别的对话可同回合）",
    options: [gameOption(), actorOption(), targetOption(), messageOption(), tagsOption()],
    schema: talkInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(actionOf(input, { kind: "say" })),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-whisper",
    group: GROUP,
    summary: "私语：只有目标听见",
    options: [gameOption(), actorOption(), targetOption(), messageOption(), tagsOption()],
    schema: talkInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(actionOf(input, { kind: "whisper" })),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-announce",
    group: GROUP,
    summary: "对全场宣告",
    options: [gameOption(), actorOption(), messageOption(), tagsOption()],
    schema: talkInput.omit({ target: true }),
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({
            kind: "announce",
            message: input.message,
            ...(input.tags === undefined ? {} : { tags: input.tags }),
          }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-emanate",
    group: GROUP,
    summary: "非语言公开表示：向全场发出无语言语义的表示",
    options: [gameOption(), actorOption(), messageOption(), tagsOption()],
    schema: talkInput.omit({ target: true }),
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({
            kind: "emanate",
            message: input.message,
            ...(input.tags === undefined ? {} : { tags: input.tags }),
          }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-call",
    group: GROUP,
    summary: "跨舞台传音：双方需会 call，目标必须用真名",
    options: [
      gameOption(),
      actorOption(),
      targetOption("--target <trueName>", "目标的真名"),
      messageOption(),
      tagsOption(),
    ],
    schema: callInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({
            kind: "call",
            target: input.target,
            message: input.message,
            ...(input.tags === undefined ? {} : { tags: input.tags }),
          }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-move",
    group: GROUP,
    summary: "移动到相邻舞台",
    options: [
      gameOption(),
      actorOption(),
      requiredOption("--to <stageName|id>", "stageId 或 stageName"),
      requiredOption("--from-gate <name>", "当前舞台的通路名字，例如 店门"),
    ],
    schema: moveInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({
            kind: "move",
            to: input.to,
            fromGate: input.fromGate,
          }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-teleport",
    group: GROUP,
    summary: "瞬移到任意舞台（不校验相邻）",
    options: [
      gameOption(),
      actorOption(),
      requiredOption("--to <stageName|id>", "stageId 或 stageName"),
    ],
    schema: teleportInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({ kind: "teleport", to: input.to }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-wait",
    group: GROUP,
    summary: "原地等待：不改变任何状态",
    options: [gameOption(), actorOption()],
    schema: actionOnlyInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(db, input.game, input.actor, turnOf({ kind: "wait" }), services),
      ),
  });

  addCommand(program, ctx, {
    name: "player-hide",
    group: GROUP,
    summary: "隐入暗处：旁人不再被动看见你",
    options: [gameOption(), actorOption()],
    schema: actionOnlyInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(db, input.game, input.actor, turnOf({ kind: "hide" }), services),
      ),
  });

  addCommand(program, ctx, {
    name: "player-reveal",
    group: GROUP,
    summary: "从暗处现身，让同舞台旁人看见",
    options: [gameOption(), actorOption()],
    schema: actionOnlyInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(db, input.game, input.actor, turnOf({ kind: "reveal" }), services),
      ),
  });

  addCommand(program, ctx, {
    name: "player-strike",
    group: GROUP,
    summary: "用提供挥击的道具攻击目标",
    options: [
      gameOption(),
      actorOption(),
      targetOption(),
      optionalOption("--item <seq>", "可选：用来挥击的道具序号；只有一件提供时省略"),
    ],
    schema: strikeInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({
            kind: "strike",
            target: input.target,
            ...(input.item === undefined ? {} : { item: input.item }),
          }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-cleave",
    group: GROUP,
    summary: "用提供横扫的道具同时攻击同舞台的多个目标",
    options: [
      gameOption(),
      actorOption(),
      requiredOption("--target <actorName|id...>", "目标真名或 id，可重复用或一次给多个"),
      optionalOption("--item <seq>", "可选：用来横扫的道具序号；只有一件提供时省略"),
    ],
    schema: cleaveInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({
            kind: "cleave",
            targets: input.target,
            ...(input.item === undefined ? {} : { item: input.item }),
          }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-brawl",
    group: GROUP,
    summary: "空手攻击目标（不读道具）",
    options: [gameOption(), actorOption(), targetOption()],
    schema: targetInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({ kind: "brawl", target: input.target }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-steal",
    group: GROUP,
    summary: "从目标身上偷一件道具",
    options: [gameOption(), actorOption(), targetOption(), itemOption()],
    schema: targetItemInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({ kind: "steal", target: input.target, item: input.item }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-examine",
    group: GROUP,
    summary: "查看目标随身携带的全部道具（占一次行动；会惊动对方）",
    options: [gameOption(), actorOption(), targetOption()],
    schema: targetInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({ kind: "examine", target: input.target }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-loot",
    group: GROUP,
    summary: "把同舞台尸体的掉落道具整批搬空",
    options: [gameOption(), actorOption(), targetOption()],
    schema: lootInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({ kind: "loot", target: input.target }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-give",
    group: GROUP,
    summary: "把自己的道具给目标",
    options: [gameOption(), actorOption(), targetOption(), itemOption()],
    schema: targetItemInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({ kind: "give", target: input.target, item: input.item }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-pickup",
    group: GROUP,
    summary: "从当前舞台的区域或通路上拾取道具",
    options: [gameOption(), actorOption(), itemOption()],
    schema: pickupInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({ kind: "pickup", item: input.item }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-use",
    group: GROUP,
    summary: "使用道具：作用于目标角色或当前舞台",
    options: [
      gameOption(),
      actorOption(),

      itemOption(),
      optionalOption("--target <actorName>", "作用目标 actor"),
      optionalOption("--stage <ref>", "作用目标舞台（stageId 或 stageName）"),
      optionalOption("--target-item <seq>", "舞台上的布景道具序号，只能与 --stage 一起用"),
    ],
    schema: useInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({
            kind: "use",
            item: input.item,
            ...(input.target === undefined ? {} : { target: input.target }),
            ...(input.stage === undefined ? {} : { stage: input.stage }),
            ...(input.targetItem === undefined ? {} : { targetItem: input.targetItem }),
          }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-fit",
    group: GROUP,
    summary: "对上：用一件自己带着的道具匹配当前舞台内的一件道具",
    options: [
      gameOption(),
      actorOption(),

      itemOption(),
      requiredOption("--target-item <seq>", "当前舞台内要对上的道具序号"),
    ],
    schema: fitInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({ kind: "fit", item: input.item, targetItem: input.targetItem }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-equip",
    group: GROUP,
    summary: "穿上一件或多件道具（同槽原有的会被换下）",
    options: [gameOption(), actorOption(), itemsOption()],
    schema: equipInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({ kind: "equip", item: input.item }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-unequip",
    group: GROUP,
    summary: "脱下一件或多件道具（给道具序号或槽位）",
    options: [
      gameOption(),
      actorOption(),

      optionalOption("--item <seqs...>", "要脱下的道具序号，可重复"),
      slotsOption(),
    ],
    schema: unequipInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf({
            kind: "unequip",
            ...(input.item === undefined ? {} : { item: input.item }),
            ...(input.slot === undefined ? {} : { slot: input.slot }),
          }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-recognize-identity",
    group: GROUP,
    summary: "把目标记成某个名字（只改自己的记忆，不占行动）",
    options: [
      gameOption(),
      actorOption(),
      targetOption(),
      requiredOption("--as <name>", "自己记下的名字"),
    ],
    schema: recognizeInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitIdentityCognition(db, input.game, input.actor, {
          identities: [{ target: input.target, name: input.as }],
        }),
      ),
  });

  addCommand(program, ctx, {
    name: "ask-route",
    group: GROUP,
    summary: "回忆从 A 到 B 怎么走（只写自己的认知，不占行动）",
    options: [
      gameOption(),
      actorOption(),
      optionalOption("--from <name>", "起点舞台名，省略则用当前舞台"),
      requiredOption("--to <name>", "终点舞台名"),
    ],
    schema: routeInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitRouteCognition(db, input.game, input.actor, {
          routes: [{ to: input.to, ...(input.from === undefined ? {} : { from: input.from }) }],
        }),
      ),
  });

  addCommand(program, ctx, {
    name: "visited-stages",
    group: GROUP,
    summary: "列出 actor 去过的舞台",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: (input, ctx) => ctx.db((db) => readVisitedStages(db, input.game, input.actor)),
  });

  addCommand(program, ctx, {
    name: "available-actions",
    group: GROUP,
    summary: "读取 actor 此刻可用的动作清单",
    options: [gameOption(), actorOption()],
    schema: controlInput,
    run: (input, ctx) => ctx.db((db) => readActorActions(db, input.game, input.actor)),
  });

  addCommand(program, ctx, {
    name: "wear-draft-create",
    group: GROUP,
    summary: "新建换装草稿，可带第一条穿脱命令",
    options: [gameOption(), actorOption(), ...wearDraftActionOptions()],
    schema: wearDraftCreateSchema,
    run: (input, ctx) =>
      ctx.db((db) => createWearDraft(db, input.game, input.actor, wearDraftAction(input))),
  });

  addCommand(program, ctx, {
    name: "wear-draft-edit",
    group: GROUP,
    summary: "在换装草稿上执行一条穿脱命令",
    options: [gameOption(), actorOption(), wearDraftDraftOption(), ...wearDraftActionOptions()],
    schema: wearDraftEditSchema,
    run: (input, ctx) =>
      ctx.db((db) =>
        editWearDraft(db, input.game, input.actor, input.draft, wearDraftEditAction(input)),
      ),
  });

  addCommand(program, ctx, {
    name: "wear-draft-abandon",
    group: GROUP,
    summary: "放弃换装草稿",
    options: [gameOption(), actorOption(), wearDraftDraftOption()],
    schema: wearDraftDraftSchema,
    run: (input, ctx) =>
      ctx.db(async (db) => {
        await abandonWearDraft(db, input.game, input.actor, input.draft);
        return { ok: true };
      }),
  });

  addCommand(program, ctx, {
    name: "wear-draft-confirm",
    group: GROUP,
    summary: "确认换装草稿并入队普通回合",
    options: [
      gameOption(),
      actorOption(),
      wearDraftDraftOption(),
      optionalOption("--actions <json>", "同车动作 JSON 数组，不含换装动作"),
    ],
    schema: wearDraftConfirmSchema,
    run: (input, ctx) =>
      ctx.db(async (db) => {
        const actions = parseWearDraftActions(input.actions);
        const turn = await wearDraftTurn(db, input.game, input.actor, input.draft, {
          ...(actions === undefined ? {} : { actions: actions as PlayerActionRequest[] }),
        });
        const result = await submitPlayerAction(db, input.game, input.actor, turn, services);
        await abandonWearDraft(db, input.game, input.actor, input.draft);
        return result as unknown as Record<string, unknown>;
      }),
  });
}

/** 同舞台台词只差一个 `kind`：`say` / `whisper` 的参数形状相同。 */
function actionOf(
  input: { target: string; message: string; tags?: string[] },
  base: { kind: "say" | "whisper" },
): PlayerActionRequest {
  return {
    ...base,
    target: input.target,
    message: input.message,
    ...(input.tags === undefined ? {} : { tags: input.tags }),
  };
}
