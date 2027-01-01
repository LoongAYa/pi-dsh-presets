/**
 * pi-task-anchor — Pi port of 7starsseeker/dsh-task-anchor (Apache-2.0).
 *
 * A mid-turn user message (Pi "steer" / "followUp") reaches the model as an ordinary
 * user message, with the same weight as the opening prompt, so the model often drops
 * the task in progress. This extension adds three things:
 *
 *   1. Contract  — a static system-prompt section: a mid-turn message is NEW INPUT,
 *                  classify it first (constraint / correction / question / new task /
 *                  change), never silently abandon unfinished work.
 *   2. Anchor    — when the `input` event fires with streamingBehavior set (mid-turn),
 *                  a `task-anchor-anchor` custom message is steered in right behind the
 *                  interjection: "you were doing X; classify the interjection; continue
 *                  or say what remains".
 *   3. Guard     — at agent_before_settle, if this run saw a mid-turn message, made tool
 *                  calls, and the last assistant sentence is not a question, steer one
 *                  reminder (maxNudges per session) and continue.
 *
 * Differences from DSH (no Pi equivalent):
 *   - DSH gates the guard on an open todo list. Pi has no todo tool, so the guard uses
 *     "this run executed tools" + a progress snapshot instead.
 *   - DSH renders the anchor into the system prompt per step. Pi steers a custom_message
 *     instead (same position in the conversation, no system-prompt churn → cache safe).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const CONFIG = {
  enabled: process.env.PI_TASK_ANCHOR !== "0",
  contract: process.env.PI_TASK_ANCHOR_CONTRACT !== "0",
  guard: process.env.PI_TASK_ANCHOR_GUARD !== "0",
  maxNudges: Number(process.env.PI_TASK_ANCHOR_MAX_NUDGES || 6),
  skipWhenAsking: process.env.PI_TASK_ANCHOR_SKIP_ASKING !== "0",
  progressChars: 240,
  interjectionChars: 400,
};

export const CONTRACT = [
  "## Mid-turn user messages (task anchor)",
  "A message the user sends while you are working is NEW INPUT, not automatically a replacement for the task in progress.",
  "Classify it first, then act:",
  "- added constraint — keep the task, apply the constraint;",
  "- correction of the current step — fix that step, keep the plan;",
  "- question — answer it, then continue;",
  "- separate new task — park the current task, do the new one, then come back;",
  "- explicit change or cancellation — stop or switch as asked.",
  "Never silently abandon unfinished work. When you stop with work still open, say what remains and why.",
].join("\n");

export function clip(s: string, n: number): string {
  const t = (s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
}

export function anchorText(interjection: string, progress: string): string {
  const lines = [
    "## Interjection during this turn",
    `The user sent a mid-turn message: "${clip(interjection, CONFIG.interjectionChars)}"`,
  ];
  if (progress) lines.push(`You were doing: ${clip(progress, CONFIG.progressChars)}`);
  lines.push(
    "Classify it (added constraint / correction of the current step / question / separate new task / explicit change or cancellation), " +
    "then continue the task in progress or state what remains. Do not silently drop unfinished work.",
  );
  return lines.join("\n");
}

export function noticeText(interjections: string[]): string {
  return (
    "[task-anchor] This turn received a mid-turn user message (" +
    interjections.map((s) => `"${clip(s, 80)}"`).join(", ") +
    ") and work is still in flight. Continue the task in progress, or state what remains and why you are stopping."
  );
}

export function looksLikeQuestion(text: string): boolean {
  const t = (text || "").trim();
  if (!t) return false;
  // last sentence ends with ? or a Chinese question mark
  const last = t.split(/\n/).pop() || t;
  return /[?？]\s*$/.test(last) || /[?？]"?\s*$/.test(last);
}

function messageText(message: any): string {
  const c = message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) {
    return c.map((b: any) => (b && b.type === "text" && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n");
  }
  return "";
}

// ---------------------------------------------------------------------------
// Extension
// ---------------------------------------------------------------------------
export default function (pi: ExtensionAPI) {
  if (!CONFIG.enabled) return;

  let runInterjections: string[] = [];
  let runToolCalls = 0;
  let lastProgress = "";
  let lastAssistantText = "";
  let nudges = 0;
  let nudgedThisRun = false;
  let suspended: string[] = [];

  pi.on("agent_start", async () => {
    runInterjections = [];
    runToolCalls = 0;
    lastAssistantText = "";
    nudgedThisRun = false;
  });

  // 1) contract + suspended work → static system prompt sections (diffed by Pi, cache-safe)
  pi.on("before_agent_start", async (event: any) => {
    if (!CONFIG.contract) return;
    const opts = event?.systemPromptOptions;
    if (!opts) return;
    const sections = opts.sections || (opts.sections = {});
    if (!sections["task-anchor"]) sections["task-anchor"] = CONTRACT;
    if (suspended.length) {
      sections["task-anchor-suspended"] =
        "## Suspended work\n" +
        suspended.map((s) => `- ${clip(s, 200)}`).join("\n") +
        "\nThe user interjected while this was in flight. Finish it or say what remains.";
    }
  });

  // 2) mid-turn interjection → record + steer an anchor message right behind it
  pi.on("input", async (event: any) => {
    if (event?.source === "extension") return;
    const mode = event?.streamingBehavior;
    if (mode !== "steer" && mode !== "followUp") return;
    const text = String(event?.text || "").trim();
    if (!text) return;
    runInterjections.push(text);
    try {
      pi.sendMessage(
        { customType: "task-anchor-anchor", content: anchorText(text, lastProgress), display: false },
        { deliverAs: "steer" },
      );
    } catch {
      // sendMessage can throw if the session is not streaming any more — ignore
    }
  });

  // 3) track progress + tool activity
  pi.on("message_end", async (event: any) => {
    const m = event?.message;
    if (!m || m.role !== "assistant") return;
    const t = messageText(m);
    if (t.trim()) {
      lastAssistantText = t;
      lastProgress = t;
    }
  });

  pi.on("tool_execution_start", async () => {
    runToolCalls++;
  });

  // 4) guard at the turn boundary
  pi.on("agent_before_settle", async (event: any) => {
    if (!CONFIG.guard) return;
    if (!runInterjections.length) {
      // no interjection in this run → the suspended anchor from a previous run is consumed
      suspended = [];
      return;
    }
    if (nudgedThisRun) return;
    if (runToolCalls === 0) return;
    if (nudges >= CONFIG.maxNudges) return;
    if (CONFIG.skipWhenAsking && looksLikeQuestion(lastAssistantText)) return;
    nudges++;
    nudgedThisRun = true;
    suspended = [...runInterjections];
    return {
      entries: [
        ...event.entries,
        { type: "custom_message", customType: "task-anchor-notice", content: noticeText(runInterjections), display: false },
      ],
      continue: true,
    };
  });

  pi.on("agent_settled", async () => {
    runInterjections = [];
  });
}
