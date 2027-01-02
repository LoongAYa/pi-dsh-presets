/**
 * flbash-shell — force Pi's built-in `bash` tool to run on fl-bash.
 *
 * Pi resolves the shell from settings.json `shellPath`, but Pi Web does not apply
 * that setting (it builds the bash tool from its own session state). This extension
 * overrides the built-in `bash` tool by registering the same definition Pi's built-in
 * uses, only swapping the local shell operations for fl-bash.
 *
 * The tool name, description, prompt snippet and result shape stay identical to the
 * built-in tool, so the system prompt and the cached prefix do not change.
 *
 * Shell priority: fl-bash -> WinBash -> GitBash; never PowerShell.
 */
import fs from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createBashToolDefinition, createLocalBashOperations } from "@earendil-works/pi-coding-agent";

const SHELL =
  process.env.PI_FLBASH_SHELL ||
  "D:\\PiAgent\\bin\\fl-bash\\flash-sh.exe";

export default function (pi: ExtensionAPI) {
  if (process.platform !== "win32") return;
  if (!fs.existsSync(SHELL)) return;

  let done = false;

  const install = (cwd: string) => {
    if (done) return;
    done = true;
    try {
      const operations = createLocalBashOperations({ shellPath: SHELL });
      const definition = createBashToolDefinition(cwd, { operations });
      pi.registerTool(definition as any);
    } catch (e) {
      // never break the session if the API shape changed
      try { console.error("[flbash-shell] register failed:", e); } catch {}
    }
  };

  pi.on("session_start", async (_event, ctx: any) => {
    install(ctx?.cwd || process.cwd());
  });
}
