import assert from "node:assert/strict";
import { UNNAMED_STAGE_LABEL } from "../kernel/addressing/refs";
import type { RouteFailure, RouteQuery } from "../kernel/plan/actor";
import { findRoute, type SealedChain } from "./recall";
import type { RouteNode, RouteWorld } from "./types";

/** 路线回忆的渲染：走过的写名字，否则写未探明占位。 */

function indexStages(world: RouteWorld): Map<string, RouteNode> {
  return new Map(world.stages.map((stage) => [stage.id, stage]));
}

/** 渲染链上的舞台。 */
function renderChain(
  nodes: Map<string, RouteNode>,
  world: RouteWorld,
  path: readonly string[],
): string {
  return path
    .map((id) => {
      const node = nodes.get(id);
      assert(node, `舞台索引缺少节点: ${id}`);
      return world.visited.has(id) ? node.name : UNNAMED_STAGE_LABEL;
    })
    .join(" → ");
}

/** 封着的门写成链上的一段；`complete` 为 false 时在末尾加 `…`。 */
function renderSealedChain(
  nodes: Map<string, RouteNode>,
  world: RouteWorld,
  chain: SealedChain,
): string {
  const text = `${renderChain(nodes, world, chain.before)} →[封着]→ ${renderChain(nodes, world, chain.after)}`;
  return chain.complete ? text : `${text} …`;
}

/** 渲染一条路线或断点链。 */
export function describeRoute(world: RouteWorld, query: RouteQuery): string {
  const nodes = indexStages(world);
  const from = nodes.get(query.fromStageId);
  const to = nodes.get(query.toStageId);
  assert(from, `路线起点不存在: ${query.fromStageId}`);
  assert(to, `路线终点不存在: ${query.toStageId}`);

  const plan = findRoute(world, query);
  if (plan.kind === "here") {
    return `你就在${from.name}，不用走。`;
  }
  const title = `从${from.name}到${to.name}：`;
  if (plan.kind === "path") {
    return `${title}\n${renderChain(nodes, world, plan.path)}（${plan.path.length - 1} 步）`;
  }
  if (plan.kind === "sealed") {
    return [title, ...plan.chains.map((chain) => renderSealedChain(nodes, world, chain))].join(
      "\n",
    );
  }
  return `${title}\n没有能走通的路。`;
}

/** 寻路失败只回述输入地名与固定原因，不透露地形。 */
export function describeRouteFailure(world: RouteWorld, failure: RouteFailure): string {
  const byId = new Map(world.stages.map((stage) => [stage.id, stage]));
  const from = failure.fromStageId === undefined ? undefined : byId.get(failure.fromStageId);
  const failingFrom = failure.fromStageId === undefined;
  const ref = failingFrom ? (failure.fromStageRef ?? "") : failure.toStageRef;
  const subject = failingFrom ? "起点" : "终点";
  const detail =
    failure.reason === "ambiguous"
      ? `「${ref}」对应多个舞台，说不清是哪一个`
      : failure.reason === "empty"
        ? `没有写${subject}`
        : `没有叫「${ref}」的舞台`;
  const prefix = from ? `从${from.name}出发，` : "";
  return `${prefix}无法寻路：${detail}。`;
}
