import type {
  ProviderType,
  ResponseBuiltinTools,
  AnthropicBuiltinTools,
  ReasoningEffort,
  ProviderConfig,
} from "./llm/types";
import type { SearchProviderId } from "./tools/net-search/types";

export type RequestMode = "client" | "server" | "auto";

export interface Settings {
  provider: ProviderType;
  baseUrl: string;
  apiKey: string;
  model: string;
  searchProvider: SearchProviderId;
  exaApiKey: string;
  exaBaseUrl: string;
  tavilyApiKey: string;
  tavilyBaseUrl: string;
  systemPrompt: string;
  requestMode: RequestMode;
  searchEnabledByDefault: boolean;
  temperature?: number;
  maxTokens?: number;
  // Context compaction
  autoCompactEnabled?: boolean;
  contextWindow?: number;
  compactThreshold?: number; // Legacy absolute-token threshold
  compactThresholdPercent?: number;
  keepRecentTokens?: number;
  compactionMaxOutputTokens?: number;
  // OpenAI Responses API specific
  responseBuiltinTools?: ResponseBuiltinTools;
  responseStore?: boolean;
  // Anthropic server-side tools
  anthropicBuiltinTools?: AnthropicBuiltinTools;
}

export interface ConfigProfile extends Settings {
  id: string;
  name: string;
}

export interface EncryptionMeta {
  salt: string;
  check: string;
}

export interface AppConfigRecord {
  id: "main";
  profiles: ConfigProfile[];
  activeProfileId: string | null;
  encryption?: EncryptionMeta;
}

export const APP_CONFIG_ID = "main" as const;

export const DEFAULT_SETTINGS: Settings = {
  provider: "openai",
  baseUrl: "",
  apiKey: "",
  model: "",
  searchProvider: "tavily",
  exaApiKey: "",
  exaBaseUrl: "https://api.exa.ai",
  tavilyApiKey: "",
  tavilyBaseUrl: "https://api.tavily.com",
  systemPrompt: "",
  requestMode: "auto",
  searchEnabledByDefault: false,
  autoCompactEnabled: true,
  compactThresholdPercent: 80,
  keepRecentTokens: 16_000,
  compactionMaxOutputTokens: 4_096,
};

export const API_KEY_FIELDS = ["apiKey", "exaApiKey", "tavilyApiKey"] as const;

export type ApiKeyField = (typeof API_KEY_FIELDS)[number];

export function profileToSettings(profile: ConfigProfile): Settings {
  const settings = { ...profile } as Partial<ConfigProfile>;
  delete settings.id;
  delete settings.name;
  return { ...DEFAULT_SETTINGS, ...settings } as Settings;
}

export function settingsToProviderConfig(
  settings: Settings,
  reasoningEffort?: ReasoningEffort,
): ProviderConfig {
  return {
    provider: settings.provider,
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    requestMode: settings.requestMode,
    temperature: settings.temperature,
    maxTokens: settings.maxTokens,
    responseBuiltinTools: settings.responseBuiltinTools,
    responseStore: settings.responseStore,
    anthropicBuiltinTools: settings.anthropicBuiltinTools,
    reasoningEffort,
  };
}

export function applyProfileSettings(
  profile: ConfigProfile,
  settings: Settings,
): ConfigProfile {
  return {
    ...profile,
    ...DEFAULT_SETTINGS,
    ...settings,
    id: profile.id,
    name: profile.name,
  };
}

export function normalizeProfile(raw: Partial<ConfigProfile>): ConfigProfile {
  const value = raw as Record<string, unknown>;
  const stringValue = (field: keyof Settings): string =>
    typeof value[field] === "string"
      ? value[field]
      : (DEFAULT_SETTINGS[field] as string);
  const temperature =
    typeof value.temperature === "number" &&
    Number.isFinite(value.temperature) &&
    value.temperature >= 0 &&
    value.temperature <= 2
      ? value.temperature
      : undefined;
  const maxTokens =
    typeof value.maxTokens === "number" &&
    Number.isInteger(value.maxTokens) &&
    value.maxTokens > 0
      ? value.maxTokens
      : undefined;
  const compactThreshold =
    typeof value.compactThreshold === "number" &&
    Number.isInteger(value.compactThreshold) &&
    value.compactThreshold >= 1000
      ? value.compactThreshold
      : undefined;
  const keepRecentTokens =
    typeof value.keepRecentTokens === "number" &&
    Number.isInteger(value.keepRecentTokens) &&
    value.keepRecentTokens >= 0
      ? value.keepRecentTokens
      : undefined;

  const contextWindow =
    typeof value.contextWindow === "number" &&
    Number.isInteger(value.contextWindow) &&
    value.contextWindow >= 4096
      ? value.contextWindow
      : undefined;
  const compactThresholdPercent =
    typeof value.compactThresholdPercent === "number" &&
    Number.isInteger(value.compactThresholdPercent) &&
    value.compactThresholdPercent >= 20 &&
    value.compactThresholdPercent <= 95
      ? value.compactThresholdPercent
      : undefined;
  const compactionMaxOutputTokens =
    typeof value.compactionMaxOutputTokens === "number" &&
    Number.isInteger(value.compactionMaxOutputTokens) &&
    value.compactionMaxOutputTokens >= 256
      ? value.compactionMaxOutputTokens
      : undefined;

  return {
    id: typeof value.id === "string" ? value.id : "",
    name: typeof value.name === "string" ? value.name : "Default",
    provider:
      value.provider === "openai" ||
      value.provider === "anthropic" ||
      value.provider === "openai-responses"
        ? value.provider
        : DEFAULT_SETTINGS.provider,
    baseUrl: stringValue("baseUrl"),
    apiKey: stringValue("apiKey"),
    model: stringValue("model"),
    searchProvider:
      value.searchProvider === "exa" || value.searchProvider === "tavily"
        ? value.searchProvider
        : DEFAULT_SETTINGS.searchProvider,
    exaApiKey: stringValue("exaApiKey"),
    exaBaseUrl: stringValue("exaBaseUrl"),
    tavilyApiKey: stringValue("tavilyApiKey"),
    tavilyBaseUrl: stringValue("tavilyBaseUrl"),
    systemPrompt: stringValue("systemPrompt"),
    requestMode:
      value.requestMode === "client" ||
      value.requestMode === "server" ||
      value.requestMode === "auto"
        ? value.requestMode
        : DEFAULT_SETTINGS.requestMode,
    searchEnabledByDefault:
      typeof value.searchEnabledByDefault === "boolean"
        ? value.searchEnabledByDefault
        : DEFAULT_SETTINGS.searchEnabledByDefault,
    ...(temperature !== undefined ? { temperature } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(typeof value.autoCompactEnabled === "boolean"
      ? { autoCompactEnabled: value.autoCompactEnabled }
      : {}),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(compactThresholdPercent !== undefined
      ? { compactThresholdPercent }
      : {}),
    ...(compactionMaxOutputTokens !== undefined
      ? { compactionMaxOutputTokens }
      : {}),
    ...(compactThreshold !== undefined ? { compactThreshold } : {}),
    ...(keepRecentTokens !== undefined ? { keepRecentTokens } : {}),
    ...(value.responseBuiltinTools &&
    typeof value.responseBuiltinTools === "object"
      ? {
          responseBuiltinTools:
            value.responseBuiltinTools as ResponseBuiltinTools,
        }
      : {}),
    ...(typeof value.responseStore === "boolean"
      ? { responseStore: value.responseStore }
      : {}),
    ...(value.anthropicBuiltinTools &&
    typeof value.anthropicBuiltinTools === "object"
      ? {
          anthropicBuiltinTools:
            value.anthropicBuiltinTools as AnthropicBuiltinTools,
        }
      : {}),
  };
}

export function validateSettings(settings: Settings): void {
  if (
    settings.provider !== "openai" &&
    settings.provider !== "anthropic" &&
    settings.provider !== "openai-responses"
  ) {
    throw new Error("Unsupported provider protocol");
  }
  if (
    settings.temperature !== undefined &&
    (!Number.isFinite(settings.temperature) ||
      settings.temperature < 0 ||
      settings.temperature > 2)
  ) {
    throw new Error("Temperature must be between 0 and 2");
  }
  if (
    settings.maxTokens !== undefined &&
    (!Number.isInteger(settings.maxTokens) || settings.maxTokens < 1)
  ) {
    throw new Error("Max tokens must be a positive integer");
  }
  if (
    settings.contextWindow !== undefined &&
    (!Number.isInteger(settings.contextWindow) || settings.contextWindow < 4096)
  ) {
    throw new Error("Context window must be an integer >= 4096");
  }
  if (
    settings.compactThresholdPercent !== undefined &&
    (!Number.isInteger(settings.compactThresholdPercent) ||
      settings.compactThresholdPercent < 20 ||
      settings.compactThresholdPercent > 95)
  ) {
    throw new Error(
      "Compact threshold percent must be an integer from 20 to 95",
    );
  }
  if (
    settings.compactionMaxOutputTokens !== undefined &&
    (!Number.isInteger(settings.compactionMaxOutputTokens) ||
      settings.compactionMaxOutputTokens < 256)
  ) {
    throw new Error("Compaction max output tokens must be an integer >= 256");
  }
  if (
    settings.compactThreshold !== undefined &&
    (!Number.isInteger(settings.compactThreshold) ||
      settings.compactThreshold < 1000)
  ) {
    throw new Error("Compact threshold must be an integer >= 1000");
  }
  if (
    settings.keepRecentTokens !== undefined &&
    (!Number.isInteger(settings.keepRecentTokens) ||
      settings.keepRecentTokens < 0)
  ) {
    throw new Error("Keep recent tokens must be a non-negative integer");
  }
}
