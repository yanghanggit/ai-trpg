/**
 * actor 回合的非动作工具名：查询、写认知与终结。
 *
 * 动作工具名在 `actions/tool-names.ts`。提示词、工具表与错误文案都引用这里，
 * 不给模型看的地方写死名字，改名就会漏掉调用点。
 */
export const ACTOR_TOOL_NAMES = {
  lookStage: "look_stage",
  getSelf: "get_self",
  getSelfDetail: "get_self_detail",
  getVisitedStages: "get_visited_stages",
  query: "query",
  recallSelf: "recall_self",
  recallRoute: "recall_route",
  recognizeIdentity: "recognize_identity",
  finishTurn: "finish_actor_turn",
} as const;
