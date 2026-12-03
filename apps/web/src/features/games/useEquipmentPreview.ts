import type { components, PlayerAction } from "@ai-trpg/api-client";
import { unwrap } from "@ai-trpg/api-client";
import { useMutation } from "@tanstack/react-query";
import { api } from "../../api/client";

/** 契约里的换装预览，与投影同源。 */
export type EquipmentPreview = components["schemas"]["EquipmentPreview"];

/** 整份目标布局：没给的槽表示空着。 */
export type EquipmentSlots = Extract<PlayerAction, { kind: "wear" }>["slots"];

/** 试穿：让服务端算一份 what-if 读数（只读），提交走 `wear` 动作。 */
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
