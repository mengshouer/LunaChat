import { describe, expect, it } from "vitest";
import type { Message } from "./db";
import { textBlocks } from "./content-blocks";
import { getActiveMessageIndex, getMessageAnchors } from "./message-navigation";

function message(id: string, role: Message["role"], text: string): Message {
  return {
    id,
    role,
    content: textBlocks(text),
    threadId: "thread",
    createdAt: 1,
  };
}

describe("message outline", () => {
  it("keeps user messages in branch order and labels attachment-only messages", () => {
    const imageMessage: Message = {
      ...message("image", "user", ""),
      attachments: [
        {
          id: "attachment",
          kind: "image",
          name: "diagram.png",
          url: "data:image/png;base64,",
          mimeType: "image/png",
        },
      ],
    };
    expect(
      getMessageAnchors([
        message("first", "user", "Explain\n  this diagram"),
        message("reply", "assistant", "Here is the explanation"),
        message("tool", "tool", "Result"),
        imageMessage,
      ]),
    ).toEqual([
      { id: "first", label: "Explain this diagram" },
      { id: "image", label: "diagram.png" },
    ]);
  });

  it("reflects edited text and switched branches using stable message IDs", () => {
    const first = message("first", "user", "Question");
    expect(
      getMessageAnchors([first, message("branch-a", "user", "Original")]),
    ).toEqual([
      { id: "first", label: "Question" },
      { id: "branch-a", label: "Original" },
    ]);
    expect(
      getMessageAnchors([
        { ...first, content: textBlocks("Edited question") },
        message("branch-b", "user", "Alternative"),
      ]),
    ).toEqual([
      { id: "first", label: "Edited question" },
      { id: "branch-b", label: "Alternative" },
    ]);
  });
});

describe("active question tracking", () => {
  it("keeps the question active throughout a long assistant reply", () => {
    expect(getActiveMessageIndex([24, 1500, 3000], 900, 600, 4000)).toBe(0);
    expect(getActiveMessageIndex([24, 1500, 3000], 1800, 600, 4000)).toBe(1);
  });

  it("selects a message positioned at the jump offset despite pixel rounding", () => {
    expect(getActiveMessageIndex([24, 1500.5, 3000], 1476, 600, 4000)).toBe(1);
  });

  it("marks the last question at the bottom even when it cannot reach the top", () => {
    expect(getActiveMessageIndex([24, 700, 1000], 800, 600, 1400)).toBe(2);
  });

  it("starts with the first question when the conversation fits on screen", () => {
    expect(getActiveMessageIndex([24, 100, 200], 0, 600, 600)).toBe(0);
    expect(getActiveMessageIndex([], 0, 600, 600)).toBe(-1);
  });
});
