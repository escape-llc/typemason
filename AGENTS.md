# Working on Typemason

Typemason builds fonts from YAML. Glyphs are assembled from parametric parts ("bricks"),
and stacked flavors supply every number. **Read `SPEC.md` before changing anything.**
It is the authority: if code and spec disagree, the code is wrong, unless you stop and say why the spec should change.

The owner is not a Rust or font-engineering expert. Explain choices in plain words and
let tests and proof images do the convincing.

## Commands

    npm install
    npm test          # expression evaluator, grammar, checker, fixtures
    npm run check     # validate all YAML documents

Run both before saying any work is done. Never weaken or delete a test to make it pass.

## Layout

| Path | Contents |
|---|---|
| `schema/` | JSON Schema for all document kinds, written in YAML |
| `foundry/` | The sample foundry (the user's workspace): `parts/ filters/ glyphs/ flavors/ fonts/`, sources for two Fonts, `first-slice` and `straight` |
| `fixtures/` | Expected values and must-fail cases. The compiler's acceptance tests |
| `src/core/expr.*` | Peggy grammar and evaluator  |
| `src/core/contracts.ts` | Types passed between pipeline stages |
| `tools/check.ts` | Validator: schema plus cross-document checks. Takes a workspace root (default: the current folder) |
| `src/core/workspace.ts` | The workspace manager (pure): `Layout`, `Workspace`, `MemoryWorkspace`. The only place the folder names `foundry` and `build` are spelled |
| `tools/node-workspace.ts` | `NodeWorkspace(root)`: the only code that reads the foundry and writes build output on disk |
| `docs/` | Proof images from the throwaway prototype; `LAWS.md`, the register of laws |

## Rules

1. **Follow the milestones** in SPEC.md section 12 in order. Stop after M4 and report.
2. **Keep `src/core/` pure.** No Node, Bun, Tauri or DOM APIs. Strings in, data out.
3. **Keep Rust thin.** Files, watching, running fontc. No font logic. Flag it if it grows past a few hundred lines.
4. **Never hand-write font tables.** UFO + designspace out; fontc or fontmake build the binary.
5. **Compatibility is sacred.** Every master must give the same contours, points and segment types in the same order. Never subdivide adaptively. Test this for every glyph.
6. **Nothing absolute in sources** except `upm`. No raw coordinates in glyph files.
7. **Errors are an interface.** Name the file, document and value, and say what was expected. Report all problems, not just the first.
8. **Output must be deterministic.** Same input, byte-identical output.
9. **Schema changes** need a SPEC.md update, a fixture, and a note in PROGRESS.md. Don't bump `apiVersion` without asking.
10. **Look at your work.** After geometry changes, render the proof and view the image before reporting.

## Worktrees

Never work in the owner's checkout: they may have any branch open, and switching branches under a running agent breaks it.
Every change, and every agent (test author, implementer, reviewer), gets its own git worktree under `.worktree/`, which is
git-ignored:

    git fetch && git worktree add .worktree/<name> -b <branch> origin/main
    cd .worktree/<name> && npm ci

Give the agent that path as its working directory and tell it to stay inside it. When the PR merges, run
`git worktree remove --force .worktree/<name>` and delete the branch.

## Progress

Keep `PROGRESS.md` current with what is done. **Work still to do, open questions and decisions live in GitHub issues** (`gh issue list`), never in markdown files. Start each session by reading `PROGRESS.md` and the open issues.

## Standing policy: test-first by independent authors

`contributing/TEST_FIRST.md` (copied verbatim from toolcrib) governs every change that adds or
changes tests. **Read it in full before starting such a change.** In short: a test's expected
answer must come from outside the code it tests (SPEC.md sections, `fixtures/`, owner rulings,
hand arithmetic), and be written by someone who has not seen the implementation. The implementer
never edits those tests. Disputes are settled on proof, never "the code does this".

Adapting it to this repo (the copy still names toolcrib things; this is the translation):
- No Stryker or Playwright yet. The issue is a GitHub issue (the contract is written in its body),
  and the laws register is `docs/LAWS.md` (SPEC.md section 11 is its source for done-means).
- Roles are subagents (arbiter, test author, implementer). Use them for new work as the policy says.
- Mutation proofs (step 5) apply: break the code, confirm the tests fail, restore.
- Record what a step produced as a comment on the issue; `PROGRESS.md` gets only what is done.

## Standing policy: contributor workflow

`contributing/WORKFLOW.md` (copied from toolcrib) is how every real change gets merged: one
issue, one conversation, one PR; branch off an up-to-date `main` in a worktree under `.worktree/` (see Worktrees); verify locally; PR with
`## Summary` and `## Test plan`; wait for CI; squash-merge; sync `main`. Never commit real
changes straight to `main`. Remote: `escape-llc/typemason`.

Adapting it (the copy still names toolcrib things):
- Local checks are `npm test`, `npm run typecheck` and `npm run check`, not the toolcrib scripts.
- No `ci-complete`, Gemini review, `cli/`, `mcp/`, Discussions summaries or Consumer Patches yet.
  Skip those steps until the repo has them. Check `gh pr checks` instead of `npm run ci-complete`.
- Keep the per-issue checklist file in the scratchpad, not the repo.
- Commit messages and PR bodies end with the attribution lines the session gives.
- This repo's SPEC.md milestone replaces the issue's contract; `PROGRESS.md` stays current.

## Standing policy: session summaries

`contributing/SESSION_SUMMARIES.md` (copied from toolcrib) says when and how to post a session
summary: one per commit-worthy checkpoint, after pushing, with a back-link comment on the PR.

Adapting it:
- Post to the **AI Session Summaries** category of `escape-llc/typemason` Discussions.
  Repository id `R_kgDOWbLlEQ`, category id `DIC_kwDOWbLlEc4DN9h3`. Ignore the toolcrib ids in the copy.
- Omit the "PR Review" section until the repo has an automated review.
- Replace "Toolcrib surface touched" with the Typemason parts, glyphs, flavors or `src/core/` files touched.
- Post only after the owner agrees, since a Discussion is public.
