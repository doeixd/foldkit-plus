// @vitest-environment node
/**
 * The client's size budget (#421): the brotli JavaScript the search page loads
 * at start, from a build against the packages' `dist` as an installed
 * application gets it (`scripts/bundle-report.mjs`, which prints the table by
 * package).
 */
import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import { formatReport, measure } from '../../../../scripts/bundle-report.mjs'
import { holdBudget, record } from '../../../../scripts/perf-report.mjs'

// Brotli bytes. Lower it as #419, #420, #422 and #423 land: never raise it
// without saying here what the growth bought. 210.5 kB measured on 2026-11-02;
// 215.5 kB that evening, after #428's edge caching and the day's fixes in
// remote, mixins, primitives and ssr (#442, #450, #458 to #460), not bisected.
// The ceiling is that plus about 1%. By 2026-11-09 it read 217.5 kB, every
// step measured with the build id pinned (#490): #473's no-script TLD page
// +524, #470 +232, #489's stale reasons +460, #487's prune +547 (taken back
// when it left `Theme`), #431 +117, smaller fixes the rest. Now 216.9 kB.
// #420 froze `style.ts` into its classes: 217,518 bytes to 191,556 on
// 2026-11-10, measured one after the other in one tree.
// 193,520 bytes on CI on 2026-11-12, 20 over: the review fixes added the
// resolver's tables of each Foldkit handler's DOM event (#523) and of the CSS
// declarations a style key writes, its shorthands included.
// 2026-11-14, U-WP1 (#551, #556, #531): foldkit-mixins' resolver.js grew 814
// bytes minified (both contributors named in every ownership diagnostic, and a
// child attribute's Mount composed through its own boundary) and behavior.js
// 406 (each Behavior's attachment metadata, which describe reads), measured by
// minifying the two sources before and after. The page then measured 194,714.
// +1146 bytes for row revisions and read-after tokens on Remote's wire (#544), measured by building the page with and without them in one tree on 2026-11-14: the wire's schemas, the token in each coalesced read, the floors and revisions in the store and reducer. Ceiling raised by that, rounded up.
// -189 bytes (#560 review): the read-after half of #544 (tokens, floors, waits) moved behind the
// write capability, which this page never installs, -320; asking again a row the server is behind
// on, +131. Measured with and without both in one tree on 2026-11-14 (195,829 against 195,640).
// +58 bytes for `policies` on `Data.wiring` (#236), measured in one tree on 2026-11-14 with and
// without it (197,919 and 197,977): every subscriptions call goes through one function taking
// each key's policy. The page was over the ceiling already from other growth (197,919), which
// this does not cover.
// +1,481 on 2026-11-15 (#560 review): measured 197,500. 197,185 without the review's UI fixes and
// 197,500 with them in one tree, +315 (FocusScope's way back without the trail, but checked for a
// frame's realm; a portaled panel's region read from the sheets through a probe). The other
// 1,166 is U-WP14 and the A3, F2 and C2 fixes the investigation attributed, which put the page
// over before the review. Ceiling raised to the reading, rounded up.
// 199,053 on 2026-11-14, after merging main: +1,553 over main's 197,500, from this branch's
// kept `WindowList` work (the row holding focus kept drawn, revealing a row, find-in-page
// stand-ins; 4.4 kB to 9.7 kB minified) that the page draws. The ceiling is that plus about 1%.
// -500 on 2026-11-15: 198,986 after the theme's storage streams left the `Theme` object (it read
// 199,053 with them); the ceiling is that plus about 1%, rounded up.
// +8,800 on 2026-11-26 (CI read 209,281): domains-plus adopted metakit/machine (`src/client/machine.ts`,
// declaring 30 of its 39 own Messages as one Machine) alongside metakit's core evaluator and
// foldkit-remote's IVM/Effect updates. Ceiling: CI's reading plus ~500, rounded up.
// +212 bytes over the last ceiling: MetaKit's W1 correctness fixes (2026-11-28: the checker's drop log, the NUL and NaN screens, throw-free refusal text, the literal domain check, the safe-range SQL guard).
// +67 bytes over the last ceiling: MetaKit's W2 toolkit fixes (2026-11-28: contracts kept by default, guarded expansion, SQL refusal conditions).
// +123 bytes over the last ceiling: MetaKit W3 step 4 and decision 3 (2026-11-28: readiness in its own module, Language.complete).
// +363 bytes over the last ceiling: decision 30 (2026-11-28): each Rows node carries its reading, so a page that folds a list carries the judge half.
// 211,096 bytes after MetaKit W3 B3(b) and K29 (2026-11-28: binders as identities, claims gated at every reader).
// 211,200 bytes after MetaKit W3 B3 (c)-(e) (2026-11-29: no hidden module state in the kernel).
// 211,355 bytes in CI at 4436e66d4 (+55 over the last ceiling): the later fixes in modules the page runs (bcac8a9cc: a lifted transition carries the Schema its path is read from; b5a6bff76, 2b4ba4332: rows known in part, refused aggregate sums). Ceiling: CI's reading plus ~200, rounded up.
// 212,186 bytes in CI at a4d12d0c7 (+586 over the last ceiling): 2026-12-01's MetaKit fixes in modules the page runs (697c7dff3, f2d138224: `variantWrite` and the variant checks in `transitionRun`; `path`). Ceiling: CI's reading plus ~400, rounded up.
// 2026-12-04: 212,600 to 213,400 (212,916 measured, CI 212,714): against the packages' dist at
// 759c65044 (212,357), @doeixd/metakit +1.1 kB brotli (W12 item 41 (i), 61da4af6a: the page builds
// its transitions, so it runs checkOf and the modules design-system's ceiling names), foldkit-remote
// -0.7 kB and foldkit-entity -0.1 kB (rule 29's modules). Ceiling: the reading plus ~400, rounded up.
// 214,160 on 2026-12-05 (local, at 4225e7a86): every transition's keyed-list write check
// (`writeHolds`, W12 item 44 a) and `Machine.make`'s one-writer check (item 45 d), about 720 brotli;
// the states lowering is off the page (`Machine.states`). To come back down when the write check
// travels with the keyed-list declaration (item 44's open list). Ceiling: the reading plus ~400.
// Later on 2026-12-05: the keyed-list write check now travels with `Arr.keyed`'s declaration, so
// this page, which has no keyed list, keeps none of it (`writeHolds`, `writeHoldsOf`); the
// one-writer check stays, a free check every machine keeps. Not re-measured: example budgets
// report only for now, so the ceiling is left as it was.
const CEILING = 214_600

test('the search page loads at most the budgeted brotli JavaScript', async () => {
  const report = await measure(resolve(import.meta.dirname, '..'))
  expect(report.total.chunks).toBeGreaterThan(0)
  // One source, one reading: a random build id moved it by up to 0.2 kB (#490).
  const again = await measure(resolve(import.meta.dirname, '..'))
  expect(again.total.brotli).toBe(report.total.brotli)
  // The page sheet's text is the server's: the browser links the file it was written to.
  expect(report.included).not.toContainEqual(expect.stringContaining('/src/server/sheet.ts'))
  // Pruning runs at build time: reading `Theme` must not bring it (#490).
  expect(report.included).not.toContainEqual(expect.stringContaining('theme/prune'))
  // `style.ts` ships as data (#420): nothing compiles a Style or calls a recipe here.
  expect(report.included).not.toContainEqual(expect.stringContaining('foldkit-mixins/styleRules'))
  expect(report.included).not.toContainEqual(expect.stringContaining('foldkit-mixins-ui/recipes/'))
  // The search page uses the JSON transport and shares its wire Schemas with RPC.
  expect(report.included).not.toContainEqual(expect.stringMatching(/^effect\/rpc\//))
  record({
    kind: 'size',
    name: 'domains-plus client JS, brotli',
    value: report.total.brotli,
    budget: CEILING,
  })
  // Report-only until MetaKit UI runs the examples (the MetaKit plan, §4.4); EXAMPLE_BUDGETS=enforce holds it.
  holdBudget({
    name: 'domains-plus client JS, brotli',
    reading: report.total.brotli,
    ceiling: CEILING,
    report: formatReport(report),
  })
}, 300_000)
