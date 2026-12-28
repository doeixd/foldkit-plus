# Tooling diagnostic codes

If a contract still shows up as unimplemented after you wrote the code, check the [link to its implementation (MK005)](#mk005). For any other message, find its `MK` code below.

MetaKit checks the definitions you register together in an index (`SemanticIndex`). Use `index.diagnostics()` for the whole index or `index.context(ref)` for the definition named by a typed reference (`ref`). The `metakit context` command also reports these warnings. A published code keeps its meaning. New codes take the next number, and retired numbers stay retired.

## Diagnostic codes

### MK001

An old log shows `MK001` (retired `error`) when a dependency ID matched no definition in the index. MetaKit now derives dependencies from typed references. Replace checks for this code with a check for `UnknownDeclarationError` when looking up a definition. If TypeScript flags a reference where you register the definition, correct it there.

### MK002

`dependency cycle detected: A -> B -> A` (`warning`) means A depends on B and B depends on A, so neither can be built first. Follow the arrows to find the references that close the loop. Move the shared rule into a separate function or expression that both definitions reference, or split the definitions to remove the circular dependency.

### MK003

`declaration "<id>" is outside the portable subset (opaque or non-portable literal)` (`warning`) means MetaKit cannot send the whole definition to another process as data. Replace local JavaScript callbacks with built-in operators. Check `Kept.fallback` steps too. They run your own function to recompute a collection. For a literal, use text, booleans, `null`, finite numbers other than `-0`, or arrays and plain objects containing only those values. If the rule needs the original code or value, run it locally.

### MK004

`<path>: <detail>` (`error`) from `index.diagnostics(target)` tells you which part of a definition the chosen target, such as SQL, cannot translate and why. Check `unsupportedNodes` in the report from `index.explain(ref, target)`. Rewrite the flagged expression using supported operators or [add a translation for your custom operation](./targets.md#where-does-each-operators-translation-belong).

### MK005

`declaration "<id>" is an unimplemented transition contract (open obligation)` (`warning`) means the index contains requirements for a state change but no implementation linked to them. If you still need to write the implementation, use `contract.implement(...)` first. For a contract and its implementation, `Kit.refs('Account', { contract, implementation })` gives you typed references. Call the result `refs`. Pass both `Definition.transitionContract(refs.contract)` and `Definition.transition(refs.implementation, { implements: refs.contract })` in the array given to `Tooling.makeIndex`. If you dropped the planned change, remove the contract entry.

## Next

- Which operators and features does each target support? [Run one rule as JavaScript, SQL and a proof](./targets.md).
- Where do I import `SemanticIndex` and `Definition`? [Which entry to import](./entries.md).
