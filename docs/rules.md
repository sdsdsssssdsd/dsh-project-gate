# 判定规则表

每条规则对应 `AGENTS.md` 的一节，实现见 `lib/policy.js`，文案见 `lib/text.js`。
代号就是日志和 steering 消息里出现的 `code`。

---

## 一、收工门（`agent/turn-stopping` → `decideTurnEnd`）

触发条件：`editedSource === true`（这一轮写过项目内的源码文件）。

| 代号 | 何时触发 | steering 说什么 | 对应 AGENTS.md |
|---|---|---|---|
| `acceptance` | 改过源码，但没有一条验收命令成功 | 「还没跑验收。把该 feature 的 `acceptance.cmd` 跑一遍，看退出码。」 | §3 验收 |
| `commit` | 改过源码，也没有 `git commit` | 「改动还没落 commit。先提交，再收工。」 | §5 写回 |
| `progress` | 改过源码，但 `progress.md` 没被追加 | 「`progress.md` 没记这一轮。补一行：日期 / 做了什么 / 下一步。」 | §5 写回 |
| `council-missing` / `council-invalid` | 前三项都齐，但 `council/` 下没有一张通过校验的合议表 | 「改了源码却没有合议。写 request → 问外部模型 → 存 response → 写 table，`synthesis.next_action` 必填。」 | 自我迭代约定 |

**判定顺序**是 `acceptance → commit → progress → council`。一轮只报**第一条**缺失项，`codes` 里带全部缺失项。
理由：一次说三件事，模型会挑最容易的那件做；一次说一件，才会真的往下走。

合议排在最后是刻意的：连验收命令都没跑过的轮次，讨论「下一轮做什么」是空的。

### 合议表校验（`lib/council.js` → `validateCouncil`）

一轮合议是 `council/` 下三个文件：`round-NNN-request.md`（争议点与已知事实）、
`round-NNN-response.md`（外部模型原始回答）、`round-NNN-table.json`（结构化结论）。

判定读的是**磁盘上最新的那张表**（`latestTable`：按 `round` 再按 path 排序），
不是这一轮的工具调用记录——表可以在上一轮结束时提前写好（`next_action` 本就是给下一轮铺路），
用 shell heredoc 写表也不会在 `tool/call.arguments` 里留下路径。

必需项与它防的东西一一对应：

| 必需项 | 缺了会怎样 |
|---|---|
| `schema` / `round`（正整数）/ `subject` | 无法定位这是哪一轮、谈的什么 |
| `self.verdict` / `self.claim` + 至少一条证据含 `path` | 自我判断没有结论，或结论无出处 |
| `external.channel` | **根本没问外部模型**，整块退化成自我对话 |
| `external.verdict` + 至少一条证据含 `quote` | 问了但没留原话，事后无法核对 |
| `synthesis.decision` / `rationale` | 两份意见摆着，没做综合 |
| `synthesis.next_action` | 合议做完了，下一轮却没变——走过场 |
| `agree` 与 `conflict` 合计 ≥ 1 | 只写结论不写比了什么；**一致也是发现**，要写清在哪些点上一致 |
| 每条 `conflict` 的 `topic` / `adopted` / `why` | 有分歧但没决定听谁的；`adopted` 只能是 `self` / `external` / `both` / `neither` / `merged` |

校验器一次列出**全部**缺口（`vars.missing`），不是报第一条就停——修一个重跑一次的代价
远高于一次看全。空壳模板（`councilSkeleton`）**必须**通不过校验，测试里锁死了这一条。

**什么算「源码」**：`editedSource` 只看写操作（`write` / `edit` / `multi_edit` / `apply_patch` / `notebook_edit`），且路径落在 `projectRoot` 内，且不是 `progress.md` / `feature_list.json` 这两个状态文件。
写这两个状态文件本身不算「改源码」——否则「更新 feature 状态」会自己触发验收要求，死循环。

**什么算「验收成功」**：命令字符串（squash 空白后）包含该 feature 的 `acceptance.cmd`，且对应的 `tools/result` 没有 `error`。
只要求「包含」，不要求完全相等——`cd D:\proj && node --test test/x.js` 也应该算跑过 `node --test test/x.js`。

**什么算「提交了」**：命令先按 shell 分隔符（`;` `&` `|`、换行）切段，每段再分词；段内首个 `git`（含 `git.exe`、`C:\...\git.exe` 这类全路径，也跳过 `sudo` / `env` / `time` 这类包装词）之后，跨过 `-C` / `-c` / `--git-dir` 等带参数的全局选项，第一个非选项词就是子命令，等于 `commit` 才算。
所以 `git -C repo commit`、`git -c user.name=x commit`、`git --no-pager commit`、`cd repo && git commit`、`git.exe commit` 都算；`git log --grep commit`、`git commit-tree abc`、`echo "git commit"` 都不算。
判定不要求 `git` 与 `commit` 相邻——那正是 0.1.1 修掉的假阴性：真实提交 `git -C 'E:\proj' -c user.name=x commit -q -m "…"` 曾被判成「没提交」，把已经收工的回合反复挡回。

## 二、工具门（`tools/pre-execute` → `decideToolCall`）

在执行**之前**拒绝，工具不会真的跑。

| 代号 | 触发条件 | 拒绝理由说什么 | 对应 AGENTS.md |
|---|---|---|---|
| `acceptance-edit` | 写 `feature_list.json` 时把某个 feature 的 `acceptance` 字段删掉或改空 | 「不能删验收条件。要改就改成能跑的命令，不能没有。」 | §3、§7 硬禁止 |
| `pdf-bypass` | `--execute` 出现，但没有 `--mode hybrid`、没有 `--workflow`，且命令里出现 `.pdf` 或 `pdf2md` | 「裸 `--execute` 不是混合模式，产物会落到 `_MD/`。加 `--mode hybrid`。」 | 全局 PDF 约定 |
| `repeat-failure` | 该 feature 的 `failures >= 3`，且还在写源码 | 「同一个 feature 失败 3 次了。停手，改走 T3：写清卡在哪、换假设、别再改同一处。」 | §2 选任务、§6 停止条件 |

`acceptance-edit` 的实现细节：`write` 看新 `content` 里还有没有 `acceptance`；`edit` 只在「旧串含、新串不含」时判违规（避免误伤无关编辑）；`apply_patch` 数 `-` 行和 `+` 行，只有净删除才判。

`pdf-bypass` 是**四条件同时满足**才拒。少一个就放行——裸 `--execute` 用在非 PDF 工具上是正常的。

## 三、观察点（`tools/result`）

不参与判定，只把结果挂回对应的调用：

```
tap.attach(sessionId, name, { ok, error, text })
```

- `ok = outcome?.ok !== false` —— 没有显式失败就算成功
- `text` 取 content 里的文本块，用于 `node --test` 这类「退出码 0 但输出里有 not ok」的场合
- 从尾部找**同名且 `done !== true`** 的调用，所以并发同名调用不会错配

`MAX_CALLS = 400`，超出丢弃最老的。一轮正常不会超过这个数。

## 四、不判什么

明确**不**拦以下情况，避免变成不可预测的评审者：

- 模型在文字里说「完成了」但没有工具调用 —— 自然语言不参与判定
- 只读操作（`read` / `grep` / `glob` / 搜索）—— 不产生交付物
- 项目外的路径 —— `inProject` 只比绝对路径，相对路径视为项目内
- commit 的内容与质量 —— 只看有没有，不看写了什么
- `git push` —— 推不推是人的决定

## 五、配置项

| 键 | 默认 | 作用 |
|---|---|---|
| `enabled` | `true` | `false` = 退休：根强制为空串，三个钩子直接放行（项目可写在自己的 `.project-gate.json`，profile 里写则全局停用） |
| `projectRoot` | `'auto'` | `'auto'` = 从会话 cwd 上溯找 `feature_list.json`，找到即执法；绝对路径 = 只钉这一个项目；`''` = 全部 inert |
| `requireAcceptance` | `true` | 关掉则不查验收 |
| `requireCommit` | `true` | 关掉则不查 commit |
| `requireProgressAppend` | `true` | 关掉则不查 progress.md |
| `requireCouncil` | `true` | 关掉则不查合议表 |
| `enforcePdfHybrid` | `true` | 关掉则不管裸 `--execute` |
| `denyAcceptanceEdit` | `true` | 关掉则允许改 acceptance |
| `maxSteersPerTurn` | `2` | 一轮最多劝几次；0 = 只记日志不拦 |
| `language` | `'zh'` | steering 与拒绝理由的语言（`zh` / `en`） |

默认值就能用：装好即对所有「上溯得到 `feature_list.json`」的会话生效，不需要先写配置。
要覆盖才写在 `cordis.patch.yml` 的 `config:` 下，重启后生效。同名 id 的 patch 会**整段替换** config，
不是深合并——改一个键也要把整份写全。

根解析结果按「cwd → 根」缓存 30 秒（`ROOT_TTL`）：一轮里 `pre-execute` 会被调用几十次，
每次都 `stat` 一条链是浪费；30 秒足够短，新建项目当场就能生效。
