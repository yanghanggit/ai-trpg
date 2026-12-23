import type { MapEdge, MapNode } from "./mapView";

/**
 * 地图上一个地方的明细：它叫什么、舞台序号是多少、与此刻之间那条路怎样。
 *
 * 名字只是「去过之后才算认得」：没去过的舞台没有名字，只有展示占位。
 * 这里只读：走过去是一次动作提交，入口还没接上，所以不摆按钮假装能走。
 */
/**
 * 与此刻之间那条路的样子，一律站在「我」这边说。
 *
 * 「只看见这一头」不等于单向：那头的门还没见过，所以不写方向。
 */
function linkWords(link: MapEdge | null, currentId: string): string {
  if (link === null) {
    return "不挨着此刻所在";
  }
  switch (link.state) {
    case "sealed":
      return "封着——认得出，但过不去";
    case "both":
      return "通着，两头都走得通";
    case "partial":
      return "通着；那头的门还没见过";
    case "oneway":
      return link.passable === (link.a === currentId ? "a" : "b")
        ? "通着，我这边走得过去；回程封着"
        : "我这边过不去；那边的门通着，只从那边过来";
  }
}

export default function ExitPanel({ node, currentId }: { node: MapNode; currentId: string }) {
  return (
    <dl className="rows">
      <div>
        <dt>地名</dt>
        <dd>{node.name ?? "还没去过，认不出是哪"}</dd>
      </div>
      <div>
        <dt>舞台序号</dt>
        <dd>
          <code>{node.stageSeq}</code>
        </dd>
      </div>
      <div>
        <dt>与此刻</dt>
        <dd>{linkWords(node.link, currentId)}</dd>
      </div>
    </dl>
  );
}
