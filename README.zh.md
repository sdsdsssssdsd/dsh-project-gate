# dsh-project-gate（项目闸）

**不交作业，不算完成。**

一个 DeepSeek Harness 宿主插件。当一轮对话改过源码、却没留下交付证据时，它把这一轮拦回来，只指出**下一个缺失的动作**；三类明确违规的旁路在执行前就被拒绝。

它不复制你的协议正文，不发续跑消息，不决定下一步做什么——那些属于 `AGENTS.md` 和 auto-continue。它只负责「做完才算完」这条边界。

---

## 一、判定什么

**收工门**：这一轮在 `projectRoot` 内写过源码，就必须同时做到四件事：

1. 跑过该 feature 的 `acceptance.cmd`，且结果干净
2. 在 `progress.md` 里留一行
3. 留下一个 `git commit`
4. 在 `council/` 下留一轮**合议**：自己先给的判断、真正问过外部模型拿到的第二份意见、以及一份说明「下一轮做什么不一样」的综合

缺失项**一次只报一条**，顺序是 `acceptance → commit → progress → council`。
理由很实际：一次说三件，模型会挑最容易的那件做；一次说一件，才会真的往下走。

第 4 项排最后也是刻意的：连验收命令都没跑过的轮次，讨论「下一轮做什么」是空的。

合议的存在意义是**留下分歧的处理过程**，不是留下一段心得。所以 `table.json` 里
`external.channel` 必须有（证明真问了第二个模型）、`external.evidence` 至少一条带 `quote`
（证明留了原话）、`synthesis.next_action` 必须有（证明这轮要影响下一轮）——
三样缺任何一样，这轮合议作废。一致意见也要写进 `agree`：一致是发现，不是空白。

**工具门**：三个代号，在执行之前拒绝，工具不会真的跑。

| 代号 | 什么时候拒 |
|---|---|
| `acceptance-edit` | 写 `feature_list.json` 时把某个 feature 的 `acceptance` 删掉或改空 |
| `pdf-bypass` | 出现 `--execute`，但没有 `--mode hybrid` / `--workflow`，且命令里提到 `.pdf` 或 `pdf2md` |
| `repeat-failure` | 同一个 feature 已经失败 3 次，还在继续改源码 |

`pdf-bypass` 要**四个条件同时满足**才拒。少一个就放行——裸 `--execute` 用在不涉及 PDF 的工具上完全正常。

## 二、安装

它是 bundle，走官方通道装，**不要**手改 profile 的 `package.json` 或 `cordis.patch.yml`。

```text
plugin_manager action: install_bundle
target: <checkout>
```

装完在 **Plugins** 面板确认出现 `project-gate` 行。
新装 bundle 可以经 HMR 激活；**替换已装包必须重启**才能加载新的 JS 模块世代。

免审批地核对行：

```text
cordis_inspect_query
```

（`list_plugins` 也能看，但要审批。）

## 三、配置

**默认 `projectRoot: 'auto'`**：每条会话从**自己的工作目录**向上找最近的标记文件，
找到就在那个项目里执法，找不到就完全不管。所以**装一次，机器上所有项目都能用**；
而一个还没放标记的目录不会被误拦。

标记有两个，**顺序即优先级**：

| 标记 | 默认模式 | 含义 |
|---|---|---|
| `feature_list.json` | `full` | 完整协议：收工门四件（验收 / commit / progress / 合议）都查 |
| `.project-gate.json` | `lite` | 轻量：只拦三种旁路（改验收条件、裸 `--execute`、连败后继续写） |

两者同目录时 `feature_list.json` 胜——它的存在才支撑得起完整契约。
只想被"看着"、不想被要求交作业的仓库，放一个 `.project-gate.json` 就够。

三种取值：

| 值 | 行为 |
|---|---|
| `'auto'`（默认） | 跟随会话工作目录上溯（最多 6 层）找标记文件 |
| 绝对路径 | 只钉这一个项目，别的项目一律 inert |
| `''` | 全部关闭 |

上溯有上限，是因为无上限的话，家目录里一个残留的标记会认领全场会话。
宁可不管，也不能管错。

```yaml
- id: project-gate
  config:
    projectRoot: 'auto'
    requireCouncil: true
    maxSteersPerTurn: 2
    language: 'zh'
```

| 键 | 默认 | 作用 |
|---|---|---|
| `enabled` | `true` | `false` = 在这里退休：根被强制为空串，三个钩子全部放行。项目可写在自己的 `.project-gate.json`，profile 里写则全局停用 |
| `projectRoot` | `'auto'` | `'auto'` 跟随会话上溯；绝对路径只钉一个项目；`''` 全关 |
| `mode` | `''` | `'full'` / `'lite'`；留空表示按标记推断（`feature_list.json`→full，其余→lite） |
| `markers` | `['feature_list.json', '.project-gate.json']` | 认领项目的文件名，顺序即优先级 |
| `requireAcceptance` | `true` | 查验收命令 |
| `requireCommit` | `true` | 查 commit |
| `requireProgressAppend` | `true` | 查 `progress.md` 是否追加 |
| `requireCouncil` | `true` | 查合议表 |
| `enforcePdfHybrid` | `true` | 拦裸 `--execute` 的 PDF 转换 |
| `denyAcceptanceEdit` | `true` | 拦删除验收条件 |
| `maxSteersPerTurn` | `2` | 一轮最多劝几次；`0` = 只记日志不拦 |
| `language` | `'zh'` | 文案语言（`zh` / `en`） |

**默认值就能用**，不需要先写配置。要覆盖才写；同名 `id` 的 patch 会**整段替换** config，
不是深合并，改一个键也要把整份写全。

### 项目自己那份配置

`.project-gate.json` 既是标记，也是项目自己的配置文件。只认这十个键：

`enabled`、`mode`、`requireAcceptance`、`requireCommit`、`requireProgressAppend`、
`requireCouncil`、`enforcePdfHybrid`、`denyAcceptanceEdit`、`maxSteersPerTurn`、`language`。

想停掉某个项目又不想搬走它的台账，写 `{"enabled": false}` 即可：
`project-gate off <dir>` 就是写这一行，`on` 把它删掉。

**`projectRoot` 与 `markers` 刻意不在此列**：被审对象不能把门禁指向别人的文件，也不能靠放宽
标记去认领父目录。作用域由会话与 profile 决定，不由被审的仓库决定。

优先级三层：项目文件 > profile 配置 > 标记推断。文件坏掉（含尾逗号）或带 UTF-8 BOM 都能读；
读不出来按"没有这份配置"处理并回落，不会因为一个逗号把门禁关死。

## 四、接入任意项目（CLI）

`bin/project-gate.mjs` 只依赖 Node 内建模块，**不需要 DSH 在跑、也不需要插件已装**，
任意 shell 里都能用：

```powershell
node <checkout>\bin\project-gate.mjs doctor               # 当前目录：接管了吗、什么模式、缺什么
node <checkout>\bin\project-gate.mjs init                 # 轻量接入：写 .project-gate.json
node <checkout>\bin\project-gate.mjs init D:\some\repo --full   # 完整接入：四件套一起建
```

`init` 的行为（防静默降级是重点）：

- 目录里已有 `feature_list.json` → 自动按 `full` 写，不会被压成 `lite`；
- 已经有显式 `mode` 的配置 → 只有 `--full` 会把它抬升，`--force` 不会抹掉它；
- `--full` 只补缺的文件，已有的跳过；`--force` 才覆盖（会覆盖 `progress.md` 的内容，慎用）；
- 新建的 `council/round-001-table.json` 是**待填骨架**，空表必被判 `council-invalid`——那是设计意图，
  不是 bug：骨架表示"还没合议"，不是"合议通过"。

`doctor` 只读，输出接管状态、模式、标记、文件三态、full 模式下的缺口清单，以及每张合议表缺哪些字段。

两种接入方式的区别：

| 做法 | 结果 |
|---|---|
| `init`（写 `.project-gate.json`） | 只拦三种旁路，不要求收工门四件 |
| `init --full` | 完整协议，收工门四件逐条查 |

新目录在该目录（或其子目录）启动的**新会话**里生效；已装插件的 JS 改动仍需重启 DSH。

## 五、它需要磁盘上的什么

- `feature_list.json` —— 从中读 `acceptance.cmd` 与失败计数
- `progress.md` —— 检查有没有追加
- `council/round-NNN-table.json` —— 检查合议是否完整（`templates/council-table.json` 是可直接改的样例）
- `projectRoot` 处有一个 git 仓库

这三样的模板都在 [`templates/`](./templates)，是从一套正在使用的协议实例复制出来的，按你的项目改写后再用。

## 六、验证

静态：

```powershell
node --check index.js
node --test test\policy.test.js test\council.test.js test\root.test.js test\scope.test.js
npm test                             # 同上，57 条
```

**必须写明确的测试文件路径**：`node --test test/` 在 Node 24 会报 `Cannot find module`，因为目录被当成模块解析。

装后实跑两件事：

1. 在 `projectRoot` 下新建一个文件，别的不动，然后让它收工 → 这一轮应该被拦回来，并指出缺的那一步。
2. 让它用裸 `--execute` 转一个 PDF → 应该被拒，并给出 `--mode hybrid` 的改法。

## 七、边界

- 按 shell 分隔符切段、逐段分词来认命令，但**不执行 shell**：认得 `git -C <dir> commit`、`cd repo && git commit`、`git.exe commit` 这类写法；藏在脚本文件里的 `node --test` 它仍然看不见。
- 只判断 commit 存在，不判断内容质量。
- 判定是**按会话**的：A 会话的 commit 不能替 B 会话交作业。
- 不拦 `git push`。推不推、推到哪，是人的决定。
- 不把模型的自然语言「我完成了」当证据。
- **最近的标记赢**：在 full 项目的子目录里放一个 `.project-gate.json`，那个子目录就变成 lite，不是整仓变 lite。要让它仍按 full 办，在那个文件里写 `mode: "full"`。

## 八、为什么只做本地

`full` 模式强绑一套具体的协议布局（`feature_list.json` 的字段形状、`acceptance.cmd` 的命名、`progress.md` 的位置）。上官方市场会误判所有规则不同的人。

能泛化的是 `lite` 那半：三条防绕过的守卫（改验收条件、裸 `--execute` 转 PDF、同一处连改三次），它们不预设任何协议。加上 `templates/` 那五个文件——项目照着抄出自己的协议——这才是这个包值得被别处用的部分。

官方市场本身也没有「提交审核」这个动作——它的形态是用户自己配 index URL。所以真正值得分发的是 `templates/` 里的文件，插件本体留在本地。

（`templates/` 现在是五个：多了 `council-table.json`。）

## 九、目录结构

```
<checkout>\
├── index.js              装配：三个钩子接起来，不做判定
├── bin\
│   └── project-gate.mjs  CLI：init / doctor，零宿主依赖，任意 shell 可用
├── lib\
│   ├── policy.js         全部判定纯函数，零宿主 import
│   ├── council.js        合议表校验：缺什么一次列全
│   ├── scope.js          标记识别、项目配置读取、模式推断
│   ├── text.js           ZH/EN 双表文案
│   └── state.js          单轮 tap：记调用、记结果、记劝了几次
├── test\
│   ├── policy.test.js    15 条断言，node --test 直接跑
│   ├── council.test.js   14 条，校验器的每条规则各一条
│   ├── root.test.js      13 条，造真实目录树验上溯与三态
│   ├── scope.test.js     15 条，标记优先级、配置过滤、BOM、lite/full 分流
│   └── fixtures\         四个 turn 样本
├── locale\               en / zh 展示元数据
├── templates\            协议模板（AGENTS / TOOLS / progress / feature_list / council-table）
├── docs\
│   ├── design.md         为什么是这三个钩子、为什么不用 pre-step、根怎么解析、合议层为什么长这样
│   ├── rules.md          判定规则表
│   └── reconnaissance.md 源码侦察记录（文件 + 行号）
├── tools\
│   └── sync-submit.mjs   去隐私化同步：重建 github submit\，--check 判落后
├── github submit\        公开快照（独立 git 仓，force-push 到同一远端）
├── package.json
├── cordis.patch.yml
└── icon.svg
```

## 十、发布与去隐私化同步（维护者）

这个仓库是公开的，`github submit/` 是它的去隐私化快照，推到同一个远端的 `main`。快照只重建、不手改：改主树，然后重新同步。

```powershell
node tools\sync-submit.mjs            # 重写快照的文件，保留它的 .git
node tools\sync-submit.mjs --check    # exit 0 = 已同步，3 = 落后
```

必须同步的时机：版本号变更、里程碑（一项 feature 收工或每满十个提交）、`README*` / `docs/` / `templates/` 的对外表述变化、以及对外宣布之前。`npm run sync:check` 就是那道门——快照落后算技术债，不算发版。

`tools/` 永不进快照：它的替换表原文正是要被删掉的东西。机器路径、本地用户名、维护者的镜像端点、一处高校图书馆引用都换成占位符；测试里的合成路径（`E:\p`、`E:\demo`）故意保留，因为断言拿它们做比较。快照里的 `PUBLISHING.md` 只列类别，同步输出 `residual scan (0)` 才说明没剩个人痕迹。

## 十一、许可

MIT，见 [LICENSE](./LICENSE)。
