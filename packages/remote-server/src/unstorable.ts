import { Option } from 'effect'
import { RemoteInvalid } from './index.js'

/**
 * The refusal of a write that would leave `field` of its row holding what the
 * field does not accept: a value its stored Schema refuses, or a sum past the
 * numbers a store holds exactly.
 */
export const unstorable = (entity: string, id: string, field: string): RemoteInvalid =>
  new RemoteInvalid({
    message: `${entity} ${id}: ${field} would hold a value its field does not accept`,
    rule: Option.none(),
    path: [field],
  })
