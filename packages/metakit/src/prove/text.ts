/**
 * The solver's reading of text: text is held as a code among the integers,
 * which says nothing of its characters, so a text operation over a term the
 * solver cannot compute is a free value, and a counterexample that sets one
 * is not reported (`opaque`). A term that may be text holding a NUL carries
 * a flag the model sets, from which the refusal of every text and equality
 * operation follows.
 */
import { Option } from 'effect'
import { heldRead } from '../abstract/readers.js'
import * as Node from '../node.js'
import { heldAt, valueName } from './placeRead.js'
import * as Str from '../ops/str.js'
import type { Kind, Lowerer, Term, Z3, ZArith, ZBool, ZExpr } from './lower.js'
import { unsupported } from './lowerTypes.js'
import { positionSegments, type Shape } from './shape.js'

/** What the text rows take from the lowering they belong to. */
interface TextKit {
  readonly z3: Z3
  readonly shape: Shape
  readonly flagVar: (name: string) => ZBool
  /** Terms the solver holds only a free variable for. */
  readonly opaque: Map<string, ZExpr>
  readonly present: (value: ZExpr, kind: Kind) => Term
  readonly literal: (value: unknown) => Term
  readonly strict: (kind: Kind, args: ReadonlyArray<Term>, value: ZExpr) => Term
  readonly length: (node: Node.Node) => ZArith
  readonly assert: (fact: ZBool) => void
  readonly lower: (node: Node.Node) => Term
  readonly codeOf: (value: string) => number
  /** The solver's name for a read of the environment; refuses a read of a fold's element. */
  readonly readName: (path: Node.PathNode) => string
}

const knownText = (node: Node.Node): Option.Option<string> =>
  Node.$is('Lit')(node) && typeof node.value === 'string' ? Option.some(node.value) : Option.none()

export const textReading = (kit: TextKit) => {
  const { z3, shape, flagVar, opaque, present, literal, strict, length, readName } = kit
  const never = z3.Bool.val(false)

  const free = (key: string, make: () => ZExpr): ZExpr => {
    const known = opaque.get(key)
    if (known !== undefined) return known
    const made = make()
    opaque.set(key, made)
    return made
  }

  /** Whether `node` may be text holding a NUL: a flag the model sets, where its Schema allows text. */
  const nulOf = (node: Node.Node): ZBool =>
    Node.$match(node, {
      Lit: ({ value }) => z3.Bool.val(Node.holdsNul([value])),
      Path: path => {
        const name = valueName(shape, path)
        const info = heldAt(shape, path)
        const textless =
          info !== undefined &&
          (info.sort === 'int' ||
            info.sort === 'real' ||
            info.sort === 'bool' ||
            info.text.nulFree ||
            info.setElement === 'int' ||
            (info.setElement === 'text' && info.setValid === true) ||
            (info.literals.length > 0 && !Node.holdsNul(info.literals)))
        if (textless) return never
        // A list the solver holds by its positions holds a NUL only in one of them.
        if (info?.positions !== undefined) {
          return z3.Or(
            never,
            ...Array.from({ length: info.positions.max }, (_, index) =>
              nulOf(heldRead(positionSegments(info.segments, index))),
            ),
          )
        }
        return flagVar(`nul:${name}`)
      },
      // An operator that gives text refuses a NUL in what it takes; `null.coalesce`
      // passes the NUL flag only of whichever operand is actually selected.
      Call: ({ op, args }) => {
        if (op.id === 'null.coalesce' && args.length >= 2) {
          const first = kit.lower(args[0]!)
          return z3.If(first.isNull, nulOf(args[1]!), nulOf(args[0]!))
        }
        return op.returns === 'operand' ? z3.Or(never, ...args.map(nulOf)) : never
      },
      If: ({ cond, then, otherwise }) => {
        const c = kit.lower(cond)
        return c.kind === 'bool'
          ? z3.If(c.value as ZBool, nulOf(then), nulOf(otherwise))
          : z3.Or(nulOf(then), nulOf(otherwise))
      },
      Match: ({ on, cases, otherwise }) => {
        const target = kit.lower(on)
        const fallback = Option.match(otherwise, { onNone: () => never, onSome: nulOf })
        if (!z3.isArith(target.value) || target.kind === 'num' || target.kind === 'bool') {
          return z3.Or(fallback, ...cases.map(([, arm]) => nulOf(arm)))
        }
        const code = target.value
        return cases.reduceRight<ZBool>(
          (acc, [value, arm]) =>
            z3.If(z3.And(z3.Not(target.isNull), code.eq(kit.codeOf(value))), nulOf(arm), acc),
          fallback,
        )
      },
      Opaque: opaqueNode => flagVar(`nul:${Node.termKey(opaqueNode)}`),
      Rows: rows =>
        rows.fold.id === 'count' ||
        rows.fold.id === 'any' ||
        rows.fold.id === 'every' ||
        rows.fold.id === 'sum' ||
        rows.fold.id === 'min' ||
        rows.fold.id === 'max'
          ? never
          : flagVar(`nul:${Node.termKey(rows)}`),
    })

  /** A text predicate the solver cannot read: free, but for the lengths it implies. */
  const search =
    (op: Node.Op<'str.startsWith' | 'str.endsWith' | 'str.contains'>): Lowerer =>
    ([text, part], [textNode, partNode]) => {
      if (
        (text!.kind !== 'text' && text!.kind !== 'null') ||
        (part!.kind !== 'text' && part!.kind !== 'null')
      ) {
        throw unsupported(`${op.id} on non-text operand (${text!.kind}, ${part!.kind})`)
      }
      const a = knownText(textNode!)
      const b = knownText(partNode!)
      // A refusal (a NUL) is added by the caller from the operands.
      if (Option.isSome(a) && Option.isSome(b)) {
        return present(z3.Bool.val(Node.apply(op, [a.value, b.value]) === true), 'bool')
      }
      // Every text begins with and contains the empty one.
      if (Option.isSome(b) && b.value === '' && text!.kind === 'text')
        return strict('bool', [text!, part!], z3.Bool.val(true))
      const key = `${op.id}:${Node.termKey(textNode!)}:${Node.termKey(partNode!)}`
      const known = opaque.has(key)
      const value = free(key, () => z3.Bool.const(key))
      if (!known && z3.isBool(value)) {
        kit.assert(z3.Implies(value, length(textNode!).ge(length(partNode!))))
      }
      return strict('bool', [text!, part!], value)
    }

  /** The texts `node` may be: a literal, or a path whose Schema names each of them. */
  const choicesOf = (node: Node.Node): Option.Option<ReadonlyArray<string>> => {
    if (Node.$is('Lit')(node)) return Option.map(knownText(node), each => [each])
    if (!Node.$is('Path')(node)) return Option.none()
    const info = heldAt(shape, node)
    const texts = (info?.literals ?? []).filter(each => typeof each === 'string')
    return info !== undefined && texts.length > 0 && texts.length === info.literals.length
      ? Option.some(texts)
      : Option.none()
  }

  /** `term` is the text `each`. */
  const holds = (term: Term, each: string): ZBool => {
    const code = literal(each).value
    return z3.isArith(term.value) && z3.isArith(code) ? term.value.eq(code) : never
  }

  /** Text a text operation gives: computed for each text the operand may be, free otherwise. */
  const transform =
    (op: Node.Op<'str.lowerAscii' | 'str.upperAscii' | 'str.trim'>): Lowerer =>
    ([text], [node]) => {
      if (text!.kind !== 'text' && text!.kind !== 'null') {
        throw unsupported(`${op.id} on non-text operand (${text!.kind})`)
      }
      const key = `${op.id}:${Node.termKey(node!)}`
      const results = Option.map(choicesOf(node!), choices =>
        choices.map(each => [each, Node.apply(op, [each])] as const),
      )
      if (Option.isNone(results) || results.value.some(([, out]) => typeof out !== 'string')) {
        return strict(
          'text',
          [text!],
          free(key, () => z3.Int.const(key)),
        )
      }
      const [first, ...rest] = results.value
      if (rest.length === 0 && Node.$is('Lit')(node!)) return literal(first![1])
      const value = results.value.reduceRight<ZExpr>(
        (otherwise, [each, out]) => z3.If(holds(text!, each), literal(out).value, otherwise),
        literal(first![1]).value,
      )
      return strict('text', [text!], value)
    }

  /** An order of text by code point: computed over the texts each side may be, free otherwise. */
  const order =
    (op: Node.Op<'str.lt' | 'str.lte' | 'str.gt' | 'str.gte'>, reflexive: boolean): Lowerer =>
    ([left, right], [a, b]) => {
      if (
        (left!.kind !== 'text' && left!.kind !== 'null') ||
        (right!.kind !== 'text' && right!.kind !== 'null')
      ) {
        throw unsupported(`${op.id} on non-text operand (${left!.kind}, ${right!.kind})`)
      }
      const x = choicesOf(a!)
      const y = choicesOf(b!)
      if (Option.isSome(x) && Option.isSome(y)) {
        const pairs = x.value.flatMap(l => y.value.map(r => [l, r] as const))
        const value = z3.Or(
          never,
          ...pairs
            .filter(([l, r]) => Node.apply(op, [l, r]) === true)
            .map(([l, r]) => z3.And(holds(left!, l), holds(right!, r))),
        )
        return strict('bool', [left!, right!], value)
      }
      if (
        Node.termKey(a!) === Node.termKey(b!) &&
        left!.kind === 'text' &&
        right!.kind === 'text'
      ) {
        return strict('bool', [left!, right!], z3.Bool.val(reflexive))
      }
      const key = `${op.id}:${Node.termKey(a!)}:${Node.termKey(b!)}`
      return strict(
        'bool',
        [left!, right!],
        free(key, () => z3.Bool.const(key)),
      )
    }

  const concat: Lowerer = ([left, right], [a, b]) => {
    if (
      (left!.kind !== 'text' && left!.kind !== 'null') ||
      (right!.kind !== 'text' && right!.kind !== 'null')
    ) {
      throw unsupported(`str.concat on non-text operand (${left!.kind}, ${right!.kind})`)
    }
    const x = knownText(a!)
    const y = knownText(b!)
    if (Option.isSome(x) && Option.isSome(y)) {
      const out = Node.apply(Str.concatOp, [x.value, y.value])
      if (typeof out === 'string') return literal(out)
    }
    const key = `str.concat:${Node.termKey(a!)}:${Node.termKey(b!)}`
    return strict(
      'text',
      [left!, right!],
      free(key, () => z3.Int.const(key)),
    )
  }

  const rows = {
    'str.startsWith': search(Str.startsWithOp),
    'str.endsWith': search(Str.endsWithOp),
    'str.contains': search(Str.containsOp),
    'str.lowerAscii': transform(Str.lowerAsciiOp),
    'str.upperAscii': transform(Str.upperAsciiOp),
    'str.trim': transform(Str.trimOp),
    'str.concat': concat,
    'str.lt': order(Str.ltOp, false),
    'str.lte': order(Str.lteOp, true),
    'str.gt': order(Str.gtOp, false),
    'str.gte': order(Str.gteOp, true),
  } satisfies Readonly<Partial<Record<Node.CoreOpId, Lowerer>>>

  return { nulOf, rows }
}
