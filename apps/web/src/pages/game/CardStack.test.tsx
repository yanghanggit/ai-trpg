import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CardStack from "./CardStack";

describe("CardStack", () => {
  it("一张时不画牌背，一叠时才画", () => {
    const { rerender } = render(
      <CardStack count={1} label="一件" onClick={() => undefined}>
        <span>甲</span>
      </CardStack>,
    );

    expect(screen.getByRole("button", { name: "一件" })).not.toHaveClass("card-stack--layered");

    rerender(
      <CardStack count={3} label="三件" onClick={() => undefined}>
        <span>甲</span>
      </CardStack>,
    );
    expect(screen.getByRole("button", { name: "三件" })).toHaveClass("card-stack--layered");
  });

  it("倾角落在变量上，点击交给最上面那张", () => {
    const onClick = vi.fn();
    render(
      <CardStack count={2} tilt="2.8deg" label="两件" onClick={onClick}>
        <span>甲</span>
      </CardStack>,
    );

    const card = screen.getByRole("button", { name: "两件" });
    expect(card.style.getPropertyValue("--stack-tilt")).toBe("2.8deg");
    fireEvent.click(card);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
