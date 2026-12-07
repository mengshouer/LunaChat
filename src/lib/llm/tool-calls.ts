import { ProviderError } from "./errors";

/** Final tool arguments must decode to an object before a call can execute. */
export function parseToolCallArguments(raw: string): Record<string, unknown> {
  let args: unknown;
  try {
    args = JSON.parse(raw);
  } catch {
    throw new ProviderError("Invalid tool call arguments: expected a JSON object");
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw new ProviderError("Invalid tool call arguments: expected a JSON object");
  }
  return args as Record<string, unknown>;
}
