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
    states: Object.keys(spec.states),
    renderFixture: (state) => spec.render(state as S),
  };
}
