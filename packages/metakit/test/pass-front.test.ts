import { readFileSync, readdirSync } from 'node:fs'
import { Equal, Hash, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import { valuesForSchema } from '@doeixd/metakit/conformance'
import * as Lowered from '@doeixd/metakit/lowered'
import * as LoweredStructured from '@doeixd/metakit/lowered/structured'
import * as Machine from '@doeixd/metakit/machine'
import { Pass } from '@doeixd/metakit/pass'
import { Law } from '@doeixd/metakit/pass/laws'
import * as Sql from '@doeixd/metakit/sql'
import { executeModule } from '../src/compileJs.js'
import { lowerExprPass } from '../src/compileJsPipeline.js'
import * as Kit from '../src/kit.js'
import { mapTerm } from '../src/passes/frontTerm.js'
import * as Front from '../src/passes/front.js'
import { normalize, pass as normalizePass } from '../src/passes/normalize.js'
import { specializingFront, under } from '../src/passes/specialize.js'
import { lowerKept, lowerNode } from '../src/sqlLowering.js'
import { literal } from '../src/sqlPieces.js'

const Env = Schema.Struct({
  x: Schema.Number,
  n: Schema.NullOr(Schema.Number),
  o: Schema.Option(Schema.Number),
  b: Schema.Boolean,
})
type Env = typeof Env.Type
const $ = Path.from(Env)
const drawn = valuesForSchema(Env, { count: 60 })

/** An answer as plain data: the value, or the refusal's reason. */
type Plain =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string }

/** Half of the answers here are refusals, and taking a stack for each, which nothing reads, costs more than the rest. */
const withoutStacks = <A>(run: () => A): A => {
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = 0
  try {
    return run()
  } finally {
    Error.stackTraceLimit = limit
  }
}

/** Answers by term and environment: a law asks one of a term again where a pass left the term as it is. */
const answers = new WeakMap<Node.Node, Map<unknown, Plain>>()

const evaluate = (node: Node.Node, env: unknown): Plain => {
  let known = answers.get(node)
  if (known === undefined) answers.set(node, (known = new Map()))
  let answer = known.get(env)
  if (answer === undefined) {
    answer = Result.match(
      withoutStacks(() => Expr.evalResult(Expr.fromNode<unknown, unknown>(node), env)),
      {
        onSuccess: (value): Plain => ({ ok: true, value }),
        onFailure: (refusal): Plain => ({ ok: false, reason: refusal.reason }),
      },
    )
    known.set(env, answer)
  }
  return answer
}

/** The outcome class an answer reached: a value, null, or a refusal by its reason. */
const outcome = (answer: Plain): string => {
  if (!answer.ok) return answer.reason
  return answer.value === null ? 'null' : 'value'
}

const lit = (value: unknown): Node.Node => Node.Lit({ value })

const opOf = (expr: Expr.Expr<never, unknown>): Node.AnyOp => {
  const node = Path.nodeOf(expr)
  if (!Node.$is('Call')(node)) throw new Error('not a call')
  return node.op
}

const one = Path.from(Schema.Struct({ v: Schema.Number })).v
const ops = [
  opOf(Num.add(one, 1)),
  opOf(Num.mul(one, 1)),
  opOf(Ord.lt(one, 1)),
  opOf(Eq.is(one, 1)),
]
const leaves: ReadonlyArray<Node.Node> = [
  lit(-0),
  lit(undefined),
  lit(0),
  lit(1.5),
  lit(Number.NaN),
  lit(null),
  lit(2 ** 53),
  lit([-0, 1]),
  Path.nodeOf($.x),
  Path.nodeOf($.n),
  Path.nodeOf($.o),
]

/** A seeded walk over a small grammar of terms holding every awkward literal at every depth. */
const generate = (seed: number, count: number): ReadonlyArray<Node.Node> => {
  let state = seed
  const next = (below: number): number => {
    // mulberry32: an LCG's low bits cycle too soon to pick from small sets
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % below
  }
  const cond = Path.nodeOf($.b)
  const term = (depth: number): Node.Node => {
    if (depth === 0 || next(4) === 0) return leaves[next(leaves.length)]!
    switch (next(3)) {
      case 0:
        return Node.Call({ op: ops[next(ops.length)]!, args: [term(depth - 1), term(depth - 1)] })
      case 1:
        return Node.If({ cond, then: term(depth - 1), otherwise: term(depth - 1) })
      default:
        return Node.Call({
          op: opOf(Bool.not($.b)),
          args: [Node.Call({ op: ops[2]!, args: [term(depth - 1), term(depth - 1)] })],
        })
    }
  }
  return Array.from({ length: count }, () => term(3))
}

const terms = generate(20_261_211, 200)

describe('Normalize', () => {
  it('draws -0, NaN and held values in the environments it is checked under', () => {
    expect(Option.isNone(drawn.arbitraryError)).toBe(true)
    expect(drawn.drawnShapes['negativeZero']).toBeGreaterThan(0)
    expect(drawn.drawnShapes['nonFinite']).toBeGreaterThan(0)
    expect(drawn.values.some(env => Option.isNone(env.o))).toBe(true)
  })

  it('Law.same: evaluation agrees before and after on generated terms, -0 kept apart from 0', () => {
    const result = Law.same({
      pass: normalizePass,
      cases: terms.map(input => ({ input, envs: drawn.values })),
      evaluateInput: evaluate,
      evaluateOutput: evaluate,
    })
    expect(result).toEqual(
      Result.succeed({ checked: terms.length * drawn.values.length, declined: 0 }),
    )
    // The law compared every kind of answer, or it compared too few to say anything.
    const reached = new Set(
      terms.flatMap(term => drawn.values.map(env => outcome(evaluate(term, env)))),
    )
    expect([...reached].sort()).toEqual([
      'ill-typed',
      'non-finite',
      'null',
      'unsafe-integer',
      'value',
    ])
    // And the pass changed terms, or it held only by doing nothing.
    expect(terms.filter(term => normalize(term) !== term).length).toBeGreaterThan(terms.length / 4)
  })

  it('writes -0 and undefined literals as 0 and null, and nothing else', () => {
    // Replacing a literal must restore its label even though no parent is rebuilt.
    const minus = normalize(Node.Lit({ value: -0, label: 'zero' }))
    expect(Node.$is('Lit')(minus) && Object.is(minus.value, 0)).toBe(true)
    expect(minus.label).toBe('zero')
    const absent = normalize(Node.Lit({ value: undefined, label: 'missing' }))
    expect(Node.$is('Lit')(absent) && absent.value).toBe(null)
    expect(absent.label).toBe('missing')
    // A list is given back as written, as evaluation gives it.
    const list = lit([-0, 1])
    expect(normalize(list)).toBe(list)
  })

  it('gives back the same node where nothing changes, keeps sharing and labels, and is idempotent', () => {
    const plain = Path.nodeOf(Num.add($.x, 1))
    expect(normalize(plain)).toBe(plain)
    const shared = Path.nodeOf(Num.add($.x, -0))
    const twice = normalize(Node.Call({ op: ops[0]!, args: [shared, shared] }))
    expect(Node.$is('Call')(twice) && twice.args[0] === twice.args[1]).toBe(true)
    expect(normalize(twice)).toBe(twice)
    const labelled = Path.nodeOf(Transition.label(Ord.lt($.x, -0), 'below zero'))
    const relabelled = normalize(labelled)
    expect(relabelled).not.toBe(labelled)
    expect(relabelled.label).toBe('below zero')
  })
})

describe('Specialize', () => {
  it('Law.same: the residual agrees with the term on every completion of what it knows', () => {
    let checked = 0
    for (const x of [-0, 0, 1.5, Number.NaN]) {
      const pass = under<Env>({ partial: { x } })
      const envs = drawn.values.map(env => ({ ...env, x }))
      const result = Law.same({
        pass,
        cases: terms.map(input => ({ input, envs })),
        evaluateInput: evaluate,
        evaluateOutput: evaluate,
      })
      expect(Result.isSuccess(result)).toBe(true)
      if (Result.isSuccess(result)) checked += result.success.checked
    }
    expect(checked).toBe(4 * terms.length * drawn.values.length)
  })

  const Stock = Schema.Struct({
    qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
  })
  const stock = Path.from(Stock)
  const assumptions = Abstract.facts(Stock)
  const stockTerms = [
    Path.nodeOf(Expr.when(Ord.gt(stock.qty, 0), { then: 'in', else: 'out' })),
    Path.nodeOf(Expr.when(Eq.is(stock.qty, 0), { then: -0, else: stock.qty })),
    Path.nodeOf(Num.add(stock.qty, -0)),
    Path.nodeOf(Bool.and(Ord.lt(stock.qty, 101), Ord.gte(stock.qty, 1))),
  ]
  const admitted = valuesForSchema(Stock, { count: 40 }).values.filter(Schema.is(Stock))

  it('Law.same under assumptions: the residual agrees on every environment the facts admit', () => {
    const pass = under<typeof Stock.Type>({ partial: {}, assumptions })
    const result = Law.same({
      pass,
      cases: stockTerms.map(input => ({ input, envs: admitted })),
      evaluateInput: evaluate,
      evaluateOutput: evaluate,
    })
    expect(result).toEqual(
      Result.succeed({ checked: stockTerms.length * admitted.length, declined: 0 }),
    )
    // The facts were used: the guard settled and its read went.
    const settled = Result.getOrThrow(pass.run(stockTerms[0]!))
    expect(Node.$is('Lit')(settled) && settled.value).toBe('in')
    // Where the facts do not hold, the residual is not the term: the law's environments matter.
    expect(evaluate(settled, { qty: 0 })).not.toEqual(evaluate(stockTerms[0]!, { qty: 0 }))
  })

  it('keeps the specializing front’s output marked for Expr.isSpecialized', () => {
    const front = specializingFront<Env>({ partial: { x: -0 } })
    const residual = Expr.fromNode<Env, unknown>(Front.run(front, Path.nodeOf(Num.add($.x, $.n))))
    const node = Path.nodeOf(residual)
    expect(Expr.isSpecialized(residual)).toBe(true)
    // Normalizing again, or inside a larger term holding a -0, keeps the mark.
    expect(Expr.isSpecialized(Expr.fromNode(Front.run(Front.standard, node)))).toBe(true)
    const larger = Node.Call({ op: ops[0]!, args: [node, lit(-0)] })
    expect(Expr.isSpecialized(Expr.fromNode(normalize(larger)))).toBe(true)
    // A term no specializer touched is not marked.
    expect(Expr.isSpecialized(Expr.fromNode(normalize(Path.nodeOf(Num.add($.x, -0)))))).toBe(false)
  })
})

describe('Compile and SQL see the one front', () => {
  it('prints and compares a rewritten path or literal by its new node', () => {
    const sum = Num.add($.x, 1)
    const slot = Kit.readerSlot<string>()('pass-front')
    for (const original of [$.x, Expr.lit(2)]) {
      const rewritten = mapTerm<Env, number>(Kit.carry(original, slot, 'kept'), () =>
        Path.nodeOf(sum),
      )
      expect(Kit.findReader(rewritten, slot)).toEqual(Option.some('kept'))
      expect(Path.nodeOf(rewritten)).toBe(Path.nodeOf(sum))
      expect(Path.isPath(rewritten)).toBe(false)
      expect(String(rewritten)).toBe(String(sum))
      expect(Equal.equals(rewritten, sum)).toBe(true)
      expect(Hash.hash(rewritten)).toBe(Hash.hash(sum))
    }
  })

  it('Compile reads a -0 or undefined literal as evaluation does', () => {
    for (const node of [lit(-0), lit(undefined), Path.nodeOf(Num.mul(-0, 1))]) {
      const answer = Compile.expr(Expr.fromNode<Env, unknown>(node))(drawn.values[0]!)
      expect(answer.ok).toBe(true)
      const expected = evaluate(node, drawn.values[0])
      expect(answer.ok && expected.ok && Object.is(answer.value, expected.value)).toBe(true)
    }
  })

  const State = Schema.Struct({ x: Schema.Number })
  const None = Schema.Struct({})
  const Zero = Transition.make({
    state: State,
    input: None,
    apply: ({ state }) => [Transition.set(state.x, -0)],
  })

  it('Compile writes a -0 literal as the step does: 0, and no write onto 0', () => {
    const step = Compile.transition(Zero)
    const stepped = step({ x: 0 }, {})
    const reference = Transition.step(Zero, { x: 0 }, {})
    expect(stepped.ok && Result.isSuccess(reference)).toBe(true)
    if (stepped.ok && Result.isSuccess(reference)) {
      expect(Object.is(stepped.state.x, reference.success.state.x)).toBe(true)
      expect(stepped.writes).toEqual([])
    }
    const machine = Compile.machine(Machine.make({ state: State, transitions: { Zero } }))
    const dispatched = machine({ x: 0 }, { _tag: 'Zero', input: {} })
    expect(dispatched.ok && Object.is(dispatched.state.x, 0)).toBe(true)
  })

  it('the front over a definition copies only what changed, keeping every property', () => {
    const Same = Transition.make({
      state: State,
      input: None,
      apply: ({ state }) => [Transition.set(state.x, 1)],
    })
    expect(Compile.Front.transition(Front.standard, Same)).toBe(Same)
    const definition = Machine.make({ state: State, transitions: { Zero, Same } })
    const fronted = Compile.Front.machine(Front.standard, definition)
    expect(fronted).not.toBe(definition)
    expect(Reflect.ownKeys(fronted)).toEqual(Reflect.ownKeys(definition))
    expect(Object.getPrototypeOf(fronted)).toBe(Object.getPrototypeOf(definition))
    const arms = fronted.transitions
    expect(Transition.isTransition(arms['Zero'])).toBe(true)
    expect(arms['Same']).toBe(definition.transitions['Same'])
    expect(arms['Zero']).not.toBe(definition.transitions['Zero'])
    expect(Reflect.ownKeys(arms['Zero']!)).toEqual(Reflect.ownKeys(definition.transitions['Zero']!))
  })

  it('SQL binds a -0 literal, and a -0 it specialized from its parameters, as 0', () => {
    const minus = Sql.toValue(Expr.fromNode<Env, unknown>(lit(-0)), { dialect: 'sqlite' })
    expect(Result.isSuccess(minus) && Object.is(minus.success.params[0], 0)).toBe(true)
    const read = Sql.toValue(Num.mul($.x, 1), { dialect: 'sqlite', env: { x: -0 } })
    expect(Result.isSuccess(read) && read.success.params.length === 1).toBe(true)
    expect(Result.isSuccess(read) && Object.is(read.success.params[0], 0)).toBe(true)
    // Every door of the lowering runs the front, not only the statements that specialize.
    const options = { dialect: 'sqlite' as const, rowPrefix: Path.root() }
    for (const lowered of [
      lowerNode(lit(-0), options),
      Result.map(lowerKept(lit(-0), options, 'test'), ({ value }) => value),
    ]) {
      const written = Sql.pieces(Result.getOrThrow(lowered))
      expect(written.some(piece => piece._tag === 'Value' && Object.is(piece.value, 0))).toBe(true)
    }
  })
})

describe('no target canonicalizes a literal itself', () => {
  it('a lowering run without the front keeps the -0 it is given', () => {
    const module = Result.getOrThrow(lowerExprPass.run(Pass.annotate(lit(-0))))
    // cast: an expression's lowered module, executed, is its evaluation over the environment
    const run = executeModule(module, Lowered, LoweredStructured) as (
      env: unknown,
    ) => Lowered.Answer<unknown>
    const answer = run({})
    expect(answer.ok && Object.is(answer.value, -0)).toBe(true)
    const bound = Sql.pieces(Result.getOrThrow(literal(-0)))
    expect(bound.some(piece => piece._tag === 'Value' && Object.is(piece.value, -0))).toBe(true)
    expect(Result.isFailure(literal(undefined))).toBe(true)
  })

  it('no lowering module of JavaScript or SQL writes a canonicalization of -0 or undefined', () => {
    const src = new URL('../src/', import.meta.url)
    const targets = readdirSync(src).filter(file =>
      /^(?:compile\w*|sql\w*|drizzle|aggregatesSql|operationSql)\.ts$/.test(file),
    )
    expect(targets.length).toBeGreaterThan(20)
    const canonicalizing = [/Object\.is\([^()]*,\s*-0\)/, /===\s*undefined\s*\?\s*null\b/]
    const offenders = targets.filter(file => {
      const text = readFileSync(new URL(file, src), 'utf8')
      return canonicalizing.some(pattern => pattern.test(text))
    })
    expect(offenders).toEqual([])
  })
})
