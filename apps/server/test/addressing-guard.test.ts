import { describe, expect, it } from "vitest";
import {
  assertWorldFaceText,
  findStageNameLeaks,
  findTextLeaks,
  sanitizeActorFacingText,
} from "../src/game/kernel/addressing/guard";
import { signatureSeqOf } from "../src/game/kernel/addressing/refs";

describe("world text guard", () => {
  it("finds actor names and leaves # as ordinary text", () => {
    const leaks = findTextLeaks("阿甲对阿乙说，他站在 #12 身旁。", ["阿乙", "阿甲"]);
    expect(leaks).toEqual(
      expect.arrayContaining([
        { code: "actor_name", token: "阿乙" },
        { code: "actor_name", token: "阿甲" },
      ]),
    );
  });

  it("ignores plain names for god-view text and does not treat # as a system reference", () => {
    expect(findTextLeaks("阿乙站在庭院。", ["阿乙"], { actorNames: false })).toEqual([]);
    expect(findTextLeaks("你身旁站着 #3。", ["阿乙"], { actorNames: false })).toEqual([]);
  });

  it("matches Latin actor and stage names by word boundary, case, and width", () => {
    expect(findTextLeaks("The party started.", ["Art"])).toEqual([]);
    expect(findTextLeaks("Arthur arrived.", ["Art"])).toEqual([]);
    expect(findTextLeaks("他叫Art来了。", ["Art"])).toEqual([{ code: "actor_name", token: "Art" }]);
    expect(findTextLeaks("ＡＲＴ arrived.", ["Art"])).toEqual([
      { code: "actor_name", token: "Art" },
    ]);
    expect(findStageNameLeaks("They started gating.", ["Gate"], new Set())).toEqual([]);
    expect(findStageNameLeaks("The ＧＡＴＥ is open.", ["Gate"], new Set())).toEqual([
      { code: "stage_name", token: "Gate" },
    ]);
  });

  it("assertWorldFaceText 只拦角色名；# 是普通文本", () => {
    expect(() => assertWorldFaceText("你身旁站着 #12。", [], "外观")).not.toThrow();
    expect(() => assertWorldFaceText("C# 的门牌。", [], "材料名")).not.toThrow();
    expect(() => assertWorldFaceText("测试角色的骨片。", ["测试角色"], "材料描述")).toThrow(
      /角色名/,
    );
    expect(() => assertWorldFaceText("你记得自己叫阿甲。", [], "世界面文本")).not.toThrow();
  });

  const ADDRESS = (known: boolean) => (id: string) =>
    id === "a" && known
      ? {
          signatureSeq: signatureSeqOf(9),
          name: "阿甲",
          appearance: "灰毛犬",
          isSelf: false,
          unnamedOrAmbiguous: false,
        }
      : {
          signatureSeq: signatureSeqOf(9),
          appearance: "灰毛犬",
          isSelf: false,
          unnamedOrAmbiguous: true,
        };

  it("renders an in-stage actor by the observer's name", () => {
    const actor = { id: "a", name: "阿甲" };
    const rendered = sanitizeActorFacingText(
      "阿甲守在#12 身旁，石阶的台阶湿滑。",
      [actor],
      ADDRESS(true),
    );
    expect(rendered).toBe("阿甲守在#12 身旁，石阶的台阶湿滑。");
  });

  it("leaves leftover # text alone", () => {
    const actor = { id: "a", name: "阿甲", signature: { seq: 9 } };
    const rendered = sanitizeActorFacingText("阿甲守在#9 身旁。", [actor], ADDRESS(true));
    expect(rendered).toBe("阿甲守在#9 身旁。");
  });

  it("keeps appearance for an in-stage actor whose name is unknown", () => {
    const stranger = { id: "a", name: "陌生人" };
    const rendered = sanitizeActorFacingText("陌生人站在坡底。", [stranger], ADDRESS(false));
    expect(rendered).toBe("未命名者#9站在坡底。\n\n未命名者#9 外观：灰毛犬");
  });

  it("keeps the observer's name as a label when it cannot be an address", () => {
    const stranger = { id: "a", name: "陌生人" };
    const ambiguous = () => ({
      signatureSeq: signatureSeqOf(9),
      appearance: "灰毛犬",
      isSelf: false,
      unnamedOrAmbiguous: true,
      knownName: "父亲",
    });
    const rendered = sanitizeActorFacingText("陌生人站在坡底。", [stranger], ambiguous);
    expect(rendered).toBe("未命名者#9站在坡底。\n\n未命名者#9 外观：灰毛犬｜你的称呼：父亲");
  });

  it("keeps literal # text when sanitizing action feedback", () => {
    const stranger = { id: "a", name: "陌生人" };
    const rendered = sanitizeActorFacingText(
      "你对#9挥击（使用短棍）。",
      [stranger],
      ADDRESS(false),
    );
    expect(rendered).toBe("你对#9挥击（使用短棍）。");
  });

  it("sanitizes Latin name variants without touching ordinary words", () => {
    const stranger = { id: "a", name: "Art" };
    const rendered = sanitizeActorFacingText(
      "The party met ART and Ａｒｔ.",
      [stranger],
      ADDRESS(false),
    );
    expect(rendered).toBe("The party met 未命名者#9 and 未命名者#9.\n\n未命名者#9 外观：灰毛犬");
    expect(sanitizeActorFacingText("（ＡＲＴ）", [stranger], ADDRESS(false))).toBe(
      "（未命名者#9）\n\n未命名者#9 外观：灰毛犬",
    );
  });

  it("replaces overlapping names longest-first", () => {
    const art = { id: "a", name: "Art" };
    const arthur = { id: "b", name: "Arthur" };
    const rendered = sanitizeActorFacingText("Arthur met Art.", [art, arthur], ADDRESS(false));
    expect(rendered).toBe("未命名者#9 met 未命名者#9.\n\n未命名者#9 外观：灰毛犬");
  });

  it("distinguishes multiple unnamed actors by signature seq", () => {
    const address = (id: string) => ({
      signatureSeq: signatureSeqOf(id === "a" ? 9 : 12),
      appearance: "灰毛犬",
      isSelf: false,
      unnamedOrAmbiguous: true,
    });
    const rendered = sanitizeActorFacingText(
      "先遇到甲，又遇到乙。",
      [
        { id: "a", name: "甲" },
        { id: "b", name: "乙" },
      ],
      address,
    );
    expect(rendered).toBe(
      "先遇到未命名者#9，又遇到未命名者#12。\n\n未命名者#9 外观：灰毛犬\n未命名者#12 外观：灰毛犬",
    );
  });
});
