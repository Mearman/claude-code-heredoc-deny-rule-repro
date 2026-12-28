# claude-code-heredoc-deny-rule-repro

Minimal reproduction of [anthropics/claude-code#117248](https://github.com/anthropics/claude-code/issues/117248): Claude Code refuses a harmless Bash command because a `deny` rule matches text inside a quoted heredoc.

It is for Claude Code maintainers who want a failing case to debug, and for anyone whose heredoc was refused and who wants to know whether this is why.

With the deny rule `Bash(zorble *)`, this is refused:

```bash
cat <<'E'
E = (1)
zorble = 2
E
```

This one runs. Only the delimiter differs:

```bash
cat <<'DONE'
E = (1)
zorble = 2
DONE
```

A shell treats both bodies as plain text, because only a line that is exactly the delimiter ends a heredoc. `zorble` is a nonsense word, and only the last case below tries to run it, to check that the rule is active.

## Run it

Needs Node.js 20 or later, on macOS or Linux, as a user other than root. No Anthropic account or key is needed.

If you already have an [affected version](#affected-versions) of Claude Code, point `CLAUDE_BIN` at it and skip `npm install`:

```sh
git clone https://github.com/Mearman/claude-code-heredoc-deny-rule-repro.git
cd claude-code-heredoc-deny-rule-repro
CLAUDE_BIN=/path/to/claude npm test
```

Otherwise let npm install the pinned version, 2.1.355:

```sh
git clone https://github.com/Mearman/claude-code-heredoc-deny-rule-repro.git
cd claude-code-heredoc-deny-rule-repro
npm install
npm test
```

Two npm settings stop that second route, and `CLAUDE_BIN` works with both:

- `min-release-age` or `before`: `npm install` fails with `ETARGET` while the pinned version is newer than the setting allows.
- `ignore-scripts`: the package needs its install script to put its binary in place.

Output on 2.1.355:

```text
2.1.355 (Claude Code), darwin arm64, deny rule Bash(zorble *)

WRONG    refused  line starts with the delimiter and holds )
WRONG    refused  line starts with the delimiter and holds }
WRONG    refused  line starts with the delimiter and holds `
WRONG    refused  the same with the delimiter EOF
correct  ran      same body, a delimiter no line starts with
correct  ran      same delimiter, that line indented by a space
correct  ran      same delimiter, that line without a closer
correct  ran      same delimiter, no text the rule could match
correct  refused  the rule's own command, as a check that it is active

Reproduced: 4 of 4 harmless commands were refused.
```

| Exit status | Meaning |
| --- | --- |
| 0 | Reproduced |
| 1 | Not reproduced: every command was judged correctly, as on versions before 2.1.347 |
| 2 | The run failed or a control case went wrong, so it says nothing about the defect |

## Affected versions

The defect first appears in 2.1.347.

| Claude Code | Result | Tested on |
| --- | --- | --- |
| 2.1.311, 2.1.329 | Not reproduced | macOS |
| Each release from 2.1.330 to 2.1.346 | Not reproduced | Linux |
| Each release from 2.1.347 to 2.1.354 | Reproduced | Linux, and 2.1.353 on macOS |
| 2.1.355 | Reproduced | macOS and Linux |
| 2.1.358 | Reproduced | Linux |

To test another version, run `npm install --no-save @anthropic-ai/claude-code@<version>` before `npm test`, or use `CLAUDE_BIN`. The [Compare versions](.github/workflows/versions.yml) workflow tests a list of versions.

## What triggers it

Both conditions are needed:

1. A body line starts with the delimiter's text, is not the delimiter itself, and holds `)`, `}` or a backtick.
2. The body holds text that a deny rule's pattern can match.

## How it works

[`provider.js`](provider.js) is a local stand-in for the Messages API. It answers Claude Code's request with one scripted Bash call, so no model is involved. [`reproduce.js`](reproduce.js) runs each command through `claude -p` with `ANTHROPIC_BASE_URL` pointing at that server, a dummy key, and an empty temporary home and configuration directory that is deleted afterwards. It passes none of your environment on except `PATH`.

## Where to go next

- If this refused one of your commands, use a delimiter that no line of the text starts with.
- Follow or add to [anthropics/claude-code#117248](https://github.com/anthropics/claude-code/issues/117248) for the defect itself.
- Report a problem with this reproduction in [its own issues](https://github.com/Mearman/claude-code-heredoc-deny-rule-repro/issues).

## Licence

[MIT](LICENSE)
