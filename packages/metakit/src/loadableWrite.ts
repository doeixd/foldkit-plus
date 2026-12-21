/**
 * The source text `loadables()` (`vite.ts`) writes: the module that loads one
 * definition, the module a `*.loadable.ts` module becomes in a page, and the
 * index by hash. Runs where the build runs, never on a page.
 */
import { Option } from 'effect'

/** Where a page imports one operator from: an operator entry of MetaKit and the export's name. */
export interface OperatorImport {
  readonly from: string
  readonly name: string
}

/** The published entry of a core operator's family: `num.add` is in `@doeixd/metakit/num`. */
export const operatorEntry = (id: string): Option.Option<string> => {
  const family = /^([a-z]+)\.[A-Za-z]+$/.exec(id)?.[1]
  // The `set` operators' entry is `sets` and the `null` operators' is `opt`; a custom operation
  // (`id@version`) has none.
  const entries: Readonly<Record<string, string>> = { set: 'sets', null: 'opt' }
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

const isRecord = (value: object): value is Readonly<Record<string, unknown>> => {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === null || prototype === Object.prototype
}

// A key written as `"__proto__": …` would set the object's prototype, not a field.
const keyOf = (name: string) => (name === '__proto__' ? '["__proto__"]' : JSON.stringify(name))

/** Thrown by `literal` when a value has no JavaScript literal form. */
export class UnprintableLiteralError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnprintableLiteralError'
  }
}

/**
 * `value` as a JavaScript expression that evaluates to an equal value: JSON
 * where JSON can say it, and `undefined`, a bigint, NaN, the infinities and
 * -0, which a check may hold and JSON cannot. Throws `UnprintableLiteralError`,
 * naming the place, on anything else (a function, a class instance, a symbol,
 * a cycle, or an accessor property).
 */
export const literal = (value: unknown, at = '$', active: Set<object> = new Set()): string => {
  if (value === undefined) return 'undefined'
  if (typeof value === 'bigint') return `${value}n`
  if (typeof value === 'number')
    return Object.is(value, -0) ? '-0' : Number.isNaN(value) ? 'NaN' : String(value)
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
    return JSON.stringify(value)
  if (typeof value === 'object') {
    if (active.has(value)) {
      throw new UnprintableLiteralError(`cyclic literal at ${at}`)
    }
    if (Array.isArray(value)) {
      active.add(value)
      try {
        const items: Array<string> = []
        let lastHole = false
        for (let index = 0; index < value.length; index++) {
          const desc = Object.getOwnPropertyDescriptor(value, index)
          if (desc === undefined) {
            items.push('')
            lastHole = index === value.length - 1
            continue
          }
          if (!Object.hasOwn(desc, 'value')) {
            throw new UnprintableLiteralError(`accessor literal at ${at}[${index}]`)
          }
          items.push(literal(desc.value, `${at}[${index}]`, active))
          lastHole = false
        }
        return `[${items.join(',')}${lastHole ? ',' : ''}]`
      } finally {
        active.delete(value)
      }
    }
    if (isRecord(value)) {
      active.add(value)
      try {
        const entries: Array<string> = []
        for (const name of Object.getOwnPropertyNames(value)) {
          const desc = Object.getOwnPropertyDescriptor(value, name)
          if (desc === undefined || desc.enumerable !== true) continue
          if (!Object.hasOwn(desc, 'value')) {
            throw new UnprintableLiteralError(`accessor literal at ${at}.${name}`)
          }
          entries.push(`${keyOf(name)}:${literal(desc.value, `${at}.${name}`, active)}`)
        }
        return `{${entries.join(',')}}`
      } finally {
        active.delete(value)
      }
    }
  }
  throw new UnprintableLiteralError(`no literal writes the value at ${at} (${typeof value})`)
}

/** The module that loads one definition with exactly the operators it calls, and exports the `Transition`. */
export const definitionModule = (
  loadable: unknown,
  operators: ReadonlyArray<OperatorImport>,
): string =>
  [
    "import { Result } from 'effect'",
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
