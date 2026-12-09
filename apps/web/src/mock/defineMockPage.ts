import type { ReactElement } from "react";
import type { MockPage } from "./types";

type Spec<S extends string> = {
  key: string;
  title: string;
  /** 正式端那一页的 key（`pages/registry.ts`）。 */
  page: string;
  /** 演的是哪一局；没有剧本概念的页面（入口）留空。 */
  script?: string;
  note?: string;
  /**
   * 状态名 → 那一份 fixture。
   *
   * 状态名会变成目录与深链接，所以漏写一个状态编译不过；`render` 只按状态名取数。
   */
  states: Record<S, unknown>;
  /**
   * 状态名 → 目录里那句解释。
   *
   * 与 `states` 同一个键集：加一个状态就得顺手写一句话，否则目录里只剩一个生词。
   */
  notes: Record<S, string>;
  render: (state: S) => ReactElement;
};

/**
 * 把「本屏 × 状态」收窄成目录表需要的统一形状。
 *
 * 这里是整个 mock 里唯一需要断言的地方：状态都来自 `states`，目录表只会传回其中一个。
 */
export function defineMockPage<S extends string>(spec: Spec<S>): MockPage {
  return {
    key: spec.key,
    title: spec.title,
    page: spec.page,
    script: spec.script,
    note: spec.note,
    // 键与顺序都跟 `states` 走：第一个就是默认的那一屏。
    states: (Object.keys(spec.states) as S[]).map((name) => ({ name, note: spec.notes[name] })),
    renderFixture: (state) => spec.render(state as S),
  };
}
