/**
 * Plan §9.3 row 38: a machine's start is checked where it is defined, and a
 * reader that needs one refuses a machine without it.
 * `pnpm mutate packages/metakit/test/machine-start.mutations.ts`.
 */
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/machine-start.test.ts'],
})

export default [
  edit(
    'make keeps a start without checking it',
    '../src/machineMake.ts',
    "checkedState(stateSchema, value as State, 'Machine.make start')",
    'value as State',
  ),
  edit(
    'a failed start check does not throw',
    '../src/machineStart.ts',
    `      throw new Error(
        \`[metakit] \${label} is not a state of the machine: \${path?.map(String).join('.') || '(the state)'}: \${message}\`,
      )`,
    '      return value',
  ),
  edit(
    'the failure leaves out the field',
    '../src/machineStart.ts',
    "path?.map(String).join('.') || '(the state)'",
    "'(the state)'",
  ),
  edit(
    'startsOf gives an empty list for a machine with no start',
    '../src/machineStart.ts',
    `onNone: () => {
        throw new Error(
          \`[metakit] \${reader} needs a start: the machine has no start; give Machine.make a start, or pass from\`,
        )
      },`,
    'onNone: () => [],',
  ),
  edit(
    'from states are not checked',
    '../src/machineStart.ts',
    'checkedState(machine.stateSchema, state, `${reader} from[${index}]`)',
    'state',
  ),
  edit(
    'an empty from is accepted',
    '../src/machineStart.ts',
    'if (from.length === 0) {',
    'if (from.length === -1) {',
  ),
  edit(
    'the start wins over from',
    '../src/machineStart.ts',
    'if (from === undefined) {',
    'if (from === undefined || Option.isSome(machine.start)) {',
  ),
  edit(
    'attach drops the start',
    '../src/machineMake.ts',
    '...Option.match(machine.start, { onNone: () => ({}), onSome: start => ({ start }) }),',
    '',
  ),
  edit(
    'the report claims a start was checked for every machine',
    '../src/prove/machine.ts',
    'startChecked: Option.isSome(m.start),',
    'startChecked: true,',
  ),
  edit(
    'the report line is printed for every machine',
    '../src/prove/machine.ts',
    '...(Option.isSome(m.start) ?',
    '...(true ?',
  ),
]
