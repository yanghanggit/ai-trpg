/**
 * 数值口径：全是纯函数，不读库、不写库、不调模型。
 *
 * 现值聚合（`effective`）、属性换算（`combat`）、顺位口径（`ordering`）与规则开关（`rules`）。
 * 一次命中动作怎么用这些数字归 `../settlement`；一次 actor 计划的解析与事务边界归
 * `../settle-plan`。三者的分工见 `docs/numbers.md`。
 */
export * from "./combat";
export * from "./effective";
export * from "./ordering";
export * from "./rules";
