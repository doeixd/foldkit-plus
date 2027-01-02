/**
 * The guide a compiled read with no Schema of its own opens a page's plain
 * Options by (`logicalGuide.ts`), written from the Schema of the place it
 * lands in. A key is resolved as a typed read of that key resolves it
 * (`resolvePlace`), so the two say the same of one place. What the Schema does
 * not settle is written `'undecided'`: the page refuses a plain Option there
 * by name and reads every other value.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner } from '../absenceShape.js'
import { declaredAt, isPlainStringIndex } from '../indexSignatures.js'
import type { Guide, GuideEntry, Guided, GuideRef } from '../logicalGuide.js'
import { optionAmbiguity } from '../optionAmbiguity.js'
import { oneOfAsts, readerAst, resolvePlace } from '../pathSchema.js'
import { flatUnion } from '../schemaUnion.js'
import { setElementOf } from '../setElement.js'
import { tagsOfStructs } from '../variantTags.js'
import { isEndless, declaresOption, type Places } from './heldAsts.js'

/** A Schema whose Suspends give a new Schema each time has no last entry; past this many the rest is undecided. */
const ENTRIES = 512

type Writable = { -readonly [K in keyof GuideEntry]: GuideEntry[K] }

/** The guide of a value one of `leaf` describes, the Option at the place itself already opened; none where nothing inside declares one. */
export const logicalGuideOf = (leaf: Places): Option.Option<Guided> => {
  const guide: Array<Writable> = []
  const numbers = new Map<SchemaAST.AST, number>()
  const known = new Map<string, number>()
  const numberOf = (ast: SchemaAST.AST): number => {
    const held = numbers.get(ast)
    if (held !== undefined) return held
    numbers.set(ast, numbers.size)
    return numbers.size - 1
  }

  const refOf = (types: Places): GuideRef => {
    if (types.length === 0 || !declaresOption(types)) return null
    const members = types.flatMap(flatUnion)
    if (optionAmbiguity(members) !== undefined || guide.length >= ENTRIES) return 'undecided'
    // The members and not the union: a union of what several alternatives declare is made anew each time.
    const key = [...new Set(members.map(numberOf))].sort((a, b) => a - b).join()
    const written = known.get(key)
    if (written !== undefined) return written
    const entry: Writable = {}
    known.set(key, guide.length)
    guide.push(entry)
    const at = guide.length - 1
    write(entry, members)
    return at
  }

  const write = (entry: Writable, members: Places): void => {
    const held = members.flatMap(member => Option.toArray(optionInner(member)))
    if (held.length > 0) entry.option = refOf(held)
    const others = members.filter(member => Option.isNone(optionInner(member)))
    const sets = others.flatMap(member => Option.toArray(setElementOf(member)))
    const lists = others
      .filter(member => Option.isNone(setElementOf(member)))
      .map(readerAst)
      .filter(SchemaAST.isArrays)
    // An element after a variable part has no fixed place: any of the list's later types may stand there.
    const width = Math.max(0, ...lists.map(list => list.elements.length))
    if (width > 0)
      entry.elements = Array.from({ length: width }, (_, index) =>
        refOf(lists.flatMap(list => list.elements[index] ?? list.rest)),
      )
    const each = refOf([...sets, ...lists.flatMap(list => list.rest)])
    if (each !== null) entry.each = each
    const records = others.filter(SchemaAST.isObjects)
    const tagged = tagsOfStructs(records)
    if (Option.isSome(tagged)) {
      const { tag, tags } = tagged.value
      entry.variants = { tag, cases: records.map((record, i) => [tags[i], refOf([record])]) }
      return
    }
    if (records.length > 0) writeRecord(entry, records)
  }

  const writeRecord = (entry: Writable, records: ReadonlyArray<SchemaAST.Objects>): void => {
    const signatures = records.flatMap(record => record.indexSignatures)
    const whole = oneOfAsts(records)
    const names = new Set(
      records.flatMap(record =>
        record.propertySignatures.flatMap(({ name }) => (typeof name === 'string' ? [name] : [])),
      ),
    )
    entry.fields = [...names].map(name => {
      const types = records.flatMap(record => declaredAt(record, name).map(({ type }) => type))
      const place = resolvePlace(whole, [name])
      if (place.kind === 'described') return [name, refOf([place.raw])]
      return [name, declaresOption(types) ? 'undecided' : null]
    })
    const rest = refOf(signatures.map(({ type }) => type))
    // Which key a check admits is known where the key is, not here.
    const everyKey =
      signatures.every(isPlainStringIndex) &&
      records.every(record => record.indexSignatures.length <= 1)
    if (rest !== null) entry.rest = everyKey ? rest : 'undecided'
  }

  const opened = leaf.map(ast => Option.getOrElse(optionInner(ast), () => ast))
  if (isEndless(opened)) return Option.some({ guide, at: 'undecided' })
  const at = refOf(opened)
  return at === null ? Option.none() : Option.some({ guide: guide satisfies Guide, at })
}
