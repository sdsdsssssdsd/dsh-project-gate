/**
 * Per-turn tap: records the tool calls of the turn that is still running, so
 * the turn-stopping hook can judge it from facts instead of from prose.
 *
 * This is deliberately in-memory and deliberately short-lived. The durable
 * source of truth is the project's own `feature_list.json` on disk, which the
 * gate re-reads every turn. A session projection would only add a cache that
 * has to be invalidated, and a steer budget that survived a reload would
 * silently disarm the gate for the next turn — so the budget dies with the
 * turn it belongs to.
 */

const MAX_CALLS = 400

export function createTap() {
  /** @type {Map<string, {calls: object[], steers: number}>} */
  const pool = new Map()

  function bucket(key) {
    let b = pool.get(key)
    if (!b) {
      b = { calls: [], steers: 0 }
      pool.set(key, b)
    }
    return b
  }

  return {
    /** Record a call before it runs. */
    begin(key, call) {
      const b = bucket(key)
      b.calls.push(call)
      if (b.calls.length > MAX_CALLS) b.calls.splice(0, b.calls.length - MAX_CALLS)
      return call
    },

    /** Attach the outcome to the most recent matching call without one. */
    attach(key, name, outcome) {
      const b = pool.get(key)
      if (!b) return
      for (let i = b.calls.length - 1; i >= 0; i -= 1) {
        const c = b.calls[i]
        if (c.name === name && c.done !== true) {
          c.ok = outcome?.ok !== false
          c.error = outcome?.error
          c.text = outcome?.text
          c.done = true
          return
        }
      }
    },

    calls(key) {
      return pool.get(key)?.calls ?? []
    },

    steers(key) {
      return pool.get(key)?.steers ?? 0
    },

    countSteer(key) {
      bucket(key).steers += 1
    },

    /** Drop the turn's record once it has been judged. */
    clear(key) {
      const b = pool.get(key)
      if (b) b.calls = []
    },

    forget(key) {
      pool.delete(key)
    },

    size() {
      return pool.size
    },
  }
}
