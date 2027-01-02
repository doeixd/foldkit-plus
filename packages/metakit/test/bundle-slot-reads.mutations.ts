/** `pnpm mutate packages/metakit/test/bundle-slot-reads.mutations.ts` */
export default [
  {
    name: 'a bundle is written with a place no page can read without a Schema',
    edits: [
      {
        file: '../src/bundleSlots.ts',
        find: "onFailure: detail => refusals.push({ at: formatPath(segments), reason: 'slot', detail }),",
        replace: 'onFailure: () => 0,',
      },
    ],
    tests: ['packages/metakit/test/bundle-slot-reads.test.ts'],
  },
]
