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
  notes: {
    ready: "身份与内容包都在：下拉有得选，建局键可用",
    noPacks: "内容包为空：下拉里一项也没有",
    packsError: "拉内容包失败：错误提示压在表单上",
    unknownIdentity: "还没拿到身份：只剩内容包那一栏",
    createError: "建局失败：按下去抛错，页面留在原处",
  },
  render: (state) => <FixtureEntry state={state} />,
});
