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

## 2. 其它既有约定（不重复展开，只指路）

- 交付协议模板在 `templates/AGENTS.md`，那是**发给被管项目**的 T0–T3 规则，不是本项目自己的。
- 判定口径与每个 code 所防之物见 `docs/rules.md`；机制与设计取舍见 `docs/design.md`。
- 版本记 `CHANGELOG.md`，`package.json` 的 `version` 与之同步。

---

## 3. 提交纪律

- 一个提交只做一件事，信息用 `feat:` / `fix:` / `docs:` / `chore(release):` 前缀。
- 提交前工作区必须干净（`git status --porcelain` 为空是提交后的验收，不是提交前）。
- 不提交 `tmp/`、`node_modules/`、任何 `.bak`。
