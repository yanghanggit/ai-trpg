import { describe, expect, it } from "vitest";
import { describeStepActors } from "./stepActors";

/** 我此刻眼前的人：名单里有的按我的称呼写，没起过称呼的写编号。 */
const roster = [
  { actorId: "a1", name: "拾骨人伊莱" },
  { actorId: "a2", name: "收尸人卡尔" },
];

const me = { actorId: "a1", stageId: "st1", stageName: "鸦葬岗" };

describe("describeStepActors", () => {
  it("没有顺位与「没人能动」是两件事", () => {
    expect(describeStepActors(null, roster, me)).toEqual({ actors: [], missing: true });
    expect(describeStepActors([], roster, me)).toEqual({ actors: [], missing: false });
  });

  it("这一按推谁就是谁：名单上只有这一个动作人", () => {
    expect(describeStepActors([{ actorId: "a2", alive: true, laneId: "st1" }], roster, me)).toEqual(
      {
        actors: [{ actorId: "a2", name: "收尸人卡尔", dead: false, mine: false, where: "鸦葬岗" }],
        missing: false,
      },
    );
  });

  it("几个车道：一个个并列，各自带上他在哪", () => {
    const view = describeStepActors(
      [
        { actorId: "a2", alive: true, laneId: "st1" },
        { actorId: "x9", alive: true, laneId: "st2" },
      ],
      roster,
      me,
    );
    expect(view.actors.map((actor) => [actor.name, actor.where])).toEqual([
      ["收尸人卡尔", "鸦葬岗"],
      ["??", "别处"],
    ]);
  });

  it("`line` 不分地点；我自己在名单上就标出来", () => {
    expect(describeStepActors([{ actorId: "a1", alive: true, laneId: null }], roster, me)).toEqual({
      actors: [{ actorId: "a1", name: "拾骨人伊莱", dead: false, mine: true, where: null }],
      missing: false,
    });
  });

  it("死者也会走一步，但只是空回合", () => {
    const view = describeStepActors([{ actorId: "a2", alive: false, laneId: "st1" }], roster, me);
    expect(view.actors[0]).toMatchObject({ name: "收尸人卡尔", dead: true });
  });
});
