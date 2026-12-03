/**
 * 牌库的整理规则：四个自由容器、按卡片 id 对齐。
 *
 * 这里只有纯函数：牌库是客户端的视图状态，不改引擎、不落盘。三行没有分类语义，
 * 卡片可以放到任意一行；「我」也是一张卡（`SELF_CARD_ID`），跟着一起移动。
 */

export const DECK_ROW_COUNT = 3;

/** 行号；行本身没有名字，也不绑定任何类别。 */
export const DECK_ROW_MARKS = ["I", "II", "III"] as const;

/** 「我」在牌库里的卡 id；它不来自 `viewer.items`，但和道具一样占一个位置。 */
export const SELF_CARD_ID = "__self__";

/** 拖动时行里的临时占位 id；只活在预览里，不落到 `useDeck` 的正式牌库。 */
export const DRAG_PLACEHOLDER_ID = "__drag_placeholder__";

/** 手牌这一行的 droppable id；牌库的三行用 `DECK_ROW_DROP_PREFIX`。 */
export const HAND_ROW_DROP_ID = "hand-row";

/** 手牌拖到左下角某一行按钮时的 droppable id 前缀。 */
export const HAND_ROW_DROP_PREFIX = "hand-row-";

/** 牌库只关心名字；道具与「我」都是同一层的卡。 */
export type DeckItem = { name: string };

/** 三行卡片 id；行内顺序就是玩家整理出来的顺序。 */
export type DeckRows = string[][];

function emptyRows(): DeckRows {
  return Array.from({ length: DECK_ROW_COUNT }, () => []);
}

/** 行与顺序都没变时返回 true；拖拽悬停会高频触发，用它挡掉无意义的 setState。 */
export function sameRows(a: DeckRows, b: DeckRows): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every((row, index) => {
    const other = b[index] ?? [];
    return row.length === other.length && row.every((id, at) => id === other[at]);
  });
}

/** 初始牌库：不分类，全部放进第一行；「我」排在最前。 */
export function defaultRows(items: readonly DeckItem[]): DeckRows {
  const rows = emptyRows();
  rows[0] = [SELF_CARD_ID, ...items.map((item) => item.name)];
  return rows;
}

/**
 * 投影重读之后的重新对齐。
 *
 * 保留玩家已经排好的行与顺序；消失的道具移除；新道具追加到第一行。
 * 「我」始终在牌库里：如果整理后找不到它，补回第一行最前。
 */
export function reconcile(rows: DeckRows, items: readonly DeckItem[]): DeckRows {
  const known = new Set(items.map((item) => item.name));
  const seen = new Set<string>();
  const next: DeckRows = Array.from({ length: DECK_ROW_COUNT }, (_, index) =>
    (rows[index] ?? []).filter((id) => {
      if (seen.has(id)) {
        return false;
      }
      if (id === SELF_CARD_ID || known.has(id)) {
        seen.add(id);
        return true;
      }
      return false;
    }),
  );

  const first = next[0];
  if (first === undefined) {
    return next;
  }
  if (!seen.has(SELF_CARD_ID)) {
    first.unshift(SELF_CARD_ID);
    seen.add(SELF_CARD_ID);
  }
  for (const item of items) {
    if (seen.has(item.name)) {
      continue;
    }
    seen.add(item.name);
    first.push(item.name);
  }
  return next;
}

/** 按行序展开；手牌只取其中一行，这个函数留给需要整副牌的地方。 */
export function flattenRows(rows: DeckRows): string[] {
  return rows.flat();
}

/**
 * 把一张卡移到某一行某个位置。
 *
 * `toIndex` 是**移动前**目标行里的插入位置（落在一张卡左边就是那张卡的下标，
 * 右边就是下标 + 1）；同一行里往后挪时，先移除再插入会让下标左移一位，这里
 * 统一扣掉，调用方不用自己算。
 */
export function moveCard(rows: DeckRows, name: string, toRow: number, toIndex: number): DeckRows {
  const fromRow = rows.findIndex((row) => row.includes(name));
  if (fromRow === -1) {
    return rows;
  }
  const fromIndex = rows[fromRow]?.indexOf(name) ?? -1;
  if (fromIndex === -1) {
    return rows;
  }
  const targetRow = clamp(toRow, 0, DECK_ROW_COUNT - 1);
  const next = rows.map((row) => [...row]);
  next[fromRow]?.splice(fromIndex, 1);

  let index = toIndex;
  if (fromRow === targetRow && fromIndex < toIndex) {
    index -= 1;
  }
  const target = next[targetRow] ?? [];
  next[targetRow] = insertAt(target, name, index);
  return next;
}

function insertAt(row: string[], name: string, index: number): string[] {
  const at = clamp(index, 0, row.length);
  return [...row.slice(0, at), name, ...row.slice(at)];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 按卡片中心算插入位置：拖着的卡中心落在哪两张卡的中心之间，就插到那里。
 *
 * `current` 是原来所在的插入位（行内第几张之前）；给一点回滞，避免中心压线时
 * 占位在两张卡之间来回跳。没有 `current`（跨行）时不设回滞。
 */
export function insertionIndex(
  centers: readonly number[],
  centerX: number,
  current?: number,
  hysteresis = 6,
): number {
  const at = centers.findIndex((center) => center > centerX);
  const next = at === -1 ? centers.length : at;
  if (current === undefined || next === current) {
    return next;
  }
  if (next > current) {
    const boundary = centers[next - 1];
    if (boundary !== undefined && centerX < boundary + hysteresis) {
      return current;
    }
  } else {
    const boundary = centers[next];
    if (boundary !== undefined && centerX > boundary - hysteresis) {
      return current;
    }
  }
  return next;
}

/** 行容器的 droppable id 前缀；拖到行空白处就是追加到行末。 */
export const DECK_ROW_DROP_PREFIX = "row-";

export type DeckDrop = { row: number; index: number };

/**
 * 把 dnd-kit 的 over id 翻成落点：
 * `row-n` 是行容器（追加到行末），其它就是某张卡的 id（插到它前面）。
 */
export function resolveDrop(rows: DeckRows, overId: string): DeckDrop | null {
  if (overId.startsWith(DECK_ROW_DROP_PREFIX)) {
    const row = Number(overId.slice(DECK_ROW_DROP_PREFIX.length));
    if (!Number.isInteger(row) || row < 0 || row >= DECK_ROW_COUNT) {
      return null;
    }
    return { row, index: rows[row]?.length ?? 0 };
  }
  const row = rows.findIndex((names) => names.includes(overId));
  if (row === -1) {
    return null;
  }
  return { row, index: rows[row]?.indexOf(overId) ?? 0 };
}
