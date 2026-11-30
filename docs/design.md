# 设计说明：为什么是这三个钩子

这个插件只做一件事：**当一轮对话试图结束时，如果它改过源码却没有交付证据，就把它拦回来。**
它不复制协议正文，不发续跑消息，不决定下一步做什么——那些属于 `AGENTS.md` 和 auto-continue。

下面每条结论都能在宿主源码里指到行号，证据清单见 [`reconnaissance.md`](./reconnaissance.md)。

---

## 一、判定权归谁：三个钩子，三种权限

宿主把扩展点按「能做什么」分成三档，我用的是前两档加一个只读观察点：

| 钩子 | 模式 | 我能做什么 | 我在这里做什么 |
|---|---|---|---|
| `agent/turn-stopping` | **serial** | 可以 `await`，可以 `agent.steer()` 反对，机器会重读 inbox | 主判定：缺证据就塞一条 steering，让这一轮继续跑 |
| `tools/pre-execute` | **waterfall** | 返回 `{kind:'deny'}` 直接拒绝，工具不会执行 | 副判定：三类明确违规在执行前拦下 |
| `tools/result` | **emit** | 只读，参数已 deep-frozen | 记账：把真实退出码与输出文本挂到对应的 call 上 |

`agent/turn-stopping` 的源码注释写得很直白：

> Awaited before the boundary commits — a listener that objects steers (`agent.steer(...)`) and the machine re-reads its inbox: fresh steering runs another step, none closes the [turn].

这就是「不让它结束」的唯一正确位置。

## 二、为什么不用 `agent/pre-step`

`agent/pre-step` 也能拦，但它的返回值是 `PreStepDecision`：

```ts
export type PreStepDecision =
  | { kind: 'reject' }
  | { kind: 'enter'; messages: UserMessage[]; startsRequestSeries?: true }
```

返回 `{kind:'reject'}` 会让 `dsh-agent-loop` 把这一轮以 `blocked` 关掉。语义是**「不让它开始」**，不是「不让它结束」。用它做「补一步再走」会得到反效果：轮次直接死掉，而不是继续干活。

另外它每步都触发，而我要判的是「这一轮结束时的交付状态」，频率也不匹配。

## 三、为什么不用 `ctx.tools.guard()`

`guard` 是同步的、只能返回拒绝理由或 `undefined`，没有 `ask` 语义，也拿不到异步判断所需的上下文。我需要的是「拒绝并说明改法」，还要能按会话配置决定要不要拦，所以走 `tools/pre-execute` 的 `{kind:'deny', reason}` 更合适。

## 四、为什么不注册 `ctx.sessionProjections`

`sessionProjections` 适合**从会话事件流派生状态**。但这个插件的判据不在事件流里，而在磁盘上：

- `feature_list.json` 里某个 feature 的 `acceptance.cmd` 是什么
- 这轮有没有跑过它、退出码是多少
- 有没有写 `progress.md`
- 有没有 `git commit`

`feature_list.json` 每轮重读一次，几十 KB 的 JSON，读取成本远低于维护一层投影 + 失效逻辑。更重要的是**steer 预算**：如果预算跟着投影持久化，reload 之后下一轮会带着「已经劝过 2 次」的记忆开局，静默失去保护。预算跟着 turn 走、turn 结束就清零，才是想要的行为。

所以 v0.1 不注册投影，也不订阅 `session/event` 重扫——`practices.md` 明确说那是绕开增量机制。

## 五、为什么不写自定义 session 事件

`practices.md` 的硬规则：不要用新 `type` 追加 session event。原因是 live `Session.append()` 设不了 `ignorable: true`，而未知的 stored event 只有带这个标记才会被接受，Session 会拒绝重开。

这个插件确实需要一点跨轮状态（这一轮已经劝过几次），但它是**消费级状态**，不需要进日志：turn 结束即失效，丢了最多多劝一次，不会误判。所以放在内存 tap 里。

## 六、判据为什么只有三个事实

`lib/policy.js` 的 `decideTurnEnd` 只看三件事：

1. 这轮**改过项目内源码**（`editedSource`）
2. 这轮**跑过该 feature 的验收命令且成功**（`acceptanceRuns`）
3. 这轮**有 `git commit`**、**写过 `progress.md`**

不用第四、第五个信号，是因为**能观测到的事实越多，误判面越大**。比如「模型说了『完成了』」这种自然语言判断，一旦纳入就会把插件变成不可预测的评审者。宁可漏判（用户还能靠 `AGENTS.md` 自己发现），也不要误判（把正常收尾拦回来，用户会直接卸插件）。

同理，`looksBarePdfExecute` 只在**同时满足**四个条件时才判违规：有 `--execute`、没有 `--mode hybrid`、没有 `--workflow`、且命令里出现 `.pdf` 或 `pdf2md`。少一个条件就放行——因为裸 `--execute` 用在别的工具上可能是完全正常的。

## 七、为什么 schemastery 是可选依赖

`dsh-client-auto-continue` 能静态 `import z from "@deepseek-ai/schemastery"`，是因为它物理落在 profile 的 `node_modules` 里。而本插件走本地目录安装（`install_bundle` 链接的是 checkout），从 `<checkout>\index.js` 向上找 `node_modules` 会落到 `E:\`，裸包名可能解析不到。

静态 import 一旦失败，整个模块在 `apply()` 之前就崩了，插件的错误信息还看不到。所以改成：

```js
export const DEFAULTS = { /* … */ }
export let Config
try {
  const { default: z } = await import('@deepseek-ai/schemastery')
  Config = z.object({ /* … */ })
} catch {
  Config = undefined
}
```

解析得到就发布真 schema，解析不到就靠 `DEFAULTS` 与 patch 传入的 `config` 工作，功能不降级。`maxSteersPerTurn` 的 0–9 约束在代码里 clamp，不依赖 schema 校验。

`enabled` 走的是另一条路：它不新增分支，而是在 `withScope()` 里把 `projectRoot` 置成空串。三个钩子本来就有「没有根就直接 `return next()`」的短路，于是关闭一个项目只是让这个短路稳定成立——台账、标记、缓存都不必动。项目写在 `.project-gate.json` 里只影响自己；写在 profile 的 `config` 里则全局关闭（此时任何目录都不再有根）。

## 八、失败时怎么退化

三条降级路径，都是「少管一点」而不是「崩掉」：

| 情况 | 行为 |
|---|---|
| `feature_list.json` 读不到 | 不判定这一轮（没有对照物就没有判据），只记 debug 日志 |
| `schemastery` 解析不到 | 用 `DEFAULTS`，`Config = undefined`，功能完整 |
| `projectRoot` 为空，或这条会话的目录上溯不到 `feature_list.json` | 插件对这条会话 inert，一个 turn 都不拦 |

第三条是刻意的：装完不配置 = 什么都没发生。这样「装插件」和「开始执法」是两步，用户可以先装、观察、再开。

## 九、上架判断

官方 `dsh-plugin-market` 的形态是「用户自己配 index URL」，没有中心提交审核；而 `dsh-m` 只收已发布包。本插件强绑 `<project-agent>\` 这套协议，换个人、换套规则就会错判，所以：

- **值得本地装**（`install_bundle` + 绝对路径）
- **不值得上官方市场**（通用性不足，且市场本身没有「上架审核」这个动作）
- 真正可分发的是 `templates/` 里那四个文件——它们是协议模板，与插件解耦

## 十、已知边界

- 只看 `tool/call.arguments` 里的命令字符串，**不解析 shell**。`bash -c "node --test"` 能识别，但 `node --test` 藏在脚本文件里就识别不到。
- 不判断 commit 的内容，只看有没有 `git commit`。空提交也能过——这是有意的，内容质量不归插件管。
- 多 agent / 子代理共用同一 `projectRoot` 时，判定是**按会话**的：A 会话的 commit 不能替 B 会话交作业。
- 不拦 `git push`。要不要推、推到哪里，是人的决定。

---

## 十一、一次安装，服务所有项目

v0.1 把 `projectRoot` 当必填的绝对路径，结果是**插件全局装着、却只对一个项目执法**：
在别的项目里，它判的是 `<your-project>` 的 `feature_list.json`，要么永远不触发，
要么拿别人的验收命令去要求当前这份代码。两种都错。

### 抓手：会话自己的 cwd

`SessionHeader` 里有 `cwd?: string`（`@deepseek-ai/dsh-session/src/types.ts`，
注释 "Absolute working directory the session was created in (if any)"；
`src/index.ts:555` 的 `class Session`、`:574` 的 `readonly header`）。
三个钩子的入参都能拿到它：`exec.agent.session.header.cwd`、
`data.agent.session.header.cwd`。

于是 `projectRoot` 变成三态：

| 值 | 行为 | 什么时候用 |
|---|---|---|
| `'auto'`（默认） | 从会话 cwd 上溯找 `feature_list.json`，找到即为根 | 一台机器装一次，所有项目通用 |
| 绝对路径 | 钉死这一个项目，不看 cwd | 临时只想管一个仓，或 cwd 不可信 |
| `''` | 对任何会话都 inert | 临时关掉，不必卸载 |

### 为什么上溯，而不是只认 cwd

会话常常开在子目录里——`src/`、`pkg/`、某个包的根。只认 cwd 会让 `feature_list.json`
落在上一级时判定失效，而这恰恰是最常见的布局。上溯找标记文件，等于让**项目自己声明边界**：
哪里放了 `feature_list.json`，哪里就是被执法的范围。

### 为什么上溯有上限（6 层）

没有上限时，`C:\Users\…` 或盘根上一个杂散标记会把**所有**会话都认领成项目，
一次误放的文件就变成全局误判。6 层够覆盖任何正常工程深度，又不至于爬到用户目录。
拿不到标记就返回空串——**宁可不管，也不能管错**。

结果缓存 30 秒（`ROOT_TTL`），因为一轮里 `pre-execute` 会被调用几十次，
每次都同步 `stat` 一条链是浪费；30 秒足够短，新建项目当场就能生效。

### 为什么不在 profile 里列多个 root

列清单意味着**新增项目要改配置**，而配置改完要重启 DSH。
它与「装一次就够」正好相反，而且清单会腐化：删掉的项目留在里面，新建的忘了加。
用文件系统当清单，项目自己就是权威。

## 十二、合议层：两份判断，一份综合，必须进入下一轮

这一层不是「让模型多想想」，而是给「自我迭代」补上一个**外部锚点**：
只看自己的判断，迭代会收敛到自己的偏好上；只有引入第二个模型的不同意见，
并把「这一轮到底改了什么、下一轮做什么」写下来，迭代才有可核对的轨迹。

一轮合议落在 `council/` 下三个文件：

```text
council/
  round-003-request.md   争议点、已知事实、要问什么
  round-003-response.md  外部模型的原始回答
  round-003-table.json   结构化结论
```

`table.json` 的三块是**判断本身**，不是摘要：

```jsonc
{
  "schema": "council/v1",
  "round": 3,
  "subject": "gate 在无 feature_list.json 时是否应该 inert",
  "self":     { "verdict": "…", "claim": "…", "evidence": [{ "path": "index.js" }] },
  "external": { "channel": "gpt-consult", "verdict": "…", "evidence": [{ "quote": "…" }] },
  "synthesis": {
    "decision": "…", "rationale": "…", "next_action": "…",
    "agree": ["…"], "conflict": [{ "topic": "…", "adopted": "external", "why": "…" }]
  }
}
```

### 每条校验在防什么

校验器一次列出**全部**缺口（`missing[]`），不是报第一条就停——否则修一个字段重跑一次，
五轮才修完，而每轮都要重启或重跑测试，成本远高于一次看全。

| 必需项 | 防的是 |
|---|---|
| `external.channel` | 根本没问外部模型，却写了一段「外部意见」 |
| `external.evidence[].quote` | 问了，但没留原话，事后无法核对是不是自己编的 |
| `synthesis.next_action` | 合议做完了，但下一轮该干什么没变——那就是走过场 |
| `agree.length + conflict.length >= 1` | 只写结论、不写比了什么。**一致也是一种发现**，也得写清在哪些点上一致 |
| `conflict[].adopted ∈ {self, external, both, neither, merged}` | 有分歧，但没决定听谁的 |

`external.channel` 是刻意的：它不是给人看的注释，而是**声明「这份意见来自哪个外部通道」**。
缺了它，`external` 整块就退化成自我对话，而这个插件存在的理由正是避免自我对话。

### 为什么从磁盘读，而不是从这一轮的工具调用里读

最初实现要求「本轮的工具调用里出现过 `council/*.json` 的写入」。这个判据会错两次：

1. 合议表可以在**上一轮结束时**就写好——`next_action` 本来就是给下一轮铺的路；
2. 用 shell heredoc 写表时，路径根本不在 `tool/call.arguments` 里。

两者都会让「明明有合法合议」被判成缺失，而且判据会变成**取决于 agent 用了哪个工具**。
所以改成：读磁盘上最新的那张表（按 `round` 再按 path 排序），有就校验，没有才算缺。
判据只认文件系统的状态，不认过程。

### 为什么 `next_action` 会出现在下一条 steer 里

`carryForward()` 把上一轮表的 `next_action` 拼成一行
`第 3 轮合议结论：…`，由 `compose()` 放在 steer 正文之前。
这不是装饰：steer 是这一轮**继续跑下去**的唯一输入，把上一轮的结论放在最前面，
下一轮才是接着上一轮干，而不是每次从零开始重新判断。
没有这一行，「参与下一轮迭代」只是文档里的一句话。

### 为什么它排在三项交付证据之后

`decideTurnEnd` 先判 acceptance → commit → progress，只有这三项齐了才轮到 council。
理由：一个连验收命令都没跑过的轮次，讨论「下一轮做什么」是空的。
顺序本身也是一条规则——先证明这一轮真的做完了，再谈下一轮。

### 一条明确的边界：门禁只判「有没有留档」，不判「这一轮是不是真的用了它」

因为读的是磁盘上最新的表，一张写于很多轮之前的表也能让当前轮通过。
看上去像漏洞，实际上是把判据收在了它能负责的范围内：

- 判断「这一轮的改动是否真的由那份合议推出」需要读 diff、读意图、比对措辞——
  这是**审阅**的工作，不是**门禁**的工作。门禁一旦开始猜意图，就会误判，
  而误判的代价是模型学会绕过它，不是模型变诚实。
- 旧表被反复沿用时，`carryForward` 会把同一句 `next_action` 一遍遍拼进 steering，
  重复本身在对话里可见；`progress.md` 也会记下「本轮沿用 round-001 的结论」。
  这是可审计的，不需要门禁再来判一次。
- 真正要防的是「根本没有第二份判断」，而这一点只要查 `external.channel` 与
  `external.evidence[].quote` 就够了——它们是**存在性**判据，不是**相关性**判据。

一句话：门禁负责「有没有第二份意见、有没有说清下一轮做什么」，
「那份意见对不对、有没有真的被采纳」由人和下一轮的验收输出负责。
