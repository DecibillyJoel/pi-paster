import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import paster, {
  DEFAULT_PASTER_CONFIG,
  PASTE_END,
  PASTE_START,
  loadStoredPasterConfig,
  registerImageCompressionCommand,
  resolvePasterConfig,
  savePasterConfig,
} from "../src/index.ts";

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

type Handler = (event: unknown, ctx: unknown) => unknown;

interface FakePi {
  handlers: Map<string, Handler>;
  commands: Map<string, { handler: Handler }>;
  renderers: Map<string, unknown>;
  execCalls: Array<{ command: string; args: string[]; options: unknown }>;
}

function makePi(): FakePi & ExtensionAPI {
  const handlers = new Map<string, Handler>();
  const commands = new Map<string, { handler: Handler }>();
  const renderers = new Map<string, unknown>();
  const execCalls: Array<{ command: string; args: string[]; options: unknown }> = [];
  const pi = {
    handlers,
    commands,
    renderers,
    execCalls,
    on(event: string, handler: Handler) {
      handlers.set(event, handler);
      return () => {};
    },
    registerMessageRenderer(type: string, renderer: unknown) {
      renderers.set(type, renderer);
    },
    registerCommand(name: string, definition: { handler: Handler }) {
      commands.set(name, definition);
    },
    sendMessage() {},
    async exec(command: string, args: string[], options: unknown) {
      execCalls.push({ command, args, options });
      return { code: 0, stdout: "A short summary.", stderr: "" };
    },
  };
  return pi as unknown as FakePi & ExtensionAPI;
}

interface FakeUiContext {
  ctx: ExtensionContext;
  notified: Array<{ message: string; level?: string }>;
  selectCalls: Array<{ title: string; rows: string[] }>;
  selects: Array<string | undefined>;
  inputs: Array<string | undefined>;
  editors: Array<string | undefined>;
  getTerminalHandler: () => ((data: string) => unknown) | undefined;
}

function makeUiContext(cwd: string, options: { hasUI?: boolean } = {}): FakeUiContext {
  const notified: Array<{ message: string; level?: string }> = [];
  const selectCalls: Array<{ title: string; rows: string[] }> = [];
  const selects: Array<string | undefined> = [];
  const inputs: Array<string | undefined> = [];
  const editors: Array<string | undefined> = [];
  let terminalHandler: ((data: string) => unknown) | undefined;
  const ctx = {
    hasUI: options.hasUI ?? true,
    cwd,
    isIdle: () => true,
    ui: {
      select: async (title: string, rows: string[]) => {
        selectCalls.push({ title, rows });
        return selects.shift();
      },
      input: async () => inputs.shift(),
      editor: async () => editors.shift(),
      notify: (message: string, level?: string) => notified.push({ message, level }),
      onTerminalInput: (handler: (data: string) => unknown) => {
        terminalHandler = handler;
        return () => {};
      },
      setWidget() {},
      setEditorComponent() {},
      setStatus() {},
    },
    sessionManager: {
      getBranch: () => [],
      getTree: () => [],
      getLeafId: () => undefined,
      getLabel: () => undefined,
    },
  };
  return {
    ctx: ctx as unknown as ExtensionContext,
    notified,
    selectCalls,
    selects,
    inputs,
    editors,
    getTerminalHandler: () => terminalHandler,
  };
}

function withAgentDir(dir: string): () => void {
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  return () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  };
}

describe("paster stored settings", () => {
  let dir: string;
  let restoreEnv: () => void;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "paster-settings-"));
    restoreEnv = withAgentDir(dir);
  });

  afterEach(() => {
    restoreEnv();
    rmSync(dir, { recursive: true, force: true });
  });

  test("loadStoredPasterConfig merges piPaster over defaults", () => {
    expect(loadStoredPasterConfig()).toEqual(DEFAULT_PASTER_CONFIG);
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        keep: true,
        piPaster: {
          submittedPreviewStyle: "collapsible",
          includeImagePathsInPrompt: false,
          imageCompression: {
            command: "",
            model: "",
            timeoutMs: 5000,
            includeReport: false,
          },
          customEditor: { showImagePreview: false, enabled: "yes" },
        },
      }),
    );
    const config = loadStoredPasterConfig();
    expect(config.submittedPreviewStyle).toBe("collapsible");
    expect(config.includeImagePathsInPrompt).toBe(false);
    expect(config.imageCompression.command).toBe("image-compress");
    expect(config.imageCompression.model).toBe("");
    expect(config.imageCompression.timeoutMs).toBe(5000);
    expect(config.imageCompression.includeReport).toBe(false);
    expect(config.customEditor.enabled).toBe(true);
    expect(config.customEditor.showImagePreview).toBe(false);
    expect(config.customEditor.deletePlaceholderAsBlock).toBe(true);
  });

  test("loadStoredPasterConfig falls back on invalid JSON", () => {
    writeFileSync(join(dir, "settings.json"), "{ not json");
    expect(loadStoredPasterConfig()).toEqual(resolvePasterConfig());
  });

  test("savePasterConfig preserves other settings keys", async () => {
    const path = join(dir, "settings.json");
    writeFileSync(path, JSON.stringify({ keep: true, other: { nested: 1 } }));
    const config = resolvePasterConfig({ includeImagePathsInPrompt: false });
    await savePasterConfig(config, path);
    const saved = JSON.parse(readFileSync(path, "utf8"));
    expect(saved.keep).toBe(true);
    expect(saved.other).toEqual({ nested: 1 });
    expect(saved.piPaster).toEqual(config);
  });

  test("no-UI mode prints stored values or the programmatic override", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ piPaster: { imageCompression: { model: "stored/model" } } }),
    );
    const storedPi = makePi();
    paster(storedPi);
    const storedCtx = makeUiContext(dir, { hasUI: false });
    await storedPi.commands.get("pi-paster")?.handler("", storedCtx.ctx);
    expect(storedCtx.notified[0]?.message).toContain("model stored/model");

    const overridePi = makePi();
    paster(overridePi, { imageCompression: { model: "override/model" } });
    const overrideCtx = makeUiContext(dir, { hasUI: false });
    await overridePi.commands.get("pi-paster")?.handler("", overrideCtx.ctx);
    expect(overrideCtx.notified[0]?.message).toContain("model override/model");
    expect(overrideCtx.notified[0]?.message).not.toContain("stored/model");
  });

  test("menu saves settings and applies includeImagePathsInPrompt immediately", async () => {
    const shotPath = join(dir, "shot.png");
    writeFileSync(shotPath, PNG_BYTES);
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ keep: true, piPaster: { customEditor: { enabled: false } } }),
    );
    const pi = makePi();
    paster(pi);
    const ui = makeUiContext(dir);
    pi.handlers.get("session_start")?.({ type: "session_start" }, ui.ctx);
    ui.getTerminalHandler()?.(`${PASTE_START}${shotPath}${PASTE_END}`);

    ui.selects.push("Include image paths in prompt: on", "off", "Done");
    await pi.commands.get("pi-paster")?.handler("", ui.ctx);

    const saved = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    expect(saved.keep).toBe(true);
    expect(saved.piPaster.includeImagePathsInPrompt).toBe(false);
    expect(saved.piPaster.customEditor.enabled).toBe(false);
    expect(ui.notified.some((item) => item.message.includes("/reload"))).toBe(false);

    const result = (await pi.handlers.get("input")?.(
      { type: "input", source: "user", text: "[#image 1]", images: [] },
      ui.ctx,
    )) as { text: string };
    expect(result.text).toBe("[#image 1]");
  });

  test("startup-only changes tell the user to reload", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ piPaster: { customEditor: { enabled: false } } }),
    );
    const pi = makePi();
    paster(pi);
    const ui = makeUiContext(dir);
    ui.selects.push("Custom editor: off", "on", "Done");
    await pi.commands.get("pi-paster")?.handler("", ui.ctx);
    const saved = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    expect(saved.piPaster.customEditor.enabled).toBe(true);
    expect(ui.notified.some((item) => item.message.includes("/reload"))).toBe(true);
    expect(ui.notified.some((item) => item.message.includes("next session"))).toBe(true);
  });

  test("menu rejects bad timeout and command names without saving", async () => {
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ keep: true }));
    const pi = makePi();
    paster(pi);
    const ui = makeUiContext(dir);
    ui.selects.push(
      "Compression timeout: 120000 ms",
      "Compression command: image-compress",
      "Done",
    );
    ui.inputs.push("nope", "/bad");
    await pi.commands.get("pi-paster")?.handler("", ui.ctx);
    expect(ui.notified.filter((item) => item.level === "warning")).toHaveLength(2);
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"))).toEqual({ keep: true });
  });

  test("menu reset writes defaults and notifies on startup changes", async () => {
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        keep: true,
        piPaster: {
          includeImagePathsInPrompt: false,
          customEditor: { enabled: false },
        },
      }),
    );
    const pi = makePi();
    paster(pi);
    const ui = makeUiContext(dir);
    ui.selects.push("Reset to defaults", "Done");
    await pi.commands.get("pi-paster")?.handler("", ui.ctx);
    const saved = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    expect(saved.keep).toBe(true);
    expect(saved.piPaster).toEqual(resolvePasterConfig());
    expect(ui.notified.some((item) => item.message.includes("/reload"))).toBe(true);
  });
});

describe("image compression reads current settings", () => {
  test("command uses the latest model, prompt, timeout, and report values", async () => {
    let current = resolvePasterConfig();
    const pi = makePi();
    const managerCalls: Array<{ type: string; customType?: string }> = [];
    registerImageCompressionCommand(pi, () => current.imageCompression);
    const image = { type: "image", mimeType: "image/png", data: PNG_BYTES.toString("base64") };
    const branch = [{ type: "message", message: { role: "user", content: [image] } }];
    const ctx = {
      hasUI: false,
      cwd: tmpdir(),
      waitForIdle: async () => {},
      sessionManager: {
        getBranch: () => branch,
        getSessionFile: () => undefined,
      },
      newSession: async (options: {
        setup?: (manager: unknown) => Promise<void>;
        withSession?: (newCtx: unknown) => Promise<void>;
      }) => {
        await options.setup?.({
          appendMessage: () => managerCalls.push({ type: "message" }),
          appendCustomMessageEntry: (
            _type: string,
            _content: unknown,
            _display: boolean,
            _details?: unknown,
          ) => managerCalls.push({ type: "custom_message" }),
        });
        await options.withSession?.({ hasUI: false, ui: { notify() {} } });
      },
      ui: { notify() {} },
    };
    const command = pi.commands.get("image-compress");
    if (!command) throw new Error("image-compress command is not registered");

    await command.handler("", ctx);
    const first = pi.execCalls[0];
    expect(first.args).toEqual(expect.arrayContaining(["--model", current.imageCompression.model]));
    expect(first.args.at(-1)).toBe(current.imageCompression.prompt);
    expect(first.options).toEqual({ cwd: tmpdir(), timeout: current.imageCompression.timeoutMs });
    expect(managerCalls.some((call) => call.type === "custom_message")).toBe(true);

    managerCalls.length = 0;
    current = {
      ...current,
      imageCompression: {
        ...current.imageCompression,
        model: "",
        prompt: "Describe astrophotography rigs briefly.",
        timeoutMs: 2500,
        includeReport: false,
      },
    };
    await command.handler("", ctx);
    const second = pi.execCalls[1];
    expect(second.args).not.toContain("--model");
    expect(second.args.at(-1)).toBe("Describe astrophotography rigs briefly.");
    expect(second.options).toEqual({ cwd: tmpdir(), timeout: 2500 });
    expect(managerCalls.some((call) => call.type === "custom_message")).toBe(false);
  });
});
