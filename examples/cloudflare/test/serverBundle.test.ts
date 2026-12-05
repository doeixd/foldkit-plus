// @vitest-environment node
/**
 * The Worker's size budget (#416): `src/worker.ts` bundled as Wrangler does
 * it, against the packages' `dist` (`scripts/bundle-report.mjs --worker`,
 * which prints the table by package). A new isolate parses and evaluates all
 * of it before its first request.
 */
import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import { formatServerReport, measureWorker } from '../../../scripts/bundle-report.mjs'
import { record } from '../../../scripts/perf-report.mjs'

// Raw bytes, not minified. 4,410.2 kB measured on 2026-11-11, plus about 1.7%.
// The ceiling fell 413.8 kB from 4,898.8: the Worker called `Sync.forApplication`,
// and the `Sync` namespace object kept every client module (mount, transport
// sockets, presence, IndexedDB, LWW) and what they import, 492 kB in a fresh
// build. It imports `forApplication` by name now. Since the 4,817.6 kB of
// 2026-11-03, the Sync journal's refusals and typed upcasting (#190) added
// 14.5 kB of real server code (`foldkit-sync` `sync`, `journal`, `refusal`,
// `migrations`, `errors`).
// 4,500.2 kB measured on 2026-11-13, 32.8 kB up from 4,467.4 kB before the declared-write
// work, all of it the features' own: `foldkit-entity` +15.6 kB (a Write's `becomes`
// enumeration, footprint and `Entity.refine` states), `foldkit-remote-server` +8.5 kB
// (`RemoteServer.memoryWriter`, held by the namespace object this Worker reads
// `RemoteServer.write` through), `foldkit-remote` +4.7 kB (the write judges, `Data.can`),
// `foldkit-sync` +2.6 kB (laws). The ceiling is 4,500.2 kB plus about 1.7%.
// Never raise it without saying here what the growth bought.
// +62,460 on 2026-11-22, permanent: 4,639,160 measured after step 10 of the metakit unification plan
// (4,645,318 before it, in one tree; it read about 4,636,000 since steps 5 and 8, and this ceiling was
// never raised for them). A Worker carries both of metakit's readers: its evaluator and judge, which
// entity's judge runs since step 5 (accepted by the maintainer on 2026-11-21), and the SQL lowering
// `foldkit-remote-drizzle` writes operations with since step 8 (about 19 kB). Ceiling: the reading plus 300.
// +14,692 on 2026-11-22: CI on Linux read 4,653,852 after the Phase 1 gate fixes; a local Windows build
// read 4,643,452 (+3,992 over the step-10 reading, from the gate fixes in metakit and guard). The other
// 10.4 kB is CI's build of this Worker only; the other bundles differ between the two by under 0.4 kB.
// Not traced. Ceiling: CI's reading plus 300.
// +6,365 on 2026-11-22: 4,660,217 measured locally at ab41873a8 after the Phase 5 review's store
// findings, about 6,231 raw of it estimated per module: a delete through an onDelete relation and a
// link through one held to the store (`foldkit-remote-server`), the Drizzle writer's link check
// (INSERT … SELECT where the row it points at is there) and foreign-key reading, a Sync host
// holding a document's laws to its journal's store. Code every server with writes runs. CI on Linux
// read 4,666,028 before this change, over the old ceiling already, not traced. Ceiling: the local
// reading plus 300.
// +1,094 on 2026-11-22, estimated per module: the review of those findings had the memory writer check a
// link through an onDelete relation (912) and the Drizzle writer leave unset columns to the table's own
// defaults (182). The reading then was 4,664,580: the other 3,269 since 4,660,217 came with other
// sessions' commits between (9bf8c0510, 1b401baa4), not this change, so not raised for. Ceiling: the
// last ceiling plus this change's estimate.
// +76,389 on 2026-11-26 (4,734,700 on CI Linux; 4,721,293 locally on Windows after marking
// Config.all exports pure): metakit's expanded core/store/relation/sets runtime, foldkit-remote
// IVM/Effect updates, and remote-server ManagedRuntime/withSpan. Ceiling: CI's reading plus ~3.3 kB.
// +1221 bytes over the last ceiling: MetaKit's W1 correctness fixes (2026-11-28: the checker's drop log, the NUL and NaN screens, throw-free refusal text, the literal domain check, the safe-range SQL guard).
// +39922 bytes over the last ceiling: MetaKit's W2 toolkit fixes (2026-11-28: contracts kept by default, guarded expansion, SQL refusal conditions).
// 4,780,040 bytes raw after MetaKit W3 B3(a) and decisions 44/45 (2026-11-28: Rows readings on the node, temporal evidence as values).
// 4,806,946 bytes raw after MetaKit W3 B3(b) and K29 (2026-11-28: binders as identities, claims gated at every reader).
// +87 bytes over the last ceiling: MetaKit W3 steps since 93aeacf0d (2026-11-29: Expr.lit's PlainLiteral descriptor walk, a Rows node's fold descriptor, the node.ts split, one wellFormed/isPlainObject, frozen arms).
// +6,400 bytes on 2026-11-30: CI read 4,814,402 raw (Linux; a Windows build reads less) after MetaKit's
// SQL conformance fixes (#694) and Money/Id changes. Ceiling: CI's reading plus about 300.
// +6,200 bytes on 2026-11-30: CI read 4,818,100 raw at 74c037331 (+3,698 over its last reading), all of
// it MetaKit's soundness fixes in modules this Worker bundles: the SQL ones of 2ebe45646 (`sqlRender`,
// `sqlPieces`, `sqlOperators`, `sqlBuilders`), and `path`, `ops/folds`, `ops/core` (c6c240414, acd76a63c,
// f4176655f). No test-time entry is bundled. Plan row 72 (a9583a7ae) then grew `sqlLowering`,
// `sqlRefusal` and `sqlRender` by about 2,500 bytes of dist, estimated from their source (a local Windows
// build after it reads 4,805,698). Ceiling: CI's reading plus that estimate plus about 300.
// CI read 4,821,700 at 294a21ac0: the SQL fixes from the outside review (json_each's columns,
// lists of lists, the calendar's range) grew the lowering again. The ceiling leaves about
// 4,000 bytes for 326d2bcbc and the refusal of a nested list's count on Postgres, which
// came after.
// +3,200 bytes on 2026-11-30: CI read 4,828,897 raw (Linux) at dd765a54b, against 4,826,000. The growth
// is #709's SQL answers matching evaluation: the float-product guard (`sqlBuilders`), the parent guard
// of a nested write (`sqlStatements`), the cast a literal carries (`sqlLowering`), the `Arr.has`
// screens (`sqlOperators`) and `sqlShapes`, and remote-drizzle's `render` writing that cast (d97ccc172).
// Ceiling: CI's reading plus about 300.
// +3,800 bytes on 2026-11-30 (CI read 4,833,015 raw at 4436e66d4): #709's later SQL answers (85ef4ec64 list
// membership and text equality, 3165218cb literal typing, 3ce95251e updates, conditionals, related sums and
// float products with the new `sqlPresence` module, d97ccc172 remote-drizzle's cast) and the fixes in
// `path`, `ops/partial` and `ops/rows` (bcac8a9cc, b5a6bff76, 2b4ba4332). Ceiling: CI's reading plus about 300.
// +2,100 bytes on 2026-12-01 (CI read 4,835,496 raw at a4d12d0c7): the day's MetaKit work in the Worker, among it union variant writes (697c7dff3, f2d138224: `variantWrite`, the checks in `transitionRun`, `sqlStatements`); not measured module by module. Ceiling: CI's reading plus about 300.
// +1,900 bytes on 2026-12-01 (CI read 4,837,375 raw at 877078997): the SQL fixes of #716-#721 in the Worker's
// lowering (44afd47e0 arm names in refusals, 7a0351818 total claims and integer-cast arguments, 69cfed113 typed
// params, e8d1fe8d4); not measured module by module. Ceiling: CI's reading plus about 300.
// +700 bytes on 2026-12-01 (CI read 4,837,825 raw at afb46ae55): W5 step 5.3's `rec.make` and
// `Transition.replace` and their readers (dbc87e139: SQL writes a record by its columns), and the
// field-list check that keeps `rec.make` from throwing on data, added after that reading. Ceiling:
// CI's reading plus about 300, and about 300 for the check.
// +600 bytes on 2026-12-01 (CI read 4,838,668 raw at f7e7c61eb): arr.at, arr.with and setAt in the
// Worker's evaluator and SQL lowering (9808972e8, 1078757d2; #727, #728). Ceiling: CI's reading plus about 300.
// +5,100 bytes on 2026-12-05 (CI read 4,843,757 raw at 1060237e0): Effect 4.2.0, and with it
// @effect/sql-d1 4.2.0 and workers-types 5.20261203.1 (492cc386e), plus the reader moves of W12
// item 41 (b). Ceiling: CI's reading plus about 300.
// +3,900 bytes on 2026-12-05 (CI read 4,847,999 raw at df199f008): W12 items 27, 28 and 30 (the check
// table's readers `readNumericCheck` and `readTextCheck`, `Opt` in place of `Null`, keyed proofs). The
// footprints (item 2) and `Machine.each` commits came after that reading and were not measured on
// Linux (a Windows build reads 4,840,745 with them); about 1,700 bytes are left for them.
// Ceiling: CI's reading plus about 300, plus that.
const CEILING = 4_850_000

// The replica side of `foldkit-sync`. A server reaches `Sync` through the namespace
// object, or a shared module does, and the bundler then keeps all of these.
const SYNC_CLIENT_MODULES = ['mount', 'indexedDb', 'presence', 'lww']

test('the Worker bundle is at most the budgeted size', async () => {
  const report = await measureWorker(resolve(import.meta.dirname, '..'), 'src/worker.ts')
  const client = report.files.filter(file =>
    SYNC_CLIENT_MODULES.some(name => file.startsWith('foldkit-sync/') && file.includes(`${name}.`)),
  )
  expect(client, 'the Worker bundles foldkit-sync client modules: import by name').toEqual([])
  record({ kind: 'size', name: 'cloudflare Worker bundle', value: report.bytes, budget: CEILING })
  const message = `${formatServerReport(report)}\n\nbudget: ${CEILING} bytes`
  expect(report.bytes, message).toBeLessThanOrEqual(CEILING)
  // A drop of more than 10% means the ceiling is stale: lower it.
  expect(report.bytes, message).toBeGreaterThan(CEILING * 0.9)
}, 300_000)
