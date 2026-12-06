/**
 * `Compile`'s functions: a definition passed in and its step given back as a
 * plain function, whose module `source` prints. In the process the function
 * steps the definition as it is, through `Transition.step`, the reference;
 * on a page built with `loadables()` the plugin puts the printed module in
 * its place. Both take and give a state whose keyed lists are keyed tables
 * (`Held`), which is how a page holds them and what a `Keyed` list is, and
 * `test/lower.test.ts` holds the two to one answer.
 */
import { Match, Option, Result, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { printModule, type Module } from './compileJs.js'
import { lowerExpression, lowerMachine, lowerTransition } from './compileLower.js'
import { isOptionAst } from './compileScope.js'
import type { Expr } from './path.js'
import { fromTable, isKeyed, keyedFromRows, type Keyed } from './keyedList.js'
import { isTable, type KeyedTable } from './keyedTable.js'
import * as Lowered from './lowered.js'
import type { EmitOf, Machine, MessageOf } from './machineTypes.js'
import * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import { keyedListOf } from './pathSchema.js'
import { evaluateStep } from './transitionRun.js'
import type { Transition } from './transitionShape.js'
import { Why, type Refused } from './transitionStep.js'
import { admits, Check } from './valueCheck.js'
import type { Holds } from './writeHolds.js'
import { holdsOf } from './writeHoldsOf.js'

const ProgramId: unique symbol = Symbol.for('@doeixd/metakit/Compiled') // global: the plugin reads a compiled value made by its own evaluation's copy of this module

/** What a step takes for a transition's supplied values: nothing for one that declares none. */
type SuppliedArg<Supplied> = [keyof Supplied] extends [never]
  ? [supplied?: Held<Supplied>]
  : [supplied: Held<Supplied>]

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

/** A transition's step as a plain function: the next state, what it emitted and what it wrote, or why it could not run. */
export type Step<State, Input, Emit = never, Supplied = never> = (
  state: Held<State>,
  input: Held<Input>,
  ...supplied: SuppliedArg<Supplied>
) => Lowered.Outcome<Held<State>, Held<Emit>>

/** A machine's step as a plain function of a message `{ _tag, input, supplied? }`. */
export type MachineStep<State, Transitions extends Readonly<Record<string, unknown>>> = (
  state: Held<State>,
  message: Held<MessageOf<Transitions>>,
) => Lowered.Outcome<Held<State>, Held<EmitOf<Transitions>>>

/** An expression as a plain function of its environment. */
export type Evaluation<Env, A> = (env: Held<Env>) => Lowered.Answer<Held<A>>

type Compiled = ((...args: never) => unknown) & { readonly [ProgramId]: Module }

/** Whether `value` is a function `Compile` made, whose module `source` prints. */
export const isCompiled = (value: unknown): value is Compiled =>
  typeof value === 'function' && ProgramId in value

/**
 * The source text of the ES module whose default export is `compiled`, a
 * function `Compile` made, importing only `@doeixd/metakit/lowered`. Throws
 * for any other function: a printed module is not printed again.
 */
export const source = (compiled: (...args: never) => unknown): string => {
  if (!isCompiled(compiled))
    throw new Error('[metakit] Compile.source: the function was not made by Compile')
  return printModule(compiled[ProgramId])
}

const withProgram = <F extends (...args: never) => unknown>(fn: F, program: Module): F =>
  Object.assign(fn, { [ProgramId]: program })

// The state a page holds and the state the interpreter reads --------------------------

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
const keyedPlaces = (ast: SchemaAST.AST): ReadonlyArray<ReadonlyArray<string>> =>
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

const checkHoldsOption = (check: Check): boolean =>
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
    if (Option.isOption(value)) {
      return Option.match(value, {
        onNone: () => value,
        onSome: held => {
          const next = toInterpretedByAst(inner.value, held)
          return Object.is(next, held) ? value : Option.some(next)
        },
      })
    }
    if (isPlainOption(value)) {
      return Match.valueTags(value, {
        None: () => Option.none(),
        Some: ({ value: held }) => Option.some(toInterpretedByAst(inner.value, held)),
      })
    }
    return value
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
    let next: Record<string, unknown> | undefined
    for (const prop of current.propertySignatures) {
      if (typeof prop.name !== 'string' || !Object.hasOwn(record, prop.name)) continue
      const converted = toInterpretedByAst(prop.type, record[prop.name])
      if (!Object.is(converted, record[prop.name])) {
        next ??= { ...record }
        next[prop.name] = converted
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
            !SchemaAST.isOptional(prop.type) &&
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
const toInterpretedByCheck = (check: Check, value: unknown): unknown => {
  if (value === null || value === undefined || typeof value !== 'object') return value
  return Check.$match(check, {
    Anything: () => value,
    Literals: () => value,
    Number: () => value,
    Text: () => value,
    Tested: () => value,
    Option: ({ value: inner }) => {
      if (Option.isOption(value)) {
        return Option.match(value, {
          onNone: () => value,
          onSome: held => {
            const next = toInterpretedByCheck(inner, held)
            return Object.is(next, held) ? value : Option.some(next)
          },
        })
      }
      if (isPlainOption(value)) {
        return Match.valueTags(value, {
          None: () => Option.none(),
          Some: ({ value: held }) => Option.some(toInterpretedByCheck(inner, held)),
        })
      }
      return value
    },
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
const toPageValue = (value: unknown, given?: unknown, read?: unknown): unknown => {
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

/**
 * The state the interpreter reads for a page's state, each keyed table read
 * as the `Keyed` list it is without a copy (and each plain tagged Option as an
 * Effect `Option` where `stateAst` holds any), and the page's state for the one
 * it gives back: a value the step left as it was is the page's own value again.
 */
const holding = (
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

const plainRefusal = (each: Node.Refusal): Lowered.Refusal =>
  new Lowered.Refusal(each.reason, each.at, each.detail)

const plainWhy = (refused: Refused): Lowered.Why =>
  Why.$match(refused.why, {
    Input: (): Lowered.Why => ({ _tag: 'Input' }),
    Supplied: (): Lowered.Why => ({ _tag: 'Supplied' }),
    UnknownMessage: ({ tag }): Lowered.Why => ({ _tag: 'UnknownMessage', tag }),
    Guard: ({ answer }): Lowered.Why => ({ _tag: 'Guard', answer }),
    GuardRefused: ({ refusal }): Lowered.Why => ({
      _tag: 'GuardRefused',
      refusal: plainRefusal(refusal),
    }),
    Evaluation: ({ refusal }): Lowered.Why => ({
      _tag: 'Evaluation',
      refusal: plainRefusal(refusal),
    }),
    Unwritable: ({ target, detail }): Lowered.Why => ({ _tag: 'Unwritable', target, detail }),
  })

const referenceStep = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  places: ReadonlyArray<ReadonlyArray<string>>,
  stateAst: Option.Option<SchemaAST.AST>,
) => {
  const held = holding(places, stateAst)
  const inputHasOptions = checkHoldsOption(transition.accepts.input)
  const suppliedHasOptions = checkHoldsOption(transition.accepts.supplied)
  return (
    state: Held<State>,
    input: Held<Input>,
    supplied?: Held<Supplied>,
  ): Lowered.Outcome<Held<State>, Held<Emit>> => {
    // cast: the interpreter's state/input/supplied of the page's, each table as `Keyed` and each plain Option as `Option`
    const read = held.read(state) as State
    const readInput = (
      inputHasOptions ? toInterpretedByCheck(transition.accepts.input, input) : input
    ) as Input
    const readSupplied = (
      suppliedHasOptions && supplied !== undefined
        ? toInterpretedByCheck(transition.accepts.supplied, supplied)
        : supplied
    ) as Supplied | undefined
    const writes: Array<ReadonlyArray<string>> = []
    const stepped = evaluateStep(transition, read, readInput, [readSupplied] as never, write =>
      writes.push(write.target),
    )
    return Result.match(stepped, {
      onFailure: refused => ({ ok: false, why: plainWhy(refused) }),
      onSuccess: ({ state: next, emitted }) => ({
        ok: true,
        // cast: the page's state and emits of what the interpreter gave back
        state: held.give(state, read, next) as Held<State>,
        emitted: toPageValue(emitted) as ReadonlyArray<Held<Emit>>,
        writes,
      }),
    })
  }
}

/**
 * `transition`'s step as a plain function: `(state, input, supplied?)` to
 * `{ ok: true, state, emitted, writes }` or `{ ok: false, why }`. Its module
 * (`source`) imports no Effect, no Schema and no evaluator; a `*.loadable.ts`
 * module exporting it puts that module on a page (`loadables()`). Throws
 * `Unlowerable`, naming the part, where the definition has a part no plain
 * code is written for: an opaque term, a custom operation, an operator or a
 * fold with no lowering, an input check with no plain form. A transition with
 * no state Schema (one `Machine.each` placed) is lowered through the machine it
 * is in.
 */
export const transition = <State, Input, Emit, Supplied>(
  definition: Transition<State, Input, Emit, Supplied>,
): Step<State, Input, Emit, Supplied> => {
  // cast: the lowering reads a transition's parts whatever its types are
  const program = lowerTransition(definition as Transition<unknown, unknown, unknown, unknown>)
  const stateAst = Option.map(definition.stateSchema, schema => schema.ast)
  const places = Option.match(stateAst, { onNone: () => [], onSome: keyedPlaces })
  const step = referenceStep(definition, places, stateAst)
  return withProgram(
    ((state, input, ...supplied) => step(state, input, supplied[0])) as Step<
      State,
      Input,
      Emit,
      Supplied
    >,
    program,
  )
}

/** `machine`'s step as a plain function of a message: each arm lowered as `transition` lowers one, read against the machine's state Schema. */
export const machine = <State, Transitions extends Readonly<Record<string, unknown>>>(
  definition: Machine<State, Transitions>,
): MachineStep<State, Transitions> => {
  // cast: the lowering reads a machine's parts whatever its types are
  const program = lowerMachine(definition as Machine<unknown, Readonly<Record<string, unknown>>>)
  const stateAst = Option.some(definition.stateSchema.ast)
  const places = keyedPlaces(definition.stateSchema.ast)
  // Found as `Machine.dispatch` finds an arm, by `Object.hasOwn`, which reads a tag as text.
  const arms = Object.fromEntries(
    Object.entries(definition.transitions).map(([tag, arm]) => [
      tag,
      // cast: every arm of a machine over `State` is a transition over it
      referenceStep(arm as Transition<State, unknown, unknown, unknown>, places, stateAst),
    ]),
  )
  const step = (state: Held<State>, message: Held<MessageOf<Transitions>>) =>
    Object.hasOwn(arms, message._tag)
      ? arms[message._tag]!(state, message.input, 'supplied' in message ? message.supplied : {})
      : Lowered.unknownMessage(message._tag)
  // cast: an arm emits one of the machine's records
  return withProgram(step as MachineStep<State, Transitions>, program)
}

/** Unbound Option paths read by `node` (by their leaf `ast`), for in-process `Compile.expr`. */
const optionPathsOf = (node: Node.Node): ReadonlyArray<ReadonlyArray<string>> => {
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

/** `expression` as a plain function of its environment: `{ ok: true, value }` or `{ ok: false, refusal }`. */
export const expr = <Env, A>(expression: Expr<Env, A>): Evaluation<Env, A> => {
  const program = lowerExpression(expression.node)
  const optionPaths = optionPathsOf(expression.node)
  const evaluate = (env: Held<Env>): Lowered.Answer<Held<A>> => {
    const readEnv = optionPaths.reduce<unknown>((current, at) => {
      const held = readIn(current, at)
      if (!isPlainOption(held) || Option.isOption(held)) return current
      return writeIn(
        current,
        at,
        Match.valueTags(held, {
          None: () => Option.none(),
          Some: ({ value }) => Option.some(value),
        }),
      )
    }, env)
    const value = evalNode(expression.node, readEnv)
    return Node.isRefusal(value)
      ? { ok: false, refusal: plainRefusal(value) }
      : // cast: evaluation of an `Expression<Env, A>` gives an `A` or null
        { ok: true, value: toPageValue(value) as Held<A> | null }
  }
  return withProgram(evaluate, program)
}
