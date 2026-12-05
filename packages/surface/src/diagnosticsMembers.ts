/**
 * The members of `Diagnostics`, the one channel for what a package met and did
 * not fail on: `report` sends a diagnostic to the `Reporter` in the Effect
 * context, `layer` provides one, `dispatch` reaches it from a Mount, and `log`,
 * `structuredLog` and `quiet` are the reporters shipped, `collect` one for a test.
 */
export {
  collect,
  dispatch,
  DiagnosticEvent,
  layer,
  log,
  quiet,
  report,
  Reporter,
  structuredLog,
} from './diagnostics.js'
