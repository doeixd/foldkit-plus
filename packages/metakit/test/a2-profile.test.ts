import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Node, Opt, Num, Ord, Path, Str, type Expression } from '@doeixd/metakit'
import * as Build from '@doeixd/metakit/build'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'

const { safeIntK3 } = Language

const Env = {
  n: Schema.Int,
  m: Schema.Int,
  s: Schema.String,
  list: Schema.Array(Schema.Int),
  status: Schema.Literals(['open', 'frozen']),
}
type Env = Path.EnvOf<typeof Env>

/** `m + id(n, …)`: a call of the core operator `id` over paths, nested one level down. */
const nestedCall = (id: Node.CoreOpId): Expression<Env, number> =>
  Expr.in(Env, ({ m, n }) =>
    Num.add(
      m,
      Build.call<Env, number>(
        Build.coreOps[id],
        Array.from({ length: Build.coreArity[id] }, () => n),
      ),
    ),
  )

const allCoreOps = Object.keys(Build.coreOps).filter(Build.isCoreOpId)
const admittedOps: ReadonlyArray<Node.CoreOpId> = safeIntK3.operators
const refusedOps = allCoreOps.filter(id => !admittedOps.includes(id))

// §5 of the adapter plan, written out by hand.
const REFUSED: ReadonlyArray<Node.CoreOpId> = [
  'arr.append',
  // A list read or written at a computed index: the profile holds no list (#727, #728).
  'arr.at',
  'arr.count',
  'arr.exclude',
  'arr.has',
  'arr.include',
  'arr.isEmpty',
  'arr.move',
  'arr.with',
  'eq.among',
  'eq.in',
  'num.div',
  'num.mulScaled',
  'num.rem',
  // The profile holds no structured record values.
  'rec.get',
  // A record is no scalar: a write of one whole (`Transition.replace`) is outside the profile.
  'rec.make',
  'set.difference',
  'set.intersect',
  'set.union',
  'time.addDays',
  'time.addMonths',
  'time.daysBetween',
  'time.overlaps',
  'time.startOfMonth',
]

/** A `Match` over `status` with one case labelled `label`, built as a node: `Expr.match` refuses such labels itself. */
const matchLabelled = (label: string): Expression<Env, unknown> =>
  Expr.in(Env, ({ status }) =>
    Expr.fromNode<Env, unknown>(
      Node.Match({
        on: status.node,
        cases: [[label, Node.Lit({ value: 1 })]],
        otherwise: Option.some(Node.Lit({ value: 0 })),
      }),
    ),
  )

const bump = Operation.define({
  id: 'test.bump',
  version: 1,
  args: [Schema.Int] as const,
  returns: Schema.Int,
})

describe('the profile metakit/safe-int-k3@1 as a readiness target', () => {
  it('names 27 core operators, each once, in code-unit order, and the five node kinds', () => {
    expect(safeIntK3.id).toBe('metakit/safe-int-k3@1')
    expect(safeIntK3.operators).toHaveLength(27)
    expect([...safeIntK3.operators].sort()).toEqual(safeIntK3.operators)
    expect(new Set(safeIntK3.operators).size).toBe(27)
    expect(safeIntK3.nodes).toEqual(['Lit', 'Path', 'Call', 'If', 'Match'])
    expect(safeIntK3.limits).toMatchObject({ maxDepth: 64, maxNodes: 2048 })
  })

  it('refuses exactly these 24 core operators', () => {
    expect([...refusedOps].sort()).toEqual(REFUSED)
  })

  // One case per core operator, so the cases do not change with the profile.
  it.each(allCoreOps)('%s: admitted or refused where it stands, by name', id => {
    const report = Language.readiness(nestedCall(id), safeIntK3)
    if (REFUSED.includes(id)) {
      expect(report.unsupportedNodes).toEqual([
        {
          path: '$.args[1]',
          kind: 'unsupported-node',
          detail: `core operator "${id}" is outside the profile metakit/safe-int-k3@1`,
        },
      ])
      expect(report.supported).toBe(false)
    } else {
      expect(report.unsupportedNodes).toEqual([])
      expect(report.supported).toBe(true)
    }
  })

  it.each([
    {
      name: 'a fold',
      expr: Expr.in(Env, ({ list }) => Arr.any(list, x => Ord.gt(x, 0))),
      path: '$',
      kind: 'unsupported-node',
      detail: /a Rows node is outside the profile/,
    },
    {
      name: 'a foreign call',
      expr: Expr.in(Env, ({ n }) => Num.add(1, bump(n))),
      path: '$.args[1]',
      kind: 'unsupported-node',
      detail: /"test\.bump@1" is outside the profile .*expand derived operations/,
    },
    {
      name: 'an opaque node',
      expr: Expr.in(Env, ({ n }) =>
        Num.add(
          n,
          Expr.opaque({ name: 'secret' }, () => 1),
        ),
      ),
      path: '$.args[1]',
      kind: 'opaque',
      detail: /opaque node "secret"/,
    },
    {
      name: 'a fractional literal',
      expr: Expr.in(Env, ({ n }) => Num.add(n, 1.5)),
      path: '$.args[1]',
      kind: 'unsupported-node',
      detail: /literal 1\.5 is not a safe integer/,
    },
    {
      name: 'an integer literal past the safe range',
      expr: Expr.in(Env, ({ n }) => Num.sub(n, 2 ** 53)),
      path: '$.args[1]',
      kind: 'unsupported-node',
      detail: /literal 9007199254740992 is not a safe integer/,
    },
    {
      name: 'a text literal holding a NUL',
      expr: Expr.in(Env, ({ s }) => Str.concat(s, 'a\u0000b')),
      path: '$.args[1]',
      kind: 'unsupported-node',
      detail: /holds a NUL character/,
    },
    {
      name: 'a text literal holding a lone surrogate',
      expr: Expr.in(Env, ({ s }) => Str.concat('\uD800x', s)),
      path: '$.args[0]',
      kind: 'unsupported-node',
      detail: /holds a lone surrogate/,
    },
    {
      name: 'a list literal',
      expr: Opt.isNone(Expr.lit([1, 2])),
      path: '$.args[0]',
      kind: 'unsupported-node',
      detail: /a list literal is not a scalar/,
    },
    {
      name: 'a non-finite literal, as not portable',
      expr: Opt.isNone(Expr.fromNode<unknown, number>(Node.Lit({ value: Number.NaN }))),
      path: '$.args[0]',
      kind: 'non-portable-literal',
      detail: /non-finite/,
    },
    {
      name: 'a case label holding a NUL',
      expr: matchLabelled('open\u0000'),
      path: '$',
      kind: 'unsupported-node',
      detail: /case label text "open\\u0000" holds a NUL character/,
    },
    {
      name: 'a case label holding a lone surrogate',
      expr: matchLabelled('\uDC00'),
      path: '$',
      kind: 'unsupported-node',
      detail: /case label text .* holds a lone surrogate/,
    },
  ])('refuses $name, located', ({ expr, path, kind, detail }) => {
    const report = Language.readiness(expr, safeIntK3)
    expect(report.unsupportedNodes).toHaveLength(1)
    expect(report.unsupportedNodes[0]).toMatchObject({ path, kind })
    expect(report.unsupportedNodes[0]?.detail).toMatch(detail)
  })

  it('admits each scalar a profile allows: a safe integer at either end, a boolean, null and text', () => {
    const expr = Expr.in(Env, ({ n, s, status }) =>
      Expr.when(Ord.lt(Num.add(n, Number.MAX_SAFE_INTEGER), -Number.MAX_SAFE_INTEGER), {
        then: Opt.getOrElse(Str.concat(s, '\u{1F600} É'), null),
        else: Expr.matchOrElse(status, { open: 'a', frozen: 'b' }, 'c'),
      }),
    )
    expect(Language.readiness(expr, safeIntK3).unsupportedNodes).toEqual([])
    expect(Language.readiness(Expr.lit(true), safeIntK3).unsupportedNodes).toEqual([])
  })

  it('reports every refusal, and does not look inside a node kind it refuses', () => {
    const expr = Expr.in(Env, ({ n, list }) =>
      Expr.when(
        Arr.any(list, x => Ord.gt(Num.mul(x, 2), 0.5)),
        {
          then: Num.rem(n, 2),
          else: Num.add(n, 1.5),
        },
      ),
    )
    expect(Language.readiness(expr, safeIntK3).unsupportedNodes.map(({ path }) => path)).toEqual([
      '$.cond',
      '$.then',
      '$.otherwise.args[1]',
    ])
  })
})
