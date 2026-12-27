/**
 * What reads a place by its Schema, handed to the readers of a term when a path or a value is first
 * read by one. They ask for it (`keptSchemas.ts`) and do not import it, so a page that steps a loaded
 * transition, whose paths carry no Schema, holds no reader of one.
 */
import { Option } from 'effect'
import { type PlaceReaders, setPlaceReaders } from './keptSchemas.js'
import { declaresNothing } from './declaresNothing.js'
import { elementAstOfList, itemPlace } from './listElement.js'
import { nodeListAst } from './nodeListAst.js'
import { partsMoveAsHeld } from './heldAlike.js'
import { formOf } from './pathSchema.js'
import { movesAsHeld, openedGuideOf, readGuideOf } from './placeGuide.js'
import { fieldPlace, inOption, leavesOut } from './placeParts.js'
import { choosesMember, readTextOf } from './readText.js'

const readers: PlaceReaders = {
  readTextOf,
  choosesMember,
  readGuideOf,
  openedGuideOf,
  movesAsHeld,
  partsMoveAsHeld,
  inOption,
  declaresNothing,
  fieldPlace,
  leavesOut,
  itemPlace,
  elementRefusesOption: list =>
    Option.exists(elementAstOfList(list), element => formOf(element) === 'value'),
  elementPlace: (list, index) =>
    Option.flatMap(nodeListAst(list), ast => elementAstOfList(ast, index)),
}

/** Called before anything is read by a Schema. */
export const withPlaceReaders = (): void => setPlaceReaders(readers)
