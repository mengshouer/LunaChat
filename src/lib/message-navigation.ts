import type { Message } from "./db";
import { blocksToText } from "./content-blocks";

export interface MessageAnchor {
  id: string;
  label: string;
}

export const MESSAGE_ANCHOR_OFFSET = 24;

export function getMessageAnchorId(messageId: string): string {
  return `message-${messageId}`;
}

export function getMessageAnchors(messages: Message[]): MessageAnchor[] {
  return messages
    .filter((message) => message.role === "user" && !message.compaction)
    .map((message) => {
      const text = blocksToText(message.content).replace(/\s+/g, " ").trim();
      const attachments = message.attachments
        ?.map((item) => item.name)
        .join(", ");
      const label = text || attachments || "Message without text";
      return {
        id: message.id,
        label: label.length > 160 ? `${label.slice(0, 160)}…` : label,
      };
    });
}

/** Select the question whose message or reply is at the reading position. */
export function getActiveMessageIndex(
  positions: number[],
  scrollTop: number,
  viewportHeight: number,
  contentHeight: number,
): number {
  if (positions.length === 0) return -1;
  const maxScroll = contentHeight - viewportHeight;
  if (maxScroll > 0 && scrollTop >= maxScroll - 2) {
    return positions.length - 1;
  }

  const readingPosition = scrollTop + MESSAGE_ANCHOR_OFFSET + 1;
  let low = 0;
  let high = positions.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (positions[mid] <= readingPosition) low = mid;
    else high = mid - 1;
  }
  return low;
}
