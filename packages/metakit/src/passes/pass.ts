/**
 * A lowering pass: a name, a phase and a `run` function. A `SyncPass` returns
 * a `Result` and costs no Effect runtime; an `EffectPass` returns an `Effect`.
 * A pass carries no law, evaluator or generator: the laws that hold a pass to
 * the reference live in `@doeixd/metakit/pass/laws` and name it by value.
 */
import { type Effect, Result } from 'effect'
import type { PassMeta } from './error.js'

/** The phase a pass belongs to, in pipeline order. */
export type PassKind = 'rewrite' | 'annotate' | 'lower' | 'target-rewrite' | 'emit'

/** A pass that runs synchronously and returns a `Result`. */
export interface SyncPass<in In, out Out, out E = never, Id extends string = string> {
  readonly _tag: 'SyncPass'
  readonly meta: PassMeta<Id>
  readonly kind: PassKind
  readonly run: (input: In) => Result.Result<Out, E>
  /** Facts this pass reads; included in `Target.identity` so bumping a fact invalidates cached outputs. */
  readonly facts?: ReadonlyArray<PassMeta>
  /** Set where `lift` made the pass: what it lifts. */
  readonly lifting?: Lifting
}

/** A pass that returns an `Effect`, for one that asks a service (a decider, a store). */
export interface EffectPass<
  in In,
  out Out,
  out E = never,
  out R = never,
  Id extends string = string,
> {
  readonly _tag: 'EffectPass'
  readonly meta: PassMeta<Id>
  readonly kind: PassKind
  readonly run: (input: In) => Effect.Effect<Out, E, R>
  /** Facts this pass reads; included in `Target.identity` so bumping a fact invalidates cached outputs. */
  readonly facts?: ReadonlyArray<PassMeta>
  /** Never set on an effectful pass; here so a trace reads a stage's lifting without telling the two apart. */
  readonly lifting?: Lifting
}

/** A synchronous or an effectful pass. */
export type Pass<In, Out, E = never, R = never, Id extends string = string> =
  | SyncPass<In, Out, E, Id>
  | EffectPass<In, Out, E, R, Id>

/**
 * Something every lowering of a definition reads the same way (where it holds
 * Options and keyed lists, which nodes may refuse): `of` works it out from the
 * definition. An annotated definition works each fact out once, when first asked.
 */
export interface Fact<in Def, out A> {
  readonly meta: PassMeta
  readonly of: (definition: Def) => A
}

/** A fact of a definition. */
export const fact = <Def, A>(spec: {
  readonly id: string
  readonly version: number
  readonly of: (definition: Def) => A
}): Fact<Def, A> => ({ meta: { id: spec.id, version: spec.version }, of: spec.of })

const AnnotatedId: unique symbol = Symbol.for('@doeixd/metakit/pass/Annotated')

/**
 * A definition that went through the annotate phase. A rewrite takes the bare
 * definition and a lowering takes this, so a pipeline that rewrites after
 * annotating, or lowers before it, does not type-check, and no fact is read
 * of a definition a later rewrite changes.
 */
export interface Annotated<Def> {
  readonly [AnnotatedId]: true
  readonly definition: Def
  /** `fact` of the definition: worked out on the first call, the same value after. */
  readonly fact: <A>(fact: Fact<Def, A>) => A
}

/** `definition` as annotated, for an annotate pass to return. */
export const annotate = <Def>(definition: Def): Annotated<Def> => {
  const known = new Map<Fact<Def, unknown>, unknown>()
  return {
    [AnnotatedId]: true,
    definition,
    fact: <A>(fact: Fact<Def, A>): A => {
      if (known.has(fact)) {
        // cast: `known` holds, under each fact, the value that fact's `of` gave
        return known.get(fact) as A
      }
      const value = fact.of(definition)
      known.set(fact, value)
      return value
    },
  }
}

interface Spec<Id extends string> {
  readonly id: Id
  readonly version: number
  readonly kind: PassKind
  readonly facts?: ReadonlyArray<PassMeta>
}

/** A synchronous pass. */
export const sync = <In, Out, E = never, const Id extends string = string>(
  spec: Spec<Id> & { readonly run: (input: In) => Result.Result<Out, E> },
): SyncPass<In, Out, E, Id> => ({
  _tag: 'SyncPass',
  meta: { id: spec.id, version: spec.version },
  kind: spec.kind,
  run: spec.run,
  ...(spec.facts !== undefined ? { facts: spec.facts } : {}),
})

/** An effectful pass. */
export const effect = <In, Out, E = never, R = never, const Id extends string = string>(
  spec: Spec<Id> & { readonly run: (input: In) => Effect.Effect<Out, E, R> },
): EffectPass<In, Out, E, R, Id> => ({
  _tag: 'EffectPass',
  meta: { id: spec.id, version: spec.version },
  kind: spec.kind,
  run: spec.run,
  ...(spec.facts !== undefined ? { facts: spec.facts } : {}),
})

/** What a lifted rewrite stands for: the pass it runs over each term, and the terms of a definition. */
export interface Lifting {
  readonly pass: Pass<never, unknown, unknown, unknown>
  readonly terms: (definition: unknown) => ReadonlyArray<unknown>
}

/**
 * `from`, a rewrite of one term, lifted to a rewrite of the definitions that
 * hold terms: `rewrite` runs it over each term `terms` reads, keeping `from`'s
 * name and version so a pipeline's identity names it. `Law.trace` finds the
 * lifted stage by `from` and checks the witness on each term's input and output.
 */
export const lift = <Def, T>(spec: {
  readonly from: SyncPass<T, T, never>
  readonly terms: (definition: Def) => ReadonlyArray<T>
  readonly rewrite: (definition: Def) => Def
}): SyncPass<Def, Def, never> => {
  return {
    ...rewrite<Def>({ ...spec.from.meta, rewrite: spec.rewrite }),
    lifting: {
      pass: spec.from,
      // cast: `trace` reads terms only of a stage this pass ran, whose input and output are definitions
      terms: spec.terms as Lifting['terms'],
    },
  }
}

/**
 * A rewrite: a pass from a definition to one of the same type that cannot
 * fail. It must change no answer: hold it to `Law.same`
 * (`@doeixd/metakit/pass/laws`) over generated terms. Bump `version` when
 * what it writes changes, since a stored statement is keyed by it.
 */
export const rewrite = <T, const Id extends string = string>(spec: {
  readonly id: Id
  readonly version: number
  readonly rewrite: (input: T) => T
}): SyncPass<T, T, never, Id> =>
  sync({
    id: spec.id,
    version: spec.version,
    kind: 'rewrite',
    run: input => Result.succeed(spec.rewrite(input)),
  })
