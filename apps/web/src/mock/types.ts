import type { ReactElement } from "react";

/**
 * 目录里的一条链接：状态名（也是深链接的取值）+ 一句写给这一屏的解释。
 *
 * 解释只进目录，不进页面：点进去看到的那一屏与正式端逐像素相同。
 */
export type MockState = {
  name: string;
  /** 一句话说清这一屏演的是什么；缺了目录就只是几个生词。 */
  note: string;
};

/**
 * 一个 mock 页面：正式端的一页 × 一种数据来源。
 *
 * 只有一条渲染路径：fixture。真数据由正式客户端自己展示——mock 不是调试面板，
 * 它存在的意义是让页面在不启动服务端时也能被开发和被看。
 *
 * 目录不按「页面」与「剧本」两个轴分组：一屏只演一件事。局内页按内容包各成一页
 * （断桥客栈一页，另外两个剧本以后各补一页）；入口页只演入口，建局不跳局内。
 * 所以这里没有「当前剧本」这类跨页状态，深链接就能直达任意一屏。
 */
export type MockPage = {
  /** 深链接里的键：`/p/<key>?state=`，在本目录内唯一。 */
  key: string;
  /** 目录里的标题，可以按剧本细分。 */
  title: string;
  /** 演的是正式端哪一页（`pages/registry.ts` 的 key）：路由与标题都由那里给。 */
  page: string;
  /** 这一屏演的是哪一局（内容包名）；入口页这类没有剧本的留空。 */
  script?: string;
  /** 目录里补一句这一屏的口径（例如入口页不跳转）。 */
  note?: string;
  /** 有哪些状态；第一个是默认。 */
  states: readonly MockState[];
  renderFixture: (state: string) => ReactElement;
};
