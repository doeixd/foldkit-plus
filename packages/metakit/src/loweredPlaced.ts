/**
 * How a page reads what a declared place holds, and what a write moves from one
 * place to another: by the place's guide, as `placeReading.ts` does it in the
 * process that has the Schema. Which places are read alike is known when the
 * page is compiled (`compileGiven.ts`); what a value holds is asked here.
 */
import { directMember } from './loweredMember.js'
import {
  entryOf,
  isPlace,
  type Guided,
  insideOption,
  type PlacedBy,
  stoodAt,
} from './logicalGuide.js'
import type { EnvReads } from './loweredCopy.js'
import { read, readTerm, same, tableRows, type SetsRead, withTextRead } from './loweredBase.js'
import { reader } from './loweredLogical.js'
import { effectOption, readsSomeAsNothing, optionOf, SOME_OF_NOTHING } from './loweredOption.js'
import { isRefusal, Refusal } from './loweredRefusal.js'
import { sets } from './loweredSets.js'
import { heldPlace } from './heldPlace.js'
import type { ChoiceReads } from './placeChoice.js'
import { guideReader } from './placeGuideRead.js'
import {
  every,
  isArray,
  isPlainObject,
  listOf,
  protoOf,
  setFromRows,
  setProto,
} from './platform.js'
import { directShape } from './plainOption.js'
import { isTable } from './loweredTable.js'
import { made, readsAsHeld } from './stateCopyMarks.js'
import type { TestAsData } from './valueAdmits.js'

/** A page may hold an Option as plain data, which is one only where its place declares one. */
const reads: ChoiceReads = {
  toLogicalValue: reader.toLogicalValue,
  isRefusal,
  // A part no Schema describes is read as it is held, so a set may stand in what is compared.
  same: (left, right) => same(left, right, sets),
  optionOf: value => optionOf(value),
}
export const guidedBy = /* @__PURE__ */ guideReader(reads)
const guidedAgain = /* @__PURE__ */ guideReader(reads, 'again')
const guidedHeld = /* @__PURE__ */ guideReader(reads, 'stillHeld')

/**
 * `value.as`: a value a term read, read again as a place declares it. Where a write takes it to a
 * place read alike (`stored`), an Option in it is given as it is held, as evaluation gives it.
 */
export const readAgain = (value: unknown, guide: PlacedBy<TestAsData>): unknown =>
  readGuided(value, guidedAgain(guide), undefined)

/**
 * `readAgain` of a value still as it is held, for a write that stores it at a place read alike: the
 * parts the place declares, each as it is held, as evaluation gives them (`ops/enteredAs.ts`). Where
 * the two places hold a part otherwise the value `read` is given for it, unless that loses a `Some`.
 */
export const heldAgain = (
  value: unknown,
  guide: PlacedBy<TestAsData>,
  ...read: ReadonlyArray<unknown>
): unknown => {
  const followed = guidedHeld(guide)
  const given = readGuided(value, followed, undefined)
  const held =
    typeof value === 'object' && value !== null
      ? withTextRead(value, undefined, heldPlace(followed))
      : given
  if (read.length === 0) return held
  if (readsSomeAsNothing(held)) throw new Refusal('unsupported', 'path', SOME_OF_NOTHING)
  return readAgain(read[0], guide)
}

const readBy = (
  value: unknown,
  guide: PlacedBy<TestAsData>,
  reads: EnvReads | undefined,
  leaves?: () => void,
): unknown =>
  // What a scalar place holds in nearly every read.
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? read(value)
    : readGuided(value, guidedBy(guide), reads, leaves)

const readGuided = (
  value: unknown,
  guide: Guided,
  reads: EnvReads | undefined,
  leaves?: () => void,
): unknown => {
  const result = reader.toLogicalValue(value, 'path', {
    allowNonFinite: true,
    shape: reads?.shape,
    guide,
    leaves,
  })
  if (isRefusal(result)) throw result
  return result
}

/** What a place, its Option opened, holds as a value of a term, to every depth. */
export const readPlaced = (
  value: unknown,
  guide: PlacedBy<TestAsData>,
  reads?: EnvReads,
): unknown => readBy(value, guide, reads)

/**
 * `value`, or null where a term reads it as nothing: for a test of whether there is one, which
 * evaluation answers of a record or a list with no look inside (`placeReading.ts` `enter`).
 */
export const present = (value: unknown, guide: PlacedBy<TestAsData>, reads?: EnvReads): unknown =>
  typeof value === 'object' && value !== null
    ? presentAt(value, guidedBy(guide), reads, false)
    : readBy(value, guide, reads)

const presentAt = (
  value: object,
  guide: Guided,
  reads: EnvReads | undefined,
  isChosen: boolean,
): unknown => {
  const entry = entryOf(guide)
  const shape = reads?.shape ?? directShape
  if (entry?.choose !== undefined) {
    const at = entry.choose(value, shape)
    if (typeof at === 'string') throw new Refusal('unsupported', 'path', at)
    return presentAt(value, stoodAt(guide, at), reads, true)
  }
  const option = entry?.option === undefined ? effectOption(value, shape) : optionOf(value, shape)
  if (option !== undefined) {
    if (option.read !== 'some' || entry?.option === undefined)
      return readGuided(value, guide, reads)
    const inside = insideOption(guide)
    return typeof option.held === 'object' && option.held !== null
      ? presentAt(option.held, inside, reads, false)
      : readGuided(option.held, inside, reads)
  }
  const isHeld =
    protoOf(value) === setProto
      ? entry?.each !== undefined
      : (entry?.child !== undefined || (entry?.whole === true && isChosen)) &&
        (entry.admits === undefined
          ? isArray(value) || isPlainObject(value) || isTable(value)
          : entry.admits(value, shape))
  return isHeld ? value : readGuided(value, guide, reads)
}

/** Whether a term reads every part of `value` as it is held. A set is asked only where the page is handed `sets`. */
const asHeld = (value: unknown, sets: SetsRead | undefined): boolean =>
  readsAsHeld(
    value,
    {
      rows: tableRows,
      inOrder: members => {
        if (sets === undefined) return false
        const list = sets.list(setFromRows(listOf(members)))
        return list.length === members.length && every(list, (each, at) => each === members[at])
      },
    },
    directShape,
  )

/**
 * The place a value goes to as it is held: one read as its own is, one read otherwise that holds its
 * parts so, or one that declares nothing of it, which is given a set as its list.
 */
type HeldFor = 'alike' | 'apart' | 'passed'

/**
 * A value moved between places that hold it alike, each part as it is held but for its text and its
 * zeros; undefined where it is not to be stored so.
 */
const asHeldWhole = (
  value: unknown,
  guide: PlacedBy<TestAsData>,
  reads: EnvReads | undefined,
  sets: SetsRead | undefined,
  asItIs: HeldFor | undefined,
): unknown => {
  if (asItIs === undefined || typeof value !== 'object' || value === null) return undefined
  const followed = guidedBy(guide)
  if (asItIs === 'alike' && entryOf(followed)?.whole === true)
    return readTerm(value, sets, reads?.shape)
  let all = asItIs === 'alike' && made.has(value)
  const read = readGuided(value, followed, reads, () => {
    all = false
  })
  if (typeof read !== 'object' || read === null) return undefined
  // Under a Schema that says nothing a set is given as its list.
  if (protoOf(value) === setProto && (asItIs === 'passed' || !readsMembers(value, followed, reads)))
    return read
  // As in Reading.forPlace, a complete read and canonical text and zeros leave nothing to project.
  if (all && asHeld(value, undefined)) return value
  return withTextRead(value, reads?.shape, heldPlace(followed))
}

const readsMembers = (value: object, guide: Guided, reads: EnvReads | undefined): boolean => {
  const entry = entryOf(guide)
  if (entry?.choose === undefined) return entry?.each !== undefined
  const at = entry.choose(value, reads?.shape ?? directShape)
  return typeof at !== 'string' && readsMembers(value, stoodAt(guide, at), reads)
}

/** What a write is given of a value moved to a place read as its own is: the value as it is held, where a term reads all of it so. */
export const moved = (
  value: unknown,
  guide: PlacedBy<TestAsData>,
  reads?: EnvReads,
  sets?: SetsRead,
  asItIs?: HeldFor,
): unknown =>
  asHeldWhole(value, guide, reads, sets, asItIs) ??
  (value !== undefined && asHeld(value, sets) ? value : readBy(value, guide, reads))

/** `moved` between places that choose one of several members: a value that holds more than its member declares is read, so the plan cannot take it for another. */
export const movedWhole = (
  value: unknown,
  guide: PlacedBy<TestAsData>,
  reads?: EnvReads,
  sets?: SetsRead,
  asItIs?: HeldFor,
): unknown => {
  if (
    asItIs === 'alike' &&
    typeof value === 'object' &&
    value !== null &&
    made.has(value) &&
    isArray(value) &&
    guide.at !== 'any'
  ) {
    const list = guide.guide[guide.at]
    if (
      isPlace(list, 'List') &&
      list.elements.length === 0 &&
      list.after.length === 0 &&
      list.rest !== null
    ) {
      const direct = directMember({ guide: guide.guide, at: list.rest })
      if (
        direct !== undefined &&
        every(value, row => typeof row === 'object' && row !== null && direct(row) >= 0) &&
        asHeld(value, undefined)
      )
        return value
    }
  }
  const held = asHeldWhole(value, guide, reads, sets, asItIs)
  if (held !== undefined) return held
  let all = true
  const read = readBy(value, guide, reads, () => {
    all = false
  })
  return all && value !== undefined && asHeld(value, sets) ? value : read
}
