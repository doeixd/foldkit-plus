# What the whole-entry pages run, 2026-12-23

At `5860e47f8`, 50 whole-entry pages exceeded their Brotli ceilings in `scripts/test/metakitBudgets.test.ts`. Each page imports every export of one entry. The measurement is for that bundle. The source paths below explain the work behind the growth. Brotli compresses shared code together, so the bundle delta cannot be assigned byte for byte to individual modules.

[Row 307](../decisions/307.md) asks which code can leave a page first. The whole-entry measurements and the smaller uses answer different questions. For example, the root exports the constructors for every kind of node, while a page that builds a literal needs only one. Retaining a module in the root gives no reason to add it to the literal's inventory.

The baseline for row 307 C is `f0ab3a706`. For a page that was within budget then, check cumulative growth against that baseline, including the separate allowance for `./for`. For a page already over, judge the changes together. In either case the new limit is the measured size of the landing revision, without headroom.

## Expressions and data

| Entries | Cost and boundary |
| --- | --- |
| `.`, `./build`, `./node`, `./expr` | `nodeTree` and `nodeParts` check the provenance of child nodes and take the constructor's inputs once (`8db2a2cb8`). `Node.Opaque` in `node.ts` gives a caller a view and checks what the caller returns through `callerView` and `logicalDomain` (`e1a74ad2e`, `95df2673e`). The opaque constructor owns that work. A path can hash its own node without the general key reader (`68b25e7ad`). |
| `./bool`, `./ord`, `./num`, `./opt`, `./str`, `./time`, `./for` | The builders accept terms and ordinary values. `ops/core` checks the term or takes a literal through `literalValue`. A caller can mutate an input after construction, so the copy belongs at construction. `a003f554e` removed the general parts reader from the data-literal path. |
| `./eq`, `./arr`, `./rec` | `nodeText` and `ops/eq` read complete tables in row order. `ops/arr` and `ops/rec` must distinguish stored indexes from fields and take field descriptors once (`7c07b92c8`, `472e06b9d`, `ae802e6a4`). `loweredTable` lets a reader use a table without constructing its tree. |
| `./fn`, `./operation`, `./policy` | `fnBuild` substitutes terms, `operationDefine` takes the operation signature and claims, and `policyMake` builds scoped terms. Checking descriptors and implementations where they enter prevents a caller changing a checked operation later (`cccc9ac0b`). Defining an operation needs its signature and the term constructors. Running it is a separate use. |
| `./domain`, `./inspect` | `domain/decimal` and `domain/money` read numeric options through `optionReads` (`703557f56`). `inspect` reads domain annotations, expression refinements and field Schemas. Its distinction between a missing key and an admitted null depends on the Schema reader (`202b5bf86`). |
| `./key`, `./address`, `./migration` | `keyCodec` takes wire data before decoding, and `address` uses its bounded segment reader (`f2d9fcf0e`). Checking canonical spelling requires the codec. `migrationRun` reads options and checks the resulting value. Supplied migration values are bound when crossing is requested (`1d44092ad`). |

## Steps, storage and generated pages

| Entries | Cost and boundary |
| --- | --- |
| `./transition`, `./machine`, `./interpreter` | A loaded step must keep its recorded checks through transforms (`ea76811c8`). `interpreterLoad` reads them through `listedChecks` and `loadedStages`. `transitionReassemble` compares them with live Schemas through `sameDuties`. Only the combination needs that comparison. `3b8da7166` split ordinary construction from reassembly. [Row 308](../decisions/308.md) identifies a further saving for machines that never combine the two. It requires changing how callers attach Schemas to a loaded step. |
| `./compile`, `./compile/stored`, `./artifact`, `./syntax` | `compileRows` emits `indexedByField` to check that a lookup by field can use the table's index (`f149232ec`). Stored definitions must also preserve write checks and validate the artifact. `artifactDecode` captures receiver choices before decoding (`f0685e32c`). The syntax tests exercise the registry, round trip, fingerprint and evaluation of both terms, so decoding belongs there. |
| `./lowered`, `./lowered/observed`, `./lowered/structured` | `loweredTable` supplies completeness and selector checks. Replay can reuse an index only if it matches the requested selector (`fd6b4016a`). Structured edits also require the matching declaration (`3d295f555`). [Row 309](../decisions/309.md) keeps the shared member order in `nodeOrder` off generated pages whose Schemas exclude sets. An unknown Schema cannot exclude them. |
| `./kept`, `./aggregates`, `./aggregates/sql` | `keptTable` preserves explicit keys through edits and reordering (`38cdcbd33`, `6244b21ce`). Distinct values, joins and groups share scalar key rules (`631aff411`). `aggregatesRun` evaluates folds. The SQL entry also needs predicate rendering, including SQLite's treatment of unsettled values (`4f88b9313`). |
| `./sql`, `./sql/stored`, `./graph/readiness` | SQL plans resolve column identity and bind related rows to a relation (`a8de383e1`, `f3f559f3e`). `sqlStoredCompile` also checks artifact evidence. `graph/readiness` lowers expressions to determine what SQL can answer. Keeping it separate lets callers match a graph without that lowering. |

## Checks, evidence and diagnostics

| Entries | Cost and boundary |
| --- | --- |
| `./graph`, `./graph/prune`, `./change`, `./pairs` | `graph/prune` rebuilds terms with the same checked constructors as other builders. `changePlan` uses path footprints to decide which changes matter (`842a5e03f`). `pairs` also dispatches both orders and compares the outcomes. A footprint alone cannot establish agreement. |
| `./abstract`, `./prove`, `./conformance`, `./pass/laws` | `abstract/check` checks and replays the same goal (`6d5e1e810`). `prove/transition` must account for write preconditions in step order (`2cb4d0c89`, `6a4c4fede`). Conformance exports mutant equivalence, which uses the prover. `passes/laws` asks `comparedCases` whether every part of a claim was compared (`b4a8642f8`, `5a4995420`). It can distinguish an empty comparison from a success without calling the prover. |
| `./tooling`, `./tooling/verify` | `toolingManifest` identifies artifacts and their definitions. The separate `toolingVerify` runs history, proof and temporal checks and scrubs witnesses. Manifest readers need the identities of those definitions without running their verifiers. |
| `./history`, `./temporal`, `./vitest` | `historyPretty` and `temporalPretty` use the machine's value codecs to print even a failed check without exposing a secret. The matchers exercise those printers. `historyHidden`, `historyRedactedMarkers` and `historyEntryEncode` distinguish marker-shaped data from secrets and check what can be written (`188f37890`, `7a57e4c3c`). Bypassing the codecs for diagnostic output would break that guarantee. |

### A remaining boundary in history

`0284a5d7e` moved expression decoding out of `historySchema`. At the measured revision, `historyPretty.valuePrinter` still calls `getMachineCodecs` for its state and arm codecs. That function also constructs the recorded, authored, generated and witness schemas. Only `historyCodec` reads the resulting `historySchema` field. The full schema could be built at that read while keeping the shared secret-flow check and value codecs. The import graph still reaches `historyWire` through other readers. This is a candidate for a separate measurement, with no assumed byte saving.

## Decision on measured costs

The maintainer authorized documented adjustments on 2026-12-23. The two comparison builds use the same workspace toolchain, with each revision's published package built in isolation. The test is [metakitBudgets.test.ts](../../../../scripts/test/metakitBudgets.test.ts). The [last CI run before these reductions](https://github.com/doeixd/foldkit-plus/actions/runs/51497856407) reported 68 byte failures and no module failures. These tables record the new local measurements, not that CI run.

We first tested which code could leave. The shared plain-record reader removed a module from twelve uses (`5860e47f8`). The expression prototype now takes the key reader it needs. Literal pages lost `foreignNames` and saved 1,927 minified bytes in Rolldown and 1,125 in esbuild (`a7bc716d7` versus `5860e47f8`). In `04df76424`, fixed-scale codecs go straight to the typed decimal reader. The domain entry still reaches `nodeOrder` through equality. Both loader examples lost `literalValue` because all bundle profiles require scalar literals. The module checks now enforce those removals.

The adjustment sets 67 higher limits and five lower ones to the measured bytes. Two cold-step assertions share a test. Every other limit stays in place. If the shared costs shrink, lower the corresponding limits again. The recorded numbers do not justify carrying the same modules into another use.

### Whole entries, Brotli bytes

| Page | At `f0ab3a706` | Previous limit | Measured at `04df76424` | Change to limit |
| --- | ---: | ---: | ---: | ---: |
| `.` | 133746 | 127150 | 138389 | +11239 |
| `./abstract` | 99709 | 94000 | 102763 | +8763 |
| `./domain` | 37356 | 38046 | 36279 | -1767 |
| `./aggregates` | 31861 | 29310 | 32774 | +3464 |
| `./aggregates/sql` | 58180 | 61392 | 62155 | +763 |
| `./artifact` | 117472 | 110520 | 123682 | +13162 |
| `./fn` | 59808 | 56380 | 59191 | +2811 |
| `./machine` | 127385 | 121470 | 130003 | +8533 |
| `./history` | 163017 | 145890 | 174722 | +28832 |
| `./migration` | 66478 | 65450 | 69205 | +3755 |
| `./inspect` | 44612 | 46059 | 46538 | +479 |
| `./interpreter` | 85941 | 77730 | 86032 | +8302 |
| `./compile` | 80398 | 79130 | 84367 | +5237 |
| `./compile/stored` | 84416 | 81630 | 89292 | +7662 |
| `./pass/laws` | 6960 | 6400 | 6960 | +560 |
| `./lowered` | 21146 | 19790 | 22936 | +3146 |
| `./lowered/structured` | 4519 | 4070 | 4433 | +363 |
| `./lowered/observed` | 11203 | 11550 | 12020 | +470 |
| `./vitest` | 63935 | 46410 | 79957 | +33547 |
| `./graph` | 63969 | 57720 | 61272 | +3552 |
| `./graph/prune` | 46656 | 40560 | 43743 | +3183 |
| `./graph/readiness` | 72695 | 65440 | 71002 | +5562 |
| `./policy` | 88184 | 80900 | 89509 | +8609 |
| `./operation` | 46650 | 41350 | 48690 | +7340 |
| `./syntax` | 96350 | 87500 | 100797 | +13297 |
| `./pairs` | 100629 | 97560 | 102657 | +5097 |
| `./temporal` | 161366 | 147020 | 168876 | +21856 |
| `./tooling` | 90950 | 88570 | 95062 | +6492 |
| `./tooling/verify` | 217712 | 223563 | 226946 | +3383 |
| `./sql` | 115632 | 110300 | 117200 | +6900 |
| `./sql/stored` | 135602 | 127860 | 138217 | +10357 |
| `./prove` | 177500 | 167000 | 181696 | +14696 |
| `./conformance` | 281808 | 262670 | 292085 | +29415 |
| `./build` | 73451 | 70340 | 73375 | +3035 |
| `./node` | 14104 | 11250 | 18741 | +7491 |
| `./expr` | 66709 | 58830 | 67376 | +8546 |
| `./transition` | 100114 | 93990 | 102890 | +8900 |
| `./bool` | 8045 | 7600 | 7853 | +253 |
| `./eq` | 16833 | 16790 | 18493 | +1703 |
| `./opt` | 8195 | 7800 | 9016 | +1216 |
| `./ord` | 14886 | 14730 | 14757 | +27 |
| `./num` | 9780 | 9330 | 9891 | +561 |
| `./time` | 8974 | 8550 | 8812 | +262 |
| `./str` | 10618 | 10440 | 11639 | +1199 |
| `./arr` | 58000 | 56630 | 58788 | +2158 |
| `./change` | 71297 | 63830 | 67675 | +3845 |
| `./kept` | 53617 | 47470 | 53200 | +5730 |
| `./key` | 45068 | 44670 | 47702 | +3032 |
| `./address` | 32254 | 31930 | 32404 | +474 |
| `./for` | 27768 | 29477 | 30425 | +948 |
| `./rec` | 39707 | 41289 | 42252 | +963 |

### Uses, minified bytes except cold and share

| Page | At `f0ab3a706` | Previous limit | Measured at `04df76424` | Change to limit |
| --- | ---: | ---: | ---: | ---: |
| `cold` | 65815 | 65170 | 67045 | +1875 |
| `share` | 41338 | 40290 | 42568 | +2278 |
| `literal/rolldown` | 19171 | 18540 | 17626 | -914 |
| `literal/esbuild` | 27713 | 26950 | 26926 | -24 |
| `compare/rolldown` | 53081 | 37480 | 44988 | +7508 |
| `compare/esbuild` | 62433 | 46680 | 53960 | +7280 |
| `step/rolldown` | 212254 | 213110 | 214071 | +961 |
| `counter/rolldown` | 209284 | 210110 | 210618 | +508 |
| `cart/rolldown` | 232139 | 233060 | 235796 | +2736 |
| `stepAlone/rolldown` | 53888 | 44960 | 51405 | +6445 |
| `stepAlone/esbuild` | 62722 | 53920 | 60034 | +6114 |
| `load/rolldown` | 94672 | 77610 | 94191 | +16581 |
| `load/esbuild` | 106595 | 89600 | 106030 | +16430 |
| `counterLoaded/rolldown` | 90939 | 73470 | 90017 | +16547 |
| `counterLoaded/esbuild` | 102834 | 85420 | 101836 | +16416 |
| `machine/rolldown` | 242098 | 236200 | 248771 | +12571 |
| `keyedStep/rolldown` | 252080 | 252480 | 255904 | +3424 |
| `judge/rolldown` | 159744 | 139590 | 147181 | +7591 |
| `judge/esbuild` | 420789 | 405150 | 408271 | +3121 |
| `operation/rolldown` | 78118 | 83416 | 83338 | -78 |
| `operation/esbuild` | 338535 | 342813 | 342735 | -78 |

`cold` is the Brotli size of decoding a stored state and running Add. `share` subtracts the Schema-only build. Both include the checks on transition inputs, output and recorded writes. The named usage limits apply independently to each bundler.

- `compare`, `stepAlone` and `judge` share the evaluator's checks for held values, partial inputs and caller-supplied operations. `implementationTable` and `optionReads` verify what the reader is given. The evaluator must distinguish a complete list from a partial list before it can return an answer. Specializing the path reader remains a separate design problem.
- `load` and `counterLoaded` also reconstruct checks through `loadedStages` and `listedChecks` (`ea76811c8`, `172d11f56`). Both must validate paths and per-write absence, even for a small machine. They stay free of Schema.
- `step`, `counter`, `cart` and `keyedStep` preserve write duties, read indexes through `loweredTable` and restore storage under the selected write plan. The key on an explicit entry need not be the field value. The real-use growth in Rolldown is under 2% for each versus `f0ab3a706`.
- `machine` still reaches `transitionReassemble` and `sameDuties` through `transitionPreserve` even without a loaded arm. This is a temporary cost until [row 308](../decisions/308.md) separates the APIs. Do not book its projected saving before measuring the replacement. [Row 309](../decisions/309.md) already lets compiled pages drop the set reader where the Schema rules out sets.
- `operation` still validates a signature, but shares the definition error formatter. Keeping its limit separate from `literal` checks the combined cost of the specialized and general readers.

## A2a ordered Hold goals

Against `ab2d2e07d`, the isolated proof change grew only `prove/transition.ts` in the three affected inventories (795 to 797 bytes before compression). Each caller needs the ordered check. The prover exports it directly, tooling verification calls it for a transition claim, and conformance calls it to refute a mutant in `mutantReport.ts`. Splitting off record checks would leave the same code reachable in each page. A later duplicate must never excuse an earlier invalid field. The measurements set the exact Brotli limits for `./prove` (181696 to 181861), `./tooling/verify` (226946 to 227215) and `./conformance` (292085 to 292233). The other 254 passing checks and the conditional skip were unchanged.

## History printers and decoding

Against `2811d670c`, moving envelope construction to the decoder cuts `Temporal.pretty(result, machine)` from 69845 to 69563 Brotli bytes with Rolldown and 158455 to 158210 with esbuild. The whole temporal entry falls from 168876 to 168751. `History.pretty` already omits machine codecs and stays at 25401 and 94917 respectively. The whole history entry grows from 174722 to 174827. It still needs both the machine checks and the decoder, including a separate cache for the envelope. The smaller printer and avoiding envelope work for every machine that only prints justify those 105 bytes. The decoder shares exact entry fields with recorded histories and caches by state codec identity. Every machine still passes its own secret-flow and arm checks.

## Destination measurements

The comparison separates the proof, diagnostic and history changes through `46fe2587e` from the destination change in `2d36ed5b7`. All three measurements use the same published-package build. Entry and cold sizes are Brotli bytes, uses are minified bytes. The last column names the largest growing modules in rendered bytes since the ordered proof change. It does not divide compressed bytes among modules.

- An artifact field has exactly one receiver plan after descriptor checking. Reusing that plan removes the independent reconstruction caches, keyed tree and set constructors from the artifact and syntax pages. Those two limits and the history entry limit drop to their measurements. History also uses the receiver check and saves more there than its own new envelope cache costs.
- A destination that takes an array or set must read whole rows and reject a partial list. The shared step and counter use the writer even when one particular state contains only numbers. A loaded counter already skips that derivation. Lowered pages have their own throwing boundary for the same row reader. A page patch without a field declaration has to honor a previous set or held list. A declared field uses its plan instead. The two loaded esbuild fixtures are one byte past their old limits with unchanged module lists. Neither loads the general planner. The new platform helper captures Set insertion for patches and declared sets, and uses positions so a replaced iterator cannot supply different rows.
- Replay checks the index against the destination selector. Dropping that check trusts an entry label that can disagree with the row. A prover asking about a nested literal now uses the actual destination plan, so an unreachable later write cannot hide an invalid child.
- Restoring the required symbol diagnostic reduced the rendered key reader by three bytes. On several entries Brotli still produced a larger stream. The isolated diagnostic build reproduced that change even without the destination work. A page that compares literals needs the key reader. The test still demands the original wording. An equal rendered length is not byte identity. The evaluation version changed too, and compression can move in either direction.

The 32 raised whole-entry limits add 3801 bytes across separate fixtures. The three lowered limits remove 16349. These sums describe the test inventory, not one download. All changes are exact, with no allowance for future growth. The module checks, timing limits and fixture programs remain unchanged.

| Page | Old limit | Before destinations | New limit | Measured cause |
| --- | ---: | ---: | ---: | --- |
| `.` | 138389 | 138409 | 138614 | writeHoldRun +182, platform +137 |
| `./abstract` | 102763 | 102756 | 103032 | writeHoldRun +180, loweredTable +151 |
| `./artifact` | 123682 | 123607 | 115938 | receiver plan replaces reconstruction |
| `./machine` | 130003 | 130020 | 130447 | keyRow +507, loweredObservedTable +452 |
| `./history` | 174722 | 174798 | 174289 | historyCodec +2245, loweredObservedTable +454 |
| `./migration` | 69205 | 69166 | 69354 | writeHoldRun +180, writeHolds +135 |
| `./interpreter` | 86032 | 86106 | 86074 | compression after literal key and version changes |
| `./compile` | 84367 | 84367 | 84672 | loweredRows +729, writeHoldRun +184 |
| `./compile/stored` | 89292 | 89310 | 89368 | writeHoldRun +180, writeHolds +131 |
| `./lowered` | 22936 | 22936 | 23043 | loweredRows +372, loweredRefusal +158 |
| `./lowered/observed` | 12020 | 12020 | 12198 | loweredTable +464, loweredRefusal +383 |
| `./graph/prune` | 43743 | 43751 | 43751 | compression after literal key and version changes |
| `./policy` | 89509 | 89476 | 89617 | writeHoldRun +180, writeHolds +135 |
| `./syntax` | 100797 | 100711 | 92625 | receiver plan replaces reconstruction |
| `./pairs` | 102657 | 102613 | 102745 | writeHoldRun +180, writeHolds +131 |
| `./temporal` | 168876 | 168694 | 169087 | keyRow +507, loweredObservedTable +454 |
| `./tooling` | 95062 | 95136 | 95071 | writeHoldRun +180, writeHolds +131 |
| `./tooling/verify` | 227215 | 226954 | 227458 | transition +1054, keyRow +507 |
| `./sql` | 117200 | 117256 | 117303 | writeHoldRun +180, loweredTable +151 |
| `./sql/stored` | 138217 | 138244 | 138438 | writeHoldRun +180, writeHolds +135 |
| `./prove` | 181861 | 182140 | 182265 | transition +1052, writeHoldsOf +218 |
| `./build` | 73375 | 73362 | 73443 | writeHoldRun +180, writeHolds +131 |
| `./path` | 24033 | 23859 | 24054 | loweredTable +540, writeHoldRun +180 |
| `./expr` | 67376 | 67335 | 67406 | compression after literal key and version changes |
| `./transition` | 102890 | 102828 | 102947 | writeHoldRun +180, platform +137 |
| `./bool` | 7853 | 7854 | 7854 | compression after literal key and version changes |
| `./opt` | 9016 | 9054 | 9054 | compression after literal key and version changes |
| `./num` | 9891 | 9898 | 9898 | compression after literal key and version changes |
| `./str` | 11639 | 11645 | 11645 | compression after literal key and version changes |
| `./arr` | 58788 | 58738 | 58870 | writeHoldRun +182, writeHolds +135 |
| `./change` | 67675 | 67683 | 67683 | compression after literal key and version changes |
| `./kept` | 53200 | 53235 | 53235 | compression after literal key and version changes |
| `./key` | 47702 | 47702 | 47753 | writeHoldRun +182, writeHolds +135 |
| `./for` | 30425 | 30422 | 30528 | writeHoldRun +180, writeHolds +135 |
| `./rec` | 42252 | 42275 | 42356 | writeHoldRun +180, writeHolds +131 |
| `cold` | 67045 | 67038 | 67160 | writer and whole rows |
| `share` | 42568 | 42561 | 42683 | writer and whole rows |
| `step/rolldown` | 214071 | 214068 | 214414 | writer and whole rows |
| `counter/rolldown` | 210618 | 210615 | 210961 | writer and whole rows |
| `cart/rolldown` | 235796 | 235793 | 236113 | writer and whole rows |
| `load/esbuild` | 106030 | 106027 | 106031 | minified output, module list unchanged |
| `counterLoaded/esbuild` | 101836 | 101833 | 101837 | minified output, module list unchanged |
| `keyedCartLowered/esbuild` | 53040 | 52670 | 53096 | page hold and whole rows |
| `machine/rolldown` | 248771 | 248768 | 249113 | writer and whole rows |
| `keyedStep/rolldown` | 255904 | 255901 | 256224 | writer and whole rows |

## Lifted writes and constructed rows

The old limits are those at `5e4f838af`. The middle column includes the owner check at step time (`8947097e2`) and the constructed-row and conditional-source checks in proof revision 18 (`0b2eee3fd`). Only the prover, conformance and tooling verification entries grew when the proof changed. Checking the chosen list source and the receiving field before assuming that a later write fails prevents a false proof.

The first budget experiment still failed in both bundlers. The standalone step had to import the path comparison just to decide whether a previous Option belonged to the parent. Prefixing the owner paths and target together preserves equality and ancestry, so decide once at lift time. An intermediate implementation passed the decision to every plan constructor. That made even a page that only builds a record load the previous-value wrapper. Keeping the wrapper in the shift operation removes that dependency.

The final column retains every module check. Set 9 limits higher and 18 lower, leaving the rest of the 106 unchanged. Across separate whole-entry fixtures the increases total 658 bytes and the decreases total 254 bytes. The fixtures overlap. Whole entries and cold measurements use Brotli bytes, bundler fixtures use minified bytes, and module deltas use rendered bytes. Compression can move even where no module grew.

| Fixture | Old limit | Runtime ownership | Lift-time ownership, new limit | Attribution |
| --- | ---: | ---: | ---: | --- |
| `.` | 138614 | 138626 | 138625 | writeHolds +352, transitionLift +212 |
| `./abstract` | 103032 | 103006 | 102958 | compression after writer changes |
| `./artifact` | 115938 | 116172 | 115991 | compression after writer changes |
| `./machine` | 130447 | 130540 | 130463 | writeHolds +352, transitionLift +212 |
| `./history` | 174289 | 174191 | 174384 | writeHolds +352, transitionLift +212 |
| `./interpreter` | 86074 | 86196 | 86072 | compression after writer changes |
| `./compile/stored` | 89368 | 89358 | 89358 | compression after writer changes |
| `./syntax` | 92625 | 92755 | 92773 | compression after writer changes |
| `./pairs` | 102745 | 102836 | 102697 | compression after writer changes |
| `./temporal` | 169087 | 169102 | 169072 | compression after writer changes |
| `./tooling/verify` | 227458 | 227725 | 227494 | transition +643, writeHolds +352 |
| `./sql/stored` | 138438 | 138424 | 138420 | compression after writer changes |
| `./prove` | 182265 | 182459 | 182233 | transition +641 |
| `./conformance` | 292233 | 292776 | 292414 | transition +645 |
| `./expr` | 67406 | 67351 | 67351 | compression after writer changes |
| `./transition` | 102947 | 103065 | 103065 | writeHolds +352, transitionLift +212 |
| `cold` | 67160 | 67176 | 67133 | smaller step |
| `share` | 42683 | 42699 | 42656 | smaller step |
| `step/rolldown` | 214414 | 214640 | 214372 | smaller step |
| `counter/rolldown` | 210961 | 211187 | 210919 | smaller step |
| `cart/rolldown` | 236113 | 236339 | 236071 | smaller step |
| `stepAlone/rolldown` | 51405 | 51733 | 51363 | smaller step |
| `stepAlone/esbuild` | 60034 | 60366 | 59992 | smaller step |
| `load/esbuild` | 106031 | 106257 | 105989 | smaller step |
| `counterLoaded/esbuild` | 101837 | 102063 | 101795 | smaller step |
| `machine/rolldown` | 249113 | 249339 | 249313 | lifted writes |
| `keyedStep/rolldown` | 256224 | 256450 | 256182 | smaller step |

## List terms and keyed destinations

Measured 2026-12-24 in isolated builds. The draft overlays `009606909`. The final build overlays `b3475f98c` with the sources committed as `0d467c882`. Entries show Brotli bytes. Named uses show minified bytes. Cold and share are Brotli. The final column identifies leading module increases in the uncompressed output where the bundler reports them. They overlap across pages and do not add up to the compressed change.

A duplicate no longer aborts evaluation of an expression. The edit needs a fallback to ordered rows, while a keyed destination must still reject duplicates. The hold checks row fields first. This preserves an earlier invalid write and exposes a null inside a duplicate row. The prior version let both disappear behind an index error. A judge or residual that knows the rows must also project them inside Options and Sets. The general evaluator and its consumers carry these decisions even if an individual program has no duplicate.

The first implementation pulled the selector module onto a page with a single scalar key. The compiler now selects the field-only hold when all keyed leaves use fields. The draft below already includes that saving. The final projection also preserves definitions by identity and visits data properties without invoking getters. The draft structured entry still linked the whole table implementation to edit an existing table. The final entry uses the operations supplied by its maker. Only pages that construct a table need its constructor.

Raised 63 limits, with zero additional margin. Limits with existing headroom stay unchanged when the page fits. The keyed cart now uses `loweredEdit` for replacement and rebuilding, previously in `loweredRows`. It still excludes `loweredSelector`. In the initial combined implementation the cart measured 56370 and 57351 bytes in Rolldown and esbuild respectively. The other module and exclusion checks remain in force.

| Entry or use | Previous limit | Draft | Final limit | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 138625 | 139201 | 139125 | loweredTable +2159, nodeText +886 |
| `./abstract` | 102958 | 103180 | 103180 | loweredTable +831, writeHolds +629 |
| `./domain` | 36279 | 36305 | 36305 | nodeText +248 |
| `./aggregates` | 32774 | 32903 | 32903 | loweredTable +829, nodeText +248 |
| `./artifact` | 115991 | 116453 | 116423 | loweredTable +2153, nodeText +884 |
| `./fn` | 59191 | 59385 | 59385 | loweredTable +829, nodeText +248 |
| `./machine` | 130463 | 131011 | 131045 | loweredTable +1642, nodeText +886 |
| `./history` | 174384 | 174910 | 174911 | loweredTable +2157, nodeText +886 |
| `./migration` | 69354 | 69631 | 69631 | loweredTable +978, writeHolds +647 |
| `./interpreter` | 86072 | 86588 | 86561 | nodeText +1852, loweredTable +497 |
| `./compile` | 84672 | 86519 | 86596 | keyedTable +2448, loweredTable +2155 |
| `./compile/stored` | 89358 | 89810 | 89818 | loweredTable +1564, compileScope +905 |
| `./lowered` | 23043 | 24518 | 25068 | keyRow +3599, keyedTable +2458 |
| `./lowered/structured` | 4433 | 10249 | 5526 | keyRow +3064, loweredTable +2477 |
| `./lowered/observed` | 12198 | 12301 | 12400 | loweredSelector +2052, keyedTable +835 |
| `./vitest` | 79957 | 80211 | 80084 | loweredSelector +718, keyedTable +683 |
| `./graph` | 61272 | 61626 | 61647 | nodeText +1850, platform +219 |
| `./graph/prune` | 43751 | 44055 | 44053 | nodeText +1850, platform +219 |
| `./graph/readiness` | 71002 | 71296 | 71344 | nodeText +1852, platform +219 |
| `./policy` | 89617 | 90036 | 90035 | nodeText +1850, writeHolds +647 |
| `./operation` | 48690 | 48707 | 48707 | nodeText +248 |
| `./syntax` | 92773 | 93022 | 93115 | loweredTable +2151, nodeText +884 |
| `./pairs` | 102697 | 103239 | 103177 | loweredTable +1521, nodeText +884 |
| `./temporal` | 169072 | 169626 | 169462 | loweredTable +1525, nodeText +884 |
| `./tooling` | 95071 | 95654 | 95575 | loweredTable +1640, nodeText +882 |
| `./tooling/verify` | 227494 | 228095 | 228166 | loweredTable +1646, nodeText +886 |
| `./sql` | 117303 | 117765 | 117760 | nodeText +1854, writeHolds +631 |
| `./sql/stored` | 138420 | 138728 | 138662 | loweredTable +1523, nodeText +882 |
| `./prove` | 182233 | 182840 | 182723 | loweredTable +1642, nodeText +880 |
| `./conformance` | 292414 | 293203 | 293026 | loweredTable +2157, nodeText +882 |
| `./build` | 73443 | 73931 | 73976 | loweredTable +2149, nodeText +882 |
| `./node` | 18741 | 18752 | 18752 | nodeText +248 |
| `./path` | 24054 | 24194 | 24194 | writeHolds +625, nodeText +246 |
| `./expr` | 67351 | 67695 | 67673 | nodeText +1850, platform +229 |
| `./transition` | 103065 | 103508 | 103523 | loweredTable +2153, nodeText +884 |
| `./eq` | 18493 | 18559 | 18559 | nodeText +248 |
| `./str` | 11645 | 11678 | 11678 | nodeText +248 |
| `./arr` | 58870 | 59407 | 59383 | loweredTable +2155, nodeText +884 |
| `./change` | 67683 | 67963 | 68011 | nodeText +1850, platform +221 |
| `./keyed` | 20300 | 20328 | 20364 | keyedTable +683, loweredKey +89 |
| `./kept` | 53235 | 53470 | 53470 | loweredTable +829, keyedTable +337 |
| `./key` | 47753 | 48028 | 48028 | loweredTable +976, writeHolds +627 |
| `./for` | 30528 | 30969 | 30927 | loweredTable +1517, nodeText +882 |
| `./rec` | 42356 | 42530 | 42530 | writeHolds +643, nodeText +246 |
| `cold` | 67133 | 67347 | 67347 | write plan and term evaluation |
| `share` | 42656 | 42870 | 42870 | write plan and term evaluation |
| `compare/rolldown` | 44988 | 45129 | 45129 | Option projection |
| `compare/esbuild` | 53960 | 54099 | 54099 | Option projection |
| `step/rolldown` | 214372 | 214892 | 214892 | write plan and term evaluation |
| `counter/rolldown` | 210919 | 211439 | 211439 | write plan and term evaluation |
| `cart/rolldown` | 236071 | 237278 | 237224 | term edits and destination checks |
| `stepAlone/rolldown` | 51363 | 51509 | 51509 | write plan and term evaluation |
| `stepAlone/esbuild` | 59992 | 60151 | 60151 | write plan and term evaluation |
| `load/rolldown` | 94191 | 94676 | 94676 | write plan and term evaluation |
| `load/esbuild` | 105989 | 106533 | 106533 | write plan and term evaluation |
| `counterLoaded/rolldown` | 90017 | 90502 | 90502 | write plan and term evaluation |
| `counterLoaded/esbuild` | 101795 | 102339 | 102339 | write plan and term evaluation |
| `keyedCartLowered/rolldown` | 52230 | 53593 | 53619 | field hold and list edits |
| `keyedCartLowered/esbuild` | 53096 | 54534 | 54560 | field hold and list edits |
| `machine/rolldown` | 249313 | 249833 | 249833 | write plan and term evaluation |
| `keyedStep/rolldown` | 256182 | 257665 | 257642 | term edits and destination checks |
| `judge/rolldown` | 147181 | 148307 | 148254 | known list projection |
| `judge/esbuild` | 408271 | 409414 | 409363 | known list projection |

## Destination key admission

Measured 2026-12-24 over `827bde404`. Units follow the preceding table. The earlier measurement assumed selector equality established key admission. Both a fractional key at an integer destination and a negative key copied into a positive-only index disproved that assumption. Deferring the error until the final state check can make a later duplicate hide the earlier failure.

The stored compiler adds 6382 Brotli bytes. It now derives the same portable check as the rest of the compiler from the exact key Schema registered when the key was defined. The largest new modules are schema rebuilding, check compilation and schema freezing. Reading unchecked annotations would skip the rebuild that authenticates the check. Putting the check compiler on every key constructor would charge programs that never compile. Keep this cost at compilation. Generated pages receive data only and reuse their existing validator. A custom filter without a portable check refuses lowering. A direct scalar-keyed page keeps the common branch for incremental checks but no selector reader.

The other material cost is looking up an old row after the writer has closed a nested key record. The writer probes only the selected fields and skips speculative conversion if an accessor could be read before an earlier refusal. Both interpreters use this operation. The cold step increases 97 Brotli bytes. The structured edit entry stays at 5526. Set 43 limits higher and 1 lower at the measurements with no new margin or module allowances.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 139125 | 139334 | 209 | placeBefore +1133, writeHolds +404, arrKeyed +11 |
| `./abstract` | 103180 | 103501 | 321 | placeBefore +1131, writeHolds +402 |
| `./artifact` | 116423 | 116580 | 157 | placeBefore +1127, writeHolds +402 |
| `./machine` | 131045 | 131229 | 184 | placeBefore +1133, writeHolds +404 |
| `./history` | 174911 | 175087 | 176 | placeBefore +1133, writeHolds +404 |
| `./migration` | 69631 | 69765 | 134 | placeBefore +1131, writeHolds +402 |
| `./interpreter` | 86561 | 86473 | -88 | loweredWrittenTable +10 |
| `./compile` | 86596 | 86955 | 359 | placeBefore +1135, loweredRows +1067, writeHolds +404 |
| `./compile/stored` | 89818 | 96200 | 6382 | schemaRebuild +6896, checkOf +4863, schemaFreeze +3402 |
| `./lowered` | 25068 | 25408 | 340 | placeBefore +1133, loweredRows +1067, keyRow +173 |
| `./lowered/observed` | 12400 | 12426 | 26 | loweredSelector +66 |
| `./vitest` | 80084 | 80279 | 195 | placeBefore +1131, writeHolds +402 |
| `./policy` | 90035 | 90156 | 121 | placeBefore +1131, writeHolds +402 |
| `./syntax` | 93115 | 93217 | 102 | placeBefore +1133, writeHolds +402 |
| `./pairs` | 103177 | 103350 | 173 | placeBefore +1131, writeHolds +402 |
| `./temporal` | 169462 | 169787 | 325 | placeBefore +1131, writeHolds +404 |
| `./tooling` | 95575 | 95759 | 184 | placeBefore +1127, writeHolds +402 |
| `./tooling/verify` | 228166 | 228319 | 153 | placeBefore +1133, writeHolds +404 |
| `./sql` | 117760 | 117968 | 208 | placeBefore +1133, writeHolds +402 |
| `./sql/stored` | 138662 | 138926 | 264 | placeBefore +1133, writeHolds +402 |
| `./prove` | 182723 | 183104 | 381 | placeBefore +1133, writeHolds +402 |
| `./conformance` | 293026 | 293318 | 292 | placeBefore +1135, writeHolds +404 |
| `./build` | 73976 | 74184 | 208 | placeBefore +1131, writeHolds +402 |
| `./path` | 24194 | 24373 | 179 | placeBefore +1127, writeHolds +402 |
| `./expr` | 67673 | 67706 | 33 | shared module compression |
| `./transition` | 103523 | 103643 | 120 | placeBefore +1133, writeHolds +402 |
| `./arr` | 59383 | 59638 | 255 | placeBefore +1127, writeHolds +404, arrKeyed +11 |
| `./key` | 48028 | 48197 | 169 | placeBefore +1127, writeHolds +402, keyRow +173 |
| `./for` | 30927 | 31128 | 201 | placeBefore +1127, writeHolds +402 |
| `./rec` | 42530 | 42688 | 158 | placeBefore +1129, writeHolds +402 |
| `cold` | 67347 | 67444 | 97 | matching prior rows |
| `share` | 42870 | 42967 | 97 | matching prior rows |
| `step/rolldown` | 214892 | 215567 | 675 | matching prior rows |
| `counter/rolldown` | 211439 | 212114 | 675 | matching prior rows |
| `cart/rolldown` | 237224 | 237900 | 676 | matching prior rows |
| `stepAlone/esbuild` | 60151 | 60155 | 4 | matching prior rows |
| `load/rolldown` | 94676 | 94685 | 9 | key declaration lookup |
| `load/esbuild` | 106533 | 106539 | 6 | key declaration lookup |
| `counterLoaded/rolldown` | 90502 | 90511 | 9 | key declaration lookup |
| `counterLoaded/esbuild` | 102339 | 102345 | 6 | key declaration lookup |
| `keyedCartLowered/rolldown` | 53619 | 54015 | 396 | incremental admission branch |
| `keyedCartLowered/esbuild` | 54560 | 54954 | 394 | incremental admission branch |
| `machine/rolldown` | 249833 | 250508 | 675 | matching prior rows |
| `keyedStep/rolldown` | 257642 | 258325 | 683 | matching prior rows |

## Record keys and partial reads

Measured 2026-12-24 against the sizes at `3908823e1`. Units follow the preceding table. The maintainer approved budget changes with recorded reasons. These are the exact observed sizes. No module allowances change.

Two failures require the extra work. A reader checked a property once and then consulted the caller again while projecting a nested table. An independent run with just the initial snapshot repair raised the Rolldown machine by 312 bytes. The final implementation shares the existing Option reader. A record writer combined all index signatures into one type even for keys covered by just one of them. This changed literal null to an Option and lost live Options in replay. Retaining each declaration and checking overlaps at construction accounts for most of the remaining increase. The shared plan also reaches scalar examples because they use the general Schema compiler.

The standalone Rolldown step changes by 210 bytes. The general Rolldown step changes by 4178 bytes. The cold step changes by 1658 Brotli bytes. The journal entry changes by -914 Brotli bytes because it reuses the schema-aware replay implementation. Passing executable selectors on a page would move Schema work into the generated program. A page instead refuses an unsupported key-dependent plan by name.

62 ceilings increase and 3 decrease. Unchanged ceilings retain the previous headroom or exact measurement. The last column names growing source modules before compression, so the figures do not add up to the Brotli delta.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 139334 | 140983 | 1649 | writeHoldsShape +5200, variantWrite +1006 |
| `./abstract` | 103501 | 104735 | 1234 | writeHoldsShape +5196, writeHolds +704 |
| `./domain` | 36305 | 36260 | -45 | shared module compression |
| `./aggregates` | 32903 | 32989 | 86 | copyWalk +426, readOnce +55 |
| `./aggregates/sql` | 62155 | 62248 | 93 | absenceWrite +175 |
| `./artifact` | 116580 | 118284 | 1704 | writeHoldsShape +5198, variantWrite +1004 |
| `./fn` | 59385 | 59463 | 78 | copyWalk +426, readOnce +55 |
| `./machine` | 131229 | 133220 | 1991 | writeHoldsShape +5190, transitionObserveReplay +3886 |
| `./history` | 175087 | 177054 | 1967 | writeHoldsShape +5208, transitionObserveReplay +3884 |
| `./migration` | 69765 | 71273 | 1508 | writeHoldsShape +5176, writeHolds +702 |
| `./interpreter` | 86473 | 86729 | 256 | copyWalk +426, partial +241 |
| `./compile` | 86955 | 88440 | 1485 | writeHoldsShape +5190, writeHolds +704 |
| `./compile/stored` | 96200 | 97435 | 1235 | writeHoldsShape +5194, writeHolds +704 |
| `./lowered` | 25408 | 25546 | 138 | copyWalk +426, readOnce +55 |
| `./lowered/observed` | 12426 | 12434 | 8 | loweredObservedTable +104, loweredObserved +40 |
| `./vitest` | 80279 | 82130 | 1851 | writeHoldsShape +5178, transitionObservePlan +1626 |
| `./graph` | 61647 | 61778 | 131 | copyWalk +426, partial +241 |
| `./graph/prune` | 44053 | 44276 | 223 | copyWalk +426, partial +241 |
| `./graph/readiness` | 71344 | 71577 | 233 | copyWalk +426, partial +241 |
| `./policy` | 90156 | 91681 | 1525 | writeHoldsShape +5202, writeHolds +708 |
| `./operation` | 48707 | 48786 | 79 | copyWalk +432, readOnce +55 |
| `./syntax` | 93217 | 94900 | 1683 | writeHoldsShape +5194, writeHoldsRestCodec +764 |
| `./pairs` | 103350 | 104645 | 1295 | writeHoldsShape +5180, writeHolds +702 |
| `./temporal` | 169787 | 171380 | 1593 | writeHoldsShape +5208, transitionObservePlan +1626 |
| `./tooling` | 95759 | 97090 | 1331 | writeHoldsShape +5190, writeHolds +704 |
| `./tooling/verify` | 228319 | 230197 | 1878 | writeHoldsShape +5210, transitionObserveReplay +3878 |
| `./sql` | 117968 | 119528 | 1560 | writeHoldsShape +5184, variantWrite +1000 |
| `./sql/stored` | 138926 | 140580 | 1654 | writeHoldsShape +5198, variantWrite +1004 |
| `./sql/writer` | 108919 | 110628 | 1709 | writeHoldsShape +5184, variantWrite +1000 |
| `./prove` | 183104 | 184405 | 1301 | writeHoldsShape +5200, variantWrite +1002 |
| `./conformance` | 293318 | 295260 | 1942 | writeHoldsShape +5204, transitionObserveReplay +3888 |
| `./build` | 74184 | 75825 | 1641 | writeHoldsShape +5176, writeHolds +702 |
| `./node` | 18752 | 18757 | 5 | shared module compression |
| `./path` | 24373 | 26032 | 1659 | writeHoldsShape +5166, writeHolds +702 |
| `./expr` | 67706 | 67838 | 132 | copyWalk +426, partial +241 |
| `./transition` | 103643 | 105256 | 1613 | writeHoldsShape +5180, variantWrite +1004 |
| `./eq` | 18559 | 18525 | -34 | shared module compression |
| `./str` | 11678 | 11675 | -3 | shared module compression |
| `./arr` | 59638 | 61012 | 1374 | writeHoldsShape +5180, writeHolds +702 |
| `./change` | 68011 | 68199 | 188 | copyWalk +426, partial +241 |
| `./kept` | 53470 | 53552 | 82 | copyWalk +426, readOnce +55 |
| `./key` | 48197 | 49880 | 1683 | writeHoldsShape +5172, writeHolds +702 |
| `./for` | 31128 | 32821 | 1693 | writeHoldsShape +5166, writeHolds +702 |
| `./rec` | 42688 | 44136 | 1448 | writeHoldsShape +5162, writeHolds +704 |
| `cold` | 67444 | 69102 | 1658 | record storage and first-read snapshot |
| `share` | 42967 | 44625 | 1658 | record storage and first-read snapshot |
| `compare/rolldown` | 45129 | 45337 | 208 | first-read snapshot |
| `compare/esbuild` | 54099 | 54313 | 214 | first-read snapshot |
| `step/rolldown` | 215567 | 219745 | 4178 | record storage and first-read snapshot |
| `counter/rolldown` | 212114 | 216292 | 4178 | record storage and first-read snapshot |
| `cart/rolldown` | 237900 | 242117 | 4217 | record storage and first-read snapshot |
| `stepAlone/rolldown` | 51509 | 51719 | 210 | first-read snapshot |
| `stepAlone/esbuild` | 60155 | 60365 | 210 | first-read snapshot |
| `load/rolldown` | 94685 | 94894 | 209 | first-read snapshot |
| `load/esbuild` | 106539 | 106759 | 220 | first-read snapshot |
| `counterLoaded/rolldown` | 90511 | 90720 | 209 | record storage and first-read snapshot |
| `counterLoaded/esbuild` | 102345 | 102565 | 220 | record storage and first-read snapshot |
| `cartLowered/rolldown` | 37320 | 37332 | 12 | record storage and first-read snapshot |
| `cartLowered/esbuild` | 37990 | 38093 | 103 | record storage and first-read snapshot |
| `keyedCartLowered/rolldown` | 54015 | 54219 | 204 | record storage and first-read snapshot |
| `keyedCartLowered/esbuild` | 54954 | 55158 | 204 | record storage and first-read snapshot |
| `machine/rolldown` | 250508 | 254769 | 4261 | record storage and first-read snapshot |
| `keyedStep/rolldown` | 258325 | 262605 | 4280 | record storage and first-read snapshot |
| `judge/rolldown` | 148254 | 148711 | 457 | first-read snapshot |
| `judge/esbuild` | 409363 | 409821 | 458 | first-read snapshot |

## Composed paths and Option reads

Measured 2026-12-24 against `6c9f33097`. A single read could ask for an Option payload three times in evaluation and twice in generated code. A changing descriptor then gave different answers. Sharing descriptors and own keys per evaluation lets the Option reader, the path walk and the copied leaf see the same input. Missing fields and throwing traps are cached too. Eagerly copying the input instead would read unused fold rows. The regression test puts a getter on an unused row, then changes the fold to reach it and checks refusal.

The standalone Rolldown step grows by 663 minified bytes, the general step by 821 and the cold step by 217 Brotli bytes. The path entry grows by 196 Brotli bytes for composition and scope checks. The smallest literal stays at 17623 Rolldown bytes. Both the host and page now open Options in `loweredOption`. Remove the retired `openedOption` from the expected modules. No new page module is admitted.

Under the maintainer's authorization, 70 limits increase and 0 decrease. Set each changed limit to its measurement. Remaining cases keep their existing headroom. The last column reports source contributions before compression where available.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 140983 | 141536 | 553 | loweredOption +1159, copyWalk +793 |
| `./abstract` | 104735 | 105235 | 500 | loweredOption +1159, copyWalk +795 |
| `./domain` | 36260 | 36332 | 72 | plainOption +112, loweredOption +92 |
| `./aggregates` | 32989 | 33441 | 452 | loweredOption +1159, copyWalk +775 |
| `./aggregates/sql` | 62248 | 62307 | 59 | path +228, term +132 |
| `./fn` | 59463 | 59900 | 437 | loweredOption +1159, copyWalk +775 |
| `./machine` | 133220 | 133626 | 406 | loweredOption +1159, copyWalk +795 |
| `./history` | 177054 | 177385 | 331 | loweredOption +1159, copyWalk +795 |
| `./migration` | 71273 | 71522 | 249 | loweredOption +1159, copyWalk +793 |
| `./inspect` | 46538 | 46865 | 327 | loweredOption +1159, nodePaths +504 |
| `./interpreter` | 86729 | 86951 | 222 | loweredOption +1159, copyWalk +773 |
| `./compile` | 88440 | 88868 | 428 | loweredOption +1157, copyWalk +777 |
| `./compile/stored` | 97435 | 97735 | 300 | path +199, compileNode +155 |
| `./lowered` | 25546 | 25943 | 397 | loweredOption +1157, copyWalk +777 |
| `./lowered/structured` | 5526 | 5734 | 208 | loweredOption +1157, plainOption +112 |
| `./lowered/observed` | 12434 | 12481 | 47 | plainOption +125, loweredOption +92 |
| `./vitest` | 82130 | 82204 | 74 | plainOption +125, copyWalk +96 |
| `./graph` | 61778 | 62160 | 382 | loweredOption +1157, copyWalk +775 |
| `./graph/prune` | 44276 | 44609 | 333 | loweredOption +1159, copyWalk +775 |
| `./graph/readiness` | 71577 | 71898 | 321 | loweredOption +1159, copyWalk +775 |
| `./policy` | 91681 | 92075 | 394 | loweredOption +1159, copyWalk +775 |
| `./operation` | 48786 | 49062 | 276 | loweredOption +1159, copyWalk +775 |
| `./syntax` | 94900 | 95040 | 140 | loweredOption +1159, copyWalk +773 |
| `./pairs` | 104645 | 104914 | 269 | loweredOption +1159, copyWalk +793 |
| `./temporal` | 171380 | 171876 | 496 | loweredOption +1159, copyWalk +793 |
| `./tooling` | 97090 | 97343 | 253 | path +199, term +132 |
| `./tooling/verify` | 230197 | 230690 | 493 | loweredOption +1159, copyWalk +795 |
| `./sql` | 119528 | 119942 | 414 | loweredOption +1159, copyWalk +777 |
| `./sql/stored` | 140580 | 140989 | 409 | loweredOption +1159, copyWalk +777 |
| `./sql/writer` | 110628 | 110983 | 355 | loweredOption +1159, copyWalk +777 |
| `./prove` | 184405 | 185027 | 622 | loweredOption +1159, copyWalk +795 |
| `./conformance` | 295260 | 295605 | 345 | loweredOption +1159, copyWalk +795 |
| `./build` | 75825 | 76159 | 334 | loweredOption +1159, copyWalk +775 |
| `./node` | 18757 | 18989 | 232 | loweredOption +1157, nodePaths +504 |
| `./path` | 26032 | 26228 | 196 | path +558, term +132 |
| `./expr` | 67838 | 68347 | 509 | loweredOption +1159, copyWalk +775 |
| `./transition` | 105256 | 105552 | 296 | loweredOption +1159, copyWalk +793 |
| `./eq` | 18525 | 18593 | 68 | plainOption +121, loweredOption +92 |
| `./str` | 11675 | 11711 | 36 | plainOption +121, loweredOption +92 |
| `./arr` | 61012 | 61099 | 87 | path +242, term +132 |
| `./change` | 68199 | 68568 | 369 | loweredOption +1159, copyWalk +775 |
| `./keyed` | 20364 | 20413 | 49 | plainOption +59, loweredOption +57 |
| `./kept` | 53552 | 53761 | 209 | loweredOption +1159, copyWalk +773 |
| `./key` | 49880 | 49920 | 40 | plainOption +112, loweredOption +92 |
| `./for` | 32821 | 32973 | 152 | path +509, term +132 |
| `./rec` | 44136 | 44228 | 92 | path +358, term +132 |
| `./sets` | 39550 | 39589 | 39 | path +143, term +132 |
| `cold` | 69102 | 69319 | 217 | path and Option reader |
| `share` | 44625 | 44842 | 217 | path and Option reader |
| `compare/rolldown` | 45337 | 45998 | 661 | path and Option reader |
| `compare/esbuild` | 54313 | 54979 | 666 | path and Option reader |
| `step/rolldown` | 219745 | 220566 | 821 | path and Option reader |
| `counter/rolldown` | 216292 | 217113 | 821 | path and Option reader |
| `cart/rolldown` | 242117 | 242937 | 820 | path and Option reader |
| `stepAlone/rolldown` | 51719 | 52382 | 663 | path and Option reader |
| `stepAlone/esbuild` | 60365 | 61024 | 659 | path and Option reader |
| `load/rolldown` | 94894 | 95556 | 662 | path and Option reader |
| `load/esbuild` | 106759 | 107416 | 657 | path and Option reader |
| `counterLoaded/rolldown` | 90720 | 91382 | 662 | path and Option reader |
| `counterLoaded/esbuild` | 102565 | 103222 | 657 | path and Option reader |
| `cartLowered/rolldown` | 37332 | 38117 | 785 | path and Option reader |
| `cartLowered/esbuild` | 38093 | 38884 | 791 | path and Option reader |
| `keyedCartLowered/rolldown` | 54219 | 54883 | 664 | path and Option reader |
| `keyedCartLowered/esbuild` | 55158 | 55821 | 663 | path and Option reader |
| `machine/rolldown` | 254769 | 255689 | 920 | path and Option reader |
| `keyedStep/rolldown` | 262605 | 263426 | 821 | path and Option reader |
| `judge/rolldown` | 148711 | 149539 | 828 | path and Option reader |
| `judge/esbuild` | 409821 | 410643 | 822 | path and Option reader |
| `operation/rolldown` | 83338 | 83339 | 1 | shared output |
| `operation/esbuild` | 342735 | 342736 | 1 | shared output |

## Shared fields under record signatures

Measured 2026-12-24 with evaluation 40 at `cb942e17e` against `83dbf0de5`. CI at `6c9f33097` found eight cases where the writer rejected compatible projections before the parser could check which fields survived. A closed writer now keeps the keys known to either side and intersects the allowed absences at shared fields. Dropping either projection can lose a required key. Treating an optional field as permission to omit it loses the other declaration's requirement. A direct write down the same path carries those constraints too.

A first measurement before the version change missed six compressed limits. This table includes the changed version constant. The general step grows by 680 minified bytes under Rolldown and 791 under esbuild. Its standalone and lowered forms stay at their previous measurements for both bundlers. The cold step grows by 166 Brotli bytes. No module list changes. Under the maintainer's authorization, set 36 limits higher and 0 lower, each to the measured size. Retain existing headroom elsewhere. Contributors are rendered sizes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 141536 | 141746 | 210 | writeHoldsShape +1224, writeHoldsOf +110 |
| `./abstract` | 105235 | 105451 | 216 | writeHoldsShape +1224, writeHoldsOf +108 |
| `./artifact` | 118284 | 118570 | 286 | writeHoldsShape +1224, writeHoldsOf +108 |
| `./machine` | 133626 | 133747 | 121 | writeHoldsShape +1216, writeHoldsOf +110 |
| `./history` | 177385 | 177597 | 212 | writeHoldsShape +1224, writeHoldsOf +108 |
| `./migration` | 71522 | 71827 | 305 | writeHoldsShape +1216, writeHoldsOf +108 |
| `./interpreter` | 86951 | 87025 | 74 | compression across modules |
| `./compile` | 88868 | 89106 | 238 | writeHoldsShape +1216, writeHoldsOf +110 |
| `./compile/stored` | 97735 | 97936 | 201 | writeHoldsShape +1224, writeHoldsOf +110 |
| `./vitest` | 82204 | 82605 | 401 | writeHoldsShape +1216, writeHoldsOf +110 |
| `./policy` | 92075 | 92375 | 300 | writeHoldsShape +1232, writeHoldsOf +108 |
| `./syntax` | 95040 | 95466 | 426 | writeHoldsShape +1224, writeHoldsOf +108 |
| `./pairs` | 104914 | 105330 | 416 | writeHoldsShape +1216, writeHoldsOf +108 |
| `./temporal` | 171876 | 172042 | 166 | writeHoldsShape +1224, writeHoldsOf +110 |
| `./tooling` | 97343 | 97510 | 167 | writeHoldsShape +1224, writeHoldsOf +110 |
| `./tooling/verify` | 230690 | 230807 | 117 | writeHoldsShape +1224, writeHoldsOf +108 |
| `./sql` | 119942 | 120211 | 269 | writeHoldsShape +1216, writeHoldsOf +110 |
| `./sql/stored` | 140989 | 141265 | 276 | writeHoldsShape +1224, writeHoldsOf +110 |
| `./sql/writer` | 110983 | 111168 | 185 | writeHoldsShape +1216, writeHoldsOf +110 |
| `./prove` | 185027 | 185268 | 241 | writeHoldsShape +1224, writeHoldsOf +108 |
| `./conformance` | 295605 | 295796 | 191 | writeHoldsShape +1224, writeHoldsOf +108 |
| `./build` | 76159 | 76434 | 275 | writeHoldsShape +1216, writeHoldsOf +110 |
| `./path` | 26228 | 26456 | 228 | writeHoldsShape +1216, writeHoldsOf +110 |
| `./expr` | 68347 | 68356 | 9 | compression across modules |
| `./transition` | 105552 | 105847 | 295 | writeHoldsShape +1216, writeHoldsOf +110 |
| `./arr` | 61099 | 61288 | 189 | writeHoldsShape +1216, writeHoldsOf +110 |
| `./key` | 49920 | 50251 | 331 | writeHoldsShape +1216, writeHoldsOf +110 |
| `./for` | 32973 | 33238 | 265 | writeHoldsShape +1216, writeHoldsOf +110 |
| `./rec` | 44228 | 44437 | 209 | writeHoldsShape +1218, writeHoldsOf +110 |
| `cold` | 69319 | 69485 | 166 | closed record projection |
| `share` | 44842 | 45008 | 166 | closed record projection |
| `step/rolldown` | 220566 | 221246 | 680 | closed record projection |
| `counter/rolldown` | 217113 | 217793 | 680 | closed record projection |
| `cart/rolldown` | 242937 | 243679 | 742 | closed record projection |
| `machine/rolldown` | 255689 | 256373 | 684 | closed record projection |
| `keyedStep/rolldown` | 263426 | 264094 | 668 | closed record projection |

## Resolving stored places

Measured 2026-12-24 with evaluation 41 at `8c56e7661` against `ca5ba1963`. The intervening Drizzle commit changes one test. The original probe lost eleven of twenty path round trips. Resolving only explicit fields misses record keys and variable positions. Using every index declaration instead can open an unrelated plain value as an Option. Checking overlaps and distinguishing plain records at construction avoids both errors. Proving an artifact result also checks that a tag did not come from an unconstrained extra field.

Exposing the existing resolver and ambiguity check through the build entry’s Facts namespace adds 53 Brotli bytes to that entry alone. The general step grows by 3220 minified bytes in Rolldown and 3571 in esbuild. Step, counter, cart, machine, keyed step and judge now keep optionAmbiguity and placeIntersection. Judge also keeps indexSignatures to select the applicable declarations. Path.of alone grows by 254 and 233 bytes in the two bundlers for the shared accessor and scope checks, without pulling in the resolver. The cold step grows by 1036 Brotli bytes. Standalone, loaded and lowered examples are unchanged in size in both bundlers.

Set 46 ceilings higher and 6 lower to measured sizes. Preserve existing headroom elsewhere. The table compares limits, so a delta can be smaller than the change from the previous build. Module contributions are rendered bytes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 141746 | 142564 | 818 | placeIntersection +3020, optionAmbiguity +1238 |
| `./abstract` | 105451 | 105664 | 213 | optionAmbiguity +1236, path +187 |
| `./aggregates` | 33441 | 34976 | 1535 | placeIntersection +2996, optionAmbiguity +1226 |
| `./aggregates/sql` | 62307 | 63954 | 1647 | placeIntersection +2984, pathSchema +2805 |
| `./artifact` | 118570 | 119517 | 947 | placeIntersection +3016, optionAmbiguity +1244 |
| `./fn` | 59900 | 61077 | 1177 | placeIntersection +2988, optionAmbiguity +1232 |
| `./machine` | 133747 | 134649 | 902 | placeIntersection +2996, optionAmbiguity +1232 |
| `./history` | 177597 | 178679 | 1082 | placeIntersection +3020, optionAmbiguity +1244 |
| `./migration` | 71827 | 72684 | 857 | placeIntersection +2992, optionAmbiguity +1228 |
| `./inspect` | 46865 | 46801 | -64 | optionAmbiguity +234, indexSignatures +112 |
| `./interpreter` | 87025 | 86923 | -102 | absenceShape +29 |
| `./compile` | 89106 | 90263 | 1157 | pathSchema +4428, placeIntersection +3014 |
| `./compile/stored` | 97936 | 98823 | 887 | placeIntersection +3002, optionAmbiguity +1228 |
| `./vitest` | 82605 | 83361 | 756 | placeIntersection +2986, optionAmbiguity +1236 |
| `./graph` | 62160 | 62115 | -45 | optionAmbiguity +234, absenceShape +29 |
| `./graph/readiness` | 71898 | 73245 | 1347 | placeIntersection +2992, pathSchema +2682 |
| `./policy` | 92375 | 93324 | 949 | placeIntersection +3000, optionAmbiguity +1236 |
| `./operation` | 49062 | 49094 | 32 | absenceShape +29 |
| `./syntax` | 95466 | 96467 | 1001 | placeIntersection +3012, optionAmbiguity +1244 |
| `./pairs` | 105330 | 106361 | 1031 | placeIntersection +2992, optionAmbiguity +1228 |
| `./temporal` | 172042 | 172996 | 954 | placeIntersection +2998, optionAmbiguity +1232 |
| `./tooling` | 97510 | 98479 | 969 | placeIntersection +2990, optionAmbiguity +1228 |
| `./tooling/verify` | 230807 | 231757 | 950 | placeIntersection +3008, optionAmbiguity +1236 |
| `./sql` | 120211 | 121171 | 960 | placeIntersection +2996, optionAmbiguity +1232 |
| `./sql/stored` | 141265 | 142224 | 959 | placeIntersection +3002, optionAmbiguity +1232 |
| `./sql/writer` | 111168 | 112246 | 1078 | placeIntersection +2996, pathSchema +2809 |
| `./prove` | 185268 | 186123 | 855 | placeIntersection +3012, optionAmbiguity +1236 |
| `./conformance` | 295796 | 296909 | 1113 | placeIntersection +3012, optionAmbiguity +1236 |
| `./build` | 76434 | 77446 | 1012 | placeIntersection +2984, optionAmbiguity +1232 |
| `./path` | 26456 | 27558 | 1102 | placeIntersection +2982, optionAmbiguity +1226 |
| `./expr` | 68356 | 69392 | 1036 | placeIntersection +2988, optionAmbiguity +1232 |
| `./transition` | 105847 | 106687 | 840 | placeIntersection +2996, optionAmbiguity +1232 |
| `./eq` | 18593 | 18597 | 4 | absenceShape +29 |
| `./arr` | 61288 | 62416 | 1128 | placeIntersection +2998, optionAmbiguity +1230 |
| `./change` | 68568 | 68497 | -71 | optionAmbiguity +234, absenceShape +29 |
| `./kept` | 53761 | 55345 | 1584 | placeIntersection +3000, optionAmbiguity +1238 |
| `./key` | 50251 | 50248 | -3 | optionAmbiguity +234, absenceShape +29 |
| `./address` | 32404 | 32399 | -5 | absenceShape +29 |
| `./for` | 33238 | 34311 | 1073 | placeIntersection +2996, optionAmbiguity +1226 |
| `./rec` | 44437 | 45535 | 1098 | placeIntersection +2984, optionAmbiguity +1240 |
| `./sets` | 39589 | 41094 | 1505 | placeIntersection +2988, platform +1280 |
| `cold` | 69485 | 70521 | 1036 | place resolution |
| `share` | 45008 | 46044 | 1036 | place resolution |
| `path/rolldown` | 19980 | 20077 | 97 | accessor checks |
| `path/esbuild` | 28520 | 28665 | 145 | accessor checks |
| `step/rolldown` | 221246 | 224466 | 3220 | place resolution |
| `counter/rolldown` | 217793 | 221013 | 3220 | place resolution |
| `cart/rolldown` | 243679 | 246901 | 3222 | place resolution |
| `machine/rolldown` | 256373 | 259070 | 2697 | place resolution |
| `keyedStep/rolldown` | 264094 | 267317 | 3223 | place resolution |
| `judge/rolldown` | 149539 | 153281 | 3742 | place resolution |
| `judge/esbuild` | 410643 | 414717 | 4074 | place resolution |

## Reading nested text

Measured 2026-12-24 with evaluation 42 at `8f8605b15` against `8fd4aaf64`. The intervening replay change touched tests alone. The same build also checks typed case proofs during artifact decoding. A shallow read left keys and list members in storage spelling. A whole read now normalizes its selected value and refuses colliding keys before sorting set members. Doing this during the initial state copy would change untouched fields and force unused rows.

The general step grows by 2239 minified bytes under Rolldown and 2314 under esbuild. The standalone step grows by 2396 and 2468. The cold step adds 691 Brotli bytes. Twelve uses retain termText, ten of them through readDeclared. Eight also use transitionPatch to distinguish filtering the stored list from producing a new list. Compare drops heldOption. Checked scalar paths in the lowered counter and step omit all three modules and grow by 66 minified bytes each under both bundlers after sharing the Effect Option reader. Their limits stay unchanged. Both lowered carts can read whole rows and need the nested conversion.

Set 69 ceilings higher and 2 lower, each to its measured size. Keep existing headroom elsewhere. The table compares limits. Module contributions are rendered bytes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 142564 | 142899 | 335 | termText +2519, readDeclared +954 |
| `./abstract` | 105664 | 106037 | 373 | termText +2521, readDeclared +942 |
| `./domain` | 36332 | 36293 | -39 | loweredOption +207 |
| `./aggregates` | 34976 | 35479 | 503 | termText +2507, readDeclared +938 |
| `./aggregates/sql` | 63954 | 63977 | 23 | loweredOption +207 |
| `./artifact` | 119517 | 120181 | 664 | termText +2519, loweredOption +1274 |
| `./fn` | 61077 | 61504 | 427 | termText +2513, readDeclared +938 |
| `./machine` | 134649 | 135159 | 510 | termText +2523, readDeclared +954 |
| `./history` | 178679 | 179190 | 511 | termText +2525, readDeclared +954 |
| `./migration` | 72684 | 73237 | 553 | termText +2509, readDeclared +942 |
| `./inspect` | 46801 | 46809 | 8 | loweredOption +207 |
| `./interpreter` | 86923 | 87652 | 729 | termText +2513, readDeclared +952 |
| `./compile` | 90263 | 90850 | 587 | termText +2523, transitionPatch +525 |
| `./compile/stored` | 98823 | 98992 | 169 | compileSets +381, compileNode +222 |
| `./lowered` | 25943 | 26404 | 461 | termText +2513, loweredBase +261 |
| `./lowered/structured` | 5734 | 5765 | 31 | loweredOption +207 |
| `./lowered/observed` | 12481 | 12490 | 9 | loweredOption +207 |
| `./vitest` | 83361 | 83489 | 128 | loweredOption +207 |
| `./graph` | 62115 | 62802 | 687 | termText +2509, readDeclared +938 |
| `./graph/prune` | 44609 | 45086 | 477 | termText +2503, readDeclared +938 |
| `./graph/readiness` | 73245 | 73808 | 563 | termText +2503, readDeclared +938 |
| `./policy` | 93324 | 93839 | 515 | termText +2511, readDeclared +942 |
| `./operation` | 49094 | 49677 | 583 | termText +2509, readDeclared +938 |
| `./syntax` | 96467 | 96831 | 364 | termText +2513, readDeclared +942 |
| `./pairs` | 106361 | 106675 | 314 | termText +2519, readDeclared +942 |
| `./temporal` | 172996 | 173416 | 420 | termText +2521, readDeclared +954 |
| `./tooling` | 98479 | 99199 | 720 | termText +2513, loweredOption +1274 |
| `./tooling/verify` | 231757 | 232100 | 343 | termText +2525, readDeclared +954 |
| `./sql` | 121171 | 121686 | 515 | termText +2519, readDeclared +942 |
| `./sql/stored` | 142224 | 142646 | 422 | termText +2519, readDeclared +942 |
| `./sql/writer` | 112246 | 112899 | 653 | termText +2519, readDeclared +942 |
| `./prove` | 186123 | 186485 | 362 | termText +2523, readDeclared +942 |
| `./conformance` | 296909 | 297226 | 317 | termText +2529, readDeclared +954 |
| `./build` | 77446 | 77908 | 462 | termText +2513, readDeclared +942 |
| `./node` | 18989 | 19002 | 13 | loweredOption +207, termText +91 |
| `./path` | 27558 | 27586 | 28 | loweredOption +207 |
| `./expr` | 69392 | 69948 | 556 | termText +2509, readDeclared +938 |
| `./transition` | 106687 | 107193 | 506 | termText +2519, readDeclared +942 |
| `./eq` | 18597 | 18619 | 22 | loweredOption +207 |
| `./str` | 11711 | 11727 | 16 | loweredOption +207 |
| `./arr` | 62416 | 63015 | 599 | termText +2517, loweredOption +1272 |
| `./change` | 68497 | 69146 | 649 | termText +2509, readDeclared +938 |
| `./keyed` | 20413 | 20428 | 15 | loweredOption +207 |
| `./kept` | 55345 | 55854 | 509 | termText +2511, readDeclared +938 |
| `./key` | 50248 | 50284 | 36 | loweredOption +207 |
| `./for` | 34311 | 34292 | -19 | loweredOption +207 |
| `./rec` | 45535 | 45565 | 30 | loweredOption +207, termText +91 |
| `./sets` | 41094 | 41949 | 855 | termText +2507, loweredOption +1274 |
| `cold` | 70521 | 71212 | 691 | nested text and write classification |
| `share` | 46044 | 46735 | 691 | nested text and write classification |
| `path/rolldown` | 20077 | 20143 | 66 | nested text and write classification |
| `path/esbuild` | 28665 | 28731 | 66 | nested text and write classification |
| `compare/rolldown` | 45998 | 48036 | 2038 | nested text and write classification |
| `compare/esbuild` | 54979 | 57056 | 2077 | nested text and write classification |
| `step/rolldown` | 224466 | 226705 | 2239 | nested text and write classification |
| `counter/rolldown` | 221013 | 223252 | 2239 | nested text and write classification |
| `cart/rolldown` | 246901 | 248756 | 1855 | nested text and write classification |
| `stepAlone/rolldown` | 52382 | 54778 | 2396 | nested text and write classification |
| `stepAlone/esbuild` | 61024 | 63492 | 2468 | nested text and write classification |
| `load/rolldown` | 95556 | 97667 | 2111 | nested text and write classification |
| `load/esbuild` | 107416 | 109589 | 2173 | nested text and write classification |
| `counterLoaded/rolldown` | 91382 | 93493 | 2111 | nested text and write classification |
| `counterLoaded/esbuild` | 103222 | 105395 | 2173 | nested text and write classification |
| `cartLowered/rolldown` | 38117 | 39513 | 1396 | nested text and write classification |
| `cartLowered/esbuild` | 38884 | 40308 | 1424 | nested text and write classification |
| `keyedCartLowered/rolldown` | 54883 | 56164 | 1281 | nested text and write classification |
| `keyedCartLowered/esbuild` | 55821 | 57143 | 1322 | nested text and write classification |
| `machine/rolldown` | 259070 | 261327 | 2257 | nested text and write classification |
| `keyedStep/rolldown` | 267317 | 269172 | 1855 | nested text and write classification |
| `judge/rolldown` | 153281 | 155284 | 2003 | nested text and write classification |
| `judge/esbuild` | 414717 | 416783 | 2066 | nested text and write classification |

## Ambiguous root and field reads

Measured 2026-12-24 with evaluation 43 at `09d98367b` against `8257c9ae1`. A receiver checks every path prefix for a possible ordinary Some or None, including an empty path. A custom declaration can copy annotations. The check recognizes sets and keyed lists by their factories' parsers, which also brings keySelection into judge. No predicate runs to identify a parser.

The first implementation imported five Effect schemas to recognize built-ins. It added 16,221 compressed bytes to the path entry and retained Schema and SchemaParser in both lightweight entries. We rejected that dependency. The path entry now grows by 43 compressed bytes with this change. The cold step adds 97 Brotli bytes. The lowered standalone step changes by 0 Rolldown bytes. These checks run when defining or receiving a path.

Raise 43 limits and tighten 4 to their measured values. Preserve existing headroom elsewhere. The table compares limits. Module contributions are rendered bytes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 142899 | 143160 | 261 | optionAmbiguity +394, set +62 |
| `./abstract` | 106037 | 106160 | 123 | optionAmbiguity +388, keySelection +51 |
| `./aggregates` | 35479 | 35494 | 15 | optionAmbiguity +388, keySelection +49 |
| `./aggregates/sql` | 63977 | 64100 | 123 | optionAmbiguity +388, keySelection +49 |
| `./artifact` | 120181 | 120296 | 115 | optionAmbiguity +388, keySelection +49 |
| `./fn` | 61504 | 61579 | 75 | optionAmbiguity +388, keySelection +49 |
| `./machine` | 135159 | 135164 | 5 | optionAmbiguity +388, pathSchemaLists +47 |
| `./history` | 179190 | 179232 | 42 | optionAmbiguity +388, pathSchemaLists +47 |
| `./migration` | 73237 | 73321 | 84 | optionAmbiguity +388, keySelection +49 |
| `./inspect` | 46809 | 46895 | 86 | compression across modules |
| `./interpreter` | 87652 | 87547 | -105 | compression across modules |
| `./compile` | 90850 | 90932 | 82 | optionAmbiguity +388, keySelection +49 |
| `./compile/stored` | 98992 | 99052 | 60 | optionAmbiguity +388, keySelection +49 |
| `./vitest` | 83489 | 83511 | 22 | optionAmbiguity +388, pathSchemaLists +47 |
| `./graph` | 62802 | 62759 | -43 | compression across modules |
| `./graph/readiness` | 73808 | 73899 | 91 | optionAmbiguity +388, keySelection +49 |
| `./policy` | 93839 | 93939 | 100 | optionAmbiguity +388, keySelection +49 |
| `./syntax` | 96831 | 96956 | 125 | optionAmbiguity +388, keySelection +49 |
| `./pairs` | 106675 | 106825 | 150 | optionAmbiguity +388, keySelection +49 |
| `./temporal` | 173416 | 173337 | -79 | optionAmbiguity +388, pathSchemaLists +47 |
| `./tooling` | 99199 | 99286 | 87 | optionAmbiguity +388, keySelection +49 |
| `./tooling/verify` | 232100 | 232238 | 138 | optionAmbiguity +388, pathSchemaLists +47 |
| `./sql` | 121686 | 121884 | 198 | optionAmbiguity +388, keySelection +49 |
| `./sql/stored` | 142646 | 142679 | 33 | optionAmbiguity +388, keySelection +49 |
| `./sql/writer` | 112899 | 113031 | 132 | optionAmbiguity +388, keySelection +49 |
| `./prove` | 186485 | 186600 | 115 | optionAmbiguity +388, keySelection +49 |
| `./conformance` | 297226 | 297308 | 82 | optionAmbiguity +388, pathSchemaLists +47 |
| `./build` | 77908 | 77993 | 85 | optionAmbiguity +388, keySelection +49 |
| `./path` | 27586 | 27629 | 43 | optionAmbiguity +388, keySelection +49 |
| `./expr` | 69948 | 70022 | 74 | optionAmbiguity +394, keySelection +49 |
| `./transition` | 107193 | 107197 | 4 | optionAmbiguity +394, pathSchemaLists +47 |
| `./arr` | 63015 | 63067 | 52 | optionAmbiguity +388, pathSchemaLists +47 |
| `./change` | 69146 | 69114 | -32 | compression across modules |
| `./kept` | 55854 | 55948 | 94 | optionAmbiguity +388, keySelection +49 |
| `./key` | 50284 | 50295 | 11 | compression across modules |
| `./for` | 34292 | 34428 | 136 | optionAmbiguity +388, keySelection +49 |
| `./rec` | 45565 | 45657 | 92 | optionAmbiguity +388, keySelection +49 |
| `./sets` | 41949 | 42025 | 76 | optionAmbiguity +388, set +62 |
| `cold` | 71212 | 71309 | 97 | Option ambiguity checks |
| `share` | 46735 | 46832 | 97 | Option ambiguity checks |
| `step/rolldown` | 226705 | 226923 | 218 | Option ambiguity checks |
| `counter/rolldown` | 223252 | 223470 | 218 | Option ambiguity checks |
| `cart/rolldown` | 248756 | 248976 | 220 | Option ambiguity checks |
| `machine/rolldown` | 261327 | 261547 | 220 | Option ambiguity checks |
| `keyedStep/rolldown` | 269172 | 269392 | 220 | Option ambiguity checks |
| `judge/rolldown` | 155284 | 155510 | 226 | Option ambiguity checks |
| `judge/esbuild` | 416783 | 417035 | 252 | Option ambiguity checks |

## Read-aware term identity

Measured 2026-12-24 with evaluation 44 at `6dc168f18` against `7679ae882`. Structural keys intentionally identify the same place. Using them to substitute expressions can collapse different reads of that place, even inside a larger expression. The term key uses the existing traversal with a distinct path encoding and cache. Placement preserves explicit storage forms when adding a prefix.

The path entry changes by 59 compressed bytes. The cold step adds 53 Brotli bytes. The lowered standalone step changes by 0 Rolldown bytes. Accept the cost to keep rewrites, facts and dependencies consistent with evaluation.

Raise 57 limits and tighten 11 to their measured values. Preserve existing headroom elsewhere. The table compares limits. Module contributions are rendered bytes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 143160 | 143152 | -8 | nodeKey +508, checkSame +188 |
| `./abstract` | 106160 | 106806 | 646 | fields +1433, nodeKey +510 |
| `./domain` | 36293 | 36380 | 87 | nodeKey +366, core +29 |
| `./aggregates` | 35494 | 35579 | 85 | nodeKey +432, nodePaths +182 |
| `./aggregates/sql` | 64100 | 64089 | -11 | nodeKey +383, checkSame +188 |
| `./artifact` | 120296 | 120193 | -103 | nodeKey +508, checkSame +188 |
| `./fn` | 61579 | 61677 | 98 | nodeKey +442, nodePaths +184 |
| `./machine` | 135164 | 135251 | 87 | nodeKey +498, nodePaths +199 |
| `./history` | 179232 | 179254 | 22 | nodeKey +508, nodePaths +195 |
| `./migration` | 73321 | 73403 | 82 | nodeKey +508, checkSame +188 |
| `./inspect` | 46895 | 46954 | 59 | nodeKey +366, nodePaths +182 |
| `./interpreter` | 87547 | 87573 | 26 | nodeKey +432, core +29 |
| `./compile/stored` | 99052 | 98940 | -112 | nodeKey +442, recordFields +159 |
| `./vitest` | 83511 | 83631 | 120 | nodeKey +432, core +29 |
| `./graph` | 62759 | 62809 | 50 | nodeKey +432, nodePaths +182 |
| `./graph/prune` | 45086 | 45112 | 26 | nodeKey +432, core +29 |
| `./graph/readiness` | 73899 | 73947 | 48 | nodeKey +498, checkSame +188 |
| `./policy` | 93939 | 94374 | 435 | fields +1431, nodeKey +508 |
| `./operation` | 49677 | 49755 | 78 | nodeKey +366, core +29 |
| `./syntax` | 96956 | 97079 | 123 | nodeKey +508, checkSame +188 |
| `./pairs` | 106825 | 106740 | -85 | nodeKey +508, checkSame +188 |
| `./temporal` | 173337 | 173417 | 80 | nodeKey +498, nodePaths +182 |
| `./tooling` | 99286 | 99214 | -72 | nodeKey +432, recordFields +159 |
| `./tooling/verify` | 232238 | 232589 | 351 | fields +1431, nodeKey +508 |
| `./sql` | 121884 | 121859 | -25 | nodeKey +508, checkSame +188 |
| `./sql/stored` | 142679 | 142801 | 122 | nodeKey +508, checkSame +188 |
| `./sql/writer` | 113031 | 113067 | 36 | nodeKey +508, checkSame +188 |
| `./prove` | 186600 | 187266 | 666 | fields +1431, nodeKey +508 |
| `./conformance` | 297308 | 297679 | 371 | fields +1433, nodeKey +508 |
| `./build` | 77993 | 77970 | -23 | nodeKey +498, checkSame +188 |
| `./node` | 19002 | 19126 | 124 | nodeKey +432, nodePaths +182 |
| `./path` | 27629 | 27688 | 59 | nodeKey +228, path +8 |
| `./expr` | 70022 | 70058 | 36 | nodeKey +498, checkSame +188 |
| `./transition` | 107197 | 107198 | 1 | nodeKey +508, nodePaths +197 |
| `./bool` | 7854 | 7908 | 54 | nodeKey +366, core +29 |
| `./eq` | 18619 | 18659 | 40 | nodeKey +366, core +29 |
| `./opt` | 9054 | 9096 | 42 | nodeKey +366, core +29 |
| `./ord` | 14757 | 14862 | 105 | nodeKey +366, core +29 |
| `./num` | 9898 | 9939 | 41 | nodeKey +366, core +29 |
| `./time` | 8812 | 8843 | 31 | nodeKey +366, core +29 |
| `./str` | 11727 | 11776 | 49 | nodeKey +366, core +29 |
| `./arr` | 63067 | 63175 | 108 | nodeKey +442, core +29 |
| `./change` | 69114 | 69177 | 63 | nodeKey +432, nodePaths +184 |
| `./kept` | 55948 | 55936 | -12 | nodeKey +432, core +29 |
| `./for` | 34428 | 34512 | 84 | nodeKey +498, core +29 |
| `./rec` | 45657 | 45718 | 61 | nodeKey +432, core +29 |
| `./sets` | 42025 | 42102 | 77 | nodeKey +442, core +29 |
| `cold` | 71309 | 71362 | 53 | read-aware term identity |
| `share` | 46832 | 46885 | 53 | read-aware term identity |
| `path/rolldown` | 20143 | 20228 | 85 | read-aware term identity |
| `path/esbuild` | 28731 | 28816 | 85 | read-aware term identity |
| `literal/rolldown` | 17626 | 17633 | 7 | read-aware term identity |
| `literal/esbuild` | 26926 | 26933 | 7 | read-aware term identity |
| `compare/rolldown` | 48036 | 48177 | 141 | read-aware term identity |
| `compare/esbuild` | 57056 | 57205 | 149 | read-aware term identity |
| `step/rolldown` | 226923 | 227079 | 156 | read-aware term identity |
| `counter/rolldown` | 223470 | 223626 | 156 | read-aware term identity |
| `cart/rolldown` | 248976 | 249138 | 162 | read-aware term identity |
| `load/rolldown` | 97667 | 97805 | 138 | read-aware term identity |
| `load/esbuild` | 109589 | 109735 | 146 | read-aware term identity |
| `counterLoaded/rolldown` | 93493 | 93630 | 137 | read-aware term identity |
| `counterLoaded/esbuild` | 105395 | 105541 | 146 | read-aware term identity |
| `machine/rolldown` | 261547 | 261894 | 347 | read-aware term identity |
| `keyedStep/rolldown` | 269392 | 269548 | 156 | read-aware term identity |
| `judge/rolldown` | 155510 | 155394 | -116 | read-aware term identity |
| `judge/esbuild` | 417035 | 416916 | -119 | read-aware term identity |
| `operation/rolldown` | 83339 | 83481 | 142 | shared output |
| `operation/esbuild` | 342736 | 342886 | 150 | shared output |

## In-place list edits

Measured 2026-12-24 with evaluation 45 at `f1766bb9a` against `c82043c08`. The insert gate saw 2,000 unrelated rows read by a single insert. A stored edit needs to distinguish an unchanged row from a projected value. Both the reference evaluator and the JavaScript compiler use the same recognition, and a front can specialize operands without replacing the destination.

Comparing the two reads with the full term key pulled fieldHold and nodeKey into the standalone step and added 2,641 Rolldown bytes. Using just the path key still reached the expression builder through nodeKey. A step cannot rely on prototype methods that a callback can replace. The final classifier compares the path binder, segments and read forms through captured primitives. Eight uses that already contain transitionPatch now include listEdit. The standalone step adds 736 Rolldown bytes and 749 esbuild bytes. The cold step adds 181 Brotli bytes.

Raise 48 limits and tighten 7 to their measured values. Preserve existing headroom elsewhere. The table compares limits. Module contributions are rendered bytes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 143152 | 143360 | 208 | listEdit +815, transitionPatch +274 |
| `./abstract` | 106806 | 106868 | 62 | listEdit +815, transitionPatch +274 |
| `./aggregates` | 35579 | 35783 | 204 | listEdit +815, platform +128 |
| `./artifact` | 120193 | 120384 | 191 | listEdit +815, platform +128 |
| `./fn` | 61677 | 61860 | 183 | listEdit +815, platform +126 |
| `./machine` | 135251 | 135415 | 164 | listEdit +815, transitionPatch +274 |
| `./history` | 179254 | 179472 | 218 | listEdit +815, transitionPatch +274 |
| `./migration` | 73403 | 73423 | 20 | eval +46 |
| `./inspect` | 46954 | 46946 | -8 | platform +198 |
| `./interpreter` | 87573 | 87789 | 216 | listEdit +815, transitionPatch +274 |
| `./compile` | 90932 | 91332 | 400 | frontDefinition +887, listEdit +815 |
| `./compile/stored` | 98940 | 99329 | 389 | frontDefinition +887, listEdit +815 |
| `./graph` | 62809 | 62843 | 34 | platform +126, eval +46 |
| `./graph/prune` | 45112 | 45172 | 60 | eval +46 |
| `./graph/readiness` | 73947 | 74021 | 74 | eval +46 |
| `./policy` | 94374 | 94299 | -75 | platform +126, eval +46 |
| `./operation` | 49755 | 49815 | 60 | eval +46 |
| `./syntax` | 97079 | 97353 | 274 | listEdit +815, platform +128 |
| `./pairs` | 106740 | 106964 | 224 | listEdit +815, transitionPatch +274 |
| `./temporal` | 173417 | 173604 | 187 | listEdit +815, transitionPatch +274 |
| `./tooling` | 99214 | 99399 | 185 | listEdit +815, platform +126 |
| `./tooling/verify` | 232589 | 233072 | 483 | frontDefinition +889, listEdit +815 |
| `./sql` | 121859 | 122341 | 482 | frontDefinition +887, listEdit +730 |
| `./sql/stored` | 142801 | 143119 | 318 | frontDefinition +887, listEdit +730 |
| `./sql/writer` | 113067 | 113366 | 299 | frontDefinition +887, listEdit +730 |
| `./prove` | 187266 | 187504 | 238 | frontDefinition +889, listEdit +815 |
| `./conformance` | 297679 | 298023 | 344 | frontDefinition +889, listEdit +815 |
| `./build` | 77970 | 78218 | 248 | listEdit +730, eval +126 |
| `./node` | 19126 | 19155 | 29 | platform +341, callerView +4 |
| `./expr` | 70058 | 70050 | -8 | platform +126, eval +46 |
| `./transition` | 107198 | 107393 | 195 | listEdit +815, transitionPatch +274 |
| `./arr` | 63175 | 63346 | 171 | listEdit +815, platform +128 |
| `./change` | 69177 | 69103 | -74 | platform +126, eval +46 |
| `./kept` | 55936 | 56112 | 176 | listEdit +815, platform +128 |
| `./sets` | 42102 | 42249 | 147 | listEdit +815, platform +126 |
| `cold` | 71362 | 71543 | 181 | list edit recognition |
| `share` | 46885 | 47066 | 181 | list edit recognition |
| `compare/rolldown` | 48177 | 48199 | 22 | list edit recognition |
| `compare/esbuild` | 57205 | 57227 | 22 | list edit recognition |
| `step/rolldown` | 227079 | 227815 | 736 | list edit recognition |
| `counter/rolldown` | 223626 | 224362 | 736 | list edit recognition |
| `cart/rolldown` | 249138 | 249890 | 752 | list edit recognition |
| `stepAlone/rolldown` | 54778 | 55514 | 736 | list edit recognition |
| `stepAlone/esbuild` | 63492 | 64241 | 749 | list edit recognition |
| `load/rolldown` | 97805 | 98541 | 736 | list edit recognition |
| `load/esbuild` | 109735 | 110483 | 748 | list edit recognition |
| `counterLoaded/rolldown` | 93630 | 94367 | 737 | list edit recognition |
| `counterLoaded/esbuild` | 105541 | 106289 | 748 | list edit recognition |
| `cartLowered/rolldown` | 39513 | 39512 | -1 | list edit recognition |
| `keyedCartLowered/rolldown` | 56164 | 56162 | -2 | list edit recognition |
| `keyedCartLowered/esbuild` | 57143 | 57141 | -2 | list edit recognition |
| `machine/rolldown` | 261894 | 262631 | 737 | list edit recognition |
| `keyedStep/rolldown` | 269548 | 270299 | 751 | list edit recognition |
| `judge/rolldown` | 155394 | 155416 | 22 | list edit recognition |
| `judge/esbuild` | 416916 | 416938 | 22 | list edit recognition |

## Child row edits

Measured 2026-12-24 with evaluation 46 at `e3e7f46a5` against `4668685a5`. A placed child used to normalize existing rows and untouched record fields. An explicit record copy must still normalize them. The field reader uses the child write destinations to distinguish these cases. The cart and keyed step need the row reader because both can run patch folds. Moving conditional selection out of the evaluator keeps the fold implementation independent of the evaluator. All ten uses of the evaluator share this leaf.

Importing the node tag predicates into listEdit brought nodeTree, nodeParts and literalValue into the lightweight step and violated the built-in checks. An exhaustive switch classifies node kinds without importing constructors or indexing a table with a caller-supplied tag. The reference evaluator also retains declared dynamic keys during a nested edit by copying the previous record before applying its fields. The SQL and child readers share the check for variant tags that collapse under text normalization.

The standalone step changes by 292 Rolldown bytes and 296 esbuild bytes. The cold step adds 132 Brotli bytes. The path and literal uses remain unchanged.

Raise 42 limits and tighten 4 to their measured values. Preserve existing headroom elsewhere. The table compares limits. Module contributions are rendered bytes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 143360 | 143814 | 454 | readRowField +1614, listEdit +1153 |
| `./abstract` | 106868 | 107659 | 791 | readRowField +1608, loweredTable +1375 |
| `./aggregates` | 35783 | 36787 | 1004 | readRowField +1608, loweredTable +1500 |
| `./artifact` | 120384 | 121020 | 636 | readRowField +1608, listEdit +1153 |
| `./fn` | 61860 | 62758 | 898 | readRowField +1610, loweredTable +1500 |
| `./machine` | 135415 | 136141 | 726 | readRowField +1610, listEdit +1151 |
| `./history` | 179472 | 179984 | 512 | readRowField +1622, listEdit +1153 |
| `./migration` | 73423 | 73427 | 4 | ifArm +250 |
| `./compile` | 91332 | 92133 | 801 | readRowField +1612, frontDefinition +1330 |
| `./compile/stored` | 99329 | 100017 | 688 | readRowField +1620, frontDefinition +1330 |
| `./graph` | 62843 | 62824 | -19 | ifArm +250, listEdit +242 |
| `./graph/prune` | 45172 | 45098 | -74 | ifArm +250 |
| `./graph/readiness` | 74021 | 73873 | -148 | ifArm +250 |
| `./policy` | 94299 | 94328 | 29 | ifArm +250 |
| `./syntax` | 97353 | 97873 | 520 | readRowField +1610, listEdit +1153 |
| `./pairs` | 106964 | 107167 | 203 | listEdit +1151, ifArm +250 |
| `./temporal` | 173604 | 173629 | 25 | listEdit +1151, ifArm +252 |
| `./tooling` | 99399 | 100011 | 612 | readRowField +1608, listEdit +1151 |
| `./tooling/verify` | 233072 | 233763 | 691 | readRowField +1610, frontDefinition +1330 |
| `./sql` | 122341 | 123143 | 802 | readRowField +1608, loweredTable +1371 |
| `./sql/stored` | 143119 | 143841 | 722 | readRowField +1608, frontDefinition +1330 |
| `./sql/writer` | 113366 | 114513 | 1147 | readRowField +1608, loweredTable +1351 |
| `./prove` | 187504 | 188300 | 796 | readRowField +1608, frontDefinition +1330 |
| `./conformance` | 298023 | 298816 | 793 | readRowField +1610, frontDefinition +1330 |
| `./build` | 78218 | 78173 | -45 | ifArm +250 |
| `./expr` | 70050 | 70119 | 69 | ifArm +250 |
| `./transition` | 107393 | 108044 | 651 | readRowField +1608, listEdit +1151 |
| `./arr` | 63346 | 63984 | 638 | readRowField +1610, listEdit +1153 |
| `./change` | 69103 | 69204 | 101 | ifArm +250, listEdit +242 |
| `./kept` | 56112 | 57196 | 1084 | readRowField +1610, loweredTable +1500 |
| `./sets` | 42249 | 43424 | 1175 | loweredTable +1723, readRowField +1610 |
| `cold` | 71543 | 71675 | 132 | row field evaluation |
| `share` | 47066 | 47198 | 132 | row field evaluation |
| `compare/esbuild` | 57227 | 57231 | 4 | row field evaluation |
| `step/rolldown` | 227815 | 228107 | 292 | row field evaluation |
| `counter/rolldown` | 224362 | 224654 | 292 | row field evaluation |
| `cart/rolldown` | 249890 | 251409 | 1519 | row field evaluation |
| `stepAlone/rolldown` | 55514 | 55806 | 292 | row field evaluation |
| `stepAlone/esbuild` | 64241 | 64537 | 296 | row field evaluation |
| `load/rolldown` | 98541 | 98833 | 292 | row field evaluation |
| `load/esbuild` | 110483 | 110779 | 296 | row field evaluation |
| `counterLoaded/rolldown` | 94367 | 94658 | 291 | row field evaluation |
| `counterLoaded/esbuild` | 106289 | 106585 | 296 | row field evaluation |
| `machine/rolldown` | 262631 | 262923 | 292 | row field evaluation |
| `keyedStep/rolldown` | 270299 | 272513 | 2214 | row field evaluation |
| `judge/esbuild` | 416938 | 416942 | 4 | row field evaluation |

## Schema-free read snapshots

Measured 2026-12-24 with evaluation 47 at `94671092a` against `412a4a46e`. The receiver probe exposed a second property read during conversion. A changing descriptor could pass the read check with one value and supply another to the evaluator. Logical conversion now shares the copy walk’s keys and descriptors through records, arrays, list claims, sets and Options. A standalone result starts its own cache once per object graph. Reusing the existing cache keeps its lifetime local to one read.

The standalone step adds 339 Rolldown bytes and 339 esbuild bytes. The cold step adds 60 Brotli bytes. Path and literal uses remain unchanged.

Raise 61 limits and tighten 13 to their measured values. Preserve existing headroom elsewhere. The table compares limits. Module contributions are rendered bytes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 143814 | 143888 | 74 | logicalDomain +365, loweredTable +102 |
| `./abstract` | 107659 | 107841 | 182 | logicalDomain +367, loweredTable +102 |
| `./domain` | 36380 | 36377 | -3 | loweredTable +106 |
| `./aggregates` | 36787 | 36854 | 67 | logicalDomain +365, loweredTable +102 |
| `./aggregates/sql` | 64089 | 64015 | -74 | loweredTable +102 |
| `./artifact` | 121020 | 121022 | 2 | loweredTable +102 |
| `./fn` | 62758 | 62803 | 45 | logicalDomain +367, loweredTable +102 |
| `./machine` | 136141 | 136201 | 60 | logicalDomain +365, loweredTable +102 |
| `./history` | 179984 | 180137 | 153 | logicalDomain +367, loweredTable +102 |
| `./migration` | 73427 | 73471 | 44 | logicalDomain +367, loweredTable +102 |
| `./inspect` | 46946 | 46973 | 27 | loweredTable +102 |
| `./interpreter` | 87789 | 87906 | 117 | logicalDomain +361, loweredTable +102 |
| `./compile` | 92133 | 92106 | -27 | loweredTable +102 |
| `./compile/stored` | 100017 | 100035 | 18 | loweredTable +102 |
| `./lowered` | 26404 | 26415 | 11 | loweredTable +106 |
| `./lowered/structured` | 5765 | 5777 | 12 | loweredTable +106 |
| `./lowered/observed` | 12490 | 12502 | 12 | loweredTable +106 |
| `./vitest` | 83631 | 83594 | -37 | loweredTable +102 |
| `./graph` | 62824 | 62886 | 62 | logicalDomain +365, loweredTable +102 |
| `./graph/prune` | 45098 | 45198 | 100 | logicalDomain +365, loweredTable +102 |
| `./graph/readiness` | 73873 | 73913 | 40 | logicalDomain +367, loweredTable +102 |
| `./policy` | 94328 | 94417 | 89 | logicalDomain +367, loweredTable +102 |
| `./operation` | 49815 | 49853 | 38 | logicalDomain +365, loweredTable +102 |
| `./syntax` | 97873 | 98006 | 133 | logicalDomain +361, loweredTable +102 |
| `./pairs` | 107167 | 107114 | -53 | logicalDomain +367, loweredTable +102 |
| `./temporal` | 173629 | 173850 | 221 | logicalDomain +367, loweredTable +102 |
| `./tooling` | 100011 | 99959 | -52 | loweredTable +102 |
| `./tooling/verify` | 233763 | 233886 | 123 | logicalDomain +369, loweredTable +102 |
| `./sql` | 123143 | 123242 | 99 | logicalDomain +367, loweredTable +102 |
| `./sql/stored` | 143841 | 143915 | 74 | logicalDomain +369, loweredTable +102 |
| `./sql/writer` | 114513 | 114509 | -4 | logicalDomain +367, loweredTable +102 |
| `./prove` | 188300 | 188538 | 238 | logicalDomain +369, loweredTable +102 |
| `./conformance` | 298816 | 298944 | 128 | logicalDomain +369, loweredTable +102 |
| `./build` | 78173 | 78198 | 25 | logicalDomain +365, loweredTable +102 |
| `./node` | 19155 | 19388 | 233 | copyWalk +892, logicalDomain +369 |
| `./path` | 27688 | 27687 | -1 | loweredTable +102 |
| `./expr` | 70119 | 70094 | -25 | logicalDomain +365, loweredTable +102 |
| `./transition` | 108044 | 108016 | -28 | logicalDomain +365, loweredTable +102 |
| `./bool` | 7908 | 7937 | 29 | loweredTable +106, platform +52 |
| `./eq` | 18659 | 18672 | 13 | loweredTable +106 |
| `./opt` | 9096 | 9117 | 21 | loweredTable +106 |
| `./ord` | 14862 | 14874 | 12 | loweredTable +106, platform +52 |
| `./num` | 9939 | 9952 | 13 | loweredTable +106 |
| `./time` | 8843 | 8894 | 51 | loweredTable +106, platform +52 |
| `./str` | 11776 | 11788 | 12 | loweredTable +106 |
| `./arr` | 63984 | 64055 | 71 | loweredTable +102 |
| `./change` | 69204 | 69249 | 45 | logicalDomain +365, loweredTable +102 |
| `./keyed` | 20428 | 20423 | -5 | loweredTable +106 |
| `./kept` | 57196 | 57253 | 57 | logicalDomain +359, loweredTable +102 |
| `./key` | 50295 | 50305 | 10 | loweredTable +102 |
| `./for` | 34512 | 34491 | -21 | loweredTable +102 |
| `./rec` | 45718 | 45694 | -24 | loweredTable +102 |
| `./sets` | 43424 | 43449 | 25 | loweredTable +102 |
| `cold` | 71675 | 71735 | 60 | shared descriptor snapshot |
| `share` | 47198 | 47258 | 60 | shared descriptor snapshot |
| `compare/rolldown` | 48199 | 48538 | 339 | shared descriptor snapshot |
| `compare/esbuild` | 57231 | 57567 | 336 | shared descriptor snapshot |
| `step/rolldown` | 228107 | 228448 | 341 | shared descriptor snapshot |
| `counter/rolldown` | 224654 | 224995 | 341 | shared descriptor snapshot |
| `cart/rolldown` | 251409 | 251749 | 340 | shared descriptor snapshot |
| `stepAlone/rolldown` | 55806 | 56145 | 339 | shared descriptor snapshot |
| `stepAlone/esbuild` | 64537 | 64876 | 339 | shared descriptor snapshot |
| `load/rolldown` | 98833 | 99172 | 339 | shared descriptor snapshot |
| `load/esbuild` | 110779 | 111122 | 343 | shared descriptor snapshot |
| `counterLoaded/rolldown` | 94658 | 94998 | 340 | shared descriptor snapshot |
| `counterLoaded/esbuild` | 106585 | 106928 | 343 | shared descriptor snapshot |
| `cartLowered/rolldown` | 39512 | 39544 | 32 | shared descriptor snapshot |
| `cartLowered/esbuild` | 40308 | 40340 | 32 | shared descriptor snapshot |
| `keyedCartLowered/rolldown` | 56162 | 56194 | 32 | shared descriptor snapshot |
| `keyedCartLowered/esbuild` | 57141 | 57173 | 32 | shared descriptor snapshot |
| `machine/rolldown` | 262923 | 263265 | 342 | shared descriptor snapshot |
| `keyedStep/rolldown` | 272513 | 272853 | 340 | shared descriptor snapshot |
| `judge/rolldown` | 155416 | 155758 | 342 | shared descriptor snapshot |
| `judge/esbuild` | 416942 | 417273 | 331 | shared descriptor snapshot |

## Collection declarations

Measured 2026-12-24 with evaluation 48 at `f07036cca` against `94b75411f`. Reading the annotation alone let another parser claim the same collection behavior. The new check at collectionOrigin verifies the parser, attached descriptor and member together. History keeps the original set validator. The operation fixture now imports the annotation identity from collectionOrigin in place of pathSchemaLists.

The cart, keyed step and judge use the selector from a registered check, including checks on arrays projected from keyed lists. The judge also reads the same key fields as the transition footprint through keyFields. The path, literal and standalone step have the same Rolldown sizes as before. The cold step adds 293 Brotli bytes.

Raise 51 limits to measured values. Preserve existing headroom elsewhere. The table compares limits. Module contributions are rendered bytes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 143888 | 144244 | 356 | collectionOrigin +3294, keyFields +936 |
| `./abstract` | 107841 | 108125 | 284 | collectionOrigin +2894, schemaSame +54 |
| `./aggregates` | 36854 | 37008 | 154 | collectionOrigin +1701 |
| `./aggregates/sql` | 64015 | 64259 | 244 | collectionOrigin +1701, origin +14 |
| `./artifact` | 121022 | 121332 | 310 | collectionOrigin +2968, keyDeclaration +791 |
| `./fn` | 62803 | 63001 | 198 | collectionOrigin +1759 |
| `./machine` | 136201 | 136398 | 197 | collectionOrigin +2958, keyFields +934 |
| `./history` | 180137 | 180559 | 422 | collectionOrigin +3673, keyFields +938 |
| `./migration` | 73471 | 73771 | 300 | collectionOrigin +3279, keyFields +934 |
| `./inspect` | 46973 | 47112 | 139 | collectionOrigin +1467 |
| `./interpreter` | 87906 | 88052 | 146 | collectionOrigin +1475, keyFields +928 |
| `./compile` | 92106 | 92356 | 250 | collectionOrigin +2944, keyDeclaration +791 |
| `./compile/stored` | 100035 | 100280 | 245 | collectionOrigin +2968, keyDeclaration +791 |
| `./vitest` | 83594 | 84002 | 408 | collectionOrigin +3599, setHeld +744 |
| `./graph` | 62886 | 62926 | 40 | collectionOrigin +1475, keyFields +932 |
| `./graph/prune` | 45198 | 45325 | 127 | collectionOrigin +1475, keyFields +922 |
| `./graph/readiness` | 73913 | 74213 | 300 | collectionOrigin +1713, keyFields +932 |
| `./policy` | 94417 | 94568 | 151 | collectionOrigin +1701, keyFields +940 |
| `./operation` | 49853 | 49999 | 146 | collectionOrigin +1467, keyFields +930 |
| `./language` | 34798 | 34941 | 143 | collectionOrigin +1473 |
| `./syntax` | 98006 | 98119 | 113 | collectionOrigin +1713, schemaSame +54 |
| `./pairs` | 107114 | 107366 | 252 | collectionOrigin +2950, keyFields +934 |
| `./temporal` | 173850 | 174027 | 177 | collectionOrigin +3607, keyFields +938 |
| `./tooling` | 99959 | 100184 | 225 | collectionOrigin +1713, keyFields +938 |
| `./tooling/verify` | 233886 | 234457 | 571 | collectionOrigin +3683, keyFields +938 |
| `./sql` | 123242 | 123560 | 318 | collectionOrigin +3353, keyDeclaration +791 |
| `./sql/stored` | 143915 | 144050 | 135 | collectionOrigin +2966, keyDeclaration +791 |
| `./sql/writer` | 114509 | 114760 | 251 | collectionOrigin +2950, origin +14 |
| `./prove` | 188538 | 188658 | 120 | collectionOrigin +3355, keyFields +938 |
| `./conformance` | 298944 | 299377 | 433 | collectionOrigin +3683, keyFields +938 |
| `./build` | 78198 | 78414 | 216 | collectionOrigin +1713, keyFields +934 |
| `./path` | 27687 | 27765 | 78 | collectionOrigin +1759 |
| `./expr` | 70094 | 70297 | 203 | collectionOrigin +1713, keyFields +932 |
| `./transition` | 108016 | 108253 | 237 | collectionOrigin +2958, keyFields +934 |
| `./arr` | 64055 | 64277 | 222 | collectionOrigin +2027, keyDeclaration +867 |
| `./change` | 69249 | 69278 | 29 | collectionOrigin +1475, keyFields +932 |
| `./keyed` | 20423 | 20532 | 109 | collectionOrigin +1286 |
| `./kept` | 57253 | 57365 | 112 | collectionOrigin +1701 |
| `./key` | 50305 | 50409 | 104 | collectionOrigin +1467 |
| `./for` | 34491 | 34562 | 71 | collectionOrigin +1707 |
| `./rec` | 45694 | 45774 | 80 | collectionOrigin +1701 |
| `./sets` | 43449 | 43701 | 252 | collectionOrigin +2025, setHeld +321 |
| `cold` | 71735 | 72028 | 293 | collection evidence |
| `share` | 47258 | 47551 | 293 | collection evidence |
| `step/rolldown` | 228448 | 229486 | 1038 | collection evidence |
| `counter/rolldown` | 224995 | 226033 | 1038 | collection evidence |
| `cart/rolldown` | 251749 | 252943 | 1194 | collection evidence |
| `machine/rolldown` | 263265 | 264309 | 1044 | collection evidence |
| `keyedStep/rolldown` | 272853 | 274221 | 1368 | collection evidence |
| `judge/rolldown` | 155758 | 156328 | 570 | collection evidence |
| `judge/esbuild` | 417273 | 417908 | 635 | collection evidence |

## Suspended collection members

Measured 2026-12-24 with evaluation 49 at `10c0e11ef` against `99b5407bc`. Rebuilding a suspended member gives its Effect type projection a new identity. Checking traversal before registering that projection preserves the keyed patch and child-machine cases without admitting a caller-selected replacement. Closing the parser over the original element instead would lose checks introduced on rebuilt children. The tuple key codec now reads collection identity before classifying Option, adding 357 Rolldown bytes. The cold step adds 139 Brotli bytes. The path, literal and standalone step stay flat.

Raise 44 limits to measured values. Tighten 11 that fell. The table compares limits. Module contributions are rendered bytes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 144244 | 144360 | 116 | collectionOrigin +976, absenceShape +2 |
| `./abstract` | 108125 | 108179 | 54 | collectionOrigin +969, absenceShape +2 |
| `./aggregates` | 37008 | 36995 | -13 | collectionOrigin +65, absenceShape +2 |
| `./aggregates/sql` | 64259 | 64253 | -6 | collectionOrigin +65, absenceShape +4 |
| `./artifact` | 121332 | 121348 | 16 | collectionOrigin +969, absenceShape +4 |
| `./fn` | 63001 | 63034 | 33 | collectionOrigin +65, absenceShape +2 |
| `./machine` | 136398 | 136494 | 96 | collectionOrigin +969, absenceShape +2 |
| `./history` | 180559 | 180737 | 178 | collectionOrigin +974, absenceShape +2 |
| `./migration` | 73771 | 73844 | 73 | collectionOrigin +967, absenceShape +2 |
| `./inspect` | 47112 | 47082 | -30 | collectionOrigin +65, absenceShape +4 |
| `./interpreter` | 88052 | 88105 | 53 | collectionOrigin +67, absenceShape +2 |
| `./compile` | 92356 | 92421 | 65 | collectionOrigin +965, absenceShape +2 |
| `./compile/stored` | 100280 | 100403 | 123 | collectionOrigin +969, absenceShape +4 |
| `./vitest` | 84002 | 84177 | 175 | collectionOrigin +972, absenceShape +2 |
| `./graph` | 62926 | 62961 | 35 | collectionOrigin +67, absenceShape +2 |
| `./graph/prune` | 45325 | 45412 | 87 | collectionOrigin +67, absenceShape +2 |
| `./graph/readiness` | 74213 | 74199 | -14 | collectionOrigin +67, absenceShape +2 |
| `./policy` | 94568 | 94602 | 34 | collectionOrigin +65, absenceShape +2 |
| `./operation` | 49999 | 49973 | -26 | collectionOrigin +65, absenceShape +2 |
| `./language` | 34941 | 34949 | 8 | collectionOrigin +67, absenceShape +4 |
| `./syntax` | 98119 | 98073 | -46 | collectionOrigin +67, absenceShape +2 |
| `./pairs` | 107366 | 107463 | 97 | collectionOrigin +967, absenceShape +2 |
| `./temporal` | 174027 | 174091 | 64 | collectionOrigin +974, absenceShape +2 |
| `./tooling` | 100184 | 100226 | 42 | collectionOrigin +67, absenceShape +4 |
| `./tooling/verify` | 234457 | 234432 | -25 | collectionOrigin +976, absenceShape +2 |
| `./sql` | 123560 | 123717 | 157 | collectionOrigin +969, absenceShape +2 |
| `./sql/stored` | 144050 | 144238 | 188 | collectionOrigin +969, absenceShape +2 |
| `./sql/writer` | 114760 | 114865 | 105 | collectionOrigin +967, absenceShape +2 |
| `./prove` | 188658 | 188730 | 72 | collectionOrigin +971, absenceShape +2 |
| `./conformance` | 299377 | 299374 | -3 | collectionOrigin +976, absenceShape +2 |
| `./build` | 78414 | 78299 | -115 | collectionOrigin +67, absenceShape +2 |
| `./path` | 27765 | 27779 | 14 | collectionOrigin +65, absenceShape +4 |
| `./expr` | 70297 | 70328 | 31 | collectionOrigin +67, absenceShape +2 |
| `./transition` | 108253 | 108305 | 52 | collectionOrigin +967, absenceShape +2 |
| `./eq` | 18672 | 18720 | 48 | collectionOrigin +337, absenceShape +4 |
| `./ord` | 14874 | 14873 | -1 | collectionOrigin +337, absenceShape +4 |
| `./arr` | 64277 | 64565 | 288 | collectionOrigin +1250, absenceShape +4 |
| `./change` | 69278 | 69360 | 82 | collectionOrigin +67, absenceShape +2 |
| `./keyed` | 20532 | 20554 | 22 | collectionOrigin +65, absenceShape +4 |
| `./kept` | 57365 | 57427 | 62 | collectionOrigin +65, absenceShape +2 |
| `./key` | 50409 | 50418 | 9 | collectionOrigin +65, absenceShape +4 |
| `./address` | 32399 | 32598 | 199 | platform +535, collectionOrigin +337 |
| `./for` | 34562 | 34565 | 3 | collectionOrigin +65, absenceShape +4 |
| `./rec` | 45774 | 45740 | -34 | collectionOrigin +65, absenceShape +4 |
| `./sets` | 43701 | 45780 | 2079 | collectionOrigin +1250, absenceShape +4 |
| `cold` | 72028 | 72167 | 139 | collection evidence |
| `share` | 47551 | 47690 | 139 | collection evidence |
| `step/rolldown` | 229486 | 229942 | 456 | collection evidence |
| `counter/rolldown` | 226033 | 226489 | 456 | collection evidence |
| `cart/rolldown` | 252943 | 253401 | 458 | collection evidence |
| `machine/rolldown` | 264309 | 264767 | 458 | collection evidence |
| `keyedStep/rolldown` | 274221 | 274679 | 458 | collection evidence |
| `encodeTupleKey/rolldown` | 91910 | 92267 | 357 | collection evidence |
| `judge/rolldown` | 156328 | 156342 | 14 | collection evidence |
| `judge/esbuild` | 417908 | 417913 | 5 | collection evidence |

## Receiving plans and variant selection

Measured 2026-12-24 at `c3b68cbbf` against `3a9eeb7a5`. The interpreter and the lowered writer must select the same member for either sign of a zero tag. The shared literal comparison adds 89 bytes to the standalone step in both bundlers. The path and literal measurements remain flat.

The first implementation put receiver-only decisions directly in the shared writer, adding 743 cold-step Brotli bytes and 2,241 rendered bytes to the Rolldown step. Passing the policy to the same walk when constructing a receiver instead keeps receiverPolicy out of that step. The measured increases are now 263 compressed and 829 rendered bytes. The new schemaUnion and variantTags modules replace traversals previously inside the journal, absence and write readers.

Raise 61 limits to measured values. Tighten 6 that fell. The table compares limits. Module contributions are rendered bytes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 144360 | 144620 | 260 | writeHolds +1062, variantTags +920 |
| `./abstract` | 108179 | 108427 | 248 | writeHolds +1038, variantTags +930 |
| `./aggregates` | 36995 | 37082 | 87 | schemaUnion +886, copyWalk +164 |
| `./aggregates/sql` | 64253 | 64307 | 54 | variantTags +918, schemaUnion +890 |
| `./artifact` | 121348 | 121632 | 284 | writeHolds +1036, variantTags +930 |
| `./fn` | 63034 | 63048 | 14 | schemaUnion +892, copyWalk +164 |
| `./machine` | 136494 | 136723 | 229 | writeHolds +1062, variantTags +920 |
| `./history` | 180737 | 181132 | 395 | writeHolds +1062, variantTags +932 |
| `./migration` | 73844 | 74276 | 432 | writeHolds +1036, variantTags +918 |
| `./inspect` | 47082 | 47066 | -16 | schemaUnion +892 |
| `./interpreter` | 88105 | 88141 | 36 | schemaUnion +427, copyWalk +164 |
| `./compile` | 92421 | 92666 | 245 | writeHolds +1046, variantTags +918 |
| `./compile/stored` | 100403 | 100758 | 355 | writeHolds +1036, variantTags +928 |
| `./lowered` | 26415 | 26423 | 8 | copyWalk +164, portable +50 |
| `./lowered/observed` | 12502 | 12488 | -14 | portable +50, loweredObservedTable +1 |
| `./vitest` | 84177 | 84497 | 320 | writeHolds +1036, variantTags +922 |
| `./graph` | 62961 | 62967 | 6 | schemaUnion +890, copyWalk +164 |
| `./graph/prune` | 45412 | 45432 | 20 | schemaUnion +427, copyWalk +164 |
| `./graph/readiness` | 74199 | 74299 | 100 | variantTags +920, schemaUnion +890 |
| `./policy` | 94602 | 94948 | 346 | writeHolds +1036, variantTags +930 |
| `./operation` | 49973 | 50047 | 74 | schemaUnion +886, copyWalk +164 |
| `./language` | 34949 | 34942 | -7 | schemaUnion +886 |
| `./syntax` | 98073 | 98354 | 281 | writeHolds +1036, variantTags +930 |
| `./pairs` | 107463 | 107779 | 316 | writeHolds +1036, variantTags +920 |
| `./temporal` | 174091 | 174571 | 480 | writeHolds +1040, variantTags +932 |
| `./tooling` | 100226 | 100463 | 237 | writeHolds +1036, variantTags +928 |
| `./tooling/verify` | 234432 | 234752 | 320 | writeHolds +1062, variantTags +934 |
| `./sql` | 123717 | 123873 | 156 | writeHolds +1036, variantTags +920 |
| `./sql/stored` | 144238 | 144629 | 391 | writeHolds +1036, variantTags +930 |
| `./sql/writer` | 114865 | 115057 | 192 | writeHolds +1036, variantTags +920 |
| `./prove` | 188730 | 189309 | 579 | writeHolds +1036, variantTags +932 |
| `./conformance` | 299374 | 299548 | 174 | writeHolds +1040, variantTags +934 |
| `./build` | 78299 | 78636 | 337 | writeHolds +1036, variantTags +920 |
| `./path` | 27779 | 28086 | 307 | writeHolds +1036, variantTags +918 |
| `./expr` | 70328 | 70362 | 34 | schemaUnion +892, absenceWrite +323 |
| `./transition` | 108305 | 108775 | 470 | writeHolds +1058, variantTags +920 |
| `./eq` | 18720 | 18726 | 6 | schemaUnion +886 |
| `./ord` | 14873 | 14874 | 1 | schemaUnion +886 |
| `./arr` | 64565 | 64787 | 222 | writeHolds +1040, variantTags +920 |
| `./change` | 69360 | 69399 | 39 | schemaUnion +890, copyWalk +164 |
| `./kept` | 57427 | 57394 | -33 | schemaUnion +886, copyWalk +164 |
| `./key` | 50418 | 50735 | 317 | writeHolds +1040, variantTags +918 |
| `./address` | 32598 | 32565 | -33 | schemaUnion +886 |
| `./for` | 34565 | 34891 | 326 | writeHolds +1036, variantTags +918 |
| `./rec` | 45740 | 46055 | 315 | writeHolds +1036, variantTags +916 |
| `./sets` | 45780 | 45734 | -46 | schemaUnion +886 |
| `cold` | 72167 | 72430 | 263 | shared traversal |
| `share` | 47690 | 47953 | 263 | shared traversal |
| `compare/rolldown` | 48538 | 48609 | 71 | shared traversal |
| `compare/esbuild` | 57567 | 57634 | 67 | shared traversal |
| `step/rolldown` | 229942 | 230771 | 829 | shared traversal |
| `counter/rolldown` | 226489 | 227318 | 829 | shared traversal |
| `cart/rolldown` | 253401 | 254229 | 828 | shared traversal |
| `stepAlone/rolldown` | 56145 | 56234 | 89 | shared traversal |
| `stepAlone/esbuild` | 64876 | 64965 | 89 | shared traversal |
| `load/rolldown` | 99172 | 99261 | 89 | shared traversal |
| `load/esbuild` | 111122 | 111207 | 85 | shared traversal |
| `counterLoaded/rolldown` | 94998 | 95087 | 89 | shared traversal |
| `counterLoaded/esbuild` | 106928 | 107013 | 85 | shared traversal |
| `cartLowered/rolldown` | 39544 | 39634 | 90 | shared traversal |
| `cartLowered/esbuild` | 40340 | 40426 | 86 | shared traversal |
| `keyedCartLowered/rolldown` | 56194 | 56284 | 90 | shared traversal |
| `keyedCartLowered/esbuild` | 57173 | 57259 | 86 | shared traversal |
| `machine/rolldown` | 264767 | 265607 | 840 | shared traversal |
| `keyedStep/rolldown` | 274679 | 275505 | 826 | shared traversal |
| `judge/rolldown` | 156342 | 156413 | 71 | shared traversal |
| `judge/esbuild` | 417913 | 417980 | 67 | shared traversal |

## Foreign parameter admission

Measured 2026-12-24 at `8a185df1e` against `841032702`. Holding an argument according to its parameter declaration preserves Options, sets and keyed lists. The implementation and the evidence for the call must agree about admission. Compiling the receiver at definition time added 50,558 bytes over the Rolldown operation limit and 61,573 over the esbuild limit, even for a page that never evaluates a term. Compile once when the guard is consumed. The definition sample now fits the Rolldown limit and needs 106 additional esbuild bytes.

Calls share descriptor observations through foreignFrame. The standalone step adds 334 rendered Rolldown bytes for the frame and argument snapshot. The cold step adds 187 Brotli bytes. Neither the planner nor the implementation runner belongs on a page that only looks up a supplied implementation.

Raise 49 limits to measured values. Tighten 4 that fell. The table compares limits. Module contributions are rendered bytes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 144620 | 145837 | 1217 | receiverPolicy +3037, receiver +1781 |
| `./abstract` | 108427 | 108578 | 151 | foreignFrame +615, implementationTable +136 |
| `./aggregates` | 37082 | 37196 | 114 | foreignFrame +554, implementationTable +136 |
| `./aggregates/sql` | 64307 | 77652 | 13345 | writeHolds +15962, stateCopyForms +10319 |
| `./artifact` | 121632 | 128747 | 7115 | stateCopyForms +10311, copyWalk +6768 |
| `./fn` | 63048 | 63200 | 152 | foreignFrame +554, implementationTable +136 |
| `./machine` | 136723 | 136918 | 195 | foreignFrame +554, implementationTable +138 |
| `./history` | 181132 | 182050 | 918 | receiverPolicy +3021, receiver +1779 |
| `./migration` | 74276 | 74372 | 96 | foreignFrame +554, implementationTable +136 |
| `./interpreter` | 88141 | 88317 | 176 | foreignFrame +554, implementationTable +138 |
| `./compile/stored` | 100758 | 100646 | -112 | compression across modules |
| `./graph` | 62967 | 63100 | 133 | foreignFrame +554, implementationTable +136 |
| `./graph/prune` | 45432 | 45487 | 55 | foreignFrame +554, implementationTable +136 |
| `./graph/readiness` | 74299 | 85493 | 11194 | writeHolds +15958, stateCopyForms +10327 |
| `./policy` | 94948 | 94921 | -27 | foreignFrame +615, implementationTable +136 |
| `./operation` | 50047 | 61168 | 11121 | writeHolds +15964, stateCopyForms +10319 |
| `./language` | 34942 | 34930 | -12 | compression across modules |
| `./syntax` | 98354 | 104173 | 5819 | stateCopyForms +10315, stateCopyBuiltins +6149 |
| `./pairs` | 107779 | 107954 | 175 | foreignFrame +554, implementationTable +136 |
| `./temporal` | 174571 | 174662 | 91 | foreignFrame +556, implementationTable +136 |
| `./tooling` | 100463 | 100512 | 49 | folds +49, partialRows +14 |
| `./tooling/verify` | 234752 | 235020 | 268 | foreignFrame +615, implementationTable +138 |
| `./sql` | 123873 | 129330 | 5457 | stateCopyForms +10339, stateCopyBuiltins +6157 |
| `./sql/stored` | 144629 | 150090 | 5461 | stateCopyForms +10331, stateCopyBuiltins +6157 |
| `./sql/writer` | 115057 | 120716 | 5659 | stateCopyForms +10339, stateCopyBuiltins +6153 |
| `./prove` | 189309 | 189688 | 379 | foreignFrame +615, implementationTable +136 |
| `./conformance` | 299548 | 300862 | 1314 | receiverPolicy +3054, receiver +1779 |
| `./build` | 78636 | 84385 | 5749 | stateCopyForms +10323, stateCopyBuiltins +6157 |
| `./expr` | 70362 | 80220 | 9858 | writeHolds +15958, stateCopyForms +10323 |
| `./transition` | 108775 | 108853 | 78 | foreignFrame +554, implementationTable +136 |
| `./arr` | 64787 | 64864 | 77 | implementationTable +136, folds +63 |
| `./change` | 69399 | 69501 | 102 | foreignFrame +554, implementationTable +136 |
| `./kept` | 57394 | 57523 | 129 | foreignFrame +554, implementationTable +136 |
| `./sets` | 45734 | 45777 | 43 | folds +49, partialRows +14 |
| `cold` | 72430 | 72617 | 187 | shared traversal |
| `share` | 47953 | 48140 | 187 | shared traversal |
| `compare/rolldown` | 48609 | 48943 | 334 | shared traversal |
| `compare/esbuild` | 57634 | 57986 | 352 | shared traversal |
| `step/rolldown` | 230771 | 231105 | 334 | shared traversal |
| `counter/rolldown` | 227318 | 227652 | 334 | shared traversal |
| `cart/rolldown` | 254229 | 254585 | 356 | shared traversal |
| `stepAlone/rolldown` | 56234 | 56568 | 334 | shared traversal |
| `stepAlone/esbuild` | 64965 | 65317 | 352 | shared traversal |
| `load/rolldown` | 99261 | 99595 | 334 | shared traversal |
| `load/esbuild` | 111207 | 111559 | 352 | shared traversal |
| `counterLoaded/rolldown` | 95087 | 95421 | 334 | shared traversal |
| `counterLoaded/esbuild` | 107013 | 107365 | 352 | shared traversal |
| `machine/rolldown` | 265607 | 265941 | 334 | shared traversal |
| `keyedStep/rolldown` | 275505 | 275857 | 352 | shared traversal |
| `judge/rolldown` | 156413 | 156759 | 346 | shared traversal |
| `judge/esbuild` | 417980 | 418347 | 367 | shared traversal |
| `operation/rolldown` | 83481 | 83310 | -171 | shared output |
| `operation/esbuild` | 342886 | 342992 | 106 | shared output |

## Construct frames at the implementation table

Measured 2026-12-24 at `df149dbfc` against `8a185df1e`. Only tables carrying implementations can pass a snapshot to a foreign call. Give those tables the constructor. Removing foreignFrame from ordinary readers cuts 207 rendered bytes in the standalone Rolldown step and 60 Brotli bytes on the cold step. The source pages for Form and maintained Remote each shed 468 rendered MetaKit bytes. Both still use the suspension traversal extracted from absenceShape. Their build check permits only hasPassed and unwrapSuspend from schemaUnion.

Raise 13 limits to measured values. Tighten 33 that fell. The table compares limits. Module contributions are rendered bytes before compression.

| Entry or use | Previous limit | New limit | Change | Main contributor |
| --- | ---: | ---: | ---: | --- |
| `.` | 145837 | 145730 | -107 | implementationTable +86, residualize +20 |
| `./abstract` | 108578 | 108632 | 54 | implementationTable +86, eval +20 |
| `./aggregates` | 37196 | 37094 | -102 | implementationTable +86, eval +20 |
| `./artifact` | 128747 | 128800 | 53 | implementationTable +15 |
| `./fn` | 63200 | 63110 | -90 | implementationTable +86, eval +20 |
| `./machine` | 136918 | 136855 | -63 | implementationTable +86, judge +20 |
| `./history` | 182050 | 182285 | 235 | implementationTable +86, implementationTableMake +23 |
| `./migration` | 74372 | 74242 | -130 | implementationTable +86, eval +20 |
| `./interpreter` | 88317 | 88264 | -53 | implementationTable +86, implementationTableMake +64 |
| `./graph` | 63100 | 63099 | -1 | implementationTable +86, residualize +20 |
| `./graph/prune` | 45487 | 45414 | -73 | implementationTable +86, residualize +20 |
| `./graph/readiness` | 85493 | 85499 | 6 | implementationTable +86, residualize +20 |
| `./policy` | 94921 | 95094 | 173 | implementationTable +86, judge +20 |
| `./operation` | 61168 | 61244 | 76 | implementationTable +86, implementationTableMake +64 |
| `./syntax` | 104173 | 104193 | 20 | implementationTable +86, eval +20 |
| `./pairs` | 107954 | 107857 | -97 | implementationTable +86, eval +20 |
| `./temporal` | 174662 | 174653 | -9 | implementationTable +86, implementationTableMake +23 |
| `./tooling/verify` | 235020 | 235043 | 23 | implementationTable +86, implementationTableMake +25 |
| `./sql` | 129330 | 129434 | 104 | implementationTable +86, residualize +20 |
| `./sql/stored` | 150090 | 150034 | -56 | implementationTable +86, residualize +20 |
| `./sql/writer` | 120716 | 120646 | -70 | implementationTable +86, residualize +20 |
| `./prove` | 189688 | 189445 | -243 | implementationTable +86, eval +20 |
| `./conformance` | 300862 | 301010 | 148 | implementationTable +86, implementationTableMake +25 |
| `./build` | 84385 | 84445 | 60 | implementationTable +86, residualize +20 |
| `./expr` | 80220 | 80282 | 62 | implementationTable +86, residualize +20 |
| `./transition` | 108853 | 108879 | 26 | implementationTable +86, judge +20 |
| `./arr` | 64864 | 64857 | -7 | implementationTable +15 |
| `./change` | 69501 | 69419 | -82 | implementationTable +86, residualize +20 |
| `./kept` | 57523 | 57491 | -32 | implementationTable +86, eval +20 |
| `cold` | 72617 | 72557 | -60 | shared traversal |
| `share` | 48140 | 48080 | -60 | shared traversal |
| `compare/rolldown` | 48943 | 48736 | -207 | shared traversal |
| `compare/esbuild` | 57986 | 57761 | -225 | shared traversal |
| `step/rolldown` | 231105 | 230898 | -207 | shared traversal |
| `counter/rolldown` | 227652 | 227445 | -207 | shared traversal |
| `cart/rolldown` | 254585 | 254378 | -207 | shared traversal |
| `stepAlone/rolldown` | 56568 | 56361 | -207 | shared traversal |
| `stepAlone/esbuild` | 65317 | 65092 | -225 | shared traversal |
| `load/rolldown` | 99595 | 99388 | -207 | shared traversal |
| `load/esbuild` | 111559 | 111334 | -225 | shared traversal |
| `counterLoaded/rolldown` | 95421 | 95214 | -207 | shared traversal |
| `counterLoaded/esbuild` | 107365 | 107140 | -225 | shared traversal |
| `machine/rolldown` | 265941 | 265734 | -207 | shared traversal |
| `keyedStep/rolldown` | 275857 | 275654 | -203 | shared traversal |
| `judge/rolldown` | 156759 | 156556 | -203 | shared traversal |
| `judge/esbuild` | 418347 | 418123 | -224 | shared traversal |
