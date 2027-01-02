// @vitest-environment node
/**
 * Byte budgets for `@doeixd/metakit` (plan W3 step 8), set from measurements of 2026-11-29.
 * A page is built the way `publishedBuild.test.ts` builds one: the package with its own
 * `tsdown.config.ts`, then a minified `vite` build of a page against that `dist`, so the bytes
 * include the `effect` code the entry keeps. Each figure is the brotli size of every chunk the
 * page writes. `z3-solver` stays external (a peer a page never ships), so the
 * `prove` and `sql` rows are what metakit adds on top of them.
 */
import { execFileSync } from 'node:child_process'
import { rmSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliCompressSync } from 'node:zlib'
import * as esbuild from 'esbuild'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { build as buildPage, createServer } from 'vite'
import { outsideLowered } from '../../packages/metakit/test/support/loweredRuntime.js'
import { buildPublished, measure, packages, scratchIn } from './pageBuild.js'

type Manifest = { readonly exports: Record<string, { readonly import: string }> }

const manifest: Manifest = JSON.parse(
  readFileSync(join(packages, 'metakit', 'package.json'), 'utf8'),
)

let root = ''
let index = ''
beforeAll(async () => {
  root = scratchIn('metakit', 'budget-')
  index = await buildPublished('metakit', root)
  await writeLoaded()
}, 240_000)
afterAll(() => {
  if (root !== '') rmSync(root, { recursive: true, force: true })
})

/**
 * Brotli bytes a page pays for `export * from '@doeixd/metakit/<entry>'`: every export of the
 * entry kept, with its `effect` code. Raise one only after saying what the growth bought.
 * Each ceiling is the measurement plus 3%, rounded up to the next 100 bytes; a ceiling
 * set before 2026-12-22 also holds up to 450 bytes for the paths of the modules, which no page loads
 * and no reading counts since, so the next reset takes it down by that.
 * On 2026-12-05 the workspace's Effect moved from 4.1.4 to 4.2.0 with no MetaKit source change:
 * entries whose reading rose past the ceiling were raised, and entries left more than 3% under it
 * (4.1.6 moved built-in Schemas' code generation into `Codegen`) were lowered, each to the
 * reading plus 3%; the comment "Effect 4.2" beside a ceiling names the reading.
 */
// The 2026-12-23 and 2026-12-24 changes and remaining costs are explained in
// docs/design/metakit/probes/page-cost-attribution-2026-12-23.md. Module deltas are rendered bytes,
// entry limits are Brotli bytes, and use limits below are minified bytes.
// Row 307, #1007. The reader and writer reuse the index for matching layouts.
// Row 307, #1007. Flat rows share unopposed across the guide and the writer.
// Row 307, evaluation 67. Ordinary steps keep the destination lookup in transitionEmit.
// Row 307, evaluation 66. Declared symbol fields and per-guide snapshots,
// measured without margin for whole entries, the cold step and both bundlers.
// 2026-12-29, row 307. Cache tuple positions in stateCopyForms and share transitionEntries.
// Exact Brotli measurements lower 19 whole entries and raise 22, down 325 bytes across the limits.
// 2026-12-29, row 307. transitionEmit rewrites field values and conditions together.
// Only frontDefinition checks identity. Eight whole entries rose and four fell, each measured exactly.
// 2026-12-29, row 307. stateCopyForms caches fixed tuple suffixes. transitionEntries
// snapshots the three Schemas for every builder. Measured whole entries and uses without margin.
// 2026-12-30, row 307. nodeText shares one screen for equality and declared reads.
// Wire codecs share descriptor checks in transitionObserveSchema. Exact whole-entry Brotli sizes.
// Row 307, unordered sets. nodeOrder checks nested members, even for singletons.
// Readers keep that fact through comparison and specialization. Measured with no margin.
// Row 307. nodeOrder sorts positions for undefined members. Equality and ordering
// recognize only genuine Options after reads. Exact sizes for changed entries.
// Row 307. The four entries that use sameAnswer carry its form checks and refusals.
// Row 307, evaluation 70. Conditional appends preserve storage in either arm.
// The minified edit check shrank. These Brotli limits use the measured output.
// Row 307, evaluation 81. Native steps rebuild edited class instances
// through their declared makers. Path and hold planning descend through
// class fields. Changed limits use measured sizes.
// 2027-01-01, row 307. Path exposes checked readers and finishes the original
// carrier. Measured whole entries, cold step and seven uses in both bundlers.
// 2027-01-01, row 307. Builders and readers use term.nodeOf and the path
// readers. Literal copying shares term's refusal with nodeOf. Exact readings
// include the savings from pathStore, transitionStep and transitionHash.
// 2027-01-01, rows 322 and 307. term reads symbol slots. path and ops/core
// drop string methods and the path-member guard. Front.expr uses the shared
// constructor from termPrototype after a rewrite, including in kit and compile. Exact measurements.
// Row 307. Arr.find and Arr.keep fold over the checked snapshot. Exact entry sizes.
// Row 307. path checks computed keys before childAt and pathReadOf checks collapsed
// absence for implicit probes. Exact sizes, including both bundlers and the cold step.
// 2027-01-01, Step 4, row 307. termPrototype separates extension checks from
// literal construction. ops/core freezes carried records. valueEquality screens
// text keys and declared fields. Partial reads keep row position, and artifactClaims
// resolves presence within each case. The cold step and share each grew by 264.
// 2027-01-01, Step 4 follow-up. screenRecord visits values only. Uses retaining
// the loop lose 30 bytes. Whole-entry Brotli sizes include the version changes.
// Row 331. Storage projections reject replayed refusals. The shape carries the
// host check so lowered steps import no brand registry. Exact sizes (row 307).
// Standalone path reads also use the checked shape. Uses retaining enterRead
// shrank by 1 to 4 minified bytes. Cold step and share fell by 28 Brotli bytes.
const ceilings: Record<string, number> = {
  // 51,330 bytes measured on 2026-11-29.
  // 53,024 on 2026-12-01: 697c7dff3 refuses a write to a field the held variant lacks (#712).
  // 53,739 later that day: dbc87e139 (W5 step 5.3) adds rec.make, Transition.replace and its readers.
  // 59,135 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `unionDiscriminant`, #724) and #729/#730.
  // 61,814 on 2026-12-03: W12 items 25b/30c/32/34b/c/e (`rec.get`, `Arr.uniqueBy`/`Arr.byKey`, custom discriminants, `Equal`/`Hash` on `Expr`, `Eq.equivalence`/`Ord.order`).
  // 63,891 on 2026-12-04: a transition records what its step reads of the Schemas (`checkOf`,
  // `admits`, `Transition.assemble`, W12 item 41 i), with what landed since 2026-12-03.
  // 69,416 on 2026-12-05, plus 3%: `Arr.keyed` holds a list as a table (`keyedList` with Effect's
  // `HashMap`), and the folds read a pinned key through it (W12 item 42).
  // 71,539 on 2026-12-05 (CI, at 0f0e08381), plus 3%: a keyed list's length bound and the
  // prover's append rule (W12 item 30), `Opt`'s operators in `ops/optOps`, and footprints (item 2).
  // 74,513 on 2026-12-06, plus 3%: `Transition.refusal` (wire-safe refusal) and `Transition.label`
  // (design review H3), plus 2026-12-06 `ops/partial` and `ops/kind` fixes.
  // 78,640 on 2026-12-06, plus 3%: `604e5ceb4` (`guardExplainRedact`/`guardExplainReadings`),
  // machine core fixes (`20a4cce95`..`cdd8bb7d1`), and expr core fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
  // 86,730 on 2026-12-07, plus 3%: unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`), expr3 H1-H15 (`a72d5d4d5`, `35c0d0e61`, `54efa718f`),
  // footprint4 (`258ccbb3a`..`9a57ab6db`), and fact-backed specialization (`50f1ded1a`).
  // 91,235 on 2026-12-12, plus 1%: `For.tuple`, `For.fold`, `For.table` and the printer of a `For` (`forOrigin`, W12 item 35).
  // 92,215 on 2026-12-12 (CI, at b3639a652), plus 1%: `parsedReads` (#758), which decides for every rule
  // read off a Schema whether it says something about storage, so `Expr.rulesOf` reads each node's reach.
  // 94,858 on 2026-12-12, plus 3%: the step's whole check of the state it leaves (`wholeCheck`,
  // `wholeCheckPath`, `storedPath`, Effect's `SchemaParser`).
  // 98,048 on 2026-12-13, plus 1%: row 232, the keyed tree's nodes keep their arrays in private
  // fields (`keyedTree`), a write's moved keys are read off the two indexes (`changes`), and the
  // lowered check reads a `Key.by` key by its declaration (`keyReader`).
  // entry 99,095 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`), the seal looks through every part, and a Set or Map read is compared once the check is done.
  // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 101,188, plus 1%.
  // 2026-12-13, row 242: a copy is built by definition (`put`), a BigDecimal's prototype learned per declaration; measured 102,368, plus 1%.
  // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 103,567, plus 1%.
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 105,750, plus 1%.
  // 2026-12-14: check identity rebuild (`schemaRebuild`, #770), least failing place (#769), and two-ended `Relation.define` (W12 item 62); measured 116,036, plus 2%.
  // 2026-12-14: W12 item 57 (`Dynamic.Region`/`Order`, `keyedRegion`, `footprintWrites`/`footprintApart`, row 258) and W12 item 54 (`metakit/machine@4`, `targetIdentity`, row 257); measured 119,489, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 123,450, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 125,496 (123,547 at ee2e1b334), plus 0.5%.
  // 2026-12-21 (#920/#921/#923): `transitionAssemble` strips stale holds and requires an admission check, `machineEach` carries `rawAstOf`, `machineTypes`/`transitionLift` preserve recorded `accepts`/`keeps` for loaded arms; measured 126,510, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes checkSame +4331, sameDuties +3224.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 150_747.
  // 2026-12-28, row 307. Equality snapshots, measured without margin (+57 bytes).
  // Row 307. Measured with the shared logical walk for opaque results.
  // Row 307. Shared admission snapshots, measured without margin.
  // 2027-01-02, row 307. SameValueZero in the index, table and tree
  // keeps lookup, writes and ordering consistent for host keys. Eight of
  // 41 measured entries crossed their limits. See the Step 4 Codex probe.
  '.': 180_360,
  // 46,571 bytes measured on 2026-11-30 (was 44,030: checkTransition's Schema-fit gaps, #692).
  // 47,108 later that day: 1072b688c says how a field holds no value (`FieldInfo.absent`) and
  // checks a struct copy's fields hold none only as the target's take.
  // 47,818 on 2026-12-01: 697c7dff3, the variant check and a literal held to its keys (#712).
  // 48,137 by CI later that day at 82d87c8bf: f2d138224 refuses a tag written alone (#715), 4b08674b2
  // names a custom operation in the checker's Unknown (#720).
  // 48,842 later that day: dbc87e139 (W5 step 5.3) adds rec.make, Transition.replace and its readers (the checker's record fit).
  // 53,945 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `unionDiscriminant`, #724) and #729/#730.
  // 51,351 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // Effect 4.2: 50,399.
  // 55,730 on 2026-12-07, plus 3%: prover soundness H1-H16 (`89f3862d7`..`c7adb5e3d`, `e59174043`),
  // expr3 H7/H8 (`54efa718f`), and `Abstract.facts` (`50f1ded1a`).
  // 2026-12-12: +53, `Expr.show` reads a term's note and names a nested fold's element (W12 item 35).
  // 58,861 on 2026-12-12, plus 1%: a rule read through a node the parser projects is unread (`parsedReads`, #758).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 60,008, plus 1%.
  // 2026-12-14: `Abstract.checkTransition` soundness fixes (9H, `4aa81efdb`); measured 64,150, plus 2%.
  // 2026-12-15: `Abstract.checkTransition` & `Prove` core 5H/2M soundness fixes (`afterWrites`, `facts`, `stepCheck`); measured 66,898, plus 3%.
  // 2026-12-15, #786: a public `False` of the checker is given only with a counterexample replayed through the reference step (`abstract/replay.ts`, which brings the step runner); measured 72,081, plus 1%.
  // 2026-12-15, #786 review H1 (`332c9feec`): replay admits candidates through the rebuilt checks (`schemaRebuild.ts`, `wholeCheck.ts`), which every page that builds a `Transition` already loads (`transitionAssemble.ts`); the entry alone counts them again. Measured 89,073, plus 1%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 90,373, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 91,736 (90,401 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `absenceWrite` 1,395 (`e65b66f06`), `pathRemove` 1,049 (`e65b66f06`), `plainOption` 1,035 (`4c8a7684e`), `portable` 1,021 (`94e2a29a8`), `storedPlace` 822 (``), `readFormsJoin` 376 (`4ddb1ec3f`); grown `writeHolds` +3,185 (`c35090273`, `148caff12`, `e65b66f06`), `writeHoldsOf` +1,229 (`1fa6827b3`, `c35090273`, `148caff12`), `abstract/replay` +971 (`29496b1b5`, `7109dde43`, `e65b66f06`), `pathSchema` +679 (`1fa6827b3`, `4ddb1ec3f`); measured 92,908 (91,695 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-20: a union holding an `Option` beside other members is tried by `typeAdmits` (4,346 rendered), not `Schema.is` (see `./path`); measured 93,526 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes schemaSame +5760, callerView +4003.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 113_677.
  // Row 307. Shared admission snapshots, measured without margin.
  './abstract': 131_829,
  // 32,285 bytes measured on 2026-11-30 (was 31,229: 526980379, Money.minor, parse, format and Id.value take the Schema first).
  // 32,690 on 2026-12-02: W12 items 25/27/28/29/32/35 and #729/#730.
  // 35,500 on 2026-12-03: W12 item 31c (`Decimal.fromBigDecimal`, `Money.fromBigDecimal` via `heldForms`).
  // Effect 4.2: 34,328.
  // 35,402 on 2026-12-07: sixth footprint soundness pass H3/H6 (`path` root anchor and `nodeKey` Absent key).
  // 35,552 on 2026-12-07, plus 3%: #746 (`545082423`: `unknownFold` in `Node.Rows`, `nodeKey` and the readers)
  // 2026-12-19: one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); measured 37,003 (36,466 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `platform` 2,033 (``), `portable` 1,021 (`94e2a29a8`), `plainOption` 1,021 (`4c8a7684e`); grown none; measured 37,214 (36,987 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 38,046 on 2026-12-22, the size measured: `readHeldValue` gives a set in the order equality has, so it places times, zones, durations and decimals (`nodeOrder`).
  // 2026-12-23, row 307, measured without margin. Fixed-scale codecs call readBigDecimal directly.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 36_594.
  // Row 307. Measured with the shared logical walk for opaque results.
  './domain': 37_623,
  // 17,196 bytes measured on 2026-11-30 (was 16,133: 985065a84, evaluate runs the kernel's folds, #706).
  // 18,367 on 2026-12-02: W12 items 25/27/28/29/32/35 (`Opt`, `For`, `Rec`, dual `Arr`, #724) and #729/#730.
  // 19,218 on 2026-12-05, plus 2%: the readers are named exports of `aggregatesRun` beside the
  // builders, and each aggregate's fold is cached by the aggregate (W12 item 41 b).
  // Effect 4.2: 19,713.
  // 20,384 on 2026-12-06, plus 3%: expr core soundness fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
  // 21,426 on 2026-12-07, plus 3%: expr3 H1/H12 (`a72d5d4d5`, `76a8ee9bb`: `nodeText` Option order and `ops/folds` safe-integer sum).
  // 22,101 on 2026-12-13, plus 1%: row 231, the keyed table freezes each node it makes and vouches for
  // the tables it made (`keyedTable`, `keyedIndex`, `loweredTable`).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 22,882, plus 1%.
  // 2026-12-14: correlated body reads and nested related folds (W12 item 62 part e, `d18708f4d`); measured 23,348, plus 2%.
  // 2026-12-18: as `./eq` (`6e6ae4a2e`); CI measured 23,931, plus 0.5%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 25,988, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 29,161 (26,013 at ee2e1b334), plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes literalValue +2234, nodeParts +1759.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 41_128.
  './aggregates': 69_565,
  // 45,136 bytes measured on 2026-11-30 (was 44,702: 294a21ac0 and 326d2bcbc, the month operations' refusal test).
  // 46,794 later that day: the SQL fixes of #709 it lowers through, the kernel's folds of #706 and
  // 2b4ba4332's refusal of a sum over a value its column refuses.
  // 47,280 on 2026-12-01: 7a0351818's total claim read under a policy and its refusal's advice (#717).
  // 47,410 on 2026-12-01: the negated-literal product fix (a constant integer expression is
  // an operand of integer arithmetic, row 79).
  // 47,564 by CI at f7e7c61eb: 9808972e8 and 1078757d2, arr.at and arr.with in the lowering (#727, #728).
  // 48,478 on 2026-12-02: W12 items 25/27/28/29/32/35 (`Opt`, `For`, `Rec`, dual `Arr`, #724) and #729/#730.
  // 47,186 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // Effect 4.2: 45,867.
  // 51,645 on 2026-12-07, plus 3%: SQL2/SQL3 soundness fixes (`44feee797`, `9ee1be5aa`) and expr3 kernel fixes (`a72d5d4d5`, `76a8ee9bb`).
  // 53,351 on 2026-12-07, plus 3%: fifth SQL soundness pass (the emitters check their operands, screen foreign results; this commit).
  // 56,149 on 2026-12-11, plus 2%: the Shape fact (compile-passes item C, `c69a79d35`), composite join keys and `Kept.distinct` (`101e824f6`), the fold record on each fold (`9a8839fae`).
  // 57,367 on 2026-12-11, plus 2%: the shared front (compile-passes item E: Normalize, which SQL's lowering runs).
  // 58,979 on 2026-12-22, the size measured: whether a literal may be compared asks which members of a set have an order (`isOrdered`).
  // 59,046 on 2026-12-23, the size measured: a path keeps the Schema it starts in (`startOf`), so the decoder reads back a term built from it.
  // 59,866 on 2026-12-23, the size measured: a node is made only by its constructor, which asks what each part is and copies it (`nodeParts`), and a literal holds a frozen copy (`literalValue`).
  // 820 (1.4%) over the last ceiling, 1,266 (2.2%) over f0ab3a706's.
  // 59,898 on 2026-12-23, the size measured: the record of what MetaKit made is a private field of the thing, which gives back the time 8db2a2cb8 cost.
  // 32 (0.1%) over the last ceiling, 1,298 (2.2%) over f0ab3a706's.
  // 60,427 on 2026-12-23, the size measured: one renderer writes the text form and a query library's (`sqlRenderer`), in place of a walk for each (row 306).
  // 529 (0.9%) over the last ceiling, 1,827 (3.1%) over f0ab3a706's.
  // 61,392 on 2026-12-23, the size measured: whether an operand fits its argument is the one answer of `sameCheck` (`checksHeld`, `checkSame`), where two checks were compared by the text JSON gives.
  // 965 (1.6%) over the last ceiling, 2,792 (4.8%) over f0ab3a706's.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes sqlRenderer +7869, checkSame +4317.
  // 2026-12-25: each column a statement names is checked against the Schema of its rows (`columnOfRows`), row 307.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 80_793.
  './aggregates/sql': 98_181,
  // 40,295 bytes measured on 2026-11-29; 45,321 on 2026-11-30 after f206648a1, a fingerprint
  // over the Schema each path reads (Effect's SchemaRepresentation and the interface projection).
  // 53,528 on 2026-12-01 after the W4 A3 commit ("bundles"): the bundle codec, the profile check
  // it runs and the write ways it names, and the codec's label check (K27).
  // 55,610 on 2026-12-01 after 1405e6853 (W4 C4): the executable and contract hashes of a
  // transition, a function, an operation and a machine, and a machine start's JSON codec.
  // 58,200 on 2026-12-01 at the W4 C6 commit ("proofs and SQL kept in an EvidenceStore"):
  // `EvidenceStore` and its layers over Effect's KeyValueStore.
  // 62,183 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `unionDiscriminant`, #724) and #729/#730.
  // 64,344 on 2026-12-05, plus 3%: W12 item 38 (a hash per node) adds `artifactTable` (7,378 minified bytes),
  // `artifactEntry` (5,548), `artifactCalls` (3,203), `hashSha256` (2,560, the synchronous digest) and, for bundles,
  // `bundleSlots` (7,005), `bundleDecode` (6,261) and `bundleSchema` (1,693), and takes the tree form's encoder out of `artifactCanonical` and `artifactEncode`.
  // 66,655 later on 2026-12-05, plus 3%: W12 item 38 (g) checks what an artifact carries (`artifactClaims`, with
  // `unionDiscriminant` for the variant a Match case narrows a read to), and item 41 (f) adds `encodeLoadable`,
  // `decodeLoadable` and `requiredOperators` (`bundleLoadable`, with `interpreterLoad`'s operator names).
  // 68,711 on 2026-12-06 after 837ba8fce (51 bytes from `Machine.each`'s single-error rewrite, which went over the
  // old ceiling), then 68,941 the same day: the artifact reader restores the structured selector in arr.move.
  // 69,169 on 2026-12-06: residualize/judge reader-review soundness fixes (`ops/kind`, `ops/partialRows`, `nodeKey`).
  // 70,821 on 2026-12-06, plus 3%: machine core fixes (`20a4cce95`..`cdd8bb7d1`) and expr core fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
  // 76,091 on 2026-12-07, plus 3%: expr3 HoldPlan artifact wire codec (`76a8ee9bb`, split into `writeHoldsCodec`) and machine2/footprint4 fixes.
  // 80,710 on 2026-12-11, plus 2%: a decoded term's values are proven to fit the result Schema (`artifactResult`, with
  // `passes/shapeKind`'s fit questions; `1edb7c8e0`), and `Artifact.pairKeys`, which `Pairs.declare` and `settle` no longer compute.
  // 82,423 on 2026-12-13, plus 2%: the registry keeps each instantiation of a generic operation by its signature (row 237).
  // 2026-12-14: memoized DAG decode and resource bounds (W12 item 38g, `c2c7d1f44`) and EvidenceStore relation assumptions (W12 item 62 part i, `e1485e02a`); measured 90,935, plus 2%.
  // 2026-12-14: W12 item 54 (`metakit/machine@4` arm visibility, `targetIdentity`, `KeptOutput`/`resolveKept`, hardened `layerFileSystem`, row 257); measured 96,275, plus 3%.
  // 2026-12-18: `loweredBase` reads an Effect Option's payload through `loweredOption.heldBy` (own keys and a descriptor, so no getter runs) where it read `.value` (`6542a0bc9`); 99,268 in CI, plus 0.5%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 100,253, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); measured 102,839 (100,268 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `keyedIndex` 8,270 (``), `keyedTable` 7,976 (``), `keyedTree` 7,181 (``), `keyedList` 5,733 (``), `keyedCopy` 2,988 (``), `keyedPin` 2,345 (``), `absenceWrite` 1,555 (`e65b66f06`), `plainOption` 1,035 (`4c8a7684e`); grown `writeHolds` +3,308 (`c35090273`, `148caff12`, `e65b66f06`), `platform` +3,045 (), `writeHoldsOf` +1,217 (`1fa6827b3`, `c35090273`, `148caff12`), `pathSchema` +663 (`1fa6827b3`, `4ddb1ec3f`); measured 109,395 (102,715 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,324 rendered) in place of `Schema.is` (see `./path`); measured 109,967 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes schemaSame +5713, checkSame +4331.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 133_566.
  // 2027-01-02, row 307. The decoder keeps the checked state or slice root
  // for Graph and JS lowering of nested reads. Measured +99 Brotli, no margin.
  // Row 307. Bundle writers validate scoped reads and consult the declared
  // absence forms at every slot prefix. Measured +29 Brotli, no margin.
  './artifact': 159_763,
  // 39,765 bytes measured on 2026-11-29.
  // 43,415 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `unionDiscriminant`, #724) and #729/#730.
  // 45,022 on 2026-12-06, plus 3%: expr core soundness fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
  // 46,726 on 2026-12-11, plus 2%: the Shape fact (compile-passes item C, `c69a79d35`), composite join keys and `Kept.distinct` (`101e824f6`), the fold record on each fold (`9a8839fae`).
  // 48,569 on 2026-12-12, plus 1%: a rule read through a node the parser projects is unread (`parsedReads`, #758).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 49,516, plus 1%.
  // 2026-12-14: correlated body reads and nested related folds (`d18708f4d`); measured 50,169, plus 2%.
  // 2026-12-15: W2's siblings of fixes C to E (`f5cdb7c28`: explicit-null and object guards, expansion kept unexpanded unless the body is admitted); measured 52,032, plus 1%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 54,683, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 56,098 (54,690 at ee2e1b334), plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes literalValue +2234, nodeWalks +1944.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 68_800.
  // 2026-12-29, row 307. fnBuild snapshots fixed values and fnSubstitute reads mapped arguments once (+361 bytes).
  // One literal walk per call in fnSubstitute and fnGuardedCall also covers aliases across parameters (+122 bytes).
  './fn': 115_218,
  // 43,159 bytes measured by CI on 2026-11-30 (was 42,742: f28b44640, Machine.each builds its element environment itself).
  // 43,553 later that day: 45a811d37 keeps shared subterms shared, bcac8a9cc gives a lifted
  // transition its path's root Schema.
  // About 700 more on 2026-12-01 from 697c7dff3 (#712), measured against the entry without it.
  // 47,399 on 2026-12-01 after 651150241 (W5 step 5.2: Machine.phases, from, to, choose and the
  // diagram, reachability and phase table readers); the entry without them stays under 44,600.
  // 51,916 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `unionDiscriminant`, #724) and #729/#730.
  // 49,050 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // 51,202 on 2026-12-05, plus 3%: the folds read a held list in place and keep it held, and
  // `stepObserved` reads a keyed patch at its key (W12 item 42).
  // 52,982 on 2026-12-05, plus 2%: the phase readers ask an arm's footprint whether it writes the
  // phase field, so they carry the footprint walk (`footprint`, `keyedPin`, `ops/kind`, the
  // declared key of `ops/arrKeyed`); `Machine.make` no longer does (W12 item 2).
  // 59,852 on 2026-12-05, plus 2%: `Machine.make({ states })` and the placements it lifts
  // (`machineMakeStates`), `Machine.each` as substitution (`machineEachSubstitute`), and the
  // phase readers answering for a parent with its children nested (W12 item 44).
  // 61,278 on 2026-12-05, plus 0.5%: `Machine.applyObserved` and `Machine.records`, which only a page
  // that names them loads (W12 items 46 and 53).
  // Raised to 62,200 on 2026-12-06: scalar `keyed-insert`/`keyed-remove` and JSON-array `HeldList`
  // rebuild in `Machine.applyObserved` (design review H5); only a page naming `applyObserved` loads it.
  // 70,437 on 2026-12-06, plus 3%: `604e5ceb4` (`dispatchClient`), machine core fixes (`20a4cce95`..`56ada396f`:
  // `Machine.records`, `Machine.states` checks, state-scoped `oneWriter`, `variantChecks`), `50347ba6b`
  // (`transitionObserve`/`transitionObserveSchema` explicit delete and replay), and expr core fixes (`7fea1e6fd`..`45cc248f1`).
  // 83,331 on 2026-12-07, plus 3%: unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`), machine2 (`859939702`, `17219a48f`), and footprint4 (`258ccbb3a`..`9a57ab6db`).
  // 86,056 on 2026-12-07, plus 3%: #746 (`545082423`: `unknownFold` in `Node.Rows`, `nodeKey` and the readers)
  // 90,151 on 2026-12-12, plus 3%: the step's whole check of the state it leaves.
  // 93,292 on 2026-12-13, plus 1%: row 232, as `.`.
  // entry 94,286 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`), the seal looks through every part, and a Set or Map read is compared once the check is done.
  // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 96,570, plus 1%.
  // 2026-12-13, row 242: as `.`; measured 97,814, plus 1%.
  // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 99,051, plus 1%.
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 101,189, plus 1%.
  // 2026-12-14: check identity rebuild (`schemaRebuild`, #770) and least failing place (#769); measured 110,842, plus 2%.
  // 2026-12-14: W12 item 57 (`Dynamic.Region`/`Order`, `keyedRegion`, `footprintWrites`/`footprintApart`, row 258); measured 114,086, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 117,938, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 120,231 (118,190 at ee2e1b334), plus 0.5%.
  // 2026-12-21 (#920/#921/#923): `transitionAssemble` admission check, `machineEach` `rawAstOf`, and `machineTypes`/`transitionLift` preserving loaded `accepts`/`keeps`; measured 120,858, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes sameDuties +3222, machineRecords +2652.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 141_778.
  './machine': 170_536,
  // 2026-12-14: initial ceiling for `@doeixd/metakit/history` (W12 item 63, row 253); measured 113,171, plus 2%.
  // 2026-12-14: W12 item 16 (`History.generated` and `witnessTrace`, row 256); measured 126,890, plus 3%.
  // 2026-12-15: W12 item 64 (`historySignature`/`verifyContract`, row 261) and W12 item 46 (`verifySegment`, row 262); measured 138,266, plus 3%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 143,443 (141,671 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `historyPretty` 5,274 (`861be1901`), `keyRow` 2,950 (``), `historyRedactedMarkers` 2,645 (`e08e532fa`), `absenceWrite` 1,613 (`e65b66f06`), `wholeCheckWalkable` 1,493 (`29496b1b5`), `plainOption` 1,088 (`4c8a7684e`), `pathRemove` 1,051 (`e65b66f06`), `portable` 1,021 (`94e2a29a8`); grown `writeHolds` +3,316 (`c35090273`, `148caff12`, `e65b66f06`), `writeHoldsOf` +1,201 (`1fa6827b3`, `c35090273`, `148caff12`), `redactedFlow` +593 (`e65b66f06`); measured 144,221 (143,178 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-21 (#920/#921/#923): `transitionAssemble` admission check and `machineTypes`/`transitionLift` preserving loaded `accepts`/`keeps`; measured 145,159, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes journalSame +8917, schemaSame +5727.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 188_977.
  // Row 307. Measured with the shared logical walk for opaque results.
  // Row 307. Shared admission snapshots, measured without margin.
  // 2027-01-02, row 307. History decodes artifacts. Only the decoder and
  // its options grew (+199 and +10 rendered bytes). Measured +93 Brotli.
  './history': 218_423,
  // 2026-12-15: initial ceiling for `@doeixd/metakit/journal` (W12 item 46, row 262).
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 144_053.
  // Row 307. Shared admission snapshots, measured without margin.
  './journal': 173_967,
  // 2026-12-15: initial ceiling for `@doeixd/metakit/journal/visible` (W12 item 46, row 262).
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 120_734.
  // Row 307. RowChange and compiled Kept row entry add 76 Brotli bytes, measured without margin.
  './journal/visible': 161_473,
  // 2026-12-15: initial ceiling for `@doeixd/metakit/migration` (W12 item 11, row 260); measured 61,148, plus 3%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 63,489 (62,817 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `wholeCheckWalkable` 1,491 (`29496b1b5`), `absenceWrite` 1,337 (`e65b66f06`), `plainOption` 1,035 (`4c8a7684e`), `portable` 970 (`94e2a29a8`), `readFormsJoin` 376 (`4ddb1ec3f`), `absent` 101 (``); grown `writeHolds` +3,308 (`c35090273`, `148caff12`, `e65b66f06`), `writeHoldsOf` +1,223 (`1fa6827b3`, `c35090273`, `148caff12`), `pathSchema` +653 (`1fa6827b3`, `4ddb1ec3f`); measured 64,572 (63,386 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,332 rendered) in place of `Schema.is` (see `./path`); measured 65,118 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes schemaSame +6188, checkSame +3507.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 78_397.
  './migration': 107_850,
  // 28,039 bytes measured on 2026-11-29.
  // 30,641 on 2026-12-02: W12 items 25/27/28/29/32/35 (`Opt`, `For`, `Rec`, dual `Arr`, #724) and #729/#730.
  // 37,707 on 2026-12-03: W12 item 33c (replaced hand JSON Schema writer with Effect 4 `Schema.toJsonSchemaDocument` and `FieldSpec.examples`).
  // 39,178 on 2026-12-06, plus 3%: expr core soundness fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
  // 42,195 on 2026-12-12, plus 1%: a rule read through a node the parser projects is unread (`parsedReads`, #758).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 42,800, plus 1%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); measured 44,186 (43,158 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `platform` 2,055 (``), `plainOption` 1,031 (`4c8a7684e`), `portable` 1,019 (`94e2a29a8`), `readFormsJoin` 376 (`4ddb1ec3f`); grown `pathSchema` +250 (`1fa6827b3`, `4ddb1ec3f`); measured 44,468 (44,163 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-22: a suspended Schema is read as the Schema it holds: `absenceShape`'s one walk to a Schema's members and the checks around them, a suspended list or set read as one (`pathSchema`), and the rules under a suspend (`exprRules`); measured 44,962 (44,612 before), nothing spare.
  // 45,492 on 2026-12-22, the size measured: a read of a path that holds a set gives its members in the order equality has (`nodeOrder`).
  // 46,054 on 2026-12-23, the size measured: a node is made only by its constructor, which asks what each part is and copies it (`nodeParts`).
  // 562 (1.2%) over the last ceiling, 1,354 (3.0%) over f0ab3a706's.
  // 46,059 on 2026-12-23, the size measured: the annotation key of a rule is defined in `pathSchemaLists` and not in `exprRules` (#947). Both are on the page, and its modules and their size together are what they were.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes platform +1881, nodeParts +1642.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 47_453.
  './inspect': 69_118,
  // 48,302 bytes measured on 2026-11-29; 50,379 on 2026-11-30 after f206648a1 (the Schema interface in its fingerprint).
  // 51,924 on 2026-12-01 after the W4 A3 commit ("bundles"), with C3's operation hash: the codec's label check (K27).
  // 53,632 on 2026-12-02: W12 items 25/27/28/29/32/35 (`Opt`, `For`, `Rec`, dual `Arr`, #724) and #729/#730.
  // 52,094 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // 54,612 on 2026-12-05, plus 2%: every reader that runs an opaque term hands it its evaluate,
  // and a machine's dispatch and a function's checked run are reader functions (W12 item 41 b).
  // 55,947 on 2026-12-05, plus 1%: as `./machine`, the footprint walk (W12 item 2).
  // 56,615 on 2026-12-06: residualize/judge reader-review soundness fixes (`ops/kind`, `ops/partial`,
  // `ops/partialRows`, `ops/residualize`, `ops/judge`, `interpreterBackend` `rewritePolicy`).
  // 60,222 on 2026-12-07, plus 3%: unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`), `ops/factQuery` (`50f1ded1a`), and expr3 fixes (`a72d5d4d5`, `35c0d0e61`).
  // 62,102 on 2026-12-12: the judge reads a partly known keyed list, the refusal of one in evaluation (W12 item 42 (e)).
  // 62,719 on 2026-12-12, plus 3%: the step's whole check of the state it leaves (the stage and its refusal).
  // 2026-12-14: least failing place (#769) and correlated related folds (`d18708f4d`); measured 65,466, plus 2%.
  // 2026-12-15: `ops/partial` class/Map/Redacted wholeness (`wholeCheckForms`) and `Can` soundness fixes; measured 66,823, plus 3%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 70,548 (68,275 at ee2e1b334), plus 0.5%.
  // 2026-12-20, row 290 (#880): `Interpreter.load`'s step checks by the lowered runtime's checks (`loadedChecking`, as the `load` use); measured 77,343 in a tree holding other sessions' uncommitted work, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes loadedStages +5247, schemaInterface +2885.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 90_704.
  './interpreter': 120_323,
  // 17,119 bytes measured on 2026-12-05: the keyed list's tree and index (W12 item 42), with Effect's
  // `HashMap`, and the pin it reads off a fold (`keyedPin`, with `ops/kind`).
  // Effect 4.2: 15,138.
  // 15,753 on 2026-12-13, plus 1%: row 231, every node frozen when made, and the tables made vouched for.
  // 16,572 on 2026-12-13, plus 1%: row 232, the keyed tree's nodes and the index's walk of a
  // write's moved keys (`keyedTree`, `keyedIndex`).
  // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 17,903, plus 1%.
  // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`); measured 18,256, plus 1%.
  // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 18,682, plus 1%.
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 19,406, plus 1%.
  // 2026-12-15: `platform.ts` captured built-ins for `loweredBase.ts`; measured 19,677, plus 3%.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 24_052.
  './keyed': 24_679,
  // 35,680 on 2026-12-07, plus 3% (W12 item 24): kept collections and incremental folds (persistent
  // 32-way order-statistic B-tree, HAMT, RowDelta laws, operators, kept folds, resumability).
  // 37,053 on 2026-12-11, plus 2%: the Shape fact (compile-passes item C, `c69a79d35`), composite join keys and `Kept.distinct` (`101e824f6`), the fold record on each fold (`9a8839fae`).
  // 37,987 on 2026-12-13, plus 1%: row 231, the keyed table freezes each node it makes.
  // 38,782 on 2026-12-13, plus 1%: row 232, as `./keyed`.
  // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 39,260 at most, plus 1%.
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 40,619, plus 1%.
  // 2026-12-14: correlated body reads (`d18708f4d`); measured 41,081, plus 2%.
  // 2026-12-14: `the` and `countDistinct` (W12 item 62 parts f & g); measured 42,049, plus 2%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 43,856, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 47,231 (43,900 at ee2e1b334), plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes literalValue +2036, optionReads +1957.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 83_223.
  // 2026-12-27, row 307. Shared row copying and admission of page tables. Measured without margin.
  // 2026-12-28, row 307. Equality snapshots, measured without margin (+216 bytes).
  // Row 307. Shared admission snapshots, measured without margin.
  './kept': 105_589,
  // 35,508 on 2026-12-07, plus 3% (W12 item 3): change plans, with the footprint walk, the
  // linear forms and the rules they decide by; no SQL, solver or checker.
  // 41,362 on 2026-12-07, plus 3% (W12 item 21): `Change.plans`, the rules over keyed rows,
  // parts and shifts, and `Change.shift`'s evaluator; a page importing only `follow` keeps none of them.
  // 42,685 on 2026-12-11, plus 2%: the Shape fact (compile-passes item C, `c69a79d35`), composite join keys and `Kept.distinct` (`101e824f6`), the fold record on each fold (`9a8839fae`).
  // 2026-12-14: correlated body reads (`d18708f4d`); measured 43,825, plus 2%.
  // 2026-12-14: W12 item 57 (`Dynamic.Region`/`Order`, `footprintApart`, `FactSource.withSlice`, `Plan.KeepWhile<A>`, `Change.next` own-property verification, row 258); measured 57,817, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 60,646, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 63,150 (60,672 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 2f339851c, by rendered bytes of a page of the source: new `plainOption` 1,004 (`4c8a7684e`), `portable` 992 (`94e2a29a8`), `readFormsJoin` 349 (`4ddb1ec3f`); grown `pathSchema` +1,580 (`1fa6827b3`, `4ddb1ec3f`), `absenceShape` +298 (`1fa6827b3`, `c35090273`, `e65b66f06`), `ops/laws` +284 (`a910cfd62`), `keyedRegion` +269 (`4ddb1ec3f`), `ops/eval` +215 (`cacf26f49`), `changeRows` +125 (`4ddb1ec3f`); shrunk `loweredOption` -951, `nodeOps` -741, `nodeText` -508 (moved into the two leaves); measured 63,506 in CI at `27af8e771`, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes literalValue +2170, nodeWalks +2129.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 77_138.
  // Row 307. Measured with the shared logical walk for opaque results.
  './change': 113_652,
  // 32,040 bytes measured on 2026-12-05, plus 3%: a key's admission, equality and order (`ops/traits`)
  // and its codec over Effect's `toCodecJson` and `toCodecStringTree` (W12 item 55).
  // 34,651 on 2026-12-06: W12 item 56 `Key.by` and its structured pin, term, observe and
  // replay helpers (`keyedTerms`), carried on the declaration so scalar-only pages import none of it.
  // 39,749 on 2026-12-07, plus 3%: expr3 HoldPlan and `nodeText` Option ordering (`a72d5d4d5`, `76a8ee9bb`).
  // 2026-12-14, row 244: the platform builds its lists by the captured `Array.prototype.toSpliced` (`listOf`, `splicedOf`), which made the lowered insert gate pass again; measured 41,028 (CI 41,006 before), plus 1%.
  // 2026-12-14, row 246, row 245's frame removed; a structured key's functions in `keyRow` and a throw during a check refused stay; measured 41,462, plus 1%.
  // 2026-12-19: `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); measured 42,249 (41,918 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `pathSchema` 1,851 (``), `absenceWrite` 1,333 (`e65b66f06`), `plainOption` 1,031 (`4c8a7684e`), `portable` 1,019 (`94e2a29a8`), `readFormsJoin` 376 (`4ddb1ec3f`), `absent` 101 (``); grown `writeHolds` +3,185 (`c35090273`, `148caff12`, `e65b66f06`), `writeHoldsOf` +1,213 (`1fa6827b3`, `c35090273`, `148caff12`), `nodeText` +921 (`4c8a7684e`, `5dce65c11`, `f5e92edb7`), `absenceShape` +319 (`1fa6827b3`, `c35090273`, `e65b66f06`); measured 43,890 (42,215 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,318 rendered) in place of `Schema.is` (see `./path`); measured 44,444 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes literalValue +2160, loweredTable +2112.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 51_045.
  './key': 63_152,
  // 30,773 bytes measured on 2026-12-05, plus 3%: an address over the key's codec (W12 item 55).
  // 2026-12-19: no growth since ee2e1b334, which already measured above this ceiling; measured 31,771 (31,771 at ee2e1b334), plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes platform +866, absence +21.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 32_542.
  './address': 32_611,
  // 33,711 bytes measured on 2026-11-29.
  // 32,739 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // Effect 4.2: 31,192.
  // 34,082 on 2026-12-05, plus 2%: the footprint and its readers (`footprint`, `keyedPin`,
  // `ops/kind`, the declared key of `ops/arrKeyed`), which `analyze` reads (W12 item 2).
  // 34,981 on 2026-12-06: residualize/judge reader-review soundness fixes in `ops/kind` (`holdsNoNulText`, `admitted`, `holdsValue`).
  // 35,715 on 2026-12-06, plus 3%: `20a4cce95` (footprint reads/whole-row reads) and expr core fixes (`7fea1e6fd`..`45cc248f1`).
  // 40,109 on 2026-12-07, plus 3%: footprint4 (`258ccbb3a`, `3c71b3033`) and expr3 (`3e6ebbf07`, `76a8ee9bb`).
  // 41,642 on 2026-12-11, plus 2%: the Shape fact (compile-passes item C, `c69a79d35`), composite join keys and `Kept.distinct` (`101e824f6`), the fold record on each fold (`9a8839fae`).
  // 2026-12-14: correlated body reads (`d18708f4d`); measured 42,890, plus 2%.
  // 2026-12-14: W12 item 57 (`Dynamic.Region`/`Order`, `keyedRegion`, `footprintWrites`/`footprintApart`, `FactSource.withSlice`, row 258); measured 52,245, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 55,097, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 57,052 (55,199 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `plainOption` 1,031 (`4c8a7684e`), `portable` 1,019 (`94e2a29a8`), `readFormsJoin` 376 (`4ddb1ec3f`); grown `pathSchema` +1,581 (`1fa6827b3`, `4ddb1ec3f`), `absenceShape` +321 (`1fa6827b3`, `c35090273`, `e65b66f06`), `ops/laws` +283 (`a910cfd62`), `keyedRegion` +268 (`4ddb1ec3f`); measured 57,426 (57,071 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes literalValue +2164, optionReads +2120.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 70_512.
  // 2026-12-28, row 307. Equality snapshots, measured without margin (+56 bytes).
  // Row 307. Measured with the shared logical walk for opaque results.
  './graph': 99_480,
  // 3,365 bytes measured on 2026-11-29. Effect 4.2: 3,226.
  './graph/match': 3_164,
  // 32,048 bytes measured on 2026-11-29.
  // 30,974 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // Effect 4.2: 29,594.
  // 30,511 on 2026-12-06: residualize/judge reader-review soundness fixes (`ops/kind`, `ops/partial`, `ops/residualize`).
  // 30,851 on 2026-12-06, plus 3%: expr core soundness fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
  // 34,245 on 2026-12-07, plus 3%: fact-backed specialization (`50f1ded1a`) and expr3 kernel fixes (`a72d5d4d5`, `76a8ee9bb`).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 35,600, plus 1%.
  // 2026-12-14: correlated body reads (`d18708f4d`); measured 36,040, plus 2%.
  // 2026-12-15: `ops/partial` class/Map/Redacted wholeness (`wholeCheckForms`); measured 37,708, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 38,987, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 40,352 (39,020 at ee2e1b334), plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes literalValue +2168, optionReads +2120.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 47_234.
  // 2026-12-28, row 307. Equality snapshots, measured without margin (+196 bytes).
  // Row 307. Measured with the shared logical walk for opaque results.
  './graph/prune': 57_079,
  // 42,482 bytes measured on 2026-11-30 (was 42,020: 294a21ac0 and 326d2bcbc, the month operations' refusal test it lowers through).
  // 44,194 later that day: the SQL fixes of #709 it lowers through, and the partial reads of
  // 2b4ba4332 and b5a6bff76 (a list or related rows known in part stays open).
  // 44,708 on 2026-12-01: 7a0351818's total claim in the SQL lowering it reads (#717).
  // 44,986 by CI at f7e7c61eb: 9808972e8 and 1078757d2, arr.at and arr.with (#727, #728).
  // 45,801 on 2026-12-02: W12 items 25/27/28/29/32/35 (`Opt`, `For`, `Rec`, dual `Arr`, #724) and #729/#730.
  // 44,571 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // Effect 4.2: 43,048.
  // 44,453 on 2026-12-06, plus 3%: expr core soundness fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
  // 49,458 on 2026-12-07, plus 3%: SQL2/SQL3 lowering fixes (`44feee797`, `9ee1be5aa`) and expr3 kernel fixes.
  // 51,054 on 2026-12-07, plus 3%: fifth SQL soundness pass (the emitters check their operands, screen foreign results; this commit).
  // 54,001 on 2026-12-11, plus 2%: the Shape fact (compile-passes item C, `c69a79d35`), composite join keys and `Kept.distinct` (`101e824f6`), the fold record on each fold (`9a8839fae`).
  // 55,193 on 2026-12-12, plus 2%: each SQL refusal carries the term it refused (`sqlSource`, row 222).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 56,688, plus 1%.
  // 2026-12-14: `queryReadiness` soundness fixes (H1-H4, `f51674fcd`) and correlated body reads (`d18708f4d`); measured 58,134, plus 2%.
  // 2026-12-15: `ops/partial` class/Map/Redacted wholeness (`wholeCheckForms`); measured 60,089, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 62,860, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); lowered SQL is a rope (`32050f20d`) and the SQL doors take every build (`03c011a9a`, `6ce72cb85`); measured 65,107 (62,952 at ee2e1b334), plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes checkSame +4317, literalValue +2166.
  // 2026-12-25: each column a statement names is checked against the Schema of its rows (`columnOfRows`), row 307.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 89_430.
  // 2026-12-29, row 307. Graph refusals carry sqlPieces lowering version 28.
  './graph/readiness': 109_423,
  // 49,678 bytes measured on 2026-11-30 (was 48,001: e31b2d7f0 and 12615abe2, the checker's soundness fixes, #692).
  // 50,202 later that day: the checker's fixes 44e1b98b0, f4a65ea68 and 1072b688c (an overflowing
  // product, a null onto an optional key, a struct copied whole).
  // 51,103 on 2026-12-01: 697c7dff3, the checker's and the solver's tagged unions (#712).
  // 53,623 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `unionDiscriminant`, #724) and #729/#730.
  // 53,250 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // Effect 4.2: 52,044.
  // 56,798 on 2026-12-07, plus 3%: prover soundness (`89f3862d7`..`c7adb5e3d`), expr3 H7/H8 (`54efa718f`), and `Abstract.facts` (`50f1ded1a`).
  // 59,574 on 2026-12-12, plus 1%: a rule read through a node the parser projects is unread (`parsedReads`, #758).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 60,552, plus 1%.
  // 2026-12-14: `Policy` soundness fix (1H, `4aa81efdb`); measured 61,229, plus 2%.
  // 2026-12-14: W12 item 22 guard-on-policy extensions (`ec65bf042`, row 255: `onNext`, `substituteNext`, `compose`, `restrict`, `decide`, `readable`/`allRows`); measured 67,224, plus 3%.
  // 2026-12-15: Policy 4H/1M soundness fixes (`policyChecks`, `policyCompose`, `policyMake`, `policyScope`); measured 73,222, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 76,245, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 79,003 (76,311 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `absenceWrite` 1,339 (`e65b66f06`), `plainOption` 1,031 (`4c8a7684e`), `portable` 1,019 (`94e2a29a8`), `readFormsJoin` 376 (`4ddb1ec3f`), `loweredTable` 374 (``), `absent` 101 (``); grown `writeHolds` +3,318 (`c35090273`, `148caff12`, `e65b66f06`), `writeHoldsOf` +1,225 (`1fa6827b3`, `c35090273`, `148caff12`), `ops/laws` +283 (`a910cfd62`); measured 79,741 (79,056 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,336 rendered) in place of `Schema.is` (see `./path`); measured 80,497 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes schemaSame +6146, checkSame +3519.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 99_781.
  './policy': 138_457,
  // 30,347 bytes measured on 2026-11-29.
  // 34,204 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `Opt`, `For`, `Rec`, dual `Arr`, #724) and #729/#730.
  // 35,739 on 2026-12-05, plus 2%: a derived operation's implementation calls `Fn.runChecked`,
  // which caches the checked runner by function (W12 item 41 b).
  // Effect 4.2: 34,193.
  // 36,015 on 2026-12-07, plus 3%: expr3 kernel fixes (`a72d5d4d5`, `35c0d0e61`, `76a8ee9bb`).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 37,420, plus 1%.
  // 2026-12-14: correlated body reads (`d18708f4d`); measured 38,271, plus 2%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 40,734, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); variance records (`6de3abab6`); measured 41,140 (40,759 at ee2e1b334), plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes schemaFreeze +3420, literalValue +2232.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 63_011.
  './operation': 86_267,
  // 17,703 bytes measured on 2026-11-29 (was 17,126: +3.4% from the in-flight rows 55/56 table and arm changes in the SQL lowering).
  // Effect 4.2: 6,274 (the ceiling had not followed the entry's earlier drop).
  // 6,641 on 2026-12-12, plus 2%: a missing lowering is the one LowerUnsupportedError, its parts and message (compile-passes item F).
  // 2026-12-14: `targetTable` combinator (`a476193cd`) and `RowsSql.toSql` soundness fixes (`f51674fcd`); measured 7,280, plus 2%.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 7_394.
  // 2027-01-02, row 307. SQL pass 30 changes compression at the same
  // rendered length (+25 Brotli). No membership code is added to this page.
  './operation/sql': 7_442,
  // 27,804 bytes measured on 2026-11-29.
  // 32,203 on 2026-12-02: W12 items 25/27/28/29/32/35 (`Opt`, `For`, `Rec`, dual `Arr`, #724) and #729/#730.
  // Effect 4.2: 31,348.
  // 32,716 on 2026-12-12, plus 2%: readiness runs a language's front before it lists operations (`d6aea92ee`, row 223).
  // 2026-12-14: correlated body reads (`d18708f4d`); measured 33,936, plus 2%.
  // 34,798 on 2026-12-23, the size measured: the options are read once, by name (`optionReads`), one `mapNodes` (`nodeWalks`) replaces the walks of `nodeTree` and `bottomUp`, and a node is made only by its constructor (`nodeParts`).
  // 98 (0.3%) over the last ceiling, 98 (0.3%) over f0ab3a706's.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 50_538.
  './language': 67_020,
  // 5,940 bytes measured on 2026-11-30 (17,104 on 2026-11-29; lowered to keep the drop).
  // 6,473 on 2026-12-12, plus 2%: as `./operation/sql`, the one LowerUnsupportedError (compile-passes item F).
  // 2026-12-14: `targetTable` combinator (`a476193cd`) and `RowsSql.toSql` soundness fixes (`f51674fcd`); measured 7,177, plus 2%.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 7_040.
  './language/sql': 7_041,
  // 5,804 bytes measured on 2026-11-29.
  './store': 5_823,
  // 17,959 bytes measured on 2026-11-29. Effect 4.2: 18,771.
  './store/check': 19_173,
  // 42,707 bytes measured on 2026-11-29; 47,441 on 2026-11-30 after f206648a1 (the Schema interface in its fingerprint).
  // 49,173 on 2026-12-01 after the W4 A3 commit ("bundles"), with C3's operation hash: the codec's label check (K27).
  // 52,929 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `Opt`, `For`, `Rec`, dual `Arr`, #724) and #729/#730.
  // 56,144 on 2026-12-05, plus 3%: W12 item 38 (a hash per node): `artifactTable` (7,378 minified bytes), `artifactEntry` (5,548),
  // `artifactCalls` (3,053) and `hashSha256` (2,560) join what `artifactDecode` (10,013) already kept; `Expr.fingerprint` hashes each node.
  // Effect 4.2: 57,987.
  // 64,852 on 2026-12-07, plus 3%: expr3 HoldPlan artifact codec (`76a8ee9bb`) and kernel fixes (`a72d5d4d5`, `35c0d0e61`).
  // 68,647 on 2026-12-11, plus 2%: `decodeExpr` proves a decoded term's values fit the result Schema (`artifactResult`,
  // `passes/shapeKind`; `1edb7c8e0`).
  // 70,221 on 2026-12-13, plus 2%: the registry keeps each instantiation of a generic operation by its signature (row 237).
  // 2026-12-14: memoized DAG decode and resource bounds (`c2c7d1f44`); measured 72,565, plus 2%.
  // 2026-12-18: as `./artifact` (`loweredOption.heldBy`, `6542a0bc9`); 74,129 in CI, plus 0.5%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 77,170, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 79,871 (77,301 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `keyedIndex` 8,254 (``), `keyedTable` 7,952 (``), `keyedTree` 7,159 (``), `keyedList` 5,723 (``), `keyedCopy` 2,992 (``), `keyedPin` 2,343 (``), `absenceWrite` 1,553 (`e65b66f06`), `nodeReads` 1,396 (``); grown `writeHolds` +3,308 (`c35090273`, `148caff12`, `e65b66f06`), `platform` +2,234 (), `writeHoldsOf` +1,223 (`1fa6827b3`, `c35090273`, `148caff12`); measured 86,392 (79,899 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,318 rendered) in place of `Schema.is` (see `./path`); measured 87,056 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes schemaSame +5713, checkSame +4331.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 107_783.
  // 2026-12-28, row 307. Equality snapshots, measured without margin (+110 bytes).
  './syntax': 141_261,
  // 5,300 bytes measured on 2026-12-07, plus 3% (W12 item 59): browser-safe DSL kit (refs, carriers, staged builders, dual).
  // 10,277 on 2026-12-12, plus 3% (compile-passes item G): `Pass`, `Pipeline`, `Front` and `Normalize`, whose
  // fronts read terms through `node` and `path`; a page building terms already holds those from the root entry.
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 10,601, plus 1%.
  // 11,078 on 2026-12-23, the size measured: the bottom-up pass uses the one `mapNodes` (`nodeWalks`), and a node is made only by its constructor, which asks what each part is and copies it (`nodeParts`).
  // 328 (3.1%) over the last ceiling, 328 (3.1%) over f0ab3a706's.
  // 11,159 on 2026-12-23, the size measured: the record of what MetaKit made is a private field of the thing, which gives back the time 8db2a2cb8 cost.
  // 81 (0.7%) over the last ceiling, 409 (3.8%) over f0ab3a706's.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 11_624.
  './kit': 13_201,
  // 54,005 bytes measured on 2026-11-29.
  // 61,311 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `unionDiscriminant`, #724) and #729/#730.
  // 56,221 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // 58,707 on 2026-12-05, plus 2%: the walk dispatches through `Machine.dispatch`, and the
  // step is `stepWith` handed evaluation (W12 item 41 b).
  // Effect 4.2: 60,141.
  // 62,145 on 2026-12-05: the step holds a list written where a keyed list is declared (W12 item 44).
  // 63,700 on 2026-12-06, plus 3%: `604e5ceb4`/`0d7effc6e` (`dispatch` options with `supplied`), machine core fixes (`20a4cce95`..`cdd8bb7d1`), and expr core fixes (`7fea1e6fd`..`45cc248f1`).
  // 68,961 on 2026-12-07, plus 3%: unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`) and footprint4 (`3c71b3033`).
  // 71,128 on 2026-12-11, plus 2%: outcomes compared by value (`pairsOutcome`, `dc038e927`) and the step's stage order
  // (compile-passes item D). A pair's evidence key moved to `Artifact.pairKeys`: in `declare` and `settle` its
  // hashes (the Schema interface, the artifact table) and `EvidenceStore`'s layers made 85,301.
  // 72,816 on 2026-12-12, plus 3%: the step's whole check of the state it leaves.
  // 2026-12-14: actionable `Pairs.commutes` and idempotent walk reasons (#726, `990d30add`); measured 76,779, plus 2%.
  // 2026-12-14: W12 item 57 (`Dynamic.Region`/`Order` footprint walk, row 258); measured 79,719, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 82,909, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 84,104 (82,923 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `stateCopyForms` 10,160 (``), `wholeCheck` 8,293 (``), `stateCopyDecimal` 5,338 (``), `stateCopyBuiltins` 5,002 (``), `schemaRebuild` 4,709 (``), `wholeCheckPath` 3,434 (``), `domain/id` 1,684 (``), `absenceWrite` 1,393 (`e65b66f06`); grown `writeHolds` +3,185 (`c35090273`, `148caff12`, `e65b66f06`), `platform` +1,808 (), `writeHoldsOf` +1,229 (`1fa6827b3`, `c35090273`, `148caff12`), `pathSchema` +697 (`1fa6827b3`, `4ddb1ec3f`); measured 96,467 (83,947 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,344 rendered) in place of `Schema.is` (see `./path`); measured 97,068 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes schemaSame +5762, checkSame +3507.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 112_978.
  './pairs': 140_670,
  // 28,539 bytes measured on 2026-11-29.
  // 29,921 on 2026-12-02: W12 items 25/27/28/29/32/35 (`Opt`, `For`, `Rec`, dual `Arr`, #724) and #729/#730.
  // Effect 4.2: 30,939.
  // 33,848 on 2026-12-05, plus 2%: the obligations read each arm's footprint, as `./graph` (W12 item 2).
  // 35,064 on 2026-12-06, plus 3%: `20a4cce95` (`footprintWalk` reads/whole-row reads) and expr core fixes (`7fea1e6fd`..`45cc248f1`).
  // 37,027 on 2026-12-07, plus 3%: footprint4 (`258ccbb3a`, `3c71b3033`) and expr3 kernel fixes (`a72d5d4d5`, `76a8ee9bb`).
  // 39,503 on 2026-12-12, plus 1%: a rule read through a node the parser projects is unread (`parsedReads`, #758).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 40,129, plus 1%.
  // 2026-12-14: W12 item 16 (`Temporal.narrow`/`explore`/`reach`/`generate`/`shrink`/`diagnose` over `History`, row 256); measured 136,952, plus 3%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); measured 143,107 (140,863 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `historyPretty` 5,346 (`861be1901`), `temporalPretty` 3,364 (`861be1901`), `exprShow` 3,281 (``), `redactedFlow` 2,330 (``), `valueJson` 1,674 (`861be1901`), `absenceWrite` 1,397 (`e65b66f06`), `plainOption` 1,084 (`4c8a7684e`), `ops/sameAnswer` 1,062 (``); grown `writeHolds` +3,185 (`c35090273`, `148caff12`, `e65b66f06`), `writeHoldsOf` +1,201 (`1fa6827b3`, `c35090273`, `148caff12`), `pathSchema` +661 (`1fa6827b3`, `4ddb1ec3f`), `wholeCheck` +553 (`29496b1b5`); measured 146,286 (143,104 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes journalSame +8917, keyedList +6366.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 181_197.
  // Row 307. Shared admission snapshots, measured without margin.
  './temporal': 212_493,
  // 37,910 bytes measured on 2026-11-29; 42,015 on 2026-11-30 after f206648a1 (the Schema interface in its fingerprint).
  // 43,893 on 2026-12-01 after the W4 A3 commit ("bundles"), with C3's operation hash: the codec's label check (K27).
  // 46,745 on 2026-12-01 after 1405e6853 and 231b9eedf (W4 C4, C5): the contract hashes, the manifest and its diff.
  // 51,042 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `unionDiscriminant`, #724) and #729/#730.
  // Effect 4.2: 52,933.
  // 57,876 on 2026-12-07, plus 3%: expr3 HoldPlan artifact codec (`76a8ee9bb`) and kernel fixes (`a72d5d4d5`, `35c0d0e61`).
  // 60,744 on 2026-12-13, plus 1%: a tuple's position is its path, read by SQL and the printer (W12 item 35, row 228).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 61,510, plus 1%.
  // 2026-12-14: memoized DAG decode / resource bounds (`c2c7d1f44`); measured 62,615, plus 2%.
  // 2026-12-15: W9 steps 1-2 (`toolingRelations`, `toolingContext`, `toolingObligations`, `toolingFormat`, `toolingDiff`, row 263); measured 84,264, plus 3%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); measured 87,286 (86,431 at ee2e1b334), plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,318 rendered) in place of `Schema.is` (see `./path`); measured 88,120 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes schemaInterface +2891, loweredTable +2237.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 115_116.
  './tooling': 148_941,
  // 2026-12-15: initial ceiling for `@doeixd/metakit/tooling/verify` (W9 step 2, row 263).
  // 220,543 on 2026-12-23, the size measured: a path keeps the Schema it starts in (`startOf`) and joins what variants declare (`oneOfAsts`), so the decoder reads back a term built from it, and `Machine.records` asks the decoder's own functions.
  // 221,036 on 2026-12-23, the size measured, 493 over the last ceiling: a set and a map are recorded in one order (`historyOrder`) and two recorded states are compared as sets and maps (`journalSame`), one rule compares two hashes (`hashAnswer`), and one answer says whether two Schemas admit the same values (`schemaSame`, `checkSame`).
  // 221,211 on 2026-12-23, the size measured, 175 over the last ceiling: `For` asks whether a place above its tuple may be missing (`mayReadNone`), and `Machine.records` reads a lifted step by the Schemas it carries.
  // 223,563 on 2026-12-23, the size measured: a transition is recorded as it is built and a loaded one keeps what it owes beyond the Schemas beside it (`sameDuties`, `readBy`, `transitionReassemble`), and a Schema is frozen whole where one is taken (`schemaFreeze`).
  // 2,352 (1.1%) over the last ceiling, 3,563 (1.6%) over f0ab3a706's.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes journalSame +8923, schemaSame +5877.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 244_919.
  // 2026-12-28, row 307. The field-specific patch refusal and revised JS pass keys cost 75 bytes here.
  // Row 307. Measured with the shared logical walk for opaque results.
  // Row 307. Shared admission snapshots, measured without margin.
  // 2026-12-29, row 307. Verification uses the same emit field check as the contract.
  './tooling/verify': 277_280,
  // 46,828 bytes measured on 2026-11-30 (was 46,337: 46,798 already at 50cf46862, the custom
  // call's typed literal; 30 more from e8fc20b65, Path.format escaping a dot inside a segment).
  // 47,263 on 2026-11-30: f0d834dcd, 432bfb2cd, 326d2bcbc and 0d52b6e09, the SQL fixes from the
  // outside review (json_each's columns, lists of lists, the calendar's range).
  // 48,511 later that day: #709's SQL fixes, 85ef4ec64 (list membership, text equality) and
  // 3165218cb, 3ce95251e (typed literals, nullable keys and parents, conditionals, float products).
  // 49,625 on 2026-12-01: 697c7dff3's test of a row's variant and a path's shared union fields (#712).
  // 49,758 later that day: the #715 fix's test of a row's tag against a tag written alone.
  // 50,091 on 2026-12-01: 7a0351818, a custom operation's result written under its total claim (#717).
  // 50,331 later that day: #719's SqlParam check and whereId literal, and Sql.target, the
  // #718 follow-up that moves the UPDATE question out of ./tooling.
  // 51,057 later that day: dbc87e139 (W5 step 5.3) adds rec.make, Transition.replace and its readers (SQL writes a record by its columns).
  // 55,651 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `unionDiscriminant`, #724) and #729/#730.
  // 53,554 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // Effect 4.2: 52,304.
  // 55,066 on 2026-12-06: W12 item 56 `Sql.toKeyedTable`, `toKeyWhere` and `toKeyedUpdate`
  // (`sqlKeyed`) for structured keyed lists.
  // 62,234 on 2026-12-07, plus 3%: SQL2/SQL3 soundness passes (`44feee797`, `9ee1be5aa`: `sqlCheckExact`, unified collation/widening/array/NULL typing, operand-kind checks).
  // 64,605 on 2026-12-07, plus 3%: fifth SQL soundness pass (the emitters check their operands, screen foreign results; this commit).
  // 67,334 on 2026-12-11, plus 2%: the Shape fact (compile-passes item C, `c69a79d35`), composite join keys and `Kept.distinct` (`101e824f6`), the fold record on each fold (`9a8839fae`).
  // 69,385 on 2026-12-11, plus 2%: the shared front (compile-passes item E: Normalize and Specialize, which SQL's lowering runs).
  // 70,920 on 2026-12-12, plus 2%: fronts on the keyed and aggregate doors (`d6aea92ee`) and each refusal's term (`sqlSource`, row 222).
  // 72,474 on 2026-12-12, plus 1%: a rule read through a node the parser projects is unread (`parsedReads`, #758).
  // 76,180 on 2026-12-12, plus 3%: the step's whole check of the state it leaves, and the SQL screen.
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 78,795, plus 1%.
  // 2026-12-14: `Sql.toCheck` exactness (`ff83ee078`), `RowsSql.toSql` soundness (`f51674fcd`), `schemaRebuild` (#770), and correlated body reads / nested related folds (`d18708f4d`); measured 91,769, plus 2%.
  // 2026-12-14: W12 item 54 Phase 5 `sqlTarget.lowerStepTemplate` + `SqlTemplate` (`6d89800a5`, row 257); measured 95,024, plus 3%.
  // 2026-12-15: W12 item 11 Phase 5 `Sql.migration*` (`68a3eeaf5`, row 260) + SQL H1–H4 soundness fixes (`8386f2fdb`); measured 98,724, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 101,793, plus 0.5%.
  // 2026-12-18: a term deeper than 400, or a statement nested deeper than the dialect parses, is refused by name (`sqlDepth`, `14b181158`); measured 102,350, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); lowered SQL is a rope (`32050f20d`) and the SQL doors take every build (`03c011a9a`, `6ce72cb85`); measured 105,206 (102,370 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `writeHolds` 17,381 (``), `writeHoldsOf` 10,928 (``), `absenceWrite` 1,343 (`e65b66f06`), `plainOption` 1,031 (`4c8a7684e`), `portable` 1,021 (`94e2a29a8`), `readFormsJoin` 376 (`4ddb1ec3f`), `loweredTable` 374 (``), `absent` 101 (``); grown `sqlStatements` +643 (`4ddb1ec3f`, `7d00b5d8f`), `pathSchema` +643 (`1fa6827b3`, `4ddb1ec3f`), `ops/laws` +281 (`a910cfd62`); measured 109,038 (105,105 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,340 rendered) in place of `Schema.is` (see `./path`); measured 109,749 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes sqlRenderer +7869, checkSame +4329.
  // 2026-12-25: each column a statement names is checked against the Schema of its rows (`columnOfRows`), row 307.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 136_752.
  // 2026-12-29, row 307. SQL 28 leaves null admission to the column instead of repeating it for a union.
  // 2027-01-02, row 307. Sharing SQLite text conversion removes 338 rendered
  // bytes from sqlHas and adds 78 to sqlElementAt. Measured +49 Brotli.
  './sql': 163_060,
  // 68,286 bytes measured on 2026-12-01 at the W4 C6 commit ("proofs and SQL kept in an
  // EvidenceStore"): `./sql` with the definition hashes that key a statement, and Effect's
  // KeyValueStore the store is.
  // 73,976 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `unionDiscriminant`, #724) and #729/#730.
  // 72,428 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // Effect 4.2: 75,373.
  // 85,588 on 2026-12-07, plus 3%: SQL2/SQL3 (`44feee797`, `9ee1be5aa`), expr3 HoldPlan artifact codec (`76a8ee9bb`), and kernel fixes.
  // 88,209 on 2026-12-07, plus 3%: fifth SQL soundness pass and third design review H1/H4 (`56a988e92`).
  // 90,907 on 2026-12-11, plus 2%: the Shape fact (compile-passes item C, `c69a79d35`), composite join keys and `Kept.distinct` (`101e824f6`), the fold record on each fold (`9a8839fae`).
  // 92,934 on 2026-12-11, plus 2%: the shared front (compile-passes item E: Normalize and Specialize, which SQL's lowering runs).
  // 96,002 on 2026-12-12, plus 1%: a rule read through a node the parser projects is unread (`parsedReads`, #758).
  // 99,407 on 2026-12-12, plus 3%: the step's whole check of the state it leaves, and the SQL screen.
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 102,436, plus 1%.
  // 2026-12-14: as `./sql` plus EvidenceStore relation assumptions (`e1485e02a`); measured 110,009, plus 2%.
  // 2026-12-14: W12 item 54 (`KeptOutput`/`resolveKept`, `targetIdentity`, hardened `layerFileSystem`, row 257); measured 114,910, plus 3%.
  // 2026-12-14: W12 item 54 Phase 5 instance-free `SqlTemplate` + `SqlParamSlot` + `bindSlots` (`6d89800a5`, row 257); measured 118,528, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 123,512, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); lowered SQL is a rope (`32050f20d`) and the SQL doors take every build (`03c011a9a`, `6ce72cb85`); measured 126,508 (124,000 at ee2e1b334), plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,340 rendered) in place of `Schema.is` (see `./path`); measured 127,219 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes sqlRenderer +7883, checkSame +4331.
  // 2026-12-25: each column a statement names is checked against the Schema of its rows (`columnOfRows`), row 307.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 157_061.
  // 2026-12-29, row 307. Stored statements use SQL 28.
  './sql/stored': 186_542,
  // First published writer entry, measured with the adapter outside MetaKit.
  // 2026-12-25: each column a statement names is checked against the Schema of its rows (`columnOfRows`), row 307.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 129_516.
  // 2026-12-29, row 307. The writer uses SQL 28.
  './sql/writer': 156_202,
  // 66,169 bytes measured on 2026-11-30 (was 63,996: e31b2d7f0 and 12615abe2, the prover's soundness fixes, #692).
  // 67,004 later that day: 999c673ef asks for a counterexample whose goal is false, and 9ebfd9ab8
  // bounds a solve's wall-clock time, its wait for the gate included.
  // 67,841 later that day: 45e6084a9 checks a write into a union against its members.
  // 68,483 later still: f4a65ea68 fits a null written onto an optional key by whether it is held.
  // 68,975 later still: 1072b688c asks each field of a struct copied whole (`copyFits`).
  // 71,138 on 2026-12-01: 697c7dff3 reads a tagged union as its tag and fields (#712).
  // 86,641 on 2026-12-01 at the W4 C6 commit ("proofs and SQL kept in an EvidenceStore"):
  // `Prove.machine` and `Prove.fn` key a kept proof by the contract hash, so the entry carries
  // the definition hashes (the artifact encoder, the Schema interface) and the store.
  // 94,780 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `unionDiscriminant`, #724) and #729/#730 (Z3 bounded list folds).
  // 92,764 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // 95,819 on 2026-12-05, plus 2%: as `./pairs`, with `Fn.runChecked` for `Prove.fn`'s witness (W12 item 41 b).
  // 99,586 on 2026-12-05, plus 2%: the temporal obligations it reads carry the footprint walk (W12 item 2).
  // 101,621 on 2026-12-05 (CI, at 684b835f3), plus 2%: the prover decides a patch into a keyed
  // list, one row standing for every row (`prove/patchRows`, W12 item 30).
  // 103,600 on 2026-12-06, plus 3%: machine core fixes (`20a4cce95`..`cdd8bb7d1`) and expr core fixes (`7fea1e6fd`..`45cc248f1`).
  // 112,182 on 2026-12-07, plus 3%: prover soundness H1-H16 (`89f3862d7`..`c7adb5e3d`, `e59174043`), expr3 H7/H8 (`54efa718f`), and `Abstract.facts` (`50f1ded1a`).
  // 115,848 on 2026-12-12, plus 1%: the prover runs a goal through the front it is given (`passes/front`,
  // `passes/bottomUp`; compile-passes item G).
  // 118,042 on 2026-12-12, plus 1%: a rule read through a node the parser projects is unread (`parsedReads`, #758).
  // 120,462 on 2026-12-13, plus 1%: the solver reads a fixed-length list and a write into it by
  // its positions (`prove/lowerLists`, `prove/fits`; W12 item 35, row 228).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 122,935, plus 1%.
  // 2026-12-14: `Prove` Z3 lowering soundness fixes (10H, `4aa81efdb`) and `Prove.whole`/`Prove.assume` (W12 item 62 part i, `e1485e02a`); measured 126,052, plus 2%.
  // 2026-12-14: W12 item 54 (`prove/*` `facts`/`front` evidence keys, `targetIdentity`, `metakit/machine@4`, row 257); measured 132,557, plus 3%.
  // 2026-12-15: W12 item 11 (`Prove.checkMigration`, row 260) and `Abstract`/`Can` soundness fixes; measured 145,493, plus 3%.
  // 2026-12-15: W12 item 64 (`Prove.implements`, row 261); measured 151,470, plus 3%.
  // 2026-12-15, #786 and its review (`70f4a21da`, `332c9feec`): `Prove` reads `Abstract.checkInvariant`, which now replays through the step runner; measured 161,128, plus 1%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 163,538, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 164,898 (163,555 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `provePretty` 3,388 (`861be1901`), `valueScrub` 2,736 (`861be1901`), `valueJson` 1,676 (`861be1901`), `absenceWrite` 1,395 (`e65b66f06`), `pathRemove` 1,049 (`e65b66f06`), `plainOption` 1,035 (`4c8a7684e`), `portable` 1,021 (`94e2a29a8`), `storedPlace` 822 (``); grown `writeHolds` +3,185 (`c35090273`, `148caff12`, `e65b66f06`), `redactedFlow` +1,761 (`e65b66f06`), `writeHoldsOf` +1,235 (`1fa6827b3`, `c35090273`, `148caff12`), `abstract/replay` +871 (`29496b1b5`, `7109dde43`, `e65b66f06`); measured 166,166 (165,006 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes schemaSame +5857, checkSame +3509.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 197_207.
  // 2026-12-28, row 307. Equality snapshots, measured without margin (+44 bytes).
  // Row 307. Measured with the shared logical walk for opaque results.
  // Row 307. Shared admission snapshots, measured without margin.
  // 2026-12-29, row 307. Prover 36 checks patterned keys before lowering an emitted record.
  './prove': 228_335,
  // 111,048 bytes measured on 2026-11-30: 5b23c841f holds the SQL lowerings and
  // the solver to evaluation, so the entry carries both, and they grew with the
  // #692 and SQL review fixes. It is a test-time entry, never on a page.
  // 111,670 bytes on 2026-11-30: 42e3334e9 also gives the solver the claim evaluation keeps,
  // and a control-character and a 2^53 sample.
  // 112,729 later that day: it carries the SQL and solver fixes above.
  // 113,471 later still: row 78's shapes table, which the samples draw from, and the
  // solver's refusal of a num.mulScaled operand past the safe range.
  // 114,196 later still: 4fa770dec adds the shapes table's optionField, whose Option
  // Schemas the entry now carries, and 23258cf48 the solver's list-element goals.
  // 115,427 later still: #709's SQL fixes and shapes, 85ef4ec64 and c4b8c9df4, and
  // 3165218cb, 3ce95251e and f7cbaba45.
  // 116,169 later still: 1072b688c's struct-copy goals and 64d1e3a87's structCopy shape.
  // About 116,820 on 2026-12-01: "the safe-int-k3 corpus (W4 A4)" adds bundleVectors and
  // slotProblem, about 650 bytes measured against the entry without them.
  // 119,001 on 2026-12-01: 697c7dff3, the variant check in every reader and row 78's variantField (#712).
  // 119,387 on 2026-12-01: 7a0351818's total claim in the SQL lowering it checks through (#717).
  // 120,054 later that day: dbc87e139 (W5 step 5.3) adds rec.make, Transition.replace and its readers, read through the checker, the prover and SQL.
  // 128,736 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `valuesForSchema`, `unionDiscriminant`, #724) and #729/#730.
  // 128,638 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // Effect 4.2: 132,807.
  // 147,590 on 2026-12-07, plus 3%: test-time entry carrying prover (`c7adb5e3d`), SQL2/SQL3 (`44feee797`, `9ee1be5aa`), and expr3 (`76a8ee9bb`, `54efa718f`) soundness fixes.
  // 152,531 on 2026-12-11, plus 2%: the Shape fact (compile-passes item C, `c69a79d35`), composite join keys and `Kept.distinct` (`101e824f6`), the fold record on each fold (`9a8839fae`).
  // 158,074 on 2026-12-12, plus 2%: the one LowerUnsupportedError and the SQL target's pipelines, which the SQL it checks now runs (compile-passes item F).
  // 165,497 on 2026-12-12, plus 3%: the step's whole check of the state it leaves, lowered as well.
  // 178,971 on 2026-12-13, plus 2%: an instantiation's law obligations are named by its signature hash (row 237),
  // which brings `schemaInterface` and the node table it hashes through into the entry.
  // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 182,974, plus 1%.
  // 2026-12-14, row 246, row 245's frame removed; a structured key's functions in `keyRow` and a throw during a check refused stay; measured 184,924, plus 1%.
  // 2026-12-14: test-time entry carrying `schemaRebuild` (#770), `Sql.toCheck` (`ff83ee078`), `Prove`/`Abstract` soundness (`4aa81efdb`), and correlated folds (`d18708f4d`); measured 193,152, plus 2%.
  // 2026-12-15: test-time entry carrying W12 item 11 (`Migration`, `Prove.checkMigration`, `Sql.toMigrationPreflight`, row 260) and W12 item 65 / `Abstract`/`Can` soundness fixes; measured 248,750, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 256,772, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); lowered SQL is a rope (`32050f20d`) and the SQL doors take every build (`03c011a9a`, `6ce72cb85`); variance records (`6de3abab6`); measured 259,794 (257,279 at ee2e1b334), plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,352 rendered) in place of `Schema.is` (see `./path`); measured 261,357 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes journalSame +8959, sqlRenderer +7893.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 314_318.
  // Row 307. Measured with the shared logical walk for opaque results.
  // Row 307. The SQLite batch checks UTF-8 before counting comparisons.
  './conformance': 348_190,
  // 40,171 bytes measured on 2026-11-29.
  // 46,140 on 2026-12-02: W12 items 25/27/28/29/32/35 (`schemaChecks`, `absence`, `Opt`, `For`, `Rec`, dual `Arr`, `unionDiscriminant`, #724) and #729/#730.
  // 48,650 on 2026-12-03: W12 items 31/32 (`HeldForm`/`heldFormOf`/`readHeldValue` and `discriminantOf` exported on `/build`).
  // Effect 4.2: 48,516.
  // 50,521 on 2026-12-06, plus 3%: expr core soundness fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`: `heldForms`, `nodeText`, `path`).
  // 57,225 on 2026-12-07, plus 3%: unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`) and expr3 kernel fixes (`a72d5d4d5`, `35c0d0e61`).
  // 59,100 on 2026-12-11, plus 2%: base exports `valueOf`, `readHeld`, `isPlainObject`, `ARRAY_INDEX`, `pathReadOf`, `emitFieldsProblem`, `writeTargetsProblem` (`66ac8b48d`).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 60,558, plus 1%.
  // 2026-12-14: correlated body reads (`d18708f4d`); measured 61,468, plus 2%.
  // 2026-12-14: W12 item 57 (`Dynamic.Region`/`Order` and `keyedRegion`, row 258); measured 63,640, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 67,535, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 69,122 (67,456 at ee2e1b334), plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,334 rendered) in place of `Schema.is` (see `./path`); measured 69,990 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes checkSame +4329, loweredTable +2582.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 89_065.
  './build': 127_972,
  // 14,965 bytes measured on 2026-11-29.
  // 15,523 on 2026-12-01, after 697c7dff3 gives a path the Schema of a field every member of a union declares (#712).
  // 16,790 on 2026-12-02: W12 items 25/27/28/29/32/35 (`absence`, `unionDiscriminant`, #724) and #729/#730.
  // 17,303 on 2026-12-05 (CI, at 7a2ff4217), plus 3%: `absenceOf` reports a type's present
  // members (W12 item 27) and a path's keyed list carries its length checks (item 30).
  // 20,082 on 2026-12-07, plus 3%: expr3 `pathSchema` HoldPlan support (`76a8ee9bb`) and `nodeText` Option order (`a72d5d4d5`).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 21,332, plus 1%.
  // 2026-12-14: typed two-ended `Relation.define`, `inverse`, `Relation.over` and 256-bit `RelationId` (W12 item 62 phase 1, row 254, `9d1598830`); measured 36,867, plus 2%.
  // 2026-12-14: W12 item 22 `ScopedRelation` (`relationScope.ts`, `relationCheck.ts`, row 255, `ec65bf042`); measured 38,638, plus 3%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); measured 42,545 (39,408 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `platform` 2,039 (``), `plainOption` 1,031 (`4c8a7684e`), `portable` 1,019 (`94e2a29a8`), `readFormsJoin` 376 (`4ddb1ec3f`); grown `pathSchema` +687 (`1fa6827b3`, `4ddb1ec3f`); measured 42,963 (42,528 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 41_417.
  './relation': 65_964,
  // The namespaces of the root entry, each by itself, measured on 2026-12-04 at 13311ca00.
  // 8,522 on 2026-12-06, plus 3%: `7fea1e6fd`/`45cc248f1` (`nodeText` unified held-value boundary, `nodeOps`/`nodePaths`).
  // 9,280 on 2026-12-07, plus 3%: expr3 H1 (`a72d5d4d5`: `nodeText` Option canonical order & recursive equality) and `nodeKey` (`76a8ee9bb`).
  // 9,636 on 2026-12-11, plus 3%: `Node.key` and every reader refuse a fold the kernel did not build and name a fold of its own by identity (expression soundness round 4 H1, #756).
  // 2026-12-14: correlated body reads (`d18708f4d`); measured 10,027, plus 2%.
  // 2026-12-19: one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); measured 10,853 (10,130 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `platform` 2,013 (``), `plainOption` 1,021 (`4c8a7684e`), `portable` 1,019 (`94e2a29a8`), `readFormsJoin` 376 (`4ddb1ec3f`); grown none; measured 11,185 (10,841 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes logicalDomain +6485, callerView +3983.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 20_685.
  // 2026-12-27, row 307. Frozen descriptors and shared key reads in opaque guards. Measured without margin.
  // Row 307. Measured with the shared logical walk for opaque results.
  './node': 22_745,
  // 2026-12-20: the entry's first ceiling (`861be1901`: printers and Vitest matchers that print why a check failed, through one redaction funnel); the entry keeps the history, temporal and prove printers (`historyPretty` 8,040, `temporalPretty` 3,354, `provePretty` 3,309) and the one redaction funnel (`valueScrub` 2,730, `historyRedact` 8,669); measured 46,173 on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes writeHolds +13062, transitionObservePlan +10262.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 87_987.
  './vitest': 103_205,
  './verdict': 3_611,
  // 13,149 on 2026-12-05 (CI): the held-list protocol `Path.HeldList` and `readerAst`'s keyed
  // unwrap (W12 item 42).
  // Effect 4.2: 13,652.
  // 16,088 on 2026-12-07, plus 3%: expr3 `path`/`pathSchema` HoldPlan integration (`76a8ee9bb`) and `nodeText` (`a72d5d4d5`).
  // 16,621 on 2026-12-13, plus 0.5%: row 230, `KeyedTable.since`, the rows a table holds that an earlier did not.
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 17,628, plus 1%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 18,305, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); measured 18,697 (18,364 at ee2e1b334), plus 0.5%.
  // 2026-12-20, OPEN DEFECT, ceiling not raised: the entry measures 33,678 (18,688 at 6de3abab6) and keeps Effect's whole runtime `Schema` (rendered Effect 66,667 -> 238,608). `Path.set` runs the writer's plan (`1fa6827b3`: `writeHolds` 17,361 and `writeHoldsOf` 10,704 rendered, new here), which reaches `absenceWrite`'s `admitsOf`, and that builds `Schema.is(Schema.make(...))` (`c35090273`, #916): the one value use of `Schema` in a leaf the file's own comment says walks none. A page that reads paths without `Path.set` keeps none of it (the `path` use holds). The fix is a Schema-free test in `admitsOf`, not a higher ceiling.
  // 2026-12-20, the defect above fixed: the union's members are tried by their own tests (`typeAdmits` about 4,300 rendered, calling the built-ins `platform` captured at load (rows 243, 244), no `Schema`, no parser; held by "keeps neither Schema nor SchemaParser"). What stays is `Path.set` running the writer's plan (`1fa6827b3`: `writeHolds` 17,361, `writeHoldsOf` 10,698, `absenceShape` 4,515, `absenceWrite` 1,323); measured 22,986 (33,667 before) on a clean export, plus 0.5%.
  // 23,753 on 2026-12-22, the size measured: `Path.readAt` of a set gives its members in the order equality has, whatever their kind (`nodeOrder`).
  // 23,840 on 2026-12-23, the size measured: a path keeps the Schema it starts in (`startOf`) and joins what variants declare (`oneOfAsts`), so the decoder reads back a term built from it.
  // 23,996 on 2026-12-23, the size measured: a node is made only by its constructor, which asks what each part is and copies it (`nodeParts`); a path is one.
  // 156 (0.7%) over the last ceiling, 886 (3.8%) over f0ab3a706's.
  // 24,033 on 2026-12-23, the size measured: whether two members of a union hold a value alike is asked of their hold plans by the one `sameData`, where the text JSON gives was compared, and the keys a plan declares are a sealed list (`holdPlanParts`).
  // 37 (0.2%) over the last ceiling, 923 (4.0%) over f0ab3a706's.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 30_226.
  './path': 58_777,
  // 6,947 on 2026-12-11, plus 3%: the entry's first ceiling (compile-passes items A and B: `Pass.fact`, `annotate`, `Pipeline`).
  './pass': 7_045,
  // 6,168 on 2026-12-11, plus 3%: the entry's first ceiling (the pass laws, which answer counted `Result`s).
  // 2026-12-23, row 307, measured without margin. passes/laws checks claim coverage with comparedCases.
  './pass/laws': 6_941,
  // Effect 4.2: 39,798.
  // 41,347 on 2026-12-05, plus 2%: `Expr.explain`, the parts of a guard that decide its verdict
  // (`guardExplain`; W12 item 50 a). A page that steps keeps none of it.
  // 43,874 on 2026-12-06, plus 3%: `604e5ceb4` (`guardExplainRedact`/`guardExplainReadings` Schema-guided redaction;
  // pages that step or judge keep none of it) and expr core fixes (`7fea1e6fd`..`45cc248f1`).
  // 48,137 on 2026-12-07, plus 3%: `ops/factQuery` (`50f1ded1a`) and expr3 soundness fixes (`a72d5d4d5`, `35c0d0e61`, `76a8ee9bb`).
  // 2026-12-12: +327, `Expr.show` reads a term's note and names a nested fold's element (W12 item 35).
  // 50,967 on 2026-12-12, plus 1%: a rule read through a node the parser projects is unread (`parsedReads`, #758).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 52,109, plus 1%.
  // 2026-12-14: correlated body reads and nested related folds (`d18708f4d`); measured 52,899, plus 2%.
  // 2026-12-15: `ops/partial` class/Map/Redacted wholeness (`wholeCheckForms`); measured 54,607, plus 3%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 58,535 (56,227 at ee2e1b334), plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes checkSame +4317, literalValue +2232.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 83_616.
  // Row 307. Measured with the shared logical walk for opaque results.
  // Row 307. Shared admission snapshots, measured without margin.
  './expr': 108_647,
  // 44,025 on 2026-12-04, lowered to it plus 3%: a rewrite policy carries its claim readers (W12 item 41 c).
  // 45,585 later that day: a transition records what its step reads of the Schemas, so a page
  // given a built definition steps with no Schema (W12 item 41 i).
  // 47,920 on 2026-12-05, plus 2%: `Transition.footprint` classes its reads and names a keyed row
  // (`footprint`, `keyedPin`, `ops/kind`, the declared key of `ops/arrKeyed`; W12 item 2).
  // Plus 850 on 2026-12-05: `Transition.explain` adds 826 (52,328 against 51,502 on one tree;
  // W12 item 50 a). A page that steps keeps none of it.
  // 50,589 on 2026-12-06, plus 3%: `Transition.refusal` (wire-safe refusal) and `Transition.label`
  // (design review H3). A page that steps keeps none of it.
  // 53,756 on 2026-12-06, plus 3%: `604e5ceb4` (`guardExplainRedact`/`guardExplainReadings`), machine core fixes
  // (`20a4cce95` `footprintWalk`, `cdd8bb7d1` `variantWrite`), and expr core fixes (`7fea1e6fd`..`45cc248f1`).
  // 59,757 on 2026-12-07, plus 3%: unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`, minus `writeHoldsCodec`) and footprint4 (`258ccbb3a`, `3c71b3033`).
  // 62,046 on 2026-12-11, plus 2%: compile-passes item D: the step walks one kernel order of its stages (`writeStepOrder`, `writeStepChecks`).
  // 65,168 on 2026-12-12, plus 3%: the step's whole check of the state it leaves.
  // entry 67,495 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
  // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 69,042, plus 1%.
  // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`), a BigDecimal's prototype learned from its Schema; measured 69,849, plus 1%.
  // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 71,477, plus 1%.
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 72,763, plus 1%.
  // 2026-12-14: check identity rebuild (`schemaRebuild`, #770) and least failing place (#769); measured 83,224, plus 2%.
  // 2026-12-14: W12 item 57 (`Dynamic.Region`/`Order`, `keyedRegion`, `footprintWrites`/`footprintApart` in `Transition.footprint`, row 258); measured 86,680, plus 3%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 90,709, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 92,737 (90,661 at ee2e1b334), plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,344 rendered) in place of `Schema.is` (see `./path`); measured 93,516 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes sameDuties +3222, keyRow +2565.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 113_921.
  // 2026-12-29, row 307. Check each extra field against the declared index signatures.
  './transition': 142_443,
  // 6,654 on 2026-12-07, plus 3%: expr3 `nodeKey` (`76a8ee9bb`).
  // 7,181 on 2026-12-07, plus 3%: #746 (`545082423`: `unknownFold` in `Node.Rows`, `nodeKey` and the readers)
  // 2026-12-14: correlated body reads (`d18708f4d`); measured 7,403, plus 2%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes nodeParts +910, platform +706.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 8_068.
  './bool': 8_354,
  // Effect 4.2: 13,650.
  // 14,164 on 2026-12-06, plus 3%: `7fea1e6fd`/`c2d62c205` (`nodeText` held-value boundary and refusal-before-null in `ops/eq`).
  // 14,959 on 2026-12-07, plus 3%: expr3 H1/H6/H14 (`a72d5d4d5`, `35c0d0e61`: `nodeText` Option order & eq.in screening).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 15,546, plus 1%.
  // 2026-12-18: a record Schema rides on the expression in `ops/core` (`6e6ae4a2e`), not on a hidden symbol of a shared node; CI measured 15,755, plus 0.5%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 15,845, plus 0.5%.
  // 2026-12-19: one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); measured 16,562 (15,951 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `platform` 2,035 (``), `plainOption` 1,021 (`4c8a7684e`), `portable` 1,019 (`94e2a29a8`); grown none; measured 16,700 (16,494 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes platform +2931, literalValue +2034.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 18_908.
  './eq': 52_062,
  // null and opt (one entry, `opt`, since 2026-12-05, its operators in `ops/optOps`): 6,709 and 6,853 on 2026-12-04 at 15755afec, which moved `null.coalesce`'s own
  // rewrite from the laws table onto its descriptor (rule 27): the entry now carries what the
  // judge used to look up, and the judge no longer carries it for every operator.
  // 7,129 on 2026-12-07, plus 3%: expr3 `nodeKey` (`76a8ee9bb`).
  // 7,410 on 2026-12-11, plus 2%: the Shape fact (compile-passes item C, `c69a79d35`), composite join keys and `Kept.distinct` (`101e824f6`), the fold record on each fold (`9a8839fae`).
  // 2026-12-18: as `./eq` (`6e6ae4a2e`); CI measured 7,706, plus 0.5%.
  // 2026-12-19: no growth since ee2e1b334, which already measured above this ceiling; measured 7,755 (7,755 at ee2e1b334), plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes literalValue +2224, platform +1619.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 9_296.
  './opt': 35_110,
  // 13,384 on 2026-12-05, plus 3%: `Ord` reads a Schema's numeric bounds through `readNumericCheck`,
  // so the entry carries `schemaNumericChecks` and `intCheck` and `keyedPin` (W12 items 28 and 42).
  // 13,890 on 2026-12-07, plus 3%: #746 (`545082423`: `unknownFold` in `Node.Rows`, `nodeKey` and the readers)
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 14,327, plus 1%.
  // 2026-12-18: as `./eq` (`6e6ae4a2e`); CI measured 14,534, plus 0.5%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 14,655, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes platform +1187, nodeParts +912.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 15_056.
  './ord': 15_192,
  // 8,353 on 2026-12-07, plus 3%: expr3 `nodeKey` (`76a8ee9bb`).
  // 8,900 on 2026-12-07, plus 3%: #746 (`545082423`: `unknownFold` in `Node.Rows`, `nodeKey` and the readers)
  // 2026-12-18: as `./eq` (`6e6ae4a2e`); CI measured 9,279, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes optionReads +1429, nodeParts +910.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 10_096.
  './num': 10_430,
  // 7,577 on 2026-12-07, plus 3%: expr3 `nodeKey` (`76a8ee9bb`).
  // 8,121 on 2026-12-07, plus 3%: #746 (`545082423`: `unknownFold` in `Node.Rows`, `nodeKey` and the readers)
  // 2026-12-18: as `./eq` (`6e6ae4a2e`); CI measured 8,502, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes nodeParts +910, platform +706.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 9_001.
  './time': 9_290,
  // 8,080 on 2026-12-06, plus 3%: `7fea1e6fd` (`nodeText` held-value boundary and refusal-before-null).
  // 8,793 on 2026-12-07, plus 3%: expr3 H1 (`a72d5d4d5`: `nodeText` Option order & recursive equality).
  // 9,121 on 2026-12-11, plus 3%: the fold record `Node.key` reads (expression soundness round 4 H1, #756).
  // 2026-12-18: as `./eq` (`6e6ae4a2e`); CI measured 9,461, plus 0.5%.
  // 2026-12-19: one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); measured 10,059 (9,477 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `platform` 2,033 (``), `plainOption` 1,021 (`4c8a7684e`), `portable` 1,019 (`94e2a29a8`); grown none; measured 10,381 (10,042 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes platform +1970, nodeOrder +1594.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 11_933.
  './str': 12_835,
  // 39,940 on 2026-12-05, plus 3%: `Arr.keyed` holds a list as a table (`keyedList` with Effect's
  // `HashMap`, and `keyedPin` with `ops/kind`, which reads the key a fold's test pins; W12 item 42).
  // 41,460 on 2026-12-06: residualize/judge reader-review soundness fixes in `ops/kind` and `ops/partialRows`.
  // 42,251 on 2026-12-06, plus 3%: expr core soundness fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
  // 45,890 on 2026-12-07, plus 3%: expr3 HoldPlan in `ops/arr*`/`ops/folds` (`76a8ee9bb`) and `nodeText` (`a72d5d4d5`).
  // 2026-12-12: +33, `Expr.show` reads a term's note and names a nested fold's element (W12 item 35).
  // 47,582 on 2026-12-13, plus ~0.5%: `Arr.make` and `arr.at`'s cannot-refuse fact (W12 item 35, row 228).
  // +330 on 2026-12-13 (47,779 to 48,109 in a tree holding other work), plus ~0.4%: a keyed list vouches for
  // its rows' keys and gives the rows a write added (`keyedList`, `keyedTable`, `keySelection`; row 229).
  // 48,443 on 2026-12-13, plus 1%: row 231, the keyed table freezes each node it makes and checks
  // its index against the rows a write changed (`rowsNotIn`).
  // 49,214 on 2026-12-13, plus 1%: row 232, as `./keyed`.
  // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 50,328, plus 1%.
  // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 51,193, plus 1%.
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 52,552, plus 1%.
  // 2026-12-14: correlated body reads (`d18708f4d`); measured 53,203, plus 2%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 54,634, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); measured 55,581 (54,704 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `absenceWrite` 1,333 (`e65b66f06`), `plainOption` 1,035 (`4c8a7684e`), `portable` 1,021 (`94e2a29a8`), `keyRow` 902 (`5929e23a7`), `absence` 584 and `absent` 101 (`e65b66f06`); grown `writeHolds` +3,265 and `writeHoldsOf` +1,153 (`148caff12`, `c35090273`); measured 55,865 (55,520 at 6de3abab6), plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,320 rendered) in place of `Schema.is` (see `./path`); measured 56,347 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes loweredTable +2257, literalValue +2232.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 69_867.
  // 2026-12-27, row 307. Shared row copying and admission of page tables. Measured without margin.
  './arr': 102_484,
  // 15,221 on 2026-12-05 (CI): the folds read a held list in place (W12 item 42).
  // Effect 4.2: 15,763.
  // 16,265 on 2026-12-06, plus 3%: `45cc248f1` (`ops/for` soundness fixes) and `7fea1e6fd` (`nodeText`).
  // 21,044 on 2026-12-07, plus 3%: expr3 HoldPlan in `ops/folds` (`76a8ee9bb`) and `nodeText` (`a72d5d4d5`).
  // 21,734 on 2026-12-07, plus 3%: #746 (`545082423`: `unknownFold` in `Node.Rows`, `nodeKey` and the readers)
  // 23,688 on 2026-12-12, plus 2%: `For.tuple`, `For.fold`, `For.table`, and the origin with its printer,
  // which ships only with `For` (`forOrigin`, W12 item 35).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 24,714, plus 1%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 26,013, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); measured 26,441 (26,036 at ee2e1b334), plus 0.5%.
  // 2026-12-20, OPEN DEFECT, ceiling not raised: the entry measures 38,348 (26,332 at 6de3abab6), Effect's rendered code 67,456 -> 239,181: the same `Schema` runtime as `./path`, reached by `Arr.with`'s `writePlanOf` (`ops/arrIndex`) through `absenceWrite`'s `admitsOf` (`c35090273`).
  // 2026-12-20, the defect above fixed as in `./path` (`typeAdmits` and `platform`); what stays is `Arr.with`'s plan (`writeHolds` 17,373, `writeHoldsOf` 10,700); measured 27,690 (38,397 before) on a clean export, plus 0.5%.
  // 2026-12-22: a suspended Schema is read as the Schema it holds: `absenceShape`'s one walk to a Schema's members and the checks around them, and a suspended list or set read as one (`pathSchema`); measured 27,930 (27,768 before), nothing spare.
  // 28,594 on 2026-12-22, the size measured: the list a `For` ranges over is read by `arr.at`, and an element that is a set is read in the order equality has (`nodeOrder`).
  // 28,639 on 2026-12-23, the size measured: a path keeps the Schema it starts in (`startOf`) and joins what variants declare (`oneOfAsts`), so the decoder reads back a term built from it.
  // 29,306 on 2026-12-23, the size measured: a node is made only by its constructor, which asks what each part is and copies it (`nodeParts`), and a literal holds a frozen copy (`literalValue`).
  // 667 (2.3%) over the last ceiling, 1,476 (5.3%) over f0ab3a706's.
  // 29,422 on 2026-12-23, the size measured, 116 over the last ceiling: `For` over a tuple asks whether a place above the tuple may be missing (`mayReadNone`), so its answer is null there and not one over positions that are not.
  // 29,477 on 2026-12-23, the size measured: whether two members of a union hold a value alike is asked of their hold plans by the one `sameData`, where the text JSON gives was compared, and the keys a plan declares are a sealed list (`holdPlanParts`).
  // 55 (0.2%) over the last ceiling, 1,647 (5.9%) over f0ab3a706's.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes literalValue +2222, loweredTable +2094.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 37_134.
  './for': 83_433,
  // 30,603 on 2026-12-06, plus 3%: `45cc248f1` (`ops/rec` soundness fixes) and `7fea1e6fd` (`nodeText`).
  // 35,162 on 2026-12-07, plus 3%: expr3 HoldPlan in `ops/recSchema` (`76a8ee9bb`, runtime `ops/rec` isolated via `writeHoldRun`).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 36,555, plus 1%.
  // 2026-12-18: as `./eq` (`6e6ae4a2e`, which also reshaped `ops/recSchema`); CI measured 37,068, plus 0.5%.
  // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 37,331, plus 0.5%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); measured 37,618 (37,417 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `absenceWrite` 1,331 (`e65b66f06`), `portable` 768 (`94e2a29a8`), `loweredTable` 374 (``), `absent` 101 (``); grown `writeHolds` +3,316 (`c35090273`, `148caff12`, `e65b66f06`), `writeHoldsOf` +1,217 (`1fa6827b3`, `c35090273`, `148caff12`); measured 38,716 (37,661 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-20: `typeAdmits` (about 4,300 rendered) in place of `Schema.is`, with the `platform` captures it calls (see `./path`); measured 39,620 on a clean export, plus 0.5%.
  // 2026-12-22: a suspended Schema is read as the Schema it holds: as `./for`; measured 39,856 (39,707 before), nothing spare.
  // 40,511 on 2026-12-22, the size measured: `rec.get` of a field that holds a set reads its members in the order equality has (`nodeOrder`).
  // 40,537 on 2026-12-23, the size measured: a path keeps the Schema it starts in (`startOf`) and joins what variants declare (`oneOfAsts`), so the decoder reads back a term built from it.
  // 41,263 on 2026-12-23, the size measured: a node is made only by its constructor, which asks what each part is and copies it (`nodeParts`), and a literal holds a frozen copy (`literalValue`).
  // 726 (1.8%) over the last ceiling, 1,443 (3.6%) over f0ab3a706's.
  // 41,289 on 2026-12-23, the size measured, 26 over the last ceiling: the question `Rec` asks of the way to a record is a module `For` asks too (`readsNone`).
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes literalValue +2230, loweredTable +2058.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 49_891.
  './rec': 83_788,
  // 16,082 on 2026-12-05, plus 3%: the folds read a held list in place (W12 item 42).
  // Effect 4.2: 16,597 in one run and over 16,600 in the next.
  // 29,990 on 2026-12-06, plus 3%: `Sets.of` declares a set over `Schema.ReadonlySet` and carries
  // `setHeld` on its annotation so pages with no set keep none of it (row 125, W12 item 30).
  // 31,461 on 2026-12-06, plus 3%: `7fea1e6fd` (Set canonicalization and unified held-value boundary).
  // 33,955 on 2026-12-07, plus 3%: expr3 H1 (`a72d5d4d5`: canonicalizeSet Option order) and unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 35,621, plus 1%.
  // 2026-12-14: `the` and `countDistinct` (W12 item 62 parts f & g); measured 36,084, plus 2%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); measured 39,348 (36,335 at ee2e1b334), plus 0.5%.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 50_526.
  './sets': 69_607,
  // 107 on 2026-12-06 (was 3,339 on 2026-12-05): zero-Effect hash index (`loadables.ts`, plain tagged
  // absence instead of Effect `Option`; design review H5).
  './loadables': 69,
  // 25,135 on 2026-12-05, plus 3%: lowering and, in the process, the step it lowers (W12 item 13).
  // 28,514 on 2026-12-06, plus 3%: `Compile` lowers `Schema.Option` to its plain JSON-encoded shape
  // (inline helpers, Option AST/Check walks, record/patch/write lowering, and in-process reference
  // bridge; row 157, design review H5). A page built with `loadables()` imports `./lowered` instead.
  // 31,581 on 2026-12-06, plus 3%: `compileHeld`/`compileRows`/`compileLower` updates (`d7483f765`, CI 31,296)
  // and expr core fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
  // 36,731 on 2026-12-07, plus 3%: footprint4 H2 (`3762c1cf2`: `compileNode`/`compileScope` HoldPlan walk) and expr3 (`76a8ee9bb`).
  // 38,244 on 2026-12-11, plus 2%: compile-passes item D: the step walks one kernel order of its stages (`writeStepOrder`, `writeStepChecks`); the printed module is unchanged.
  // 39,076 on 2026-12-11, plus 2%: the shared front (compile-passes item E: Normalize, and its lift over a transition and a machine); the printed module is unchanged.
  // 41,071 on 2026-12-13, plus 2%: the lowered step runs the whole check of the state it leaves
  // (`loweredWritten`, `loweredRules`); `compileLower` reads each kept Schema's plain check from
  // `Transition.keeps.owners`, recorded at assembly, so this entry loads no Schema reader (53,710
  // the day before, when it called `checkOf` and brought in Effect's Schema).
  // 42,017 on 2026-12-13, plus 1%: row 230, the printed step hands `written` the state it began from.
  // 42,734 on 2026-12-13, plus 1%: row 231, the lowered check reads a table by its module and refuses
  // a key two rows hold (`loweredWrittenTable`).
  // 43,726 on 2026-12-13, plus 1%: row 232, as `.`.
  // entry 44,536 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
  // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 46,030, plus 1%.
  // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`); measured 46,600, plus 1%.
  // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 47,369, plus 1%.
  // 2026-12-14, row 247: a compiled step copies the state it is given first (`copied`) and the lowered check opens an Option only where a check declares one (`loweredPlaces`); measured 48,147, plus 1%.
  // 2026-12-14: least failing place (`compileLowerWriteChecks`, #769); measured 48,735, plus 2%.
  // 2026-12-15: W12 item 11 Phase 5 `Compile.migration` (`68a3eeaf5`, row 260); measured 73,284, plus 3%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 76,210 (75,477 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `absenceWrite` 1,341 (`e65b66f06`), `plainOption` 1,039 (`4c8a7684e`), `portable` 1,021 (`94e2a29a8`), `keyRow` 900 (``), `absence` 584 (``); grown `writeHolds` +3,207 (`c35090273`, `148caff12`, `e65b66f06`), `absenceShape` +2,762 (`1fa6827b3`, `c35090273`, `e65b66f06`), `loweredRows` +2,421 (`4c8a7684e`, `5929e23a7`, `148caff12`), `writeHoldsOf` +1,191 (`1fa6827b3`, `c35090273`, `148caff12`); measured 78,254 (76,155 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,332 rendered) in place of `Schema.is` (see `./path`); measured 78,736 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes nodeOrder +5912, transitionRecorded +3008.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 97_651.
  // Row 307. Measured with the shared logical walk for opaque results.
  // Row 307. Shared admission snapshots, measured without margin.
  './compile': 122_147,
  // 2026-12-14: initial ceiling for `@doeixd/metakit/compile/stored` (W12 item 54, row 257: kept-output lowering store over `EvidenceStore` and `targetIdentity`); measured 77,137, plus 3%.
  // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); measured 79,680 (78,581 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `absenceWrite` 1,337 (`e65b66f06`), `plainOption` 1,031 (`4c8a7684e`), `portable` 1,019 (`94e2a29a8`), `absence` 584 (``), `readFormsJoin` 376 (`4ddb1ec3f`), `loweredTable` 376 (``), `redactedMarker` 163 (`861be1901`); grown `writeHolds` +3,189 (`c35090273`, `148caff12`, `e65b66f06`), `writeHoldsOf` +1,193 (`1fa6827b3`, `c35090273`, `148caff12`), `pathSchema` +665 (`1fa6827b3`, `4ddb1ec3f`), `passes/held` +335 (`c35090273`, `148caff12`, `e65b66f06`); measured 80,135 (79,630 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-20: `typeAdmits` (4,330 rendered) in place of `Schema.is` (see `./path`); measured 80,726 on a clean export, plus 0.5%.
  // 2026-12-21 (#920/#921/#923): `transitionAssemble` admission check and `bundleLoadable` refusing empty `keeps`; measured 81,221, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes transitionRecorded +3022, schemaInterface +2899.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 103_953.
  // 2026-12-27, row 307. Shared row copying and admission of page tables. Measured without margin.
  // 2026-12-28, row 307. Removing the missing-field shortcut saves 49 bytes.
  // Row 307. Measured with the shared logical walk for opaque results.
  // Row 307. Shared admission snapshots, measured without margin.
  './compile/stored': 137_156,
  // 5,619 on 2026-12-05, plus 2%: every runtime function a lowered step may call, with the keyed
  // table a page holds a keyed list in (W12 item 13; 4,052 when a page held it as an array).
  // 5,763 later that day, plus 2%: `hold`, which holds a written value's keyed lists by the
  // plan `Transition.step` holds them by, `rekeyed` and `all` (item 13's reader review).
  // 6,864 on 2026-12-07, plus 3%: expr3 H12 (`76a8ee9bb`: `loweredRows` safe-integer sum and move screening).
  // 8,433 on 2026-12-12, plus 3%: the whole check of the state a lowered step leaves (`loweredWritten`,
  // `loweredRules`, `loweredTable`).
  // 9,365 on 2026-12-13, plus 2%: row 230, the lowered check reads only what a step changed from
  // parts it froze and knows to pass (`loweredWritten`'s verdict, `seal`, `KeyedTable.since`).
  // 10,017 on 2026-12-13, plus 2%: row 231, the lowered check reads a table this copy made by its
  // module's functions and any other as plain data, and reads each row's key (`loweredWrittenTable`,
  // `loweredTable`'s record of the tables made); `KeyedTable.since` is gone.
  // 11,075 on 2026-12-13, plus 1%: row 232, the lowered writers and check read a `Key.by` key by
  // its declaration, and the keyed tree and index read a write's changed rows and keys (`keyedTree`).
  // entry 11,933 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
  // entry 12,311 on 2026-12-13, plus 1%: row 239, a check reads a state that cannot change while it is read (the seal remembers a Date's, a typed array's and a HashMap's contents, the walk refuses an inherited field, a Set's own property and a Redacted).
  // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 13,427, plus 1%.
  // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`); measured 14,041, plus 1%.
  // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 14,690, plus 1%.
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 15,408, plus 1%.
  // 2026-12-14, row 247: the lowered `State` stage (`copied`) and an Option opened only where a check declares one (`loweredPlaces`); measured 15,835, plus 1%.
  // 2026-12-14, row 250: a step reads its input and supplied values into a copy (`taken`), a machine its message and options through one reader (`dispatched`), and an unbound root's way to a place (`spineOf`); measured 16,299, plus 1%.
  // 2026-12-15: Compile/lowered H1–H8 & M1–M2 soundness fixes (`loweredBase`, `loweredOps`, `loweredPlaces`, `loweredWrittenCheck`); measured 17,149, plus 3%.
  // 2026-12-18: a compiled step reads an Effect Option through the host's copy guide and `admitsOption`, and screens a Some(NaN) index (`ef9f20b4b`, `979e0f3bb`, `298b51ea1`); measured 17,854, plus 0.5%.
  // 2026-12-18: the copy split into `copyWalk` (`545566abb`); measured 18,378, plus 0.5%.
  // 2026-12-19: the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 18,842 (18,441 at ee2e1b334), plus 0.5%.
  // 2026-12-20: modules gained since 6de3abab6, by rendered bytes: new `plainOption` 1,029 (`4c8a7684e`), `portable` 1,021 (`94e2a29a8`), `keyRow` 900 (``); grown `loweredRows` +2,423 (`4c8a7684e`, `5929e23a7`, `148caff12`), `loweredScreen` +596 (`4c8a7684e`, `5929e23a7`, `94e2a29a8`), `loweredWritten` +373 (`e65b66f06`); measured 19,517 (18,872 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
  // 2026-12-20: the hold split into `hold` (`loweredHold`) and `holdKeyed` (`loweredRows`), both exported; measured 19,684 on a clean export, plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes nodeOrder +5882, loweredTable +2775.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 28_586.
  // 2026-12-27, row 307. Shared row copying and admission of page tables. Measured without margin.
  // 2026-12-28, row 307. Equality snapshots, measured without margin (+88 bytes).
  // Row 307. Measured with the shared logical walk for opaque results.
  // Row 307. Shared admission snapshots, measured without margin.
  './lowered': 37_267,
  // 1,414 on 2026-12-06: W12 item 56 structured keyed-list runtime for lowered steps (`loweredStructured`,
  // `loweredBase`, `loweredOps`, `keyedTable`), kept off ordinary lowered pages.
  // 1,560 on 2026-12-07, plus 3%: footprint4/expr3 lowered structured-key updates (`3762c1cf2`, `76a8ee9bb`).
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 2,029, plus 1%.
  // 2026-12-14, row 244: the platform builds its lists by the captured `Array.prototype.toSpliced` (`listOf`, `splicedOf`), which made the lowered insert gate pass again; measured 2,076, plus 1%.
  // 2026-12-15: Compile/lowered H4–H6 soundness fixes (`loweredBase` captured built-ins via `platform.ts`); measured 3,433, plus 3%.
  // 2026-12-18: one Option recogniser read by descriptors, refusing an accessor (`e4dfce58e`); measured 3,661, plus 1%.
  // 2026-12-18: as `./lowered` (the Some(NaN) index screen, `979e0f3bb`); measured 3,748, plus 1%.
  // 2026-12-19: the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 4,047 (3,740 at ee2e1b334), plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes loweredTable +1803, loweredScreen +887.
  './lowered/structured': 6_237,
  // 5,145 on 2026-12-06, plus 3%: zero-Effect observed-write fold (`loweredObserved`, `loweredBase`,
  // `keyedTable`), kept off ordinary lowered pages (design review H5).
  // 6,132 on 2026-12-06, plus 3%: `50347ba6b` (explicit `delete`/`keyed-field-delete` observed writes
  // and replay rebuild in `loweredObserved`/`loweredObservedTable`, machine core review H7, row 175).
  // 7,838 on 2026-12-07, plus 3%: machine2/footprint4 H4 (`17219a48f`, `9a57ab6db`: `loweredObserved`/`loweredObservedTable` Record/untagged-union/array replay).
  // 8,125 on 2026-12-07, plus 3%: machine3 H8/H9/H11 (`decodeWire` plan-guided replay, `scalarFieldKey` Option keys on plain arrays, `fallbackOnIllTyped`).
  // 8,617 on 2026-12-13, plus 2%: row 231, the keyed table freezes each node it makes and vouches for
  // the tables it made.
  // 9,437 on 2026-12-13, plus 1%: row 232, the keyed tree's nodes (`keyedTree`).
  // entry 9,567 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
  // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 9,835, plus 1%.
  // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 10,581, plus 1%.
  // 2026-12-14, row 244: the platform builds its lists by the captured `Array.prototype.toSpliced` (`listOf`, `splicedOf`), which made the lowered insert gate pass again; measured 10,702, plus 1%.
  // 2026-12-15: Compile/lowered H4–H6 soundness fixes (`loweredBase`); measured 10,871, plus 3%.
  // 2026-12-18: as `./lowered/structured` (`e4dfce58e`); measured 11,231, plus 0.5%.
  // 2026-12-19: the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 11,489 (11,235 at ee2e1b334), plus 0.5%.
  // 2026-12-23, row 307, measured without margin. Rendered growth since f0ab3a706 includes keyRow +2201, keyedTable +842.
  // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth, where it was 12_605.
  './lowered/observed': 12_992,
}

/** Entries no page imports: the build step runs in Node, beside Vite (W12 item 41 f). */
const buildOnly = ['./vite']

test('every entry a page may import has a ceiling, and no ceiling names a missing entry', () => {
  expect(Object.keys(ceilings).sort()).toEqual(
    Object.keys(manifest.exports)
      .filter(subpath => !buildOnly.includes(subpath))
      .sort(),
  )
})

/** Holds a page to its ceiling, and prints its size, so CI's log also shows the ceilings that are too high. */
const withinCeiling = (page: string, bytes: number, ceiling: number) => {
  console.info(`page size | ${page} | ${bytes} | ${ceiling}`)
  expect(bytes, `${page} is ${bytes} bytes`).toBeLessThanOrEqual(ceiling)
}

test.each(Object.keys(manifest.exports).filter(subpath => !buildOnly.includes(subpath)))(
  'a page reading every export of metakit entry %s stays under its byte ceiling',
  async subpath => {
    const file = join(dirname(index), manifest.exports[subpath]!.import.replace('./dist/', ''))
    const { brotli } = await measure(root, `export * from 'pkg'`, file)
    withinCeiling(subpath, brotli, ceilings[subpath]!)
  },
  120_000,
)

// Rule 5 of W12 item 41 at the writer's plan: `Path.set` and `Arr.with` run it (`writePlanOf`),
// whose tests at a union holding an `Option` beside other members read the members' ASTs
// (`typeAdmits`), so neither entry keeps Effect's `Schema` or its parser. `Schema.is` there
// (`c35090273`) kept both: Effect's rendered code went from 66,667 to 238,608 bytes in `./path`.
// `./for` is not held to it (row 307, #993): a rule's fields are read once by the place that
// declares them, and telling the members of a union apart asks Effect's parser.
const schemaRuntime = ['Schema', 'SchemaParser']
test.each(['./path'])(
  'a page reading every export of metakit entry %s keeps neither Schema nor SchemaParser',
  async subpath => {
    const file = join(dirname(index), manifest.exports[subpath]!.import.replace('./dist/', ''))
    const { modules } = await measure(root, `export * from 'pkg'`, file)
    const kept = modules
      .filter(module => module.length > 0)
      .flatMap(module => effectSchemaModule(module.id))
      .filter(module => schemaRuntime.includes(module))
    expect(kept, `${subpath} keeps ${kept.join(', ')}`).toEqual([])
  },
  120_000,
)

/**
 * The cold-step floor: what a page loads to decode one stored state with `effect/Schema` and
 * run one transition with one operator (`Transition.add`). The resume bar is 20 kB
 * (`metakit-unification-LEDGER.md:481`). The absolute ceiling records the cold-step cost.
 * Row 37 gates MetaKit's share by subtracting the cost of decoding the same state.
 */
// 34,360 on 2026-12-04 (share 10,003; Check and Rule became tagged unions), plus 3%; was 34,452 plus 3%: building the transition in the page now reads its input check and
// write records from the Schemas (W12 item 41 i); a page handed a built definition skips that.
// 35,856 on 2026-12-05, plus 0.4%: a write records where its value holds a keyed list, which
// the step holds by its key (`writeHolds`, `writeHoldsOf`), so a state entered with an empty list
// of rows holds it keyed (W12 item 44).
// 36,465 on 2026-12-06, plus 3%: `cdd8bb7d1` (`variantWrite` union-field checks) and expr core fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
// 39,880 on 2026-12-07, plus 3%: unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`: `writeHolds`/`writeHoldsOf` in `transitionAssemble`, minus `writeHoldsCodec`).
// 2026-12-12: +23 for the refusal of a list the environment holds in part (`ops/eval`, W12 item 42 (e)).
// 43,675 on 2026-12-12, plus 3%: the step's whole check of the state it leaves (`wholeCheck`,
// `wholeCheckPath`, `storedPath`, Effect's `SchemaParser` and the `Cause` it reads the parse by).
// 45,021 on 2026-12-13, plus 0.5%: row 230, the check freezes what it reads (`seal`).
// step 45,746 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
// 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 47,395, plus 1%.
// 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`), a BigDecimal's prototype learned from its Schema; measured 48,223, plus 1%.
// 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 49,658, plus 1%.
// 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 50,831, plus 1%.
// 2026-12-14, row 247: a Schema a transition takes is frozen (`schemaFreeze`) and the step reads its state through a `State` stage; measured 51,461, plus 1%.
// 2026-12-14: check identity rebuild (`schemaRebuild`, #770) and least failing place (#769); measured 61,130, plus 2%.
// 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 63,077 (62,447 at ee2e1b334), plus 0.5%.
// 2026-12-20: a step keeps a write's absence form and hold (`absenceWrite`, `pathRemove`, `absence`; `e65b66f06`), the plain-Option rule (`plainOption`, `4c8a7684e`), the portable-text leaf (`portable`, `94e2a29a8`) and the whole check's walkable-place test (`wholeCheckWalkable`, `29496b1b5`); measured 64,236 (63,085 at 6de3abab6) on a clean export of `29496b1b5`, plus 0.5%.
// 2026-12-20: `typeAdmits` in place of `Schema.is` at a union holding an `Option` beside other members (see `./path`); measured 64,844 on a clean export, plus 0.5%.
// 2026-12-23, row 307, measured without margin. The cold add step checks input and output through stepCheck and preserves recorded write duties.
// 2026-12-27, row 307, measured without margin: a step reads what it takes and what it writes by the Schema, to every depth.
// 2026-12-29, row 307. The step caches tuple guides by distance from either end.
// Row 307. The step reads sets and keeps their order check through comparison copies.
// Row 307. The step can read sets containing both null and undefined.
// Row 307, conditional appends in either arm. The Schema baseline is unchanged.
// Row 307. The cold step needs both the union reader and the writer.
// 2027-01-02, row 307. Preserving the selected row read costs 44 bytes cold
// and above Schema. The Step 4 Codex probe records the entry and use costs.
// 2027-01-02. The shared row matcher and receiver fallback add 41 bytes to this page.
const coldStepCeiling = 97_627
// Measured on 2026-11-29: 32,216 cold-step bytes minus 24,357 Schema-only bytes
// gives a 7,859-byte share. Add 3%, rounded up to a whole byte.
// 8,203 on 2026-12-03: +108 B from `Equal`/`Hash` via `Node.key` on `Expr`/`Path` (W12 item 34b).
// 10,095 on 2026-12-04: `Transition.make` reads the input check and each write's variant record
// from the Schemas (`checkOf`, `valueCheck`, `transitionAssemble`; W12 item 41 i), where the step
// used `Schema.is`, which the decode beside it already loads. Part (f)'s trusted loader hands a
// page a built definition and takes the building out.
// 10,308 on 2026-12-05, plus 3%: the step reads a list held as a table through what the value
// carries (`HeldList` in `pathStore`) and rebuilds one an array is written over (W12 item 42).
// 11,099 on 2026-12-05: a write records where its value holds a keyed list (W12 item 44).
// 11,742 on 2026-12-06, plus 3%: `cdd8bb7d1` (`variantWrite`) and expr core fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
// 15,200 share ceiling on 2026-12-07: unified HoldPlan in `transitionAssemble` (`3e6ebbf07`, `76a8ee9bb`, minus `writeHoldsCodec`).
// 15,682 on 2026-12-07, plus 3%: machine3 H1/H2/H6/H7/H12-H15 (`fb9346e12`, `f88650894`, `c5d2eeae5`: `transitionStep` Keyed refusal/removeAt, `writeHoldsOf` structural `agreedHoldPlan`, `writeHoldRun` `plainHeld`).
// 16,358 on 2026-12-11, plus 2%: compile-passes item D: the step walks one kernel order of its stages (`writeStepOrder`, `writeStepChecks`).
// 18,935 on 2026-12-12, plus 3%: the step's whole check of the state it leaves (the check, the
// stage and its refusal, and the part of Effect's parser the decode beside it does not load).
// 19,986 on 2026-12-13 (19,071 without it), plus 2%: the `Written` stage checks what a step changed (row 229).
// share 21,023 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`), the seal looks through every part, and a Set or Map read is compared once the check is done.
// share 21,330 on 2026-12-13, plus 1%: row 239, the oracle seals before it reads, and the seal freezes every object and remembers what a freeze cannot hold.
// 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 22,672, plus 1%.
// 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`), a BigDecimal's prototype learned from its Schema; measured 23,500, plus 1%.
// 2026-12-13, row 242: a no-op re-checks what no freeze holds, a copy is built by definition (`put`), a BigDecimal's prototype learned per declaration; measured 23,917, plus 1%.
// 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 24,935, plus 1%.
// 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 26,108, plus 1%.
// 2026-12-14, row 246, row 245's frame removed; a throw during a check refused stays; measured 26,436, plus 1%.
// 2026-12-14: check identity rebuild (`schemaRebuild` with Effect `SchemaRepresentation` revivers, #770) and least failing place (#769); measured 36,556, plus 2%.
// 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 37,612, plus 0.5%.
// 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 38,372 (37,742 at ee2e1b334), plus 0.5%.
// 2026-12-20: as `coldStepCeiling`; share measured 39,513 (38,362 at 6de3abab6), plus 0.5%.
// 2026-12-20: as `coldStepCeiling` (`typeAdmits`); share measured 40,080 on a clean export, plus 0.5%.
// 2026-12-23, row 307, measured without margin. The same transition checks remain after subtracting the Schema-only build.
// 2026-12-27, row 307, measured without margin: as `coldStepCeiling`.
// 2026-12-29, row 307. The same step less the 24,477-byte Schema page.
const coldStepShareCeiling = 73_150

test('the cold step floor: decoding one stored state and running one transition with one operator', async () => {
  const state = `const State = Schema.Struct({ n: Schema.Int })`
  const schemaOnly = [
    `import { Schema } from 'effect'`,
    state,
    `export const decode = (stored: unknown) => Schema.decodeUnknownSync(State)(stored)`,
  ].join('\n')
  const page = [
    `import { Schema } from 'effect'`,
    `import { Transition } from 'pkg'`,
    state,
    `const Add = Transition.make({ state: State, input: Schema.Struct({ by: Schema.Int }), apply: ({ state, input }) => [Transition.add(state.n, input.by)] })`,
    `export const step = (stored: unknown) => Transition.run(Add, Schema.decodeUnknownSync(State)(stored), { by: 1 })`,
  ].join('\n')
  const { brotli, modules } = await measure(root, page, index)
  const schema = await measure(root, schemaOnly, index)
  expect(modules.some(({ id }) => id.includes('/dist/transitionMake.js'))).toBe(true)
  expect(modules.some(({ id }) => id.includes('/effect/dist/Schema.js'))).toBe(true)
  expect(schema.modules.some(({ id }) => id.includes('/effect/dist/Schema.js'))).toBe(true)
  // Naming a write's way is tooling's job; a page that only steps never loads it (row 51).
  expect(modules.map(({ id }) => id).filter(id => id.includes('/dist/transitionWay.'))).toEqual([])
  withinCeiling('cold step', brotli, coldStepCeiling)
  withinCeiling('cold step above Schema', brotli - schema.brotli, coldStepShareCeiling)
}, 120_000)

test('a page that builds a Machine holds no module that names a write’s way', async () => {
  const page = [
    `import { Schema } from 'effect'`,
    `import { Transition } from 'pkg'`,
    `import * as Machine from 'machine'`,
    `const State = Schema.Struct({ n: Schema.Int })`,
    `const Add = Transition.make({ state: State, input: Schema.Struct({ by: Schema.Int }), apply: ({ state, input }) => [Transition.add(state.n, input.by)] })`,
    `export const machine = Machine.make({ state: State, transitions: { Add } })`,
  ].join('\n')
  const { modules } = await measure(root, page, index, {
    machine: join(dirname(index), manifest.exports['./machine']!.import.replace('./dist/', '')),
  })
  expect(modules.some(({ id }) => id.includes('/dist/machineMake.js'))).toBe(true)
  expect(modules.filter(({ id }) => id.includes('/dist/transitionWay.'))).toEqual([])
}, 120_000)

test('a page that prints a term but builds no For ships none of For, and one that builds one ships its printer', async () => {
  const shows = (body: string) =>
    [
      `import { Schema } from 'effect'`,
      `import { Arr, Eq, Expr, For, Path } from 'pkg'`,
      `const { board } = Path.from(Schema.Struct({ board: Schema.Tuple([Schema.String, Schema.String]) }))`,
      `export const shown = Expr.show(${body})`,
    ].join('\n')
  const forModules = (modules: ReadonlyArray<{ readonly id: string }>) =>
    modules
      .map(({ id }) => id)
      .filter(id => /\/dist\/(forOrigin|ops\/for|ops\/forSource)\.js$/.test(id))
      .map(id => id.slice(id.indexOf('/dist/') + 6))
      .sort()
  const without = await measure(root, shows(`Arr.every(board, cell => Eq.is(cell, 'x'))`), index)
  const within = await measure(
    root,
    shows(`For.every(board, ({ each }) => Eq.is(each, 'x'))`),
    index,
  )
  // Row 131: the printer of a `For` is the note `For` leaves, so Expr.show holds no For code.
  expect(without.modules.some(({ id }) => id.endsWith('/dist/exprShow.js'))).toBe(true)
  expect(forModules(without.modules)).toEqual([])
  expect(forModules(within.modules)).toEqual(['forOrigin.js', 'ops/for.js', 'ops/forSource.js'])
}, 120_000)

test('validating an operation ships numeric checks without the Schema check compiler', async () => {
  const page = [
    `import { Schema } from 'effect'`,
    `import { define, validate } from 'pkg'`,
    `const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))`,
    `export const increment = validate(define({ id: 'counter.increment', args: [Count], returns: Count }))`,
  ].join('\n')
  const entry = join(dirname(index), manifest.exports['./operation']!.import.replace('./dist/', ''))
  const { modules } = await measure(root, page, entry)
  // Manual mutation: a readCheck call in operationSchema makes the published build retain the compiler.
  expect(modules.filter(({ id }) => id.endsWith('/dist/schemaChecks.js'))).toEqual([])
  expect(modules.some(({ id }) => id.endsWith('/dist/schemaNumericChecks.js'))).toBe(true)
}, 120_000)

/**
 * What an application that reads one thing of MetaKit takes with it, in both bundlers it is
 * built with: Rolldown (through Vite, as the pages are) and esbuild (as a Cloudflare Worker is,
 * `scripts/bundle-report.mjs`). Each use is a few lines importing the published entries, built
 * against this file's `dist`. It lists the MetaKit modules the build keeps, the same in both
 * bundlers, and a ceiling of minified bytes for each (the reading plus about 2%; CI's build reads
 * 130 to 250 bytes above a local one). The bytes differ because esbuild cuts less out of Effect's
 * own modules. A use is added with an entry here.
 *
 * Broken in turn: `pnpm mutate scripts/test/metakitBudgets.mutations.ts`.
 */
const bundlers = ['rolldown', 'esbuild'] as const
type Bundler = (typeof bundlers)[number]

type Use = {
  readonly source: string
  readonly modules: ReadonlyArray<string>
  /** Modules esbuild keeps no byte of: it folds a module of constants into the one that reads it. */
  readonly esbuildLacks?: ReadonlyArray<string>
  readonly ceilings: Readonly<Record<Bundler, number>>
}

/**
 * The `step` use's transition in a definitions module, which `loadables()` of
 * `@doeixd/metakit/vite` (the package's build, as an application gets it)
 * writes for a page: `beforeAll` saves the module it writes for `Add` as
 * `loaded.mjs`, and the `load` use imports that.
 */
const counterDefinitions = `import { Schema } from 'effect'
import * as Eq from '@doeixd/metakit/eq'
import * as Transition from '@doeixd/metakit/transition'
import * as Num from '@doeixd/metakit/num'
export const Add = Transition.make({
  state: Schema.Struct({ count: Schema.Int, last: Schema.Int, status: Schema.String }),
  input: Schema.Struct({ by: Schema.Int }),
  when: ({ state }) => Eq.is(state.status, 'open'),
  apply: ({ state, input }) => [
    Transition.set(state.count, Num.add(state.count, input.by)),
    Transition.set(state.last, input.by),
  ],
})
`

/**
 * W12 item 13 and gate G28: item 41 (g)'s counter and cart, and the `step` use's `Add`, in a
 * definitions module each, as `Compile` lowers them and as `Interpreter.load` loads them.
 * `loadables()` writes each export's page module, saved as `<file>` for the uses to import.
 */
const g28Definitions = `import { Schema } from 'effect'
import * as Arr from '@doeixd/metakit/arr'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import * as Num from '@doeixd/metakit/num'
import * as Eq from '@doeixd/metakit/eq'
import * as Transition from '@doeixd/metakit/transition'
const Counter = Schema.Struct({ count: Schema.Int })
const increment = Transition.make({
  state: Counter,
  input: Schema.Struct({}),
  apply: ({ state }) => [
    Transition.set(state.count, Num.add(state.count, 1)),
  ],
})
export const IncrementLoaded = increment
export const IncrementLowered = Compile.transition(increment)
const Item = Schema.Struct({
  id: Schema.String,
  sku: Schema.String,
  qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 })),
})
const Cart = Schema.Struct({
  items: Schema.Array(Item),
  checkout: Schema.Struct({ step: Schema.Literals(['idle', 'paying']) }),
})
export const AddItemLowered = Compile.transition(
  Transition.make({
    state: Cart,
    input: Item,
    when: ({ state }) => Eq.is(state.checkout.step, 'idle'),
    apply: ({ state, input }) => [
      Transition.insert(state.items, input),
    ],
  }),
)
const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const KeyedCart = Schema.Struct({ lines: Arr.keyed(Line, each => each.id) })
export const KeyedCartLowered = Compile.machine(
  Machine.make({
    state: KeyedCart,
    transitions: {
      Insert: Transition.make({
        state: KeyedCart,
        input: Line,
        apply: ({ state, input }) => [Transition.insert(state.lines, input)],
      }),
      SetQty: Transition.make({
        state: KeyedCart,
        input: Line,
        apply: ({ state, input }) => [
          Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
        ],
      }),
    },
  }),
)
export const AddLowered = Compile.transition(
  Transition.make({
    state: Schema.Struct({ count: Schema.Int, last: Schema.Int, status: Schema.String }),
    input: Schema.Struct({ by: Schema.Int }),
    when: ({ state }) => Eq.is(state.status, 'open'),
    apply: ({ state, input }) => [
      Transition.set(state.count, Num.add(state.count, input.by)),
      Transition.set(state.last, input.by),
    ],
  }),
)
`

/** What `loadables()` writes for each of `exports` of `source`, saved as `<export>.mjs`. */
const writeFromPlugin = async (name: string, source: string, exports: ReadonlyArray<string>) => {
  const file = join(root, `${name}.loadable.mjs`)
  writeFileSync(file, source)
  const plugin: typeof import('../../packages/metakit/src/vite.js') = await import(
    pathToFileURL(join(dirname(index), 'vite.js')).href
  )
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    // Of its own: the default store would hand this build what another tree printed under the same versions.
    plugins: [plugin.loadables({ store: false })],
    resolve: { alias: subpathAliases() },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  })
  try {
    const container = server.environments.client.pluginContainer
    const reexports = String(await container.load(file.replaceAll('\\', '/')))
    for (const exported of exports) {
      const specifier = new RegExp(`export \\{ default as ${exported} \\} from "([^"]+)"`).exec(
        reexports,
      )?.[1]
      const resolved = specifier === undefined ? null : await container.resolveId(specifier)
      if (resolved === null) throw new Error(`loadables() wrote no module for ${exported}`)
      writeFileSync(join(root, `${exported}.mjs`), String(await container.load(resolved.id)))
    }
  } finally {
    await server.close()
  }
}

/** What `loadables()` writes for `Add` of `counterDefinitions`, saved where the `load` use imports it. */
const writeLoaded = async () => {
  await writeFromPlugin('g28', g28Definitions, [
    'IncrementLoaded',
    'IncrementLowered',
    'AddItemLowered',
    'KeyedCartLowered',
    'AddLowered',
  ])
  const file = join(root, 'counter.loadable.mjs')
  writeFileSync(file, counterDefinitions)
  const plugin: typeof import('../../packages/metakit/src/vite.js') = await import(
    pathToFileURL(join(dirname(index), 'vite.js')).href
  )
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    // Of its own: the default store would hand this build what another tree printed under the same versions.
    plugins: [plugin.loadables({ store: false })],
    resolve: { alias: subpathAliases() },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  })
  try {
    const container = server.environments.client.pluginContainer
    const reexports = String(await container.load(file.replaceAll('\\', '/')))
    const specifier = /export \{ default as Add \} from "([^"]+)"/.exec(reexports)?.[1]
    const resolved = specifier === undefined ? null : await container.resolveId(specifier)
    if (resolved === null) throw new Error(`loadables() wrote no module for Add: ${reexports}`)
    writeFileSync(join(root, 'loaded.mjs'), String(await container.load(resolved.id)))
  } finally {
    await server.close()
  }
}

// 2026-12-12, the step's whole check of the state it leaves: every stepping page keeps the place
// a refusal names (`storedPath`) and the rules the plain check shares with the lowered runtime
// (`loweredRules`, moved out of `valueCheck`); a page that builds its transition from a Schema
// also keeps the check itself (`wholeCheck`, `wholeCheckPath`) and the `Written` stage assembly
// builds from it (`writtenStage`), which a loaded step leaves out, and a lowered step keeps the
// runtime's form of it (`loweredWritten`, with the table test it reads in `loweredTable`).
// The stage names a write's target as a stored path (`storedPlace`), as the observed step does.
// 2026-12-13, row 243: those rules call only the platform functions captured at load (`platform`).
const stepping = ['loweredRules', 'platform', 'storedPath']
// 2026-12-13, row 229: the stage checks what a step changed, through the keyed declarations
// `Arr.keyed` records (`keySelection`), so a page that builds its transition keeps that table too.
// Row 243: the oracle's walk reads a keyed list's rows by the reader the table module records
// (`loweredTable`), and a BigDecimal's copy is a module of its own (`stateCopyDecimal`).
// Row 247: a Schema a transition or a whole check takes is frozen as it is taken (`schemaFreeze`).
// 2026-12-14, #770 (`caa7ea0c3`): `schemaRebuild` rebuilds every identified check from its reviver
// (`domain/id`, `domain/ordinal`, `domain/text`, `domain/wellFormed`, `domain/annotation`).
const wholeChecking = [
  'storedOrder',
  ...stepping,
  // `writeHoldsOf` asks `mayHold` directly for the stored form (202b5bf86).
  'mayHold',
  // 2026-12-22, c9866bc0b: what stood at a place before a write, which decides the form of absence a null takes.
  'placeBefore',
  // 2026-12-21, 149b2425e: how a Schema place reads for a hold plan, cut out of `writeHoldsOf` (the size limit).
  'writeHoldsShape',
  // 2026-12-20: a write's absence form and the hold it stores (`absenceWrite`, `pathRemove`; `e65b66f06`), the plain-Option rule (`plainOption`, `4c8a7684e`), the portable-text leaf (`portable`, `94e2a29a8`) and the whole check's walkable-place test (`wholeCheckWalkable`, `29496b1b5`).
  'absenceWrite',
  'pathRemove',
  'plainOption',
  'portable',
  'wholeCheckWalkable',
  // 2026-12-20: a union holding an `Option` beside other members is tried by its members' own tests (`typeAdmits`), not by `Schema.is`.
  'typeAdmits',
  // 2026-12-18, 545566abb: the one copy walk both the copy and `readOnce` build on.
  'copyWalk',
  'arrayLayout',
  'domain/annotation',
  'domain/id',
  'domain/ordinal',
  'domain/text',
  'domain/wellFormed',
  'keySelection',
  // 2026-12-18, 137228bd3: an evaluation reads its environment once, through `readOnce`, which tests an Option by `loweredOption`.
  // 2026-12-22: tells a value Effect made from data that spells its key, for every reader; no page has a predicate of Effect's for it.
  'effectValue',
  'loweredOption',
  'loweredTable',
  'readOnce',
  'schemaFreeze',
  'schemaRebuild',
  'stateCopy',
  // 2026-12-18: split out of `stateCopy` (the size limit).
  'stateCopyBuiltins',
  'stateCopyDecimal',
  'stateCopyForms',
  'stateCopyMarks',
  'stateCopyNodes',
  'stateCopyStop',
  'stepCheck',
  'storedPlace',
  'tableRowsCopy',
  'wholeCheck',
  'wholeCheckForms',
  'wholeCheckPath',
  // 2026-12-22, e4b15cb6c: which index signatures a key falls under, `indexKeys` cut out of `wholeCheckPath`.
  'indexSignatures',
  'writtenStage',
]
// Row 240: both checks read a copy they make of the state (`stateCopy`, which imports nothing; the
// Effect side's guide `stateCopyForms` and `stateCopyNodes`, the lowered side's `loweredCopy`); a keyed
// list registers its own copy (`keyedCopy`), so a page with no keyed list keeps none of it.
// Row 231: it reads a keyed table by the table module's functions, or as plain data (`loweredWrittenTable`).
// Row 233: both refuse an accessor at its place before they read (`wholeCheckForms`, `loweredPlaces`).
// Row 241: the platform functions a copy calls are captured at load (`platform`), so a global replaced later builds no copy.
// 2026-12-14, #769 (`caa7ea0c3`): whole-check and incremental-check walks split out of `loweredWritten` into `loweredWrittenCheck`.
const loweredChecking = [
  'storedOrder',
  // 2026-12-21, #887: the one marker of a key left out, which `loweredBase` names as `ABSENT`.
  'absent',
  // 2026-12-18, 545566abb: the one copy walk `stateCopy` builds on.
  'copyWalk',
  'arrayLayout',
  'loweredCopy',
  // 2026-12-21, 1d5ab4d8f: cut out of `loweredScreen` and `loweredBase`, which every use here kept.
  'loweredKey',
  'loweredRefusal',
  // 2026-12-22, c9866bc0b: what stood at a place before a write, as `wholeChecking`.
  'placeBefore',
  // 2026-12-18: how the lowered readers know an Effect Option, once (it had three copies).
  // 2026-12-22: tells a value Effect made from data that spells its key, for every reader; no page has a predicate of Effect's for it.
  'effectValue',
  'loweredOption',
  // 2026-12-22: how a place is named, cut out of `loweredPlaces`, whose walk of several owners a flat step does not keep.
  'loweredStoredPlace',
  'loweredRules',
  'loweredTable',
  'loweredWritten',
  'loweredWrittenCheck',
  'loweredWrittenTable',
  // The lowered screens share the plain-Option and portable-text checks.
  'platform',
  'plainOption',
  'portable',
  'stateCopy',
  // 2026-12-18: the copy's built-in copiers and its marks, split out of `stateCopy` (the size limit).
  'stateCopyBuiltins',
  'stateCopyMarks',
  'stateCopyStop',
  'tableRowsCopy',
]

/**
 * Row 290 (#880): a loaded step's `State` and `Written` checks, run by the lowered runtime's checks
 * over the plain checks the definition carries (`interpreterLoad`'s `keptStage`), and each write's
 * null by `absenceWrite`'s hold. W12 item 76 replaces the interim loader and must add nothing here.
 */
const loadedChecking = [
  // 2026-12-21, 1d5ab4d8f, and 2026-12-22, c9866bc0b: as `loweredChecking`.
  'loweredKey',
  'loweredRefusal',
  'placeBefore',
  'absenceWrite',
  'effectOptions',
  // 2026-12-20: as `loweredChecking` (`5929e23a7`, `4c8a7684e`, `94e2a29a8`).
  'keyRow',
  'loweredBase',
  'loweredCopy',
  'loweredPlaces',
  // 2026-12-22: as `loweredChecking`.
  'loweredStoredPlace',
  'loweredTable',
  'loweredWritten',
  'stepWhy',
  'loweredWrittenCheck',
  'loweredWrittenTable',
  'pathRemove',
  'plainOption',
  'portable',
  'stateCopy',
  'stateCopyBuiltins',
  'storedPlace',
  'tableRowsCopy',
]

/**
 * 2026-12-21, ffac1de89: a value is run as a term only if this copy made it. `made` is the private
 * record that proves it, and `term` the tests that ask it: `isExpr` was cut out of `ops/core` and
 * the marks of a term out of `path`; a step asks it before it runs a guard or a write.
 */
const madeTerms = ['made', 'term']
// 2026-12-27, rows 296 and 307: what a page that evaluates a path keeps to read a value by its Schema.
const placeModules = [
  // What a path gives of a stored value, by the Schema of the place it ends at.
  'enterPlace',
  // A stored value read whole by the guide of its place.
  'readWhole',
  // The own fields of a record or a list, by the names a term gives them.
  'ownFields',
  // What a term's value is to a reader outside of terms: a custom operation, a caller.
  'openedFor',
  // A value read again as `value.as` says, of what the first read was made of.
  'ops/enteredAs',
]
// 2026-12-27, rows 296 and 307: what a page that builds a write keeps to refuse one that would lose a part.
const passedOnModules = [
  // Whether a place declares nothing, so that what it is given is kept as it was held.
  'declaresNothing',
  // Whether a value read at one place is stored at another as it is held there.
  'heldAlike',
  // The Schema a term's record was made by, which says how its fields are held.
  'madeBy',
  // The first part that a write from one place to another would lose.
  'ops/lostApart',
  // Whether a term may give null, which a place must then be able to hold.
  'ops/mayGive',
  // What a term picks its value from: the list of an element, the record of a field.
  'ops/pickedFrom',
  // The question whether a place may be given a term, as an operation's call asks it.
  'ops/storedAsk',
  // The author's node a rewritten one stands for, which a refusal names.
  'passes/origin',
]

/** 2026-12-22, row 305: what a page needs to make a node, since only a constructor does, of parts this copy made. */
const literalModules = [
  // Names a symbol a literal holds; cut out of `foldMade`, which a page of literals keeps none of.
  'relationSlots',
  // The one walk that checks a literal and copies it into the node; cut out of `ops/core`.
  'literalValue',
]

// Only constructors taking a caller's parts object need the generic parts reader.
// A literal uses only the literal arm of Node.key. Other nodes can name a foreign operation.
const madeNodes = [
  ...literalModules,
  // The record of the folds MetaKit made, which the constructor of a node over rows asks; cut out of `nodeTree`.
  'foldMade',
  'foreignNames',
  'nodeParts',
]

/** How a path says it is read: what holds a plan, takes a caller's, and knows a Schema a converting read keeps. */
const readPlans = ['keptSchemas', 'readPlan', 'readPlanTaken']

const madeOperators = [
  ...madeNodes,
  // Freezes and records a core operator where it is defined, for the constructor of a call to ask.
  'ops/coreOp',
]

// Every bundle profile limits literals to scalars. A loader never copies a literal tree.
const loadedOperators = madeOperators.filter(name => name !== 'literalValue')

/**
 * 2026-12-22, row 305: what a page that steps asks of its caller's options. What runs a custom
 * operation is on its implementation, so such a page no longer holds `ops/foreignCall`; "a step
 * that calls a custom operation" below holds a page that needs it to it.
 */
const readerOptions = [
  // Looks up the implementation of the custom operation a term calls, in a table MetaKit made.
  'implementationTable',
  // Reads `foreign` and `rewritePolicy` once, each an own property, before any of the term.
  'optionReads',
]

const askedOptions = [
  ...readerOptions,
  // Asks both for a step, whose refusal is an outcome.
  'stepForeign',
]

/** What evaluation asks of a value that enters a term, beside the walk each use lists. */
const entering = [
  // 2026-12-21, 12201f0b7: how an Option is opened, `heldIn` cut out of `heldRead`; `nodeText` asks it too.
  // 2026-12-21, 7a438e390: what a path with no Schema, an opaque body or an implementation gives is checked, and written in one form.
  'logicalDomain',
  // Its walk, cut out so a page's lowered step runs the same one, and where a page's plain Options stand.
  'logicalGuide',
  'logicalWalk',
  // 2026-12-23, row 305, both cut out of `nodeTree`: the element a fold's binder names, and the nodes a node holds.
  'foldScope',
  'nodeWalks',
]

// Row 307. Exact sizes with unordered set checks. Lowered pages check the list
// at use without importing the evaluator or its specialization code.
// Row 307. Exact sizes with stable nullish ordering and the shared Option check.
const uses: Record<string, Use> = {
  path: {
    source: `import * as Path from '@doeixd/metakit/path'
console.log(Path.segmentsOf(Path.of()))`,
    // 2026-12-13, row 244: `Path.format` lives in `pathStore`.
    // Path equality and hashing use only the path arm of the node key.
    modules: [
      ...madeTerms,
      ...readPlans,
      // Takes the segments and the Schema's AST of a path: what kind each is, read once, held as a copy.
      'nodeParts',
      // Tells an `Option` and a Schema's AST that Effect made from data that spells its key; a path is made of both.
      'effectValue',
      // Says whether that `Option` is a `Some` or a `None`, for every reader; `plainOption` holds its answers.
      'loweredOption',
      'plainOption',
      // 2026-12-21, ffac1de89: `made` keeps its record by the functions captured at load.
      'platform',
      'nodeKey',
      'nodeOps',
      'nodeTree',
      'path',
      'pathRoot',
      'pathStore',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'objectNumber',
    ],
    // 18,336 / 26,779 on 2026-12-07, plus 2%: expr3 `nodeKey`/`path` (`76a8ee9bb`).
    // 18,907 in Rolldown on 2026-12-07, plus 2%: #746 (`545082423`) and W12 item 21 (`51b7d208b`); the refusal of a fold outside the kernel runs in every evaluating page.
    // 27,605 in esbuild on 2026-12-11, plus 2%: the fold record `Node.key` reads (expression soundness round 4 H1, #756); it lives beside `unknownFold`, which the key runs, so no page that keys a node drops it.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 19,573 in Rolldown, plus 1%.
    // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); measured 19,872 in Rolldown / 28,370 in esbuild (19,644 / 28,132 at ee2e1b334), plus 0.5%.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    ceilings: { rolldown: 21_476, esbuild: 22_883 },
  },
  literal: {
    source: `import * as Expr from '@doeixd/metakit/expr'
console.log(Expr.lit(1))`,
    // 2026-12-21, #887: as `path` (`absent`).
    // 2026-12-21, row 296 step 2: `portable`, the one rule of well-formed text (#899), by which a
    // literal refuses two keys that are one key in a store (`ops/core`). Work the page must do.
    modules: [
      ...madeTerms,
      ...literalModules,
      // Tells `literalValue` a value it may copy from an instance it holds as it is.
      'stateCopyMarks',
      // 2026-12-21, ffac1de89: `made` keeps its record by the functions captured at load.
      'platform',
      'absent',
      'exprTerms',
      'nodeKey',
      'nodeOps',
      'nodeTree',
      'ops/core',
      'termPrototype',
      'portable',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'copyMarks',
      'effectValue',
      'foldMade',
      'foreignNames',
      'keptSchemas',
      'loweredOption',
      'objectNumber',
      'plainOption',
    ],
    // 16,148 in Rolldown on 2026-12-07, plus 2%: sixth footprint soundness pass H3/H6 (`path` root anchor and `nodeKey` Absent key).
    // 17,641 / 26,068 on 2026-12-07, plus 2%: #746 (`545082423`) and W12 item 21 (`51b7d208b`); the refusal of a fold outside the kernel runs in every evaluating page.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 18,144 in Rolldown / 26,674 in esbuild, plus 1%.
    // 2026-12-18: a literal holding an expression is refused naming `Rec.make` (`83be64720`), found in the one walk that checks the domain (`ops/core`); measured 18,354 in Rolldown, plus 1%.
    // 2026-12-23, row 307, measured without margin. The literal arm of nodeKey now suffices. Neither bundler retains foreignNames.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    ceilings: { rolldown: 21_386, esbuild: 22_710 },
  },
  compare: {
    source: `import * as Expr from '@doeixd/metakit/expr'
import * as Ord from '@doeixd/metakit/ord'
console.log(Expr.eval(Ord.gte(Expr.lit(3), 2), {}))`,
    modules: [
      'directHeld',
      'valueEquality',
      'readDeclared',
      'termText',
      ...readerOptions,
      ...madeTerms,
      ...madeOperators,
      ...entering,
      // 2026-12-21, 7a438e390, and 2026-12-22, 07943631f: a value is a keyed list only if this copy made it, and `HeldListId` was cut out of `nodeOps`.
      'loweredTable',
      // 2026-12-21, #887: as `path` (`absent`).
      'absent',
      'exprRead',
      'exprTerms',
      'heldRead',
      // 2026-12-22: tells a value Effect made from data that spells its key, for every reader; no page has a predicate of Effect's for it.
      'effectValue',
      'loweredOption',
      'nodeKey',
      // 2026-12-22: `heldOption` is cut out of `nodeOps`, as in every list below that evaluates.
      'nodeOps',
      'nodeOrder',
      'textOrder',
      'nodeText',
      'nodeTree',
      'ops/core',
      'termPrototype',
      'ifArm',
      'ops/eval',
      'ops/operands',
      'pathRead',
      'ops/format',
      'ops/ord',
      'pathStore',
      // 2026-12-20: the equality kernel's plain-Option rule (`plainOption`, `4c8a7684e`) and the text-portability leaf it asks (`portable`, `94e2a29a8`).
      'plainOption',
      'portable',
      // 2026-12-18, 545566abb: the one copy walk both the copy and `readOnce` build on.
      'copyWalk',
      'arrayLayout',
      // 2026-12-18: 137228bd3 (`readOnce`, `loweredOption`) and the `stateCopy` split.
      'platform',
      'readOnce',
      'stateCopyMarks',
      'stateCopyStop',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'copyMarks',
      'heldPlace',
      'heldText',
      'keptSchemas',
      'objectNumber',
      'ops/foreignArgument',
      'ops/matchArm',
      'ops/rowResult',
      'placeReading',
      'termValue',
      'recordFields',
      'unheld',
      ...placeModules,
      // 2026-12-27, row 307. The Schema a term's record was made by, which says how its fields are held.
      'madeBy',
    ],
    // 23,201 / 31,755 on 2026-12-06, plus 2%: `7fea1e6fd`/`c2d62c205`/`45cc248f1` (`nodeText` held-value boundary and expr core fixes).
    // 26,134 / 34,775 on 2026-12-07, plus 2%: expr3 H1 (`a72d5d4d5`: `nodeText` Option canonical order & recursive equality).
    // 26,916 / 35,629 on 2026-12-11, plus 2%: the fold record `Node.key` reads (expression soundness round 4 H1, #756).
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 28,024 in Rolldown / 36,746 in esbuild, plus 1%.
    // 2026-12-14: correlated body reads (`d18708f4d`); measured 29,098 in Rolldown / 37,888 in esbuild, plus 2%.
    // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 35,956 in Rolldown / 45,088 in esbuild, plus 0.5%.
    // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 37,284 in Rolldown / 46,439 in esbuild (35,956 / 45,088 at ee2e1b334), plus 0.5%.
    // 2026-12-23, row 307, measured without margin. ops/eval reads caller data through logicalDomain and authenticates foreign implementations through implementationTable.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    // 2026-12-28, row 307. Equality uses a private copy of each whole operand.
    ceilings: { rolldown: 71_043, esbuild: 73_201 },
  },
  step: {
    source: `import { Schema } from 'effect'
import * as Eq from '@doeixd/metakit/eq'
import * as Num from '@doeixd/metakit/num'
import * as Transition from '@doeixd/metakit/transition'
const State = Schema.Struct({ count: Schema.Int, last: Schema.Int, status: Schema.String })
const Add = Transition.make({
  state: State,
  input: Schema.Struct({ by: Schema.Int }),
  when: ({ state }) => Eq.is(state.status, 'open'),
  apply: ({ state, input }) => [
    Transition.set(state.count, Num.add(state.count, input.by)),
    Transition.set(state.last, input.by),
  ],
})
console.log(Transition.step(Add, { count: 0, last: 0, status: 'open' }, { by: 1 }))`,
    modules: [
      'directHeld',
      'unopposed',
      'valueEquality',
      'readDeclared',
      'termText',
      'listEdit',
      'placeEmit',
      'transitionEmit',
      ...madeTerms,
      ...readPlans,
      ...madeOperators,
      ...entering,
      ...wholeChecking,
      'absenceShape',
      'schemaUnion',
      'absent',
      'checkOf',
      'flatChecks',
      'heldRead',
      'intCheck',
      'nodeKey',
      'heldOption',
      'nodeOps',
      'nodeOrder',
      'textOrder',
      'nodeReads',
      'nodeText',
      'nodeTree',
      'ops/arith',
      'ops/core',
      'termPrototype',
      'ops/eq',
      'ifArm',
      'ops/eval',
      'ops/operands',
      'pathRead',
      ...askedOptions,
      'ops/format',
      'ops/nonFinite',
      'ops/num',
      'path',
      'pathRoot',
      'optionAmbiguity',
      // Row 307, 2026-12-25: whether a named field says all that the record beside it does (#896).
      'placeEntails',
      'checkIdentity',
      'pathSchema',
      'placeIntersection',
      'collectionOrigin',
      'pathSchemaLists',
      'pathSegments',
      'pathStore',
      'schemaAdmits',
      'schemaNumericChecks',
      'transitionAssemble',
      'transitionEntries',
      'transitionMake',
      'transitionRecorded',
      // 2026-12-22: the one question whether this copy made a transition, which every reader asks.
      'transitionMade',
      // The same day: the keys a struct declares, as a sealed hold plan carries them: no `Set`, which a freeze leaves open.
      'holdPlanParts',
      // 2026-12-23: how two members of a union hold a value is compared as data; the Schemas a definition takes are settled in one place.
      'sameData',
      'schemaOwn',
      'transitionRun',
      'transitionShape',
      'transitionStep',
      // 2026-12-22: a value may owe several checks, a list every reader asks through one leaf.
      'acceptedBy',
      'valueCheck',
      'variantTags',
      'variantWrite',
      'writeHoldRun',
      'writeHolds',
      'writeHoldsOf',
      'writeStepChecks',
      'writeStepOrder',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'absence',
      'chainItems',
      'classFields',
      'collapsedAbsence',
      'collapsedWithin',
      'copyMarks',
      'decodedBy',
      'fieldNames',
      'heldKind',
      'heldPlace',
      'heldText',
      'listElement',
      'listItems',
      'literalWhole',
      'logicalSchema',
      'loweredBase',
      'loweredRefusal',
      'loweredSets',
      'memberName',
      'nodeListAst',
      'objectNumber',
      'ops/arrOps',
      'ops/beside',
      'ops/foreignArgument',
      'ops/matchArm',
      'ops/passedOn',
      'ops/recMake',
      'ops/rowResult',
      'ops/shapes',
      'ops/termAst',
      'ops/waits',
      'ops/writtenBeside',
      'pathReadOf',
      'placeChoice',
      'unionProjection',
      'memoized',
      'placeGuide',
      'placeParts',
      'placeReaders',
      'placeReading',
      'termValue',
      'placeSeen',
      'readBySchema',
      'readText',
      'recordFields',
      'schemaAt',
      'schemaJoin',
      'setElement',
      'stateCopyClass',
      'stateCopyFields',
      'storeChoice',
      'unheld',
      'valueAdmits',
      'wholeWalk',
      'writeHoldsChoice',
      ...placeModules,
      ...passedOnModules,
      // 2026-12-27, row 307. What the Schemas of the two sides of a comparison say of it, out of `ops/beside`.
      'ops/compared',
    ],
    // 102,533 / 366,376 on 2026-12-04 (after Check and Rule became tagged unions), plus 2%: a page that builds its definition now also reads
    // the input check and each write's variant record from the Schemas (`checkOf`,
    // `transitionAssemble`), which `stepAlone` leaves out (W12 item 41 i).
    // 106,062 in Rolldown on 2026-12-05, plus 2%: a write's keyed-list record (W12 item 44).
    // 104,543 / 369,005 later on 2026-12-05: the keyed-list write check travels with `Arr.keyed`'s
    // declaration (W12 item 44), so this use, which has no keyed list, keeps none of it. Rolldown
    // lowered to that plus 2%; esbuild's ceiling was already lower.
    // 108,206 in Rolldown on 2026-12-06, plus 2%: `cdd8bb7d1` (`variantWrite`) and expr core fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
    // 120,506 / 386,094 on 2026-12-07 (Brotli 35,497 / 108,885), plus 2%: unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`)
    // compiles `Option`/`Record`/`Union`/`Tuple` holds in `transitionAssemble` without `keyedList`, `keyCodec`,
    // `setModules`, or `writeHoldsCodec`.
    // 123,341 in Rolldown on 2026-12-07, plus 2%: #746 (`545082423`) and W12 item 21 (`51b7d208b`); the refusal of a fold outside the kernel runs in every evaluating page.
    // 133,719 / 405,291 on 2026-12-12, plus 2%: the step's whole check of the state it leaves.
    // 137,290 in Rolldown on 2026-12-13, plus 0.3%: the `Written` stage checks what a step changed (row 229: its plan, certifier and memo in `wholeCheck`, the keyed declarations in `keySelection`), measured as this change alone.
    // 137,850 in Rolldown on 2026-12-13, plus 0.3%: row 230, a step freezes what its check reads and trusts only what is frozen in depth (`stepCheck`).
    // Rolldown 140,619 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
    // esbuild 413,731 on 2026-12-13, plus 0.3%: row 239, a check reads a state that cannot change while it is read (`seal`, `sealedCheck`).
    // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 146,398 / 418,313, plus 1%.
    // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`); measured 148,526 / 425,284, plus 1%.
    // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 151,873 in Rolldown, plus 1%.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 155,443 in Rolldown / 432,428 in esbuild, plus 1%.
    // 2026-12-14, row 247: `schemaFreeze` and the `State` stage; measured 157,271 in Rolldown, plus 1%.
    // 2026-12-14: check identity rebuild (`schemaRebuild`, #770) and least failing place (#769); measured 197,908 in Rolldown / 482,269 in esbuild, plus 2%.
    // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 202,337 in Rolldown, plus 0.5%.
    // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 206,778 in Rolldown / 491,563 in esbuild (202,358 / 486,954 at ee2e1b334), plus 0.5%.
    // 2026-12-20: a step keeps a write's absence form and hold (`absenceWrite`, `pathRemove`, `absence`; `e65b66f06`), the plain-Option rule (`plainOption`, `4c8a7684e`), the portable-text leaf (`portable`, `94e2a29a8`) and the whole check's walkable-place test (`wholeCheckWalkable`, `29496b1b5`); measured 209,844 in Rolldown / 494,717 in esbuild on a clean export of `29496b1b5`, plus 0.5%.
    // 2026-12-20: `typeAdmits` in place of `Schema.is` at a union holding an `Option` beside other members (see `./path`); measured 212,043 in Rolldown / 497,291 in esbuild on a clean export, plus 0.5%.
    // 2026-12-23, row 307, Rolldown measured without margin. transitionRecorded preserves write obligations and stepCheck checks held inputs and results.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    ceilings: { rolldown: 311_995, esbuild: 539_242 },
  },
  counter: {
    source: `import { Schema } from 'effect'
import * as Num from '@doeixd/metakit/num'
import * as Transition from '@doeixd/metakit/transition'
const Counter = Schema.Struct({ count: Schema.Int })
const Increment = Transition.make({
  state: Counter,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
})
console.log(Transition.step(Increment, { count: 0 }, {}))`,
    modules: [
      'directHeld',
      'unopposed',
      'valueEquality',
      'readDeclared',
      'termText',
      'listEdit',
      'placeEmit',
      'transitionEmit',
      ...madeTerms,
      ...readPlans,
      ...madeOperators,
      ...entering,
      ...wholeChecking,
      'absenceShape',
      'schemaUnion',
      'absent',
      'checkOf',
      'flatChecks',
      'heldRead',
      'intCheck',
      'nodeKey',
      'heldOption',
      'nodeOps',
      'nodeOrder',
      'textOrder',
      'nodeReads',
      'nodeText',
      'nodeTree',
      'ops/arith',
      'ops/core',
      'termPrototype',
      'ifArm',
      'ops/eval',
      'ops/operands',
      'pathRead',
      ...askedOptions,
      'ops/format',
      'ops/nonFinite',
      'ops/num',
      'path',
      'pathRoot',
      'optionAmbiguity',
      // Row 307, 2026-12-25: whether a named field says all that the record beside it does (#896).
      'placeEntails',
      'checkIdentity',
      'pathSchema',
      'placeIntersection',
      'collectionOrigin',
      'pathSchemaLists',
      'pathSegments',
      'pathStore',
      'schemaAdmits',
      'schemaNumericChecks',
      'transitionAssemble',
      'transitionEntries',
      'transitionMake',
      'transitionRecorded',
      // 2026-12-22: the one question whether this copy made a transition, which every reader asks.
      'transitionMade',
      // The same day: the keys a struct declares, as a sealed hold plan carries them: no `Set`, which a freeze leaves open.
      'holdPlanParts',
      // 2026-12-23: how two members of a union hold a value is compared as data; the Schemas a definition takes are settled in one place.
      'sameData',
      'schemaOwn',
      'transitionRun',
      'transitionShape',
      'transitionStep',
      // 2026-12-22: a value may owe several checks, a list every reader asks through one leaf.
      'acceptedBy',
      'valueCheck',
      'variantTags',
      'variantWrite',
      'writeHoldRun',
      'writeHolds',
      'writeHoldsOf',
      'writeStepChecks',
      'writeStepOrder',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'absence',
      'chainItems',
      'classFields',
      'collapsedAbsence',
      'collapsedWithin',
      'copyMarks',
      'decodedBy',
      'fieldNames',
      'heldKind',
      'heldPlace',
      'heldText',
      'listElement',
      'listItems',
      'literalWhole',
      'logicalSchema',
      'loweredBase',
      'loweredRefusal',
      'loweredSets',
      'memberName',
      'nodeListAst',
      'objectNumber',
      'ops/arrOps',
      'ops/beside',
      'ops/foreignArgument',
      'ops/matchArm',
      'ops/passedOn',
      'ops/recMake',
      'ops/rowResult',
      'ops/shapes',
      'ops/termAst',
      'ops/waits',
      'ops/writtenBeside',
      'pathReadOf',
      'placeChoice',
      'unionProjection',
      'memoized',
      'placeGuide',
      'placeParts',
      'placeReaders',
      'placeReading',
      'termValue',
      'placeSeen',
      'readBySchema',
      'readText',
      'recordFields',
      'schemaAt',
      'schemaJoin',
      'setElement',
      'stateCopyClass',
      'stateCopyFields',
      'storeChoice',
      'unheld',
      'valueAdmits',
      'wholeWalk',
      'writeHoldsChoice',
      ...placeModules,
      ...passedOnModules,
    ],
    // 102,624 / 366,620 on 2026-12-05, plus 2%: W12 item 41 (g)'s counter, its definition built
    // in the page (95,425 in Rolldown at its first number, before the step's records).
    // 104,999 in Rolldown on 2026-12-05, plus 2%: a write's keyed-list record (W12 item 44).
    // 103,480 / 367,873 later on 2026-12-05: no keyed-list write check (W12 item 44); Rolldown plus 2%.
    // 107,056 in Rolldown on 2026-12-06, plus 2%: `cdd8bb7d1` (`variantWrite`) and expr core fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
    // 119,357 / 384,874 on 2026-12-07 (Brotli 35,256 / 108,648), plus 2%: unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`) in `transitionAssemble` (without `writeHoldsCodec`).
    // 121,769 in Rolldown on 2026-12-07, plus 2%: sixth footprint soundness pass H3/H5/H6 (`path` root anchor, `absenceOf.omitsNull`, `nodeKey` Absent key).
    // 132,570 / 404,071 on 2026-12-12, plus 2%: the step's whole check of the state it leaves
    // (in esbuild, of +14,401: `wholeCheck` 4,928, `wholeCheckPath` 1,586, the stage in
    // `transitionStep` 1,813, Effect's parser with its `Cause` and `Exit` about 5,100).
    // 136,141 in Rolldown on 2026-12-13, plus 0.3%: the `Written` stage checks what a step changed (row 229: its plan, certifier and memo in `wholeCheck`, the keyed declarations in `keySelection`), measured as this change alone.
    // 136,701 in Rolldown on 2026-12-13, plus 0.3%: row 230, a step freezes what its check reads and trusts only what is frozen in depth (`stepCheck`).
    // Rolldown 139,470 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
    // esbuild 412,511 on 2026-12-13, plus 0.3%: row 239, as `step`.
    // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 145,249 / 417,093, plus 1%.
    // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`); measured 147,377 / 424,064, plus 1%.
    // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 150,724 in Rolldown, plus 1%.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 154,294 in Rolldown / 431,200 in esbuild, plus 1%.
    // 2026-12-14, row 247: `schemaFreeze` and the `State` stage; measured 156,122 in Rolldown, plus 1%.
    // 2026-12-14: check identity rebuild (`schemaRebuild`, #770) and least failing place (#769); measured 196,767 in Rolldown / 481,043 in esbuild, plus 2%.
    // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 201,197 in Rolldown, plus 0.5%.
    // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 203,451 in Rolldown / 488,150 in esbuild (201,218 / 485,726 at ee2e1b334), plus 0.5%.
    // 2026-12-20: a step keeps a write's absence form and hold (`absenceWrite`, `pathRemove`, `absence`; `e65b66f06`), the plain-Option rule (`plainOption`, `4c8a7684e`), the portable-text leaf (`portable`, `94e2a29a8`) and the whole check's walkable-place test (`wholeCheckWalkable`, `29496b1b5`); measured 206,865 in Rolldown / 491,650 in esbuild on a clean export of `29496b1b5`, plus 0.5%.
    // 2026-12-20: as `step` (`typeAdmits`); measured 209,063 in Rolldown / 494,224 in esbuild on a clean export, plus 0.5%.
    // 2026-12-23, row 307, Rolldown measured without margin. stepCheck checks the state and transitionRecorded preserves write obligations even with one numeric field.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    ceilings: { rolldown: 307_194, esbuild: 534_296 },
  },
  cart: {
    source: `import { Schema } from 'effect'
import * as Eq from '@doeixd/metakit/eq'
import * as Transition from '@doeixd/metakit/transition'
const Item = Schema.Struct({
  id: Schema.String,
  sku: Schema.String,
  qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 })),
})
const Cart = Schema.Struct({
  items: Schema.Array(Item),
  checkout: Schema.Struct({ step: Schema.Literals(['idle', 'paying']) }),
})
const AddItem = Transition.make({
  state: Cart,
  input: Item,
  when: ({ state }) => Eq.is(state.checkout.step, 'idle'),
  apply: ({ state, input }) => [Transition.insert(state.items, input)],
})
console.log(Transition.step(AddItem, { items: [], checkout: { step: 'idle' } }, { id: 'a', sku: 'x', qty: 1 }))`,
    modules: [
      'directHeld',
      'unopposed',
      'valueEquality',
      'readDeclared',
      'termText',
      'listEdit',
      'placeEmit',
      'transitionEmit',
      ...madeTerms,
      ...readPlans,
      ...madeOperators,
      ...entering,
      ...wholeChecking,
      'absenceShape',
      'schemaUnion',
      'absent',
      'checkOf',
      'fieldSelector',
      'flatChecks',
      'heldRead',
      'intCheck',
      'nodeKey',
      'nodeListAst',
      'heldOption',
      'nodeOps',
      'nodeOrder',
      'textOrder',
      'nodeReads',
      'nodeText',
      'nodeTree',
      'ops/arr',
      'ops/arrKeyed',
      'ops/arrOps',
      'ops/bool',
      'ops/core',
      'termPrototype',
      'ops/eq',
      'ifArm',
      'machineEachRow',
      'readRowField',
      'ops/eval',
      'ops/operands',
      'pathRead',
      'ops/foldLaws',
      'ops/folds',
      ...askedOptions,
      'ops/format',
      'ops/partialRows',
      'ops/rowResult',
      'ops/rows',
      'ops/tupleBody',
      // 2026-12-26: what a fold in a residual still waits on, a leaf `ops/partialRows`, `ops/judge`
      // and `machineEachFold` ask.
      'ops/waits',
      'path',
      'pathRoot',
      'optionAmbiguity',
      // Row 307, 2026-12-25: whether a named field says all that the record beside it does (#896).
      'placeEntails',
      'checkIdentity',
      'pathSchema',
      'placeIntersection',
      'collectionOrigin',
      'keyDeclaration',
      'pathSchemaLists',
      'pathSegments',
      'pathStore',
      // 2026-12-18: an insert reads the element's key from a `rec.make`; `transitionLists` held a private copy of this reader until `74414ea49`.
      'recordFields',
      'schemaAdmits',
      // 2026-12-18, 59be85765: a conditional's Schema is the union of its branches (`schemaJoin`).
      'schemaJoin',
      'schemaNumericChecks',
      'transitionAssemble',
      'transitionLists',
      'transitionEntries',
      'transitionMake',
      'transitionRecorded',
      // 2026-12-22: the one question whether this copy made a transition, which every reader asks.
      'transitionMade',
      // The same day: the keys a struct declares, as a sealed hold plan carries them: no `Set`, which a freeze leaves open.
      'holdPlanParts',
      // 2026-12-23: how two members of a union hold a value is compared as data; the Schemas a definition takes are settled in one place.
      'sameData',
      'schemaOwn',
      'transitionRun',
      'transitionShape',
      'transitionStep',
      // 2026-12-22: a value may owe several checks, a list every reader asks through one leaf.
      'acceptedBy',
      'valueCheck',
      'variantTags',
      'variantWrite',
      'writeHoldRun',
      'writeHolds',
      'writeHoldsOf',
      'writeStepChecks',
      'writeStepOrder',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'absence',
      'chainItems',
      'classFields',
      'collapsedAbsence',
      'collapsedWithin',
      'copyMarks',
      'decodedBy',
      'fieldNames',
      'heldKind',
      'heldPlace',
      'heldText',
      'listElement',
      'listItems',
      'literalWhole',
      'logicalSchema',
      'loweredBase',
      'loweredRefusal',
      'loweredSets',
      'memberName',
      'objectNumber',
      'ops/beside',
      'ops/foreignArgument',
      'ops/matchArm',
      'ops/passedOn',
      'ops/rec',
      'ops/recMake',
      'ops/shapes',
      'ops/termAst',
      'ops/writtenBeside',
      'pathReadOf',
      'placeChoice',
      'unionProjection',
      'memoized',
      'placeGuide',
      'placeParts',
      'placeReaders',
      'placeReading',
      'termValue',
      'placeSeen',
      'readBySchema',
      'readText',
      'schemaAt',
      'schemaInside',
      'setElement',
      'stateCopyClass',
      'stateCopyFields',
      'storeChoice',
      'transitionElement',
      'unheld',
      'valueAdmits',
      'wholeWalk',
      'writeHoldsChoice',
      ...placeModules,
      ...passedOnModules,
      // 2026-12-27, row 307. What the Schemas of the two sides of a comparison say of it, out of `ops/beside`.
      'ops/compared',
    ],
    // 113,076 / 374,931 on 2026-12-05, plus 2%: W12 item 41 (g)'s cart `AddItem` shape, its
    // definition built in the page (105,403 in Rolldown at its first number).
    // 118,891 in Rolldown on 2026-12-06, plus 2%: `cdd8bb7d1` (`variantWrite`) and expr core fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
    // 133,334 / 397,162 on 2026-12-07 (Brotli 39,183 / 112,157), plus 2%: unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`) in `transitionAssemble` (without `writeHoldsCodec`).
    // 136,279 in Rolldown on 2026-12-07, plus 2%: #746 (`545082423`) and W12 item 21 (`51b7d208b`); the refusal of a fold outside the kernel runs in every evaluating page.
    // 147,766 / 417,642 on 2026-12-12, plus 2%: the step's whole check of the state it leaves.
    // 151,338 in Rolldown on 2026-12-13, plus 0.3%: the `Written` stage checks what a step changed (row 229: its plan, certifier and memo in `wholeCheck`, the keyed declarations in `keySelection`), measured as this change alone.
    // 151,899 in Rolldown on 2026-12-13, plus 0.3%: row 230, a step freezes what its check reads and trusts only what is frozen in depth (`stepCheck`).
    // Rolldown 154,667 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
    // esbuild 426,084 on 2026-12-13, plus 0.3%: row 239, as `step`.
    // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 160,448 / 430,666, plus 1%.
    // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`); measured 162,460 / 437,637, plus 1%.
    // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 165,810 in Rolldown, plus 1%.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 169,428 in Rolldown / 444,928 in esbuild, plus 1%.
    // 2026-12-14, row 247: `schemaFreeze` and the `State` stage; measured 171,255 in Rolldown, plus 1%.
    // 2026-12-14: check identity rebuild (`schemaRebuild`, #770) and least failing place (#769); measured 209,986 in Rolldown / 495,201 in esbuild, plus 2%.
    // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 215,771 in Rolldown, plus 0.5%.
    // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 226,575 in Rolldown / 512,951 in esbuild (215,792 / 501,266 at ee2e1b334), plus 0.5%.
    // 2026-12-20: a step keeps a write's absence form and hold (`absenceWrite`, `pathRemove`, `absence`; `e65b66f06`), the plain-Option rule (`plainOption`, `4c8a7684e`), the portable-text leaf (`portable`, `94e2a29a8`) and the whole check's walkable-place test (`wholeCheckWalkable`, `29496b1b5`); measured 229,696 in Rolldown / 516,086 in esbuild on a clean export of `29496b1b5`, plus 0.5%.
    // 2026-12-20: as `step` (`typeAdmits`); measured 231,894 in Rolldown on a clean export, plus 0.5%.
    // 2026-12-23, row 307, Rolldown measured without margin. transitionLists and recordFields check inserted rows. writeHoldRun restores the stored form.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    ceilings: { rolldown: 325_444, esbuild: 553_040 },
  },
  // The step alone: the definition is handed in from outside the bundle, as a trusted loader
  // will hand it, so the page holds the step's own code and none of the building.
  stepAlone: {
    source: `import * as Transition from '@doeixd/metakit/transition'
console.log(Transition.step(globalThis.definition, { count: 0 }, { by: 1 }))`,
    modules: [
      'directHeld',
      'valueEquality',
      'readDeclared',
      'termText',
      'listEdit',
      'placeEmit',
      'transitionEmit',
      // The logical domain admits symbol keys only for relation slots.
      'readPlan',
      'relationSlots',
      // The step checks both the definition and the terms it evaluates.
      'made',
      'term',
      // As in `madeNodes`; this page makes no node.
      'foreignNames',
      ...entering,
      // 2026-12-21, 7a438e390, and 2026-12-22, 07943631f: a value is a keyed list only if this copy made it, and `HeldListId` was cut out of `nodeOps`.
      'loweredTable',
      ...stepping,
      // 2026-12-20: a write's absence form and hold (`absenceWrite`, `pathRemove`; `e65b66f06`), the plain-Option rule (`plainOption`, `4c8a7684e`), the portable-text leaf (`portable`, `94e2a29a8`) and the stage's stored place (`storedPlace`).
      'absenceWrite',
      'pathRemove',
      'plainOption',
      'portable',
      'storedPlace',
      // 2026-12-22, c9866bc0b: as `wholeChecking`.
      'placeBefore',
      'absent',
      'heldRead',
      // 2026-12-22: tells a value Effect made from data that spells its key, for every reader; no page has a predicate of Effect's for it.
      'effectValue',
      'loweredOption',
      'heldOption',
      'nodeOps',
      'nodeOrder',
      'textOrder',
      'nodeText',
      'nodeTree',
      'ifArm',
      'ops/eval',
      'ops/operands',
      'pathRead',
      ...askedOptions,
      'ops/format',
      'pathStore',
      // 2026-12-18, 545566abb: the one copy walk both the copy and `readOnce` build on.
      'copyWalk',
      'arrayLayout',
      // 2026-12-18: 137228bd3 (`readOnce`, `loweredOption`) and the `stateCopy` split.
      'readOnce',
      'stateCopyMarks',
      'stateCopyStop',
      'transitionRun',
      'transitionStep',
      // 2026-12-22: the one question whether this copy made a transition, which every reader asks.
      'transitionMade',
      // 2026-12-22: a value may owe several checks, a list every reader asks through one leaf.
      'acceptedBy',
      'valueCheck',
      'writeHoldRun',
      'writeStepChecks',
      'writeStepOrder',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'copyMarks',
      'foldMade',
      'heldPlace',
      'heldText',
      'keptSchemas',
      'listItems',
      'ops/foreignArgument',
      'ops/matchArm',
      'ops/rowResult',
      'placeReading',
      'termValue',
      'recordFields',
      'unheld',
      'valueAdmits',
      ...placeModules,
    ],
    // 25,498 / 33,484 on 2026-12-04 (after Check and Rule became tagged unions), plus 2%: the step reads its transition's records (`admits`,
    // each write's `variant`) and storage by segments (`pathStore`), and no Schema (W12 item 41 i).
    // Item 41's measurement of this shape before the records was 86,829 in Rolldown.
    // 26,061 in Rolldown on 2026-12-05: the step is `transitionStep`'s `stepWith`, handed
    // evaluation by `transitionRun` (W12 item 41 b); the ceiling is that plus 2%.
    // 34,540 in esbuild on 2026-12-05, plus 2%: the step holds a list by its key (W12 item 44).
    // 26,020 / 34,064 later on 2026-12-05, plus 2%: the step calls the hold a keyed list's
    // declaration carries, so it keeps no `writeHolds` (W12 item 44).
    // 2026-12-07: expr3 H1 (`a72d5d4d5`: `nodeText`) and `writeHoldRun` (isolated from `writeHolds`/`writeHoldsOf`).
    // 2026-12-12: +13 in Rolldown, the refusal of a list held in part (`ops/eval`, W12 item 42 (e)).
    // 32,073 / 40,378 on 2026-12-12, plus 2%: the step's whole check (W12 item 66) as far as a step
    // that keeps none reads it: the refusals `Invalid` and `Unavailable` with the place they name
    // (`storedPath`), `admission` and `whyOf`. The `Written` stage itself is built by assembly
    // (`writtenStage`), so this page does not carry it.
    // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 33,530 / 41,887, plus 1%.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 35,722 in Rolldown / 44,218 in esbuild, plus 1%.
    // 2026-12-14, row 246, row 245's frame removed; a throw during a check refused stays; measured 36,215 in Rolldown / 44,720 in esbuild, plus 1%.
    // 2026-12-14: least failing place (#769) and correlated body reads (`d18708f4d`); measured 37,587 in Rolldown / 46,245 in esbuild, plus 2%.
    // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 42,816 in Rolldown / 51,645 in esbuild, plus 0.5%.
    // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 44,143 in Rolldown / 52,996 in esbuild (42,816 / 51,645 at ee2e1b334), plus 0.5%.
    // 2026-12-20: a step keeps a write's absence form and hold (`absenceWrite`, `pathRemove`; `e65b66f06`), the plain-Option rule (`plainOption`, `4c8a7684e`), the portable-text leaf (`portable`, `94e2a29a8`) and the stage's stored place (`storedPlace`); measured 44,735 in Rolldown / 53,646 in esbuild on a clean export of `29496b1b5`, plus 0.5%.
    // 2026-12-23, row 307, measured without margin. ops/eval checks held values and implementationTable verifies implementations supplied at run time.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    // 2026-12-28, row 307. Equality uses a private copy of each whole operand.
    ceilings: { rolldown: 80_024, esbuild: 82_295 },
  },
  // A definition this build wrote (`loadables()` of `@doeixd/metakit/vite`, `writeLoaded`), loaded
  // with the two operators its table calls and stepped: the page holds no Schema, no decoder and
  // no other operator.
  load: {
    source: `import Add from './loaded.mjs'
import { step } from '@doeixd/metakit/transition'
console.log(step(Add, { count: 0, last: 0, status: 'open' }, { by: 1 }))`,
    modules: [
      'directHeld',
      'valueEquality',
      'readDeclared',
      'termText',
      'listEdit',
      'placeEmit',
      'transitionEmit',
      // The loader checks variant ancestry with literal path segments.
      'pathSegments',
      ...madeTerms,
      ...readPlans,
      // Reads the forms an artifact writes of a path into a plan.
      'wireRead',
      ...loadedOperators,
      ...entering,
      ...stepping,
      'absent',
      'artifactOpRef',
      // 2026-12-22: what a definition says that MetaKit writes in none is refused by its place, through one leaf.
      'malformed',
      'heldRead',
      'interpreterLoad',
      'nodeKey',
      // 2026-12-22: tells a value Effect made from data that spells its key, for every reader; no page has a predicate of Effect's for it.
      'effectValue',
      'loweredOption',
      'heldOption',
      'nodeOps',
      'nodeOrder',
      'textOrder',
      'nodeText',
      'nodeTree',
      'ops/arith',
      'termPrototype',
      'ops/eq',
      'ifArm',
      'ops/eval',
      'ops/operands',
      'pathRead',
      ...askedOptions,
      'ops/format',
      'ops/nonFinite',
      'pathStore',
      // 2026-12-18, 545566abb: the one copy walk both the copy and `readOnce` build on.
      'copyWalk',
      'arrayLayout',
      // 2026-12-18: 137228bd3 (`readOnce`, `loweredOption`) and the `stateCopy` split.
      'readOnce',
      'stateCopyMarks',
      'stateCopyStop',
      'transitionRecorded',
      // 2026-12-22: the one question whether this copy made a transition, which every reader asks.
      'transitionMade',
      // The same day: what a loaded step checks of its values, cut out of `interpreterLoad` (the size limit).
      'loadedStages',
      'transitionRun',
      'transitionStep',
      // 2026-12-22: a value may owe several checks, a list every reader asks through one leaf.
      'acceptedBy',
      // The same day: the loader's copying of a definition's checks, cut out of `interpreterLoad` (the size limit).
      'listedChecks',
      'valueCheck',
      'writeHoldRun',
      'writeStepChecks',
      'writeStepOrder',
      ...loadedChecking,
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'copyMarks',
      'heldPlace',
      'heldText',
      'listItems',
      'objectNumber',
      'ops/foreignArgument',
      'ops/matchArm',
      'ops/rowResult',
      'placeReading',
      'termValue',
      'recordFields',
      'unheld',
      'valueAdmits',
      ...placeModules,
    ],
    // 32,555 / 43,256 on 2026-12-05, plus 2%: `stepAlone`'s modules, the loader
    // (`interpreterLoad`, `transitionRecorded`), the two operators (`ops/eq`, `ops/arith` with
    // `ops/nonFinite`) and the definition itself, at most 1.5 kB of the bytes as JSON (W12 item 41 f).
    // 33,072 / 43,846 later that day, written by `loadables()` where it was written by hand.
    // 33,543 / 44,420 on 2026-12-05, plus 2%: the step holds a list by its key (W12 item 44).
    // 33,083 / 43,940 later on 2026-12-05, plus 2%: no `writeHolds` (W12 item 44).
    // 36,770 / 47,729 on 2026-12-07 (Brotli 11,670 / 15,225), plus 2%: expr3 H1 (`a72d5d4d5`: `nodeText`) and `writeHoldRun` (isolated from `writeHolds`/`writeHoldsOf`).
    // 37,781 / 48,795 on 2026-12-07, plus 2%: #746 (`545082423`) and W12 item 21 (`51b7d208b`); the refusal of a fold outside the kernel runs in every evaluating page.
    // 38,645 in Rolldown on 2026-12-11, plus 2%: compile-passes item D: the step walks one kernel order of its stages (`writeStepOrder`, `writeStepChecks`).
    // 2026-12-12: +71 in esbuild, the refusal of a list held in part (`ops/eval`, W12 item 42 (e)).
    // 39,878 / 51,095 on 2026-12-12, plus 2%: as `stepAlone`, the refusals of the step's whole check
    // (W12 item 66) without its `Written` stage (`writtenStage`), which a loaded step keeps none of.
    // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 41,344 / 52,612, plus 1%.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 43,591 in Rolldown / 54,942 in esbuild, plus 1%.
    // 2026-12-14, row 246, row 245's frame removed; a throw during a check refused stays; measured 44,078 in Rolldown, plus 1%.
    // 2026-12-14: least failing place (#769) and correlated body reads (`d18708f4d`); measured 45,821 in Rolldown / 57,340 in esbuild, plus 2%.
    // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 51,053 in Rolldown / 62,727 in esbuild, plus 0.5%.
    // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 54,667 in Rolldown / 66,344 in esbuild (51,053 / 62,727 at ee2e1b334), plus 0.5%.
    // 2026-12-20, row 290 (#880): a loaded step checks its start and its next state by the plain checks
    // the definition carries and holds each write's null by its place's absence (`loadedChecking`;
    // the largest, by Rolldown's rendered length: `loweredWrittenCheck` 8.3k, `loweredCopy` 7.1k,
    // `loweredWritten` 5.0k, `stateCopyBuiltins` 5.0k, `loweredPlaces` 4.1k, `loweredWrittenTable`
    // 3.1k, `loweredScreen` 2.5k, `loweredBase` 2.1k; and `interpreterLoad`'s adapter); the step-pipeline
    // note estimated 70,000 to 75,000; measured 77,222 in Rolldown / 89,146 in esbuild, plus 0.5%.
    // 2026-12-23, row 307, measured without margin. loadedStages and listedChecks validate recorded obligations. Only scalar literals reach interpreterLoad.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    // Row 307. Shared admission snapshots, measured without margin.
    ceilings: { rolldown: 124_858, esbuild: 127_782 },
  },
  // Gate G28 (W12 item 13): item 41 (g)'s counter loaded (`Interpreter.load`, by `loadables()`).
  // The cart cannot be loaded: its insert folds over the list, and the bundle profile holds no fold.
  counterLoaded: {
    source: `import Increment from './IncrementLoaded.mjs'
import { step } from '@doeixd/metakit/transition'
console.log(step(Increment, { count: 0 }, {}))`,
    modules: [
      'directHeld',
      'valueEquality',
      'readDeclared',
      'termText',
      'listEdit',
      'placeEmit',
      'transitionEmit',
      // The loader checks variant ancestry with literal path segments.
      'pathSegments',
      ...madeTerms,
      ...readPlans,
      // Reads the forms an artifact writes of a path into a plan.
      'wireRead',
      ...loadedOperators,
      ...entering,
      ...stepping,
      'absent',
      'artifactOpRef',
      // 2026-12-22: what a definition says that MetaKit writes in none is refused by its place, through one leaf.
      'malformed',
      'heldRead',
      'interpreterLoad',
      'nodeKey',
      // 2026-12-22: tells a value Effect made from data that spells its key, for every reader; no page has a predicate of Effect's for it.
      'effectValue',
      'loweredOption',
      'heldOption',
      'nodeOps',
      'nodeOrder',
      'textOrder',
      'nodeText',
      'nodeTree',
      'ops/arith',
      'termPrototype',
      'ifArm',
      'ops/eval',
      'ops/operands',
      'pathRead',
      ...askedOptions,
      'ops/format',
      'ops/nonFinite',
      'pathStore',
      // 2026-12-18, 545566abb: the one copy walk both the copy and `readOnce` build on.
      'copyWalk',
      'arrayLayout',
      // 2026-12-18: 137228bd3 (`readOnce`, `loweredOption`) and the `stateCopy` split.
      'readOnce',
      'stateCopyMarks',
      'stateCopyStop',
      'transitionRecorded',
      // 2026-12-22: the one question whether this copy made a transition, which every reader asks.
      'transitionMade',
      // The same day: what a loaded step checks of its values, cut out of `interpreterLoad` (the size limit).
      'loadedStages',
      'transitionRun',
      'transitionStep',
      // 2026-12-22: a value may owe several checks, a list every reader asks through one leaf.
      'acceptedBy',
      // The same day: the loader's copying of a definition's checks, cut out of `interpreterLoad` (the size limit).
      'listedChecks',
      'valueCheck',
      'writeHoldRun',
      'writeStepChecks',
      'writeStepOrder',
      ...loadedChecking,
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'copyMarks',
      'heldPlace',
      'heldText',
      'listItems',
      'objectNumber',
      'ops/foreignArgument',
      'ops/matchArm',
      'ops/rowResult',
      'placeReading',
      'termValue',
      'recordFields',
      'unheld',
      'valueAdmits',
      ...placeModules,
    ],
    // 31,515 / 42,298 on 2026-12-05 (Brotli 10,291 / 13,867), plus 2%.
    // 32,173 in Rolldown on 2026-12-06, plus 2%: expr core soundness fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
    // 35,208 / 46,100 on 2026-12-07 (Brotli 11,289 / 14,902), plus 2%: expr3 H1 (`a72d5d4d5`: `nodeText`) and `writeHoldRun` (isolated from `writeHolds`/`writeHoldsOf`).
    // 36,219 / 47,166 on 2026-12-07, plus 2%: #746 (`545082423`) and W12 item 21 (`51b7d208b`); the refusal of a fold outside the kernel runs in every evaluating page.
    // 37,083 in Rolldown on 2026-12-11, plus 2%: compile-passes item D: the step walks one kernel order of its stages (`writeStepOrder`, `writeStepChecks`).
    // 2026-12-12: +92 in esbuild, the refusal of a list held in part (`ops/eval`, W12 item 42 (e)).
    // 38,316 / 49,466 on 2026-12-12, plus 2%: as `stepAlone`, the refusals of the step's whole check
    // (W12 item 66) without its `Written` stage (`writtenStage`), which a loaded step keeps none of.
    // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 39,783 / 50,983, plus 1%.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 42,029 in Rolldown / 53,318 in esbuild, plus 1%.
    // 2026-12-14, row 246, row 245's frame removed; a throw during a check refused stays; measured 42,516 in Rolldown, plus 1%.
    // 2026-12-14: least failing place (#769) and correlated body reads (`d18708f4d`); measured 44,100 in Rolldown / 55,557 in esbuild, plus 2%.
    // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 49,332 in Rolldown / 60,951 in esbuild, plus 0.5%.
    // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 50,693 in Rolldown / 62,335 in esbuild (49,332 / 60,951 at ee2e1b334), plus 0.5%.
    // 2026-12-20, row 290 (#880): as `load` (`loadedChecking`); measured 73,099 in Rolldown / 84,986 in esbuild, plus 0.5%.
    // 2026-12-23, row 307, measured without margin. The counter uses the same loadedStages and listedChecks as load. It dropped literalValue too.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    // Row 307. Shared admission snapshots, measured without margin.
    ceilings: { rolldown: 121_983, esbuild: 124_900 },
  },
  // Gate G28: the counter and the cart lowered (`Compile.transition`, by `loadables()`): the page
  // holds the printed step and the runtime functions it calls, and no Effect.
  counterLowered: {
    source: `import Increment from './IncrementLowered.mjs'
console.log(Increment({ count: 0 }, {}))`,
    // 2026-12-20: a write's hold of a plan with no keyed list (`loweredHold`), apart from the keyed table.
    modules: [
      ...loweredChecking,
      'loweredBase',
      'loweredHold',
      'loweredScreen',
      'loweredOps',
      'loweredStep',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'copyMarks',
    ],
    // 2,156 / 2,249 on 2026-12-05 (Brotli 1,016 / 1,035), plus 2%: against 102,975 as it is.
    // 2,198 / 2,291 on 2026-12-07 (Brotli 1,025 / 1,055), plus 2%: expr3/footprint4 `loweredBase`/`loweredOps` (`3762c1cf2`, `76a8ee9bb`).
    // 7,145 / 7,319 on 2026-12-12, plus 2%: the lowered step checks the whole state it leaves
    // (`loweredWritten` and the rules it reads), which every lowered step runs.
    // 9,740 / 9,954 on 2026-12-13, plus 1%: row 230, the lowered check reads only what a step
    // changed, from parts it froze (`loweredWritten`'s verdict, `seal`); every lowered step runs it.
    // 11,976 / 12,231 on 2026-12-13, plus 1%: row 231, the check reads a keyed table by its module or
    // as plain data, and each row's key (`loweredWrittenTable`), whether the page holds one or not.
    // 12,417 / 12,675 on 2026-12-13, plus 1%: row 232, the check reads a `Key.by` key by its
    // declaration (`keyReader`, `madeByKeyBy`) and a node the table module made (`readMadeNode`).
    // 15,037 / 15,302 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
    // 15,807 / 16,079 on 2026-12-13, plus 1%: row 239, a check reads a state that cannot change while it is read (the seal remembers a Date's, a typed array's and a HashMap's contents; the walk refuses an inherited field, a Set's own property and a Redacted).
    // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 19,071 / 19,385, plus 1%.
    // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`); measured 20,802 / 21,130, plus 1%.
    // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 22,009 / 22,360, plus 1%.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 22,944 in Rolldown / 23,344 in esbuild, plus 1%.
    // 2026-12-14, row 244: the platform builds its lists by the captured `Array.prototype.toSpliced` (`listOf`, `splicedOf`), which made the lowered insert gate pass again; measured 23,608 in esbuild, plus 1%.
    // 2026-12-14, row 247: the lowered `State` stage (`copied`) and an Option opened only where a check declares one (`loweredPlaces`); measured 24,293 in Rolldown / 24,718 in esbuild, plus 1%.
    // 2026-12-14, row 250: a step reads its input and supplied values into a copy (`taken`), a machine its message and options through one reader (`dispatched`), and an unbound root's way to a place (`spineOf`); measured 25,227 / 25,654, plus 1%.
    // 2026-12-15: Compile/lowered H1–H8 soundness fixes; measured 28,505 / 28,963, plus 3%.
    // 2026-12-18: one Option recogniser read by descriptors, refusing an accessor (`e4dfce58e`); CI measured 29,433 / 29,922, plus 0.5%.
    // 2026-12-18: a compiled step reads an Effect Option through the host's copy guide, `admitsOption` and `copiedOption` (`ef9f20b4b`), and screens a Some(NaN) index (`979e0f3bb`, `298b51ea1`); CI measured 30,430 / 30,934, plus 0.5%.
    // 2026-12-18: the copy split into `copyWalk` (`545566abb`); measured 30,594 in Rolldown / 31,110 in esbuild, plus 0.5%.
    // 2026-12-19: the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 31,145 in Rolldown / 31,681 in esbuild (30,594 / 31,110 at ee2e1b334), plus 0.5%.
    // 2026-12-20, OPEN DEFECT, ceiling not raised: measured 45,107 in Rolldown / 45,754 in esbuild on a clean export of `29496b1b5` (brotli 14,287). Every write now prints `hold(value, plan, state, target)` with an absence plan (`e65b66f06`), so the page keeps `loweredRows` and the keyed table (`keyedIndex`, `keyedTable`, `keyedTree`) though it holds no keyed list; the "keeps no module of a keyed list" guard reports it. The fix is a `hold` for a plan with no keyed list that lives apart from `loweredRows`.
    // 2026-12-20, the defect above fixed: a write's plan with no keyed list is held by `hold` (`loweredHold`), and only a plan that holds one calls `holdKeyed` (`loweredRows` and the table); what stays is the hold of each write's absence (`e65b66f06`, row 288) and the screens' leaves (`keyRow`, `plainOption`, `portable`: `5929e23a7`, `4c8a7684e`, `94e2a29a8`); measured 34,275 in Rolldown / 34,875 in esbuild (45,107 / 45,754 before; brotli 10,884) on a clean export, plus 0.5%.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    // 2026-12-27, row 307. Shared table copying and refusal of partial lists, measured without margin.
    // Row 307. Shared admission snapshots, measured without margin.
    ceilings: { rolldown: 34_877, esbuild: 35_582 },
  },
  cartLowered: {
    source: `import AddItem from './AddItemLowered.mjs'
console.log(AddItem({ items: [], checkout: { step: 'idle' } }, { id: 'a', sku: 'x', qty: 1 }))`,
    modules: [
      'valueEquality',
      'termText',
      ...loweredChecking,
      'loweredBase',
      'loweredHold',
      'loweredScreen',
      'loweredOps',
      'loweredRows',
      'loweredStep',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'copyMarks',
      'listItems',
      'loweredFields',
      'relationSlots',
    ],
    // 4,271 / 4,406 on 2026-12-05 (Brotli 1,713 / 1,771), plus 2%: against 113,254 as it is.
    // 4,318 / 4,478 on 2026-12-07 (Brotli 1,727 / 1,788), plus 2%: expr3 H12 `loweredRows` (`76a8ee9bb`).
    // 9,915 / 10,164 on 2026-12-12, plus 2%: the lowered step checks the whole state it leaves.
    // 12,516 / 12,796 on 2026-12-13, plus 1%: row 230, as `counterLowered`.
    // 14,155 / 14,469 on 2026-12-13, plus 1%: row 231, as `counterLowered`.
    // 14,597 / 14,918 on 2026-12-13, plus 1%: row 232, as `counterLowered`.
    // 17,221 / 17,540 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
    // 17,991 / 18,316 on 2026-12-13, plus 1%: row 239, as `counterLowered`.
    // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 21,255 / 21,627, plus 1%.
    // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`); measured 22,990 / 23,372, plus 1%.
    // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 24,200 / 24,610, plus 1%.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 25,175 in Rolldown / 25,635 in esbuild, plus 1%.
    // 2026-12-14, row 246, row 245's frame removed; a throw during a check refused stays; measured 25,901 in esbuild, plus 1%.
    // 2026-12-14, row 247: as `counterLowered`; measured 26,520 / 27,007, plus 1%.
    // 2026-12-14, row 250: as `counterLowered`; measured 27,454 / 27,943, plus 1%.
    // 2026-12-15: Compile/lowered H1–H8 soundness fixes; measured 30,267 / 30,774, plus 3%.
    // 2026-12-18: as `counterLowered` (`e4dfce58e`); CI measured esbuild 31,733, plus 0.5%.
    // 2026-12-18: as `counterLowered` (`ef9f20b4b`); CI measured 31,991 / 32,541, plus 0.5%.
    // 2026-12-18: the copy split into `copyWalk` (`545566abb`); measured 32,155 in Rolldown / 32,721 in esbuild, plus 0.5%.
    // 2026-12-19: the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 32,706 in Rolldown / 33,292 in esbuild (32,155 / 32,721 at ee2e1b334), plus 0.5%.
    // 2026-12-20, OPEN DEFECT, ceiling not raised: measured 47,970 in Rolldown / 48,677 in esbuild on a clean export of `29496b1b5` (brotli 14,987). Every write now prints `hold(value, plan, state, target)` with an absence plan (`e65b66f06`), so the page keeps `loweredRows` and the keyed table (`keyedIndex`, `keyedTable`, `keyedTree`) though it holds no keyed list; the "keeps no module of a keyed list" guard reports it. The fix is a `hold` for a plan with no keyed list that lives apart from `loweredRows`.
    // 2026-12-20, the defect above fixed as in `counterLowered`; measured 37,129 in Rolldown / 37,793 in esbuild (47,970 / 48,677 before; brotli 11,588) on a clean export, plus 0.5%.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    // Row 307. Shared admission snapshots, measured without margin.
    ceilings: { rolldown: 43_962, esbuild: 44_814 },
  },
  // A cart whose lines are a keyed list, lowered: the page holds the keyed table, so an insert
  // or a patch by key costs O(log n); only a page that writes a keyed list keeps the table.
  keyedCartLowered: {
    source: `import { keyed } from '@doeixd/metakit/lowered'
import Cart from './KeyedCartLowered.mjs'
console.log(Cart({ lines: keyed('id', []) }, { _tag: 'Insert', input: { id: 'a', qty: 1 } }))`,
    modules: [
      'valueEquality',
      'termText',
      ...loweredChecking,
      // Only the keyed cart checks for duplicate row keys when constructing the table.
      'keyRow',
      'keyedIndex',
      'keyedTable',
      'keyedTree',
      'loweredBase',
      'loweredHold',
      'loweredScreen',
      'loweredOps',
      // replaceAt and rekeyed moved out of loweredRows so structured edits need no table builder.
      'loweredEdit',
      'loweredRows',
      'loweredStep',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'copyMarks',
      'listItems',
      'loweredFields',
      'relationSlots',
    ],
    // 10,472 / 10,757 on 2026-12-05 (Brotli 3,818 / 3,920), plus 2%: two arms and the table.
    // 10,639 / 10,948 on 2026-12-07 (Brotli 3,865 / 3,943), plus 2%: expr3 H12 `loweredRows` (`76a8ee9bb`).
    // 11,029 / 11,355 on 2026-12-07 (third design review H1, `56a988e92`: `loweredStep` carries `stepMachine`, which refuses a message that carries `supplied` for every compiled machine), plus 2%.
    // 16,700 / 17,077 on 2026-12-12, plus 2%: the lowered step checks the whole state it leaves.
    // 19,744 / 20,166 on 2026-12-13, plus 1%: row 230, as `counterLowered`.
    // 22,008 / 22,445 on 2026-12-13, plus 1%: row 231, as `counterLowered`, and the table frozen and vouched for.
    // 24,915 / 25,378 on 2026-12-13, plus 1%: row 232, as `counterLowered`, the tree's nodes in
    // private fields (`keyedTree`), and a write's rows and moved keys read by place (`changes`).
    // 28,063 / 28,531 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
    // 28,836 / 29,306 on 2026-12-13, plus 1%: row 239, as `counterLowered`.
    // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 32,647 / 33,121, plus 1%.
    // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`); measured 34,391 / 34,870, plus 1%.
    // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 35,676 / 36,193, plus 1%.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 37,618 in Rolldown / 38,187 in esbuild, plus 1%.
    // 2026-12-14, row 247: as `counterLowered`; measured 38,869 / 39,446, plus 1%.
    // 2026-12-14, row 250: as `counterLowered`; measured 40,412 / 41,007, plus 1%.
    // 2026-12-15: Compile/lowered H1–H8 soundness fixes; measured 43,215 / 43,833, plus 3%.
    // 2026-12-18: as `counterLowered` (`ef9f20b4b`); CI measured 44,942 / 45,602, plus 0.5%.
    // 2026-12-19: the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 45,829 in Rolldown / 46,532 in esbuild (45,106 / 45,778 at ee2e1b334), plus 0.5%.
    // 2026-12-20: the lowered runtime's screens ask the key kernel's Effect-free half (`keyRow`, `5929e23a7`), the plain-Option rule (`plainOption`, `4c8a7684e`) and the portable-text leaf (`portable`, `94e2a29a8`), and each write carries its absence (`e65b66f06`); measured 51,648 in Rolldown / 52,439 in esbuild on a clean export of `29496b1b5`, plus 0.5%.
    // 2026-12-20: the hold split in two (`loweredHold` walks, `holdKeyed` hands it the table's code), one more step per keyed list; measured 51,966 in Rolldown / 52,773 in esbuild on a clean export, plus 0.5%.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    // Row 307. Shared admission snapshots, measured without margin.
    // Row 307. SameValueZero through keyed lookup and replacement, +39 in each build.
    ceilings: { rolldown: 60_414, esbuild: 61_448 },
  },
  // The `step` use's transition lowered: a guard, two writes, no Effect and no interpreter.
  stepLowered: {
    source: `import Add from './AddLowered.mjs'
console.log(Add({ count: 0, last: 0, status: 'open' }, { by: 1 }))`,
    modules: [
      'valueEquality',
      ...loweredChecking,
      'loweredBase',
      'loweredHold',
      'loweredScreen',
      'loweredOps',
      'loweredStep',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'copyMarks',
    ],
    // 3,815 / 3,934 on 2026-12-05 (Brotli 1,571 / 1,628), plus 2%: against `load`'s 32,990.
    // 3,862 / 4,002 on 2026-12-07 (Brotli 1,592 / 1,643), plus 2%: expr3 `loweredBase`/`loweredOps` (`76a8ee9bb`).
    // 8,947 / 9,171 on 2026-12-12, plus 2%: the lowered step checks the whole state it leaves.
    // 11,548 / 11,808 on 2026-12-13, plus 1%: row 230, as `counterLowered`.
    // 13,189 / 13,478 on 2026-12-13, plus 1%: row 231, as `counterLowered`.
    // 13,631 / 13,925 on 2026-12-13, plus 1%: row 232, as `counterLowered`.
    // 16,254 / 16,553 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
    // 17,024 / 17,329 on 2026-12-13, plus 1%: row 239, as `counterLowered`.
    // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 20,287 / 20,637, plus 1%.
    // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`); measured 22,022 / 22,381, plus 1%.
    // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 23,231 / 23,620, plus 1%.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 24,205 in Rolldown / 24,638 in esbuild, plus 1%.
    // 2026-12-14, row 244: the platform builds its lists by the captured `Array.prototype.toSpliced` (`listOf`, `splicedOf`), which made the lowered insert gate pass again; measured 24,451 in Rolldown / 24,902 in esbuild, plus 1%.
    // 2026-12-14, row 247: as `counterLowered`; measured 25,554 / 26,014, plus 1%.
    // 2026-12-14, row 250: as `counterLowered`; measured 26,488 / 26,950, plus 1%.
    // 2026-12-15: Compile/lowered H1–H8 soundness fixes; measured 29,306 / 29,790, plus 3%.
    // 2026-12-18: as `counterLowered` (`e4dfce58e`); CI measured 30,233 / 30,749, plus 0.5%.
    // 2026-12-18: as `counterLowered` (`ef9f20b4b`); CI measured 31,230 / 31,765, plus 0.5%.
    // 2026-12-18: the copy split into `copyWalk` (`545566abb`); measured 31,394 in Rolldown / 31,941 in esbuild, plus 0.5%.
    // 2026-12-19: the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 31,945 in Rolldown / 32,512 in esbuild (31,394 / 31,941 at ee2e1b334), plus 0.5%.
    // 2026-12-20, OPEN DEFECT, ceiling not raised: measured 46,874 in Rolldown / 47,561 in esbuild on a clean export of `29496b1b5` (brotli 14,697). Every write now prints `hold(value, plan, state, target)` with an absence plan (`e65b66f06`), so the page keeps `loweredRows` and the keyed table (`keyedIndex`, `keyedTable`, `keyedTree`) though it holds no keyed list; the "keeps no module of a keyed list" guard reports it. The fix is a `hold` for a plan with no keyed list that lives apart from `loweredRows`.
    // 2026-12-20, the defect above fixed as in `counterLowered`; measured 36,038 in Rolldown / 36,685 in esbuild (46,874 / 47,561 before; brotli 11,339) on a clean export, plus 0.5%.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    // Row 307. Shared admission snapshots, measured without margin.
    ceilings: { rolldown: 38_713, esbuild: 39_463 },
  },
  machine: {
    source: `import { Schema } from 'effect'
import * as Machine from '@doeixd/metakit/machine'
import * as Num from '@doeixd/metakit/num'
import * as Transition from '@doeixd/metakit/transition'
const State = Schema.Struct({ count: Schema.Int })
const By = Schema.Struct({ by: Schema.Int })
const Add = Transition.make({
  state: State,
  input: By,
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
})
const Sub = Transition.make({
  state: State,
  input: By,
  apply: ({ state, input }) => [Transition.set(state.count, Num.sub(state.count, input.by))],
})
const Reset = Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.count, 0)],
})
const counter = Machine.make({ state: State, transitions: { Add, Sub, Reset } })
console.log(Transition.step(counter.transitions.Add, { count: 0 }, { by: 1 }))`,
    modules: [
      'directHeld',
      'unopposed',
      'valueEquality',
      'readDeclared',
      'termText',
      'listEdit',
      ...madeTerms,
      ...readPlans,
      // What Schema a converting read keeps once it is placed (`resultOf`): a machine lifts its guards and writes.
      'heldKind',
      'logicalSchema',
      'schemaInside',
      'setElement',
      ...madeOperators,
      ...entering,
      // 2026-12-22, 9ebe60477: a lifted opaque body is handed a copy (`handedOver`), a value with a class of its own built again (`rebuiltAround`); `node` holds the `Opaque` that sees to it.
      'handedOver',
      'node',
      'rebuiltAround',
      ...wholeChecking,
      // `c5d2eeae5` (machine3 H14): `machineMake` `oneWriter` asks `absenceOf` whether a child slot admits absence or omission.
      'absence',
      'absenceShape',
      'schemaUnion',
      'absent',
      'checkOf',
      'flatChecks',
      'heldRead',
      'intCheck',
      'machineMake',
      // Tells a machine from a copy of one, whose placements would be read twice (#957).
      'machineMade',
      'machineStart',
      'machineTypes',
      'nodeKey',
      'heldOption',
      'nodeOps',
      'nodeOrder',
      'textOrder',
      'nodePaths',
      'nodeReads',
      'nodeText',
      'nodeTree',
      'ops/arith',
      'ops/core',
      'termPrototype',
      'ifArm',
      'ops/eval',
      'ops/operands',
      'pathRead',
      ...askedOptions,
      'ops/format',
      'ops/nonFinite',
      'ops/num',
      'ops/optOps',
      'path',
      'pathRoot',
      'optionAmbiguity',
      // Row 307, 2026-12-25: whether a named field says all that the record beside it does (#896).
      'placeEntails',
      'checkIdentity',
      'pathSchema',
      'placeIntersection',
      'collectionOrigin',
      'pathSchemaLists',
      'pathSegments',
      'pathStore',
      // 2026-12-22: `lift`, which every machine keeps, joins the forms of the outer path to the child's; the joining was in `nodeTree`.
      'readFormsJoin',
      'schemaAdmits',
      'schemaNumericChecks',
      'transitionAssemble',
      'transitionLift',
      // Lift and Schema binding share the rewrite of an emitted record's terms.
      'placeEmit',
      'transitionEmit',
      'transitionEntries',
      'transitionMake',
      // A transform rebuilds a transition from the parts it keeps, in one closed module (row 298; before, in `transitionLift` and `transitionAssemble`).
      'transitionPreserve',
      // The composing of a carried admission, split from `transitionAssemble` so a page with no transform keeps none of it.
      'transitionReassemble',
      'transitionRecorded',
      // 2026-12-22: the one question whether this copy made a transition, which every reader asks.
      'transitionMade',
      // The same day: the keys a struct declares, as a sealed hold plan carries them: no `Set`, which a freeze leaves open.
      'holdPlanParts',
      // 2026-12-23: how two members of a union hold a value is compared as data; the Schemas a definition takes are settled in one place.
      'sameData',
      'schemaOwn',
      // The same day: a definition loaded beside live Schemas owes both; what it owes is compared with theirs,
      // and one that owes nothing more reads by them.
      'caseNarrowing',
      'copiedWith',
      'readBy',
      'sameDuties',
      'schemaAt',
      'transitionRun',
      'transitionShape',
      'transitionStep',
      // 2026-12-22: a value may owe several checks, a list every reader asks through one leaf.
      'acceptedBy',
      // Third design review H4 (`56a988e92`): `machineMake` reads a row machine's start phase through `discriminantOf`.
      'unionDiscriminant',
      'valueCheck',
      'variantTags',
      'variantWrite',
      'writeHoldRun',
      'writeHolds',
      'writeHoldsOf',
      'writeStepChecks',
      'writeStepOrder',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'chainItems',
      'classFields',
      'collapsedAbsence',
      'collapsedWithin',
      'copyMarks',
      'decodedBy',
      'fieldNames',
      'heldPlace',
      'heldText',
      'listElement',
      'listItems',
      'literalWhole',
      'loweredBase',
      'loweredRefusal',
      'loweredSets',
      'memberName',
      'nodeListAst',
      'objectNumber',
      'ops/arrOps',
      'ops/beside',
      'ops/foreignArgument',
      'ops/matchArm',
      'ops/passedOn',
      'ops/recMake',
      'ops/rowResult',
      'ops/shapes',
      'ops/termAst',
      'ops/waits',
      'ops/writtenBeside',
      'pathReadOf',
      'placeChoice',
      'unionProjection',
      'memoized',
      'placeGuide',
      'placeParts',
      'placeReaders',
      'placeReading',
      'termValue',
      'placeSeen',
      'readBySchema',
      'readText',
      'recordFields',
      'schemaJoin',
      'stateCopyClass',
      'stateCopyFields',
      'storeChoice',
      'unheld',
      'valueAdmits',
      'wholeWalk',
      'writeHoldsChoice',
      ...placeModules,
      ...passedOnModules,
    ],
    // 111,385 / 372,427 on 2026-12-04 (after Check and Rule became tagged unions), plus 2%: building records as `step` does (W12 item 41 i).
    // 126,420 / 387,973 on 2026-12-05 with `Machine.make({ states })`'s lowering in every machine.
    // 113,738 / 375,598 later on 2026-12-05, plus 2%: the states carry their lowering
    // (`Machine.states`), so a machine of a given state keeps none of it (W12 item 44).
    // 112,260 / 373,928 later on 2026-12-05, plus 2%: the keyed-list write check travels with
    // `Arr.keyed`'s declaration, so a machine with no keyed list keeps none of it (W12 item 44).
    // The one-writer check stays in `Machine.make`: it reads only the arms' placements and write
    // targets (a free check, rule 28), and `Machine.lift`, which places a child, is kept by every
    // machine's prototype, so carrying the check on a placement would drop no byte.
    // 118,344 in Rolldown on 2026-12-06, plus 2%: `4f7d84592` (`machineMake` state-scoped `oneWriter`),
    // `cdd8bb7d1` (`variantWrite`), and expr core fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
    // 2026-12-07: unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`) in `transitionAssemble` (without `writeHoldsCodec`).
    // 139,139 / 402,561 on 2026-12-07, plus 2%: machine3 H1/H2/H6/H7/H12-H15 (`fb9346e12`, `f88650894`, `c5d2eeae5`: `machineMake` `oneWriter` `absenceOf` & ancestor checks).
    // 145,317 in Rolldown on 2026-12-07, plus 2%: third design review H4 (`56a988e92`: `machineMake` accepts row 179's initial `Machine.each` rows on state entry and checks appended rows against the start state) and H1 ('internal' origin, multi-edge answer validation).
    // 411,320 in esbuild on 2026-12-11, plus 1%: compile-passes item D: the step walks one kernel order of its stages (`writeStepOrder`, `writeStepChecks`).
    // 156,532 / 426,250 on 2026-12-12, plus 2%: the step's whole check of the state it leaves.
    // 160,117 in Rolldown on 2026-12-13, plus 0.3%: the `Written` stage checks what a step changed (row 229: its plan, certifier and memo in `wholeCheck`, the keyed declarations in `keySelection`), measured as this change alone.
    // 160,677 in Rolldown on 2026-12-13, plus 0.3%: row 230, a step freezes what its check reads and trusts only what is frozen in depth (`stepCheck`).
    // Rolldown 163,446 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
    // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 169,528 / 439,619, plus 1%.
    // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`); measured 171,658 / 446,621, plus 1%.
    // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 175,006 in Rolldown, plus 1%.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 178,917 in Rolldown / 454,286 in esbuild, plus 1%.
    // 2026-12-14: check identity rebuild (`schemaRebuild`, #770) and least failing place (#769); measured 221,487 in Rolldown / 504,445 in esbuild, plus 2%.
    // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 226,205 in Rolldown, plus 0.5%.
    // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); `partialRows` reads a fold through the fold kernel, which keeps `ops/kind` and `passes/shapeSchema` (`0c0c4cb49`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 228,897 in Rolldown / 512,310 in esbuild (226,267 / 509,488 at ee2e1b334), plus 0.5%.
    // 2026-12-20: a step keeps a write's absence form and hold (`absenceWrite`, `pathRemove`, `absence`; `e65b66f06`), the plain-Option rule (`plainOption`, `4c8a7684e`), the portable-text leaf (`portable`, `94e2a29a8`) and the whole check's walkable-place test (`wholeCheckWalkable`, `29496b1b5`); measured 232,819 in Rolldown / 516,291 in esbuild on a clean export of `29496b1b5`, plus 0.5%.
    // 2026-12-20: as `step` (`typeAdmits`); measured 235,017 in Rolldown on a clean export, plus 0.5%.
    // 2026-12-21 (#920/#921/#923): `transitionAssemble` admission check and `machineTypes`/`transitionLift` preserving loaded `accepts`/`keeps`; measured 519,393 in esbuild (zero new modules), plus 0.5%.
    // 2026-12-23, row 307, Rolldown measured without margin. machineMake and transitionLift compose transitions. Reassembly retains sameDuties until row 308.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    ceilings: { rolldown: 343_732, esbuild: 568_470 },
  },
  // A keyed write: the list held as a table (W12 item 42) with its own index (W12 item 13).
  keyedStep: {
    source: `import { Schema } from 'effect'
import * as Arr from '@doeixd/metakit/arr'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Transition from '@doeixd/metakit/transition'
const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const Lines = Arr.keyed(Line, each => each.id)
const State = Schema.Struct({ lines: Lines })
const SetQty = Transition.make({
  state: State,
  input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
  apply: ({ state, input }) => [Transition.patch(state.lines, input.id, () => ({ qty: input.qty }))],
})
console.log(Transition.step(SetQty, { lines: Keyed.make(Lines, [{ id: 'a', qty: 1 }]) }, { id: 'a', qty: 2 }))`,
    modules: [
      'directHeld',
      'unopposed',
      'valueEquality',
      'readDeclared',
      'termText',
      'listEdit',
      'placeEmit',
      'transitionEmit',
      ...madeTerms,
      ...readPlans,
      ...madeOperators,
      ...entering,
      // 2026-12-21, 149b2425e: how a fold puts a field on a row, cut out of `ops/folds`.
      'putField',
      ...wholeChecking,
      // 2026-12-20: the key kernel's Effect-free half (`keyRow`, `5929e23a7`).
      'keyRow',
      // 2026-12-21, 1d5ab4d8f: as `loweredChecking`.
      'loweredKey',
      'loweredRefusal',
      'heldRead',
      'loweredTable',
      'absenceShape',
      'schemaUnion',
      'absent',
      'checkOf',
      'fieldSelector',
      'flatChecks',
      'intCheck',
      'keyedCopy',
      'keyedIndex',
      'keyedList',
      'keyedParse',
      // 2026-12-26: which reads of a key give its value (`keyRead`, #963), which the pin asks.
      'keyRead',
      // 2026-12-26, 12cb952f2: whether a key's declaration is one of Effect's, which `keyRead` asks.
      'heldKind',
      'keyedPin',
      'keyedTable',
      'keyedTree',
      'nodeKey',
      'nodeListAst',
      'heldOption',
      'nodeOps',
      'nodeOrder',
      'textOrder',
      'nodeReads',
      'nodeText',
      'nodeTree',
      'ops/admitted',
      'ops/arr',
      'ops/arrKeyed',
      'ops/core',
      'termPrototype',
      'ops/eq',
      'ifArm',
      'machineEachRow',
      'readRowField',
      'ops/eval',
      'ops/operands',
      'pathRead',
      'ops/folds',
      ...askedOptions,
      'ops/format',
      'ops/kind',
      'ops/partialRows',
      'ops/rowResult',
      'ops/rows',
      'ops/tupleBody',
      // 2026-12-26: what a fold in a residual still waits on, a leaf `ops/partialRows`, `ops/judge`
      // and `machineEachFold` ask.
      'ops/waits',
      // `ops/kind` reads a number's magnitude from the Shape fact's Schema half (compile-passes
      // item C), where it read the checks itself.
      'passes/shapeSchema',
      'path',
      'pathRoot',
      'optionAmbiguity',
      // Row 307, 2026-12-25: whether a named field says all that the record beside it does (#896).
      'placeEntails',
      'checkIdentity',
      'pathSchema',
      'placeIntersection',
      'collectionOrigin',
      'keyDeclaration',
      'pathSchemaLists',
      'pathSegments',
      'pathStore',
      'schemaAdmits',
      // 2026-12-18, 59be85765: a conditional's Schema is the union of its branches (`schemaJoin`).
      'schemaJoin',
      'schemaNumericChecks',
      'transitionAssemble',
      'transitionLists',
      'transitionEntries',
      'transitionMake',
      'transitionRecorded',
      // 2026-12-22: the one question whether this copy made a transition, which every reader asks.
      'transitionMade',
      // The same day: the keys a struct declares, as a sealed hold plan carries them: no `Set`, which a freeze leaves open.
      'holdPlanParts',
      // 2026-12-23: how two members of a union hold a value is compared as data; the Schemas a definition takes are settled in one place.
      'sameData',
      'schemaOwn',
      'transitionRun',
      'transitionShape',
      'transitionStep',
      // 2026-12-22: a value may owe several checks, a list every reader asks through one leaf.
      'acceptedBy',
      'valueCheck',
      'variantTags',
      'variantWrite',
      'writeHoldRun',
      'writeHolds',
      'writeHoldsOf',
      'writeStepChecks',
      'writeStepOrder',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'absence',
      'chainItems',
      'classFields',
      'collapsedAbsence',
      'collapsedWithin',
      'copyMarks',
      'decodedBy',
      'fieldNames',
      'heldPlace',
      'heldText',
      'listElement',
      'listItems',
      'literalWhole',
      'logicalSchema',
      'loweredBase',
      'loweredSets',
      'memberName',
      'objectNumber',
      'ops/arrOps',
      'ops/beside',
      'ops/foreignArgument',
      'ops/matchArm',
      'ops/passedOn',
      'ops/recMake',
      'ops/shapes',
      'ops/termAst',
      'ops/writtenBeside',
      'pathReadOf',
      'placeChoice',
      'unionProjection',
      'memoized',
      'placeGuide',
      'placeParts',
      'placeReaders',
      'placeReading',
      'termValue',
      'placeSeen',
      'readBySchema',
      'readText',
      'recordFields',
      'schemaAt',
      'schemaInside',
      'setElement',
      'stateCopyClass',
      'stateCopyFields',
      'storeChoice',
      'transitionElement',
      'unheld',
      'valueAdmits',
      'wholeWalk',
      'writeHoldsChoice',
      ...placeModules,
      ...passedOnModules,
    ],
    // 127,473 / 440,798 on 2026-12-05, plus 2%: `step`'s modules, the keyed list (`keyedList`,
    // over the table `keyedTable` with its own index, where Effect's `HashMap` was; esbuild keeps
    // `HashMap` for Schema anyway), the pin it reads off a fold (`keyedPin`), the Schema that
    // declares it (`ops/arrKeyed`) and the folds.
    // 130,035 later that day: a write's `holds` carries its plan beside `hold`, with each keyed
    // list's key field, so a lowering prints the plan the step holds by (W12 item 13's review, H2).
    // 131,571 on 2026-12-06 in rolldown: residualize/judge reader-review soundness fixes in `ops/kind` and `ops/partialRows`.
    // 135,555 in Rolldown on 2026-12-06, plus 2%: `cdd8bb7d1` (`variantWrite`) and expr core fixes (`7fea1e6fd`, `c2d62c205`, `45cc248f1`).
    // 149,394 / 464,403 on 2026-12-07 before `writeHoldsCodec` split: unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`) and expr3 H1 (`a72d5d4d5`).
    // 154,172 in Rolldown on 2026-12-11, plus 2%: `ops/kind` reads a number's magnitude from the Shape fact (`c69a79d35`).
    // 164,848 / 484,716 on 2026-12-12, plus 2%: the step's whole check of the state it leaves,
    // with its keyed list walked row by row.
    // 169,787 in Rolldown on 2026-12-13, plus 0.3%: the `Written` stage checks what a step changed (row 229: its plan, certifier and memo in `wholeCheck`, the keyed declarations in `keySelection`), measured as this change alone.
    // 170,359 in Rolldown on 2026-12-13, plus 0.3%: row 230, a step freezes what its check reads and trusts only what is frozen in depth (`stepCheck`).
    // 171,239 in Rolldown on 2026-12-13, plus 0.3%: row 231, the keyed table freezes each node it makes, vouches for the tables it made, and checks its index against the rows a write changed (`keyedTable`, `keyedIndex`, `loweredTable`).
    // 173,624 in Rolldown on 2026-12-13, plus 0.3%: row 232, the tree's nodes keep their arrays in private fields (`keyedTree`), a write's moved keys are read off the two indexes (`changes`), and a write is vouched for only where its table was.
    // 176,865 / 497,842 on 2026-12-13, plus 1%: row 233, an accessor is refused at its place before a state is read (`wholeCheckForms`, `loweredPlaces`), the seal looks through every part, and a Set or Map read is compared once the check is done.
    // 2026-12-13, row 240: a check reads a copy it makes of the state (`stateCopy`, its guides), never the caller's value; measured 184,541 / 505,384, plus 1%.
    // 2026-12-13, row 241: the platform functions a copy calls are captured at load (`platform`); measured 186,557 in Rolldown, plus 1%.
    // 2026-12-13, row 242: as the cold step; measured 511,513 in esbuild, plus 1% (Rolldown within its ceiling).
    // 2026-12-13, row 243, a class instance is rebuilt by its declaration and the copy and the checks call only the built-ins `platform` captured at load, reading lists by index; measured 190,104 in Rolldown, plus 1%.
    // 2026-12-13, row 244, every module a step runs calls only built-ins captured at load, MetaKit's classes are known by a brand and frozen; measured 194,754 in Rolldown / 518,790 in esbuild, plus 1%.
    // 2026-12-14: check identity rebuild (`schemaRebuild`, #770) and least failing place (#769); measured 236,206 in Rolldown / 568,922 in esbuild, plus 2%.
    // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 241,556 in Rolldown, plus 0.5%.
    // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 245,843 in Rolldown / 578,937 in esbuild (241,577 / 574,543 at ee2e1b334), plus 0.5%.
    // 2026-12-20: a step keeps a write's absence form and hold (`absenceWrite`, `pathRemove`, `absence`; `e65b66f06`), the plain-Option rule (`plainOption`, `4c8a7684e`), the portable-text leaf (`portable`, `94e2a29a8`) and the whole check's walkable-place test (`wholeCheckWalkable`, `29496b1b5`); measured 249,017 in Rolldown / 582,138 in esbuild on a clean export of `29496b1b5`, plus 0.5%.
    // 2026-12-20: as `step` (`typeAdmits`); measured 251,216 in Rolldown on a clean export, plus 0.5%.
    // 2026-12-23, row 307, Rolldown measured without margin. keyRow checks duplicate keys. loweredTable identifies the held list reader.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    // Row 307. SameValueZero through keyed lookup and replacement, +40 and +42.
    ceilings: { rolldown: 350_848, esbuild: 577_890 },
  },
  // A tuple key written as its one text (W12 item 55): the key's admission and codec, and the
  // canonical writer; no evaluator, since a key's equality and order are not called.
  encodeTupleKey: {
    source: `import { Schema } from 'effect'
import * as Key from '@doeixd/metakit/key'
const Stock = Schema.Tuple([Schema.Int, Schema.Int])
console.log(Key.encode(Stock)([1, 2]))`,
    modules: [
      // 2026-12-20: the key codec asks the portable-text leaf (`portable`, `94e2a29a8`).
      'portable',
      // 2026-12-23: `absenceShape` takes its list helpers from the one module that holds them (51 bytes).
      'platform',
      // The admission asks `absenceOf` whether a part may be absent.
      'absence',
      'absenceShape',
      'schemaUnion',
      'collectionOrigin',
      'domain/annotation',
      'hash',
      'intCheck',
      'key',
      'keyAdmission',
      'keyCodec',
      'schemaAdmits',
      'schemaNumericChecks',
    ],
    // 90,100 / 343,595 on 2026-12-05, plus 2%: most of it is Effect's Schema codecs, which
    // `toCodecJson` and `toCodecStringTree` build.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    ceilings: { rolldown: 92_389, esbuild: 329_912 },
  },
  judge: {
    source: `import * as Bool from '@doeixd/metakit/bool'
import * as Eq from '@doeixd/metakit/eq'
import * as Expr from '@doeixd/metakit/expr'
import * as Ord from '@doeixd/metakit/ord'
import { Schema } from 'effect'
const Person = Schema.Struct({ role: Schema.String, age: Schema.Int })
const rule = Expr.in({ person: Person }, ({ person }) =>
  Bool.and(Eq.is(person.role, 'admin'), Ord.gte(person.age, 18)),
)
console.log(Expr.judge(rule, { person: { role: 'guest' } }))`,
    modules: [
      'directHeld',
      'unopposed',
      'valueEquality',
      // 2026-12-25, 26d716f03: `ops/partial` reads what a Redacted, a class and a map are here, and held a copy before.
      'wholeCheckForms',
      'keySelection',
      'readDeclared',
      'termText',
      ...readerOptions,
      ...madeTerms,
      ...readPlans,
      ...madeOperators,
      ...entering,
      // 2026-12-21, 7a438e390, and 2026-12-22, 07943631f: a value is a keyed list only if this copy made it, and `HeldListId` was cut out of `nodeOps`.
      'loweredTable',
      // 2026-12-20: the equality kernel's plain-Option rule (`plainOption`, `4c8a7684e`) and the portable-text leaf (`portable`, `94e2a29a8`).
      'plainOption',
      'portable',
      // 2026-12-21, #887: as `path` (`absent`).
      'absent',
      'absenceShape',
      'schemaUnion',
      'domain/annotation',
      'exprRead',
      'exprTerms',
      // `flatChecks` went with compile-passes item C: `ops/laws` reads a number's bounds from the
      // Shape fact, not by flattening the checks itself.
      // `schemaAdmits` and `ops/laws` read a check's identity through the one table, which names
      // the integer check (W12 item 28); the judge already needed both readers.
      'flatChecks',
      'heldRead',
      'intCheck',
      // 2026-12-22: tells a value Effect made from data that spells its key, for every reader; no page has a predicate of Effect's for it.
      'effectValue',
      'loweredOption',
      'nodeKey',
      'nodeListAst',
      'heldOption',
      'nodeOps',
      'nodeOrder',
      'textOrder',
      'nodeReads',
      'nodeText',
      'nodeTree',
      'ops/admitted',
      'ops/bool',
      'ops/calendarRange',
      'ops/core',
      'termPrototype',
      'ops/eq',
      'ifArm',
      'ops/eval',
      'ops/operands',
      'pathRead',
      'ops/factQuery',
      'ops/factSource',
      'ops/format',
      'ops/judge',
      'ops/kind',
      'ops/laws',
      'ops/leftover',
      'ops/ord',
      'ops/partial',
      'ops/reads',
      // 2026-12-26: what a fold in a residual still waits on, a leaf `ops/partialRows`, `ops/judge`
      // and `machineEachFold` ask.
      'ops/waits',
      // `ops/judge` and `ops/kind` read a number's magnitude from the Shape fact's Schema half
      // (compile-passes item C), where `ops/kind` read the checks itself.
      'passes/shapeSchema',
      'path',
      'pathRoot',
      'indexSignatures',
      'optionAmbiguity',
      // Row 307, 2026-12-25: whether a named field says all that the record beside it does (#896).
      'placeEntails',
      'checkIdentity',
      'typeAdmits',
      'sameData',
      'pathSchema',
      'placeIntersection',
      'collectionOrigin',
      'keyDeclaration',
      'keyFields',
      'pathSchemaLists',
      'pathStore',
      // 2026-12-18, 545566abb: the one copy walk both the copy and `readOnce` build on.
      'copyWalk',
      'arrayLayout',
      // 2026-12-18: 137228bd3 (`readOnce`, `loweredOption`) and the `stateCopy` split.
      'platform',
      'readOnce',
      'schemaJoin',
      'stateCopyMarks',
      'stateCopyStop',
      'schemaAdmits',
      'schemaNumericChecks',
      'verdict',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'absence',
      'absenceWrite',
      'classFields',
      'collapsedAbsence',
      'collapsedWithin',
      'copyMarks',
      'decodedBy',
      'fieldNames',
      'heldKind',
      'heldPlace',
      'heldText',
      'listEdit',
      'listElement',
      'listItems',
      'literalWhole',
      'logicalSchema',
      'loweredBase',
      'loweredRefusal',
      'loweredRules',
      'loweredSets',
      'mayHold',
      'memberName',
      'objectNumber',
      'ops/beside',
      'ops/foreignArgument',
      'ops/heldWhole',
      'ops/matchArm',
      'ops/rowResult',
      'ops/shapes',
      'ops/termAst',
      'pathReadOf',
      'placeChoice',
      'unionProjection',
      'memoized',
      'placeGuide',
      'placeParts',
      'placeReaders',
      'placeReading',
      'termValue',
      'placeSeen',
      'readText',
      'recordFields',
      'schemaAt',
      'schemaInside',
      'setElement',
      'stateCopy',
      'stateCopyBuiltins',
      'stateCopyClass',
      'stateCopyDecimal',
      'stateCopyFields',
      'stateCopyForms',
      'stateCopyNodes',
      'storedPath',
      'tableRowsCopy',
      'unheld',
      'variantTags',
      'storedOrder',
      'wholeCheckPath',
      'wholeWalk',
      ...placeModules,
      // 2026-12-27, row 307. Whether a place declares nothing, so that what it is given is kept as it was held.
      'declaresNothing',
      // 2026-12-27, row 307. Whether a value read at one place is stored at another as it is held there.
      'heldAlike',
      // 2026-12-27, row 307. The Schema a term's record was made by, which says how its fields are held.
      'madeBy',
      // 2026-12-27, row 307. What the Schemas of the two sides of a comparison say of it, out of `ops/beside`.
      'ops/compared',
      // 2026-12-27, row 307. Whether a term may give null, which a place must then be able to hold.
      'ops/mayGive',
    ],
    esbuildLacks: ['ops/calendarRange'],
    // 101,159 / 362,924 on 2026-12-04, lowered to it plus 2%: a rewrite policy carries its claim
    // readers, so a judge given none keeps neither `ops/lawsForeign` nor `ops/lawsSchema` (W12 item 41 c).
    // 103,366 on 2026-12-05 in rolldown, plus 0.5%: a keyed list's declaration checks reach every
    // reader through `keyedListOf`, and `absenceOf` gives its `present` members (W12 items 27 and 30).
    // 105,057 on 2026-12-06 in rolldown: residualize/judge reader-review soundness fixes in `ops/kind`, `ops/partial`, `ops/judge`, and `nodeKey`.
    // 2026-12-07: fact-backed specialization (`50f1ded1a`: `ops/factQuery`, `ops/factSource`) and expr3 (`a72d5d4d5`, `76a8ee9bb`).
    // 2026-12-15: `ops/partial` class/Map/Redacted wholeness (`wholeCheckForms`, `stateCopy`, `platform`); measured 121,581 / 382,225, plus 3%.
    // 2026-12-18: evaluation, residualize and Compile.expr read the caller's environment once through `readOnce` over `copyWalk` (`137228bd3`, `545566abb`), a conditional's Schema is the join of its branches (`7a7ce5d94`, `59be85765`), the write half of the hold plan (`8cd709191`), and the SQL column contract (`5e547fd2d`, `1e994281b`, `49b91a4f7`, `b95ff8889`); measured 126,324 in Rolldown, plus 0.5%.
    // 2026-12-19: a path carries how it reads each position (`1e0399f07`, `72faaf23c`, `510e7cac1`: `heldRead`, `pathSchema`); the read-once walk reads a list by its positions (`3f691e825`, `e481298b8`, `9e34871bc`); one equality kernel for evaluation and the compiled reader (`b2fa35c1c`; `nodeOrder` split out of `nodeText` by `c1dadd868`); the lean judge keeps a list operand's Schema (`669f95d0a`, `9e34871bc`, `10f430979`); the splits of `nodeTree`, `ops/judge` and `ops/kind` under the size limit and `nodeListAst`'s leaf (`9133fb055`, `10f430979`); the compiled reader's equality kernel and path forms (`b2fa35c1c`, `e481298b8`, `9e34871bc`); measured 138,895 in Rolldown / 403,133 in esbuild (126,345 / 387,154 at ee2e1b334), plus 0.5%.
    // 2026-12-23, row 307, measured without margin. ops/partial uses captured reads and preserves open results on partial lists. It shares optionReads and logicalDomain.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    ceilings: { rolldown: 239_418, esbuild: 489_386 },
  },
  operation: {
    source: `import { Schema } from 'effect'
import * as Expr from '@doeixd/metakit/expr'
import * as Operation from '@doeixd/metakit/operation'
const double = Operation.define({ id: 'app.double', args: [Schema.Int], returns: Schema.Int })
console.log(double(Expr.lit(2)))`,
    modules: [
      'memoized',
      'valueEquality',
      ...madeTerms,
      ...madeNodes,
      // As on `literal`.
      'stateCopyMarks',
      // 2026-12-21, ffac1de89: `made` keeps its record by the functions captured at load.
      'platform',
      // 2026-12-21, #887: as `path` (`absent`).
      'absent',
      'exprTerms',
      'nodeKey',
      'nodeOps',
      'nodeTree',
      'operationDefine',
      'operationTop',
      'ops/core',
      'termPrototype',
      // 2026-12-21, row 296 step 2: as `literal`.
      'portable',
      // 2026-12-23: `define` freezes the Schemas it is given.
      'effectValue',
      'collectionOrigin',
      'schemaFreeze',
      'schemaOwn',
      // 2026-12-26, #969: a claimed identity or absorbing value is held as a literal, an Option opened by
      // the one walk that takes a value into the domain. A page that runs an operation holds it already.
      'arrayLayout',
      'copyWalk',
      'logicalDomain',
      'logicalGuide',
      'logicalWalk',
      'loweredOption',
      'loweredTable',
      'nodeOrder',
      'plainOption',
      'textOrder',
      // 2026-12-27, rows 296 and 307: a term reads a value by its Schema, to every depth.
      'absenceShape',
      'absenceWrite',
      'checkIdentity',
      'classFields',
      'copyMarks',
      'domain/annotation',
      'fieldNames',
      'flatChecks',
      'heldKind',
      'indexSignatures',
      'intCheck',
      'keptSchemas',
      'keySelection',
      'listElement',
      'literalWhole',
      'mayHold',
      'memberName',
      'nodeText',
      'objectNumber',
      'operationKind',
      'optionAmbiguity',
      'pathSchema',
      'pathSchemaLists',
      'pathStore',
      'placeEntails',
      'placeIntersection',
      'placeParts',
      'sameData',
      'schemaAdmits',
      'schemaUnion',
      'setElement',
      'typeAdmits',
      'unheld',
      'variantTags',
      // 2026-12-27, row 307. Whether a place declares nothing, so that what it is given is kept as it was held.
      'declaresNothing',
      // 2026-12-27, row 307. Whether an argument may be given a term: the question, without the walk that answers it for a record.
      'ops/storedAsk',
    ],
    // 80,885 / 334,894 on 2026-12-04, plus 2%: `Operation.validate` walks the Schemas and `define`
    // does not, so the use keeps neither `operationSchema` nor `schemaNumericChecks`, `absence`,
    // `absenceShape` and `intCheck` (W12 item 41 d). It read 85,858 / 346,909 with them.
    // 83,416 / 342,813 on 2026-12-23, the size measured: `define` freezes the Schemas it is given, whole or refused
    // (`schemaFreeze`), so no check of one changes under a transition that calls the operation.
    // 906 (1.1%) and 1,213 (0.4%) over the last ceilings, which are f0ab3a706's.
    // 2026-12-23, row 307, measured without margin. operationDefine shares its diagnostics and uses the same specialized literal reader.
    // 2026-12-27, row 307, measured without margin: a value is read by its Schema to every depth.
    ceilings: { rolldown: 132_501, esbuild: 377_655 },
  },
}

// The defect the subpath avoids: esbuild keeps the whole namespace that a barrel re-exports by name.
const rootLiteral = `import { Expr } from 'pkg'
console.log(Expr.lit(1))`

type Reading = {
  /** What the build wrote, to run it. */
  readonly code: string
  readonly bytes: number
  readonly modules: ReadonlyArray<string>
  /** The modules of Effect's Schema family the build keeps (`Schema`, `SchemaAST`, `internal/schema/*`, ...). */
  readonly schema: ReadonlyArray<string>
  /** Whether the build keeps Effect's `HashMap`, which a keyed list's index is. */
  readonly hashMap: boolean
  /** The Brotli bytes of the same output, what a page pays over the wire (gate G28's measure). */
  readonly brotli: number
  /** Whether the build keeps any module of Effect. */
  readonly effect: boolean
}

/** The module a kept file is of the built package, by its path under `dist`; none for Effect's. */
const metakitModule = (id: string): ReadonlyArray<string> => {
  const found = /\.tsbuild\/[^/]+\/dist\/(.+)\.js$/.exec(id.replaceAll('\\', '/'))?.[1]
  return found === undefined ? [] : [found]
}

const effectSchemaModule = (id: string): ReadonlyArray<string> => {
  const found = /\/effect\/dist\/(Schema\w*|internal\/schema\/.+)\.js$/.exec(
    id.replaceAll('\\', '/'),
  )?.[1]
  return found === undefined ? [] : [found]
}

const readingOf = (
  code: ReadonlyArray<Uint8Array | string>,
  ids: ReadonlyArray<string>,
): Reading => ({
  code: code.map(each => Buffer.from(each).toString()).join('\n'),
  bytes: code.reduce((total, each) => total + Buffer.byteLength(each), 0),
  brotli: code.reduce((total, each) => total + brotliCompressSync(Buffer.from(each)).length, 0),
  effect: ids.some(id => /\/effect\/dist\//.test(id.replaceAll('\\', '/'))),
  modules: [...new Set(ids.flatMap(metakitModule))].sort(),
  schema: [...new Set(ids.flatMap(effectSchemaModule))].sort(),
  hashMap: ids.some(id =>
    /\/effect\/dist\/(HashMap|internal\/hashMap)\.js$/.test(id.replaceAll('\\', '/')),
  ),
})

// An application build, not `measure`'s library one: a library build of an ES module leaves its whitespace in.
const inRolldown = async (source: string): Promise<Reading> => {
  writeFileSync(join(root, 'use.mjs'), source)
  const output = await buildPage({
    root,
    configFile: false,
    logLevel: 'silent',
    mode: 'production',
    resolve: { alias: { pkg: index, ...subpathAliases() } },
    build: {
      write: false,
      minify: true,
      target: 'es2022',
      rolldownOptions: { input: join(root, 'use.mjs'), output: { entryFileNames: 'out.js' } },
    },
  })
  const chunks = [output]
    .flat()
    .flatMap(built => ('output' in built ? built.output : []))
    .flatMap(chunk => (chunk.type === 'chunk' ? [chunk] : []))
  return readingOf(
    chunks.map(chunk => chunk.code),
    chunks.flatMap(chunk =>
      Object.entries(chunk.modules).flatMap(([id, rendered]) =>
        rendered.renderedLength > 0 ? [id] : [],
      ),
    ),
  )
}

const inEsbuild = async (source: string): Promise<Reading> => {
  writeFileSync(join(root, 'use.mjs'), source)
  const result = await esbuild.build({
    entryPoints: [join(root, 'use.mjs')],
    alias: { pkg: index, ...subpathAliases() },
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'browser',
    conditions: ['workerd', 'worker', 'browser'],
    external: ['cloudflare:workers', 'node:*'],
    metafile: true,
    write: false,
    logLevel: 'silent',
  })
  const [output] = Object.values(result.metafile.outputs)
  return readingOf(
    result.outputFiles.map(file => file.contents),
    Object.entries(output?.inputs ?? {}).flatMap(([id, input]) =>
      input.bytesInOutput > 0 ? [id] : [],
    ),
  )
}

const read = { rolldown: inRolldown, esbuild: inEsbuild } as const satisfies Record<
  Bundler,
  (source: string) => Promise<Reading>
>

/** An import of `@doeixd/metakit/<entry>` resolves to the build, as an installed application gets it. */
const subpathAliases = (): Record<string, string> =>
  Object.fromEntries(
    Object.entries(manifest.exports)
      .filter(([subpath]) => subpath !== '.')
      // Longest subpath first so Vite's prefix alias match picks `./compile/stored` before `./compile`.
      .sort(([a], [b]) => b.length - a.length)
      .map(([subpath, { import: file }]) => [
        `@doeixd/metakit/${subpath.slice(2)}`,
        join(dirname(index), file.replace('./dist/', '')),
      ]),
  )

const readings = new Map<string, Promise<Reading>>()
const reading = (name: string, bundler: Bundler): Promise<Reading> => {
  const key = `${name}/${bundler}`
  const known = readings.get(key)
  if (known !== undefined) return known
  const made = read[bundler](uses[name]!.source)
  readings.set(key, made)
  return made
}

test.each(Object.keys(uses).flatMap(name => bundlers.map(bundler => ({ name, bundler }))))(
  'the use $name, built by $bundler, keeps its MetaKit modules within its ceiling',
  async ({ name, bundler }) => {
    const use = uses[name]!
    const kept = await reading(name, bundler)
    const expected =
      bundler === 'esbuild'
        ? use.modules.filter(module => !use.esbuildLacks?.includes(module))
        : use.modules
    const unexpected = kept.modules.filter(module => !expected.includes(module))
    const missing = expected.filter(module => !kept.modules.includes(module))
    expect(unexpected, `${name} in ${bundler} now keeps: ${unexpected.join(', ')}`).toEqual([])
    expect(missing, `${name} in ${bundler} no longer keeps: ${missing.join(', ')}`).toEqual([])
    withinCeiling(`${name} in ${bundler}`, kept.bytes, use.ceilings[bundler])
  },
  120_000,
)

// Rule 5 of W12 item 41, a step holds no Schema: the uses here keep no module of Effect's Schema.
const withoutSchema = ['path', 'stepAlone', 'load', 'counterLoaded']

// Gate G28 (W12 item 13): a lowered step keeps no module of Effect, and of MetaKit only the
// runtime its printed module imports (`@doeixd/metakit/lowered`): no evaluator, no interpreter.
const lowered = ['counterLowered', 'cartLowered', 'keyedCartLowered', 'stepLowered']
const g28Forms = [
  'counter',
  'counterLoaded',
  'counterLowered',
  'cart',
  'cartLowered',
  'keyedCartLowered',
  'step',
  'load',
  'stepLowered',
]

test.each(lowered.flatMap(name => bundlers.map(bundler => ({ name, bundler }))))(
  'the use $name, built by $bundler, keeps no Effect and no MetaKit module but the lowered runtime',
  async ({ name, bundler }) => {
    const kept = await reading(name, bundler)
    expect(kept.effect, `${name} in ${bundler} keeps a module of Effect`).toBe(false)
    // Evaluation's `readOnce` is in the runtime's closure, and a page keeps none of its code.
    expect(
      kept.modules.filter(
        module => outsideLowered.test(module) || module === 'readOnce' || module === 'made',
      ),
    ).toEqual([])
  },
  120_000,
)

// A whole step also writes Options. Isolate the copy stage so a writer cannot mask its imports.
test.each(bundlers)(
  'a standalone copy built by %s excludes the host Option copier',
  async bundler => {
    const kept = await read[bundler](`import { copied, copiedRoot } from '@doeixd/metakit/lowered'
console.log(copied, copiedRoot)`)
    expect(kept.code).not.toMatch(/\b(?:someProto|noneProto)\b/)
  },
  120_000,
)

// The resume bar (row 37): the first press, a lowered step with everything it imports, is
// under 20 kB of Brotli. Each figure here is far under it; the bar is held, not the figure.
test.each(lowered.flatMap(name => bundlers.map(bundler => ({ name, bundler }))))(
  'the use $name, built by $bundler, is under the 20 kB Brotli bar for a first press',
  async ({ name, bundler }) => {
    const kept = await reading(name, bundler)
    expect(kept.brotli, `${name} in ${bundler}: ${kept.brotli} bytes of Brotli`).toBeLessThan(
      20_000,
    )
  },
  120_000,
)

// G28's table, written to the file `G28` names: minified and Brotli bytes, whether Effect is kept,
// and the MetaKit modules of each form.
const g28Table = process.env['G28']
test.runIf(g28Table !== undefined)(
  'G28: the counter and the cart in each form',
  async () => {
    const rows: Array<string> = []
    for (const name of g28Forms)
      for (const bundler of bundlers) {
        const kept = await reading(name, bundler)
        rows.push(
          `${name} ${bundler} min=${kept.bytes} br=${kept.brotli} effect=${kept.effect} schema=${kept.schema.length} modules=${kept.modules.join(',')}`,
        )
      }
    writeFileSync(g28Table!, rows.join('\n'))
  },
  600_000,
)

test.each(withoutSchema.flatMap(name => bundlers.map(bundler => ({ name, bundler }))))(
  'the use $name, built by $bundler, keeps no module of Effect’s Schema',
  async ({ name, bundler }) => {
    const kept = await reading(name, bundler)
    expect(kept.schema, `${name} in ${bundler} keeps ${kept.schema.join(', ')}`).toEqual([])
  },
  120_000,
)

// Rule 14 for a keyed list (W12 item 42): the evaluator reads a held list through what the value
// carries, so a page with no keyed list keeps neither its modules nor Effect's `HashMap`; one that
// steps a keyed write keeps the table (`keyedTable`, its own index, no `HashMap`), and the
// interpreter's `keyedList` beside it unless the step is lowered (W12 item 13).
const holdingKeyed = ['keyedStep', 'keyedCartLowered']
test.each(
  Object.keys(uses)
    .filter(name => !holdingKeyed.includes(name))
    .flatMap(name => bundlers.map(bundler => ({ name, bundler }))),
)(
  'the use $name, built by $bundler, keeps no module of a keyed list and no HashMap',
  async ({ name, bundler }) => {
    const kept = await reading(name, bundler)
    expect(kept.modules.filter(module => module.startsWith('keyed'))).toEqual([])
    // esbuild keeps `HashMap` wherever it keeps Effect's Schema, which imports it; Rolldown cuts it.
    if (bundler === 'rolldown' || kept.schema.length === 0)
      expect(kept.hashMap, `${name} in ${bundler} keeps HashMap`).toBe(false)
  },
  120_000,
)

test.each(bundlers)(
  'the use keyedStep, built by %s, keeps the keyed list and its table',
  async bundler => {
    const kept = await reading('keyedStep', bundler)
    expect(kept.modules.filter(module => module.startsWith('keyed'))).toEqual([
      'keyedCopy',
      'keyedIndex',
      'keyedList',
      'keyedParse',
      'keyedPin',
      'keyedTable',
      'keyedTree',
    ])
    if (bundler === 'rolldown') expect(kept.hashMap, 'keeps HashMap').toBe(false)
  },
  120_000,
)

test.each(bundlers)(
  'the use keyedCartLowered, built by %s, keeps the table and none of the interpreter',
  async bundler => {
    const kept = await reading('keyedCartLowered', bundler)
    expect(kept.modules.filter(module => module.startsWith('keyed'))).toEqual([
      'keyedIndex',
      'keyedTable',
      'keyedTree',
    ])
    expect(kept.hashMap).toBe(false)
  },
  120_000,
)

// Rule 28 of W12 item 41, checking a definition is a reader: defining an operation and calling
// it keeps none of the modules `Operation.validate` walks its Schemas with.
// A call reads its arguments by the place each stands at, whatever defines the operator, so the
// page keeps how a place holds no value and what a whole number is (row 307).
const schemaWalk = ['operationSchema', 'schemaNumericChecks', 'absence']

test.each(bundlers)(
  'the use operation, built by %s, keeps no module of the Schema walk',
  async bundler => {
    const kept = await reading('operation', bundler)
    const walking = kept.modules.filter(module => schemaWalk.includes(module))
    expect(walking, `operation in ${bundler} keeps ${walking.join(', ')}`).toEqual([])
  },
  120_000,
)

// What runs a custom operation comes with its implementation (`Operation.implement`), so a page
// whose step calls none keeps none of it, and one whose step calls one still steps.
const customStep = `import { Schema } from 'effect'
import * as Operation from '@doeixd/metakit/operation'
import * as Transition from '@doeixd/metakit/transition'
const double = Operation.define({ id: 'app.double', args: [Schema.Int], returns: Schema.Int })
const State = Schema.Struct({ count: Schema.Int })
const Add = Transition.make({
  state: State,
  input: Schema.Struct({ by: Schema.Int }),
  apply: ({ state, input }) => [Transition.set(state.count, double(input.by))],
})
const foreign = Operation.implementations('page', Operation.implement(double, by => by * 2))
console.log(JSON.stringify(Transition.step(Add, { count: 0 }, { by: 4 }, undefined, { foreign })))`

test.each(bundlers)(
  'a step that calls a custom operation, built by %s, keeps what runs it and gives its answer',
  async bundler => {
    const kept = await read[bundler](customStep)
    expect(kept.modules).toContain('ops/foreignCall')
    const page = join(root, `custom-step-${bundler}.mjs`)
    writeFileSync(page, kept.code)
    const printed = execFileSync(process.execPath, [page], { encoding: 'utf8' })
    expect(JSON.parse(printed)).toMatchObject({ _tag: 'Success', success: { state: { count: 8 } } })
    for (const name of ['step', 'counter', 'cart', 'keyedStep'])
      expect((await reading(name, bundler)).modules, name).not.toContain('ops/foreignCall')
  },
  240_000,
)

// Rules 26 and 27, W12 item 44: a machine's declared states carry the lowering that builds it
// (`Machine.states`), so `Machine.make` over a given state keeps neither that lowering nor the
// phases it lowers to.
const statesLowering = ['machineMakeStates', 'machinePhaseTypes', 'machinePhases']

test.each(bundlers)(
  'the use machine, built by %s, keeps no module of the states lowering',
  async bundler => {
    const kept = await reading('machine', bundler)
    expect(kept.modules).toContain('machineMake')
    expect(kept.modules.filter(module => statesLowering.includes(module))).toEqual([])
  },
  120_000,
)

// Rule 27, W12 item 44 + 2026-12-07 unified HoldPlan (`3e6ebbf07`, `76a8ee9bb`):
// - `Transition.make` compiles one Schema-driven hold plan (`writeHolds`, `writeHoldsOf`) covering
//   `Option`/`Record`/`Union`/`Tuple` without pulling in keyed-list modules (`keyedList`) or the
//   artifact wire codec (`writeHoldsCodec`).
// - Runtime-only stepping/loading (`stepAlone`, `load`, `counterLoaded`) keeps neither `writeHolds`
//   nor `writeHoldsOf` (only the small runtime helper `writeHoldRun`).
const writeCheck = ['writeHolds', 'writeHoldsOf']
const withoutKeyed = ['step', 'counter', 'cart', 'machine', 'stepAlone', 'load', 'counterLoaded']
const runtimeOnly = ['stepAlone', 'load', 'counterLoaded']

test.each(withoutKeyed.flatMap(name => bundlers.map(bundler => ({ name, bundler }))))(
  'the use $name, built by $bundler, has no keyed list and keeps no keyed-list or hold-codec module',
  async ({ name, bundler }) => {
    const kept = await reading(name, bundler)
    expect(
      kept.modules.filter(module => module === 'keyedList' || module === 'writeHoldsCodec'),
    ).toEqual([])
  },
  120_000,
)

test.each(runtimeOnly.flatMap(name => bundlers.map(bundler => ({ name, bundler }))))(
  'the use $name, built by $bundler, steps without assembling and keeps no write-check module',
  async ({ name, bundler }) => {
    const kept = await reading(name, bundler)
    expect(kept.modules.filter(module => writeCheck.includes(module))).toEqual([])
  },
  120_000,
)

// W12 item 55: a key's codec lands only on a page that writes a structured key. A keyed list by
// a scalar key compares it as the table does, and keeps none of it.
const keyCodec = ['key', 'keyAdmission', 'keyCodec', 'address']

test.each(bundlers)(
  'a scalar Arr.keyed declaration in %s keeps no structured key codec',
  async bundler => {
    const kept = await reading('keyedStep', bundler)
    expect(kept.modules).toContain('keyedList')
    expect(
      kept.modules.filter(module => keyCodec.includes(module)),
      `scalar keyed step in ${bundler}: ${kept.bytes} bytes (${kept.brotli} Brotli)`,
    ).toEqual([])
  },
  120_000,
)

test.each(
  [...withoutKeyed, 'keyedStep', 'keyedCartLowered'].flatMap(name =>
    bundlers.map(bundler => ({ name, bundler })),
  ),
)(
  'the use $name, built by $bundler, writes no structured key and keeps no key codec',
  async ({ name, bundler }) => {
    const kept = await reading(name, bundler)
    expect(kept.modules.filter(module => keyCodec.includes(module))).toEqual([])
  },
  120_000,
)

test.each(bundlers)(
  'the use keyedStep, built by %s, keeps the write check its keyed list carries',
  async bundler => {
    const kept = await reading('keyedStep', bundler)
    expect(writeCheck.filter(module => !kept.modules.includes(module))).toEqual([])
  },
  120_000,
)

// Rule 27, W12 item 30: a declared set's reading, rebuilding and canonical order travel with
// `Sets.of`'s annotation (`setHeld`), so a use with no set keeps none of the set modules.
const setModules = ['ops/set', 'setHeld']

test.each(Object.keys(uses).flatMap(name => bundlers.map(bundler => ({ name, bundler }))))(
  'the use $name, built by $bundler, has no set and keeps no set module',
  async ({ name, bundler }) => {
    const kept = await reading(name, bundler)
    expect(kept.modules.filter(module => setModules.includes(module))).toEqual([])
  },
  120_000,
)

// Both keep the same MetaKit and Effect modules; Rolldown then cuts more statements out of
// Effect's. The done-when of W12 item 41 asks for 5%; the reading is 59%, so this holds the
// ratio where it is, and the item's claim stays open.
test('the literal costs a Worker no more than 1.65 times what it costs a page', async () => {
  const [page, worker] = await Promise.all([
    reading('literal', 'rolldown'),
    reading('literal', 'esbuild'),
  ])
  expect(worker.bytes / page.bytes).toBeLessThan(1.65)
}, 120_000)

test('the same literal read from the root entry is more than ten times larger in esbuild', async () => {
  const [fromRoot, fromSubpath] = [
    await inEsbuild(rootLiteral),
    await reading('literal', 'esbuild'),
  ]
  expect(
    fromRoot.bytes,
    `root ${fromRoot.bytes} bytes, subpath ${fromSubpath.bytes}`,
  ).toBeGreaterThan(fromSubpath.bytes * 10)
}, 120_000)
