---
name: end-of-day-handoff
description: Save where you stopped and the first step for tomorrow as a note in the project, so you or a fresh agent can pick the work back up cold.
argument-hint: "Anything you must not forget?"
disable-model-invocation: true
---

# End-of-day handoff

Write a note that lets a **cold reader** pick up today's work tomorrow. The cold reader is the user after a night's sleep, or a fresh agent without this conversation. They know the codebase, but nothing of today: what was tried, what was decided, where the work stopped.

## Steps

1. **Collect the loose ends.** Run these from the repository root and keep the output for the Done and Loose ends sections:

   ```bash
   git status --short --branch       # branch, uncommitted changes
   git rev-parse --short HEAD        # HEAD hash for the note's header
   git log --oneline '@{u}..'        # unpushed; no upstream means the whole branch is unpushed
   git log --oneline 'origin/HEAD..' # on this branch, not yet on the default branch
   git stash list
   git worktree list
   gh pr status                      # skip if gh is not installed
   ```

   Add what this conversation started and left running: dev servers, watchers, background shells, background agents. The step is done when every loose end has a line, or you have checked that there are none. Outside a git repository, list only the running processes.

2. **Read the conversation for the work.** Fill Done, Stopped at, Decisions, Dead ends and Open questions from the whole conversation, from its first message. If the session resumed from a handoff note, carry over its Decisions and Dead ends that still hold. Put each argument the user passed under Remember. The step is done when every finished item has a pointer, every decision has its why and every dead end has its reason.

3. **Write the note** to `.claude/handoffs/YYYY-MM-DD-<slug>.md` under the repository root (outside a repository, under the current directory). Use today's date and a slug of 2–4 words for the task. If the session resumed from a handoff note, reuse its slug. If the conversation worked on more than one task, write one note per task. If today's note for the same task exists, update it. Follow the [note template](#note-template). The note is done when the cold reader can start the first Next step without asking a question.

4. **Report** in chat, in a few lines:
   - each note's path, and the line that resumes from it: `Resume from @.claude/handoffs/<file>`
   - the first Next step
   - loose ends to deal with before leaving: uncommitted work, unpushed commits, processes still running
   - if `git check-ignore -q <note path>` fails, say the note will show in `git status`, and offer to add `.claude/handoffs/` to `.gitignore`

   If the user passed no arguments, end with one question: "Anything you must not forget?" Put the answer under Remember.

## Note template

```markdown
# <one line: where the work stands>

YYYY-MM-DD · <repo> · `<branch>` @ `<HEAD hash>`

## Remember

- <each item the user asked to keep, in their words>

## Done

- <what this session finished, in one line>: <pointer: `<short hash>`, `<path>`, PR URL>

## Stopped at

The task, and the exact point: `path:line`, the failing test, the half-written function.

## Read first

- `<path>`: <why it matters>
- `/<skill-name>`: <what this session used it for>

## Next

1. **First:** <one concrete action, startable in five minutes: the file to open, the command to run>. Done when <what shows it worked: a test passes, a page loads>.
2. <the next step>. Done when <…>.

## Decisions

- <decision>: <why>. Rejected <alternative>: <why not>.

## Dead ends

- <what was tried>: <the error or result that ruled it out>

## Open questions

- [ ] <question>: <who or what can answer it>

## Loose ends

- Uncommitted: <files, and what the change is>
- Unpushed: <commits>
- Stashes, worktrees, PRs: <each with its state>
- Running at handoff: <process>: <how to start it again>
```

### Rules

- Include a section only when it has content.
- Write in the language the user wrote in this session. Keep code, paths, commands and identifiers verbatim.
- For what git, issues, specs or ADRs already hold, write a pointer: a short commit hash (as `git rev-parse --short <ref>` prints it), a path, a URL. The note carries what they cannot: the why, the dead ends, the exact stopping point.
- Name things exactly: `path:line`, the test name, the error text. "Fix the auth bug" is a wish; "make `test_refresh_expired` pass in `tests/auth_test.py`" is a step.
- Write secrets as `<redacted>`: API keys, tokens, passwords, personal data.
