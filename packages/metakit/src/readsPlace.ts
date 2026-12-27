/**
 * Whether a read ends by giving what its place's own read gives. One place is
 * read in three ways: by its Schema, which gives exactly the fields declared
 * and null for one that holds nothing; as it is held; and converted with no
 * Schema (`logicalWalk.ts`). A checker or a prover that knows a place by one
 * value asks here before it says that value of another read of the place, and
 * before it says that a write of the read stores what the place holds.
 */
import { Option, SchemaAST } from 'effect'
import {
  conversionOf,
  declaresFields,
  endsOf,
  fillsIn,
  keptLogically,
  opensOnce,
  readsLogically,
} from './logicalSchema.js'
import type { PathNode } from './node.js'
import { formOf } from './pathSchema.js'
import { readTextOf, SCALARS } from './readText.js'
import { walkSchema } from './schemaInside.js'

/** Whether `read` gives a value by its Schema, which is of the logical domain. */
export const readsBySchema = ({ ast, forms }: PathNode): boolean =>
  Option.isSome(ast) && forms.terminal === 'declared'

/** Whether every value `ast` admits, its own Option opened, is one that a read that converts nothing gives as the read by `ast` does. */
const heldReadsAlike = (ast: SchemaAST.AST): boolean =>
  walkSchema(endsOf(ast), part => {
    const given = conversionOf(part)
    return given.value !== 'kept' || declaresFields(part) ? undefined : given.inside
  }) === 'all'

/** Whether a read that converts gives back each value `ast` admits, its own Option opened, as it is held. */
const heldAlike = (ast: SchemaAST.AST): boolean =>
  walkSchema(endsOf(ast), part => {
    const given = conversionOf(part)
    return given.value === 'kept' ? given.inside : undefined
  }) === 'all'

/** How a value is read once an Option at the place itself is opened: which one it stands in, `positions` says. */
const openedText = (ast: SchemaAST.AST): string => {
  const [end, ...others] = endsOf(ast).filter(part => readTextOf(part) !== SCALARS)
  if (end === undefined) return SCALARS
  return others.length === 0 ? readTextOf(end) : readTextOf(ast)
}

/**
 * Whether `path` reads by a Schema that reads as `declared` does; none where it reads by no
 * Schema. A rule on what an Option holds reads by the Schema of that, and the position opens it.
 */
const bySchema = ({ ast, forms }: PathNode, declared: SchemaAST.AST): Option.Option<boolean> =>
  forms.terminal === 'declared'
    ? Option.map(ast, own => own === declared || openedText(own) === openedText(declared))
    : Option.none()

/** Whether `path`, which reaches a place of `declared`, ends as the read of that place by `declared` does. */
export const endsAsPlace = (path: PathNode, declared: SchemaAST.AST): boolean =>
  Option.getOrElse(bySchema(path, declared), () =>
    path.forms.terminal === 'logical'
      ? keptLogically(declared)
      : opensOnce(declared) && heldReadsAlike(declared),
  )

/**
 * Whether an operator that asks nothing of a value's inside (whether it is null, how many a
 * list holds) answers of `path`, which reaches a place of `declared`, as it does of the place's
 * own read. Then only a refusal could tell the reads apart: a read with no Schema that converts
 * nothing refuses nothing, and one by a Schema unlike the place's may.
 */
export const outsideAsPlace = (path: PathNode, declared: SchemaAST.AST): boolean =>
  opensOnce(declared) &&
  (path.forms.terminal === 'logical'
    ? readsLogically(declared)
    : Option.getOrElse(bySchema(path, declared), () => true))

/**
 * Whether a write of what `path` gives stores the value its place of `declared`
 * holds. A read by its Schema stores that value, and so does one that converts
 * nothing. One that converts stores what it made: `[Option.some(null)]` is
 * `[null]` by either read, and only the first is stored as it was.
 */
export const storesAsPlace = (path: PathNode, declared: SchemaAST.AST): boolean =>
  Option.getOrElse(
    bySchema(path, declared),
    () => path.forms.terminal === 'declared' || (opensOnce(declared) && heldAlike(declared)),
  )

/** Whether a place of `ast` never stores an `Option`: every read of one takes it alike. */
export const neverOption = (ast: SchemaAST.AST): boolean => formOf(ast) !== 'option'

/**
 * Whether a read with no Schema, which `converts` or not, gives of a value written to a place
 * of `ast` the value written. A write leaves out a key it was given null for, and makes an
 * `Option` or a set of what the place declares as one, which only a conversion takes back.
 */
export const givesWritten = (ast: SchemaAST.AST, converts: boolean): boolean =>
  walkSchema(endsOf(ast), part => {
    if (SchemaAST.isUnknown(part) || SchemaAST.isAny(part)) return []
    const given = conversionOf(part)
    return given.value === 'unknown' || (given.value === 'changed' && !converts) || fillsIn(part)
      ? undefined
      : given.inside
  }) === 'all'
