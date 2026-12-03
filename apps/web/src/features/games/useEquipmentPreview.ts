import type { components, PlayerAction } from "@ai-trpg/api-client";
import { unwrap } from "@ai-trpg/api-client";
import { useMutation } from "@tanstack/react-query";
import { api } from "../../api/client";

/** 契约里的换装预览；读数与可用动作都跟投影同源，页面不另立一份。 */
export type EquipmentPreview = components["schemas"]["EquipmentPreview"];

/** 整份目标布局：没给的槽表示空着。与 `wear` 动作的 `slots` 是同一份形状。 */
export type EquipmentSlots = Extract<PlayerAction, { kind: "wear" }>["slots"];

/**
 * 试衣间的 what-if 读数：把整份目标布局交给服务端算一遍，不落账。
 *
 * 客户端算不出属性与可用动作（那两样是引擎派生值），所以每次试穿都要问一次；
 * 这个请求只读——不写事件、不推时钟、不跑外观推理。提交走 `wear` 动作。
 */
export function useEquipmentPreview(slug: string, actor: string) {
  return useMutation({
    mutationFn: async (slots: EquipmentSlots): Promise<EquipmentPreview> =>
      unwrap(
        await api.POST("/api/v1/games/{game}/actors/{actor}/equipment/preview", {
          params: { path: { game: slug, actor } },
          body: { slots },
        }),
      ).preview,
  });
}
