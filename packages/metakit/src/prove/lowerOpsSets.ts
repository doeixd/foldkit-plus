import { Option, SchemaAST } from 'effect'
import * as Node from '../node.js'
import { heldAt } from './placeRead.js'
import * as Path from '../path.js'
import { membersDroppingChecks } from '../absenceShape.js'
import { countOf } from './lowerLists.js'
import type { LowerCtx } from './lowerTerms.js'
import { positionSegments, type PathInfo } from './shape.js'
import {
  listWrite,
  readName,
  rows,
  unsupported,
  type Kind,
  type Lowerer,
  type Term,
  type ZArith,
  type ZBool,
  type ZExpr,
  type ZSet,
} from './lowerTypes.js'

/**
 * The solver's reading of lists as scalar sets, with the text length and the counts that go with
 * them. `sets` holds the set a path reads, for the model to read back.
 */
export const setReading = (ctx: LowerCtx) => {
  const { z3, solver, shape, never, flagVar, unsafe, codeOf, vars } = ctx
  const { strict, measure, opaque, length } = ctx

  const intSort = z3.Int.sort()
  const emptySet: ZSet = z3.EmptySet(intSort)
  const sets = new Map<string, ZSet>()
  const setElemSorts = new WeakMap<object, 'int' | 'text' | 'any'>()

  interface SetTerm {
    readonly set: ZSet
    readonly bad: ZBool
    readonly elemSort: 'int' | 'text' | 'any'
  }

  const tagSet = (set: ZSet, elemSort: 'int' | 'text' | 'any'): ZSet => {
    setElemSorts.set(set, elemSort)
    return set
  }

  /**
   * The members of a list whose Schema bounds its length are its held elements
   * (`lowerLists`), so a fold and `has` read one list. An element that may be
   * null leaves the two apart, which proves nothing extra: each is free.
   */
  const agree = (info: PathInfo, set: ZSet): void => {
    const positions = info.positions
    if (positions === undefined) return
    const elements = Array.from({ length: positions.max }, (_, index) => {
      const name = Path.format(positionSegments(info.segments, index))
      return [shape.paths.get(name), vars.get(name)] as const
    })
    // Membership already uses the count. Only a null within the held
    // positions can prevent agreement with the fold.
    if (
      elements.some(
        ([element], index) =>
          element?.flags.length !== info.flags.length + Number(positions.positionFlags.has(index)),
      )
    )
      return
    const values = elements.map(([, value]) => {
      if (value === undefined || !z3.isArith(value)) {
        throw unsupported(`the elements of "${Path.format(info.segments)}"`)
      }
      return value
    })
    const count = countOf(ctx, info)
    // A position past the count adds the first element again, which is held wherever any is.
    const [first] = values
    const members = values.reduce<ZSet>(
      (acc, value, index) =>
        z3.SetAdd(acc, index === 0 ? value : (z3.If(count.gt(index), value, first!) as ZArith)),
      emptySet,
    )
    const same = z3.And(
      z3.Implies(count.eq(0), set.eq(emptySet)),
      z3.Implies(count.gt(0), set.eq(members)),
    )
    solver.add(info.flags.length === 0 ? same : z3.Or(ctx.anyOf(info.flags), same))
  }

  const trySetOf = (term: Term, node: Node.Node): Option.Option<SetTerm> => {
    if (term.kind === 'set') {
      const set = term.value as ZSet
      return Option.some({ set, bad: never, elemSort: setElemSorts.get(set) ?? 'any' })
    }
    if (Node.$is('Lit')(node) && Array.isArray(node.value)) {
      if (node.value.length === 0) {
        return Option.some({ set: emptySet, bad: never, elemSort: 'any' })
      }
      if (node.value.every(el => typeof el === 'string')) {
        if (Node.holdsNul(node.value)) {
          return Option.some({ set: emptySet, bad: z3.Bool.val(true), elemSort: 'text' })
        }
        let acc: ZSet = emptySet
        for (const el of node.value) acc = z3.SetAdd(acc, z3.Int.val(codeOf(el)))
        return Option.some({ set: tagSet(acc, 'text'), bad: never, elemSort: 'text' })
      }
      if (node.value.every(el => typeof el === 'number')) {
        if (node.value.some(el => !Number.isFinite(el))) {
          return Option.some({ set: emptySet, bad: z3.Bool.val(true), elemSort: 'int' })
        }
        if (node.value.every(el => Number.isSafeInteger(el))) {
          let acc: ZSet = emptySet
          for (const el of node.value) acc = z3.SetAdd(acc, z3.Int.val(BigInt(el + 0)))
          return Option.some({ set: tagSet(acc, 'int'), bad: never, elemSort: 'int' })
        }
      }
      return Option.none()
    }
    if (Node.$is('Path')(node)) {
      const name = readName(node)
      const info = shape.paths.get(name)
      if (info?.setElement !== undefined) {
        let set = sets.get(name)
        if (set === undefined) {
          set = z3.Set.const(`set:${name}`, intSort)
          sets.set(name, set)
          setElemSorts.set(set, info.setElement)
          agree(info, set)
        }
        const bad = info.setValid === true ? never : flagVar(`setBad:${name}`)
        return Option.some({ set, bad, elemSort: info.setElement })
      }
    }
    return Option.none()
  }

  const requireSet = (id: Node.CoreOpId, term: Term, node: Node.Node): SetTerm =>
    Option.getOrElse(trySetOf(term, node), () => {
      throw unsupported(`${id} on an operand the solver does not read as a scalar set`)
    })

  const compatibleSetSort = (id: Node.CoreOpId, a: SetTerm, b: SetTerm): 'int' | 'text' | 'any' => {
    if (a.elemSort !== 'any' && b.elemSort !== 'any' && a.elemSort !== b.elemSort) {
      throw unsupported(`${id} across mixed element kinds`)
    }
    return a.elemSort !== 'any' ? a.elemSort : b.elemSort
  }

  const setElemOf = (
    id: Node.CoreOpId,
    term: Term,
    expected: 'int' | 'text' | 'any',
  ): { readonly elem: ZArith; readonly bad: ZBool; readonly sort: 'int' | 'text' } => {
    const val = term.value
    if (!z3.isArith(val) || !z3.isInt(val) || term.kind === 'bool' || term.kind === 'set') {
      throw unsupported(`${id} element is not an integer or text`)
    }
    const sort: 'int' | 'text' = term.kind === 'text' ? 'text' : 'int'
    if (expected !== 'any' && expected !== sort) {
      throw unsupported(`${id} element kind does not match the set`)
    }
    return { elem: val, bad: sort === 'int' ? unsafe(val) : never, sort }
  }

  /**
   * `arr.include` and `arr.exclude` as evaluation runs them (`setOp` in `ops/arrOps.ts`): a refused
   * operand or bad element of either operand first (before null), then a null list, then a null
   * element which changes nothing.
   */
  const setWrite =
    (id: 'arr.include' | 'arr.exclude', apply: (set: ZSet, elem: ZArith) => ZSet): Lowerer =>
    ([a, b], [listNode]) => {
      const s = requireSet(id, a!, listNode!)
      const e = setElemOf(id, b!, s.elemSort)
      const written = apply(s.set, e.elem)
      const value = tagSet(
        b!.isNull === never ? written : (z3.If(b!.isNull, s.set, written) as ZSet),
        e.sort,
      )
      const refused = z3.Or(
        a!.refused,
        b!.refused,
        z3.And(z3.Not(a!.isNull), s.bad),
        z3.And(z3.Not(b!.isNull), e.bad),
      )
      return { value, isNull: z3.And(z3.Not(refused), a!.isNull), refused, kind: 'set' }
    }

  const strictPreNull = (
    kind: Kind,
    args: ReadonlyArray<Term>,
    value: ZExpr,
    preNullRefuses: ZBool,
  ): Term => {
    const refused = z3.Or(ctx.anyRefused(args), preNullRefuses)
    return {
      value,
      isNull: z3.And(z3.Not(refused), ctx.anyNull(args)),
      refused,
      kind,
    }
  }

  const setBinary =
    (
      id: 'set.union' | 'set.intersect' | 'set.difference',
      apply: (a: ZSet, b: ZSet) => ZSet,
    ): Lowerer =>
    ([a, b], [na, nb]) => {
      const sa = requireSet(id, a!, na!)
      const sb = requireSet(id, b!, nb!)
      const sort = compatibleSetSort(id, sa, sb)
      const preNull = z3.Or(z3.And(z3.Not(a!.isNull), sa.bad), z3.And(z3.Not(b!.isNull), sb.bad))
      return strictPreNull('set', [a!, b!], tagSet(apply(sa.set, sb.set), sort), preNull)
    }

  const isArrayNode = (node: Node.Node): boolean =>
    Node.$match(node, {
      Lit: ({ value }) => Array.isArray(value) || value === null || value === undefined,
      Path: path => {
        const info = heldAt(shape, path)
        if (info === undefined) return false
        const members = membersDroppingChecks(info.ast)
        return members.length > 0 && members.every(SchemaAST.isArrays)
      },
      Call: ({ op, args }) => {
        if (Node.isForeign(op)) return false
        if (
          op.id === 'arr.append' ||
          op.id === 'arr.include' ||
          op.id === 'arr.exclude' ||
          op.id === 'arr.move' ||
          op.id === 'arr.with' ||
          op.id === 'set.union' ||
          op.id === 'set.intersect' ||
          op.id === 'set.difference'
        ) {
          return true
        }
        return op.id === 'null.coalesce' && args.every(isArrayNode)
      },
      If: ({ then, otherwise }) => isArrayNode(then) && isArrayNode(otherwise),
      Match: ({ cases, otherwise }) =>
        cases.every(([, arm]) => isArrayNode(arm)) &&
        Option.match(otherwise, { onNone: () => true, onSome: isArrayNode }),
      Opaque: () => false,
      Rows: ({ fold: { id } }) => id === 'keep' || id === 'patch',
    })

  const requireArray = (id: Node.CoreOpId, term: Term, node: Node.Node): void => {
    if (term.kind === 'set' || term.kind === 'null' || isArrayNode(node)) return
    throw unsupported(`${id} on non-array operand (${term.kind})`)
  }

  const table = rows({
    'str.len': ([a], [node]) => {
      if (a!.kind !== 'text' && a!.kind !== 'null') {
        throw unsupported(`str.len on non-text operand (${a!.kind})`)
      }
      return strict('num', [a!], length(node!))
    },
    'arr.count': ([a], [node]) => {
      requireArray('arr.count', a!, node!)
      return strict(
        'num',
        [a!],
        Node.$is('Lit')(node!) && Array.isArray(node.value)
          ? z3.Int.val(node.value.length)
          : measure('arrCount', node!),
      )
    },
    'arr.isEmpty': ([a], [node]) => {
      requireArray('arr.isEmpty', a!, node!)
      if (a!.kind === 'set') {
        return strict('bool', [a!], (a!.value as ZSet).eq(emptySet))
      }
      return strict(
        'bool',
        [a!],
        Node.$is('Lit')(node!) && Array.isArray(node.value)
          ? z3.Bool.val(node.value.length === 0)
          : measure('arrCount', node!).eq(0),
      )
    },
    'arr.has': ([list, needle], [listNode, needleNode]) => {
      requireArray('arr.has', list!, listNode!)
      if (needle!.kind === 'other' || needle!.kind === 'set') {
        throw unsupported(`arr.has on non-scalar needle (${needle!.kind})`)
      }
      const needleBad = z3.isFP(needle!.value)
        ? z3.And(z3.Not(needle!.isNull), z3.Or(needle!.value.isNaN(), needle!.value.isInf()))
        : never
      if (
        Node.$is('Lit')(listNode!) &&
        Array.isArray(listNode.value) &&
        listNode.value.some(el => typeof el === 'number' && !Number.isFinite(el))
      ) {
        return strictPreNull(
          'bool',
          [list!, needle!],
          z3.Bool.val(false),
          z3.Or(z3.Not(list!.isNull), needleBad),
        )
      }
      const asSet = trySetOf(list!, listNode!)
      const needleVal = needle!.value
      if (
        Option.isSome(asSet) &&
        z3.isArith(needleVal) &&
        z3.isInt(needleVal) &&
        needle!.kind !== 'bool' &&
        (asSet.value.elemSort === 'any' ||
          (asSet.value.elemSort === 'text' && needle!.kind === 'text') ||
          (asSet.value.elemSort === 'int' && needle!.kind === 'num'))
      ) {
        const mem = z3.isSubset(z3.SetAdd(emptySet, needleVal), asSet.value.set)
        if (list!.kind !== 'set') {
          const count =
            Node.$is('Lit')(listNode!) && Array.isArray(listNode.value)
              ? z3.Int.val(listNode.value.length)
              : measure('arrCount', listNode!)
          solver.add(z3.Implies(mem, count.ge(1)))
        }
        return strictPreNull(
          'bool',
          [list!, needle!],
          mem,
          z3.Or(z3.And(z3.Not(list!.isNull), asSet.value.bad), needleBad),
        )
      }
      const key = `arrHas:${Node.termKey(listNode!)}:${Node.termKey(needleNode!)}`
      const known = opaque.has(key)
      let sym = opaque.get(key)
      if (sym === undefined) {
        sym = z3.Bool.const(key)
        opaque.set(key, sym)
      }
      if (!known && z3.isBool(sym)) {
        const count =
          Node.$is('Lit')(listNode!) && Array.isArray(listNode.value)
            ? z3.Int.val(listNode.value.length)
            : measure('arrCount', listNode!)
        solver.add(z3.Implies(sym, count.ge(1)))
      }
      return strictPreNull('bool', [list!, needle!], sym, needleBad)
    },
    'arr.append': () => listWrite('arr.append'),
    'arr.include': setWrite('arr.include', (set, elem) => z3.SetAdd(set, elem)),
    'arr.exclude': setWrite('arr.exclude', (set, elem) => z3.SetDel(set, elem)),
    'arr.move': () => listWrite('arr.move'),
    'arr.at': () => listWrite('arr.at'),
    'arr.with': () => listWrite('arr.with'),
    'rec.make': () => listWrite('rec.make'),
    'rec.get': () => listWrite('rec.get'),
    'value.as': () => listWrite('value.as'),
    'set.union': setBinary('set.union', (a, b) => z3.SetUnion(a, b)),
    'set.intersect': setBinary('set.intersect', (a, b) => z3.SetIntersect(a, b)),
    'set.difference': setBinary('set.difference', (a, b) => z3.SetDifference(a, b)),
  })

  return { sets, rows: table }
}
