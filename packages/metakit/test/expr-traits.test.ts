import { readFileSync } from 'node:fs'
import { inspect } from 'node:util'
import { Arr, Eq, Expr, Node, Num, Path } from '@doeixd/metakit'
import { Equal, Hash, HashMap, HashSet, Inspectable, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { sameTerm } from '../src/nodeKey.js'
import { wrap } from '../src/ops/core.js'
import { isPlainObject } from '../src/platform.js'
import { generate } from './support/generate.js'

const Sample = Schema.Struct({
  x: Schema.Int,
  a: Schema.Int,
  b: Schema.Int,
  xs: Schema.Array(Schema.Int),
})

const reads = (node: Node.Node): ReadonlyArray<Node.PathNode['forms']> =>
  Node.$is('Path')(node) ? [node.forms] : Node.partsOf(node).flatMap(reads)

describe('Expr and Path Equal / Hash / Inspectable traits', () => {
  it('agrees with structure and every read on generated expressions and preserves the hash contract', () => {
    const generated = generate(20261203, 24).map(entry => entry.expr)
    const $1 = Path.from(Sample)
    const $2 = Path.from(Sample)
    const pool: ReadonlyArray<Expr.Expr<never, unknown>> = [
      ...generated,
      // Re-wrapped copies built apart from the generated expressions so equal-but-distinct pairs are tested.
      ...generated.slice(0, 8).map(expr => wrap(Path.nodeOf(expr))),
      $1.x,
      $2.x,
      Path.make(['x']),
      Num.add($1.x, 1),
      Num.add($2.x, 1),
      Num.add(Path.of<typeof Sample.Type>().x, 1),
    ]

    let equalDistinctPairs = 0
    let unequalPairs = 0
    for (let i = 0; i < pool.length; i++) {
      const a = pool[i]!
      const left = Path.nodeOf(a)
      expect(Equal.isEqual(a)).toBe(true)
      expect(Hash.isHash(a)).toBe(true)
      for (let j = 0; j < pool.length; j++) {
        const b = pool[j]!
        const right = Path.nodeOf(b)
        const same =
          Node.key(left) === Node.key(right) &&
          JSON.stringify(reads(left)) === JSON.stringify(reads(right))
        expect(Equal.equals(a, b)).toBe(same)
        expect(sameTerm(left, right)).toBe(same)
        if (same) {
          expect(Hash.hash(a)).toBe(Hash.hash(b))
          if (a !== b) equalDistinctPairs++
        } else {
          unequalPairs++
        }
      }
    }
    expect(equalDistinctPairs).toBeGreaterThan(0)
    expect(unequalPairs).toBeGreaterThan(0)
  })

  it('keys HashMap and HashSet by expressions and paths built apart', () => {
    const $1 = Path.from(Sample)
    const $2 = Path.from(Sample)

    const add1 = Num.add($1.x, 1)
    const add2 = Num.add($2.x, 1)
    const addOther = Num.add($2.x, 2)
    expect(Equal.equals(add1, add2)).toBe(true)
    expect(Hash.hash(add1)).toBe(Hash.hash(add2))
    expect(Equal.equals(add1, addOther)).toBe(false)

    const exprMap = HashMap.make([add1, 'v'] as const)
    expect(HashMap.get(exprMap, add2)).toEqual(Option.some('v'))
    expect(HashMap.get(exprMap, addOther)).toEqual(Option.none())
    expect(HashSet.size(HashSet.fromIterable([add1, add2, addOther]))).toBe(2)

    const path1 = $1.x
    const path2 = $2.x
    const rawPath = Path.make(['x'])
    const wrappedPath = wrap(Path.nodeOf(path1))
    expect(Equal.equals(path1, path2)).toBe(true)
    expect(Equal.equals(path1, rawPath)).toBe(false)
    // The hashes differ too, so the method is asked itself.
    expect(path1[Equal.symbol](rawPath)).toBe(false)
    expect(Equal.equals(path1, wrappedPath)).toBe(true)
    expect(Equal.equals(wrappedPath, path1)).toBe(true)
    expect(Hash.hash(path1)).toBe(Hash.hash(path2))
    expect(Hash.hash(path1)).toBe(Hash.hash(wrappedPath))

    const pathMap = HashMap.set(
      HashMap.empty<Expr.Expr<never, unknown>, string>(),
      path1,
      'field-x',
    )
    expect(HashMap.get(pathMap, path2)).toEqual(Option.some('field-x'))
    expect(HashMap.get(pathMap, rawPath)).toEqual(Option.none())
    expect(HashMap.get(pathMap, wrappedPath)).toEqual(Option.some('field-x'))
    expect(HashMap.get(pathMap, $2.a)).toEqual(Option.none())
    expect(HashSet.size(HashSet.fromIterable([path1, path2, rawPath, wrappedPath]))).toBe(2)

    const eq1 = Eq.is($1.a, $1.b)
    const eq2 = Eq.is($2.a, $2.b)
    expect(HashMap.get(HashMap.make([eq1, 'eq'] as const), eq2)).toEqual(Option.some('eq'))

    const fold1 = Arr.every($1.xs, each => Num.gt(each, 0))
    const fold2 = Arr.every($2.xs, each => Num.gt(each, 0))
    expect(Equal.equals(fold1, fold2)).toBe(true)
    expect(Hash.hash(fold1)).toBe(Hash.hash(fold2))
    expect(HashSet.size(HashSet.fromIterable([fold1, fold2]))).toBe(1)

    expect(Equal.equals(Expr.lit(-0), Expr.lit(0))).toBe(true)
    expect(Hash.hash(Expr.lit(-0))).toBe(Hash.hash(Expr.lit(0)))
  })

  it('distinguishes omitted forms from explicit storage even inside a fold body', () => {
    const Env = Schema.Struct({
      x: Schema.Struct({ v: Schema.Option(Schema.Int) }),
      xs: Schema.Array(Schema.Int),
    })
    const env = { x: { v: Option.some(1) }, xs: [1] }
    const typed = Path.from(Env)
    const free = Path.of<typeof Env.Type>().x
    const storage = Expr.fromNode(
      Node.Path({
        segments: ['x'],
        ast: Option.none(),
        forms: { positions: ['storage', 'storage'], terminal: 'declared' },
      }),
    )
    expect(Expr.eval(free, env)).toEqual({ v: 1 })
    expect(Expr.eval(storage, env)).toEqual(env.x)
    // Two terms and one value here: they are told apart by what they read of another environment.
    expect(Expr.eval(Eq.is(typed.x, free), env)).toBe(true)
    for (const other of [typed.x, wrap(Path.nodeOf(typed.x)), storage]) {
      expect(Node.key(Path.nodeOf(free))).toBe(Node.key(Path.nodeOf(other)))
      expect(Equal.equals(free, other)).toBe(false)
      expect(Equal.equals(other, free)).toBe(false)
      expect(sameTerm(Path.nodeOf(free), Path.nodeOf(other))).toBe(false)
    }
    const fold = (x: typeof free) => Arr.every(typed.xs, () => Eq.is(typed.x, x))
    const a = fold(typed.x)
    const b = fold(free)
    expect(Expr.eval(a, env)).toBe(true)
    expect(Expr.eval(b, env)).toBe(true)
    expect(Node.key(Path.nodeOf(a))).toBe(Node.key(Path.nodeOf(b)))
    expect(Equal.equals(a, b)).toBe(false)
    expect(a[Equal.symbol](b)).toBe(false)
    expect(sameTerm(Path.nodeOf(a), Path.nodeOf(b))).toBe(false)
  })

  it('returns false when comparing an Expr or Path to a non-Expr value (including hash collisions)', () => {
    const $ = Path.from(Sample)
    const expr = Num.add($.x, 1)
    const path = $.x
    const colliding = (hash: number): Equal.Equal => {
      const value: Equal.Equal = {
        [Equal.symbol](that: Equal.Equal) {
          return that === value
        },
        [Hash.symbol]() {
          return hash
        },
      }
      return value
    }
    const foreignForExpr = colliding(Hash.hash(expr))
    const foreignForPath = colliding(Hash.hash(path))

    for (const other of [null, undefined, {}, 42, 'x', Option.some(1), foreignForExpr]) {
      expect(Equal.equals(expr, other)).toBe(false)
      expect(Equal.equals(other, expr)).toBe(false)
    }
    for (const other of [null, undefined, {}, 42, 'x', Option.some(1), foreignForPath]) {
      expect(Equal.equals(path, other)).toBe(false)
      expect(Equal.equals(other, path)).toBe(false)
    }
    // Directly exercise [Equal.symbol] for unequal terms (what Equal.equals calls on a hash collision).
    expect(expr[Equal.symbol](Num.add($.x, 2))).toBe(false)
    expect(path[Equal.symbol]($.a)).toBe(false)
  })

  it('shares the literal key with a general wrapper in either cache order', () => {
    for (const warm of [true, false]) {
      const literal = Expr.lit({ items: [true, '3', 0, null] })
      const other = wrap(Node.Lit({ value: { items: [true, '3', 0, null] } }))
      if (warm) Node.key(Path.nodeOf(literal))
      expect(literal[Equal.symbol](other)).toBe(true)
      expect(other[Equal.symbol](literal)).toBe(true)
      expect(literal[Equal.symbol](Num.add(1, 2))).toBe(false)
      expect(Hash.hash(literal)).toBe(Hash.hash(other))
      expect(String(literal)).toBe(String(other))
      expect(inspect(literal)).toBe(inspect(other))
      expect(JSON.stringify(literal)).toBe(JSON.stringify(other))
    }
  })

  it('rejects borrowed expression methods before reading a receiver or caching a different kind', () => {
    const literal = Expr.lit(1)
    const sum = Num.add(1, 2)
    const receiver = {
      get node() {
        throw new Error('read forged receiver')
      },
    }
    for (const expr of [literal, sum]) {
      for (const method of [expr[Equal.symbol], expr[Hash.symbol], expr.toString, expr.toJSON]) {
        expect(() => Reflect.apply(method, receiver, [expr])).toThrow(/an expression this copy/)
      }
    }
    // Borrowed for another expression, the method answers for that one.
    expect(Reflect.apply(literal[Hash.symbol], sum, [])).toBe(Hash.hash(sum))
    // A literal's own text is of literals alone, and leaves no key behind for the call.
    expect(() => Reflect.apply(literal.toString, sum, [])).toThrow(/literal/)
    expect(Node.key(Path.nodeOf(sum))).toBe(Node.key(Path.nodeOf(Num.add(1, 2))))
  })

  it('checks a borrowed path method’s receiver before reading its node', () => {
    const path = Path.make(['x'])
    const other = wrap(Path.nodeOf(path))
    const receiver = {
      get node() {
        throw new Error('read a forged receiver')
      },
    }
    expect(() => Reflect.apply(path[Hash.symbol], receiver, [])).toThrow(/a path this copy/)
    expect(() => Reflect.apply(path[Equal.symbol], receiver, [other])).toThrow(/a path this copy/)
  })

  it('keeps the escaped fold-element guard when hashing or comparing an escaped path', () => {
    const $ = Path.from(Sample)
    let leaked: Expr.Expr<never, unknown> | undefined
    Arr.every($.xs, each => {
      // Warm the node key. Effect's Hash.hash has its own cache that skips the method on a hit.
      each[Hash.symbol]()
      leaked = each
      return Num.gt(each, 0)
    })
    expect(() => Hash.hash(leaked!)).toThrow(/reads the element of a body that has returned/)
    expect(() => Equal.equals(leaked!, $.x)).toThrow(
      /reads the element of a body that has returned/,
    )
  })

  it('supports Inspectable without importing exprShow.ts', () => {
    const $ = Path.from(Sample)
    const expr = Num.add($.x, 1)
    const path = $.x

    expect(Inspectable.toStringUnknown(expr)).toContain('metakit/Expr')
    expect(Inspectable.toStringUnknown(path)).toContain('metakit/Path')
    expect(JSON.parse(JSON.stringify(expr))).toEqual({
      _id: 'metakit/Expr',
      expr: Node.key(Path.nodeOf(expr)),
    })
    expect(JSON.parse(JSON.stringify(path))).toEqual({
      _id: 'metakit/Path',
      path: 'x',
    })
    expect(String(expr)).toBe(`Expr(${Node.key(Path.nodeOf(expr))})`)
    expect(String(path)).toBe('Path(x)')
    expect(inspect(expr)).toBe(`Expr(${Node.key(Path.nodeOf(expr))})`)
    expect(inspect(path)).toBe('Path(x)')

    const coreSrc = readFileSync(new URL('../src/ops/core.ts', import.meta.url), 'utf8')
    const pathSrc = readFileSync(new URL('../src/path.ts', import.meta.url), 'utf8')
    expect(coreSrc).not.toContain('exprShow')
    expect(pathSrc).not.toContain('exprShow')
  })

  it('keeps Node values plain objects and structuredClone-compatible', () => {
    const lit = Node.Lit({ value: 42 })
    expect(isPlainObject(lit)).toBe(true)
    expect(structuredClone(lit)).toEqual(lit)
  })
})
