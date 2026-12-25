/**
 * Structural mutator for MetaKit `Machine` values.
 *
 * Selects arms by typed `ArmOf<M>` reference (Rule 22), mutates one arm at a
 * time via `mutantsOfTransition`, records each mutant as a machine with the
 * placements of the one it was made from (`machineMade.ts`),
 * and checks `oneWriter` invariants on machines with placed children.
 */
import { givenBound } from './givenBound.js'
import type * as History from './history.js'
import { ownMachine, placementsOf, withTransitions } from './machineMade.js'
import { oneWriter } from './machineMake.js'
import { memberName } from './member.js'
import { isTransition, notedAs } from './transitionMade.js'
import { mutantsOfTransition } from './mutantTransition.js'
import { DEFAULT_SAMPLE_SEED, GENERATION_CEILING, sampleCapped } from './mutantSample.js'
import {
  GeneratedMutant,
  MutantLocation,
  type MutantGenerateOptions,
  type MutantSet,
} from './mutantKinds.js'

/** Default maximum number of mutants generated across all arms of a machine. */
const DEFAULT_MACHINE_MAX_MUTANTS = 512

/** Generate structural mutants of `machine`, mutating one arm at a time. */
export const mutantsOfMachine = <M extends History.AnyMachine>(
  machine: M,
  options?: MutantGenerateOptions & {
    /** Mutate only these arms, named by typed reference (Rule 22). Default: all arms. */
    readonly arms?: ReadonlyArray<NoInfer<History.ArmOf<M>>>
  },
): MutantSet<M> => {
  const maxMutants = givenBound('maxMutants', options?.maxMutants ?? DEFAULT_MACHINE_MAX_MUTANTS)
  const seed = options?.seed ?? DEFAULT_SAMPLE_SEED
  const selectedTags: ReadonlyArray<string> =
    options?.arms === undefined
      ? Object.keys(machine.transitions)
      : Array.from(
          new Set(
            options.arms.map(arm =>
              memberName(
                machine.transitions,
                arm as { readonly name: string },
                'mutantsOfMachine',
                'arm',
              ),
            ),
          ),
        )

  const places = placementsOf(ownMachine('mutantsOfMachine', machine))
  const mutants: Array<GeneratedMutant<M>> = []
  let skippedByCap = 0

  for (const tag of selectedTags) {
    const originalArm = machine.transitions[tag]
    if (!isTransition(originalArm)) continue
    // Every arm's mutants are found before the cap picks among them, so no arm is crowded out.
    const armSet = mutantsOfTransition(originalArm, {
      ...options,
      maxMutants: GENERATION_CEILING,
    })
    skippedByCap += armSet.skippedByCap
    for (const entry of armSet.mutants) {
      const location = MutantLocation.MachineArm({ arm: tag, inner: entry.location })
      const id = `${tag}:${entry.id}`
      GeneratedMutant.$match(entry, {
        InvalidMutant: invalid => {
          mutants.push(
            GeneratedMutant.InvalidMutant({
              id,
              kind: invalid.kind,
              location,
              description: invalid.description,
              reason: invalid.reason,
            }),
          )
        },
        Mutant: valid => {
          const nextArm = notedAs(valid.definition, originalArm)
          const nextTransitions: Readonly<Record<string, unknown>> = {
            ...machine.transitions,
            [tag]: nextArm,
          }
          if (places.length > 0) {
            try {
              oneWriter(
                nextTransitions as Readonly<Record<string, object>>,
                machine.stateSchema.ast,
                places,
              )
            } catch (error) {
              mutants.push(
                GeneratedMutant.InvalidMutant({
                  id,
                  kind: valid.kind,
                  location,
                  description: valid.description,
                  reason: error instanceof Error ? error.message : String(error),
                }),
              )
              return
            }
          }
          mutants.push(
            GeneratedMutant.Mutant({
              id,
              kind: valid.kind,
              location,
              description: valid.description,
              definition: withTransitions(machine, Object.freeze(nextTransitions)),
            }),
          )
        },
      })
    }
  }

  const kept = sampleCapped(mutants, maxMutants, seed, m =>
    JSON.stringify([MutantLocation.$is('MachineArm')(m.location) ? m.location.arm : '', m.kind]),
  )
  skippedByCap += mutants.length - kept.length
  return { mutants: kept, truncated: skippedByCap > 0, skippedByCap, seed }
}
