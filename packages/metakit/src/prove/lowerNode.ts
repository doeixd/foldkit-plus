import { Option, SchemaAST } from 'effect'
import { abstractOps, noCandidate } from '../abstract/readers.js'
import * as Node from '../node.js'
import { asHeld, heldAt, mayRefuse, valueName } from './placeRead.js'
import { countOp } from '../ops/arrOps.js'
import { addOp } from '../ops/num.js'
import * as Path from '../path.js'
import { membersDroppingChecks } from '../absenceShape.js'
import { elementAt, isPositionWrite } from './lowerLists.js'
import { lowerRows } from './lowerRows.js'
import type { LowerCtx } from './lowerTerms.js'
import { sortKind, unsupported, type Lowerer, type Term, type ZBool } from './lowerTypes.js'

/**
 * The walk over a node: each node kind is read as a term, a call through the `ops` row of its
 * primitive. A primitive that text may hold a NUL in is refused after a refused operand and before null.
 */
export const nodeLowering = (
  ctx: LowerCtx,
  ops: Readonly<Record<Node.CoreOpId, Lowerer>>,
  nulOf: (node: Node.Node) => ZBool,
): ((node: Node.Node) => Term) => {
  const { z3, shape, flagVar, anyOf, anyRefused, anyNull, bool, present, literal, choose, under } =
    ctx
  const { vars, nanReads, opaque, codeOf } = ctx

  const mayBeKeyed = (node: Node.Node): boolean =>
    Node.$match(node, {
      Lit: ({ value }) => !Array.isArray(value),
      Path: path => {
        const info = heldAt(shape, path)
        if (info === undefined) return true
        if (info.held !== undefined && Option.isSome(Path.keyedListOf(info.held))) return true
        if (info.distinct === true) return false
        return !membersDroppingChecks(info.ast).every(SchemaAST.isArrays)
      },
      Call: ({ op, args }) =>
        Node.isForeign(op) ||
        !(
          op.id === 'arr.append' ||
          op.id === 'arr.with' ||
          op.id === 'arr.move' ||
          op.id === 'arr.include' ||
          op.id === 'arr.exclude'
        ) ||
        args[0] === undefined ||
        mayBeKeyed(args[0]),
      If: ({ then, otherwise }) => mayBeKeyed(then) || mayBeKeyed(otherwise),
      Match: () => true,
      Opaque: () => true,
      Rows: () => true,
    })

  const lower = (node: Node.Node): Term =>
    Node.$match(node, {
      // An array is read by `eq.in` and the counts, which take the node itself.
      Lit: ({ value }) =>
        Array.isArray(value)
          ? present(z3.Real.const(`array:${Node.termKey(node)}`), 'other')
          : literal(value),
      Path: (path): Term => {
        const name = valueName(shape, path)
        const info = heldAt(shape, path)
        if (info === undefined) {
          // No Schema speaks for it, or it is converted from what one does: any value, or none.
          let free = vars.get(name)
          if (free === undefined) {
            free = z3.Real.const(name)
            vars.set(name, free)
          }
          return {
            ...present(free, 'other'),
            isNull: flagVar(`absent:${name}`),
            ...(mayRefuse(shape, path) ? { refused: flagVar(`refused:${name}`) } : {}),
          }
        }
        // Text codes and numbers share the solver's integers: "a" could meet 1.
        if (info.sort === 'other' && info.literals.length > 0) {
          throw unsupported(`mixed literal types at ${name} require a tagged solver sort`)
        }
        if (info.nan) nanReads.add(name)
        return { ...present(vars.get(name)!, sortKind[info.sort]), isNull: anyOf(info.flags) }
      },
      Call: ({ op, args: given }) => {
        const args = given.map(arg => asHeld(shape, op.id, arg))
        if (Node.isForeign(op)) {
          throw unsupported(`the foreign operation ${op.id}@${op.version}`, node)
        }
        // The solver reads no list a write makes, but the count of an appended list is the count of
        // the list and one: null where the list is null, refused where the element is.
        const appended = args[0]
        if (
          op.id === 'arr.count' &&
          appended !== undefined &&
          Node.$is('Call')(appended) &&
          appended.op.id === 'arr.append' &&
          appended.args.length === 2 &&
          !mayBeKeyed(appended.args[0]!)
        ) {
          const [base, element] = appended.args
          const grown = lower(
            Node.Call({
              op: addOp,
              args: [Node.Call({ op: countOp, args: [base!] }), Node.Lit({ value: 1 })],
            }),
          )
          return { ...grown, refused: z3.Or(grown.refused, lower(element!).refused) }
        }
        // An element of a tuple, or of a write into one, is the position the solver holds there.
        if (op.id === 'arr.at' && args.length === 2) {
          const read = elementAt(ctx, args[0]!, args[1]!)
          if (Option.isSome(read)) return lower(read.value)
        }
        // A write into a tuple read position by position is never null or refused; as a whole it
        // is a value the solver names by its term, as it names a literal list. Lower its operands
        // first so any NaN in the base tuple's untouched slots or written value is tracked.
        if (op.id === 'arr.with' && isPositionWrite(ctx, node)) {
          for (const arg of args) lower(arg)
          return present(z3.Real.const(`list:${Node.termKey(node)}`), 'other')
        }
        const operands = args.map(lower)
        const term = ops[op.id](operands, args)
        if (!abstractOps[op.id].unportable) return term
        if (op.id === 'eq.among' && noCandidate(args[1])) return term
        // Text holding a NUL is refused after a refused operand, and before null. A null operand
        // holds no text, whatever `nulOf` says of the branches it did not take.
        const nul = z3.And(
          z3.Not(anyRefused(operands)),
          z3.Or(...args.map((arg, index) => z3.And(z3.Not(operands[index]!.isNull), nulOf(arg)))),
        )
        return {
          ...term,
          isNull: z3.And(term.isNull, z3.Not(nul)),
          refused: z3.Or(term.refused, nul),
        }
      },
      If: ({ cond, then, otherwise }) => {
        const c = lower(cond)
        return under(c, choose(bool(c), lower(then), lower(otherwise)))
      },
      Match: ({ on, cases, otherwise }) => {
        const target = lower(on)
        if (!z3.isArith(target.value) || (target.kind !== 'text' && target.kind !== 'null')) {
          throw unsupported(`a match on a ${target.kind}`)
        }
        const code = target.value
        const takes = (value: string): ZBool =>
          z3.And(z3.Not(target.isNull), code.eq(codeOf(value)))
        const arms = cases.map(([value, branch]) => [takes(value), lower(branch)] as const)
        const rest = Option.match(otherwise, {
          onSome: lower,
          onNone: (): Term => ({
            // When no case names the subject: null gives null; any other value refuses `unmatched`.
            value: z3.Int.val(0),
            isNull: target.isNull,
            refused: z3.Not(target.isNull),
            kind: 'null',
          }),
        })
        // A null subject takes no arm, so it reaches `rest`; a refused subject or one holding a NUL refuses before any arm.
        const chosen = arms.reduceRight((acc, [takesArm, arm]) => choose(takesArm, arm, acc), rest)
        const nul = z3.And(z3.Not(target.refused), z3.Not(target.isNull), nulOf(on))
        return {
          ...chosen,
          isNull: z3.And(chosen.isNull, z3.Not(target.refused), z3.Not(nul)),
          refused: z3.Or(target.refused, nul, chosen.refused),
        }
      },
      Opaque: (opaqueNode): Term => {
        const key = Node.termKey(opaqueNode)
        let free = opaque.get(key)
        if (free === undefined) {
          free = z3.Bool.const(key)
          opaque.set(key, free)
        }
        return {
          ...present(free, 'other'),
          isNull: flagVar(`absent:${key}`),
          refused: flagVar(`refused:${key}`),
        }
      },
      Rows: rows => lowerRows(ctx, lower, rows),
    })

  return lower
}
