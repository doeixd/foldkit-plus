/**
 * Reachable narrowed states where a conditional write takes a case `fits`
 * refutes, kept apart from `fits.ts` so `fits.ts` and `state.ts` stay small.
 */
import { Option } from 'effect'
import { nullWriteOf } from '../build.js'
import * as Node from '../node.js'
import * as Verdict from '../verdict.js'
import type { FieldInfo } from './fields.js'
import { resolveMatchArm, withCandidate } from './matches.js'
import type { AbstractState } from './state.js'

const MAX_REFUSED_BRANCHES = 16

const collectRefusedBranches = (
  state: AbstractState,
  value: Node.Node,
  info: FieldInfo,
  out: Array<AbstractState>,
): ReadonlyArray<AbstractState> => {
  if (out.length >= MAX_REFUSED_BRANCHES) return out
  const leaf = (): ReadonlyArray<AbstractState> => {
    if (Verdict.isFalse(state.fits(value, info))) out.push(state)
    return out
  }
  // A null written where the place holds no absence is refused as `Invalid`, at any depth.
  const read = (path: Node.PathNode): ReadonlyArray<AbstractState> => {
    if (nullWriteOf(info.ast) !== 'refused' || Option.contains(state.nullness(path), false))
      return leaf()
    const absent = withCandidate(state, path, null)
    if (absent.propagate()) out.push(absent)
    return out
  }
  return Node.$match(value, {
    Lit: leaf,
    Path: read,
    Call: leaf,
    Opaque: leaf,
    Rows: leaf,
    If: branch => {
      const taken = state.clone()
      taken.assume(branch.cond)
      if (taken.propagate()) collectRefusedBranches(taken, branch.then, info, out)
      if (out.length >= MAX_REFUSED_BRANCHES) return out
      const skipped = state.clone()
      skipped.refute(branch.cond)
      if (skipped.propagate()) collectRefusedBranches(skipped, branch.otherwise, info, out)
      return out
    },
    Match: match => {
      if (Option.contains(state.nullness(match.on), true)) {
        return Option.match(match.otherwise, {
          onSome: arm => collectRefusedBranches(state, arm, info, out),
          onNone: () => collectRefusedBranches(state, Node.Lit({ value: null }), info, out),
        })
      }
      if (Node.$is('Lit')(match.on)) {
        return Option.match(resolveMatchArm(match, match.on.value ?? null), {
          onNone: () => out,
          onSome: arm => collectRefusedBranches(state, arm, info, out),
        })
      }
      const pk = Node.$is('Path')(match.on) ? state.factKey(match.on) : undefined
      const known = pk !== undefined ? state.eqFacts.get(pk) : undefined
      const excluded = pk !== undefined ? state.neqFacts.get(pk) : undefined
      for (const [label, arm] of match.cases) {
        if (out.length >= MAX_REFUSED_BRANCHES) return out
        if (pk !== undefined) {
          const id = Node.textIdentity(label)
          if (known !== undefined && known !== id) continue
          if (excluded !== undefined && excluded.has(id)) continue
          const branch = withCandidate(state, match.on, label)
          if (branch.propagate()) collectRefusedBranches(branch, arm, info, out)
        } else {
          collectRefusedBranches(state, arm, info, out)
        }
      }
      if (out.length >= MAX_REFUSED_BRANCHES) return out
      if (Option.isSome(match.otherwise)) {
        if (pk !== undefined) {
          const labels = match.cases.map(([label]) => Node.textIdentity(label))
          if (known === undefined || !labels.includes(known)) {
            const branch = state.clone()
            const neq = branch.neqFacts.get(pk) ?? new Set()
            for (const id of labels) neq.add(id)
            branch.neqFacts.set(pk, neq)
            if (branch.propagate()) collectRefusedBranches(branch, match.otherwise.value, info, out)
          }
        } else {
          collectRefusedBranches(state, match.otherwise.value, info, out)
        }
      } else if (
        pk !== undefined &&
        nullWriteOf(info.ast) === 'refused' &&
        state.nullFacts.get(state.presenceKey(match.on)) !== false &&
        Option.exists(state.fieldOf(match.on), field => field.nullable)
      ) {
        const branch = withCandidate(state, match.on, null)
        if (branch.propagate()) collectRefusedBranches(branch, Node.Lit({ value: null }), info, out)
      }
      return out
    },
  })
}

/**
 * Reachable narrowed states where `value` takes a case `fits` refutes:
 * each `If` narrows by its condition (taken / skipped), and each `Match` arm
 * narrows by its label when the scrutinee is a path. Bounded by
 * `MAX_REFUSED_BRANCHES`, leaving `state.gaps` and `state.dropped` unchanged.
 */
export const refusedBranches = (
  state: AbstractState,
  value: Node.Node,
  info: FieldInfo,
): ReadonlyArray<AbstractState> => {
  const recordedGaps = state.gaps.length
  const recordedDropped = state.dropped.length
  try {
    return collectRefusedBranches(state, value, info, [])
  } finally {
    state.gaps.splice(recordedGaps)
    state.dropped.splice(recordedDropped)
  }
}
