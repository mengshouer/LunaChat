import { describe, expect, it } from "vitest";
import {
  isContextOverflowError,
  ProviderError,
  providerErrorFromResponse,
} from "./errors";

describe("provider context overflow errors", () => {
  it("recognizes common provider context length messages", () => {
    expect(isContextOverflowError(new Error("context_length_exceeded"))).toBe(
      true,
    );
    expect(
      isContextOverflowError(
        new Error("maximum context length is 32768 tokens"),
      ),
    ).toBe(true);
    expect(isContextOverflowError(new Error("invalid api key"))).toBe(false);
  });

  it("treats HTTP 413 as context overflow", () => {
    const error = providerErrorFromResponse("OpenAI", 413, "request too large");
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.contextOverflow).toBe(true);
  });
});
