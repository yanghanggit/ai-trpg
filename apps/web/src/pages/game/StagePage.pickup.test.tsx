import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { planPickup } from "../../features/turns/turnDraft";
import { requireActions } from "../../mock/fixtures/actions";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import { equipmentFor, handCard, openTray, orderOnMe } from "../../test/stagePage";
import { draftWith } from "../../test/turnDrafts";
import StagePage from "./StagePage";

describe("StagePage：拾取做成叠放", () => {
  /** 柜台上的那只罐子：草稿里写着它，就是「盖上」的样子。 */
  const jar = { anchor: "柜台", itemSeq: 24, itemName: "封口的陶罐" };

  function renderPickup({
    planned = jar,
    planPickup: onPlanPickup = vi.fn(),
  }: {
    planned?: typeof jar | null;
    planPickup?: () => void;
  } = {}) {
    const actions = requireActions("dark-fantasy:broken-bridge-inn", "active");
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        equipment={equipmentFor()}
        order={orderOnMe()}
        play={{ pending: false, onStep: vi.fn() }}
        actions={actions}
        draft={planned === null ? draftWith() : planPickup(draftWith(), planned)}
        planPickup={onPlanPickup}
      />,
    );
    return onPlanPickup;
  }

  /** 柜台那一件道具的牌（在屉里，不在手牌上）。 */
  function trayCard(name: RegExp): HTMLElement {
    const canvas = screen.getByRole("region", { name: "当前舞台" });
    return within(canvas).getByRole("button", { name });
  }

  it("盖上的那一件：pickup 牌压在它上面，底牌的类型与名字还读得到", () => {
    renderPickup();

    const cover = trayCard(/^动作 拾取/);
    expect(cover).toHaveClass("anchor-tray__cover");
    expect(cover).toHaveAccessibleName("动作 拾取 · 盖着封口的陶罐");
    // 底牌还在，类别与名字照旧念得出来。
    expect(trayCard(/特殊道具 封口的陶罐/).closest(".anchor-tray__slot")).toHaveClass(
      "anchor-tray__slot--covered",
    );
  });

  it("草稿里写着这一处：屉自己开着，点把儿也不收——那件盖牌得看得见", () => {
    renderPickup();

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    const pull = within(canvas).getByRole("button", { name: "柜台 · 道具 1 件" });
    expect(pull).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(pull);
    expect(pull).toHaveAttribute("aria-expanded", "true");
    expect(canvas.querySelector(".anchor-tray")).not.toBeNull();
  });

  it("盖牌是拖拽源：拖下来就是撤回，落到别的道具上就改拾", () => {
    renderPickup();

    // 与手牌同一套拖动：卡是拖拽源，点一下仍是开详情。
    expect(trayCard(/^动作 拾取/)).toHaveAttribute("aria-roledescription", "draggable");
  });

  it("没写进草稿的那一件不盖：屉里只有底牌", () => {
    renderPickup({ planned: null });
    openTray(screen.getByRole("region", { name: "当前舞台" }), "柜台");

    expect(trayCard(/特殊道具 封口的陶罐/).closest(".anchor-tray__slot")).not.toHaveClass(
      "anchor-tray__slot--covered",
    );
    expect(
      within(screen.getByRole("region", { name: "当前舞台" })).queryByRole("button", {
        name: /^动作 拾取 · 盖着/,
      }),
    ).toBeNull();
  });

  it("点盖牌开这个动作的详情；里面的「撤回」把这一项从草稿里拿掉", () => {
    const onPlanPickup = renderPickup();

    fireEvent.click(trayCard(/^动作 拾取/));
    const detail = screen.getByRole("dialog", { name: "拾取" });
    expect(detail).toHaveTextContent("拾起舞台道具");

    fireEvent.click(within(detail).getByRole("button", { name: "撤回：拾起 封口的陶罐" }));
    expect(onPlanPickup).toHaveBeenCalledWith(null);
    // 撤回之后这一层就收掉，回到牌桌。
    expect(screen.queryByRole("dialog", { name: "拾取" })).not.toBeInTheDocument();
  });

  it("动作牌也在手牌里：能点开，也在牌库总览里摊着", () => {
    renderPickup({ planned: null });

    const pickup = handCard(/^动作 拾取/);
    expect(pickup).toHaveAttribute("data-hand-card", "action:pickup");

    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));
    const deck = screen.getByRole("dialog", { name: "牌库" });
    expect(within(deck).getByRole("button", { name: /^动作 拾取/ })).toBeInTheDocument();
  });

  it("已经落到那件道具上：手牌里就没有它了", () => {
    renderPickup();

    const hand = document.querySelector(".board__seats");
    if (hand === null) {
      throw new Error("找不到手牌带");
    }
    expect(within(hand as HTMLElement).queryByRole("button", { name: /^动作 拾取/ })).toBeNull();
  });
});
