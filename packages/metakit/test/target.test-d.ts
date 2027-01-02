import { Result } from 'effect'
import { expectTypeOf, test } from 'vitest'
import * as Compile from '@doeixd/metakit/compile'
import { Pass, Pipeline, Target } from '@doeixd/metakit/pass'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'

test('each target has exactly the capabilities it claims', () => {
  expectTypeOf<Target.CapabilitiesOf<typeof Compile.jsTarget>>().toEqualTypeOf<
    'lowerExpr' | 'lowerStep' | 'lowerMachine'
  >()
  expectTypeOf<Target.CapabilitiesOf<typeof Sql.sqlTarget>>().toEqualTypeOf<
    'lowerExpr' | 'lowerStep' | 'lowerStepTemplate' | 'checkSchema'
  >()
  expectTypeOf<Target.CapabilitiesOf<typeof Prove.z3Target>>().toEqualTypeOf<'prove'>()

  // @ts-expect-error the JavaScript target writes no check of a Schema
  void Compile.jsTarget.capabilities.checkSchema
  // @ts-expect-error the SQL target proves nothing
  void Sql.sqlTarget.capabilities.prove
  // @ts-expect-error the solver target lowers no expression to run
  void Prove.z3Target.capabilities.lowerExpr
})

test('a target is named by its id, as its refusals name it', () => {
  expectTypeOf(Compile.jsTarget.id).toEqualTypeOf<'js'>()
  expectTypeOf(Sql.sqlTarget.id).toEqualTypeOf<'sql'>()
  expectTypeOf(Prove.z3Target.id).toEqualTypeOf<'z3'>()
})

test('a capability outside the four is refused where the target is made', () => {
  const lower = Pipeline.start(
    Pass.sync({ id: 'n.lower', version: 1, kind: 'lower', run: (n: number) => Result.succeed(n) }),
  )
  const made = Target.make({
    id: 'n',
    capabilities: { lowerExpr: lower },
    endings: {},
    runtime: [],
  })
  expectTypeOf<Target.CapabilitiesOf<typeof made>>().toEqualTypeOf<'lowerExpr'>()
  Target.make({
    id: 'n',
    // @ts-expect-error `lowerAll` is not a capability
    capabilities: { lowerAll: lower },
    endings: {},
    runtime: [],
  })
})
