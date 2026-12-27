/**
 * How the value a Schema's place holds is read whole, as data: the guide a
 * page follows, and a term that reads a value again by a Schema. It says of
 * each place what `placeGuide.ts` answers in the process that made it, and
 * `placeGuideRead.ts` follows it.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { checkOf, dataCheckOf, keyCheckOf } from './checkOf.js'
import { isPlace, type PlacedBy, type PlaceEntry, type PlaceRef } from './logicalGuide.js'
import { memberName } from './memberName.js'
import { optionAmbiguity } from './optionAmbiguity.js'
import { resolvePlace } from './pathSchema.js'
import { heldAs } from './pathSchemaLists.js'
import { fieldsOf, mayBeObject, partsOf, tagOf } from './placeParts.js'
import { facts } from './platform.js'
import { wellFormed } from './portable.js'
import { readTextOf } from './readText.js'
import { flatUnion } from './schemaUnion.js'
import type { TestAsData } from './valueAdmits.js'
import { type Check, type CheckOf, portableCheck } from './valueCheck.js'

/** A test a guide in this process asks. */
type TestFn = (value: unknown) => boolean

/** How deep a guide goes, as `placeGuide.ts` bounds it. */
const DEPTH = 200
const ENDLESS = 'a Schema that never ends, deeper than a term reads one'

const SYMBOLS = 'a record that declares a symbol as a key, which no data names; key it by text'

const exactly = (ast: SchemaAST.AST): Check => checkOf(Schema.make(ast))

/** How a guide asks a member of a union, and the keys of an index signature (null for every key; none where it cannot). */
interface Asks<Test> {
  readonly member: (ast: SchemaAST.AST) => CheckOf<Test>
  readonly key: (parameter: SchemaAST.AST) => Option.Option<CheckOf<Test> | null>
}

const KEYS =
  'a record whose keys only a function in this process tells apart; key it by text or by a pattern'

/** The guides that ask by `asks`; one with a key it cannot ask of says so. */
const guides = <Test>(asks: Asks<Test>) => {
  type Told = PlacedBy<Test> & { readonly untold?: string }
  const made = facts<SchemaAST.AST, Told>() // state: each Schema's guide, made once; it dies with its node
  return (root: SchemaAST.AST): Told => {
    const before = made.get(root)
    if (before !== undefined) return before
    const guide: Array<PlaceEntry<Test>> = []
    const known = new Map<SchemaAST.AST, PlaceRef>()

    const put = (entry: PlaceEntry<Test>): number => guide.push(entry) - 1

    let depth = 0
    let untold: string | undefined
    const refOf = (ast: SchemaAST.AST): PlaceRef => {
      const written = known.get(ast)
      if (written !== undefined) return written
      if (depth >= DEPTH) return put({ _tag: 'Refused', detail: ENDLESS })
      depth++
      const ref = refOfNew(ast)
      depth--
      return ref
    }

    const refOfNew = (ast: SchemaAST.AST): PlaceRef => {
      const members = flatUnion(ast).map(heldAs).filter(mayBeObject)
      const [only] = members
      if (members.length === 1 && only !== undefined) {
        const again = known.get(only)
        const ref = again ?? refOfMember(only, at => known.set(ast, at).set(only, at))
        known.set(ast, ref).set(only, ref)
        return ref
      }
      const mixed = optionAmbiguity([ast])
      if (mixed !== undefined) {
        const refused = put({ _tag: 'Refused', detail: mixed })
        known.set(ast, refused)
        return refused
      }
      // Entered before its parts, since one of them may be this place again.
      const at = put({ _tag: 'Scalar' })
      known.set(ast, at)
      if (members.length > 1) guide[at] = choiceOf(members)
      return at
    }

    const refOfMember = (member: SchemaAST.AST, enter: (at: number) => void): PlaceRef => {
      const parts = partsOf(member)
      const describe = (): PlaceEntry<Test> => {
        switch (parts.kind) {
          case 'option':
            return { _tag: 'Option', inner: refOf(parts.inner) }
          case 'set':
            return { _tag: 'Set', each: refOf(parts.element) }
          case 'list': {
            const [rest, ...after] = parts.list.rest
            return {
              _tag: 'List',
              elements: parts.list.elements.map(refOf),
              rest: rest === undefined ? null : refOf(rest),
              after: after.map(refOf),
            }
          }
          case 'record': {
            const entry = recordOf(parts.record)
            return parts.instance ? { ...entry, admits: asks.member(member) } : entry
          }
          case 'none':
            return { _tag: 'Scalar' }
        }
      }
      if (parts.kind === 'none') return 'any'
      const at = put({ _tag: 'Scalar' })
      enter(at)
      guide[at] = describe()
      return at
    }

    const recordOf = (record: SchemaAST.Objects): Extract<PlaceEntry<Test>, { _tag: 'Record' }> => {
      if (
        fieldsOf(record).symbols.length > 0 ||
        record.indexSignatures.some(({ parameter }) => SchemaAST.isSymbol(parameter))
      )
        untold = SYMBOLS
      return {
        _tag: 'Record',
        fields: record.propertySignatures.flatMap(({ name }) => {
          if (typeof name !== 'string') return []
          // A field may be under an index signature too: the path's own resolution joins what the two say.
          const place = resolvePlace(record, [name])
          return [
            [
              wellFormed(name),
              place.kind === 'described'
                ? refOf(place.raw)
                : put({
                    _tag: 'Refused',
                    detail: place.kind === 'unsupported' ? place.detail : 'a field no path reaches',
                    ...(place.kind === 'unsupported' && place.mixed ? {} : { loses: true }),
                  }),
            ] as const,
          ]
        }),
        rest: restOf(record.indexSignatures),
      }
    }

    /** Two signatures that read alike are one answer, whichever a key falls under. */
    const restOf = (
      signatures: ReadonlyArray<SchemaAST.IndexSignature>,
    ): ReadonlyArray<readonly [CheckOf<Test> | null, PlaceRef]> => {
      const byText = new Map<string, PlaceRef>()
      return signatures
        .filter(({ parameter }) => !SchemaAST.isSymbol(parameter))
        .map(({ parameter, type }) => {
          const text = readTextOf(type)
          const ref = byText.get(text) ?? refOf(type)
          byText.set(text, ref)
          return [
            Option.getOrElse(asks.key(parameter), () => {
              untold = KEYS
              return null
            }),
            ref,
          ] as const
        })
    }

    const choiceOf = (members: ReadonlyArray<SchemaAST.AST>): PlaceEntry<Test> => {
      return Option.match(tagOf(members), {
        onSome: ({ tag, tags }) => ({
          _tag: 'Choice',
          by: {
            _tag: 'Tag',
            tag,
            cases: tags.map((each, at) => [each, refOf(members[at]!)] as const),
          },
        }),
        onNone: () => ({
          _tag: 'Choice',
          by: {
            _tag: 'Test',
            cases: members.map(member => [asks.member(member), refOf(member)] as const),
            names: members.map(memberName),
          },
        }),
      })
    }

    const at = refOf(root)
    const placed = { guide, at, ...(untold === undefined ? {} : { untold }) }
    made.set(root, placed)
    return placed
  }
}

/** The guide of a place of `ast`, with the tests only this process can ask. */
export const placeGuideOf = /* @__PURE__ */ guides<TestFn>({
  member: exactly,
  key: parameter => Option.orElse(keyCheckOf(parameter), () => Option.some(exactly(parameter))),
})

const pageGuideOf = /* @__PURE__ */ guides<TestAsData>({
  member: ast => Option.getOrElse(portableCheck(exactly(ast)), () => dataCheckOf(Schema.make(ast))),
  key: keyCheckOf,
})

const inWords = (entry: PlaceEntry<TestFn>): string =>
  isPlace(entry, 'Record')
    ? KEYS
    : 'a union whose members only a function in this process tells apart; give each a literal field of its own'

/** The places an entry leads to, in order. */
export const refsOf = (entry: PlaceEntry<unknown>): ReadonlyArray<PlaceRef> => {
  switch (entry._tag) {
    case 'Scalar':
    case 'Refused':
      return []
    case 'Option':
      return [entry.inner]
    case 'Set':
    case 'Members':
      return [entry.each]
    case 'List':
      return [...entry.elements, ...(entry.rest === null ? [] : [entry.rest]), ...entry.after]
    case 'Record':
      return [...entry.fields, ...entry.rest].map(([, ref]) => ref)
    case 'Choice': {
      const cases: ReadonlyArray<readonly [unknown, PlaceRef]> = entry.by.cases
      return cases.map(([, ref]) => ref)
    }
  }
}

/** Whether the Schema of a place says nothing of a part of what is held there. */
export const hasUndescribed = (ast: SchemaAST.AST): boolean => {
  const { guide, at } = placeGuideOf(ast)
  return at === 'any' || guide.some(entry => refsOf(entry).includes('any'))
}

/** `placed` as plain data, or why it has no such form. */
export const portableGuide = ({
  guide,
  at,
}: PlacedBy<TestFn>): Result.Result<PlacedBy<never>, string> => {
  const out: Array<PlaceEntry<never>> = []
  for (const entry of guide) {
    const portable = portableEntry(entry)
    if (Option.isNone(portable)) return Result.fail(inWords(entry))
    out.push(portable.value)
  }
  return Result.succeed({ guide: out, at })
}

const portableEntry = (entry: PlaceEntry<TestFn>): Option.Option<PlaceEntry<never>> => {
  switch (entry._tag) {
    case 'Record': {
      if (entry.admits !== undefined) return Option.none()
      const rest = entry.rest.map(([check, ref]) =>
        check === null
          ? Option.some([null, ref] as const)
          : Option.map(portableCheck(check), key => [key, ref] as const),
      )
      return Option.map(Option.all(rest), all => ({
        _tag: 'Record',
        fields: entry.fields,
        rest: all,
      }))
    }
    case 'Choice': {
      const { by } = entry
      if (by._tag === 'Tag') return Option.some({ _tag: 'Choice', by })
      const cases = by.cases.map(([check, ref]) =>
        Option.map(portableCheck(check), each => [each, ref] as const),
      )
      return Option.map(Option.all(cases), all => ({
        _tag: 'Choice',
        by: { _tag: 'Test', cases: all },
      }))
    }
    case 'Scalar':
    case 'Refused':
    case 'Option':
    case 'List':
    case 'Set':
    case 'Members':
      return Option.some(entry)
  }
}

/** The guide of a place of `ast` as plain data, or why there is none. */
export const placeGuideDataOf = (
  ast: SchemaAST.AST,
): Result.Result<PlacedBy<TestAsData>, string> => {
  const { guide, at, untold } = pageGuideOf(ast)
  return untold === undefined ? Result.succeed({ guide, at }) : Result.fail(untold)
}
