import { describe, expect, it } from "vitest";
import { bellMonasteryFixtures, bellMonasteryHistory } from "./bellMonastery";

/** 钉住 fixture 与 `apps/server/seeds/dark-fantasy/bell-monastery.ts` 对得上的那些事实。 */
describe("枯钟修道院 fixture", () => {
  const coffin = bellMonasteryFixtures.coffin;
  const graveyard = bellMonasteryFixtures.graveyard;

  it("开局在棺材里：只有自己，一条往上爬的路，爬上去就回不来", () => {
    expect(coffin.stage.name).toBe("棺材");
    expect(coffin.stage.actors.map((actor) => actor.self)).toEqual([true]);
    // 没爬上去过：出口与门上都只有展示占位。
    expect(coffin.stage.exits.map((exit) => [exit.name, exit.stageSeq])).toEqual([[null, 1]]);
    expect(coffin.stage.gates[0]?.passages).toEqual([
      {
        stageId: "st-graveyard",
        stageSeq: 1,
        name: null,
        displayLabel: "未探明地点",
        passage: "open",
      },
    ]);
    expect(coffin.stage.gates.map((gate) => gate.name)).toEqual(["棺盖"]);
    expect(coffin.stage.gates[0]?.situation).toBe(
      "棺盖没有钉死，只压着一层薄土；缝里漏下石灰和天光。",
    );
    expect(coffin.stage.gates[0]).not.toHaveProperty("scenery");
    expect(coffin.stage.anchors).toEqual([]);
    expect(coffin.stage.sealedExits).toEqual([]);
  });

  it("爬到墓园：三个人都不认识，卡面上是未命名者；三个方向都开着", () => {
    expect(graveyard.stage.name).toBe("墓园");
    expect(graveyard.stage.actors.map((actor) => actor.name)).toEqual([
      "无名者",
      "未命名者",
      "未命名者",
      "未命名者",
    ]);
    // 三个方向都开着，但都还没走过：地图上只有舞台序号与展示占位。
    expect(graveyard.stage.exits.map((exit) => exit.stageSeq)).toEqual([3, 5, 6]);
    expect(graveyard.stage.exits.every((exit) => exit.name === null)).toBe(true);
    expect(graveyard.stage.sealedExits).toEqual([]);
    expect(graveyard.stage.gates.map((gate) => gate.name)).toEqual([
      "坑沿",
      "北侧门洞",
      "西侧石阶",
      "东侧木门",
    ]);
    expect(graveyard.stage.gates.every((gate) => !("scenery" in gate))).toBe(true);
    expect(graveyard.stage.anchors).toEqual([]);
    expect(
      graveyard.knownWorld.places.filter((place) => place.visited).map((place) => place.name),
    ).toEqual(["棺材", "墓园"]);
    // 站在墓园看出去的三扇门都还通着，门后头一次出现的只有展示占位。
    expect(graveyard.knownWorld.passages).toHaveLength(4);
    expect(graveyard.game.version).toBeGreaterThan(coffin.game.version);
  });

  it("认得的名字一条都没有", () => {
    expect(graveyard.names).toEqual([]);
    expect(graveyard.stage.actors.find((actor) => actor.self)?.signatureSeq).toBe(7);
  });

  it("记录写得出真名，卡面仍是未命名者", () => {
    const said = bellMonasteryHistory.graveyard.find((entry) => entry.kind === "say");

    expect(said?.content).toContain("奥德里克");
    expect(graveyard.stage.actors.map((actor) => actor.name)).not.toContain("奥德里克");
  });

  it("棺钉在包里没上身：武器槽空着，挥击还借不出来", () => {
    const weapons = graveyard.viewer.items.filter((item) => item.kind === "weapon");

    expect(weapons.map((item) => item.name)).toEqual(["撬弯的棺钉"]);
    expect(weapons[0]?.wornSlot).toBeUndefined();
    expect(graveyard.viewer.items.map((item) => item.wornSlot?.key ?? "—")).toEqual([
      "armor",
      "accessory",
      "—",
    ]);
    expect(graveyard.viewer.finals).toEqual([
      { key: "damage", label: "伤害", value: 12 },
      { key: "block", label: "格挡", value: 2 },
    ]);
  });
});
