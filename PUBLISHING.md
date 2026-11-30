# Publishing notes

This directory is a **de-identified snapshot** of the working repository, produced by
`tools/sync-submit.mjs` in the private tree. It is regenerated wholesale; edits made
here are lost on the next sync. Make changes upstream instead.

## What was removed

Absolute machine paths, the local user name, the maintainer's mirror endpoint, and a
university library reference were replaced with placeholders. Synthetic paths inside test
fixtures (for example `E:\proj`, `E:\demo`, `E:\p`) are intentionally kept: assertions
compare against them, so rewriting them would break the tests.

## Substitution categories

| what | replaced with |
| --- | --- |
| the checkout path of this project | `<checkout>` |
| the author's other work trees and demo projects | `<your-project>`, `<work>\` |
| the DSH install directory | `<dsh-install>` |
| the local Windows account name and profile path | `<you>`, `<user>`, `C:\Users\<you>` |
| the maintainer's external consultation endpoint | `https://your-mirror.example/` |
| the local image relay address | `<relay-endpoint>` |
| a university library / VPN reference | `webvpn.<university>.edu.cn` and similar |
| a local PDF-to-Markdown toolchain path | `D:\tools\PDF2MD` |
| a hard-coded absolute `ROOT` in the diagram checker | `pathlib.Path(__file__).resolve().parent` |

This file is scanned by the same rules as everything else, which is why the table above
names categories instead of quoting the original strings. Keep it that way when editing.

## Regenerating

```sh
node tools/sync-submit.mjs            # rewrite this directory (its .git is preserved)
node tools/sync-submit.mjs --check    # exit 3 when the snapshot is stale
node tools/sync-submit.mjs --dry      # report only
```

Per the publishing cadence in `AGENTS.md`, `--check` must exit 0 before a version bump is
called done.

Tests are expected to pass inside the snapshot as well:

```sh
node --test test/root.test.js test/policy.test.js test/council.test.js test/scope.test.js
```
