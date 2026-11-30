> 这是模板，不是正在使用的协议：复制到你的项目根目录，按项目实际改写后再用。

# progress.md — 项目进度流水（每轮必须追加）

> 规则见 `AGENTS.md` §5。每轮结束前追加一条，**没有新条目的回合视为无效回合**。
> 新会话/新 agent 接手时，**只读最后 30 行 + 未完成的 feature**，不要全文重读。

---

## 模板（复制下面这段，替换尖括号内容）

```markdown
## <2026-01-01T10:00:00+08:00> | <F003> | <done|failed|blocked>
- 做了什么：<一句话，动词开头；改了哪些文件>
- 验收输出：
  ```
  <命令原文>
  <关键输出行，2–5 行，含退出码>
  ```
- 下一步：<下一项 feature id + 一句话>
- 风险/假设：<没有就写 none>
```

---

## 示例

```markdown
## 2026-11-29T22:45:04+08:00 | F001 | done
- 做了什么：新增 scripts/check_docs_index.py（246 行，仅标准库，只读），校验 docs 序号唯一、README 无死链、无漏项。
- 验收输出：
  ```
  C:\Python311\python.exe scripts\check_docs_index.py
  RESULT duplicate_numbers=0 dead_links=0 unindexed=0 -> PASS
  exit 0
  ```
- 下一步：F002 修 README 目录树顺序（13 排到了 05 与 06 之间）
- 风险/假设：校验器只查唯一性/死链/漏项，不查顺序 —— 顺序类缺陷需额外规则
```

```markdown
## 2026-11-29T23:10:00+08:00 | F004 | failed
- 做了什么：尝试用 pdftotext 提取扫描件，输出为空（0 字节）。
- 验收输出：
  ```
  pdftotext sample.pdf out.txt
  out.txt: 0 bytes
  exit 0
  ```
- 下一步：改走 D:\tools\PDF2MD 智能混合（TOOLS.md §3 已规定，本轮属违规旁路，已回滚）
- 风险/假设：HYPOTHESIS：该 PDF 是纯图像层，需 OCR；见 T3 咨询结论
```

---

## BLOCKED 段（没有就删掉整段）

```
BLOCKED: dependency | F005 依赖 F004，而 F004 连续失败 2 次，已触发 T3
BLOCKED: decision    | 需要用户决定输出目录（D:\out 还是项目内 out\）
```

## RISK 段（T2 复审发现的假通过风险，没有就删掉整段）

```
RISK: F002 的 acceptance 只检查「README 里出现该行」，未检查出现位置，顺序错误也能通过 —— 已补一条顺序断言
```

---

## 历史（新条目追加到这里之前，示例段落可删）

<!-- 从下面开始追加真实记录 -->
