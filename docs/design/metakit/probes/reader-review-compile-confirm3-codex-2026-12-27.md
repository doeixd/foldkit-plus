# Compile.transition and Compile.machine confirmation, 2026-12-27

**Keep open.** Codex reviewed `f8b7e572a36fff6d6c4fadd92f1eeb70092e61bf` after `1d5ab4d8f`. A keyed table in an unused field can change a refused step into a committed write. This affects both compiled functions and their printed modules. The [previous review](reader-review-compile-confirm2-codex-2026-12-21.md)'s failed rekey now refuses.

## High — the two copies admit different values at an Unknown field

Build a transition with state `Schema.Struct({ n: Schema.Int })`, input `Schema.Struct({ x: Schema.Unknown })` and just `Transition.set(state.n, 2)`. Put that transition in a machine as `Run`. Start at `{ n: 1 }`. Use the same input object for each reader, with `x` equal to `Lowered.keyed('other', [{ id: 'a', other: 'u' }])`. The input passes `Schema.is`. The machine message is `{ _tag: 'Run', input }`.

| Where x is declared and supplied | Reference | Host and printed |
| --- | --- | --- |
| Input, transition and machine | Unreadable at Input.x | n becomes 2 |
| State, transition and machine, empty input | Unreadable at State.x | n becomes 2 |
| Supplied, transition, empty input | Unreadable at Supplied.x | n becomes 2 |

Each reference gives the kind `an instance of KeyedTable, which no copy rebuilds`. For the second case move the field into the state struct. For the third use `supplied: { x: Schema.Unknown }` and pass the object as the supplied argument.

My representation mismatch also exercises a write. Patch the row with `k = 'q'` of an ordinary list, setting its empty list `sub` keyed on `id` from an Unknown input and adding 1 to its number. Give it the table above keyed on `other`. The reference refuses at Input.sub. Both compiled paths write the row with `sub` containing `{ id: 'a' }`. With two rows sharing id `b` and distinct other keys `k` and `j`, the reference again refuses the input. Both compiled paths instead reach `Evaluation(duplicate-key, keyed)`.

Controls matter here. Passing an ordinary array to the minimal transition succeeds everywhere. Passing a host `Keyed.make` to the interpreter and host, and the corresponding page table to the printed module, succeeds for both the minimal step and the patch. The difference requires the page table itself at the host's unconstrained place. An Unknown field does not declare a conversion.

**Class and shared answer.** Under rules 35 and 47, copying a value before checking it is part of the step's meaning. `wholeCheck.ts:166` uses `copyUnder`. The keyed copier registers for `Keyed.prototype` in `keyedList.ts:516–519`. The compiled reader in `loweredWritten.ts:257,330` uses `copyChecked` and `loweredCopy.ts:238,270–272` accepts a locally made table through its reader. Sharing stage order alone cannot align these checks. Put both table forms and the three stages in the agreement table before repair. One rule for admitting a table under an undeclared form should govern both guides. Check the loaded interpreter too.

## Other probes

- **R2-1.** On rows x and y, both `putOwned(['0','id'], …)` and `tableReader.rebuild` refused y, NaN and text containing NUL as duplicate-key, non-finite and unportable at keyed. Changing x to z removed the x lookup and found z. Original rows stayed x and y. Changing the second component of (1,2) to 1 beside (1,1) refused a duplicate. Changing it to 3 succeeded.
- **R2-2.** With the array iterator yielding only z, both printed steps wrote length 4 for abcd and Some(2) over Some(1). Both in-process steps threw `TypeError: _case.guard is not a function` in Effect's matcher reached from `compileJs.ts:267`. The regression test restores the iterator before the host runner (`soundness-compile-review.test.ts:1882`). The generated code passed this probe. A guarantee covering the host executor would still fail. With `Object.is` always true, all four wrote Some(2). With `Array.isArray` always false, host and printed append still refused duplicate keys. Each replacement was restored in finally.
- **R2-3.** A proxy array throwing on property access gave [1] through term construction and compilation. The direct printer translated the read to `UnprintableLiteralError` at $. A throwing descriptor on a record or Effect Some produced the read-once data error at term construction and a named printer error. A shared object in three slots cost one x descriptor read per pipeline. These findings cover the tested shapes only.
- **R2-4.** The historical entry at `test/version-keys.table.ts:949` now names compile, loadableWrite and lowered files. Lines 979 and 1049 record the later rounds.
- **Stage order and held form.** In the patch, duplicate ids beside addition of Infinity gave non-finite at num.add first. A finite increment exposed duplicate-key. Ordinary success, Some to None, no-op root identity, a lone surrogate, a supplementary character and a fractional Int input agreed. Host writes made Effect Options and printed writes made plain Options.
- **Row 267 H.** An Effect Some holding rows at Unknown passed `Schema.is`. Reading it gave unsupported at path in the reference and host. A printed step given that Effect object refused the input as unreadable. A plain Some record in all three yielded Invalid at lines[0].sub. These are different inputs under Unknown. The printed copy requires plain data (`compileHeld.ts`). An extra undeclared Option field on a row and a row with extra Some tag and value fields both projected to the declared id.

## Scope and execution

The [inventory](../../../../packages/metakit/docs/inventory.md) and [seams](../../../../packages/metakit/docs/seams.md) also name the loaded step, abstract replay, prover and SQL. Source checks found the shared order in `transitionStep.ts`, `compileLower.ts`, `hostBatch.ts` and `sqlStatements.ts`, and replay through `stepWith` in `abstract/replay.ts`. Only `Transition.step` and `Machine.dispatch` served as references here.

I archived the committed package's src, package.json and two inspected tests with `git archive --format=tar --output=src.tar f8b7e572a:packages/metakit src package.json test/soundness-compile-review.test.ts test/version-keys.table.ts` (output in a private probe directory under the package). I extracted it there with `tar -xf src.tar`. The scratch probe was written before execution, using Node 22.23.4 and Effect 4.2.0. It wrote each `Compile.source` result to an adjacent mjs file and imported its default. It compared state, emitted records, root identity and refusal fields after projecting tables to rows and Options to tags.

The first attempt stopped on a missing machine state schema. A subsequent run resolved separate table registries. I discarded both and reran all probes with the transition's actual state schema and a local NodeNext tsconfig without path aliases. I verified that the package import resolved to the archived lowered.ts and its keyed constructor was identical to the local import. Final command in that directory was `pnpm exec tsx --tsconfig tsconfig.json --conditions=foldkit-plus:source probe.mts` (exit 0, differences logged, not asserted). No repository suites, type checks or mutation runs. The source diff from the snapshot to `2acc5f3cc` was empty under packages/metakit/src.
