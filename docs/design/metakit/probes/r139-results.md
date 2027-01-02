# Row 139 probes: results

Run from `packages/metakit` on 2026-12-04, effect 4.1.4, TypeScript 7.0.2, working tree as found (another session's uncommitted changes in `src`). Each block is the command and its whole output.

## p1.ts

```text
$ npx tsx --conditions=foldkit-plus:source .r139/p1.ts
--- describe/compare
compare(int, str): OK {"_id":"Option","_tag":"Some","value":"result Schema differs"}
compare(int, int2): OK {"_id":"Option","_tag":"None"}
--- Language.make
make({a:{int,str}}): THREW  [metakit/language] Language.make: operation "probe.pick@1" appears more than once in the language.
make({a:{int,int2}}): THREW  [metakit/language] Language.make: operation "probe.pick@1" appears more than once in the language.
--- Language.compose
compose(int, str) same slot: THREW LanguageConflictError slot "a.pick" is defined differently by both languages
compose(int, str) other slot: THREW LanguageConflictError operation "probe.pick@1" conflicts between "a.pick" and "b.pick"
compose(int, int2) same slot, same Schemas: THREW LanguageConflictError slot "a.pick" is defined differently by both languages
compose(int, int): OK 1
--- implementations table
implementations(int, str): THREW  [metakit] Operation.implementations: "probe.pick@1" is implemented twice in "js"; pass one implementation per operation and version.
--- evaluation: the table holds one of them, the expression calls the other
eval pickInt(true,1,2) with jsInt: OK 1
eval pickStr(true,"a","b") with jsInt (int impl, str descriptor): OK a
eval pickInt(true,1,2) with jsStr: OK 1
Language.complete(langStr, jsInt): OK ["probe.pick@1"]
--- Conformance.checkOperation
checkOperation(pickInt, jsInt): OK {"ok":true,"calls":18,"failures":0}
checkOperation(pickStr, jsInt): OK {"ok":true,"calls":6,"failures":[]}
checkOperation(maxInt, maxJsInt) evidence: OK {"ok":true,"evidence":["{\"descriptor\":{\"_tag\":\"Foreign\",\"id\":\"probe.max\",\"version\":1,\"returns\":\"number\",\"nulls\":\"strict\",\"args\":[\"<function>\",\"<function>\"],\"result\":\"<function>\",\"checkArgs\":[{\"is\":\"<function>\",\"describe\":\"an integer\"},{\"is\":\"<function>\",\"describe\":\"an integer\"}],\"checkResult\":{\"is\":\"<function>\",\"describe\":"]}
checkOperation(maxStr, maxJsInt): evidence for the String op from the Int table: OK {"ok":false,"calls":2109,"evidence":1,"failures":["[metakit] probe.max@1 claims idempotent, and it does not hold: probe.max(\"\\u0000\", \"\\u0000\") is Refusal(unportable), not \"\\u0000\". Remove the claim, or narrow the argument Schemas."]}
--- fingerprints
fingerprint pickInt(true,1,2): THREW AsyncFiberError An asynchronous Effect was executed with Effect.runSync
fingerprint pickStr(true,1,2) [untyped builder call via literals of wrong type not possible]; pickInt2(true,1,2): THREW AsyncFiberError An asynchronous Effect was executed with Effect.runSync
fingerprint pickInt(c,n,m): THREW AsyncFiberError An asynchronous Effect was executed with Effect.runSync
fingerprint pickStr(c,s,t): THREW AsyncFiberError An asynchronous Effect was executed with Effect.runSync
fingerprint pickInt(true,null,null): THREW AsyncFiberError An asynchronous Effect was executed with Effect.runSync
fingerprint pickStr(true,null,null): THREW AsyncFiberError An asynchronous Effect was executed with Effect.runSync
encodeExpr pickStr(true,"a","b") requiredOps: OK [{"_tag":"Foreign","id":"probe.pick","version":1}]
--- derived: two derived operations of one id, different Schemas
derived fingerprints differ?: THREW AsyncFiberError An asynchronous Effect was executed with Effect.runSync
--- SQL lowering
lowerings(int, str): THREW  [metakit/sql] lowerings: "probe.pick@1" is lowered twice; pass one lowering per operation and version.
toValue pickStr(c,s,t) with only the Int lowering: THREW SqlUnsupportedError 
```

## p1b.ts

```text
$ npx tsx --conditions=foldkit-plus:source .r139/p1b.ts
--- expression fingerprints
pickInt(true,null,null)  sha256:e4f50084eacd8962fe8b4fafdc6123f341c3e79d4ae5b3a3fe7890efec4b3c39
pickStr(true,null,null)  sha256:e4f50084eacd8962fe8b4fafdc6123f341c3e79d4ae5b3a3fe7890efec4b3c39
pickInt2(true,null,null) sha256:e4f50084eacd8962fe8b4fafdc6123f341c3e79d4ae5b3a3fe7890efec4b3c39
Int === Str (same argument nodes, different operation Schemas): true
pickInt(c,n,m): OK sha256:2385518fa200f3a68c12945b9a43a880f5b5dbe84d8d549d7e001ee1805f7abe
pickStr(c,s,t): OK sha256:ed3149f7a03c907f62045e25ded9ed56b68348d15ef83b4530f8a3784d3c3bc6
--- evidence key / rewrite evidence binding
evidence(Int op): [{"descriptor":"<_tag,id,version,returns,nulls,args>","implementation":"<run>","claims":"<>","assurance":"tested"}]
evidence(Number op, Int table): false []
discharge names Int: [
  '{"obligation":"law:probe.max@1/commutative/js","result":{"seed":1,"runs":1064,"_tag":"Held"}}'
]
discharge names Num: [
  '{"obligation":"law:probe.max@1/commutative/js","result":{"seed":1,"interleaving":[],"minimal":[],"reason":"[metakit] probe.max@1 claims commutative, and it does not hold: probe.max(0, NaN) is Refusal('
]
evidence descriptor is the same object? false
--- derived operations of one id over two Schemas
derived fingerprints: OK {"int":"sha256:cbc70ebd9d1ded5f91634508358cb621eb95587c17b8e7f3549f8e9a2d9c0a67","str":"sha256:ad36b4099d96a48b72ef4d6358248d8d99d64fd692fff894c2c1d749aca9717d","intEqInt2":true,"intEqStr":false}
derived contract hashes: OK {"int":{"executable":"sha256:cbc70ebd9d1ded5f91634508358cb621eb95587c17b8e7f3549f8e9a2d9c0a67","contract":"sha256:676fc544defabec303acf4cf849a87760b74051c18c5fab4b4d04447f17a6977"},"str":{"executable":"sha256:ad36b4099d96a48b72ef4d6358248d8d99d64fd692fff894c2c1d749aca9717d","contract":"sha256:210640fa726c39c2a301aa915a6dfec7864a6a7108819c365d33dde654282ec0"}}
--- SQL
toValue pickStr(c,s,t) with only the Int lowering: OK FAIL {"reason":"unbound path \"c\" outside row prefix \"row\"","_tag":"SqlUnsupportedError"}
toWhere eq(pickStr(c,s,t), s) with only the Int lowering: OK FAIL {"reason":"unbound path \"c\" outside row prefix \"row\"","_tag":"SqlUnsupportedError"}
```

## p1c.ts

```text
$ npx tsx --conditions=foldkit-plus:source .r139/p1c.ts
{"text":"(CASE WHEN \"c\" THEN \"s\" + 0 ELSE \"t\" + 0 END)","params":[]}
```

## p2.ts

```text
$ npx tsx --conditions=foldkit-plus:source .r139/p2.ts
--- identity of an instantiation
same value for one Schema object: true
same value for two builds of one Schema: true
different value for another Schema: true
key(Qty) === key(QtyAgain): true
key(Qty): [{"_tag":"Number","checks":[{"id":"effect/schema/isInt","payload":null},{"id":"effect/schema/isBetween","payload":{"maximum":100,"minimum":0}}]}]
schemaFingerprint(Qty) twice: OK {"a":"sha256:cd3adc48c7e52f26d964d77fd32de88827fa9b5c83a2494c0c88fa2054ba966b","equal":true}
descriptor name: probe.larger 1 / probe.larger
--- evaluation: one implementation, bound once, serves every instantiation
larger(Qty)(3, 7): OK 7
larger(String)("a", "b"): OK b
larger(Qty)(3, 700): its own Schema check refuses: OK {"_id":"Result","_tag":"Failure","failure":{"reason":"ill-typed","at":"probe.larger","detail":"probe.larger@1: argument 2 is 700, outside its Schema (an integer, a value between 0 and 100)","_tag":"Refusal"}}
--- Conformance.checkOperation: evidence per instantiation
Qty: true 6779 [
  'law:probe.larger@1/idempotent/js',
  'law:probe.larger@1/commutative/js',
  'law:probe.larger@1/associative/js'
]
String: false 2285 [
  'law:probe.larger@1/idempotent/js',
  'law:probe.larger@1/commutative/js',
  'law:probe.larger@1/associative/js'
] [
  '[metakit] probe.larger@1 claims idempotent, and it does not hold: probe.larger("\\u0000", "\\u0000") is Refusal(unportable), not "\\u0000". Remove the claim, or narrow the argument Schemas.'
]
obligation names equal across instantiations: true
evidence bound to the instantiation descriptor: true
--- Language
make with one instantiation: OK 1
make with two instantiations: THREW  [metakit/language] Language.make: operation "probe.larger@1" appears more than once in the language.
compose of two languages holding one instantiation built apart: OK 1
complete(language of Qty, table bound at Number): OK ["probe.larger@1"]
--- fingerprint and codec
fingerprint equal across instantiations over the same argument nodes: true
encodeExpr op ref: OK [{"_tag":"Foreign","id":"probe.larger","version":1}]
registry(larger(Qty), larger(String)): THREW DuplicateOperationError conflicting operation registrations for probe.larger@1 (signature/schemas/claims differ)
--- SQL: one lowering serves every instantiation
(max("q", "r"))
(max("s", "t"))
--- a list argument or result
define over Schema.Array(element) as an argument: THREW  [metakit] Operation.define: argument 1 of "probe.append" holds an array of an integer; an operation takes and gives numbers, booleans, text, structs, or tagged unions.
define with a list inside a struct argument and result: OK object
```

## p4.ts

```text
$ npx tsx --conditions=foldkit-plus:source .r139/p4.ts
=== append
--- A1: a host helper over the kernel primitive (Arr.appendOp through /build call)
eval: OK ["a","b","c"]
residualize with todos unknown: OK arr.append(todos, {"id":"c","done":false,"n":3})
sqlite: OK REFUSED arr.append: a list held in a column is not written by SQL
reads: OK {"_id":"Option","_tag":"Some","value":[["todos"],["next"]]}
--- A2: a registered primitive operation, generic in its element
define over a list argument: THREW  [metakit] Operation.define: argument 1 of "list.append" holds an array of { id: text, done: a boolean, n: an integer }; an operation takes and gives numbers, booleans, text, structs, or tagged unions.
plain Operation.define over a list argument: THREW  [metakit] Operation.define: argument 1 of "list.appendTodo" holds an array of { id: text, done: a boolean, n: an integer }; an operation takes and gives numbers, booleans, text, structs, or tagged unions.
boxed: eval: OK ["a","c"]
boxed: eval at Int with a text element (the instantiation refuses): OK {"_id":"Result","_tag":"Failure","failure":{"reason":"ill-typed","at":"list.push","detail":"list.push@1: argument 2 is x, outside its Schema (an integer)","_tag":"Refusal"}}
boxed: residualize, all known, no table: OK list.push({"items":[{"id":"a","done":true,"n":1}]}, {"id":"c","done":false,"n":3})
boxed: residualize, all known, with table: OK {"items":[{"id":"a","done":true,"n":1},{"id":"c","done":false,"n":3}]}
boxed: judge of a predicate over it (the synchronous checker): THREW  Expr.cast is not a function
boxed: sqlite, no lowering: OK REFUSED a read of the struct "box": a flattened table has a column for each of its fields and none for the struct; read a field of it, or ask whether it is null
boxed: fingerprint: OK sha256:70d2e8bf4c2205d52da85a6ddb154dd860ae833efd66185acf400dd4a7949b9b
boxed: reads: OK {"_id":"Option","_tag":"Some","value":[["box"],["next"]]}
--- A3: a derived function (Fn) or derived operation over a list
Fn over a list parameter, body the kernel append: OK function
Operation.derived of it: THREW  [metakit] Operation.define: argument 1 of "list.appendDerived" holds an array of { id: text, done: a boolean, n: an integer }; an operation takes and gives numbers, booleans, text, structs, or tagged unions.
=== keep
--- K1: a host helper that builds the Rows node from public parts
eval: OK ["a"]
same node as Arr.keep (Node.key): OK true
same fingerprint as Arr.keep: OK true
reads: OK {"_id":"Option","_tag":"Some","value":[["todos","*","done"]]}
sqlite: OK REFUSED rows.keep over a list: a list held in a column is not lowered to SQL
--- K2: as a custom operation: an argument that is a test of each element
define with a function-typed argument: THREW  [metakit] Operation.define: argument 2 of "list.keep" holds Declaration; an operation takes and gives numbers, booleans, text, structs, or tagged unions.
=== map
--- M1: the folds the kernel has
fold ids: OK ["any","every","count","sum","min","max","reduce","find","keep","patch"]
--- M2: a fold made outside the kernel
eval: OK {"_id":"Result","_tag":"Success","value":"saw 2 elements"}
residualize: THREW  judge of a foreign fold
sqlite: OK REFUSED rows.map over a list: a list held in a column is not lowered to SQL
encodeExpr: OK 1
fingerprint: OK sha256:a0d7005bb736feb2b98594f994c93446f9b2287b6f1fe43cc86995532aceef7f
Abstract checker: OK undefined
--- M3: map as the kernel patch fold (each element with a field set)
Transition/Arr exports naming patch: OK {"Arr":[],"Transition":["patch","patchWhere"]}
```

## p3.ts (types)

```text
$ npx tsc -p .r139/tsconfig.p3.json --extendedDiagnostics   # tsconfig.json for p3
Files:              479
Types:           145824
Instantiations:  412760
Check time:      0.276s
Total time:      0.385s
```

## p3base.ts (types)

```text
$ npx tsc -p .r139/tsconfig.p3base.json --extendedDiagnostics   # tsconfig.json for p3
Files:              479
Types:           142787
Instantiations:  403180
Check time:      0.329s
Total time:      0.433s
```

## p3mono.ts (types)

```text
$ npx tsc -p .r139/tsconfig.p3mono.json --extendedDiagnostics   # tsconfig.json for p3
Files:              479
Types:           144392
Instantiations:  408735
Check time:      0.267s
Total time:      0.374s
```

## p3neg.ts (types; errors are the result)

```text
$ npx tsc -p .r139/tsconfig.neg.json
.r139/p3neg.ts(13,36): error TS2345: Argument of type 'Path<{ readonly q: number; readonly name: string; readonly flag: boolean; }, string>' is not assignable to parameter of type 'ExprInput<never, number | null>'.
  Type 'Path<{ readonly q: number; readonly name: string; readonly flag: boolean; }, string>' is not assignable to type 'Expr<never, number | null>'.
    The types of '[ExprTypeId].out()' are incompatible between these types.
      Type 'string' is not assignable to type 'number'.
.r139/p3neg.ts(16,46): error TS2345: Argument of type '1' is not assignable to parameter of type 'ExprInput<never, string | null>'.
.r139/p3neg.ts(19,26): error TS2345: Argument of type 'Boolean' is not assignable to parameter of type 'Codec<string, string, never, never> | Codec<number, number, never, never>'.
  Type 'Bottom<boolean, boolean, never, never, Boolean, Boolean, boolean, boolean, readonly [], boolean, "readonly", "required", "no-default", "readonly", "required">' is not assignable to type 'Codec<string, string, never, never>'.
    Types of property '"Encoded"' are incompatible.
      Type 'boolean' is not assignable to type 'string'.
.r139/p3neg.ts(22,57): error TS2554: Expected 2 arguments, but got 3.
.r139/p3neg.ts(25,57): error TS2345: Argument of type '3' is not assignable to parameter of type 'ExprInput<never, string | null>'.
.r139/p3neg.ts(28,48): error TS2345: Argument of type '<S extends Schema.Top>(element: S) => { args: readonly [Schema.Struct<{ readonly items: Schema.$Array<S>; }>, S]; returns: Schema.Struct<{ readonly items: Schema.$Array<S>; }>; claims: { ...; }; }' is not assignable to parameter of type '(element: S) => Signature<readonly [Struct<{ readonly items: $Array<S>; }>, S], Struct<{ readonly items: $Array<S>; }>, Claims<readonly [Struct<{ readonly items: $Array<S>; }>, S], Struct<...>>>'.
  Type '{ args: readonly [Schema.Struct<{ readonly items: Schema.$Array<S>; }>, S]; returns: Schema.Struct<{ readonly items: Schema.$Array<S>; }>; claims: { ...; }; }' is not assignable to type 'Signature<readonly [Struct<{ readonly items: $Array<S>; }>, S], Struct<{ readonly items: $Array<S>; }>, Claims<readonly [Struct<{ readonly items: $Array<S>; }>, S], Struct<...>>>'.
    The types of 'claims.commutative' are incompatible between these types.
      Type 'true' is not assignable to type '[{ readonly items: readonly S["Type"][]; }, S["Type"], { readonly items: readonly S["Type"][]; }] extends [S["Type"], { readonly items: readonly S["Type"][]; }, { readonly items: readonly S["Type"][]; }] ? true : "commutative needs two arguments of one Schema and a result of that Schema"'.
.r139/p3neg.ts(35,29): error TS2322: Type 'string' is not assignable to type 'never'.
```

## p3same.ts (types; errors are the result)

```text
$ npx tsc -p .r139/tsconfig.same.json
.r139/p3same.ts(20,9): error TS2322: Type 'true' is not assignable to type 'Claim0<S, S, S>'.
.r139/p3same.ts(21,9): error TS2322: Type 'true' is not assignable to type 'Claim1<S, S, S>'.
.r139/p3same.ts(23,9): error TS2322: Type 'true' is not assignable to type 'Claim3<S, S, S>'.
```

## p3show.ts (types; errors are the result)

```text
$ npx tsc -p .r139/tsconfig.show.json
.r139/p3show.ts(7,14): error TS2322: Type '<S extends Schema.Codec<number> | Schema.Codec<string>>(of: S) => Operation<"probe.larger", 1, readonly [S, S], S, "strict", { readonly commutative: true; readonly idempotent: true; }>' is not assignable to type 'never'.
.r139/p3show.ts(8,14): error TS2322: Type 'Expr<{ readonly q: number; readonly name: string; }, number>' is not assignable to type 'never'.
.r139/p3show.ts(9,14): error TS2322: Type 'Expr<{ readonly q: number; readonly name: string; }, { readonly first: number; readonly second: string; }>' is not assignable to type 'never'.
.r139/p3show.ts(10,14): error TS2322: Type '"probe.larger"' is not assignable to type 'never'.
.r139/p3show.ts(11,14): error TS2322: Type '2' is not assignable to type 'never'.
.r139/p3show.ts(12,14): error TS2322: Type '<A extends Schema.Top, B extends Schema.Top>(first: A, second: B) => Operation<"probe.pair", 2, readonly [A, B], Struct<{ readonly first: A; readonly second: B; }>, "strict", {}>' is not assignable to type 'never'.
.r139/p3show.ts(14,14): error TS2322: Type 'readonly Top[] & readonly [Int, Int]' is not assignable to type 'never'.
.r139/p3show.ts(16,14): error TS2322: Type '"x"' is not assignable to type '"probe.larger"'.
.r139/p3show.ts(17,14): error TS2322: Type '3' is not assignable to type '1'.
```

## p2b.ts

```text
$ npx tsx --conditions=foldkit-plus:source .r139/p2b.ts
THREW Unhashable unidentified a check with no representation identity at the root
plain define at the same Schema: probe.plain
```

## p3form.ts (types; errors are the result)

```text
$ npx tsc -p .r139/tsconfig.form.json
## Declaration emit (p3.ts)

```text
$ npx tsc -p .r139/tsconfig.json --noEmit false --declaration --emitDeclarationOnly --outDir <scratchpad>/r139-dts
(no output; p3.d.ts and generic.d.ts hold no `any`)
export declare const larger: <S extends Schema.Codec<number> | Schema.Codec<string>>(of: S) => Operation.Operation<"probe.larger", 1, readonly [S, S], S, "strict", { readonly commutative: true; readonly idempotent: true; }>;
export declare const pair: <A extends Schema.Top, B extends Schema.Top>(first: A, second: B) => Operation.Operation<"probe.pair", 2, readonly [A, B], Schema.Struct<{ readonly first: A; readonly second: B; }>, "strict", {}>;
export declare const js: Operation.OperationImplementations<"probe.larger@1" | "probe.push@1">;
```

## What the runs show

1. Every table is keyed by `id@version` alone (implementations, lowerings, `Language.complete`, the wire's op reference, obligation names). Two definitions of one id are refused only where two descriptors meet in one list (`Language.make`, `compose`, `implementations`, `lowerings`, `Artifact.registry`). Apart, they pass for each other: the Int implementation ran a String call, the Int SQL lowering was written for a String call, `Language.complete` accepted the other's table, both law obligations are named `law:probe.max@1/commutative/js` (one Held, one failed), and `pickInt(true,null,null)` and `pickStr(true,null,null)` have one fingerprint.
2. A derived operation is already told apart by content: `operationFingerprint` is equal for two builds at Int and differs at String.
3. Prototype (`generic.ts`, public imports only, one cast where kernel code would stand): defined once, an instantiation is kept by the canonical interface of its Schema arguments, so two builds of one Schema give one operation value (`===`), and evidence, which binds a descriptor by object identity, follows. One implementation and one lowering serve every instantiation; each call's own descriptor does the Schema check.
4. Types: the signature function's type parameter survives (`<S>(of: S) => Operation<…, readonly [S, S], S, …>`) when the result of the definer is a bare function, in a one-object spec or a two-argument call. It is erased to the constraint when the result is an object with `.at` or a callable with members (p3form F3, F4), and a signature function declared apart loses its tuple (F5). Today's `Operation.Claims` does not resolve under a type parameter (nested conditionals); one flat conditional per claim does (p3same, generic.ts).
5. Cost on p3.ts: 412,760 instantiations against 408,735 for the same operations written out with `Operation.define` and 403,180 for the imports alone; check time 0.25 to 0.30s for all three.
6. Stops in the kernel: a list argument or result is refused at definition (also for `Operation.derived`, while `Fn` takes one); `Schema.Unknown` is refused, so an implementation cannot be typed "for every element" by instantiating; two instantiations cannot share a `Language` or a registry; an instantiation at a Schema with an unidentified check throws `Unhashable` from the prototype's key.
7. p4 note: the "boxed: judge" line threw from the probe's own mistake (`Expr.cast` does not exist); it is no finding. `p3.ts` types `Operation.implement(push(Schema.Unknown), …)`, which would throw at run time (finding 6).
