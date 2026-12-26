// The counter's Schemas, in a module of their own: the definitions module imports them, a page never does.
import { Schema } from 'effect'

export const Counter = Schema.Struct({ count: Schema.Int, last: Schema.Int, status: Schema.String })
export const By = Schema.Struct({ by: Schema.Int })
/** The status under which the counter moves; the dev server test edits it. */
export const moving = 'open'
