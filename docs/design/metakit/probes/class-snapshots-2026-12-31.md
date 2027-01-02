# Rebuilding a declared class in the independent step, 2026-12-31

Evidence for [W12 item 78](../workstreams/W12/item-78.md) and [§6](../../../../packages/metakit/docs/semantics.md#6-a-step), at `9b905d176`. No decision.

**The nested AST can build an instance.** Effect's public `Schema.make(child).makeOption(fields)` produced the exact prototypes of both classes, with either the original declaration AST or its `SchemaAST.toType` projection. It accepted the decoded number 7 and rejected the encoded string. The prototype can therefore be observed on a successful construction. The AST does not expose a direct prototype field. `SchemaAST.getConstructorDescriptor` is marked internal.

**Two shortcuts would invalidate the comparison.** The maker returned the same instance when given one and preserved a nested instance supplied as a field. Passing caller objects straight to it would defeat detachment. `Schema.is(Leaf)` accepted both a subclass and an unrelated class with the same identifier. Neither passed the actual step.

## Reproduction

From the root in PowerShell with Node 26.5.0. The outer box has the exact prototype and an own data field. The tick write forces a result copy. The last column counts calls to the installed traps.

```powershell
Push-Location packages/metakit
$probe = @'
import { Schema, SchemaAST, Option, Result } from 'effect'
import { Transition } from './src/index.ts'
class Leaf extends Schema.Class('Leaf')({ n: Schema.NumberFromString }) {}
class Box extends Schema.Class('Box')({ leaf: Leaf }) {}
class Derived extends Leaf {}
class Other extends Schema.Class('Leaf')({ n: Schema.NumberFromString }) {}
const State = Schema.Struct({ box: Box, tick: Schema.Int })
const child = State.ast.propertySignatures.find(p => p.name === 'box').type
const plain = { leaf: { n: 7 } }
for (const ast of [child, SchemaAST.toType(child)]) {
  const value = Option.getOrThrow(Schema.make(ast).makeOption(plain))
  console.log(ast._tag, Object.getPrototypeOf(value) === Box.prototype,
    Object.getPrototypeOf(value.leaf) === Leaf.prototype, value.leaf.n)
}
const detached = new Leaf({ n: 7 })
const trusted = Schema.make(child)
const shared = trusted.make({ leaf: detached })
console.log('plain field invalid', Option.isNone(trusted.makeOption({ leaf: { n: '7' } })))
console.log('shares supplied leaf', shared.leaf === detached)
console.log('preserves instance', trusted.make(shared) === shared)
const change = Transition.make({
  state: State, input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.tick, 1)],
})
const leaf = new Leaf({ n: 7 })
let reads = 0
const trap = () => { reads++; throw new Error('trap') }
for (const [kind, value] of [
  ['exact', leaf],
  ['proxy', new Proxy(leaf, { get: trap, has: trap })],
  ['descriptor', new Proxy(leaf, { getOwnPropertyDescriptor: trap })],
  ['accessor', Object.create(Leaf.prototype, { n: { enumerable: true, get: trap } })],
  ['derived', new Derived({ n: 7 })],
  ['same ID', new Other({ n: 7 })],
  ['bad field', Object.create(Leaf.prototype, { n: { enumerable: true, value: '7' } })],
  ['plain', { n: 7 }],
  ['extra', Object.assign(new Leaf({ n: 7 }), { x: 1 })],
]) {
  reads = 0
  const box = Object.create(Box.prototype, { leaf: { enumerable: true, value } })
  const r = Transition.step(change, { box, tick: 0 }, {})
  if (Result.isSuccess(r)) {
    const out = r.success.state.box
    console.log(kind, 'success', out !== box, out.leaf !== value,
      Object.getPrototypeOf(out.leaf) === Leaf.prototype, out.leaf.n, reads)
  } else {
    const w = r.failure.why
    console.log(kind, w._tag, w.stage, w.at?.map(k => k.name), reads)
  }
}
console.log('is', Schema.is(Leaf)(new Derived({ n: 7 })), Schema.is(Leaf)(new Other({ n: 7 })))
'@
try { node --import tsx --input-type=module -e $probe } finally { Pop-Location }
```

| Nested value | Step outcome | Location | Trap calls |
| --- | --- | --- | --- |
| Exact instance or proxy throwing on get and has | Success, both copies distinct, exact leaf prototype, n = 7 | | 0 |
| Throwing descriptor trap | Unreadable at State | box.leaf | 1 |
| Own accessor or encoded string | State | box.leaf.n | 0 |
| Subclass, unrelated same identifier or extra own field | Unreadable at State | box.leaf | 0 |
| Plain record | State | box.leaf | 0 |

## Independent comparison

Start with explicit typed class fixtures at the declaration site. Use the class reference and its field schema to generate expected copies and negative cases. Exercise a top-level instance, a nested one and a repeated leaf shared across roots. The expected result must retain aliasing without sharing with the caller. Compare prototype, own fields, identity and refusal paths separately. Keep this as an outside law if the generic step cannot identify a class unambiguously.

For a generic extension, carry the declared place through the existing `test/spec/held.ts` snapshot walk. Observe prototype and own descriptors once, reject accessors before invoking any maker, and reconstruct bottom-up from the detached fields. Never call a constructor, method or static AST from the value. Compare the rebuilt prototype by identity against the captured one and verify no fields disappeared or changed. Only a class the schema declares may authorize this. One declaration with a struct parameter alone does not establish that fact. A failed make also does not identify the failing field. Keep ambiguous declarations, unions with several builders, constructor-specific state and unverified diagnostics outside the comparison until independently supported.

The seam is the checked step copy and its refusal stage. Production already has `src/stateCopyClass.ts` and `src/wholeCheckForms.ts`. The independent comparison can use Effect directly without importing either, adding an identity registry, trusting a copied mark or changing a wire format. The [typed fixture](../../../../packages/metakit/test/spec-class-snapshot.test.ts) exposed a second traversal of caller properties in the production copier. Its repair checks Error construction against captured keys and detached data. This probe establishes feasibility for these fixtures only.
