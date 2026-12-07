import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderType } from "./llm/types";
import { textBlocks } from "./content-blocks";
import {
  generateCompactionSummary,
  prepareCompaction,
  SUMMARIZATION_SYSTEM_PROMPT,
} from "./compaction";

const plan = prepareCompaction(
  [
    {
      id: "u1",
      threadId: "t1",
      role: "user",
      content: textBlocks("Question"),
      createdAt: 1,
    },
    {
      id: "a1",
      threadId: "t1",
      role: "assistant",
      content: textBlocks("Answer"),
      createdAt: 2,
    },
  ],
  { mode: "manual", contextWindow: 4096, compactionMaxOutputTokens: 512 },
)!;

function sse(...events: unknown[]): Response {
  return new Response(
    events
      .map(
        (event) =>
          `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`,
      )
      .join(""),
    {
      headers: { "Content-Type": "text/event-stream" },
    },
  );
}

function config(provider: ProviderType) {
  return {
    provider,
    baseUrl: "https://fixture.invalid",
    apiKey: "",
    model: "fixture",
    requestMode: "client" as const,
    responseStore: false,
    responseBuiltinTools: { web_search: true },
    anthropicBuiltinTools: { web_search: true },
    reasoningEffort: "high" as const,
  };
}

const textEvents: Record<ProviderType, object> = {
  openai: { choices: [{ delta: { content: "Complete summary" } }] },
  anthropic: {
    type: "content_block_delta",
    delta: { type: "text_delta", text: "Complete summary" },
  },
  "openai-responses": {
    type: "response.output_text.delta",
    delta: "Complete summary",
  },
};

const successfulEvents: Record<ProviderType, object[]> = {
  openai: [{ choices: [{ delta: {}, finish_reason: "stop" }] }],
  anthropic: [
    { type: "message_delta", delta: { stop_reason: "end_turn" } },
    { type: "message_stop" },
  ],
  "openai-responses": [
    { type: "response.completed", response: { status: "completed" } },
  ],
};

const providers = ["openai", "anthropic", "openai-responses"] as const;

afterEach(() => vi.unstubAllGlobals());

describe("summary provider completion validation", () => {
  it.each(providers)(
    "accepts successful %s summaries and preserves storage preferences",
    async (provider) => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          sse(textEvents[provider], ...successfulEvents[provider]),
        );
      vi.stubGlobal("fetch", fetchMock);

      await expect(
        generateCompactionSummary(config(provider), plan),
      ).resolves.toBe("Complete summary");

      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body.tools).toBeUndefined();
      expect(body.reasoning).toBeUndefined();
      expect(body.reasoning_effort).toBeUndefined();
      if (provider === "openai-responses") {
        expect(body.store).toBe(false);
        expect(body.max_output_tokens).toBe(512);
        expect(body.instructions).toBe(SUMMARIZATION_SYSTEM_PROMPT);
      } else {
        expect(body.max_tokens).toBe(512);
      }
    },
  );

  it.each([
    ["openai", { choices: [{ delta: {}, finish_reason: "length" }] }],
    [
      "anthropic",
      { type: "message_delta", delta: { stop_reason: "max_tokens" } },
    ],
    [
      "anthropic",
      {
        type: "message_delta",
        delta: { stop_reason: "model_context_window_exceeded" },
      },
    ],
    [
      "openai-responses",
      {
        type: "response.incomplete",
        response: { incomplete_details: { reason: "max_output_tokens" } },
      },
    ],
  ] as const)("rejects truncated %s output", async (provider, terminal) => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          sse(textEvents[provider], terminal, { type: "message_stop" }),
        ),
    );
    await expect(
      generateCompactionSummary(config(provider), plan),
    ).rejects.toThrow("did not complete successfully");
  });

  it.each(providers)("rejects unterminated %s output", async (provider) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(sse(textEvents[provider], "[DONE]")),
    );
    await expect(
      generateCompactionSummary(config(provider), plan),
    ).rejects.toThrow("without a completion event");
  });

  it.each(providers)(
    "propagates %s in-stream errors after partial text",
    async (provider) => {
      const error = {
        code: "context_length_exceeded",
        message: "maximum context length exceeded",
      };
      const event =
        provider === "openai" ? { error } : { type: "error", error };
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(sse(textEvents[provider], event)),
      );
      await expect(
        generateCompactionSummary(config(provider), plan),
      ).rejects.toThrow("context_length_exceeded");
    },
  );

  it("propagates failed Responses events", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          sse(textEvents["openai-responses"], {
            type: "response.failed",
            response: { error: { message: "provider failed" } },
          }),
        ),
    );
    await expect(
      generateCompactionSummary(config("openai-responses"), plan),
    ).rejects.toThrow("provider failed");
  });

  it.each(providers)(
    "rejects %s tool calls even when the response reports completion",
    async (provider) => {
      const events: Record<ProviderType, object[]> = {
        openai: [
          {
            choices: [{
              delta: {
                tool_calls: [{
                  index: 0,
                  id: "call1",
                  function: { name: "search", arguments: "{}" },
                }],
              },
              finish_reason: "tool_calls",
            }],
          },
        ],
        anthropic: [
          {
            type: "content_block_start",
            index: 0,
            content_block: {
              type: "tool_use", id: "call1", name: "search", input: {},
            },
          },
          { type: "content_block_stop", index: 0 },
          { type: "message_delta", delta: { stop_reason: "tool_use" } },
          { type: "message_stop" },
        ],
        "openai-responses": [
          {
            type: "response.output_item.added",
            item: {
              type: "function_call",
              id: "fc1",
              call_id: "call1",
              name: "search",
            },
          },
          {
            type: "response.function_call_arguments.done",
            item_id: "fc1",
            arguments: "{}",
          },
          ...successfulEvents["openai-responses"],
        ],
      };
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(sse(textEvents[provider], ...events[provider])),
      );
      await expect(
        generateCompactionSummary(config(provider), plan),
      ).rejects.toThrow("did not complete successfully");
    },
  );

  it.each(["openai", "anthropic"] as const)(
    "rejects %s summaries with tool handoff status but no tool calls",
    async (provider) => {
      const terminal = provider === "openai"
        ? [{ choices: [{ delta: {}, finish_reason: "tool_calls" }] }]
        : [
            { type: "message_delta", delta: { stop_reason: "tool_use" } },
            { type: "message_stop" },
          ];
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(sse(textEvents[provider], ...terminal)),
      );
      await expect(
        generateCompactionSummary(config(provider), plan),
      ).rejects.toThrow("did not complete successfully");
    },
  );

  it("rejects empty completed summaries", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(sse(...successfulEvents.openai)),
    );
    await expect(
      generateCompactionSummary(config("openai"), plan),
    ).rejects.toThrow("empty summary");
  });

  it("refuses an over-budget prompt without sending a request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      generateCompactionSummary(config("openai"), {
        ...plan,
        customInstructions: "x".repeat(20_000),
      }),
    ).rejects.toThrow("exceeds the model context window");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a summary when the operation is aborted before completion", async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => {
        controller.abort();
        return sse(textEvents.openai, ...successfulEvents.openai);
      }),
    );
    await expect(
      generateCompactionSummary(config("openai"), plan, controller.signal),
    ).rejects.toThrow("Aborted");
  });
});
