/**
 * 数值口径：纯函数，不读库、不写库、不调模型。
 *
 * `effective` 聚合现值，`combat` 换算，`ordering` 排顺位，`rules` 是规则表。
 * 动作结算归 `../settlement`，计划与事务归 `../settle-plan`。
 */
export * from "./combat";
export * from "./effective";
export * from "./ordering";
export * from "./readout";
export * from "./rules";
