import EntryPage from "../../pages/entry/EntryPage";
import type { EntryPageData } from "../../pages/entry/types";
import { defineMockPage } from "../defineMockPage";
import { type EntryMockState, entryFixtures } from "../fixtures/entry";

/**
 * 入口页的 mock：只演入口，建局不跳局内。
 *
 * 正式端的建局回调会跳 `/g/:slug`；mock 里没有局，跳过去也只能是另一份 fixture。
 * 所以这里把「建局成功」演到按钮回到可用为止：页面留在原地，剧本合不合理都不用管。
 * 「建局失败」那一档照旧抛错，页面自己把它显示出来。
 */
function FixtureEntry({ state }: { state: EntryMockState }) {
  const data: EntryPageData = entryFixtures[state];

  return (
    <EntryPage
      data={data}
      onCreate={
        state === "createError"
          ? async () => {
              throw new Error("模拟建局失败：内容包不可用");
            }
          : async () => undefined
      }
    />
  );
}

export const entryMock = defineMockPage<EntryMockState>({
  key: "entry",
  title: "入口",
  page: "entry",
  note: "只测入口：按「开始游戏」不会跳进局内",
  states: entryFixtures,
  render: (state) => <FixtureEntry state={state} />,
});
