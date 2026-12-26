# Probe of row 236 on the real types

**Date:** 2026-12-13. **Asked by:** W12 item 61 part (e), step one. **Row:** [236](../decisions/236.md). **Review it tests:** [second review of `#749`](./review-rfc-749-2026-12-13.md) §3.

Row 236 says a generic factory (a function `<A extends number>(payload: Schema.Codec<A>) => Transition`) can compute on its generically typed paths once four of MetaKit's types change: `Read` distributive, the accessor's fields distributive, `Eq.is` inferring its operand from the left expression, and a custom operation's inputs typed by `Read`. The review probed that on a copy of the types in which a path was a plain `Expr<Env, Read<A>>`. This probe applies the changes to the source itself and runs the whole package.

## Verdict

**The row's result holds on the real types; its list of changes does not.** With the changes below, every factory case of the review passes on the real `Path.from`, `Transition.make`, `Ord`, `Num`, `Eq` and `Operation.define`, every negative case is an error on its own line, and every existing type test and test file in `packages/metakit` still compiles. But it needs a **fifth change the model could not show**: an operator that computes its result's environment or nullness from the whole argument type (`EnvOfInput<L>`, `NullOf<L>`, `ValueOfInput<L>`, `EnvOfAll`, `NullOfAll`) defers on the accessor of a generic type, so every operator signature has to infer its operands' environment and value through `ExprInput<E, V>` instead. The real accessor is `Path<Env, Read<A>> & Fields<…>`, an intersection with a conditional type, which TypeScript treats as generic and never matches against `Expr<infer E, unknown>`; the model's path was a plain `Expr` and so never met this.

So row 236 part B is amended, not reversed: the build is about 20 source files (every operator module, `path.ts`, `operationDefine.ts`, `syntaxDual.ts`), not about four. Three concrete call sites change their inferred type (below); one is a correction, two are edge cases for the types review to decide. Check time did not move measurably under tsrs; the instantiation count could not be measured locally and is owed to CI's `tsc`.

## How it was run

- Tool: `pnpm typecheck:fast packages/metakit` (tsrs 7.1.0-rc.1), which checks `src/**`, `test/**` (all 70 `*.test-d.ts` and every `*.test.ts`) and `tsdown.config.ts`. It is a look; CI's `tsc` is the verdict.
- Source files were copied aside with their SHA-256, edited in place, and restored from the copies; the hashes were checked after the restore and `git diff -- packages/metakit/src` showed only other agents' files (`lowered*`, `seal.ts`, `stepCheck.ts`, `wholeCheck*`).
- Two probe files under `packages/metakit/test/zz-probe-236/`, deleted afterwards:
  - `factory.test-d.ts`: the review's cases written against the source. A counter over `<A extends number>` (`Ord.gte(input.value, state.value)` as the guard; `Num.add(state.value, 1)` written to a number place; `larger(payload)(input.value, state.value)` written back to the place of type `A`); `<Row extends { qty: number; sku: string }>` held in a struct (`Ord.gte($.item.qty, $.total)` assigned to `Expr<S, boolean>`), and as a transition's state (`Num.add(state.item.qty, 1)` written to a number place); `Eq.is`, `Eq.isNot`, `Eq.equals` on two paths of an unconstrained `<A>`. Negatives under `@ts-expect-error`: `Ord.gte($.item.sku, 0)`; `$.item.missing`; `Eq.is($.a, 1)` for unconstrained `A`; `Ord.gte` over `<A extends string>` and over unconstrained `<A>`; `Num.add(state.value, 1)` written to the place of type `A`; a sum over `<A extends number | undefined>` written to a number place; `Eq.is` of text with a number and of a literal outside a union on concrete paths.
  - `same.test-d.ts`: today's `Read` and `PathAccessor` copied verbatim as `ReadOld` and `PathAccessorOld`, compared with `toEqualTypeOf` against the changed real ones: `Read` on 24 shapes (number; optional, nullable and both; `Option`, optional `Option`, `Option` of an optional; `undefined`; `null`; `never`; `unknown`; `boolean`; a set and an optional set; a keyed list and an `Option` of one; a tuple; a list; a union of two structs; a literal union; `Date`; a branded number; a function; a nested struct) and `PathAccessor` on 16 (the same families, read-only and writable, plus field reads through a union of structs and through an `Option`). Then operator results at concrete call sites, pinned to today's types: `Ord.gte` and `Num.add` over plain, nullable and optional paths and over literals; `Eq.is` on a literal union and on an `Option` path with `null`; `Eq.equals` over nullable and `Option` paths; helpers typed `(each: ExprInput<never, number>) => …` and `(each: Expr<never, number>) => …`.

## The changes, exactly

The full diff as applied (`PROBE 236` marks names a build would choose properly).

**1. `Read` distributive** (`path.ts`). As the row says. `Listed` was already distributive.

```diff
-export type Read<A> = [Exclude<A, null | undefined>] extends [never]
-  ? undefined extends A
-    ? Exclude<A, undefined> | null
-    : A
-  : [Exclude<A, null | undefined>] extends [Option.Option<infer T>]
+export type Read<A> = A extends null | undefined
+  ? null
+  : A extends Option.Option<infer T>
     ? Listed<T> | null
-    : undefined extends A
-      ? Listed<Exclude<A, undefined>> | null
-      : Listed<A>
+    : Listed<A>
```

**2. The accessor's fields** (`path.ts`). Not quite the row's wording. Two things the model did not have decide the shape:

- *A union of structs.* Distributing the fields over the value turns `{ a; c: number } | { b; c: string }` into a union of two field records, so `$.u.c` becomes `PathAccessor<E, number> | PathAccessor<E, string>` instead of `PathAccessor<E, number | string>`. That broke `soundness-sql2.test.ts` (two sites) and `sql-shapes.test.ts` (one) on the first attempt. The fix: distribute only to **choose the branch** (`A`), and map the **whole** value (`Whole`), so every member of a union picks the same mapped type and the union collapses to one.
- *A parent that may be null.* Today a field of a nullable parent is `PathAccessor<Env, Parent[K] | NullIn<Parent>>`, so the parent's null goes back through `Read`. On a generic parent, `NullIn` (a conditional) and then `Read` of it never reduce to `never`, so `$.item.qty` read as `number | null` and could not be written to a number place. The fix: the accessor takes the value already read (`R`), and a field's read is `Read<Whole[K]> | (R & null)`, with the parent's null an intersection kept outside `Read`.

```diff
-/** `null` where a read of `A` may give null: a null, an absent key, or a none. */
-type NullIn<A> = null extends A ? null : undefined extends A ? null : never
-
-export type PathAccessor<Env, A, Writable extends boolean = false> = (Writable extends true
-  ? StatePath<Env, Read<A>>
-  : Path<Env, Read<A>>) &
-  AccessorFields<Env, Read<A>, Writable>
-
-type AccessorFields<Env, A, Writable extends boolean> = [NonNullable<A>] extends [
-  ((...args: never) => unknown) | ReadonlyArray<unknown> | Date,
-]
-  ? [NonNullable<A>] extends [ReadonlyArray<unknown>]
-    ? { readonly [K in keyof NonNullable<A> & `${number}`]: PathAccessor<Env, NonNullable<A>[K] | NullIn<A>, Writable> }
-    : unknown
-  : [NonNullable<A>] extends [object]
-    ? { readonly [K in Exclude<keyof NonNullable<A> & string, keyof Path<unknown, unknown>>]: PathAccessor<Env, NonNullable<A>[K] | NullIn<A>, Writable> }
-    : unknown
+export type PathAccessor<Env, A, Writable extends boolean = false> = Accessor<Env, Read<A>, Writable>
+
+/** The accessor over a value already read (`R`); a field of a parent that may be null may be null (`R & null`). */
+type Accessor<Env, R, Writable extends boolean> = (Writable extends true
+  ? StatePath<Env, R>
+  : Path<Env, R>) &
+  FieldsOf<Env, NonNullable<R>, NonNullable<R>, R & null, Writable>
+
+// Distributive in `A` so a type parameter's constraint picks the branch; the fields map `Whole`, so a union of structs keeps one accessor.
+type FieldsOf<Env, A, Whole, N, Writable extends boolean> = A extends
+  | ((...args: never) => unknown)
+  | Date
+  ? unknown
+  : A extends ReadonlyArray<unknown>
+    ? { readonly [K in keyof Whole & `${number}`]: Accessor<Env, Read<Whole[K]> | N, Writable> }
+    : A extends object
+      ? { readonly [K in Exclude<keyof Whole & string, keyof Path<unknown, unknown>>]: Accessor<Env, Read<Whole[K]> | N, Writable> }
+      : unknown
```

**3. Equality infers its operand** (`ops/eq.ts`). As the row says, with two corrections: the right operand uses `NoInferEach`, not `NoInfer` (with `NoInfer` a struct literal on the right, `Eq.is(Rec.get(…), { a: 1, b: 2 })` in `judge-review.test.ts` and `Eq.is(row.child, { n: 1 })` in `sql-struct-path-710.test.ts`, stopped matching, the failure `core.ts`'s `NoInferEach` comment already describes); and the environment goes through `EnvIn` (change 5), or the helpers of `for-fold.test.ts` (two sites) get the environment `never`.

```diff
-export const is = <
-  L extends ExprInput<never, unknown>,
-  R extends ExprInput<never, NoInfer<ValueOfInput<L>> | null>,
->(left: L, right: R): Expr<EnvOfInput<L> & EnvOfInput<R>, boolean> => …
+export const is = <E1, E2, A>(
+  left: ExprInput<E1, A>,
+  right: ExprInput<E2, NoInferEach<A> | null>,
+): Expr<EnvIn<E1> & EnvIn<E2>, boolean> => …
 (isNot the same)
-export const equals = <L extends …, R extends …>(left: L, right: R):
-  Expr<EnvOfInput<L> & EnvOfInput<R>, boolean | NullOf<L> | NullOf<R>> => …
+export const equals = <E1, E2, A, B extends NoInferEach<A> | null>(
+  left: ExprInput<E1, A>,
+  right: ExprInput<E2, B>,
+): Expr<EnvIn<E1> & EnvIn<E2>, boolean | NullIn<A> | NullIn<B>> => …
```

**4. An operation's inputs and result typed by `Read`** (`operationDefine.ts`). As the row says, for the values:

```diff
 type Inputs<Args extends ReadonlyArray<Schema.Top>> = {
   readonly [K in keyof Args]: Args[K] extends Schema.Top
-    ? ExprInput<never, Schema.Schema.Type<Args[K]> | null>
+    ? ExprInput<never, Read<Schema.Schema.Type<Args[K]>> | null>
     : never
 }
-  N extends 'strict' ? Schema.Schema.Type<R> | NullOfAll<A> : Schema.Schema.Type<R> | null
+  N extends 'strict' ? Read<Schema.Schema.Type<R>> | NullAll<A> : Read<Schema.Schema.Type<R>> | null
```

That alone makes the generic path an acceptable argument, but the call's environment, `EnvOfAll<A>`, still defers on it (change 5). The probe's variant infers one environment per argument through a second type parameter:

```diff
-  <const A extends Inputs<Args>>(...args: A): Called<A, R, N>
+  <const A extends Inputs<Args>, E extends ReadonlyArray<unknown>>(
+    ...args: A & EnvSlots<E>
+  ): Called<A, R, N, E>
+
+type EnvSlots<E extends ReadonlyArray<unknown>> = {
+  readonly [K in keyof E]: Expr<E[K], unknown> | string | number | boolean | bigint | null | object
+}
+type EnvAll<E, Acc = unknown> = E extends readonly [infer Head, ...infer Tail]
+  ? EnvAll<Tail, [Head] extends [never] ? Acc : unknown extends Acc ? Head : Acc & Head>
+  : Acc
+type NullAll<A> = A extends readonly [infer Head, ...infer Tail] ? (ValueOfInput<Head> & null) | NullAll<Tail> : never
```

It passes the factory case and every existing operation test (`operation-generic.test-d.ts`'s `toEqualTypeOf` pins included), and breaks one site: `syntaxDual.ts:78`, "This overload signature is not compatible with its implementation signature". `syntaxDual.ts` keeps its own copy of the input and result types (`OpArgInput`, `OpResult`, built on `EnvOfAll`/`NullOfAll`), a second definition of what an operation takes. The build should share one definition between them; the intersection rest parameter is a probe device, not the recommended design (below).

**5. New: operators infer environment and value per operand** (`ops/core.ts`, every operator module). Probed on `Ord.lt`, `lte`, `gt`, `gte` and `Num.add`:

```diff
+export type EnvIn<E> = [E] extends [never] ? unknown : E
+export type NullIn<V> = V & null
-export const gte = <L extends NullableNumber, R extends NullableNumber>(left: L, right: R):
-  Expr<EnvOfInput<L> & EnvOfInput<R>, boolean | NullOf<L> | NullOf<R>> => …
+export const gte = <E1, E2, L extends number | null, R extends number | null>(
+  left: ExprInput<E1, L>,
+  right: ExprInput<E2, R>,
+): Expr<EnvIn<E1> & EnvIn<E2>, boolean | NullIn<L> | NullIn<R>> => …
```

Why each piece is this shape:

- *The environment by inference.* `EnvOfInput<L>` is `L extends Expr<infer E, unknown> ? E : unknown`. With `L` an accessor of a generic type it is deferred, and a deferred conditional with `infer` is never a target anything is assignable to, so `when: ({ state, input }) => Ord.gte(input.value, state.value)` fails with "`TransitionEnv<…>` is not assignable to `EnvOfInput<PathAccessor<…, A, false>>`". Inferring `E1` from `ExprInput<E1, L>` reads the environment off the `Path` member of the intersection, which inference does structurally.
- *Nullness by intersection, not a conditional.* TypeScript gives a distributive conditional over a parameter the constraint `F<constraint>`, **except when that is `never`**: then it falls back to the union of both branches. So `L extends null ? null : never` over `L extends number` has the constraint `null`, never `never`, and `Num.add(state.value, 1)` cannot be written to a number place. `L & null` works instead: an intersection's constraint is the intersection of its members' constraints, `number & null` is `never`, and `never` is assignable everywhere. Nullness then also passes `<A extends number | undefined>` through as `null`, which N4 wants.
- *`EnvIn`.* A literal operand gives no candidate for `E1`, which TypeScript fills with `unknown`; an `ExprInput<never, number>` operand gives `never`. Today both give `unknown` through `EnvOfInput`'s distribution over `Expr<never, X> | X`, and helpers in `for-fold.test.ts` evaluate such results with a concrete environment, so `EnvIn` maps `never` to `unknown`. See "Call sites that change".

This is the fifth change, and the largest: `EnvOfInput` appears 302 times across 18 source files (`ops/arr.ts` 27, `ops/opt.ts` 23, `ops/set.ts` 14, `ops/str.ts` 10, `ops/num.ts` 8, `ops/arrIndex.ts` 6, `exprTerms.ts` 6, and `bool`, `divRem`, `ord`, `time`, `exprMatch`, `relation`, `arrKeyed`, `mulScaled`, `fnTypes`, `eq`, `core`), `NullOf` 153 times and `ValueOfInput` 63. Every operator a factory body may call needs it; one left in the old form is a function a generic factory cannot call. Sibling operators must change together: `pick([Ord.lt, Ord.lte, Ord.gt, Ord.gte])(…)` in `checker-precision.test.ts` stopped being callable while only `gte` had the new signature, and was callable again once all four did.

## What broke, by stage

Counts exclude errors in other agents' files in flight during the probe (`seal.ts`, `stepCheck.ts`, `wholeCheckForms.ts`, `written-incremental.test.ts`), which came and went independently of these changes. The baseline with the probe files present was 12 errors, all in `factory.test-d.ts` (the cases failing today, as the review found).

| Stage | Package errors outside the probe | Factory cases |
|---|---|---|
| 1. `Read` distributive | 1: `soundness-footprints6.test.ts:286` (a mixed union, below). The 24 `Read` shapes equal today's. | `Ord.gte` accepts the generic paths; the guard still fails on its environment. |
| 2a. Fields distributive over the value (the row's wording) | 3 more: `soundness-sql2.test.ts:260, 265`, `sql-shapes.test.ts:1296` (union of structs). `PathAccessor<_, any>` differs. | `$.item.qty` exists, but reads `number \| Read<NullIn<Read<Row>>>`. |
| 2b. Fields choose by `A`, map `Whole`; parent null as `R & null` | Back to 1. All 16 accessor shapes equal today's except `any`. | `$.item.qty` reads as a number. |
| 3. Equality infers its operand | 4 more: `for-fold.test.ts:235, 290` (environment `never`), `judge-review.test.ts:243`, `sql-struct-path-710.test.ts:93` (`NoInfer` on a union). With `EnvIn` and `NoInferEach`: 0 more. | `Eq.is`, `isNot`, `equals` on an unconstrained parameter pass. |
| 5. Operators infer per operand (`Ord`, `Num.add`) | 0 once all four `Ord` operators changed together. | The guard, and the sum written to a number place, pass. |
| 4. Operations typed by `Read`, environment per argument | 1 more: `syntaxDual.ts:78`. | `larger(payload)(input.value, state.value)` written back passes. |

At the end: every positive case passes and every negative is an error on its line (no unused `@ts-expect-error`), the 70 existing type-test files and every test file compile, and the remaining errors are `syntaxDual.ts:78`, `soundness-footprints6.test.ts:286`, and the two pins in `same.test-d.ts` that record the call sites below.

## Call sites that change

Row 236 says a concrete call site whose inferred type changes would change the decision. Three were found, each a narrow shape:

1. **`Read` of a union that mixes an `Option` with a non-`Option` member.** `x: Schema.Union([PlainSome, Schema.Option(Schema.String)])` reads today as the whole union, `{ _tag: 'Some'; value: number } | Option<string>`; distributively it reads `{ _tag: 'Some'; value: number } | string | null`. The new type is the true one: `readAt` (`pathStore.ts`) unwraps any value that `Option.isOption` accepts, per value, so the `Option<string>` member is never what a path gives back. The one site is a fixture, `soundness-footprints6.test.ts:286`, which builds a literal with `Expr.fromNode<unknown, typeof State.Type.x>`; typed `Path.Read<typeof State.Type.x>`, it is right. This is a correction, not a regression.
2. **`PathAccessor<Env, any>`** has today a numeric index of fields (`any` passes the array test), and has no fields after the change (a distributive conditional over `any` gives the union of its branches, and `unknown` absorbs it). Nothing in the package uses an accessor of `any`. The types review can keep it so, or add an `any` guard.
3. **An operator over a pure `Expr<never, X>` operand** gives an expression whose environment is `unknown`, where today it is `never`. `EnvIn` cannot tell `Expr<never, X>` from `ExprInput<never, X>`, which today gives `unknown`. Writing `EnvIn<E> = E` instead keeps `Expr<never, X>` and changes `ExprInput<never, X>` to `never`, which breaks `for-fold.test.ts`'s helpers. Both of today's answers are approximations: an operand of type `ExprInput<never, X>` may read anything, and `unknown` says it reads nothing. The types review should pick one rule on purpose.

Every other pinned result was unchanged: `Ord.gte` and `Num.add` over plain, nullable and optional paths and literals, `Eq.is` on a literal union (`Eq.is(r.k, 'c')` still an error), `Eq.equals` over nullable and `Option` paths, and `larger(Qty)($.q, 7)`, `larger(Qty)($.q, null)` and `pair(Qty, Schema.String)($.q, $.name)` in `operation-generic.test-d.ts`.

One change of meaning is not a broken site: an operation declared over an `Option` Schema now takes and gives the `Option`'s read (`X | null`), as a path over that Schema does, where today it takes the `Option` value itself. No existing operation is declared over an `Option`, so nothing broke; the build's changelog says it.

## Check time and instantiations

- tsrs wall time for `packages/metakit`, five runs each: with the changes 3.1, 3.1, 2.8, 2.7, 2.6 s; restored 4.2, 2.7, 2.9, 3.0, 2.7 s. No difference beyond noise. The machine was shared with other agents, so this is a look, not a measurement.
- tsrs prints `Instantiations: 0` and `Check time: 0.002s` under `--extendedDiagnostics` (its statistics do not cover checking), so §4.3's 10% rule on W5's integer language **could not be measured locally**, and agents may not run `tsc`. It is owed to the build: CI's `tsc --extendedDiagnostics` on the language's file, before and after, in the build's first CI run.
- What could cost: change 5 adds two inferred type parameters per operator call, which inference handles cheaply, and removes three conditional evaluations (`EnvOfInput`, `NullOf` twice). Change 2 adds one `Read` per field level. Neither suggests a large swing, but it is unmeasured.

## Where `tsc` must confirm

Each passing case leans on checker behaviour that tsrs ports from TypeScript 7 and that `tsc` 7.0.2 in CI might not share:

- the constraint of a distributive conditional over a parameter, and its fallback when that constraint is `never` (changes 1, 2 and 5);
- property lookup on a mapped type over `keyof` a generic `Whole`, resolved through `Whole`'s constraint (`$.item.qty`, change 2);
- an intersection's constraint as the intersection of its members' constraints (`R & null`, `L & null`);
- inference of `E1` through `ExprInput<E1, L>` from an intersection argument, and of `E` through `A & EnvSlots<E>` (changes 4 and 5).

The build's first CI run, with the factory cases in `test/generic-factory.test-d.ts`, is the verdict on each.

## Recommended design for the types review

1. **`Read`:** distributive, as in change 1. Accept the mixed-union reading as a correction and retype the one fixture.
2. **The accessor:** `Accessor<Env, R, W>` over the value already read, its fields from `FieldsOf`: distributive in `A` to choose the branch, mapping `Whole`, with a parent's null carried as `R & null` outside `Read`. Decide `any` (none in use).
3. **One shape for every operator:** each operand is `ExprInput<E_i, V_i>` with `E_i` and `V_i` inferred; the result's environment is the intersection of `EnvIn<E_i>`; a null-strict result's null is `V_i & null`; a constraint on an operand is a constraint on `V_i` (`V extends number | null`). `EnvOfInput`, `NullOf`, `ValueOfInput`, `EnvOfAll` and `NullOfAll` then leave the operator signatures (they may stay for other readers). Equality is this shape with `A` from the left and `NoInferEach<A> | null` on the right, which is the row's change 3 as a case of the rule. Decide the `Expr<never, X>` rule (call site 3) once, in `EnvIn`.
4. **Operations:** inputs and result typed by `Read` of the Schemas' types, as the row says, and the call's environment inferred per argument. The probe's intersection rest parameter works but is a device, and it breaks `syntaxDual.ts`'s overloads; the review should pick a form that `dual` can share (for instance a mapped tuple `{ [K in keyof Args]: ExprInput<E[K], V[K]> }` with `E` and `V` inferred, if `tsc` infers both), and `syntaxDual.ts` should take its input and result types from `operationDefine.ts` instead of a copy.
5. **Order and gate:** change 5 first (it is mechanical and changes no concrete type except call site 3), then 1, 2, 3 and 4, each with `same.test-d.ts`-style pins of today's results; the factory cases and their negatives as `test/generic-factory.test-d.ts` (item 61 part (b)); the instantiation count from CI's `tsc`.

**Amend row 236:** part B gains change 5 and the accessor shape of change 2; "Breaks" grows from about four files to every operator module plus `path.ts`, `operationDefine.ts` and `syntaxDual.ts`; part C's probe has run, with the three call sites above and the instantiation count still owed. Row 204 part B stands for nothing found here: no part of the result failed on the real definitions; one part (change 5) needs more work than the row said.
