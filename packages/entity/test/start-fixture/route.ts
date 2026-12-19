// The lazy route: a filter that judges an Entity's invariants, an operator the
// application defines, and members the write's context sets.
import { Schema } from 'effect'
import { Entity, Expr } from '../../src/index.js'
import { Item } from './start.js'

const ranked = Expr.operator('fixture.ranked', { input: [Schema.Number], output: Schema.Boolean })

export const run = () => [ranked, Entity.check(Item), Entity.sets({}, { on: 'create' })(Item)]
