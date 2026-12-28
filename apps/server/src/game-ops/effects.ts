/**
 * 开发期维护入口：绕过舞台回合与名字注册表，直接给一个 actor 挂状态效果，供结算流程单独走查。
 * 正式施加仍是舞台的 `apply_status_effect`；同 key 覆盖定义。
 */

import { effectStatKeysOf } from "@ai-trpg/engine/rule-slots";
import type { Database } from "../db/pool";
import { findActorByName } from "../game/actor-state/locate";
import { GameError } from "../game/errors";
import { getGameStateSlice } from "../game/game-state";
import {
  effectParticipatesInAppearance,
  type StatusEffect,
  type StatusEffectInput,
  toStatusEffect,
} from "../game/kernel/status-effects";
import { loadActorForUpdate, setActorStatusEffects } from "../game/persistence/actors";
import { appendPublicMessage } from "../game/persistence/game-messages";
import { bumpGameVersion } from "../game/persistence/games";
import type { ChatCompletionService } from "../llm/protocol";
import { refreshAppearanceForGrantedEffect } from "./appearance";

export type GrantStatusEffectOptions = {
  /** 看得见的效果挂上要重算外观；不给就只写库，外观留到下一次重算。 */
  inferenceService?: ChatCompletionService;
};

export type GrantStatusEffectResult = {
  actorName: string;
  effect: StatusEffect;
  /** 挂上之后这个 actor 身上的全部效果，按既有顺序。 */
  statusEffects: StatusEffect[];
};

export async function grantStatusEffect(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: StatusEffectInput,
  options: GrantStatusEffectOptions = {},
): Promise<GrantStatusEffectResult> {
  const state = await getGameStateSlice(db, gameRef);
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  const { actor, stage } = findActorByName(state, actorRef);
  const allowed = new Set<string>(effectStatKeysOf(state.world.gameplayRules.effectStats));
  for (const [key, value] of Object.entries(input.stats ?? {})) {
    if (value !== 0 && !allowed.has(key)) {
      throw new GameError("invalid_state", `状态效果不能调整 ${key}：不在本局白名单里`);
    }
  }
  const effect = toStatusEffect(input);

  const statusEffects = await db.transaction(async (tx) => {
    const row = await loadActorForUpdate(tx, actor.id);
    if (!row) {
      throw new GameError("not_found", `actor 不存在: ${actorRef}`);
    }
    const current = row.statusEffects.some((item) => item.key === effect.key)
      ? row.statusEffects.map((item) => (item.key === effect.key ? effect : item))
      : [...row.statusEffects, effect];
    await setActorStatusEffects(tx, actor.id, current, new Date());
    await bumpGameVersion(tx, state.game.id, new Date());
    await appendPublicMessage(tx, state.game.id, null, {
      kind: "effect_change",
      stageId: stage.id,
      targetActorId: actor.id,
      content: `调试：${actor.name}身上直接挂上了「${effect.name}」。`,
      payload: { effectKey: effect.key, effectChange: "granted" },
    });
    return current;
  });

  // 效果写进去了，别人看见的样子还停在旧的：看得见的效果补一次重算与广播。
  if (effectParticipatesInAppearance(effect) && options.inferenceService !== undefined) {
    await refreshAppearanceForGrantedEffect(db, state.game.slug, actor.name, {
      service: options.inferenceService,
    });
  }
  return { actorName: actor.name, effect, statusEffects };
}
