/**
 * The council contract, tested as data rather than as a workflow.
 *
 * Every assertion here is about one question: could this table have been
 * produced by a turn that never consulted anybody? The checks that look
 * pedantic — channel required, comparison required, next_action required — are
 * exactly the ones that separate a second reading from a second guess.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ADOPTED,
  DIR,
  FILES,
  SCHEMA,
  carryForward,
  councilSkeleton,
  isCouncilArtifact,
  isCouncilTable,
  latestTable,
  roundOf,
  validateCouncil,
} from '../lib/council.js'

function complete(overrides = {}) {
  return {
    schema: SCHEMA,
    round: 1,
    at: '2026-11-30T00:00:00.000Z',
    subject: 'why the gate never fired',
    self: {
      verdict: 'the hook ran, the root was empty',
      claim: 'projectRoot defaulted to "" so every hook returned early',
      evidence: [{ path: 'index.js', quote: "projectRoot: ''" }],
      confidence: 0.8,
    },
    external: {
      channel: 'gpt-consult',
      endpoint: 'https://share.zhangpiao.cool/',
      verdict: 'same reading',
      claim: 'an inert default is invisible, not safe',
      evidence: [{ quote: 'a gate that cannot fire reads like a gate that passed' }],
      confidence: 0.7,
      raw: '',
    },
    synthesis: {
      decision: "make the default 'auto'",
      agree: ['inert-by-default hides the failure'],
      conflict: [{ topic: 'who arms the gate', adopted: 'self', why: 'the host already knows the cwd' }],
      rationale: 'the session header carries cwd, so the plugin can resolve the root itself',
      next_action: 'resolve the root from session.header.cwd and test the fallback',
    },
    ...overrides,
  }
}

test('a round number is read out of whatever the file is called', () => {
  assert.equal(roundOf('council/round-003.json'), 3)
  assert.equal(roundOf('council/round-3.json'), 3)
  assert.equal(roundOf('council/round_012.json'), 12)
  assert.equal(roundOf('council\\round-007.json'), 7)
  assert.equal(roundOf('council/notes.json'), 0)
  assert.equal(roundOf(undefined), 0)
})

test('the newest table wins by round, then by path', () => {
  assert.equal(latestTable([]), undefined)
  assert.equal(latestTable(undefined), undefined)

  const older = { round: 1, path: `${DIR}/round-001.json` }
  const newer = { round: 2, path: `${DIR}/round-002.json` }
  assert.equal(latestTable([older, newer]).round, 2)
  assert.equal(latestTable([newer, older]).round, 2)

  // Ties are broken by path, not by "which looks newer": `round-002.json`
  // sorts after `round-002-retry.json` because '.' > '-'. Predictable beats
  // clever here — a retry that must win should get its own round number.
  const tied = { round: 2, path: `${DIR}/round-002-retry.json` }
  assert.equal(latestTable([tied, newer]).path, `${DIR}/round-002.json`)
})

test('an empty table names every gap at once', () => {
  const { ok, missing } = validateCouncil({})
  assert.equal(ok, false)
  for (const field of ['schema', 'round', 'subject', 'self', 'external', 'synthesis']) {
    assert.ok(missing.includes(field), `expected ${field} in ${missing.join(', ')}`)
  }
  assert.equal(validateCouncil(null).ok, false)
  assert.deepEqual(validateCouncil(null).missing, ['table'])
})

test('a table that consulted nobody is not a council table', () => {
  const table = complete()
  delete table.external
  const { ok, missing } = validateCouncil(table)
  assert.equal(ok, false)
  assert.ok(missing.includes('external'))
})

test('the external channel is required: it is the proof a model was asked', () => {
  const table = complete()
  table.external.channel = '   '
  const { ok, missing } = validateCouncil(table)
  assert.equal(ok, false)
  assert.deepEqual(missing, ['external.channel'])
})

test('an external claim without a quote is an assertion, not a reading', () => {
  const table = complete()
  table.external.evidence = [{ path: 'nowhere.md' }]
  const { ok, missing } = validateCouncil(table)
  assert.equal(ok, false)
  assert.ok(missing.includes('external.evidence'))
})

test('two identical verdicts still owe a record of what was compared', () => {
  const table = complete()
  table.synthesis.agree = []
  table.synthesis.conflict = []
  const { ok, missing } = validateCouncil(table)
  assert.equal(ok, false)
  assert.ok(missing.includes('synthesis.comparison'))
})

test('a round that does not name a next action does not affect the next round', () => {
  const table = complete()
  table.synthesis.next_action = ''
  const { ok, missing } = validateCouncil(table)
  assert.equal(ok, false)
  assert.deepEqual(missing, ['synthesis.next_action'])
})

test('every divergence must say which side won and why', () => {
  const table = complete()
  table.synthesis.conflict = [{ topic: 'who arms the gate', adopted: 'coin-flip' }]
  const { ok, missing } = validateCouncil(table)
  assert.equal(ok, false)
  assert.ok(missing.includes('synthesis.conflict[0].adopted'))
  assert.ok(missing.includes('synthesis.conflict[0].why'))
  assert.ok(ADOPTED.has('merged'))
})

test('a complete table passes unchanged', () => {
  assert.deepEqual(validateCouncil(complete()), { ok: true, missing: [] })
})

test('the skeleton is shaped right and empty on purpose', () => {
  const skeleton = councilSkeleton(4, 'a subject', '2026-11-30T00:00:00.000Z')
  assert.equal(skeleton.schema, SCHEMA)
  assert.equal(skeleton.round, 4)
  assert.equal(skeleton.subject, 'a subject')
  assert.equal(skeleton.external.channel, 'gpt-consult')

  const { ok, missing } = validateCouncil(skeleton)
  assert.equal(ok, false)
  // The shell must not be shippable: every judgement is still blank.
  assert.ok(missing.includes('self.verdict'))
  assert.ok(missing.includes('external.verdict'))
  assert.ok(missing.includes('synthesis.next_action'))
})

test('the carried line names the round it came from', () => {
  assert.equal(
    carryForward({ round: 3, synthesis: { next_action: 'rerun acceptance' } }),
    '第 3 轮合议结论：rerun acceptance',
  )
  assert.equal(carryForward({ synthesis: { next_action: 'x' } }), '上一轮合议结论：x')
  assert.equal(carryForward({ round: 1, synthesis: {} }), '')
  assert.equal(carryForward(undefined), '')
})

test('only a json under council/ is a table', () => {
  assert.equal(isCouncilTable('council/round-001.json'), true)
  assert.equal(isCouncilTable('council\\round-001.json'), true)
  assert.equal(isCouncilTable('C:/proj/council/round-001.json'), true)
  assert.equal(isCouncilTable('council/round-001.md'), false)
  assert.equal(isCouncilTable('council/nested/round-001.json'), false)
  assert.equal(isCouncilTable('councils/round-001.json'), false)
  assert.equal(isCouncilTable(''), false)
})

test('artefacts include the request and the response', () => {
  assert.equal(isCouncilArtifact(`council/${FILES.request}`), true)
  assert.equal(isCouncilArtifact(`council/${FILES.response}`), true)
  assert.equal(isCouncilArtifact(`council/${FILES.table}`), true)
  assert.equal(isCouncilArtifact('docs/council.md'), false)
})
