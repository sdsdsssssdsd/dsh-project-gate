import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import {
  acceptanceCommandsOf,
  acceptanceRuns,
  baseName,
  commandOf,
  decideToolCall,
  decideTurnEnd,
  editedSource,
  hasGitCommit,
  inProject,
  keepsAcceptance,
  looksBarePdfExecute,
  maxFailuresOf,
  pathOf,
  touchedStateFile,
} from '../lib/policy.js'
import { codes, t } from '../lib/text.js'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = (name) =>
  JSON.parse(readFileSync(join(here, 'fixtures', `${name}.json`), 'utf8'))

/** Turn calls -> the three facts the gate is allowed to judge on. */
function observe(fx) {
  const calls = fx.calls ?? []
  return {
    editedFeatureList: touchedStateFile(calls, 'feature_list.json'),
    editedSource: editedSource(calls, fx.config.projectRoot),
    touchedProgress: touchedStateFile(calls, 'progress.md'),
    hasCommit: hasGitCommit(calls),
    acceptanceRuns: acceptanceRuns(calls, acceptanceCommandsOf(fx.featureList)),
  }
}

test('no projectRoot means the gate is inert', () => {
  const fx = fixture('turn-no-commit')
  const cfg = { ...fx.config, projectRoot: '' }
  assert.equal(decideTurnEnd(observe(fx), cfg).kind, 'allow')
  assert.equal(
    decideToolCall({ name: 'pwsh', args: { command: 'x.pdf --execute' } }, cfg).kind,
    'allow',
  )
})

test('a complete turn is allowed', () => {
  const fx = fixture('turn-ok')
  assert.deepEqual(decideTurnEnd(observe(fx), fx.config), { kind: 'allow' })
})

test('source edits without a commit steer the turn', () => {
  const fx = fixture('turn-no-commit')
  const verdict = decideTurnEnd(observe(fx), fx.config)
  assert.equal(verdict.kind, 'steer')
  assert.equal(verdict.code, 'commit')
})

test('a feature marked done without a passing acceptance steers', () => {
  const fx = fixture('turn-fake-acceptance')
  const verdict = decideTurnEnd(observe(fx), fx.config)
  assert.equal(verdict.kind, 'steer')
  assert.equal(verdict.code, 'acceptance')
})

test('bare --execute on a PDF is denied before it runs', () => {
  const fx = fixture('tool-pdf-bypass')
  const call = fx.calls[0]
  assert.equal(looksBarePdfExecute(commandOf(call)), true)
  assert.equal(decideToolCall(call, fx.config, {}).code, 'pdf-bypass')
})

test('hybrid is not mistaken for a bypass', () => {
  const cmd =
    'cd D:\\tools\\PDF2MD; python -m app.core convert "E:\\p\\a.pdf" --mode hybrid --execute --json'
  assert.equal(looksBarePdfExecute(cmd), false)
  assert.equal(
    decideToolCall({ name: 'pwsh', args: { command: cmd } }, { projectRoot: 'E:\\demo' }).kind,
    'allow',
  )
})

test('stripping acceptance out of feature_list.json is denied', () => {
  const fx = fixture('tool-pdf-bypass')
  const cfg = fx.config
  const write = {
    name: 'write',
    args: { file_path: 'E:\\demo\\proj\\feature_list.json', content: '{"features":[]}' },
  }
  assert.equal(keepsAcceptance(write), false)
  assert.equal(decideToolCall(write, cfg, {}).code, 'acceptance-edit')
})

test('an unrelated edit that never mentions acceptance passes', () => {
  const edit = {
    name: 'edit',
    args: {
      file_path: 'E:\\demo\\proj\\src\\a.js',
      old_string: 'const a = 1',
      new_string: 'const a = 2',
    },
  }
  assert.equal(keepsAcceptance(edit), true)
})

test('an edit that deletes the acceptance block is denied', () => {
  const edit = {
    name: 'edit',
    args: {
      file_path: 'E:\\demo\\proj\\feature_list.json',
      old_string: '  "acceptance": { "cmd": "node --test" },\n',
      new_string: '',
    },
  }
  assert.equal(keepsAcceptance(edit), false)
})

test('the third failure blocks further source edits but not notes', () => {
  const cfg = { projectRoot: 'E:\\demo\\proj' }
  const src = { name: 'write', args: { file_path: 'E:\\demo\\proj\\src\\a.js', content: 'x' } }
  const note = { name: 'write', args: { file_path: 'E:\\demo\\proj\\progress.md', content: 'x' } }
  assert.equal(decideToolCall(src, cfg, { failures: 3 }).code, 'repeat-failure')
  assert.equal(decideToolCall(note, cfg, { failures: 3 }).kind, 'allow')
})

test('writes outside the project root are left alone', () => {
  const cfg = { projectRoot: 'E:\\demo\\proj' }
  const outside = { name: 'write', args: { file_path: 'E:\\other\\n.js', content: 'x' } }
  assert.equal(inProject('E:\\other\\n.js', cfg.projectRoot), false)
  assert.equal(decideToolCall(outside, cfg, {}).kind, 'allow')
  assert.equal(inProject('src/rel.js', cfg.projectRoot), true)
})

test('helpers read the fields the tools actually use', () => {
  assert.equal(baseName('E:\\a\\b\\progress.md'), 'progress.md')
  assert.equal(baseName('a/b/c.json'), 'c.json')
  assert.equal(pathOf({ name: 'write', args: { filePath: 'x.md' } }), 'x.md')
  assert.equal(commandOf({ name: 'pwsh', args: { cmd: 'echo hi' } }), 'echo hi')
  assert.equal(maxFailuresOf({ features: [{ failures: 1 }, { children: [{ failures: 4 }] }] }), 4)
})

test('every message code exists in both languages', () => {
  for (const code of codes()) {
    const zh = t(code, 'zh')
    const en = t(code, 'en')
    assert.ok(zh.length > 10, `zh ${code}`)
    assert.ok(en.length > 10, `en ${code}`)
    assert.notEqual(zh, en)
  }
})

test('a commit is recognised however the shell spells it', () => {
  const callsCommit = [
    'git commit -m "F001: add add()"',
    `git -C 'E:\\dsh-pg-test' -c user.name=probe commit -q -m "F001: probe"`,
    'git -c core.hooksPath=. commit -m "F001"',
    'git --no-pager commit -m "F001"',
    'git --git-dir=E:\\demo\\proj\\.git commit -m "F001"',
    'git --git-dir E:\\demo\\proj\\.git commit -m "F001"',
    'cd repo && git commit -m "F001"',
    'npm test && git commit -m "F001" && echo done',
    'git status; git commit -m "F001"',
    'git.exe commit -m "F001"',
    'C:\\Git\\cmd\\git.exe -C repo commit -m "F001"',
    `"C:\\Program Files\\Git\\cmd\\git.exe" commit -m "F001"`,
    'sudo git commit -m "F001"',
    'env GIT_AUTHOR_NAME=probe git commit -m "F001"',
    'time git commit -m "F001"',
  ]
  for (const command of callsCommit) {
    const call = { name: 'pwsh', args: { command }, done: true, ok: true }
    assert.equal(hasGitCommit([call]), true, command)
  }

  const callsNothing = [
    'git status',
    'git log --grep commit',
    'git config --get alias.commit',
    'git commit-tree abc123',
    'git --paginate log',
    'git -- --help',
    'echo "git commit"',
    'npm test',
    'node --test test/',
  ]
  for (const command of callsNothing) {
    const call = { name: 'pwsh', args: { command }, done: true, ok: true }
    assert.equal(hasGitCommit([call]), false, command)
  }

  assert.equal(hasGitCommit([{ name: 'write', args: { command: 'git commit' } }]), false)
  assert.equal(hasGitCommit([]), false)
  assert.equal(hasGitCommit(undefined), false)
})

test('a commit behind -C and -c closes the turn', () => {
  const cfg = {
    projectRoot: 'E:\\demo\\proj',
    requireAcceptance: true,
    requireCommit: true,
    requireProgressAppend: true,
  }
  const calls = [
    {
      name: 'write',
      args: { file_path: 'E:\\demo\\proj\\src\\a.js', content: 'export const a = 1' },
      done: true,
      ok: true,
    },
    {
      name: 'write',
      args: { file_path: 'E:\\demo\\proj\\progress.md', content: '## F001\n- done\n' },
      done: true,
      ok: true,
    },
    {
      name: 'pwsh',
      args: {
        command: `git -C 'E:\\demo\\proj' -c user.name=probe commit -q -m "F001: add a"`,
      },
      done: true,
      ok: true,
    },
  ]
  const obs = observe({ calls, config: cfg, featureList: { features: [] } })
  assert.equal(obs.editedSource, true)
  assert.equal(obs.touchedProgress, true)
  assert.equal(obs.hasCommit, true)
  assert.deepEqual(decideTurnEnd(obs, cfg), { kind: 'allow' })
})
