/**
 * A transition written for a page, loaded there and assembled beside Schemas:
 * its own, where it is the transition it was made as, or wider ones, where the
 * definition still owes what they do not say. Small steps of both, for the
 * agreement of every reader (`small-agreement.test.ts`).
 */
import { Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import { Effect, Option, Result, Schema } from 'effect'
import type { SmallStep } from './smallMachines.js'

/** `transition` as a page loads it, or none where it has no form a page could load. */
export const loadedFrom = async <S, I, E, P>(
  transition: Transition.Transition<S, I, E, P>,
): Promise<Option.Option<Transition.Transition<S, I, E, P>>> => {
  const written = await Effect.runPromise(
    Effect.result(Artifact.encodeLoadable(transition, { profile: Language.safeIntK3 })),
  )
  return Result.isFailure(written)
    ? Option.none()
    : Result.getSuccess(
        Interpreter.load(JSON.parse(JSON.stringify(written.success)), Object.values(coreOps)),
      )
}

/** `transition` loaded and assembled beside the Schemas it was made of, with its `ensures`, which no page is sent. */
export const besideItsOwn = async <S, I, E, P>(
  transition: Transition.Transition<S, I, E, P>,
): Promise<Option.Option<Transition.Transition<S, I, E, P>>> =>
  Option.map(await loadedFrom(transition), loaded =>
    Transition.assemble<S, I, E, P>({
      ...loaded,
      stateSchema: transition.stateSchema,
      inputSchema: transition.inputSchema,
      suppliedSchema: transition.suppliedSchema,
      ensures: transition.ensures,
    }),
  )

/** Each of `steps` that a page can load, loaded and assembled beside its own Schemas. */
export const loadedBesideOwn = async (
  steps: ReadonlyArray<SmallStep>,
): Promise<ReadonlyArray<SmallStep>> =>
  (
    await Promise.all(
      steps.map(small =>
        small.use(async (transition, typed): Promise<ReadonlyArray<SmallStep>> =>
          Option.match(await besideItsOwn(transition), {
            onNone: () => [],
            onSome: again => [
              { ...small, label: `${small.label}, loaded`, use: use => use(again, typed) },
            ],
          }),
        ),
      ),
    )
  ).flat()

type Held = { readonly a?: unknown }
type Given = { readonly v?: unknown }
const isHeld = (value: unknown): value is Held =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !Option.isOption(value)

/** A field's Schema, one that admits more, and a value of the first. */
const wider: ReadonlyArray<{
  readonly label: string
  readonly narrow: Schema.Codec<unknown>
  readonly wide: Schema.Codec<unknown>
  readonly literal: unknown
}> = [
  { label: 'Int under Number', narrow: Schema.Int, wide: Schema.Number, literal: 1 },
  {
    label: 'String under NullOr(String)',
    narrow: Schema.String,
    wide: Schema.NullOr(Schema.String),
    literal: 'x',
  },
  {
    label: 'NullOr(Int) under NullOr(Number)',
    narrow: Schema.NullOr(Schema.Int),
    wide: Schema.NullOr(Schema.Number),
    literal: 1,
  },
]

/** Small steps loaded and assembled beside a state Schema that admits more than the one they were made of. */
export const loadedBesideWider = async (): Promise<ReadonlyArray<SmallStep>> => {
  const out: Array<SmallStep> = []
  for (const { label, narrow, wide, literal } of wider) {
    const state: Schema.Codec<Held> = Schema.Struct({ a: narrow })
    const stateSchema: Schema.Codec<Held> = Schema.Struct({ a: wide })
    const given: Schema.Codec<Given> = Schema.Struct({ v: narrow })
    const input: Schema.Codec<Given> = Schema.Struct({ v: wide })
    const writes = {
      'a := null': Transition.make({
        state,
        input: given,
        apply: $ => [Transition.set($.state.a, null)],
      }),
      'a := a literal': Transition.make({
        state,
        input: given,
        apply: $ => [Transition.set($.state.a, literal)],
      }),
      'a := input.v': Transition.make({
        state,
        input: given,
        apply: $ => [Transition.set($.state.a, $.input.v)],
      }),
    }
    for (const [write, transition] of Object.entries(writes)) {
      const loaded = Option.getOrThrow(await loadedFrom(transition))
      const again = Transition.assemble({
        ...loaded,
        stateSchema: Option.some(stateSchema),
        inputSchema: Option.some(input),
      })
      out.push({
        label: `{ a: ${label} } ${write}`,
        size: 1,
        nested: false,
        field: { label, schema: wide, size: 1, kind: label, forms: [], literal },
        sqlite: true,
        stateSchema,
        inputSchema: input,
        use: use =>
          use(again, {
            state: stateSchema,
            input,
            isState: isHeld,
            isInput: Schema.is(input),
            owed: { state, input: given },
          }),
      })
    }
  }
  return out
}
