/**
 * What a pass is called (`PassMeta`) and the one build-time refusal every
 * target gives when it cannot lower a definition (`LowerUnsupportedError`).
 * It is not `Transition.Refused`: a run-time step refusal and a static target
 * limit never share a tag.
 */
import { Data, Option } from 'effect'
import type * as Node from '../node.js'

/** A pass's stable name and version; a pipeline's identity is the list of them. */
export interface PassMeta<Id extends string = string> {
  readonly id: Id
  readonly version: number
}

/** One part of a definition a target cannot lower: where it is, the term, why, and what to write instead. */
export interface UnsupportedPart {
  /** The places enclosing the part, outermost first (a machine's arm, then the write); empty for the whole definition. */
  readonly at: ReadonlyArray<string>
  /** The term the target cannot lower, the same object the definition holds, where the part is one term. */
  readonly node: Option.Option<Node.Node>
  readonly detail: string
  readonly fix?: string | undefined
}

/** A target pass could not lower one or more parts of a definition; `parts` names every one. */
export class LowerUnsupportedError extends Data.TaggedError('LowerUnsupportedError')<{
  readonly target: string
  readonly pass: PassMeta
  readonly parts: readonly [UnsupportedPart, ...ReadonlyArray<UnsupportedPart>]
}> {
  override get message(): string {
    return `[${this.target}/${this.pass.id}@${this.pass.version}] ${explain(this)}`
  }
}

/** Each part of `error` as a reader names it, without the target and pass: a verdict's reason. */
export const explain = (error: LowerUnsupportedError): string =>
  error.parts
    .map(part => {
      const where = part.at.length === 0 ? '' : `${part.at.join(', ')}: `
      return part.fix === undefined
        ? `${where}${part.detail}`
        : `${where}${part.detail} (${part.fix})`
    })
    .join('; ')

/** The refusal of one part by `target`'s `pass`: `node` is the term refused, `at` the places around it. */
export const refusal = (
  target: string,
  pass: PassMeta,
  detail: string,
  where?: { readonly node?: Node.Node | undefined; readonly at?: ReadonlyArray<string> },
): LowerUnsupportedError =>
  new LowerUnsupportedError({
    target,
    pass,
    parts: [{ at: where?.at ?? [], node: Option.fromUndefinedOr(where?.node), detail }],
  })

/** `error` with `place` as the outermost place of every part: an arm's tag, a transition's name. */
export const within = (error: LowerUnsupportedError, place: string): LowerUnsupportedError => {
  const [first, ...rest] = error.parts
  const placed = (part: UnsupportedPart): UnsupportedPart => ({ ...part, at: [place, ...part.at] })
  return new LowerUnsupportedError({
    target: error.target,
    pass: error.pass,
    parts: [placed(first), ...rest.map(placed)],
  })
}
