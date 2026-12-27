/**
 * The guide of a value that was read once already, made from the guide it was
 * read by. A term gives such a value; the place it is put in describes the
 * value it holds, which may be an Option, a set or an instance.
 */
import { Option, Result, type SchemaAST } from 'effect'
import { isPlace, openedAt, type PlacedBy, type PlaceEntry, type PlaceRef } from './logicalGuide.js'
import { placeGuideOf, portableGuide, refsOf } from './placeGuideData.js'
import { Check } from './valueCheck.js'

type Test = (value: unknown) => boolean

const NOTHING: Check = Check.Literals({ values: [null] })

/**
 * What `check` of a value held asks of that value once read: an Option is its value or null, or
 * itself where a Schema that says nothing passed it on, a set
 * the list of its members, a keyed list a list, and a field left out is null. None where a function
 * asks it, which knows the value held alone.
 */
const onceChecked = (check: Check): Option.Option<Check> => {
  const all = (checks: ReadonlyArray<Check>): Option.Option<ReadonlyArray<Check>> =>
    Option.all(checks.map(onceChecked))
  return Check.$match(check, {
    Anything: Option.some<Check>,
    Number: Option.some<Check>,
    Text: Option.some<Check>,
    Literals: ({ values }) =>
      Option.some(Check.Literals({ values: values.map(value => value ?? null) })),
    Option: ({ value }) =>
      Option.map(onceChecked(value), inner =>
        Check.Union({ members: [inner, NOTHING, Check.Option({ value: inner })] }),
      ),
    Set: ({ element }) =>
      Option.map(onceChecked(element), each =>
        Check.List({ elements: [], rest: [each], rules: [] }),
      ),
    Struct: ({ fields }) =>
      Option.map(all(fields.map(field => field.check)), checks =>
        Check.Struct({
          fields: fields.map(({ name, optional }, at) => ({
            name,
            check: optional ? Check.Union({ members: [checks[at]!, NOTHING] }) : checks[at]!,
            optional: false,
          })),
        }),
      ),
    List: ({ elements, rest, rules }) =>
      Option.map(
        Option.all([all(elements.map(element => element.check)), all(rest)]),
        ([leading, others]) =>
          Check.List({
            elements: elements.map(({ optional }, at) => ({ check: leading[at]!, optional })),
            rest: others,
            rules,
          }),
      ),
    Union: ({ members }) => Option.map(all(members), each => Check.Union({ members: each })),
    Tested: () => Option.none(),
  })
}

/**
 * The guide of a value `placed` has read once: a set is its list, and an
 * instance the record of its fields. An Option stays declared where it is: the
 * first read opened it, or was by a Schema that says nothing and passed it on,
 * so its reader (`readAgain`) takes either. Read by it, such a value is given
 * back. Or why there is none: an alternative told by
 * a function of the value held cannot be told of the value read.
 */
const onceRead = ({ guide, at }: PlacedBy<Test>): Result.Result<PlacedBy<Test>, string> => {
  /** What Options at `ref` hold at last; one that holds only itself never ends, and holds nothing. */
  const innermost = (ref: PlaceRef): PlaceRef => {
    let held = ref
    for (let steps = 0; steps <= guide.length; steps++) {
      const entry = held === 'any' ? undefined : guide[held]
      if (entry?._tag !== 'Option') return held
      held = entry.inner
    }
    return 'any'
  }
  const read: Array<PlaceEntry<Test>> = []
  for (const entry of guide) {
    switch (entry._tag) {
      case 'Option':
        read.push({ _tag: 'Option', inner: innermost(entry.inner) })
        break
      case 'Scalar':
      case 'Refused':
      case 'Members':
      case 'List':
        read.push(entry)
        break
      case 'Set':
        read.push({ _tag: 'Members', each: entry.each })
        break
      case 'Record':
        read.push({ _tag: 'Record', fields: entry.fields, rest: entry.rest })
        break
      case 'Choice': {
        const { by } = entry
        if (by._tag === 'Tag') {
          read.push(entry)
          break
        }
        const cases = Option.all(
          by.cases.map(([check, ref]) =>
            Option.map(onceChecked(check), asked => [asked, ref] as const),
          ),
        )
        if (Option.isNone(cases))
          return Result.fail(
            'a union whose members only a function of the value held tells apart; give each a literal field of its own, or read the parts it needs one by one',
          )
        read.push({ _tag: 'Choice', by: { _tag: 'Test', cases: cases.value } })
      }
    }
  }
  return Result.succeed({ guide: read, at })
}

/** The guide a `value.as` carries for a place of `ast`, or why no data says it. */
export const guideAgainOf = (ast: SchemaAST.AST): Result.Result<PlacedBy<never>, string> =>
  Result.gen(function* () {
    const { untold, ...placed } = placeGuideOf(ast)
    if (untold !== undefined) return yield* Result.fail(untold)
    return yield* portableGuide(yield* onceRead(placed))
  })

/** What `entry` says of itself, as text, beside the places it leads to. */
const saysOf = (entry: PlaceEntry<never>): string => {
  switch (entry._tag) {
    case 'Refused':
      return JSON.stringify([entry._tag, entry.detail, entry.loses])
    case 'List':
      return JSON.stringify([entry._tag, entry.elements.length, entry.rest === null])
    case 'Record': {
      const keys = [...entry.fields, ...entry.rest].map(([key]) => key)
      return JSON.stringify([entry._tag, entry.fields.length, keys, entry.admits])
    }
    case 'Choice': {
      const cases: ReadonlyArray<readonly [unknown, PlaceRef]> = entry.by.cases
      const tag = 'tag' in entry.by ? entry.by.tag : null
      return JSON.stringify([entry._tag, tag, cases.map(([key]) => key)])
    }
    case 'Scalar':
    case 'Option':
    case 'Set':
    case 'Members':
      return JSON.stringify([entry._tag])
  }
}

/** Whether two guides say one thing of a value whose own Option is opened, wherever in each their entries stand. */
export const saysAlike = (one: PlacedBy<never>, other: PlacedBy<never>): boolean => {
  const asked = new Set<string>()
  const alike = (a: PlaceRef, b: PlaceRef): boolean => {
    if (a === 'any' || b === 'any') return a === b
    const pair = `${a},${b}`
    if (asked.has(pair)) return true
    asked.add(pair)
    const [entry, also] = [one.guide[a]!, other.guide[b]!]
    const [refs, others] = [refsOf(entry), refsOf(also)]
    return (
      saysOf(entry) === saysOf(also) &&
      refs.length === others.length &&
      refs.every((ref, at) => alike(ref, others[at]!))
    )
  }
  return alike(openedAt(one), openedAt(other))
}
