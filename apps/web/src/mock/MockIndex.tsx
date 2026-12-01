import { Link } from "react-router";
import { pages } from "../pages/registry";
import { mockPages } from "./mockPages";
import { currentPack } from "./scenario";

/**
 * `/`：页面 × 状态的目录。每条链接都直达某页的某一种样子。
 *
 * 这是 mock 里唯一的路口：页面上没有切换器，看别的状态就往回走。这样渲染出去的那一屏
 * 与正式端逐像素相同，截图可以直接当验收。
 *
 * 剧本不在目录里分组：它由一处「当前指向」决定，入口页的内容包下拉改它；这里只把
 * 它显示出来，好让你知道局内现在演的是哪一局。
 */
export default function MockIndex() {
  const pack = currentPack();

  return (
    <main className="launch mock-index">
      <div className="launch__inner">
        <header className="launch__header">
          <p className="launch__eyebrow">AI TRPG · mock</p>
          <h1>页面目录</h1>
          <p className="launch__lead">
            每条链接直达某页的某个状态，全部由 fixture 渲染，不依赖服务端。
          </p>
        </header>

        <div className="mock-page-list">
          {mockPages.map((page) => {
            const path = pages.find((entry) => entry.key === page.key)?.path;
            const pagePack = page.packFor(pack);
            return (
              <section key={page.key} className="panel mock-page">
                <h2>
                  {page.title}
                  {path === undefined ? null : <code className="mock-page__path">{path}</code>}
                </h2>
                {pagePack === "" ? null : (
                  <p className="mock-page__pack">
                    当前剧本 <code>{pagePack}</code>（在入口的「内容包」里改）
                  </p>
                )}
                <ul className="mock-page__states">
                  {page.statesFor(pagePack).map((state) => (
                    <li key={state}>
                      <Link to={`/p/${page.key}?state=${encodeURIComponent(state)}`}>{state}</Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>

        <footer className="launch__footer">
          这个入口只在 <code>pnpm dev:mock</code> 下提供，正式构建不包含 mock 文件。
        </footer>
      </div>
    </main>
  );
}
