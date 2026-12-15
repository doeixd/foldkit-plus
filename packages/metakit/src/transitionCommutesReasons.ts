/**
 * Walk reasons for `Pairs.commutes` and `Pairs.idempotent`: what two writes
 * left undecided, and which foreign operation claim was undeclared or not
 * applied under the given rewrite policy.
 */
import { Option } from 'effect'
import type { ReaderOptions } from './expr.js'
import * as Node from './node.js'
import * as RewritePolicy from './ops/rewritePolicy.js'
import * as Path from './path.js'
import type { CommuteCondition } from './properties.js'
import { Way } from './transitionWay.js'
import type { AnyWrite } from './transitionWrites.js'

/** Each condition of `writeProperties`' `commutes`, as a statement of what holds. */
export const commuteConditions: { readonly [Condition in CommuteCondition]: string } = {
  always: 'the two ways always commute',
  'one-kind': 'both write values of one kind',
  'same-literal': 'both write one literal',
  'different-literals': 'the two literals differ',
  'same-operation': 'both combine with one commutative, associative and total operation',
  'disjoint-fields': 'they set different fields and neither reads a field the other sets',
  steady: 'no element can refuse either',
  'reads-no-set-field': 'the removal reads no field the patch sets',
}

type CombineClaim = 'commutative' | 'associative' | 'idempotent' | 'total'

/** A claim an operation lacks as a whole: undeclared, or declared only `unlessRefused`, which no reorder rests on. */
const notDeclared = (op: Node.ForeignOp, claim: CombineClaim): Option.Option<string> =>
  op.claims[claim] === true
    ? Option.none()
    : Option.some(
        claim === 'associative' && op.claims.associative !== undefined
          ? `${Node.foreignName(op)} claims "associative" only unless refused, which does not cover a reorder; declare associative: true on ${Node.foreignName(op)} or walk the pair`
          : `${Node.foreignName(op)} does not declare "${claim}"; declare ${claim}: true on ${Node.foreignName(op)} and verify it with Conformance.checkOperation`,
      )

/**
 * Why a claim an operation declares was not applied: no policy was given, no
 * implementation is bound, or the policy holds no matching evidence for this
 * operation, bound implementation and claim.
 */
const notApplied = (
  op: Node.ForeignOp,
  claim: CombineClaim,
  options: ReaderOptions | undefined,
): Option.Option<string> => {
  const name = Node.foreignName(op)
  if (options?.rewritePolicy === undefined) {
    return Option.some(
      `no rewrite policy was given, so the "${claim}" claim of ${name} is not applied; pass rewritePolicy: Expr.RewritePolicy.verified(evidence) (from Conformance.checkOperation) with foreign, or Expr.RewritePolicy.trusted`,
    )
  }
  if (RewritePolicy.applies(options.rewritePolicy, op, claim, options.foreign)) return Option.none()
  if (options.foreign === undefined || !Object.hasOwn(options.foreign, name)) {
    return Option.some(
      `no implementation of ${name} is bound, so its "${claim}" claim is not applied; pass foreign binding ${name} alongside rewritePolicy`,
    )
  }
  const fixCheck = `run Conformance.checkOperation for ${name} with the bound implementation and pass its evidence to Expr.RewritePolicy.verified`
  return Option.some(
    RewritePolicy.ClaimRejection.$match(
      RewritePolicy.diagnose(options.rewritePolicy, op, claim, options.foreign),
      {
        NoEvidence: () =>
          `the rewrite policy holds no evidence for the "${claim}" claim of ${name}; ${fixCheck}`,
        WrongOperation: ({ attested }) =>
          `the rewrite policy holds no evidence for the "${claim}" claim of ${name} (evidence is bound to different operation(s): ${attested.join(', ')}); ${fixCheck}`,
        WrongDefinition: () =>
          `the rewrite policy holds no evidence of the "${claim}" claim of this definition of ${name} (evidence made for another version, signature or implementation does not apply); ${fixCheck}`,
        WrongImplementation: () =>
          `the rewrite policy holds no evidence for the bound implementation of ${name}'s "${claim}" claim (evidence is bound to a different implementation); ${fixCheck}, or fix the implementation`,
        MissingClaim: ({ attested }) =>
          `the rewrite policy's evidence for ${name} does not attest the "${claim}" claim (${attested.length > 0 ? `attested: ${attested.join(', ')}` : 'no claims attested'}); ${fixCheck}, or fix the implementation`,
        InsufficientAssurance: ({ have, required }) =>
          `the rewrite policy's evidence for the "${claim}" claim of ${name} has assurance "${have}", below required "${required}"; pass evidence with assurance "${required}" or adjust minAssurance`,
        StaleEvidence: () =>
          `the rewrite policy's evidence for the "${claim}" claim of ${name} does not match the current claim value or bound dependencies; ${fixCheck}`,
        PolicyRejected: () =>
          `the rewrite policy did not apply the "${claim}" claim of ${name}; ${fixCheck}`,
      },
    ),
  )
}

/** Why `ops` did not satisfy `claims` under `options`: undeclared claims first, then unapplied claims. */
export const whyCombineNotClaimed = (
  ops: ReadonlyArray<Node.ForeignOp>,
  claims: ReadonlyArray<CombineClaim>,
  options: ReaderOptions | undefined,
): string | undefined => {
  const each = (why: (op: Node.ForeignOp, claim: CombineClaim) => Option.Option<string>) =>
    ops.flatMap(op => claims.flatMap(claim => Option.toArray(why(op, claim))))
  // A claim that is not declared is the cause; what a policy does with one that is, is the next.
  const undeclared = each(notDeclared)
  const missing =
    undeclared.length > 0 ? undeclared : each((op, claim) => notApplied(op, claim, options))
  return missing.length > 0 ? missing.join('; ') : undefined
}

/** What each way of a pair that meets leaves undecided, said by the rule `writeProperties` lists for it. */
export const whyNotDecided = (
  condition: CommuteCondition | undefined,
  wa: AnyWrite,
  wb: AnyWrite,
  options: ReaderOptions | undefined,
): string => {
  if (condition === undefined) return 'no rule lists these two ways as commuting'
  if (wa.target.length !== wb.target.length) {
    return `"${Path.format(wa.target)}" and "${Path.format(wb.target)}" are different places, one under the other`
  }
  if (condition === 'same-operation' && Way.$is('combine')(wa.way) && Way.$is('combine')(wb.way)) {
    const [opA, opB] = [wa.way.op, wb.way.op]
    if (Node.foreignName(opA) !== Node.foreignName(opB)) {
      return `they combine with different operations, ${Node.foreignName(opA)} and ${Node.foreignName(opB)}`
    }
    const ops = opA === opB ? [opA] : [opA, opB]
    const detail = whyCombineNotClaimed(ops, ['commutative', 'associative', 'total'], options)
    if (detail !== undefined) return detail
    if (opA !== opB) {
      return `they combine with different definitions of ${Node.foreignName(opA)}`
    }
  }
  return `it does not hold that ${commuteConditions[condition]}`
}
