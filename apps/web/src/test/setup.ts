import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// dnd-kit 与 xyflow 都靠 ResizeObserver 量尺寸；jsdom 没有实现，而且永远不会通知。
// 桩子观察时回调一次：依赖「量到了」的库才会把内容画出来（xyflow 量不到就把节点藏起来）。
if (typeof globalThis.ResizeObserver === "undefined") {
  class ResizeObserverStub {
    #callback: ResizeObserverCallback;

    constructor(callback: ResizeObserverCallback) {
      this.#callback = callback;
    }

    observe(target: Element) {
      // 同步回调：测试在 render 的 act 里就拿到「量好了」，不用等下一拍。
      this.#callback([{ target } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }

    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
}

// 世界地图用 xyflow：它按 offsetWidth/offsetHeight 量节点，量不到尺寸节点就不进可访问树。
// jsdom 里这两个恒为 0，所以只给图上的节点包一个固定尺寸，别去动其它组件读到的布局。
const FLOW_NODE_SIZE = { width: 132, height: 38 };
for (const side of ["offsetWidth", "offsetHeight"] as const) {
  Object.defineProperty(HTMLElement.prototype, side, {
    configurable: true,
    get(this: HTMLElement) {
      if (!this.classList?.contains("react-flow__node")) {
        return 0;
      }
      return FLOW_NODE_SIZE[side === "offsetWidth" ? "width" : "height"];
    },
  });
}

// xyflow 量节点时读视口的缩放矩阵；jsdom 没有 DOMMatrixReadOnly。
// 只给一个「没缩放」的矩阵，节点尺寸的计算就能走下去。
if (typeof globalThis.DOMMatrixReadOnly === "undefined") {
  class DOMMatrixReadOnlyStub {
    // 库只读 `m22`（transform 里的缩放），其余字段一律不碰。
    m22 = 1;
    constructor(_transform?: string) {
      this.transform = _transform;
    }
    transform?: string;
  }
  globalThis.DOMMatrixReadOnly = DOMMatrixReadOnlyStub as unknown as typeof DOMMatrixReadOnly;
}

// 当前行变化时手牌会 scrollIntoView；jsdom 没有这个方法。
if (typeof Element.prototype.scrollIntoView === "undefined") {
  Element.prototype.scrollIntoView = () => {};
}

afterEach(() => {
  cleanup();
});
