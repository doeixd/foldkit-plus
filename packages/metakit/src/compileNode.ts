/**
 * A term as plain JavaScript: each node kind written as the code that gives
 * evaluation's answer, an operator as a call of its runtime function, a fold
 * as a loop over the rows with its body as a function of one row, and a
 * keyed list's pinned row found through its index, as a held list finds it.
 * A refusal is thrown and caught by the step, so only what may pass a
 * refusal by (`null.coalesce`, a branch not taken, `any` and `every`) is
 * written as anything but a call.
 */
import { listCall } from './listEdit.js'
import { Option, Result } from 'effect'
import { Absent } from './absent.js'
import { literalOfOptions, plainLiteral } from './compileHeld.js'
import { itemsOf } from './chainItems.js'
import {
  declaredBy,
  endRead,
  fieldInto,
  type Given,
  type Into,
  logicalParts,
  partInto,
  payloadAt,
  placeInto,
  readDeclaredAt,
} from './compileGiven.js'
import { heldAst, ofEach, readAgainOf } from './compileHeldAgain.js'
import * as J from './compileJs.js'
import { keyedSourceOf, sourceAsts } from './compileKeyedSource.js'
import { fieldNames, givesOptionLiteral, appendHasOptionKey } from './compileOptionFields.js'
import { lowerRows } from './compileRows.js'
import { readValue, setsFor, termReader } from './compileSets.js'
import {
  hoist,
  lowerBranch,
  refuse,
  refuser,
  temp,
  use,
  useStructured,
  type Scope,
} from './compileScope.js'
import { readSelectorShape, sameSelector } from './keyRow.js'
import type * as Lowered from './lowered.js'
import { formAt } from './heldRead.js'
import * as Node from './node.js'
import { guideAgainOf, saysAlike } from './guideOnce.js'
import { partsMoveAsHeld } from './heldAlike.js'
import { isAsPlace } from './placeGuided.js'
import { inOption, leavesOut } from './placeParts.js'
import { UNDECLARED_OPTION } from './portable.js'
import { fieldList, type ListedField, literalFields } from './recordFields.js'
import { elementAstOfList, itemPlace } from './listElement.js'
import { nodeListAst } from './nodeListAst.js'
import {
  declaresSet,
  isOptionAst,
  keyedByOptionField,
  listElementAsts,
  ofPath,
  walkAstOptions,
} from './passes/heldAsts.js'
import { comparesWhole } from './readOnce.js'

/** The runtime function of each core operator a lowering writes as one call, by id. */
const calls: Partial<
  Record<
    Node.CoreOpId,
    {
      readonly fn: keyof typeof Lowered
      readonly arity?: number
    }
  >
> = {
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

/** The field list of a record of `values` for what takes it: a write leaves out what its place does of the fields given none. */
const storedNames = (
  names: ReadonlyArray<string>,
  values: ReadonlyArray<Node.Node>,
  into: Into,
): ReadonlyArray<ListedField> => {
  const given = literalFields(names, values)
  const isRead = into !== 'unsaid' && (into === 'presence' || Option.isNone(into))
  return fieldList(
    names.slice(0, values.length),
    names.slice(values.length).filter(name => isRead || !leavesOut(placeInto(into), given, name)),
  )
}

/** `value` as it is held, where `from` is the Schema of the place it is read from. */
const lowerHeld = (scope: Scope, value: Node.Node, from: Given): J.Js =>
  Option.match(readAgainOf(value), {
    onNone: () => lower(scope, value, undefined, Option.map(from, inOption)),
    onSome: ([read, place]) =>
      J.invoke(use(scope.unit, 'heldAgain'), [
        lowerHeld(scope, read, from),
        hoist(scope.unit, 'g', J.value(place)),
      ]),
  })

/** The place a write puts the value of a term at, by its Schema; none for a term that gives one to another. */
const lowerCall = (
  scope: Scope,
  call: Node.Call,
  edit = false,
  into: Into = Option.none(),
): J.Js => {
  const { op, args } = call
  const listSource = () => lower(scope, args[0]!, edit ? 'edit' : undefined)
  if (Node.isForeign(op))
    return refuse(scope, `the custom operation ${Node.foreignName(op)} has no lowering`, call)
  const unit = scope.unit
  if (op.id === 'null.coalesce') {
    if (args.length !== 2) return refuse(scope, 'null.coalesce of other than two operands', call)
    // A value decides whatever the fallback holds or refuses, so the fallback runs only for null.
    const held = temp(scope)
    return J.choose(
      J.binary('===', J.assign(held, lower(scope, args[0]!, undefined, into)), J.value(null)),
      lower(scope, args[1]!, undefined, into),
      J.name(held),
    )
  }
  if (op.id === 'rec.make') {
    const names = args.length > 0 ? fieldNames(args[0]!, 'rec.make', args.length - 1) : undefined
    if (names === undefined) return refuse(scope, 'rec.make of fields not statically known', call)
    return J.invoke(use(unit, 'record'), [
      hoist(unit, 'k', J.value(storedNames(names, args.slice(1), into))),
      ...args.slice(1).map((arg, at) => lower(scope, arg, undefined, fieldInto(into, names[at]))),
    ])
  }
  if (op.id === 'value.as') {
    const [value, place] = args
    if (value === undefined || place === undefined || !Node.$is('Lit')(place))
      return refuse(scope, 'value.as of a place not statically known', call)
    const guide = hoist(unit, 'g', J.value(place.value))
    const by = place.value
    const isStored =
      isAsPlace(by) &&
      Option.exists(placeInto(into), ast =>
        Option.exists(Result.getSuccess(guideAgainOf(inOption(ast))), again =>
          saysAlike(again, by),
        ),
      )
    const each = isStored
      ? ofEach(value, one => Node.Call({ op, args: [one, place] }))
      : Option.none()
    if (Option.isSome(each)) return lower(scope, each.value, undefined, into)
    const held = isStored ? heldAst(scope, value) : Option.none()
    if (Option.isSome(held)) {
      const from = inOption(held.value)
      const moves = Option.exists(placeInto(into), to => partsMoveAsHeld(from, to))
      const again = J.invoke(use(unit, 'heldAgain'), [
        lowerHeld(scope, value, held),
        guide,
        ...(moves ? [] : [lower(scope, value)]),
      ])
      return payloadAt(scope, into, logicalParts(scope, into, again, moves ? from : undefined))
    }
    return payloadAt(
      scope,
      into,
      logicalParts(scope, into, J.invoke(use(unit, 'readAgain'), [lower(scope, value), guide])),
    )
  }
  // The place of a row a write puts in the list.
  const rowInto: Into = edit
    ? Option.match(
        Option.flatMap(nodeListAst(args[0]!), list => elementAstOfList(list)),
        { onNone: (): Into => 'unsaid', onSome: (ast): Into => Option.some(ast) },
      )
    : Option.none()
  const items = edit ? Option.none() : itemsOf(call)
  if (op.id === 'arr.append' && Option.isSome(items)) {
    const count = items.value.length
    return items.value.reduce<J.Js>((list, item, at) => {
      const place =
        into === 'presence'
          ? Option.none()
          : partInto(
              into,
              Option.flatMap(placeInto(into), ast => itemPlace(ast, count, at)),
            )
      return J.invoke(use(unit, 'append'), [list, lower(scope, item, undefined, place)])
    }, J.value([]))
  }
  if (op.id === 'arr.append') {
    if (args.length < 2) return refuse(scope, 'arr.append without an element', call)
    const keyedSource = keyedSourceOf(scope, args[0]!)
    const declared =
      keyedSource.kind === 'declared' ? Option.some(keyedSource.field) : Option.none<string>()
    const structured = keyedSource.kind === 'declared' ? keyedSource.structured : undefined
    const listAsts = sourceAsts(scope, args[0]!)
    if (
      Option.isSome(declared) &&
      (keyedByOptionField(refuser(scope, call), listAsts, declared.value) ||
        appendHasOptionKey(scope, args, declared.value))
    )
      return refuse(
        scope,
        `arr.append of a keyed list keyed by an Option field "${declared.value}"`,
        call,
      )
    if (declaresSet(listElementAsts(listAsts)))
      return refuse(scope, 'arr.append of a row holding a declared set', call)
    const keyed = keyedSource.kind !== 'none'
    if (
      !keyed &&
      !Node.$is('Path')(args[0]!) &&
      !Node.$is('Lit')(args[0]!) &&
      !(Node.$is('Call')(args[0]!) && args[0]!.op.id === 'arr.append')
    )
      return refuse(scope, 'arr.append to a list that is not read from the state', call)
    const appendFn =
      structured !== undefined
        ? useStructured(unit, 'append')
        : use(unit, keyed ? 'appendKeyed' : 'append')
    const structuredArgs: ReadonlyArray<J.Js> =
      structured !== undefined ? [J.value(structured.id)] : []
    if (args.length === 2)
      return J.invoke(appendFn, [
        listSource(),
        ...structuredArgs,
        lower(scope, args[1]!, undefined, rowInto),
      ])
    const names = fieldNames(args[1]!, 'arr.append', args.length - 2)
    if (names === undefined) return refuse(scope, 'arr.append of fields not statically known', call)
    return J.invoke(appendFn, [
      listSource(),
      ...structuredArgs,
      hoist(unit, 'k', J.value(storedNames(names, args.slice(2), rowInto))),
      ...args
        .slice(2)
        .map((arg, at) => lower(scope, arg, undefined, fieldInto(rowInto, names[at]))),
    ])
  }
  if (op.id === 'arr.move' || op.id === 'arr.with') {
    const [list, selector, third, fourth] = args
    const keyedSource =
      list === undefined ? ({ kind: 'none' } as const) : keyedSourceOf(scope, list)
    const declaration = keyedSource.kind === 'declared' ? keyedSource.structured : undefined
    if (
      declaration === undefined ||
      list === undefined ||
      selector === undefined ||
      third === undefined
    ) {
      return refuse(scope, `the operator ${op.id} has no lowering for this list`, call)
    }
    if (op.id === 'arr.with' && args.length === 3) {
      return J.invoke(useStructured(unit, 'setAt'), [
        listSource(),
        J.value(declaration.id),
        lower(scope, selector),
        lower(scope, third, undefined, rowInto),
      ])
    }
    const shape = Node.$is('Lit')(selector) ? readSelectorShape(selector.value) : undefined
    if (
      op.id === 'arr.move' &&
      fourth !== undefined &&
      args.length === 4 &&
      shape !== undefined &&
      sameSelector(declaration.shape, shape)
    ) {
      return J.invoke(useStructured(unit, 'move'), [
        listSource(),
        J.value(declaration.shape),
        lower(scope, third),
        lower(scope, fourth),
      ])
    }
    return refuse(scope, `the operator ${op.id} does not use the declared structured key`, call)
  }
  const known = calls[op.id]
  if (known === undefined) return refuse(scope, `the operator ${op.id} has no lowering`, call)
  if (op.id !== 'null.isNull' && args.some(givesOptionLiteral))
    return refuse(scope, UNDECLARED_OPTION, call)
  // A page holds a keyed list as a table, which only a fold and `arr.append` read.
  if (args.some(arg => keyedSourceOf(scope, arg).kind !== 'none'))
    return refuse(scope, `${op.id} of a keyed list`, call)
  if (known.arity !== undefined && args.length !== known.arity)
    return refuse(scope, `${op.id} of ${args.length} operands`, call)
  const equality = comparesWhole(op.id)
  return J.invoke(use(unit, known.fn), [
    ...args.map(arg => {
      const value = lower(
        scope,
        arg,
        undefined,
        op.id === 'null.isNull' ? 'presence' : Option.none(),
      )
      return equality && scope.reads !== undefined
        ? J.invoke(J.member(scope.reads, 'compare'), [value])
        : value
    }),
    ...(equality ? setsFor(scope, args) : []),
  ])
}

/** `path`'s read; `rows` where it is the list a fold takes its rows from, read by its positions (`reads.list`). */
const lowerPath = (
  scope: Scope,
  path: Node.PathNode,
  rows = false,
  into: Into = Option.none(),
): J.Js => {
  const [base, segments] =
    path.bound === undefined
      ? scope.root(path.segments, path)
      : [
          J.name(
            scope.elements.get(path.bound) ??
              refuse(scope, 'a read of an element outside the fold that binds it', path),
          ),
          path.segments,
        ]
  const { options, leaf } =
    path.bound === undefined
      ? scope.read(path.segments, path)
      : (() => {
          const element = scope.elementAsts.get(path.bound)
          if (element === undefined) return { options: [], leaf: [] }
          return walkAstOptions(refuser(scope, path), element, segments)
        })()
  // Where no Option is declared, the form the path carries says how evaluation reads the position.
  const offset = path.segments.length - segments.length
  const unwrap = (expr: J.Js, position: number): J.Js => {
    const isOpt = options[position] || (position === segments.length && isOptionAst(ofPath(path)))
    const form: Node.HeldRead = isOpt ? 'option' : formAt(path.forms.positions, offset + position)
    if (scope.reads !== undefined && form !== 'exact') {
      const source = position === segments.length ? endRead(scope, expr, rows) : expr
      return J.invoke(J.member(scope.reads, 'open'), [source, J.value(form)])
    }
    switch (form) {
      case 'option':
        return J.invoke(use(scope.unit, 'unwrapOption'), [expr])
      case 'value':
        return J.invoke(use(scope.unit, 'declared'), [expr])
      case 'exact':
        return expr
      case 'storage':
        return J.invoke(use(scope.unit, 'unwrapOption'), [expr, J.value(true)])
    }
  }
  const at = scope.reads === undefined ? use(scope.unit, 'at') : J.member(scope.reads, 'at')
  const walked = segments.reduce<J.Js>(
    (from, segment, index) => unwrap(J.invoke(at, [from, J.value(segment)]), index + 1),
    unwrap(base, 0),
  )
  return readValue(scope, path, endRead(scope, walked, rows), rows, leaf, into)
}

/** `node` as an expression of the function `scope` writes. */
export const lower = (
  scope: Scope,
  node: Node.Node,
  takes?: Node.OpaqueGives['kind'] | 'edit',
  into: Into = Option.none(),
): J.Js => {
  const edit = takes === 'edit' || (takes === 'state' && listCall(node) !== undefined)
  return Node.$match(node, {
    Lit: lit => {
      if (lit.value === Absent) return use(scope.unit, 'ABSENT')
      const onRefuse = (reason: string) => refuse(scope, reason, lit)
      if (givesOptionLiteral(lit)) {
        const option = (held: J.Js) => J.invoke(use(scope.unit, 'toOption'), [held])
        const { code, from } = literalOfOptions(lit.value, option, onRefuse)
        return payloadAt(scope, into, logicalParts(scope, into, hoist(scope.unit, 'k', code), from))
      }
      const plain = plainLiteral(lit.value, onRefuse)
      return plain !== null && typeof plain === 'object'
        ? payloadAt(scope, into, logicalParts(scope, into, hoist(scope.unit, 'k', J.value(plain))))
        : J.value(plain)
    },
    Path: path => payloadAt(scope, into, lowerPath(scope, path, edit, into)),
    Call: call => {
      const value = lowerCall(scope, call, edit, into)
      return call.op.id === 'null.coalesce' || call.op.id === 'value.as'
        ? value
        : payloadAt(scope, into, value)
    },
    If: ({ cond, then, otherwise }) =>
      lowerBranch(
        scope,
        lower(scope, cond),
        lower(scope, then, edit ? 'edit' : undefined, into),
        lower(scope, otherwise, edit ? 'edit' : undefined, into),
      ),
    Match: ({ on, cases, otherwise }) => {
      const held = temp(scope)
      const subject = lower(scope, on)
      // The cases compare the subject made well formed; `unmatched` names it as it was given.
      const [given, fallback] = Option.match(otherwise, {
        onNone: (): readonly [J.Js, J.Js] => {
          const raw = temp(scope)
          return [J.assign(raw, subject), J.invoke(use(scope.unit, 'unmatched'), [J.name(raw)])]
        },
        onSome: (arm): readonly [J.Js, J.Js] => [subject, lower(scope, arm, undefined, into)],
      })
      const chosen = cases.reduceRight<J.Js>(
        (rest, [label, arm]) =>
          J.choose(
            J.binary('===', J.name(held), J.value(Node.wellFormed(label))),
            lower(scope, arm, undefined, into),
            rest,
          ),
        fallback,
      )
      return J.sequence([J.assign(held, J.invoke(use(scope.unit, 'subject'), [given])), chosen])
    },
    Opaque: opaque => refuse(scope, `the opaque term ${opaque.name}`, opaque),
    Rows: rows => {
      const passesOn =
        rows.fold.id === 'keep' || rows.fold.id === 'find' || rows.fold.id === 'patch'
      if (!passesOn && Option.exists(rows.value, givesOptionLiteral))
        return refuse(scope, UNDECLARED_OPTION, rows)
      // A fold's answer is read whole, whoever asks.
      const place = into === 'presence' ? Option.none() : into
      const result = lowerRows(
        scope,
        rows,
        lower,
        (inner, path) => lowerPath(inner, path, true),
        place,
      )
      // A find's callback already lowers its result into the destination.
      if (rows.fold.id === 'find') return result
      // A write takes the storage a removal or a patch leaves. A term is given its rows read.
      if ((rows.fold.id !== 'keep' && rows.fold.id !== 'patch') || takes === 'state')
        return payloadAt(scope, into, result)
      const source = Node.rowsSource(rows.over)
      const ended = endRead(scope, result)
      const placed = Node.$is('Path')(source)
        ? Option.flatMap(declaredBy(scope, source), ast =>
            readDeclaredAt(scope, ast, ended, rows, place),
          )
        : Option.none()
      return Option.getOrElse(placed, () =>
        rows.fold.id === 'keep' ? J.invoke(termReader(scope), [ended]) : result,
      )
    },
  })
}
