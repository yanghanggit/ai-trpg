import { describe, expect, it } from "vitest";
import { getContentPack } from "../seeds";
import { BROKEN_BRIDGE_INN_WORLD } from "../seeds/dark-fantasy";
import { parseWorldContent } from "../src/game/world-definition";
import { actorInnateActions } from "../src/game/world-definition/types";

const world = parseWorldContent(BROKEN_BRIDGE_INN_WORLD);

function actor(key: string) {
  const found = world.actors.find((candidate) => candidate.key === key);
  if (!found) {
    throw new Error(`缺少 actor: ${key}`);
  }
  return found;
}

function stage(key: string) {
  const found = world.stages.find((candidate) => candidate.key === key);
  if (!found) {
    throw new Error(`缺少 stage: ${key}`);
  }
  return found;
}

function briefingEntry(key: string) {
  return (stage("yard").openingBriefing ?? []).find((entry) => entry.key === key);
}

describe("broken-bridge-inn seed world", () => {
  it("keeps three stages wired into a ring and three talking actors in the hearth room", () => {
    expect(world.name).toBe("断桥客栈的故事");
    expect(world.contentVersion).toBe("broken-bridge-inn.v16");
    expect(world.stages.map((entry) => entry.name)).toEqual(["炉厅", "灶房", "后院"]);
    expect(world.actors.map((entry) => entry.name)).toEqual(["温娜", "戈特", "无名旅人"]);
    expect(world.actors.every((entry) => entry.stageKey === "hearth-room")).toBe(true);
    expect(
      world.actors.filter((entry) => entry.isDefaultPlayerActor).map((entry) => entry.key),
    ).toEqual(["traveler"]);

    // 环：炉厅 ↔ 灶房 ↔ 后院 ↔ 炉厅。每对舞台一条通道，两个方向都通。
    const pairs = world.passages.map((passage) => [passage.from, passage.to].sort().join("|"));
    expect(new Set(pairs)).toEqual(
      new Set(["hearth-room|kitchen", "hearth-room|yard", "kitchen|yard"]),
    );
    for (const passage of world.passages) {
      expect([passage.forward, passage.backward]).toEqual(["open", "open"]);
    }
    // 没有密封方向，所以没有任何舞台需要 open_passage。
    expect(world.stages.some((entry) => entry.actions.includes("open_passage"))).toBe(false);
  });

  it("puts every passage end on an anchor of its own stage", () => {
    for (const passage of world.passages) {
      const from = stage(passage.from);
      const to = stage(passage.to);
      expect(from.anchors?.some((anchor) => anchor.key === passage.fromAnchor)).toBe(true);
      expect(to.anchors?.some((anchor) => anchor.key === passage.toAnchor)).toBe(true);
    }
  });

  it("gives every actor the three ways to talk and nothing to hide behind", () => {
    for (const entry of world.actors) {
      expect(actorInnateActions(entry)).toEqual(
        expect.arrayContaining(["say", "whisper", "announce", "wait"]),
      );
      expect(entry.concealed).toBeUndefined();
    }
    // 由武器借出的动作不进固有清单：挥击只在穿戴了那一件时才存在。
    for (const entry of world.actors) {
      expect(actorInnateActions(entry)).not.toContain("strike");
      expect(actorInnateActions(entry)).not.toContain("cleave");
      expect(actorInnateActions(entry)).toContain("brawl");
    }
    // 会走路的只有玩家：两个 NPC 留在炉厅，认知与对话的对照不随 LLM 搬家。
    expect(actorInnateActions(actor("traveler"))).toContain("move");
    // 拾取是玩家一个人的能力：柜台上的陶罐只有他拿得走。
    expect(actorInnateActions(actor("traveler"))).toContain("pickup");
    expect(actorInnateActions(actor("wenna"))).not.toContain("pickup");
    expect(actorInnateActions(actor("wenna"))).not.toContain("move");
    expect(actorInnateActions(actor("gott"))).not.toContain("move");
  });

  it("keeps the inn's other two guests without anything to swap", () => {
    for (const key of ["wenna", "gott"]) {
      const entry = actor(key);
      expect(entry.inventory).toEqual([]);
      expect(entry.equipment).toBeUndefined();
      expect(actorInnateActions(entry)).not.toContain("equip");
      expect(actorInnateActions(entry)).not.toContain("unequip");
    }
  });

  it("gives the traveler swappable clothes for the appearance notification path", () => {
    const traveler = actor("traveler");
    expect(actorInnateActions(traveler)).toEqual(expect.arrayContaining(["equip", "unequip"]));

    const byName = new Map(traveler.inventory.map((item) => [item.name, item]));
    // 开局只穿旧斗篷：饰品槽空着，骨符的第一次穿脱才是真正的无声换装。
    expect(traveler.equipment).toEqual({ armor: "old-cloak" });
    const keys = new Set(traveler.inventory.map((item) => item.key));
    expect(Object.values(traveler.equipment ?? {}).every((key) => keys.has(key))).toBe(true);
    // 同槽至少两件才能换：护甲与饰品各一槽。
    expect([...byName.values()].filter((item) => item.kind === "armor")).toHaveLength(2);
    expect([...byName.values()].filter((item) => item.kind === "accessory")).toHaveLength(2);
    // 一件参与外观的饰品与一件不参与的饰品，覆盖广播与静默两条路。
    const appearances = new Set(
      [...byName.values()]
        .filter((item) => item.kind === "accessory")
        .map((item) => item.participatesInAppearance),
    );
    expect(appearances).toEqual(new Set([true, false]));

    // 一柄武器：武器槽与「挥击由穿戴着的那件借出」的入口。开局不拿在手上。
    const weapons = [...byName.values()].filter((item) => item.kind === "weapon");
    expect(weapons.map((item) => item.name)).toEqual(["短刀"]);
    expect(weapons[0]?.actions).toContain("strike");
    expect(traveler.equipment?.weapon).toBeUndefined();
  });

  it("keeps the two regulars knowing each other and the player a stranger", () => {
    expect(world.signatureNames).toEqual([
      { observer: "wenna", subject: "gott", name: "戈特" },
      { observer: "gott", subject: "wenna", name: "温掌柜" },
      { observer: "wenna", subject: "traveler", name: "披斗篷的" },
      { observer: "gott", subject: "traveler", name: "披斗篷的" },
    ]);
    // 旅人这一侧一条都没有：开局只看得见未命名展示与相貌，认人是他自己要走的一步。
    expect((world.signatureNames ?? []).some((edge) => edge.observer === "traveler")).toBe(false);
    // 玩家真名不出现在任何开局称呼里；两个 NPC 也不知道它。
    const knownNames = (world.signatureNames ?? []).map((edge) => edge.name);
    expect(knownNames).not.toContain("无名旅人");
    expect(actor("traveler").profile).toContain("你没有告诉任何人你的名字");
    expect(actor("wenna").openingBriefing).toContain("你不知道他的真名");
    expect(actor("gott").openingBriefing).toContain("温掌柜");
  });

  it("keeps stages to environment work, with the rain yard applying 淋湿", () => {
    // 炉厅施予「烘干」：湿的人进屋就会被烤干，与后院的「淋湿」对成一条链。
    expect(stage("hearth-room").actions).toEqual([
      "submit_environment",
      "notify_world",
      "apply_status_effect",
      "update_anchor",
    ]);
    // 烘干只写在开场简报里；时长按湿透程度推，不写死。
    const hearthTask = stage("hearth-room").openingBriefing?.find(
      (item) => item.key === "task",
    )?.value;
    expect(hearthTask).toContain("烘干");
    expect(hearthTask).toContain("时长按湿透程度推");
    expect(hearthTask).not.toMatch(/时长：\d/);
    expect(stage("hearth-room").anchors?.map((anchor) => anchor.name)).toEqual([
      "炉膛",
      "柜台",
      "店门",
      "灶房门",
    ]);
    // 灶房只写自己的环境与锚点现状：进出改的是别的舞台的陈设。
    expect(stage("kitchen").actions).toEqual(["submit_environment", "update_anchor"]);
    // 后院是自己施予「淋湿」的那座舞台；它不向世界报告——这一局不测 world。
    expect(stage("yard").actions).toEqual([
      "submit_environment",
      "apply_status_effect",
      "update_anchor",
    ]);
    // 能施予什么只写在开场简报里：舞台没有单独的效果目录。
    expect(briefingEntry("task")?.value).toContain("淋湿");
    expect("statusEffects" in stage("yard")).toBe(false);
    expect(stage("yard").anchors?.map((anchor) => anchor.name)).toContain("桥头");
    expect(world.actions).toEqual(["notify_stage"]);
    expect(world.profile).not.toContain("收尾");
  });

  it("keeps frozen anchor looks and puts the shifting weather and contents in situations", () => {
    const counter = stage("hearth-room").anchors?.find((anchor) => anchor.key === "counter");
    expect(counter?.look).toBe("靠墙的旧木柜台，台面被手肘磨得发亮。");
    expect(counter?.situation).toBe("柜台后堆着几只封口的陶罐。");
    const door = stage("hearth-room").anchors?.find((anchor) => anchor.key === "door");
    expect(door?.look).toBe("通往后院的木门。");
    expect(door?.situation).toContain("雨点");
    // 三座舞台都声明了 update_anchor，可用锚点现状承接变化。
    for (const stageKey of ["hearth-room", "kitchen", "yard"]) {
      expect(stage(stageKey).actions).toContain("update_anchor");
    }
  });

  it("leaves the rain outside and only the guest who walked in wet", () => {
    // 露天的那一处只有后院：泥地、桥头与雨都写在同一份环境里。
    expect(stage("yard").environment).toContain("泥地");
    expect(stage("yard").anchors?.map((anchor) => anchor.name)).toEqual([
      "檐下的门",
      "皮帘门",
      "柴棚",
      "灰堆",
      "桥头",
    ]);
    // 戈特是淋着雨进屋的，旅人开局干燥（靠后院施予），掌柜一直没有。
    expect(actor("gott").statusEffects?.map((effect) => effect.key)).toEqual(["drenched"]);
    expect(actor("traveler").statusEffects ?? []).toEqual([]);
    expect(actor("wenna").statusEffects ?? []).toEqual([]);
    // 开场简报里的 key 与戈特那条一致：再施予只刷新时长。
    expect(briefingEntry("task")?.value).toContain("key：drenched");
    // 环境里没有天时：雨写在开场简报里。
    expect(stage("yard").environment).not.toContain("雨");
    expect(briefingEntry("weather")?.value).toContain("雨");
    expect(briefingEntry("task")?.value).toContain("淋湿");
  });

  it("keeps the three actors' expanded memories in personal knowledge, not profiles", () => {
    const pack = getContentPack("dark-fantasy:broken-bridge-inn");
    const personal = pack.personalKnowledge ?? {};
    expect(Object.keys(personal).sort()).toEqual(["gott", "traveler", "wenna"]);
    // 展开的旧事不再整段进 system prompt；也不为角色编码个人知识目录。
    expect(actor("wenna").profile).not.toContain("趁夜锯断了桥桩");
    expect(actor("gott").profile).not.toContain("一袋掺了石粉");
    expect(actor("traveler").profile).not.toContain("天亮前在桥北接你");
    for (const entry of world.actors) {
      expect(entry.profile).not.toContain("个人知识索引");
    }
  });

  it("passes content validation", () => {
    expect(() => parseWorldContent(BROKEN_BRIDGE_INN_WORLD)).not.toThrow();
  });
});
