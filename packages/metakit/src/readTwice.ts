/**
 * What a value read by one Schema and then by another is read by at once. A
 * read by a Schema gives exactly the fields that Schema declares, so the
 * second of two may leave out what the first gave, or look for a field the
 * first left out. A term put where a read was has one Schema to read by.
 */
import { Option, SchemaAST } from 'effect'
import { endsOf } from './logicalSchema.js'
import { keyedListOf } from './pathSchemaLists.js'
import { formOf } from './pathSchema.js'
import { inOption } from './placeParts.js'
import { every, find } from './platform.js'
import { readTextOf, SCALARS } from './readText.js'
import { unwrapSuspend } from './schemaAdmits.js'

/** Which of the two, reading alone, gives what the two give in turn. */
interface ReadTwice {
  readonly first: boolean
  readonly second: boolean
}

const EITHER: ReadTwice = { first: true, second: true }
const NEITHER: ReadTwice = { first: false, second: false }

/** Whether a Schema declares nothing of a value: what is read by it is passed on as it is. */
const saysNothing = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast)

/** The one Schema of a record or a list `ast` holds, whatever absence stands beside it; none where there are several. */
const objectOf = (ast: SchemaAST.AST): SchemaAST.AST | undefined => {
  const objects = endsOf(unwrapSuspend(ast)).filter(member => readTextOf(member) !== SCALARS)
  if (objects.length !== 1) return undefined
  const one = unwrapSuspend(objects[0]!)
  return Option.match(keyedListOf(one), { onNone: () => one, onSome: ({ list }) => list })
}

/** What reading by `first` and then by `second` gives, as one read. */
export const readTwice = (
  first: SchemaAST.AST,
  second: SchemaAST.AST,
  asked: ReadonlyArray<readonly [SchemaAST.AST, SchemaAST.AST]> = [],
): ReadTwice => {
  if (first === second || readTextOf(first) === readTextOf(second)) return EITHER
  // What a Schema that says nothing passed on may be an Option, which is opened where the second declares one.
  if (saysNothing(inOption(first)) && formOf(second) === 'option') return NEITHER
  // What holds no object reads as itself.
  if (readTextOf(second) === SCALARS) return { first: true, second: false }
  const a = objectOf(first)
  const b = objectOf(second)
  if (b !== undefined && saysNothing(b)) return { first: true, second: false }
  if (a === undefined || b === undefined) return NEITHER
  // Read by the second alone it would be read rightly, and then stored as if its own place declared what the second does.
  if (saysNothing(a)) return NEITHER
  // Two Schemas that hold themselves are asked of again as they are being asked: no difference was found on the way.
  if (asked.some(([one, other]) => one === a && other === b)) return EITHER
  const next = [...asked, [a, b] as const]
  const both = (parts: ReadonlyArray<ReadTwice>, sameParts: boolean): ReadTwice => ({
    first: sameParts && every(parts, part => part.first),
    second: every(parts, part => part.second),
  })
  if (SchemaAST.isObjects(a) && SchemaAST.isObjects(b)) {
    if (a.indexSignatures.length > 0 || b.indexSignatures.length > 0) return NEITHER
    const parts: Array<ReadTwice> = []
    for (const { name, type } of b.propertySignatures) {
      const own = find(a.propertySignatures, field => field.name === name)
      if (own === undefined) return NEITHER
      parts.push(readTwice(own.type, type, next))
    }
    return both(parts, a.propertySignatures.length === b.propertySignatures.length)
  }
  if (SchemaAST.isArrays(a) && SchemaAST.isArrays(b)) {
    if (a.elements.length !== b.elements.length || a.rest.length !== b.rest.length) return NEITHER
    const own = [...a.elements, ...a.rest]
    return both(
      [...b.elements, ...b.rest].map((element, at) => readTwice(own[at]!, element, next)),
      true,
    )
  }
  return NEITHER
}
