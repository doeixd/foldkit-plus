// @vitest-environment node
/**
 * The client's size budget: the brotli JavaScript the page loads at start, from
 * a build against the packages' `dist` as an installed application gets it
 * (`scripts/bundle-report.mjs`, which prints the table by package).
 */
import { resolve } from 'node:path'
import { clientBudget } from '../../../scripts/bundle-budget.mjs'

// Brotli bytes. Never raise it without saying here what the growth bought.
// 156.5 kB (156,512 bytes) measured on 2026-11-10. 158,655 on 2026-11-12, from
// 158,189 the commit before: server-only Messages (#190) grew `foldkit-sync`'s
// part by 1.4 kB minified, 0.4 kB brotli (its readers, the serverOnly set, two
// error classes), and nothing else moved. The ceiling is that plus about 1%,
// rounded up to the next 500 bytes.
// 160,661 bytes on 2026-11-12: the workspace's Effect moved from 4.1.1 to
// 4.1.4, and `effect` is the package that grew (57.2 kB brotli~ in the report).
// Ceiling that plus about 1%, rounded up to the next 500 bytes.
// -321 bytes: the law graph's facts left the page for `Module.graph`'s own path (#537 review): measured with and without the move in one tree on 2026-11-14,
// the page fell by that, and the ceiling with it.
// 164,333 bytes on 2026-11-15 (162.5 kB before): the demo's own code grew, (app) src
// 6.1 to 7.9 kB brotli~ and nothing else moved. It gained the connection strip with
// its offline switch (network.ts), delete with undo, the focus Commands and the
// empty states. Ceiling that plus about 1%, rounded up to the next 500 bytes.
// 169,292 bytes on 2026-11-21, from 165,083: the application opts into `foldkit-surface/writes`
// (`machine.ts`, `surface.ts`), so a Message draws again only the Surfaces that read what it
// writes. It carries 12.2 kB minified of `metakit` (transition, residualize, node, path, eval,
// graph, kind, machine, eq, verdict, expr, core), 1.1 kB of `foldkit-surface/writes`, and
// 1.1 kB of the declarations; the verifier (`writesCheck`) stays out of the build. Ceiling that
// plus about 1%, rounded up to the next 500 bytes.
// 171,558 bytes on 2026-11-21, from 169,292: every Message is declared (`machine.ts`), and
// `update` runs the machine for each and turns the records it emits into Commands. The page
// lost `ops/residualize`, `verdict`, `expr` and `kind` (step 3 of the unification plan moved
// `can` and the reads walker off it) and gained `ops/rows` (evaluation of a fold), the list
// writes (`transitionLists`, `ops/arr`), `transitionOpaque` (the mirrors' two steps),
// `ops/str`, `ops/bool` and `ops/null`: 18.2 kB minified of `metakit` in all, which every
// page of the application runs as its `update`. Ceiling that plus about 1%, rounded up to the
// next 500 bytes.
// +3,100 on 2026-11-26 (CI read 176,095): metakit's core evaluator/machine updates (Sets,
// Domain.Id/Ordinal, Pipeable/Inspectable, nested folds) and foldkit-sync Effect tracing. Ceiling:
// CI's reading plus ~500, rounded up.
// +25 bytes over the last ceiling: MetaKit's W1 correctness fixes (2026-11-28: the checker's drop log, the NUL and NaN screens, throw-free refusal text, the literal domain check, the safe-range SQL guard).
// +185 bytes over the last ceiling: MetaKit's W2 toolkit fixes (2026-11-28: contracts kept by default, guarded expansion, SQL refusal conditions).
// +136 bytes over the last ceiling: decision 30 (2026-11-28): each Rows node carries its reading, so a page that folds a list carries the judge half.
// 177,635 bytes after MetaKit W3 B3(b) and K29 (2026-11-28: binders as identities, claims gated at every reader).
// 177,713 bytes after MetaKit W3 B3 (c)-(e) (2026-11-29: no hidden module state in the kernel).
// 177,804 bytes in CI on 2026-11-30 (+91 over the last reading): the day's MetaKit fixes that ship in the page's `update`, not measured commit by commit (list writes that refuse a literal evaluation will not read, `Transition.lift` reading an absent child as a false guard, the node-path and transition modules those commits split). No module the prover or a test needs reached the page; the build lists none. Ceiling: CI's reading plus ~200, rounded up.
// 178,062 bytes in CI at 4436e66d4 (+258 over the last ceiling): later fixes in modules the page's `update` runs: a lifted transition carries the Schema its path is read from (bcac8a9cc: `pathRoot`, `path`, `transitionLift`), related rows known in part leave a fold open and an aggregate sum of what its Schema rejects is refused (b5a6bff76, 2b4ba4332: `ops/partial`, `ops/rows`, `ops/partialRows`). The page's build lists no prover, SQL, hashing or test module. Ceiling: CI's reading plus ~200, rounded up.
// 178,824 bytes in CI at a4d12d0c7 (+762 over the last reading): 2026-12-01's MetaKit fixes in the page's `update` (697c7dff3, f2d138224: the new `variantWrite`, 1.6 kB minified, about 450 brotli, and its checks in `transitionRun`, memoised per transition; `path`; `machineStart`, 246 bytes minified, split out of `machine` to break an import cycle). Ceiling: CI's reading plus ~400, rounded up.
// 2026-12-04: 179,200 to 180,200 (180,159 measured): W12 items 25(b), 25(d), 28(b) and two soundness fixes in the kernel; see ledger P21.
const CEILING = 180_200

clientBudget({
  name: 'todo-app',
  dir: resolve(import.meta.dirname, '..'),
  ceiling: CEILING,
})
