import { EMBEDDING_DIMENSIONS } from "@ai-trpg/embedding/constants";
import { describe, expect, it } from "vitest";
import { DeterministicEmbeddingProvider, sharedEmbeddingProvider } from "../src/rag/embeddings";
import { personalCollection, speechCollection, worldCollection } from "../src/rag/knowledge";
import { extractLexicalTerms } from "../src/rag/lexical";
import { contentHash, knowledgeBaseDocuments, speechExampleDocuments } from "../src/rag/store";

describe("rag documents", () => {
  it("normalizes content for stable hashes", () => {
    expect(contentHash("  同一段知识  ")).toBe(contentHash("同一段知识"));
    expect(contentHash("甲")).not.toBe(contentHash("乙"));
  });

  it("turns speech examples into documents with tags, actions and author order", () => {
    const documents = speechExampleDocuments(
      [{ text: "先付钱。", actions: ["say"], tags: ["要钱", "冷淡"] }, { text: "天冷了。" }],
      { source: "seed:test" },
    );
    expect(documents).toEqual([
      {
        content: "先付钱。",
        access: [],
        source: "seed:test",
        docType: "speech_example",
        metadata: { order: 0, tags: ["要钱", "冷淡"], actions: ["say"] },
      },
      {
        content: "天冷了。",
        access: [],
        source: "seed:test",
        docType: "speech_example",
        metadata: { order: 1 },
      },
    ]);
  });

  it("flattens a category map into independent documents", () => {
    const documents = knowledgeBaseDocuments(
      {
        建筑: ["钟楼在北侧。", "墓园在中庭。"],
        瘟疫: ["尸体撒石灰。"],
      },
      { source: "seed:test", docType: "lore" },
    );

    expect(documents).toHaveLength(3);
    expect(documents[0]).toMatchObject({
      content: "钟楼在北侧。",
      source: "seed:test",
      docType: "lore",
      metadata: { category: "建筑" },
    });
    expect(documents[2]?.metadata).toEqual({ category: "瘟疫" });
  });
});

describe("deterministic embedding provider", () => {
  it("returns fixed vectors for known texts", async () => {
    const alpha = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => (index === 0 ? 1 : 0));
    const beta = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => (index === 1 ? 1 : 0));
    const provider = new DeterministicEmbeddingProvider({
      vectors: { alpha, beta },
    });

    await expect(provider.embedDocuments(["alpha", "beta"])).resolves.toEqual([alpha, beta]);
    await expect(provider.embedQuery("alpha")).resolves.toEqual(alpha);
  });

  it("rejects vectors with the wrong dimension", async () => {
    const provider = new DeterministicEmbeddingProvider({
      vectors: { broken: [1, 0] },
    });
    await expect(provider.embedDocuments(["broken"])).rejects.toThrow("维度不匹配");
  });

  it("generates stable fallback vectors without a model", async () => {
    const provider = new DeterministicEmbeddingProvider();
    const first = await provider.embedQuery("同一段文字");
    const second = await provider.embedQuery("同一段文字");

    expect(first).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(first).toEqual(second);
    expect(first.some((value) => value !== 0)).toBe(true);
  });
});

describe("language-neutral lexical terms", () => {
  const shared = (query: string, document: string) => {
    const queryTerms = extractLexicalTerms(query).terms.map((entry) => entry.term);
    const documentTerms = new Set(extractLexicalTerms(document).terms.map((entry) => entry.term));
    return queryTerms.filter((term) => documentTerms.has(term)).length;
  };

  it("shares terms on relevant short facts across writing systems", () => {
    const cases = [
      ["断桥客栈 封死", "断桥客栈的楼上客房已经封死，不再接待住客。", "钟楼在墓园北侧。"],
      [
        "bridge collapsed",
        "The bridge collapsed many years ago.",
        "The bell tower stands north of the graveyard.",
      ],
      ["мост рухнул", "Мост рухнул много лет назад.", "Колокольня стоит на севере."],
      ["橋 崩れた", "古い橋は洪水で崩れた。", "鐘楼は墓園の北にある。"],
    ] as const;

    for (const [query, relevant, irrelevant] of cases) {
      expect(shared(query, relevant)).toBeGreaterThan(0);
      expect(shared(query, relevant)).toBeGreaterThan(shared(query, irrelevant));
    }
  });

  it("normalizes width and case before term extraction", () => {
    expect(shared("ＢＲＩＤＧＥ", "The bridge collapsed.")).toBeGreaterThan(0);
    expect(extractLexicalTerms("BRIDGE")).toEqual(extractLexicalTerms("bridge"));
  });

  it("returns no terms for punctuation-only text", () => {
    expect(extractLexicalTerms("！！？")).toEqual({ terms: [], length: 0 });
    expect(extractLexicalTerms("   ").terms).toEqual([]);
  });

  it("counts term frequency and document length", () => {
    const lexical = extractLexicalTerms("bridge bridge");
    expect(lexical.length).toBe(20);
    expect(lexical.terms.find((entry) => entry.term === "w:bridge")?.frequency).toBe(2);
  });
});

describe("shared embedding provider", () => {
  it("shares one HTTP provider instance across calls in the same process", () => {
    const first = sharedEmbeddingProvider();
    const second = sharedEmbeddingProvider();

    expect(first).toBe(second);
  });
});

describe("rag collections", () => {
  it("separates world, personal and speech example collections", () => {
    expect(worldCollection("inn", "inn.v1")).toBe("world:inn:inn.v1");
    expect(personalCollection("inn", "inn.v1", "wenna")).toBe("actor:inn:inn.v1:wenna");
    expect(speechCollection("inn", "inn.v1", "wenna")).toBe("actor-style:inn:inn.v1:wenna");
    expect(() => personalCollection("inn", "inn.v1", " ")).toThrow("personalCollection");
    expect(() => speechCollection("inn", "inn.v1", " ")).toThrow("speechCollection");
  });
});
