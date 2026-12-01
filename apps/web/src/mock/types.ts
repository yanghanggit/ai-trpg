import type { ReactElement } from "react";

/**
 * 一个页面的 mock 描述。
 *
 * 只有一条渲染路径：fixture。真数据由正式客户端自己展示——mock 不是调试面板，
 * 它存在的意义是让页面在不启动服务端时也能被开发和被看。
 *
 * 页面数据按剧本分组（组名就是内容包名），但剧本不是目录里的第二轴：目录只列状态，
 * 当前指向哪个剧本由 `scenario.ts` 决定，入口页的下拉改它。
 */
export type MockPage = {
  key: string;
  title: string;
  /** 把任意剧本名收敛到本页真有的那一组：对不上就退回第一组。 */
  packFor: (pack: string) => string;
  /** 该剧本下本页有哪些状态；第一个是默认。 */
  statesFor: (pack: string) => readonly string[];
  renderFixture: (args: { pack: string; state: string }) => ReactElement;
};
