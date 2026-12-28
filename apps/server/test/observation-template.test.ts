import { describe, expect, it } from "vitest";
import {
  hasObservationTemplateRef,
  observationTemplateText,
  parseObservationTemplate,
  renderObservationTemplate,
} from "../src/game/kernel/observation-template";

describe("observation template", () => {
  it("parses text and reference segments in order", () => {
    expect(
      parseObservationTemplate([
        { ref: "item" },
        { text: "在" },
        { ref: "target" },
        { text: "耳边响了一声。" },
      ]),
    ).toEqual([{ ref: "item" }, { text: "在" }, { ref: "target" }, { text: "耳边响了一声。" }]);
  });

  it("rejects legacy strings and malformed segments", () => {
    expect(parseObservationTemplate("{item}插进{anchor}")).toBeNull();
    expect(parseObservationTemplate("")).toBeNull();
    expect(parseObservationTemplate([])).toBeNull();
    expect(parseObservationTemplate([{ text: "" }])).toBeNull();
    expect(parseObservationTemplate([{ text: "   " }])).toBeNull();
    expect(parseObservationTemplate([{ ref: "nobody" }])).toBeNull();
    expect(parseObservationTemplate([{ text: "a", ref: "source" }])).toBeNull();
    expect(parseObservationTemplate([{ text: "a", extra: true }])).toBeNull();
    expect(parseObservationTemplate([{ text: 1 }])).toBeNull();
  });

  it("renders only reference segments and keeps braces in text literal", () => {
    const template = parseObservationTemplate([
      { ref: "source" },
      { text: "在 {target} 前举起" },
      { ref: "item" },
    ]);
    expect(template).not.toBeNull();
    if (template === null) {
      return;
    }
    expect(
      renderObservationTemplate(template, {
        source: "你",
        target: "不该被解析",
        item: "铁锹",
      }),
    ).toBe("你在 {target} 前举起铁锹");
    expect(hasObservationTemplateRef(template, "target")).toBe(false);
    expect(hasObservationTemplateRef(template, "item")).toBe(true);
    expect(observationTemplateText(template)).toBe("在 {target} 前举起");
  });
});
