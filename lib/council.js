/**
 * Council contracts — the project's actual thesis, as code.
 *
 * The gate used to end at "did you run acceptance, commit, append progress".
 * That answers *whether* work was recorded; it never asked whether the
 * judgement behind the work was any good. This module encodes the second half:
 * one round of work is only closed when two independent readings exist —
 *   self      the agent's own verdict, with the evidence it actually read
 *   external  a second opinion from outside this model (GPT Consult)
 *   synthesis the reconciliation: what both agreed on, where they diverged,
 *             which side was adopted and why, and what the next round must do
 * — and the synthesis names a next action, so the round after inherits it
 * instead of restarting from nothing.
 *
 * Everything here is a pure function over plain data. Reading the table off
 * disk, and deciding what to do when it is absent, belongs to the caller, so
 * this module stays testable without a project on disk.
 *
 * @module dsh-project-gate/council
 */

/** Bumped only when a field changes meaning, never when prose changes. */
export const SCHEMA = 'council/v1'

/** Directory (relative to the project root) holding one table per round. */
export const DIR = 'council'

/** How a divergence may be resolved. `merged` is the honest "neither, exactly". */
export const ADOPTED = new Set(['self', 'external', 'both', 'neither', 'merged'])

const nonEmpty = (value) => typeof value === 'string' && value.trim().length > 0

const listOf = (value) => (Array.isArray(value) ? value : [])

/**
 * Round number carried by a table path (`council/round-003.json` → 3), or 0
 * when the name says nothing. A table without a number is still valid data;
 * it simply cannot be ordered, so it never wins "latest".
 */
export function roundOf(path) {
  const normalised = String(path ?? '').replace(/\\/g, '/')
  const match = /round[-_]?0*(\d+)\.json$/i.exec(normalised)
  return match ? Number(match[1]) : 0
}

/**
 * The newest table among `tables`, by round then by path. Returns undefined for
 * an empty list so callers can treat "no round yet" and "unreadable round"
 * the same way without a sentinel object.
 */
export function latestTable(tables) {
  let best
  for (const entry of listOf(tables)) {
    if (!entry || typeof entry !== 'object') continue
    const round = Number.isInteger(entry.round) ? entry.round : 0
    if (!best || round > best.round || (round === best.round && String(entry.path ?? '') > String(best.path ?? ''))) {
      best = { ...entry, round }
    }
  }
  return best
}

/**
 * Check one table against the contract. Returns every missing field rather
 * than the first, because a steer message that names one gap at a time turns
 * a five-minute fix into five turns.
 */
export function validateCouncil(table) {
  if (!table || typeof table !== 'object') return { ok: false, missing: ['table'] }

  const missing = []
  if (table.schema !== SCHEMA) missing.push('schema')
  if (!Number.isInteger(table.round) || table.round < 1) missing.push('round')
  if (!nonEmpty(table.subject)) missing.push('subject')

  const self = table.self
  if (!self || typeof self !== 'object') {
    missing.push('self')
  } else {
    if (!nonEmpty(self.verdict)) missing.push('self.verdict')
    if (!nonEmpty(self.claim)) missing.push('self.claim')
    if (!listOf(self.evidence).some((item) => nonEmpty(item?.path) || nonEmpty(item?.quote))) {
      missing.push('self.evidence')
    }
  }

  const external = table.external
  if (!external || typeof external !== 'object') {
    missing.push('external')
  } else {
    // The channel is required precisely because it is the field that proves a
    // second model was consulted rather than a second guess was invented.
    if (!nonEmpty(external.channel)) missing.push('external.channel')
    if (!nonEmpty(external.verdict)) missing.push('external.verdict')
    if (!listOf(external.evidence).some((item) => nonEmpty(item?.quote))) {
      missing.push('external.evidence')
    }
  }

  const synthesis = table.synthesis
  if (!synthesis || typeof synthesis !== 'object') {
    missing.push('synthesis')
  } else {
    if (!nonEmpty(synthesis.decision)) missing.push('synthesis.decision')
    if (!nonEmpty(synthesis.rationale)) missing.push('synthesis.rationale')
    if (!nonEmpty(synthesis.next_action)) missing.push('synthesis.next_action')

    const agree = listOf(synthesis.agree).filter(nonEmpty)
    const conflict = listOf(synthesis.conflict)
    // Two identical verdicts still owe a record of what was compared; silence
    // here is how "I asked myself twice" passes as a second opinion.
    if (agree.length === 0 && conflict.length === 0) missing.push('synthesis.comparison')

    conflict.forEach((entry, index) => {
      if (!nonEmpty(entry?.topic)) missing.push(`synthesis.conflict[${index}].topic`)
      if (!ADOPTED.has(String(entry?.adopted))) missing.push(`synthesis.conflict[${index}].adopted`)
      if (!nonEmpty(entry?.why)) missing.push(`synthesis.conflict[${index}].why`)
    })
  }

  return { ok: missing.length === 0, missing }
}

/**
 * A table with the shape filled in and every judgement left empty, so the
 * agent edits fields instead of inventing structure. `round` is explicit
 * because deriving it from "whatever is on disk" hides the off-by-one that
 * happens when a round is retried.
 */
export function councilSkeleton(round, subject = '', at = new Date().toISOString()) {
  return {
    schema: SCHEMA,
    round,
    at,
    subject,
    self: { verdict: '', claim: '', evidence: [], confidence: 0 },
    external: { channel: 'gpt-consult', endpoint: 'https://your-mirror.example/', verdict: '', claim: '', evidence: [], confidence: 0, raw: '' },
    synthesis: { decision: '', agree: [], conflict: [], rationale: '', next_action: '' },
  }
}

/**
 * The one line the next round inherits. Kept separate from the steer text so
 * the message can say *why* it is being repeated: a next action without its
 * round number reads as a fresh instruction and gets re-litigated.
 */
export function carryForward(table) {
  const action = String(table?.synthesis?.next_action ?? '').trim()
  if (!action) return ''
  const round = Number.isInteger(table?.round) ? `第 ${table.round} 轮` : '上一轮'
  return `${round}合议结论：${action}`
}

/**
 * Files a round is expected to leave behind, in the order they are produced.
 * The request is written before the external call so a failed consult still
 * leaves evidence of what was asked.
 */
export const FILES = Object.freeze({
  request: 'request.md',
  response: 'response.md',
  table: 'table.json',
})

/** Whether a written path is a council table this round may be judged on. */
export function isCouncilTable(path) {
  const normalised = String(path ?? '').replace(/\\/g, '/')
  return new RegExp(`(^|/)${DIR}/[^/]+\\.json$`).test(normalised)
}

/** Whether a written path is a council artefact of any kind. */
export function isCouncilArtifact(path) {
  const normalised = String(path ?? '').replace(/\\/g, '/')
  return new RegExp(`(^|/)${DIR}/`).test(normalised)
}
