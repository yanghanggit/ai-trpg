import { describe, expect, it } from "vitest";
import { messageAudienceOf } from "../src/game/kernel/audience";

describe("公共事件的受众", () => {
  it("只有当事人知道的是私密动作与隐匿：耳语、跨舞台传音、偷窃、隐匿", () => {
    for (const kind of ["whisper", "call", "steal", "hide"]) {
      expect(messageAudienceOf(kind)).toBe("private");
    }
  });

  it("其余动作与事件都发生在舞台面上", () => {
    for (const kind of [
      "say",
      "announce",
      "emanate",
      "move",
      "teleport",
      "wait",
      "reveal",
      "examine",
      "pickup",
      "loot",
      "give",
      "fit",
      "use",
      "equip",
      "unequip",
      "appearance",
      "death",
      "strike",
      "brawl",
      "environment_change",
    ]) {
      expect(messageAudienceOf(kind)).toBe("stage");
    }
  });

  it("没登记过的 kind 按舞台面处理：新动作默认不藏", () => {
    expect(messageAudienceOf("some_new_action")).toBe("stage");
  });
});
