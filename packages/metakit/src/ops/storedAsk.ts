/**
 * Whether a place may be given a term, as `passedOn.ts` answers it, for the call of an operation. A
 * page that only defines operations and calls them makes no record and stores nothing, and holds no
 * walk of a Schema for it: whatever makes or stores a value holds the answer, and hands it over here.
 */
import type { SchemaAST } from 'effect'
import type { Node } from '../nodeTree.js'

/** Refuses `node`, the term built of `input`, where `place` would hold another value than it says; `at` names the builder. */
type StoredAsk = (place: SchemaAST.AST, node: Node, input: unknown, at: string) => void

let ask: StoredAsk | undefined // state: set by `passedOn.ts` the first time this copy asks, to the one function that module holds

/** Hands the answer over; only `passedOn.ts` calls it. */
export const setStoredAsk = (given: StoredAsk): void => {
  ask = given
}

/** The answer, where something that makes or stores a value has been used; what takes the term asks again (`refuseCallsApart`). */
export const storedAsk = (): StoredAsk | undefined => ask
