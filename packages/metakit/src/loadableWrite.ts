/**
 * The source text `loadables()` (`vite.ts`) writes: the module that loads one
 * definition, the module a `*.loadable.ts` module becomes in a page, and the
 * index by hash. Runs where the build runs, never on a page.
 */
import { Option } from 'effect'
import type { OptionRead } from './plainOption.js'

/** Where a page imports one operator from: an operator entry of MetaKit and the export's name. */
export interface OperatorImport {
  readonly from: string
  readonly name: string
}

/** The published entry of a core operator's family: `num.add` is in `@doeixd/metakit/num`. */
export const operatorEntry = (id: string): Option.Option<string> => {
  const family = /^([a-z]+)\.[A-Za-z]+$/.exec(id)?.[1]
  // The `set` operators' entry is `sets`, the `null` operators' is `opt` and `value.as` is beside
  // the operators of a record; a custom operation (`id@version`) has none.
  const entries: Readonly<Record<string, string>> = { set: 'sets', null: 'opt', value: 'rec' }
  return Option.map(
    Option.fromUndefinedOr(family),
    name => `@doeixd/metakit/${Object.hasOwn(entries, name) ? entries[name] : name}`,
  )
}

/** The export of `entry` (a loaded operator entry) that is the operator `id`, first by name. */
export const operatorImport = (
  id: string,
  from: string,
  entry: Readonly<Record<string, unknown>>,
): Option.Option<OperatorImport> =>
  Option.map(
    Option.fromUndefinedOr(
      Object.keys(entry)
        .sort()
        .find(name => {
          const value = entry[name]
          return (
            typeof value === 'object' &&
            value !== null &&
            'id' in value &&
            value.id === id &&
            'evaluate' in value &&
            typeof value.evaluate === 'function'
          )
        }),
    ),
    name => ({ from, name }),
  )

// A key written as `"__proto__": …` would set the object's prototype, not a field.
const keyOf = (name: string) => (name === '__proto__' ? '["__proto__"]' : JSON.stringify(name))

/** Thrown by `literal` when a value has no JavaScript literal form. */
export class UnprintableLiteralError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnprintableLiteralError'
  }
}

/** Why a value has no literal form. */
type LiteralFault = 'cyclic' | 'accessor' | 'unreadable' | 'set' | 'formless'

/** What a reader of a literal makes of each part, from what its parts made. */
interface LiteralReader<A> {
  readonly scalar: (value: null | undefined | boolean | number | string | bigint) => A
  /** A list of `length` places; a hole has no item. */
  readonly list: (length: number, items: ReadonlyMap<number, A>) => A
  readonly record: (fields: ReadonlyArray<readonly [name: string, value: A]>) => A
  /** How it knows an Effect `Option`, and what it makes of one; undefined for a reader that takes none. */
  readonly option:
    | {
        readonly read: (value: object) => OptionRead | undefined
        readonly make: (held: Option.Option<A>) => A
      }
    | undefined
  /** What it makes of a part that has no literal form; a reader that needs every part throws. */
  readonly refuse: (fault: LiteralFault, at: string, value: unknown) => A
}

/** What a value is, asked by reflection only: a list's length is read once, here. */
type LiteralKind =
  | { readonly _tag: 'List'; readonly length: number }
  | { readonly _tag: 'Option'; readonly held: Option.Option<unknown> }
  | { readonly _tag: 'Accessor' | 'Record' | 'Set' | 'Formless' }

const literalKind = (
  value: object,
  optionOf: (value: object) => OptionRead | undefined = () => undefined,
): LiteralKind => {
  const option = optionOf(value)
  if (option !== undefined) {
    switch (option.read) {
      case 'none':
        return { _tag: 'Option', held: Option.none() }
      case 'some':
        return { _tag: 'Option', held: Option.some(option.held) }
      case 'accessor':
        return { _tag: 'Accessor' }
    }
  }
  if (Array.isArray(value)) return { _tag: 'List', length: value.length }
  if (value instanceof Set) return { _tag: 'Set' }
  const prototype: unknown = Object.getPrototypeOf(value)
  return { _tag: prototype === null || prototype === Object.prototype ? 'Record' : 'Formless' }
}

/**
 * The one reading of a literal a caller handed: each object once, by its own
 * data descriptors, so a shared part is read once however often it occurs. A
 * cycle, an accessor, a read that throws and a value of no plain form each go
 * to `refuse`, never out as the caller's own error.
 */
export const readLiteral = <A>(root: unknown, reader: LiteralReader<A>): A => {
  const open = new Set<object>()
  const done = new Map<object, { readonly made: A }>()
  const walk = (value: unknown, at: string): A => {
    if (
      value === null ||
      value === undefined ||
      typeof value === 'boolean' ||
      typeof value === 'number' ||
      typeof value === 'string' ||
      typeof value === 'bigint'
    ) {
      return reader.scalar(value)
    }
    if (typeof value !== 'object') return reader.refuse('formless', at, value)
    if (open.has(value)) return reader.refuse('cyclic', at, value)
    const known = done.get(value)
    if (known !== undefined) return known.made
    /** What `read` reads by reflection; none where it throws, a trap of the caller's. */
    const reflect = <B>(read: () => B): Option.Option<B> => {
      try {
        return Option.some(read())
      } catch {
        return Option.none()
      }
    }
    /** The part at `key`; none where the value holds none there, or `shown` asks for an enumerable one and it is not. */
    const part = (key: string | number, place: string, shown = false): Option.Option<A> => {
      const read = reflect(() => Object.getOwnPropertyDescriptor(value, key))
      if (Option.isNone(read)) return Option.some(reader.refuse('unreadable', place, value))
      const slot = read.value
      if (slot === undefined || (shown && slot.enumerable !== true)) return Option.none()
      return Option.some(
        Object.hasOwn(slot, 'value')
          ? walk(slot.value, place)
          : reader.refuse('accessor', place, value),
      )
    }
    const make = (): A => {
      const read = reflect(() => literalKind(value, reader.option?.read))
      if (Option.isNone(read)) return reader.refuse('unreadable', at, value)
      const kind = read.value
      switch (kind._tag) {
        case 'Option':
          return reader.option!.make(Option.map(kind.held, held => walk(held, `${at}.value`)))
        case 'Accessor':
          return reader.refuse('accessor', at, value)
        case 'List': {
          const items = new Map<number, A>()
          for (let index = 0; index < kind.length; index++) {
            const item = part(index, `${at}[${index}]`)
            if (Option.isSome(item)) items.set(index, item.value)
          }
          return reader.list(kind.length, items)
        }
        case 'Record': {
          const fields: Array<readonly [string, A]> = []
          const names = reflect(() => Object.getOwnPropertyNames(value))
          if (Option.isNone(names)) return reader.refuse('unreadable', at, value)
          for (const name of names.value) {
            const field = part(name, `${at}.${name}`, true)
            if (Option.isSome(field)) fields.push([name, field.value])
          }
          return reader.record(fields)
        }
        case 'Set':
          return reader.refuse('set', at, value)
        case 'Formless':
          return reader.refuse('formless', at, value)
      }
    }
    open.add(value)
    const made = make()
    open.delete(value)
    done.set(value, { made })
    return made
  }
  return walk(root, '$')
}

const literalSource: LiteralReader<string> = {
  scalar: value => {
    if (value === undefined) return 'undefined'
    if (typeof value === 'bigint') return `${value}n`
    if (typeof value === 'number') return Object.is(value, -0) ? '-0' : String(value)
    return JSON.stringify(value)
  },
  list: (length, items) => {
    const written = Array.from({ length }, (_, index) => items.get(index) ?? '')
    // A hole at the end is written by one more comma, which adds no place.
    return `[${written.join(',')}${length > 0 && !items.has(length - 1) ? ',' : ''}]`
  },
  record: fields => `{${fields.map(([name, value]) => `${keyOf(name)}:${value}`).join(',')}}`,
  option: undefined,
  refuse: (fault, at, value) => {
    throw new UnprintableLiteralError(
      fault === 'formless' || fault === 'set'
        ? `no literal writes the value at ${at} (${typeof value})`
        : `${fault} literal at ${at}`,
    )
  },
}

/**
 * `value` as a JavaScript expression that evaluates to an equal value: JSON
 * where JSON can say it, and `undefined`, a bigint, NaN, the infinities and
 * -0, which a check may hold and JSON cannot. Throws `UnprintableLiteralError`,
 * naming the place, on anything else (a function, a class instance, a symbol,
 * a cycle, an accessor property, or a throwing trap).
 */
export const literal = (value: unknown): string => readLiteral(value, literalSource)

/** The module that loads one definition with exactly the operators it calls, and exports the `Transition`. */
export const definitionModule = (
  loadable: unknown,
  operators: ReadonlyArray<OperatorImport>,
): string =>
  [
    // By path: a page's bundle has no step that would rewrite an import of Effect's root.
    "import * as Result from 'effect/Result'",
    "import { load } from '@doeixd/metakit/interpreter'",
    ...operators.map(
      ({ from, name }, index) => `import { ${name} as op${index} } from ${JSON.stringify(from)}`,
    ),
    `export default Result.getOrThrow(load(${literal(loadable)}, [${operators
      .map((_, index) => `op${index}`)
      .join(', ')}]))`,
    '',
  ].join('\n')

/** What a `*.loadable.ts` module becomes in a page: each export, from its own definition's module. */
export const reexportModule = (
  exports: ReadonlyArray<{ readonly name: string; readonly specifier: string }>,
): string =>
  exports
    .map(({ name, specifier }) => `export { default as ${name} } from ${JSON.stringify(specifier)}`)
    .concat('')
    .join('\n')

/** The index: each written definition's hash, to a function importing `name` of `specifier`. */
export const indexModule = (
  entries: ReadonlyArray<{
    readonly hash: string
    readonly specifier: string
    readonly name: string
  }>,
): string =>
  [
    "const none = { _tag: 'None' }",
    'const written = new Map([',
    ...entries.map(
      ({ hash, specifier, name }) =>
        `  [${JSON.stringify(hash)}, () => import(${JSON.stringify(specifier)}).then(module => module[${JSON.stringify(name)}])],`,
    ),
    '])',
    "export const trusted = hash => { const load = written.get(hash); return load === undefined ? none : { _tag: 'Some', value: load } }",
    '',
  ].join('\n')
