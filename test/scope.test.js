/**
 * Scope tests: the second marker, the mode it implies, and the rule that a
 * project may configure its own behaviour but never its own scope.
 *
 * The cases that matter are the ones a human will hit: a repository with only
 * `.project-gate.json` must be guarded but not lectured; one with
 * `feature_list.json` must keep the close-out contract even if someone runs
 * `init` carelessly; a config file saved by Notepad with a BOM must still be
 * read; and `projectRoot` / `markers` written inside a project file must be
 * ignored, because the thing being judged does not get to pick the judge.
 */

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { resolveScope, withScope } from '../index.js'
import { decideTurnEnd } from '../lib/policy.js'
import {
  DEFAULT_MARKERS,
  MAX_ASCENT,
  PROJECT_FILE,
  defaultModeOf,
  findProject,
  markersOf,
  readProjectConfig,
  survey,
} from '../lib/scope.js'

const sandbox = () => mkdtemp(join(tmpdir(), 'gate-scope-'))

async function put(dir, name, body = '') {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, name), body, 'utf8')
}

async function armedWithProjectFile(dir, config = { mode: 'lite' }) {
  await put(dir, PROJECT_FILE, `${JSON.stringify(config)}\n`)
}

test('the mode a marker implies is the contract it can already keep', () => {
  assert.equal(defaultModeOf('feature_list.json'), 'full')
  assert.equal(defaultModeOf(PROJECT_FILE), 'lite')
  assert.equal(defaultModeOf(''), 'lite')
})

test('markers fall back to the default list and reject anything that is a path', () => {
  assert.deepEqual(markersOf({}), DEFAULT_MARKERS)
  assert.deepEqual(markersOf({ markers: [] }), DEFAULT_MARKERS)
  assert.deepEqual(markersOf({ markers: ['a.json'] }), ['a.json'])
  assert.deepEqual(markersOf({ markers: ['sub/a.json', 'a\\b.json', '.', '..', '  ', 'a.json'] }), ['a.json'])
  assert.deepEqual(markersOf({ markers: ['b.json', 'a.json', 'b.json'] }), ['b.json', 'a.json'])
})

test('a directory holding only .project-gate.json is a project', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'proj')
  await armedWithProjectFile(root)

  const hit = await findProject(join(root, 'src', 'deep'), DEFAULT_MARKERS)
  assert.deepEqual(hit, { root, marker: PROJECT_FILE })
})

test('feature_list.json wins when both markers sit in the same directory', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'proj')
  await armedWithProjectFile(root, { mode: 'lite' })
  await put(root, 'feature_list.json', '{"features":[]}')

  const hit = await findProject(root, DEFAULT_MARKERS)
  assert.deepEqual(hit, { root, marker: 'feature_list.json' })
})

test('the ascent is still bounded, so a marker high up cannot claim a session', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  await armedWithProjectFile(base)

  const beyond = join(base, ...Array.from({ length: MAX_ASCENT + 2 }, (_, i) => `d${i}`))
  await mkdir(beyond, { recursive: true })
  assert.deepEqual(await findProject(beyond, DEFAULT_MARKERS), { root: '', marker: '' })
})

test('an empty starting point finds nothing instead of climbing from cwd', async () => {
  assert.deepEqual(await findProject('', DEFAULT_MARKERS), { root: '', marker: '' })
})

test('a project config is filtered to the keys a project may set', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'proj')
  await put(root, PROJECT_FILE, JSON.stringify({
    mode: 'lite',
    language: 'en',
    requireCouncil: false,
    projectRoot: 'E:/elsewhere',
    markers: ['anything.txt'],
    unknownKey: 1,
  }))

  assert.deepEqual(await readProjectConfig(root), {
    mode: 'lite',
    requireCouncil: false,
    language: 'en',
  })
})

test('a config saved with a UTF-8 BOM is still honoured', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'proj')
  await mkdir(root, { recursive: true })
  await writeFile(join(root, PROJECT_FILE), `\uFEFF${JSON.stringify({ mode: 'lite' })}\n`, 'utf8')

  assert.deepEqual(await readProjectConfig(root), { mode: 'lite' })
  const facts = await survey(root)
  assert.equal(facts.mode, 'lite')
  assert.equal(facts.marker, PROJECT_FILE)
})

test('a broken config is ignored rather than fatal', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'proj')
  await put(root, PROJECT_FILE, '{ "mode": "lite", }')
  await put(root, 'feature_list.json', '{"features":[]}')

  assert.deepEqual(await readProjectConfig(root), {})
  const facts = await survey(root)
  assert.equal(facts.marker, 'feature_list.json')
  assert.equal(facts.mode, 'full')
})

test('survey reports the facts doctor prints, and reads nothing outside the directory', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'proj')
  await put(root, 'feature_list.json', '{"features":[]}')
  await put(root, 'progress.md', '# progress\n')
  await mkdir(join(root, '.git'), { recursive: true })
  await put(join(root, 'council'), 'round-002-table.json', '{}')

  const facts = await survey(root)
  assert.equal(facts.marker, 'feature_list.json')
  assert.equal(facts.mode, 'full')
  assert.equal(facts.hasFeatureList, true)
  assert.equal(facts.hasProgress, true)
  assert.equal(facts.hasGit, true)
  assert.deepEqual(facts.councilTables, ['round-002-table.json'])
})

test('lite keeps the guards but drops the close-out contract', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'proj')
  await armedWithProjectFile(root, { mode: 'lite' })

  const observation = {
    editedFeatureList: true,
    editedSource: true,
    touchedProgress: false,
    hasCommit: false,
    acceptanceRuns: [],
  }
  assert.deepEqual(decideTurnEnd(observation, { projectRoot: root, mode: 'lite' }), { kind: 'allow' })
  assert.equal(decideTurnEnd(observation, { projectRoot: root, mode: 'full' }).kind, 'steer')
})

test('a project file cannot re-point the root or widen the markers', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'proj')
  await put(root, PROJECT_FILE, JSON.stringify({
    mode: 'lite',
    projectRoot: 'E:/somebody/else',
    markers: ['*'],
  }))

  const scope = await resolveScope({ projectRoot: root, markers: DEFAULT_MARKERS })
  assert.equal(scope.root, root)
  assert.equal(scope.marker, PROJECT_FILE)
  assert.equal(scope.project.projectRoot, undefined)
  assert.equal(scope.project.markers, undefined)

  const merged = withScope({ projectRoot: 'E:/pinned', markers: ['x.json'] }, scope)
  assert.equal(merged.projectRoot, root)
  assert.deepEqual(merged.markers, ['x.json'])
})

test('the mode falls back to what the marker implies, then to the profile', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const full = join(base, 'full')
  const lite = join(base, 'lite')
  await put(full, 'feature_list.json', '{"features":[]}')
  await armedWithProjectFile(lite)

  const fullScope = await resolveScope({ projectRoot: full })
  assert.equal(withScope({ mode: '' }, fullScope).mode, 'full')

  const liteScope = await resolveScope({ projectRoot: lite })
  assert.equal(withScope({ mode: '' }, liteScope).mode, 'lite')

  // Three layers, in order: the project's own file, then the profile, then what
  // the marker implies. A project that says nothing takes the profile's choice;
  // one that says something keeps it even against a profile-wide 'full'.
  const silent = { ...liteScope, project: {} }
  assert.equal(withScope({ mode: 'full' }, silent).mode, 'full')
  assert.equal(withScope({ mode: 'full' }, liteScope).mode, 'lite')
})

test('an unset root still turns the gate off', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const bare = join(base, 'bare')
  await mkdir(bare, { recursive: true })

  const scope = await resolveScope({ projectRoot: '' }, { session: { header: { cwd: bare } } })
  assert.deepEqual(scope, { root: '', marker: '', project: {} })
  assert.equal(withScope({}, scope).projectRoot, '')
})

test('auto follows the session directory and re-reads when the markers change', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'proj')
  await armedWithProjectFile(root)
  const agent = { session: { header: { cwd: root } } }

  // Looking for feature_list.json only, this directory is not a project.
  assert.equal((await resolveScope({ projectRoot: 'auto', markers: ['feature_list.json'] }, agent)).root, '')
  // The default marker list finds it immediately — the cache must not have
  // remembered the first answer, because the question changed.
  assert.equal((await resolveScope({ projectRoot: 'auto' }, agent)).root, root)
})

test('a project can retire the gate for itself without moving its markers', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'proj')
  await put(root, 'feature_list.json', '{"features":[]}')
  await armedWithProjectFile(root, { enabled: false })

  // The marker is still there and still implies full — opting out is not a
  // downgrade of the contract, it is a statement that there is no contract here.
  const facts = await survey(root)
  assert.equal(facts.marker, 'feature_list.json')
  assert.equal(facts.mode, 'full')
  assert.equal(facts.enabled, false)

  const scope = await resolveScope({ projectRoot: 'auto' }, { session: { header: { cwd: root } } })
  const merged = withScope({}, scope)
  assert.equal(merged.enabled, false)
  assert.equal(merged.projectRoot, '')
  assert.equal(merged.mode, 'lite')

  // And with no root, the turn-end judgement has nothing to judge.
  const verdict = decideTurnEnd({ root: '', calls: [], steers: 0 }, merged)
  assert.equal(verdict.kind, 'allow')
})

test('enabled survives the project-key filter, and its absence means true', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'proj')
  await put(root, PROJECT_FILE, JSON.stringify({ enabled: false, mode: 'lite', unknownKey: 1 }))

  assert.deepEqual(await readProjectConfig(root), { enabled: false, mode: 'lite' })
  assert.equal((await survey(root)).enabled, false)
  assert.equal((await survey(join(base, 'nothing'))).enabled, true)
})
