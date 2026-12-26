/**
 * Signature types for authoring histories before transition writes exist:
 * `MachineSignature`, `ContractTarget`, `ContractHistory`, and `AuthoredFor<M>`.
 *
 * Leaf type module kept separate from `historyTypes.ts` (Rule 17).
 */
import type { InputOf, MachineSignature, SuppliedOf } from './machineTypes.js'
import type { Authored, StateOf, TagOf, TransitionsOf } from './historyTypes.js'

export type { MachineSignature } from './machineTypes.js'

/** Single-arm signature wrapper for a standalone `TransitionContract`. */
export type ContractTarget<State, Input, Emit, Supplied> = MachineSignature<
  State,
  {
    readonly Step: {
      readonly _input?: () => Input
      readonly _emit?: () => Emit
      readonly _supplied?: () => Supplied
    }
  }
>

/** Authored history for a single `TransitionContract`. */
export type ContractHistory<State, Input, Emit, Supplied> = Authored<
  ContractTarget<State, Input, Emit, Supplied>
>

/**
 * An `Authored` history compatible with machine `M`: matches `M`'s state, arm
 * tags, inputs, and supplied shapes, while allowing emit expectations authored
 * against a contract signature whose declared emit union may differ from `M`'s
 * implemented arms.
 */
export type AuthoredFor<M> = Authored<
  MachineSignature<
    StateOf<M>,
    {
      readonly [K in TagOf<M>]: {
        readonly _input?: () => InputOf<TransitionsOf<M>[K]>
        readonly _emit?: () => unknown
        readonly _supplied?: () => SuppliedOf<TransitionsOf<M>[K]>
      }
    }
  >
>
