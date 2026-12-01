import { useNavigate } from "react-router";
import EntryPage from "../../pages/entry/EntryPage";
import type { EntryPageData } from "../../pages/entry/types";
import { defineMockPage } from "../defineMockPage";
import { type EntryMockState, entryFixtures } from "../fixtures/entry";
import { mockPackNames } from "../fixtures/game";
import { currentPack, setCurrentPack } from "../scenario";

/** 下拉里当前剧本排第一：EntryPage 默认选第一项，所以打开就停在现在指向的那一局。 */
function packsOf(): string[] {
  const current = currentPack();
  return [current, ...mockPackNames.filter((name) => name !== current)];
}

/**
 * fixture 下也要能演示「建局 → 跳局内」，所以回调里换成 mock 内跳转。
 *
 * 选中的内容包同时改掉 mock 的「当前指向」：局内页据此取数据，所以进去看到的就是刚选的那一局。
 */
function FixtureEntry({ state }: { state: EntryMockState }) {
  const navigate = useNavigate();
  const base = entryFixtures[state];
  // 内容包列表按当前指向重排；"noPacks" 与错误态没有列表，原样传。
  const data: EntryPageData =
    "packs" in base && base.packs !== undefined && base.packs.length > 0
      ? { ...base, packs: packsOf() }
      : base;

  return (
    <EntryPage
      data={data}
      onCreate={
        state === "createError"
          ? async () => {
              throw new Error("模拟建局失败：内容包不可用");
            }
          : async ({ seed }) => {
              setCurrentPack(seed);
              // 不带 `state`：局内页自己落到这个剧本的第一个状态。
              navigate("/p/game");
            }
      }
    />
  );
}

export const entryMock = defineMockPage<"", EntryMockState>({
  key: "entry",
  title: "入口",
  packs: { "": entryFixtures },
  render: ({ state }) => <FixtureEntry state={state} />,
});
