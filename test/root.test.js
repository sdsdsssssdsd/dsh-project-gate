/**
 * Where the gate decides it is on duty.
 *
 * One install has to serve every project on the machine, so the root is
 * resolved per session, not baked into the profile. The tests below pin the
 * three states that matter: an explicit root, auto (follow the session's
 * working directory up to the nearest feature_list.json), and off (empty).
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { councilVerdict, findProjectRoot, resolveRoot, toRel } from '../index.js'
import { SCHEMA } from '../lib/council.js'

async function sandbox() {
  return mkdtemp(join(tmpdir(), 'gate-root-'))
}

async function armed(dir) {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'feature_list.json'), '{"features":[]}', 'utf8')
  return dir
}

test('a project root is found by walking up to its marker', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))

  const root = await armed(join(base, 'proj'))
  const deep = join(root, 'src', 'lib', 'deep')
  await mkdir(deep, { recursive: true })

  assert.equal(await findProjectRoot(deep), root)
  assert.equal(await findProjectRoot(root), root)
  assert.equal(await findProjectRoot(join(base, 'proj', 'src')), root)
})

test('a directory with no marker anywhere above resolves to nothing', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))

  assert.equal(await findProjectRoot(base), '')
  assert.equal(await findProjectRoot(''), '')
})

test('the ascent is bounded, so a stray marker high up cannot claim a session', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))

  // Marker at the top, eight levels of directories below it.
  await armed(base)
  let deep = base
  for (let i = 0; i < 8; i += 1) {
    deep = join(deep, `d${i}`)
    await mkdir(deep, { recursive: true })
  }

  assert.equal(await findProjectRoot(deep), '')
})

test('an explicit root is used as given', async () => {
  const cfg = { projectRoot: '<your-project>' }
  assert.equal(await resolveRoot(cfg, undefined), '<your-project>')
})

test('an empty root turns the gate off', async () => {
  assert.equal(await resolveRoot({ projectRoot: '' }, { session: { header: { cwd: 'E:/x' } } }), '')
  assert.equal(await resolveRoot({}, { session: { header: { cwd: 'E:/x' } } }), '')
})

test('auto follows the session working directory, not the plugin config', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))

  const root = await armed(join(base, 'one'))
  const other = await armed(join(base, 'two'))
  const work = join(root, 'pkg')
  await mkdir(work, { recursive: true })

  const cfg = { projectRoot: 'auto' }
  assert.equal(await resolveRoot(cfg, { session: { header: { cwd: work } } }), root)
  // A second session in a different project gets that project, from the same config.
  assert.equal(await resolveRoot(cfg, { session: { header: { cwd: other } } }), other)
})

test('auto without a session working directory stays off rather than guessing', async () => {
  assert.equal(await resolveRoot({ projectRoot: 'auto' }, undefined), '')
  assert.equal(await resolveRoot({ projectRoot: 'auto' }, { session: {} }), '')
  assert.equal(await resolveRoot({ projectRoot: 'auto' }, { session: { header: {} } }), '')
})

test('a path is reported relative to the project, and never disguised', () => {
  assert.equal(toRel('E:/proj', ''), '')
  assert.equal(toRel('E:/proj', 'src/a.js'), 'src/a.js')
  assert.equal(toRel('E:/proj', 'E:\\proj\\src\\a.js'), 'src/a.js')
  // Outside the root has to stay recognisable as outside: either a relative
  // path climbing out, or the absolute path it really is. What it must never
  // do is come back looking like something that lives inside the project.
  const outside = toRel('E:/proj', 'E:/elsewhere/a.js')
  assert.ok(
    outside.startsWith('..') || outside === 'E:/elsewhere/a.js',
    `outside path came back as ${outside}`,
  )
  assert.ok(!outside.startsWith('src/'))
})

const writes = (...paths) => paths.map((p) => ({ name: 'write', args: { file_path: p } }))

test('council is optional when the config says so', async () => {
  const verdict = await councilVerdict('E:/proj', writes('index.js'), { requireCouncil: false })
  assert.equal(verdict, undefined)
})

test('a turn that only touched the protocol files owes no council', async () => {
  const verdict = await councilVerdict(
    'E:/proj',
    writes('progress.md', 'feature_list.json'),
    { requireCouncil: true },
  )
  assert.equal(verdict, undefined)
})

test('editing source without a council table is the missing case', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))

  const verdict = await councilVerdict(base, writes('index.js'), { requireCouncil: true })
  assert.equal(verdict.code, 'council-missing')
})

test('an incomplete table reports every gap it found', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))

  await mkdir(join(base, 'council'), { recursive: true })
  await writeFile(
    join(base, 'council', 'round-001.json'),
    JSON.stringify({ schema: SCHEMA, round: 1, subject: 's', self: { verdict: 'v' } }),
    'utf8',
  )

  const verdict = await councilVerdict(base, writes('index.js'), { requireCouncil: true })
  assert.equal(verdict.code, 'council-invalid')
  assert.ok(verdict.vars.missing.includes('synthesis'))
  assert.ok(verdict.vars.missing.includes('self.claim'))
})

test('a complete table closes the requirement', async (t) => {
  const base = await sandbox()
  t.after(() => rm(base, { recursive: true, force: true }))

  await mkdir(join(base, 'council'), { recursive: true })
  await writeFile(
    join(base, 'council', 'round-001.json'),
    JSON.stringify({
      schema: SCHEMA,
      round: 1,
      subject: 's',
      self: { verdict: 'v', claim: 'c', evidence: [{ path: 'index.js' }] },
      external: { channel: 'gpt-consult', verdict: 'v', evidence: [{ quote: 'q' }] },
      synthesis: {
        decision: 'd',
        agree: ['a'],
        conflict: [],
        rationale: 'r',
        next_action: 'n',
      },
    }),
    'utf8',
  )

  const verdict = await councilVerdict(base, writes('index.js'), { requireCouncil: true })
  assert.equal(verdict, undefined)
})
