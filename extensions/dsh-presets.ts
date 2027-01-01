/**
 * pi-dsh-presets — Pi port of the ideas in LarryE135/dsh-flash-presets (MIT).
 *
 * What is ported (DSH → Pi):
 *   1. tool-output trimming        (DSH: threshold 8192 chars, head 4096, tail 1024)
 *   2. R2b dynamic error hints     (DSH: per-error correction text appended to the tool result)
 *   3. behaviour-discipline rules  (DSH lean-v3.5 rules 1-9; opt-in, off by default)
 *
 * Not ported (DSH-specific runtime):
 *   - adaptive hybrid tool layout (cua_run_code / run_code / skill) — Pi has no CUA tool and
 *     changing the active tool list invalidates the prompt-cache prefix.
 *   - PTC itself: Pi already ships `codemode` (enable with defaultTools ["+codemode"]).
 *
 * Cache note: trimming and hints only touch NEW tool results, never the system prompt,
 * so the cached prefix stays byte-identical across turns.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// ---------------------------------------------------------------------------
// Config (env-overridable)
// ---------------------------------------------------------------------------
const CONFIG = {
  /** Tool-output trimming. Default ON (DSH values). Set PI_DSH_TRIM=0 to disable. */
  trim: process.env.PI_DSH_TRIM !== "0",
  thresholdChars: Number(process.env.PI_DSH_TRIM_THRESHOLD || 8192),
  headChars: Number(process.env.PI_DSH_TRIM_HEAD || 4096),
  tailChars: Number(process.env.PI_DSH_TRIM_TAIL || 1024),
  /** Tools whose text output may be trimmed. read/edit/write are never trimmed. */
  trimTools: (process.env.PI_DSH_TRIM_TOOLS || "bash,ctx_execute,ctx_batch,ctx_search,grep,find,ls,ctx_index")
    .split(",").map((s) => s.trim()).filter(Boolean),
  /** R2b-style dynamic error hints. Default ON. Set PI_DSH_HINTS=0 to disable. */
  hints: process.env.PI_DSH_HINTS !== "0",
  /** Inject the lean-v3.5 behaviour rules into the system prompt. Default OFF. */
  rules: process.env.PI_DSH_RULES === "1",
};

// ---------------------------------------------------------------------------
// Hints (R2b): pattern → correction text. Order matters (first match wins).
// ---------------------------------------------------------------------------
export interface HintRule {
  id: string;
  re: RegExp;
  hint: string;
}

export const HINT_RULES: HintRule[] = [
  {
    id: "oom",
    re: /fork: retry|Resource temporarily unavailable|Cannot allocate memory|ENOMEM|out of memory/i,
    hint: "内存/进程数受限：不要重试同一条命令。先关掉占用大的进程，或把逻辑写进 node 脚本一次性执行。",
  },
  {
    id: "not-found",
    re: /command not found|No such file or directory|ENOENT|is not recognized as an internal or external command/i,
    hint: "命令或路径不存在：确认 PATH，或改用绝对路径；先用 ls/find 确认目录结构。",
  },
  {
    id: "permission",
    re: /Permission denied|EACCES|Access is denied/i,
    hint: "权限不足：不要 sudo，改为写入可写目录或调整 ACL。",
  },
  {
    id: "edit-miss",
    re: /oldText not found|No match found|String not found|not found in file/i,
    hint: "edit 没有匹配到原文：先 read 目标区段确认空白/换行/缩进，再重试。",
  },
  {
    id: "windows-path",
    re: /\/c\/.*No such file|\/d\/.*No such file/i,
    hint: "MSYS 风格路径（/c/...）在原生程序里可能无效：改用 C:/... 形式的绝对路径。",
  },
  {
    id: "timeout",
    re: /timeout|timed out|ETIMEDOUT/i,
    hint: "命令超时：缩小处理范围（head/grep 过滤），或写脚本一次性跑完。",
  },
];

export function findHint(text: string, toolName: string, isError: boolean): string | null {
  const t = text || "";
  // only fire on failure-ish output; a successful grep with "no match" text should not hint
  const failed = isError || /error|failed|not found|denied|timed out/i.test(t);
  if (!failed) return null;
  for (const r of HINT_RULES) {
    if (r.re.test(t)) return `\n\n[hint:${r.id}] ${r.hint}`;
  }
  if (toolName === "read" && /not found|ENOENT/i.test(t)) {
    return "\n\n[hint:read-missing] 先用 find/glob 定位文件路径，再 read。";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Trimming
// ---------------------------------------------------------------------------
export function trimText(text: string, threshold: number, head: number, tail: number): string {
  if (!text || text.length <= threshold) return text;
  const cut = text.length - head - tail;
  if (cut <= 0) return text;
  return (
    text.slice(0, head) +
    `\n... [pi-dsh-presets: trimmed ${cut} chars, ${text.length} total] ...\n` +
    text.slice(-tail)
  );
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c: any) => (c && c.type === "text" && typeof c.text === "string" ? c.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function replaceText(content: unknown, next: string): unknown {
  if (typeof content === "string") return next;
  if (Array.isArray(content)) {
    const blocks = content as any[];
    const first = blocks.findIndex((c) => c && c.type === "text" && typeof c.text === "string");
    if (first === -1) return content;
    return blocks.map((c: any, i: number) => (i === first ? { ...c, text: next } : c));
  }
  return content;
}

// ---------------------------------------------------------------------------
// Behaviour discipline (DSH lean-v3.5 rules 1-9, adapted to Pi)
// ---------------------------------------------------------------------------
export const DISCIPLINE = [
  "BUDGET FIRST (lean rules, ported from dsh-flash-presets):",
  "1. Turn budget, not step budget. Batch independent calls into one step; if a task passes 3x the expected turns, stop and re-plan.",
  "2. Deliberate briefly, then run one cheap probe to learn the facts.",
  "3. Gate before delivery: one consolidated acceptance pass over every stated criterion, then stop testing.",
  "4. Inspect files with read/grep/find; never use the shell to browse a file.",
  "5. Output budget: pipe or redirect long output; never print a dump you could grep.",
  "6. Programmatic tool mode: fold 3+ independent calls into ONE codemode script (tools.<name>(args), text() output).",
  "7. Context discipline: read only what is new; rebuild derived answers with scripts instead of re-reading.",
  "8. Author incrementally: create a file once, then extend with edit; never re-emit an unchanged file.",
].join("\n");

// ---------------------------------------------------------------------------
// Extension
// ---------------------------------------------------------------------------
export default function (pi: ExtensionAPI) {
  pi.on("tool_result", async (event: any) => {
    const toolName = String(event?.toolName || "");
    const isError = Boolean(event?.isError);
    const text = textOf(event?.content);
    if (!text) return;

    let next = text;

    // 1) R2b hints (appended after the text, never replaces it)
    if (CONFIG.hints) {
      const h = findHint(text, toolName, isError);
      if (h && !text.includes("[hint:")) next = next + h;
    }

    // 2) trimming (only allow-listed tools, never when structured content is present)
    if (
      CONFIG.trim &&
      CONFIG.trimTools.includes(toolName) &&
      event?.structuredContent === undefined &&
      next.length > CONFIG.thresholdChars
    ) {
      next = trimText(next, CONFIG.thresholdChars, CONFIG.headChars, CONFIG.tailChars);
    }

    if (next !== text) {
      const patch: any = { content: replaceText(event.content, next) };
      if (event.details !== undefined) patch.details = event.details;
      return patch;
    }
    return;
  });

  // 3) behaviour rules (opt-in): a single static prompt section, so the cached prefix stays stable
  if (CONFIG.rules) {
    pi.on("before_agent_start", async (event: any) => {
      const cur = event?.systemPromptOptions?.promptGuidelines || [];
      if (cur.includes(DISCIPLINE)) return;
      event.systemPromptOptions.promptGuidelines = [...cur, DISCIPLINE];
    });
  }
}
