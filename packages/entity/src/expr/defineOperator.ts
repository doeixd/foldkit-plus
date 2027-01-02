/**
 * `Expr.operator`: an operator an application defines. A module apart from
 * `makeOperator`, which the kernel's own operators use at start, because a
 * primitive operator registers its MetaKit operation (`Operation.define`
 * and the validator it brings): a page whose start code builds expressions
 * and whose lazy route defines an operator keeps that code in the route's
 * chunk, as a bundler places whole modules.
 */
import { Option, Schema } from 'effect'
import type { Node } from '@doeixd/metakit'
import * as Operation from '@doeixd/metakit/operation'
import type { Expr, Predicate } from './operand.js'
import {
  makeOperator,
  type Operator,
  type OperatorDescriptor,
  type OperatorOptions,
  type ParameterOf,
  type StoredOf,
} from './operator.js'
import { registerForeign } from './primitive.js'

const adaptClaims = (claims: Node.ForeignClaims): Record<string, unknown> => {
  const inverse = claims.invertible?.inverse
  if (inverse === undefined || inverse === 'self') return claims as Record<string, unknown>
  return {
    ...claims,
    invertible: { inverse: 'descriptor' in inverse ? inverse : { descriptor: inverse } },
  }
}

/**
 * An operator, defined by what a call of it means: `definedAs` builds that
 * expression from the call's arguments, once per call, and every interpreter
 * runs it, so the operator needs no implementation anywhere. What it adds is
 * a name: a query, a guard and an invariant that mean the same thing say so,
 * and print it.
 *
 * ```ts
 * const published = Expr.operator('cms.published', {
 *   input: [Schema.Unknown],
 *   output: Schema.Boolean,
 *   definedAs: publishedAt => Expr.isNotNull(publishedAt),
 * })
 * Query.where(published(Post.fields.publishedAt))
 * ```
 *
 * Arguments are checked by their stored form: a field, expression or plain
 * value of the input's stored type, or a predicate where it takes a boolean.
 * A boolean output makes a call a predicate. `definedAs` may read only what
 * its arguments hold: a field or input it closes over instead is refused when
 * called, since nothing asking what the call reads would see it. The id is
 * namespaced (`cms.published`); `foldkit.` is reserved; `version` (default 1)
 * changes when what it means does.
 *
 * **Without `definedAs` it is primitive**: each interpreter implements it
 * (`Operators.implement` in memory), and one without an implementation
 * refuses the body by the operator's id. `nulls` (default `strict`: a null
 * argument gives null, the implementation never sees one) and `collation`
 * (`operands`: a text result carries its text arguments' shared collation;
 * `required`: it compares text itself and needs one) are a primitive
 * operator's; a defined one means its body for both.
 */
export const operator = <const In extends ReadonlyArray<Schema.Top>, Out extends Schema.Top>(
  id: string,
  options: {
    readonly input: In
    readonly output: Out
    readonly version?: number | undefined
    readonly description?: string | undefined
  } & (
    | {
        readonly definedAs: (
          ...args: { readonly [K in keyof In]: ParameterOf<In[K]> }
        ) => [StoredOf<Out>] extends [boolean] ? Predicate : Expr<StoredOf<Out>>
        readonly nulls?: undefined
        readonly collation?: undefined
        readonly claims?: undefined
      }
    | {
        readonly definedAs?: undefined
        readonly nulls?: OperatorDescriptor['nulls'] | undefined
        readonly collation?: OperatorDescriptor['collation'] | undefined
        /** Algebraic claims every implementation keeps (`@doeixd/metakit/operation`), checked by `checkOperation`. */
        readonly claims?: Node.ForeignClaims | undefined
      }
  ),
): Operator<In, Out> => {
  const made = makeOperator(id, options as OperatorOptions) as unknown as Operator<In, Out>
  const descriptor = made.descriptor
  if (Option.isNone(descriptor.definedAs)) {
    registerForeign(descriptor, () => {
      const operation = Operation.define({
        id: descriptor.id,
        version: descriptor.version,
        args: descriptor.input.map(schema => Schema.toEncoded(schema)),
        returns: Schema.toEncoded(descriptor.output),
        nulls: descriptor.nulls,
        claims: adaptClaims(descriptor.claims),
      } as Operation.Signature<
        string,
        number,
        ReadonlyArray<Schema.Top>,
        Schema.Top,
        'strict' | 'own',
        Operation.Claims<ReadonlyArray<Schema.Top>, Schema.Top>
      >)
      return {
        operation,
        op: operation.descriptor,
        // cast: `run` takes the values as a list, and may answer with a refusal, which MetaKit passes on.
        implement: run =>
          Operation.implement(operation, ((...values: ReadonlyArray<unknown>) =>
            run(values)) as never),
        table: implementations => Operation.implementations('Operators.memory', ...implementations),
      }
    })
  }
  return made
}
