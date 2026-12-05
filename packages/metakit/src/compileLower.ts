/**
 * Lowering a definition to plain JavaScript: a transition, a machine or an
 * expression read once, at build, into a module (`compileJs.ts`) whose step
 * is a function from a state and an input to the next state or the reason it
 * could not run. The module calls the functions of `@doeixd/metakit/lowered`
 * and nothing else: no Effect, no Schema, no evaluator. The input's check is
 * written as predicates from the check the transition recorded of its input
 * Schema; the guard, the writes and the emitted records as ordinary code.
 *
 * A definition this cannot write as such code is refused with `Unlowerable`,
 * naming the part, and is never interpreted in its place.
 */
import { Data, Match, Option, Result, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import * as J from './compileJs.js'
import { pinOf } from './keyedPin.js'
import type { Machine } from './machineTypes.js'
import * as Node from './node.js'
import { declaredKeyOfAst, declaredKeyOfNode } from './ops/arrKeyed.js'
import * as Path from './path.js'
import { isTransition } from './transitionRecorded.js'
import type { Transition, TransitionWrite } from './transitionShape.js'
import { portableCheck, type PortableCheck, type Rule } from './valueCheck.js'

/** The entry a lowered module imports its runtime from. */
export const runtime = '@doeixd/metakit/lowered'

/** A part of a definition no lowering writes as plain code: `at` names the part, `detail` why. */
export class Unlowerable extends Data.TaggedError('Unlowerable')<{
  readonly at: string
  readonly detail: string
}> {
  override get message(): string {
    return `${this.at}: ${this.detail}`
  }
}

/** The module being written: the runtime names it calls and its constants. */
interface Unit {
  readonly imports: Set<string>
  readonly constants: Array<readonly [string, J.Js]>
  readonly children: Map<unknown, J.Js>
  count: number
}

/** A function of the module being written: its temporaries, the elements its folds bind, and the rows its row machines step. */
interface Scope {
  readonly unit: Unit
  readonly at: string
  readonly temps: Array<string>
  readonly elements: ReadonlyMap<Node.Binder, string>
  readonly stepped: Map<unknown, string>
  /** The value an unbound read starts from, and the segments it then reads. */
  readonly root: (segments: ReadonlyArray<string>) => readonly [J.Js, ReadonlyArray<string>]
}

const fresh = (unit: Unit, prefix: string): string => `${prefix}${unit.count++}`

const use = (unit: Unit, name: string): J.Js => {
  unit.imports.add(name)
  return J.name(name)
}

const hoist = (unit: Unit, prefix: string, js: J.Js): J.Js => {
  const name = fresh(unit, prefix)
  unit.constants.push([name, js])
  return J.name(name)
}

const temp = (scope: Scope): string => {
  const name = fresh(scope.unit, 't')
  scope.temps.push(name)
  return name
}

const refuse = (scope: Scope, detail: string): never => {
  throw new Unlowerable({ at: scope.at, detail })
}

/** The runtime function of each core operator a lowering writes as one call, by id. */
const calls: Partial<Record<Node.CoreOpId, { readonly fn: string; readonly arity?: number }>> = {
  'bool.and': { fn: 'and' },
  'bool.or': { fn: 'or' },
  'bool.not': { fn: 'not', arity: 1 },
  'eq.is': { fn: 'is', arity: 2 },
  'eq.equals': { fn: 'equals', arity: 2 },
  'eq.in': { fn: 'isIn', arity: 2 },
  'eq.among': { fn: 'among', arity: 2 },
  'null.isNull': { fn: 'isNull', arity: 1 },
  'ord.lt': { fn: 'lt', arity: 2 },
  'ord.lte': { fn: 'lte', arity: 2 },
  'ord.gt': { fn: 'gt', arity: 2 },
  'ord.gte': { fn: 'gte', arity: 2 },
  'num.add': { fn: 'add', arity: 2 },
  'num.sub': { fn: 'sub', arity: 2 },
  'num.mul': { fn: 'mul', arity: 2 },
  'num.neg': { fn: 'neg', arity: 1 },
  'str.len': { fn: 'len', arity: 1 },
  'str.startsWith': { fn: 'startsWith', arity: 2 },
  'str.endsWith': { fn: 'endsWith', arity: 2 },
  'str.contains': { fn: 'contains', arity: 2 },
  'str.lowerAscii': { fn: 'lowerAscii', arity: 1 },
  'str.upperAscii': { fn: 'upperAscii', arity: 1 },
  'str.concat': { fn: 'concat', arity: 2 },
  'str.trim': { fn: 'trim', arity: 1 },
  'str.lt': { fn: 'textLt', arity: 2 },
  'str.lte': { fn: 'textLte', arity: 2 },
  'str.gt': { fn: 'textGt', arity: 2 },
  'str.gte': { fn: 'textGte', arity: 2 },
}

/** The key field of the keyed list a read gives, where it reads one. */
const keyedField = (scope: Scope, node: Node.Node): Option.Option<string> => {
  const field = declaredKeyOfNode(node)
  if (Option.isSome(field) && Node.$is('Path')(node) && node.bound !== undefined)
    refuse(scope, 'a keyed list inside a row of another list')
  return field
}

/** Whether a node's value is a keyed list already held by its key, so a write of it needs no check of its keys. */
const keyedValued = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: path => Option.isSome(declaredKeyOfNode(path)),
    Call: ({ op, args }) => op.id === 'arr.append' && args.length > 0 && keyedValued(args[0]!),
    If: ({ then, otherwise }) => keyedValued(then) && keyedValued(otherwise),
    Match: () => false,
    Opaque: () => false,
    Rows: rows =>
      (rows.fold.id === 'patch' || rows.fold.id === 'keep') &&
      Option.isSome(declaredKeyOfNode(Node.rowsSource(rows.over))),
  })

const lowerCall = (scope: Scope, call: Node.Call): J.Js => {
  const { op, args } = call
  if (Node.isForeign(op))
    return refuse(scope, `the custom operation ${Node.foreignName(op)} has no lowering`)
  const unit = scope.unit
  if (op.id === 'null.coalesce') {
    if (args.length !== 2) return refuse(scope, 'null.coalesce of other than two operands')
    // A value decides whatever the fallback holds or refuses, so the fallback runs only for null.
    const held = temp(scope)
    return J.choose(
      J.binary('===', J.assign(held, lower(scope, args[0]!)), J.value(null)),
      lower(scope, args[1]!),
      J.name(held),
    )
  }
  if (op.id === 'rec.make' || op.id === 'arr.append') {
    // A field the Schema holds as an Effect `Option` takes its value as some: no page without Effect holds one.
    const fields = op.id === 'rec.make' ? args[0] : args.length > 2 ? args[1] : undefined
    if (
      fields !== undefined &&
      !(
        Node.$is('Lit')(fields) &&
        Array.isArray(fields.value) &&
        fields.value.every(each => Array.isArray(each) && each[1] === false)
      )
    )
      return refuse(
        scope,
        `${op.id} of fields not all known to be held as they are, not as an Option`,
      )
  }
  if (op.id === 'rec.make')
    return J.invoke(
      use(unit, 'record'),
      args.map(arg => lower(scope, arg)),
    )
  if (op.id === 'arr.append') {
    if (args.length < 2) return refuse(scope, 'arr.append without an element')
    const keyed = keyedField(scope, args[0]!)
    if (Option.isNone(keyed) && !Node.$is('Path')(args[0]!) && !Node.$is('Lit')(args[0]!))
      return refuse(scope, 'arr.append to a list that is not read from the state')
    const lowered = args.map(arg => lower(scope, arg))
    return Option.match(keyed, {
      onNone: () => J.invoke(use(unit, 'append'), lowered),
      onSome: field =>
        J.invoke(use(unit, 'appendKeyed'), [lowered[0]!, J.value(field), ...lowered.slice(1)]),
    })
  }
  const known = calls[op.id]
  if (known === undefined) return refuse(scope, `the operator ${op.id} has no lowering`)
  if (known.arity !== undefined && args.length !== known.arity)
    return refuse(scope, `${op.id} of ${args.length} operands`)
  return J.invoke(
    use(unit, known.fn),
    args.map(arg => lower(scope, arg)),
  )
}

const lowerPath = (scope: Scope, path: Node.PathNode): J.Js => {
  const [base, segments] =
    path.bound === undefined
      ? scope.root(path.segments)
      : [
          J.name(
            scope.elements.get(path.bound) ??
              refuse(scope, 'a read of an element outside the fold that binds it'),
          ),
          path.segments,
        ]
  const at = use(scope.unit, 'at')
  return J.invoke(use(scope.unit, 'read'), [
    segments.reduce<J.Js>((from, segment) => J.invoke(at, [from, J.value(segment)]), base),
  ])
}

/** A function of one element, holding the temporaries its body needs. */
const overElement = (scope: Scope, binder: Node.Binder, body: (inner: Scope) => J.Js): J.Js => {
  const element = fresh(scope.unit, 'e')
  const inner: Scope = {
    ...scope,
    temps: [],
    elements: new Map(scope.elements).set(binder, element),
    stepped: new Map(),
  }
  const result = body(inner)
  return J.arrow([element], [J.lets(inner.temps), J.returns(result)])
}

const folds = ['any', 'every', 'count', 'find', 'keep', 'patch'] as const
type LoweredFold = (typeof folds)[number]
const isLoweredFold = (id: Node.RowsFold): id is LoweredFold =>
  (folds as ReadonlyArray<string>).includes(id)

const lowerRows = (scope: Scope, rows: Node.Rows): J.Js => {
  const unit = scope.unit
  const id = rows.fold.id
  if (!isLoweredFold(id)) return refuse(scope, `the fold ${id} has no lowering`)
  const source = Node.RowsOver.$match(rows.over, {
    List: ({ list }) => list,
    Related: () => refuse(scope, 'a fold over related rows'),
  })
  if (!Node.$is('Path')(source)) return refuse(scope, 'a fold over a list not read from the state')
  const keyed = keyedField(scope, source)
  const list = temp(scope)
  // The body's functions, held in temporaries where a keyed list may read them twice.
  const bodies: Array<J.Js> = []
  const held = (fn: J.Js): J.Js => {
    if (Option.isNone(keyed)) return fn
    const name = temp(scope)
    bodies.push(J.assign(name, fn))
    return J.name(name)
  }
  const where = held(
    Option.match(rows.where, {
      onNone: () => J.arrow([], [J.returns(J.value(true))]),
      onSome: test => overElement(scope, rows.binder, inner => lower(inner, test)),
    }),
  )
  const rest: ReadonlyArray<J.Js> =
    id === 'patch'
      ? [
          hoist(unit, 'f', J.list(rows.set.map(([field]) => J.value(field)))),
          held(
            overElement(scope, rows.binder, inner =>
              J.list(rows.set.map(([, value]) => lower(inner, value))),
            ),
          ),
        ]
      : id === 'find'
        ? Option.toArray(
            Option.map(rows.value, node =>
              held(overElement(scope, rows.binder, inner => lower(inner, node))),
            ),
          )
        : []
  const over = (elements: J.Js): J.Js => J.invoke(use(unit, id), [elements, where, ...rest])
  const scanned = over(J.invoke(use(unit, 'rows'), [J.value(id), J.name(list)]))
  const read = J.sequence([J.assign(list, lower(scope, source)), ...bodies])
  if (Option.isNone(keyed)) return J.sequence([read, scanned])
  const field = J.value(keyed.value)
  const writes = id === 'keep' || id === 'patch'
  const result = temp(scope)
  // A fold that writes a keyed list holds what it gives by key, as the list's `rebuild` does.
  const scan = writes
    ? J.choose(
        J.binary('===', J.assign(result, scanned), J.name(list)),
        J.name(list),
        J.invoke(use(unit, 'rebuild'), [J.name(result), field]),
      )
    : scanned
  const pin = pinOf(rows)
  if (Option.isNone(pin) || pin.value.field !== keyed.value) return J.sequence([read, scan])
  const { negated } = pin.value
  if (negated && id !== 'keep') return J.sequence([read, scan])
  const key = temp(scope)
  const one = temp(scope)
  const pinnedRows = J.assign(
    one,
    J.invoke(use(unit, 'pinned'), [J.name(list), field, J.name(key)]),
  )
  const answered = (() => {
    switch (id) {
      case 'every':
        // Every other row fails the pinned test, so `every` is false wherever there is one.
        return J.choose(
          J.binary('>', J.member(J.name(list), 'length'), J.member(pinnedRows, 'length')),
          J.value(false),
          over(J.name(one)),
        )
      case 'keep':
        return negated
          ? J.choose(
              J.binary('===', J.assign(result, over(pinnedRows)), J.name(one)),
              J.name(list),
              J.invoke(use(unit, 'remove'), [J.name(list), field, J.name(key)]),
            )
          : J.choose(
              J.binary(
                '&&',
                J.binary('===', J.assign(result, over(pinnedRows)), J.name(one)),
                J.binary('===', J.member(J.name(list), 'length'), J.member(J.name(one), 'length')),
              ),
              J.name(list),
              J.invoke(use(unit, 'rebuild'), [J.name(result), field]),
            )
      case 'patch':
        return J.choose(
          J.binary('===', J.assign(result, over(pinnedRows)), J.name(one)),
          J.name(list),
          J.invoke(use(unit, 'replace'), [
            J.name(list),
            field,
            J.name(key),
            J.member(J.name(result), '0'),
          ]),
        )
      default:
        return over(pinnedRows)
    }
  })()
  const pinValue = J.arrow(
    [],
    (() => {
      const inner: Scope = { ...scope, temps: [] }
      const lowered = lower(inner, pin.value.value)
      return [J.lets(inner.temps), J.returns(lowered)]
    })(),
  )
  return J.sequence([
    read,
    J.choose(
      J.binary(
        '&&',
        J.invoke(J.member(J.name('Array'), 'isArray'), [J.name(list)]),
        J.binary('!==', J.assign(key, J.invoke(use(unit, 'pin'), [pinValue])), J.value(undefined)),
      ),
      answered,
      scan,
    ),
  ])
}

const lowerOpaque = (scope: Scope, opaque: Node.Opaque): J.Js => {
  const stands = opaque.stands
  if (stands === undefined) return refuse(scope, `the opaque term ${opaque.name}`)
  const element = scope.elements.get(stands.binder)
  if (element === undefined) return refuse(scope, `${opaque.name} outside the fold it is placed in`)
  if (!isTransition(stands.child)) return refuse(scope, `${opaque.name} steps no transition`)
  const unit = scope.unit
  const child = stands.child
  const stepOf =
    unit.children.get(child) ??
    (() => {
      const made = hoist(
        unit,
        'c',
        lowerStep(
          unit,
          child,
          Option.map(child.stateSchema, schema => schema.ast),
        ),
      )
      unit.children.set(child, made)
      return made
    })()
  // The row's step runs once, where the first field that needs it is asked for.
  let row = scope.stepped.get(child)
  if (row === undefined) {
    row = temp(scope)
    scope.stepped.set(child, row)
  }
  const [input, supplied] = [scope.root(['input'])[0], scope.root(['supplied'])[0]]
  return J.invoke(use(unit, 'field'), [
    J.choose(
      J.binary('===', J.name(row), J.value(undefined)),
      J.assign(
        row,
        J.invoke(use(unit, 'stepped'), [J.invoke(stepOf, [J.name(element), input, supplied])]),
      ),
      J.name(row),
    ),
    J.value(stands.field),
  ])
}

const lower = (scope: Scope, node: Node.Node): J.Js =>
  Node.$match(node, {
    Lit: ({ value }) =>
      value !== null && typeof value === 'object'
        ? hoist(scope.unit, 'k', J.value(value))
        : J.value(value === undefined ? null : value),
    Path: path => lowerPath(scope, path),
    Call: call => lowerCall(scope, call),
    If: ({ cond, then, otherwise }) => {
      const held = temp(scope)
      return J.choose(
        J.binary(
          '===',
          J.assign(held, J.invoke(use(scope.unit, 'branch'), [lower(scope, cond)])),
          J.value(true),
        ),
        lower(scope, then),
        J.choose(
          J.binary('===', J.name(held), J.value(false)),
          lower(scope, otherwise),
          J.value(null),
        ),
      )
    },
    Match: ({ on, cases, otherwise }) => {
      const held = temp(scope)
      const fallback = Option.match(otherwise, {
        onNone: () => J.invoke(use(scope.unit, 'unmatched'), [J.name(held)]),
        onSome: arm => lower(scope, arm),
      })
      const chosen = cases.reduceRight<J.Js>(
        (rest, [label, arm]) =>
          J.choose(
            J.binary('===', J.name(held), J.value(Node.wellFormed(label))),
            lower(scope, arm),
            rest,
          ),
        fallback,
      )
      return J.sequence([
        J.assign(held, J.invoke(use(scope.unit, 'subject'), [lower(scope, on)])),
        chosen,
      ])
    },
    Opaque: opaque => lowerOpaque(scope, opaque),
    Rows: rows => lowerRows(scope, rows),
  })

// Input checks -------------------------------------------------------------

// Effect reads a field named after a member of `Object.prototype` only as an own property.
const prototypeKeys: ReadonlySet<PropertyKey> = new Set<PropertyKey>(
  Reflect.ownKeys(Object.prototype),
).add('__proto__') // state: a fixed set read once, never written

const and = (parts: ReadonlyArray<J.Js>): J.Js =>
  parts.length === 0 ? J.value(true) : parts.reduce((all, part) => J.binary('&&', all, part))

const isArray = (value: J.Js): J.Js => J.invoke(J.member(J.name('Array'), 'isArray'), [value])

const either = (parts: ReadonlyArray<J.Js>): J.Js =>
  parts.length === 0 ? J.value(false) : parts.reduce((any, part) => J.binary('||', any, part))

const obeys = (unit: Unit, rule: Rule, value: J.Js): J.Js =>
  Match.valueTags(rule, {
    Finite: () => J.invoke(J.member(J.name('Number'), 'isFinite'), [value]),
    Int: () => J.invoke(J.member(J.name('Number'), 'isSafeInteger'), [value]),
    // NaN is below every bound, as Effect's `Order.Number` orders it: `>=` fails it, `!(>)` takes it.
    Min: ({ bound, exclusive }) => J.binary(exclusive ? '>' : '>=', value, J.value(bound)),
    Max: ({ bound, exclusive }) => J.not(J.binary(exclusive ? '>=' : '>', value, J.value(bound))),
    MinLength: ({ length }) => J.binary('>=', J.member(value, 'length'), J.value(length)),
    MaxLength: ({ length }) => J.binary('<=', J.member(value, 'length'), J.value(length)),
    Pattern: ({ source, flags }) =>
      J.invoke(
        J.member(
          // A global or sticky pattern remembers where it stopped, so each test gets its own.
          flags.includes('g') || flags.includes('y')
            ? J.pattern(source, flags)
            : hoist(unit, 'p', J.pattern(source, flags)),
          'test',
        ),
        [value],
      ),
    NoNul: () => J.not(J.invoke(J.member(value, 'includes'), [J.value('\u0000')])),
  })

const admits = (scope: Scope, check: PortableCheck, value: J.Js): J.Js =>
  Match.valueTags(check, {
    Anything: () => J.value(true),
    Literals: ({ values }) => either(values.map(each => J.binary('===', value, J.value(each)))),
    Number: ({ rules }) =>
      and([
        J.binary('===', J.typeOf(value), J.value('number')),
        ...rules.map(rule => obeys(scope.unit, rule, value)),
      ]),
    Text: ({ rules }) =>
      and([
        J.binary('===', J.typeOf(value), J.value('string')),
        ...rules.map(rule => obeys(scope.unit, rule, value)),
      ]),
    Struct: ({ fields }) =>
      fields.length === 0
        ? J.binary(
            '&&',
            J.binary('!==', value, J.value(null)),
            J.binary('!==', value, J.value(undefined)),
          )
        : and([
            J.binary('===', J.typeOf(value), J.value('object')),
            J.binary('!==', value, J.value(null)),
            J.not(isArray(value)),
            ...fields.map(field =>
              J.choose(
                prototypeKeys.has(field.name)
                  ? J.invoke(J.member(J.name('Object'), 'hasOwn'), [value, J.value(field.name)])
                  : J.binary('in', J.value(field.name), value),
                admits(scope, field.check, J.member(value, field.name)),
                J.value(field.optional),
              ),
            ),
          ]),
    List: ({ keyed, elements, rest, rules }) => {
      if (keyed !== undefined) return refuse(scope, 'a keyed list in the input')
      if (elements.length > 0 || rest.length !== 1) return refuse(scope, 'a tuple in the input')
      const element = fresh(scope.unit, 'x')
      return and([
        isArray(value),
        J.invoke(J.member(value, 'every'), [
          J.arrow([element], [J.returns(admits(scope, rest[0]!, J.name(element)))]),
        ]),
        ...rules.map(rule => obeys(scope.unit, rule, value)),
      ])
    },
    Union: ({ members }) => either(members.map(member => admits(scope, member, value))),
    Option: () => refuse(scope, 'an Option, which a page without Effect cannot hold'),
    Tested: () => refuse(scope, 'a check that has no plain form'),
  })

// The state ---------------------------------------------------------------

const resolved = (ast: SchemaAST.AST): SchemaAST.AST =>
  SchemaAST.isSuspend(ast) ? ast.thunk() : ast

/** Whether the state Schema holds an Effect `Option` anywhere, which a page without Effect cannot hold. */
const holdsOption = (ast: SchemaAST.AST, seen: Set<SchemaAST.AST> = new Set()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  if (Option.isSome(optionInner(ast))) return true
  const next = resolved(ast)
  if (next !== ast) return holdsOption(next, seen)
  if (SchemaAST.isObjects(ast))
    return (
      ast.propertySignatures.some(property => holdsOption(property.type, seen)) ||
      ast.indexSignatures.some(signature => holdsOption(signature.type, seen))
    )
  if (SchemaAST.isArrays(ast))
    return [...ast.elements, ...ast.rest].some(element => holdsOption(element, seen))
  if (SchemaAST.isUnion(ast)) return ast.types.some(member => holdsOption(member, seen))
  if (SchemaAST.isDeclaration(ast))
    return ast.typeParameters.some(parameter => holdsOption(parameter, seen))
  return false
}

/** The key field where `target` is a keyed list of the state; refused where it lies inside one. */
const keyedTarget = (
  scope: Scope,
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Option.Option<string> => {
  let ast: SchemaAST.AST | undefined = state
  for (const segment of target) {
    if (ast === undefined) return Option.none()
    const current: SchemaAST.AST = resolved(ast)
    if (Option.isSome(declaredKeyOfAst(current))) refuse(scope, 'a write inside a keyed list')
    ast = SchemaAST.isObjects(current)
      ? current.propertySignatures.find(property => property.name === segment)?.type
      : SchemaAST.isArrays(current)
        ? (current.rest[0] ?? current.elements[Number(segment)])
        : undefined
  }
  return ast === undefined ? Option.none() : declaredKeyOfAst(resolved(ast))
}

// The step ----------------------------------------------------------------

const failure = (unit: Unit, why: Readonly<Record<string, unknown>>): J.Js =>
  hoist(unit, 'r', J.value({ ok: false, why }))

/** The checks a write makes of the state before the step, as `variantRefusal` makes them. */
const variantChecks = (
  unit: Unit,
  write: TransitionWrite<unknown, unknown, unknown, unknown>,
  target: J.Js,
  value: J.Js,
): ReadonlyArray<J.Statement> =>
  Result.match(write.variant, {
    onFailure: detail => [J.run(J.invoke(use(unit, 'blocked'), [target, J.value(detail)]))],
    onSuccess: ({ checks, tagWrite }) => [
      ...Option.toArray(tagWrite).map(({ at, tag }) =>
        J.run(
          J.invoke(use(unit, 'keepsTag'), [
            J.name('state'),
            target,
            value,
            J.value(at),
            J.value(tag),
          ]),
        ),
      ),
      ...checks.map(({ at, tag, allowed }) =>
        J.run(
          J.invoke(use(unit, 'variant'), [
            J.name('state'),
            target,
            J.value(at),
            J.value(tag),
            J.value(allowed),
          ]),
        ),
      ),
    ],
  })

/**
 * The step of `transition` as a function `(state, input, supplied)`: its
 * input checks, its guard, its writes and its emitted records, in the order
 * `Transition.step` asks them.
 */
const lowerStep = (
  unit: Unit,
  transition: Transition<unknown, unknown, unknown, unknown>,
  stateAst: Option.Option<SchemaAST.AST>,
): J.Js => {
  const state = Option.getOrThrowWith(
    stateAst,
    () =>
      new Unlowerable({
        at: 'state',
        detail: 'the transition has no state Schema; lower the machine it is placed in',
      }),
  )
  const base: Scope = {
    unit,
    at: 'state',
    temps: [],
    elements: new Map(),
    stepped: new Map(),
    root: segments =>
      segments[0] === 'state'
        ? [J.name('state'), segments.slice(1)]
        : segments[0] === 'input'
          ? [J.name('input'), segments.slice(1)]
          : segments[0] === 'supplied'
            ? [J.name('sp'), segments.slice(1)]
            : refuse(base, `a read of ${Path.format(segments)}, outside state, input and supplied`),
  }
  if (holdsOption(state))
    refuse(base, 'the state holds an Option, which a page without Effect cannot hold')
  const scope = (at: string): Scope => ({ ...base, at })
  const checkOf = (at: string, check: Transition<unknown, unknown>['accepts']['input']) =>
    Option.match(portableCheck(check), {
      onNone: () => refuse(scope(at), 'a check that has no plain form'),
      onSome: portable =>
        admits(scope(at), portable, J.name(at === 'input check' ? 'input' : 'sp')),
    })
  const inputCheck = checkOf('input check', transition.accepts.input)
  const suppliedCheck = checkOf('supplied check', transition.accepts.supplied)
  const guarded: ReadonlyArray<J.Statement> =
    Node.$is('Lit')(transition.when.node) && transition.when.node.value === true
      ? []
      : [
          J.attempt(
            [
              J.constant('g', lower(scope('guard'), transition.when.node)),
              J.when(J.binary('!==', J.name('g'), J.value(true)), [
                J.returns(J.invoke(use(unit, 'unguarded'), [J.name('g')])),
              ]),
            ],
            'error',
            [J.returns(J.invoke(use(unit, 'guardRefused'), [J.name('error')]))],
          ),
        ]
  const values = transition.writes.map((write, index) =>
    J.constant(
      `v${index}`,
      lower(scope(`the write to ${Path.format(write.target)}`), write.value.node),
    ),
  )
  const emits = transition.emits.map(entry => {
    const at = scope(`the emitted ${entry.tag}`)
    const record = J.record([
      ['_tag', J.value(entry.tag)],
      ...entry.fields.map(([field, node]) => [field, lower(at, node)] as const),
    ])
    const push = J.run(J.invoke(J.member(J.name('emitted'), 'push'), [record]))
    return Option.match(entry.when, {
      onNone: () => push,
      onSome: when => J.when(J.binary('===', lower(at, when), J.value(true)), [push]),
    })
  })
  const writes = transition.writes.flatMap((write, index) => {
    const target = hoist(unit, 'w', J.value(write.target))
    const value = J.name(`v${index}`)
    const stored = Option.match(
      keyedTarget(scope(`the write to ${Path.format(write.target)}`), state, write.target),
      {
        onNone: () => value,
        onSome: field =>
          keyedValued(write.value.node)
            ? value
            : J.invoke(use(unit, 'rebuild'), [value, J.value(field)]),
      },
    )
    return [
      ...variantChecks(unit, write, target, value),
      J.run(J.assign('n', J.invoke(use(unit, 'put'), [J.name('s'), target, stored]))),
      J.when(J.binary('!==', J.name('n'), J.name('s')), [
        J.run(J.invoke(J.member(J.name('writes'), 'push'), [target])),
        J.run(J.assign('s', J.name('n'))),
      ]),
    ]
  })
  return J.arrow(
    ['state', 'input', 'supplied'],
    [
      J.constant(
        'sp',
        J.choose(
          J.binary(
            '||',
            J.binary('===', J.name('supplied'), J.value(undefined)),
            J.binary('===', J.name('supplied'), J.value(null)),
          ),
          J.record([]),
          J.name('supplied'),
        ),
      ),
      J.when(J.not(inputCheck), [J.returns(failure(unit, { _tag: 'Input' }))]),
      J.when(J.not(suppliedCheck), [J.returns(failure(unit, { _tag: 'Supplied' }))]),
      J.lets(base.temps),
      ...guarded,
      J.attempt(
        [
          ...values,
          J.constant('emitted', J.list([])),
          ...emits,
          J.constant('writes', J.list([])),
          J.lets(['s', 'n']),
          J.run(J.assign('s', J.name('state'))),
          ...writes,
          J.returns(
            J.record([
              ['ok', J.value(true)],
              ['state', J.name('s')],
              ['emitted', J.name('emitted')],
              ['writes', J.name('writes')],
            ]),
          ),
        ],
        'error',
        [J.returns(J.invoke(use(unit, 'refused'), [J.name('error')]))],
      ),
    ],
  )
}

const unitOf = (): Unit => ({ imports: new Set(), constants: [], children: new Map(), count: 0 })

const moduleOf = (unit: Unit, exported: J.Js): J.Module => ({
  runtime,
  imports: [...unit.imports],
  constants: unit.constants,
  exported,
})

/** The module whose default export is `transition`'s step, read against `state` (its own state Schema where omitted). */
export const lowerTransition = (
  transition: Transition<unknown, unknown, unknown, unknown>,
  state: Option.Option<SchemaAST.AST> = Option.map(transition.stateSchema, schema => schema.ast),
): J.Module => {
  const unit = unitOf()
  return moduleOf(unit, lowerStep(unit, transition, state))
}

/** The module whose default export steps `machine` by a message `{ _tag, input, supplied? }`. */
export const lowerMachine = (
  machine: Machine<unknown, Readonly<Record<string, unknown>>>,
): J.Module => {
  const unit = unitOf()
  const state = Option.some(machine.stateSchema.ast)
  const arms = Object.entries(machine.transitions).map(([tag, transition]) => {
    if (!isTransition(transition))
      throw new Unlowerable({ at: tag, detail: 'the arm is not a transition' })
    try {
      return [tag, hoist(unit, 'a', lowerStep(unit, transition, state))] as const
    } catch (error) {
      if (error instanceof Unlowerable)
        throw new Unlowerable({ at: `${tag}, ${error.at}`, detail: error.detail })
      throw error
    }
  })
  const table = hoist(unit, 'm', J.record(arms))
  const tag = J.member(J.name('message'), '_tag')
  return moduleOf(
    unit,
    J.arrow(
      ['state', 'message'],
      [
        J.returns(
          J.choose(
            J.invoke(J.member(J.name('Object'), 'hasOwn'), [table, tag]),
            J.invoke(J.index(table, tag), [
              J.name('state'),
              J.member(J.name('message'), 'input'),
              J.choose(
                J.binary('in', J.value('supplied'), J.name('message')),
                J.member(J.name('message'), 'supplied'),
                J.record([]),
              ),
            ]),
            J.invoke(use(unit, 'unknownMessage'), [tag]),
          ),
        ),
      ],
    ),
  )
}

/** The module whose default export evaluates `node` against an environment: `{ ok, value }` or `{ ok: false, refusal }`. */
export const lowerExpression = (node: Node.Node): J.Module => {
  const unit = unitOf()
  const scope: Scope = {
    unit,
    at: 'expression',
    temps: [],
    elements: new Map(),
    stepped: new Map(),
    root: segments => [J.name('env'), segments],
  }
  const lowered = lower(scope, node)
  return moduleOf(
    unit,
    J.arrow(
      ['env'],
      [
        J.lets(scope.temps),
        J.attempt(
          [
            J.returns(
              J.record([
                ['ok', J.value(true)],
                ['value', lowered],
              ]),
            ),
          ],
          'error',
          [J.returns(J.invoke(use(unit, 'answerRefused'), [J.name('error')]))],
        ),
      ],
    ),
  )
}
