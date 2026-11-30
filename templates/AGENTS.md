> 这是模板，不是正在使用的协议：复制到你的项目根目录，按项目实际改写后再用。

# project-agent 协议 v1

> 本文件是**每轮开头必须读**的操作手册。它不描述理念，只规定动作。
> 你的"智能"来自这里的决策表，而不是临场发挥。
> 项目根目录：`<PROJECT_ROOT>`（由启动时指定，默认当前工作目录）。

---

## 0. 每轮开场（30 秒，固定动作，不许跳）

```powershell
Get-Content progress.md -Tail 30
Get-Content feature_list.json -Raw | ConvertFrom-Json | Where-Object status -eq 'pending'
git -C <PROJECT_ROOT> log --oneline -5
git -C <PROJECT_ROOT> status --short
```

读完再动手。**没有读完就动手的回合，视为无效回合**，即使改了代码也不算进展。

---

## 1. 选任务（唯一合法来源：feature_list.json）

1. 取 `status == "pending"` 且 `depends` 全部为 `done` 的项。
2. 多项可选时排序：`priority` 降序 → `id` 升序。**只取第一项**。
3. 若该项 `estimate_min > 120`，先把它拆成 2–4 个子项写回 `feature_list.json`（保留原项为 `status: "split"`，子项 `parent` 指向它），再取第一个子项。
4. 若没有任何可选项，但存在 `pending`：说明依赖成环或依赖项失败 → 写 `progress.md` 标记 `BLOCKED: dependency`，停止本轮并报告。

**禁止**：
- 不按 feature_list 自己找活干（"顺手优化一下"属于越界）。
- 同时推进两项（除非两项的 acceptance 命令互不干扰且你已声明并行理由）。

---

## 2. 选工具（先查表，再动手）

1. 打开 `TOOLS.md` 的「意图 → 工具」表，按当前子任务的关键词命中。
2. 命中即用，**不另写脚本**。已有工具能做的事，自己写一遍属于返工。
3. 没命中 → 看本机 skills 列表（宿主提供的技能目录）。
4. 仍没命中 → 先写一条到 `TOOLS.md`（记录意图、命令、验证方式），再执行。
5. **禁止旁路**：PDF 取文不许自搭 OCR；画图不许直接调底层 API；Office 不许绕开 office_*；有 MCP 的领域不许 curl 官网。

工具一旦用出问题（报错、行为不符）：
- 先按该工具的排障段处理；
- 连续 2 次同样失败 → 升级到 §4 的 T3（问 GPT）。

---

## 3. 验收（唯一允许勾 done 的依据）

每个 feature 必须带 `acceptance`，形如：

```json
"acceptance": {
  "kind": "command",
  "cmd": "python scripts/check_docs_index.py",
  "expect_exit": 0,
  "expect_contains": "RESULT ... -> PASS"
}
```

或

```json
"acceptance": {
  "kind": "assert",
  "checks": ["README 中每个 docs/ 路径都存在", "docs/ 下序号唯一"]
}
```

`kind: "assert"` 的项，必须能落成一条脚本或一条可复现的手工命令写进 `progress.md`；**写不出可执行判据的 feature，视为定义不清，先改写 acceptance 再动手**。

流程：

1. 实现。
2. 跑 acceptance 命令，**贴真实输出**到 `progress.md`（不是"应该通过"）。
3. 退出码与预期一致 → `status: "done"`，记 `done_at`。
4. 不一致 → `failures += 1`，把错误原文写进 `progress.md`，留在 `in_progress`。
5. `failures >= 2` → 立刻停手，走 §4 T3。

**绝对禁止**：修改 acceptance 使自己通过；删断言；把失败项改成 `skipped` 假装完成。

---

## 4. 与 GPT 结合（三档，显式触发，不靠"感觉卡了"）

外部通道见 `TOOLS.md` §外部模型。默认走 `gpt-consult`（分享站，年订阅已付，边际成本≈0）；`codex`/`claude` 只在需要真跑工具链或整库上下文时用，且**先报预算**。

### T1 规划期（项目开工前，一次）

把 `feature_list.json` 初稿 + `acceptance` 一起发给 GPT，问：
- 拆分是否合理（有无遗漏、有无可合并）
- acceptance 是否可判定（有无"看起来通过其实没验"的项）
- 依赖顺序是否有环
- 哪些项风险最高、建议先做

产出：修订后的 `feature_list.json`（**人审后才冻结**）。

### T2 里程碑复审（每完成 3 个 feature，或每 2 小时，先到者）

打包发给 GPT：
- 这 3 项的 diff（`git diff <last_tag>..HEAD`）
- 每项的 acceptance 输出
- 当前 `progress.md` 的 BLOCKED/RISK 行

问：**"这三项里，哪一项最可能是假通过？给出你怀疑的具体行和理由。"**
—— 这个问法比"帮我 review"有效，它逼 GPT 去找反例。

T2 的结论要么修代码，要么写进 `progress.md` 的 `RISK` 段；不许无视。

### T3 卡住（强制，不许绕）

满足任一条即触发：
- 同一 feature `failures >= 2`
- 30 分钟内 `git log` 无新 commit 且 feature 状态无变化
- 报错原文搜过一次仍无解

打包规范（`<consult-dir>\` 或其下级，zip）：
```
QUESTION.md      # 编号提问：Q1 现象 / Q2 已试 / Q3 期望 / Q4 需要你判断什么
DELTA.md         # 与上次咨询相比新增了什么
raw/             # 报错全文、日志尾部、相关文件片段（不是整个仓库）
src/             # 最小可复现文件
contract/        # 验收标准原文
```
**禁止在提示词里限制 GPT 的回复篇幅**（会降智）。要求它给完整推导、证据级别、可证伪的假设。

### T3 的产出是**合议表**，不是一段心得

拿回答案后，在 `council/` 下留三个文件（`templates/council-table.json` 是可直接改的样例）：

```
council/round-003-request.md    # 你的判断 + 已知事实 + 争议点
council/round-003-response.md   # GPT 的原话，不改写
council/round-003-table.json    # 结构化结论
```

`table.json` 里必须同时有：

- `self`：你自己**先**给出的判断和证据（不是抄 GPT 的）；
- `external`：`channel`（证明真问了）、`verdict`、至少一条带 `quote` 的证据；
- `agree` / `conflict`：**比了什么**。一致也要写——一致是发现，不是空白；
- `synthesis.next_action`：下一轮具体做什么。**没有这一项，这轮合议作废**。

判据：`synthesis.next_action` 会被拼进下一次 steering 的正文，成为下一轮的第一句输入。
写完自己读一遍——如果 `next_action` 不像一个可执行的动作，那这轮就是走过场。

自我判断与外部判断**都要留下**，缺一边就不叫合议：只剩自己的是自言自语，只剩外部的是转述。

---

## 5. 写回（每轮结束前必须做，缺一项视为无效回合）

1. `progress.md` 追加一条：
   ```
   ## <ISO 时间> | <feature id> | <done|failed|blocked>
   - 做了什么：
   - 验收输出：（命令 + 关键行）
   - 下一步：
   - 风险/假设：
   ```
2. `feature_list.json` 更新 `status` / `failures` / `done_at`。
3. `git add -A && git commit -m "<id>: <一句话>"`（仓库不存在则先 `git init` 并写 `.gitignore`）。
4. 若本轮没产生 commit 也没改变任何 feature 状态 → 在 `progress.md` 写明原因（这是"无进展"信号，连续 3 次即停止）。
5. 若本轮改过源码 → `council/` 下要有最新的合议表（插件的 `council-missing` / `council-invalid` 会拦）。

---

## 6. 停止条件

满足任一条就停，并输出一句话结论：

- `feature_list.json` 全部 `done`。
- 连续 3 轮无进展（无 commit、无状态变化）。
- 需要人决策：口径歧义 / 缺权限 / 要花钱 / 要动宿主进程或全局配置。
- 达到 `loopMaxIterations`。

**停止不是失败**，但要写清"为什么停、下次从哪继续"。

---

## 7. 硬禁止（违反即回滚该轮）

| 禁止 | 原因 |
|---|---|
| 改 acceptance 让自己通过 | 等于自己判自己合格 |
| 跳过验收直接 commit | 交付的是"看起来完成" |
| 自己写脚本替代已有工具（OCR/画图/Office/PDF） | 双重实现，且质量低于专用工具 |
| 在没有 `progress.md` 记录的情况下结束回合 | 下一轮（或下一个 fresh agent）无法接手 |
| 悄悄改动 `feature_list.json` 的既有项定义 | 需求漂移 |
| 在提示词里给 GPT 限字数 | 降智（全局规则） |
| 未经明确同意重启宿主 / 改全局配置 | 会打断用户的对话 |

---

## 8. 与 DSH 内置能力的对接（不重复实现）

| 需求 | 用什么 | 备注 |
|---|---|---|
| 断了自动续 | `dsh-client-auto-continue` 的「自主循环」 | 设置面板改，即时生效；`loopMaxIterations` 设上限 |
| 目标跨轮不丢 | `create_goal` / `update_goal` | 配合 `resumeGoals: true` 才会在重启后重新 arm |
| 每轮全新上下文 | `ralph` | fresh agent + workspace 当记忆，本协议正是给它用的 |
| 多角色并行 | `agent_teams_*` | implementer / reviewer / oracle，成本翻倍，仅在需要硬隔离时开 |
| 并行验证 | `workflow` | 多个假说同时验，取先通过的 |
| 跨天唤醒 | `schedule_create` | RRULE；prompt 里必须带判据，否则会空转 |
| 跨会话读日志 | `dsh-context-bridge` | 上一个会话卡死时用它取状态 |

---

## 9. 一句话总结

**每轮：读三件 → 取一项 → 查表选工具 → 做 → 跑验收 → 写回 → 该问 GPT 就问，问了就留合议表。**
把这九步走完，就是"智能地跑"；漏掉任何一步，就退化成"循环发继续消息"。
