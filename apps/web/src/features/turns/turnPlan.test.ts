import { describe, expect, it } from "vitest";
import { draftWith, moveTo } from "../../test/turnDrafts";
import {
  EMPTY_DRAFT,
  planAnnounce,
  planDialogue,
  planMove,
  plannedAnnounceOf,
  plannedDialoguesOf,
  plannedMoveOf,
  plannedPickupOf,
  planPickup,
  removePlanned,
  retargetDialogues,
  unplanAnnounce,
  unplanDialogue,
  unplanDialoguesAt,
  unplanMove,
  unplanPickup,
} from "./turnDraft";
import { describePlan, toRequest } from "./turnPlan";

/** 草稿的读写：`describePlan` 说会发生什么，`toRequest` 就必须交什么。 */

const towerMove = moveTo({
  gateKey: "tower-door",
  stageId: "st2",
  gateName: "塔门",
  name: "守夜塔",
  stageSeq: 4,
  displayLabel: "守夜塔",
});

/** 柜台上的那只罐子：提交只认道具序号。 */
const jarPickup = {
  containerKind: "zone" as const,
  containerName: "柜台",
  itemSeq: 24,
  itemName: "封口的陶罐",
};

describe("turnDraft", () => {
  it("攒一趟：同一份草稿里动作唯一，再攒是替换", () => {
    const first = planMove(EMPTY_DRAFT, towerMove);
    expect(plannedMoveOf(first)?.stageId).toBe("st2");

    const second = planMove(
      first,
      moveTo({
        stageId: "st3",
        gateName: "石缝",
        name: null,
        stageSeq: 5,
        displayLabel: "未探明地点",
      }),
    );
    expect(second.actions).toHaveLength(1);
    expect(plannedMoveOf(second)?.stageSeq).toBe(5);
  });

  it("收回这一趟：别的计划不动", () => {
    const draft = planDialogue(planMove(EMPTY_DRAFT, towerMove), {
      kind: "say",
      targetSignatureSeq: 2,
      message: "别上楼",
    });
    const back = unplanMove(draft);
    expect(plannedMoveOf(back)).toBeNull();
    expect(plannedDialoguesOf(back)).toHaveLength(1);
  });

  it("撤销：动作按 key 找", () => {
    const draft = draftWith({ move: towerMove });
    expect(removePlanned(draft, "move:st2").actions).toHaveLength(0);
    // 找不到的 key 不改变草稿。
    expect(removePlanned(draft, "move:st9")).toBe(draft);
  });

  it("拾取占的是同一格：再拾一件是替换，撤回只撤这一项", () => {
    const once = planPickup(EMPTY_DRAFT, jarPickup);
    expect(plannedPickupOf(once)).toEqual(jarPickup);
    const twice = planPickup(once, {
      containerKind: "zone",
      containerName: "炉膛",
      itemSeq: 22,
      itemName: "火钳",
    });
    expect(twice.actions).toHaveLength(1);
    expect(plannedPickupOf(twice)?.itemName).toBe("火钳");

    const withDialogue = planDialogue(twice, {
      kind: "say",
      targetSignatureSeq: 2,
      message: "别动",
    });
    const back = unplanPickup(withDialogue);
    expect(plannedPickupOf(back)).toBeNull();
    expect(plannedDialoguesOf(back)).toHaveLength(1);
  });

  it("宣告只有一格：写第二次是改写，不是两行；顺序跟在已有的动作后面", () => {
    const said = planAnnounce(EMPTY_DRAFT, "今夜谁都别上楼");
    expect(plannedAnnounceOf(said)?.message).toBe("今夜谁都别上楼");

    const again = planAnnounce(said, "雨停之前谁都别出去");
    expect(again.actions).toHaveLength(1);
    expect(plannedAnnounceOf(again)?.message).toBe("雨停之前谁都别出去");

    // 与非对话动作各自占一格：两样能同车，顺序就是攒下的顺序。
    const both = planAnnounce(planMove(EMPTY_DRAFT, towerMove), "别上楼");
    expect(both.actions.map((action) => action.kind)).toEqual(["move", "announce"]);
  });

  it("撤回宣告：别的计划不动", () => {
    const draft = planAnnounce(planMove(EMPTY_DRAFT, towerMove), "别上楼");
    const back = unplanAnnounce(draft);
    expect(plannedAnnounceOf(back)).toBeNull();
    expect(plannedMoveOf(back)?.stageId).toBe("st2");
    // 按 key 撤也认同一格。
    expect(removePlanned(draft, "announce").actions.map((action) => action.kind)).toEqual(["move"]);
  });

  it("说话与耳语各一格：对同一个人可以各放一条，换目标不丢已经写好的那句", () => {
    const said = planDialogue(EMPTY_DRAFT, {
      kind: "say",
      targetSignatureSeq: 2,
      message: "别上楼",
    });
    const both = planDialogue(said, {
      kind: "whisper",
      targetSignatureSeq: 2,
      message: "在后门等我",
    });
    expect(plannedDialoguesOf(both)).toEqual([
      { kind: "say", targetSignatureSeq: 2, message: "别上楼" },
      { kind: "whisper", targetSignatureSeq: 2, message: "在后门等我" },
    ]);
    // 同一种再放一次是整条替换，不是两行。
    const again = planDialogue(both, { kind: "say", targetSignatureSeq: 3, message: "别上楼" });
    expect(plannedDialoguesOf(again)).toEqual([
      { kind: "say", targetSignatureSeq: 3, message: "别上楼" },
      { kind: "whisper", targetSignatureSeq: 2, message: "在后门等我" },
    ]);
  });

  it("整摞换目标：挂在原来那个人身上的都跟着走，写好的都留着", () => {
    const draft = planDialogue(
      planDialogue(EMPTY_DRAFT, { kind: "say", targetSignatureSeq: 2, message: "别上楼" }),
      { kind: "whisper", targetSignatureSeq: 2, message: "在后门等我" },
    );
    expect(plannedDialoguesOf(retargetDialogues(draft, 2, 3))).toEqual([
      { kind: "say", targetSignatureSeq: 3, message: "别上楼" },
      { kind: "whisper", targetSignatureSeq: 3, message: "在后门等我" },
    ]);
  });

  it("撤一条只动那一条，整摞撤回只动那个人；别的计划原样留着", () => {
    const draft = planDialogue(
      planDialogue(planMove(EMPTY_DRAFT, towerMove), {
        kind: "say",
        targetSignatureSeq: 2,
        message: "甲",
      }),
      { kind: "whisper", targetSignatureSeq: 3, message: "乙" },
    );
    const one = unplanDialogue(draft, "say");
    expect(plannedDialoguesOf(one).map((entry) => entry.kind)).toEqual(["whisper"]);
    expect(plannedMoveOf(one)?.stageId).toBe("st2");

    expect(plannedDialoguesOf(unplanDialoguesAt(draft, 2)).map((entry) => entry.kind)).toEqual([
      "whisper",
    ]);
    // 按 key 撤也认同一格。
    expect(removePlanned(draft, "dialogue:say").actions.map((action) => action.kind)).toEqual([
      "move",
      "dialogue",
    ]);
  });

  it("先占的赢：已经定了走，拾取就写不进来（反过来也一样）", () => {
    const moving = planMove(EMPTY_DRAFT, towerMove);
    expect(planPickup(moving, jarPickup)).toBe(moving);

    const picking = planPickup(EMPTY_DRAFT, jarPickup);
    expect(planMove(picking, towerMove)).toBe(picking);
    expect(plannedMoveOf(picking)).toBeNull();
  });
});

describe("describePlan", () => {
  it("空草稿：等待", () => {
    expect(describePlan(EMPTY_DRAFT).parts).toEqual(["等待"]);
  });

  it("攒下的一趟：键上写目的地", () => {
    const plan = describePlan(draftWith({ move: towerMove }));
    expect(plan.parts).toEqual(["去 守夜塔"]);
    expect(plan.hint).toContain("结束本回合");
  });

  it("攒下的一次拾取：键上写拾哪一件", () => {
    const plan = describePlan(planPickup(EMPTY_DRAFT, jarPickup));
    expect(plan.parts).toEqual(["拾起 封口的陶罐"]);
    expect(plan.hint).toContain("从区域「柜台」上拾起封口的陶罐");
  });

  it("写好的那一句在键上，与非对话动作按攒下的顺序串成一句", () => {
    const plan = describePlan(planAnnounce(planMove(EMPTY_DRAFT, towerMove), "今夜谁都别上楼"));
    expect(plan.parts).toEqual(["去 守夜塔", "宣告"]);
    expect(plan.hint).toBe("从塔门出去，走到守夜塔；向这一舞台上的人公开说一句，结束本回合");
  });

  it("放下还没写：牌在桌上，但键上不说要说什么", () => {
    const plan = describePlan(planAnnounce(EMPTY_DRAFT, "  "));
    expect(plan.parts).toEqual(["等待"]);
    expect(plan.hint).toBe("这一回合留在原地，账照记");
  });

  it("对话与非对话动作同车：键上按草稿顺序串成一句", () => {
    const plan = describePlan(
      planDialogue(planMove(EMPTY_DRAFT, towerMove), {
        kind: "say",
        targetSignatureSeq: 2,
        message: "别上楼",
      }),
    );
    expect(plan.parts).toEqual(["去 守夜塔", "说话"]);
    expect(plan.hint).toBe(
      "从塔门出去，走到守夜塔；对这个人说一句，这一舞台上的人都听得见，结束本回合",
    );
  });

  it("放下还没写：牌在人身上，但键上不说要说什么", () => {
    const plan = describePlan(
      planDialogue(EMPTY_DRAFT, { kind: "whisper", targetSignatureSeq: 2, message: "  " }),
    );
    expect(plan.parts).toEqual(["等待"]);
  });

  it("没去过的舞台在调试真名下显示真名，提交体仍只认 stageId", () => {
    const move = moveTo({
      gateKey: "wall-gap",
      stageId: "st3",
      gateName: "石缝",
      name: null,
      stageSeq: 5,
      displayLabel: "未探明地点",
    });
    const draft = draftWith({ move });
    const plan = describePlan(draft, {
      trueStageNameOf: (stageId) => (stageId === "st3" ? { name: "封尸窖", stageSeq: 5 } : null),
    });
    expect(plan.parts).toEqual(["去 封尸窖"]);
    expect(plan.hint).toContain("走到封尸窖");
    expect(toRequest(draft)).toEqual({
      actions: [{ kind: "move", targetStageSeq: 5, fromGate: "石缝" }],
    });
  });

  it("换装草稿有净变化：键上先写换装，对话跟着同一回合走", () => {
    const draft = planDialogue(EMPTY_DRAFT, {
      kind: "say",
      targetSignatureSeq: 2,
      message: "别上楼",
    });
    const plan = describePlan(draft, { wearChanged: true });
    expect(plan.parts).toEqual(["换装", "说话"]);
    expect(plan.hint).toBe("换好这一身；对这个人说一句，这一舞台上的人都听得见，结束本回合");
  });
});

describe("toRequest", () => {
  it("空草稿是一次真实的回合：wait，不是空记录", () => {
    expect(toRequest(EMPTY_DRAFT)).toEqual({ actions: [{ kind: "wait" }] });
  });

  it("拾取按道具序号提交", () => {
    expect(toRequest(planPickup(EMPTY_DRAFT, jarPickup))).toEqual({
      actions: [{ kind: "pickup", item: 24 }],
    });
  });

  it("攒下的一趟按目的地提交", () => {
    const request = toRequest(draftWith({ move: towerMove }));
    expect(request).toEqual({
      actions: [{ kind: "move", targetStageSeq: 4, fromGate: "塔门" }],
    });
  });

  it("宣告与非对话动作同车：按草稿顺序交出去", () => {
    const draft = planAnnounce(planMove(EMPTY_DRAFT, towerMove), "  今夜谁都别上楼  ");
    expect(toRequest(draft)).toEqual({
      actions: [
        { kind: "move", targetStageSeq: 4, fromGate: "塔门" },
        { kind: "announce", message: "今夜谁都别上楼" },
      ],
    });
  });

  it("放下还没写就不交：空宣告不是一句对话", () => {
    expect(toRequest(planAnnounce(EMPTY_DRAFT, "   "))).toEqual({
      actions: [{ kind: "wait" }],
    });
  });

  it("对话按草稿顺序交出去，台词去掉两头的空白", () => {
    const draft = planDialogue(
      planDialogue(EMPTY_DRAFT, { kind: "say", targetSignatureSeq: 2, message: "  别上楼  " }),
      { kind: "whisper", targetSignatureSeq: 3, message: "在后门等我" },
    );
    expect(toRequest(draft)).toEqual({
      actions: [
        { kind: "say", targetSignatureSeq: 2, message: "别上楼" },
        { kind: "whisper", targetSignatureSeq: 3, message: "在后门等我" },
      ],
    });
  });

  it("放下还没写的那一句不交：空台词不是一句话", () => {
    expect(
      toRequest(planDialogue(EMPTY_DRAFT, { kind: "say", targetSignatureSeq: 2, message: "  " })),
    ).toEqual({ actions: [{ kind: "wait" }] });
  });

  it("确认换装草稿：不补 wait（换装动作由服务器生成）", () => {
    expect(toRequest(EMPTY_DRAFT, { wearChanged: true })).toEqual({ actions: [] });
  });
});
