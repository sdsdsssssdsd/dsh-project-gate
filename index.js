/**
 * dsh-project-gate — a turn may not close on work that was not delivered.
 *
 * The plugin watches exactly three things:
 *
 *   1. `tools/pre-execute` — refuse three named bypasses before they run.
 *   2. `tools/result`      — remember what ran and whether it actually passed.
 *   3. `agent/turn-stopping` — before the turn closes, steer it back when the
 *                              project's own evidence is missing.
 *
 * It never writes feature status, never decides the next task, and never speaks
 * for the agent beyond "this turn is not done yet". With `projectRoot` set to ''
 * it is inert and every hook returns immediately; the default is 'auto', which
 * arms it only where a marker file actually exists.
 *
 * The judgement itself lives in `lib/` and is testable without the host.
 */
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'
import {
  acceptanceCommandsOf,
  decideToolCall,
  decideTurnEnd,
  editedSource,
  hasGitCommit,
  maxFailuresOf,
  MODES,
  touchedStateFile,
  turnGateOn,
} from './lib/policy.js'
import { DIR as COUNCIL_DIR, carryForward, latestTable, validateCouncil } from './lib/council.js'
import {
  DEFAULT_MARKERS,
  defaultModeOf,
  findProject,
  firstMarker,
  markersOf,
  readProjectConfig,
} from './lib/scope.js'
import { createTap } from './lib/state.js'
import { t } from './lib/text.js'

const NS = 'project-gate'
const SOURCE = { kind: 'user' }

export const name = 'project-gate'

export const DEFAULTS = {
  /**
   * The master switch, and the one a project may set for itself. `false` in a
   * project's `.project-gate.json` retires the gate there without moving its
   * markers or touching its ledger — a project that no longer wants to be
   * policed should not have to hide the files it still uses. Setting it in the
   * profile disables the gate everywhere.
   */
  enabled: true,
  /**
   * 'auto' follows the session's own working directory and arms the gate only
   * where a feature_list.json actually exists — that is what lets one install
   * serve every project instead of the single path hard-coded at setup time.
   * An absolute path pins the gate to one project; '' disables it everywhere.
   */
  projectRoot: 'auto',
  /**
   * How much ceremony a project owes. '' means "decide from the marker":
   * feature_list.json → full, .project-gate.json → lite. Naming a mode pins it
   * for every project.
   */
  mode: '',
  /**
   * Files that make a directory a project, in priority order. A project cannot
   * widen this for itself — see PROJECT_KEYS in lib/scope.js.
   */
  markers: DEFAULT_MARKERS,
  /** A feature flipped to done needs one passing acceptance run this turn. */
  requireAcceptance: true,
  /** Source edits must end in a commit, or the next session starts blind. */
  requireCommit: true,
  /** Source edits must leave a line in progress.md. */
  requireProgressAppend: true,
  /**
   * Source edits must also leave one reconciled round: self judgement, an
   * external reading, and the synthesis that names what the next round does.
   */
  requireCouncil: true,
  /** Refuse a PDF conversion that omits --mode hybrid / --workflow. */
  enforcePdfHybrid: true,
  /** Refuse a write to feature_list.json that drops an acceptance block. */
  denyAcceptanceEdit: true,
  /** Steers per turn before the gate stops insisting. */
  maxSteersPerTurn: 2,
  /** 'zh' or 'en'; anything else falls back to 'zh'. */
  language: 'zh',
}

/**
 * The schema is optional on purpose: a checkout installed by directory is not
 * copied into the profile, so a bare specifier may not resolve. When it does we
 * publish a real schema; when it does not the gate still works from DEFAULTS and
 * whatever the patch passes as `config`.
 */
export let Config
try {
  const { default: z } = await import('@deepseek-ai/schemastery')
  Config = z.object({
    enabled: z.boolean().default(DEFAULTS.enabled),
    projectRoot: z.string().default(DEFAULTS.projectRoot),
    mode: z.string().default(DEFAULTS.mode),
    markers: z.array(z.string()).default(DEFAULT_MARKERS),
    requireAcceptance: z.boolean().default(DEFAULTS.requireAcceptance),
    requireCommit: z.boolean().default(DEFAULTS.requireCommit),
    requireProgressAppend: z.boolean().default(DEFAULTS.requireProgressAppend),
    requireCouncil: z.boolean().default(DEFAULTS.requireCouncil),
    enforcePdfHybrid: z.boolean().default(DEFAULTS.enforcePdfHybrid),
    denyAcceptanceEdit: z.boolean().default(DEFAULTS.denyAcceptanceEdit),
    maxSteersPerTurn: z.number().default(DEFAULTS.maxSteersPerTurn),
    language: z.string().default(DEFAULTS.language),
  })
} catch {
  Config = undefined
}

function log(...args) {
  console.error('[project-gate]', ...args)
}

function languageOf(value) {
  return String(value ?? '').toLowerCase().startsWith('en') ? 'en' : 'zh'
}

function configOf(ctx, base) {
  let stored = {}
  try {
    const settings = ctx.get('settings')
    const read = settings?.get?.(NS)
    if (read && typeof read === 'object') stored = read
  } catch {
    stored = {}
  }
  const merged = { ...DEFAULTS, ...(base ?? {}), ...stored }
  const budget = Number(merged.maxSteersPerTurn)
  return {
    ...merged,
    maxSteersPerTurn: Number.isFinite(budget) ? Math.max(0, Math.min(9, Math.trunc(budget))) : DEFAULTS.maxSteersPerTurn,
    language: languageOf(merged.language),
  }
}

function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => (block && block.type === 'text' ? String(block.text ?? '') : ''))
    .join('\n')
}

/** Normalize one host execution + result into the shape lib/policy.js reads. */
function callOf(exec) {
  return {
    name: String(exec?.name ?? ''),
    args: exec?.arguments ?? {},
    done: false,
  }
}

function outcomeOf(result) {
  if (!result || typeof result !== 'object') return { ok: false, error: 'no result' }
  if (result.isError === true) {
    const failure = result.error ?? {}
    return {
      ok: false,
      error: String(failure.message ?? failure.code ?? 'error'),
      text: textOf(result.content),
    }
  }
  return { ok: true, text: textOf(result.content) }
}

async function readFeatureList(root) {
  if (!root) return { features: [] }
  try {
    const raw = await readFile(join(root, 'feature_list.json'), 'utf8')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : { features: [] }
  } catch (error) {
    if (error?.code !== 'ENOENT') log('feature_list.json unreadable:', error?.message ?? error)
    return { features: [] }
  }
}

/**
 * A project is recognised by a marker file, and the nearest one wins. Requiring
 * a marker — rather than arming on any directory the session happens to sit in —
 * is what keeps 'auto' from turning every scratch folder into a policed one.
 * The ascent is bounded (`MAX_ASCENT`): a stray marker in a home directory
 * would otherwise claim every session on the machine.
 *
 * Kept as a thin wrapper so callers that only want the path keep working; use
 * `resolveScope` when the marker matters, because it decides the default mode.
 */
export async function findProjectRoot(from, markers = DEFAULT_MARKERS) {
  return (await findProject(from, markers)).root
}

/**
 * Resolution is cached per (working directory, marker list) for half a minute: a
 * single turn issues dozens of tool calls, and a stat() walk per call would be a
 * real cost to pay for a fact that cannot change mid-turn. The marker list is
 * part of the key, so editing `markers` takes effect without waiting out the TTL.
 */
const rootCache = new Map()
const ROOT_TTL = 30_000

/**
 * The project this call belongs to, plus what it asks for.
 *
 * `projectRoot` still wins when pinned: an absolute path is an instruction, not a
 * hint. With 'auto' the anchor is the *session's own starting directory* — never a
 * per-call workdir, so one turn cannot hop between projects mid-flight.
 */
export async function resolveScope(cfg, agent) {
  const configured = String(cfg?.projectRoot ?? '').trim()
  const markers = markersOf(cfg)

  if (configured && configured !== 'auto') {
    const marker = await firstMarker(configured, markers)
    return { root: configured, marker, project: await readProjectConfig(configured) }
  }
  if (configured !== 'auto') return { root: '', marker: '', project: {} }

  const cwd = String(agent?.session?.header?.cwd ?? '')
  if (!cwd) return { root: '', marker: '', project: {} }

  const cacheKey = `${cwd}\u0000${markers.join('\u0000')}`
  const cached = rootCache.get(cacheKey)
  if (cached && Date.now() - cached.at < ROOT_TTL) return cached.scope

  const hit = await findProject(cwd, markers)
  const scope = {
    root: hit.root,
    marker: hit.marker,
    project: hit.root ? await readProjectConfig(hit.root) : {},
  }
  rootCache.set(cacheKey, { scope, at: Date.now() })
  return scope
}

/** Just the root, for callers that do not care how it was decided. */
export async function resolveRoot(cfg, agent) {
  return (await resolveScope(cfg, agent)).root
}

/**
 * Layer the project's own file over the profile's settings and settle the mode.
 *
 * Precedence is profile → project file → resolved root. `projectRoot` is not
 * negotiable here (a project may not re-point the gate at someone else's files),
 * and `mode` falls back to what the marker implies: a repository that keeps
 * `feature_list.json` already owes the full contract, while one that only drops
 * `.project-gate.json` asked for the guards and nothing more.
 */
export function withScope(cfg, scope) {
  const merged = { ...(cfg ?? {}), ...(scope?.project ?? {}) }
  // One switch turns every hook off: with no root the three hooks return before
  // they look at anything, so `enabled: false` needs no branch of its own.
  const enabled = merged.enabled !== false
  merged.enabled = enabled
  merged.projectRoot = enabled ? (scope?.root ?? '') : ''

  const named = String(merged.mode ?? '').trim().toLowerCase()
  merged.mode = enabled
    ? MODES.has(named) ? named : defaultModeOf(scope?.marker ?? '')
    : 'lite'

  const budget = Number(merged.maxSteersPerTurn)
  merged.maxSteersPerTurn = Number.isFinite(budget)
    ? Math.max(0, Math.min(9, Math.trunc(budget)))
    : DEFAULTS.maxSteersPerTurn
  merged.language = languageOf(merged.language)
  return merged
}

async function readJsonFile(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error?.code !== 'ENOENT') log(`${path} unreadable:`, error?.message ?? error)
    return undefined
  }
}

/** Every round table on disk, each tagged with its project-relative path. */
async function readCouncilTables(root) {
  let names = []
  try {
    names = await readdir(join(root, COUNCIL_DIR))
  } catch {
    return []
  }
  const tables = []
  for (const entry of names) {
    if (!entry.endsWith('.json')) continue
    const parsed = await readJsonFile(join(root, COUNCIL_DIR, entry))
    if (parsed && typeof parsed === 'object') tables.push({ ...parsed, path: `${COUNCIL_DIR}/${entry}` })
  }
  return tables
}

/** The last round's next action, as the line the current turn inherits. */
async function readCouncilCarry(root) {
  return carryForward(latestTable(await readCouncilTables(root)))
}

/** Project-relative form of a written path, whether or not it was absolute. */
export function toRel(root, path) {
  const raw = String(path ?? '')
  if (!raw) return ''
  const absolute = isAbsolute(raw) ? raw : join(root, raw)
  const rel = relative(root, absolute).replace(/\\/g, '/')
  return rel.startsWith('..') ? raw.replace(/\\/g, '/') : rel
}

/**
 * The council half of the turn gate. Returns a steer packet when the round has
 * no valid table, or undefined when the turn may close.
 *
 * Kept apart from lib/policy.js deliberately: policy judges the call log and
 * needs no filesystem; this judges a file and does. A table written but
 * incomplete is reported field by field — one gap per turn is how a five-line
 * fix becomes five turns.
 */
export async function councilVerdict(root, calls, cfg) {
  // Lite mode does not ask for a council round; there is nothing to judge.
  if (!turnGateOn(cfg)) return undefined
  if (cfg.requireCouncil === false) return undefined

  const edited = editedSource(calls, root)
  if (!edited) return undefined

  // Judge whatever round is on disk, not just what this turn happened to
  // write. A round table may legitimately be written early — at the end of the
  // previous round, as the thing its `next_action` sets up — and a table
  // written through a shell heredoc leaves no path in the tool call at all.
  // Requiring a write in *this* turn would reject both, and would make the
  // gate's answer depend on which tool the agent picked.
  const table = latestTable(await readCouncilTables(root))
  if (!table) return { code: 'council-missing', vars: {} }

  const { ok, missing } = validateCouncil(table)
  if (!ok) return { code: 'council-invalid', vars: { missing: missing.join(', ') } }
  return undefined
}

/** Steer text, with the previous round's next action in front of it. */
function compose(packet, carry, language) {
  const body = t(packet.code, language, packet.vars)
  return carry ? `${carry}\n\n${body}` : body
}

/** One identified, user-role steering message, built the way the host builds one. */
function steeringMessage(text) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: SOURCE,
  }
}

export function apply(ctx, config) {
  const tap = createTap()

  ctx.on('tools/pre-execute', async (exec, next) => {
    const profile = configOf(ctx, config)
    const scope = await resolveScope(profile, exec?.agent)
    const cfg = withScope(profile, scope)
    const root = scope.root
    if (!root) return next()

    const call = callOf(exec)
    const sessionId = exec?.agent?.session?.id
    const key = sessionId ? String(sessionId) : 'orphan'
    tap.begin(key, call)

    const failures = sessionId ? maxFailuresOf(await readFeatureList(root)) : 0
    const decision = decideToolCall(call, cfg, { projectRoot: root, failures })

    if (decision.kind === 'deny') {
      call.done = true
      call.ok = false
      call.error = decision.code
      return { kind: 'deny', reason: t(decision.code, cfg.language) }
    }
    return next()
  })

  ctx.on('tools/result', (exec, result) => {
    const sessionId = exec?.agent?.session?.id
    if (!sessionId) return
    tap.attach(String(sessionId), String(exec?.name ?? ''), outcomeOf(result))
  })

  ctx.on('agent/turn-stopping', async (data) => {
    const agent = data?.agent
    const sessionId = agent?.session?.id
    if (!agent || !sessionId) return

    const profile = configOf(ctx, config)
    const scope = await resolveScope(profile, agent)
    const cfg = withScope(profile, scope)
    const root = scope.root
    if (!root) return

    const key = String(sessionId)
    const calls = tap.calls(key)
    if (calls.length === 0) return

    const featureList = await readFeatureList(root)
    let packet = decideTurnEnd(
      {
        editedFeatureList: touchedStateFile(calls, 'feature_list.json'),
        editedSource: editedSource(calls, root),
        touchedProgress: touchedStateFile(calls, 'progress.md'),
        hasCommit: hasGitCommit(calls),
        acceptanceRuns: acceptanceRunsOf(calls, featureList),
      },
      cfg,
    )

    if (packet.kind !== 'steer') {
      const council = await councilVerdict(root, calls, cfg)
      if (!council) {
        tap.forget(key)
        return
      }
      packet = { kind: 'steer', code: council.code, codes: [council.code], vars: council.vars }
    }

    if (tap.steers(key) >= cfg.maxSteersPerTurn) {
      log(`turn ${String(data?.turn?.id ?? '?')} closed with ${packet.codes.join(', ')} still missing`)
      tap.forget(key)
      return
    }

    tap.countSteer(key)
    try {
      const carry = await readCouncilCarry(root)
      agent.steer(steeringMessage(compose(packet, carry, cfg.language)))
    } catch (error) {
      log('steer failed:', error?.message ?? error)
      tap.forget(key)
    }
  })

  ctx.effect(() => () => {
    tap.forget('orphan')
  }, 'project-gate.tap')
}

/** Acceptance runs, resolved against the commands the project declares. */
function acceptanceRunsOf(calls, featureList) {
  const commands = acceptanceCommandsOf(featureList)
  if (commands.length === 0) return []
  return calls
    .filter((call) => call.done === true && call.ok === true)
    .map((call) => ({
      call,
      ok: commands.some((command) => String(call.text ?? '').includes(command) || commandMatches(call, command)),
    }))
}

function commandMatches(call, command) {
  const args = call?.args ?? {}
  const raw = args.command ?? args.cmd ?? args.script ?? args.code ?? args.text ?? ''
  const flat = String(raw).replace(/\s+/g, ' ').trim()
  const want = String(command).replace(/\s+/g, ' ').trim()
  return want.length > 0 && flat.includes(want)
}
