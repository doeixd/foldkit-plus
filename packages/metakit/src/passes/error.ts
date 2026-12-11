/**
 * What a pass is called (`PassMeta`) and the one build-time refusal every
 * target gives when it cannot lower a definition (`LowerUnsupportedError`).
 * It is not `Transition.Refused`: a run-time step refusal and a static target
 * limit never share a tag.
 */
import { Data } from 'effect'

/** A pass's stable name and version; a pipeline's identity is the list of them. */
export interface PassMeta<Id extends string = string> {
  readonly id: Id
  readonly version: number
}

/** One part of a definition a target cannot lower: where it is, why, and what to write instead. */
export interface UnsupportedPart {
  readonly at: string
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
    const parts = this.parts
      .map(part =>
        part.fix === undefined
          ? `${part.at}: ${part.detail}`
          : `${part.at}: ${part.detail} (${part.fix})`,
      )
      .join('; ')
    return `[${this.target}/${this.pass.id}@${this.pass.version}] ${parts}`
  }
}
