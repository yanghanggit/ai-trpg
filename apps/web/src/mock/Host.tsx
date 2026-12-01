import { Link, useParams, useSearchParams } from "react-router";
import { mockPages } from "./mockPages";
import { currentPack } from "./scenario";

/**
 * `/p/:key?state=`：按深链接渲染一个页面在当前剧本下的某个状态。
 *
 * 剧本不写在链接里——它由 `scenario.ts` 指向，入口页的下拉改它。所以从目录点进
 * 「局内」看到的就是当前指向那一局；换剧本请回入口选内容包。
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

  const pack = page.packFor(currentPack());
  const states = page.statesFor(pack);
  const state = search.get("state") ?? states[0] ?? "";
  if (!states.includes(state)) {
    return <Problem text={`${page.key} 没有状态「${state}」，可选：${states.join(" / ")}`} />;
  }

  return page.renderFixture({ pack, state });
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
