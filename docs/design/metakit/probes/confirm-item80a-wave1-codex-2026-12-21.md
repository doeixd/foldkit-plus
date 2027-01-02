# Verdict — NEEDS WORK

Commit `505dcc2d0` substantially improves admission preservation, but **Row 298, W12 item 80(a), and Wave 1 Round 2 remain open**. I found **3 High, 1 Medium, and 1 Low** findings.

| Review area | Verdict |
|---|---|
| Forged recorded admission | **Fail** |
| Transform obligation preservation | **Partial** |
| Transition-algebra census | **Fail** |
| `Machine.each` starting-row admission | **Partial** |
| Rule 43 and seam agreement | **Partial** |

## High 1 — Authentic sealed admissions remain mutable

**Class** — Row 298, Rule 35. Runtime provenance does not establish immutable obligations.

**Locations**

- `packages/metakit/src/transitionRecorded.ts:86–87,101–108,119–146`
- `packages/metakit/src/transitionRecorded.ts:164–178`
- `packages/metakit/src/transitionAssemble.ts:167–178,230–236`

`sealRecorded` freezes the outer admission, its state entry, owners and written stage. The enclosing Effect `Option.some(...)` objects remain mutable. The installed Effect implementation assigns `this.value = value` without freezing the instance.

`unsealRecorded` subsequently trusts the original admission identity without checking whether its nested values changed.

**Minimal failing scenario**, in JavaScript, starting with an authentic loaded transition carrying strict state admission.

```js
const admission = loaded.keeps.recorded
const original = admission.state.value

admission.state.value = {
  ...original,
  written: {
    copy: value => Result.succeed(value),
    check: (_, candidate) => Result.succeed(candidate),
    under() { return this },
  },
}

const rebuilt = Transition.assemble({ ...loaded })
```

The admission still has its original WeakMap identity. Reassembly consumes the substituted written stage.

The same exposure applies to recorded input and supplied `Some` values.

**Required fix:** Keep a detached, immutable internal representation of every trusted obligation, including its option containers. Ensure runtime readers consume that representation. Add regressions that mutate nested containers after sealing and before reassembly.

## High 2 — Preservation transforms can authenticate forged admissions

**Class** — Row 298. The trusted construction boundary remains open.

**Locations**

- `packages/metakit/src/transitionPreserve.ts:31–46,49–65,98–120,150–164`
- `packages/metakit/src/transitionRecorded.ts:119–146,206–209,237–253`
- `packages/metakit/src/transitionLift.ts:258–263`

Direct `Transition.assemble` correctly rejects an ordinary forged `keeps.recorded` object. Several preservation paths can convert that same object into an authentic sealed admission.

In particular:

- `withGuard` calls `recorded`, which seals `rawKeeps.recorded`.
- `shiftRecorded` reads an unauthenticated state stage, invokes its `under` method and seals the result.
- `liftTransitionParts` calls `shiftRecorded` before assembling.
- `assemblePlacedEach` seals independently supplied recorded value admissions.

**Minimal failing scenario**

```js
const forged = {
  ...loaded,
  keeps: {
    ...loaded.keeps,
    recorded: {
      ...loaded.keeps.recorded,
      state: Option.some({
        written: permissiveStage,
        owners: originalOwners,
      }),
    },
  },
}

const lifted = Transition.lift(path, forged)
Transition.assemble({ ...lifted })
```

For a nonempty lift path, `shiftRecorded` can invoke the caller's `permissiveStage.under` and authenticate its result. The resulting carrier passes subsequent provenance checks.

The prototype comparison in `isTransition` also cannot establish runtime authenticity. A caller can reproduce a genuine transition's prototype.

**Required fix:** Separate trusted admission creation from transformation. Every preservation operation must obtain its source obligations through authenticated lookup before reading or invoking them. Restrict creation of fresh recorded obligations to the actual trusted producers.

## High 3 — Compiled `Machine.each` guards still omit starting-row admission

**Class** — Wave 1 Round 2 High 2, Rule 47 reader disagreement.

**Locations**

- `packages/metakit/src/machineEachFold.ts:180–185,213–218,259–265,312–325`
- `packages/metakit/src/compileRows.ts:255,286–300,378,396–403,478–482`
- `packages/metakit/src/loweredStep.ts:164–187`
- `packages/metakit/test/soundness-wave1-codex.test.ts:1785–1955`

Both concrete evaluation and partial judgment now check the addressed starting row before evaluating the child guard. That corrects the previous partial-judgment finding.

The compiled reader remains incomplete. `compileRows.ts` retrieves `EACH_ROW_KEY`, but consumes `eachRow` in patch lowering only. The ordinary compiled guard receives the elements, key, matching predicate and child guard. The pinned optimization invokes `eachCheck` directly.

Neither guard path performs starting-row admission.

**Minimal failing scenario**

1. Place a child with `x: Schema.Int` under a parent accepting `x: Schema.Number`.
2. Use an addressed row `{ id: 'a', x: 1.5 }`.
3. Give the child a true guard and zero writes.
4. Compare interpreted and compiled execution for that key.

The interpreter refuses with `Why.State`. The inspected compiled guard evaluates the child expression without establishing row validity. Zero writes eliminate any subsequent patch check that could mask the disagreement.

**Required fix:** Lower starting-row admission in both compiled guard paths, preserving refusal precedence and the checked row. Explicitly decline compilation where the admission cannot be represented. Add compiled agreement tests for zero-write, emit-only, rejecting-guard and changed-row cases.

This is a source-confirmed lowering omission. I did not execute the complete compiled reproduction or establish eligibility for every configuration.

## Medium 1 — The census misses ordinary transition reconstruction and unsealed literals

**Class** — W12 item 80(a), Rule 43 structural enforcement.

**Locations**

- `packages/metakit/test/transition-algebra-census.test.ts:31–78`
- `packages/metakit/test/transition-algebra-census.test.ts:114–127,182–231,238–315`
- `packages/metakit/test/transition-algebra-census.test.ts:329–363`
- `scripts/rules.mjs:282–285`

The census is registered and checks multiple useful construction patterns. Its detection logic leaves several ordinary reconstruction forms invisible.

| Minimal planted offence | Why it escapes |
|---|---|
| `const changed = { ...transition, when }` | No explicit `_tag: 'Transition'` |
| `const changed = { ...transition, keeps }` | Shorthand `keeps` has no inspected initializer |
| `const recorded = { input, supplied, state }` | No recorded-admission literal detection |
| `const build = assemble; build({ ...transition })` | Local aliases are unresolved |
| `Object.assign({}, transition, { when })` | Object assignment is unexamined |
| `const parts = { ...transition }; assemble(parts)` | Spread detection only examines the immediate argument |

The allowlists also permit additional non-spread construction calls anywhere in an already authorized file.

### Remaining exceptions

| File | Tracked allowance |
|---|---|
| `graph/resume.ts` | 1 assembly spread |
| `prove/implements.ts` | 3 recorded spreads |
| `prove/witness.ts` | 1 recorded spread and 1 keeps spread |
| `abstract/replay.ts` | 1 keeps spread |

The counts are asserted, which is useful. They do not identify individual authorized sites. Replacing an existing exception with a different offending site in the same file preserves the count.

**Required fix:** Detect transition-shaped spreads and reconstruction through resolved types or equivalent structural analysis. Track exceptions by specific construction site and purpose. Add planted mutations for the missed patterns above.

## Low 1 — Starting-row admission dispatch remains duplicated

**Locations**

- `packages/metakit/src/machineEachFold.ts:129–149`
- `packages/metakit/src/machineEachFold.ts:180–185,213–218,259–265,312–318`
- `packages/metakit/src/machineEachFold.ts:40–46`
- `packages/metakit/src/compileRows.ts:194–196`

`checkStartingRow` centralizes the actual check, which is good. Four individual branches still decide whether to perform it and which row reaches the guard. The compiled reader independently declares the metadata symbols.

This leaves the precise seam that previously produced the reader disagreement susceptible to recurrence.

**Required fix:** Centralize addressed-row admission and guard dispatch, and give the compiler one shared semantic description of the obligation.

## Confirmed improvements

The following parts of the commit are sound on the ordinary, untampered paths inspected.

- **Direct assembly** rejects plain forged recorded carriers and copied or proxied admission identities.
- **`withStateSchema`** retains existing live ownership when adding a different machine Schema (`machineTypes.ts:264–282`).
- **`Transition.lift`** carries child live Schemas under the lifted path and preserves shifted recorded ownership (`transitionLift.ts:185–202`).
- **`parentKeeps` removal** fixes the previously invalid optimization when reassembly broadens the parent Schema (`machineEach.ts:228–234`).
- **Partial judgment** now checks both held and plain addressed rows before evaluating the guard.
- **Duplicate starting checks** were removed from `keepingRows`, which now performs the post-write check only (`machineEachFold.ts:747–753`).
- **Rule 43** — I found no production census ceiling increase or new production cast used to silence these findings. The old `isWrittenStage` structural guard was removed in favor of provenance checking, whose incomplete coverage is addressed in High 1 and High 2.

## Verification scope

I inspected the pinned commit through `git show 505dcc2d0`, including the requested source, regression tests, census and rules registration, together with Row 298, W12 item 80(a), the Round 2 review, and relevant downstream compiler readers.

The workspace contains unrelated modifications. I used committed snapshots for the review and made no changes. Runtime verification was blocked by dependency access restrictions, so the counterexamples above are source-derived rather than executed test failures.

**Recommendation: Keep the Wave 1 soundness gate and W12 item 80(a) open.** The three High findings require resolution, and the census needs stronger planted-offence coverage before it can serve as the structural guarantee promised by Row 298.