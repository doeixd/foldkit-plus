# Tooling diagnostic codes

`SemanticIndex.diagnostics`, `SemanticIndex.context`, and the tooling CLI report issues with your indexed definitions using stable `MK` codes. Once a release carries a code, its number and meaning stay fixed: a retired code is never reused, and any new diagnostic takes the next number.

## Diagnostic codes

### MK001

Severity: `error` (retired). If you see `MK001` in an older log or script, it reported a definition whose declared dependency ID did not match any indexed definition. Current versions derive dependencies from typed `Kit.Ref` references rather than raw strings, so `SemanticIndex` no longer emits `MK001`. Keep `MK001` out of new checks, and look for `UnknownDeclarationError` or a TypeScript error at the `Definition.*` call site if a reference is missing.

### MK002

Severity: `warning`. `diagnostics` or `context` reports `dependency cycle detected: A -> B -> A` on one of your indexed definitions. A chain of derived dependencies leads from the definition back to itself, which prevents a topological order for impact analysis and builds. Break the cycle by moving the shared rule into a separate `Fn` or `Expr` definition that both sides reference, or by splitting the mutually dependent definitions.

### MK003

Severity: `warning`. `diagnostics` or `context` reports `declaration "<id>" is outside the portable subset (opaque or non-portable literal)`. Your definition contains an `Opaque` node, a `Fallback` collection operator, or a literal that cannot be encoded as portable data, so MetaKit cannot compute a content fingerprint or serialize it across processes. Replace the opaque or fallback step with core operators or a declared `Operation`, or keep the definition local to in-process evaluation where `fingerprint` is `Option.none()`.

### MK004

Severity: `error`. `diagnostics(target)` reports `<path>: <detail>` for a definition when you pass a `ReadinessTarget` (such as SQL, JavaScript compilation, or Z3 proving). A node or operator inside the definition has no lowering for the chosen target, so running that target on the definition will fail. Run `explain(ref, target)` to inspect `unsupportedNodes`, then rewrite the flagged sub-expression with operators the target supports or add a lowering for your custom `Operation` on that target.

### MK005

Severity: `warning`. `diagnostics` or `context` reports `declaration "<id>" is an unimplemented transition contract (open obligation)`. You indexed a body-less `Transition.contract` (`Definition.transitionContract`), and no indexed `Definition.transition` declares `{ implements: contractRef }` to fulfill it. Implement the contract with `contract.implement(...)`, register the resulting transition with `Definition.transition(implRef, { implements: contractRef })`, or remove the contract entry if it is no longer planned.

## Next

- Which operators and features does each target support? [Run one rule as JavaScript, SQL and a proof](./targets.md).
- Which entry exports `SemanticIndex`, `Definition`, and `verify`? [Which entry to import](./entries.md).
