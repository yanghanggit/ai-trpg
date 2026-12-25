import { z } from "zod";
import { definitionKeyError } from "../kernel/definition-key";

/** 内容校验共用的小写 slug key 形状。 */
export function definitionKeySchema(what: string) {
  return z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      const error = definitionKeyError(value, what);
      if (error !== undefined) {
        ctx.addIssue({ code: "custom", message: error });
      }
    });
}
