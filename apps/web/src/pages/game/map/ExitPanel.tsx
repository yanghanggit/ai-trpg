import type { MapNode } from "./mapView";

/**
 * 一个出口的明细：此刻能认出的方向、引用与通行状态。
 *
 * 这里只读：走过去是一次动作提交，入口还没接上，所以不摆按钮假装能走。
 */
export default function ExitPanel({ node }: { node: MapNode }) {
  return (
    <dl className="rows">
      <div>
        <dt>方向</dt>
        <dd>{node.name}</dd>
      </div>
      <div>
        <dt>引用</dt>
        <dd>{node.ref === null ? "—" : <code>{node.ref}</code>}</dd>
      </div>
      <div>
        <dt>通行</dt>
        <dd>{node.kind === "sealed" ? "封着——认得出，但过不去" : "通着"}</dd>
      </div>
    </dl>
  );
}
