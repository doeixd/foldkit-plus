/**
 * Pure structural AST mutator for MetaKit `Node` and `Expr` values.
 *
 * Implements all 13 expression-level `MutantKind`s in deterministic pre-order,
 * traverses `Node.Rows`, skips structural metadata literals, enforces safe
 * numeric literal bounds, deduplicates via `Node.key`, and enforces `maxMutants`
 * and `maxDepth` bounds.
 */
import { Option } from 'effect'
import { givenBound } from './givenBound.js'
import type * as Expr from './expr.js'
import * as Node from './node.js'
import { addOp, mulOp, subOp } from './ops/arith.js'
import { andOp, notOp, orOp } from './ops/bool.js'
import { wrap } from './ops/core.js'
import { divOp } from './ops/divRem.js'
import { kindOf } from './ops/kind.js'
import {
  gtOp as ordGtOp,
  gteOp as ordGteOp,
  ltOp as ordLtOp,
  lteOp as ordLteOp,
} from './ops/ord.js'
import {
  gtOp as strGtOp,
  gteOp as strGteOp,
  ltOp as strLtOp,
  lteOp as strLteOp,
} from './ops/str.js'
import { DEFAULT_SAMPLE_SEED, GENERATION_CEILING, sampleCapped } from './mutantSample.js'
import {
  GeneratedMutant,
  MutantLocation,
  makeMutantId,
  type ExprMutantKind,
  type MutantGenerateOptions,
  type MutantKind,
  type MutantSet,
} from './mutantKinds.js'

/** Default maximum number of mutants generated per expression or transition. */
export const DEFAULT_EXPR_MAX_MUTANTS = 256

/** Default maximum AST recursion depth. */
export const DEFAULT_MAX_DEPTH = 64

const STRICTNESS_SWAP: Readonly<Record<string, Node.Op>> = {
  'ord.lt': ordLteOp,
  'ord.lte': ordLtOp,
  'ord.gt': ordGteOp,
  'ord.gte': ordGtOp,
  'str.lt': strLteOp,
  'str.lte': strLtOp,
  'str.gt': strGteOp,
  'str.gte': strGtOp,
}

const DIRECTION_SWAP: Readonly<Record<string, Node.Op>> = {
  'ord.lt': ordGtOp,
  'ord.gt': ordLtOp,
  'ord.lte': ordGteOp,
  'ord.gte': ordLteOp,
  'str.lt': strGtOp,
  'str.gt': strLtOp,
  'str.lte': strGteOp,
  'str.gte': strLteOp,
}

const EQUALITY_OPS: ReadonlySet<string> = new Set(['eq.is', 'eq.equals', 'eq.in', 'eq.among'])

/** Whether argument `index` of a `Call` to `opId` is a structural metadata literal (never mutated). */
const isMetadataArg = (opId: string, argCount: number, index: number): boolean =>
  (opId === 'rec.make' && index === 0) ||
  (opId === 'arr.append' && argCount > 2 && index === 1) ||
  (opId === 'num.div' && (index === 2 || index === 3)) ||
  ((opId === 'eq.in' || opId === 'eq.among') && index === 1)

const flattenAssoc = (node: Node.Node, opId: 'bool.and' | 'bool.or'): ReadonlyArray<Node.Node> =>
  Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === opId
    ? node.args.flatMap(arg => flattenAssoc(arg, opId))
    : [node]

const rebuildAssoc = (op: Node.Op, items: ReadonlyArray<Node.Node>): Node.Node =>
  items.reduce((acc, next) => Node.Call({ op, args: [acc, next] }))

interface LocalRewrite {
  readonly kind: ExprMutantKind
  readonly description: string
  readonly replacement: Node.Node
}

const localRewrites = (
  node: Node.Node,
  isBoolPosition: boolean,
  parentOpId: string | undefined,
  allowed: (kind: MutantKind) => boolean,
): ReadonlyArray<LocalRewrite> => {
  const out: Array<LocalRewrite> = []
  const add = (kind: ExprMutantKind, description: string, replacement: Node.Node): void => {
    if (allowed(kind)) out.push({ kind, description, replacement })
  }

  if (isBoolPosition) {
    const isBoolLit = Node.$is('Lit')(node) && typeof node.value === 'boolean'
    if (!isBoolLit || node.value !== true) {
      add('const-bool', 'replace predicate with true (target: true)', Node.Lit({ value: true }))
    }
    if (!isBoolLit || node.value !== false) {
      add('const-bool', 'replace predicate with false (target: false)', Node.Lit({ value: false }))
    }
    const callOpId = Node.$is('Call')(node) && !Node.isForeign(node.op) ? node.op.id : undefined
    const handledBySpecificNegation =
      callOpId === 'bool.not' ||
      (callOpId !== undefined && EQUALITY_OPS.has(callOpId) && allowed('negate-equality')) ||
      (callOpId === 'null.isNull' && allowed('mutate-null-op'))
    if (!isBoolLit && !handledBySpecificNegation) {
      add(
        'negate-predicate',
        'negate predicate with bool.not',
        Node.Call({ op: notOp, args: [node] }),
      )
    }
  }

  Node.$match(node, {
    Lit: ({ value }) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) return
      const isInt = Number.isInteger(value)
      for (const [delta, next] of [
        ['+1', value + 1],
        ['-1', value - 1],
      ] as const) {
        if (Number.isFinite(next) && (!isInt || Number.isSafeInteger(next))) {
          add(
            'mutate-number-literal',
            `mutate literal ${value} to ${next} (delta: ${delta})`,
            Node.Lit({ value: next }),
          )
        }
      }
      if (value !== 0) {
        add(
          'mutate-number-literal',
          `mutate literal ${value} to 0 (delta: zero)`,
          Node.Lit({ value: 0 }),
        )
      }
    },
    Path: () => {},
    Opaque: () => {},
    Call: call => {
      if (Node.isForeign(call.op)) return
      const id = call.op.id
      if (id === 'bool.and' || id === 'bool.or') {
        const dropKind: ExprMutantKind = id === 'bool.and' ? 'drop-conjunct' : 'drop-disjunct'
        const keepOp = id === 'bool.and' ? andOp : orOp
        const swapOp = id === 'bool.and' ? orOp : andOp
        if (parentOpId !== id) {
          const flat = flattenAssoc(call, id)
          if (flat.length >= 2) {
            for (let i = 0; i < flat.length; i++) {
              add(
                dropKind,
                `drop ${id === 'bool.and' ? 'conjunct' : 'disjunct'} #${i} of ${flat.length}`,
                rebuildAssoc(
                  keepOp,
                  flat.filter((_, idx) => idx !== i),
                ),
              )
            }
          }
        }
        if (call.args.length === 2) {
          add(
            'swap-bool-connective',
            `swap ${id} to ${swapOp.id}`,
            Node.Call({ op: swapOp, args: call.args }),
          )
        }
      } else if (id === 'bool.not' && call.args.length === 1) {
        add('negate-predicate', 'remove bool.not wrapper', call.args[0]!)
      } else if (id in STRICTNESS_SWAP) {
        const strict = STRICTNESS_SWAP[id]!
        const dir = DIRECTION_SWAP[id]!
        add(
          'flip-comparison-strictness',
          `flip ${id} to ${strict.id}`,
          Node.Call({ op: strict, args: call.args }),
        )
        add(
          'flip-comparison-direction',
          `flip ${id} to ${dir.id}`,
          Node.Call({ op: dir, args: call.args }),
        )
      } else if (EQUALITY_OPS.has(id) && parentOpId !== 'bool.not') {
        add('negate-equality', `negate ${id} with bool.not`, Node.Call({ op: notOp, args: [call] }))
      } else if (id === 'num.add' && call.args.length === 2) {
        add('swap-arithmetic', 'swap num.add to num.sub', Node.Call({ op: subOp, args: call.args }))
      } else if (id === 'num.sub' && call.args.length === 2) {
        add('swap-arithmetic', 'swap num.sub to num.add', Node.Call({ op: addOp, args: call.args }))
      } else if (id === 'num.mul' && call.args.length === 2) {
        add(
          'swap-arithmetic',
          'swap num.mul to num.div',
          Node.Call({
            op: divOp,
            args: [
              call.args[0]!,
              call.args[1]!,
              Node.Lit({ value: 'toward-zero' }),
              Node.Lit({ value: 'refuse' }),
            ],
          }),
        )
      } else if (id === 'num.div' && call.args.length >= 2) {
        add(
          'swap-arithmetic',
          'swap num.div to num.mul',
          Node.Call({ op: mulOp, args: [call.args[0]!, call.args[1]!] }),
        )
      } else if (id === 'num.neg' && call.args.length === 1) {
        add('swap-arithmetic', 'drop num.neg', call.args[0]!)
      } else if (id === 'null.isNull' && call.args.length === 1 && parentOpId !== 'bool.not') {
        add(
          'mutate-null-op',
          'negate null.isNull with bool.not',
          Node.Call({ op: notOp, args: [call] }),
        )
      } else if (id === 'null.coalesce' && call.args.length === 2) {
        add('mutate-null-op', 'drop null.coalesce fallback (keep left operand)', call.args[0]!)
        add(
          'mutate-null-op',
          'always take null.coalesce fallback (keep right operand)',
          call.args[1]!,
        )
      }
    },
    If: ({ cond, then, otherwise }) => {
      add(
        'swap-if-branches',
        'swap If then/otherwise branches',
        Node.If({ cond, then: otherwise, otherwise: then }),
      )
    },
    Match: ({ on, cases, otherwise }) => {
      if (cases.length >= 2) {
        for (let i = 0; i < cases.length - 1; i++) {
          const swapped = cases.map((entry, idx) =>
            idx === i
              ? ([entry[0], cases[i + 1]![1]] as const)
              : idx === i + 1
                ? ([entry[0], cases[i]![1]] as const)
                : entry,
          )
          add(
            'mutate-match',
            `swap Match bodies for cases "${cases[i]![0]}" and "${cases[i + 1]![0]}"`,
            Node.Match({ on, cases: swapped, otherwise }),
          )
        }
        for (let i = 0; i < cases.length; i++) {
          add(
            'mutate-match',
            `drop Match case "${cases[i]![0]}"`,
            Node.Match({ on, cases: cases.filter((_, idx) => idx !== i), otherwise }),
          )
        }
      } else if (cases.length === 1 && Option.isSome(otherwise)) {
        add(
          'mutate-match',
          `drop Match case "${cases[0]![0]}"`,
          Node.Match({ on, cases: [], otherwise }),
        )
      }
    },
    Rows: () => {},
  })

  return out
}

const rebuildRows = (
  rows: Node.Rows,
  patch: Partial<Pick<Node.Rows, 'over' | 'where' | 'value' | 'set'>>,
): Node.Rows =>
  Node.Rows({
    fold: rows.fold,
    over: patch.over ?? rows.over,
    where: patch.where ?? rows.where,
    value: patch.value ?? rows.value,
    set: patch.set ?? rows.set,
    ...(rows.op === undefined ? {} : { op: rows.op }),
    binder: rows.binder,
  })

export interface NodeMutateOptions extends MutantGenerateOptions {
  /** Whether the root node sits in a boolean predicate position (`when`, `emit.when`, `ensures`). */
  readonly booleanRoot?: boolean
  /** Map a `nodePath` to its enclosing `MutantLocation`. Default: `MutantLocation.Expr`. */
  readonly wrapLocation?: (nodePath: ReadonlyArray<number>) => MutantLocation
}

/** Generate structural mutants of a raw `Node.Node`. */
export const mutantsOfNode = (
  root: Node.Node,
  options?: NodeMutateOptions,
): MutantSet<Node.Node> => {
  const maxMutants = givenBound('maxMutants', options?.maxMutants ?? DEFAULT_EXPR_MAX_MUTANTS)
  const generationLimit = Math.max(maxMutants, GENERATION_CEILING)
  const seed = options?.seed ?? DEFAULT_SAMPLE_SEED
  const maxDepth = givenBound('maxDepth', options?.maxDepth ?? DEFAULT_MAX_DEPTH)
  const kindSet = options?.kinds === undefined ? undefined : new Set<MutantKind>(options.kinds)
  const allowed = (kind: MutantKind): boolean => kindSet === undefined || kindSet.has(kind)
  const wrapLocation = options?.wrapLocation ?? (nodePath => MutantLocation.Expr({ nodePath }))
  const booleanRoot = options?.booleanRoot ?? Option.contains(kindOf(root), 'boolean')

  const seenKeys = new Set<string>([Node.key(root)])
  const mutants: Array<GeneratedMutant<Node.Node>> = []
  let skippedByCap = 0
  const kindCounters = new Map<string, number>()

  const emit = (
    kind: ExprMutantKind,
    nodePath: ReadonlyArray<number>,
    description: string,
    definition: Node.Node,
  ): void => {
    const k = Node.key(definition)
    if (seenKeys.has(k)) return
    seenKeys.add(k)
    if (mutants.length >= generationLimit) {
      skippedByCap++
      return
    }
    const location = wrapLocation(nodePath)
    const counterKey = `${location._tag}:${kind}`
    const idx = kindCounters.get(counterKey) ?? 0
    kindCounters.set(counterKey, idx + 1)
    mutants.push(
      GeneratedMutant.Mutant({
        id: makeMutantId(location, kind, idx),
        kind,
        location,
        description,
        definition,
      }),
    )
  }

  const visit = (
    node: Node.Node,
    path: ReadonlyArray<number>,
    depth: number,
    isBoolPosition: boolean,
    parentOpId: string | undefined,
    rebuild: (replacement: Node.Node) => Node.Node,
  ): void => {
    if (depth > maxDepth) return
    for (const rw of localRewrites(node, isBoolPosition, parentOpId, allowed)) {
      emit(rw.kind, path, rw.description, rebuild(rw.replacement))
    }
    if (depth === maxDepth) return

    Node.$match(node, {
      Lit: () => {},
      Path: () => {},
      Opaque: () => {},
      Call: call => {
        const opId = Node.isForeign(call.op) ? undefined : call.op.id
        for (let i = 0; i < call.args.length; i++) {
          if (opId !== undefined && isMetadataArg(opId, call.args.length, i)) continue
          visit(call.args[i]!, [...path, i], depth + 1, false, opId, next =>
            rebuild(
              Node.Call({
                op: call.op,
                args: call.args.map((arg, idx) => (idx === i ? next : arg)),
              }),
            ),
          )
        }
      },
      If: ({ cond, then, otherwise }) => {
        visit(cond, [...path, 0], depth + 1, true, undefined, next =>
          rebuild(Node.If({ cond: next, then, otherwise })),
        )
        visit(then, [...path, 1], depth + 1, false, undefined, next =>
          rebuild(Node.If({ cond, then: next, otherwise })),
        )
        visit(otherwise, [...path, 2], depth + 1, false, undefined, next =>
          rebuild(Node.If({ cond, then, otherwise: next })),
        )
      },
      Match: ({ on, cases, otherwise }) => {
        visit(on, [...path, 0], depth + 1, false, undefined, next =>
          rebuild(Node.Match({ on: next, cases, otherwise })),
        )
        for (let i = 0; i < cases.length; i++) {
          const [tag, body] = cases[i]!
          visit(body, [...path, i + 1], depth + 1, false, undefined, next =>
            rebuild(
              Node.Match({
                on,
                cases: cases.map((e, idx) => (idx === i ? ([tag, next] as const) : e)),
                otherwise,
              }),
            ),
          )
        }
        if (Option.isSome(otherwise)) {
          visit(otherwise.value, [...path, cases.length + 1], depth + 1, false, undefined, next =>
            rebuild(Node.Match({ on, cases, otherwise: Option.some(next) })),
          )
        }
      },
      Rows: rows => {
        visit(Node.rowsSource(rows.over), [...path, 0], depth + 1, false, undefined, next =>
          rebuild(
            rebuildRows(rows, {
              over: Node.RowsOver.$match(rows.over, {
                List: () => Node.RowsOver.List({ list: next }),
                Related: ({ relation, ref, id, cardinality }) =>
                  Node.RowsOver.Related({
                    of: next,
                    relation,
                    ...(ref === undefined ? {} : { ref }),
                    ...(id === undefined ? {} : { id }),
                    ...(cardinality === undefined ? {} : { cardinality }),
                  }),
              }),
            }),
          ),
        )
        if (Option.isSome(rows.where)) {
          visit(rows.where.value, [...path, 1], depth + 1, true, undefined, next =>
            rebuild(rebuildRows(rows, { where: Option.some(next) })),
          )
        }
        if (Option.isSome(rows.value)) {
          visit(rows.value.value, [...path, 2], depth + 1, false, undefined, next =>
            rebuild(rebuildRows(rows, { value: Option.some(next) })),
          )
        }
        for (let i = 0; i < rows.set.length; i++) {
          const [field, val] = rows.set[i]!
          visit(val, [...path, 3 + i], depth + 1, false, undefined, next =>
            rebuild(
              rebuildRows(rows, {
                set: rows.set.map((e, idx) => (idx === i ? ([field, next] as const) : e)),
              }),
            ),
          )
        }
      },
    })
  }

  visit(root, [], 0, booleanRoot, undefined, next => next)
  const kept = sampleCapped(mutants, maxMutants, seed, m => m.kind)
  skippedByCap += mutants.length - kept.length
  return { mutants: kept, truncated: skippedByCap > 0, skippedByCap, seed }
}

/** Generate structural mutants of a typed `Expr.Expr<Env, A>`. */
export const mutantsOfExpr = <Env, A>(
  expr: Expr.Expr<Env, A>,
  options?: MutantGenerateOptions,
): MutantSet<Expr.Expr<Env, A>> => {
  const result = mutantsOfNode(expr.node, options)
  return {
    mutants: result.mutants.map(m =>
      GeneratedMutant.$match(m, {
        InvalidMutant: invalid => invalid,
        Mutant: valid =>
          GeneratedMutant.Mutant({
            id: valid.id,
            kind: valid.kind,
            location: valid.location,
            description: valid.description,
            definition: wrap<Env, A>(valid.definition),
          }),
      }),
    ),
    truncated: result.truncated,
    skippedByCap: result.skippedByCap,
    seed: result.seed,
  }
}
