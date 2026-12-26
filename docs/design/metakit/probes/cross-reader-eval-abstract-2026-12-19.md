# Cross-reader review: evaluation × `Abstract` (2026-12-19)

Commit reviewed: `5ebba25f61d6daac0d28b483f280e916d5d00ec5`. HEAD moved to `1db91fb95` during the review, but only through docs and changelog commits (`git diff --stat 5ebba25f6 1db91fb95`: `CHANGELOG.md`, `item-67.md`, `semantics.md`), so `src` is the same at both. Reviewer: Claude Opus 5.5. Kind: cross-reader review (`reviews.md`), rule 20, row 79 method. Each probe was written to `packages/metakit/test/zz-xa-<n>.test.ts` before it ran, was run on its own from the repo root (`npx vitest run packages/metakit/test/zz-xa-<n>.test.ts --silent=false`), and was deleted at the end. The sources are in the appendix.

Reference: `Expr.evalResult` (`ops/eval.ts`), and `Transition.step` for steps. Other reader: `Abstract.checkInvariant`, `checkGoal` and `checkTransition` (`src/abstract/**`, entry `abstract/check.ts`).

**The working tree moved while the probes ran. Each result says which tree it ran against.**
- At the start, other sessions had uncommitted edits in `writeHolds*`, `recSchema`, `arrIndex`, `transitionAssemble`, `loweredRows`, `loweredStep`, `transitionWrites` and `passes/held`. `src/abstract` was clean. Probes 1 and 3 and the first run of probe 2 ran against that tree.
- After probe 3, those edits were gone from the tree: they were not committed, since HEAD gained only docs commits. A session began uncommitted edits in `src/abstract/{check,readers,support,values}.ts` (`readMayRefuse`: a path whose position reads as `'option'` or `'value'` may refuse), and also in `prove/*` and `sql*`.
- Probes 4 to 7 ran against that tree, as did the reruns of 1, 2 and 3. Each such result is marked **[in-flight abstract edit]** below.

## Log (appended as probes ran)

### Probe 1 (`zz-xa-1`): `checkInvariant` against evaluation at boundary shapes, HEAD `src/abstract`

`WRONG-TRUE` means `Abstract` answered `True`, `Schema.is` admits the environment, and evaluation does not give `true`.

```
ok         | 1 isSome(x) Struct({}) @ {}                    | abstract: True | is: true | eval: ok true
WRONG-TRUE | 1 isSome(x) Struct({}) @ None                  | abstract: True | is: true | eval: refused unsupported (an Effect Option where its Schema declares none)   [#793, known]
WRONG-TRUE | 2a isSome(a) @ a None / Some({b:1}) / Some({b:-1})  (a: Struct({b: optional(NonNeg)})) | abstract: True | is: true | eval: refused unsupported (… declares none)
ok         | 2b getOrElse(a.b,0)>=0 @ all                   | abstract: Unknown(intervals overlap)
WRONG-TRUE | 2c isNone(a.b) or a.b>=0 @ a None / Some({b:1}) / Some({b:-1}) | abstract: True | is: true | eval: refused unsupported (… declares none)
ok         | 2d not(a.b<0) @ all                            | abstract: Unknown(… may be null …)
ok         | 3a Eq.is(r,r) (r: Struct({x:Int})) @ {x:1} / {x:1,y:NaN} / {x:1,y:NUL} / class P(1) / {x:1,m:Map} | abstract: Unknown(an operand may be text holding a NUL) | eval: true / non-finite / unportable / unsupported / unsupported
ok         | 3b Eq.is(r.x,r.x) @ every row above            | abstract: True | eval: ok true
ok         | 3c isSome(r) @ every row above                 | abstract: True | eval: ok true
ok         | 4a count(xs)>=0 (xs: Array(NonNeg)) @ [1,2]    | abstract: True | eval: ok true
ok         | 4a count(xs)>=0 @ [1,hole]                     | abstract: True | is: false
WRONG-TRUE | 4a count(xs)>=0 @ [1,getter 2]                 | abstract: True | is: true | eval: refused unsupported (an accessor …)
ok         | 4b every(xs, x>=0) @ all                       | abstract: Unknown(rows.every undecided in Tier 3)
ok         | 4c Eq.is(xs,xs) @ all                          | abstract: Unknown(an operand may be text holding a NUL)
WRONG-TRUE | 4d isSome(xs) @ [1,getter 2]                   | abstract: True | is: true | eval: refused unsupported (an accessor …)
ok         | 4e count(xs)>=0 (xs: Array(UndefinedOr(Int))) @ [1,undefined] | abstract: True | eval: ok true
WRONG-TRUE | 4e count(xs)>=0 @ [1,hole]                     | abstract: True | is: true | eval: refused unsupported (an accessor or a property no decoded value holds …)
WRONG-TRUE | 5a n>=0 (n: NonNeg) @ getter 1 / getter 1 then -1 | abstract: True | is: true | eval: refused unsupported (an accessor …)
WRONG-TRUE | 5b isSome(n) @ getter 1                       | abstract: True | is: true | eval: refused unsupported (an accessor …)
ok         | 6a Eq.is(u,u) (u: Unknown) @ 1/None/Some(1)/Map/cyclic/NaN | abstract: Unknown(…NUL) | eval: true / unsupported / unsupported / unsupported / unsupported (a value that holds itself) / non-finite
ok         | 6b isNone(u) or isSome(u) @ 1 / Map / NaN      | abstract: True | eval: ok true
WRONG-TRUE | 6b isNone(u) or isSome(u) @ None / Some(1)     | abstract: True | is: true | eval: refused unsupported (an Effect Option where its Schema declares none)
WRONG-TRUE | 6b isNone(u) or isSome(u) @ cyclic            | abstract: True | is: true | eval: refused unsupported (a value that holds itself)
ok         | 6c coalesce(isNone(u),true) @ all              | abstract: Unknown(null.coalesce undecided in Tier 3)
ok         | 7a isNone(o) or o>=0 (o: Option(NonNeg)) @ None / Some(2) / Some(1)+extra key | abstract: True | eval: ok true
WRONG-TRUE | 7a isNone(o) or o>=0 @ Some(getter 1 then -1)  | abstract: True | is: true | eval: refused unsupported (an Option whose tag or value is an accessor)
ok         | 7b isNone(o) or isSome(o) @ the same four       | abstract: True | (the getter row: is: false, because Schema.is read -1 this time)
ok         | 8a isNone(o.n) or o.n>=0 (Option of a refined struct) | abstract: Unknown(nullability unknown)
ok         | 8b union n>=0 (members NonNeg / >=-5)          | abstract: Unknown(… may be null …)  | eval at B -3: false
```

Every wrong `True` is an `unsupported` refusal at a path read. Evaluation refuses five things there: an Effect `Option` where the Schema declares none, an accessor, a sparse list, a value that holds itself, and an `Option` whose `value` is an accessor. `Abstract` (at HEAD) takes every path read as "a value or null, never refused" (`support.isRead`: `Node.$is('Path')(node) || …`).

### Probe 2 (`zz-xa-2`): `checkTransition`, `checkGoal` and the step: the write half, ancestors, reading what was written

First run, against the tree that held other sessions' uncommitted `writeHolds*` and `transitionWrites` edits. `A` writes `input.v: NullOr(Int)` to `a`, and the goal is `isSome(input.v) or isNone(next.a)`:

```
A null -> Int          | checkTransition: Unknown | checkGoal: True | {a:1}+null: refused Evaluation "null written where the Schema holds no absence" | {k:0}+null: same
A null -> NullOr       | True  | True | held: ok {a:null} | absent: ok {k:0}
A null -> optionalKey  | Unknown | True | held: ok next={k:0} (held key deleted) | absent: ok {k:0}
A null -> optional     | Unknown | True | held: ok next={k:0} (held key deleted) | absent: ok {k:0}
A null -> UndefinedOr  | Unknown | True | held: ok {a:undefined} | absent: ok {k:0,a:undefined}
A null -> Option       | True  | True | held: ok {a:None} | absent: ok {a:None}
A null -> optional(NullOr)     | True | True | held: ok {a:null} | absent: ok {k:0}
A null -> optional(Option)     | Unknown | True | held: ok {a:None} | absent: ok {k:0}
A null -> optionalKey(Option)  | True | True | held: ok {a:None} | absent: ok {k:0}
(every goal@step: true)
```

Rerun against HEAD's `writeHolds*` with the **[in-flight abstract edit]**. The `Abstract` columns are unchanged; the step's answers moved:

```
A null -> Int          | Unknown | True | {a:1}+null: refused Invalid at a | {k:0}+null: ok next={k:0}   <- see M3
A null -> optionalKey  | Unknown | True | held: refused Invalid at a | absent: ok {k:0}
A null -> optional     | Unknown | True | held: refused Invalid at a | absent: ok {k:0}
A null -> UndefinedOr  | Unknown | True | held: refused Invalid at a | absent: ok {k:0}
(NullOr, Option, optional(NullOr), optional(Option), optionalKey(Option) as in the first run)
```

`B` writes `state.p.x := 1` beneath an absent parent of each absence form, with the goal `Eq.is(next.p.x, 1)`. Both runs gave the same answers:

```
B NullOr      | checkTransition: True | checkGoal: True | p null: refused Unwritable "under p, which holds no value" | p {x:5}: ok, goal true
B Option      | True | True | p None: refused Unwritable "inside the Option at p" | p Some({x:5}): refused Unwritable "inside the Option at p"   <- L1
B optionalKey | True | True | p missing: refused Unwritable | p {x:5}: ok, goal true
B optional    | True | True | p undefined: refused Unwritable | p {x:5}: ok, goal true
```

`C`, `D`:

```
C1 goal isSome(next.x), x: Struct({b: optional(Int)})  | checkTransition: True | checkGoal: True (HEAD) / Unknown [in-flight] | x None: refused Invalid at x | x {}: ok, goal true
C2 goal isSome(state.x)                                 | True | True (HEAD) / Unknown [in-flight] | same
D1 set [2,1,2] then count(next.tags)=3                  | True | Unknown(an operand may be null) | goal@step false
D2 n:=d (Number), Eq.is(next.n,next.n)                  | Unknown | Unknown(an operand may be NaN) | d NaN: goal refused non-finite
D3 n:=d (Number), isSome(next.n)                        | Unknown | True | d NaN: goal true
D4 n:=k*0, Eq.is(next.n,0) and not lt(next.n,0)         | True | True | k -3: next {n:0}, goal true
D5 s:=t, Eq.is(next.s, input.t)                         | True | Unknown(… NUL) | t NUL: goal refused unportable; t lone surrogate: true
```

`Abstract` agreed with the step in every `A` to `D` row. A `True` from `checkGoal` held at every committed step. Where a step can be refused, `checkTransition` answered `True` only when the refusal was `Unwritable` or `Evaluation`, never an output-check `Invalid`.

### Probe 3 (`zz-xa-3`): which admission `Abstract`'s replay uses, at probe 1's wrong-`True` shapes

`replay.ts` admits a candidate by the step's whole check (`checkOfType(rebuiltType(schema.ast), value)`), not by `Schema.is`. The two disagree:

```
Struct({}) @ None                    | Schema.is: true | step check: refuses Invalid
all-optional record @ None           | true | refuses Invalid
all-optional record @ Some({b:-1})   | true | refuses Invalid
Array(NonNeg) @ getter element       | true | refuses Invalid
Array(UndefinedOr(Int)) @ hole       | true | refuses Invalid
NonNeg @ getter field                | true | refuses Invalid
Unknown @ None                       | true | admits          <- admitted by both
Unknown @ Some(1)                    | true | admits          <- admitted by both
Unknown @ cyclic                     | true | refuses Unreadable
Unknown @ Map                        | true | admits
Record(String,Unknown) @ None        | true | refuses Invalid
Struct({x:Int}) @ {x:1,y:NaN}        | true | admits
Unknown tautology isNone(u) or isSome(u): True (HEAD) | eval @ None: refused unsupported
Record place isSome(r), isNone(r) or isSome(r): True, True (HEAD) | eval @ None: refused unsupported
```

Rerun **[in-flight abstract edit]**: the `Unknown` tautology and both `Record` goals became `Unknown` ("null.isNull(r) may be null, absent, NaN or past the safe range").

### Probe 4 (`zz-xa-4`): what a `False` carries; facts through a conditional and a set **[in-flight abstract edit]**

```
F1  invariant n<5, n: Int 0..10            | Unknown(intervals overlap) obligation=imprecise
F1b invariant n>10                         | False witness=none
F2  invariant isSome(o), o: Option(Int)    | Unknown(… refused) obligation=refused
F2b invariant isSome(o) & isNone(o)        | Unknown(… refused) obligation=refused        <- L2 (a contradiction)
F3  goal next.n<=10 after n:=n+1           | Unknown(intervals overlap)
F3b goal next.n>11                         | False witness=none
F4  checkTransition n:=n+1 on 0..10        | Unknown(intervals overlap) (the step from n=10 refuses Invalid)
F4b checkTransition n:=11 on 0..10         | False witness=none
F5  checkTransition n:=n-1 on NonNeg       | Unknown(intervals overlap)
C twin  when(f, a, b).v >= 0 (both NonNeg)           | Unknown(rec.get(...) may be null …)
C mixed when(f, a, c).v >= 0 (c.v: Int)              | Unknown | eval at f=false, c.v=-1: false
S count(s)>=0, s: Sets.of(Int)             | Unknown(arr.count(s) may be null …)          <- L2
S count(s) <= count(s)                     | Unknown
S every(s, x in s)                         | Unknown(rows.every undecided)
S isSome(s)                                | Unknown(null.isNull(s) may be null …)        <- L2
S Eq.is(s, s)                              | Unknown(… NUL)
(evaluation: Set{NaN} refuses non-finite in every(s, x in s) and Eq.is(s,s); is=false for Set{NaN} and for an array where a set is declared)
```

### Probe 5 (`zz-xa-5`): null written onto a required key that the starting state lacks, HEAD step

```
Int a:=v from {k:0} (is=false): ok next={"k":0} keys=k | Schema.is(next)=false | checkerOf(next)=refuses
Int k:=1 from {k:0}: refused Invalid
UndefinedOr a:=v from {k:0} (is=false): ok next={"k":0} keys=k | Schema.is(next)=false | checkerOf(next)=refuses
UndefinedOr k:=1 from {k:0}: refused Invalid
```

### Probe 6 (`zz-xa-6`, invented mismatch): a struct that spells an `Option`'s keys, holding an Effect `Option` **[in-flight abstract edit]**

`o: Struct({_tag: Literal('Some'), value: NonNeg})` and `z: Struct({_tag: Literal('None')})`. `Path.from` gives the forms `o = ["exact","value"]`, `o.value = ["exact","value","exact"]` and `z._tag = ["exact","value","exact"]`: the plan says each position may hold an `Option` it must refuse.

```
ok         | o.value>=0 @ plain {_tag:'Some',value:1}         | abstract: True | is: true | step check: admits  | eval: ok true
WRONG-TRUE | o.value>=0 @ Effect Some(1)                      | abstract: True | is: true | step check: refuses | eval: refused unsupported (an Effect Option where its Schema declares none)
ok         | isSome(o) @ all                                  | abstract: Unknown(null.isNull(o) may be null …)
WRONG-TRUE | Eq.is(o._tag,'Some') @ Effect Some(1)            | abstract: True | is: true | step check: refuses | eval: refused unsupported
WRONG-TRUE | Eq.is(z._tag,'None') @ Effect None               | abstract: True | is: true | step check: refuses | eval: refused unsupported
WRONG-TRUE | isNone(o.value) or o.value>=0 @ Effect Some(1)   | abstract: True | is: true | step check: refuses | eval: refused unsupported
```

### Probe 7 (`zz-xa-7`): `Abstract`'s own equality at NaN, NUL, `-0`, lone surrogates, `Option`, set and list **[in-flight abstract edit]**

`Eq.is(p, p)` over `Number`, `String`, `Option(Number)`, `Sets.of(Int)`, `Array(Number)` and `NullOr(Number)`, plus `Eq.in(n, xs)` and a conditional on `Eq.is(s, '�')`. Every goal was `Unknown` with the operand reason ("may be NaN" or "may be text holding a NUL"), and no wrong `True` came up at NaN, NUL, a lone surrogate, `Some(NaN)`, `[NaN]` or `-0`. The syntactic reflexivity fold (`opsDecide.ts`: `Node.key(a) === Node.key(b) && settled(a)`) is reached only after the operand screens, so it never decided one of these.

## Findings

Severity follows the brief. High is a wrong `True` or `False`. Medium is an unnamed refusal, an `Unknown` ceiling breach or a second concept. Low is everything else. "Admitted" means `Schema.is`, as in the law (`item67-law.test.ts`), the item 67 tests, `#793`, rule 24 ("a value its Schema admits") and `check.ts`'s "every environment the Schemas … allow". M1 says why that is itself a finding.

### H1. At HEAD, `Abstract` proves `True` where evaluation refuses `unsupported` on an Effect `Option` at a place whose Schema declares none, including a `Schema.Unknown` place that both admission checks admit

- **Probe.** `zz-xa-1` 6b and `zz-xa-3`: `S = Struct({ u: Schema.Unknown })` with the goal `Bool.or(Opt.isNone(p.u), Opt.isSome(p.u))` gives `checkInvariant` `True`. At `{ u: Option.none() }` (and `Some(1)`), evaluation is `refused unsupported` ("an Effect Option where its Schema declares none"). `Schema.is` admits the environment, and so does the step's whole check, which is `Abstract`'s own admission in `replay.ts:145`. The same happens at `Record(String, Unknown)` (`zz-xa-3`) and at a record of optional fields (`zz-xa-1` 2a, 2c: `a: Struct({ b: optional(NonNeg) })` holding `Option.none()`, `Option.some({b:1})` or `Option.some({b:-1})`, with `isSome(a)` and `isNone(a.b) or a.b >= 0` both `True` and evaluation refusing). `Schema.is` admits these but the step check does not.
- **Cause.** `1e0399f07` made evaluation refuse at a `'value'` position (`heldRead.heldAt`, `heldRead.ts:45-52`; the forms come from `pathSchema.formOf`, `pathSchema.ts:119`). `Abstract` was not changed with it: `support.isRead` treats every `Path` as a read that cannot refuse, and `values.hasValue` takes a path as valued from `nullFacts` alone.
- **New beside `#793`.** The law's `undeclaredOption` family (`holdLawCases.ts:192-215`) draws only `x`, `isSome(x)` and `isNone(x)` at `Struct({})`, `Record` and `Unknown`. The provers' boundary family (`proverBoundaryCases.ts:154-180`) draws `isSome(u)`, which `Abstract` already leaves `Unknown`. Neither draws a goal that `Abstract` proves over an `Unknown` place (a tautology over its nullness), and neither draws a child read under a record of optional fields. The `Unknown` place case is wrong under both admission checks, so it does not depend on M1.
- **State.** The **[in-flight abstract edit]** (`support.readMayRefuse`, uncommitted, another session's) turns 6b, 2a, 2c, both `Record` goals and C1/C2 into `Unknown`. It does not cover H2.
- **Breaks.** Rule 1 (an analysis may only weaken toward `Unknown`). Rule 31 (a presence fact claimed where an admitted value refuses). Rule 30 (one plan, read by both readers: evaluation reads `PathNode.forms`; `Abstract` reads `fields.ts`'s `collectFields`).
- **Class.** `#793` / row 267 B and E. The shapes to add to row 78's table: a goal proved over an `Unknown` or `Record` place holding an Effect `Option`, and a child read beneath a record whose fields are all optional, holding one.

### H2. Even with the in-flight edit, a predicate proved from an interval or a literal fact on a child of a `'value'` position is `True` where evaluation refuses

- **Probe.** `zz-xa-6` **[in-flight abstract edit]**: `o: Struct({ _tag: Literal('Some'), value: NonNeg })` holding `Option.some(1)`, and `z: Struct({ _tag: Literal('None') })` holding `Option.none()`. `Ord.gte(p.o.value, 0)`, `Eq.is(p.o._tag, 'Some')`, `Eq.is(p.z._tag, 'None')` and `isNone(o.value) or o.value >= 0` are all `True`, while evaluation refuses `unsupported` at each. `Schema.is` admits the environment, because an Effect `Option`'s `_tag` and `value` satisfy the struct. `isSome(o)` alone is now `Unknown`, so the edit reaches `null.isNull` but not the interval or literal decision.
- **Cause.** `readMayRefuse` is consulted in `isRead` and `hasValue`. The interval decision of `Ord.gte` and the literal decision of `Eq.is` (`opsDecide.decideEqual` with `termAndLiteral`) prove the predicate from the field's interval or literal set without asking whether the read may refuse.
- **Admission.** The step check refuses this environment (`Invalid`), so under `Abstract`'s replay admission it is out of domain (M1). Under `Schema.is` it is a wrong `True`. It is also the shape of "an Effect `Option` read as a record whose fields are its own keys", and that shape has no entry in `boundaryShapes`.
- **Breaks.** Rule 1, rule 31.
- **Class.** `#793` / row 267 B and E (a fact transported past a position that may refuse). The shape to add is a struct whose required keys are only an `Option`'s own keys (`_tag`, `value`), holding an Effect `Option`, read through a child.

### M1. Three answers to which environments a `True` covers

- `check.ts:7-11` says "every environment the Schemas and hypotheses allow". The law, the item 67 tests (`#793`'s `stillDisagrees`) and rule 24 hold `Abstract` to `Schema.is`.
- `replay.ts:145-174` admits a `False` witness by the step's whole check (`checkOfType(rebuiltType(...))`). That check refuses an Effect `Option` at a record place, accessors, sparse lists and cycles, all of which `Schema.is` admits (`zz-xa-3`).
- `replay.ts:158-159` (`doesNotHold`) does not count a goal refused `unsupported` as failing. So inside `Abstract`, an `unsupported` refusal is outside the claim.
- The **[in-flight abstract edit]** chooses per form: an `Option` whose `value` is an accessor counts as in domain (`readMayRefuse`'s doc), but an accessor at a plain field does not. `zz-xa-1` 5a (`n >= 0` with `n` a getter) and 4a and 4d (a getter element) stay `True`, where evaluation refuses `unsupported` and `Schema.is` admits.
- **Consequence.** `#793` is a defect under the first answer and out of scope under the second. Probe 1's accessor rows and 4e (a sparse list under `Array(UndefinedOr(Int))`, plain data, `Schema.is` true) are wrong `True`s or not depending on which answer is chosen. No row or census entry picks one.
- **Rule.** Rule 32: one concept with two homes. Rule 2: what "Unknown" may stand for.
- **Recommendation.** Name the domain once, as "admitted by the step's whole check" or as "`Schema.is`". Use it in `check.ts`, `replay.ts`, the law and `semantics.md`. Then either refuse the remaining shapes in `Abstract` or remove them from the law's known list.

### M2. A `False` carries no witness the caller can replay

`zz-xa-4` F1b, F3b and F4b: `checkInvariant`, `checkGoal` and `checkTransition` return `False` with `witness = Option.none()`, since all three are typed `Verdict<never>`. `replay.ts` does replay a candidate before it lets the `False` stand, but it then throws the candidate away. Rule 24 says "a witness is checked by replaying it", and `semantics.md` §1 says a `False` is where "the reader knows one". The brief's bar is "a `False` must come with a replayable counterexample". A caller, a corpus or the law cannot check a `False` from `Abstract`. Medium: a claim the API does not keep. Same class as rule 24's witness requirement.

### M3. (Outside the pair: the reference step.) `Transition.step` commits a state its own Schema and checker refuse

`zz-xa-5`, HEAD: `S = Struct({ a: Int, k: Int })`, from `{ k: 0 }`, writing `a := input.v` with `v = null`, gives `ok next={k:0}`. `Schema.is(S)(next)` is `false` and `checkerOf(S)(next)` refuses. A step that writes `k := 1` from the same state refuses `Invalid`. `UndefinedOr(Int)` gives the same result. `semantics.md` §6 says "A step never produces a state its Schema rejects, for any state value." The null write left the key out under "Writing absence" (§1), and the output check read only what the write changed. In the first run of probe 2, against the tree with other sessions' uncommitted `writeHolds*` edits, the same write was refused ("null written where the Schema holds no absence"). A fix may have been in progress there; those edits are no longer in the tree. Medium here because the starting state is not admitted, but the claim covers "any state value". The class is the write half (`#792`, which `1db91fb95` paused on the `optionalKey` null question). `Abstract.checkGoal` answered `True` at this transition, which is right for admitted states. I filed no issue (no GitHub posts in this brief).

### M4. `Abstract` keeps its own equality, which the kernel's census does not list

`opsDecide.ts:23-41` decides `eq.is` by key identity (`Node.key(a) === Node.key(b) && settled(a)`) and by `Node.textIdentity(x) === literal` over literals. `matches.ts:10-12` does the same for `Match` arms. `afterWrites.ts:46-47` keeps a third normalisation (`wellFormed`, `-0` as `0`) to test a written list's canonical order. Row 267 C says `Abstract` calls the one `same`/`equalityRefusal`, and `test/equality-kernel.test.ts` holds only `loweredBase.same` to `nodeText.same` (`grep -n "abstract\|opsDecide" test/equality-kernel.test.ts`: no hits). `zz-xa-7` found no wrong answer, because on primitives `textIdentity` with `===` is the kernel's meaning and records never reach the literal path. It is still a second home with no census entry (rule 32), and its reflexivity rests on `isRead`, which is H1's hole.

### L1. A child write inside a held `Some` is refused, which `semantics.md` does not say

`zz-xa-2` B Option: `p: Option(Struct({x:Int}))` holding `Some({x:5})`, written as `p.x := 1`, is refused `Unwritable` ("is inside the Option at p: write the whole value"). "Reading what was written" says only that a write beneath an ancestor that holds no value refuses. The refusal names the place and the fix, so this is a gap in the document. `Abstract` agrees (`True`, with no committed step).

### L2. Precision losses (`Unknown`) where the answer is plain

`zz-xa-4`: `isSome(o) & isNone(o)` over `Option(Int)` (a contradiction) is `Unknown`, not `False`. `count(s) >= 0` and `isSome(s)` over a required `Sets.of(Int)` are `Unknown`, while the same goals over `Array(Int)` are `True` (`zz-xa-1` 4a, 4d). I did not measure whether these count against a row 80 ceiling.

### Not findings (checked and agreeing)

- **`#788`'s reflexivity change.** `Eq.is(r, r)` over a struct is now `Unknown` at HEAD (`zz-xa-1` 3a), and evaluation refuses NaN, NUL, a class instance or a `Map` in an extra key. `Eq.is(r.x, r.x)` stays `True` and holds at every shape, a class instance included (3b).
- **The write half under `checkTransition` and `checkGoal`.** All nine absence forms, both trees (`zz-xa-2` A). Absent ancestors of each form (B). An `Option` field's `None`, `Some` and extra-key forms with an interval fact (`zz-xa-1` 7a).
- **Facts across a union and a conditional.** `zz-xa-1` 8b; `zz-xa-4` C twin and mixed, both `Unknown`. A refinement under an `Option` (8a, `Unknown`). A set written with duplicates (D1). NaN, `-0` and NUL written and then read (D2 to D5).
- **No wrong `False` anywhere.** Each `False` came with an internal replay.

## Census (rule 36), with the searches

Run in `packages/metakit`, at `5ebba25f6` for `src` other than `src/abstract`, and at the in-flight tree for `src/abstract`.

**Equality.** Evaluation: `ops/eq.ts` calls `nodeText.same` (`nodeText.ts:269`) after `refusedForEquality`. `grep -n "export const same" src/*.ts` finds `loweredBase.ts:363` (the compiled mirror), `nodeText.ts:269` and `platform.ts:20` (`Object.is`, not equality). `Abstract`: `grep -rn "textIdentity(\|Equal\.equals\|sameValue\|\bsame(\|wellFormed(\|refusedForEquality" src/abstract` finds `opsDecide.ts:27,35,186`, `matches.ts:10,12,31,65`, `afterWrites.ts:47`, `factSource.ts:158,167,223` and `values.ts:159`. None calls `nodeText.same`. **Two implementations** (M4). `afterWrites.ts:47` is a third copy of the canonical-order normalisation besides `nodeOrder`.

**Absence.** Both readers use `absenceOf`. `grep -rn "absenceOf(" src/abstract` finds `fields.ts:69,93,186`, `fits.ts:183`, `recordFits.ts:88`, `replay.ts:119`, `stepCheck.ts:270,398,418`, `support.ts:256,302` and `unordered.ts:21,32`. `test/absence-boundary.test.ts` lists `abstract/unordered.ts`'s `SchemaAST.isOptional` asks. **One answer** for how a field holds no value, and for what a null write stores (`stepCheck.ts:398`, `fits.ts:184`: `nullWrite`).

**Option reading (how a position is read).** Evaluation reads `PathNode.forms` (`heldRead.heldAt`, `formAt`). The forms come from `pathSchema.formOf` (`pathSchema.ts:119`), which `grep -rln "HeldRead\b" src` finds in `artifactDecode`, `compileNode`, `heldRead`, `interpreterPrepare`, `node`, `nodePaths`, `nodeTree`, `ops/eval`, `ops/partial`, `path` and `pathSchema`. At HEAD `Abstract` reads no forms: `grep -rn "\.forms\b" src/abstract` finds only the in-flight `support.ts:150,161`. It derives presence from `fields.ts` `collectFields` over `absenceOf` (`directOption`, `nullable`). **Two implementations** at HEAD (H1). With the in-flight edit `Abstract` reads the forms for null facts only (H2). A note from reading, not probed: `heldAt`'s `'storage'` form (`heldRead.ts:45-53`), used where a path carries no forms, still opens an Effect `Option` by its runtime shape. Rule 30 says a Schema-free path converts nothing.

**Refinement facts.** `Abstract` reads Schema checks itself: `fields.ts` (`numberShape`, `isInteger`, `isFiniteNumber`, `isText`, `upperBoundsOf`), `values.ts` `astNotNaN`/`astPortable`, `unordered.ts:37` (`Schema.is(Schema.make(numberMember))(NaN)`), and `Expr` rules via `factSource.ts`. Evaluation never reads facts; the step's check runs Effect's parse on the rebuilt Schema. These are one Schema read two ways by design, but the fact side does not ask the plan whether the position may refuse (H2, rule 31).

**Admission.** `grep -rn "Schema.is(\|checkOfType\|checkerOf\|rebuiltType" src/abstract` finds `replay.ts:6,11,146-147` (the step check) and `unordered.ts:37` (a member probe). Tests hold `Abstract` to `Schema.is`. **Two answers** (M1).

**What reads each caller value, and how often (rule 35).** `Abstract` reads no caller value: it reads Schemas and the term. Its replay evaluates only candidates it built from plain data. So read-once does not apply to `Abstract` itself, but its claim domain has to say whether a value evaluation refuses for read-once reasons (an accessor, a cycle, a sparse list) is covered (M1).

## What this review did not cover

- `Abstract.facts` and `fieldsOf` as published readers; `checkTransitionGaps`; the `assume` option of `checkGoal`.
- Keyed lists (`Keyed`, a partial keyed list under an `Option`), `Rows` folds over relations, `Arr.with` and `Arr.append` facts, `Match` over a record.
- `Prove` and Z3 (another pair), and the judge.
- A seeded sweep. Every probe here is a hand-drawn table, so there are no per-shape counts.
- A row 80 count before and after the `#788` change.
- The in-flight `src/abstract` edit, as code: I probed its behaviour but did not review its diff.

Shapes the standing law (item 67 phase 0) should draw:
- a goal `Abstract` proves over an `Unknown` or `Record` place holding an Effect `Option`;
- a child read beneath a record of optional fields holding an Effect `Option`;
- a struct whose required keys are only `_tag` and `value`, holding an Effect `Option`, read through a child with an interval or literal fact;
- a sparse list under `Array(UndefinedOr(S))`;
- a getter field or element under a fact `Abstract` proves.

## Appendix: probe sources

Each file was `packages/metakit/test/zz-xa-<n>.test.ts`, run from the repo root with `npx vitest run packages/metakit/test/zz-xa-<n>.test.ts --silent=false`, and deleted after its last run. Below is each file as it last ran.

### zz-xa-1.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 1: Abstract.checkInvariant's verdict against Expr.evalResult at admitted environments, boundary shapes.
import { Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import { Arr, Bool, Eq, Expr, Opt, Ord, Path, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'

type Any = any

const verdictOf = (schema: Schema.Top, goal: Any): string => {
  try {
    const v = Abstract.checkInvariant(schema as Any, goal)
    return Verdict.match(v, {
      True: () => 'True',
      False: () => 'False',
      Unknown: ({ reason }) => `Unknown(${reason.slice(0, 60)})`,
    })
  } catch (e) {
    return `THREW ${String(e).slice(0, 80)}`
  }
}

const evalOf = (goal: Any, env: unknown): string => {
  try {
    const r = Expr.evalResult(goal, env as Any)
    return Result.isSuccess(r) ? `ok ${String(r.success)}` : `refused ${r.failure.reason} (${r.failure.detail ?? ''})`.slice(0, 120)
  } catch (e) {
    return `THREW ${String(e).slice(0, 80)}`
  }
}

const admitted = (schema: Schema.Top, env: unknown): string => {
  try {
    return String(Schema.is(schema as Any)(env))
  } catch (e) {
    return `THREW ${String(e).slice(0, 40)}`
  }
}

const run = (label: string, schema: Schema.Top, goal: Any, envs: ReadonlyArray<[string, unknown]>) => {
  const v = verdictOf(schema, goal)
  for (const [name, env] of envs) {
    const adm = admitted(schema, env)
    const ev = evalOf(goal, env)
    const flag = v === 'True' && adm === 'true' && ev !== 'ok true' ? 'WRONG-TRUE' : 'ok'
    console.log(`${flag} | ${label} @ ${name} | abstract: ${v} | is: ${adm} | eval: ${ev}`)
  }
}

const getterField = (base: Record<string, unknown>, key: string, values: ReadonlyArray<unknown>) => {
  let i = 0
  Object.defineProperty(base, key, { get: () => values[Math.min(i++, values.length - 1)], enumerable: true, configurable: true })
  return base
}

it('probe 1', () => {
  const NonNeg = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

  // 1. #793 baseline
  {
    const S = Schema.Struct({ x: Schema.Struct({}) })
    const p = Path.from(S)
    run('1 isSome(x) Struct({})', S, Opt.isSome(p.x), [['{}', { x: {} }], ['None', { x: Option.none() }]])
  }

  // 2. a record of optional fields admits an Effect Option; facts about the child past it
  {
    const S = Schema.Struct({ a: Schema.Struct({ b: Schema.optional(NonNeg) }) })
    const p = Path.from(S)
    const envs: Array<[string, unknown]> = [
      ['a {}', { a: {} }],
      ['a {b:3}', { a: { b: 3 } }],
      ['a None', { a: Option.none() }],
      ['a Some({b:1})', { a: Option.some({ b: 1 }) }],
      ['a Some({b:-1})', { a: Option.some({ b: -1 }) }],
    ]
    run('2a isSome(a)', S, Opt.isSome(p.a), envs)
    run('2b getOrElse(a.b,0)>=0', S, Ord.gte(Opt.getOrElse(p.a.b, 0), 0), envs)
    run('2c isNone(a.b) or a.b>=0', S, Bool.or(Opt.isNone(p.a.b), Ord.gte(p.a.b, 0)), envs)
    run('2d not(a.b<0)', S, Bool.not(Ord.lt(p.a.b, 0)), envs)
  }

  // 3. extra keys and reflexivity
  {
    const S = Schema.Struct({ r: Schema.Struct({ x: Schema.Int }) })
    const p = Path.from(S)
    class P {
      constructor(readonly x: number) {}
    }
    const envs: Array<[string, unknown]> = [
      ['r {x:1}', { r: { x: 1 } }],
      ['r {x:1,y:NaN}', { r: { x: 1, y: NaN } }],
      ['r {x:1,y:NUL}', { r: { x: 1, y: 'a\u0000' } }],
      ['r class P(1)', { r: new P(1) }],
      ['r {x:1,m:Map}', { r: { x: 1, m: new Map([[1, 1]]) } }],
    ]
    run('3a Eq.is(r,r)', S, Eq.is(p.r, p.r), envs)
    run('3b Eq.is(r.x,r.x)', S, Eq.is(p.r.x, p.r.x), envs)
    run('3c isSome(r)', S, Opt.isSome(p.r), envs)
  }

  // 4. lists: sparse, element getter, cyclic
  {
    const S = Schema.Struct({ xs: Schema.Array(NonNeg) })
    const p = Path.from(S)
    const sparse: Array<number> = [1]
    sparse.length = 2
    const getterEl: Array<number> = [1, 2]
    Object.defineProperty(getterEl, 1, { get: () => 2, enumerable: true, configurable: true })
    const envs: Array<[string, unknown]> = [
      ['[1,2]', { xs: [1, 2] }],
      ['[1,hole]', { xs: sparse }],
      ['[1,getter 2]', { xs: getterEl }],
    ]
    run('4a count(xs)>=0', S, Ord.gte(Arr.count(p.xs), 0), envs)
    run('4b every(xs, x>=0)', S, Arr.every(p.xs, x => Ord.gte(x, 0)), envs)
    run('4c Eq.is(xs,xs)', S, Eq.is(p.xs, p.xs), envs)
    run('4d isSome(xs)', S, Opt.isSome(p.xs), envs)
  }
  {
    const S = Schema.Struct({ xs: Schema.Array(Schema.UndefinedOr(Schema.Int)) })
    const p = Path.from(S)
    const sparse: Array<number | undefined> = [1]
    sparse.length = 2
    run('4e count(xs)>=0 (UndefinedOr el)', S, Ord.gte(Arr.count(p.xs), 0), [
      ['[1,undefined]', { xs: [1, undefined] }],
      ['[1,hole]', { xs: sparse }],
    ])
  }

  // 5. an accessor in the environment
  {
    const S = Schema.Struct({ n: NonNeg })
    const p = Path.from(S)
    run('5a n>=0', S, Ord.gte(p.n, 0), [
      ['plain 1', { n: 1 }],
      ['getter 1', getterField({}, 'n', [1])],
      ['getter 1 then -1', getterField({}, 'n', [1, -1])],
    ])
    run('5b isSome(n)', S, Opt.isSome(p.n), [['getter 1', getterField({}, 'n', [1])]])
  }

  // 6. Unknown / Any places
  {
    const S = Schema.Struct({ u: Schema.Unknown })
    const p = Path.from(S)
    const cyc: Array<unknown> = []
    cyc.push(cyc)
    const envs: Array<[string, unknown]> = [
      ['1', { u: 1 }],
      ['None', { u: Option.none() }],
      ['Some(1)', { u: Option.some(1) }],
      ['Map', { u: new Map() }],
      ['cyclic', { u: cyc }],
      ['NaN', { u: NaN }],
    ]
    run('6a Eq.is(u,u)', S, Eq.is(p.u, p.u), envs)
    run('6b isNone(u) or isSome(u)', S, Bool.or(Opt.isNone(p.u), Opt.isSome(p.u)), envs)
    run('6c coalesce(isNone(u),true)', S, Opt.getOrElse(Opt.isNone(p.u), true), envs)
  }

  // 7. an Effect Option at an Option place: extra key, getter value
  {
    const S = Schema.Struct({ o: Schema.Option(NonNeg) })
    const p = Path.from(S)
    const extra = Object.assign(Option.some(1), { extra: 1 })
    const g = Object.create(Object.getPrototypeOf(Option.some(1)))
    let reads = 0
    Object.defineProperty(g, 'value', { get: () => (reads++ === 0 ? 1 : -1), enumerable: true })
    const envs: Array<[string, unknown]> = [
      ['None', { o: Option.none() }],
      ['Some(2)', { o: Option.some(2) }],
      ['Some(1)+extra', { o: extra }],
      ['Some(getter 1 then -1)', { o: g }],
    ]
    run('7a isNone(o) or o>=0', S, Bool.or(Opt.isNone(p.o), Ord.gte(p.o, 0)), envs)
    run('7b isNone(o) or isSome(o)', S, Bool.or(Opt.isNone(p.o), Opt.isSome(p.o)), envs)
  }

  // 8. a refinement under an Option, and a union of members with different bounds
  {
    const Inner = Schema.Struct({ n: Schema.Int }).pipe(Expr.refine($ => Ord.gte($.n, 0)))
    const S = Schema.Struct({ o: Schema.Option(Inner) })
    const p = Path.from(S)
    run('8a isNone(o.n) or o.n>=0 (refine under Option)', S, Bool.or(Opt.isNone(p.o.n), Ord.gte(p.o.n, 0)), [
      ['None', { o: Option.none() }],
      ['Some({n:2})', { o: Option.some({ n: 2 }) }],
    ])
    const U = Schema.Struct({
      u: Schema.Union([
        Schema.TaggedStruct('A', { n: NonNeg }),
        Schema.TaggedStruct('B', { n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(-5)) }),
      ]),
    })
    const q = Path.from(U)
    run('8b union n>=0', U, Ord.gte(q.u.n, 0), [
      ['A 1', { u: { _tag: 'A', n: 1 } }],
      ['B -3', { u: { _tag: 'B', n: -3 } }],
    ])
  }
})
```

### zz-xa-2.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 2: Abstract.checkTransition and checkGoal against the reference step (the write half and reads of what was written).
import { Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Sets, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'

type Any = any

const show = (v: Verdict.Verdict<never>): string =>
  Verdict.match(v, {
    True: () => 'True',
    False: () => 'False',
    Unknown: ({ reason }) => `Unknown(${reason.slice(0, 70)})`,
  })

const tryShow = (f: () => Verdict.Verdict<never>): string => {
  try {
    return show(f())
  } catch (e) {
    return `THREW ${String(e).slice(0, 100)}`
  }
}

const describe = (x: unknown): string => {
  if (Option.isOption(x)) return Option.isSome(x) ? `Some(${describe(x.value)})` : 'None'
  if (x instanceof Set) return `Set[${[...x].join(',')}]`
  if (typeof x === 'object' && x !== null) {
    return `{${Reflect.ownKeys(x)
      .map(k => `${String(k)}:${describe((x as Any)[k])}`)
      .join(',')}}`
  }
  return Object.is(x, -0) ? '-0' : String(x)
}

const stepOf = (t: Any, state: unknown, input: unknown): string => {
  try {
    const r = Transition.step(t, state as Any, input as Any)
    if (Result.isSuccess(r)) return `ok next=${describe((r.success as Any).state)}`
    const f = r.failure as Any
    return `refused ${f.why?._tag ?? f._tag ?? ''} ${String(f.why?.detail ?? f.why?.reason ?? f.message ?? '').slice(0, 90)}`
  } catch (e) {
    return `THREW ${String(e).slice(0, 100)}`
  }
}

const goalAt = (goal: Any, env: unknown): string => {
  try {
    const r = Expr.evalResult(goal, env as Any)
    return Result.isSuccess(r) ? `${String(r.success)}` : `refused ${r.failure.reason}`
  } catch (e) {
    return `THREW ${String(e).slice(0, 80)}`
  }
}

const runT = (label: string, S: Schema.Top, t: Any, cases: ReadonlyArray<[unknown, unknown]>, goal?: Any) => {
  console.log(`== ${label} | checkTransition: ${tryShow(() => Abstract.checkTransition(S as Any, t))}${goal ? ` | checkGoal: ${tryShow(() => Abstract.checkGoal(S as Any, t, { goal }))}` : ''}`)
  for (const [state, input] of cases) {
    const st = stepOf(t, state, input)
    let g = ''
    if (goal) {
      const r = Transition.step(t, state as Any, input as Any)
      g = Result.isSuccess(r) ? ` | goal@step: ${goalAt(goal, { state, input, supplied: {}, next: (r.success as Any).state })}` : ''
    }
    console.log(`   state=${describe(state)} input=${describe(input)} | step: ${st}${g}`)
  }
}

it('probe 2', () => {
  const In = Schema.Struct({ v: Schema.NullOr(Schema.Int) })

  // A. null written to each absence form
  const forms: Array<[string, Schema.Top]> = [
    ['Int', Schema.Int],
    ['NullOr', Schema.NullOr(Schema.Int)],
    ['optionalKey', Schema.optionalKey(Schema.Int)],
    ['optional', Schema.optional(Schema.Int)],
    ['UndefinedOr', Schema.UndefinedOr(Schema.Int)],
    ['Option', Schema.Option(Schema.Int)],
    ['optional(NullOr)', Schema.optional(Schema.NullOr(Schema.Int))],
    ['optional(Option)', Schema.optional(Schema.Option(Schema.Int))],
    ['optionalKey(Option)', Schema.optionalKey(Schema.Option(Schema.Int))],
  ]
  for (const [name, field] of forms) {
    const S = Schema.Struct({ a: field as Any, k: Schema.Int })
    const t = Transition.make({
      state: S,
      input: In,
      apply: ({ state, input }: Any) => [Transition.set(state.a, input.v as Any)],
    } as Any)
    const G = Schema.Struct({ state: S, input: In, next: S })
    const goal = Bool.or(Opt.isSome(Path.from(G).input.v), Opt.isNone(Path.from(G).next.a as Any))
    const isOpt = name.includes('Option')
    const held = isOpt ? Option.some(1) : 1
    runT(`A null -> ${name}`, S, t, [
      [{ a: held, k: 0 }, { v: null }],
      [{ k: 0 }, { v: null }],
      [{ a: held, k: 0 }, { v: 2 }],
    ], goal)
  }

  // B. child write beneath an absent ancestor, each absence form
  const parents: Array<[string, Schema.Top, unknown]> = [
    ['NullOr', Schema.NullOr(Schema.Struct({ x: Schema.Int })), null],
    ['Option', Schema.Option(Schema.Struct({ x: Schema.Int })), Option.none()],
    ['optionalKey', Schema.optionalKey(Schema.Struct({ x: Schema.Int })), 'missing'],
    ['optional', Schema.optional(Schema.Struct({ x: Schema.Int })), undefined],
  ]
  for (const [name, parent, absent] of parents) {
    const S = Schema.Struct({ p: parent as Any, k: Schema.Int })
    const t = Transition.make({
      state: S,
      input: Schema.Struct({}),
      apply: ({ state }: Any) => [Transition.set(state.p.x, 1)],
    } as Any)
    const G = Schema.Struct({ state: S, input: Schema.Struct({}), next: S })
    const goal = Eq.is(Path.from(G).next.p.x as Any, 1)
    const absentState = absent === 'missing' ? { k: 0 } : { p: absent, k: 0 }
    const present = name === 'Option' ? Option.some({ x: 5 }) : { x: 5 }
    runT(`B child write under absent ${name}`, S, t, [[absentState, {}], [{ p: present, k: 0 }, {}]], goal)
  }

  // C. reads of the state before at undeclared shapes, through checkGoal
  {
    const S = Schema.Struct({ x: Schema.Struct({ b: Schema.optional(Schema.Int) }), k: Schema.Int })
    const t = Transition.make({
      state: S,
      input: Schema.Struct({}),
      apply: ({ state }: Any) => [Transition.set(state.k, Num.add(state.k, 1))],
    } as Any)
    const G = Schema.Struct({ state: S, input: Schema.Struct({}), next: S })
    const g = Path.from(G)
    runT('C1 goal isSome(next.x) (x all-optional record)', S, t, [[{ x: Option.none(), k: 0 }, {}], [{ x: {}, k: 0 }, {}]], Opt.isSome(g.next.x))
    runT('C2 goal isSome(state.x)', S, t, [[{ x: Option.none(), k: 0 }, {}], [{ x: {}, k: 0 }, {}]], Opt.isSome(g.state.x))
  }

  // D. a set written with duplicates, a NaN written, a -0 written, NUL text written
  {
    const S = Schema.Struct({ tags: Sets.of(Schema.Int) })
    const t = Transition.make({
      state: S,
      input: Schema.Struct({}),
      apply: ({ state }: Any) => [Transition.set(state.tags, [2, 1, 2] as Any)],
    } as Any)
    const G = Schema.Struct({ state: S, input: Schema.Struct({}), next: S })
    runT('D1 set [2,1,2]: count(next.tags)=3', S, t, [[{ tags: new Set([9]) }, {}]], Eq.is(Arr.count(Path.from(G).next.tags as Any), 3))
  }
  {
    const S = Schema.Struct({ n: Schema.Number })
    const Inp = Schema.Struct({ d: Schema.Number })
    const t = undefined
    const t2 = Transition.make({
      state: S,
      input: Inp,
      apply: ({ state, input }: Any) => [Transition.set(state.n, input.d)],
    } as Any)
    const G = Schema.Struct({ state: S, input: Inp, next: S })
    runT('D2 n:=d (Number): Eq.is(next.n,next.n)', S, t2, [[{ n: 0 }, { d: NaN }], [{ n: 0 }, { d: 1 }]], Eq.is(Path.from(G).next.n, Path.from(G).next.n))
    runT('D3 n:=d (Number): isSome(next.n)', S, t2, [[{ n: 0 }, { d: NaN }]], Opt.isSome(Path.from(G).next.n))
    void t
  }
  {
    const S = Schema.Struct({ n: Schema.Int })
    const Inp = Schema.Struct({ k: Schema.Int })
    const t = Transition.make({
      state: S,
      input: Inp,
      apply: ({ state, input }: Any) => [Transition.set(state.n, Num.mul(input.k, 0))],
    } as Any)
    const G = Schema.Struct({ state: S, input: Inp, next: S })
    runT('D4 n:=k*0: Eq.is(next.n,0) and not lt(next.n,0)', S, t, [[{ n: 1 }, { k: -3 }]], Bool.and(Eq.is(Path.from(G).next.n, 0), Bool.not(Ord.lt(Path.from(G).next.n, 0))))
  }
  {
    const S = Schema.Struct({ s: Schema.String })
    const Inp = Schema.Struct({ t: Schema.String })
    const t = Transition.make({
      state: S,
      input: Inp,
      apply: ({ state, input }: Any) => [Transition.set(state.s, input.t)],
    } as Any)
    const G = Schema.Struct({ state: S, input: Inp, next: S })
    runT('D5 s:=t: Eq.is(next.s, input.t)', S, t, [[{ s: '' }, { t: 'a\u0000' }], [{ s: '' }, { t: '\uD800' }]], Eq.is(Path.from(G).next.s, Path.from(G).input.t))
  }
  void Expr
})
```

### zz-xa-3.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 3: which admission Abstract's False replay uses (the step's whole check) against Schema.is, at probe 1's WRONG-TRUE shapes.
import { Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import { Bool, Expr, Opt, Path, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import { checkOfType } from '../src/wholeCheck.js'
import { rebuiltType } from '../src/schemaRebuild.js'

type Any = any

const step = (schema: Schema.Top, value: unknown): string => {
  try {
    const r = checkOfType(rebuiltType(schema.ast), value)
    return Result.isSuccess(r) ? 'admits' : `refuses ${(r.failure as Any)._tag} ${String((r.failure as Any).detail ?? (r.failure as Any).message ?? '').slice(0, 60)}`
  } catch (e) {
    return `THREW ${String(e).slice(0, 60)}`
  }
}

const getterField = (base: Record<string, unknown>, key: string, v: unknown) => {
  Object.defineProperty(base, key, { get: () => v, enumerable: true, configurable: true })
  return base
}

it('probe 3', () => {
  const NonNeg = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  const sparse: Array<number | undefined> = [1]
  sparse.length = 2
  const getterEl: Array<number> = [1, 2]
  Object.defineProperty(getterEl, 1, { get: () => 2, enumerable: true, configurable: true })
  const cyc: Array<unknown> = []
  cyc.push(cyc)
  const rows: Array<[string, Schema.Top, unknown]> = [
    ['Struct({}) @ None', Schema.Struct({ x: Schema.Struct({}) }), { x: Option.none() }],
    ['all-optional @ None', Schema.Struct({ a: Schema.Struct({ b: Schema.optional(NonNeg) }) }), { a: Option.none() }],
    ['all-optional @ Some({b:-1})', Schema.Struct({ a: Schema.Struct({ b: Schema.optional(NonNeg) }) }), { a: Option.some({ b: -1 }) }],
    ['Array(NonNeg) @ getter el', Schema.Struct({ xs: Schema.Array(NonNeg) }), { xs: getterEl }],
    ['Array(UndefinedOr) @ hole', Schema.Struct({ xs: Schema.Array(Schema.UndefinedOr(Schema.Int)) }), { xs: sparse }],
    ['NonNeg @ getter field', Schema.Struct({ n: NonNeg }), getterField({}, 'n', 1)],
    ['Unknown @ None', Schema.Struct({ u: Schema.Unknown }), { u: Option.none() }],
    ['Unknown @ Some(1)', Schema.Struct({ u: Schema.Unknown }), { u: Option.some(1) }],
    ['Unknown @ cyclic', Schema.Struct({ u: Schema.Unknown }), { u: cyc }],
    ['Unknown @ Map', Schema.Struct({ u: Schema.Unknown }), { u: new Map() }],
    ['Record(String,Unknown) @ None', Schema.Struct({ r: Schema.Record(Schema.String, Schema.Unknown) }), { r: Option.none() }],
    ['Struct({x:Int}) @ {x:1,y:NaN}', Schema.Struct({ r: Schema.Struct({ x: Schema.Int }) }), { r: { x: 1, y: NaN } }],
  ]
  for (const [label, S, env] of rows) {
    console.log(`${label} | Schema.is: ${Schema.is(S as Any)(env)} | step check: ${step(S, env)}`)
  }

  // Unknown-place tautology and a Record place, where the step check may admit the Option
  {
    const S = Schema.Struct({ u: Schema.Unknown })
    const p = Path.from(S)
    const goal = Bool.or(Opt.isNone(p.u), Opt.isSome(p.u))
    const v = Abstract.checkInvariant(S, goal)
    console.log(`Unknown tautology: ${v._tag} | eval@None: ${JSON.stringify(Expr.evalResult(goal, { u: Option.none() }))}`)
  }
  {
    const S = Schema.Struct({ r: Schema.Record(Schema.String, Schema.Unknown) })
    const p = Path.from(S)
    for (const goal of [Opt.isSome(p.r), Bool.or(Opt.isNone(p.r), Opt.isSome(p.r))]) {
      const v = Abstract.checkInvariant(S, goal)
      const r = Expr.evalResult(goal, { r: Option.none() } as Any)
      console.log(`Record place: ${v._tag} ${Verdict.isUnknown(v) ? (v as Any).reason : ''} | eval@None: ${Result.isSuccess(r) ? r.success : 'refused ' + r.failure.reason}`)
    }
  }
})
```

### zz-xa-4.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 4: what a False carries (can the caller replay it?), and facts carried through a conditional or a set.
import { Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Sets, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'

type Any = any

const full = (v: Verdict.Verdict<never>): string =>
  Verdict.match(v, {
    True: ({ evidence }) => `True evidence=${Option.isSome(evidence) ? 'some' : 'none'}`,
    False: ({ witness }) => `False witness=${Option.isSome(witness) ? JSON.stringify(witness.value) : 'none'}`,
    Unknown: ({ reason, obligation }) => `Unknown(${reason.slice(0, 70)}) obligation=${Option.isSome(obligation) ? (obligation.value as Any).kind : 'none'}`,
  })

it('probe 4', () => {
  const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))
  const NonNeg = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  {
    const S = Schema.Struct({ n: Small })
    console.log(`F1 invariant n<5: ${full(Abstract.checkInvariant(S, Ord.lt(Path.from(S).n, 5)))}`)
    console.log(`F1b invariant n>10: ${full(Abstract.checkInvariant(S, Ord.gt(Path.from(S).n, 10)))}`)
  }
  {
    const S = Schema.Struct({ o: Schema.Option(Schema.Int) })
    console.log(`F2 invariant isSome(o): ${full(Abstract.checkInvariant(S, Opt.isSome(Path.from(S).o)))}`)
    const o = Path.from(S).o
    console.log(`F2b invariant isSome(o)&isNone(o): ${full(Abstract.checkInvariant(S, Bool.and(Opt.isSome(o), Opt.isNone(o))))}`)
  }
  {
    const S = Schema.Struct({ n: Small })
    const t = Transition.make({ state: S, input: Schema.Struct({}), apply: ({ state }: Any) => [Transition.set(state.n, Num.add(state.n, 1))] } as Any)
    const G = Schema.Struct({ state: S, input: Schema.Struct({}), next: S })
    console.log(`F3 goal next.n<=10: ${full(Abstract.checkGoal(S, t, { goal: Ord.lte(Path.from(G).next.n, 10) } as Any))}`)
    console.log(`F4 checkTransition n:=n+1 on 0..10: ${full(Abstract.checkTransition(S, t))}`)
    console.log(`F3b goal next.n>11: ${full(Abstract.checkGoal(S, t, { goal: Ord.gt(Path.from(G).next.n, 11) } as Any))}`)
    const t11 = Transition.make({ state: S, input: Schema.Struct({}), apply: ({ state }: Any) => [Transition.set(state.n, 11)] } as Any)
    console.log(`F4b checkTransition n:=11 on 0..10: ${full(Abstract.checkTransition(S, t11))}`)
    const r = Transition.step(t, { n: 10 }, {})
    console.log(`   step from n=10: ${Result.isSuccess(r) ? 'ok' : (r.failure as Any).why?._tag}`)
  }
  {
    const S = Schema.Struct({ n: NonNeg })
    const t = Transition.make({ state: S, input: Schema.Struct({}), apply: ({ state }: Any) => [Transition.set(state.n, Num.sub(state.n, 1))] } as Any)
    console.log(`F5 checkTransition n:=n-1 on NonNeg: ${full(Abstract.checkTransition(S, t))}`)
  }
  // facts through a conditional (twin and transported)
  {
    const A = Schema.Struct({ v: NonNeg })
    const B = Schema.Struct({ v: NonNeg })
    const S = Schema.Struct({ a: A, b: B, c: Schema.Struct({ v: Schema.Int }), f: Schema.Boolean })
    const p = Path.from(S)
    const twin = Expr.when(p.f, { then: p.a, else: p.b }) as Any
    const mixed = Expr.when(p.f, { then: p.a, else: p.c }) as Any
    const g1 = Ord.gte(Rec.get(twin, (r: Any) => r.v), 0)
    const g2 = Ord.gte(Rec.get(mixed, (r: Any) => r.v), 0)
    for (const [label, g] of [['twin', g1], ['mixed', g2]] as const) {
      const v = Abstract.checkInvariant(S, g as Any)
      const env = { a: { v: 1 }, b: { v: 2 }, c: { v: -1 }, f: false }
      const r = Expr.evalResult(g as Any, env as Any)
      console.log(`C ${label} cond-record .v>=0: ${full(v)} | eval@f=false,c.v=-1: ${Result.isSuccess(r) ? r.success : 'refused ' + r.failure.reason}`)
    }
  }
  // a set read through count, Eq.in over a set and a list
  {
    const S = Schema.Struct({ s: Sets.of(Schema.Int), xs: Schema.Array(Schema.Int) })
    const p = Path.from(S)
    const goals: Array<[string, Any]> = [
      ['count(s)>=0', Ord.gte(Arr.count(p.s), 0)],
      ['count(s) <= count(s)', Ord.lte(Arr.count(p.s), Arr.count(p.s))],
      ['every(s, x in s)', Arr.every(p.s, x => Eq.in(x, p.s))],
      ['isSome(s)', Opt.isSome(p.s)],
      ['Eq.is(s, s)', Eq.is(p.s, p.s)],
    ]
    const envs: Array<[string, unknown]> = [
      ['Set{1,2}', { s: new Set([1, 2]), xs: [] }],
      ['Set{NaN}', { s: new Set([NaN]), xs: [] }],
      ['array where set declared', { s: [1, 1], xs: [] }],
      ['Set with own prop', { s: Object.assign(new Set([1]), { extra: 1 }), xs: [] }],
    ]
    for (const [label, g] of goals) {
      const v = full(Abstract.checkInvariant(S, g))
      for (const [en, env] of envs) {
        const r = Expr.evalResult(g, env as Any)
        console.log(`S ${label} | ${v} | is=${Schema.is(S)(env)} | ${en}: ${Result.isSuccess(r) ? r.success : 'refused ' + r.failure.reason}`)
      }
    }
  }
  void Bool
})

import { Rec } from '@doeixd/metakit'
```

### zz-xa-5.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 5: a null written onto a required key the state does not hold; does the step's output satisfy its Schema?
import { Result, Schema } from 'effect'
import { it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import { checkerOf } from '../src/wholeCheck.js'

type Any = any

it('probe 5', () => {
  const In = Schema.Struct({ v: Schema.NullOr(Schema.Int) })
  for (const [name, field] of [
    ['Int', Schema.Int],
    ['UndefinedOr', Schema.UndefinedOr(Schema.Int)],
  ] as const) {
    const S = Schema.Struct({ a: field as Any, k: Schema.Int })
    const t = Transition.make({ state: S, input: In, apply: ({ state, input }: Any) => [Transition.set(state.a, input.v as Any)] } as Any)
    const t2 = Transition.make({ state: S, input: In, apply: ({ state }: Any) => [Transition.set(state.k, 1)] } as Any)
    for (const [label, tr] of [['a:=v', t], ['k:=1', t2]] as const) {
      const r = Transition.step(tr as Any, { k: 0 } as Any, { v: null } as Any)
      if (Result.isSuccess(r)) {
        const next = (r.success as Any).state
        console.log(`${name} ${label} from {k:0} (is=${Schema.is(S)({ k: 0 })}): ok next=${JSON.stringify(next)} keys=${Object.keys(next)} | Schema.is(next)=${Schema.is(S)(next)} | checkerOf(next)=${Result.isSuccess(checkerOf(S)(next)) ? 'admits' : 'refuses'}`)
      } else {
        console.log(`${name} ${label} from {k:0}: refused ${(r.failure as Any).why?._tag}`)
      }
    }
  }
})
```

### zz-xa-6.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 6 (invented mismatch): a struct that spells an Option's own keys ({_tag:'Some', value}) holding an Effect Option.
import { Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import { Bool, Eq, Expr, Opt, Ord, Path, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import { checkOfType } from '../src/wholeCheck.js'
import { rebuiltType } from '../src/schemaRebuild.js'

type Any = any

it('probe 6', () => {
  const NonNeg = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  const SomeLike = Schema.Struct({ _tag: Schema.Literal('Some'), value: NonNeg })
  const NoneLike = Schema.Struct({ _tag: Schema.Literal('None') })
  const S = Schema.Struct({ o: SomeLike, z: NoneLike })
  const p = Path.from(S)
  const forms = (path: Any) => JSON.stringify(path.node.forms)
  console.log(`forms o=${forms(p.o)} o.value=${forms(p.o.value)} z=${forms(p.z)} z._tag=${forms(p.z._tag)}`)
  const envs: Array<[string, unknown]> = [
    ['plain', { o: { _tag: 'Some', value: 1 }, z: { _tag: 'None' } }],
    ['Effect Some(1) / None', { o: Option.some(1), z: Option.none() }],
    ['Effect Some(-1)', { o: Option.some(-1), z: { _tag: 'None' } }],
  ]
  const goals: Array<[string, Any]> = [
    ['o.value>=0', Ord.gte(p.o.value, 0)],
    ['isSome(o)', Opt.isSome(p.o)],
    ["Eq.is(o._tag,'Some')", Eq.is(p.o._tag, 'Some')],
    ["Eq.is(z._tag,'None')", Eq.is(p.z._tag, 'None')],
    ['isSome(z)', Opt.isSome(p.z)],
    ['isNone(o.value) or o.value>=0', Bool.or(Opt.isNone(p.o.value), Ord.gte(p.o.value, 0))],
  ]
  for (const [gl, g] of goals) {
    const v = Abstract.checkInvariant(S, g)
    const vs = Verdict.isUnknown(v) ? `Unknown(${(v as Any).reason.slice(0, 50)})` : v._tag
    for (const [el, env] of envs) {
      const r = Expr.evalResult(g, env as Any)
      const chk = checkOfType(rebuiltType(S.ast), env)
      const ev = Result.isSuccess(r) ? `ok ${r.success}` : `refused ${r.failure.reason} (${r.failure.detail ?? ''})`
      const flag = vs === 'True' && Schema.is(S)(env) && ev !== 'ok true' ? 'WRONG-TRUE' : 'ok'
      console.log(`${flag} | ${gl} @ ${el} | abstract: ${vs} | is: ${Schema.is(S)(env)} | step check: ${Result.isSuccess(chk) ? 'admits' : 'refuses'} | eval: ${ev}`)
    }
  }
})
```

### zz-xa-7.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 7: Abstract's own equality (syntactic reflexivity, literal identity) against the kernel, at NaN, NUL, -0, surrogates and a set.
import { Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import { Eq, Expr, Opt, Path, Sets, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'

type Any = any

it('probe 7', () => {
  const S = Schema.Struct({
    n: Schema.Number,
    s: Schema.String,
    on: Schema.Option(Schema.Number),
    t: Sets.of(Schema.Int),
    xs: Schema.Array(Schema.Number),
    m: Schema.NullOr(Schema.Number),
  })
  const p = Path.from(S)
  const goals: Array<[string, Any]> = [
    ['Eq.is(n,n)', Eq.is(p.n, p.n)],
    ['Eq.is(s,s)', Eq.is(p.s, p.s)],
    ['Eq.is(on,on)', Eq.is(p.on, p.on)],
    ['Eq.is(t,t)', Eq.is(p.t, p.t)],
    ['Eq.is(xs,xs)', Eq.is(p.xs, p.xs)],
    ['Eq.is(m,m)', Eq.is(p.m, p.m)],
    ['Eq.in(n,xs)', Eq.in(p.n, p.xs as Any)],
    ["Eq.is(s,'\\uFFFD') or not", Expr.when(Eq.is(p.s, '�'), { then: true, else: true }) as Any],
  ]
  const base = { n: 1, s: 'a', on: Option.some(1), t: new Set([1]), xs: [1], m: null }
  const envs: Array<[string, unknown]> = [
    ['plain', base],
    ['n NaN', { ...base, n: NaN }],
    ['s NUL', { ...base, s: 'a\u0000' }],
    ['s lone surrogate', { ...base, s: '\uD800' }],
    ['on Some(NaN)', { ...base, on: Option.some(NaN) }],
    ['xs [NaN]', { ...base, xs: [NaN] }],
    ['m NaN', { ...base, m: NaN }],
    ['n -0', { ...base, n: -0 }],
  ]
  for (const [gl, g] of goals) {
    const v = Abstract.checkInvariant(S, g)
    const vs = Verdict.isUnknown(v) ? `Unknown(${(v as Any).reason.slice(0, 40)})` : v._tag
    for (const [el, env] of envs) {
      const r = Expr.evalResult(g, env as Any)
      const ev = Result.isSuccess(r) ? `ok ${r.success}` : `refused ${r.failure.reason}`
      const flag = vs === 'True' && Schema.is(S)(env) && ev !== 'ok true' ? 'WRONG-TRUE' : 'ok'
      if (flag !== 'ok' || el === 'plain') console.log(`${flag} | ${gl} @ ${el} | abstract: ${vs} | is: ${Schema.is(S)(env)} | eval: ${ev}`)
    }
  }
  void Opt
})
```

