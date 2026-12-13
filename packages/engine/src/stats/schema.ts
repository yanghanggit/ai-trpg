import { z } from "zod";
import type { StatKey } from "./index";

/** 内容校验形状：字段须与 `STAT_KEYS` 一致，省略的补 0；未知字段直接拒绝。 */
export const statsSchema = z.strictObject({
  maxHp: z.number().default(0),
  strength: z.number().default(0),
  wisdom: z.number().default(0),
  agility: z.number().default(0),
  damage: z.number().default(0),
  block: z.number().default(0),
} satisfies Record<StatKey, z.ZodDefault<z.ZodNumber>>);
