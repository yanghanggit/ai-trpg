import type { StageState } from "../kernel/actor-state";
import { viewerItemOf } from "./project";
import type { ViewerAnchor } from "./types";

/** 锚点的世界面投影；只承载交互点自身与挂载道具。 */
export function viewerAnchors(stage: Pick<StageState, "anchors">): ViewerAnchor[] {
  return stage.anchors.map((anchor) => ({
    key: anchor.key,
    name: anchor.name,
    look: anchor.look,
    ...(anchor.situation === undefined ? {} : { situation: anchor.situation }),
    items: anchor.items.map(viewerItemOf),
  }));
}
