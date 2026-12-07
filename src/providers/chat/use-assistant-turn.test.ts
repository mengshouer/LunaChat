import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, getMessages, getThread, type Message } from "@/lib/db";
import { textBlocks } from "@/lib/content-blocks";
import { blocksToText } from "@/lib/content-blocks";
import { getActivePath, getSiblings } from "@/lib/message-tree";
import { buildHistory } from "@/lib/chat-history";
import {
  estimateTextTokens,
  SUMMARIZATION_SYSTEM_PROMPT,
} from "@/lib/compaction";
import { DEFAULT_SETTINGS, type ConfigProfile } from "@/lib/settings-types";
import { useAssistantTurn, type TurnDeps } from "./use-assistant-turn";

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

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

function completion(content: string, finishReason = "stop"): Response {
  return sse(
    { choices: [{ delta: { content }, finish_reason: finishReason }] },
    "[DONE]",
  );
}

function overflow(): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: "context_length_exceeded",
        message: "maximum context length exceeded",
      },
    }),
    { status: 400 },
  );
}

function message(
  id: string,
  parentId: string | null,
  role: Message["role"],
  createdAt: number,
  content = id,
): Message {
  return {
    id,
    parentId,
    role,
    createdAt,
    threadId: "t1",
    content: textBlocks(content),
  };
}

function conversation(): Message[] {
  return [
    message("u1", null, "user", 1, "Original first question ".repeat(10)),
    message("a1", "u1", "assistant", 2, "Original first answer ".repeat(10)),
    message("u2", "a1", "user", 3, "Original second question ".repeat(10)),
    message("a2", "u2", "assistant", 4, "Original second answer ".repeat(10)),
  ];
}

interface RequestBody {
  messages?: { role: string; content: string }[];
  instructions?: string;
  store?: boolean;
  max_tokens?: number;
  max_output_tokens?: number;
}

function requestBody(init?: RequestInit): RequestBody {
  return JSON.parse(init!.body as string);
}

function isSummary(body: RequestBody): boolean {
  return (
    body.instructions === SUMMARIZATION_SYSTEM_PROMPT ||
    body.messages?.[0]?.content === SUMMARIZATION_SYSTEM_PROMPT
  );
}

async function mountTurn(
  initial: Message[],
  settings: Partial<ConfigProfile> = {},
) {
  const profile: ConfigProfile = {
    ...DEFAULT_SETTINGS,
    id: "profile1",
    name: "Fixture",
    baseUrl: "https://fixture.invalid",
    apiKey: "",
    model: "fixture",
    requestMode: "client",
    autoCompactEnabled: false,
    ...settings,
  };
  await db.threads.add({
    id: "t1",
    title: "Fixture",
    configId: profile.id,
    createdAt: 1,
    updatedAt: 1,
    activeLeafId: initial[initial.length - 1].id,
  });
  await db.messages.bulkAdd(initial);
  let localMessages = [...initial];
  let localLeafId: string | undefined = initial[initial.length - 1].id;
  const appendedPaths: Message[][] = [];
  const reloaded = deferred();
  let visibleError: string | null = null;
  const currentThreadIdRef = { current: "t1" as string | null };
  const noop = () => {};
  const asyncNoop = async () => {};
  const deps: TurnDeps = {
    currentThreadId: "t1",
    currentConversationId: "t1",
    draftThreadId: "draft",
    draftProfileId: null,
    profiles: [profile],
    activeProfileId: profile.id,
    keysLocked: false,
    searchEnabled: false,
    currentProfile: profile,
    activateDraftThread: asyncNoop,
    syncAfterDelete: asyncNoop,
    switchThread: vi.fn(),
    refreshThreads: asyncNoop,
    allMessages: localMessages,
    messages: getActivePath(localMessages, localLeafId),
    reloadThread: async (id) => {
      const [loaded, thread] = await Promise.all([
        getMessages(id),
        getThread(id),
      ]);
      localMessages = loaded;
      localLeafId = thread?.activeLeafId;
      reloaded.resolve();
    },
    appendMessageLocal: (item) => {
      const index = localMessages.findIndex(
        (existing) => existing.id === item.id,
      );
      if (index >= 0) {
        localMessages = [...localMessages];
        localMessages[index] = item;
      } else {
        localMessages = [...localMessages, item];
      }
      localLeafId = item.id;
      appendedPaths.push(getActivePath(localMessages, localLeafId));
    },
    setAllMessages: (items) => {
      localMessages = items;
    },
    setActiveLeafId: (id) => {
      localLeafId = id;
    },
    currentThreadIdRef,
    currentConversationIdRef: { current: "t1" },
    draftSearchOverridesRef: { current: new Map() },
    setError: (error) => {
      visibleError = error;
    },
  };
  let turn!: ReturnType<typeof useAssistantTurn>;
  function Harness() {
    turn = useAssistantTurn({
      ...deps,
      allMessages: localMessages,
      messages: getActivePath(localMessages, localLeafId),
    });
    return null;
  }
  function render() {
    renderToString(createElement(Harness));
    return turn;
  }
  render();
  return {
    get turn() {
      return turn;
    },
    get localPath() {
      return getActivePath(localMessages, localLeafId);
    },
    get localMessages() {
      return localMessages;
    },
    get error() {
      return visibleError;
    },
    appendedPaths,
    reloaded: reloaded.promise,
    render,
  };
}

beforeEach(async () => {
  await db.open();
  await db.threads.clear();
  await db.messages.clear();
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

afterEach(() => vi.unstubAllGlobals());

describe("compaction turn integration", () => {
  it("honors a Responses profile's storage opt-out during manual compaction", async () => {
    const harness = await mountTurn(conversation(), {
      provider: "openai-responses",
      responseStore: false,
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        sse(
          { type: "response.output_text.delta", delta: "Complete summary" },
          { type: "response.completed", response: { status: "completed" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    await harness.turn.sendMessage("/compact");

    expect(requestBody(fetchMock.mock.calls[0][1]).store).toBe(false);
    expect(
      (await getMessages("t1")).filter((item) => item.compaction),
    ).toHaveLength(1);
  });

  it.each(["send", "edit", "regenerate"] as const)(
    "keeps the local and persisted paths coherent throughout %s overflow recovery",
    async (action) => {
      const harness = await mountTurn(conversation());
      let chatRequests = 0;
      let retryLocal: Message[] = [];
      let retryPersisted: Message[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn().mockImplementation(async (_url, init) => {
          if (isSummary(requestBody(init)))
            return completion("Complete summary");
          if (++chatRequests === 1) return overflow();
          const thread = await getThread("t1");
          retryPersisted = getActivePath(
            await getMessages("t1"),
            thread?.activeLeafId,
          );
          retryLocal = harness.localPath;
          return completion("Retried answer");
        }),
      );

      if (action === "send") await harness.turn.sendMessage("New question");
      else if (action === "regenerate") await harness.turn.regenerate();
      else {
        await harness.turn.editMessage("u2", "Edited question");
        await harness.reloaded;
      }

      expect(chatRequests).toBe(2);
      expect(harness.error).toBeNull();
      expect(retryLocal.map((item) => item.id)).toEqual(
        retryPersisted.map((item) => item.id),
      );
      expect(retryLocal[retryLocal.length - 1].role).toBe("user");
      const checkpoint = retryPersisted.find((item) => item.compaction)!;
      expect(checkpoint).toBeDefined();
      const answerPath = harness.appendedPaths.find(
        (path) =>
          blocksToText(path[path.length - 1].content) === "Retried answer",
      )!;
      expect(answerPath.map((item) => item.id)).toContain(checkpoint.id);
      expect(answerPath[answerPath.length - 2].role).toBe("user");
      expect(
        buildHistory(harness.localPath)
          .map((item) => item.content)
          .join("\n"),
      ).toContain("Complete summary");

      if (action === "edit") {
        const stored = await getMessages("t1");
        const edited = stored.find(
          (item) =>
            item.role === "user" &&
            blocksToText(item.content) === "Edited question",
        )!;
        const original = stored.find((item) => item.id === "u2")!;
        expect(getSiblings(stored, edited).map((item) => item.id)).toEqual([
          "u2",
          edited.id,
        ]);
        expect(getSiblings(stored, original)).toHaveLength(2);

        await harness.render().switchBranch(edited.id, "prev");
        expect(harness.localPath[harness.localPath.length - 1].id).toBe("a2");
        await harness.render().switchBranch("u2", "next");
        expect(harness.localPath.map((item) => item.id)).toContain(edited.id);
        expect(harness.localPath.map((item) => item.id)).toContain(
          checkpoint.id,
        );

        harness.render();
        await harness.turn.regenerate();
        expect(harness.localPath.map((item) => item.id)).toContain(
          checkpoint.id,
        );
        expect(getSiblings(await getMessages("t1"), edited)).toHaveLength(2);
      }
    },
  );

  it("runs multiple bounded summary batches before the one allowed chat retry", async () => {
    const initial: Message[] = [];
    for (let i = 0; i < 20; i++) {
      initial.push(
        message(
          `u${i}`,
          initial[initial.length - 1]?.id ?? null,
          "user",
          initial.length + 1,
          "abcd".repeat(250),
        ),
      );
      initial.push(
        message(
          `a${i}`,
          `u${i}`,
          "assistant",
          initial.length + 1,
          "abcd".repeat(250),
        ),
      );
    }
    const harness = await mountTurn(initial, {
      contextWindow: 4096,
      maxTokens: 512,
    });
    let chatRequests = 0;
    let summaries = 0;
    let retryTokens = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (_url, init) => {
        const body = requestBody(init);
        const inputTokens = estimateTextTokens(
          body.messages!.map((item) => item.content).join("\n"),
        );
        if (isSummary(body)) {
          summaries++;
          expect(inputTokens + body.max_tokens!).toBeLessThan(4096);
          return completion("Short complete summary");
        }
        if (++chatRequests === 1) return overflow();
        retryTokens = inputTokens + body.max_tokens!;
        return completion("Retried answer");
      }),
    );

    await harness.turn.sendMessage("Continue");

    expect(harness.error).toBeNull();
    expect(chatRequests).toBe(2);
    expect(summaries).toBeGreaterThan(1);
    expect(retryTokens).toBeLessThan(4096);
    const stored = await getMessages("t1");
    expect(stored.filter((item) => item.compaction)).toHaveLength(summaries);
    for (const item of initial)
      expect(stored.find((saved) => saved.id === item.id)).toBeDefined();
  });

  it("does not persist or retry a non-shrinking overflow summary", async () => {
    const harness = await mountTurn(conversation(), { contextWindow: 4096 });
    let chats = 0;
    let summaries = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (_url, init) => {
        if (isSummary(requestBody(init))) {
          summaries++;
          return completion("x".repeat(1000));
        }
        chats++;
        return overflow();
      }),
    );

    await harness.turn.sendMessage("Continue");

    expect(chats).toBe(1);
    expect(summaries).toBe(1);
    expect(harness.error).toContain("did not reduce");
    expect((await getMessages("t1")).some((item) => item.compaction)).toBe(
      false,
    );
  });

  it("never retries the normal request a second time after another overflow", async () => {
    const harness = await mountTurn(conversation());
    let chats = 0;
    let summaries = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (_url, init) => {
        if (isSummary(requestBody(init))) {
          summaries++;
          return completion("S");
        }
        chats++;
        return overflow();
      }),
    );

    await harness.turn.sendMessage("Continue");

    expect(chats).toBe(2);
    expect(summaries).toBe(1);
    expect(harness.error).toContain("context_length_exceeded");
  });

  it.each(["content", "thinking", "builtin tool"] as const)(
    "does not retry an overflow after emitted %s",
    async (emitted) => {
      const provider =
        emitted === "builtin tool" ? "openai-responses" : "openai";
      const harness = await mountTurn(conversation(), { provider });
      let summaries = 0;
      let chats = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn().mockImplementation(async (_url, init) => {
          if (isSummary(requestBody(init))) summaries++;
          else chats++;
          const error = {
            code: "context_length_exceeded",
            message: "maximum context length exceeded",
          };
          if (emitted === "builtin tool")
            return sse(
              {
                type: "response.web_search_call.in_progress",
                query: "fixture",
              },
              { type: "error", error },
            );
          return sse(
            {
              choices: [
                {
                  delta:
                    emitted === "thinking"
                      ? { reasoning_content: "Thinking" }
                      : { content: "Partial answer" },
                },
              ],
            },
            { error },
          );
        }),
      );

      await harness.turn.sendMessage("Continue");

      expect(chats).toBe(1);
      expect(summaries).toBe(0);
      expect(harness.error).toContain("context_length_exceeded");
    },
  );

  it("stops bounded recovery without retrying a request that is still too large", async () => {
    const initial: Message[] = [];
    for (let i = 0; i < 100; i++) {
      initial.push(
        message(
          `u${i}`,
          initial[initial.length - 1]?.id ?? null,
          "user",
          initial.length + 1,
          "abcd".repeat(250),
        ),
      );
      initial.push(
        message(
          `a${i}`,
          `u${i}`,
          "assistant",
          initial.length + 1,
          "abcd".repeat(250),
        ),
      );
    }
    const harness = await mountTurn(initial, {
      contextWindow: 4096,
      maxTokens: 512,
    });
    let chats = 0;
    let summaries = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (_url, init) => {
        if (isSummary(requestBody(init))) {
          summaries++;
          return completion("Short complete summary");
        }
        chats++;
        return overflow();
      }),
    );

    await harness.turn.sendMessage("Continue");

    expect(chats).toBe(1);
    expect(summaries).toBe(16);
    expect(harness.error).toContain("Unable to compact enough history");
    const originalIds = new Set(initial.map((item) => item.id));
    expect(
      (await getMessages("t1")).filter((item) => originalIds.has(item.id)),
    ).toHaveLength(200);
  });

  it("rejects a truncated manual summary without changing the active branch", async () => {
    const harness = await mountTurn(conversation());
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(completion("Partial summary", "length")),
    );

    await expect(harness.turn.sendMessage("/compact")).rejects.toThrow(
      "did not complete successfully",
    );

    expect((await getMessages("t1")).some((item) => item.compaction)).toBe(
      false,
    );
    expect((await getThread("t1"))?.activeLeafId).toBe("a2");
    expect(harness.turn.sessionsRef.current.size).toBe(0);
  });

  it("rejects checkpoint edits and removal during an active turn, including already-open editors", async () => {
    const initial = conversation();
    initial.splice(2, 0, {
      ...message("c1", "a1", "assistant", 2),
      content: [],
      compaction: {
        summary: "Original summary",
        firstKeptMessageId: null,
        tokensBefore: 1000,
        source: "manual",
      },
    });
    initial.find((item) => item.id === "u2")!.parentId = "c1";
    const harness = await mountTurn(initial);
    const started = deferred();
    const response = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => {
        started.resolve();
        return response.promise;
      }),
    );
    const turn = harness.turn.sendMessage("Continue");
    await started.promise;

    await expect(
      harness.turn.editCompactionSummary("c1", "Concurrent edit"),
    ).rejects.toThrow("active response");
    await expect(harness.turn.removeCompaction("c1")).rejects.toThrow(
      "active response",
    );
    expect((await db.messages.get("c1"))?.compaction?.summary).toBe(
      "Original summary",
    );

    response.resolve(completion("Answer"));
    await turn;
    const editing = harness.turn.editCompactionSummary("c1", "Saved edit");
    await expect(harness.turn.removeCompaction("c1")).rejects.toThrow(
      "active response",
    );
    await editing;
    expect((await db.messages.get("c1"))?.compaction?.summary).toBe(
      "Saved edit",
    );
    await harness.turn.removeCompaction("c1");
    expect(await db.messages.get("c1")).toBeUndefined();
    expect(harness.turn.sessionsRef.current.size).toBe(0);
  });
});
