# Soundness pass: policy and authorization (first)

- **Date:** 2026-12-11
- **Commit read:** `9d0563a98` (working tree; other agents were editing source meanwhile, none of it in the files below)
- **Reviewer:** Claude
- **Kind:** soundness review (`docs/design/metakit/reviews.md`)
- **Area:** `src/policy.ts`, `policyMake.ts`, `policyRun.ts`, `policyChecks.ts`, `can.ts`, `guardExplain.ts`, `guardExplainReadings.ts`, `guardExplainRedact.ts`
- **Probes:** `packages/metakit/.rsound-policy/` (`gen.ts`, `probe-1-can-partial.ts` … `probe-10-principal-union.ts`)
- **Cases:** about 2.6 million (see "What held")
- **Result:** **1 High**, 2 Medium

The provers' round 2 already covered `Policy.checkConsistent` and `Policy.checkImplication` over null conditions, so this pass did not replay it. Probe 9 asks both checks only about shapes the conformance sweep does not draw.

Some claims in the brief have nothing in the code to test. `@doeixd/metakit/policy` has no composition of policies (no and, or or not over policies), no per-field policies, no default rule and no "missing policy" case. A policy is `make`, `allow`, `can` and the two checks over one rule chosen by identity. `Policy.allow` is `evalResult(rule) === true` (`policyRun.ts:22-25`), so it agrees with the reference evaluator by construction. Probe 2 confirms this on 1.37 million cases.

## Highs

### H1. `Transition.explain` shows raw text at a `Schema.Redacted` path: in the verdict's refusal, and in a part whose term is not a path

- **Claim:** `guardExplain.ts:331-332` says: "Values at `Schema.Redacted` paths and Effect `Redacted` values are replaced with `{ _tag: 'Redacted' }`." `test/wire-security.test.ts` (the H5 / P1 case) extends this to a raw string at a `Schema.Redacted` path: "A raw string sitting at a Schema.Redacted path is also scrubbed to { _tag: 'Redacted' }".
- **Minimal counterexample** (`probe-5-explain-targeted.ts`):
  ```ts
  const State = Schema.Struct({
    api: Schema.Redacted(Schema.String),
    maybe: Schema.NullOr(Schema.Redacted(Schema.String)),
  })
  const T = Transition.make({ state: State, input: Schema.Struct({ guess: Schema.String }),
    when: ({ state }) => Expr.match(Opt.getOrElse(state.maybe, 'none'), { a: true }, false),
    apply: () => [] })
  Transition.explain(T, { state: { api: 'S3CRET_A', maybe: 'S3CRET_M' }, input: { guess: 'g' } })
  ```
  The result has `parts[0].value = Option.some('S3CRET_M')`, while its read `['state','maybe']` is scrubbed. Without the `otherwise` arm, the verdict is also `False` with the witness `Refusal { reason: 'unmatched', detail: 'no case names "S3CRET_M"' }`. `Expr.match(state.api, { a: true })` is a match directly on the path. Its part is scrubbed, but the verdict's witness says `no case names "S3CRET_A"`. `Expr.when(Opt.getOrElse(state.maybe, 'x'), …)` puts the secret in the part as the condition's value. All four cases are clean when the state holds `Redacted.make(...)` values: `formatValue` of a `Redacted` prints `"<redacted>"`, and `scrubValue` catches a live `Redacted`. The leak is therefore confined to raw text at a Redacted path. The code claims to handle exactly that case, and it is what a caller passes when it holds a state it has not decoded.
- **Cause:**
  1. `guardExplain.ts:165-169, 179`: a part's value is scrubbed against an AST only where the part's term is a `Path`. A `Match.on` or `If.cond` that is a call (`null.coalesce` here) gets `Option.none()` as its AST, so the raw text passes through.
  2. `guardExplain.ts:342` (and `:315` for `Expr.explain`) returns `judgeNode`'s verdict unscrubbed. Its witness is a `Node.Refusal` whose `detail` embeds the matched value via `formatValue(target)` (`ops/eval.ts:78-82`). `scrubValue` returns any refusal as it is (`guardExplainRedact.ts:359`).
- **Recommended fix:** When a part reads any place whose AST is Redacted, redact its value unless the value is a boolean, null or a refusal. A non-path term that reads a secret then shows no derived text either. Rebuild the verdict's witness (and any refusal among the parts' values) with a value-free `detail` whenever a read under it is Redacted. Alternatively, stop `unmatched` from embedding the value at all: `matchArm` could name its kind (`no case names this text`), since `Transition.refusal` already keeps it off the wire. Add the four cases above to `wire-security.test.ts`.

## Medium

- **M1. A label on a clause that branches on state reports which branch state chose.** `PublicRefusal` (`guardExplain.ts:79-90`) "never carries any value read from `state`". The design lets a label report input fields of a clause that depends on state (`guardExplain.ts:385-386`). With `Transition.label(Expr.when(state.vip, { then: input.a > 0, else: input.b > 0 }), 'amount')` and input `{ a: 0, b: 0 }`, `Transition.refusal` reports field `["a"]` when `vip` is true and `["b"]` when it is false (`probe-8-label-branch.ts`). Labelling is the author's opt-in, so this is not counted as a High. Still, the label's doc should say that the fields reported under a label may depend on state. The alternative is to report, under a label, every input field the labelled clause reads, whatever branch was taken.
- **M2. A complete environment with an absent optional key gives `Unknown`.** `Policy.can`, `Transition.can`, `Transition.refusal` (`outcome: 'unknown'`) and `Machine.affordances` (`pending`) all treat an absent `Schema.optionalKey` field as "not known" (the `PartialEnv` reading), even when the environment is complete. This holds where the term reads the field through `null.coalesce`: `-(row.o ?? 1) >= 0.5` gives "missing environment: row.o". It also holds where the term reads only the list holding rows that lack the key: `arr.count(state.items) > -1`, where no row of `items` holds its optional `hidden`, is `Unknown` while the step succeeds. Nothing is decided wrongly; this costs completeness only. It was 18% of the complete environments in probe 3 and 5,165 rules on complete environments in probe 1. A caller cannot say "this is the whole environment". Consider a `complete` flag, or read an optional key a complete slice lacks as absent.

## What held

Every probe compares against the reference evaluator (`Expr.evalResult`) or against `Transition.step`/`Machine.dispatch` on the environment the partial one was cut from.

- **`Policy.can` on partial environments, the conformance generator's policies** (`probe-1`, seed 20261211, 300 policies × their admitted environments × 4 rules × 6 cuts): 765,816 cases, 429,164 decided. The cuts were the full environment, row only, principal only, random row fields dropped, and principal fields and `p.q` dropped. 0 decided verdicts disagreed with `Policy.allow`.
- **`Policy.allow` and `Policy.can` on new shapes** (`probe-2`, seeds 1, 7 and 99; 1,960 policies of 4 rules, 49,000 admitted environments, 7 cuts each): 1,372,000 cases, 592,608 decided, 0 disagreements. `allow` equalled `evalResult === true` on every rule (30,766 refused rules and 8,327 null rules among them: none allowed). The shapes were a keyed list (any pinned by the principal's id, any by a literal key, every, count, an optional field in rows), a `Sets.of` set on both sides, a tagged union read by `matchTags`, `NullOr` text, `Schema.Option` on both sides, an `optionalKey`, a nullable integer divisor that refuses, and `Expr.when`. Values included NUL, lone surrogates, a combining sequence, `-0`, `NaN`, `±Infinity` and integers at and past 2^53.
- **Principals of several kinds** (`probe-10`): a `NullOr(Union(User, Service))` principal read by `matchTags`, and partial principals that give only `_tag`. 79,776 cases, 39,706 decided, 0 disagreements.
- **`Transition.can` against `Transition.step`** (`probe-3`, seeds 3 and 4, 260 transitions): 83,200 steps. On the full environment, a step that succeeds was never `False`, and a step refused on the guard was never `True`. A `False` carried a refusal witness exactly where the step refused `GuardRefused` (15,185 of them). 140,534 decided partial verdicts agreed with the step. `Transition.refusal`'s outcome agreed with the step wherever it was not `unknown` (M2).
- **Arms as placed** (`probe-7`, seeds 21 and 22, 160 child machines): `Machine.intent(arm).can` against `Machine.dispatch`, with the arm plain, under `lift` + `compose`, under `each` (with a key present and a key absent), and inside `Machine.states`. That gave 57,600 comparisons, all decided, with 0 disagreements. `Machine.affordances` on state alone, over 7,680 cases: no `available` arm was refused on the guard for any input, and no `disabled` arm succeeded for any input. These are guard claims. `can` does not check the input Schema, and its doc does not say it does.
- **`Transition.refusal` names no state** (`probe-6`, seeds 11 and 12, 600 guards, 192,000 steps, 130,510 refusals in 4,183 groups of one input over 40 states). The guards mixed input and state reads under `not`, `and`, `or`, `when` and `match`, with rows over input and state lists pinned by input or by state keys, and parts that refuse. Within a group, the unlabelled report (fields and reasons) was the same for every state refused, with 0 exceptions. Probe 3 checked the same over its 1,985 groups and found 0. No report carried a state place or value.
- **`Transition.explain` redaction with decoded values** (`probe-4`, seeds 5 and 6, 550 guards, 33,000 explanations of full, state-only and input-only environments). Secrets sat at `Redacted`, `NullOr(Redacted)`, `Option(Redacted)`, `optionalKey(Redacted)`, in keyed rows read by a pinned `any`, in a tagged-union member and in a nested struct. A deep scan of the verdict, parts, reads and refusal details found no live `Redacted` and no secret text. `Transition.refusal` on the same environments carried none either. Raw text at those paths was clean in this generated run too, because its guards held no `match` or `when` on a non-path term over a secret. H1 is the targeted case.
- **The synchronous checks on new shapes** (`probe-9`, seeds 31 and 32, 2,400 policies, 300 admitted environments each). `checkImplication` answered `True` 282 times, and no environment allowed `From` and denied `To`. `checkConsistent` answered `False` 302 times, and no environment allowed the rule.
- **Rule identity:** `ruleOf` (`policyMake.ts:92-99`, `member.ts`) checks `Object.hasOwn` and identity, so a rule of another policy or a non-rule value with a rule's name is refused.
