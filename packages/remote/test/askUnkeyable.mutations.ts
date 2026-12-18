/**
 * An ask that cannot be keyed fails what it covers, each part left undone:
 * `pnpm mutate packages/remote/test/askUnkeyable.mutations.ts`. The keying
 * throw is the one that ended the subscription with only a log line.
 */
const tests = ['packages/remote/test/askUnkeyable.test.ts']

export default [
  {
    name: 'a throw while keying the ask is not caught',
    edits: [
      {
        file: '../src/domain.ts',
        find: 'askedKey = stableStringify([policy, ask])\n      } catch (cause) {\n        return remember(Infinity, failedDependencies(remote, ask, cause, by))',
        replace:
          'askedKey = stableStringify([policy, ask])\n      } catch (cause) {\n        throw cause',
      },
    ],
    tests,
  },
  {
    name: 'the failed ask marks no entity read failed',
    edits: [
      {
        file: '../src/domain.ts',
        find: "_tag: 'ReadFailed', requests, error, generation: refresh",
        replace: "_tag: 'ReadFailed', requests: [], error, generation: refresh",
      },
    ],
    tests,
  },
  {
    name: 'the failed ask marks no list failed',
    edits: [
      {
        file: '../src/domain.ts',
        find: '...connections.map(connection =>',
        replace: '...connections.slice(1).map(connection =>',
      },
    ],
    tests,
  },
]
