/**
 * A phase that stays written whole: where one alternative of a choice enters
 * a variant (a write of the phase's field whole) and another stays, write
 * targets may not overlap, so the one that stays is written whole too, as the
 * variant it stays in with its own writes folded in and every other field
 * (children included) read back from the state.
 */
import { SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import type * as Node from './node.js'
import { wrap } from './ops/core.js'
import * as Path from './path.js'
import { recordOf } from './transitionReplace.js'

/** A write of a phase's lowering: where, and the value. */
interface PhaseWrite {
  readonly target: ReadonlyArray<string>
  readonly value: Node.Node
}

/** Who stays, for a refusal: the phase, the alternative's index, and the field written whole. */
interface Staying {
  readonly phase: string
  readonly index: number
  readonly where: string
}

/** The variant `read` holds at `base`, with `writes` (each under `base`) made. */
export const carried = (
  read: Path.AnyPath,
  base: ReadonlyArray<string>,
  variant: SchemaAST.Objects,
  writes: ReadonlyArray<PhaseWrite>,
  staying: Staying,
): Node.Node => {
  const alternative = `[metakit] Machine.phases: alternative ${staying.index + 1}`
  const fields = variant.propertySignatures.flatMap(
    ({ name, type }): ReadonlyArray<readonly [string, unknown]> => {
      // The tag, like any literal field, is the variant's own.
      if (
        typeof name !== 'string' ||
        (SchemaAST.isLiteral(type) && !absenceOf(type).forms.omitted)
      ) {
        return []
      }
      const here = [...base, name]
      const field = (read as unknown as Readonly<Record<string, Path.AnyPath>>)[name]!
      const below = writes.filter(write => Path.isPrefix(here, write.target))
      if (below.length === 0) return [[name, field]]
      const exact = below.find(write => write.target.length === here.length)
      if (exact !== undefined && below.length > 1) {
        const inside = below.find(write => write !== exact)!
        throw new Error(
          `${alternative} writes both "${Path.format(here)}" and "${Path.format(inside.target)}" inside it, which overlap`,
        )
      }
      if (exact !== undefined) return [[name, wrap(exact.value)]]
      if (!SchemaAST.isObjects(type)) {
        throw new Error(
          `${alternative} stays in ${staying.phase} and writes "${Path.format(below[0]!.target)}" inside "${Path.format(here)}", which is not a struct, while another alternative enters a phase and so writes "${staying.where}" whole; write "${Path.format(here)}" whole`,
        )
      }
      return [[name, wrap(carried(field, here, type, below, staying))]]
    },
  )
  return recordOf('Machine.phases', Path.format(base), variant, Object.fromEntries(fields))
}
