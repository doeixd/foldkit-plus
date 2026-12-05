/**
 * The one function that builds a `Transition`. It reads, once, what the step
 * needs of the Schemas (rule 5 of W12 item 41: a step holds no Schema): the
 * check of the input and of the supplied values (`checkOf`), and what the
 * state must hold for each write to go (`variantOf`). `make`, `lift`,
 * `opaque` and `Machine.each` all build through it, so no transition lacks
 * the records.
 */
import { Option, Pipeable, type Schema } from 'effect'
import { checkOf } from './checkOf.js'
import * as Path from './path.js'
import type {
  EmitSpec,
  NoSupplied,
  Transition,
  TransitionEnv,
  TransitionPostEnv,
  WriteEquation,
} from './transitionShape.js'
import type { Expr as ExprType } from './path.js'
import { Check } from './valueCheck.js'
import { variantOf } from './variantWrite.js'

/** Shared prototype giving every `Transition` Effect `Pipeable` and `Inspectable` support. */
const transitionProto = /*#__PURE__*/ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  toJSON(this: {
    readonly writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }>
    readonly emits: ReadonlyArray<{ readonly tag: string }>
  }) {
    return {
      _id: 'metakit/Transition',
      writes: this.writes.map(w => Path.format(w.target)),
      emits: this.emits.map(e => e.tag),
    }
  },
  toString(this: { readonly writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }> }) {
    return `Transition(${this.writes.map(w => Path.format(w.target)).join(', ')})`
  },
  [Symbol.for('nodejs.util.inspect.custom')](this: {
    readonly writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }>
  }) {
    return `Transition(${this.writes.map(w => Path.format(w.target)).join(', ')})`
  },
}))()

/** What a `Transition` is made of, before `assemble` records what its step reads of the Schemas. */
export interface TransitionParts<State, Input, Supplied = NoSupplied, InputServices = unknown> {
  readonly stateSchema: Option.Option<Schema.Codec<State, unknown, unknown, unknown>>
  readonly inputSchema: Option.Option<Schema.Codec<Input, unknown, InputServices, InputServices>>
  readonly suppliedSchema: Option.Option<Schema.Codec<Supplied, unknown, unknown, unknown>>
  readonly when: ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>
  readonly writes: ReadonlyArray<WriteEquation<State, Input, unknown, Supplied>>
  readonly emits: ReadonlyArray<EmitSpec>
  readonly ensures: Option.Option<
    ExprType<TransitionPostEnv<State, Input, Supplied>, boolean | null>
  >
}

const checkOfSchema = (schema: Option.Option<Schema.Top>): Check =>
  Option.match(schema, { onNone: () => Check.Anything(), onSome: checkOf })

/**
 * A `Transition` of `parts`, with `accepts` (what its input and supplied
 * values must be, from their Schemas; anything where one has none) and each
 * write's `variant` (from the state Schema; nothing to check where it has
 * none). The step reads these records and no Schema.
 */
export const assemble = <
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
>(
  parts: TransitionParts<State, Input, Supplied, InputServices>,
): Transition<State, Input, Emit, Supplied, InputServices> => {
  const state = Option.map(parts.stateSchema, schema => schema.ast)
  return Object.assign(
    Object.create(transitionProto) as Transition<State, Input, Emit, Supplied, InputServices>,
    {
      _tag: 'Transition' as const,
      ...parts,
      accepts: {
        input: checkOfSchema(parts.inputSchema),
        supplied: checkOfSchema(parts.suppliedSchema),
      },
      writes: Object.freeze(
        parts.writes.map(write => ({ ...write, variant: variantOf(state, write.target) })),
      ),
    },
  )
}
