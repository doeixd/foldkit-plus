import { Context, Effect, Option, Result } from 'effect'
import { expectTypeOf, test } from 'vitest'
import { Pass, Pipeline, type LowerUnsupportedError } from '@doeixd/metakit/pass'
import { Law } from '@doeixd/metakit/pass/laws'

class Store extends Context.Service<Store, { readonly has: (key: string) => boolean }>()(
  'test/Store',
) {}

const rewrite = Pass.rewrite({
  id: 'num.rewrite',
  version: 1,
  run: (n: number) => Result.succeed(n),
})
const annotate = Pass.sync({
  id: 'num.annotate',
  version: 1,
  kind: 'annotate',
  run: (n: number) => Result.succeed(Pass.annotate(n)),
})
const lower = Pass.sync({
  id: 'num.lower',
  version: 1,
  kind: 'lower',
  run: (annotated: Pass.Annotated<number>): Result.Result<string, LowerUnsupportedError> =>
    Result.succeed(String(annotated.definition)),
})
const store = Pass.effect({
  id: 'num.store',
  version: 1,
  kind: 'emit',
  run: (key: string) =>
    Effect.flatMap(Effect.service(Store), ({ has }) =>
      has(key) ? Effect.succeed(true) : Effect.fail('missing' as const),
    ),
})

test('a pass infers its types and keeps its id literal', () => {
  expectTypeOf(lower).toEqualTypeOf<
    Pass.SyncPass<Pass.Annotated<number>, string, LowerUnsupportedError, 'num.lower'>
  >()
})

test('a pipeline of synchronous passes runs synchronously and collects every error', () => {
  const pipeline = Pipeline.start(rewrite).pipe(Pipeline.andThen(annotate), Pipeline.andThen(lower))
  expectTypeOf(Pipeline.runSync(pipeline, 1)).toEqualTypeOf<
    Result.Result<string, LowerUnsupportedError>
  >()
})

test('an effectful pass makes the pipeline effectful, with its errors and services', () => {
  const pipeline = Pipeline.start(rewrite).pipe(
    Pipeline.andThen(annotate),
    Pipeline.andThen(lower),
    Pipeline.andThen(store),
  )
  expectTypeOf(Pipeline.runEffect(pipeline, 1)).toEqualTypeOf<
    Effect.Effect<boolean, LowerUnsupportedError | 'missing', Store>
  >()
  // A synchronous pass after an effectful one keeps the services.
  const after = pipeline.pipe(
    Pipeline.andThen(
      Pass.sync({ id: 'b', version: 1, kind: 'emit', run: (b: boolean) => Result.succeed(!b) }),
    ),
  )
  expectTypeOf(Pipeline.runEffect(after, 1)).toEqualTypeOf<
    Effect.Effect<boolean, LowerUnsupportedError | 'missing', Store>
  >()
  // @ts-expect-error an effectful pipeline does not run synchronously
  Pipeline.runSync(pipeline, 1)
})

test('a stage that does not fit is an error on its own line', () => {
  const annotated = Pipeline.start(rewrite).pipe(Pipeline.andThen(annotate))
  // @ts-expect-error a rewrite takes the bare definition, so it cannot run after annotating
  annotated.pipe(Pipeline.andThen(rewrite))
  // @ts-expect-error a lowering takes an annotated definition, so it cannot run before annotating
  Pipeline.start(rewrite).pipe(Pipeline.andThen(lower))
  // @ts-expect-error a pipeline takes the input of its first pass
  Pipeline.runSync(annotated, 'one')

  const text = Pass.rewrite({ id: 'text', version: 1, run: (s: string) => Result.succeed(s) })
  // @ts-expect-error the inserted pass must take and give the anchor's output type
  Pipeline.start(rewrite).pipe(Pipeline.after(rewrite, text))
})

test('a law and a witness read the pass at its own types', () => {
  Law.runs({
    pass: lower,
    cases: [{ input: Pass.annotate(1), envs: [true] }],
    reference: (input, env) => {
      expectTypeOf(input).toEqualTypeOf<Pass.Annotated<number>>()
      expectTypeOf(env).toEqualTypeOf<boolean>()
      return 'x'
    },
    execute: (tree, _env) => {
      expectTypeOf(tree).toEqualTypeOf<string>()
      return tree
    },
  })
  Law.witness({
    pass: lower,
    law: 'runs',
    check: (input, output) => {
      expectTypeOf(input).toEqualTypeOf<Pass.Annotated<number>>()
      expectTypeOf(output).toEqualTypeOf<Result.Result<string, LowerUnsupportedError>>()
      return Option.none()
    },
  })
  Law.runs({
    pass: lower,
    // @ts-expect-error a case's input is the pass's input
    cases: [{ input: 1, envs: [true] }],
    reference: () => 'x',
    execute: tree => tree,
  })
})
