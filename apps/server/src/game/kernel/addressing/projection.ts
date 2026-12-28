import { type SignatureSeq, signatureSeqOf, UNNAMED_ACTOR_LABEL } from "./refs";

/** 按观察者渲染称呼与外观；输入解析只认 `signatureSeq`。 */

export type Address = {
  /** 可提交的签名序号；找不到主体时为 null。 */
  signatureSeq: SignatureSeq | null;
  /** 唯一可用的展示称呼；缺失或重名时为空。 */
  name?: string;
  /** 当前签名的外观；句子不内联它，需要时由 `appearanceLine` 单独成行。 */
  appearance: string;
  /** 是否为观察者自己。 */
  isSelf: boolean;
  /** 没有唯一称呼，或与自身名字冲突。 */
  unnamedOrAmbiguous: boolean;
  /** 没有唯一展示名时保留观察者的称呼；仅展示。 */
  knownName?: string;
};

/** 按 actorId 取该观察者视角下的引用。 */
export type AddressLookup = (actorId: string) => Address;

/** 构建引用所需的最小主体数据：签名与可见外观；不携带真名。 */
export type AddressSubject = {
  signatureId: string;
  signatureSeq: SignatureSeq;
  appearance: string;
};

/** 引用无法解析（对方不在本舞台）时的泛称：不可观测，也不编造外观。 */
export const UNKNOWN_LABEL = "某个不在场者";

function missingAddress(): Address {
  return {
    signatureSeq: null,
    appearance: "",
    isSelf: false,
    unnamedOrAmbiguous: true,
  };
}

/** 没有唯一称呼时的展示占位：`未命名者#seq`。 */
function unnamedLabel(address: Address): string {
  return address.signatureSeq === null
    ? UNNAMED_ACTOR_LABEL
    : `${UNNAMED_ACTOR_LABEL}#${address.signatureSeq}`;
}

/** 名单与展示写法：唯一称呼写名字，否则写未命名者#seq 与外观。 */
export function refOf(address: Address): string {
  if (address.isSelf) {
    return "你自己";
  }
  if (address.signatureSeq === null) {
    return UNKNOWN_LABEL;
  }
  const unnamed = unnamedLabel(address);
  const described =
    address.appearance.length === 0
      ? (address.name ?? unnamed)
      : address.name !== undefined
        ? `${address.name}（${address.appearance}）`
        : `${unnamed} 外观：${address.appearance}`;
  return address.knownName === undefined
    ? described
    : `${described}｜你的称呼：${address.knownName}`;
}

/** 观察者此刻的称呼：唯一称呼、保留称呼、未命名者依次后退。 */
export function nameOf(address: Address): string {
  if (address.signatureSeq === null) {
    return UNKNOWN_LABEL;
  }
  return address.name ?? address.knownName ?? UNNAMED_ACTOR_LABEL;
}

/** 句子里的称呼；自己写作「你」。 */
export function mentionOf(address: Address): string {
  if (address.isSelf) {
    return "你";
  }
  if (address.signatureSeq === null) {
    return UNKNOWN_LABEL;
  }
  return address.name ?? unnamedLabel(address);
}

/** 观察末尾的外观行；自己不出。 */
export function appearanceLine(address: Address): string | null {
  if (address.isSelf || address.appearance.length === 0) {
    return null;
  }
  return refOf(address);
}

/** 行动反馈里的称呼；自己写作「你自己」。 */
export function actionRef(address: Address): string {
  return address.isSelf ? "你自己" : mentionOf(address);
}

/** 用观察者称呼与主体表构建引用；重名记为 unnamedOrAmbiguous 并保留 knownName。 */
export function makeAddressLookup(
  names: ReadonlyMap<string, string>,
  subjects: ReadonlyMap<string, AddressSubject>,
  reservedNames: readonly string[] = [],
): AddressLookup {
  const counts = new Map<string, number>();
  for (const name of reservedNames) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  for (const subject of subjects.values()) {
    const name = names.get(subject.signatureId);
    if (name !== undefined) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }

  return (actorId) => {
    const subject = subjects.get(actorId);
    if (!subject) {
      return missingAddress();
    }
    const knownName = names.get(subject.signatureId);
    if (knownName !== undefined && counts.get(knownName) === 1) {
      return {
        signatureSeq: subject.signatureSeq,
        name: knownName,
        appearance: subject.appearance,
        isSelf: false,
        unnamedOrAmbiguous: false,
      };
    }
    return {
      signatureSeq: subject.signatureSeq,
      appearance: subject.appearance,
      isSelf: false,
      unnamedOrAmbiguous: true,
      ...(knownName === undefined ? {} : { knownName }),
    };
  };
}

type AddressActor = {
  id: string;
  concealed?: boolean;
  signature: { id: string; seq: number };
  appearance: { text: string };
};

type SignatureNameRow = {
  observerActorId: string;
  signatureId: string;
  name: string;
};

/** 一组 actor 的当前签名；未提供 observer 时保留全部，提供时去掉对方看不见的隐匿者。 */
export function subjectsOf(
  stage: { actors: readonly AddressActor[] },
  observerId?: string,
): Map<string, AddressSubject> {
  return new Map(
    stage.actors
      .filter((actor) => observerId === undefined || actor.id === observerId || !actor.concealed)
      .map((actor) => [
        actor.id,
        {
          signatureId: actor.signature.id,
          signatureSeq: signatureSeqOf(actor.signature.seq),
          appearance: actor.appearance.text,
        },
      ]),
  );
}

/** 观察者给自己与在场者拼引用所需的最小投影；不携带真名。 */
export type AddressSelf = {
  id: string;
  name: string;
  signatureSeq: SignatureSeq;
  appearance: string;
};

/** 自己的引用固定为自身真名。 */
export function withSelf(base: AddressLookup, self: AddressSelf): AddressLookup {
  return (actorId) =>
    actorId === self.id
      ? {
          signatureSeq: self.signatureSeq,
          name: self.name,
          appearance: self.appearance,
          isSelf: true,
          unnamedOrAmbiguous: false,
        }
      : base(actorId);
}

/** 状态快照的「观察者 → 签名 id → 称呼」缓存索引。 */
const nameIndexCache = new WeakMap<object, Map<string, Map<string, string>>>();

const EMPTY_NAMES: ReadonlyMap<string, string> = new Map();

function nameIndex(state: {
  signatureNames: readonly SignatureNameRow[];
}): Map<string, Map<string, string>> {
  const cached = nameIndexCache.get(state);
  if (cached) {
    return cached;
  }
  const index = new Map<string, Map<string, string>>();
  for (const row of state.signatureNames) {
    const names = index.get(row.observerActorId);
    if (names) {
      names.set(row.signatureId, row.name);
    } else {
      index.set(row.observerActorId, new Map([[row.signatureId, row.name]]));
    }
  }
  nameIndexCache.set(state, index);
  return index;
}

function signatureNamesOf(
  state: { signatureNames: readonly SignatureNameRow[] },
  observerActorId: string,
): ReadonlyMap<string, string> {
  return nameIndex(state).get(observerActorId) ?? EMPTY_NAMES;
}

/** actor 视角的引用表：主体去掉观察者看不见的隐匿者。 */
export function addressLookupFor(
  state: { signatureNames: readonly SignatureNameRow[] },
  observer: {
    id: string;
    name: string;
    appearance: { text: string };
    signature: { seq: number };
  },
  stage: { actors: readonly AddressActor[] },
): AddressLookup {
  return withSelf(
    makeAddressLookup(signatureNamesOf(state, observer.id), subjectsOf(stage, observer.id), [
      observer.name,
    ]),
    {
      id: observer.id,
      name: observer.name,
      signatureSeq: signatureSeqOf(observer.signature.seq),
      appearance: observer.appearance.text,
    },
  );
}
