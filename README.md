# pi-dsh-presets

Pi（[pi-coding-agent](https://github.com/earendil-works/pi-coding-agent)）插件，把
[LarryE135/dsh-flash-presets](https://github.com/LarryE135/dsh-flash-presets) 里能搬到 Pi 的东西搬了过来。

## 移植了什么 / 没移植什么

| DSH（Larry-E） | Pi 这边 |
|---|---|
| `run_code`（PTC） | **Pi 原生就有**：`codemode`（`defaultTools: ["+codemode"]`） |
| 混合/纯 PTC 工具布局 | 不移植：Pi 没有 CUA 工具，且改活动工具列表会破坏缓存前缀 |
| 工具输出裁剪（8192 / 4096 / 1024） | ✅ `extensions/dsh-presets.ts` 的 `tool_result` 钩子 |
| R2b 动态纠错提示 | ✅ `extensions/dsh-presets.ts` 的 `tool_result` 钩子 |
| 行为纪律（lean-v3.5 规则 1-9） | ✅ 可选注入（`PI_DSH_RULES=1`） |
| `fl-bash`（Win7 打补丁） | ✅ `scripts/setup-flbash.js` |
| 前缀缓存稳定 | ✅ 只改新工具结果，不动 system prompt |
| `dsh-task-anchor`（插话锚点） | ✅ `extensions/task-anchor.ts` |

## 安装

```sh
# 1. 把扩展放进 Pi 的 extensions 目录（或作为 package 安装）
cp extensions/dsh-presets.ts ~/.pi/agent/extensions/

# 2. 打开 Pi 自带的 PTC（codemode）
#    ~/.pi/agent/settings.json:
#    { "defaultTools": ["+codemode"], "codemode": { "mode": "on" } }

# 3. 可选：Win7 上安装 fl-bash 并设置 shellPath
node scripts/setup-flbash.js --dir <安装目录> --settings <settings.json>
```

## task-anchor（插话锚点）

来源：[7starsseeker/dsh-task-anchor](https://github.com/7starsseeker/dsh-task-anchor)（Apache-2.0）。

Pi 的“引导 / steering”里，用户中途插话会和开场提示同权重地到达模型，容易把正在做的任务顶掉。
`extensions/task-anchor.ts` 补三件事：

1. **契约**：静态 system prompt 段（`before_agent_start` 的 `sections`，只加一次，不动缓存前缀）。
   中途消息是新输入、不是自动替换：先分类（附加约束 / 纠正当前步骤 / 提问 / 新任务 / 明确改或取消），
   再行动；不要静默丢弃未完成的工作。
2. **锚点**：`input` 事件带 `streamingBehavior`（steer/followUp）时，用 `pi.sendMessage(..., {deliverAs:"steer"})`
   紧跟插话送一条 `## Interjection during this turn`：你正在做什么 + 请分类 + 继续或说明剩余。
3. **守卫**：`agent_before_settle` 时，如果本轮收到过中途消息、调用过工具、最后一句不是问句，
   就 steer 一条 `[task-anchor]` 提醒并 `continue: true`（每会话最多 `PI_TASK_ANCHOR_MAX_NUDGES` 次，默认 6）。

与 DSH 的差异：DSH 用 todo 列表判断“还有未完成工作”，Pi 没有 todo 工具，改用“本轮调用过工具 + 进度快照”。

| 变量 | 默认 | 作用 |
|---|---|---|
| `PI_TASK_ANCHOR` | `1` | 总开关，`0` 关闭 |
| `PI_TASK_ANCHOR_CONTRACT` | `1` | 是否注入契约段 |
| `PI_TASK_ANCHOR_GUARD` | `1` | 是否启用回合结束守卫 |
| `PI_TASK_ANCHOR_MAX_NUDGES` | `6` | 每会话最多提醒次数 |
| `PI_TASK_ANCHOR_SKIP_ASKING` | `1` | 最后一句是问句时跳过守卫 |

## flbash-shell（强制 bash 走 fl-bash）

Pi Web 不应用 `settings.json` 的 `shellPath`（工具集也不是从那里取的），所以用
`extensions/flbash-shell.ts` 直接覆盖内置 `bash` 工具：

- 用 Pi 自己的 `createBashToolDefinition(cwd, { operations })` + `createLocalBashOperations({ shellPath })`；
- 工具名、描述、参数、返回形状与内置完全一致 → system prompt / 缓存前缀不变；
- 找不到 fl-bash 时自动不生效（不报错）。

路径可用 `PI_FLBASH_SHELL` 覆盖，默认 `D:\PiAgent\bin\fl-bash\flash-sh.exe`。

## 环境变量

| 变量 | 默认 | 作用 |
|---|---|---|
| `PI_DSH_HINTS` | `1` | R2b 动态纠错提示，设 `0` 关闭 |
| `PI_DSH_TRIM` | `1` | 工具输出裁剪，设 `0` 关闭 |
| `PI_DSH_TRIM_THRESHOLD` | `8192` | 超过多少字符才裁剪 |
| `PI_DSH_TRIM_HEAD` | `4096` | 保留开头字符数 |
| `PI_DSH_TRIM_TAIL` | `1024` | 保留结尾字符数 |
| `PI_DSH_TRIM_TOOLS` | `bash,ctx_execute,ctx_batch,ctx_search,grep,find,ls,ctx_index` | 允许裁剪的工具（read/edit/write 永远不裁剪） |
| `PI_DSH_RULES` | `0` | 设为 `1` 时把 lean-v3.5 行为纪律注入 system prompt |

## 缓存说明

裁剪和纠错提示只改**新的**工具结果，不改 system prompt / 工具列表，
所以会话内的 prompt 缓存前缀保持逐字节一致（不会因为插件而每轮 cache miss）。

## 许可证与署名

MIT。见 `LICENSE` 与 `NOTICE`。思路来自 LarryE135 的两个 MIT 项目：
`dsh-flash-presets` 与 `fl-bash`。
