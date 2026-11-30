> 这是模板，不是正在使用的协议：复制到你的项目根目录，按项目实际改写后再用。

# TOOLS.md — 本机「意图 → 工具」索引

> 用法：先按**意图**查这张表，命中就用它，不要另写脚本。
> 没命中 → 看宿主 skills 列表 → 仍没命中 → 先补一条到这里，再执行。
> 表中「需报预算」= 调用前先跟用户确认花费。

---

## 1. 外部模型（第二意见 / 评审 / 诊断）

| 意图 | 用什么 | 入口 | 成本 |
|---|---|---|---|
| 卡住要第二意见、方案评审、报错解释 | **gpt-consult** | skill `gpt-consult`；站点 `https://your-mirror.example/`（页面标题 ChatGPT）；走 Playwright MCP | 年订阅已付，**边际≈0** |
| 需要腾讯侧资料 / 长文润色 / 文档库 | **workbuddy-consult** | skill `workbuddy-consult` | 基本不花钱 |
| 需要豆包出 PPT 方案 / 文案 / 代码评审 | **doubao-work-consult** | skill `doubao-work-consult` | 基本不花钱 |
| 要它真跑命令、改文件、多步工具链 | **codex** | `codex`；或工具 `subagent_codex` | **需报预算**（USD 0.03–0.10/次） |
| 要整本书级上下文（>200k 通读/改写） | **claude** | `claude`；或 `subagent_claude_code` | **需报预算**（USD 0.18–0.28/次起） |

**纪律**：默认走 gpt-consult。咨询包必须打包成 zip（`QUESTION.md` + `DELTA.md` + `raw/` + `src/` + `contract/`）并落在 `<consult-dir>\` 或其下级目录。**提示词里禁止限字数**。

---

## 2. 文献 / 学术

| 意图 | 用什么 | 注意 |
|---|---|---|
| 跨库检索论文 | `search_papers`（默认聚合 S2+PubMed+arXiv+Google Scholar+中文） | 生物医学可只给 `sources:["pubmed"]` |
| 中文文献 | `search_chinese`（期刊/学位/会议） | 中文关键词，≤300 字 |
| 万方 | MCP `wanfang_literature_data`（`search` / `fulltext`） | 需要 docId |
| arXiv 全文 | `read_arxiv_paper` / `download_arxiv` | 免费 |
| 按 DOI 取全文 | `read_by_doi` / `download_by_doi` | 付费墙先查 §2.1 |
| 电子书（epub/pdf/mobi） | skill `zlib-ebooks`（`node scripts/doctor.mjs` 现探状态） | 不用于期刊全文 |
| 综述写作 / 去 AI 味 / 选题 | skills `literature-review-zh` / `de-ai-rigor` / `libai-skill` / `idea-spark` | |

### 2.1 拿不到全文时（固定顺序）

1. skill `library-access` → `node scripts/lookup.mjs <DOI或平台名>` 给 118 个库的三态判定。
2. 校外走 WebVPN `https://webvpn.<university>.edu.cn`（统一身份认证，浏览器直开）。
3. 仍拿不到 → 文献传递 `https://lib.<university>.edu.cn/<doc-delivery>`，或向作者 / ResearchGate 索取。
4. 引用时标明证据级别（摘要级 / 全文级）。

---

## 3. PDF / 文档

| 意图 | 用什么 | 注意 |
|---|---|---|
| **PDF → Markdown（唯一通道）** | **`D:\tools\PDF2MD` 智能混合** | 见下方硬规定 |
| 改 PDF（合并/拆分/水印/表单/签名/加密/涂黑） | skill `pdfkit-py` | 不用于 PDF→MD |
| Word / Excel / PPT 就地编辑 | 工具 `office_open` → `office_read` → `office_edit` → `office_render` → `office_save` | 走真实 Office/WPS 窗口 |
| 结构化 Office（Univer） | skills `univer` → `univer-doc` / `univer-sheet` / `univer-slide` | |

**PDF→MD 硬规定**（`~/.dsh/AGENTS.md` 第 2 节）：

```powershell
cd D:\tools\PDF2MD
C:\python\python3-12.3\python.exe -m app.core convert "<PDF 绝对路径>" --mode hybrid --execute --json
```

批量：`C:\python\python3-12.3\python.exe scripts\batch_vision.py "<目录>" --out "<导出目录>" --mode hybrid --workers 2`

- **裸 `--execute` 不是混合**（会落到结构化分支，产物变 `<名>_MD/`），必须带 `--mode hybrid`。
- 禁止 mineru / PaddleOCR / pytesseract / pdftotext / pdf-parse 等旁路。
- 产物：`<PDF名>_混合\<PDF名>.md` + `images\` + `.hybrid\report.json` + `.hybrid\page_gate.json`。

---

## 4. 演示 / 图表 / 图像

| 意图 | 用什么 | 注意 |
|---|---|---|
| 做 PPT（可编辑 PPTX + HTML） | skill `ppt-master`（= `<ppt-master>`，junction） | 版本看 `SKILL.md` 的 `version` |
| dsh-ppt 直出 | 工具 `ppt_create` / `ppt_edit` / `ppt_check` / `ppt_render` | 24 主题 + 20 示例 |
| 数据图表（Vega-Lite/ECharts） | skill `flint-chart` + `mcp__flint__*` | 本地 CSV 可直接接 |
| **科研图（可编辑）** | skill `plotfig-skill` | 先 `image-relay` 出参考稿 → PlotFig 出图 → 按 E0–E3 验收 |
| 生成位图 / 参考稿 | 工具 `generate_image`（本机 relay，`<relay-endpoint>`）或 skill `image-relay` | 科研终稿不得只交 PNG |
| 架构图 / 流程图 / 时序图 | skill `archify` | 输出可交互 HTML |

---

## 5. 代码 / 仓库

| 意图 | 用什么 |
|---|---|
| GitHub 检索 / 建 PR / 改 issue | MCP `github`（`search_code` / `create_pull_request` / `issue_write` / `pull_request_read` …） |
| 代码评审（真实 diff） | 工具 `code_review_preview` → `code_review_execute` |
| 安全审计 / 威胁建模 / 权属图 | skills `security-best-practices` / `security-threat-model` / `security-ownership-map` |
| 调试纪律 | skill `systematic-debugging`（先复现、先读源码） |
| 写测试 / TDD | skill `test-driven-development` |

---

## 6. 数据 / 金融 / 企业

| 意图 | 用什么 |
|---|---|
| A股/港股/美股行情、K线、资金流、龙虎榜、涨停池 | MCP `stock-sdk`（`get_a_share_quotes` / `get_history_kline` / `get_individual_fund_flow` / `get_dragon_tiger_detail` / `get_zt_pool` …） |
| 本地选股 / 板块 / 人气 | MCP `eastmoney-local`（`screen_stocks` / `get_sector_list` / `get_kline_local_or_net`） |
| 企业工商 / 风险 / 知产 / 经营 / 董监高 / 法律 / 标讯 | MCP `qcc-company` / `qcc-risk` / `qcc-ipr` / `qcc-operation` / `qcc-history` / `qcc-executive` / `qcc-tender` |
| 美国宏观（FRED/BLS/Treasury/EIA） | MCP `fred-local` / `bls-us-labour-statistics` / `us-treasury-fiscaldata` / `eia-us-energy-data` |
| 国际组织（世界银行/IMF/OECD/BIS/ILO/FAO） | MCP `world-bank-data360` / `imf-macroeconomic-statistics` / `oecd-public-statistics` / `bis-global-statistics` / `ilostat-labour-statistics` / `faostat-food-agriculture` |
| 财报 / 招股书 | MCP `sec-edgar-company-filings`（美股）/ `cninfo-direct`（A股） |
| 气候 / 地震 / 生物多样性 | MCP `noaa-climate-data` / `usgs-earthquake-catalog` / `gbif-global-biodiversity` |
| 预测市场（Polymarket/Kalshi） | `polymarket_*` / `kalshi_weather_edge` |
| 地理 / 路线 / 天气 | MCP `amap` / `baidu-map` / `openstreetmap-geospatial-data` |

---

## 7. 3D / 建模

| 意图 | 用什么 |
|---|---|
| Blender 建模 / 材质 / 灯光 / 相机 / 渲染 / 导出 | 工具 `blender_*`（`blender_python` / `blender_render` / `blender_export` …）+ skills `blender-*` |
| 从参考图/线稿重建 3D | skills `reference-to-3d` / `wireframe-to-3d` / `contour-to-mesh` / `multiview-fit-loop` |
| SketchUp | skill `sketchup-modeling` |

---

## 8. 浏览器 / 桌面

| 意图 | 用什么 |
|---|---|
| 真实浏览器自动化（登录态） | skill `playwright` / `playwright-interactive`；MCP `browser`（`browser_navigate` / `browser_snapshot` …） |
| Chrome DevTools 协议调试 | MCP `chrome-devtools` |
| Windows 桌面 UIA / OCR / 截图 | MCP `wincu`（`windows_computer_use_*`） |
| 系统截图 | skill `screenshot` |

**注意**：agent 不能向 DSH 宿主窗口发键鼠（`HOST_INPUT_DENIED`），只读 UIA 可用。

---

## 9. 写作 / 排版

| 意图 | 用什么 |
|---|---|
| 中文论文 LaTeX | skill `latex-cn-paper`（19 条铁律 + 模板 + 检查脚本） |
| 论文配图（TikZ/PGFPlots） | skill `latex-figure` |
| Markdown → LaTeX 工程 | skill `md-to-latex` |
| 中文学位论文 Word | skill `xiaolunwen-wordskill` |
| 公式安全编辑 | skill `markdown-math-safe` |

---

## 10. 记忆 / 上下文 / 运维

| 意图 | 用什么 |
|---|---|
| 查这台机器上「以前怎么做的」 | 工具 `deja_recall` / `deja_how` / `deja_fix` / `deja_blame`；skill `hindsight-coding-agent` |
| 跨会话读日志（会话卡死时） | `dsh-context-bridge` |
| 备份 / 恢复 DSH 配置 | 工具 `config_backup` / `config_import_plan` / `config_restore` |
| 插件管理 | 工具 `dshm_list` / `dshm_search` / `dshm_install` / `dshm_upgrade` |
| Windows 沙箱 ACL 报错 | skill `diagnose-windows-sandbox-acl` |
| 长任务进度上报 | `$DSH_PROGRESS_CLI run --task <id> -- <cmd>` 或写 `$DSH_PROGRESS_DIR/<task>.jsonl` |

---

## 11. 补充规则

- 同一工具连用 2 次都报同一错 → 停，走 `AGENTS.md` §4 T3（问 GPT），不要换第 3 种参数硬试。
- 任何「重启宿主 / 改全局配置」动作 → 先按 `~/.dsh/AGENTS.md` 的「宿主进程终止类操作」报影响并等确认。
- 新工具第一次用就成功 → 把「意图 + 命令 + 验证方式」补进本表，下一轮（或下一个 fresh agent）直接复用。
