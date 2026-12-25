import {
  NAME_KIND_LABELS,
  type NameAudit,
  type NameCollision,
  type NameDuplicate,
  type NameEntry,
} from "./types";

/** 名字按定义全局唯一；同一份定义的多个实例可同名；道具名不能遮蔽全局名。 */
export function auditEntityNames(entries: readonly NameEntry[]): NameAudit {
  const groups = new Map<string, NameEntry[]>();
  for (const item of entries) {
    groups.set(item.normalizedName, [...(groups.get(item.normalizedName) ?? []), item]);
  }

  const collisions: NameCollision[] = [];
  const allowed: NameDuplicate[] = [];

  for (const [normalizedName, group] of groups) {
    if (group.length < 2) {
      continue;
    }
    const first = group[0];
    if (!first) {
      continue;
    }
    const global = group.filter((item) => item.scope === "global");
    const items = group.filter((item) => item.scope !== "global");

    if (global.length > 0) {
      if (items.length > 0) {
        collisions.push({
          normalizedName,
          name: first.name,
          reason: "item-vs-global",
          entries: group,
        });
        continue;
      }
      const definition = global[0];
      if (definition && global.every((item) => sameDefinition(item, definition))) {
        allowed.push({
          normalizedName,
          name: first.name,
          reason: "same-definition",
          entries: group,
        });
      } else {
        collisions.push({ normalizedName, name: first.name, reason: "global", entries: group });
      }
      continue;
    }

    const definition = items[0];
    if (definition && items.every((item) => sameDefinition(item, definition))) {
      allowed.push({ normalizedName, name: first.name, reason: "same-definition", entries: group });
    } else {
      collisions.push({ normalizedName, name: first.name, reason: "global", entries: group });
    }
  }

  collisions.sort((a, b) => a.normalizedName.localeCompare(b.normalizedName));
  allowed.sort((a, b) => a.normalizedName.localeCompare(b.normalizedName));
  return { entries: [...entries], collisions, allowed };
}

function sameDefinition(a: NameEntry, b: NameEntry): boolean {
  return a.kind === b.kind && a.definitionKey === b.definitionKey;
}

/** 冲突转成一句给人读的话。 */
export function formatNameCollision(collision: NameCollision): string {
  const kinds = [...new Set(collision.entries.map((item) => item.kind))];
  const labels = kinds.map((kind) => NAME_KIND_LABELS[kind]).join(" / ");
  const reason =
    collision.reason === "item-vs-global"
      ? "；道具名不能与角色、舞台、世界、词缀或状态效果同名"
      : "";
  return `名字重复: ${collision.name}（${labels}）${reason}`;
}
