// A declared write lowered into one Domain aggregate: `check` says what keeps
// it out of one, and `write` derives the command, its Rejections, `decide`,
// `evolve`, the reply, the by-id View and the adapter's two bindings. A
// namespace, not an object, so a page keeps only the members it reads (rule 29).
export * as Lower from './lowerMembers.js'

export { LoweringFinding } from './check.js'
export type {
  CommandInputOf,
  LowerConfig,
  LowerableMutation,
  Lowered,
  LoweredCommand,
  LoweredState,
  RejectionFor,
  RejectionsOf,
  RowOf,
} from './write.js'
