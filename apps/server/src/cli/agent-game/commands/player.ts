/**
 * 玩家接管与回合提交：`take-control` / `release-control` / `player-*`。
 *
 * 参数与帮助在这里，回合 → 服务层调用的映射在 `game-ops` 的动作分派里，
 * 与 HTTP 的动作端点共用同一份；本文件不重复挑选依赖。
 *
 * 每条动作命令都能带 `--remember` / `--ask-route`：认知不是动作，和动作同一个回合。
 */

import type { Command } from "commander";
import { z } from "zod";
import { DEEPSEEK_SERVICE } from "../../../deepseek";
import { EQUIPMENT_SLOTS } from "../../../game/kernel/types";
import type { PlayerActionRequest } from "../../../game-ops";
import {
  readVisitedStages,
  releaseControlOp,
  submitPlayerAction,
  takeControlOp,
} from "../../../game-ops";
import {
  actorOption,
  actorRef,
  gameOption,
  gameRef,
  itemName,
  nonEmptyText,
  optionalOption,
  requiredOption,
} from "../../args";
import { cognitionFields, cognitionOptions, turnOf } from "../../player-turn";
import { addCommand } from "../command";
import type { CommandContext } from "../context";

const GROUP = "玩家动作";

const gameAndActor = { game: gameRef, actor: actorRef };

const messageOption = () => requiredOption("--message <text>", "内容文本");

const targetOption = (flags = "--target <actorName>", description = "目标 actor 名称") =>
  requiredOption(flags, description);

const itemOption = () => requiredOption("--item <name>", "道具名");

/** 命令式：`--item` 可重复，一次说清穿什么或脱什么（模型那边用的是同两条）。 */
const itemsOption = () => requiredOption("--item <names...>", "道具名；可重复用或一次给多个");

const slotsOption = () =>
  optionalOption("--slot <slots...>", "可选：要脱下的槽位（weapon / armor / accessory），可重复");

const controlInput = z.object({ ...gameAndActor });

/** 不带参数的动作（等待 / 藏 / 现身）也要能搭车认知。 */
const actionOnlyInput = z.object({ ...gameAndActor, ...cognitionFields });

const talkInput = z.object({
  ...gameAndActor,
  ...cognitionFields,
  target: actorRef,
  message: nonEmptyText("--message"),
});

const moveInput = z.object({
  ...gameAndActor,
  ...cognitionFields,
  to: nonEmptyText("--to <stageId|stageName>"),
  fromAnchor: nonEmptyText("--from-anchor <label>"),
});

const teleportInput = z.object({
  ...gameAndActor,
  ...cognitionFields,
  to: nonEmptyText("--to <stageId|stageName>"),
});

const targetInput = z.object({
  ...gameAndActor,
  ...cognitionFields,
  target: actorRef,
});

const pickupInput = z.object({
  ...gameAndActor,
  ...cognitionFields,
  anchor: z.string().trim().min(1, "需要 --anchor <label>"),
  item: itemName,
});

const targetItemInput = z.object({
  ...gameAndActor,
  ...cognitionFields,
  target: actorRef,
  item: itemName,
});

/** 搜刮不传 `--item` 就是搬空尸体：列表可重复给，也可一次给多个名字。 */
const lootInput = z.object({
  ...gameAndActor,
  ...cognitionFields,
  target: actorRef,
  item: z.array(z.string().trim().min(1)).optional(),
});

const useInput = z
  .object({
    ...gameAndActor,
    ...cognitionFields,
    item: itemName,
    target: z.string().trim().min(1).optional(),
    stage: z.string().trim().min(1).optional(),
    anchor: z.string().trim().min(1).optional(),
  })
  .refine((input) => (input.target === undefined) !== (input.stage === undefined), {
    message: "player-use 需要 --target 或 --stage 二选一",
  })
  .refine((input) => input.anchor === undefined || input.stage !== undefined, {
    message: "player-use 的 --anchor 只能与 --stage 一起使用",
  });

const fitInput = z.object({
  ...gameAndActor,
  ...cognitionFields,
  item: itemName,
  anchor: z.string().trim().min(1),
});

const equipInput = z.object({
  ...gameAndActor,
  ...cognitionFields,
  item: z.array(itemName).min(1),
});

/** 脱下：道具名与槽位至少给一个，可以混着给。 */
const unequipInput = z
  .object({
    ...gameAndActor,
    ...cognitionFields,
    item: z.array(itemName).min(1).optional(),
    slot: z.array(z.enum(EQUIPMENT_SLOTS)).min(1).optional(),
  })
  .refine((input) => input.item !== undefined || input.slot !== undefined, {
    message: "需要 --item 或 --slot",
  });

const recognizeInput = z.object({
  ...gameAndActor,
  ...cognitionFields,
  target: actorRef,
  as: nonEmptyText("--as <name>"),
});

const routeInput = z.object({
  ...gameAndActor,
  ...cognitionFields,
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
    options: [gameOption(), actorOption(), ...cognitionOptions(), targetOption(), messageOption()],
    schema: talkInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, actionOf(input, { kind: "say" })),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-whisper",
    group: GROUP,
    summary: "私语：只有目标听见",
    options: [gameOption(), actorOption(), ...cognitionOptions(), targetOption(), messageOption()],
    schema: talkInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, actionOf(input, { kind: "whisper" })),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-announce",
    group: GROUP,
    summary: "对全场宣告",
    options: [gameOption(), actorOption(), ...cognitionOptions(), messageOption()],
    schema: talkInput.omit({ target: true }),
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, {
            kind: "announce",
            message: input.message,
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
      ...cognitionOptions(),
      targetOption("--target <trueName>", "目标的真名"),
      messageOption(),
    ],
    schema: talkInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, actionOf(input, { kind: "call" })),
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
      ...cognitionOptions(),
      requiredOption("--to <ref>", "stageId 或 stageName"),
      requiredOption("--from-anchor <label>", "当前舞台的通道口标签，例如 店门"),
    ],
    schema: moveInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, {
            kind: "move",
            to: input.to,
            fromAnchor: input.fromAnchor,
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
      ...cognitionOptions(),
      requiredOption("--to <ref>", "stageId 或 stageName"),
    ],
    schema: teleportInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, { kind: "teleport", to: input.to }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-wait",
    group: GROUP,
    summary: "原地等待：不改变任何状态",
    options: [gameOption(), actorOption(), ...cognitionOptions()],
    schema: actionOnlyInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(db, input.game, input.actor, turnOf(input, { kind: "wait" }), services),
      ),
  });

  addCommand(program, ctx, {
    name: "player-hide",
    group: GROUP,
    summary: "隐入暗处：旁人不再被动看见你",
    options: [gameOption(), actorOption(), ...cognitionOptions()],
    schema: actionOnlyInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(db, input.game, input.actor, turnOf(input, { kind: "hide" }), services),
      ),
  });

  addCommand(program, ctx, {
    name: "player-reveal",
    group: GROUP,
    summary: "从暗处现身，让同舞台旁人看见",
    options: [gameOption(), actorOption(), ...cognitionOptions()],
    schema: actionOnlyInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, { kind: "reveal" }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-strike",
    group: GROUP,
    summary: "用 weapon 槽的武器攻击目标",
    options: [gameOption(), actorOption(), ...cognitionOptions(), targetOption()],
    schema: targetInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, { kind: "strike", target: input.target }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-brawl",
    group: GROUP,
    summary: "空手攻击目标（不读道具）",
    options: [gameOption(), actorOption(), ...cognitionOptions(), targetOption()],
    schema: targetInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, { kind: "brawl", target: input.target }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-steal",
    group: GROUP,
    summary: "从目标身上偷一件道具",
    options: [gameOption(), actorOption(), ...cognitionOptions(), targetOption(), itemOption()],
    schema: targetItemInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, { kind: "steal", target: input.target, item: input.item }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-inspect",
    group: GROUP,
    summary: "查看目标随身携带的全部道具（占一次行动；会惊动对方）",
    options: [gameOption(), actorOption(), ...cognitionOptions(), targetOption()],
    schema: targetInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, { kind: "inspect", target: input.target }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-loot",
    group: GROUP,
    summary: "搜刮同舞台的尸体；不给 --item 就搜刮全部",
    options: [
      gameOption(),
      actorOption(),
      ...cognitionOptions(),
      targetOption(),
      optionalOption("--item <names...>", "要搜刮的道具名；省略表示搜刮全部"),
    ],
    schema: lootInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, {
            kind: "loot",
            target: input.target,
            ...(input.item === undefined ? {} : { items: input.item }),
          }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-give",
    group: GROUP,
    summary: "把自己的道具给目标",
    options: [gameOption(), actorOption(), ...cognitionOptions(), targetOption(), itemOption()],
    schema: targetItemInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, { kind: "give", target: input.target, item: input.item }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-pickup",
    group: GROUP,
    summary: "从当前舞台的锚点上拾取道具",
    options: [
      gameOption(),
      actorOption(),
      ...cognitionOptions(),
      optionalOption("--anchor <label>", "道具所在的锚点标签"),
      itemOption(),
    ],
    schema: pickupInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, { kind: "pickup", anchor: input.anchor, item: input.item }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-use",
    group: GROUP,
    summary: "使用道具：对目标 actor、对舞台，或落在舞台锚点上",
    options: [
      gameOption(),
      actorOption(),
      ...cognitionOptions(),
      itemOption(),
      optionalOption("--target <actorName>", "作用目标 actor"),
      optionalOption("--stage <ref>", "作用目标舞台（stageId 或 stageName）"),
      optionalOption("--anchor <label>", "舞台内的锚点，只能与 --stage 一起用"),
    ],
    schema: useInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, {
            kind: "use",
            item: input.item,
            ...(input.target === undefined ? {} : { target: input.target }),
            ...(input.stage === undefined ? {} : { stage: input.stage }),
            ...(input.anchor === undefined ? {} : { anchor: input.anchor }),
          }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-fit",
    group: GROUP,
    summary: "对上：把一件自己带着的道具对上当前舞台的一个锚点",
    options: [
      gameOption(),
      actorOption(),
      ...cognitionOptions(),
      itemOption(),
      optionalOption("--anchor <label>", "要对上的锚点标签"),
    ],
    schema: fitInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, { kind: "fit", item: input.item, anchor: input.anchor }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-equip",
    group: GROUP,
    summary: "穿上一件或多件道具（同槽原有的会被换下）",
    options: [gameOption(), actorOption(), ...cognitionOptions(), itemsOption()],
    schema: equipInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, { kind: "equip", item: input.item }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "player-unequip",
    group: GROUP,
    summary: "脱下一件或多件道具（给道具名或槽位）",
    options: [
      gameOption(),
      actorOption(),
      ...cognitionOptions(),
      optionalOption("--item <names...>", "要脱下的道具名，可重复"),
      slotsOption(),
    ],
    schema: unequipInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, {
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
      ...cognitionOptions(),
      targetOption(),
      requiredOption("--as <name>", "自己记下的名字"),
    ],
    schema: recognizeInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, undefined, { identities: [{ target: input.target, name: input.as }] }),
          services,
        ),
      ),
  });

  addCommand(program, ctx, {
    name: "ask-route",
    group: GROUP,
    summary: "回忆从 A 到 B 怎么走（只写自己的认知，不占行动）",
    options: [
      gameOption(),
      actorOption(),
      ...cognitionOptions(),
      optionalOption("--from <name>", "起点舞台名，省略则用当前舞台"),
      requiredOption("--to <name>", "终点舞台名（不接受 #序号）"),
    ],
    schema: routeInput,
    run: (input, ctx) =>
      ctx.db((db) =>
        submitPlayerAction(
          db,
          input.game,
          input.actor,
          turnOf(input, undefined, {
            routes: [{ to: input.to, ...(input.from === undefined ? {} : { from: input.from }) }],
          }),
          services,
        ),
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
}

/** 台词类动作只差一个 `kind`：`say` / `whisper` / `call` 的参数形状相同。 */
function actionOf(
  input: { target: string; message: string },
  base: { kind: "say" | "whisper" | "call" },
): PlayerActionRequest {
  return {
    ...base,
    target: input.target,
    message: input.message,
  };
}
