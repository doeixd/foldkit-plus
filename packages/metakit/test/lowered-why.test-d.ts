import type { Refusal as LoweredRefusal, Why as LoweredWhy } from '../src/lowered.js'
import type { Refusal } from '../src/nodeOps.js'
import type { RefusalReason } from '../src/refusalReasons.js'
import type { CheckingStage } from '../src/writeStepOrder.js'

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type StageOf<W, Tag> = W extends { readonly _tag: Tag; readonly stage: infer S } ? S : never

// The lowered runtime names exactly the kernel's checking stages (#889): a stage added to or
// removed from `CheckingStages` breaks the lowered runtime's compile, never drifts from it.
const unreadable: Same<StageOf<LoweredWhy, 'Unreadable'>, CheckingStage> = true
const unavailable: Same<StageOf<LoweredWhy, 'Unavailable'>, CheckingStage> = true
void unreadable
void unavailable

// Evaluation's refusal and the lowered runtime's give one of the same reasons (#898), not any text.
const lowered: Same<LoweredRefusal['reason'], RefusalReason> = true
const evaluated: Same<Refusal['reason'], RefusalReason> = true
void lowered
void evaluated
