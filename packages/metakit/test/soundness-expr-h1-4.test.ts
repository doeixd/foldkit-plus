import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import * as Node from '../src/node.js'
import * as Arr from '../src/ops/arr.js'
import * as Eq from '../src/ops/eq.js'
import { evalNode } from '../src/ops/eval.js'
import { anyFold, countFold } from '../src/ops/folds.js'
import { judgeNode, settleNode } from '../src/ops/judge.js'
import * as Rec from '../src/ops/rec.js'
import { residualizeNode } from '../src/ops/residualize.js'
import * as Sets from '../src/ops/set.js'
import { coreOps } from '../src/ops/table.js'
import * as Path from '../src/path.js'
import * as Verdict from '../src/verdict.js'

describe('expression core soundness pass H1–H4', () => {
  describe('H1: Arr.find without value applies readHeld in residualize and judge', () => {
    const Env = Schema.Struct({
      opts: Schema.Array(Schema.Option(Schema.Boolean)),
      sets: Schema.Array(Sets.of(Schema.Int)),
    })
    const E = Path.from(Env)

    it('unwraps Option.some(true) and agrees across eval, residualize, and judge', () => {
      const expr = Arr.find(E.opts, () => true)
      const env = { opts: [Option.some(true)], sets: [] }

      expect(Expr.eval(expr, env)).toBe(true)
      expect(Expr.eval(Expr.residualize(expr, env), env)).toBe(true)
      expect(Verdict.isTrue(Expr.judge(expr, env))).toBe(true)
    })

    it('unwraps Option.none() to null without inventing an ill-typed refusal', () => {
      const expr = Arr.find(E.opts, () => true)
      const env = { opts: [Option.none()], sets: [] }

      expect(Expr.eval(expr, env)).toBeNull()
      expect(Expr.eval(Expr.residualize(expr, env), env)).toBeNull()
      const verdict = Expr.judge(expr, env)
      expect(Verdict.isFalse(verdict)).toBe(true)
      if (Verdict.isFalse(verdict)) {
        expect(Option.isNone(verdict.witness)).toBe(true)
      }
    })

    it('canonicalizes Set elements returned by Arr.find for downstream list operations', () => {
      const findSet = Arr.find(E.sets, () => true)
      const countSet = Node.Rows({
        fold: countFold,
        over: Node.RowsOver.List({ list: Path.nodeOf(findSet) }),
        where: Option.none(),
        value: Option.none(),
        set: [],
        binder: Node.binder(),
      })
      const isTwo = Node.Call({
        op: coreOps['eq.is'],
        args: [countSet, Node.Lit({ value: 2 })],
      })
      const env = { opts: [], sets: [new Set([3, 1])] }

      expect(Expr.eval(findSet, env)).toEqual([1, 3])
      expect(Expr.eval(Expr.residualize(findSet, env), env)).toEqual([1, 3])
      expect(evalNode(isTwo, env)).toBe(true)
      expect(evalNode(residualizeNode(isTwo, env), env)).toBe(true)
      expect(Verdict.isTrue(judgeNode(isTwo, env))).toBe(true)
    })
  })

  describe('H2: lookupPartial applies readHeld for Sets when path.set is absent', () => {
    it('canonicalizes Set held under a Union([Sets.of(...), ...]) in residualize and judge', () => {
      const Env = Schema.Struct({
        s: Schema.Union([Sets.of(Schema.Int), Schema.String]),
      })
      const E = Path.from(Env)
      const countS = Node.Rows({
        fold: countFold,
        over: Node.RowsOver.List({ list: Path.nodeOf(E.s) }),
        where: Option.none(),
        value: Option.none(),
        set: [],
        binder: Node.binder(),
      })
      const isTwo = Node.Call({
        op: coreOps['eq.is'],
        args: [countS, Node.Lit({ value: 2 })],
      })
      const env = { s: new Set([3, 1]) }

      expect(Expr.eval(E.s, env)).toEqual([1, 3])
      expect(Expr.eval(Expr.residualize(E.s, env), env)).toEqual([1, 3])
      expect(evalNode(isTwo, env)).toBe(true)
      expect(evalNode(residualizeNode(isTwo, env), env)).toBe(true)
      expect(Verdict.isTrue(judgeNode(isTwo, env))).toBe(true)
    })

    it('canonicalizes Set held under an untyped Path.of in residualize and judge', () => {
      const p = Path.of<{ readonly s: ReadonlyArray<number> }>()
      const expr = Eq.is(Arr.count(p.s), 2)
      const env: unknown = { s: new Set([3, 1]) }

      expect(evalNode(Path.nodeOf(expr), env)).toBe(true)
      expect(evalNode(residualizeNode(Path.nodeOf(expr), env), env)).toBe(true)
      expect(Verdict.isTrue(judgeNode(Path.nodeOf(expr), env))).toBe(true)
    })
  })

  const itemsOf = Node.relationRef('items')

  describe('H3: RowsOver.Related does not bake a row Path into Lit when its relation slot is absent', () => {
    const Row = Schema.Struct({ id: Schema.Int })
    const Env = Schema.Struct({ row: Row })
    const E = Path.from(Env)

    const relatedAny = (): Node.Rows =>
      Node.Rows({
        fold: anyFold,
        over: Node.RowsOver.Related({ of: Path.nodeOf(E.row), relation: itemsOf }),
        where: Option.some(Node.Lit({ value: true })),
        value: Option.none(),
        set: [],
        binder: Node.binder(),
      })

    it('keeps the source Path in residualize so completions supplying <items evaluate equal', () => {
      const rel = relatedAny()
      const partial = { row: { id: 1 } }
      const full = {
        row: {
          id: 1,
          [itemsOf.slot]: { rows: [{ x: 1 }], whole: true },
        },
      }
      const residual = residualizeNode(rel, partial)

      expect(evalNode(rel, full)).toBe(true)
      expect(evalNode(residual, full)).toBe(true)
      expect(evalNode(residual, partial)).toBeNull()
    })

    it('keeps the source open in judge so Bool.and(false, related) does not drop a completion refusal', () => {
      const rel = relatedAny()
      const guarded = Node.Call({
        op: coreOps['bool.and'],
        args: [Node.Lit({ value: false }), rel],
      })
      const partial = { row: { id: 1 } }
      const incomplete = {
        row: {
          id: 1,
          [itemsOf.slot]: { rows: [], whole: false },
        },
      }

      const evalRefusal = evalNode(guarded, incomplete)
      expect(Node.isRefusal(evalRefusal)).toBe(true)
      expect(Verdict.isUnknown(judgeNode(guarded, partial))).toBe(true)
      const directVerdict = judgeNode(rel, partial)
      expect(Verdict.isUnknown(directVerdict)).toBe(true)
      if (Verdict.isUnknown(directVerdict)) {
        expect(directVerdict.reason).toContain('row')
      }
    })

    it('does not bake outer List rows when the fold body contains a nested Related fold', () => {
      const OuterEnv = Schema.Struct({ owners: Schema.Array(Row) })
      const O = Path.from(OuterEnv)
      const outerBinder = Node.binder()
      const ownerPath = Node.Path({ segments: [], ast: Option.some(Row.ast), bound: outerBinder })
      const innerRel = Node.Rows({
        fold: anyFold,
        over: Node.RowsOver.Related({ of: ownerPath, relation: itemsOf }),
        where: Option.some(Node.Lit({ value: true })),
        value: Option.none(),
        set: [],
        binder: Node.binder(),
      })
      const outerAny = Node.Rows({
        fold: anyFold,
        over: Node.RowsOver.List({ list: Path.nodeOf(O.owners) }),
        where: Option.some(innerRel),
        value: Option.none(),
        set: [],
        binder: outerBinder,
      })
      const partial = { owners: [{ id: 1 }] }
      const full = {
        owners: [
          {
            id: 1,
            [itemsOf.slot]: { rows: [{ x: 1 }], whole: true },
          },
        ],
      }
      const residual = residualizeNode(outerAny, partial)

      expect(evalNode(outerAny, full)).toBe(true)
      expect(evalNode(residual, full)).toBe(true)
      expect(evalNode(residual, partial)).toBe(false)
    })
  })

  describe('H4: Lit(-0) normalizes to 0 in residualize and settleNode', () => {
    it('normalizes Lit(-0) inside Rec.make in residualize to agree with eval', () => {
      const R = Schema.Struct({ n: Schema.Number })
      const expr = Rec.make(R, { n: Expr.lit(-0) })
      const evalRes = Expr.eval(expr, {})
      const residRes = Expr.eval(Expr.residualize(expr, {}), {})

      expect(Object.is(evalRes.n, 0)).toBe(true)
      expect(Object.is(residRes.n, 0)).toBe(true)
    })

    it('normalizes Lit(-0) inside arr.with and arr.append in residualize', () => {
      const withNode = Node.Call({
        op: coreOps['arr.with'],
        args: [Node.Lit({ value: [1] }), Node.Lit({ value: 0 }), Node.Lit({ value: -0 })],
      })
      const withEval = evalNode(withNode, {})
      const withResid = evalNode(residualizeNode(withNode, {}), {})
      expect(Array.isArray(withEval) && Array.isArray(withResid)).toBe(true)
      if (Array.isArray(withEval) && Array.isArray(withResid)) {
        expect(Object.is(withEval[0], 0)).toBe(true)
        expect(Object.is(withResid[0], 0)).toBe(true)
      }

      const Env = Schema.Struct({ xs: Schema.Array(Schema.Number) })
      const E = Path.from(Env)
      const appendNode = Node.Call({
        op: coreOps['arr.append'],
        args: [Path.nodeOf(E.xs), Node.Lit({ value: -0 })],
      })
      const appendResidual = residualizeNode(appendNode, {})
      const appendEval = evalNode(appendNode, { xs: [] })
      const appendResid = evalNode(appendResidual, { xs: [] })
      expect(Array.isArray(appendEval) && Array.isArray(appendResid)).toBe(true)
      if (Array.isArray(appendEval) && Array.isArray(appendResid)) {
        expect(Object.is(appendEval[0], 0)).toBe(true)
        expect(Object.is(appendResid[0], 0)).toBe(true)
      }
    })

    it('normalizes Lit(-0) to 0 in settleNode', () => {
      const settled = settleNode(Node.Lit({ value: -0 }), {})
      expect(settled._tag).toBe('Known')
      if (settled._tag === 'Known') {
        expect(Object.is(settled.value, 0)).toBe(true)
      }
    })
  })
})
