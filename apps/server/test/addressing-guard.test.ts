import { describe, expect, it } from "vitest";
import {
  assertWorldFaceText,
  findTextLeaks,
  sanitizeActorFacingText,
  signatureSeqOf,
} from "../src/game/kernel/addressing";

describe("world text guard", () => {
  it("finds actor names and leaves # as ordinary text", () => {
    const leaks = findTextLeaks("煤渣对奥德里克说，他站在 #12 身旁。", ["奥德里克", "煤渣"]);
    expect(leaks).toEqual(
      expect.arrayContaining([
        { code: "actor_name", token: "奥德里克" },
        { code: "actor_name", token: "煤渣" },
      ]),
    );
  });

  it("ignores plain names for god-view text and does not treat # as a system reference", () => {
    expect(findTextLeaks("奥德里克站在墓园。", ["奥德里克"], { actorNames: false })).toEqual([]);
    expect(findTextLeaks("你身旁站着 #3。", ["奥德里克"], { actorNames: false })).toEqual([]);
  });

  it("assertWorldFaceText 只拦角色名；# 是普通文本", () => {
    expect(() => assertWorldFaceText("你身旁站着 #12。", [], "外观")).not.toThrow();
    expect(() => assertWorldFaceText("C# 的门牌。", [], "材料名")).not.toThrow();
    expect(() => assertWorldFaceText("守烬人的骨片。", ["守烬人"], "材料描述")).toThrow(/角色名/);
    expect(() => assertWorldFaceText("你记得自己叫煤渣。", [], "世界面文本")).not.toThrow();
  });

  const ADDRESS = (known: boolean) => (id: string) =>
    id === "a" && known
      ? {
          signatureSeq: signatureSeqOf(9),
          name: "煤渣",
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
    const actor = { id: "a", name: "煤渣" };
    const rendered = sanitizeActorFacingText(
      "煤渣守在#12 身旁，地窖的台阶湿滑。",
      [actor],
      ADDRESS(true),
    );
    expect(rendered).toBe("煤渣守在#12 身旁，地窖的台阶湿滑。");
  });

  it("leaves leftover # text alone", () => {
    const actor = { id: "a", name: "煤渣", signature: { seq: 9 } };
    const rendered = sanitizeActorFacingText("煤渣守在#9 身旁。", [actor], ADDRESS(true));
    expect(rendered).toBe("煤渣守在#9 身旁。");
  });

  it("keeps appearance for an in-stage actor whose name is unknown", () => {
    const stranger = { id: "a", name: "无名者" };
    const rendered = sanitizeActorFacingText("无名者站在坡底。", [stranger], ADDRESS(false));
    expect(rendered).toBe("未命名者站在坡底。\n\n未命名者 外观：灰毛犬");
  });

  it("keeps the observer's name as a label when it cannot be an address", () => {
    const stranger = { id: "a", name: "无名者" };
    const ambiguous = () => ({
      signatureSeq: signatureSeqOf(9),
      appearance: "灰毛犬",
      isSelf: false,
      unnamedOrAmbiguous: true,
      knownName: "父亲",
    });
    const rendered = sanitizeActorFacingText("无名者站在坡底。", [stranger], ambiguous);
    expect(rendered).toBe("未命名者站在坡底。\n\n未命名者 外观：灰毛犬｜你的称呼：父亲");
  });

  it("keeps literal # text when sanitizing action feedback", () => {
    const stranger = { id: "a", name: "无名者" };
    const rendered = sanitizeActorFacingText(
      "你对#9挥击（使用铁锹）。",
      [stranger],
      ADDRESS(false),
    );
    expect(rendered).toBe("你对#9挥击（使用铁锹）。");
  });
});
