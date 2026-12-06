/**
 * The rewrite rules partial evaluation applies to a call some of whose
 * operands are not yet known: one function over what the operator's
 * descriptor says of it (its `partial` rule, then its `properties`), read by
 * both readers of a partly known environment: `residualizeNode`, which keeps
 * the expression left over, and `judgeNode`, which keeps only what it
 * decides. Each reader shows its operands through a `Node.View`, so a rule
 * is written once and means one thing to both, and a page holds the laws of
 * the operators it calls and no others.
 */
import { Option, SchemaAST } from 'effect'
import { flatChecks } from '../flatChecks.js'
import * as Node from '../node.js'
import { isIntCheck } from '../intCheck.js'
import { present } from '../schemaAdmits.js'
import { NumericCheck, readNumericCheck } from '../schemaNumericChecks.js'
import { EARLIEST_DAY, LATEST_DAY } from './calendarRange.js'

/**
 * Whether a strict call is null whatever its operands not yet known hold: one
 * is a known null, and every other cannot be refused nor give a value the
 * operation refuses before null (`cannotRefuse`), as its Schema or its form
 * says.
 */
export const nullBesideUnrefused = <T>(
  view: Node.View<T>,
  op: Node.AnyOp,
  args: ReadonlyArray<T>,
): boolean => {
  // A foreign call with no implementation is refused before its null rule.
  if (Node.isForeign(op) || op.nulls !== 'strict') return false
  // `arr.at` refuses before null an index that is a fraction or past the safe range, which
  // `cannotRefuse` does not say of a number.
  if (op.id === 'arr.at') return false
  const known = args.map(view.known)
  if (known.every(Option.isSome)) return false
  const isNull = (index: number): boolean => Option.exists(known[index]!, value => value === null)
  return (
    args.some((_, index) => isNull(index)) &&
    args.every((arg, index) => isNull(index) || view.cannotRefuse(arg))
  )
}

/**
 * The size-reducing rewrite of a core call some of whose operands are not
 * known: the operator's own `partial` rule, then its `properties`. A law that
 * returns an operand holds only where the operand is what the operation
 * would have returned: `x + 0` over text is refused, `x` is not, and so is
 * `x + 0` over 2^60.
 */
export const rewrite = <T>(
  view: Node.View<T>,
  op: Node.Op,
  args: ReadonlyArray<T>,
): Option.Option<Node.Rewrite<T>> => {
  if (op.partial !== undefined) {
    const own = op.partial(view, args)
    if (Option.isSome(own)) return own
  }
  const laws = op.properties
  const ofKind = (operand: T): boolean =>
    op.returns === 'operand' ||
    (Option.exists(view.kind(operand), kind => kind === op.returns) &&
      (op.returns !== 'number' || view.safe(operand)))
  const isLit = (operand: T, expected: unknown): boolean =>
    Option.exists(
      view.known(operand),
      value => Object.is(value, expected) || (value === 0 && expected === 0),
    )

  if (args.length === 1) {
    const inner = view.unary(args[0]!)
    const again = inner !== undefined && inner.id === op.id
    if (again && laws.idempotent === true) return Option.some({ operand: args[0]! })
    if (again && laws.involution === true && ofKind(inner.arg)) {
      return Option.some({ operand: inner.arg })
    }
  }

  if (args.length === 2) {
    const left = args[0]!
    const right = args[1]!

    if (laws.absorbing !== undefined) {
      const { value, result, side, unlessRefused } = laws.absorbing
      // A refusal is not absorbed: the operand dropped must be of the operator's kind and cannot refuse.
      const drops = (operand: T): boolean =>
        ofKind(operand) && (unlessRefused !== true || view.cannotRefuse(operand))
      if ((side === 'left' || side === 'both') && isLit(left, value) && drops(right)) {
        return Option.some({ value: result })
      }
      if ((side === 'right' || side === 'both') && isLit(right, value) && drops(left)) {
        return Option.some({ value: result })
      }
    }

    if (laws.identity !== undefined) {
      const { value, side, over } = laws.identity
      const fitsIdentity = (operand: T): boolean => {
        if (!ofKind(operand)) return false
        if (over === undefined || over === 'all') return true
        if (over === 'portableText') {
          const known = view.known(operand)
          if (Option.isSome(known)) {
            if (known.value === null) return true
            return (
              typeof known.value === 'string' &&
              !Node.holdsNul([known.value]) &&
              Node.wellFormed(known.value) === known.value
            )
          }
          const inner = view.unary(operand)
          return (
            inner !== undefined &&
            (inner.id === 'str.lowerAscii' ||
              inner.id === 'str.upperAscii' ||
              inner.id === 'str.trim')
          )
        }
        const known = view.known(operand)
        if (Option.isSome(known)) {
          if (known.value === null) return true
          if (typeof known.value !== 'number' || !Number.isSafeInteger(known.value)) return false
          return over === 'integers' || (known.value >= EARLIEST_DAY && known.value <= LATEST_DAY)
        }
        if (view.ast === undefined) return false
        const ast = view.ast(operand)
        if (Option.isNone(ast)) return false
        const members = present(ast.value)
        if (members.length === 0) return false
        return members.every(member => {
          if (!SchemaAST.isNumber(member)) return false
          const checks = flatChecks(member.checks)
          if (!checks.some(isIntCheck)) return false
          if (over === 'integers') return true
          let lo = -Infinity
          let hi = Infinity
          for (const c of checks) {
            const numeric = readNumericCheck(c)
            if (Option.isNone(numeric)) continue
            // An exclusive bound is not read: a looser, inclusive one stands for it.
            NumericCheck.$match(numeric.value, {
              Kind: () => undefined,
              Bound: ({ comparison, value }) => {
                if (comparison === '>=') lo = Math.max(lo, value)
                if (comparison === '<=') hi = Math.min(hi, value)
              },
              Between: ({ min, max }) => {
                lo = Math.max(lo, min)
                hi = Math.min(hi, max)
              },
              Refused: () => undefined,
            })
          }
          return lo >= EARLIEST_DAY && hi <= LATEST_DAY
        })
      }
      if ((side === 'left' || side === 'both') && isLit(left, value) && fitsIdentity(right)) {
        return Option.some({ operand: right })
      }
      if ((side === 'right' || side === 'both') && isLit(right, value) && fitsIdentity(left)) {
        return Option.some({ operand: left })
      }
    }

    const same = view.same(left, right)
    if (laws.idempotent === true && same && ofKind(left)) return Option.some({ operand: left })
    if (laws.reflexive !== undefined && same && view.isPortableRead(left)) {
      return Option.some({ value: laws.reflexive.value })
    }
  }

  return Option.none()
}
