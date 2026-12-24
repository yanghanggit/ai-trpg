import { describe, expect, it } from "vitest";
import { createStagePlanSession } from "../src/game/agents/stage-turn";
import { createWorldPlanSession } from "../src/game/agents/world-turn";
import { stageSeqOf } from "../src/game/kernel/addressing";
import {
  MAX_STAGE_ANCHOR_WRITES_PER_TURN,
  MAX_STAGE_NOTIFICATIONS_PER_TURN,
  MAX_WORLD_NOTIFICATIONS_PER_TURN,
} from "../src/game/kernel/limits";

describe("stage plan session", () => {
  it("environment 是快照：同一轮写两次只留后一次", () => {
    const session = createStagePlanSession();
    session.setEnvironment("地上有灰。");
    session.setEnvironment("地上有灰，还有一串新脚印。");
    expect(session.plan).toEqual({
      actions: [{ kind: "submit_environment", environment: "地上有灰，还有一串新脚印。" }],
    });
  });

  it("写入即落账：没调 finish_stage_turn 也不会丢", () => {
    const session = createStagePlanSession();
    session.setEnvironment("门开着。");
    expect(session.plan?.actions).toHaveLength(1);
  });

  it("一次都没写时没有计划；显式提交空计划是合法的 no-op", () => {
    const empty = createStagePlanSession();
    expect(empty.plan).toBeNull();
    empty.finish();
    expect(empty.plan).toEqual({ actions: [] });
  });

  it("各类动作的条数上限在写入时就拒绝", () => {
    const notifications = createStagePlanSession();
    for (let index = 0; index < MAX_STAGE_NOTIFICATIONS_PER_TURN; index += 1) {
      notifications.addNotification(`第 ${index} 条`);
    }
    expect(() => notifications.addNotification("再来一条")).toThrow(
      `本轮最多 ${MAX_STAGE_NOTIFICATIONS_PER_TURN} 条 world 通知`,
    );

    const passages = createStagePlanSession();
    passages.addPassage(stageSeqOf(1));
    expect(() => passages.addPassage(stageSeqOf(2))).toThrow("本轮最多打开一条通道");

    const anchors = createStagePlanSession();
    for (let index = 0; index < MAX_STAGE_ANCHOR_WRITES_PER_TURN; index += 1) {
      anchors.addAnchor({
        kind: "add_anchor",
        key: `anchor-${index}`,
        name: `锚点 ${index}`,
      });
    }
    expect(() =>
      anchors.addAnchor({ kind: "add_anchor", key: "another-anchor", name: "再来一个" }),
    ).toThrow(`本轮最多调整 ${MAX_STAGE_ANCHOR_WRITES_PER_TURN} 个锚点`);
  });

  it("施予不设条数上限：同一个人也可以被施予多次", () => {
    const session = createStagePlanSession();
    for (const [targetActorKey, name] of [
      ["actor-a", "淋湿"],
      ["actor-a", "发冷"],
      ["actor-b", "淋湿"],
    ] as const) {
      session.addEffect({
        kind: "apply_status_effect",
        targetActorKey,
        effect: { key: name, name, content: `${name}。`, duration: 2 },
      });
    }
    expect(session.plan?.actions).toHaveLength(3);
  });
});

describe("world plan session", () => {
  it("条数上限在写入时拒绝，提交后不能再写", () => {
    const session = createWorldPlanSession();
    for (let index = 0; index < MAX_WORLD_NOTIFICATIONS_PER_TURN; index += 1) {
      session.add({ kind: "notify_stage", stageSeq: stageSeqOf(1), content: `第 ${index} 条` });
    }
    expect(() =>
      session.add({ kind: "notify_stage", stageSeq: stageSeqOf(1), content: "再来一条" }),
    ).toThrow(`本轮最多 ${MAX_WORLD_NOTIFICATIONS_PER_TURN} 条世界通知`);

    const done = createWorldPlanSession();
    done.finish();
    expect(() =>
      done.add({ kind: "notify_stage", stageSeq: stageSeqOf(1), content: "迟到的通知" }),
    ).toThrow("计划已收尾");
  });

  it("没写也没提交就没有计划，空提交才是合法 no-op", () => {
    expect(createWorldPlanSession().plan).toBeNull();
    const session = createWorldPlanSession();
    session.finish();
    expect(session.plan).toEqual({ actions: [] });
  });
});
