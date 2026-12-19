const tests = ['packages/remote/test/update.test.ts']

export default [
  {
    name: 'a transport-independent domain adds the RPC group',
    edits: [
      {
        file: '../src/remote.ts',
        find: 'export const makeDomain = /* @__PURE__ */ makeWithDefinition({})',
        replace: 'export const makeDomain = /* @__PURE__ */ makeWithDefinition({ rpc: RemoteRpc })',
      },
    ],
    tests,
  },
  {
    name: 'Remote.define drops its RPC group',
    edits: [
      {
        file: '../src/domain.ts',
        find: 'export const defineRemote = /* @__PURE__ */ withDefinition({ rpc: RemoteRpc })',
        replace: 'export const defineRemote = /* @__PURE__ */ withDefinition({})',
      },
    ],
    tests,
  },
  {
    name: 'Remote.make drops its RPC group',
    edits: [
      {
        file: '../src/remote.ts',
        find: "makeWithDefinition<Pick<RemoteDescriptor, 'rpc'>>({\n  rpc: RemoteRpc,\n})",
        replace: 'makeWithDefinition({})',
      },
    ],
    tests,
  },
]
