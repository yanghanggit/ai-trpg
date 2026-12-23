import { GameError } from "../../errors";
import { createNameMatcher } from "./name-match";
import { type AddressLookup, appearanceLine, mentionOf, UNKNOWN_LABEL } from "./projection";

/** 世界面文本守卫：拦截角色名与尚未打通的舞台名。 */

export type TextLeakCode = "actor_name" | "stage_name";

export type TextLeak = {
  code: TextLeakCode;
  token: string;
};

export type TextLeakOptions = {
  /** 为 false 时不查角色名，适合“名字本身合法”的 god-view 文本。 */
  actorNames?: boolean;
};

/** 找出文本中的角色名。 */
export function findTextLeaks(
  text: string,
  actorNames: readonly string[] = [],
  options: TextLeakOptions = {},
): TextLeak[] {
  const found = new Map<string, TextLeak>();
  const add = (code: TextLeakCode, token: string): void => {
    found.set(`${code}:${token}`, { code, token });
  };
  if (options.actorNames !== false) {
    const matcher = createNameMatcher(text);
    for (const name of actorNames) {
      if (name.length > 0 && matcher.find(name).length > 0) {
        add("actor_name", name);
      }
    }
  }
  return [...found.values()];
}

/** 找出不属于可见集合的舞台名。 */
export function findStageNameLeaks(
  text: string,
  stageNames: readonly string[],
  allowed: ReadonlySet<string>,
): TextLeak[] {
  const matcher = createNameMatcher(text);
  return stageNames
    .filter((name) => name.length > 0 && !allowed.has(name) && matcher.find(name).length > 0)
    .map((name) => ({ code: "stage_name" as const, token: name }));
}

/** 世界面文本写入守卫。 */
export function assertWorldFaceText(
  text: string,
  actorNames: readonly string[],
  label: string,
): void {
  const leaks = findTextLeaks(text, actorNames);
  if (leaks.length > 0) {
    throw new GameError(
      "invalid_action",
      `${label} 不能包含角色名: ${leaks.map((leak) => leak.token).join("、")}`,
    );
  }
}

/** 舞台侧写入守卫：同时拦截角色名与不可见舞台名。 */
export function assertStageFacingText(
  text: string,
  input: {
    actorNames: readonly string[];
    stageNames: readonly string[];
    visibleStageNames: ReadonlySet<string>;
    label: string;
  },
): void {
  const leaks = [
    ...findTextLeaks(text, input.actorNames),
    ...findStageNameLeaks(text, input.stageNames, input.visibleStageNames),
  ];
  if (leaks.length > 0) {
    throw new GameError(
      "invalid_action",
      `${input.label} 不能包含角色名或尚未打通的舞台名: ${leaks
        .map((leak) => leak.token)
        .join("、")}`,
    );
  }
}

export type SanitizableActor = {
  id: string;
  name: string;
  signature?: { seq: number };
};

/** 将世界面文本脱敏成观察者版本：替换角色名，并为未命名者追加外观行。 */
export function sanitizeActorFacingText(
  text: string,
  stageActors: readonly SanitizableActor[],
  address: AddressLookup,
  otherActorNames: readonly string[] = [],
): string {
  const entries = stageActors.map((actor) => ({ actor, resolved: address(actor.id) }));
  const byName = new Map(entries.map((entry) => [entry.actor.name, entry]));
  const appearances: string[] = [];

  const shown = (entry: (typeof entries)[number]): string => {
    const resolved = entry.resolved;
    if (resolved.unnamedOrAmbiguous && resolved.signatureSeq !== null) {
      const line = appearanceLine(resolved);
      if (line !== null) {
        appearances.push(line);
      }
    }
    return mentionOf(resolved);
  };

  const names = [...new Set([...byName.keys(), ...otherActorNames])].filter(
    (name) => name.length > 0,
  );
  if (names.length === 0) {
    return text;
  }

  const matcher = createNameMatcher(text);
  const matches = names
    .flatMap((name, order) => matcher.find(name).map((range) => ({ ...range, name, order })))
    .sort((a, b) => a.start - b.start || b.end - a.end || a.order - b.order);
  const pieces: string[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (match.start < cursor) {
      continue;
    }
    pieces.push(text.slice(cursor, match.start));
    const entry = byName.get(match.name);
    pieces.push(entry ? shown(entry) : UNKNOWN_LABEL);
    cursor = match.end;
  }
  pieces.push(text.slice(cursor));
  const sanitized = pieces.join("");

  const unique = [...new Set(appearances)];
  return unique.length === 0 ? sanitized : `${sanitized}\n\n${unique.join("\n")}`;
}
