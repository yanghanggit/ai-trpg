import { describe, expect, it } from "vitest";
import { CROW_GRAVE_WORLD } from "../seeds/dark-fantasy";
import { parseWorldContent } from "../src/game/world-definition";
import { actorInnateActions } from "../src/game/world-definition/types";

const world = parseWorldContent(CROW_GRAVE_WORLD);

function stage(key: string) {
  const found = world.stages.find((candidate) => candidate.key === key);
  if (!found) {
    throw new Error(`缺少 stage: ${key}`);
  }
  return found;
}

function actor(key: string) {
  const found = world.actors.find((candidate) => candidate.key === key);
  if (!found) {
    throw new Error(`缺少 actor: ${key}`);
  }
  return found;
}

describe("crow-grave seed world", () => {
  it("keeps three actors in the graveyard and exactly one protagonist", () => {
    expect(world.name).toBe("鸦葬岗的故事");
    expect(world.stages.map((item) => item.name)).toEqual(["鸦葬岗", "守夜塔", "封尸窖"]);
    expect(world.actors.map((item) => item.name)).toEqual(["收尸人卡尔", "鸦猎薇拉", "拾骨人伊莱"]);
    expect(world.actors.every((item) => item.stageKey === "graveyard")).toBe(true);
    expect(
      world.actors.filter((item) => item.isDefaultPlayerActor).map((item) => item.key),
    ).toEqual(["eli"]);
    expect(actor("eli").statusEffects).toMatchObject([
      {
        key: "grave-rot",
        name: "尸毒",
        duration: 3,
        ops: [{ kind: "damage", damageAmount: 2 }],
      },
    ]);
  });

  it("keeps the story, props and locations free of the old motif", () => {
    // 只检查剧本层的故事内容；战役设定、全局规则与共享职能 agent 不属于这个剧本。
    const story = {
      key: world.key,
      contentVersion: world.contentVersion,
      name: world.name,
      profile: world.profile,
      stages: world.stages,
      passages: world.passages,
      actors: world.actors,
      signatureNames: world.signatureNames,
      visitedStages: world.visitedStages,
    };
    expect(JSON.stringify(story)).not.toContain("钟");
  });

  it("seals the watchtower and the plague cellar behind the graveyard, and lets both return", () => {
    expect(world.passages).toEqual(
      expect.arrayContaining([
        {
          from: "graveyard",
          to: "watchtower",
          fromAnchor: "tower-door",
          toAnchor: "tower-door-inside",
          forward: "sealed",
          backward: "open",
        },
        {
          from: "graveyard",
          to: "plague-cellar",
          fromAnchor: "lock-stone",
          toAnchor: "cellar-crack",
          forward: "sealed",
          backward: "open",
        },
      ]),
    );
    expect(stage("graveyard").actions).toEqual(
      expect.arrayContaining(["submit_environment", "open_passage"]),
    );
    expect(stage("watchtower").actions).toContain("notify_world");
    expect(stage("plague-cellar").actions).toContain("notify_world");
  });

  it("puts the tower key on the mad corpse-collector and the pin in the corpse cart", () => {
    const karl = actor("karl");
    expect(karl.equipment).toEqual({ weapon: "sealing-hammer", armor: "shroud-apron" });
    // 钥匙是剧情道具，不在穿戴槽里：活着能偷，死后留在尸体背包。
    expect(karl.inventory.find((item) => item.name === "塔门钥匙")).toMatchObject({
      key: "tower-key",
      kind: "valuable",
      affixes: {
        fit: [
          {
            key: "unlock",
            name: "开锁",
            mode: "static",
          },
        ],
      },
    });
    expect(karl.inventory.find((item) => item.name === "塔门钥匙")?.kind).not.toBe("material");
    expect(world.visitedStages).toEqual(
      expect.arrayContaining([
        { actor: "karl", stage: "watchtower" },
        { actor: "karl", stage: "plague-cellar" },
      ]),
    );

    const pin = stage("graveyard")
      .anchors?.find((anchor) => anchor.name === "尸车")
      ?.items?.find((item) => item.name === "窖钉");
    expect(pin).toMatchObject({
      key: "cellar-pin",
      kind: "valuable",
      affixes: {
        fit: [
          {
            key: "fit-slot",
            name: "插进凹槽",
            mode: "static",
          },
        ],
      },
    });
    expect(stage("graveyard").anchors?.map((anchor) => anchor.name)).toEqual(
      expect.arrayContaining(["塔门", "锁石", "尸车", "新坟"]),
    );
  });

  it("starts the crow hunter concealed and grants hide through a skill", () => {
    const vela = actor("vela");
    expect(world.contentVersion).toBe("crow-grave.v12");
    expect(vela.concealed).toBe(true);
    expect(vela.proficiencies).toEqual([
      expect.objectContaining({ key: "ambush", name: "暗伏", actions: ["hide"] }),
    ]);
    expect([...vela.actions] as string[]).not.toContain("hide");
    expect([...vela.actions] as string[]).toContain("reveal");
    expect(actorInnateActions(vela)).toEqual(expect.arrayContaining(["hide", "reveal"]));
    // 两个可见角色开局都只看见另一个人，不知道薇拉伏在坡上。
    expect(actor("karl").openingBriefing).not.toContain("戴鸦羽的女人");
    expect(actor("eli").openingBriefing).not.toContain("戴鸦羽的女人");
  });

  it("gives the crow hunter an old bone whistle and a remembered name, but keeps the player ignorant", () => {
    const vela = actor("vela");
    expect(vela.inventory.find((item) => item.name === "旧骨哨")).toMatchObject({
      key: "old-bone-whistle",
      kind: "valuable",
      affixes: {
        use: [
          {
            key: "blow",
            name: "吹响",
            mode: "static",
          },
          {
            key: "old-whistle",
            name: "旧日的哨声",
            mode: "agent",
          },
        ],
      },
    });
    // 只有薇拉开局记得卡尔；卡尔疯了不认人，伊莱谁都不认识。
    expect(world.signatureNames).toEqual([{ observer: "vela", subject: "karl", name: "卡尔" }]);
    expect(actor("karl").profile).toContain("你疯了之后不再认人");
    expect(actor("eli").openingBriefing).toContain("你不认识他");
    expect(actor("eli").openingBriefing).not.toContain("戴鸦羽的女人");
  });

  it("binds weapon actions to the item and keeps brawl innate", () => {
    const weapons = world.actors
      .flatMap((entry) => entry.inventory)
      .filter((item) => item.kind === "weapon");
    expect(weapons.map((weapon) => weapon.name)).toEqual(["封尸锤", "鸦啄", "拾骨钩"]);

    // 卡尔的封尸锤是长柄重锤：单体砸击之外还能横扫并排的两个人。
    const hammer = weapons.find((weapon) => weapon.name === "封尸锤");
    expect(hammer?.actions).toEqual(["strike", "cleave"]);
    expect(hammer?.maxTargets).toBe(2);
    expect(hammer?.affixes?.cleave?.[0]?.name).toBe("横扫");

    // 错步是静态伏击词缀：只有从隐匿中出手的那一下才追加 item.damage。
    const crowBeak = weapons.find((weapon) => weapon.name === "鸦啄");
    expect(crowBeak?.affixes?.strike).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "side-step",
          name: "错步",
          mode: "static",
          ops: [{ kind: "damage", plugin: "affix-ambush-item-damage", version: 1, params: {} }],
        }),
      ]),
    );

    // 两把刃器只提供单体挥击；目标数不是它们的属性。
    for (const weapon of ["鸦啄", "拾骨钩"]) {
      const blade = weapons.find((candidate) => candidate.name === weapon);
      expect(blade?.actions).toEqual(["strike"]);
      expect(blade?.affixes?.strike?.length ?? 0).toBeGreaterThan(0);
      expect(blade?.maxTargets ?? 1).toBe(1);
    }
    // 携带者动作不能出现在角色身上：这一条由内容校验挡在建局前，这里留住约定。
    for (const entry of world.actors) {
      expect([...entry.actions] as string[]).not.toContain("strike");
      expect(entry.actions).toContain("brawl");
    }
    // 妙手把看清、取走与对上捆成一项技艺：只有拾骨人有，三个动作都出自它。
    expect(actor("eli").proficiencies).toEqual([
      expect.objectContaining({ key: "sleight", actions: ["inspect", "steal", "fit"] }),
    ]);
    expect([...actor("eli").actions] as string[]).not.toContain("steal");
    expect([...actor("eli").actions] as string[]).not.toContain("inspect");
    expect(actorInnateActions(actor("eli"))).toEqual(
      expect.arrayContaining(["inspect", "steal", "fit", "loot"]),
    );
    expect(actor("vela").proficiencies).toEqual([
      expect.objectContaining({ key: "ambush", actions: ["hide"] }),
    ]);
    expect(actorInnateActions(actor("vela"))).not.toContain("inspect");
    expect(actorInnateActions(actor("vela"))).toContain("loot");
    // 对上只挂在会妙手的人身上：卡尔带着塔门钥匙，却没有 fit。
    expect([...actor("karl").actions] as string[]).not.toContain("fit");
    expect([...actor("karl").actions] as string[]).not.toContain("use");
    expect(actor("karl").actions).not.toContain("loot");
    expect(actorInnateActions(actor("karl"))).not.toContain("inspect");
  });

  it("writes the two opening rules and leaves endings out of the world", () => {
    // 机关写成“见证即开锁”：舞台认的是事件，不是引擎动作名。
    expect(stage("graveyard").profile).toContain("塔门钥匙对上塔门");
    expect(stage("graveyard").profile).toContain("窖钉对上锁石");
    expect(stage("watchtower").profile).toContain("必须向世界报告");
    expect(stage("plague-cellar").profile).toContain("窖底的东西见了光");
    // 收尾已从 world 移除：不再把三种结局写进运行时 profile。
    expect(world.profile).not.toContain("收尾");
    expect(world.profile).not.toContain("拾骨人从守夜塔离开鸦葬岗");
  });
});
