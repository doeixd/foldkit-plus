# Reader Review: `packages/metakit/src/can.ts` (`Transition.can`, `Machine.affordances`, `Machine.intent`)

- **Date:** 2026-12-21
- **HEAD commit:** `2cb4d0c89`
- **Reader reviewed:** `packages/metakit/src/can.ts` (`Transition.can`, `Machine.affordances`, `Machine.intent`, `Intent`)
- **Reference:** `packages/metakit/src/ops/eval.ts` (`evalNode`), `packages/metakit/src/transitionStep.ts` (`stepWith`, `guardRefusal`), `packages/metakit/src/transitionRun.ts` (`step`, `run`), `packages/metakit/src/machineRun.ts` (`dispatch`, `dispatchClient`)
- **Protocol:** Plan §8 Entry 3, Rule 20, Rule 24, Rule 32, Rule 34, Rule 35, Rule 36 (`docs/design/metakit/reviews.md`)
- **Verdict:** **Findings** — **2 High, 4 Medium, 2 Low**

---

## 1. Scope & Architecture Traced

Read in full:
- `packages/metakit/src/can.ts` (lines 1–164)
- `packages/metakit/src/ops/judge.ts`, `ops/partial.ts`, `ops/partialRows.ts`, `ops/leftover.ts`, `ops/eval.ts`, `ops/kind.ts`, `ops/laws.ts`, `ops/admitted.ts`, `ops/eq.ts`, `ops/bool.ts`, `ops/optOps.ts`, `ops/foreignCall.ts`, `ops/rewritePolicy.ts`
- `packages/metakit/src/transitionStep.ts`, `transitionRun.ts`, `transitionLift.ts`, `transitionOpaque.ts`
- `packages/metakit/src/machine.ts`, `machineRun.ts`, `machineMessages.ts`, `machineTypes.ts`, `machineMake.ts`, `machineMakeStates.ts`, `machineEach.ts`, `machineEachFold.ts`, `machineEachRewrite.ts`, `machineEachInput.ts`
- `packages/metakit/src/heldRead.ts`, `readOnce.ts`, `copyWalk.ts`, `loweredOption.ts`, `plainOption.ts`, `platform.ts`, `verdict.ts`
- `packages/metakit/docs/inventory.md`, `packages/metakit/docs/semantics.md`, `packages/metakit/docs/seams.md`, `docs/design/metakit/reviews.md`, `docs/design/metakit/decisions/267.md`
- `packages/metakit/test/guard-conformance.test.ts`, `can-options.test.ts`, `state-start.test.ts`

---

## 2. Rule 36 Census Evidence

### 2.1 Who else answers whether a transition/arm is available/disabled/pending or judges a guard?

Command:
```bash
git grep -n -E "\b(affordances|judgeNode|knownVerdict|guardRefusal)\b" -- packages/metakit/src
```

Output:
```text
packages/metakit/src/build.ts:86:export { judgeNode, knownVerdict, settleNode, Settled } from './ops/judge.js'
packages/metakit/src/can.ts:14:import { judgeNode } from './ops/judge.js'
packages/metakit/src/can.ts:67:  return judgeNode(transition.when.node, partial, foreign.value, options?.rewritePolicy)
packages/metakit/src/can.ts:141:export const affordances = <State, Transitions extends Readonly<Record<string, unknown>>>(
packages/metakit/src/conformance.ts:24:import { judgeNode } from './ops/judge.js'
packages/metakit/src/conformance.ts:109:      const verdict = judgeNode(call, partial)
packages/metakit/src/conformance.ts:267:    const v = judgeNode(expr.node, partial)
packages/metakit/src/exprRead.ts:12:import { judgeNode } from './ops/judge.js'
packages/metakit/src/exprRead.ts:215:  judgeNode(expr.node, partialEnv, options?.foreign, options?.rewritePolicy, options?.facts)
packages/metakit/src/guardExplain.ts:40:import { Settled, judgeNode, settleNode } from './ops/judge.js'
packages/metakit/src/guardExplain.ts:323:  const verdict = judgeNode(node, partialEnv, options?.foreign, options?.rewritePolicy)
packages/metakit/src/guardExplain.ts:458:  const verdict = judgeNode(transition.when.node, partial, options?.foreign, options?.rewritePolicy)
packages/metakit/src/machine.ts:14:export { affordances, intent, type Intent } from './can.js'
packages/metakit/src/machinePhaseGraph.ts:20:import { judgeNode } from './ops/judge.js'
packages/metakit/src/machinePhaseGraph.ts:415:          judgeNode(when, { state }, options?.foreign, options?.rewritePolicy),
packages/metakit/src/ops/judge.ts:417:export const knownVerdict = (value: unknown): Verdict.Verdict<Node.Refusal> => {
packages/metakit/src/ops/judge.ts:430:export const judgeNode = (
packages/metakit/src/residualJudge.ts:14:import { knownVerdict, Settled } from './ops/judge.js'
packages/metakit/src/residualJudge.ts:72:  return knownVerdict(residual.value)
packages/metakit/src/transitionStep.ts:226:        const refused = guardRefusal(evaluate(transition.when.node, env))
packages/metakit/src/transitionStep.ts:356:const guardRefusal = (answer: unknown): Refused | undefined => {
```

Additional guard-judging / `can` exports found via `git grep -n -E "export .* (can|affordances|intent|Intent)\b" -- packages/`:
- `packages/metakit/src/can.ts`: `Transition.can`, `Machine.affordances`, `Machine.intent` -> all funnel through `ops/judge.ts` (`judgeNode`).
- `packages/metakit/src/guardExplain.ts:323,458` (`Transition.explain`, `Transition.refusal`): calls `judgeNode` directly (does **not** go through `can.ts`'s `foreignOf`).
- `packages/metakit/src/machinePhaseGraph.ts:415` (`Machine.phaseTable`): calls `judgeNode` directly (does **not** go through `foreignOf`).
- `packages/metakit/src/exprRead.ts:215` (`Expr.judge`): calls `judgeNode` directly (does **not** go through `foreignOf`).
- `packages/metakit/src/policyRun.ts:83` (`Policy.can`): calls `Expr.judge`.
- `packages/metakit/src/migrationRun.ts:186` (`Migration.can`): checks schema + guard via `checkGuardWithForeign` with its own copy of `foreignOf`.
- `packages/metakit/src/transitionStep.ts:356` (`guardRefusal`): concrete reference guard verdict on evaluated result (`true` -> pass, `false|null|undefined` -> `Why.Guard`, else `Why.GuardRefused`), mirroring `knownVerdict` in `ops/judge.ts:417`.
- Cross-package consumers building availability on `Transition.can`: `packages/agent/src/metakit.ts:225` (`!Verdict.isFalse(Transition.can(...))`), `packages/form/src/metakitMembers.ts:337` (`Transition.can(...)` + `disabled`), `packages/remote/src/can.ts` (wire `Can` capability wrapping `Verdict`).

### 2.2 Concept census: `foreignOf` and `options?.rewritePolicy` (Rule 32)

Commands:
```bash
git grep -n -E "foreignOf\b" -- packages/metakit/src
git grep -n -E "options\?\.rewritePolicy" -- packages/metakit/src
```

Output (`foreignOf`):
```text
packages/metakit/src/can.ts:23:const foreignOf = (
packages/metakit/src/can.ts:60:  const foreign = foreignOf(options)
packages/metakit/src/migrationRun.ts:46:const foreignOf = (
packages/metakit/src/migrationRun.ts:180:  const foreign = foreignOf(options)
packages/metakit/src/migrationRun.ts:192:  const foreign = foreignOf(options)
packages/metakit/src/migrationRun.ts:222:  const foreign = foreignOf(options)
packages/metakit/src/transitionRun.ts:58:  const foreign = foreignOf(options)
packages/metakit/src/transitionRun.ts:76:const foreignOf = (
```
(Plus a fourth inline check at `packages/metakit/src/historyMigrate.ts:258-263`.)

Output (`options?.rewritePolicy`, excerpt of guard-judging readers):
```text
packages/metakit/src/can.ts:67:  return judgeNode(transition.when.node, partial, foreign.value, options?.rewritePolicy)
packages/metakit/src/exprRead.ts:168:      residualizeNode(expr.node, partialEnv, options?.foreign, options?.rewritePolicy),
packages/metakit/src/exprRead.ts:215:  judgeNode(expr.node, partialEnv, options?.foreign, options?.rewritePolicy, options?.facts)
packages/metakit/src/guardExplain.ts:323:  const verdict = judgeNode(node, partialEnv, options?.foreign, options?.rewritePolicy)
packages/metakit/src/guardExplain.ts:458:  const verdict = judgeNode(transition.when.node, partial, options?.foreign, options?.rewritePolicy)
packages/metakit/src/machinePhaseGraph.ts:415:          judgeNode(when, { state }, options?.foreign, options?.rewritePolicy),
```

**Census finding (M2):** `foreignOf` is implemented three times (`can.ts:23`, `transitionRun.ts:76`, `migrationRun.ts:46`) plus an inline fourth copy in `historyMigrate.ts:258`, with slightly differing validation (`migrationRun.ts` omits the `value !== null && typeof value === 'object'` check), while `exprRead.ts`, `guardExplain.ts`, and `machinePhaseGraph.ts` do not use it at all. Neither `can.ts` nor any sibling applies `descriptorOf`/read-once protection to `options?.rewritePolicy`.

### 2.3 What reads each caller-supplied value (`state`, `input`, `supplied`, `partial`, `options`) and how many times? (Rule 35)

| Caller value | Where read | Read count per API call | Mechanism / Rule 35 status |
| --- | --- | --- | --- |
| `partial` (`state`, `input`, `supplied`) in `Transition.can` | `ops/judge.ts:144` (`const walk = reading()`) -> `ops/partial.ts` (`fieldOnce`, `onTheWay`, `copyRead`) | **1× per property/object** within one `can` call (via `reading()` memo) | **Pass for single `can`**, EXCEPT `lookupPartial` converts `Stop`/`Refusal` to `Option.none()` (**H1**) |
| `state` in `Machine.affordances` | `can.ts:157`: calls `can(transition, { state }, options)` inside `for (const tag of Object.keys(machine.transitions))` | **N× (once per client arm)** — a fresh `reading()` is allocated per arm | **FAIL (H2)**: Proxy `state` flipping across arms yields mutually exclusive arms both `available` |
| `options.foreign` in `Transition.can` | `can.ts:60` (`foreignOf` via `descriptorOf`), then `ops/foreignCall.ts:104` (`implementations[name]`) | `options.foreign`: **1×** in `can`; `foreign[name]`: **unprotected direct property access** per call site | **Partial**: `options.foreign` protected once in `can`, **N×** in `affordances` (**H2**), re-read per `intent.can` call (**M1**); `foreign[name]` runs getters and can throw uncaught (**M1**) |
| `options.rewritePolicy` in `Transition.can` / `affordances` / `intent` | `can.ts:67` (`options?.rewritePolicy`) | **1×** in `can`; **N×** in `affordances`; **1× per call** in `intent.can` | **FAIL (M1, H2)**: direct property access runs getters (uncaught throw on throwing getter), no structural validation (`TypeError` on malformed object), re-read per arm in `affordances` and per call in `intent.can` |
| `input` in `Machine.intent(...).message(input)` | `can.ts:128-129` (`Message.make({ input })`) | **1×** (confirmed by PROBE 11b: `getterReads = 1`, strips excess keys, copies into plain data property) | **Pass** |

### 2.4 How is every export of `can.ts` consumed? (Rule 34)

Command:
```bash
git grep -n -E "(Machine|Transition)\.(affordances|intent|can)\b|from '\./can\.js'|\btype Intent\b" -- "packages/**/src/**" "examples/**/src/**"
```

Output:
```text
examples/metakit/src/demo.ts:113:  const openAffordances = Machine.affordances(AccountMachine, afterWithdraw)
examples/metakit/src/demo.ts:118:  const frozenAffordances = Machine.affordances(AccountMachine, afterFreeze)
examples/metakit/src/workflow/index.ts:6: * - `Machine.compose` + `Machine.lift` + `Machine.intent` + `Machine.affordances`
packages/agent/src/metakit.ts:225:        Transition.can(
packages/form/src/metakitMembers.ts:337:    Transition.can(
packages/metakit/src/machine.ts:14:export { affordances, intent, type Intent } from './can.js'
packages/metakit/src/transition.ts:17:export { can } from './can.js'
```

Every export of `can.ts` (`can`, `intent`, `Intent`, `affordances`) is live public API re-exported through `@doeixd/metakit` (`Transition.can`) and `@doeixd/metakit/machine` (`Machine.affordances`, `Machine.intent`, `Machine.Intent`). No dead exports found.

### 2.5 By what identity/name is any table or map keyed?

- `Machine.affordances` (`can.ts:154`): iterates `Object.keys(machine.transitions)` (own enumerable string keys of the machine's frozen arm map; prototype keys like `constructor`/`toString` are not enumerated; an own `'__proto__'` arm is handled safely — confirmed by PROBE 7d).
- Arm classification (`isClientArm`, `isInternalArm`): shared kernel helpers in `packages/metakit/src/machineTypes.ts:185-213`, confirmed via `git grep -n -E "isClientArm|isInternalArm|isAnswerArm|answerStates" -- packages/metakit/src` (used uniformly across `can.ts`, `machineMessages.ts`, `machineRun.ts`, `compileLower.ts`, `history*.ts`, `journal*.ts`, `hostBatch.ts`, `temporalBfs.ts`).
- `Machine.intent`: caches `Message` in closure variable `let Message` per intent instance, keyed by `arm.name` via `inputMessageOf(arm.name, transition, 'Machine.intent')`.

---

## 3. Adversarial Probes Executed & Verbatim Logs

All probes were written to a temporary file `packages/metakit/test/zz-probe-review-can.test.ts`, executed via `npx vitest run packages/metakit/test/zz-probe-review-can.test.ts --project unit`, logged verbatim below, and deleted before finishing.

### Round 1 (PROBES 1–8: Rule 35 proxies, `options.rewritePolicy`/`foreign`, Row 267 H shapes, `partialKeyedUnderOption`, Row 78 values, `Machine.each`/`states`/`lift`/`phases`/`intent`/`affordances`)

```text
stdout | PROBE 1: Rule 35 — Machine.affordances reads state and options ONCE vs N times (proxy flip & call count)
[PROBE 1a] flippingState statusReads = 2 affordances = { available: [ 'OpenOnly', 'ClosedOnly' ], disabled: [], pending: [] }
[PROBE 1b] proxyOpts foreignReads = 2 policyReads = 2 aff = { available: [ 'A1' ], disabled: [ 'A2' ], pending: [] }

stdout | PROBE 2: options.rewritePolicy getter / throwing / malformed vs options.foreign in Transition.can, affordances, intent
[PROBE 2] can(throwForeign) => 'Unknown(unreadable foreign implementations;unsupported:options.foreign)'
[PROBE 2] can(throwPolicy) => THREW: Error policy boom
[PROBE 2] can(badPolicy) => THREW: TypeError rewritePolicy?.rewrite is not a function
[PROBE 2] can(nullForeign) => 'Unknown(unreadable foreign implementations;unsupported:options.foreign)'
[PROBE 2] step(nullForeign) => 'Supplied'
[PROBE 2] can(badForeignEntry) => THREW: Error entry boom
[PROBE 2] step(badForeignEntry) => THREW: Error entry boom
[PROBE 2] intent.can #1 (getterPolicy) => 'True'
[PROBE 2] intent.can #2 (getterPolicy) => 'Unknown(missing environment: state.n;missing-env:state.n)'
[PROBE 2] policyGetterCalls = 2

stdout | PROBE 3: Row 267 H — Unreadable / Option-mismatch / getter / sparse / cycle under absorbing laws (Bool.or, Bool.and, Eq.among)
[PROBE 3a] Schema.is(S_Opt)(stOptGetter) = true
[PROBE 3a] T_Or   can = True | eval = Refused(unsupported@path:an Option whose tag or value is an accessor) | step = State
[PROBE 3a] T_And  can = Unknown(missing environment: state.b;missing-env:state.b) | eval = Refused(unsupported@path:an Option whose tag or value is an accessor) | step = State
[PROBE 3a] T_Among can = True | eval = Refused(unsupported@path:an Option whose tag or value is an accessor) | step = State
[PROBE 3b] Schema.is(S_Undec)(stUndec) = true
[PROBE 3b] T_UndecAmong  can = True | eval = Refused(unsupported@path:an Effect Option where its Schema declares none) | step = State
[PROBE 3b] T_UndecAmongU can = True | eval = Refused(unsupported@path:an Effect Option where its Schema declares none) | step = State
[PROBE 3c] Schema.is(S_Plain)(stPlainGetter) = true
[PROBE 3c] T_PlainOr can = True | eval = Refused(unsupported@path:an accessor or a property no decoded value holds, which no reader runs) | step = State
[PROBE 3d] Schema.is(S_Sparse)(stSparse) = true
[PROBE 3d] T_Sparse can = True | eval = Refused(unsupported@path:an accessor or a property no decoded value holds, which no reader runs) | step = State
[PROBE 3e] Schema.is(S_Undec)(stCyc) = true
[PROBE 3e] T_UndecAmongU(cyc) can = True | eval = Refused(unsupported@path:a value that holds itself) | step = Unreadable(State:a value that holds itself)
[PROBE 3f] Schema.is(S_NonEnum)(stNonEnum) = true
[PROBE 3f] T_NonEnum can = True | eval = Refused(unsupported@path:an accessor or a property no decoded value holds, which no reader runs) | step = State
[PROBE 3g] Schema.is(S_Opt)(stPlainSome) = false
[PROBE 3g] plainSome can = True | eval = Val(true) | step = State
[PROBE 3g] plainNone can = False(None) | eval = Val(false) | step = State

stdout | PROBE 4: Row 267 H — partialKeyedUnderOption (notYetDrawn in guard-conformance!)
[PROBE 4] Arr.any(maybe, r.active)
  can(partial)=True | can(full1)=True step(full1)=OK | can(full2)=True step(full2)=OK | step(partial)=State
[PROBE 4] Arr.every(maybe, r.active)
  can(partial)=Unknown(missing environment: state.maybe.*.active;missing-env:state.maybe.*.active) | can(full1)=True step(full1)=OK | can(full2)=False(None) step(full2)=Guard(false) | step(partial)=State
[PROBE 4] Ord.gte(Arr.count(maybe, r.active), 1)
  can(partial)=Unknown(missing environment: state.maybe.*.active;missing-env:state.maybe.*.active) | can(full1)=True step(full1)=OK | can(full2)=True step(full2)=OK | step(partial)=State
[PROBE 4] Arr.count(maybe) === 1
  can(partial)=Unknown(missing environment: state.maybe;missing-env:state.maybe) | can(full1)=True step(full1)=OK | can(full2)=False(None) step(full2)=Guard(false) | step(partial)=State
[PROBE 4] Opt.isSome(maybe)
  can(partial)=Unknown(missing environment: state.maybe;missing-env:state.maybe) | can(full1)=True step(full1)=OK | can(full2)=True step(full2)=OK | step(partial)=State
[PROBE 4] Arr.find(maybe, id==="a").score === 5
  can(partial)=True | can(full1)=True step(full1)=OK | can(full2)=True step(full2)=OK | step(partial)=State
[PROBE 4] Bool.not(Eq.among(maybe, []))
  can(partial)=True | can(full1)=True step(full1)=OK | can(full2)=True step(full2)=OK | step(partial)=State
[PROBE 4b] partialRowInside Arr.find score===5 can = Unknown(missing environment: state.maybe.*.id, state.maybe.*.score;missing-env:state.maybe.*.id, state.maybe.*.score)

stdout | PROBE 5: Row 78 values (NaN, -0, NUL, lone surrogate, MAX_SAFE_INTEGER+1, null) in guards & Machine.each
[PROBE 5 num] n=-0 y=0: can=True | step=OK
[PROBE 5 num] n=NaN y=0: can=False(Refusal:non-finite@num.add:an operand is NaN) | step=GuardRefused(non-finite@num.add:an operand is NaN)
[PROBE 5 num] n=9007199254740991 y=1: can=False(Refusal:unsafe-integer@num.add:the result of 9007199254740991, 1 is past ±(2^53−1)) | step=GuardRefused(unsafe-integer@num.add:the result of 9007199254740991, 1 is past ±(2^53−1))
[PROBE 5 num] n=-9007199254740991 y=-1: can=False(Refusal:unsafe-integer@num.add:the result of -9007199254740991, -1 is past ±(2^53−1)) | step=GuardRefused(unsafe-integer@num.add:the result of -9007199254740991, -1 is past ±(2^53−1))
[PROBE 5 num] n=Infinity y=0: can=False(Refusal:non-finite@num.add:an operand is Infinity) | step=GuardRefused(non-finite@num.add:an operand is Infinity)
[PROBE 5 str] s="\ud800" t="": can=True | step=OK
[PROBE 5 str] s="a\u0000b" t="a\u0000b": can=False(Refusal:unportable@eq.is:text holding a NUL character, which Postgres cannot store) | step=GuardRefused(unportable@eq.is:text holding a NUL character, which Postgres cannot store)
[PROBE 5 str] s="a\u0000b" t="other": can=False(Refusal:unportable@eq.is:text holding a NUL character, which Postgres cannot store) | step=GuardRefused(unportable@eq.is:text holding a NUL character, which Postgres cannot store)
[PROBE 5 str] s="\udfff" t="\ud800": can=True | step=OK
[PROBE 5 delim] can = True | step = OK

stdout | PROBE 6: Adversarial mismatches — Machine.each, lifted, phased, Machine.states, supplied, Keyed vs plain array
[PROBE 6a empty] affordances = { available: [ 'Toggle' ], disabled: [ 'Inc', 'CheckOnly' ], pending: [] }
[PROBE 6a empty] step(CheckOnly) = Guard(false)
[PROBE 6a empty] step(Inc, NUL id) = Guard(false)
[PROBE 6a empty] can(Inc, NUL id) = False(None)
[PROBE 6a surrogate] can(CheckOnly, id=\uFFFD) = True | step = OK
[PROBE 6a dupPlain] can(CheckOnly, id="a") = False(Refusal:duplicate-key@keyed:two rows would hold the key "a" on field "id") | step = State
[PROBE 6a partialKeyed] can(CheckOnly, id="a") = True | can(CheckOnly, id="missing") = Unknown(missing environment: state.items.*.id, state.items.*.flag;missing-env:state.items.*.id, state.items.*.flag) | affordances = { available: [ 'Toggle' ], disabled: [], pending: [ 'Inc', 'CheckOnly' ] }
[PROBE 6b numKey] id=-0 can = True | step = OK
[PROBE 6b numKey] id=NaN can = False(Refusal:non-finite@eq.is:NaN has no order and no equal) | step = GuardRefused(non-finite@eq.is:NaN has no order and no equal)
[PROBE 6c states] Idle aff = { available: [ 'Start' ], disabled: [ 'Bump', 'Inc', 'CheckOnly' ], pending: [] }
[PROBE 6c states] Loading(partial sub missing) aff = { available: [], disabled: [ 'Start', 'Inc', 'CheckOnly' ], pending: [ 'Bump' ] }
[PROBE 6c states] Loading(sub.n=2) aff = { available: [ 'Bump' ], disabled: [ 'Start', 'Inc', 'CheckOnly' ], pending: [] }
[PROBE 6c states] Loading(sub.n=5) aff = { available: [], disabled: [ 'Start', 'Bump', 'Inc', 'CheckOnly' ], pending: [] }
[PROBE 6c states] Active(empty items) aff = { available: [], disabled: [ 'Start', 'Bump', 'Inc', 'CheckOnly' ], pending: [] }
[PROBE 6c intent] answer arm Loaded => threw: Machine.intent: transition "Loaded" is an answer arm, not a client intent
[PROBE 6c intent] internal arm SecretInternal => threw: Machine.intent: transition "SecretInternal" is an internal arm, not a client intent

stdout | PROBE 7: Machine.lift + partial child state, Machine.intent.message edge cases, non-boolean guards, __proto__ arm, partial=null/undefined
[PROBE 7a lift partial child a=1 (b omitted)] can = Unknown(missing environment: state.child;missing-env:state.child)
[PROBE 7a lift partial child a=0 (b omitted)] can = Unknown(missing environment: state.child;missing-env:state.child)
[PROBE 7a lift null child] can = False(None) | step = Guard(false)
[PROBE 7a lift full child a=1,b=2] can = True | step = OK
[PROBE 7b non-bool guard x=1] can = False(Refusal:ill-typed@transition guard:expected a boolean, got number) | step = GuardRefused(ill-typed@transition guard:expected a boolean, got number)
[PROBE 7b opaque->undefined] can = False(None) | step = Guard(null)
[PROBE 7c valid] msg={ _tag: 'Pay', input: { amount: 5, opt: { _id: 'Option', _tag: 'Some', value: 'hi' } } } | dispatch=OK
[PROBE 7c invalid amount=0] THREW: Schema validation failed
[PROBE 7c excess key] msg={ _tag: 'Pay', input: { amount: 5, opt: { _id: 'Option', _tag: 'None' } } } | dispatch=OK
[PROBE 7c getter input] msg={ _tag: 'Pay', input: { amount: 5, opt: { _id: 'Option', _tag: 'None' } } } | dispatch=OK
[PROBE 7c plain option where Option declared] THREW: Schema validation failed
[PROBE 7d __proto__ arm] affordances = { available: [ '__proto__' ], disabled: [], pending: [] }
[PROBE 7d __proto__ intent.can] = True
[PROBE 7e partial=undefined] can = Unknown(missing environment: state.x;missing-env:state.x)
[PROBE 7e partial=null] can = False(None)
[PROBE 7e partial=42] can = Unknown(missing environment: state.x;missing-env:state.x)
[PROBE 7e partial={ get state() { return { x: 1 } } }] can = Unknown(missing environment: state.x;missing-env:state.x)
[PROBE 7f Set/Array swap] can = True | eval = Val(true) | step = State

stdout | PROBE 8: Machine.each with child guard reading input/state & Option/Set/Keyed inside child, plus Machine.phases choose()
[PROBE 8a phases] phase=Review (partial) aff = { available: [], disabled: [ 'Submit' ], pending: [] }
[PROBE 8a phases] phase=Draft, score=10 (approved omitted) aff = { available: [ 'Submit' ], disabled: [], pending: [] }
[PROBE 8a phases] phase=Draft, score=10, input={force:false} can = True
[PROBE 8a phases] phase=Draft, score=5, approved=false (input omitted) aff = { available: [], disabled: [], pending: [ 'Submit' ] }
[PROBE 8b nested each] can(matching) = True | step = OK
[PROBE 8b nested each] can(partial nested input {id:"r1", input:{id:"alice"}}) = True
[PROBE 8c each+opaque] can(id="r1", x=1) = True | step = OK
[PROBE 8c each+opaque] can(id="r1", x=-1) = False(None) | step = Guard(false)
[PROBE 8c each+opaque] can(id="missing", x=1) = False(None) | step = Guard(false)
[PROBE 8d each+opaque(state.owner)] can(id="r1") = True | step = OK
```

### Rounds 2–4 (PROBES 9–18: Reflexivity / `nullBesideUnrefused` / `Eq.in([], ...)`, `partial=null` on `Opt.isNone`, 2-level nested `Machine.each`, `For.every`, `Expr.andThen`, `Arr.the`, `Relation`, `Transition.opaque`, `covers`-admitted state + getter `input`/`supplied`, `Machine.affordances` on H1 shapes)

```text
stdout | PROBE 9: Reflexivity, nullBesideUnrefused, Eq.in([], ...) on unreadable values
[PROBE 9a Refl(someByGetter)] Schema.is=true | can=True | eval=Refused(unsupported@path:an Option whose tag or value is an accessor) | step=State
[PROBE 9a NullAdd(someByGetter)] Schema.is=true | can=True | eval=Refused(unsupported@path:an Option whose tag or value is an accessor) | step=State
[PROBE 9a InEmpty(someByGetter)] Schema.is=true | can=True | eval=Refused(unsupported@path:an Option whose tag or value is an accessor) | step=State
[PROBE 9b Refl(plainGetter)] Schema.is=true | can=True | eval=Refused(unsupported@path:an accessor or a property no decoded value holds, which no reader runs) | step=State
[PROBE 9b NullAdd(plainGetter)] Schema.is=true | can=True | eval=Refused(unsupported@path:an accessor or a property no decoded value holds, which no reader runs) | step=State
[PROBE 9b InEmpty(plainGetter)] Schema.is=true | can=True | eval=Refused(unsupported@path:an accessor or a property no decoded value holds, which no reader runs) | step=State
[PROBE 9c-1 Path.make lift getter] can = Unknown(missing environment: state.box;missing-env:state.box) | eval = Refused(unsupported@path:an accessor or a property no decoded value holds, which no reader runs) | step = State

stdout | PROBE 10: partial=null / affordances(M, null) on Opt.isNone(state.x) guard
[PROBE 10] can(T_IsNone, null) = True
[PROBE 10] affordances(M, null) = { available: [ 'Reset' ], disabled: [], pending: [] }
[PROBE 10] step(T_IsNone, null) = State
[PROBE 10] can(T_IsNone, undefined) = Unknown(missing environment: state.x;missing-env:state.x)
[PROBE 10] affordances(M, undefined) = { available: [], disabled: [], pending: [ 'Reset' ] }

stdout | PROBE 11: 2-level nested Machine.each + intent.message getter count
[PROBE 11a 2-level each] aff = { available: [], disabled: [], pending: [ 'Complete' ] }
[PROBE 11a 2-level each] can(l1, t1) = True | step = OK
[PROBE 11a 2-level each] can(l1, t2) = False(None) | step = Guard(false)
[PROBE 11a 2-level each] can(l1, missing) = False(None) | step = Guard(false)
[PROBE 11a 2-level each emptyBoard] aff = { available: [], disabled: [ 'Complete' ], pending: [] }
[PROBE 11a 2-level each emptyBoard] step(l1,t1) = Guard(false)
[PROBE 11b intent.message] getterReads = 1 msg = { _tag: 'Go', input: { n: 5 } }

stdout | PROBE 12: Machine.each with child guard returning non-boolean / null / Refusal / Opaque(undefined)
[PROBE 12 NonBool id=a] can=False(Refusal:ill-typed@transition guard:expected a boolean, got number) | step=GuardRefused(ill-typed@transition guard:expected a boolean, got number)
[PROBE 12 NullGuard id=a] can=False(None) | step=Guard(null)
[PROBE 12 RefuseGuard id=nan] can=False(Refusal:non-finite@eq.is:NaN has no order and no equal) | step=GuardRefused(non-finite@eq.is:NaN has no order and no equal)
[PROBE 12 UndefGuard id=a] can=False(None) | step=Guard(null)

stdout | PROBE 13-14: Relation, countDistinct, compose/attach internal arms, optionalKey
[PROBE 13a RelAny] partial can = True | whole can = True | whole step = OK
[PROBE 13a RelEvery] partial can = Unknown(missing environment: state.<children.*.active;missing-env:state.<children.*.active) | whole can = True | whole step = OK
[PROBE 13c countDistinct] covers = true | can = True | step = OK
[PROBE 14a Composed] aff = { available: [ 'CPublicArm' ], disabled: [], pending: [] }
[PROBE 14a Attached] aff = { available: [ 'PublicArm', 'sub/PublicArm' ], disabled: [], pending: [] }
[PROBE 14b intent Composed CHiddenArm] threw: Machine.intent: transition "CHiddenArm" is an internal arm, not a client intent
[PROBE 14b intent Attached sub/HiddenArm] threw: Machine.intent: transition "sub/HiddenArm" is an internal arm, not a client intent
[PROBE 14c optionalKey omitted] can = Unknown(missing environment: state.k;missing-env:state.k) | step = OK

stdout | PROBE 16: For.every, Expr.andThen, Transition.opaque, Arr.the(value, test), lowerBound
[PROBE 16a For.every [ 1, 2 ]] covers=true | can=True | step=OK
[PROBE 16a For.every [ -1, NaN ]] covers=true | can=False(Refusal:non-finite@ord.gt:NaN has no order and no equal) | step=GuardRefused(non-finite@ord.gt:NaN has no order and no equal)
[PROBE 16a For.every [ NaN, -1 ]] covers=true | can=False(Refusal:non-finite@ord.gt:NaN has no order and no equal) | step=GuardRefused(non-finite@ord.gt:NaN has no order and no equal)
[PROBE 16b andThen(Null) a=null,b=NaN] covers=true | can=False(None) | step=Guard(null)
[PROBE 16b andThen(False) a=null,b=NaN] covers=true | can=False(None) | step=Guard(false)
[PROBE 16b andThen(True) a=null,b=NaN] covers=true | can=False(Refusal:non-finite@ord.gt:NaN has no order and no equal) | step=GuardRefused(non-finite@ord.gt:NaN has no order and no equal)
[PROBE 16c Transition.opaque] partial can = Unknown(missing environment: input.d;missing-env:input.d) | full can = True | step = OK
[PROBE 16d T_TheSafeTest] partial can = Unknown(missing environment: state.maybe.*.flag, state.maybe.*.id;missing-env:state.maybe.*.flag, state.maybe.*.id) | step(w2Clean) = GuardRefused(ambiguous@rows.the:expected at most one matching row, found more than one)
[PROBE 16d T_TheRefTest] partial can = Unknown(missing environment: state.maybe.*.x, state.maybe.*.id;missing-env:state.maybe.*.x, state.maybe.*.id) | step(w2Clean) = GuardRefused(ambiguous@rows.the:expected at most one matching row, found more than one) | step(w2NaNFirst) = GuardRefused(non-finite@ord.gt:NaN has no order and no equal)
[PROBE 16d T_CountDirect] partial can = True | step(w2Clean) = OK
[PROBE 16d T_CountOpt] partial can = Unknown(missing environment: state.maybe.*.flag;missing-env:state.maybe.*.flag) | step(w2Clean) = OK

stdout | PROBE 17: covers-admitted state + getter-backed input / supplied
[PROBE 17a validState + getterInput] covers(state)= true | Schema.is(Input)(getterInput)= true | can = True | eval = Refused(unsupported@path:an accessor or a property no decoded value holds, which no reader runs) | step = Input
[PROBE 17b validState + getterSupplied] can = True | eval = Refused(unsupported@path:an accessor or a property no decoded value holds, which no reader runs) | step = Supplied

stdout | PROBE 18: Machine.affordances & Machine.intent on Row 267 H admitted shapes
[PROBE 18] Schema.is(S)(st) = true
[PROBE 18] Machine.affordances(M, st) = { available: [ 'ActOpt', 'ActUndec' ], disabled: [], pending: [] }
[PROBE 18] intent(ActOpt).can({ state: st }) = True
[PROBE 18] intent(ActUndec).can({ state: st }) = True
[PROBE 18] dispatch(ActOpt) = State | dispatch(ActUndec) = State
[PROBE 18] evalResult(ActOpt.when) = unsupported@path:an Option whose tag or value is an accessor
[PROBE 18] evalResult(ActUndec.when) = unsupported@path:an Effect Option where its Schema declares none
```

---

## 4. Concrete Findings

### HIGH

#### H1. `Transition.can`, `Machine.affordances`, and `Machine.intent(...).can` answer `Verdict.True` / `available` on present unreadable or form-contradicting values that `Schema.is` admits and both `Expr.evalResult` and `Transition.step` / `Machine.dispatch` refuse

- **Files & lines:**
  - `packages/metakit/src/can.ts:67` (`judgeNode(...)`)
  - `packages/metakit/src/ops/partial.ts:304-339` (`lookupPartial`) and `:342-347` (`ownAt`)
  - `packages/metakit/src/ops/judge.ts:189-203` (`Path` arm)
  - `packages/metakit/src/ops/eq.ts:111` (`amongOp.partial`)
- **Mechanism:** When a field already present in `partial` (`state`, `input`, or `supplied`) is rejected by `readOnce` (`Stop`: accessor/getter, cyclic object, sparse array, non-enumerable property, throwing proxy) or by `heldAt` (`Refusal`: Effect `Option` at a `'value'` position such as `Schema.Struct({})` / `Schema.Unknown`, or an `Option` whose `_tag`/`value` is an accessor), `lookupPartial` swallows the `Stop` / `Refusal` and returns `Option.none()` — indistinguishable from a missing key in a partial environment. `judgeNode` then treats the path as an open `Leftover` with `cannotRefuse(path)` / `isRead(path)` / `isPortableRead(path)` derived solely from its Schema AST. Every law that drops an unrefusable operand (`Bool.or(true, x)`, `Eq.is(x, x)`, `Opt.isNone(Num.add(null, x))`, `Bool.not(Eq.in(x, []))`, `Bool.not(Eq.among(x, []))`) then fires and answers **`Verdict.True`** (and `Machine.affordances` lists the arm **`available`**), even though the offending value is already present and **both** `Expr.evalResult` (`Refusal('unsupported', at: 'path', ...)`) and `Transition.step` / `Machine.dispatch` (`State`, `Input`, `Supplied`, or `Unreadable`) refuse it.
- **Why this is NOT the documented `State`-rejection carve-out (`state-start.test.ts`):** Every one of the six shapes in PROBES 3a–3f, 9a–9b, and 18 passes `Schema.is(State)(state) === true` (the exact pre-check `can.ts:52` instructs callers to run!), AND PROBES 17a–17b reproduce the same wrong `Verdict.True` even when `covers(State)(state) === true` and the accessor is on `input` or `supplied`, AND `Expr.evalResult(T.when, env)` itself refuses (`GuardRefused` on any schema-free / bundle-loaded transition).
- **Minimal reproduction:**
  ```ts
  const someByGetter = <A>(v: A): Option.Option<A> =>
    Object.defineProperty(Option.some(v), 'value', { get: () => v, enumerable: true })

  const S = Schema.Struct({ a: Schema.Int, b: Schema.Option(Schema.Int), u: Schema.Unknown })
  const ActOpt = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Bool.or(Eq.is(state.a, 1), Eq.is(state.b, 2)),
    apply: () => [],
  })
  const ActUndec = Transition.make({
    state: S,
    input: Schema.Struct({}),
    when: ({ state }) => Bool.not(Eq.among(state.u, [])),
    apply: () => [],
  })
  const M = Machine.make({ state: S, transitions: { ActOpt, ActUndec } })
  const st = { a: 1, b: someByGetter(2), u: Option.none() as unknown }

  Schema.is(S)(st) // => true
  Transition.can(ActOpt, { state: st }) // => Verdict.True  (WRONG: evalResult refuses unsupported@path; step refuses State)
  Transition.can(ActUndec, { state: st }) // => Verdict.True (WRONG: evalResult refuses unsupported@path; step refuses State)
  Machine.affordances(M, st) // => { available: ['ActOpt', 'ActUndec'], disabled: [], pending: [] }
  ```
- **Class:** Rule 3 (refusal decides before null/absorption), Row 267 B & H (`undeclaredShape`, `optionExtraKey`, `changingGetter`), seam defect between `ops/eval.ts` (`readSegments` propagates `Refusal`) and `ops/partial.ts` (`lookupPartial` maps `Stop`/`Refusal` to `Option.none()`).
- **Direction of fix:** `lookupPartial` should return a three-way outcome (present value / present `Refusal` / missing-or-partial `None`), or return `Option.some(refusal)` directly whenever `copyRead`/`onTheWay`/`fieldOnce` hits a `Stop` or `heldAt` returns a `Node.Refusal` on an already-present value — matching `evalNode`'s `readSegments` one-for-one.

---

#### H2. `Machine.affordances` violates Rule 35 (read-once) on `state` and `options`, allowing mutually exclusive arms to both be reported `available` in one call

- **Files & lines:**
  - `packages/metakit/src/can.ts:141-164` (`affordances`), specifically line 157 calling `can(transition, { state }, options)` inside the per-arm loop
  - `packages/metakit/src/ops/judge.ts:144` (`const walk = reading()`, newly created per `judgeNode` call)
- **Mechanism:** `Machine.affordances(machine, state, options)` calls `can(transition, { state }, options)` once per client arm. Each call creates a brand-new `reading()` memo (`ops/judge.ts:144`) and re-reads `options.foreign` and `options.rewritePolicy`. Thus `state` and `options` are read **N times** for a machine with N client arms.
- **Minimal reproduction (PROBE 1a, 1b):**
  ```ts
  const State = Schema.Struct({ status: Schema.Literals(['open', 'closed']), n: Schema.Int })
  const M = Machine.make({
    state: State,
    transitions: {
      OpenOnly: Transition.make({ state: State, input: Schema.Struct({}), when: ({ state }) => Eq.is(state.status, 'open'), apply: () => [] }),
      ClosedOnly: Transition.make({ state: State, input: Schema.Struct({}), when: ({ state }) => Eq.is(state.status, 'closed'), apply: () => [] }),
    },
  })
  let reads = 0
  const flipping = new Proxy({ status: 'open' as const, n: 1 }, {
    getOwnPropertyDescriptor(target, prop) {
      if (prop === 'status') {
        reads++
        return { value: reads === 1 ? 'open' : 'closed', writable: true, enumerable: true, configurable: true }
      }
      return Reflect.getOwnPropertyDescriptor(target, prop)
    },
  })
  Machine.affordances(M, flipping)
  // => reads === 2
  // => { available: ['OpenOnly', 'ClosedOnly'], disabled: [], pending: [] }
  ```
- **Class:** Rule 35 (a reader that decides from a value its caller handed it reads it once through the traversal home).
- **Direction of fix:** Allocate one `reading()` traversal and resolve `options` (`foreign`, `rewritePolicy`) once at the entry of `Machine.affordances`, passing the shared `Copying` walk into `judgeNode` (or an internal `judgeWithWalk` helper) for every arm.

---

### MEDIUM

#### M1. `options?.rewritePolicy` is read without `descriptorOf`/validation (throws uncaught on throwing getter or malformed object), re-read per `intent.can` call, and `applyForeign` reads `foreign[name]` directly

- **Files & lines:**
  - `packages/metakit/src/can.ts:67` (`options?.rewritePolicy`)
  - `packages/metakit/src/can.ts:125` (`can: partial => can(transition, partial, options)`)
  - `packages/metakit/src/ops/foreignCall.ts:104` (`implementations[name]`)
- **Minimal reproduction (PROBE 2):**
  ```ts
  // 1) Throwing getter on rewritePolicy throws uncaught (unlike throwing getter on foreign, which returns Verdict.Unknown):
  Transition.can(T, {}, { foreign: impl, get rewritePolicy() { throw new Error('policy boom') } })
  // => THROWS Error: policy boom

  // 2) Malformed rewritePolicy throws uncaught TypeError:
  Transition.can(T, {}, { foreign: impl, rewritePolicy: {} as any })
  // => THROWS TypeError: rewritePolicy?.rewrite is not a function

  // 3) intent(arm, options) re-reads options on every .can() call:
  let n = 0
  const itnt = Machine.intent(M.transitions.T, {
    foreign: impl,
    get rewritePolicy() { return ++n === 1 ? Expr.RewritePolicy.trusted : undefined },
  })
  itnt.can({}) // => Verdict.True
  itnt.can({}) // => Verdict.Unknown (policyGetterCalls === 2)

  // 4) Getter entry inside options.foreign throws uncaught in both can and step:
  Transition.can(T, { state: { n: 1 } }, { foreign: { get 'probe.can.add0@1'() { throw new Error('entry boom') } } as any })
  // => THROWS Error: entry boom
  ```
- **Class:** Rule 35 (read-once boundary on caller options) & consistent refusal of unreadable options.

#### M2. `foreignOf` is duplicated in three modules (`can.ts`, `transitionRun.ts`, `migrationRun.ts`) plus `historyMigrate.ts` (Rule 32)

- **Files & lines:** `packages/metakit/src/can.ts:23-39`, `packages/metakit/src/transitionRun.ts:76-92`, `packages/metakit/src/migrationRun.ts:46-61`, `packages/metakit/src/historyMigrate.ts:258-263`.
- **Detail:** Three private copies of `foreignOf` exist in `src`, with `migrationRun.ts` omitting the `value !== null && typeof value === 'object'` guard that `can.ts` and `transitionRun.ts` perform, while sibling guard readers (`exprRead.ts`, `guardExplain.ts`, `machinePhaseGraph.ts`) bypass `foreignOf` completely. Unify into a single leaf reader-options helper shared across all readers.
- **Class:** Rule 32 (single kernel answer).

#### M3. `Transition.can(t, null as any)` resolves `state.<field>` to `null` (answering `Verdict.True` for `Opt.isNone(state.x)`) instead of `Unknown`

- **Files & lines:** `packages/metakit/src/can.ts:55-68` -> `packages/metakit/src/ops/partial.ts:314` (`if (current === null) return Option.some(null)`).
- **Minimal reproduction (PROBE 10):**
  ```ts
  const S = Schema.Struct({ x: Schema.NullOr(Schema.Int) })
  const T = Transition.make({ state: S, input: Schema.Struct({}), when: ({ state }) => Opt.isNone(state.x), apply: () => [] })
  Transition.can(T, undefined as any) // => Unknown(missing environment: state.x)
  Transition.can(T, 42 as any)        // => Unknown(missing environment: state.x)
  Transition.can(T, null as any)      // => Verdict.True  (treats null env container as { state: null })
  ```
- **Detail:** A `TransitionEnv` is always a record `{ state?, input?, supplied? }`, never `null`. While `{ state: null }` is meaningful for a nullable state Schema, passing `null` for `partial` itself should not fabricate `null` for every `state.*`/`input.*`/`supplied.*` read.
- **Class:** Boundary validation / consistency at the root of `partial`.

#### M4. Misleading doc claim in `can.ts:52` (`Schema.is` vs `covers`) and `partialKeyedUnderOption` left `notYetDrawn` in `guard-conformance.test.ts`

- **Files & lines:** `packages/metakit/src/can.ts:52`, `packages/metakit/test/guard-conformance.test.ts:116-121, 299`.
- **Detail:**
  1. `can.ts:52` states: *"Check a state that comes from outside (`Schema.is`) before asking."* As H1 proves, `Schema.is` admits accessors, cycles, sparse arrays, non-enumerable keys, and undeclared Effect `Option`s — the exact gap documented in Row 267 B and `semantics.md` ("What a reader's answer covers"), where `covers` (not `Schema.is`) is the domain.
  2. `guard-conformance.test.ts:118` still leaves `partialKeyedUnderOption` as `notYetDrawn(...)` (and skips states where `Transition.run` fails before the guard, hiding H1's `Schema.is`-admitted shapes). Also `Machine.affordances` has no Rule 35 read-once proxy test.
- **Class:** Rule 24 (Row 267 H shape coverage) and De-slop ("Claims the code does not keep").

---

### LOW

#### L1. `Transition.can` on `Transition.lift` returns `Unknown` for a partial child struct even when known child fields decide the guard

- **Files & lines:** `packages/metakit/src/transitionLift.ts:209-225`, `packages/metakit/src/ops/partial.ts:52-60`, `packages/metakit/src/ops/leftover.ts:154`.
- **Detail (PROBE 7a):** For `Outer = { child: NullOr({ a: Int, b: Int }) }` and a lifted child guard `Eq.is(state.a, 1)`, passing `{ state: { child: { a: 1 } } }` or `{ state: { child: { a: 0 } } }` (with `b` omitted) returns `Unknown(missing environment: state.child)` because `isNull(state.child)` checks `isWhole({ a: 1 }, ChildStruct)` -> `false`, and `openChoice` does not collapse `If(cond, false, false)` to `false`. Conservative (sound), not a wrong answer, but weakens UI affordances on lifted partial child states.

#### L2. `Ord.gte(Arr.count(state.maybe, r => r.flag), 1)` returns `Unknown` on `Option.some(Keyed.partial(...))`, whereas direct `Keyed.partial` returns `True`

- **Files & lines:** `packages/metakit/src/ops/partialRows.ts:242-243`, `packages/metakit/src/ops/judge.ts:360`.
- **Detail (PROBE 16d):** `T_CountDirect` (`Ord.gte(Arr.count(state.direct, r => r.flag), 1)`) returns `True` on `Keyed.partial`, while `T_CountOpt` (`Ord.gte(Arr.count(state.maybe, r => r.flag), 1)`) on `Option.some(Keyed.partial)` returns `Unknown`. Conservative (sound), worth tracking when closing `partialKeyedUnderOption` in `guard-conformance.test.ts`.

---

## 5. Areas Verified Agreeing with Reference

The following probed areas agreed with `Transition.step` / `Machine.dispatch` / `Expr.evalResult` across all tested cases:
- Row 78 numeric & text edge values: `-0` vs `0`, `NaN`, `±Infinity`, `MAX_SAFE_INTEGER + 1`, `MIN_SAFE_INTEGER - 1`, NUL bytes (`'a\u0000b'`), lone surrogates (`'\uD800'`, `'\uDFFF'` vs `'\uFFFD'`), delimiter field names (`'a.b'`), `'__proto__'` arm names (PROBES 5, 7d).
- `Machine.each` (`eachGuardFold`): empty list, lone surrogate keys, `-0`/`NaN`/NUL keys, duplicate keys in plain arrays, `Keyed.partial` with present vs missing key, 2-level nested `Machine.each`, child input key collision (`nested: true`), child `Opaque` guards, non-boolean / `null` / `Refusal` / `undefined` child guards (PROBES 6a, 6b, 8b–8d, 11a, 12).
- `Machine.states` & `Machine.phases`: `insideState` guards, `choose()` partial evaluation, exclusion of internal & answer arms in `Machine.affordances` (including after `compose` and `attach`), rejection of internal & answer arms in `Machine.intent` (PROBES 6c, 8a, 14a–14b).
- `Machine.intent(...).message(input)`: single read on getter-backed input (`getterReads = 1`), excess key stripping, rejection of invalid inputs and plain `{ _tag: 'Some' }` where `Schema.Option` is declared (PROBES 7c, 11b).
- `For.every`, `Expr.andThen` (`NullAs.Null` / `False` / `True`), `Arr.countDistinct` (`-0`/`0`, `'\uD800'`/`'\uFFFD'`), `Relation.any`/`every` (`whole: false` & `true`), `Transition.opaque` guards, and `Arr.the` with `value`/`test` (PROBES 13a, 13c, 16a–16d).
