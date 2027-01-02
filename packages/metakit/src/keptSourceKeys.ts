/**
 * The one declaration of a `Kept` source's row keys, read off its Schema when a
 * pipeline is built: a source that declares no rows, or lists whose `Key.by`
 * declarations differ, is refused there. `keptKeyOrder.ts` orders keys by it.
 */
import { Option, SchemaAST } from 'effect'
import { membersDroppingChecks } from './absenceShape.js'
import { keyedInfoOf } from './collectionOrigin.js'
import type { StructuredKey } from './keySelection.js'
import type { KeptSource } from './keptMakePipeline.js'
import { rowAstOfList } from './listElement.js'
import { heldAs } from './pathSchemaLists.js'

export const NO_ROWS = '[metakit] Kept: the source declares no list of rows'

/** The `Key.by` declaration a source's rows are keyed by; none for a list keyed by one field, or a plain array. */
export const sourceKeys = ({ ast }: KeptSource): StructuredKey | undefined => {
  if (Option.isNone(rowAstOfList(ast))) throw new TypeError(NO_ROWS)
  // A path reads a keyed list as a list that stands for its declaration (`heldAs`).
  const lists = membersDroppingChecks(ast).filter(
    member => SchemaAST.isArrays(member) || SchemaAST.isDeclaration(member),
  )
  const declared = lists.map(list => keyedInfoOf(heldAs(list))?.structured)
  if (declared.some(other => other !== declared[0])) {
    throw new TypeError(
      '[metakit] Kept: the source is one of several lists whose `Key.by` declarations differ, so no ' +
        'one order ties their rows; declare the source as one of them',
    )
  }
  return declared[0]
}
