/** 死亡时可留下的一条材料。 */
export type DropMaterial = {
  key: string;
  name: string;
  look: string;
  description?: string;
  count: number;
};

/** 把材料留在这具尸体上，供他人用 `loot` 搜走。 */
export type DropMaterialsAction = {
  kind: "drop_materials";
  items: DropMaterial[];
};

/** 死亡阶段动作：只在死亡计划里执行。 */
export type DeathAction = DropMaterialsAction;

export type DeathActionKind = DeathAction["kind"];
