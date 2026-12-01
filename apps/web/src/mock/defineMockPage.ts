import type { MockPage } from "./types";

type Spec<G extends string, S extends string> = {
  key: string;
  title: string;
  /**
   * 剧本名 → 状态名 → 该状态要渲染的数据。
   *
   * 状态名会变成目录与深链接，所以漏写一个状态编译不过；没有剧本概念的页面用一个空串组名。
   * 剧本不换形状：同一份 spec 里每个剧本写自己那几个状态。
   */
  packs: Record<G, Record<S, unknown>>;
  render: (args: { pack: G; state: S }) => React.ReactElement;
};

/**
 * 把「本页 × 剧本 × 状态」收窄成目录表需要的统一形状。
 *
 * 这里是整个 mock 里唯一需要断言的地方：键都来自 `packs`，目录表只会传回其中一对。
 * 剧本名对不上（改了指向又没给这个页面写数据）时退回第一组，页面照常能看。
 */
export function defineMockPage<G extends string, S extends string>(spec: Spec<G, S>): MockPage {
  const groups = Object.entries(spec.packs) as [string, Record<string, unknown>][];
  const first = groups[0]?.[0] ?? "";

  const packFor = (pack: string): string => (spec.packs[pack as G] === undefined ? first : pack);

  return {
    key: spec.key,
    title: spec.title,
    packFor,
    statesFor: (pack) => Object.keys(spec.packs[packFor(pack) as G] ?? {}),
    renderFixture: ({ pack, state }) =>
      spec.render({ pack: packFor(pack) as G, state: state as S }),
  };
}
