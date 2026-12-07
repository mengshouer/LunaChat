import { describe, expect, it } from "vitest";
import type { Message } from "./db";
import { textBlocks } from "./content-blocks";
import { createTokenUsage } from "./llm/types";
import {
  buildSummarizationPrompt,
  estimateContextTokens,
  estimateMessageTokens,
  estimateTextTokens,
  effectiveCompactThresholdTokens,
  parseCompactCommand,
  prepareCompaction,
  serializeConversation,
  shouldAutoCompact,
  transcriptTokenBudget,
} from "./compaction";

function msg(
  partial: Partial<Omit<Message, "content">> & { id: string; content?: string },
): Message {
  const { content: rawContent, ...rest } = partial;
  return {
    threadId: "t1",
    role: "user",
    content: textBlocks(rawContent ?? ""),
    createdAt: 1,
    ...rest,
  };
}

describe("parseCompactCommand", () => {
  it("parses bare /compact", () => {
    expect(parseCompactCommand("/compact")).toEqual({ isCompact: true });
    expect(parseCompactCommand("  /compact  ")).toEqual({ isCompact: true });
  });

  it("parses /compact with custom instructions", () => {
    expect(parseCompactCommand("/compact keep all SQL queries")).toEqual({
      isCompact: true,
      customInstructions: "keep all SQL queries",
    });
  });

  it("ignores non-compact inputs and prefixes like /compacting", () => {
    expect(parseCompactCommand("hello")).toEqual({ isCompact: false });
    expect(parseCompactCommand("/compacting")).toEqual({ isCompact: false });
  });
});

describe("token estimation", () => {
  it("estimates ASCII and CJK text tokens", () => {
    expect(estimateTextTokens("")).toBe(0);
    expect(estimateTextTokens("abcd".repeat(10))).toBe(10);
    expect(estimateTextTokens("你好世界")).toBeGreaterThanOrEqual(2);
  });

  it("uses provider usage after latest compaction when available", () => {
    const path: Message[] = [
      msg({ id: "u1", role: "user", content: "hello", createdAt: 1 }),
      msg({
        id: "a1",
        role: "assistant",
        content: "world",
        createdAt: 2,
        usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
      }),
      msg({ id: "u2", role: "user", content: "abcd".repeat(10), createdAt: 3 }),
    ];

    expect(estimateContextTokens(path)).toBe(150 + 10);
  });

  it("ignores stale usage recorded before a compaction node even with identical timestamps", () => {
    const path: Message[] = [
      msg({ id: "u1", role: "user", content: "old", createdAt: 100 }),
      msg({
        id: "a1",
        role: "assistant",
        content: "old reply",
        createdAt: 100,
        usage: { totalTokens: 90000 },
      }),
      msg({
        id: "c1",
        role: "assistant",
        content: "",
        createdAt: 100,
        compaction: {
          summary: "short summary",
          firstKeptMessageId: "u1",
          tokensBefore: 90000,
          source: "auto",
        },
      }),
    ];

    // Should estimate from summary + kept messages heuristically, not 90000
    expect(estimateContextTokens(path)).toBeLessThan(1000);
  });

  it("ignores zero or negative placeholder token usage from providers", () => {
    expect(createTokenUsage(0, 0, 0)).toBeUndefined();
    expect(createTokenUsage(-1, 0)).toBeUndefined();
    expect(createTokenUsage(120, 30)).toEqual({
      inputTokens: 120,
      outputTokens: 30,
      totalTokens: 150,
    });
  });
});

describe("compaction budgets and serialization", () => {
  it("uses a profile context window when calculating the trigger", () => {
    expect(
      effectiveCompactThresholdTokens({
        contextWindow: 100_000,
        compactThresholdPercent: 80,
        compactThreshold: 10_000,
      }),
    ).toBe(80_000);
    expect(
      effectiveCompactThresholdTokens({
        contextWindow: undefined,
        compactThresholdPercent: 80,
        compactThreshold: 10_000,
      }),
    ).toBe(10_000);
  });

  it("reserves summary output and prior summary from the transcript budget", () => {
    const budget = transcriptTokenBudget(32_000, {
      maxOutputTokens: 4_000,
      previousSummary: "previous summary",
    });
    expect(budget).toBeLessThan(32_000);
    expect(budget).toBeGreaterThan(256);
  });

  it("refuses a summary budget exhausted by instructions or an existing summary", () => {
    for (const field of ["customInstructions", "previousSummary"] as const) {
      expect(
        transcriptTokenBudget(4096, {
          maxOutputTokens: 512,
          [field]: "x".repeat(20_000),
        }),
      ).toBe(0);
    }
    expect(
      prepareCompaction(
        [
          msg({ id: "u1", content: "question" }),
          msg({ id: "a1", role: "assistant", content: "answer" }),
        ],
        {
          mode: "manual",
          contextWindow: 4096,
          customInstructions: "x".repeat(20_000),
        },
      ),
    ).toBeNull();
  });

  it("never serializes an oversized first turn through an explicit budget", () => {
    expect(
      serializeConversation(
        [
          msg({ id: "u1", content: "abcd".repeat(100) }),
          msg({ id: "a1", role: "assistant", content: "answer" }),
        ],
        { maxTokens: 20 },
      ),
    ).toBe("");
  });

  it("omits reasoningContent, replaces images with placeholders, and truncates long tool outputs", () => {
    const longOutput = "x".repeat(2500);
    const serialized = serializeConversation([
      msg({
        id: "u1",
        role: "user",
        content: "Check this image",
        attachments: [
          {
            id: "img1",
            kind: "image",
            name: "diagram.png",
            url: "data:image/png;base64,AAA",
            mimeType: "image/png",
          },
        ],
      }),
      msg({
        id: "a1",
        role: "assistant",
        content: "Searching...",
        reasoningContent: "secret internal chain of thought",
        toolCalls: [{ id: "tc1", name: "net_search", args: { query: "test" } }],
      }),
      msg({
        id: "t1",
        role: "tool",
        toolCallId: "tc1",
        name: "net_search",
        content: longOutput,
      }),
    ]);

    expect(serialized).toContain(
      "[User]: Check this image\n[Attached image: diagram.png]",
    );
    expect(serialized).not.toContain("secret internal chain of thought");
    expect(serialized).toContain("[Assistant tool calls]: net_search");
    expect(serialized).toContain("[...500 characters truncated]");
  });
});

describe("prepareCompaction", () => {
  it("does not include deferred turns outside the summary input budget", () => {
    const turnText = "abcd".repeat(1_000);
    const path = [
      msg({ id: "u1", role: "user", content: turnText }),
      msg({ id: "a1", role: "assistant", content: turnText }),
      msg({ id: "u2", role: "user", content: `deferred question ${turnText}` }),
      msg({
        id: "a2",
        role: "assistant",
        content: `deferred answer ${turnText}`,
      }),
      msg({ id: "u3", role: "user", content: "recent" }),
      msg({ id: "a3", role: "assistant", content: "recent answer" }),
    ];

    const plan = prepareCompaction(path, {
      mode: "auto",
      contextWindow: 4_096,
      keepRecentTokens: 100,
      compactionMaxOutputTokens: 512,
    });

    expect(plan).not.toBeNull();
    expect(plan?.messagesToSummarize.map((item) => item.id)).toEqual([
      "u1",
      "a1",
    ]);
    expect(plan?.firstKeptMessageId).toBe("u2");
    expect(
      estimateTextTokens(serializeConversation(plan!.messagesToSummarize)),
    ).toBeLessThanOrEqual(plan!.transcriptTokenBudget);
    const prompt = buildSummarizationPrompt(plan!);
    expect(prompt).not.toContain("deferred question");
    expect(prompt).not.toContain("deferred answer");
    expect(prompt).not.toContain("recent answer");
  });

  it("returns null when the oldest complete turn exceeds the summary input budget", () => {
    const turnText = "abcd".repeat(2_000);
    const path = [
      msg({ id: "u1", role: "user", content: turnText }),
      msg({ id: "a1", role: "assistant", content: turnText }),
      msg({ id: "u2", role: "user", content: "recent" }),
      msg({ id: "a2", role: "assistant", content: "recent answer" }),
    ];

    expect(
      prepareCompaction(path, {
        mode: "auto",
        contextWindow: 4_096,
        keepRecentTokens: 100,
        compactionMaxOutputTokens: 512,
      }),
    ).toBeNull();
  });

  it("bounds default recent retention by the configured context window", () => {
    const path = Array.from({ length: 6 }, (_, i) => [
      msg({ id: `u${i}`, content: "abcd".repeat(250) }),
      msg({ id: `a${i}`, role: "assistant", content: "abcd".repeat(250) }),
    ]).flat();
    const plan = prepareCompaction(path, { mode: "auto", contextWindow: 4096 });
    expect(plan).not.toBeNull();
    expect(plan!.messagesToSummarize.length).toBeGreaterThan(2);
    expect(
      estimateTextTokens(serializeConversation(plan!.messagesToSummarize)),
    ).toBeLessThanOrEqual(plan!.transcriptTokenBudget);
  });

  it("keeps assistant tool carriers and their results in the same turn", () => {
    const path = [
      msg({ id: "u1", content: "Search the docs" }),
      msg({
        id: "a1",
        role: "assistant",
        toolCalls: [{ id: "call1", name: "search", args: {} }],
      }),
      msg({
        id: "t1",
        role: "tool",
        toolCallId: "call1",
        name: "search",
        content: "Result",
      }),
      msg({ id: "a2", role: "assistant", content: "Answer" }),
      msg({ id: "u2", content: "Recent question" }),
      msg({ id: "a3", role: "assistant", content: "Recent answer" }),
    ];
    const plan = prepareCompaction(path, { mode: "manual" });
    expect(plan!.messagesToSummarize.map((item) => item.id)).toEqual([
      "u1",
      "a1",
      "t1",
      "a2",
    ]);
    expect(plan!.firstKeptMessageId).toBe("u2");
  });

  it("manual compaction keeps the most recent complete turn raw", () => {
    const path = [
      msg({ id: "u1", role: "user", content: "question 1" }),
      msg({ id: "a1", role: "assistant", content: "answer 1" }),
      msg({ id: "u2", role: "user", content: "question 2" }),
      msg({ id: "a2", role: "assistant", content: "answer 2" }),
    ];

    const plan = prepareCompaction(path, {
      mode: "manual",
      customInstructions: "focus on question 2",
    });

    expect(plan).not.toBeNull();
    expect(plan?.firstKeptMessageId).toBe("u2");
    expect(plan?.messagesToSummarize.map((m) => m.id)).toEqual(["u1", "a1"]);
    expect(plan?.customInstructions).toBe("focus on question 2");
  });

  it("auto compaction keeps recent turns within budget and summarizes older turns", () => {
    const turnText = "abcd".repeat(100); // 100 tokens per message
    const path = [
      msg({ id: "u1", role: "user", content: turnText }),
      msg({ id: "a1", role: "assistant", content: turnText }),
      msg({ id: "u2", role: "user", content: turnText }),
      msg({ id: "a2", role: "assistant", content: turnText }),
      msg({ id: "u3", role: "user", content: turnText }),
      msg({ id: "a3", role: "assistant", content: turnText }),
    ];

    // Each turn is 200 tokens. Keep budget 250 should keep turn 3 (u3, a3) and summarize turns 1 & 2.
    const plan = prepareCompaction(path, {
      mode: "auto",
      keepRecentTokens: 250,
    });

    expect(plan).not.toBeNull();
    expect(plan?.firstKeptMessageId).toBe("u3");
    expect(plan?.messagesToSummarize.map((m) => m.id)).toEqual([
      "u1",
      "a1",
      "u2",
      "a2",
    ]);
  });

  it("iterative compaction incorporates previousSummary and starts from previous firstKeptMessageId", () => {
    const path = [
      msg({ id: "u1", role: "user", content: "very old" }),
      msg({ id: "a1", role: "assistant", content: "very old answer" }),
      msg({ id: "u2", role: "user", content: "kept from c1" }),
      msg({ id: "a2", role: "assistant", content: "kept answer from c1" }),
      msg({
        id: "c1",
        role: "assistant",
        name: "compaction",
        content: "summary v1",
        compaction: {
          summary: "summary v1",
          firstKeptMessageId: "u2",
          tokensBefore: 5000,
          source: "auto",
        },
      }),
      msg({ id: "u3", role: "user", content: "new after c1" }),
      msg({ id: "a3", role: "assistant", content: "new answer after c1" }),
    ];

    const plan = prepareCompaction(path, { mode: "manual" });
    expect(plan).not.toBeNull();
    expect(plan?.previousSummary).toBe("summary v1");
    expect(plan?.messagesToSummarize.map((m) => m.id)).toEqual(["u2", "a2"]);

    const prompt = buildSummarizationPrompt(plan!);
    expect(prompt).toContain(
      "<previous-summary>\nsummary v1\n</previous-summary>",
    );
    expect(prompt).toContain("kept from c1");
    expect(prompt).not.toContain("very old");
  });

  it("returns null when the latest node on path is already a compaction checkpoint", () => {
    const path = [
      msg({ id: "u1", role: "user", content: "q1" }),
      msg({
        id: "c1",
        role: "assistant",
        content: "",
        compaction: {
          summary: "summary v1",
          firstKeptMessageId: null,
          tokensBefore: 100,
          source: "manual",
        },
      }),
    ];

    expect(
      prepareCompaction(path, {
        mode: "manual",
        customInstructions: "refine",
      }),
    ).toBeNull();
  });

  it("shouldAutoCompact respects autoCompactEnabled and threshold", () => {
    const path = [
      msg({
        id: "u1",
        role: "user",
        content: "hi",
        createdAt: 1,
      }),
      msg({
        id: "a1",
        role: "assistant",
        content: "hello",
        createdAt: 2,
        usage: { totalTokens: 85000 },
      }),
    ];

    expect(
      shouldAutoCompact(path, {
        autoCompactEnabled: true,
        compactThreshold: 80000,
      }),
    ).toBe(true);
    expect(
      shouldAutoCompact(path, {
        autoCompactEnabled: false,
        compactThreshold: 80000,
      }),
    ).toBe(false);
    expect(
      shouldAutoCompact(path, {
        autoCompactEnabled: true,
        compactThreshold: 100000,
      }),
    ).toBe(false);
    expect(estimateMessageTokens(path[0])).toBeGreaterThan(0);
  });
});
