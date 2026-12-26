# Codex's review of the transition algebra note, 2026-12-26

By `gpt-6.3-astra`, read-only, of [the design note](../transition-algebra-DESIGN.md) at `cec06361c`. It ran nothing. `D` and a number is a line of the note at that commit. What the coordinator ran of it afterwards is at the head of the note.

## Verdict — Rework before implementation

The coordinator’s changes leave counterexamples to sequential composition, choice and independence. The central problem is that substituting a write’s expression does not reproduce the act of storing it.

References below are relative to `packages/metakit/src/`, except `D`, which denotes the design note. Examples use an empty input and no supplied values unless specified.

## 1. `andThen`

**Wrong answer — overwritten absence.** `S = Struct({x: optional(NullOr(Int))})`, state `{}`, `a: x := 1`, `b: x := null`. Running in order leaves `{x:null}`. D113 retains only the second write, which sees the original missing key and leaves `{}`. `heldAbsence` consults what stood there immediately before the write (`absenceWrite.ts:112–119`, `writeHoldRun.ts:95–96`, `transitionStep.ts:385–396`). Change 2 cannot repair this by converting substituted reads. There are none.

**Wrong answer — lost refusal.** `S = Struct({xs: Arr.keyed({id:Int}, id)})`, initially empty. `a` writes `[{id:1},{id:1}]`, `b` writes `[]`. D113’s `isNull` guard evaluates the first expression successfully. The first actual write refuses duplicate keys. A term explicitly permits duplicate rows until storage (`writeHolds.ts:459–468`, `../docs/semantics.md:11`). Likewise, a required field receiving a logical null refuses during Hold, before Written. D112 preserves only three of the four relevant write checks (`transitionStep.ts:367–393`).

**Wrong answer — conversion.** `S = Struct({xs: Sets.of(Int), n:Int})`, state `{xs:∅,n:0}`, `a: xs := [1,1]`, `b: n := count(xs)`. Storage gives one member. Raw substitution counts two. Change 2 recognizes this class, but the checked source has no `enter` in `replaceReads` (`replaceReads.ts:139–156,187–204`, `setHeld.ts:20–25`). It needs the actual destination hold, including its previous value.

**Wrong answer — opaque writes.** `S={x:Int}`, `{x:0}`, `a` an opaque body writing `x=1`, `b: x:=2`. Neither reads the other’s write. D111 admits them. Wrapping the first stored result in D113’s `isNull` makes evaluation refuse `unsupported`. Only a whole write can consume it (`transitionOpaque.ts:198–209`, `ops/eval.ts:172,228–244`).

**Gap — emits and postconditions.** A first emit reading `next` cannot be built through `make` (`transitionMake.ts:157–164,215–219,280–286`). `ensures` can. For the set example, give `a` the postcondition `count(next.xs)=1`. D115 must substitute the held intermediate value or it changes a true contract into a false one. `prove/transition.ts:1087–1091` checks the actual resulting state.

**Gap — admission.** Take a loaded transition requiring positive input, reassemble beside `Int`, then compose with an unrestricted step on input `0`. D110 checks only recorded state obligations. Dropping recorded input admits a refused case. The same applies to supplied checks (`transitionOwed.ts:1–15`, `transitionReassemble.ts:252–264`). `mapInput` also needs to enforce the inner admission on its projection, even when the arm ignores input.

## 2. `either`

**Wrong answer — selected arm.** `S={u:NullOr(Struct({f:Int}))}`, `{u:null}`, `p=true`, `a: u.f:=1`, `b: noop`. The original write refuses `MissingParent`. D118’s `Rec.with` propagates the absent parent, so the lifted write stores null successfully (`ops/rec.ts:161–164,228–232`, `transitionStep.ts:380–384`).

**Wrong answer — untouched arm.** Same Schema, `{u:{f:0,extra:7}}`, `p=false`. The original noop retains `extra`. Writing back `state.u` projects it away (`writeHoldsOf.ts:161–168`, `writeHolds.ts:548–556`). Effect accepts the extra key (`../docs/semantics.md:25`). The proposed generator excludes precisely this witness (`../docs/semantics.md:91`). Missing optional keys alone are preserved by the ordinary absence hold. Set iteration order alone cannot distinguish outcomes under `sameStored` (`storedSame.ts:43–46`).

## 3. `beside`

**Wrong answer — structural coupling.** `S=Union(Struct({x:Number,y:Number}),Struct({x:String,y:String}))`, state `{x:0,y:0}`, `a: x:="a"`, `b: y:="b"`. Both fields are shared, so neither needs a variant check (`variantWrite.ts:320–341,403–410`). Neither branch has a refinement, so `rulesOfExact` reports no union dependency (`exprRules.ts:389–396`). Each step separately refuses. Together they pass. D183 is false. Removing `checksAcross` loses its explicit union and index-signature protections (`transitionCommutesSchema.ts:31–49`).

**Wrong answer — unconditional agreement.** Keyed `[{id:1,q:0}]`, inputs `k1=k2=1`, remove `k1` beside patch `k2` to `q=1`. Both sequences succeed with `[]`. D193 refuses. D159 must quantify over cases satisfying `C`. Two null pins likewise select no valid keyed row, although the collision guard refuses (`ops/folds.ts:49–55,430–490`). Keep uniqueness and whole-list rules separate from key apartness. A sum constraint requires the whole-list dependency.

## 4. Growth

**Gap — distinguish three sizes.** For `x:=x+x` repeated `n` times from zero, the expanded value has `2^(n+1)−1` occurrences. The unlabelled shared value has `n+1` distinct nodes. `rewriteTerms` memoizes by identity and `readOff` returns an ordinary call unchanged (`nodePaths.ts:70–92`, `replaceReads.ts:132–155`). Hash-table traversal is linear here (`artifactTable.ts:150–178,200–212`). Evaluation is exponential because both arguments recurse (`ops/eval.ts:264–268`). Moreover, `readOff` recursively rebuilds both `If` arms without its own memo. Measure `x:=If(p,x,x)` too.

## 5. Types and boundaries

**Gaps.** D53 lacks `NoInfer<State>`. `NoInputSchema` is undefined, and an absent input cannot generally infer another step’s input. Identical carried owners exclude `noop` beside a lifted child (`transitionLift.ts:219–228`). D221–235 omit threading `Target` through `FieldsOf`, `Path.at`, `set`, `add`, `combine` and list constructors (`path.ts:509–542,775–781`, `transitionMake.ts:66–105`, `transitionLists.ts:296–313`). D80 assumes prebuilt arms. Inline generic builders need inference probes.

Require `ownTransition` before inspecting either operand (`transitionMade.ts:24–34`). Specify how both recorded admissions survive transforms. Never serialize executable hold functions.

## 6. Smaller design

**Design recommendation.** Use one flat sequence of existing step plans with conditional participation.
Run each selected plan through its ordinary write checks and holds.
Defer only final Schema validation, retaining intermediate snapshots for contracts.
Derive `beside` from guarded sequencing after proving independence.
Fuse to one ordinary transition only where equivalence is established.
Readers unable to consume the sequence refuse by name.

**Unchecked:** I ran no probes, builds, compiler or tests. I did not independently verify SQL, bundle round trips, every transform, or the deleted probe’s measurements.
