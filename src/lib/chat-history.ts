import type { Message as DBMessage } from "./db";
import type { ChatMessage, ToolCall } from "./llm/types";
import type { Attachment } from "./attachments";
import { blocksToText, textBlocks } from "./content-blocks";

export const COMPACTION_SUMMARY_PREFIX =
  "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
export const COMPACTION_SUMMARY_SUFFIX = "\n</summary>";

/**
 * Returns the active message slice after applying the latest compaction checkpoint on the path:
 * - latestCompaction: the newest message with `compaction` metadata (if any)
 * - activeMessages: kept messages from `firstKeptMessageId` before `latestCompaction` (with stale
 *   pre-compaction usage stripped) + messages after `latestCompaction`
 * Invalid checkpoints fall back to the full raw path to preserve context.
 */
export function getActiveCompactionSlice(path: DBMessage[]): {
  latestCompaction: DBMessage | null;
  activeMessages: DBMessage[];
} {
  let compactionIdx = -1;
  for (let i = path.length - 1; i >= 0; i--) {
    if (path[i].compaction) {
      compactionIdx = i;
      break;
    }
  }

  if (compactionIdx < 0) {
    return {
      latestCompaction: null,
      activeMessages: path,
    };
  }

  const latestCompaction = path[compactionIdx];
  const firstKeptId = latestCompaction.compaction?.firstKeptMessageId;
  const keptIdx =
    firstKeptId == null
      ? -1
      : path.findIndex((message) => message.id === firstKeptId);
  if (
    !latestCompaction.compaction?.summary.trim() ||
    (firstKeptId != null &&
      (keptIdx < 0 || keptIdx >= compactionIdx || path[keptIdx].compaction))
  ) {
    return { latestCompaction: null, activeMessages: path };
  }

  const activeMessages: DBMessage[] = [];
  if (keptIdx >= 0) {
    for (let i = keptIdx; i < compactionIdx; i++) {
      const msg = path[i];
      if (!msg.compaction) {
        activeMessages.push(msg.usage ? { ...msg, usage: undefined } : msg);
      }
    }
  }

  for (let i = compactionIdx + 1; i < path.length; i++) {
    if (!path[i].compaction) {
      activeMessages.push(path[i]);
    }
  }

  return { latestCompaction, activeMessages };
}

// Normalizes a persisted active-branch path into a valid LLM replay sequence:
//   1. Drops error messages (persisted assistant messages with name==="error")
//      so error text is never fed back to the model.
//   1b. Drops assistant messages with no replayable payload (blank content and
//      no toolCalls — e.g. a thinking-only partial persisted by Stop; reasoning
//      is never replayed). Anthropic rejects empty mid-history messages.
//   2. Reorders tolerated legacy data: a tool message is placed immediately
//      after the assistant message whose toolCalls claim its toolCallId, even
//      if it was persisted before that carrier (the pre-fix bug ordering).
//   3. Synthesizes a placeholder tool result when a carrier's tool call has no
//      matching tool message (e.g. the tool phase was interrupted by Stop).
//      OpenAI and Anthropic both reject a tool_use/tool_calls with no result.
// New correctly-ordered data passes through unchanged (idempotent). Orphan
// tool messages (no carrier) keep their original position.
export function normalizeHistoryPath(path: DBMessage[]): DBMessage[] {
  const filtered = path.filter((m) => {
    if (m.compaction) return false;
    if (m.role !== "assistant") return true;
    // Drop persisted error bubbles.
    if (m.name === "error") return false;
    // Drop assistant messages with nothing to replay: blank content and no
    // tool calls (a thinking-only Stop partial, or an empty final turn).
    if (!blocksToText(m.content).trim() && !m.toolCalls?.length) return false;
    return true;
  });

  // First tool message per toolCallId.
  const toolByCallId = new Map<string, DBMessage>();
  for (const m of filtered) {
    if (m.role === "tool" && m.toolCallId && !toolByCallId.has(m.toolCallId)) {
      toolByCallId.set(m.toolCallId, m);
    }
  }

  // toolCallIds claimed by some assistant carrier.
  const claimed = new Set<string>();
  for (const m of filtered) {
    if (m.role === "assistant" && m.toolCalls) {
      for (const tc of m.toolCalls) claimed.add(tc.id);
    }
  }

  const result: DBMessage[] = [];
  for (const m of filtered) {
    // A claimed tool message is emitted next to its carrier, not here.
    if (m.role === "tool" && m.toolCallId && claimed.has(m.toolCallId)) {
      continue;
    }
    result.push(m);
    if (m.role === "assistant" && m.toolCalls?.length) {
      for (const tc of m.toolCalls) {
        const toolMsg = toolByCallId.get(tc.id);
        result.push(
          toolMsg ?? {
            // Memory-only stub for replay; never written back to the DB.
            id: `${tc.id}-interrupted`,
            threadId: m.threadId,
            role: "tool",
            content: textBlocks(JSON.stringify({
              error: "Tool execution was interrupted",
            })),
            toolCallId: tc.id,
            name: tc.name,
            createdAt: m.createdAt,
            parentId: m.id,
          },
        );
      }
    }
  }
  return result;
}

// Inlines extracted text from non-image attachments into the message content.
// Images are handled as multimodal blocks in the provider layer.
export function buildLLMContent(
  content: string,
  nonImageAttachments?: Attachment[],
): string {
  if (!nonImageAttachments || nonImageAttachments.length === 0) return content;
  const sections = nonImageAttachments.map((a) => {
    if (a.extractedText) {
      return `<file name="${a.name}" type="${a.mimeType}">\n${a.extractedText}\n</file>`;
    }
    return `<file name="${a.name}" type="${a.mimeType}">[binary file — content not available]</file>`;
  });
  const block = sections.join("\n\n");
  return content ? `${content}\n\n${block}` : block;
}

// Builds LLM conversation history from the active branch path.
// - Applies the latest compaction checkpoint if present.
// - Images and PDFs go into ChatMessage.attachments for multimodal provider blocks.
// - Text/other files are inlined into content via buildLLMContent.
export function buildHistory(path: DBMessage[]): ChatMessage[] {
  const { latestCompaction, activeMessages } = getActiveCompactionSlice(path);
  const mapped = normalizeHistoryPath(activeMessages).map((m) => {
    const multimodalAttachments = (m.attachments ?? []).filter(
      (a) =>
        a.mimeType.startsWith("image/") || a.mimeType === "application/pdf",
    );
    // All non-image attachments get their extractedText inlined into content.
    // This covers PDFs (for OpenAI) and text files.
    const textAttachments = (m.attachments ?? []).filter(
      (a) => !a.mimeType.startsWith("image/"),
    );
    return {
      role: m.role,
      content: buildLLMContent(blocksToText(m.content), textAttachments),
      toolCalls: m.toolCalls as ToolCall[] | undefined,
      toolCallId: m.toolCallId,
      name: m.name,
      ...(multimodalAttachments.length > 0
        ? {
            attachments: multimodalAttachments.map((a) => ({
              url: a.url,
              mimeType: a.mimeType,
              name: a.name,
            })),
          }
        : {}),
    };
  });

  if (!latestCompaction?.compaction?.summary) {
    return mapped;
  }

  const summaryBlock = `${COMPACTION_SUMMARY_PREFIX}${latestCompaction.compaction.summary}${COMPACTION_SUMMARY_SUFFIX}`;
  if (mapped[0]?.role === "user") {
    const first = mapped[0];
    return [
      {
        ...first,
        content: first.content
          ? `${summaryBlock}\n\n${first.content}`
          : summaryBlock,
      },
      ...mapped.slice(1),
    ];
  }

  return [{ role: "user", content: summaryBlock }, ...mapped];
}
