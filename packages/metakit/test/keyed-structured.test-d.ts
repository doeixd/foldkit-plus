import { Schema } from 'effect'
import { Arr } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'

const Row = Schema.Struct({
  tenant: Text.wellFormed,
  product: Schema.Int,
  quantity: Schema.Int,
  nullable: Schema.NullOr(Schema.Int),
})

const Rows = Arr.keyed(
  Row,
  Key.by(each => [each.tenant, each.product]),
)
const Other = Arr.keyed(
  Row,
  Key.by(each => [each.tenant, each.quantity]),
)

Arr.keyed(
  Row,
  // @ts-expect-error Row has no warehouse field
  Key.by(each => [each.tenant, each.warehouse]),
)

Arr.keyed(
  Row,
  // @ts-expect-error a key part cannot be absent
  Key.by(each => ({ tenant: each.tenant, id: each.nullable })),
)

// @ts-expect-error a structured selector requires Key.by
Arr.keyed(Row, each => [each.tenant, each.product])

// @ts-expect-error the selected fields differ, even though the key types' values agree
const wrong: typeof Rows.Type = Keyed.empty(Other)
void wrong

// @ts-expect-error keys are tuples of the selected fields' types in order
Keyed.get(Keyed.empty(Rows), [1, 'a'])
