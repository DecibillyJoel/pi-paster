import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  loadStoredPasterConfig,
  resolvePasterConfig,
  savePasterConfig,
  type ResolvedPasterConfig,
} from "./config.ts";

const onOff = (value: boolean): string => (value ? "on" : "off");

function clip(text: string, max = 56): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > max ? `${single.slice(0, max - 1)}…` : single;
}

/** One-line summary for sessions without a UI. */
export function summaryText(config: ResolvedPasterConfig): string {
  const compression = config.imageCompression;
  const editor = config.customEditor;
  return [
    "Pi paster",
    `Submitted preview style: ${config.submittedPreviewStyle}`,
    `Include image paths in prompt: ${onOff(config.includeImagePathsInPrompt)}`,
    `Image compression: ${onOff(compression.enabled)} (command ${compression.command}, model ${compression.model || "pi default"}, timeout ${compression.timeoutMs} ms, report ${onOff(compression.includeReport)})`,
    `Compression prompt: ${clip(compression.prompt)}`,
    `Custom editor: ${onOff(editor.enabled)} (cursor image preview ${onOff(editor.showImagePreview)}, delete placeholder as block ${onOff(editor.deletePlaceholderAsBlock)})`,
  ].join("\n");
}

function startupChangeMessage(
  previous: ResolvedPasterConfig,
  next: ResolvedPasterConfig,
): string | undefined {
  const customChanged =
    previous.customEditor.enabled !== next.customEditor.enabled ||
    previous.customEditor.showImagePreview !== next.customEditor.showImagePreview ||
    previous.customEditor.deletePlaceholderAsBlock !== next.customEditor.deletePlaceholderAsBlock;
  const commandChanged =
    previous.imageCompression.enabled !== next.imageCompression.enabled ||
    previous.imageCompression.command !== next.imageCompression.command;
  if (customChanged && commandChanged) {
    return "Saved. Custom editor and image compression command changes apply after /reload or the next session.";
  }
  if (customChanged) {
    return "Saved. Custom editor changes apply after /reload or the next session.";
  }
  if (commandChanged) {
    return "Saved. Image compression command changes apply after /reload or the next session.";
  }
  return undefined;
}

interface MenuOptions {
  applyConfig: (config: ResolvedPasterConfig) => void;
  hasOverride: boolean;
}

async function commit(
  ctx: ExtensionCommandContext,
  previous: ResolvedPasterConfig,
  next: ResolvedPasterConfig,
  options: MenuOptions,
): Promise<boolean> {
  if (JSON.stringify(previous) === JSON.stringify(next)) return true;
  try {
    await savePasterConfig(next);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.ui.notify(`Could not save settings: ${message} The change was not applied.`, "warning");
    return false;
  }
  options.applyConfig(next);
  const startupMessage = startupChangeMessage(previous, next);
  if (startupMessage) ctx.ui.notify(startupMessage, "info");
  return true;
}

async function editToggle(
  ctx: ExtensionCommandContext,
  title: string,
): Promise<boolean | undefined> {
  const picked = await ctx.ui.select(title, ["on", "off"]);
  if (picked === undefined) return undefined;
  return picked === "on";
}

async function editText(
  ctx: ExtensionCommandContext,
  title: string,
  current: string,
): Promise<string | undefined> {
  const typed = await ctx.ui.input(title, current);
  if (typed === undefined) return undefined;
  return typed.trim();
}

async function editCommand(
  ctx: ExtensionCommandContext,
  current: string,
): Promise<string | undefined> {
  const value = await editText(ctx, "Compression command name", current);
  if (value === undefined) return undefined;
  if (!value || value.startsWith("/") || /\s/.test(value)) {
    ctx.ui.notify("Command must be a name without spaces or a leading slash.", "warning");
    return undefined;
  }
  return value;
}

async function editPrompt(
  ctx: ExtensionCommandContext,
  current: string,
): Promise<string | undefined> {
  const edited = await ctx.ui.editor("Compression prompt", current);
  if (edited === undefined) return undefined;
  const trimmed = edited.trim();
  if (!trimmed) {
    ctx.ui.notify("Compression prompt must not be empty.", "warning");
    return undefined;
  }
  return trimmed;
}

async function editTimeout(
  ctx: ExtensionCommandContext,
  current: number,
): Promise<number | undefined> {
  const value = await editText(ctx, "Compression timeout in milliseconds", String(current));
  if (value === undefined) return undefined;
  if (!value) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    ctx.ui.notify("Compression timeout must be a whole number above zero.", "warning");
    return undefined;
  }
  return parsed;
}

async function runMenu(ctx: ExtensionCommandContext, options: MenuOptions): Promise<void> {
  let current = loadStoredPasterConfig();
  if (options.hasOverride) {
    ctx.ui.notify(
      "A programmatic config override is active. Menu changes save to settings.json and do not change this session.",
      "info",
    );
  }
  while (true) {
    const rows = [
      `Submitted preview style: ${current.submittedPreviewStyle}`,
      `Include image paths in prompt: ${onOff(current.includeImagePathsInPrompt)}`,
      `Image compression: ${onOff(current.imageCompression.enabled)}`,
      `Compression command: ${current.imageCompression.command}`,
      `Compression model: ${current.imageCompression.model || "pi default"}`,
      `Compression prompt: ${clip(current.imageCompression.prompt)}`,
      `Compression timeout: ${current.imageCompression.timeoutMs} ms`,
      `Compression report: ${onOff(current.imageCompression.includeReport)}`,
      `Custom editor: ${onOff(current.customEditor.enabled)}`,
      `Cursor image preview: ${onOff(current.customEditor.showImagePreview)}`,
      `Delete placeholder as block: ${onOff(current.customEditor.deletePlaceholderAsBlock)}`,
      "Reset to defaults",
      "Done",
    ];
    const choice = await ctx.ui.select("Pi paster", rows);
    if (choice === undefined || choice === "Done") return;

    const previous = current;
    let next = current;

    if (choice === "Reset to defaults") {
      next = resolvePasterConfig();
    } else if (choice.startsWith("Submitted preview style:")) {
      const picked = await ctx.ui.select("Submitted preview style", ["raw", "collapsible"]);
      if (picked === undefined) continue;
      next = {
        ...current,
        submittedPreviewStyle: picked === "collapsible" ? "collapsible" : "raw",
      };
    } else if (choice.startsWith("Include image paths in prompt:")) {
      const value = await editToggle(ctx, "Include image paths in prompt");
      if (value === undefined) continue;
      next = { ...current, includeImagePathsInPrompt: value };
    } else if (choice.startsWith("Image compression:")) {
      const value = await editToggle(ctx, "Image compression");
      if (value === undefined) continue;
      next = { ...current, imageCompression: { ...current.imageCompression, enabled: value } };
    } else if (choice.startsWith("Compression command:")) {
      const value = await editCommand(ctx, current.imageCompression.command);
      if (value === undefined) continue;
      next = { ...current, imageCompression: { ...current.imageCompression, command: value } };
    } else if (choice.startsWith("Compression model:")) {
      const value = await editText(
        ctx,
        "Compression model (empty uses pi default)",
        current.imageCompression.model,
      );
      if (value === undefined) continue;
      next = { ...current, imageCompression: { ...current.imageCompression, model: value } };
    } else if (choice.startsWith("Compression prompt:")) {
      const value = await editPrompt(ctx, current.imageCompression.prompt);
      if (value === undefined) continue;
      next = { ...current, imageCompression: { ...current.imageCompression, prompt: value } };
    } else if (choice.startsWith("Compression timeout:")) {
      const value = await editTimeout(ctx, current.imageCompression.timeoutMs);
      if (value === undefined) continue;
      next = { ...current, imageCompression: { ...current.imageCompression, timeoutMs: value } };
    } else if (choice.startsWith("Compression report:")) {
      const value = await editToggle(ctx, "Compression report");
      if (value === undefined) continue;
      next = {
        ...current,
        imageCompression: { ...current.imageCompression, includeReport: value },
      };
    } else if (choice.startsWith("Custom editor:")) {
      const value = await editToggle(ctx, "Custom editor");
      if (value === undefined) continue;
      next = { ...current, customEditor: { ...current.customEditor, enabled: value } };
    } else if (choice.startsWith("Cursor image preview:")) {
      const value = await editToggle(ctx, "Cursor image preview");
      if (value === undefined) continue;
      next = { ...current, customEditor: { ...current.customEditor, showImagePreview: value } };
    } else if (choice.startsWith("Delete placeholder as block:")) {
      const value = await editToggle(ctx, "Delete placeholder as block");
      if (value === undefined) continue;
      next = {
        ...current,
        customEditor: { ...current.customEditor, deletePlaceholderAsBlock: value },
      };
    }

    if (await commit(ctx, previous, next, options)) current = next;
  }
}

export function registerSettingsCommand(
  pi: ExtensionAPI,
  options: MenuOptions & { getConfig: () => ResolvedPasterConfig },
): void {
  pi.registerCommand("pi-paster", {
    description: "Configure pi-paster behavior and previews",
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) {
        ctx.ui.notify(summaryText(options.getConfig()));
        return;
      }
      await runMenu(ctx, options);
    },
  });
}
