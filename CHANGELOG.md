# Changelog

All notable changes to this plugin are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **A per-project off switch.** `enabled` (default `true`) joins the config keys, and a project may set it in its own `.project-gate.json`. `enabled: false` forces `projectRoot` to the empty string, which is the existing "no root, no gate" path: all three hooks return without deciding anything, and the markers and the ledger stay exactly where they are. This replaces the workaround of renaming `feature_list.json`, which silently broke a project's own protocol. `project-gate off <dir>` writes the key and `project-gate on <dir>` removes it; `doctor` reports `enabled`, `disabledBy`, and treats a disabled project as not armed.
- **`tools/sync-submit.mjs`, and a publishing cadence written down as a rule instead of a habit.** `AGENTS.md` §2 now requires a de-identified sync at every version bump, every milestone (a finished feature, or each ten commits), any change to `README*` / `docs/` / `templates/`, and before announcing a release. `node tools/sync-submit.mjs --check` is the gate: exit `0` when the snapshot matches the working tree, `3` with an added / changed / removed list when it does not. `package.json` exposes both as `npm run sync` and `npm run sync:check`.
- The tool derives its root from its own location (`SRC` = repository root, `DST` = `<repository>/github submit`), so neither path is hard-coded any more.

### Fixed

- `github submit/PUBLISHING.md` listed every substitution as `original → replacement`, republishing the machine paths, the local account name and the maintainer's mirror endpoint that the file exists to remove. It now names categories only, and is scanned by the same rules immediately after it is written.
- The sync deleted the snapshot directory wholesale, `.git` included. The next run then found the parent repository instead — which is why `git status` reported `ahead of 'origin/main' by 5 commits` while the file being looked for was absent from `HEAD`. Files are now replaced one by one and `.git` is left alone.
- `tools/` is skipped when building the snapshot: the substitution table quotes the very strings it removes.

## [0.3.0] - 2026-11-30

### Added

- **A second marker, and a mode for each.** `feature_list.json` still means the full close-out contract; a directory that carries only `.project-gate.json` is now a project too, and gets `lite` — the three tool-layer guards (`acceptance-edit`, `pdf-bypass`, `repeat-failure`) without the ceremony of four close-out gates. Marker order is priority, so a repository with both keeps `full`: the presence of `feature_list.json` is what justifies asking for acceptance, commit, progress and council in the first place.
- **`mode: 'full' | 'lite'`** (default `''` = infer from the marker). `lite` is the answer to the real objection that a gate which steers twice on the first turn of a fresh repository gets switched off and stays off.
- **`markers`** (default `['feature_list.json', '.project-gate.json']`): the file names that make a directory a project, in priority order.
- **`.project-gate.json` as a configuration file.** It carries nine keys — `mode`, the four `require*` switches, `enforcePdfHybrid`, `denyAcceptanceEdit`, `maxSteersPerTurn`, `language`. `projectRoot` and `markers` are deliberately absent: a repository that could re-point the root could police someone else's files, and one that could widen the markers could claim its parent. Three layers resolve in order — project file, then profile, then what the marker implies.
- **`bin/project-gate.mjs`** — `init [dir] [--full]` and `doctor [dir]`, plain Node built-ins, no DSH host required, so it works before the plugin is installed and in any shell. `init --full` writes the four files; the council table it writes comes from `councilSkeleton()`, not from the old template.
- **`lib/scope.js`** — marker discovery (`findProject`), project configuration (`readProjectConfig`), mode inference (`defaultModeOf`) and the read-only `survey()` that `doctor` prints.

### Fixed

- `templates/council-table.json` put `agree` and `conflict` at the top level while `validateCouncil` reads them from `synthesis`, so anyone who copied the template got a `council-invalid` table that could never be made valid by filling it in. The template is now generated from `councilSkeleton()`.
- A `.project-gate.json` saved by an editor that writes a UTF-8 BOM was discarded whole by `JSON.parse`, which silently dropped the project back to whatever its marker implied. The BOM is now stripped.
- `init` no longer downgrades a directory that already has `feature_list.json`: it writes `mode: 'full'` unless the project file names a mode itself, and `init --full` upgrades an existing `lite` config without needing `--force`.

### Design notes

- The lite mode keeps the guards and drops the contract on purpose. A guard protects the code that is being written; the close-out contract presumes a project that has already chosen to keep an acceptance command and a progress ledger. Applying the second to a project that never made that choice is how the gate gets uninstalled.
- A malformed `.project-gate.json` is treated as absent, not fatal — and it says so on stderr. Refusing to arm because of a trailing comma fails in the direction that hides problems.
- `--full` is a request to raise the contract, so it edits an existing file without `--force`; anything else that would overwrite a human's file still needs `--force`.

## [0.2.0] - 2026-11-30

### Added

- **Council layer.** A turn that edits source must also leave a round of council under `council/`: `round-NNN-request.md` (what is contested, and what is already known), `round-NNN-response.md` (the outside model's own words), and `round-NNN-table.json` (the structured verdict). `validateCouncil` requires `external.channel` — proof a second model was actually asked; at least one `external.evidence[].quote`; `synthesis.next_action` — proof the round is meant to change the next one; and at least one entry across `agree` + `conflict`, because agreeing is also a finding and has to say what was compared. Gaps are reported all at once; one per attempt turns a five-minute fix into five rounds.
- `carryForward()` puts the previous round's `next_action` at the head of the next steering message, so a round's conclusion is the next round's starting point rather than a note filed away.
- **`projectRoot: 'auto'`** (now the default): the root is resolved per session by walking up from `SessionHeader.cwd` to the nearest `feature_list.json`, at most 6 levels, cached for 30 s. One install serves every project on the machine, and a session with no marker above it is left alone.

### Changed (breaking)

- `projectRoot` default changed from `''` (inert) to `'auto'`. A profile that pinned an absolute path keeps that behaviour; a profile that left it empty now enforces in every marked project. Set `projectRoot: ''` to restore the old inert default.
- `README`, `docs/design.md` (new sections 11 and 12) and `docs/rules.md` document the council table and the three-state root.

### Design notes

- Council is checked **last**, after acceptance -> commit -> progress. A round that never ran its acceptance command is not ready to say what the next round should do.
- The verdict reads the newest table **on disk**, not this turn's tool calls. A table may be written at the end of the previous turn (`next_action` exists precisely to seed the next one), and a table written through a shell heredoc leaves no path in `tool/call.arguments`. Reading calls made the answer depend on which tool the agent happened to use.
- The ascent is bounded because an unbounded walk would let one stray `feature_list.json` in a home directory claim every session on the machine. Six levels covers any normal layout; no marker means no enforcement, which is the safe direction.

## [0.1.1] — 2026-11-30

### Fixed

- The commit check no longer requires `git` and `commit` to be adjacent words. The command is split on shell separators (`;` `&` `|`, newlines), each simple command is tokenised as argv, git global options that take an argument (`-C`, `-c`, `--git-dir`, …) are stepped over, and the first non-option word is compared against `commit`. `git -C <dir> commit`, `git -c user.name=x commit`, `git --no-pager commit`, `cd repo && git commit`, `git.exe commit` and `C:\Program Files\Git\cmd\git.exe commit` all count; `git log --grep commit`, `git commit-tree` and `echo "git commit"` do not. Before this, a real commit made through `git -C … -c … commit` was reported as missing and the turn was pushed back after the work had already been delivered.
- Quoted Windows paths keep their backslashes: `\"` and `\\` are the only escapes honoured inside double quotes, so `"C:\Program Files\Git\cmd\git.exe"` still resolves to `git.exe`.

## [0.1.0] — 2026-11-29

First working version. Local install only; not published to npm.

### Added

- **Turn gate** on `agent/turn-stopping`: when a turn wrote source files under `projectRoot`, it must also have run the feature's `acceptance.cmd` cleanly, appended to `progress.md`, and left a `git commit`. Missing items are reported one at a time in that order.
- **Tool gate** on `tools/pre-execute`: refuses `acceptance-edit` (removing a feature's acceptance field), `pdf-bypass` (bare `--execute` for PDF work without `--mode hybrid`), and `repeat-failure` (editing source after three failures on the same feature).
- **Result tap** on `tools/result`: attaches the real exit status and output text to the matching call, so "exit code 0 but output says not ok" is caught.
- `maxSteersPerTurn` (default 2) bounds how many times one turn can be pushed back; the budget dies with the turn.
- ZH/EN messages for all six decision codes.
- `templates/` with a working protocol instance: `AGENTS.md`, `TOOLS.example.md`, `progress.md`, `feature_list.json`.
- `docs/design.md`, `docs/rules.md`, `docs/reconnaissance.md` — decisions, rule table, and the source evidence each API claim rests on.

### Design notes

- The plugin is **inert** until `projectRoot` is configured.
- No `ctx.sessionProjections`: the criteria live in `feature_list.json` on disk, and a persisted steer budget would silently weaken the next turn after a reload.
- No custom session event types: live `Session.append()` cannot set `ignorable: true`, and the Session refuses to reopen.
- `@deepseek-ai/schemastery` is imported dynamically and treated as optional, because a locally linked install may not resolve bare specifiers.

### Known limits

- Splits the command line on shell separators and reads each simple command as argv; it does not run a shell, so a command hidden inside a script file stays invisible.
- Checks that a commit exists, not what it contains.
- Per-session judgement; does not block `git push`.
