/**
 * Declarative migrations (`@doeixd/metakit/migration`): first-class `From -> To`
 * and `Machine M1 -> Machine M2` values built strictly from MetaKit expressions,
 * together with the reference evaluator (`run`, `can`, `runChain`, `runReversible`,
 * `rollback`).
 */
export {
  carry,
  chain,
  compose,
  make,
  reversible,
  type CarryOverrides,
  type MigrationSuppliedShape,
} from './migrationMake.js'
export { keep, machine, retire, upcast } from './migrationMachine.js'
export {
  can,
  rollback,
  run,
  runChain,
  runReversible,
  type MigrationRunArgs,
  type MigrationRunOptions,
} from './migrationRun.js'
export {
  MigrationRefused,
  MigrationSegment,
  MigrationWhy,
  type AnyMachine,
  type ArmDisposition,
  type ArmMigration,
  type ArmOriginKind,
  type CompiledArmMigration,
  type MachineArmOf,
  type MachineMigration,
  type MachineStateOf,
  type Migration,
  type MigrationChain,
  type MigrationEnv,
  type MigrationKeeps,
  type MigrationPaths,
  type MigrationPostEnv,
  type MigrationPostPaths,
  type MigrationStage,
  type ReversibleMigration,
  type UpcastEnv,
  type UpcastPaths,
} from './migrationTypes.js'
