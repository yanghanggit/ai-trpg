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
 *
 * 版式是一张清单，不是一墙卡片：一块 = 一个标题（哪一屏） + 它下面那几条链接
 * （每条后面跟一句这一屏演什么）。块竖着排，往后多了就往下滚。
 *
 * 页面上只写目录本身：这是 mock 专用的入口，不必再自我说明一遍。
 */
export default function MockIndex() {
  return (
    <main className="launch mock-index">
      <div className="launch__inner">
        <header className="launch__header">
          <p className="launch__eyebrow">AI TRPG · mock</p>
          <h1>页面目录</h1>
        </header>

        <ol className="mock-blocks">
          {mockPages.map((page) => {
            const path = pages.find((entry) => entry.key === page.page)?.path;
            return (
              <li key={page.key} className="mock-block">
                <h2 className="mock-block__title">
                  {page.title}
                  {path === undefined ? null : <code className="mock-block__path">{path}</code>}
                </h2>
                {page.script === undefined ? null : (
                  <p className="mock-block__meta">
                    剧本 <code>{page.script}</code>
                  </p>
                )}
                {page.note === undefined ? null : <p className="mock-block__meta">{page.note}</p>}
                <ul className="mock-block__states">
                  {page.states.map((state) => (
                    <li key={state.name} className="mock-state">
                      <Link
                        className="mock-state__link"
                        to={`/p/${page.key}?state=${encodeURIComponent(state.name)}`}
                      >
                        {state.name}
                      </Link>
                      <span className="mock-state__note">{state.note}</span>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ol>
      </div>
    </main>
  );
}
