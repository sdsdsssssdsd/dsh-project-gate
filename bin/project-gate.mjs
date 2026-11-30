#!/usr/bin/env node
/**
 * project-gate — the two commands a person actually needs.
 *
 *   project-gate doctor [dir]          what will happen to sessions in this dir
 *   project-gate init [dir] [--full]   make this directory a project
 *
 * Deliberately standalone: it imports `lib/scope.js` and `lib/council.js` and
 * nothing from the DSH host, so it runs before the plugin is installed, from any
 * shell, and on a machine where DSH is not running.
 *
 * Subcommands are chosen over flags because the question that brings someone
 * here is "is this directory being policed, and what does it owe?" — `doctor`
 * answers it, `init` changes it. Nothing here writes outside `dir`.
 *
 * @module dsh-project-gate/bin
 */

import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { councilSkeleton, latestTable, validateCouncil } from '../lib/council.js'
import {
  PROJECT_FILE,
  defaultModeOf,
  markersOf,
  readProjectConfig,
  survey,
} from '../lib/scope.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const TEMPLATES = join(HERE, '..', 'templates')

const GREEN = '\u001b[32m'
const YELLOW = '\u001b[33m'
const RED = '\u001b[31m'
const DIM = '\u001b[2m'
const OFF = '\u001b[0m'

const paint = (color, text, tty) => (tty ? `${color}${text}${OFF}` : text)

function usage(tty) {
  const head = (text) => paint('\u001b[1m', text, tty)
  return [
    head('project-gate') + ' — 让门禁管到每个项目，而不是只有装了完整协议的那一个。',
    '',
    head('用 法'),
    '  project-gate doctor [dir]          只读：这个目录会不会被接管、接管后要求什么',
    '  project-gate init   [dir]          轻量接入：写 .project-gate.json（只拦三种旁路）',
    '  project-gate init   [dir] --full   完整接入：另加 feature_list.json / progress.md / council/',
    '  project-gate off    [dir]          停用：写 .project-gate.json 的 enabled:false（标记与台账不动）',
    '  project-gate on     [dir]          恢复：删掉 enabled 键，回到默认接管',
    '',
    head('选 项'),
    '  --full     完整协议（收工门四件：acceptance → progress → commit → council）',
    '  --force    覆盖已存在的同名文件（默认跳过；会覆盖 progress.md 的内容，慎用）',
    '  --json     机器可读输出（doctor 用）',
    '',
    head('要 点'),
    '  · 默认目录是当前目录；相对路径按当前目录解析。',
    '  · 标记文件优先级：feature_list.json > .project-gate.json。',
    '  · 项目自己的 .project-gate.json 只能设行为键，不能改根、不能改标记（见 lib/scope.js）。',
    '  · 装好的插件改 JS 要重启 DSH 才生效；本命令自身即时可用。',
  ].join('\n')
}

function parseArgv(argv) {
  const args = argv.slice(2)
  const options = { command: '', dir: '', full: false, force: false, json: false, help: false }
  for (const arg of args) {
    if (arg === '--full') options.full = true
    else if (arg === '--force') options.force = true
    else if (arg === '--json') options.json = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg.startsWith('-')) throw new Error(`不认识的选项：${arg}`)
    else if (!options.command) options.command = arg
    else if (!options.dir) options.dir = arg
    else throw new Error(`多余参数：${arg}`)
  }
  return options
}

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function writeOnce(path, content, force, actions) {
  const already = await exists(path)
  if (already && !force) {
    actions.push({ path, state: 'skipped', why: '已存在' })
    return false
  }
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content, 'utf8')
  actions.push({ path, state: already ? 'overwrote' : 'created' })
  return true
}

/**
 * The template's first line says "this is a template, not a live protocol" —
 * true where it ships, wrong once copied into a project that now lives by it.
 * Rewriting that one line is cheaper than keeping a second near-identical copy.
 */
async function progressFromTemplate() {
  const raw = await readFile(join(TEMPLATES, 'progress.md'), 'utf8')
  return raw.replace(
    /^.*这是模板.*$/m,
    '本文件是**正在使用**的进度账本：每轮结束前追加一条，验收输出要贴命令与关键行。',
  )
}

async function init(dir, options) {
  const actions = []

  await mkdir(dir, { recursive: true })

  // Never silently downgrade. A directory that already keeps `feature_list.json`
  // (or already says mode:full) is owed the full contract; writing
  // `{"mode":"lite"}` there would switch the close-out gate off as a side effect
  // of "just run init". So the mode is only written when it differs from what the
  // marker already implies, and `--full` is the only way to raise it.
  const facts = await survey(dir, markersOf({}))
  const implied = facts.mode // '' when nothing is armed yet
  const mode = options.full || implied === 'full' ? 'full' : 'lite'

  // Preserve whatever the file already says; state the mode out loud only when
  // creating the file or when `--full` raises it. An existing `mode` is never
  // stripped on `--force`, because that would be a silent downgrade.
  const existing = facts.project ?? {}
  const hadMode = typeof existing.mode === 'string' && existing.mode.trim() !== ''
  const body = { ...existing }
  if (options.full) body.mode = 'full'
  else if (!hadMode) body.mode = mode

  const projectFile = join(dir, PROJECT_FILE)
  // `--full` is an explicit request to raise the contract, so it may rewrite the
  // mode without `--force`; anything else still needs `--force` to touch an
  // existing file.
  const modeUpgrade = options.full && hadMode && existing.mode !== 'full'
  await writeOnce(
    projectFile,
    `${JSON.stringify(body, null, 2)}\n`,
    options.force || modeUpgrade,
    actions,
  )

  if (options.full) {
    await writeOnce(
      join(dir, 'feature_list.json'),
      await readFile(join(TEMPLATES, 'feature_list.json'), 'utf8'),
      options.force,
      actions,
    )
    await writeOnce(join(dir, 'progress.md'), await progressFromTemplate(), options.force, actions)

    const table = join(dir, 'council', 'round-001-table.json')
    // Write the skeleton the validator actually accepts the *shape* of. The
    // shipped template used to put agree/conflict at the top level, which the
    // validator reads under synthesis — copying it produced an invalid table
    // every time. Skeleton is empty on purpose: filling it is the work.
    await writeOnce(table, `${JSON.stringify(councilSkeleton(1, ''), null, 2)}\n`, options.force, actions)
  }

  return {
    command: 'init',
    dir,
    mode,
    implied,
    hadMode,
    downgradeKept: mode === 'lite' && facts.hasFeatureList,
    actions,
  }
}

async function doctor(dir) {
  const markers = markersOf({})
  const facts = await survey(dir, markers)
  const project = await readProjectConfig(dir)

  const tables = []
  for (const name of facts.councilTables) {
    const path = join(dir, 'council', name)
    try {
      const table = JSON.parse(await readFile(path, 'utf8'))
      const { ok, missing } = validateCouncil(table)
      tables.push({ name, ok, missing })
    } catch (error) {
      tables.push({ name, ok: false, missing: [String(error?.message ?? error)] })
    }
  }

  const latest = latestTable(
    (await Promise.all(
      facts.councilTables.map(async (name) => {
        try {
          return JSON.parse(await readFile(join(dir, 'council', name), 'utf8'))
        } catch {
          return undefined
        }
      }),
    )).filter(Boolean),
  )

  return {
    command: 'doctor',
    dir,
    armed: facts.enabled && facts.marker !== '',
    enabled: facts.enabled,
    disabledBy: facts.enabled ? '' : PROJECT_FILE,
    marker: facts.marker,
    markerMeaning: facts.enabled
      ? facts.markerMeaning
      : `项目自行关闭（${PROJECT_FILE}: enabled=false）`,
    mode: facts.mode,
    // Only meaningful while the gate is on: it means the lite marker exists but
    // the full one wins. A disabled project is not shadowed, it is retired.
    shadowedBy: facts.enabled && facts.marker === 'feature_list.json' && (await exists(join(dir, PROJECT_FILE))) ? PROJECT_FILE : '',
    project,
    files: {
      featureList: facts.hasFeatureList,
      progress: facts.hasProgress,
      git: facts.hasGit,
    },
    council: { tables, latestRound: latest?.round ?? 0 },
    markers,
    defaults: defaultModeOf(facts.marker),
  }
}

function reportDoctor(facts, tty) {
  const out = []
  const yes = paint(GREEN, '是', tty)
  const no = paint(RED, '否', tty)
  out.push(`${paint('\u001b[1m', '目录', tty)} ${facts.dir}`)
  out.push(`${paint('\u001b[1m', '接管', tty)} ${facts.armed ? yes : no}  ${paint(DIM, facts.markerMeaning, tty)}`)

  if (!facts.enabled) {
    out.push('')
    out.push(`这个目录被 ${PROJECT_FILE} 里的 ${paint(YELLOW, 'enabled: false', tty)} 关掉了，会话在这里不受影响。`)
    out.push(`标记文件仍在（${facts.marker || '无'}），台账不用搬走。要恢复：project-gate on "${facts.dir}"`)
    return out.join('\n')
  }

  if (!facts.armed) {
    out.push('')
    out.push(`这个目录${paint(YELLOW, '不会', tty)}被接管，会话在这里不受影响。`)
    out.push(`要接入，二选一：`)
    out.push(`  project-gate init "${facts.dir}"          轻量：只拦 acceptance-edit / pdf-bypass / repeat-failure`)
    out.push(`  project-gate init "${facts.dir}" --full   完整：另加 acceptance / progress / commit / council`)
    return out.join('\n')
  }

  out.push(`${paint('\u001b[1m', '模式', tty)} ${facts.mode}${facts.mode === 'lite' ? paint(DIM, '（只拦三种旁路，不要求收工门四件）', tty) : paint(DIM, '（收工门四件）', tty)}`)
  out.push(`${paint('\u001b[1m', '标记', tty)} ${facts.marker}${facts.shadowedBy ? paint(DIM, `（另有一个 ${facts.shadowedBy}，但 feature_list.json 优先）`, tty) : ''}`)
  out.push(`${paint('\u001b[1m', '文件', tty)} feature_list=${facts.files.featureList ? '有' : '无'}  progress=${facts.files.progress ? '有' : '无'}  git=${facts.files.git ? '有' : '无'}`)

  if (facts.mode === 'full') {
    const missing = []
    if (!facts.files.featureList) missing.push('feature_list.json')
    if (!facts.files.progress) missing.push('progress.md')
    if (facts.council.tables.length === 0) missing.push('council/round-001-table.json')
    if (!facts.files.git) missing.push('.git（仓库）')
    if (missing.length > 0) {
      out.push(`${paint('\u001b[1m', '缺口', tty)} ${paint(YELLOW, missing.join('、'), tty)}`)
      out.push(paint(DIM, '  完整模式下这些会在收工门被逐条指出；补齐：project-gate init <dir> --full', tty))
    } else {
      out.push(`${paint('\u001b[1m', '缺口', tty)} ${paint(GREEN, '无', tty)}`)
    }
  } else if (facts.files.featureList) {
    out.push(
      paint(
        YELLOW,
        '注意：有 feature_list.json，但配置把模式压成了 lite —— 收工门四件是关着的。要打开：project-gate init "<dir>" --full',
        tty,
      ),
    )
  }

  if (facts.council.tables.length > 0) {
    out.push('')
    out.push(`${paint('\u001b[1m', '合议表', tty)} ${facts.council.tables.length} 张，最新第 ${facts.council.latestRound} 轮`)
    for (const table of facts.council.tables) {
      const mark = table.ok ? paint(GREEN, '✓', tty) : paint(RED, '✗', tty)
      const why = table.ok ? '' : paint(DIM, `  缺 ${table.missing.join(', ')}`, tty)
      out.push(`  ${mark} ${table.name}${why}`)
    }
  }

  out.push('')
  out.push(paint(DIM, '本命令只读；改行为编辑 .project-gate.json（enabled 等十键），改作用域改 profile 的 project-gate 配置。', tty))
  return out.join('\n')
}

/**
 * Flip the one switch a project owns for itself.
 *
 * Reads the file raw rather than through `readProjectConfig`, so keys this
 * version does not know about survive the rewrite. `off` writes
 * `enabled: false`; `on` removes the key instead of writing `true`, so a
 * project that never chose anything goes back to the default it inherits.
 */
async function setEnabled(dir, enabled) {
  const path = join(dir, PROJECT_FILE)
  let body = {}
  try {
    const raw = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed
  } catch (error) {
    if (error?.code !== 'ENOENT') throw new Error(`${path} 无法解析：${error.message}`)
  }

  let state
  if (enabled) {
    if (!('enabled' in body)) {
      state = 'already'
    } else {
      delete body.enabled
      state = 'rewrote'
    }
  } else {
    if (body.enabled === false) {
      state = 'already'
    } else {
      body.enabled = false
      state = 'rewrote'
    }
  }

  if (state === 'rewrote') {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, `${JSON.stringify(body, null, 2)}\n`, 'utf8')
  }
  return { dir, enabled, path, state }
}

function reportSwitch(result, tty) {
  const label = result.enabled ? '打开' : '关闭'
  const verb = result.state === 'already' ? paint(DIM, '已是该状态', tty) : paint(GREEN, '已写入', tty)
  const out = [`${paint('\u001b[1m', label, tty)} ${result.dir}  ${verb}  ${paint(DIM, result.path, tty)}`]
  if (!result.enabled) {
    out.push(paint(DIM, '标记文件与台账原样保留；插件在这个目录（及其子目录）不再判定任何东西。', tty))
  } else {
    out.push(paint(DIM, 'enabled 键已移除，回到默认（true）；接管与否仍由上一次 doctor 显示的 marker 决定。', tty))
  }
  return out.join('\n')
}

function reportInit(result, tty) {
  const out = []
  out.push(`${paint('\u001b[1m', '接入', tty)} ${result.dir}  ${paint(GREEN, result.mode, tty)}`)
  for (const action of result.actions) {
    const label =
      action.state === 'created'
        ? paint(GREEN, '新建', tty)
        : action.state === 'overwrote'
          ? paint(YELLOW, '覆盖', tty)
          : paint(DIM, '跳过', tty)
    out.push(`  ${label} ${action.path}${action.why ? paint(DIM, `（${action.why}）`, tty) : ''}`)
  }
  if (result.downgradeKept) {
    out.push(
      paint(
        YELLOW,
        `  注意：这个目录有 feature_list.json，但 ${PROJECT_FILE} 显式写了 mode:lite —— 收工门四件是关着的。要打开：project-gate init "${result.dir}" --full`,
        tty,
      ),
    )
  }
  out.push('')
  if (result.mode === 'lite') {
    out.push(paint(DIM, '轻量模式只拦三种旁路：改/删 acceptance、裸 --execute 转 PDF、同一 feature 失败三次后仍改源码。', tty))
    out.push(paint(DIM, '不要求 progress / commit / council；要那四件就加 --full。', tty))
  } else {
    // Only claim the skeleton exists when this run actually put it there.
    const wroteCouncil = result.actions.some((a) => a.path.endsWith('round-001-table.json') && a.state !== 'skipped')
    if (wroteCouncil) {
      out.push(paint(DIM, 'council/round-001-table.json 是待填骨架，空表会被判 council-invalid —— 那是设计意图，不是 bug。', tty))
    } else {
      out.push(paint(DIM, '模式已是 full；缺的文件看 project-gate doctor 的缺口清单。', tty))
    }
  }
  out.push(paint(DIM, '新会话在该目录（或其子目录）启动时生效；已装插件的 JS 改动仍需重启 DSH。', tty))
  return out.join('\n')
}

async function main() {
  const tty = process.stdout.isTTY === true && !process.env.NO_COLOR
  let options
  try {
    options = parseArgv(process.argv)
  } catch (error) {
    process.stderr.write(`${error.message}\n\n${usage(tty)}\n`)
    return 2
  }

  if (options.help) {
    process.stdout.write(`${usage(tty)}\n`)
    return 0
  }
  if (!options.command) {
    process.stdout.write(`${usage(tty)}\n`)
    return 1
  }

  const dir = resolve(options.dir || process.cwd())

  try {
    if (options.command === 'doctor') {
      const facts = await doctor(dir)
      process.stdout.write(
        options.json ? `${JSON.stringify(facts, null, 2)}\n` : `${reportDoctor(facts, tty)}\n`,
      )
      return 0
    }
    if (options.command === 'init') {
      const result = await init(dir, options)
      process.stdout.write(
        options.json ? `${JSON.stringify(result, null, 2)}\n` : `${reportInit(result, tty)}\n`,
      )
      return 0
    }
    if (options.command === 'off' || options.command === 'on') {
      const result = await setEnabled(dir, options.command === 'on')
      process.stdout.write(
        options.json ? `${JSON.stringify(result, null, 2)}\n` : `${reportSwitch(result, tty)}\n`,
      )
      return 0
    }
    process.stderr.write(`不认识的子命令：${options.command}\n\n${usage(tty)}\n`)
    return 2
  } catch (error) {
    process.stderr.write(`失败：${error?.message ?? error}\n`)
    return 1
  }
}

process.exitCode = await main()
