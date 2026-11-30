/**
 * Pure judgement logic for dsh-project-gate.
 *
 * Nothing in this file imports the host. Every function takes plain data and
 * returns plain data, so the whole rule set can be exercised with
 * `node --test test/` long before the plugin is installed anywhere.
 */

export const WRITE_TOOLS = new Set([
  'write',
  'edit',
  'multi_edit',
  'apply_patch',
  'notebook_edit',
])

export const EXEC_TOOLS = new Set([
  'pwsh',
  'bash',
  'shell',
  'run_code',
  'wsl',
  'terminal_send',
  'terminal_open',
])

/** Files the protocol owns. Editing them is not "source work". */
export const STATE_FILES = new Set(['progress.md', 'feature_list.json'])

const SEPARATORS = /[\\/]+/

/** Last path segment, tolerant of Windows and POSIX separators. */
export function baseName(p) {
  const s = String(p ?? '')
  const parts = s.split(SEPARATORS)
  return parts[parts.length - 1] || ''
}

/** Collapse whitespace so a command can be compared after reformatting. */
export function squash(s) {
  return String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** The shell command a call would run, whichever field the tool uses. */
export function commandOf(call) {
  const a = call?.args ?? {}
  const c = a.command ?? a.cmd ?? a.script ?? a.code ?? a.text ?? a.stdin ?? ''
  return typeof c === 'string' ? c : ''
}

/** The file a write-like call targets. */
export function pathOf(call) {
  const a = call?.args ?? {}
  const p = a.file_path ?? a.filePath ?? a.path ?? a.filename ?? a.file ?? ''
  return typeof p === 'string' ? p : ''
}

export function isWrite(call) {
  return WRITE_TOOLS.has(call?.name)
}

export function isExec(call) {
  return EXEC_TOOLS.has(call?.name)
}

function isAbsolute(p) {
  return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\')
}

function normalize(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** True when `p` belongs to the configured project root. */
export function inProject(p, projectRoot) {
  const raw = String(p ?? '')
  if (!raw) return false
  if (!projectRoot) return true
  if (!isAbsolute(raw)) return true
  const target = normalize(raw)
  const root = normalize(projectRoot)
  return target === root || target.startsWith(root + '/')
}

/** Every file path a turn tried to write, in call order. */
export function writtenPaths(calls) {
  const out = []
  for (const call of calls ?? []) {
    if (!isWrite(call)) continue
    const p = pathOf(call)
    if (p) out.push(p)
  }
  return out
}

/** Did the turn touch one of the protocol's own files? */
export function touchedStateFile(calls, name) {
  return writtenPaths(calls).some((p) => baseName(p) === name)
}

/** Did the turn write anything outside progress.md / feature_list.json? */
export function editedSource(calls, projectRoot) {
  return writtenPaths(calls).some((p) => {
    if (STATE_FILES.has(baseName(p))) return false
    return inProject(p, projectRoot)
  })
}

/** Words that wrap a command without changing which subcommand runs. */
const WRAPPERS = new Set([
  'env',
  'time',
  'exec',
  'command',
  'nohup',
  'sudo',
  'doas',
  'nice',
  'ionice',
  'stdbuf',
])

/** git global options that consume the word after them. */
const GIT_OPTS_WITH_ARG = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--config-env',
  '--super-prefix',
  '--exec-path',
])

/** The git executable under any spelling: git, git.exe, C:\...\git.cmd. */
const GIT_FILE = /^git(?:\.exe|\.cmd|\.bat)?$/i

/** Split a command line into simple commands, keeping quoted text intact. */
export function segmentsOf(command) {
  const src = String(command ?? '')
  const out = []
  let buf = ''
  let quote = ''
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    if (quote) {
      if (ch === '\\' && quote === '"' && (src[i + 1] === '"' || src[i + 1] === '\\')) {
        buf += ch + src[i + 1]
        i += 1
        continue
      }
      if (ch === quote) quote = ''
      buf += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      buf += ch
      continue
    }
    if (ch === ';' || ch === '&' || ch === '|' || ch === '\n' || ch === '\r') {
      out.push(buf)
      buf = ''
      continue
    }
    buf += ch
  }
  out.push(buf)
  return out.map((s) => s.trim()).filter(Boolean)
}

/** Split one simple command into argv words, honouring quotes. */
export function tokensOf(segment) {
  const src = String(segment ?? '')
  const out = []
  let buf = ''
  let quote = ''
  let carried = false
  const flush = () => {
    if (carried) out.push(buf)
    buf = ''
    carried = false
  }
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    if (quote) {
      if (ch === quote) {
        quote = ''
        continue
      }
      if (ch === '\\' && quote === '"' && (src[i + 1] === '"' || src[i + 1] === '\\')) {
        buf += src[i + 1]
        carried = true
        i += 1
        continue
      }
      buf += ch
      carried = true
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      carried = true
      continue
    }
    if (/\s/.test(ch)) {
      flush()
      continue
    }
    buf += ch
    carried = true
  }
  flush()
  return out.filter((w) => w !== '')
}

/** Is this word the git executable, however the shell spelled it? */
function isGitWord(word) {
  const bare = String(word ?? '').replace(/^.*[\\/]/, '')
  return GIT_FILE.test(bare)
}

/**
 * The subcommand a simple command invokes, or null when it does not run git.
 * Leading wrappers and environment assignments are skipped, then git's global
 * options (with their values), so `git -C <dir> -c k=v commit` reads as commit.
 */
export function gitSubcommandOf(tokens) {
  const words = (tokens ?? []).map((w) => String(w)).filter((w) => w !== '')
  let i = 0
  while (i < words.length) {
    const word = words[i]
    if (WRAPPERS.has(word.toLowerCase())) {
      i += 1
      continue
    }
    if (!isGitWord(word) && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
      i += 1
      continue
    }
    break
  }
  if (!isGitWord(words[i])) return null
  i += 1
  while (i < words.length) {
    const word = words[i]
    if (word === '--') return null
    if (word.startsWith('-')) {
      i += GIT_OPTS_WITH_ARG.has(word) ? 2 : 1
      continue
    }
    return word
  }
  return null
}

/** Any executed command that invokes the git commit subcommand. */
export function hasGitCommit(calls) {
  return (calls ?? []).some((call) => {
    if (!isExec(call)) return false
    const command = commandOf(call)
    if (typeof command !== 'string' || !command) return false
    return segmentsOf(command).some((segment) => gitSubcommandOf(tokensOf(segment)) === 'commit')
  })
}

/** Acceptance commands declared by a parsed feature_list.json. */
export function acceptanceCommandsOf(list) {
  const out = []
  const walk = (features) => {
    for (const f of features ?? []) {
      const cmd = f?.acceptance?.cmd ?? f?.acceptance?.command
      if (typeof cmd === 'string' && cmd.trim()) out.push(cmd.trim())
      if (Array.isArray(f?.children)) walk(f.children)
    }
  }
  walk(list?.features)
  return out
}

/** Highest failure counter across the feature list. */
export function maxFailuresOf(list) {
  let max = 0
  const walk = (features) => {
    for (const f of features ?? []) {
      const n = Number(f?.failures)
      if (Number.isFinite(n) && n > max) max = n
      if (Array.isArray(f?.children)) walk(f.children)
    }
  }
  walk(list?.features)
  return max
}

/**
 * Runs of a declared acceptance command, with whatever the tool returned.
 * A run counts as passing only when the tool reported no error.
 */
export function acceptanceRuns(calls, commands) {
  const wanted = (commands ?? []).filter(Boolean).map(squash)
  const runs = []
  for (const call of calls ?? []) {
    if (!isExec(call)) continue
    const cmd = commandOf(call)
    if (!cmd) continue
    const hay = squash(cmd)
    const hit = wanted.find((w) => w.length > 0 && hay.includes(w))
    if (!hit) continue
    runs.push({
      command: hit,
      ok: call.ok !== false && !call.error,
      text: String(call.text ?? ''),
    })
  }
  return runs
}

/**
 * A bare `--execute` against a PDF is the documented misconfiguration: it
 * silently falls into the structured converter and writes `<name>_MD/`
 * instead of `<name>_混合/`. Hybrid, or any explicit workflow, is fine.
 */
export function looksBarePdfExecute(cmd) {
  const s = String(cmd ?? '')
  if (!s) return false
  if (!/--execute\b/.test(s)) return false
  if (/--mode\s+hybrid\b/.test(s)) return false
  if (/--workflow\b/.test(s)) return false
  if (/--mode\s*=\s*hybrid\b/.test(s)) return false
  return /\.pdf\b/i.test(s) || /pdf2md/i.test(s)
}

/**
 * Does a write-like call still carry an `acceptance` block?
 *
 * The protocol forbids rewriting a feature's acceptance to make it pass, so a
 * call that removes the block is refused before it runs.
 */
export function keepsAcceptance(call) {
  const a = call?.args ?? {}
  const name = call?.name

  if (name === 'write') {
    const content = String(a.content ?? '')
    return /"?acceptance"?\s*:/.test(content) || /\bacceptance\b/.test(content)
  }

  if (name === 'edit' || name === 'multi_edit') {
    const before = String(a.old_string ?? a.oldString ?? '')
    const after = String(a.new_string ?? a.newString ?? '')
    if (!/\bacceptance\b/.test(before)) return true
    return /\bacceptance\b/.test(after)
  }

  if (name === 'apply_patch') {
    const patch = String(a.input ?? a.patch ?? '')
    const lines = patch.split('\n')
    const removed = lines.filter((l) => l.startsWith('-') && /acceptance/.test(l)).length
    const added = lines.filter((l) => l.startsWith('+') && /acceptance/.test(l)).length
    if (!removed) return true
    return added > 0
  }

  return true
}

/**
 * How much ceremony a project owes at the end of a turn.
 *
 * `full` is the whole contract: acceptance ran, the work was committed,
 * progress.md carries a line, and a council round exists. It fits a repository
 * that already keeps `feature_list.json` / `progress.md` — the gate is the
 * thing that keeps those files honest.
 *
 * `lite` keeps the three pre-execution guards (`acceptance-edit`,
 * `pdf-bypass`, `repeat-failure`) and drops the close-out demands. That is the
 * mode for every other repository: an ordinary codebase has no progress ledger
 * to append to and no council of two models per turn, and demanding them there
 * means being steered twice a turn by a gate the project never asked for.
 *
 * Neither mode is a subset of the other's *judgement*: both still refuse to let
 * a turn delete its own acceptance block or hand a PDF to a bare `--execute`.
 */
export const MODES = new Set(['full', 'lite'])

/** Normalise a configured mode. An unknown or missing value means `full`. */
export function modeOf(config) {
  const raw = String(config?.mode ?? '').trim().toLowerCase()
  return MODES.has(raw) ? raw : 'full'
}

/** Whether this configuration runs the end-of-turn gate at all. */
export function turnGateOn(config) {
  return modeOf(config) === 'full'
}

/**
 * Gate a single tool call.
 *
 * @param {{name?: string, args?: object}} call
 * @param {object} config
 * @param {{projectRoot?: string, failures?: number}} meta
 * @returns {{kind: 'allow'} | {kind: 'deny', code: string}}
 */
export function decideToolCall(call, config, meta = {}) {
  const cfg = config ?? {}
  if (!cfg.projectRoot) return { kind: 'allow' }
  if (isWrite(call)) {
    const target = pathOf(call)
    if (target && !inProject(target, cfg.projectRoot)) return { kind: 'allow' }
  }

  if (
    cfg.denyAcceptanceEdit !== false &&
    isWrite(call) &&
    baseName(pathOf(call)) === 'feature_list.json' &&
    !keepsAcceptance(call)
  ) {
    return { kind: 'deny', code: 'acceptance-edit' }
  }

  if (cfg.enforcePdfHybrid !== false && isExec(call) && looksBarePdfExecute(commandOf(call))) {
    return { kind: 'deny', code: 'pdf-bypass' }
  }

  if (Number(meta.failures ?? 0) >= 3 && isWrite(call)) {
    const target = baseName(pathOf(call))
    if (target && target !== 'progress.md' && target !== 'feature_list.json') {
      return { kind: 'deny', code: 'repeat-failure' }
    }
  }

  return { kind: 'allow' }
}

/**
 * Gate the end of a turn.
 *
 * Only observable facts are consulted: which files were written, whether a
 * commit command ran, and whether a declared acceptance command ran cleanly.
 * Nothing here guesses at intent.
 *
 * @param {object} obs
 * @param {object} config
 * @returns {{kind: 'allow'} | {kind: 'steer', code: string, codes: string[]}}
 */
export function decideTurnEnd(obs, config) {
  const cfg = config ?? {}
  const o = obs ?? {}
  if (!cfg.projectRoot) return { kind: 'allow' }
  // In lite mode the close-out contract is not part of the deal, so there is
  // nothing to be missing. The guards in decideToolCall still apply.
  if (!turnGateOn(cfg)) return { kind: 'allow' }

  const missing = []

  if (cfg.requireAcceptance !== false && o.editedFeatureList) {
    const passed = (o.acceptanceRuns ?? []).some((r) => r.ok)
    if (!passed) missing.push('acceptance')
  }

  if (o.editedSource) {
    if (cfg.requireCommit !== false && !o.hasCommit) missing.push('commit')
    if (cfg.requireProgressAppend !== false && !o.touchedProgress) missing.push('progress')
  }

  if (missing.length === 0) return { kind: 'allow' }
  return { kind: 'steer', code: missing[0], codes: missing }
}
