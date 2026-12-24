/**
 * Every value of a Schema up to a size, in size order: the exhaustive sibling
 * of `valuesForSchema`, over the same leaf atoms, for a check that must hold
 * of every small value rather than of a sample.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { put } from './platform.js'
import { absenceOf } from './absence.js'
import { type Declared, declaredAt } from './indexSignatures.js'
import {
  MAX_DEPTH,
  heldOf,
  leafCandidates,
  valueKey,
  valuesForSchema,
} from './conformanceValues.js'
import { keyedListOf, optionInner } from './path.js'

/** A value an enumeration gives, and its size. */
interface Sized {
  readonly value: unknown
  readonly size: number
}

/** Options for {@link enumerateForSchema}. */
export interface EnumerateOptions {
  /** The largest size given. */
  readonly size: number
  /**
   * Whether each position is also given values its Schema may refuse, each of
   * size one: a null, an undefined, an Effect `Option` holding the plainest
   * value, a value of another kind, and in a record a key it does not declare
   * and each key it requires left out.
   */
  readonly outside?: boolean
}

/** The undeclared key an outside record holds. */
const UNDECLARED = 'undeclared'

/** Every combination of one value from each of `lists` whose sizes sum to at most `budget`. */
const productWithin = <A>(
  lists: ReadonlyArray<ReadonlyArray<{ readonly value: A; readonly size: number }>>,
  budget: number,
): ReadonlyArray<{ readonly values: ReadonlyArray<A>; readonly size: number }> =>
  lists.reduce<ReadonlyArray<{ readonly values: ReadonlyArray<A>; readonly size: number }>>(
    (sofar, list) =>
      sofar.flatMap(prefix =>
        list
          .filter(each => prefix.size + each.size <= budget)
          .map(each => ({ values: [...prefix.values, each.value], size: prefix.size + each.size })),
      ),
    [{ values: [], size: 0 }],
  )

/**
 * One free key per distinct set of signatures in the bounded draws. The usual
 * key k may name a field, or land in the overlap of two signatures, leaving
 * the values that only the broader one takes untried.
 */
const entryKeys = (ast: SchemaAST.Objects): ReadonlyArray<string> => {
  const ids = new Map<Declared, number>(ast.indexSignatures.map((sig, at) => [sig, at]))
  const represented = new Set<string>()
  return ast.indexSignatures.flatMap(({ parameter }) => {
    const keySchema = Schema.make<Schema.Codec<unknown>>(parameter)
    const takes = Schema.is(keySchema)
    const candidates = takes('k') ? ['k'] : []
    if (
      candidates.length === 0 ||
      ast.indexSignatures.length > 1 ||
      ast.propertySignatures.length > 0
    ) {
      for (const key of valuesForSchema(keySchema, { count: 8 }).values) {
        if (typeof key === 'string') candidates.push(key)
      }
    }
    return candidates.filter(key => {
      const declarations = declaredAt(ast, key)
      if (declarations.length === 0 || declarations.some(d => !ids.has(d))) return false
      const group = declarations.map(d => ids.get(d)).join(',')
      if (represented.has(group)) return false
      represented.add(group)
      return true
    })
  })
}

/** The values a position whose Schema is `ast` may refuse, with `plain` its plainest value. */
const outsideOf = (ast: SchemaAST.AST, plain: unknown): ReadonlyArray<Sized> => {
  const out: Array<Sized> = [
    { value: null, size: 1 },
    { value: undefined, size: 1 },
  ]
  if (!absenceOf(ast).isOption) out.push({ value: Option.some(plain), size: 1 })
  out.push({ value: typeof plain === 'number' ? '' : 0, size: 1 })
  if (SchemaAST.isObjects(ast) && plain !== null && typeof plain === 'object') {
    out.push({ value: { ...plain, [UNDECLARED]: 0 }, size: 1 })
    for (const prop of ast.propertySignatures) {
      if (typeof prop.name !== 'string' || absenceOf(prop.type).forms.omitted) continue
      const without: Record<string, unknown> = { ...plain }
      delete without[prop.name]
      out.push({ value: without, size: 1 })
    }
  }
  return out
}

/** The values of `ast` of size at most `budget`, plainest first; each leaf's atoms are `leafCandidates`'. */
const enumerateAt = (
  ast: SchemaAST.AST,
  budget: number,
  outside: boolean,
  depth: number,
): ReadonlyArray<Sized> => {
  if (depth > MAX_DEPTH || budget < 0) return []
  const within = (list: ReadonlyArray<Sized>): ReadonlyArray<Sized> =>
    list.filter(each => each.size <= budget)
  // Every value of this position within the budget, with the outside ones where asked.
  const plus = (list: ReadonlyArray<Sized>): ReadonlyArray<Sized> =>
    within(outside && list.length > 0 ? [...list, ...outsideOf(ast, list[0]!.value)] : list)

  const held = keyedListOf(ast)
  if (Option.isSome(held)) {
    return enumerateAt(held.value.list, budget, false, depth).flatMap(each =>
      Option.match(heldOf(ast, each.value), {
        onNone: () => [],
        onSome: value => [{ value, size: each.size }],
      }),
    )
  }
  const inner = optionInner(ast)
  if (Option.isSome(inner)) {
    return plus([
      { value: Option.none(), size: 0 },
      ...enumerateAt(inner.value, budget - 1, outside, depth + 1).map(each => ({
        value: Option.some(each.value),
        size: each.size + 1,
      })),
    ])
  }
  const leaf = leafCandidates(ast)
  if (Option.isSome(leaf)) {
    return plus(leaf.value.map((each, at) => ({ value: each.value, size: at === 0 ? 0 : 1 })))
  }
  if (SchemaAST.isSuspend(ast)) return enumerateAt(ast.thunk(), budget, outside, depth + 1)
  if (SchemaAST.isUnion(ast)) {
    // The first member that holds a value is the plain one; every other member is one step away.
    const first = absenceOf(ast).present[0] ?? ast.types[0]
    return plus(
      ast.types.flatMap(member =>
        enumerateAt(member, budget, outside, depth + 1).map(each => ({
          value: each.value,
          size: member === first ? each.size : Math.max(1, each.size),
        })),
      ),
    )
  }
  if (SchemaAST.isArrays(ast)) {
    const fixed = productWithin(
      ast.elements.map(element => enumerateAt(element, budget, outside, depth + 1)),
      budget,
    )
    const rest = ast.rest[0]
    const lists: Array<Sized> = fixed.map(({ values, size }) => ({ value: values, size }))
    if (rest !== undefined) {
      const elements = enumerateAt(rest, budget - 1, outside, depth + 1)
      for (let length = 1; length <= budget; length++) {
        const rows = productWithin(
          Array.from({ length }, () => elements),
          budget - length,
        )
        for (const prefix of fixed) {
          for (const row of rows) {
            if (prefix.size + row.size + length > budget) continue
            lists.push({
              value: [...prefix.values, ...row.values],
              size: prefix.size + row.size + length,
            })
          }
        }
      }
    }
    return plus(lists)
  }
  if (SchemaAST.isObjects(ast)) {
    const props = ast.propertySignatures.flatMap(prop =>
      typeof prop.name === 'string' ? [{ name: prop.name, type: prop.type }] : [],
    )
    // Each key's choice: a value it holds, or, for a key that may be left out, none.
    const fields = props.map(
      ({
        type,
      }): ReadonlyArray<{ readonly value: Option.Option<unknown>; readonly size: number }> => {
        const held = enumerateAt(type, budget, outside, depth + 1).map(each => ({
          value: Option.some(each.value),
          size: each.size,
        }))
        return absenceOf(type).forms.omitted ? [...held, { value: Option.none(), size: 1 }] : held
      },
    )
    const records: Array<{
      readonly value: Readonly<Record<string, unknown>>
      readonly size: number
    }> = productWithin(fields, budget).map(({ values, size }) => {
      const record: Record<string, unknown> = {}
      values.forEach((choice, at) => {
        if (Option.isSome(choice)) put(record, props[at]!.name, choice.value)
      })
      return { value: record, size }
    })
    for (const key of budget >= 1 ? entryKeys(ast) : []) {
      const entries = declaredAt(ast, key).flatMap(({ type }) =>
        enumerateAt(type, budget - 1, outside, depth + 1),
      )
      for (const base of [...records]) {
        if (Object.hasOwn(base.value, key)) continue
        for (const entry of entries) {
          if (base.size + entry.size + 1 > budget) continue
          records.push({
            value: { ...base.value, [key]: entry.value },
            size: base.size + entry.size + 1,
          })
        }
      }
    }
    return plus(records)
  }
  // Any other Schema (a declaration, a template literal): the values `valuesForSchema` draws.
  return plus(
    valuesForSchema(Schema.make<Schema.Codec<unknown>>(ast), { count: 4 }).values.map(
      (value, at) => ({ value, size: at === 0 ? 0 : 1 }),
    ),
  )
}

/**
 * Every value of `schema` up to `options.size`, ordered by size, each once. A
 * value's size is how far it is from the plainest: each position holding an
 * atom other than its first, each optional key left out, each union member
 * other than the first that holds a value, each `Option` holding one, each
 * element of a list and entry of a record, and each value given by `outside`,
 * counts one. The atoms are the ones `valuesForSchema` injects: null, NaN,
 * `-0`, a NUL, the ends of the safe range and their like. With `outside`,
 * the values are not all ones `schema` admits; the caller tells them apart
 * (`Schema.is`, `covers`).
 */
export const enumerateForSchema = (
  schema: Schema.Top,
  options: EnumerateOptions,
): ReadonlyArray<{ readonly value: unknown; readonly size: number }> => {
  const admitted = Schema.is(schema)
  const outside = options.outside ?? false
  const seen = new Set<string>()
  return [...enumerateAt(schema.ast, options.size, outside, 0)]
    .sort((left, right) => left.size - right.size)
    .filter(each => {
      // Leaf atoms and the union of draws from overlapping signatures are
      // candidates. Only the whole Schema knows all their joint obligations.
      if (!outside && !admitted(each.value)) return false
      const key = valueKey(each.value)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}
