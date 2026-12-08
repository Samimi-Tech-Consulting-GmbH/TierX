export const modelProviders = {
  ollama: { label: "Ollama", url: "http://ollama:11434", fixed: false },
  vllm: { label: "vLLM", url: "http://vllm:8000/v1", fixed: false },
  openai: { label: "OpenAI", url: "https://api.openai.com/v1", fixed: true },
  anthropic: {
    label: "Anthropic",
    url: "https://api.anthropic.com/v1",
    fixed: true,
  },
  openai_compatible: { label: "OpenAI-compatible", url: "", fixed: false },
} as const;

export type ModelProfileOption = {
  profile_code: string;
  model: string;
  provider?: string;
  tool_mode?: string;
  tested?: boolean;
  enabled?: boolean;
  tenant_ids?: string[];
};

export const providerLabel = (provider?: string) =>
  modelProviders[provider as keyof typeof modelProviders]?.label || provider;

export const toolModeLabel = (mode?: string) =>
  mode === "native"
    ? "Native tools"
    : mode === "json_emulated"
      ? "JSON-emulated tools"
      : "Analysis only";

export function profileUnavailable(
  profile: ModelProfileOption,
  needsTools: boolean,
  tenants: string[],
) {
  if (profile.enabled === false) return "Disabled";
  if (profile.tested === false) return "Needs test";
  if (profile.tenant_ids && tenants.some((id) => !profile.tenant_ids!.includes(id)))
    return "Not granted to every workflow tenant";
  if (needsTools && profile.tool_mode === "disabled") return "Analysis only";
  return "";
}
