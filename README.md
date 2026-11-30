# dsh-project-gate

**A turn does not close on work that was not delivered.**

`dsh-project-gate` is a [DeepSeek Harness](https://github.com/deepseek-ai) host plugin. When a turn has changed source code but left no delivery evidence, the plugin steers the agent back with one concrete missing step instead of letting the turn end. Three named shortcuts are refused before they run.

It does not restate your protocol, does not send continuation messages, and does not decide what to do next. It only enforces the "done means done" boundary.

[中文说明](./README.zh.md)

---

## What it checks

When source files under `projectRoot` were written in the current turn, the turn must also:

1. run the feature's own `acceptance.cmd` and get a clean result,
2. leave a line in `progress.md`,
3. leave a `git commit`,
4. leave a round of **council** — a written self-judgement, a second opinion
   actually obtained from an outside model, and a synthesis that says what the
   next round does differently.

Missing items are reported **one at a time**, in that order — `acceptance` →
`commit` → `progress` → `council`. The fourth is only reached when the first
three are satisfied: a round that has not yet run its acceptance command is not
ready to discuss what the next round should do.

Before a tool runs, three shortcuts are denied:

| Code | Refused when |
|---|---|
| `acceptance-edit` | a write to `feature_list.json` removes or empties a feature's `acceptance` field |
| `pdf-bypass` | `--execute` appears without `--mode hybrid` / `--workflow`, and the command mentions `.pdf` or `pdf2md` |
| `repeat-failure` | the same feature already failed 3 times and source is being edited again |

## Install

The plugin is a bundle. Install it with the official channel — do not hand-edit the profile's `package.json` or `cordis.patch.yml`.

```text
plugin_manager action: install_bundle
target: <checkout>
```

Then open **Plugins** and confirm the `project-gate` row exists. A newly installed bundle can activate through HMR; replacing an already installed package needs a restart.

Verify the row without an approval prompt:

```text
cordis_inspect_query
```

(`list_plugins` also works but requires approval.)

## Configure

The plugin resolves its root **per session**. With the default
`projectRoot: 'auto'` it walks up from the session's own working directory to
the nearest **marker file**, so one install serves every project on the
machine — and a session sitting in a directory with no marker above it is
left completely alone.

There are two markers, and the order is priority:

| Marker | Mode it implies | What is enforced |
|---|---|---|
| `feature_list.json` | `full` | the four close-out gates: acceptance → progress → commit → council |
| `.project-gate.json` | `lite` | only the three bypass guards: `acceptance-edit`, `pdf-bypass`, `repeat-failure` |

When both sit in one directory `feature_list.json` wins: the presence of a
feature list is what makes the close-out contract meaningful. A repository that
just wants the guards — no acceptance command, no progress ledger — needs only a
`.project-gate.json`.

```yaml
# cordis.patch.yml of the profile, or the plugin row's config
- id: project-gate
  config:
    projectRoot: 'auto'
    maxSteersPerTurn: 2
    language: 'zh'
```

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `true` | `false` retires the gate here: the root is forced empty and all three hooks pass through. A project may set it in `.project-gate.json`; a profile may set it globally |
| `projectRoot` | `'auto'` | `'auto'` = follow the session's cwd up to the nearest `feature_list.json`; absolute path = pin one project; `''` = inert everywhere |
| `mode` | `''` | `'full'`, `'lite'`, or `''` = infer from the marker |
| `markers` | `['feature_list.json', '.project-gate.json']` | the file names that make a directory a project, in priority order |
| `requireAcceptance` | `true` | check the acceptance command |
| `requireCommit` | `true` | check for a commit |
| `requireProgressAppend` | `true` | check `progress.md` was appended |
| `requireCouncil` | `true` | require a round of council after a source edit |
| `enforcePdfHybrid` | `true` | refuse bare `--execute` for PDF work |
| `denyAcceptanceEdit` | `true` | refuse removing acceptance conditions |
| `maxSteersPerTurn` | `2` | how many times a turn may be pushed back (0 = log only) |
| `language` | `'zh'` | message language (`zh` / `en`) |

A patch with the same `id` **replaces the whole config** — it is not a deep merge.

### The project's own file

A `.project-gate.json` inside the project may set ten keys: `enabled`, `mode`,
the four `require*` switches, `enforcePdfHybrid`, `denyAcceptanceEdit`,
`maxSteersPerTurn`, `language`. `projectRoot` and `markers` are deliberately
absent — a repository that could re-point the root could police someone else's
files, and one that could widen the markers could claim its parent directory.

`enabled: false` is the supported way to retire the gate for one project
without moving its markers: the ledger stays where it is, and
`project-gate off <dir>` writes exactly that key (`on` removes it again).

Three layers resolve in order: the project's file, then the profile's config,
then what the marker implies. A malformed file (a trailing comma, a UTF-8 BOM) is
treated as absent and says so on stderr: refusing to arm over a comma hides
problems rather than surfacing them.

## Adopting any project (CLI)

`bin/project-gate.mjs` uses plain Node built-ins and no DSH host, so it works
before the plugin is installed and in any shell.

```powershell
node bin\project-gate.mjs doctor                 # read-only: what would apply here
node bin\project-gate.mjs init                   # lite: write .project-gate.json
node bin\project-gate.mjs init D:\some\repo --full   # full: four files as well
```

What `init` does:

- A directory that already has `feature_list.json` is written as `full` — it is
  never silently downgraded to `lite`.
- An existing explicit `mode` is only raised by `--full`; plain `--force` will
  not overwrite a mode the project chose.
- Only missing files are created. `--force` overwrites, including
  `progress.md`, which is why it is not the default.
- `init --full` writes `council/round-001-table.json` from `councilSkeleton()`.
  It is a skeleton and stays `council-invalid` until filled in — that is the
  design, not a bug: an empty table must not read as a passed round.

`doctor` prints whether the directory is armed, which marker won, the mode, the
three files, the full-mode gaps, and every council table with the fields it is
still missing. `--json` gives the same answer for scripting.

## What it needs on disk

- `full` mode: `feature_list.json` (read for `acceptance.cmd` and failure
  counts), `progress.md` (checked for an append), and a git repository at
  `projectRoot`
- `lite` mode: none of the above — only the marker `.project-gate.json`

Templates are in [`templates/`](./templates). They are copies of a working
protocol instance; adapt them to your project.

## Verification

```powershell
node --check index.js
npm test    # node --test over policy, council, root and scope: 57 assertions
```

Use the explicit test file path: `node --test test/` fails on Node 24 with `Cannot find module`.

Live check after install:

1. Create a file inside a `full` project, change nothing else, and ask the agent to finish. The turn should be pushed back with the missing step.
2. Ask it to convert a PDF with a bare `--execute`. The call should be denied with the hybrid-mode hint.
3. Edit source in a project with no `council/` directory. The turn should be pushed back asking for a round of council.
4. Do the same edit in a `lite` project. Nothing should be pushed back — the guards fired, the contract did not apply.
5. Open a session in a directory with no marker anywhere above it. Nothing should be enforced — the gate is off there.

## Publishing (maintainers)

This repository is public, and `github submit/` is its de-identified snapshot, pushed to the same
remote's `main`. The snapshot is rebuilt, never edited: change the working tree, then re-sync.

```sh
node tools/sync-submit.mjs            # rewrite the snapshot's files, keep its .git
node tools/sync-submit.mjs --check    # exit 0 = in sync, 3 = stale
```

Sync is required on every version bump, every milestone (a finished feature, or each ten
commits), any change to `README*` / `docs/` / `templates/`, and immediately before announcing a
release. `npm run sync:check` is the gate: a stale snapshot is technical debt, not a release.

`tools/` itself never enters the snapshot — its substitution table quotes the very strings it
removes. Absolute paths, the local user name, the maintainer's mirror endpoint and a university
library reference become placeholders; synthetic fixture paths (`E:\p`, `E:\demo`) stay, because
assertions compare against them. `PUBLISHING.md` inside the snapshot lists categories only, and
the sync prints `residual scan (0)` when nothing personal is left.

## Limits

- Splits the command line on shell separators and reads each simple command as argv, but does not execute a shell: `git -C <dir> commit`, `cd repo && git commit` and `git.exe commit` are all seen; a `node --test` hidden inside a script file still is not.
- Checks that a commit exists, not what it contains.
- Judgement is per session: one session's commit cannot cover another session's work.
- Does not block `git push`.
- Reads the newest council table **on disk**, not what this turn happened to call: a table written at the end of the previous turn counts, and so does one written through a shell heredoc.
- The root walk stops after 6 levels. A marker deeper than that is not found, and no marker means no enforcement.
- The **nearest** marker wins, so a `.project-gate.json` dropped into a
  subdirectory of a `full` project makes that subdirectory `lite`, not the whole
  project. Say `mode: 'full'` in that file if the close-out contract should
  still apply there.

## Why local-only

The `full` mode is bound to one project's protocol layout: published through the
official market it would misjudge anyone with a different `feature_list.json`
shape. What generalises is the `lite` half — three guards against bypassing a
documented decision — plus `templates/`, which is where a project copies its own
protocol from.

## License

MIT. See [LICENSE](./LICENSE).
