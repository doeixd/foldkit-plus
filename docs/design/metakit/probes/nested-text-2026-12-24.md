# Nested text on a read and a write, 2026-12-24

In 18 cases on the working tree based on `d849bb962`, **evaluation and compiled reads agreed even when both kept a lone surrogate**. [Text normalization](../../../../packages/metakit/docs/semantics.md) requires U+FFFD in keys and values at every depth. A place no write reaches keeps its original text. [Plan step 3 C](../../metakit-PLAN.md) tracks these differences as `nestedSurrogate` and `storedSurrogate` in `test/spec-step.test.ts`.

## Measurements

Each input field was read whole. One transition copied it into a field declared with `Schema.Unknown`. Another copied a field with the original declaration onto itself. Both had an untouched sibling holding a lone high surrogate as a key and a lone low surrogate inside a list. The comparison used JSON and state identity because logical equality can hide a change of text.

| Cases | Evaluation and in-process compilation | Independent plain-data specification |
| --- | --- | --- |
| Lone high surrogate, valid pair, `Some` of a lone high surrogate (3) | Replaced each lone surrogate and preserved the pair | Agreed |
| List of records under Unknown, string array, struct with a list of structs, string record, nested string record (5) | Kept lone surrogates in keys and values | Replaced both, including on self-copy |
| Required key containing a lone surrogate (1) | Kept the key and returned the same state on self-copy | Changed the key on read. Self-copy failed at the required field |
| Colliding keys (3) | Kept both entries | Kept the last entry |
| `Some` of a list and a plain Some-shaped record under Unknown (2) | Kept the lone surrogate | Replaced it |
| Struct containing a real `Some` or `None` (2) | Preserved the wrapper and its contents | Also skipped the text inside `Some`. Its self-copy returned a new state |
| Set of text and keyed list of rows (2) | Replaced the set member on read and kept the row's lone surrogate | Outside the comparison |

All 54 `covers` checks passed across inputs, self-copy states and initial destinations. `Transition.step` returned the original state on 15 self-copies. Only the lone scalar, the `Some` of that scalar and the set produced a new state. Every successful step preserved the sibling's JSON.

`Compile.transition` agreed with `Transition.step` on all 13 supported input copies and 14 supported self-copies. Three string-record cases lacked a plain check for input or state. Compilation also refused a declared set as input or write target and a keyed list as input. These raised `LowerUnsupportedError` during construction. No printed code or SQL ran.

## Seams

- **Coverage and storage.** For a required field named `\ud800`, `src/abstract/domain.ts` checks values through `asRead` but retains keys. The specification's self-copy returns `Invalid` at `a.\ud800` after replacement removes that field. Changing reads alone would leave this covered state in question.
- **Collisions.** [Plan rule 9](../../metakit-PLAN.md) already requires an explicit error. `toLogicalValue` in `src/logicalDomain.ts` refuses distinct keys with the same well-formed text as `unsupported`. In `test/spec/held.ts`, `wellFormed` rebuilds records with `Object.fromEntries`. Reversing the insertion order of `\ud800` and U+FFFD changed the surviving value from 2 to 1. Two distinct lone surrogates also collided. The specification gives no reliable verdict on those cases.

## Reproduce the key cases

Run in PowerShell from the repository root with dependencies installed. This exercises the read and self-copy for four inputs. JSON distinguishes an escaped surrogate from U+FFFD.

```powershell
Set-Location packages/metakit
@'
import { Result, Schema as S } from 'effect'
import { Expr, Path, Transition } from './src/index.ts'
import * as Compile from './src/compile.ts'
import { covers } from './src/abstract/domain.ts'
import { toLogicalValue } from './src/logicalDomain.ts'
import { specStep } from './test/spec/step.ts'

const h = '\ud800'
const probe = (a, schema) => {
  const State = S.Struct({ a: schema })
  const state = { a }
  const path = Path.forSchema(State).a
  const copy = Transition.make({
    state: State, input: S.Struct({}),
    apply: ({ state }) => [Transition.set(state.a, state.a)],
  })
  const step = Result.getOrThrow(Transition.step(copy, state, {}, {}))
  const compiled = Compile.transition(copy)(state, {})
  const spec = specStep(copy, state, {}, {})
  console.log(JSON.stringify({
    covered: covers(State)(state),
    read: Expr.evaluate(path, state), compiledRead: Compile.expr(path)(state),
    same: step.state === state, compiledSame: compiled.ok && compiled.state === state,
    spec: Result.isFailure(spec) ? spec.failure : spec.success.state,
    logical: toLogicalValue(a, 'path', { allowNonFinite: true }),
  }))
}
probe([{ [h]: h }], S.Unknown)
probe({ [h]: 'x' }, S.Struct({ [h]: S.String }))
probe({ [h]: 1, '\ufffd': 2 }, S.Unknown)
probe({ '\ufffd': 2, [h]: 1 }, S.Unknown)
'@ | pnpm exec tsx --tsconfig tsconfig.json -
```
