/**
 * The page's held value shape (`Held<S>`: keyed lists as `KeyedTable` and Effect
 * `Option` values as plain `{ _tag: 'None' } | { _tag: 'Some', value }`) and the
 * conversions between it and what the reference interpreter reads and returns.
 */
import { Match, Option, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { optionInner } from './absenceShape.js'
import { isOptionAst } from './compileScope.js'
import { fromTable, isKeyed, keyedFromRows, type Keyed } from './keyedList.js'
import { isTable, type KeyedTable } from './keyedTable.js'
import * as Lowered from './lowered.js'
import * as Node from './node.js'
import { keyedListOf } from './pathSchema.js'
import { admits, Check } from './valueCheck.js'
import type { Holds } from './writeHolds.js'
import { holdsOf } from './writeHoldsOf.js'

/**
 * The plain tagged shape `Schema.toCodecJson(Schema.Option(A))` encodes an
 * `Option<A>` to on the wire and on a page without Effect. An Effect
 * `Option<A>` is assignable to it as well.
 */
export type PlainOption<A> =
  | { readonly _tag: 'None' }
  | { readonly _tag: 'Some'; readonly value: A }

/**
 * A value as a page holds it: each `Keyed` list as the keyed table it is held
 * in (`keyed('id', rows)` of `@doeixd/metakit/lowered` builds one), and each
 * Effect `Option` as its plain tagged shape (`{ _tag: 'None' } | { _tag: 'Some', value }`),
 * so a state that went through the wire and a state stepped by the emitted code
 * agree byte for byte.
 */
export type Held<S> =
  S extends Keyed<infer Row, infer K, infer Q>
    ? unknown extends Q
      ? KeyedTable<Held<Row>, K>
      : S
    : S extends Option.Option<infer A>
      ? PlainOption<Held<A>>
      : S extends object
        ? { [P in keyof S]: Held<S[P]> }
        : S

/** Where a value `plan` reads holds a keyed list, in any variant. */
const placesIn = (
  plan: Holds,
  at: ReadonlyArray<string> = [],
): ReadonlyArray<ReadonlyArray<string>> => {
  switch (plan._tag) {
    case 'Keyed':
      return [at]
    case 'Fields':
      return plan.fields.flatMap(([field, inner]) => placesIn(inner, [...at, field]))
    case 'Variants':
      return plan.members.flatMap(([, inner]) => placesIn(inner, at))
  }
}

/** Where the state holds a keyed list, as the reference plans the hold of a whole state: through records and unions. */
export const keyedPlaces = (ast: SchemaAST.AST): ReadonlyArray<ReadonlyArray<string>> =>
  Option.match(holdsOf(ast, []), { onNone: () => [], onSome: ({ plan }) => placesIn(plan) })

const readIn = (value: unknown, at: ReadonlyArray<string>): unknown =>
  at.reduce<unknown>(
    (from, key) =>
      from !== null && typeof from === 'object' && Object.hasOwn(from, key)
        ? (from as Record<string, unknown>)[key]
        : undefined,
    value,
  )

const writeIn = (value: unknown, at: ReadonlyArray<string>, next: unknown): unknown => {
  if (at.length === 0) return next
  const record = value as Record<string, unknown>
  return { ...record, [at[0]!]: writeIn(record[at[0]!], at.slice(1), next) }
}

const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const isPlainOption = (value: unknown): value is PlainOption<unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const tag: unknown = Reflect.get(value, '_tag')
  return tag === 'None' || (tag === 'Some' && 'value' in value)
}

const toInterpretedOption = (value: unknown, mapSome: (held: unknown) => unknown): unknown => {
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: () => value,
      onSome: held => {
        const next = mapSome(held)
        return Object.is(next, held) ? value : Option.some(next)
      },
    })
  }
  if (isPlainOption(value)) {
    return Match.valueTags(value, {
      None: () => Option.none(),
      Some: ({ value: held }) => Option.some(mapSome(held)),
    })
  }
  return value
}

const astHoldsOption = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST> = new Set()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  if (Option.isSome(optionInner(ast))) return true
  const current = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (current !== ast) return astHoldsOption(current, seen)
  if (SchemaAST.isObjects(ast))
    return (
      ast.propertySignatures.some(property => astHoldsOption(property.type, seen)) ||
      ast.indexSignatures.some(signature => astHoldsOption(signature.type, seen))
    )
  if (SchemaAST.isArrays(ast))
    return [...ast.elements, ...ast.rest].some(element => astHoldsOption(element, seen))
  if (SchemaAST.isUnion(ast)) return ast.types.some(member => astHoldsOption(member, seen))
  if (SchemaAST.isDeclaration(ast))
    return ast.typeParameters.some(parameter => astHoldsOption(parameter, seen))
  return false
}

export const checkHoldsOption = (check: Check): boolean =>
  Check.$match(check, {
    Anything: () => false,
    Literals: () => false,
    Number: () => false,
    Text: () => false,
    Tested: () => false,
    Option: () => true,
    Struct: ({ fields }) => fields.some(field => checkHoldsOption(field.check)),
    List: ({ elements, rest }) =>
      elements.some(element => checkHoldsOption(element.check)) || rest.some(checkHoldsOption),
    Union: ({ members }) => members.some(checkHoldsOption),
  })

/** Converts page `PlainOption` and `KeyedTable` values to interpreter `Option` and `Keyed` values along `ast`. */
const toInterpretedByAst = (ast: SchemaAST.AST, value: unknown): unknown => {
  if (value === null || value === undefined || typeof value !== 'object') return value
  const current = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const inner = optionInner(current)
  if (Option.isSome(inner)) {
    return toInterpretedOption(value, held => toInterpretedByAst(inner.value, held))
  }
  const keyed = keyedListOf(current)
  if (Option.isSome(keyed)) {
    const rowAst = keyed.value.list.rest[0]
    if (isTable(value)) {
      if (rowAst === undefined || !astHoldsOption(rowAst)) {
        return isKeyed(value) ? value : fromTable(value)
      }
      const rows = value.toArray()
      let changed = false
      const converted = rows.map(row => {
        const next = toInterpretedByAst(rowAst, row)
        if (!Object.is(next, row)) changed = true
        return next
      })
      if (!changed) return isKeyed(value) ? value : fromTable(value)
      const rebuilt = keyedFromRows(value.keyField, converted, value.structured)
      return Node.isRefusal(rebuilt) ? (isKeyed(value) ? value : fromTable(value)) : rebuilt
    }
    if (Array.isArray(value) && rowAst !== undefined) {
      return toInterpretedArray(keyed.value.list, value)
    }
    return value
  }
  if (SchemaAST.isArrays(current)) {
    return Array.isArray(value) ? toInterpretedArray(current, value) : value
  }
  if (SchemaAST.isObjects(current)) {
    if (Array.isArray(value) || isTable(value)) return value
    const record = value as Readonly<Record<string, unknown>>
    const known = new Set<string>()
    let next: Record<string, unknown> | undefined
    for (const prop of current.propertySignatures) {
      if (typeof prop.name !== 'string') continue
      known.add(prop.name)
      if (!Object.hasOwn(record, prop.name)) continue
      const converted = toInterpretedByAst(prop.type, record[prop.name])
      if (!Object.is(converted, record[prop.name])) {
        next ??= { ...record }
        next[prop.name] = converted
      }
    }
    const restTypes = current.indexSignatures
      .filter(sig => !SchemaAST.isSymbol(sig.parameter))
      .map(sig => sig.type)
    if (restTypes.length > 0) {
      const restAst = restTypes.length === 1 ? restTypes[0]! : new SchemaAST.Union(restTypes)
      for (const key of Object.keys(record)) {
        if (known.has(key)) continue
        const converted = toInterpretedByAst(restAst, record[key])
        if (!Object.is(converted, record[key])) {
          next ??= { ...record }
          next[key] = converted
        }
      }
    }
    return next ?? value
  }
  if (SchemaAST.isUnion(current)) {
    const optMember = current.types.find(member => Option.isSome(optionInner(member)))
    if (optMember !== undefined && (Option.isOption(value) || isPlainOption(value))) {
      return toInterpretedByAst(optMember, value)
    }
    const structs = current.types.filter(SchemaAST.isObjects)
    if (structs.length > 1 && !Array.isArray(value) && !isTable(value)) {
      const record = value as Readonly<Record<string, unknown>>
      const matched = structs.find(member =>
        member.propertySignatures.some(
          prop =>
            typeof prop.name === 'string' &&
            SchemaAST.isLiteral(prop.type) &&
            !absenceOf(prop.type).forms.omitted &&
            Object.hasOwn(record, prop.name) &&
            Object.is(record[prop.name], prop.type.literal),
        ),
      )
      if (matched !== undefined) return toInterpretedByAst(matched, value)
    }
    if (isTable(value)) {
      const member = current.types.find(each => Option.isSome(keyedListOf(each)))
      return member === undefined ? value : toInterpretedByAst(member, value)
    }
    if (Array.isArray(value)) {
      const member = current.types.find(SchemaAST.isArrays)
      return member === undefined ? value : toInterpretedByAst(member, value)
    }
    if (structs.length === 1) return toInterpretedByAst(structs[0]!, value)
    return value
  }
  return value
}

const toInterpretedArray = (ast: SchemaAST.Arrays, value: ReadonlyArray<unknown>): unknown => {
  let out: Array<unknown> | undefined
  for (let i = 0; i < value.length; i++) {
    if (!Object.hasOwn(value, i)) continue
    const elAst = ast.elements[i] ?? ast.rest[0]
    if (elAst === undefined) continue
    const next = toInterpretedByAst(elAst, value[i])
    if (!Object.is(next, value[i])) {
      out ??= value.slice()
      out[i] = next
    }
  }
  return out ?? value
}

/** Converts page `PlainOption` values to Effect `Option` values along an input/supplied `Check`. */
export const toInterpretedByCheck = (check: Check, value: unknown): unknown => {
  if (value === null || value === undefined || typeof value !== 'object') return value
  return Check.$match(check, {
    Anything: () => value,
    Literals: () => value,
    Number: () => value,
    Text: () => value,
    Tested: () => value,
    Option: ({ value: inner }) =>
      toInterpretedOption(value, held => toInterpretedByCheck(inner, held)),
    Struct: ({ fields }) => {
      if (Array.isArray(value)) return value
      const record = value as Readonly<Record<string, unknown>>
      let next: Record<string, unknown> | undefined
      for (const field of fields) {
        if (!Object.hasOwn(record, field.name)) continue
        const converted = toInterpretedByCheck(field.check, record[field.name])
        if (!Object.is(converted, record[field.name])) {
          next ??= { ...record }
          next[field.name] = converted
        }
      }
      return next ?? value
    },
    List: ({ elements, rest }) => {
      if (!Array.isArray(value)) return value
      let out: Array<unknown> | undefined
      for (let i = 0; i < value.length; i++) {
        if (!Object.hasOwn(value, i)) continue
        const elCheck = elements[i]?.check ?? rest[0]
        if (elCheck === undefined) continue
        const next = toInterpretedByCheck(elCheck, value[i])
        if (!Object.is(next, value[i])) {
          out ??= value.slice()
          out[i] = next
        }
      }
      return out ?? value
    },
    Union: ({ members }) => {
      if (members.some(member => !checkHoldsOption(member) && admits(member, value))) return value
      for (const member of members) {
        if (!checkHoldsOption(member)) continue
        const converted = toInterpretedByCheck(member, value)
        if (!Object.is(converted, value) && admits(member, converted)) return converted
      }
      return value
    },
  })
}

/** Converts interpreter `Option` values back to page `PlainOption`, preserving identity for unchanged subtrees. */
export const toPageValue = (value: unknown, given?: unknown, read?: unknown): unknown => {
  if (given !== undefined && Object.is(value, read)) return given
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: () => ({ _tag: 'None' }),
      onSome: inner => ({ _tag: 'Some', value: toPageValue(inner) }),
    })
  }
  if (isTable(value)) {
    const rows = value.toArray()
    let changed = false
    const plainRows = rows.map(row => {
      const next = toPageValue(row)
      if (!Object.is(next, row)) changed = true
      return next
    })
    if (!changed) return value
    if (value.structured !== undefined && isKeyed(value)) {
      const rebuilt = value.rebuild(plainRows)
      return Node.isRefusal(rebuilt) ? value : rebuilt
    }
    // cast: rebuilding a keyed table of converted rows with its own scalar key field
    return (Lowered.keyed as (field: string, rows: ReadonlyArray<unknown>) => KeyedTable)(
      value.keyField,
      plainRows,
    )
  }
  if (Array.isArray(value)) {
    let out: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) continue
      const g = Array.isArray(given) && Object.hasOwn(given, i) ? given[i] : undefined
      const r = Array.isArray(read) && Object.hasOwn(read, i) ? read[i] : undefined
      const next = toPageValue(value[i], g, r)
      if (!Object.is(next, value[i])) {
        out ??= value.slice()
        out[i] = next
      }
    }
    return out ?? value
  }
  if (isPlainObject(value)) {
    const gObj = isPlainObject(given) ? given : undefined
    const rObj = isPlainObject(read) ? read : undefined
    let next: Record<string, unknown> | undefined
    for (const key of Object.keys(value)) {
      const g = gObj !== undefined && Object.hasOwn(gObj, key) ? gObj[key] : undefined
      const r = rObj !== undefined && Object.hasOwn(rObj, key) ? rObj[key] : undefined
      const converted = toPageValue(value[key], g, r)
      if (!Object.is(converted, value[key])) {
        next ??= { ...value }
        next[key] = converted
      }
    }
    return next ?? value
  }
  return value
}

/** Replaces any Effect `Option` inside a literal with its plain JSON-encoded shape. */
export const plainLiteral = (value: unknown, seen: Set<object> = new Set()): unknown => {
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: () => ({ _tag: 'None' }),
      onSome: inner => ({ _tag: 'Some', value: plainLiteral(inner, seen) }),
    })
  }
  if (value === null || typeof value !== 'object' || seen.has(value)) return value
  seen.add(value)
  if (Array.isArray(value)) {
    let out: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      const next = plainLiteral(value[i], seen)
      if (next !== value[i] && out === undefined) out = value.slice()
      if (out !== undefined) out[i] = next
    }
    seen.delete(value)
    return out ?? value
  }
  if (isPlainObject(value)) {
    let out: Record<string, unknown> | undefined
    for (const key of Object.keys(value)) {
      const next = plainLiteral(value[key], seen)
      if (next !== value[key]) {
        out ??= { ...value }
        out[key] = next
      }
    }
    seen.delete(value)
    return out ?? value
  }
  seen.delete(value)
  return value
}

/**
 * The state the interpreter reads for a page's state, each keyed table read
 * as the `Keyed` list it is without a copy (and each plain tagged Option as an
 * Effect `Option` where `stateAst` holds any), and the page's state for the one
 * it gives back: a value the step left as it was is the page's own value again.
 */
export const holding = (
  places: ReadonlyArray<ReadonlyArray<string>>,
  stateAst: Option.Option<SchemaAST.AST>,
) => {
  const withOptions = Option.exists(stateAst, astHoldsOption)
  if (!withOptions) {
    return {
      read: (state: unknown): unknown =>
        places.reduce((held, at) => {
          const list = readIn(held, at)
          return isTable(list) && !isKeyed(list) ? writeIn(held, at, fromTable(list)) : held
        }, state),
      give: (given: unknown, read: unknown, next: unknown): unknown =>
        Object.is(next, read)
          ? given
          : places.reduce((out, at) => {
              const list = readIn(out, at)
              const before = readIn(read, at)
              return Object.is(list, before) && !Object.is(before, readIn(given, at))
                ? writeIn(out, at, readIn(given, at))
                : out
            }, next),
    }
  }
  const ast = Option.getOrThrow(stateAst)
  return {
    read: (state: unknown): unknown => toInterpretedByAst(ast, state),
    give: (given: unknown, read: unknown, next: unknown): unknown => toPageValue(next, given, read),
  }
}

/** Unbound Option paths read by `node` (by their leaf `ast`), for in-process `Compile.expr`. */
export const optionPathsOf = (node: Node.Node): ReadonlyArray<ReadonlyArray<string>> => {
  const found: Array<ReadonlyArray<string>> = []
  const walk = (each: Node.Node): void =>
    Node.$match(each, {
      Lit: () => {},
      Path: path => {
        if (path.bound === undefined && Option.isSome(path.ast) && isOptionAst(path.ast.value)) {
          found.push(path.segments)
        }
      },
      Call: ({ args }) => args.forEach(walk),
      If: ({ cond, then, otherwise }) => {
        walk(cond)
        walk(then)
        walk(otherwise)
      },
      Match: ({ on, cases, otherwise }) => {
        walk(on)
        cases.forEach(([, arm]) => walk(arm))
        if (Option.isSome(otherwise)) walk(otherwise.value)
      },
      Opaque: () => {},
      Rows: rows => {
        walk(Node.rowsSource(rows.over))
        Node.rowsBody(rows).forEach(walk)
      },
    })
  walk(node)
  return found
}

/** Converts plain tagged Options at `optionPaths` in `env` to Effect Options for `evalNode`. */
export const readExprEnv = (
  optionPaths: ReadonlyArray<ReadonlyArray<string>>,
  env: unknown,
): unknown =>
  optionPaths.reduce<unknown>((current, at) => {
    const held = readIn(current, at)
    const converted = toInterpretedOption(held, value => value)
    return Object.is(converted, held) ? current : writeIn(current, at, converted)
  }, env)
