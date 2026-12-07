import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderType } from "./llm/types";
import type { ToolContext, ToolRegistry } from "./tools/registry";
import { runReactLoop } from "./react-loop";

const providers = ["openai", "anthropic", "openai-responses"] as const;
type Terminal = "complete" | "truncated" | "missing";

function sse(events: object[]): Response {
  return new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

function chatChunk(delta: object, finishReason?: string): object {
  return { choices: [{ delta, finish_reason: finishReason }] };
}

function terminalEvents(provider: ProviderType, terminal: Terminal): object[] {
  if (terminal === "missing") return [];
  const complete = terminal === "complete";
  switch (provider) {
    case "openai":
      return [chatChunk({}, complete ? "tool_calls" : "length")];
    case "anthropic":
      return [
        {
          type: "message_delta",
          delta: { stop_reason: complete ? "tool_use" : "max_tokens" },
        },
        { type: "message_stop" },
      ];
    case "openai-responses":
      return [
        complete
          ? { type: "response.completed", response: { status: "completed" } }
          : {
              type: "response.incomplete",
              response: { incomplete_details: { reason: "max_output_tokens" } },
            },
      ];
  }
}

function anthropicToolStart(input: unknown): object {
  return {
    type: "content_block_start",
    index: 0,
    content_block: { type: "tool_use", id: "call1", name: "search", input },
  };
}

function toolEvents(provider: ProviderType, args: string): object[] {
  const parts = args ? [args.slice(0, 3), args.slice(3)] : [];
  switch (provider) {
    case "openai":
      return [
        chatChunk({
          tool_calls: [{
            index: 0,
            id: "call1",
            function: { name: "search", arguments: "" },
          }],
        }),
        ...parts.map((part) => chatChunk({
          tool_calls: [{ index: 0, function: { arguments: part } }],
        })),
      ];
    case "anthropic":
      return [
        anthropicToolStart({}),
        ...parts.map((part) => ({
          type: "content_block_delta",
          index: 0,
          delta: { type: "input_json_delta", partial_json: part },
        })),
        { type: "content_block_stop", index: 0 },
      ];
    case "openai-responses":
      return [
        {
          type: "response.output_item.added",
          item: {
            type: "function_call",
            id: "fc1",
            call_id: "call1",
            name: "search",
            arguments: "",
          },
        },
        ...parts.map((part) => ({
          type: "response.function_call_arguments.delta",
          item_id: "fc1",
          delta: part,
        })),
        {
          type: "response.function_call_arguments.done",
          item_id: "fc1",
          arguments: args,
        },
      ];
  }
}

function textEvents(provider: ProviderType, truncated = false): object[] {
  switch (provider) {
    case "openai":
      return [chatChunk({ content: "Visible answer" }, truncated ? "length" : "stop")];
    case "anthropic":
      return [
        {
          type: "content_block_delta",
          delta: { type: "text_delta", text: "Visible answer" },
        },
        {
          type: "message_delta",
          delta: { stop_reason: truncated ? "max_tokens" : "end_turn" },
        },
        { type: "message_stop" },
      ];
    case "openai-responses":
      return [
        { type: "response.output_text.delta", delta: "Visible answer" },
        ...terminalEvents(provider, truncated ? "truncated" : "complete"),
      ];
  }
}

function run(provider: ProviderType) {
  const execute = vi.fn().mockResolvedValue("Search result");
  const registry: ToolRegistry = { definitions: [], execute };
  const callbacks = {
    onToken: vi.fn(),
    onThinkingToken: vi.fn(),
    onToolCallStart: vi.fn(),
    onAssistantMessage: vi.fn().mockResolvedValue(undefined),
    onToolResult: vi.fn().mockResolvedValue(undefined),
    onDone: vi.fn(),
  };
  const result = runReactLoop(
    {
      provider,
      baseUrl: "https://fixture.invalid",
      apiKey: "",
      model: "fixture",
      requestMode: "client",
    },
    [{ role: "user", content: "Search the docs" }],
    registry,
    {} as ToolContext,
    "System prompt",
    callbacks,
  );
  return { result, execute, callbacks };
}

function mockToolResponse(provider: ProviderType, args: string, terminal: Terminal) {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(sse([
      ...toolEvents(provider, args),
      ...terminalEvents(provider, terminal),
    ]))
    .mockResolvedValueOnce(sse(textEvents(provider)));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("ReAct tool execution with real provider streams", () => {
  it.each(providers)(
    "executes complete %s tool calls with parsed arguments",
    async (provider) => {
      const fetchMock = mockToolResponse(provider, '{"query":"docs"}', "complete");
      const { result, execute, callbacks } = run(provider);

      await expect(result).resolves.toMatchObject({
        toolMessages: [{ toolCallId: "call1", content: "Search result" }],
      });
      expect(execute).toHaveBeenCalledExactlyOnceWith(
        { id: "call1", name: "search", args: { query: "docs" } },
        {},
      );
      expect(callbacks.onAssistantMessage).toHaveBeenCalledTimes(2);
      expect(callbacks.onDone).toHaveBeenCalledWith("Visible answer", undefined);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it.each(providers)(
    "does not execute truncated %s calls even with valid JSON",
    async (provider) => {
      const fetchMock = mockToolResponse(provider, '{"query":"docs"}', "truncated");
      const { result, execute, callbacks } = run(provider);

      await expect(result).rejects.toThrow("Tool calls did not complete successfully");
      expect(execute).not.toHaveBeenCalled();
      expect(callbacks.onAssistantMessage).not.toHaveBeenCalled();
      expect(callbacks.onToolResult).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it.each(providers)(
    "does not execute %s arguments truncated mid-JSON",
    async (provider) => {
      mockToolResponse(provider, '{"query":"unfinished', "truncated");
      const { result, execute, callbacks } = run(provider);

      await expect(result).rejects.toThrow("Invalid tool call arguments");
      expect(execute).not.toHaveBeenCalled();
      expect(callbacks.onAssistantMessage).not.toHaveBeenCalled();
    },
  );

  it.each(providers.flatMap((provider) =>
    ['{"query":', "null", "[]", ...(provider === "anthropic" ? [] : [""])]
      .map((args) => [provider, args] as const),
  ))(
    "rejects malformed or non-object %s arguments %j after successful completion",
    async (provider, args) => {
      mockToolResponse(provider, args, "complete");
      const { result, execute, callbacks } = run(provider);

      await expect(result).rejects.toThrow("Invalid tool call arguments");
      expect(execute).not.toHaveBeenCalled();
      expect(callbacks.onAssistantMessage).not.toHaveBeenCalled();
    },
  );

  it.each(providers)("does not execute unterminated %s calls", async (provider) => {
    mockToolResponse(provider, '{"query":"docs"}', "missing");
    const { result, execute } = run(provider);

    await expect(result).rejects.toThrow("without a completion event");
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(providers)(
    "preserves ordinary truncated %s text without running tools",
    async (provider) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(sse(textEvents(provider, true))),
      );
      const { result, execute, callbacks } = run(provider);

      await expect(result).resolves.toMatchObject({
        assistantMessages: [{ content: "Visible answer" }],
        toolMessages: [],
      });
      expect(execute).not.toHaveBeenCalled();
      expect(callbacks.onAssistantMessage).toHaveBeenCalledWith(
        expect.objectContaining({ content: "Visible answer" }),
      );
    },
  );

  it.each([{}, { query: "initial" }])(
    "preserves Anthropic initial tool input %j without argument deltas",
    async (input) => {
      vi.stubGlobal("fetch", vi.fn()
        .mockResolvedValueOnce(sse([
          anthropicToolStart(input),
          { type: "content_block_stop", index: 0 },
          ...terminalEvents("anthropic", "complete"),
        ]))
        .mockResolvedValueOnce(sse(textEvents("anthropic"))));
      const { result, execute } = run("anthropic");

      await result;
      expect(execute).toHaveBeenCalledExactlyOnceWith(
        { id: "call1", name: "search", args: input },
        {},
      );
    },
  );

  it("rejects non-object Anthropic initial input without argument deltas", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(sse([
        anthropicToolStart(null),
        ...terminalEvents("anthropic", "complete"),
      ]))
      .mockResolvedValueOnce(sse(textEvents("anthropic"))));
    const { result, execute } = run("anthropic");

    await expect(result).rejects.toThrow("Invalid tool call arguments");
    expect(execute).not.toHaveBeenCalled();
  });

  it("does not execute any calls in a batch containing malformed arguments", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(sse([
        chatChunk({ tool_calls: [
          {
            index: 0,
            id: "call1",
            function: { name: "search", arguments: '{"query":"docs"}' },
          },
          {
            index: 1,
            id: "call2",
            function: { name: "search", arguments: '{"query":' },
          },
        ] }),
        ...terminalEvents("openai", "complete"),
      ]))
      .mockResolvedValueOnce(sse(textEvents("openai"))));
    const { result, execute } = run("openai");

    await expect(result).rejects.toThrow("Invalid tool call arguments");
    expect(execute).not.toHaveBeenCalled();
  });
});
