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
import { KEYED_ANNOTATION_KEY, setListOf } from './pathSchema.js'
import type { NoSupplied, Transition } from './transitionShape.js'
import { recorded, type TransitionParts } from './transitionRecorded.js'
import { Check } from './valueCheck.js'
import { variantOf } from './variantWrite.js'
import type { WriteHolds } from './writeHolds.js'

const checkOfSchema = (schema: Option.Option<Schema.Top>): Check =>
  Option.match(schema, { onNone: () => Check.Anything(), onSome: checkOf })

/** What a keyed list or declared set carries to read where a written value holds one. */
type HoldsOf = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
  prior?: WriteHolds,
) => Option.Option<WriteHolds>

/**
 * The readings declared in `ast` (`Arr.keyed`'s and `Sets.of`'s annotations),
 * so a step holds written lists/sets without loading either module where the
 * state declares none. Refuses a raw `Schema.ReadonlySet` or `Schema.HashSet`.
 */
const keyedReading = (
  ast: SchemaAST.AST,
  seen: Set<SchemaAST.AST>,
  setOut: { holdsOf?: HoldsOf },
): Option.Option<HoldsOf> => {
  if (seen.has(ast)) return Option.none()
  seen.add(ast)
  const first = (asts: ReadonlyArray<SchemaAST.AST>): Option.Option<HoldsOf> =>
    asts.reduce<Option.Option<HoldsOf>>((found, each) => {
      const next = keyedReading(each, seen, setOut)
      return Option.isSome(found) ? found : next
    }, Option.none())
  if (SchemaAST.isSuspend(ast)) return keyedReading(ast.thunk(), seen, setOut)
  if (SchemaAST.isUnion(ast)) return first(ast.types)
  if (SchemaAST.isObjects(ast)) return first(ast.propertySignatures.map(property => property.type))
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  const set = setListOf(ast)
  if (Option.isSome(set)) setOut.holdsOf ??= set.value.holdsOf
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
  const setOut: { holdsOf?: HoldsOf } = {}
  const keyed = Option.flatMap(state, ast => keyedReading(ast, new Set(), setOut))
  return recorded<State, Input, Emit, Supplied, InputServices>({
    ...parts,
    accepts: {
      input: checkOfSchema(parts.inputSchema),
      supplied: checkOfSchema(parts.suppliedSchema),
    },
    writes: parts.writes.map(write => {
      let holds: Option.Option<WriteHolds> = Option.none()
      if (Option.isSome(state)) {
        if (Option.isSome(keyed)) holds = keyed.value(state.value, write.target)
        if (setOut.holdsOf !== undefined) {
          holds = setOut.holdsOf(
            state.value,
            write.target,
            Option.isSome(holds) ? holds.value : undefined,
          )
        }
      }
      return {
        ...write,
        variant: variantOf(state, write.target),
        ...(Option.isSome(holds) ? { holds: holds.value } : {}),
      }
    }),
  })
}
