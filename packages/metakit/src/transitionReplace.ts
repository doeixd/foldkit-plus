/**
 * `Transition.replace`: a write of a struct, or of one variant of a union of
 * structs, whole, from an expression per field. Changing the variant a
 * union holds is such a write (`docs/semantics.md`, "Writing under a union").
 */
import { Option, SchemaAST, type Schema } from 'effect'
import type { DiscriminantKey } from './build.js'
import * as Node from './node.js'
import { storedBeside } from './ops/writtenBeside.js'
import { wrap, type ExprInput } from './ops/core.js'
import { membersDroppingChecks } from './absenceShape.js'
import { makeOp } from './ops/recMake.js'
import { fieldArgs, isGiven } from './recordFields.js'
import * as Path from './path.js'
import type { StatePath } from './path.js'
import {
  targetOf,
  type NoSupplied,
  type TransitionEnv,
  type WriteEquation,
} from './transitionShape.js'

/**
 * The fields `replace` takes for a value of `M`: an expression per field,
 * each as a path reads it, the discriminant left out (the member's Schema
 * gives it), and an optional key optional.
 */
export type ReplaceFields<Env, M, Disc extends PropertyKey = never> = {
  readonly [K in keyof M as K extends Disc ? never : K]: ExprInput<Env, NoInfer<Path.Read<M[K]>>>
}

/** Nothing more to ask of a member that reads as what the target holds does; else what the target holds. */
type Replaces<M, V> = [Path.Read<M>] extends [Path.Read<NonNullable<V>>]
  ? unknown
  : { readonly Type: NonNullable<V> }

const literalOf = (ast: SchemaAST.AST): Option.Option<unknown> =>
  SchemaAST.isLiteral(ast) && !SchemaAST.isOptional(ast) ? Option.some(ast.literal) : Option.none()

/**
 * `target` := the value of `member` whose fields are `fields`, each an
 * expression over the state before the step. `member` is the struct
 * `target` holds, or one member of the union of structs it holds; a field
 * the member declares as a literal (the tag) is its literal, and an optional
 * key not given is left out. The old value's fields are gone: nothing is
 * kept from what the target held. Throws where `member` is not one of
 * `target`'s Schema, where a field the member requires is not given, or
 * where one it does not declare is.
 */
export const replace = <State, Input, V, M, Supplied = NoSupplied>(
  target: StatePath<TransitionEnv<State, Input, Supplied>, V>,
  member: Schema.Top & { readonly Type: M } & Replaces<M, V>,
  fields: ReplaceFields<TransitionEnv<State, Input, Supplied>, M, DiscriminantKey<NonNullable<V>>>,
): WriteEquation<State, Input, V, Supplied> => {
  const at = targetOf(target, 'replace')
  const where = Path.format(at)
  const held = Option.getOrThrowWith(
    Path.astOf(target),
    () => new Error(`[metakit] Transition.replace: "${where}" has no Schema to replace a value of`),
  )
  if (Option.isSome(Path.optionInner(held))) {
    throw new Error(
      `[metakit] Transition.replace: "${where}" holds an Option; replace the value it holds with Transition.set`,
    )
  }
  const ast = member.ast
  if (!membersDroppingChecks(held).includes(ast) || !SchemaAST.isObjects(ast)) {
    throw new Error(
      `[metakit] Transition.replace: the Schema given is not ${membersDroppingChecks(held).length > 1 ? 'a member of the union' : 'the struct'} "${where}" holds; pass that Schema itself`,
    )
  }
  return {
    _tag: 'WriteEquation',
    target: at,
    value: wrap(recordOf('Transition.replace', where, ast, fields)),
  }
}

/**
 * The `rec.make` term of a value of the struct `member` whose fields are
 * `fields` (`replace`'s), `where` naming its place for a throw.
 */
export const recordOf = (
  caller: string,
  where: string,
  member: SchemaAST.Objects,
  fields: object,
): Node.Node => {
  const given = fields as Readonly<Record<string, unknown>>
  const declared = new Set<string>()
  const entries: Array<readonly [string, Node.Node]> = []
  const leftOut: Array<string> = []
  for (const property of member.propertySignatures) {
    if (typeof property.name !== 'string') continue
    const name = property.name
    declared.add(name)
    const value: Option.Option<Node.Node> = isGiven(given, name, property.type)
      ? Option.some(
          storedBeside(
            Option.some(property.type),
            given[name] as ExprInput<never, unknown>,
            caller,
          ),
        )
      : Option.map(literalOf(property.type), literal => Node.Lit({ value: literal }))
    if (Option.isNone(value)) {
      if (!SchemaAST.isOptional(property.type))
        throw new Error(`[metakit] ${caller}: the value of "${where}" needs its "${name}"`)
    }
    // As `Rec.make`: a declared field given nothing is listed, and given no value.
    if (Option.isSome(value)) entries.push([name, value.value])
    else leftOut.push(name)
  }
  const extra = Object.keys(given).find(name => !declared.has(name))
  if (extra !== undefined) {
    throw new Error(`[metakit] ${caller}: "${extra}" is not a field of the value "${where}" takes`)
  }
  return Node.Call({ op: makeOp, args: fieldArgs(entries, leftOut) })
}
