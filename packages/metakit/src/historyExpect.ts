/**
 * Constructors for authored step expectations (`History.Expect`).
 */
import { Option, SchemaAST } from 'effect'
import type { Expr, PathAccessor } from './path.js'
import type { TransitionPostEnv, TransitionPostPaths } from './transitionShape.js'
import type { AnyMachine, Outcome } from './historyTypes.js'
import type { WhyPattern, WhyWire } from './historyWire.js'
import { WhyWire as WhyWireSchema } from './historyWire.js'

/** A predicate builder resolved by `author` against the arm's `{ state, input, supplied, next }` paths. */
export type PostPredicateBuilder<State, Input, Supplied> = (
  paths: TransitionPostPaths<State, Input, Supplied>,
) => Expr<TransitionPostEnv<State, Input, Supplied>, boolean | null>

/** A state invariant builder resolved by `author` against `state` paths. */
export type StatePredicateBuilder<State> = (
  state: PathAccessor<State, State>,
) => Expr<State, boolean | null>

/** Expectation input accepted by `AuthorBuilder.send` and `sendRaw`. */
export type ExpectSpec<State, Input, Supplied, Emit> =
  | { readonly _tag: 'Exact'; readonly outcome: Outcome<AnyMachine> }
  | {
      readonly _tag: 'AdmittedSpec'
      readonly predicates: ReadonlyArray<PostPredicateBuilder<State, Input, Supplied>>
      readonly emitted: Option.Option<ReadonlyArray<Emit>>
    }
  | { readonly _tag: 'Refused'; readonly pattern: WhyPattern }

type WhyCaseLike = (typeof WhyWireSchema.cases)[keyof typeof WhyWireSchema.cases]

const normalizePattern = (input: WhyPattern | WhyWire['_tag'] | WhyCaseLike): WhyPattern => {
  if (typeof input === 'string') return { _tag: input }
  if ('fields' in input) {
    const tagAst = input.fields._tag.ast
    const literal = SchemaAST.isLiteral(tagAst) ? tagAst.literal : undefined
    return { _tag: literal as WhyWire['_tag'] }
  }
  return input
}

/** Expect an exact outcome (writes + emitted records, or exact refusal fields). */
export const exact = <M extends AnyMachine>(
  outcome: Outcome<M>,
): { readonly _tag: 'Exact'; readonly outcome: Outcome<AnyMachine> } => ({
  _tag: 'Exact',
  outcome: outcome as Outcome<AnyMachine>,
})

/** Expect an admitted step satisfying every predicate (and optional exact emitted records). */
export const admitted = <State, Input, Supplied, Emit = never>(
  ...args:
    | ReadonlyArray<PostPredicateBuilder<State, Input, Supplied>>
    | readonly [
        {
          readonly predicates?: ReadonlyArray<PostPredicateBuilder<State, Input, Supplied>>
          readonly emitted?: ReadonlyArray<Emit>
        },
      ]
): ExpectSpec<State, Input, Supplied, Emit> => {
  if (args.length === 1 && typeof args[0] === 'object' && args[0] !== null) {
    const opts = args[0]
    return {
      _tag: 'AdmittedSpec',
      predicates: opts.predicates ?? [],
      emitted: Option.fromUndefinedOr(opts.emitted),
    }
  }
  return {
    _tag: 'AdmittedSpec',
    predicates: args as ReadonlyArray<PostPredicateBuilder<State, Input, Supplied>>,
    emitted: Option.none(),
  }
}

/** Expect a refused step matching a `WhyWire` tag, `WhyWire.cases.*` schema, or field pattern. */
export const refused = (
  pattern: WhyPattern | WhyWire['_tag'] | WhyCaseLike,
): { readonly _tag: 'Refused'; readonly pattern: WhyPattern } => ({
  _tag: 'Refused',
  pattern: normalizePattern(pattern),
})
