/**
 * The terms of the swap law (row 319 A): every operator over every first step
 * that gives a value, so a form the first lets through meets the second. A
 * first step is an operator over the place `x`, a branch, a list's question of
 * its rows, or a field of it. The other operands come from a small pool.
 */
import { Option } from 'effect'
import { Path, Arr, Eq, Expr, Node } from '@doeixd/metakit'
import { coreArity, coreOps } from '@doeixd/metakit/build'
import { operators } from './smallEquality.js'
import { show } from './holdLaw.js'

/** A term of at least two operators over `x`, named by them. */
export interface SwapTerm {
  readonly first: string
  readonly label: string
  /** The term over the place, or over another that holds the same. */
  readonly over: (x: Node.Node) => Node.Node
  /** Whether it is of the few that also ask the slow readers: the first of its first step or of its second to answer. */
  readonly sampled: boolean
}

type AnyTerm = Expr.Expr<{ readonly x: unknown }, unknown>

const term = (node: Node.Node): AnyTerm => Expr.fromNode<{ readonly x: unknown }, unknown>(node)
const list = (node: Node.Node) =>
  Expr.fromNode<{ readonly x: unknown }, ReadonlyArray<unknown>>(node)

/** The reference's answer: a value, or the refusal. */
export const answerOf = (node: Node.Node, env: { readonly x: unknown }): unknown => {
  const answer = Expr.evalResult(term(node), env)
  return answer._tag === 'Success' ? answer.success : answer.failure
}

/** What the other operands are: of each type an operator takes, and what the places hold. */
const pool: ReadonlyArray<unknown> = [
  'a',
  1,
  0,
  null,
  true,
  ['a', 'b'],
  { a: 1, b: 2 },
  [
    { id: 1, note: 1 },
    { id: 2, note: null },
  ],
]

/** The other operands of `op` where the hole is at `at`: each from the pool in turn, those after it unlike it, so `arr.move` meets a key and a place. */
const operandsOf = (arity: number, at: number): ReadonlyArray<ReadonlyArray<unknown>> =>
  (arity === 1 ? [null] : pool).map((other, index) => {
    const rest = [other, pool[(index + 1) % pool.length], 1]
    let next = 0
    return Array.from({ length: arity }, (_, position) => (position === at ? hole : rest[next++]))
  })

/** Where the term under the operator goes. */
const hole = Symbol('hole')

interface Step {
  readonly op: (typeof operators)[number]
  /** Its operator, and where the hole is. */
  readonly id: string
  readonly operands: ReadonlyArray<unknown>
}

/** Every operator with a hole at each of its operands. */
const steps: ReadonlyArray<Step> = operators.flatMap(op =>
  Array.from({ length: coreArity[op.id] }, (_, at) => at).flatMap(at =>
    operandsOf(coreArity[op.id], at).map(operands => ({ op, id: `${op.id}@${at}`, operands })),
  ),
)

const filled = ({ op, operands }: Step, node: Node.Node): Node.Node =>
  Node.Call({ op, args: operands.map(each => (each === hole ? node : Node.Lit({ value: each }))) })

/** What the step answers over `value`, with no term built. */
const applied = ({ op, operands }: Step, value: unknown): unknown =>
  Node.apply(
    op,
    operands.map(each => (each === hole ? value : each)),
  )

const labelOf = ({ op, operands }: Step, inner: string): string =>
  `${op.id}(${operands.map(each => (each === hole ? inner : show(each))).join(', ')})`

interface First {
  readonly id: string
  readonly label: string
  readonly over: (x: Node.Node) => Node.Node
  readonly gives: ReadonlyArray<unknown>
}

/** Whether `each` is `row`, a literal some places' rows declare no such fields as: built as a node, since `Eq.is` refuses it there. */
const isRow = (each: AnyTerm, row: unknown) =>
  Expr.fromNode<{ readonly x: unknown }, boolean>(
    Node.Call({ op: coreOps['eq.is'], args: [Path.nodeOf(each), Node.Lit({ value: row })] }),
  )

/** The first steps that are no operator: a branch, and what a list is asked of its rows. */
const shapes = (): ReadonlyArray<{
  readonly label: string
  readonly over: (x: Node.Node) => Node.Node
}> => [
  {
    label: 'if(isNull(x), 1, x)',
    over: x =>
      Node.If({
        cond: Path.nodeOf(Eq.is(term(x), null)),
        then: Node.Lit({ value: 1 }),
        otherwise: x,
      }),
  },
  ...['a', { id: 1, note: 1 }].flatMap(row => [
    {
      label: `any(x, row = ${show(row)})`,
      over: (x: Node.Node) => Path.nodeOf(Arr.any(list(x), each => isRow(each, row))),
    },
    {
      label: `keep(x, row != ${show(row)})`,
      over: (x: Node.Node) => Path.nodeOf(Arr.keep(list(x), each => Expr.not(isRow(each, row)))),
    },
    {
      label: `find(x, row != ${show(row)})`,
      over: (x: Node.Node) => Path.nodeOf(Arr.find(list(x), each => Expr.not(isRow(each, row)))),
    },
  ]),
]

/** Whether a first step's answer tells the values apart, or hands on more than a scalar: those a second step can open. */
const carries = (gives: ReadonlyArray<unknown>): number =>
  gives.filter(give => typeof give === 'object' && give !== null && !Node.isRefusal(give)).length

/**
 * Every term of two steps over `x`, which holds each of `stored`. A first step
 * that refuses every value is left out, and each is asked with the operands
 * that hand on the most. A second step is asked once where it answers and once
 * where it refuses, for each place its operand can stand at.
 */
export const swapTerms = (
  x: Node.Node,
  stored: ReadonlyArray<unknown>,
): ReadonlyArray<SwapTerm> => {
  const reads = stored.map(each => answerOf(x, { x: each }))
  const firsts = new Map<string, First>()
  const offer = (first: First) => {
    if (first.gives.every(Node.isRefusal)) return
    const before = firsts.get(first.id)
    if (before === undefined || carries(first.gives) > carries(before.gives))
      firsts.set(first.id, first)
  }
  for (const step of steps)
    offer({
      id: step.id,
      label: labelOf(step, 'x'),
      over: x => filled(step, x),
      gives: reads.map(read => (Node.isRefusal(read) ? read : applied(step, read))),
    })
  for (const { label, over } of shapes()) {
    const node = over(x)
    offer({ id: label, label, over, gives: stored.map(each => answerOf(node, { x: each })) })
  }

  const asked = new Set<string>()
  const answered = new Set<string>()
  return [...firsts.values()].flatMap(first => {
    const value = first.gives.find(give => !Node.isRefusal(give))
    return steps.flatMap(step => {
      const refuses = Node.isRefusal(applied(step, value))
      const kind = `${first.id} ${step.id} ${refuses}`
      if (asked.has(kind)) return []
      asked.add(kind)
      const sampled = !refuses && !(answered.has(first.id) && answered.has(step.id))
      if (sampled) {
        answered.add(first.id)
        answered.add(step.id)
      }
      return [
        {
          first: first.id,
          label: labelOf(step, first.label),
          over: (at: Node.Node) => filled(step, first.over(at)),
          sampled,
        },
      ]
    })
  })
}
