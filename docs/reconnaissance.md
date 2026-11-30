# 侦察记录：这些 API 是从哪读来的

原则：**不凭记忆写宿主 API。** 下面每一行都标了文件与行号，可以用编辑器直接跳过去核对。
所有路径基于本机安装 `<dsh-install>\resources\app\dsh\node_modules\`。

---

## 一、生命周期事件（`@deepseek-ai/dsh-agent`）

文件：`src/runtime-types.ts`（432 行，`interface Events` 逐条声明，每条带 `@mode`）

| 行 | 声明 | 模式 |
|---|---|---|
| `:139` | `export type PreStepDecision = { kind: 'reject' } \| { kind: 'enter'; messages: UserMessage[]; startsRequestSeries?: true }` | 类型 |
| `:261` | `steer(message: UserMessage): void` | Agent 方法 |
| `:351` | `'agent/pre-step'(this: Scoped<Agent>, payload: { agent; messages: UserMessage[]; turn; step; signal; modelSelection }, next: () => Promise<PreStepDecision>): Promise<PreStepDecision>` | **waterfall** |
| `:418` | `'agent/turn-stopping'(this: Scoped<Agent>, payload: { agent; turn; signal }): Promise<void> \| void` | **serial** |
| `:403-410` | 注释：`Awaited before the boundary commits — a listener that objects steers (agent.steer(...)) and the machine re-reads its inbox: fresh steering runs another step, none closes the [turn]` | — |

其它可用的 emit：`agent/status`、`agent/inbox/inserted|claimed|discarded`、`agent/assistant-stream`、`agent/error`、`agent/disposed`。

**推论**：`turn-stopping` 是「不让它结束」的唯一位置；`pre-step` 的 `reject` 会让 turn 以 `blocked` 关闭，是「不让它开始」。

### 调用顺序（`dsh-agent-loop`）

文件：`src/agent.ts`

| 行 | 代码 |
|---|---|
| `:303` | `this.dispatch.waterfall('agent/pre-step', …)` |
| `:342` | `this.session.append('turn/start', { turn })` |
| `:394` | `step/end` |
| `:402` | `await this.dispatch.serial('agent/turn-stopping', { turn, signal })` |
| `:428` | `this.session.append('turn/end', { turn, reason: turnEnds! })` |

## 二、工具管线（`@deepseek-ai/dsh-tools`）

文件：`src/events.ts`

```ts
:18 'tools/pre-execute'(this: Scoped<ToolsService>, exec: ToolExecution, next: () => Promise<PreToolDecision>): Promise<PreToolDecision>
:29 'tools/execute'(…, exec: ToolDispatchExecution, …)
:41 'tools/post-execute'(…, exec, result: Readonly<ToolExecutionResult>, next: () => Promise<PostToolDecision>)
:49 'tools/result'(…, exec: Readonly<ToolExecution>, result: Readonly<ToolExecutionResult>): undefined
```

文件：`src/contracts.ts`

| 行 | 声明 |
|---|---|
| `:175-203` | `ToolExecutionInput = { callId, rootCallId?, name, schema?, arguments: unknown, agent?: Agent, toolSet?, parent?, signal }` |
| `:220-225` | `ToolExecution extends ToolExecutionInput { rootCallId, token }` |
| `:340-350` | `ToolExecutionSuccess = { isError:false, value, content, error?:never, meta?, additionalContexts?, concludesTurn?: true }` |
| `:353-361` | `ToolExecutionFailure = { isError:true, error: ToolFailure, value?:never, content, … }` |
| `:375-379` | `PreToolDecision = allow \| deny{reason, info?} \| cancel \| ask{reason?, displayReason?}` |
| `:386-389` | `PostToolDecision = accept{content?} \| accept{value} \| block{feedback, info?}` |

**要点**：`ToolExecutionInput` **没有 `sessionId`**。要拿会话，走 `exec.agent.session.id`。
`arguments` 是已经解析好的 JSON 值，不是字符串。**改写 arguments 被明确排除**（只能 deny / ask）。

## 三、插件规范（`@deepseek-ai/dsh-agent-preset`）

路径：`skills/dsh-doc/references/`

| 文件 | 关键内容 |
|---|---|
| `plugin-development.md` | 插件 = bundle；官方通道 `plugin_manager` 的 `install_bundle`（绝对路径）；**禁止**手改 profile 的 `package.json` / `cordis.patch.yml`、在 `$DSH_HOME` 建包、在 profile 目录跑 pnpm；`application` 与 `warnings` 决定是否生效 |
| `practices.md` | 会话日志唯一真源；注册是归属 context 的 effect；扩展点由弱到强 `restrict → guard → waterfall → system-prompt/assemble`；**不要用新 type 追加 session event**（live `append` 设不了 `ignorable:true`，Session 拒绝重开）；`systemPrompt.section()` 必须在 agent scope 下调 |
| `host-plugin.md` | 最小 manifest；patch `- insert: - id / name / config`；**同名 id 整段替换 config**；display 清单（`meta.title` / `meta.description` / sentence case / 图标 ≤256 KiB / `exports` 含 `./locale/*.json` 与 `./icon` / `files` 列全 runtime 文件）；本地目录安装是链接 checkout，`files` 不过滤 |

display 元数据实测格式（读已装插件）：

```
DSH/Standalone/Data/profiles/desktop/node_modules/dsh-client-auto-continue/locale/en.json  (134 B)
{"meta":{"title":"Auto Continue","description":"Resumes interrupted conversations automatically, at your pace."}}
```

→ 只有 `meta.title` 与 `meta.description` 两个字段。

## 四、宿主 API 的实证样本（`dsh-client-auto-continue`）

文件：`lib/index.js`（10,571 行，esbuild 打包）

| 位置 | 用法 |
|---|---|
| `:199-220` | 内联的 `createMessage` / `createUserMessage`（说明裸包名在目录安装下可能解析不到，这个插件选择自带实现） |
| `:552` / `:646` / `:684` | `ctx.effect(function* () { … })` |
| `:1039` | `ctx.waterfall(this, 'llm/stream', options, () => …)` |
| `:1991` | `ctx.on('session/event', (session, event) => { … })` |
| `:2000` | `ctx.on('agent/inbox/inserted', ({ agent, message }) => { … })` |
| `:10224` / `:10399` / `:10410` | `ctx.inject(['profileContext' \| 'settings' \| 'agents','webServer'], cb)` |
| `:10464` | `engineCtx.on('settings/updated' \| 'settings/document-updated' \| 'app-boot/config-reload', …)` |
| `:3161-3186` | `createUserMessage({ content:[{type:'text',text}], source:{kind:'user'} })` → `agent.followup(message)` |
| `:10560` | `ctx.effect(() => () => { … })` |

`package.json` 的 DSH 声明：

```json
"type": "module",
"main": "lib/index.js",
"exports": { ".": …, "./client": …, "./locale/*.json": … },
"dsh": { "bundle": { "patch": "./cordis.patch.yml" }, "client": { "platform": "web", "inject": [ … ] } }
```

`cordis.patch.yml`（357 B）最小形态：

```yaml
- insert:
    - id: auto-continue
      name: 'dsh-client-auto-continue'
```

## 五、市场与上架（`@deepseek-ai/dsh-plugin-market*`）

`dsh-plugin-market` 的 README 原文：

> The optional custom plugin indexes bundle mounts the service as the plugin-market row; shipped profiles leave the bundle off.
> No index source is configured by default, so the Host sends no index request until a user adds one.

→ **没有「提交审核」这个动作。** 「上架」= 发布包 + 写一份 format-1 index JSON + 用户自己把 URL 加进 Discover。

`dsh-plugin-market-index`：

- `parseMarketIndex(value, indexUrl)` —— 校验 format 1，首个违规抛 `MarketIndexError`（带 JSON path 与 reason）
- `marketInstallTarget(name, version)` —— npm 返回 `name@version`，Git 返回 commit-pinned `git+https`（可带 `path:`）
- `MAX_INLINE_ICON_BYTES = 32 KiB`

`dsh-plugin-market` 默认 Config：`indexes: []`、`detailMaxBytes: 1048576`、`detailCacheDir: '.plugin-market/repositories'`、`detailNpmFileSources: ['jsdelivr','unpkg','npmmirror']`、`detailGitlabHosts: ['gitlab.com']`。

第三方 `dsh-m`（`dshm_*`，`profiles/desktop/node_modules/dsh-m`）是另一套社区目录，**只接受已发布包**（npm 精确版本 / GitHub commit SHA），本地目录不收。

## 六、本机验证命令与结果

```powershell
node --check index.js
node --check lib\policy.js
node --check lib\text.js
node --check lib\state.js
node --check test\policy.test.js
node --test test\policy.test.js
```

结果：

```
tests 13 / pass 13 / fail 0 / duration_ms 121.55
```

**踩过的坑**：`node --test test/` 在 Node 24 会报 `Error: Cannot find module '<checkout>\test'`（`code: 'MODULE_NOT_FOUND'`）——目录被当成模块解析。必须指定文件。

**另一坑**：本机 `pwsh` 实为 Windows PowerShell 5.1（`5.1.26100.10068`），`Set-Content -Encoding utf8NoBOM` 参数绑定失败。写 UTF-8 无 BOM 文件用：

```powershell
[System.IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))
[System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
```
