import {
  IDENTITY_KIND_LABELS,
  type IdentityAudit,
  type IdentityCollision,
  type IdentityDuplicate,
  type IdentityEntry,
} from "./types";

/** 同类型内按定义判重；同 key 同名的多个实例视为同一份定义。 */
export function auditEntityIdentities(entries: readonly IdentityEntry[]): IdentityAudit {
  const byKind = new Map<string, IdentityEntry[]>();
  for (const item of entries) {
    const bucket = byKind.get(item.kind) ?? [];
    bucket.push(item);
    byKind.set(item.kind, bucket);
  }

  const collisions: IdentityCollision[] = [];
  const allowed: IdentityDuplicate[] = [];
  const allowedGroups = new Map<string, IdentityEntry[]>();

  for (const bucket of byKind.values()) {
    const byName = new Map<string, IdentityEntry[]>();
    const byKey = new Map<string, IdentityEntry[]>();
    for (const item of bucket) {
      const scope = item.scope ?? "";
      const nameScope = `${item.kind}\u0000${scope}`;
      const nameBucket = `${nameScope}\u0000${item.normalizedName}`;
      byName.set(nameBucket, [...(byName.get(nameBucket) ?? []), item]);
      byKey.set(item.key, [...(byKey.get(item.key) ?? []), item]);
      const definition = `${item.kind}\u0000${scope}\u0000${item.key}\u0000${item.normalizedName}`;
      allowedGroups.set(definition, [...(allowedGroups.get(definition) ?? []), item]);
    }

    for (const group of byName.values()) {
      if (group.length < 2) {
        continue;
      }
      if (group.every((item) => item.key === group[0]?.key)) {
        continue;
      }
      collisions.push({
        kind: group[0]?.kind ?? "world",
        reason: "name",
        key: group[0]?.key ?? "",
        name: group[0]?.name ?? "",
        normalizedName: group[0]?.normalizedName ?? "",
        entries: group,
      });
    }

    for (const [key, group] of byKey) {
      if (group.length < 2) {
        continue;
      }
      if (group.every((item) => item.normalizedName === group[0]?.normalizedName)) {
        continue;
      }
      collisions.push({
        kind: group[0]?.kind ?? "world",
        reason: "key",
        key,
        name: group[0]?.name ?? "",
        normalizedName: group[0]?.normalizedName ?? "",
        entries: group,
      });
    }
  }

  for (const group of allowedGroups.values()) {
    if (group.length < 2) {
      continue;
    }
    const first = group[0];
    if (!first) {
      continue;
    }
    allowed.push({
      normalizedName: first.normalizedName,
      name: first.name,
      reason: "same-definition",
      entries: group,
    });
  }

  collisions.sort((a, b) =>
    a.kind === b.kind
      ? a.reason === b.reason
        ? a.name.localeCompare(b.name) || a.key.localeCompare(b.key)
        : a.reason.localeCompare(b.reason)
      : a.kind.localeCompare(b.kind),
  );
  allowed.sort((a, b) => a.normalizedName.localeCompare(b.normalizedName));
  return { entries: [...entries], collisions, allowed };
}

export function formatIdentityCollision(collision: IdentityCollision): string {
  const label = IDENTITY_KIND_LABELS[collision.kind];
  if (collision.reason === "name") {
    return `名字重复: ${collision.name}（${label}）`;
  }
  return `定义 key 与名字冲突: ${collision.key}（${label}）`;
}
