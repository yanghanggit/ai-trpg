import { Link } from "react-router";
import { pages } from "../pages/registry";
import { mockPages } from "./mockPages";

/**
 * `/`：一屏 × 状态的目录，每条链接直达某一屏的某一种样子。
 *
 * 这是 mock 里唯一的路口：页面上没有切换器，看别的状态就往回走。这样渲染出去的那一屏
 * 与正式端逐像素相同，截图可以直接当验收。
 *
 * 一屏只演一件事：入口是入口，局内按剧本各占一屏。所以目录里没有「当前剧本」——
 * 想看哪一局就点哪一屏。
 */
export default function MockIndex() {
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
            const path = pages.find((entry) => entry.key === page.page)?.path;
            return (
              <section key={page.key} className="panel mock-page">
                <h2>
                  {page.title}
                  {path === undefined ? null : <code className="mock-page__path">{path}</code>}
                </h2>
                {page.script === undefined ? null : (
                  <p className="mock-page__script">
                    剧本 <code>{page.script}</code>
                  </p>
                )}
                {page.note === undefined ? null : <p className="mock-page__note">{page.note}</p>}
                <ul className="mock-page__states">
                  {page.states.map((state) => (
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
