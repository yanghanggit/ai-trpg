import { Link, useParams, useSearchParams } from "react-router";
import { mockPages } from "./mockPages";

/**
 * `/p/:key?state=`：按深链接渲染一屏。
 *
 * 剧本写在页面里，不写在链接里：局内页按剧本各成一页，想看哪一局就进哪一页的深链接。
 *
 * 这里不叠任何 mock 自己的东西：页面组件、路由壳、样式都与正式端口一致，
 * 差别只有「数据来自 fixture」。换状态回目录走。
 */
export default function Host() {
  const { key = "" } = useParams();
  const [search] = useSearchParams();

  const page = mockPages.find((entry) => entry.key === key);
  if (page === undefined) {
    return <Problem text={`没有这个页面：${key || "(空)"}`} />;
  }

  const state = search.get("state") ?? page.states[0]?.name ?? "";
  if (!page.states.some((entry) => entry.name === state)) {
    return (
      <Problem
        text={`${page.key} 没有状态「${state}」，可选：${page.states.map((entry) => entry.name).join(" / ")}`}
      />
    );
  }

  return page.renderFixture(state);
}

/** 深链接写错时的出口：一句话 + 回目录。 */
function Problem({ text }: { text: string }) {
  return (
    <main className="launch">
      <div className="launch__inner">
        <p className="form-error" role="alert">
          {text}
        </p>
        <p>
          <Link to="/">返回目录</Link>
        </p>
      </div>
    </main>
  );
}
