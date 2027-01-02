/** `placeGuideRead.ts` in a process that has Effect: a value a term read is read again by the guide of a place written as data. */
import { Result, type SchemaAST } from 'effect'
import { guideAgainOf, saysAlike } from './guideOnce.js'
import { readsAgainAs } from './keptSchemas.js'
import { inOption } from './placeParts.js'
import { toLogicalValue } from './logicalDomain.js'
import { effectOption } from './loweredOption.js'
import { isRefusal } from './nodeOps.js'
import { same } from './nodeText.js'
import type { Guided, PlacedBy, PlaceGuide } from './logicalGuide.js'
import { guideReader } from './placeGuideRead.js'
import { isArray, isPlainObject } from './platform.js'

/** The guide a `value.as` follows: how a value of the domain is read again, and the entry it stands at. */
interface AsPlace {
  readonly guide: PlaceGuide<never>
  readonly at: number
}

/** Whether an operand is a guide at all; what is in one is the decoder's to check, and composition writes it whole. */
export const isAsPlace = (place: unknown): place is AsPlace =>
  isPlainObject(place) &&
  isArray(place.guide) &&
  typeof place.at === 'number' &&
  place.at in place.guide

const reads = { toLogicalValue, isRefusal, same, optionOf: (value: unknown) => effectOption(value) }
const again = /* @__PURE__ */ guideReader(reads, 'again')
const asHeld = /* @__PURE__ */ guideReader(reads, 'stillHeld')

/** Whether the entry `at` of a guide written as `guide` reads as a place of `to` is read again. */
const readsAlike =
  (guide: PlaceGuide<never>) =>
  (at: Guided['at'], to: SchemaAST.AST): boolean => {
    if (typeof at !== 'number' || at > guide.length) return false
    const placed: PlacedBy<never> = { guide, at: at === guide.length ? 'any' : at }
    return Result.match(guideAgainOf(inOption(to)), {
      onFailure: () => false,
      onSuccess: again => saysAlike(placed, again),
    })
  }

const following =
  (reader: typeof again) =>
  (placed: PlacedBy<never>): Guided => {
    const guided = reader(placed)
    readsAgainAs.set(guided.guide, readsAlike(placed.guide))
    return guided
  }

/** The guide of a value read once already, whose Options are opened or whole. */
export const guidedBy = /* @__PURE__ */ following(again)

/** The guide of a value still as it is held, whose Options are whole. */
export const guidedHeld = /* @__PURE__ */ following(asHeld)
