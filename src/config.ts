import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type SubmittedPreviewStyle = "raw" | "collapsible";

export interface ImageCompressionConfig {
  /** Enable the image compression slash command. */
  enabled?: boolean;
  /** Slash command name without the leading slash. */
  command?: string;
  /** Model passed to pi for image summarization. Pass an empty string to use pi's default model. */
  model?: string;
  /** Prompt used to summarize each image. */
  prompt?: string;
  /** pi executable used for summarization subprocesses. */
  piCommand?: string;
  /** Per-image summarization timeout in milliseconds. */
  timeoutMs?: number;
  /** Add a visible, collapsible UI report after compression. */
  includeReport?: boolean;
}

export interface ResolvedImageCompressionConfig {
  enabled: boolean;
  command: string;
  model: string;
  prompt: string;
  piCommand: string;
  timeoutMs: number;
  includeReport: boolean;
}

export interface PasterConfig {
  /** How submitted attachment previews render in chat history. */
  submittedPreviewStyle?: SubmittedPreviewStyle;
  /** Append local image paths to the submitted prompt so the agent can manipulate the source files. */
  includeImagePathsInPrompt?: boolean;
  /** Configure the /image-compress command. */
  imageCompression?: ImageCompressionConfig;
  customEditor?: {
    /** Replace pi's input editor to enable inline image UX features. */
    enabled?: boolean;
    /** Show an image preview above the input while the cursor is inside an image placeholder. */
    showImagePreview?: boolean;
    /** Treat image placeholders as atomic blocks for backspace/delete. */
    deletePlaceholderAsBlock?: boolean;
  };
}

export interface ResolvedPasterConfig {
  submittedPreviewStyle: SubmittedPreviewStyle;
  includeImagePathsInPrompt: boolean;
  imageCompression: ResolvedImageCompressionConfig;
  customEditor: {
    enabled: boolean;
    showImagePreview: boolean;
    deletePlaceholderAsBlock: boolean;
  };
}

export const DEFAULT_PASTER_CONFIG: ResolvedPasterConfig = {
  submittedPreviewStyle: "raw",
  includeImagePathsInPrompt: true,
  imageCompression: {
    enabled: true,
    command: "image-compress",
    model: "openai-codex/gpt-5.4-mini",
    prompt:
      "Summarize this image in 2-4 concise sentences. Include important visible text, UI elements, errors, diagrams, and details that may matter for future coding or design work.",
    piCommand: "pi",
    timeoutMs: 120_000,
    includeReport: true,
  },
  customEditor: {
    enabled: true,
    showImagePreview: true,
    deletePlaceholderAsBlock: true,
  },
};

/** The pi agent settings file. PI_CODING_AGENT_DIR wins, as it does in pi itself. */
export function pasterSettingsPath(): string {
  return join(
    process.env.PI_CODING_AGENT_DIR?.trim() || join(homedir(), ".pi", "agent"),
    "settings.json",
  );
}

function storedRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function storedBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function storedString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function storedText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function storedPreviewStyle(value: unknown): SubmittedPreviewStyle | undefined {
  return value === "raw" || value === "collapsible" ? value : undefined;
}

function storedTimeout(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

/** Keep only well-typed fields from the stored `piPaster` block. */
function normalizeStoredPasterConfig(raw: unknown): PasterConfig {
  const source = storedRecord(raw) ?? {};
  const compression = storedRecord(source.imageCompression) ?? {};
  const editor = storedRecord(source.customEditor) ?? {};
  return {
    submittedPreviewStyle: storedPreviewStyle(source.submittedPreviewStyle),
    includeImagePathsInPrompt: storedBoolean(source.includeImagePathsInPrompt),
    imageCompression: {
      enabled: storedBoolean(compression.enabled),
      command: storedText(compression.command),
      model: storedString(compression.model),
      prompt: storedText(compression.prompt),
      piCommand: storedText(compression.piCommand),
      timeoutMs: storedTimeout(compression.timeoutMs),
      includeReport: storedBoolean(compression.includeReport),
    },
    customEditor: {
      enabled: storedBoolean(editor.enabled),
      showImagePreview: storedBoolean(editor.showImagePreview),
      deletePlaceholderAsBlock: storedBoolean(editor.deletePlaceholderAsBlock),
    },
  };
}

/** Read `piPaster` from settings.json and merge it over the defaults. Write no file. */
export function loadStoredPasterConfig(path: string = pasterSettingsPath()): ResolvedPasterConfig {
  try {
    const settings = storedRecord(JSON.parse(readFileSync(path, "utf8")));
    return resolvePasterConfig(normalizeStoredPasterConfig(settings?.piPaster));
  } catch {
    return resolvePasterConfig();
  }
}

async function readSettings(path: string): Promise<Record<string, unknown>> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return {};
    throw error;
  }
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("settings.json must contain a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

/** Write `piPaster` to settings.json and keep every other key. */
export async function savePasterConfig(
  config: ResolvedPasterConfig,
  path: string = pasterSettingsPath(),
): Promise<void> {
  const settings = await readSettings(path);
  settings.piPaster = resolvePasterConfig(config);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
}

export function resolvePasterConfig(config: PasterConfig = {}): ResolvedPasterConfig {
  return {
    submittedPreviewStyle:
      config.submittedPreviewStyle ?? DEFAULT_PASTER_CONFIG.submittedPreviewStyle,
    includeImagePathsInPrompt:
      config.includeImagePathsInPrompt ?? DEFAULT_PASTER_CONFIG.includeImagePathsInPrompt,
    imageCompression: {
      enabled: config.imageCompression?.enabled ?? DEFAULT_PASTER_CONFIG.imageCompression.enabled,
      command: config.imageCompression?.command ?? DEFAULT_PASTER_CONFIG.imageCompression.command,
      model: config.imageCompression?.model ?? DEFAULT_PASTER_CONFIG.imageCompression.model,
      prompt: config.imageCompression?.prompt ?? DEFAULT_PASTER_CONFIG.imageCompression.prompt,
      piCommand:
        config.imageCompression?.piCommand ?? DEFAULT_PASTER_CONFIG.imageCompression.piCommand,
      timeoutMs:
        config.imageCompression?.timeoutMs ?? DEFAULT_PASTER_CONFIG.imageCompression.timeoutMs,
      includeReport:
        config.imageCompression?.includeReport ??
        DEFAULT_PASTER_CONFIG.imageCompression.includeReport,
    },
    customEditor: {
      enabled: config.customEditor?.enabled ?? DEFAULT_PASTER_CONFIG.customEditor.enabled,
      showImagePreview:
        config.customEditor?.showImagePreview ??
        DEFAULT_PASTER_CONFIG.customEditor.showImagePreview,
      deletePlaceholderAsBlock:
        config.customEditor?.deletePlaceholderAsBlock ??
        DEFAULT_PASTER_CONFIG.customEditor.deletePlaceholderAsBlock,
    },
  };
}
