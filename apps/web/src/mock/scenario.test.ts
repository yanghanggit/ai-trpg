import { beforeEach, describe, expect, it } from "vitest";
import { currentPack, DEFAULT_PACK, setCurrentPack } from "./scenario";

describe("mock 的当前指向", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("没选过就是默认那一局", () => {
    expect(currentPack()).toBe(DEFAULT_PACK);
  });

  it("入口选过之后，目录与局内都读这一局", () => {
    setCurrentPack("dark-fantasy:bell-monastery");

    expect(currentPack()).toBe("dark-fantasy:bell-monastery");
  });
});
