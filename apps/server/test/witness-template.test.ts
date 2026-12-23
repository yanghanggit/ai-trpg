import { describe, expect, it } from "vitest";
import {
  hasWitnessRef,
  parseWitnessTemplate,
  renderWitnessTemplate,
  witnessTemplateText,
} from "../src/game/kernel/witness";

describe("witness template", () => {
  it("parses text and reference segments in order", () => {
    expect(
      parseWitnessTemplate([
        { ref: "item" },
        { text: "在" },
        { ref: "target" },
        { text: "耳边响了一声。" },
      ]),
    ).toEqual([{ ref: "item" }, { text: "在" }, { ref: "target" }, { text: "耳边响了一声。" }]);
  });

  it("rejects legacy strings and malformed segments", () => {
    expect(parseWitnessTemplate("{item}插进{anchor}")).toBeNull();
    expect(parseWitnessTemplate("")).toBeNull();
    expect(parseWitnessTemplate([])).toBeNull();
    expect(parseWitnessTemplate([{ text: "" }])).toBeNull();
    expect(parseWitnessTemplate([{ text: "   " }])).toBeNull();
    expect(parseWitnessTemplate([{ ref: "nobody" }])).toBeNull();
    expect(parseWitnessTemplate([{ text: "a", ref: "source" }])).toBeNull();
    expect(parseWitnessTemplate([{ text: "a", extra: true }])).toBeNull();
    expect(parseWitnessTemplate([{ text: 1 }])).toBeNull();
  });

  it("renders only reference segments and keeps braces in text literal", () => {
    const template = parseWitnessTemplate([
      { ref: "source" },
      { text: "在 {target} 前举起" },
      { ref: "item" },
    ]);
    expect(template).not.toBeNull();
    if (template === null) {
      return;
    }
    expect(
      renderWitnessTemplate(template, {
        source: "你",
        target: "不该被解析",
        item: "铁锹",
      }),
    ).toBe("你在 {target} 前举起铁锹");
    expect(hasWitnessRef(template, "target")).toBe(false);
    expect(hasWitnessRef(template, "item")).toBe(true);
    expect(witnessTemplateText(template)).toBe("在 {target} 前举起");
  });
});
