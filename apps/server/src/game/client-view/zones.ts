import type { StageState } from "../kernel/actor-state";
import { viewerItemOf } from "./project";
import type { ViewerZone } from "./types";

/** 区域的世界面投影；只承载道具容器自身、挂载道具与可选布景。 */
export function viewerZones(stage: Pick<StageState, "zones">): ViewerZone[] {
  return stage.zones.map((zone) => ({
    key: zone.key,
    name: zone.name,
    ...(zone.situation === undefined ? {} : { situation: zone.situation }),
    items: zone.items.map(viewerItemOf),
    ...(zone.scenery === undefined ? {} : { scenery: viewerItemOf(zone.scenery) }),
  }));
}
