import type { Affix } from "../kernel/types";

/** 词缀定义身份由显式 key 给出。 */
export function affixDefinitionKey(affix: Affix): string {
  return `affix:${affix.key}`;
}
