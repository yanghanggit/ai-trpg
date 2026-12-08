import { describe, expect, it } from "vitest";
import { draftWith, moveTo } from "../../test/turnDrafts";
import {
  addCognition,
  EMPTY_DRAFT,
  planMove,
  plannedMoveOf,
  removePlanned,
  unplanMove,
} from "./turnDraft";
import { describePlan, toRequest } from "./turnPlan";

/** 草稿的读写：`describePlan` 说会发生什么，`toRequest` 就必须交什么。 */

const towerMove = moveTo({
  anchorKey: "tower-door",
  stageId: "st2",
  anchorLabel: "塔门",
  name: "守夜塔",
  ref: "#4",
});

describe("turnDraft", () => {
  it("攒一趟：同一份草稿里动作唯一，再攒是替换", () => {
    const first = planMove(EMPTY_DRAFT, towerMove);
    expect(plannedMoveOf(first)?.stageId).toBe("st2");

    const second = planMove(
      first,
      moveTo({ stageId: "st3", anchorLabel: "石缝", name: null, ref: "#5" }),
    );
    expect(second.actions).toHaveLength(1);
    expect(plannedMoveOf(second)?.ref).toBe("#5");
  });

  it("收回这一趟：别的计划不动", () => {
    const draft = addCognition(planMove(EMPTY_DRAFT, towerMove), "#2", "卡尔");
    const back = unplanMove(draft);
    expect(plannedMoveOf(back)).toBeNull();
    expect(back.cognition).toHaveLength(1);
  });

  it("同一个人的称呼再记一次是覆盖，不是两行", () => {
    const once = addCognition(EMPTY_DRAFT, "#2", "卡尔");
    const twice = addCognition(once, "#2", "收尸人");
    expect(twice.cognition).toEqual([{ target: "#2", name: "收尸人" }]);
  });

  it("撤销：动作与认知按同一套 key 找", () => {
    const draft = draftWith({
      move: towerMove,
      names: [{ target: "#2", name: "卡尔" }],
    });
    expect(removePlanned(draft, "move:st2").actions).toHaveLength(0);
    expect(removePlanned(draft, "cognition:#2").cognition).toHaveLength(0);
    // 找不到的 key 不改变草稿。
    expect(removePlanned(draft, "move:st9")).toBe(draft);
  });
});

describe("describePlan", () => {
  it("空草稿：等待", () => {
    const plan = describePlan(EMPTY_DRAFT, "free");
    expect(plan.parts).toEqual(["等待"]);
    expect(plan.items).toHaveLength(0);
  });

  it("攒下的一趟：键上写目的地", () => {
    const plan = describePlan(draftWith({ move: towerMove }), "free");
    expect(plan.parts).toEqual(["去 守夜塔"]);
    expect(plan.hint).toContain("结束本回合");
    expect(plan.items).toEqual([
      { key: "move:st2", kind: "move", text: "去 守夜塔", detail: "从塔门出去" },
    ]);
  });

  it("攒下的东西都在键上，不只报一项", () => {
    const plan = describePlan(
      draftWith({ move: towerMove, names: [{ target: "#2", name: "卡尔" }] }),
      "free",
    );
    expect(plan.parts).toEqual(["去 守夜塔", "记下 1 个称呼"]);
    expect(plan.items.map((item) => item.text)).toEqual(["去 守夜塔", "记下 卡尔"]);
    expect(plan.quota.used).toEqual({ nonDialogue: 1, dialogue: 0, cognition: 1 });
  });

  it("欠外观：键上只有这一回合真正会发生的事，攒下的那一趟不提", () => {
    const plan = describePlan(
      draftWith({ move: towerMove, names: [{ target: "#2", name: "卡尔" }] }),
      "wearOnly",
    );
    expect(plan.parts).toEqual(["更新外观", "记下 1 个称呼"]);
    expect(plan.hint).toBe("这一身换上并结束本回合");
    // 草稿本身没被销毁：清单里那一趟还在。
    expect(plan.items.map((item) => item.key)).toEqual(["move:st2", "cognition:#2"]);
  });
});

describe("toRequest", () => {
  it("空草稿是一次真实的回合：wait，不是空记录", () => {
    expect(toRequest(EMPTY_DRAFT, "free")).toEqual({ actions: [{ kind: "wait" }] });
  });

  it("攒下的一趟按目的地提交，称呼搭车", () => {
    const request = toRequest(
      draftWith({ move: towerMove, names: [{ target: "#2", name: "卡尔" }] }),
      "free",
    );
    expect(request).toEqual({
      actions: [{ kind: "move", to: "st2" }],
      identities: [{ target: "#2", name: "卡尔" }],
    });
  });

  it("欠外观：提交的只有 wait，认知搭车", () => {
    const draft = draftWith({ move: towerMove, names: [{ target: "#2", name: "卡尔" }] });
    const plan = describePlan(draft, "wearOnly");
    expect(plan.parts).toEqual(["更新外观", "记下 1 个称呼"]);
    // 同源：键上的字与请求体说的是同一件事。
    expect(toRequest(draft, "wearOnly")).toEqual({
      actions: [{ kind: "wait" }],
      identities: [{ target: "#2", name: "卡尔" }],
    });
  });
});
