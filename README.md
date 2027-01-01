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
