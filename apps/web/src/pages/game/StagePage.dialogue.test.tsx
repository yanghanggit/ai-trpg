import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TurnDraft } from "../../features/turns/turnDraft";
import { gameViewFixtures } from "../../test/gameViews";
import { roundOnMeInView } from "../../test/stagePage";
import StagePage from "./StagePage";

/** 手牌里那张「说话」点开是只读详情；写那一句在桌上那一摞上（见 `DialogueDialog`）。 */
const dialogueActions = [
  {
    kind: "say" as const,
    name: "说话",
    summary: "对目标公开说话，舞台内所有角色都会听见",
    sources: [{ kind: "innate" as const }],
    maxTargets: 1,
    targets: [
      { signatureSeq: 2, label: "收尸人卡尔" },
      { signatureSeq: 3, label: "无名者" },
    ],
  },
];

function draftWith(dialogues: TurnDraft["actions"]): TurnDraft {
  return { actions: dialogues };
}

function renderPage(draft?: TurnDraft) {
  render(
    <StagePage
      view={gameViewFixtures.active}
      renderActions={() => null}
      renderHistory={() => null}
      round={roundOnMeInView()}
      play={{ pending: false, onStep: vi.fn() }}
      actions={dialogueActions}
      draft={draft}
      dialogues={{
        plan: vi.fn(),
        unplan: vi.fn(),
        retarget: vi.fn(),
        unplanAt: vi.fn(),
      }}
    />,
  );
}

it("点手牌里的说话：只读详情，没有输入框", () => {
  renderPage();
  const hand = document.querySelector(".board__seats");
  if (hand === null) {
    throw new Error("找不到手牌带");
  }
  fireEvent.click(within(hand as HTMLElement).getByRole("button", { name: "动作 说话 · 固有" }));

  const detail = screen.getByRole("dialog", { name: "说话" });
  expect(within(detail).getByText(/对目标公开说话/)).toBeInTheDocument();
  expect(within(detail).queryByRole("textbox")).toBeNull();
});

it("草稿里有一条：那张卡上挂一张写着他名字的小牌", () => {
  renderPage(
    draftWith([
      {
        key: "dialogue:say",
        kind: "dialogue",
        dialogue: { kind: "say", targetSignatureSeq: 2, message: "别上楼" },
      },
    ]),
  );
  const canvas = screen.getByRole("region", { name: "当前舞台" });
  const pile = within(canvas).getByRole("button", { name: "说话 · 对 收尸人卡尔" });
  expect(within(pile).getByText("别上楼")).toBeInTheDocument();
});

it("两条就叠成一摞：点开是名单，一张一张", () => {
  renderPage(
    draftWith([
      {
        key: "dialogue:say",
        kind: "dialogue",
        dialogue: { kind: "say", targetSignatureSeq: 2, message: "别上楼" },
      },
      {
        key: "dialogue:whisper",
        kind: "dialogue",
        dialogue: { kind: "whisper", targetSignatureSeq: 2, message: "在后门等我" },
      },
    ]),
  );
  const canvas = screen.getByRole("region", { name: "当前舞台" });
  fireEvent.click(within(canvas).getByRole("button", { name: "对话 · 对 收尸人卡尔" }));

  const panel = screen.getByRole("dialog", { name: "对 收尸人卡尔 说的话" });
  const rows = within(panel).getAllByRole("button", { name: /^(说话|耳语) · / });
  expect(rows.map((row) => row.textContent)).toEqual(["说话别上楼", "耳语在后门等我"]);
});

it("落到桌上之后手牌里那张就不在了：撤回才回来", () => {
  renderPage(
    draftWith([
      {
        key: "dialogue:say",
        kind: "dialogue",
        dialogue: { kind: "say", targetSignatureSeq: 2, message: "别上楼" },
      },
    ]),
  );
  const hand = document.querySelector(".board__seats");
  if (hand === null) {
    throw new Error("找不到手牌带");
  }
  // 这一套 fixture 只有一张说话牌：它已经落到桌上，手牌里就不该再有。
  expect(
    within(hand as HTMLElement).queryByRole("button", { name: "动作 说话 · 固有" }),
  ).toBeNull();
});

it("还没有草稿：画布上不摆这张牌，手牌里那张还在", () => {
  renderPage();
  const canvas = screen.getByRole("region", { name: "当前舞台" });
  expect(within(canvas).queryByRole("button", { name: /对 2/ })).toBeNull();
  const hand = document.querySelector(".board__seats");
  if (hand === null) {
    throw new Error("找不到手牌带");
  }
  expect(
    within(hand as HTMLElement).getByRole("button", { name: "动作 说话 · 固有" }),
  ).toBeInTheDocument();
});
