import { Option } from 'effect'
import { abstractOps, noCandidate } from '../abstract/readers.js'
import * as Node from '../node.js'
import { countOp } from '../ops/arrOps.js'
import { addOp } from '../ops/num.js'
import { lowerRows } from './lowerRows.js'
import type { LowerCtx } from './lowerTerms.js'
import {
  readName,
  sortKind,
  Unsupported,
  type Lowerer,
  type Term,
  type ZBool,
} from './lowerTypes.js'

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

  const lower = (node: Node.Node): Term =>
    Node.$match(node, {
      // An array is read by `eq.in` and the counts, which take the node itself.
      Lit: ({ value }) =>
        Array.isArray(value)
          ? present(z3.Real.const(`array:${Node.key(node)}`), 'other')
          : literal(value),
      Path: (path): Term => {
        const name = readName(path)
        const info = shape.paths.get(name)
        if (info === undefined) {
          // No Schema speaks for it: any value, or none.
          let free = vars.get(name)
          if (free === undefined) {
            free = z3.Real.const(name)
            vars.set(name, free)
          }
          return { ...present(free, 'other'), isNull: flagVar(`absent:${name}`) }
        }
        // Text codes and numbers share the solver's integers: "a" could meet 1.
        if (info.sort === 'other' && info.literals.length > 0) {
          throw new Unsupported(`mixed literal types at ${name} require a tagged solver sort`)
        }
        if (info.nan) nanReads.add(name)
        return { ...present(vars.get(name)!, sortKind[info.sort]), isNull: anyOf(info.flags) }
      },
      Call: ({ op, args }) => {
        if (Node.isForeign(op)) {
          throw new Unsupported(`the foreign operation ${op.id}@${op.version}`)
        }
        // The solver reads no list a write makes, but the count of an appended list is the count of
        // the list and one: null where the list is null, refused where the element is.
        const appended = args[0]
        if (
          op.id === 'arr.count' &&
          appended !== undefined &&
          Node.$is('Call')(appended) &&
          appended.op.id === 'arr.append' &&
          appended.args.length === 2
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
        // A patch rewrites rows in place, so its list counts what the list does; where the
        // patch is refused the step is, which leaves no state for the count to be asked of.
        if (
          op.id === 'arr.count' &&
          appended !== undefined &&
          Node.$is('Rows')(appended) &&
          appended.fold.id === 'patch' &&
          Node.RowsOver.$is('List')(appended.over)
        ) {
          return lower(Node.Call({ op: countOp, args: [appended.over.list] }))
        }
        const operands = args.map(lower)
        const term = ops[op.id](operands, args)
        if (!abstractOps[op.id].unportable) return term
        if (op.id === 'eq.among' && noCandidate(args[1])) return term
        // Text holding a NUL is refused after a refused operand, and before null. A null operand
        // holds no text, whatever `nulOf` says of the branches it did not take. `arr.include` and
        // `arr.exclude` answer a null list, and keep the list for a null element, before they
        // read text (`setOp` in `ops/arrOps.ts`).
        const nullFirst = op.id === 'arr.include' || op.id === 'arr.exclude'
        const nul = z3.And(
          z3.Not(anyRefused(operands)),
          nullFirst ? z3.Not(anyNull(operands)) : z3.Bool.val(true),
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
        if (!z3.isArith(target.value) || target.kind === 'num' || target.kind === 'bool') {
          throw new Unsupported(`a match on a ${target.kind}`)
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
        const key = Node.key(opaqueNode)
        let free = opaque.get(key)
        if (free === undefined) {
          free = z3.Bool.const(key)
          opaque.set(key, free)
        }
        return { ...present(free, 'other'), isNull: flagVar(`absent:${key}`) }
      },
      Rows: rows => lowerRows(ctx, lower, rows),
    })

  return lower
}
