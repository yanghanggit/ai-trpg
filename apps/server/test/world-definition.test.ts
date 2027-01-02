import { describe, expect, it } from "vitest";
import { parseWorldContent } from "../src/game/world-definition";
import { actorInnateActions } from "../src/game/world-definition/types";
import { TEST_WORLD } from "./test-world";

describe("world content validation", () => {
  it("accepts the test world and strips unknown fields", () => {
    const world = parseWorldContent({ ...TEST_WORLD, extra: "ignored" });
    expect(world.name).toBe(TEST_WORLD.name);
    expect(world.actions).toEqual(["notify_stage"]);
    expect("extra" in world).toBe(false);
  });

  it("区域与通路都用 items 承载道具，布景可多件；角色随身道具拒绝 scenery", () => {
    const scenery = {
      key: "door-scenery",
      name: "木门",
      look: "一扇旧木门。",
      kind: "scenery" as const,
    };
    const secondScenery = {
      ...scenery,
      key: "second-scenery",
      name: "第二把锁",
      look: "门板上的第二道锁。",
    };
    const withGateScenery = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              gates: (stage.gates ?? []).map((gate) =>
                gate.key === "latch"
                  ? { ...gate, items: [scenery, { ...secondScenery, key: "gate-scenery-2" }] }
                  : gate,
              ),
            }
          : stage,
      ),
    };
    expect(() => parseWorldContent(withGateScenery)).not.toThrow();

    const withZoneScenery = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              zones: (stage.zones ?? []).map((zone) =>
                zone.key === "latch"
                  ? {
                      ...zone,
                      items: [
                        { ...scenery, key: "zone-scenery" },
                        { ...secondScenery, key: "zone-scenery-2" },
                      ],
                    }
                  : zone,
              ),
            }
          : stage,
      ),
    };
    expect(() => parseWorldContent(withZoneScenery)).not.toThrow();

    const sceneryInItems = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor, index) =>
        index === 0
          ? { ...actor, items: [...actor.items, { ...scenery, key: "bad-items" }] }
          : actor,
      ),
    };
    expect(() => parseWorldContent(sceneryInItems)).toThrow(
      /scenery 布景只能挂在区域或通路的 items 里/,
    );

    const nonSceneryOnGate = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              gates: (stage.gates ?? []).map((gate) =>
                gate.key === "latch"
                  ? {
                      ...gate,
                      items: [
                        {
                          key: "not-scenery",
                          name: "不是布景",
                          look: "一件普通道具。",
                          kind: "special" as const,
                        },
                      ],
                    }
                  : gate,
              ),
            }
          : stage,
      ),
    };
    expect(() => parseWorldContent(nonSceneryOnGate)).not.toThrow();

    const sceneryWithStats = {
      ...withGateScenery,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              gates: (stage.gates ?? []).map((gate) =>
                gate.key === "latch"
                  ? { ...gate, items: [{ ...scenery, stats: { block: 1 } }] }
                  : gate,
              ),
            }
          : stage,
      ),
    };
    expect(() => parseWorldContent(sceneryWithStats)).toThrow(/scenery 不能声明 stats/);
  });

  it("每个通路都必须被通道引用", () => {
    const dangling = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              gates: [...(stage.gates ?? []), { key: "unused", name: "悬空通路" }],
            }
          : stage,
      ),
    };
    expect(() => parseWorldContent(dangling)).toThrow(/通路没有被任何通道引用/);
  });

  it("通路 key 与名字只在所属舞台内唯一，与区域互不干扰", () => {
    const duplicateKey = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              gates: [...(stage.gates ?? []), { key: "latch", name: "另一条门闩" }],
            }
          : stage,
      ),
    };
    expect(() => parseWorldContent(duplicateKey)).toThrow(/重复的 gate key: gate\/latch/);

    const duplicateName = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              gates: [...(stage.gates ?? []), { key: "other-gate", name: "门闩" }],
            }
          : stage,
      ),
    };
    expect(() => parseWorldContent(duplicateName)).toThrow(/名字重复: 门闩（通路）/);

    // 不同舞台可共用局部 key 与名字：全局身份路径按舞台区分，通道按各自舞台寻址。
    const sameAcrossStages = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "nave"
          ? {
              ...stage,
              gates: [{ key: "latch", name: "门闩" }],
            }
          : stage,
      ),
      passages: [
        {
          ...TEST_WORLD.passages[0],
          toGate: "latch",
        },
      ],
    };
    expect(() => parseWorldContent(sameAcrossStages)).not.toThrow();

    // 与区域同名同 key 合法：命名空间按类型独立。
    expect(() => parseWorldContent(TEST_WORLD)).not.toThrow();
  });

  it("通路与布景文本同样受角色名与未打通舞台名守卫", () => {
    const leakActor = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              gates: (stage.gates ?? []).map((gate) =>
                gate.key === "latch" ? { ...gate, name: "守烬人的门闩" } : gate,
              ),
            }
          : stage,
      ),
    };
    expect(() => parseWorldContent(leakActor)).toThrow(/通路与挂载道具不能包含/);

    const leakStageInScenery = {
      ...TEST_WORLD,
      stages: [
        ...TEST_WORLD.stages.map((stage) =>
          stage.key === "gate"
            ? {
                ...stage,
                gates: (stage.gates ?? []).map((gate) =>
                  gate.key === "latch"
                    ? {
                        ...gate,
                        items: [
                          ...(gate.items ?? []),
                          {
                            key: "scenery-leak",
                            name: "封着的后室的门板",
                            look: "一块门板。",
                            kind: "scenery" as const,
                          },
                        ],
                      }
                    : gate,
                ),
              }
            : stage,
        ),
        {
          key: "vault",
          name: "封着的后室",
          profile: "还没打通的一间小屋。",
          actions: ["submit_environment" as const],
          environment: "没有光。",
        },
      ],
    };
    expect(() => parseWorldContent(leakStageInScenery)).toThrow(/通路与挂载道具不能包含/);
  });

  it("区域 key 共用小写 slug 规则", () => {
    const withZoneKey = (key: string) => ({
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "nave"
          ? {
              ...stage,
              zones: [...(stage.zones ?? []), { key, name: "读经台", situation: "一张读经台。" }],
            }
          : stage,
      ),
    });
    for (const key of ["", "Upper", "壁龛", "wall_niche", "-wall", "wall--niche"]) {
      expect(() => parseWorldContent(withZoneKey(key))).toThrow(/区域 key/);
    }
    expect(() => parseWorldContent(withZoneKey("wall-niche"))).not.toThrow();
  });

  it("所有定义 key 共用小写 slug 规则", () => {
    const bad = "Bad_Key";
    expect(() => parseWorldContent({ ...TEST_WORLD, key: bad })).toThrow(/世界 key/);
    expect(() =>
      parseWorldContent({
        ...TEST_WORLD,
        stages: TEST_WORLD.stages.map((stage, index) =>
          index === 0 ? { ...stage, key: bad } : stage,
        ),
      }),
    ).toThrow(/舞台 key/);
    expect(() =>
      parseWorldContent({
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor, index) =>
          index === 0 ? { ...actor, key: bad } : actor,
        ),
      }),
    ).toThrow(/角色 key/);
    expect(() =>
      parseWorldContent({
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                items: [
                  ...actor.items,
                  {
                    key: bad,
                    name: "坏键道具",
                    look: "用来验证 key 形状。",
                    kind: "special" as const,
                    count: 1,
                  },
                ],
                statusEffects: [{ key: bad, name: "坏键状态", content: "用来验证 key 形状。" }],
                proficiencies: [
                  {
                    key: bad,
                    name: "坏键技艺",
                    description: "用来验证 key 形状。",
                    actions: ["examine" as const],
                  },
                ],
              }
            : actor,
        ),
      }),
    ).toThrow(/状态效果 key/);
    expect(() =>
      parseWorldContent({
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                items: [
                  {
                    ...actor.items[0],
                    key: bad,
                  },
                  ...actor.items.slice(1),
                ],
              }
            : actor,
        ),
      }),
    ).toThrow(/道具 key/);
    expect(() =>
      parseWorldContent({
        ...TEST_WORLD,
        stages: TEST_WORLD.stages.map((stage, index) =>
          index === 0
            ? {
                ...stage,
                openingBriefing: [{ key: bad, label: "测试", value: "测试内容。" }],
              }
            : stage,
        ),
      }),
    ).toThrow(/舞台开场简报 key/);
    expect(() =>
      parseWorldContent({
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                proficiencies: [
                  {
                    key: bad,
                    name: "坏键技艺",
                    description: "用来验证 key 形状。",
                    actions: ["examine" as const],
                  },
                ],
                actions: actor.actions.filter((kind) => kind !== "steal"),
              }
            : actor,
        ),
      }),
    ).toThrow(/技艺 key/);
    expect(() =>
      parseWorldContent({
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                items: actor.items.map((item) =>
                  item.name === "裂齿短刃"
                    ? {
                        ...item,
                        affixes: {
                          ...item.affixes,
                          strike: item.affixes?.strike?.map((affix) => ({
                            ...affix,
                            key: bad,
                          })),
                        },
                      }
                    : item,
                ),
              }
            : actor,
        ),
      }),
    ).toThrow(/词缀 key/);
  });

  it("rejects end_game: world no longer owns game lifecycle", () => {
    expect(() =>
      parseWorldContent({
        ...TEST_WORLD,
        actions: ["notify_stage", "end_game"],
      }),
    ).toThrow(/notify_stage|invalid_value/);
  });

  it("allows actor innate block, rejects actor damage, and allows item finals", () => {
    const withActorBlock = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, stats: { ...actor.stats, block: 10 } } : actor,
      ),
    };
    const tough = parseWorldContent(withActorBlock);
    expect(tough.actors.find((actor) => actor.name === "守烬人")?.stats.block).toBe(10);

    const withActorDamage = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, stats: { ...actor.stats, damage: 3 } } : actor,
      ),
    };
    expect(() => parseWorldContent(withActorDamage)).toThrow(/角色不能自带终值 damage/);

    const withItemBlock = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: actor.items.map((item) =>
                item.name === "旧羊毛斗篷" ? { ...item, stats: { ...item.stats, block: 4 } } : item,
              ),
            }
          : actor,
      ),
    };
    const parsed = parseWorldContent(withItemBlock);
    const keeper = parsed.actors.find((actor) => actor.name === "守烬人");
    expect(keeper?.items.find((item) => item.name === "旧羊毛斗篷")?.stats?.block).toBe(4);
  });

  it("状态效果只能调整有读点的源属性，key 在全局定义空间内唯一", () => {
    const withStatusEffect = (
      stats: Record<string, number>,
      key = "hunger",
      duration?: number,
    ) => ({
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              statusEffects: [
                {
                  key,
                  name: "饥饿",
                  content: "力气被抽走。",
                  ...(duration === undefined ? {} : { duration }),
                  stats,
                },
              ],
            }
          : actor,
      ),
    });

    // 力量与敏捷都有结算读点；未写出的字段补 0。
    const parsed = parseWorldContent(withStatusEffect({ strength: -2, agility: 1 }, "hunger", 2));
    const keeper = parsed.actors.find((actor) => actor.name === "守烬人");
    expect(keeper?.statusEffects?.[0]?.stats).toMatchObject({
      strength: -2,
      agility: 1,
      wisdom: 0,
    });
    expect(keeper?.statusEffects?.[0]?.duration).toBe(2);

    // duration 省略即永久；非法负数与小数在内容边界直接拒绝。
    expect(
      parseWorldContent(withStatusEffect({ strength: -2 })).actors.find(
        (actor) => actor.name === "守烬人",
      )?.statusEffects?.[0]?.duration,
    ).toBeUndefined();
    expect(() => parseWorldContent(withStatusEffect({ strength: -2 }, "hunger", -2))).toThrow();
    expect(() => parseWorldContent(withStatusEffect({ strength: -2 }, "hunger", 1.5))).toThrow();

    // 状态效果不调终值；智慧与生命上限目前没有读点——写下去就是静默错。
    for (const [key, value] of Object.entries({ damage: 1, block: 1, wisdom: 1, maxHp: 1 })) {
      expect(() => parseWorldContent(withStatusEffect({ [key]: value }))).toThrow(
        new RegExp(`状态效果不能调整 ${key}`),
      );
    }

    const duplicated = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              statusEffects: [
                { key: "hunger", name: "饥饿", content: "力气被抽走。" },
                { key: "hunger", name: "干渴", content: "喉咙发紧。" },
              ],
            }
          : actor,
      ),
    };
    expect(() => parseWorldContent(duplicated)).toThrow(/状态效果 key 重复: hunger/);

    const sharedAcrossActors = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              statusEffects: [{ key: "hunger", name: "饥饿", content: "力气被抽走。" }],
            }
          : actor.name === "提灯修士"
            ? {
                ...actor,
                statusEffects: [{ key: "hunger", name: "干渴", content: "喉咙发紧。" }],
              }
            : actor,
      ),
    };
    expect(() => parseWorldContent(sharedAcrossActors)).toThrow(/状态效果 key 重复: hunger/);
  });

  it("状态效果的可见文本一句一行，不点名任何人", () => {
    const withAppearance = (appearance: string) => ({
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              statusEffects: [{ key: "wet", name: "淋湿", content: "雨还没干。", appearance }],
            }
          : actor,
      ),
    });

    const parsed = parseWorldContent(withAppearance("  靴口一圈深色。  "));
    expect(
      parsed.actors.find((actor) => actor.name === "守烬人")?.statusEffects?.[0],
    ).toMatchObject({
      appearance: "靴口一圈深色。",
    });

    // 外观谁都能看见：换行会把一段话塞进快照，点名等于替旁人认出人。
    expect(() => parseWorldContent(withAppearance("靴口一圈深色。\n斗篷还在滴水。"))).toThrow(
      /只能写一行/,
    );
    expect(() => parseWorldContent(withAppearance("守烬人站在门口。"))).toThrow(/不能包含角色名/);
    expect(() => parseWorldContent(withAppearance("#3 站在门口。"))).not.toThrow();
    expect(() => parseWorldContent(withAppearance("断钟中殿的门口有一摊水。"))).toThrow(/舞台名/);
    expect(() => parseWorldContent(withAppearance("湿。".repeat(40)))).toThrow();
  });

  it("keeps use and fit out of declared actions on both sides", () => {
    for (const kind of ["use", "fit"] as const) {
      // 角色侧：这两个动作由身上的道具借出，写进动作会被建局拒掉。
      const actorCarried = {
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人" ? { ...actor, actions: [...actor.actions, kind] } : actor,
        ),
      };
      expect(() => parseWorldContent(actorCarried)).toThrow(/Invalid option/);

      // 道具侧：能不能用由对应词缀决定，写进 actions 就是第二个出处。
      const itemCarried = {
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                items: actor.items.map((item) =>
                  item.name === "裂齿短刃"
                    ? { ...item, actions: [...(item.actions ?? []), kind] }
                    : item,
                ),
              }
            : actor,
        ),
      };
      expect(() => parseWorldContent(itemCarried)).toThrow(
        new RegExp(`由 affixes\\.${kind} 派生，不要写进 actions`),
      );
    }
  });

  it("requires each world function prompt to carry the world constitution", () => {
    const broken = {
      ...TEST_WORLD,
      functionPrompts: { ...TEST_WORLD.functionPrompts, recap: "## 职责\n\n写一段回顾。\n" },
    };
    expect(() => parseWorldContent(broken)).toThrow(/世界职能宪法缺少/);
  });

  it("requires every world function to have a prompt", () => {
    const { recap: _omitted, ...partial } = TEST_WORLD.functionPrompts;
    expect(() => parseWorldContent({ ...TEST_WORLD, functionPrompts: partial })).toThrow();
  });

  it("requires every compact owner to have its own prompt", () => {
    const { "compact.stage": _omitted, ...partial } = TEST_WORLD.functionPrompts;
    expect(() => parseWorldContent({ ...TEST_WORLD, functionPrompts: partial })).toThrow();
  });

  it("accepts an optional opening briefing without changing the actor profile", () => {
    const world = parseWorldContent({
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? { ...actor, openingBriefing: "先守住门廊，再看清来人的手。" }
          : actor,
      ),
    });
    const keeper = world.actors.find((actor) => actor.name === "守烬人");
    expect(keeper?.openingBriefing).toBe("先守住门廊，再看清来人的手。");
    expect(keeper?.profile).toBe(TEST_WORLD.actors[0]?.profile);
  });

  it("accepts an explicit starting signature name", () => {
    const world = {
      ...TEST_WORLD,
      signatureNames: [{ observer: "ember-keeper", subject: "lantern-monk", name: "提灯人" }],
    };
    const parsed = parseWorldContent(world);
    expect(parsed.signatureNames?.[0]).toEqual({
      observer: "ember-keeper",
      subject: "lantern-monk",
      name: "提灯人",
    });
  });

  it("requires an explicit starting signature name", () => {
    const world = {
      ...TEST_WORLD,
      signatureNames: [{ observer: "ember-keeper", subject: "lantern-monk" }],
    };
    expect(() => parseWorldContent(world)).toThrow();
  });

  it("rejects a profile that names another actor without a starting name", () => {
    const world = {
      ...TEST_WORLD,
      signatureNames: [],
      actors: TEST_WORLD.actors.map((actor) =>
        actor.key === "ember-keeper"
          ? { ...actor, profile: "你守着断钟，提灯修士偶尔来换灯油。" }
          : actor,
      ),
    };
    expect(() => parseWorldContent(world)).toThrow(/没有对应的开局称呼/);
  });

  it("rejects a briefing that calls another actor by a different name", () => {
    const world = {
      ...TEST_WORLD,
      // 称呼存在，但不是真名：设定里照样不能直呼真名。
      signatureNames: [{ observer: "ember-keeper", subject: "lantern-monk", name: "提灯人" }],
      actors: TEST_WORLD.actors.map((actor) =>
        actor.key === "ember-keeper"
          ? { ...actor, openingBriefing: "提灯修士来过门廊，又走了。" }
          : actor,
      ),
    };
    expect(() => parseWorldContent(world)).toThrow(/没有对应的开局称呼/);
  });

  it("accepts naming another actor when the starting name matches the true name", () => {
    const world = {
      ...TEST_WORLD,
      signatureNames: [{ observer: "ember-keeper", subject: "lantern-monk", name: "提灯修士" }],
      actors: TEST_WORLD.actors.map((actor) =>
        actor.key === "ember-keeper"
          ? { ...actor, profile: "你守着断钟，提灯修士偶尔来换灯油。" }
          : actor,
      ),
    };
    expect(() => parseWorldContent(world)).not.toThrow();
  });

  it("matches Latin true names by word boundary in actor settings", () => {
    const englishWorld = (profile: string) => ({
      ...TEST_WORLD,
      signatureNames: [],
      actors: TEST_WORLD.actors.map((actor) => {
        if (actor.key === "ember-keeper") {
          return { ...actor, name: "Keeper", profile };
        }
        if (actor.key === "lantern-monk") {
          return { ...actor, name: "Art" };
        }
        if (actor.key === "silent-scribe") {
          return { ...actor, name: "Scribe" };
        }
        return actor;
      }),
    });
    expect(() => parseWorldContent(englishWorld("The party starts at the gate."))).not.toThrow();
    expect(() => parseWorldContent(englishWorld("You called ＡＲＴ by name."))).toThrow(
      /没有对应的开局称呼/,
    );
  });

  it("rejects a profile that names a stage the actor cannot see", () => {
    const world = {
      ...TEST_WORLD,
      // 没有通道时，另一个舞台就是它不知道的地名。
      passages: [],
      stages: TEST_WORLD.stages.map((stage) => ({ ...stage, gates: [] })),
      actors: TEST_WORLD.actors.map((actor) =>
        actor.key === "ember-keeper" ? { ...actor, profile: "你在断钟中殿里守过灯。" } : actor,
      ),
    };
    expect(() => parseWorldContent(world)).toThrow(/没去过、也看不见的舞台/);
  });

  it("rejects a stage name behind a sealed passage", () => {
    const world = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? { ...stage, actions: [...stage.actions, "open_passage" as const] }
          : stage,
      ),
      passages: [
        {
          from: "gate",
          to: "nave",
          fromGate: "latch",
          toGate: "arch",
          forward: "sealed" as const,
          backward: "none" as const,
        },
      ],
      actors: TEST_WORLD.actors.map((actor) =>
        actor.key === "ember-keeper" ? { ...actor, profile: "你在断钟中殿里守过灯。" } : actor,
      ),
    };
    expect(() => parseWorldContent(world)).toThrow(/没去过、也看不见的舞台/);
  });

  it("accepts a stage name that is an open neighbour or already visited", () => {
    const visible = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.key === "ember-keeper" ? { ...actor, profile: "你在断钟中殿里守过灯。" } : actor,
      ),
    };
    expect(() => parseWorldContent(visible)).not.toThrow();

    const visited = {
      ...visible,
      passages: [],
      stages: TEST_WORLD.stages.map((stage) => ({ ...stage, gates: [] })),
      visitedStages: [{ actor: "ember-keeper", stage: "nave" }],
    };
    expect(() => parseWorldContent(visited)).not.toThrow();
  });

  it("accepts a two-way passage with a face on both stages", () => {
    expect(() => parseWorldContent(TEST_WORLD)).not.toThrow();
  });

  it("accepts a one-way passage whose reverse direction is none", () => {
    const world = {
      ...TEST_WORLD,
      passages: [
        {
          from: "gate",
          to: "nave",
          fromGate: "latch",
          toGate: "arch",
          forward: "open" as const,
          backward: "none" as const,
        },
      ],
    };
    expect(() => parseWorldContent(world)).not.toThrow();
  });

  it("rejects a passage face the endpoint stage does not have", () => {
    const missingFrom = {
      ...TEST_WORLD,
      passages: [
        {
          from: "gate",
          to: "nave",
          fromGate: "missing",
          toGate: "arch",
          forward: "open" as const,
          backward: "none" as const,
        },
      ],
    };
    expect(() => parseWorldContent(missingFrom)).toThrow(/通路不在起点舞台/);

    const missingTo = {
      ...TEST_WORLD,
      passages: [
        {
          from: "gate",
          to: "nave",
          fromGate: "latch",
          toGate: "missing",
          forward: "open" as const,
          backward: "none" as const,
        },
      ],
    };
    expect(() => parseWorldContent(missingTo)).toThrow(/通路不在终点舞台/);
  });

  it("rejects two passage rows for the same stage pair", () => {
    const world = {
      ...TEST_WORLD,
      passages: [
        {
          from: "gate",
          to: "nave",
          fromGate: "latch",
          toGate: "arch",
          forward: "open" as const,
          backward: "none" as const,
        },
        {
          from: "nave",
          to: "gate",
          fromGate: "arch",
          toGate: "latch",
          forward: "open" as const,
          backward: "none" as const,
        },
      ],
    };
    expect(() => parseWorldContent(world)).toThrow(/同一对舞台只能有一条通道/);
  });

  it("rejects a passage with no direction", () => {
    const world = {
      ...TEST_WORLD,
      passages: [
        {
          from: "gate",
          to: "nave",
          fromGate: "latch",
          toGate: "arch",
          forward: "none" as const,
          backward: "none" as const,
        },
      ],
    };
    expect(() => parseWorldContent(world)).toThrow(/通道至少需要一个方向/);
  });

  it("rejects a sealed direction whose stage cannot open it", () => {
    const world = {
      ...TEST_WORLD,
      passages: [
        {
          from: "gate",
          to: "nave",
          fromGate: "latch",
          toGate: "arch",
          forward: "sealed" as const,
          backward: "none" as const,
        },
      ],
    };
    expect(() => parseWorldContent(world)).toThrow(/需要起点舞台声明 open_passage/);
  });

  it("allows one gate to face more than one passage", () => {
    const world = {
      ...TEST_WORLD,
      stages: [
        ...TEST_WORLD.stages.map((stage) =>
          stage.key === "gate"
            ? { ...stage, actions: [...stage.actions, "open_passage" as const] }
            : stage,
        ),
        {
          key: "vault",
          name: "封着的后室",
          profile: "门廊后面还没打通的一间小屋。",
          actions: ["submit_environment" as const],
          environment: "没有光。",
          gates: [{ key: "vault-door", name: "后室门" }],
          zones: [
            {
              key: "vault-door",
              name: "后室门",
              situation: "墙后那扇没有缝的门。",
            },
          ],
        },
      ],
      passages: [
        ...TEST_WORLD.passages,
        {
          from: "gate",
          to: "vault",
          fromGate: "latch",
          toGate: "vault-door",
          forward: "sealed" as const,
          backward: "none" as const,
        },
      ],
    };
    expect(() => parseWorldContent(world)).not.toThrow();
  });

  it("rejects a stage name the actor cannot see in a zone situation", () => {
    const world = {
      ...TEST_WORLD,
      passages: [],
      stages: TEST_WORLD.stages.map((stage) => ({
        ...stage,
        gates: [],
        ...(stage.key === "gate"
          ? {
              zones: [
                {
                  key: "latch",
                  name: "门闩",
                  situation: "门闩后面就是断钟中殿。",
                },
              ],
            }
          : {}),
      })),
    };
    expect(() => parseWorldContent(world)).toThrow(/尚未打通的舞台名/);
  });

  it("rejects zone look and description", () => {
    for (const extra of [
      { look: "一扇旧门上的门闩。" },
      { description: "区域不再接受这个字段。" },
    ]) {
      const world = {
        ...TEST_WORLD,
        stages: TEST_WORLD.stages.map((stage, index) =>
          index === 0
            ? {
                ...stage,
                zones: [{ key: "latch", name: "门闩", ...extra }],
              }
            : stage,
        ),
      };
      expect(() => parseWorldContent(world)).toThrow();
    }
  });

  it("rejects a stage name in an appearance, which everyone can see", () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.key === "ember-keeper"
          ? {
              ...actor,
              signature: { ...actor.signature, appearance: "斗篷上沾着断钟中殿的灰。" },
            }
          : actor,
      ),
    };
    expect(() => parseWorldContent(world)).toThrow(/形态与外观不能包含舞台名/);
  });

  it("accepts starting signature names with # and rejects control characters", () => {
    const world = {
      ...TEST_WORLD,
      signatureNames: [{ observer: "ember-keeper", subject: "lantern-monk", name: "#提灯人" }],
    };
    expect(() => parseWorldContent(world)).not.toThrow();
  });

  it("rejects names with whitespace or dots", () => {
    for (const name of ["守烬 人", "角色.守烬人"]) {
      const world = {
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor, index) => (index === 0 ? { ...actor, name } : actor)),
      };
      expect(() => parseWorldContent(world)).toThrow(/名称不能包含/);
    }
    const withHash = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor, index) =>
        index === 0 ? { ...actor, name: "C#守烬人" } : actor,
      ),
    };
    expect(() => parseWorldContent(withHash)).not.toThrow();
  });

  it("allows a stage and an actor to share a name", () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "提灯修士" ? { ...actor, name: "灰烬门廊" } : actor,
      ),
    };
    expect(() => parseWorldContent(world)).not.toThrow();
  });

  it("rejects two same-kind definitions with the same name", () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor, index) =>
        index === 1 ? { ...actor, name: "守烬人" } : actor,
      ),
    };
    expect(() => parseWorldContent(world)).toThrow(/名字重复: 守烬人（角色）/);
  });

  it("rejects duplicate affix names across items", () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.key === "lantern-monk"
          ? {
              ...actor,
              items: [
                ...actor.items,
                {
                  key: "second-blade",
                  name: "另一把短刃",
                  look: "另一把测试短刃。",
                  kind: "weapon" as const,
                  count: 1,
                  actions: ["strike" as const],
                  affixes: {
                    strike: [
                      {
                        key: "sawtooth-copy",
                        name: "裂齿",
                        content: "同名词缀，造成 {{actor.damage}} 点伤害",
                        ops: [
                          {
                            kind: "damage" as const,
                            plugin: "affix-actor-damage",
                            version: 1,
                            params: {},
                          },
                        ],
                      },
                    ],
                  },
                },
              ],
            }
          : actor,
      ),
    };
    expect(() => parseWorldContent(world)).toThrow(/名字重复: 裂齿/);
  });

  it("requires an explicit affix key and rejects duplicate affix keys", () => {
    const withSecondAffix = (affix: Record<string, unknown>) => ({
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.key === "lantern-monk"
          ? {
              ...actor,
              items: [
                ...actor.items,
                {
                  key: "second-key-blade",
                  name: "第二把钥匙刃",
                  look: "另一把测试短刃。",
                  kind: "weapon" as const,
                  count: 1,
                  actions: ["strike" as const],
                  affixes: { strike: [affix] },
                },
              ],
            }
          : actor,
      ),
    });
    const affix = {
      name: "无键词缀",
      content: "造成 {{actor.damage}} 点伤害",
      ops: [{ kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} }],
    };
    expect(() => parseWorldContent(withSecondAffix(affix))).toThrow();
    expect(() =>
      parseWorldContent(
        withSecondAffix({
          ...affix,
          key: "sawtooth",
          name: "异名词缀",
        }),
      ),
    ).toThrow(/词缀 key 重复: sawtooth/);
  });

  it("does not block an item name that matches a global name", () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.key === "lantern-monk"
          ? {
              ...actor,
              items: [
                ...actor.items,
                {
                  key: "shadow-name",
                  name: "守烬人",
                  look: "用角色名命名的道具。",
                  kind: "special" as const,
                  count: 1,
                },
              ],
            }
          : actor,
      ),
    };
    expect(() => parseWorldContent(world)).not.toThrow();
  });

  it("rejects duplicate actor keys", () => {
    const [first, second, ...rest] = TEST_WORLD.actors;
    if (!first || !second) {
      throw new Error("测试世界缺少 actor");
    }
    const world = {
      ...TEST_WORLD,
      actors: [first, { ...second, key: first.key }, ...rest],
    };
    expect(() => parseWorldContent(world)).toThrow(/重复的 actor key/);
  });

  it("rejects duplicate stage keys", () => {
    const [first, second, ...rest] = TEST_WORLD.stages;
    if (!first || !second) {
      throw new Error("测试世界缺少 stage");
    }
    const world = {
      ...TEST_WORLD,
      stages: [first, { ...second, key: first.key }, ...rest],
    };
    expect(() => parseWorldContent(world)).toThrow(/重复的 stage key/);
  });

  it("does not dedup item keys across scopes", () => {
    const [first, second, ...rest] = TEST_WORLD.actors;
    if (!first || !second) {
      throw new Error("测试世界缺少 actor");
    }
    const world = {
      ...TEST_WORLD,
      actors: [first, { ...second, items: [...second.items, ...first.items] }, ...rest],
    };
    expect(() => parseWorldContent(world)).not.toThrow();
  });

  it("allows the same key across definition kinds", () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor, index) =>
        index === 0
          ? {
              ...actor,
              items: [
                ...actor.items,
                {
                  key: "ember-keeper",
                  name: "撞键道具",
                  look: "与角色共用 key。",
                  kind: "special" as const,
                  count: 1,
                },
              ],
            }
          : actor,
      ),
    };
    expect(() => parseWorldContent(world)).not.toThrow();
  });

  it("rejects an environment that names an actor", () => {
    const world = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage, index) =>
        index === 0 ? { ...stage, environment: "守烬人站在灰烬里。" } : stage,
      ),
    };
    expect(() => parseWorldContent(world)).toThrow(/environment 不能包含/);
  });

  it("rejects equipment that references an item not in the actor's items", () => {
    const [first, ...rest] = TEST_WORLD.actors;
    if (!first) {
      throw new Error("测试世界缺少角色");
    }
    const world = {
      ...TEST_WORLD,
      actors: [{ ...first, equipment: { weapon: "missing-item" } }, ...rest],
    };
    expect(() => parseWorldContent(world)).toThrow(/穿戴引用的道具不在随身道具里/);
  });

  it("does not dedup item names even when keys differ", () => {
    const [first, ...rest] = TEST_WORLD.actors;
    const item = first?.items[0];
    if (!first || !item) {
      throw new Error("测试世界缺少角色或道具");
    }
    const world = {
      ...TEST_WORLD,
      actors: [{ ...first, items: [...first.items, { ...item, key: "same-name-copy" }] }, ...rest],
    };
    expect(() => parseWorldContent(world)).not.toThrow();
  });

  it("limits count to stackable item kinds", () => {
    const [first, ...rest] = TEST_WORLD.actors;
    if (!first) {
      throw new Error("测试世界缺少角色");
    }
    const withItem = (
      kind: "weapon" | "special" | "consumable" | "material" | "currency",
      count: number,
    ) => ({
      ...TEST_WORLD,
      actors: [
        {
          ...first,
          items: [
            ...first.items,
            {
              key: `count-test-${kind}`,
              name: `计数测试${kind}`,
              look: "测试用道具。",
              kind,
              count,
            },
          ],
        },
        ...rest,
      ],
    });

    expect(() => parseWorldContent(withItem("weapon", 2))).toThrow(/不可堆叠/);
    expect(() => parseWorldContent(withItem("special", 2))).toThrow(/不可堆叠/);
    expect(() => parseWorldContent(withItem("weapon", 1))).not.toThrow();
    expect(() => parseWorldContent(withItem("special", 1))).not.toThrow();
    expect(() => parseWorldContent(withItem("consumable", 2))).not.toThrow();
    expect(() => parseWorldContent(withItem("material", 2))).not.toThrow();
    expect(() => parseWorldContent(withItem("currency", 2))).not.toThrow();
  });

  it("accepts currency as a stackable non-equipment placeholder", () => {
    const [first, ...rest] = TEST_WORLD.actors;
    if (!first) {
      throw new Error("测试世界缺少角色");
    }
    const withCurrency = (item: Record<string, unknown>) => ({
      ...TEST_WORLD,
      actors: [{ ...first, items: [...first.items, item] }, ...rest],
    });
    const coin = {
      key: "test-coin",
      name: "铜币",
      look: "一枚磨得发亮的铜币。",
      kind: "currency",
      count: 12,
    };

    expect(() => parseWorldContent(withCurrency(coin))).not.toThrow();
    // 槽位动作仍只授予武器；participatesInAppearance 仍只属于原大类。
    expect(() => parseWorldContent(withCurrency({ ...coin, actions: ["strike"] }))).toThrow(
      /currency 不能声明动作/,
    );
    expect(() =>
      parseWorldContent(withCurrency({ ...coin, participatesInAppearance: true })),
    ).toThrow(/只有 accessory 可以声明 participatesInAppearance/);
  });

  it("allows # text in an environment", () => {
    const world = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage, index) =>
        index === 0 ? { ...stage, environment: "#12 站在灰烬里。" } : stage,
      ),
    };
    expect(() => parseWorldContent(world)).not.toThrow();
  });

  it("accepts stage zones and trims their names and situations", () => {
    const world = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage, index) =>
        index === 0
          ? {
              ...stage,
              zones: [
                {
                  key: "latch",
                  name: "  锁舌  ",
                  situation: "  锁舌上缠着一截断绳。  ",
                },
              ],
            }
          : stage,
      ),
    };
    const parsed = parseWorldContent(world);
    expect(parsed.stages[0]?.zones).toEqual([
      {
        key: "latch",
        name: "锁舌",
        situation: "锁舌上缠着一截断绳。",
      },
    ]);
  });

  it("does not cap the number of zones", () => {
    const zones = Array.from({ length: 9 }, (_, index) => ({
      key: `zone-${index}`,
      name: `区域${index}`,
      situation: `第 ${index} 处。`,
    }));
    const world = {
      ...TEST_WORLD,
      passages: [],
      stages: TEST_WORLD.stages.map((stage, index) => ({
        ...stage,
        gates: [],
        ...(index === 0 ? { zones } : {}),
      })),
    };
    expect(() => parseWorldContent(world)).not.toThrow();
  });

  it("rejects zone text the runtime could not write", () => {
    const cases = [
      {
        zone: { key: "latch", name: "门\n闩" },
        error: /区域 name 不能换行/,
      },
      {
        zone: { key: "latch", name: "门闩", situation: "门板内侧。\n还有灰。" },
        error: /区域 situation 不能换行/,
      },
      {
        zone: { key: "latch", name: "门闩", situation: "   " },
        error: /区域 situation 不能为空/,
      },
    ];
    for (const { zone, error } of cases) {
      const world = {
        ...TEST_WORLD,
        stages: TEST_WORLD.stages.map((stage, index) =>
          index === 0 ? { ...stage, zones: [zone] } : stage,
        ),
      };
      expect(() => parseWorldContent(world)).toThrow(error);
    }
  });

  it("accepts item look and optional description", () => {
    const item = TEST_WORLD.actors[0]?.items[0];
    if (!item) {
      throw new Error("测试世界缺少道具");
    }
    const withItem = (candidate: Record<string, unknown>) => ({
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor, index) =>
        index === 0 ? { ...actor, items: [candidate, ...actor.items.slice(1)] } : actor,
      ),
    });
    const parsed = parseWorldContent(
      withItem({ ...item, look: "  刃口崩了三处。  ", description: "  握柄缠着发黑的布条。  " }),
    );
    expect(parsed.actors[0]?.items[0]).toMatchObject({
      look: "刃口崩了三处。",
      description: "握柄缠着发黑的布条。",
    });
    const withoutDescription = parseWorldContent(withItem({ ...item, look: "刃口崩了三处。" }));
    expect(withoutDescription.actors[0]?.items[0]?.description).toBeUndefined();
    const { look: _look, ...withoutLook } = item;
    const cases = [
      { item: withoutLook, error: /look/ },
      { item: { ...item, look: "   " }, error: /道具 look 不能为空/ },
      { item: { ...item, look: "刃口崩了三处。\n还有锈。" }, error: /道具 look 不能换行/ },
      { item: { ...item, description: "  " }, error: /道具 description 不能为空/ },
      {
        item: { ...item, description: "握柄缠着布条。\n布条发黑。" },
        error: /道具 description 不能换行/,
      },
    ];
    for (const { item: candidate, error } of cases) {
      expect(() => parseWorldContent(withItem(candidate))).toThrow(error);
    }
  });

  it("rejects zones that leak actor names and allows # text", () => {
    const leak = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage, index) =>
        index === 0
          ? {
              ...stage,
              zones: [{ key: "latch", name: "守烬人的门闩", situation: "一扇旧门上的门闩。" }],
            }
          : stage,
      ),
    };
    expect(() => parseWorldContent(leak)).toThrow(/区域与挂载道具不能包含/);
    const hash = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage, index) =>
        index === 0
          ? {
              ...stage,
              zones: [{ key: "latch", name: "#12 门闩", situation: "一扇旧门上的门闩。" }],
            }
          : stage,
      ),
    };
    expect(() => parseWorldContent(hash)).not.toThrow();
  });

  it("rejects duplicate zone names and unknown zone payload fields", () => {
    const duplicate = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage, index) =>
        index === 0
          ? {
              ...stage,
              zones: [
                { key: "latch", name: "门闩", situation: "一扇旧门上的门闩。" },
                { key: "other", name: "门闩", situation: "另一扇旧门上的门闩。" },
              ],
            }
          : stage,
      ),
    };
    expect(() => parseWorldContent(duplicate)).toThrow(/区域名字重复/);

    const withUnknownZoneField = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage, index) =>
        index === 0
          ? {
              ...stage,
              zones: [
                {
                  key: "latch",
                  name: "门闩",
                  situation: "一扇旧门上的门闩。",
                  unknownField: { type: "damage" },
                },
              ],
            }
          : stage,
      ),
    };
    expect(() => parseWorldContent(withUnknownZoneField)).toThrow();
  });

  it("requires every stage to expose environment updates", () => {
    const world = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage, index) =>
        index === 0 ? { ...stage, actions: ["notify_world"] } : stage,
      ),
    };
    expect(() => parseWorldContent(world)).toThrow(/submit_environment/);
  });

  it("rejects a world without explicit capabilities", () => {
    const { actions: _actions, ...withoutActions } = TEST_WORLD;
    expect(() => parseWorldContent(withoutActions)).toThrow();
  });

  it("keeps declarative item affixes and rejects invalid static ops", () => {
    const strikeAffix = {
      key: "sawtooth",
      name: "裂齿",
      content: "造成 {{actor.damage}} 点伤害",
      ops: [{ kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} }],
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: [
                { ...actor.items[0], affixes: { strike: [strikeAffix] } },
                ...actor.items.slice(1),
              ],
            }
          : actor,
      ),
    };
    const parsedKeeper = parseWorldContent(world).actors.find((actor) => actor.name === "守烬人");
    expect(parsedKeeper?.items[0]?.affixes?.strike?.[0]?.ops).toEqual(strikeAffix.ops);

    expect(() =>
      parseWorldContent({
        ...world,
        actors: world.actors.map((actor) => ({
          ...actor,
          items: [
            {
              ...actor.items[0],
              affixes: { strike: [{ ...strikeAffix, ops: [] }] },
            },
            ...actor.items.slice(1),
          ],
        })),
      }),
    ).toThrow();
  });

  it("accepts material items alongside the other kinds", () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: [
                ...actor.items,
                {
                  key: "ash-scrap",
                  name: "灰烬碎片",
                  look: "一撮混着石粉的冷灰。",
                  kind: "material" as const,
                },
              ],
            }
          : actor,
      ),
    };
    const parsed = parseWorldContent(world);
    expect(
      parsed.actors
        .flatMap((actor) => actor.items)
        .some((item) => item.kind === "material" && item.name === "灰烬碎片"),
    ).toBe(true);
    expect(
      parsed.actors.flatMap((actor) => actor.items).find((item) => item.name === "灰烬碎片")
        ?.components,
    ).toEqual([]);
    expect(() =>
      parseWorldContent({
        ...world,
        actors: world.actors.map((actor) => ({
          ...actor,
          items: actor.items.map((item) => ({ ...item, kind: "relic" })),
        })),
      }),
    ).toThrow();
  });

  it("parses recursive components on any item and defaults missing components to []", () => {
    const components = [
      {
        key: "bone-core",
        name: "骨芯",
        look: "一截发黑的指骨。",
        kind: "material" as const,
        count: 2,
        components: [
          {
            key: "bone-dust",
            name: "骨粉",
            look: "从骨芯上刮下的细粉。",
            kind: "material" as const,
            components: [],
          },
        ],
      },
    ];
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: [
                ...actor.items,
                {
                  key: "bone-relic",
                  name: "骨制遗物",
                  look: "几截骨头用旧线缠在一起。",
                  kind: "special" as const,
                  components,
                },
              ],
            }
          : actor,
      ),
    };
    const parsed = parseWorldContent(world);
    const item = parsed.actors
      .flatMap((actor) => actor.items)
      .find((candidate) => candidate.key === "bone-relic");
    expect(item?.components).toEqual(components);
    expect(parsed.actors.flatMap((actor) => actor.items)[0]?.components).toEqual([]);
  });

  it("rejects invalid nested components and checks component name syntax", () => {
    const withComponent = (component: Record<string, unknown>) => ({
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: [
                ...actor.items,
                {
                  key: "bone-relic",
                  name: "骨制遗物",
                  look: "几截骨头用旧线缠在一起。",
                  kind: "special" as const,
                  components: [component],
                },
              ],
            }
          : actor,
      ),
    });
    expect(() =>
      parseWorldContent(withComponent({ key: "bone-core", name: "缺类骨芯", look: "一截指骨。" })),
    ).toThrow();
    expect(() =>
      parseWorldContent(
        withComponent({
          key: "bone-core",
          name: "骨 芯",
          look: "一截指骨。",
          kind: "material",
        }),
      ),
    ).toThrow(/名称不能包含/);
  });

  it("checks nested component text for actor and stage name leaks", () => {
    const withZoneComponent = (look: string) => ({
      ...TEST_WORLD,
      stages: [
        ...TEST_WORLD.stages.map((stage, index) =>
          index === 0
            ? {
                ...stage,
                zones: [
                  {
                    key: "latch",
                    name: "门闩",
                    situation: "门板上被灰烬塞住的门闩。",
                    items: [
                      {
                        key: "bone-relic",
                        name: "骨制遗物",
                        look,
                        kind: "special" as const,
                        components: [
                          {
                            key: "bone-core",
                            name: "骨芯",
                            look: "一截指骨。",
                            kind: "material" as const,
                          },
                        ],
                      },
                    ],
                  },
                ],
              }
            : stage,
        ),
        {
          key: "vault",
          name: "封着的后室",
          profile: "还没打通的一间小屋。",
          actions: ["submit_environment" as const],
          environment: "没有光。",
        },
      ],
    });
    expect(() => parseWorldContent(withZoneComponent("守烬人留下的骨头。"))).toThrow(
      /区域与挂载道具不能包含角色名/,
    );
    expect(() => parseWorldContent(withZoneComponent("骨头上刻着封着的后室。"))).toThrow(
      /区域与挂载道具不能包含.*舞台名/,
    );
  });

  it("counts affixes inside components toward identity uniqueness", () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: [
                ...actor.items,
                {
                  key: "bone-relic",
                  name: "骨制遗物",
                  look: "几截骨头用旧线缠在一起。",
                  kind: "special" as const,
                  components: [
                    {
                      key: "bone-core",
                      name: "骨芯",
                      look: "一截指骨。",
                      kind: "weapon" as const,
                      actions: ["strike" as const],
                      affixes: {
                        strike: [
                          {
                            key: "sawtooth",
                            name: "异名裂齿",
                            content: "造成 {{actor.damage}} 点伤害",
                            ops: [
                              {
                                kind: "damage" as const,
                                plugin: "affix-actor-damage",
                                version: 1,
                                params: {},
                              },
                            ],
                          },
                        ],
                      },
                    },
                  ],
                },
              ],
            }
          : actor,
      ),
    };
    expect(() => parseWorldContent(world)).toThrow(/词缀/);
  });

  it("requires accessories to declare whether they appear in appearance", () => {
    // 饰品在题材之间的语义不固定：要不要进外观是内容要回答的问题，没有默认值。
    const charm = {
      key: "test-charm",
      name: "测试护符",
      look: "一枚测试用的护符。",
      kind: "accessory" as const,
    };
    const withCharm = (item: Record<string, unknown>) => ({
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, items: [...actor.items, item] } : actor,
      ),
    });

    expect(() => parseWorldContent(withCharm(charm))).toThrow(
      /accessory 必须声明 participatesInAppearance/,
    );
    const parsed = parseWorldContent(withCharm({ ...charm, participatesInAppearance: false }));
    expect(
      parsed.actors.flatMap((actor) => actor.items).find((item) => item.key === "test-charm")
        ?.participatesInAppearance,
    ).toBe(false);

    // 其它大类不得声明：这个字段只回答饰品的问题。
    expect(() =>
      parseWorldContent({
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                items: actor.items.map((item) =>
                  item.kind === "weapon" ? { ...item, participatesInAppearance: true } : item,
                ),
              }
            : actor,
        ),
      }),
    ).toThrow(/只有 accessory 可以声明 participatesInAppearance/);
  });

  it("requires the world to describe itself", () => {
    const { profile: _profile, ...withoutProfile } = TEST_WORLD;
    expect(() => parseWorldContent(withoutProfile)).toThrow(/profile/);
    expect(() => parseWorldContent({ ...TEST_WORLD, profile: "" })).toThrow(/profile/);
  });

  it("rejects an item without a stable key", () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, items: [{ ...actor.items[0], key: "" }] } : actor,
      ),
    };
    expect(() => parseWorldContent(world)).toThrow();
  });

  describe("action sources", () => {
    it("rejects carried actions declared as innate", () => {
      // 武器授予的动作不能写进角色：内容层就该拒绝，而不是等回合里发现没有武器。
      for (const kind of ["strike", "cleave"]) {
        const broken = {
          ...TEST_WORLD,
          actors: TEST_WORLD.actors.map((actor) =>
            actor.name === "守烬人" ? { ...actor, actions: [...actor.actions, kind] } : actor,
          ),
        };
        expect(() => parseWorldContent(broken)).toThrow(/actions/);
      }
    });

    it("turns skills into actor actions and keeps one owner per action", () => {
      const withSkill = (skills: unknown[] | undefined) => ({
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                actions: actor.actions.filter((kind) => kind !== "steal"),
                proficiencies: skills,
              }
            : actor,
        ),
      });
      const skill = {
        key: "pickpocket",
        name: "探囊",
        description: "先看清，再取走。",
        actions: ["examine", "steal"],
      };
      const parsed = parseWorldContent(withSkill([skill]));
      const keeper = parsed.actors.find((actor) => actor.name === "守烬人");
      expect(keeper?.proficiencies?.[0]?.name).toBe("探囊");
      // 物化由 `actorInnateActions` 负责：定义侧的动作列表不重复写技艺给的动作。
      if (!keeper) {
        throw new Error("解析结果缺少守烬人");
      }
      expect(actorInnateActions(keeper)).toEqual(expect.arrayContaining(["examine", "steal"]));

      // 同一角色的 actions 自己也不能重复。
      expect(() =>
        parseWorldContent({
          ...TEST_WORLD,
          actors: TEST_WORLD.actors.map((actor) =>
            actor.name === "守烬人"
              ? { ...actor, actions: [...actor.actions, ...actor.actions.slice(0, 1)] }
              : actor,
          ),
        }),
      ).toThrow(/在 actions 里重复声明/);

      // 一个动作只能有一个出处：既在 actions 里又被技艺带一遍，是重复声明。
      const duplicated = {
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人"
            ? { ...actor, actions: [...actor.actions, "steal" as const] }
            : actor,
        ),
      };
      expect(() => parseWorldContent(duplicated)).toThrow(/已经有来源/);

      // 两项技艺不能带同一个动作，key 也不能在同一角色下重复。
      expect(() =>
        parseWorldContent(
          withSkill([
            { key: "a", name: "甲", description: "一。", actions: ["examine"] },
            { key: "b", name: "乙", description: "二。", actions: ["examine"] },
          ]),
        ),
      ).toThrow(/已经有来源/);
      expect(() =>
        parseWorldContent(
          withSkill([
            skill,
            { key: "pickpocket", name: "另一手", description: "重名。", actions: ["give"] },
          ]),
        ),
      ).toThrow(/技艺 key 重复/);
      expect(() =>
        parseWorldContent(
          withSkill([
            skill,
            { key: "other-hand", name: "探囊", description: "重名。", actions: ["give"] },
          ]),
        ),
      ).toThrow(/技艺名字重复/);
      expect(() =>
        parseWorldContent(
          withSkill([
            { ...skill, key: "first-hand", name: "Ａ" },
            { ...skill, key: "second-hand", name: "A", actions: ["give"] },
          ]),
        ),
      ).toThrow(/技艺名字重复/);

      // 技艺只能带固有动作；武器授予的 strike 由道具借出，不能写进技艺。
      expect(() => parseWorldContent(withSkill([{ ...skill, actions: ["strike"] }]))).toThrow(
        /actions/,
      );
      // 空技艺没有意义。
      expect(() => parseWorldContent(withSkill([{ ...skill, actions: [] }]))).toThrow(/actions/);
    });

    it("lets hide come from a skill or the actor", () => {
      const base = {
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                actions: [
                  ...actor.actions.filter((kind) => kind !== "hide" && kind !== "reveal"),
                  "reveal" as const,
                ],
              }
            : actor,
        ),
      };
      const withHideSkill = {
        ...base,
        actors: base.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                proficiencies: [
                  {
                    key: "ambush",
                    name: "暗伏",
                    description: "从暗处看清，再从盲侧出手。",
                    actions: ["hide"],
                  },
                ],
              }
            : actor,
        ),
      };
      const parsed = parseWorldContent(withHideSkill);
      const keeper = parsed.actors.find((actor) => actor.name === "守烬人");
      if (keeper === undefined) {
        throw new Error("守烬人 应当被解析出来");
      }
      expect(keeper.actions).not.toContain("hide");
      expect(actorInnateActions(keeper)).toContain("hide");

      // hide 也可以直接写进 actions：天生藏身的怪物不必有技艺。
      const direct = parseWorldContent({
        ...base,
        actors: base.actors.map((actor) =>
          actor.name === "守烬人"
            ? { ...actor, actions: [...actor.actions, "hide" as const] }
            : actor,
        ),
      });
      const directKeeper = direct.actors.find((actor) => actor.name === "守烬人");
      expect(directKeeper?.actions).toContain("hide");

      // 藏身/隐匿必须同时有主动现身；运行时不再补 reveal。
      expect(() =>
        parseWorldContent({
          ...base,
          actors: base.actors.map((actor) =>
            actor.name === "守烬人"
              ? {
                  ...actor,
                  actions: actor.actions.filter((kind) => kind !== "reveal"),
                  proficiencies: [
                    {
                      key: "ambush",
                      name: "暗伏",
                      description: "从暗处看清，再从盲侧出手。",
                      actions: ["hide"],
                    },
                  ],
                }
              : actor,
          ),
        }),
      ).toThrow(/必须同时声明 reveal/);
    });

    it("rejects duplicate actions on an item", () => {
      const broken = {
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                items: actor.items.map((item) =>
                  item.kind === "weapon"
                    ? { ...item, actions: [...(item.actions ?? []), "strike" as const] }
                    : item,
                ),
              }
            : actor,
        ),
      };
      expect(() => parseWorldContent(broken)).toThrow(/不能重复声明/);
    });

    it("rejects innate actions declared on items", () => {
      // 道具只能携带武器类动作；把 say / use 挂到道具上是另一类写错。
      const broken = {
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                items: actor.items.map((item) =>
                  item.kind === "weapon" ? { ...item, actions: ["strike", "say"] } : item,
                ),
              }
            : actor,
        ),
      };
      expect(() => parseWorldContent(broken)).toThrow(/actions/);
    });
  });

  describe("affix local stats", () => {
    const withAffixStats = (stats: unknown) => ({
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: actor.items.map((item) =>
                item.key === "cracked-blade"
                  ? {
                      ...item,
                      affixes: {
                        ...item.affixes,
                        strike: [
                          {
                            key: "local",
                            name: "局部",
                            content: "造成 {{affix.damage}} 点伤害",
                            stats,
                            ops: [
                              {
                                kind: "damage" as const,
                                plugin: "affix-local-damage",
                                version: 1,
                                params: {},
                              },
                            ],
                          },
                        ],
                      },
                    }
                  : item,
              ),
            }
          : actor,
      ),
    });

    it("accepts local Stats and affix.damage references", () => {
      const world = parseWorldContent(withAffixStats({ damage: 4 }));
      const blade = world.actors
        .flatMap((actor) => actor.items)
        .find((item) => item.key === "cracked-blade");
      expect(blade?.affixes?.strike?.[0]?.stats).toEqual({
        maxHp: 0,
        strength: 0,
        wisdom: 0,
        agility: 0,
        damage: 4,
        block: 0,
      });
    });

    it("rejects unknown fields in local Stats", () => {
      expect(() => parseWorldContent(withAffixStats({ damage: 4, bonus: 1 }))).toThrow();
    });
  });

  describe("affix plugins", () => {
    const withAffixOps = (trigger: "strike" | "fit", ops: unknown) => ({
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: actor.items.map((item) =>
                item.key === "cracked-blade"
                  ? {
                      ...item,
                      affixes: {
                        ...item.affixes,
                        [trigger]: [
                          {
                            key: "plugin",
                            name: "插件",
                            content: "造成伤害",
                            ops,
                          },
                        ],
                      },
                    }
                  : item,
              ),
            }
          : actor,
      ),
    });

    it("accepts plugin refs and leaves semantic validation to game creation", () => {
      expect(() =>
        parseWorldContent(
          withAffixOps("strike", [
            { kind: "damage", plugin: "missing-plugin", version: 1, params: {} },
          ]),
        ),
      ).not.toThrow();
      expect(() =>
        parseWorldContent(
          withAffixOps("strike", [
            {
              kind: "damage",
              plugin: "affix-flat-damage",
              version: 1,
              params: { damageAmount: 2 },
            },
          ]),
        ),
      ).not.toThrow();
    });

    it("rejects malformed damage plugin ops", () => {
      for (const ops of [
        [{ kind: "damage", plugin: "affix-flat-damage", version: 1 }],
        [{ kind: "damage", plugin: "affix-flat-damage", version: 0, params: {} }],
        [{ kind: "damage", plugin: "affix-flat-damage", version: 1, params: {}, when: "ambush" }],
        [{ kind: "damage", damageAmount: 2 }],
      ]) {
        expect(() => parseWorldContent(withAffixOps("strike", ops))).toThrow();
      }
    });

    it("rejects damage plugin ops on triggers without actor targets", () => {
      expect(() =>
        parseWorldContent(
          withAffixOps("fit", [
            {
              kind: "damage",
              plugin: "affix-flat-damage",
              version: 1,
              params: { damageAmount: 1 },
            },
          ]),
        ),
      ).toThrow(/只能声明 observe/);
    });
  });

  describe("observation template segments", () => {
    const withObservationTemplate = (template: unknown) => ({
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: actor.items.map((item) =>
                item.key === "cracked-blade"
                  ? {
                      ...item,
                      affixes: {
                        ...item.affixes,
                        use: [
                          {
                            key: "observe",
                            name: "观察",
                            mode: "static" as const,
                            content: "使用",
                            ops: [{ kind: "observe" as const, template }],
                          },
                        ],
                      },
                    }
                  : item,
              ),
            }
          : actor,
      ),
    });

    it("accepts structured segments and keeps braces in text literal", () => {
      const template = [{ text: "墙上写着 " }, { ref: "source" }, { text: " {target}" }];
      const world = parseWorldContent(withObservationTemplate(template));
      const blade = world.actors
        .flatMap((actor) => actor.items)
        .find((item) => item.key === "cracked-blade");
      expect(blade?.affixes?.use?.[0]?.ops?.[0]).toEqual({
        kind: "observe",
        template,
      });
    });

    it("rejects legacy strings and malformed segments", () => {
      const invalid = [
        "{item}插进{targetItem}",
        [],
        [{ ref: "anchor" }],
        [{ text: "" }],
        [{ text: "  " }],
        [{ ref: "nobody" }],
        [{ text: "a", ref: "source" }],
        [{ text: "a", extra: true }],
        [{ text: 1 }],
      ];
      for (const template of invalid) {
        expect(() => parseWorldContent(withObservationTemplate(template))).toThrow();
      }
    });

    it("rejects target-only observation template on a trigger that cannot point to an actor", () => {
      const world = {
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                items: actor.items.map((item) =>
                  item.key === "cracked-blade"
                    ? {
                        ...item,
                        affixes: {
                          ...item.affixes,
                          fit: [
                            {
                              key: "fit-observe",
                              name: "对上",
                              mode: "static" as const,
                              content: "对上",
                              ops: [
                                {
                                  kind: "observe" as const,
                                  template: [{ text: "咔的一声。" }],
                                  visibility: "target" as const,
                                },
                              ],
                            },
                          ],
                        },
                      }
                    : item,
                ),
              }
            : actor,
        ),
      };
      expect(() => parseWorldContent(world)).toThrow(/visibility 只能是 stage/);
    });
  });

  describe("cleave target cap", () => {
    /** 横扫自己的词缀：与挥击各声明一套，互不借用。 */
    const CLEAVE_AFFIX = [
      {
        key: "sweep",
        name: "横扫",
        content: "刀锋横过",
        ops: [
          {
            kind: "damage" as const,
            plugin: "affix-flat-damage",
            version: 1,
            params: { damageAmount: 2 },
          },
        ],
      },
    ];

    /** 守住门廊那把短刃：属性可直接打补丁，别处不动。 */
    const withBlade = (patch: Record<string, unknown>) => ({
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: actor.items.map((item) =>
                item.key === "cracked-blade" ? { ...item, ...patch } : item,
              ),
            }
          : actor,
      ),
    });

    const withCleave = (patch: Record<string, unknown>) => {
      const blade = withBlade(patch);
      return {
        ...blade,
        actors: blade.actors.map((actor) =>
          actor.name === "守烬人"
            ? {
                ...actor,
                items: actor.items.map((item) =>
                  item.key === "cracked-blade"
                    ? { ...item, affixes: { ...item.affixes, cleave: CLEAVE_AFFIX } }
                    : item,
                ),
              }
            : actor,
        ),
      };
    };

    it("accepts cleave together with affixes.cleave and a target cap", () => {
      const world = parseWorldContent(withCleave({ actions: ["strike", "cleave"], maxTargets: 3 }));
      const blade = world.actors
        .flatMap((actor) => actor.items)
        .find((item) => item.key === "cracked-blade");
      expect(blade?.actions).toEqual(["strike", "cleave"]);
      expect(blade?.maxTargets).toBe(3);
      expect(blade?.affixes?.cleave?.[0]?.name).toBe("横扫");
    });

    it("requires a cap of at least two for cleave", () => {
      expect(() => parseWorldContent(withCleave({ actions: ["strike", "cleave"] }))).toThrow(
        /maxTargets/,
      );
      expect(() =>
        parseWorldContent(withCleave({ actions: ["strike", "cleave"], maxTargets: 1 })),
      ).toThrow(/maxTargets/);
    });

    it("requires cleave and maxTargets to justify each other", () => {
      // 没有 cleave 却写多目标上限：内容是写错了，不是留个伏笔。
      expect(() => parseWorldContent(withCleave({ maxTargets: 3 }))).toThrow(/maxTargets/);
      // 横扫不借用挥击词缀：没有 affixes.cleave 就没有伤害来源。
      expect(() =>
        parseWorldContent(withBlade({ actions: ["strike", "cleave"], maxTargets: 2 })),
      ).toThrow(/affixes.cleave/);
    });

    it("keeps the target cap on items that grant actions", () => {
      const broken = {
        ...TEST_WORLD,
        actors: TEST_WORLD.actors.map((actor) =>
          actor.name === "提灯修士"
            ? { ...actor, items: actor.items.map((item) => ({ ...item, maxTargets: 2 })) }
            : actor,
        ),
      };
      // 上限只属于「授予动作」的道具：不授予动作的东西写目标数没有意义。
      expect(() => parseWorldContent(broken)).toThrow(/maxTargets 只对声明了 actions 的道具成立/);
    });
  });
});

describe("饰品授予动作", () => {
  const ringAffix = (key: string, name: string) => [
    {
      key,
      name,
      content: `${name}造成伤害`,
      ops: [
        {
          kind: "damage" as const,
          plugin: "affix-flat-damage",
          version: 1,
          params: { damageAmount: 1 },
        },
      ],
    },
  ];
  const withRing = (patch: Record<string, unknown>) => ({
    ...TEST_WORLD,
    actors: TEST_WORLD.actors.map((actor) =>
      actor.name === "守烬人"
        ? {
            ...actor,
            items: [
              ...actor.items,
              {
                key: "bone-ring",
                name: "骨戒",
                look: "一枚磨白的骨戒。",
                kind: "accessory" as const,
                participatesInAppearance: true,
                count: 1,
                stats: { damage: 1, block: 0 },
                actions: ["strike", "cleave"] as const,
                maxTargets: 2,
                affixes: {
                  strike: ringAffix("ring-stab", "骨刺"),
                  cleave: ringAffix("ring-sweep", "骨扫"),
                },
                ...patch,
              },
            ],
          }
        : actor,
    ),
  });

  it("accepts accessory granting strike and cleave", () => {
    const parsed = parseWorldContent(withRing({}));
    const ring = parsed.actors
      .flatMap((actor) => actor.items)
      .find((item) => item.key === "bone-ring");
    expect(ring?.actions).toEqual(["strike", "cleave"]);
    expect(ring?.maxTargets).toBe(2);
  });

  it("requires matching affixes for accessory slot actions", () => {
    expect(() => parseWorldContent(withRing({ actions: ["strike"], affixes: {} }))).toThrow(
      /affixes.strike/,
    );
  });
});

describe("默认可控角色", () => {
  it("要求恰好一个：零个与两个都拒绝", () => {
    const none = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) => ({ ...actor, isDefaultPlayerActor: false })),
    };
    expect(() => parseWorldContent(none)).toThrow(/没有默认可控角色/);

    const two = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) => ({ ...actor, isDefaultPlayerActor: true })),
    };
    expect(() => parseWorldContent(two)).toThrow(/多个默认可控角色/);
  });

  it("旧名 isDefaultPlayer 被形状校验剥掉，于是成为「没有默认可控角色」", () => {
    const legacy = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) => ({
        ...actor,
        isDefaultPlayerActor: undefined,
        isDefaultPlayer: true,
      })),
    };
    expect(() => parseWorldContent(legacy)).toThrow(/旧名 `isDefaultPlayer` 已改名/);
  });
});
