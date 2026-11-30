# dsh-project-gate · 工作准则

本项目是 DSH 的交付门禁插件：在每个回合结束时判定"该留的痕迹留了没有"，而不是判定"活干得好不好"。
它自己也要被同样的标准约束——**能复算、有证据、不撒谎**。

---

## 1. 架构变更必须第一时间同步架构图

**这条是硬约束，不是建议。** 代码改了图不改，图就从"资产"变成"谎言"——比没有图更糟，因为后来的人（包括我自己下一轮）会信它。

### 触发条件（命中任一即必须改图）

| 改动 | 必须更新 |
| --- | --- |
| `index.js` 的 hook 接线、`resolveRoot`/`councilVerdict`/`compose` 的调用关系、`apply()` 里的判定顺序 | `01-钩子生命周期.drawio` |
| 新增 / 删除 / 重命名 module、新的依赖边、新增一层（如 lib 里多一个文件）、DEFAULTS 或 code 表变化 | `00-总架构图.drawio` |
| `policy.decideToolCall` 的判定链（四条 deny、命令解析的使用点、新增分支） | `02-工具调用判定.drawio` |
| `policy.decideTurnEnd` 的三问、或 `councilVerdict` 的介入位置 | `03-回合结束判定.drawio` |
| `policy.segmentsOf` / `tokensOf` / `gitSubcommandOf` 的拆分规则 | `04-命令解析链.drawio` |
| `DEFAULTS` 项数或默认值、`configOf` 的合并层级、tap 的方法集、`lib/text.js` 的 code 数量 | `05-配置与状态.drawio` |

### 动作顺序

1. **先改代码**，跑通测试（`node --test test/policy.test.js test/council.test.js test/root.test.js`）。
2. **立刻改图**——不要"等这批改完再一起改"，那批永远不会有尽头。
3. **跑校验**：

```powershell
cd "<checkout>\项目总架构图"
python _check_drawio.py
```

必须输出 `ALL OK files=6`。这个脚本检查：XML 良构、每个 `edge` 的 `source`/`target` 都存在、顶点不越出泳道、无孤立节点。
4. **图和代码同一次提交**。不允许出现"图单独一次提交"或"代码那次先凑合，图下次补"。

### 反面清单（出现过就要当场修）

- 改了 `DEFAULTS` 却没动 `05` 的 `k1`——图上写着"八项"，代码已经是九项。
- 加了 `councilVerdict` 却没动 `03`——图上 `q6 是` 直接连到 `allow`，读者以为三问齐了就放行。
- 只改图不改代码——那是画饼，比漏图更严重。

### 为什么值得花这个时间

这套图不是文档装饰，是**排查工具**。`resolveRoot` 上溯 6 层、`councilVerdict` 读磁盘而不是读内存里的 calls、`steer` 分支跳过合议——这三条决策都曾让现场行为"看起来不对但代码没错"。有图时看 30 秒，没图时要重读 400 行 `index.js` 加 `policy.js`。

---

## 2. 阶段性更新后必须做去隐私化同步

**这条也是硬约束。** 这是一个公开仓库：`github submit/` 是它的去隐私化快照，推送到同一个远端（就是 `origin`，见 `git remote -v`）的 `main`。快照一旦落后于主树，公开的那份就从"文档"变成"过期的谎言"——它教别人用已经不存在的接口，却看起来像最新版本。本节刻意不写远端账号名：本节的判据是 `residual scan (0)`，把账号名写进文档，判据就会自己把自己挡住。

### 触发条件（命中任一就必须同步）

| 事件 | 为什么 |
| --- | --- |
| 版本号变更（`package.json` 的 `version`，与 `CHANGELOG.md` 同步） | 对外承诺变了 |
| 打 tag、里程碑（一项 feature 收工，或累计满 10 个提交） | 阶段成果要能被外部复现 |
| `README.md` / `README.zh.md` / `docs/` / `templates/` 的对外表述变化 | 这些文件就是公开文档本体 |
| `index.js` / `lib/` / `bin/` 的行为变化 | 别人 clone 到的是行为，不是描述 |
| 发版、对外宣布之前 | 此时不同步，之后一定忘 |

不触发的也要说清楚：纯本地实验、未进入提交的草稿不需要同步；`tools/` 本身**永不进快照**（它的规则表原文就是泄漏源）。

### 动作（四步，缺一步都不算完成）

```powershell
cd '<checkout>'
node tools\sync-submit.mjs            # 重写 github submit/ 的文件，保留它的 .git
node tools\sync-submit.mjs --check    # 必须 exit 0 且 0 differences
cd 'github submit'
node --test test\root.test.js test\policy.test.js test\council.test.js test\scope.test.js
```

判据（四条全中才算"已同步"，否则一律算技术债、禁止发版）：

1. `--check` 打印 `--- snapshot is in sync (0 differences) ---`，退出码 `0`（有漂移时是 `3`）；
2. 同步输出 `--- residual scan (0) ---` 且紧跟 `(none)`；
3. 快照内 `node --test …` 全绿（当前 57 pass / 0 fail）；
4. 推送后在 GitHub 侧复核一次：`gh api repos/{owner}/{repo}/contents/PUBLISHING.md`（`{owner}/{repo}` 从 `git remote -v` 或 `gh repo view --json nameWithOwner` 取）解 base64 后不含本机路径或本地用户名。

### 提交与推送

- 主仓与快照仓**各一次提交**，都指向同一个远端。主仓按普通提交推送；快照仓用 `git push --force origin main`，因为公开历史只保留一个去隐私化快照提交。
- 快照仓的 `user.name` / `user.email` 是**仓库本地**配置（与远端 owner 同名，用 `git -C 'github submit' config user.name` 查看），不要写进全局。
- 推完把两边的短 SHA 写进当轮回复，别只说"已推送"。

### 反面清单（出现过就要当场修）

- 只在主仓提交、忘了快照 → GitHub 上还是旧版本，而 README 已经宣传了新能力。
- 直接手改 `github submit/` 里的文件 → 下次同步被整体覆盖，等于白改；要改就改主树。
- 同步脚本把 `github submit/.git` 一起删了 → 本地"丢仓"，`git` 的向上查找会静默回落到父仓，症状是 `ahead of origin/main by N commits` 而文件并不在 `HEAD` 里。脚本已改成只清文件、保留 `.git`；再遇到这个症状先 `Test-Path .git`，不要分析提交历史。
- `PUBLISHING.md` 里逐条列出"原文 → 替换值" → 等于把要删的东西又写回公开树。它只写类别，且写出后会被同规则自扫。

### 为什么值得

公开仓是别人对这个项目的第一印象。快照与主树分叉一次，之后每次解释"为什么 GitHub 上的和实际不一样"都要多花十分钟——比同步本身贵得多。

---

## 3. 其它既有约定（不重复展开，只指路）

- 交付协议模板在 `templates/AGENTS.md`，那是**发给被管项目**的 T0–T3 规则，不是本项目自己的。
- 判定口径与每个 code 所防之物见 `docs/rules.md`；机制与设计取舍见 `docs/design.md`。
- 版本记 `CHANGELOG.md`，`package.json` 的 `version` 与之同步。

---

## 4. 提交纪律

- 一个提交只做一件事，信息用 `feat:` / `fix:` / `docs:` / `chore(release):` 前缀。
- 提交前工作区必须干净（`git status --porcelain` 为空是提交后的验收，不是提交前）。
- 不提交 `tmp/`、`node_modules/`、任何 `.bak`。
