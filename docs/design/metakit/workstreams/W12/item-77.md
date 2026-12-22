# W12 item 77: The rules gate

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 77". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-21).** Built, the `agreement` check included (`646ec866e`, `47e985147`). Decided in [row 293](../../decisions/293.md) E and F. Open: the scoped run on a one-file MetaKit source change took 35 to 60 s on the shared machine; unverified since the check joined it.

**The claim.** Every change passes the checks that enforce the plan's rules before it lands, in seconds, and no commit path skips them.

## The parts

- **(a) `pnpm rules`.** One command running every check that enforces a §4 rule, scoped to the projects and files the change touches (the seam map, the ratchets and censuses, import graph and base boundary, file size, the type census, comment labels, tags, the printer census, `mutate:check`, format, `typecheck:fast` on the touched projects). It builds on `pnpm lint:cached` and `pnpm check:changed`, not beside them.
- **(b) The rules table.** Each rule of §4 maps to the check that enforces it, or to "review only" with why; a test lists the rules with no check as debt that fails when it grows.
- **(c) A lint of design documents.** A design note, decision row or RFC review without a *Seams* section (rule 47), a decision line, or its review link fails.
- **(d) Before a commit lands.** A pre-commit hook runs (a); the temporary-index recipe runs it on the tree it builds before `git commit-tree` (`docs/agents/traps-tooling-git.md`, `AGENTS.md`), so the careful path is not the unchecked one; CI runs it as one required job, and a known failure is quarantined with its issue, never left as background red.
- **(e) The `agreement` check** (row 302 B, rule 48; built 2026-12-21, on since that evening). When a commit touches a file the readers' agreement depends on (what the generated tests import, found from the import graph and not from a list kept by hand), `pnpm rules` runs those tests in the commit's own tree: `small-agreement*`, `spec-step`, `step-readers-conformance`, `reader-agreement`, `same-answer-laws` and `shape-fact`. One after another they took 136 s on 2026-12-21, 57 of them in `small-agreement-read-forms`; split and run in parallel the target is about a minute, with no input dropped to reach it. Built as `scripts/agreement.mjs`: it walks the imports of those tests in the tree being judged (558 of the 636 source files on 2026-12-21) and runs them on five workers; `small-agreement-read-forms` is one file for each part of the readers (evaluators, provers, databases) and `step-readers-loaded` holds the loaded bundle's half of `step-readers-conformance`, so 250 s of work takes 73 s alone and 68 to 98 s beside the gate's other checks. On `7a438e390`'s parent it passes, and with that commit's change put back it fails (74 disagreements in `step-readers-loaded`). It was turned on when its tests were green on `5a1ba34a9`, judged in a clean mirror of that commit with a changed `ops/eval.ts`: 110 s with four other sessions working. Done when it is on, fails on `7a438e390`'s change put back, and a commit touching no such file does not run it.

**Done when** the hook, the recipe and CI run the same gate; a planted violation of each mapped rule is caught by it; and its scoped run on a one-file change takes under thirty seconds.

**Seams** (rule 47). The gate composes existing checks; it adds no second implementation of any of them, and each check stays the one place its rule is enforced.
