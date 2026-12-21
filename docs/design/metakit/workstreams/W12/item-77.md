# W12 item 77: The rules gate

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 77". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-19).** Built. Decided in [row 293](../../decisions/293.md) E and F. `pnpm rules` (`scripts/rules.mjs`), the rules table (`scripts/rules-table.mjs`: 47 rules, 18 review only), the design-document lint (`scripts/design-docs-check.mjs`, cutoff at rule 47's commit), the fix-message check (`scripts/commit-message-check.mjs`, rule 42), the hooks in `.githooks` (installed by `pnpm install`), CI's `rules` job, and the quarantine (`scripts/rules-quarantine.json`: `#894`, `#895`). Open: the scoped run on a one-file MetaKit source change takes 35 to 60 s on the shared machine; `import-graph.test.ts` re-parses `src` for each of its ten tests (21 s of it), and parsing once per run measured 3.4 s.

**The claim.** Every change passes the checks that enforce the plan's rules before it lands, in seconds, and no commit path skips them.

## The parts

- **(a) `pnpm rules`.** One command running every check that enforces a §4 rule, scoped to the projects and files the change touches (the seam map, the ratchets and censuses, import graph and base boundary, file size, the type census, comment labels, tags, the printer census, `mutate:check`, format, `typecheck:fast` on the touched projects). It builds on `pnpm lint:cached` and `pnpm check:changed`, not beside them.
- **(b) The rules table.** Each rule of §4 maps to the check that enforces it, or to "review only" with why; a test lists the rules with no check as debt that fails when it grows.
- **(c) A lint of design documents.** A design note, decision row or RFC review without a *Seams* section (rule 47), a decision line, or its review link fails.
- **(d) Before a commit lands.** A pre-commit hook runs (a); the temporary-index recipe runs it on the tree it builds before `git commit-tree` (`docs/agents/traps-tooling-git.md`, `AGENTS.md`), so the careful path is not the unchecked one; CI runs it as one required job, and a known failure is quarantined with its issue, never left as background red.
- **(e) The `agreement` check** (row 302 B, rule 48; added 2026-12-21, not started). When a commit touches a file the readers' agreement depends on (what the generated tests import, found from the import graph and not from a list kept by hand), `pnpm rules` runs those tests in the commit's own tree: `small-agreement*`, `spec-step`, `step-readers-conformance`, `reader-agreement`, `same-answer-laws` and `shape-fact`. One after another they took 136 s on 2026-12-21, 57 of them in `small-agreement-read-forms`; split and run in parallel the target is about a minute, with no input dropped to reach it. Done when it is on, fails on `7a438e390`'s change put back, and a commit touching no such file does not run it.

**Done when** the hook, the recipe and CI run the same gate; a planted violation of each mapped rule is caught by it; and its scoped run on a one-file change takes under thirty seconds.

**Seams** (rule 47). The gate composes existing checks; it adds no second implementation of any of them, and each check stays the one place its rule is enforced.
