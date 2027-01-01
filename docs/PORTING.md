# 移植笔记：dsh-flash-presets → Pi

来源：[LarryE135/dsh-flash-presets](https://github.com/LarryE135/dsh-flash-presets)（MIT）

## 1. 为什么不能整体搬

`lib/hybrid.js`（V37-Adaptive）是 DSH 运行时插件，import 的是 DSH 内部模块：

- `@deepseek-ai/dsh-tool-registry-ptc` → `PtcToolRegistry`
- `@deepseek-ai/dsh-tools/pipeline` → `NativeToolRegistry`
- `@deepseek-ai/dsh-agent-tool-presentation`（legacy 回退）
- 注入点 `['tools', 'systemPrompt', 'ptcRuntime']`

Pi 没有这些服务，所以"自适应混合工具布局"（有 CUA 时顶层直调 `cua_run_code` / `run_code` / `skill`，
否则退回纯 PTC）搬不过来。

## 2. Pi 原生已经有的

| 能力 | Pi 实现 | 开启方式 |
|---|---|---|
| PTC（脚本里调工具） | `codemode`（QuickJS 沙箱，`tools.<name>(args)`，`text()` 输出） | `defaultTools: ["+codemode"]` |
| 混合模式 | `codemode.mode: "on"`（工具照常声明 + codemode） | settings.json |
| 纯 PTC | `codemode.mode: "only"`（隐藏其他工具，只走脚本） | settings.json |

`docs/codemode.md`（pi-coding-agent）里有完整 API。

## 3. 移植过来的部分

### 3.1 工具输出裁剪

DSH 预设值：`thresholdChars 8192 / head 4096 / tail 1024`。
Pi 自带截断是 50KB / 2000 行（`dist/core/tools/truncate.js`），比 DSH 松。
本插件在 `tool_result` 钩子里收紧到 DSH 值，并且：

- 只作用于白名单工具（bash / ctx_* / grep / find / ls）；
- `read` / `edit` / `write` 永不裁剪（避免读文件丢内容）；
- 有 `structuredContent` 时跳过（避免破坏结构化结果）。

### 3.2 R2b 动态纠错

DSH 的做法是：某类工具报错时追加一段纠错文案，避免 Flash 反复踩同一个坑。
本插件用 `tool_result` 钩子按正则匹配错误文本，追加 `[hint:<id>]` 段。
当前覆盖：内存/fork 失败、命令不存在、权限不足、edit 未匹配、MSYS 路径、超时。

### 3.3 行为纪律

DSH lean-v3.5 的规则 1-9 里，规则 6/7（批量折叠、程序化调用）在 Pi 里对应的就是
`codemode`。本插件提供 `PI_DSH_RULES=1` 时注入一份精简版到 `promptGuidelines`
（静态文本，只在会话开始时生效一次，不会每轮变）。

## 4. fl-bash

[LarryE135/fl-bash](https://github.com/LarryE135/fl-bash) 的 Windows 版在 Win7 上会因为
导入 `GetSystemTimePreciseAsFileTime`（Win8+ API）报 `0xC0000139`。
`scripts/setup-flbash.js` 做三件事：

1. 把导入表里 `GetSystemTimePreciseAsFileTime` 改名为 `GetSystemTimeAsFileTime`
   （签名兼容；`patch-import.js` 记录偏移，可 `--restore` 回滚）；
2. 放两个 Win7 存根 DLL（`api-ms-win-core-synch-l1-2-0.dll`、`bcryptprimitives.dll`）；
3. 写 `shellPath` 到 Pi 的 settings.json。

注意：`PI_BASH_COMMAND` 是 Pi 自己每轮写入的"命令传输"环境变量，**不要**拿它设 shell 路径。
