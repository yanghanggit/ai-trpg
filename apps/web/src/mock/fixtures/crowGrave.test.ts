import { describe, expect, it } from "vitest";
import { crowGraveFixtures, crowGraveHistory } from "./crowGrave";

/** 钉住 fixture 与 `apps/server/seeds/dark-fantasy/crow-grave.ts` 对得上的那些事实。 */
describe("鸦葬岗 fixture", () => {
  const graveyard = crowGraveFixtures.graveyard;

  it("开局在鸦葬岗：卡面上只有两个人，隐匿的薇拉不在名单里", () => {
    expect(graveyard.stage.name).toBe("鸦葬岗");
    expect(graveyard.stage.actors.map((actor) => actor.name)).toEqual(["拾骨人伊莱", "未命名者"]);
    expect(crowGraveHistory.graveyard.map((entry) => entry.content).join()).toContain("鸦猎薇拉");
  });

  it("两条路都封着，而伊莱连「封着的出口」都不知道：这一屏没有方向", () => {
    expect(graveyard.stage.exits).toEqual([]);
    expect(graveyard.stage.sealedExits).toEqual([]);
  });

  it("通路与锚点分列：两条封着的通路各有机关布景，尸车的车斗里卡着窖钉", () => {
    expect(graveyard.stage.gates.map((gate) => [gate.name, gate.scenery?.name])).toEqual([
      ["北侧木门", "塔门"],
      ["西侧石壁", "锁石"],
    ]);
    expect(graveyard.stage.anchors.map((anchor) => anchor.name)).toEqual(["尸车", "新坟"]);
    const cart = graveyard.stage.anchors.find((anchor) => anchor.name === "尸车");
    expect(cart?.items.map((item) => item.name)).toEqual(["窖钉"]);
  });

  it("谁都不认识：名字表是空的，卡面上是未命名者", () => {
    expect(graveyard.names).toEqual([]);
    expect(graveyard.stage.actors.find((actor) => actor.self)?.signatureSeq).toBe(1);
  });

  it("塔门开了之后：只剩自己，回得去鸦葬岗，走过的两座都在地图上", () => {
    const tower = crowGraveFixtures.watchtower;

    expect(tower.stage.name).toBe("守夜塔");
    expect(tower.stage.actors.map((actor) => actor.self)).toEqual([true]);
    expect(tower.stage.exits.map((exit) => exit.name)).toEqual(["鸦葬岗"]);
    // 封着的路照实画：认得出方向，但过不去——认得是因为从塔上看过那条栈道。
    expect(tower.stage.sealedExits.map((exit) => exit.name)).toEqual(["河谷栈道"]);
    expect(
      tower.knownWorld.places.filter((place) => place.visited).map((place) => place.name),
    ).toEqual(["鸦葬岗", "守夜塔", "河谷栈道"]);
    expect(tower.stage.anchors.map((anchor) => anchor.name)).toEqual(["火盆", "火绳"]);
    expect(tower.stage.gates.map((gate) => gate.name)).toEqual(["塔门内侧"]);
    expect(tower.stage.gates[0]).not.toHaveProperty("scenery");
  });

  it("收束：窖底见光，收尸人成了尸体，一局到此为止", () => {
    const cellar = crowGraveFixtures.cellar;

    expect(cellar.game.status).toBe("closed");
    expect(cellar.stage.name).toBe("封尸窖");
    expect(cellar.stage.actors.map((actor) => [actor.name, actor.alive])).toEqual([
      ["拾骨人伊莱", true],
      ["未命名者", false],
    ]);
    expect(cellar.stage.anchors.map((anchor) => anchor.name)).toEqual(["小棺", "石壁名字"]);
    // 窖顶裂口是只进不出的通路，没有布景。
    expect(cellar.stage.gates.map((gate) => gate.name)).toEqual(["窖顶裂口"]);
    expect(cellar.stage.gates[0]).not.toHaveProperty("scenery");
  });

  it("拾骨钩穿在身上：伤害是力量加钩子，格挡来自围裙", () => {
    expect(graveyard.viewer.finals).toEqual([
      { key: "damage", label: "伤害", value: 15 },
      { key: "block", label: "格挡", value: 3 },
    ]);
    expect(graveyard.viewer.items.some((item) => item.wornSlot?.key === "weapon")).toBe(true);
  });
});
