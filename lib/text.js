/**
 * Messages the gate speaks. Kept apart from the rules so wording can change
 * without touching a decision, and so both languages stay in one place.
 */

const ZH = {
  acceptance:
    '本轮把 feature 标成了完成，但没有看到该项目 acceptance 命令的成功输出。先跑验收，把命令与关键行贴进 progress.md，再收工。',
  commit:
    '本轮改了源码但没有 git commit。先提交（消息里写清 feature id 与一句话结论），再收工。',
  progress:
    '本轮改了源码但没有往 progress.md 追加记录。补一条：时间 | feature | 做了什么 | 验收输出 | 下一步。',
  'acceptance-edit':
    '改 acceptance 让自己通过是硬禁止。要么改实现，要么把失败写进 progress.md 的 BLOCKED 段并停手。',
  'pdf-bypass':
    'PDF 转 Markdown 必须走智能混合：`python -m app.core convert "<PDF>" --mode hybrid --execute --json`。裸 `--execute` 会落到结构化转换，产物是 `_MD/` 而不是 `_混合/`。',
  'repeat-failure':
    '同一 feature 已失败 3 次，禁止再原样重试。把 QUESTION.md / DELTA.md / raw/ / src/ / contract/ 打包到 `<consult-dir>\\` 下级目录，走 T3 问外部模型。',
  'council-missing':
    '本轮改了源码，但没有留下合议表。这一项目的立意不是「跑过验收就算过」，而是两份独立判断再综合：先在 `council/round-NNN-request.md` 写清争议点与证据，走 gpt-consult 问外部模型，回答存 `council/round-NNN-response.md`，再写 `council/round-NNN-table.json`（self / external / synthesis 三块，synthesis.next_action 必须写，它会作为下一轮的输入）。',
  'council-invalid':
    '合议表存在但不完整，缺：{missing}。缺 external 说明还没有第二份判断；缺 synthesis.next_action 说明这一轮不打算影响下一轮——两者都不算完成。',
}

const EN = {
  acceptance:
    'This turn marked a feature done, but no successful run of its acceptance command was observed. Run the acceptance first, paste the command and its key line into progress.md, then close the turn.',
  commit:
    'This turn edited source files without a git commit. Commit first, naming the feature id and the conclusion in the message.',
  progress:
    'This turn edited source files without appending to progress.md. Add one line: time | feature | what changed | acceptance output | next step.',
  'acceptance-edit':
    'Rewriting acceptance so the feature passes is forbidden. Fix the implementation, or record the failure under BLOCKED in progress.md and stop.',
  'pdf-bypass':
    'PDF to Markdown must use the hybrid pipeline: `python -m app.core convert "<PDF>" --mode hybrid --execute --json`. A bare `--execute` falls through to the structured converter and writes `_MD/` instead of `_混合/`.',
  'repeat-failure':
    'This feature has failed three times. Do not retry it unchanged. Package QUESTION.md / DELTA.md / raw/ / src/ / contract/ and escalate.',
  'council-missing':
    'This turn edited source without leaving a council table. The point of this project is not "acceptance ran", it is two independent readings reconciled: write the disputed point and its evidence into `council/round-NNN-request.md`, consult an external model through gpt-consult, save the answer as `council/round-NNN-response.md`, then write `council/round-NNN-table.json` with self / external / synthesis. synthesis.next_action is mandatory — it is what the next round inherits.',
  'council-invalid':
    'The council table exists but is incomplete; missing: {missing}. No external block means there is no second judgement yet; no synthesis.next_action means this round does not intend to affect the next one. Neither counts as done.',
}

const TABLE = { zh: ZH, en: EN }

/**
 * @param {string} code
 * @param {string} [language]
 * @param {object} [vars]
 * @returns {string}
 */
export function t(code, language, vars) {
  const lang = language === 'en' ? 'en' : 'zh'
  const table = TABLE[lang] ?? ZH
  let text = table[code] ?? ZH[code] ?? String(code)
  for (const [k, v] of Object.entries(vars ?? {})) {
    text = text.split(`{${k}}`).join(String(v))
  }
  return text
}

/** Both languages, for logs and for the install-time self check. */
export function codes() {
  return Object.keys(ZH)
}
