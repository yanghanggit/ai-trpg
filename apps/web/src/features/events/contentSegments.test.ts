import { describe, expect, it } from "vitest";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import { stageRosterOf } from "../../mock/fixtures/stageRosters";
import type { GameMessage } from "../games/useGameMessages";
import { contentSegmentsOf } from "./contentSegments";
import { buildEventContext } from "./eventContext";
import { presentEvent } from "./presentation";

function message(
  sequence: number,
  kind: string,
  content: string,
  extra: Partial<GameMessage> = {},
): GameMessage {
  return {
    id: `m${sequence}`,
    sequence,
    clock: sequence,
    kind,
    stageId: "st1",
    sourceActorId: null,
    targetActorId: null,
    payload: {},
    content,
    createdAt: "2026-02-01T21:00:00.000Z",
    ...extra,
  };
}

function nameSegments(segments: ReturnType<typeof contentSegmentsOf>): string[] {
  return segments.filter((segment) => segment.kind === "name").map((segment) => segment.text);
}

const innContext = buildEventContext(
  innFixtures.active,
  stageRosterOf("dark-fantasy:broken-bridge-inn", "active"),
);

describe("事件正文里的结构化名字", () => {
  it("say：句首的说话人与对象强化，台词里的同名文字不算", () => {
    const say = message(1, "say", "戈特对无名旅人说：戈特，你听着；「温娜」也在后头。", {
      sourceActorId: "g1",
      targetActorId: "t1",
    });

    const player = presentEvent(say, innContext, "viewer");
    expect(nameSegments(contentSegmentsOf(player))).toEqual(["未命名者#3", "无名旅人#1"]);

    const full = presentEvent(say, innContext, "full");
    expect(nameSegments(contentSegmentsOf(full))).toEqual(["戈特#3", "无名旅人#1"]);
  });

  it("move：说话人与已知舞台名一起强化，没到过的舞台写成「别处」不强化", () => {
    const context = buildEventContext(
      innFixtures.lanes,
      stageRosterOf("dark-fantasy:broken-bridge-inn", "lanes"),
    );
    const move = message(2, "move", "戈特从炉厅走进了灶房。", {
      sourceActorId: "g1",
      stageId: "st2",
      payload: { fromStageId: "st1", toStageId: "st2" },
    });

    const presented = presentEvent(move, context, "viewer");
    expect(presented.content).toBe("盐贩子#3从炉厅#4走进了别处。");
    expect(nameSegments(contentSegmentsOf(presented))).toEqual(["盐贩子#3", "炉厅#4"]);

    const names = presentEvent(move, context, "viewer", { revealNames: true });
    expect(names.content).toBe("戈特#3从炉厅#4走进了别处。");
    expect(nameSegments(contentSegmentsOf(names))).toEqual(["戈特#3", "炉厅#4"]);

    const stages = presentEvent(move, context, "viewer", { revealStageNames: true });
    expect(stages.content).toBe("盐贩子#3从炉厅#4走进了灶房#5。");
    expect(nameSegments(contentSegmentsOf(stages))).toEqual(["盐贩子#3", "炉厅#4", "灶房#5"]);
  });

  it("非对话类事件整句都能匹配结构化名字，被引号包起来的引文不强化", () => {
    const combat = message(3, "strike", "戈特扑向温娜，温娜倒下了。", {
      sourceActorId: "g1",
      targetActorId: "w1",
    });

    expect(nameSegments(contentSegmentsOf(presentEvent(combat, innContext, "viewer")))).toEqual([
      "未命名者#3",
      "未命名者#2",
      "未命名者#2",
    ]);
  });

  it("没有结构化名字时整句原样返回", () => {
    const ambient = message(4, "environment_change", "炉火暗了一截。");
    expect(contentSegmentsOf(presentEvent(ambient, innContext, "viewer"))).toEqual([
      { key: 0, kind: "text", text: "炉火暗了一截。" },
    ]);
  });
});
