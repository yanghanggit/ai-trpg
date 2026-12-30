import { describe, expect, it } from "vitest";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import { crowGraveFixtures } from "../../mock/fixtures/crowGrave";
import { stageRosterOf } from "../../mock/fixtures/stageRosters";
import type { GameMessage } from "../games/useGameMessages";
import { buildEventContext, stageLabelOf } from "./eventContext";
import { isEventVisible } from "./eventPolicy";
import { eventCategoryOf, eventKindLabelOf, presentEvent } from "./presentation";

function message(sequence: number, kind: string, extra: Partial<GameMessage> = {}): GameMessage {
  return {
    id: `m${sequence}`,
    sequence,
    turnClock: sequence,
    kind,
    stageId: "st1",
    sourceActorId: null,
    targetActorId: null,
    payload: {},
    content: "",
    createdAt: "2026-02-01T21:00:00.000Z",
    ...extra,
  };
}

const innContext = buildEventContext(
  innFixtures.active,
  stageRosterOf("dark-fantasy:broken-bridge-inn", "active"),
);

describe("事件呈现的上下文与策略", () => {
  it("玩家视角把真名换成观看者的称呼，上帝视角保持原名", () => {
    const say = message(1, "say", {
      sourceActorId: "w1",
      targetActorId: "t1",
      content: "温娜对无名旅人说：「门关上。」",
    });

    const player = presentEvent(say, innContext, "viewer");
    expect(player.content).toBe("未命名者#2对无名旅人说：「门关上。」");
    expect(player.portraitActorId).toBe("w1");
    expect(player.portraitLabel).toBe("未命名者#2");
    expect(player.category).toBe("dialogue");

    const full = presentEvent(say, innContext, "full");
    expect(full.content).toBe("温娜对无名旅人说：「门关上。」");
    expect(full.portraitLabel).toBe("温娜");
  });

  it("已经起了称呼时换成自己的叫法", () => {
    const named = buildEventContext(
      innFixtures.named,
      stageRosterOf("dark-fantasy:broken-bridge-inn", "named"),
    );
    const say = message(1, "say", {
      sourceActorId: "w1",
      targetActorId: "t1",
      content: "温娜对无名旅人说：「门关上。」",
    });
    expect(presentEvent(say, named, "viewer").content).toBe("掌柜的对无名旅人说：「门关上。」");
  });

  it("私有动作只给当事人，别的舞台的事不弹，离开本舞台的位移除外", () => {
    const whisperToMe = message(1, "whisper", {
      sourceActorId: "w1",
      targetActorId: "t1",
      content: "温娜对无名旅人耳语：别碰。",
    });
    const whisperToOther = message(2, "whisper", {
      sourceActorId: "w1",
      targetActorId: "g1",
      content: "温娜对戈特耳语：别碰。",
    });
    const callToMe = message(3, "call", {
      sourceActorId: null,
      targetActorId: "t1",
      content: "隔空传音给无名旅人：回来。",
    });
    const theft = message(4, "steal", {
      sourceActorId: "w1",
      targetActorId: "g1",
      content: "温娜从戈特身上取走了小秤。",
    });
    const elsewhere = message(5, "environment_change", {
      stageId: "st2",
      content: "灶房的水响了。",
    });
    const leaving = message(6, "move", {
      sourceActorId: "w1",
      stageId: "st2",
      payload: { fromStageId: "st1", toStageId: "st2" },
      content: "温娜从炉厅走进了灶房。",
    });

    expect(isEventVisible(whisperToMe, innContext, "viewer")).toBe(true);
    expect(isEventVisible(whisperToOther, innContext, "viewer")).toBe(false);
    expect(isEventVisible(callToMe, innContext, "viewer")).toBe(true);
    expect(isEventVisible(theft, innContext, "viewer")).toBe(false);
    expect(isEventVisible(elsewhere, innContext, "viewer")).toBe(false);
    expect(isEventVisible(leaving, innContext, "viewer")).toBe(true);

    // 上帝视角不过这一层。
    for (const entry of [whisperToOther, elsewhere, theft]) {
      expect(isEventVisible(entry, innContext, "full")).toBe(true);
    }
  });

  it("隐匿事件只有当事人与上帝视角看得到", () => {
    const otherHide = message(1, "hide", {
      sourceActorId: "w1",
      content: "温娜隐入暗处。",
    });
    expect(isEventVisible(otherHide, innContext, "viewer")).toBe(false);
    expect(isEventVisible(otherHide, innContext, "full")).toBe(true);
    const selfHide = message(2, "hide", {
      sourceActorId: "t1",
      content: "无名旅人隐入暗处。",
    });
    expect(isEventVisible(selfHide, innContext, "viewer")).toBe(true);
    expect(presentEvent(selfHide, innContext, "viewer").category).toBe("action");
  });

  it("隐匿者的动作不向旁人揭穿", () => {
    const context = buildEventContext(
      crowGraveFixtures.graveyard,
      stageRosterOf("dark-fantasy:crow-grave", "graveyard"),
    );
    const hiddenMove = message(1, "move", {
      stageId: "st-graveyard",
      sourceActorId: "a3",
      content: "鸦猎薇拉伏在坟包之间挪了一步。",
    });
    expect(isEventVisible(hiddenMove, context, "viewer")).toBe(false);
    expect(isEventVisible(hiddenMove, context, "full")).toBe(true);
  });

  it("舞台名按认知收紧：没到过的地方玩家视角只说「别处」", () => {
    expect(stageLabelOf(innContext, "st1", "viewer")).toBe("炉厅");
    expect(stageLabelOf(innContext, "st2", "viewer")).toBe("别处");

    // 名单里补了灶房之后，上帝视角就能写出真名，玩家视角仍只说「别处」。
    const lanes = buildEventContext(
      innFixtures.lanes,
      stageRosterOf("dark-fantasy:broken-bridge-inn", "lanes"),
    );
    expect(stageLabelOf(lanes, "st2", "viewer")).toBe("别处");
    expect(stageLabelOf(lanes, "st2", "full")).toBe("灶房");
  });

  it("两个真名开关各自独立：NPC 真名不揭舞台，舞台真名不揭 NPC", () => {
    const move = message(1, "move", {
      sourceActorId: "g1",
      stageId: "st2",
      payload: { fromStageId: "st1", toStageId: "st2" },
      content: "戈特从炉厅走进了灶房。",
    });

    const names = presentEvent(move, innContext, "viewer", { revealNames: true });
    expect(names.content).toBe("戈特从炉厅走进了别处。");
    expect(names.portraitLabel).toBe("戈特");
    expect(names.stageLabel).toBe("别处");
    expect(names.toStageLabel).toBe("别处");

    const stages = presentEvent(move, innContext, "viewer", { revealStageNames: true });
    expect(stages.content).toBe("未命名者#3从炉厅走进了灶房。");
    expect(stages.portraitLabel).toBe("未命名者#3");
    expect(stages.stageLabel).toBe("灶房");
    expect(stages.toStageLabel).toBe("灶房");

    const both = presentEvent(move, innContext, "viewer", {
      revealNames: true,
      revealStageNames: true,
    });
    expect(both.content).toBe("戈特从炉厅走进了灶房。");
  });

  it("未知 kind 归到兜底呈现，类别名退回原词", () => {
    expect(eventCategoryOf("say")).toBe("dialogue");
    expect(eventCategoryOf("environment_change")).toBe("ambient");
    expect(eventCategoryOf("made_up_kind")).toBe("generic");
    expect(eventKindLabelOf("say")).toBe("对话");
    expect(eventKindLabelOf("passage_change")).toBe("通道");
    expect(eventKindLabelOf("gate_change")).toBe("通路");
    expect(eventKindLabelOf("made_up_kind")).toBe("made_up_kind");

    const unknown = message(9, "made_up_kind", {
      sourceActorId: "w1",
      content: "一件没登记过的事。",
      payload: { hint: "x" },
    });
    const presented = presentEvent(unknown, innContext, "viewer");
    expect(presented.category).toBe("generic");
    expect(presented.content).toBe("一件没登记过的事。");
    expect(presented.portraitLabel).toBe("未命名者#2");
  });
});
