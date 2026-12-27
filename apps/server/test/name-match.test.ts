import { describe, expect, it } from "vitest";
import { findNameMatches } from "../src/game/kernel/addressing/name-match";

describe("name matching", () => {
  it("matches Chinese names as substrings", () => {
    expect(findNameMatches("奥德里克站在墓园。", "奥德里克")).toEqual([{ start: 0, end: 4 }]);
    expect(findNameMatches("你看见奥德里克站在门口。", "奥德里克")).toEqual([{ start: 3, end: 7 }]);
  });

  it("matches Latin names by word boundary, case, and width normalization", () => {
    expect(findNameMatches("The party started.", "Art")).toEqual([]);
    expect(findNameMatches("Art arrived.", "Art")).toEqual([{ start: 0, end: 3 }]);
    expect(findNameMatches("ＡＲＴ arrived.", "Art")).toEqual([{ start: 0, end: 3 }]);
    expect(findNameMatches("他叫Art来了。", "Art")).toEqual([{ start: 2, end: 5 }]);
    expect(findNameMatches("Arthur arrived.", "Art")).toEqual([]);
    expect(findNameMatches("Art3 arrived.", "Art")).toEqual([]);
    expect(findNameMatches("R2D2 arrived.", "R2")).toEqual([]);
    expect(findNameMatches("Art.", "Art")).toEqual([{ start: 0, end: 3 }]);
    expect(findNameMatches("（ＡＲＴ）", "Art")).toEqual([{ start: 1, end: 4 }]);
  });

  it("maps normalized matches back to original offsets", () => {
    expect(findNameMatches("ﬁre", "fire")).toEqual([{ start: 0, end: 3 }]);
  });
});
