/**
 * Random steps over a drawn row (`tortureRows.ts`), as data that shrinks: a
 * guard, and writes of terms, of nulls, of lists and of whole structs and
 * variants, some of values the row's Schema refuses.
 */
import { Option, Result } from 'effect'
import { Expr, Rec, Transition } from '@doeixd/metakit'
import { wellFormed } from '../../../metakit/test/support/sqlStress.js'
import {
  Given,
  buildOver,
  childOf,
  columnName,
  opaqueText,
  readPlace,
  smaller,
  under,
  ROW,
  type Database,
  type Draw,
  type Drawn,
  type Member,
  type Place,
  type Row,
  type Spec,
  type Table_,
  type Term,
  type termsOver,
} from './tortureRows.js'

/** A value a step writes: a term, a null, a list, or a struct of values. */
export type Written =
  | { readonly k: 'term'; readonly spec: Spec }
  | { readonly k: 'null' }
  | { readonly k: 'list'; readonly items: ReadonlyArray<string | number | null> }
  | {
      readonly k: 'struct'
      readonly member: Member
      readonly fields: ReadonlyArray<readonly [string, Written]>
    }

export interface Write {
  readonly at: ReadonlyArray<string>
  /** `replace` writes a struct through `Transition.replace`, the others through `Transition.set`. */
  readonly by: 'set' | 'add' | 'replace'
  readonly value: Written
}

export interface Step {
  readonly when: Option.Option<Spec>
  readonly writes: ReadonlyArray<Write>
}

type Terms = ReturnType<typeof termsOver>

/** A place a write may name, with what it is declared to hold. */
interface Target {
  readonly at: ReadonlyArray<string>
  readonly place: Option.Option<Place>
  readonly field: Drawn
}

const targetsOf = (
  fields: ReadonlyArray<readonly [string, Drawn]>,
  above: ReadonlyArray<string>,
): ReadonlyArray<Target> =>
  fields.flatMap(([name, field]): ReadonlyArray<Target> => {
    const at = [...above, name]
    if (field.members === undefined) {
      const [place] = field.places(at, true)
      return place === undefined ? [] : [{ at, place: Option.some(place), field }]
    }
    return [
      { at, place: Option.none(), field },
      ...field.members.flatMap(member => targetsOf(member.fields, at)),
    ]
  })

/** Draws a value for `field` at `at`: a term of its kind, a null, a list, or a struct of such values. */
export const drawWritten = (draw: Draw, terms: Terms) => {
  const { pick, next } = draw
  const leaf = (place: Place): Written => {
    if (next() < 0.12) return { k: 'null' }
    if (place.kind === 'opaque') {
      return { k: 'term', spec: { k: 'place', kind: 'opaque', path: place.path } }
    }
    if (place.kind === 'nums' || place.kind === 'texts') {
      const items = Array.from({ length: pick([0, 1, 2, 3]) }, () => {
        const item = terms.term(place.kind === 'nums' ? 'num' : 'text', 0)
        return item.k === 'lit' && typeof item.value !== 'boolean' ? item.value : null
      })
      return next() < 0.4
        ? { k: 'term', spec: { k: 'place', kind: place.kind, path: place.path } }
        : { k: 'list', items }
    }
    return { k: 'term', spec: terms.term(place.kind, pick([0, 0, 1, 1, 2, 3])) }
  }
  const valueOf = (field: Drawn, at: ReadonlyArray<string>): Written => {
    if (field.members === undefined) {
      const [place] = field.places(at, true)
      return place === undefined ? { k: 'null' } : leaf(place)
    }
    if (next() < 0.15) return { k: 'null' }
    const member = pick(field.members)
    return {
      k: 'struct',
      member,
      fields: member.fields.map(([name, each]) => [name, valueOf(each, [...at, name])] as const),
    }
  }
  return { leaf, valueOf }
}

export const drawStep = (table: Table_, draw: Draw, terms: Terms): Step => {
  const { pick, next } = draw
  const { leaf, valueOf } = drawWritten(draw, terms)
  const targets = targetsOf(table.fields, [])
  const writes: Array<Write> = []
  for (let count = pick([1, 1, 2, 3]); count > 0 && targets.length > 0; count--) {
    const { at, place, field } = pick(targets)
    const overlaps = writes.some(each => {
      const shorter = Math.min(each.at.length, at.length)
      return at.slice(0, shorter).every((name, index) => each.at[index] === name)
    })
    if (overlaps) continue
    if (Option.isNone(place)) {
      writes.push({ at, by: next() < 0.5 ? 'set' : 'replace', value: valueOf(field, at) })
    } else {
      const add = place.value.kind === 'num' && next() < 0.25
      writes.push({ at, by: add ? 'add' : 'set', value: leaf(place.value) })
    }
  }
  return {
    when: next() < 0.5 ? Option.some(terms.term('bool', pick([1, 2, 3]))) : Option.none(),
    writes,
  }
}

/** The terms a written value holds. */
export const termsOf = (value: Written): ReadonlyArray<Spec> =>
  value.k === 'term'
    ? [value.spec]
    : value.k === 'struct'
      ? value.fields.flatMap(([, each]) => termsOf(each))
      : []

/** `step` with each of its terms as `bind` makes it. */
export const boundStep = (bind: (spec: Spec) => Spec, step: Step): Step => {
  const written = (value: Written): Written =>
    value.k === 'term'
      ? { k: 'term', spec: bind(value.spec) }
      : value.k === 'struct'
        ? { ...value, fields: value.fields.map(([name, each]) => [name, written(each)] as const) }
        : value
  return {
    when: Option.map(step.when, bind),
    writes: step.writes.map(write => ({ ...write, value: written(write.value) })),
  }
}

const smallerWritten = (value: Written): ReadonlyArray<Written> =>
  value.k === 'term'
    ? smaller(value.spec).map(spec => ({ k: 'term', spec }))
    : value.k === 'list'
      ? value.items.map((_, at) => ({
          k: 'list',
          items: value.items.filter((_, index) => index !== at),
        }))
      : value.k === 'struct'
        ? value.fields.flatMap(([name, each], at) =>
            smallerWritten(each).map((small): Written => ({
              ...value,
              fields: value.fields.map((old, index) =>
                index === at ? ([name, small] as const) : old,
              ),
            })),
          )
        : []

/** Every smaller step: a write fewer, no guard, a smaller guard or value. */
export const smallerStep = (step: Step): ReadonlyArray<Step> => [
  ...(step.writes.length > 1
    ? step.writes.map((_, at) => ({
        ...step,
        writes: step.writes.filter((_, index) => index !== at),
      }))
    : []),
  ...Option.match(step.when, {
    onNone: () => [],
    onSome: guard => [
      { ...step, when: Option.none() },
      ...smaller(guard).map(when => ({ ...step, when: Option.some(when) })),
    ],
  }),
  ...step.writes.flatMap((write, at) =>
    smallerWritten(write.value).map(value => ({
      ...step,
      writes: step.writes.map((old, index) => (index === at ? { ...write, value } : old)),
    })),
  ),
]

/** `spec` as a term whose places are read under `state` and whose inputs under `input`. */
export const termOver =
  (state: object, input: object) =>
  (spec: Spec): Term =>
    buildOver(
      path => under(state, path),
      slot => under(input, [slot]),
      spec,
    )

/** A drawn value as the expression it stands for. */
export const valueOver =
  (term: (spec: Spec) => Term) =>
  (value: Written): unknown => {
    switch (value.k) {
      case 'term':
        return term(value.spec)
      case 'null':
        return Expr.lit(null)
      case 'list':
        return Expr.lit(value.items)
      case 'struct':
        return Rec.make(value.member.schema, fieldsOver(term)(value))
    }
  }

const fieldsOver =
  (term: (spec: Spec) => Term) => (value: Extract<Written, { readonly k: 'struct' }>) =>
    Object.fromEntries(value.fields.map(([name, each]) => [name, valueOver(term)(each)] as const))

export type StepTransition = ReturnType<typeof transitionOf>

/** `step` as a transition of `table`'s row; throws where a builder refuses it. */
export const transitionOf = (table: Table_, step: Step) => {
  return Transition.make({
    state: table.schema,
    input: Given,
    ...Option.match(step.when, {
      onNone: () => ({}),
      onSome: guard => ({
        when: ({ state, input }: { readonly state: object; readonly input: object }) =>
          termOver(state, input)(guard) as Expr.Expr<unknown, boolean | null>, // cast: a guard's kind is `bool`
      }),
    }),
    apply: ({ state, input }) => {
      const term = termOver(state, input)
      return step.writes.map(({ at, by, value }) => {
        // The place is drawn, so its type is not known here; the Schema at run time is what is held to.
        const target = at.reduce<ReturnType<typeof Reflect.get>>(
          (each, name) => childOf(each, name),
          state,
        )
        return by === 'add'
          ? Transition.add(target, valueOver(term)(value) as Expr.Expr<unknown, number>) // cast: a number place's value is of kind `num`
          : by === 'replace' && value.k === 'struct'
            ? Transition.replace(target, value.member.schema, fieldsOver(term)(value))
            : Transition.set(target, valueOver(term)(value))
      })
    },
  })
}

/** A step in words, for a report. */
export const shownStep = (step: Step): string => {
  const value = (written: Written): string =>
    written.k === 'term'
      ? JSON.stringify(written.spec)
      : written.k === 'null'
        ? 'null'
        : written.k === 'list'
          ? JSON.stringify(written.items)
          : `${Option.getOrElse(written.member.tag, () => '')} { ${written.fields.map(([name, each]) => `${JSON.stringify(name)}: ${value(each)}`).join(', ')} }`
  return [
    ...Option.toArray(Option.map(step.when, guard => `when ${JSON.stringify(guard)}`)),
    ...step.writes.map(each => `${each.by} ${JSON.stringify(each.at)} := ${value(each.value)}`),
  ].join('; ')
}

// What a table holds, compared with what evaluation reads of a state.

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`
const utf8 = new TextDecoder()

const plain = (value: unknown): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (typeof value === 'number') return value === 0 ? 0 : value
  if (Array.isArray(value)) return value.map(plain)
  return value === null || typeof value === 'boolean'
    ? value
    : wellFormed(String(opaqueText(value)))
}

/** What each column holds of `state`, as `readColumns` gives it. */
export const heldBy = (table: Table_, state: Row): ReadonlyArray<unknown> =>
  table.places.map(({ path }) => plain(readPlace(table, path, state)))

const columnValue = (db: Database, { kind }: Place, stored: unknown): unknown => {
  const read = stored instanceof Uint8Array ? utf8.decode(stored) : stored
  if (read === null) return null
  switch (kind) {
    case 'bool':
      return db.dialect === 'sqlite' ? (read === 1 ? true : read === 0 ? false : read) : read
    case 'nums':
    case 'texts': {
      const list: unknown = typeof read === 'string' ? JSON.parse(read) : read
      return Array.isArray(list)
        ? list.map(each => plain(typeof each === 'bigint' ? Number(each) : each))
        : list
    }
    case 'num':
      return plain(typeof read === 'bigint' ? Number(read) : read)
    case 'text':
      return read
    case 'opaque':
      return String(read)
  }
}

/** Every row's columns in the order they were stored, or the error reading them. */
export const readColumns = async (
  db: Database,
  table: Table_,
  name: string,
): Promise<ReadonlyArray<ReadonlyArray<unknown>>> => {
  const columns = table.places.map(({ path, kind }, at) =>
    kind === 'opaque'
      ? `CAST(${quoted(columnName(path))} AS TEXT) AS "c${at}"`
      : db.dialect === 'sqlite' && kind !== 'num' && kind !== 'bool'
        ? // Text is read as its bytes: `readBack` in `sqlStress.ts` says why.
          `CAST(${quoted(columnName(path))} AS BLOB) AS "c${at}"`
        : `${quoted(columnName(path))} AS "c${at}"`,
  )
  const read = await db.run(
    `SELECT ${[quoted(ROW), ...columns].join(', ')} FROM ${quoted(name)} ORDER BY ${quoted(ROW)}`,
  )
  if (Result.isFailure(read)) throw new Error(read.failure)
  return read.success.map(row =>
    table.places.map((place, at) => columnValue(db, place, row[`c${at}`])),
  )
}
