/** The `StateInvariant` claim of a witness, from the refusal that breaks it and back. */
import { Option, Result, type SchemaAST } from 'effect'
import type { WitnessClaim } from './historyTypes.js'
import { sameSegments, whyToWire, type WhyWire } from './historyWire.js'
import { breaksClaim } from './refusalClaims.js'
import type { Why } from './transitionStep.js'

type StateInvariant = Extract<WitnessClaim<unknown>, { readonly _tag: 'StateInvariant' }>

const claimOf = (why: WhyWire): Option.Option<StateInvariant> =>
  breaksClaim('TransitionKeepsSchema', why)
    ? Option.some({ _tag: 'StateInvariant', at: why.at, origin: why.origin._tag })
    : Option.none()

/** The claim a step refused for `why` breaks; none where it breaks none, or its place has no wire form. */
export const stateClaimOf = (why: Why, stateAst: SchemaAST.AST): Option.Option<StateInvariant> =>
  breaksClaim('TransitionKeepsSchema', why)
    ? Option.flatMap(Result.getSuccess(whyToWire(why, stateAst)), claimOf)
    : Option.none()

/** Whether a refusal recorded as `why` breaks this very `claim`. */
export const breaksStateClaim = (why: WhyWire, claim: StateInvariant): boolean =>
  Option.exists(
    claimOf(why),
    ({ at, origin }) => origin === claim.origin && sameSegments(at, claim.at),
  )
