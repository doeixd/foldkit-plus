/**
 * The one function that builds a `Transition` from Schemas. It reads, once,
 * what the step needs of them (a step holds no Schema): the check of the
 * input and of the supplied values (`checkOf`), and what the state must hold
 * for each write to go (`variantOf`). `make`, `lift`, `opaque` and
 * `Machine.each` all build through it, so no transition lacks the records;
 * it builds through `recorded`, as a trusted loader does from records it
 * already holds.
 */
import { Option, SchemaAST, type Schema } from 'effect'
import { checkOf } from './checkOf.js'
import { KEYED_ANNOTATION_KEY } from './pathSchema.js'
import type { NoSupplied, Transition } from './transitionShape.js'
import { recorded, type TransitionParts } from './transitionRecorded.js'
import { Check } from './valueCheck.js'
import { variantOf } from './variantWrite.js'
import type { WriteHolds } from './writeHolds.js'

const checkOfSchema = (schema: Option.Option<Schema.Top>): Check =>
  Option.match(schema, { onNone: () => Check.Anything(), onSome: checkOf })

/** What a keyed list's declaration carries to read where a written value holds a keyed list. */
type HoldsOf = (state: SchemaAST.AST, target: ReadonlyArray<string>) => Option.Option<WriteHolds>

/**
 * The reading a keyed list declared in `ast` carries (`Arr.keyed`'s
 * annotation), so a step holds a list written where one is declared by its
 * key; none where `ast` declares no keyed list, and then the reading is not
 * loaded at all.
 */
const keyedReading = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST>): Option.Option<HoldsOf> => {
  if (seen.has(ast)) return Option.none()
  seen.add(ast)
  const first = (asts: ReadonlyArray<SchemaAST.AST>): Option.Option<HoldsOf> =>
    asts.reduce<Option.Option<HoldsOf>>(
      (found, each) => (Option.isSome(found) ? found : keyedReading(each, seen)),
      Option.none(),
    )
  if (SchemaAST.isSuspend(ast)) return keyedReading(ast.thunk(), seen)
  if (SchemaAST.isUnion(ast)) return first(ast.types)
  if (SchemaAST.isObjects(ast)) return first(ast.propertySignatures.map(property => property.type))
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  const keyed: unknown = ast.annotations?.[KEYED_ANNOTATION_KEY]
  return typeof keyed === 'object' && keyed !== null && 'holdsOf' in keyed
    ? Option.some(keyed.holdsOf as HoldsOf)
    : first(ast.typeParameters)
}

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
  const holdsAt = Option.flatMap(state, ast =>
    Option.map(
      keyedReading(ast, new Set()),
      holdsOf => (target: ReadonlyArray<string>) => holdsOf(ast, target),
    ),
  )
  return recorded<State, Input, Emit, Supplied, InputServices>({
    ...parts,
    accepts: {
      input: checkOfSchema(parts.inputSchema),
      supplied: checkOfSchema(parts.suppliedSchema),
    },
    writes: parts.writes.map(write => ({
      ...write,
      variant: variantOf(state, write.target),
      ...Option.match(
        Option.flatMap(holdsAt, at => at(write.target)),
        { onNone: () => ({}), onSome: holds => ({ holds }) },
      ),
    })),
  })
}
