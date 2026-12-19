/**
 * The type composition table for `Migration`: migrations inline into the
 * consumers that chain them (W12 item 69 phase 1, design §3; row D11). A hop
 * that does not meet its predecessor is an error on that hop, which sits on a
 * line of its own, so the directive above it names the hop under every checker
 * (the landing rule, design §3.1).
 */
import { Schema } from 'effect'
import { Rec } from '@doeixd/metakit'
import * as Migration from '@doeixd/metakit/migration'
import { made, row } from './support/typeRows.js'

const V1 = Schema.Struct({ v: Schema.Literal(1), n: Schema.Int })
const V2 = Schema.Struct({ v: Schema.Literal(2), n: Schema.Int })
const V3 = Schema.Struct({ v: Schema.Literal(3), n: Schema.Int })
const V4 = Schema.Struct({ v: Schema.Literal(4), n: Schema.Int })

made(Migration.make, () => {
  Migration.make({ from: V1, to: V2, transform: ({ from }) => Rec.make(V2, { v: 2, n: from.n }) })
})

const m12 = Migration.make({
  from: V1,
  to: V2,
  transform: ({ from }) => Rec.make(V2, { v: 2, n: from.n }),
})
const m23 = Migration.make({
  from: V2,
  to: V3,
  transform: ({ from }) => Rec.make(V3, { v: 3, n: from.n }),
})
const m34 = Migration.make({
  from: V3,
  to: V4,
  transform: ({ from }) => Rec.make(V4, { v: 4, n: from.n }),
})

// D11: hops that meet chain; hops that do not are an error on the second hop.
row(Migration.chain, () => {
  Migration.chain(m12, m23, m34)
  Migration.chain(
    m12,
    // @ts-expect-error m34 starts at version 3, but the previous hop ends at version 2
    m34,
  )
})
