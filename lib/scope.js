/**
 * Scope: which project a session is in, and what that project asks for.
 *
 * Two questions used to be answered in one place (`index.js`) with one answer:
 * "is there a feature_list.json above me?". That works for repositories that
 * already keep the full protocol, and it is why this plugin only ever policed
 * one project on a machine with dozens. The gate now accepts a second marker —
 * `.project-gate.json` — which carries no protocol of its own and doubles as the
 * project's own configuration file.
 *
 * Marker priority is deliberate: `feature_list.json` wins when both exist,
 * because its presence is what justifies the full close-out contract. A project
 * that only drops `.project-gate.json` gets the tool-layer guards and none of
 * the ceremony.
 *
 * Everything here is plain fs + path, so `bin/project-gate.mjs` can use it
 * without the DSH host, and the tests can run it against a temp directory.
 *
 * @module dsh-project-gate/scope
 */

import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { MODES } from './policy.js'

/** The marker that also carries per-project configuration. */
export const PROJECT_FILE = '.project-gate.json'

/**
 * Files that make a directory a project. Order is priority, and the ascent
 * stops at the nearest directory that carries any of them.
 */
export const DEFAULT_MARKERS = ['feature_list.json', PROJECT_FILE]

/**
 * How far up the tree to look. A stray marker in a home directory would
 * otherwise claim every session on the machine, so the walk is bounded: the
 * failure mode we accept is "did not police", never "policed the wrong thing".
 */
export const MAX_ASCENT = 6

/**
 * Keys a project may set for itself. `projectRoot` and `markers` are
 * deliberately absent: a repository that could re-point the root could police
 * someone else's files, and one that could widen `markers` could claim its
 * parent. Scope is decided by the session and the profile, never by the thing
 * being judged.
 */
export const PROJECT_KEYS = [
  'enabled',
  'mode',
  'requireAcceptance',
  'requireCommit',
  'requireProgressAppend',
  'requireCouncil',
  'enforcePdfHybrid',
  'denyAcceptanceEdit',
  'maxSteersPerTurn',
  'language',
]

const nonEmpty = (value) => typeof value === 'string' && value.trim().length > 0

/**
 * Marker list from a configuration, cleaned.
 *
 * A marker is a file name, not a path: `sub/feature_list.json` would make the
 * ascent depend on two directories at once and the cache key would no longer
 * describe what was looked for.
 */
export function markersOf(config) {
  const listed = Array.isArray(config?.markers) ? config.markers : []
  const clean = listed
    .map((marker) => String(marker ?? '').trim())
    .filter((marker) => marker && !marker.includes('/') && !marker.includes('\\') && marker !== '.' && marker !== '..')
  return clean.length > 0 ? Array.from(new Set(clean)) : DEFAULT_MARKERS
}

/** The first marker present in one directory, or '' when there is none. */
export async function firstMarker(dir, markers = DEFAULT_MARKERS) {
  for (const marker of markers) {
    try {
      if ((await stat(join(dir, marker))).isFile()) return marker
    } catch {
      // not here; try the next one
    }
  }
  return ''
}

/**
 * Walk up from `from` to the nearest directory carrying a marker.
 *
 * Returns both the root and which marker claimed it, because the marker decides
 * the default mode and the caller needs to know whether the project opted into
 * the full contract or merely asked to be guarded.
 *
 * @param {string} from
 * @param {string[]} [markers]
 * @returns {Promise<{root: string, marker: string}>}
 */
export async function findProject(from, markers = DEFAULT_MARKERS) {
  const start = String(from ?? '').trim()
  if (!start) return { root: '', marker: '' }

  let dir = start
  for (let depth = 0; depth <= MAX_ASCENT; depth += 1) {
    const marker = await firstMarker(dir, markers)
    if (marker) return { root: dir, marker }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return { root: '', marker: '' }
}

/**
 * The project's own configuration, filtered to the keys it is allowed to set.
 *
 * A malformed file is treated as absent rather than fatal: refusing to arm the
 * gate because a JSON file has a trailing comma would fail in the direction
 * that hides problems.
 */
export async function readProjectConfig(root) {
  if (!root) return {}
  let raw
  let text
  try {
    text = await readFile(join(root, PROJECT_FILE), 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      console.error('[project-gate]', `${PROJECT_FILE} unreadable:`, error?.message ?? error)
    }
    return {}
  }
  // Windows editors are happy to prepend a UTF-8 BOM, and `JSON.parse` chokes on
  // it. Left unhandled the whole file would be discarded — silently switching the
  // gate back to whatever the marker implies, which is exactly the kind of quiet
  // misbehaviour this file exists to prevent.
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (error) {
    console.error('[project-gate]', `${PROJECT_FILE} unreadable:`, error?.message ?? error)
    return {}
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}

  const out = {}
  for (const key of PROJECT_KEYS) {
    if (raw[key] === undefined || raw[key] === null) continue
    out[key] = raw[key]
  }
  return out
}

/**
 * The mode a project gets when its own file does not name one.
 *
 * `feature_list.json` means the repository already keeps acceptance commands
 * and a progress ledger, so the close-out contract is a door it can close.
 * Anything else gets the guards only.
 */
export function defaultModeOf(marker) {
  return marker === 'feature_list.json' ? 'full' : 'lite'
}

/** What each marker is, in one line, for `doctor` to print. */
export function markerMeaning(marker) {
  if (marker === 'feature_list.json') return '完整协议（收工门四件）'
  if (marker === PROJECT_FILE) return '轻量模式（只拦三种旁路）'
  return '未命中任何标记文件'
}

/**
 * Facts a human needs before trusting the gate in a given directory. Reads
 * nothing outside the directory and writes nothing at all.
 */
export async function survey(root, markers = DEFAULT_MARKERS) {
  const marker = root ? await firstMarker(root, markers) : ''
  const project = await readProjectConfig(root)

  let councilTables
  try {
    councilTables = (await readdir(join(root, 'council'))).filter((entry) => entry.endsWith('.json')).sort()
  } catch {
    councilTables = []
  }

  const kindOf = async (name) => {
    try {
      const info = await stat(join(root, name))
      return info.isFile() ? 'file' : info.isDirectory() ? 'dir' : 'other'
    } catch {
      return ''
    }
  }

  const named = String(project.mode ?? '').trim().toLowerCase()

  return {
    root,
    marker,
    markerMeaning: markerMeaning(marker),
    project,
    enabled: project.enabled !== false,
    mode: MODES.has(named) ? named : defaultModeOf(marker),
    hasFeatureList: (await kindOf('feature_list.json')) === 'file',
    hasProgress: (await kindOf('progress.md')) === 'file',
    hasGit: (await kindOf('.git')) !== '',
    councilTables,
  }
}
