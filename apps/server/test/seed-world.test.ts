import { describe, expect, it } from "vitest";
import { BELL_MONASTERY_WORLD } from "../seeds/dark-fantasy";
import { resolveAppearance } from "../src/game/agents/appearance/form";
import { buildWorldSystemPrompt } from "../src/game/memory/prompts";
import { parseWorldContent } from "../src/game/world-definition";
import { actorInnateActions } from "../src/game/world-definition/types";

const { stages } = BELL_MONASTERY_WORLD;

function stage(key: string) {
  const found = stages.find((candidate) => candidate.key === key);
  if (!found) {
    throw new Error(`缺少 stage: ${key}`);
  }
  return found;
}

describe("dark fantasy seed world", () => {
  it("keeps the seven-stage monastery story", () => {
    expect(stages.map((item) => item.name)).toEqual([
      "墓园",
      "棺材",
      "地窖",
      "钟窖",
      "焚尸房",
      "铁闸门",
      "山道",
    ]);
    expect(BELL_MONASTERY_WORLD.name).toBe("枯钟修道院的故事");
    // 开局完全由棺材的 environment 与角色自己的记忆表达，没有单独的开场文本。
    expect(BELL_MONASTERY_WORLD.actors.filter((actor) => actor.isDefaultPlayerActor)).toHaveLength(
      1,
    );
    expect(BELL_MONASTERY_WORLD.actors.map((actor) => actor.name)).toEqual([
      "奥德里克",
      "小狗“煤渣”",
      "小鼠“坏运气”",
      "无名者",
      "鼠王",
    ]);
  });

  it("places the actors in the monastery and keeps the fire weapon", () => {
    expect(
      BELL_MONASTERY_WORLD.actors.filter((actor) => actor.stageKey === "graveyard"),
    ).toHaveLength(3);
    expect(BELL_MONASTERY_WORLD.actors.filter((actor) => actor.stageKey === "coffin")).toHaveLength(
      1,
    );
    expect(BELL_MONASTERY_WORLD.actors.filter((actor) => actor.stageKey === "cellar")).toHaveLength(
      1,
    );
    expect(
      stage("crematorium")
        .anchors?.find((anchor) => anchor.key === "fire-corner")
        ?.items?.map((item) => item.name),
    ).toEqual(["松脂火把"]);
    expect(
      stage("crematorium").anchors?.find((anchor) => anchor.key === "fire-corner")?.items?.[0],
    ).toMatchObject({
      key: "crematorium-torch",
      kind: "weapon",
      count: 1,
      stats: { damage: 8, block: 0 },
      affixes: {
        strike: [
          {
            key: "torch-bash",
            name: "火头砸击",
            content: "火头砸下去，造成 {{actor.damage}} 点伤害",
            ops: [{ kind: "damage", plugin: "affix-actor-damage", version: 1, params: {} }],
          },
          {
            key: "pitch-seep",
            name: "松脂渗毛",
            mode: "agent",
            content: "火焰顺着毛根渗进去：对多毛类生物额外造成这件道具伤害的一百倍，毛越厚烧得越透",
          },
        ],
      },
    });
    expect(stage("gate").anchors?.flatMap((anchor) => anchor.items ?? []) ?? []).toEqual([]);
  });

  it("gives the keeper the gate key and makes the rat king a lethal sleeper", () => {
    const keeper = BELL_MONASTERY_WORLD.actors.find((actor) => actor.name === "奥德里克");
    const king = BELL_MONASTERY_WORLD.actors.find((actor) => actor.name === "鼠王");
    expect(keeper?.inventory.map((item) => item.name)).toEqual(
      expect.arrayContaining(["闸门钥匙", "掘墓人的铁锹", "补丁斗篷"]),
    );
    expect(keeper?.equipment).toEqual({
      weapon: "gravedigger-shovel",
      armor: "patched-cloak",
    });
    expect(keeper?.inventory.find((item) => item.name === "补丁斗篷")).toMatchObject({
      key: "patched-cloak",
      kind: "armor",
      stats: { block: 3 },
    });
    // 钥匙是特殊道具（special），不在穿戴槽里，所以活着时也能被窃取。
    expect(keeper?.inventory.find((item) => item.name === "闸门钥匙")).toMatchObject({
      key: "gate-key",
      kind: "special",
      affixes: {
        fit: [
          {
            key: "unlock",
            name: "开锁",
          },
        ],
      },
    });
    expect(keeper?.signature.form.startsWith("人类:")).toBe(true);
    expect(keeper?.hp).toBe(14);
    const defaultPlayers = BELL_MONASTERY_WORLD.actors
      .filter((actor) => actor.isDefaultPlayerActor)
      .map((actor) => actor.name);
    expect(defaultPlayers).toEqual(["无名者"]);
    // 鼠王随身收着旧钟的钟舌：special + 对上词缀，不是身体材料。
    expect(king?.inventory.find((item) => item.name === "旧钟的钟舌")).toMatchObject({
      key: "rat-king-clapper",
      kind: "special",
      affixes: {
        fit: [
          {
            key: "clapper-seat",
            name: "归位",
          },
        ],
      },
    });
    expect(king?.signature.form.startsWith("鼠:")).toBe(true);
    expect(king?.hp).toBeGreaterThan(keeper?.hp ?? 0);
    // 角色只带源属性：伤害来自力量，防御来自穿戴的厚皮（终值在道具上）。
    expect(king?.stats.strength).toBeGreaterThan(20);
    expect(king?.stats.damage).toBe(0);
    expect(king?.stats.block).toBe(0);
    expect(king?.inventory.find((item) => item.name === "结痂的厚皮")).toMatchObject({
      kind: "armor",
      stats: { block: 100 },
    });
    expect(king?.equipment).toEqual({ armor: "rat-king-hide" });
    expect(king?.profile).not.toContain("沉睡在地窖");
    expect(king?.openingBriefing).toContain("你正沉睡在地窖");
    expect(king?.openingBriefing).toContain("苏醒前你只能留在原地");
  });

  it("keeps human appearance clothed and lets animals fall back to the form", () => {
    const keeper = BELL_MONASTERY_WORLD.actors.find((actor) => actor.name === "奥德里克");
    const king = BELL_MONASTERY_WORLD.actors.find((actor) => actor.name === "鼠王");
    if (!king) {
      throw new Error("缺少鼠王");
    }
    expect(keeper?.signature.appearance).toContain("斗篷");
    expect(king.signature.appearance).toBeUndefined();
    expect(resolveAppearance(king.signature)).toBe(king.signature.form);
  });

  it("encodes the plague backstory in the world text", () => {
    expect(stage("coffin").environment).toContain("石灰");
    const player = BELL_MONASTERY_WORLD.actors.find((actor) => actor.isDefaultPlayerActor);
    expect(player?.signature.appearance).toContain("裹尸布");
    expect(stage("coffin").profile).toContain("黑疖病");
    expect(stage("crematorium").profile).toContain("黑疖病");
    const keeper = BELL_MONASTERY_WORLD.actors.find((actor) => actor.name === "奥德里克");
    expect(keeper?.profile).toContain("黑疖病");
    expect(keeper?.profile).toContain("旧钟无名");
  });

  it("makes the coffin a one-way start that hints at the player's oddity", () => {
    const coffin = stage("coffin");
    // 符文是这名角色的特殊性伏笔，但不能直接交出铁闸门的暗语。
    expect(coffin.environment).toContain("符文");
    expect(coffin.environment).toContain("钟形花纹");
    expect(`${coffin.profile}${coffin.environment}`).not.toContain("旧钟无名");
    // 棺材是唯一入口，且只能出不能进。
    const edges = BELL_MONASTERY_WORLD.passages.flatMap((passage) => [
      ...((passage.forward ?? "open") === "none" ? [] : [`${passage.from}->${passage.to}`]),
      ...((passage.backward ?? "open") === "none" ? [] : [`${passage.to}->${passage.from}`]),
    ]);
    expect(edges.filter((edge) => edge.endsWith("->coffin"))).toEqual([]);
    expect(edges).toContain("coffin->graveyard");
  });

  it("declares per-actor actions explicitly in the seed", () => {
    const actorOf = (name: string) =>
      BELL_MONASTERY_WORLD.actors.find((actor) => actor.name === name);
    const actionsOf = (name: string) => {
      const actor = actorOf(name);
      return actor ? actorInnateActions(actor) : [];
    };

    const TALK_AND_MOVE = ["say", "whisper", "announce", "move", "wait"];
    const ITEM_ACTIONS = ["give", "pickup", "loot"];

    // 活物都会说话、走动与等待。
    for (const actor of BELL_MONASTERY_WORLD.actors) {
      expect(actor.actions).toEqual(expect.arrayContaining(TALK_AND_MOVE));
    }

    // 动物不碰别人的行囊，也不捡东西。
    for (const animal of ["小狗“煤渣”", "小鼠“坏运气”", "鼠王"]) {
      for (const action of [...ITEM_ACTIONS, "steal", "inspect"]) {
        expect(actionsOf(animal)).not.toContain(action);
        expect(actorOf(animal)?.proficiencies).toBeUndefined();
      }
    }

    // 挥击由武器提供，不再是角色固有动作；肉搏是固有动作，按角色显式声明。
    for (const actor of BELL_MONASTERY_WORLD.actors) {
      expect(actionsOf(actor.name)).not.toContain("strike");
    }
    for (const fighter of ["奥德里克", "无名者", "小狗“煤渣”", "鼠王"]) {
      expect(actionsOf(fighter)).toContain("brawl");
    }
    expect(actionsOf("小鼠“坏运气”")).not.toContain("brawl");
    const weaponActions = (itemName: string) => {
      const item = BELL_MONASTERY_WORLD.actors
        .flatMap((actor) => actor.inventory)
        .concat(
          BELL_MONASTERY_WORLD.stages.flatMap((stage) =>
            (stage.anchors ?? []).flatMap((anchor) => anchor.items ?? []),
          ),
        )
        .find((candidate) => candidate.name === itemName);
      return [...(item?.actions ?? [])];
    };
    expect(weaponActions("掘墓人的铁锹")).toEqual(["strike"]);
    expect(weaponActions("松脂火把")).toEqual(["strike"]);

    // 人类可以搬运与拾取道具；偷窃只属于无名者。
    for (const human of ["奥德里克", "无名者"]) {
      for (const action of ITEM_ACTIONS) {
        expect(actionsOf(human)).toContain(action);
      }
    }
    // `use` 不是角色天赋，谁都写不进 `actions`：它由身上声明了使用词缀的道具借出。
    for (const actor of BELL_MONASTERY_WORLD.actors) {
      expect(actionsOf(actor.name)).not.toContain("use");
    }
    // 妙手把看清、取走与对上捆成一项技艺：只有无名者有，三个动作都出自它，
    // 所以它们不出现在 `actions` 里。
    expect(actorOf("无名者")?.proficiencies).toEqual([
      expect.objectContaining({
        key: "sleight",
        name: "妙手",
        actions: ["inspect", "steal", "fit"],
      }),
    ]);
    expect([...(actorOf("无名者")?.actions ?? [])] as string[]).not.toContain("steal");
    expect(actionsOf("无名者")).toEqual(
      expect.arrayContaining(["inspect", "steal", "fit", "loot"]),
    );
    expect(actorOf("奥德里克")?.proficiencies).toBeUndefined();
    expect(actionsOf("奥德里克")).not.toContain("steal");
    expect(actionsOf("奥德里克")).not.toContain("inspect");

    // 所有舞台都必须能更新 environment；向 world 报告的只有山道与钟窖，
    // 能改变连通性的只有铁闸门与地窖。
    const reporting = new Set(["mountain-path", "bell-crypt"]);
    for (const item of stages) {
      expect(item.actions).toContain("submit_environment");
      if (!reporting.has(item.key)) {
        expect(item.actions).not.toContain("notify_world");
      }
    }
    expect(stage("gate").actions).toEqual([
      "submit_environment",
      "open_passage",
      "add_anchor",
      "remove_anchor",
      "update_anchor",
    ]);
    expect(stage("mountain-path").actions).toEqual([
      "submit_environment",
      "notify_world",
      "add_anchor",
      "remove_anchor",
      "update_anchor",
    ]);
    expect(stage("graveyard").anchors).toEqual([
      {
        key: "lock",
        name: "锁孔",
        look: "墓园北侧的铁闸门，门板上的锁孔边缘磨得发亮。",
        situation: "铁闸门上缠着三圈铁链，锁孔里塞着蜡。",
        description: "铁链拴在门内的门闩上，链头从门缝里穿出来。",
      },
      {
        key: "cellar-stairs",
        name: "地窖石阶",
        look: "墓园西侧向下的石阶，阶面结着湿泥，尽头没入黑暗。",
        description: "石阶的第九级底下是空的，踩上去会响。",
      },
      {
        key: "crematorium-door",
        name: "焚尸房的门",
        look: "东边小屋后一扇通焚尸房的木门，门板被烟熏黑，门缝里飘出焦糊味。",
        description: "门板背面钉着一层薄铁皮。",
      },
      {
        key: "pit-edge",
        name: "坑沿",
        look: "南坡塌了半边的坡底，坑沿上搁着一口只压着薄土的棺材；坡能爬上来，却下不去。",
        description: "坑沿边上的土被翻动过，底下埋着一截烂绳。",
      },
    ]);
    expect(stage("gate").anchors).toEqual([
      {
        key: "lock",
        name: "锁孔",
        look: "铁闸门上的锁孔。",
        situation: "孔里塞着干蜡，铁链在门上缠了三圈。",
        description: "锁孔里的干蜡是后来塞的，蜡里留着钥匙尖的印子。",
      },
    ]);
    expect(stage("cellar").actions).toEqual([
      "submit_environment",
      "open_passage",
      "add_anchor",
      "remove_anchor",
      "update_anchor",
    ]);
    expect(stage("cellar").anchors).toEqual([
      {
        key: "altar",
        name: "祭坛",
        look: "地窖后墙前的矮石台，台面刻着钟形纹，正中一道铜舌粗细的凹槽。",
        situation: "凹槽空着。",
        description: "凹槽底下刻着一圈细齿，方向与台面的钟形纹相反。",
      },
      {
        key: "cellar-stairs",
        name: "石阶口",
        look: "地窖通回墓园的石阶口，石阶向上没入黑暗。",
        description: "最下面一级台阶松了，底下塞着一块被鼠啃过的木楔。",
      },
    ]);
    // 钟窖才是向 world 报告源头的地方。
    expect(stage("bell-crypt").actions).toEqual([
      "submit_environment",
      "notify_world",
      "add_anchor",
      "remove_anchor",
      "update_anchor",
    ]);
    expect(BELL_MONASTERY_WORLD.actions).toEqual(["notify_stage"]);
  });

  it("gives the world its own profile without ending authority", () => {
    const profile = BELL_MONASTERY_WORLD.profile;
    expect(profile).toContain("这局故事的世界是枯钟修道院");
    // 工具名只出现在任务提示词构建里；内容不能与工具名耦合。
    expect(profile).not.toContain("end_game");
    expect(profile).not.toContain("notify_stage");
    // 收束已从 world 移除：内容不再写“由你裁决”的收尾规则。
    expect(profile).not.toContain("收尾");
    expect(profile).not.toContain("裁决故事结束");
    const prompt = buildWorldSystemPrompt(BELL_MONASTERY_WORLD);
    expect(prompt).toContain("## 本局世界");
    expect(prompt).toContain("玩家控制的角色倒下只是通知");
  });

  it("puts animal language rules in profiles, not in global rules", () => {
    const rules = BELL_MONASTERY_WORLD.globalRules;
    expect(rules).not.toContain("种族语言与发声");
    expect(rules).not.toContain("动物只能与同族");
    expect(rules).not.toContain("鼠王对非同族");

    const dog = BELL_MONASTERY_WORLD.actors.find((actor) => actor.name === "小狗“煤渣”");
    const pup = BELL_MONASTERY_WORLD.actors.find((actor) => actor.name === "小鼠“坏运气”");
    const king = BELL_MONASTERY_WORLD.actors.find((actor) => actor.name === "鼠王");
    expect(dog?.profile).toContain("汪汪");
    expect(dog?.profile).toContain("内心独白不受叫声限制");
    expect(pup?.profile).toContain("吱吱、丝丝");
    expect(pup?.profile).toContain("对非同族只会");
    expect(pup?.profile).toContain("内心独白不受叫声限制");
    expect(king?.profile).toContain("对非同族只会发出低沉的鼠叫");
    expect(king?.profile).toContain("绝不说人话");
    expect(king?.profile).toContain("内心独白不受叫声限制");
    expect(king?.openingBriefing).toContain("本舞台内每一个非鼠类活物都必须被你杀死");
    expect(king?.openingBriefing).not.toContain("wait");
    expect(king?.openingBriefing).not.toContain("墓园 → 焚尸房");
  });

  it("passes content validation", () => {
    expect(() => parseWorldContent(BELL_MONASTERY_WORLD)).not.toThrow();
  });

  it("keeps names plain and makes actor / stage names globally unique", () => {
    const names = [
      BELL_MONASTERY_WORLD.name,
      ...BELL_MONASTERY_WORLD.stages.flatMap((stage) => [
        stage.name,
        ...(stage.anchors ?? []).flatMap((anchor) => (anchor.items ?? []).map((item) => item.name)),
      ]),
      ...BELL_MONASTERY_WORLD.actors.flatMap((actor) => [
        actor.name,
        ...actor.inventory.map((item) => item.name),
      ]),
    ];
    for (const name of names) {
      expect(name).not.toMatch(/[#\s.]/);
    }
    const actorAndStage = [
      ...BELL_MONASTERY_WORLD.stages.map((stage) => stage.name),
      ...BELL_MONASTERY_WORLD.actors.map((actor) => actor.name),
    ];
    expect(new Set(actorAndStage).size).toBe(actorAndStage.length);
  });

  it("declares starting signature names with actor keys, not display names", () => {
    const keys = new Set(BELL_MONASTERY_WORLD.actors.map((actor) => actor.key));
    const edges = BELL_MONASTERY_WORLD.signatureNames ?? [];
    expect(edges).toHaveLength(6);
    for (const edge of edges) {
      expect(keys.has(edge.observer)).toBe(true);
      expect(keys.has(edge.subject)).toBe(true);
      expect(edge.observer).not.toBe(edge.subject);
      // 内容层不允许用展示名当引用。
      expect(edge.observer).not.toContain(".");
      expect(edge.subject).not.toContain(".");
    }
  });

  it("lets the rat king remember the crypt it came out of", () => {
    // 只有鼠王去过钟窖：到访是记忆，不是通行证。
    expect(BELL_MONASTERY_WORLD.visitedStages).toEqual([
      { actor: "rat-king", stage: "bell-crypt" },
    ]);
    const king = BELL_MONASTERY_WORLD.actors.find((actor) => actor.name === "鼠王");
    expect(king?.openingBriefing).toContain("记得后墙的祭坛后面还有一处地方");
    expect(king?.openingBriefing).toContain("门现在封着，你过不去");
  });

  it("connects the graveyard, coffin, cellar, bell crypt, crematorium, gate and mountain path", () => {
    const edges = new Set(
      BELL_MONASTERY_WORLD.passages.flatMap((passage) => [
        ...((passage.forward ?? "open") === "none" ? [] : [`${passage.from}->${passage.to}`]),
        ...((passage.backward ?? "open") === "none" ? [] : [`${passage.to}->${passage.from}`]),
      ]),
    );
    expect([...edges].sort()).toEqual(
      [
        "coffin->graveyard",
        "graveyard->cellar",
        "cellar->graveyard",
        "cellar->bell-crypt",
        "bell-crypt->cellar",
        "graveyard->crematorium",
        "crematorium->graveyard",
        "graveyard->gate",
        "gate->graveyard",
        "gate->mountain-path",
      ].sort(),
    );
  });

  it("keeps the bell crypt sealed behind the cellar's altar", () => {
    const entrance = BELL_MONASTERY_WORLD.passages.find(
      (passage) => passage.from === "cellar" && passage.to === "bell-crypt",
    );
    expect(entrance?.forward).toBe("sealed");
    // 只能出、不能从别处进：进钟窖只有这一条通道。
    expect(
      BELL_MONASTERY_WORLD.passages.filter(
        (passage) =>
          (passage.from === "bell-crypt" && passage.to !== "cellar") ||
          (passage.to === "bell-crypt" && passage.from !== "cellar"),
      ),
    ).toEqual([]);
    expect(entrance?.backward).toBe("open");
    // 发现与触发都写在地窖的舞台文本里：祭坛、钟舌、后墙；可观察文本不先把钟窖说出来。
    expect(stage("cellar").profile).toContain("钟形纹");
    expect(stage("cellar").profile).toContain("钟舌");
    expect(stage("cellar").environment).not.toContain("钟窖");
    // 密室的存在不靠环境文本铺垫：地窖只看得见一座空着凹槽的祭坛。
    const altar = stage("cellar").anchors?.find((anchor) => anchor.key === "altar");
    expect(altar?.situation).toContain("凹槽空着");
    const bell = stage("bell-crypt").anchors?.find((anchor) => anchor.key === "bell");
    expect(bell?.look).toContain("钟形花纹");
    expect(bell?.look).toContain("尸骸");
  });

  it("keeps the way out sealed until the gate stage opens it", () => {
    const wayOut = BELL_MONASTERY_WORLD.passages.find(
      (passage) => passage.from === "gate" && passage.to === "mountain-path",
    );
    expect(wayOut?.forward).toBe("sealed");
    // 单向：逃出修道院后没有回头路。
    expect(wayOut?.backward).toBe("none");
  });
});
