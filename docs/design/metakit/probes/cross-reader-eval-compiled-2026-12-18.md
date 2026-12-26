# Cross-reader review: evaluation × the compiled reader (2026-12-18)

Commit reviewed: `a819b27f7cd42ee8dcde31c1e011cb202d600cf1` (includes `6542a0bc9` and `a390b02f0`). Reviewer: Claude Opus 5.5 (another family than the compiled path's builders). Kind: cross-reader review (`reviews.md`), rule 20, row 79 method: each probe written to `packages/metakit/test/zz-xr-<n>.test.ts` before it ran, results logged here as they came.

Reference: `Expr.evalResult` (`ops/eval.ts`). Other reader: `Compile.expr` (`compileStep.ts:197`, lowered runtime `lowered*.ts`).

## Log (appended as probes run)

### Probe 1 (`zz-xr-1`): `Eq.is` / `Eq.in` over two `Schema.Any` fields

`same` = both readers gave the same outcome; `DIFF` = they did not.

```
DIFF | Some(NUL) with extra own key vs same | eval: refused unportable | compiled: ok true
DIFF | Some(NUL) with extra own key vs Some(x) | eval: refused unportable | compiled: ok false
DIFF | Some(NaN) with extra own key vs Some(1) | eval: refused non-finite | compiled: ok false
DIFF | Some with getter value(NUL) vs Some(x) | eval: refused unportable | compiled: ok false
DIFF | record with non-enumerable NaN vs {x:1} | eval: ok false | compiled: ok true
DIFF | record with non-enumerable key vs plain | eval: ok false | compiled: ok true
DIFF | record with non-enumerable NUL vs plain | eval: ok false | compiled: ok true
same | {x:1,y:undefined} vs {x:1} | eval: ok false | compiled: ok false
same | {x:1,y:null} vs {x:1} | eval: ok false | compiled: ok false
same | {x:undefined} vs {y:undefined} | eval: ok false | compiled: ok false
same | {x:-0} vs {x:0} | eval: ok true | compiled: ok true
same | [-0] vs [0] | eval: ok true | compiled: ok true
same | {'\uD800':1} vs {'�':1} | eval: ok false | compiled: ok false
same | ['\uD800'] vs ['�'] | eval: ok true | compiled: ok true
DIFF | Some('\uD800') vs Some('�') | eval: ok true | compiled: ok false
same | {"a\0":1} vs same | eval: ok true | compiled: ok true
same | Set{1,2} vs [1,2] | eval: ok true | compiled: ok true
same | Set{2,1} vs Set{1,2} | eval: ok true | compiled: ok true
same | {s:Set{1,2}} vs {s:[1,2]} | eval: ok true | compiled: ok true
same | Set{NaN} vs Set{} | eval: refused non-finite | compiled: refused non-finite
same | Set{-0,0} vs [0] | eval: ok true | compiled: ok true
DIFF | Map{a:1} vs Map{a:1} | eval: ok true | compiled: ok false
same | Map{a:NaN} vs Map{} | eval: ok false | compiled: ok false
same | Date(0) vs Date(0) | eval: ok true | compiled: ok true
same | Date(NaN) vs Date(NaN) | eval: ok true | compiled: ok true
DIFF | Uint8Array[1] vs Uint8Array[1] | eval: ok true | compiled: ok false
DIFF | class P(1) vs class P(1) | eval: ok true | compiled: ok false
same | class P(NaN) vs class P(1) | eval: ok false | compiled: ok false
DIFF | class P(1) vs {x:1} | eval: ok true | compiled: ok false
same | nullproto{x:1} vs nullproto{x:1} | eval: ok true | compiled: ok true
same | nullproto{x:1} vs {x:1} | eval: ok true | compiled: ok true
same | nullproto{x:NaN} vs {x:1} | eval: refused non-finite | compiled: refused non-finite
same | [hole] vs [null] | eval: ok false | compiled: ok false
same | [hole] vs [undefined] | eval: ok true | compiled: ok true
same | {x:[hole]} vs {x:[null]} | eval: ok false | compiled: ok false
DIFF | {x:1,[sym]:2} vs {x:1} | eval: ok false | compiled: ok true
same | {x:None} vs {x:null} | eval: ok false | compiled: ok false
same | {x:Some(1)} vs {x:1} | eval: ok false | compiled: ok false
DIFF | None vs null | eval: ok true | compiled: ok false
DIFF | Some(1) vs 1 | eval: ok true | compiled: ok false
same | in: 1 in [hole,1] | eval: ok true | compiled: ok true
same | in: {x:-0} in [{x:0}] | eval: ok true | compiled: ok true
same | in: 1 in Set{1} | eval: ok true | compiled: ok true
same | in: null in [hole] | eval: ok true | compiled: ok true
same | in: 1 in [{nonEnumNaN}] | eval: ok false | compiled: ok false
DIFF | in: 1 in [Some(NUL)+extra] | eval: refused unportable | compiled: ok false
```

### Probe 2 (`zz-xr-2`): Schema-declared reads (absence forms, admitted-but-undeclared shapes, collections)

Note: the printer used `JSON.stringify`, so NaN and -0 print as `null` and `0`; probe 3 onward prints them exactly. Rows `D sum` and `E sum of count(xs)` are `Compile.expr` throwing `LowerUnsupportedError` ("the fold sum has no lowering") at compile time, a named, documented refusal, not a finding.

```
same | A path o @ None | eval: ok null | compiled: ok null
same | A path o @ Some(1) | eval: ok 1 | compiled: ok 1
same | A path o @ bare 1 | eval: ok 1 | compiled: ok 1
same | A path o @ null | eval: ok null | compiled: ok null
same | A path o @ missing | eval: ok null | compiled: ok null
same | A path o @ undefined | eval: ok null | compiled: ok null
DIFF | A path o @ Some(1)+extra | eval: ok 1 | compiled: ok {"_id":"Option","_tag":"Some","value":1}
same | A path o @ Some(NaN) | eval: ok null | compiled: ok null
same | A path o @ Some(-0) | eval: ok 0 | compiled: ok 0
same | A path o @ Some(Some(1)) | eval: ok {"_id":"Option","_tag":"Some","value":1} | compiled: ok {"_id":"Option","_tag":"Some","value":1}
same | A path o @ Some("x") | eval: ok "x" | compiled: ok "x"
same | A isNone(o) @ None | eval: ok true | compiled: ok true
same | A isNone(o) @ Some(1) | eval: ok false | compiled: ok false
same | A isNone(o) @ bare 1 | eval: ok false | compiled: ok false
same | A isNone(o) @ null | eval: ok true | compiled: ok true
same | A isNone(o) @ missing | eval: ok true | compiled: ok true
same | A isNone(o) @ undefined | eval: ok true | compiled: ok true
same | A isNone(o) @ Some(1)+extra | eval: ok false | compiled: ok false
same | A isNone(o) @ Some(NaN) | eval: ok false | compiled: ok false
same | A isNone(o) @ Some(-0) | eval: ok false | compiled: ok false
same | A isNone(o) @ Some(Some(1)) | eval: ok false | compiled: ok false
same | A isNone(o) @ Some("x") | eval: ok false | compiled: ok false
same | A o+1 @ None | eval: ok 1 | compiled: ok 1
same | A o+1 @ Some(1) | eval: ok 2 | compiled: ok 2
same | A o+1 @ bare 1 | eval: ok 2 | compiled: ok 2
same | A o+1 @ null | eval: ok 1 | compiled: ok 1
same | A o+1 @ missing | eval: ok 1 | compiled: ok 1
same | A o+1 @ undefined | eval: ok 1 | compiled: ok 1
DIFF | A o+1 @ Some(1)+extra | eval: ok 2 | compiled: refused ill-typed
same | A o+1 @ Some(NaN) | eval: refused non-finite | compiled: refused non-finite
same | A o+1 @ Some(-0) | eval: ok 1 | compiled: ok 1
same | A o+1 @ Some(Some(1)) | eval: refused ill-typed | compiled: refused ill-typed
same | A o+1 @ Some("x") | eval: refused ill-typed | compiled: refused ill-typed
same | A Eq.is(o,o) @ None | eval: ok true | compiled: ok true
same | A Eq.is(o,o) @ Some(1) | eval: ok true | compiled: ok true
same | A Eq.is(o,o) @ bare 1 | eval: ok true | compiled: ok true
same | A Eq.is(o,o) @ null | eval: ok true | compiled: ok true
same | A Eq.is(o,o) @ missing | eval: ok true | compiled: ok true
same | A Eq.is(o,o) @ undefined | eval: ok true | compiled: ok true
same | A Eq.is(o,o) @ Some(1)+extra | eval: ok true | compiled: ok true
same | A Eq.is(o,o) @ Some(NaN) | eval: refused non-finite | compiled: refused non-finite
same | A Eq.is(o,o) @ Some(-0) | eval: ok true | compiled: ok true
same | A Eq.is(o,o) @ Some(Some(1)) | eval: ok true | compiled: ok true
same | A Eq.is(o,o) @ Some("x") | eval: ok true | compiled: ok true
same | B Eq.is(r,r) @ {} | eval: ok true | compiled: ok true
same | B Eq.is(r,r) @ None | eval: ok true | compiled: ok true
same | B Eq.is(r,r) @ Some({}) | eval: ok true | compiled: ok true
same | B Eq.is(r,r) @ {x:NaN} extra | eval: refused non-finite | compiled: refused non-finite
same | B Eq.is(r,r) @ {x:"a\0"} extra | eval: refused unportable | compiled: refused unportable
same | B isNone(r) @ {} | eval: ok false | compiled: ok false
DIFF | B isNone(r) @ None | eval: ok true | compiled: ok false
same | B isNone(r) @ Some({}) | eval: ok false | compiled: ok false
same | B isNone(r) @ {x:NaN} extra | eval: ok false | compiled: ok false
same | B isNone(r) @ {x:"a\0"} extra | eval: ok false | compiled: ok false
same | C optional a.b @ a missing | eval: ok null | compiled: ok null
same | C optional a.b @ a undefined | eval: ok null | compiled: ok null
same | C optional a.b @ a {} | eval: ok null | compiled: ok null
same | C optional a.b @ a null (undeclared) | eval: ok null | compiled: ok null
same | C optional a.b @ a None (undeclared) | eval: ok null | compiled: ok null
DIFF | C optional a.b @ a Some({b:1}) (undeclared) | eval: ok 1 | compiled: ok null
same | C optional a.b @ a {b:1} | eval: ok 1 | compiled: ok 1
same | C NullOr a.b @ a null | eval: ok null | compiled: ok null
same | C NullOr a.b @ a missing (undeclared) | eval: ok null | compiled: ok null
same | C NullOr a.b @ a None (undeclared) | eval: ok null | compiled: ok null
same | C NullOr a.b @ a {b:1} | eval: ok 1 | compiled: ok 1
same | C Option a.b @ None | eval: ok null | compiled: ok null
same | C Option a.b @ Some({b:1}) | eval: ok 1 | compiled: ok 1
same | C Option a.b @ Some({}) partial | eval: ok null | compiled: ok null
same | C Option a.b @ bare {b:1} (undeclared) | eval: ok 1 | compiled: ok 1
same | C Option a.b @ null (undeclared) | eval: ok null | compiled: ok null
same | C Option a.b @ missing | eval: ok null | compiled: ok null
same | C Option isNone(a.b) @ None | eval: ok true | compiled: ok true
same | C Option isNone(a.b) @ Some({}) partial | eval: ok true | compiled: ok true
same | C Option isNone(a.b) @ bare {b:1} (undeclared) | eval: ok false | compiled: ok false
same | C UndefinedOr a.b @ undefined | eval: ok null | compiled: ok null
same | C UndefinedOr a.b @ missing (undeclared) | eval: ok null | compiled: ok null
same | C UndefinedOr a.b @ null (undeclared) | eval: ok null | compiled: ok null
same | C Option.Option a.c.b @ Some({c:None}) | eval: ok null | compiled: ok null
same | C Option.Option a.c.b @ Some({c:Some({b:2})}) | eval: ok 2 | compiled: ok 2
same | C Option.Option a.c.b @ Some({}) partial | eval: ok null | compiled: ok null
same | C Option.Option a.c.b @ Some({c:{b:2}}) bare inner | eval: ok 2 | compiled: ok 2
same | D count @ [1,2] | eval: ok 2 | compiled: ok 2
same | D count @ Set{1,2} | eval: ok 2 | compiled: ok 2
same | D count @ [1,hole,3] | eval: ok 3 | compiled: ok 3
same | D count @ arraylike | eval: refused ill-typed | compiled: refused ill-typed
same | D count @ [1,null] | eval: ok 2 | compiled: ok 2
same | D count @ [NaN] | eval: ok 1 | compiled: ok 1
same | D count @ [-0] | eval: ok 1 | compiled: ok 1
same | D count @ [MAX_SAFE, 1] | eval: ok 2 | compiled: ok 2
DIFF | D count @ None | eval: ok null | compiled: refused ill-typed
DIFF | D count @ Some([1]) | eval: ok 1 | compiled: refused ill-typed
same | D any >1 @ [1,2] | eval: ok true | compiled: ok true
same | D any >1 @ Set{1,2} | eval: ok true | compiled: ok true
same | D any >1 @ [1,hole,3] | eval: ok true | compiled: ok true
same | D any >1 @ arraylike | eval: refused ill-typed | compiled: refused ill-typed
same | D any >1 @ [1,null] | eval: ok false | compiled: ok false
same | D any >1 @ [NaN] | eval: refused non-finite | compiled: refused non-finite
same | D any >1 @ [-0] | eval: ok false | compiled: ok false
same | D any >1 @ [MAX_SAFE, 1] | eval: ok true | compiled: ok true
DIFF | D any >1 @ None | eval: ok null | compiled: refused ill-typed
DIFF | D any >1 @ Some([1]) | eval: ok false | compiled: refused ill-typed
same | D Eq.is(xs,[1,2]) @ [1,2] | eval: ok true | compiled: ok true
same | D Eq.is(xs,[1,2]) @ Set{1,2} | eval: ok true | compiled: ok true
same | D Eq.is(xs,[1,2]) @ [1,hole,3] | eval: ok false | compiled: ok false
same | D Eq.is(xs,[1,2]) @ arraylike | eval: ok false | compiled: ok false
same | D Eq.is(xs,[1,2]) @ [1,null] | eval: ok false | compiled: ok false
same | D Eq.is(xs,[1,2]) @ [NaN] | eval: refused non-finite | compiled: refused non-finite
same | D Eq.is(xs,[1,2]) @ [-0] | eval: ok false | compiled: ok false
same | D Eq.is(xs,[1,2]) @ [MAX_SAFE, 1] | eval: ok false | compiled: ok false
same | D Eq.is(xs,[1,2]) @ None | eval: ok false | compiled: ok false
same | D Eq.is(xs,[1,2]) @ Some([1]) | eval: ok false | compiled: ok false
same | E any x in xs @ [1,2] | eval: ok true | compiled: ok true
same | E any x in xs @ Set{1,2} | eval: ok true | compiled: ok true
same | E any x in xs @ [1,hole,3] | eval: ok true | compiled: ok true
same | E any x in xs @ arraylike | eval: refused ill-typed | compiled: refused ill-typed
same | E any x in xs @ [1,null] | eval: ok true | compiled: ok true
same | E any x in xs @ [NaN] | eval: refused non-finite | compiled: refused non-finite
same | E any x in xs @ [-0] | eval: ok true | compiled: ok true
same | E any x in xs @ [MAX_SAFE, 1] | eval: ok true | compiled: ok true
DIFF | E any x in xs @ None | eval: ok null | compiled: refused ill-typed
DIFF | E any x in xs @ Some([1]) | eval: ok true | compiled: refused ill-typed
same | F count Option(Array) @ None | eval: ok null | compiled: ok null
same | F count Option(Array) @ Some([1,2]) | eval: ok 2 | compiled: ok 2
same | F count Option(Array) @ Some([1,hole]) | eval: ok 3 | compiled: ok 3
same | F count Option(Array) @ Some(Set{1}) | eval: ok 1 | compiled: ok 1
same | F count Option(Array) @ bare [1] | eval: ok 1 | compiled: ok 1
same | G Eq.is(r,s) @ equal | eval: ok true | compiled: ok true
same | G Eq.is(r,s) @ r extra key | eval: ok false | compiled: ok false
same | G Eq.is(r,s) @ r extra NaN key | eval: refused non-finite | compiled: refused non-finite
same | G Eq.is(r,s) @ r extra NUL key | eval: refused unportable | compiled: refused unportable
same | G Eq.is(r,s) @ r None | eval: ok false | compiled: ok false
same | H value+constructor @ both | eval: ok 3 | compiled: ok 3
same | H value+constructor @ constructor missing | eval: ok null | compiled: ok null
same | H 'a.b' vs a.b @ both | eval: ok -1 | compiled: ok -1
same | H 'a.b' vs a.b @ 'a.b' missing | eval: ok null | compiled: ok null
same | H toString isNone @ missing | eval: ok true | compiled: ok true
same | H toString isNone @ null | eval: ok true | compiled: ok true
same | I when(c, len(s), 0) @ NUL, c null | eval: ok null | compiled: ok null
same | I when(c, len(s), 0) @ NUL, c false | eval: ok 0 | compiled: ok 0
same | I when(c, len(s), 0) @ lone surrogate, c true | eval: ok 1 | compiled: ok 1
same | I when(c, len(s), 0) @ ok, c true | eval: ok 2 | compiled: ok 2
same | I contains(s, "\uFFFD") @ NUL, c null | eval: refused unportable | compiled: refused unportable
same | I contains(s, "\uFFFD") @ NUL, c false | eval: refused unportable | compiled: refused unportable
same | I contains(s, "\uFFFD") @ lone surrogate, c true | eval: ok true | compiled: ok true
same | I contains(s, "\uFFFD") @ ok, c true | eval: ok false | compiled: ok false
same | I Eq.is(s,"\uFFFD") @ NUL, c null | eval: refused unportable | compiled: refused unportable
same | I Eq.is(s,"\uFFFD") @ NUL, c false | eval: refused unportable | compiled: refused unportable
same | I Eq.is(s,"\uFFFD") @ lone surrogate, c true | eval: ok true | compiled: ok true
same | I Eq.is(s,"\uFFFD") @ ok, c true | eval: ok false | compiled: ok false
same | I Ord.lt(s,"b") @ NUL, c null | eval: refused unportable | compiled: refused unportable
same | I Ord.lt(s,"b") @ NUL, c false | eval: refused unportable | compiled: refused unportable
same | I Ord.lt(s,"b") @ lone surrogate, c true | eval: ok false | compiled: ok false
same | I Ord.lt(s,"b") @ ok, c true | eval: ok true | compiled: ok true
same | N n+1 @ MAX_SAFE | eval: refused unsafe-integer | compiled: refused unsafe-integer
same | N n+1 @ MAX_SAFE+2 | eval: refused unsafe-integer | compiled: refused unsafe-integer
same | N n+1 @ -MAX_SAFE | eval: ok -9007199254740990 | compiled: ok -9007199254740990
same | N n+1 @ -0 | eval: ok 1 | compiled: ok 1
same | N n+1 @ NaN | eval: refused non-finite | compiled: refused non-finite
same | N n+1 @ Infinity | eval: refused non-finite | compiled: refused non-finite
same | N n+1 @ string "1" | eval: refused ill-typed | compiled: refused ill-typed
same | N n*-0 eq 0 @ 1 | eval: ok true | compiled: ok true
same | N n*-0 eq 0 @ -1 | eval: ok true | compiled: ok true
```

### Probe 3 (`zz-xr-3`): `Transition.step` vs `Compile.transition`, Effect `Option` values passed to both

The compiled step refuses every state holding an Effect `Option` (`Unreadable`, "an object of a kind no copy rebuilds", `loweredCopy.ts:165`: deliberate, "a page holds a plain one"), so most DIFF rows here are that one refusal. Probe 4 reruns these cases with the compiled step given the plain held form. Rows kept because they do not depend on it: T4 (arrays), T5 Map, T2.

```
DIFF | T1 set Option <- NullOr @ None <- 1 | step: ok {o:Some(1),n:0} | compiled: refused {ok:false,why:{_tag:"Unreadable",stage:"State",at:[{_tag:"Field",name:"o"}],kind:"an object of a kind no copy rebuilds"}}
DIFF | T1 set Option <- NullOr @ Some(1) <- null | step: ok {o:None,n:0} | compiled: refused {ok:false,why:{_tag:"Unreadable",stage:"State",at:[{_tag:"Field",name:"o"}],kind:"an object of a kind no copy rebuilds"}}
DIFF | T1 set Option <- NullOr @ bare 1 (undeclared) <- null | step: ok {o:None,n:0} | compiled: ok {o:{_tag:"None"},n:0}
DIFF | T1 set Option <- NullOr @ Some+extra <- 2 | step: refused the next state is not a value of its Schema at o | compiled: refused {ok:false,why:{_tag:"Unreadable",stage:"State",at:[{_tag:"Field",name:"o"}],kind:"an object of a kind no copy rebuilds"}}
DIFF | T1 set Option <- NullOr @ missing o <- 2 | step: ok {n:0,o:Some(2)} | compiled: ok {n:0,o:{_tag:"Some",value:2}}
DIFF | T1b untouched held @ o Some+extra | step: refused the next state is not a value of its Schema at o | compiled: refused {ok:false,why:{_tag:"Unreadable",stage:"State",at:[{_tag:"Field",name:"o"}],kind:"an object of a kind no copy rebuilds"}}
DIFF | T1b untouched held @ o bare 1 | step: refused the next state is not a value of its Schema at o | compiled: refused {ok:false,why:{_tag:"Invalid",origin:{_tag:"Write",target:["n"]},at:[{_tag:"Field",name:"o"}]}}
DIFF | T1b untouched held @ o Some(NaN) | step: ok {o:Some(NaN),n:5} | compiled: refused {ok:false,why:{_tag:"Unreadable",stage:"State",at:[{_tag:"Field",name:"o"}],kind:"an object of a kind no copy rebuilds"}}
DIFF | T1b untouched held @ extra state key | step: ok {o:None,n:5,z:"a\u0000"} | compiled: refused {ok:false,why:{_tag:"Unreadable",stage:"State",at:[{_tag:"Field",name:"o"}],kind:"an object of a kind no copy rebuilds"}}
DIFF | T2 set optional/UndefinedOr/optionalKey <- v @ <- null | step: refused the next state is not a value of its Schema at a | compiled: refused {ok:false,why:{_tag:"Invalid",origin:{_tag:"Write",target:["a"]},at:[{_tag:"Field",name:"a"}]}}
same | T2 set optional/UndefinedOr/optionalKey <- v @ <- 2 from missing | step: ok {u:2,a:2,k:2} | compiled: ok {u:2,a:2,k:2}
DIFF | T3 child write under absent ancestor @ all absent | step: refused "x.b" is under "x", which holds no value: write the whole value | compiled: refused {ok:false,why:{_tag:"Unreadable",stage:"State",at:[{_tag:"Field",name:"y"}],kind:"an object of a kind no copy rebuilds"}}
DIFF | T3 child write under absent ancestor @ all present | step: refused "y.b" is inside the Option at "y": write the whole value | compiled: refused {ok:false,why:{_tag:"Unreadable",stage:"State",at:[{_tag:"Field",name:"y"}],kind:"an object of a kind no copy rebuilds"}}
DIFF | T3 child write under absent ancestor @ x present y bare (undeclared) | step: refused "z.b" is under "z", which holds no value: write the whole value | compiled: refused {ok:false,why:{_tag:"Unwritable",target:["z","b"],detail:"is under \"z\", which holds no value: write the whole value"}}
DIFF | T3 child write under absent ancestor @ y Some+extra | step: refused the next state is not a value of its Schema at y | compiled: refused {ok:false,why:{_tag:"Unreadable",stage:"State",at:[{_tag:"Field",name:"y"}],kind:"an object of a kind no copy rebuilds"}}
same | T4 set Array <- input @ [1,2] | step: ok {xs:[1,2]} | compiled: ok {xs:[1,2]}
DIFF | T4 set Array <- input @ [hole,2] | step: refused the input is not a value of its Schema | compiled: refused {ok:false,why:{_tag:"Input"}}
same | T4 set Array <- input @ [-0] | step: ok {xs:[-0]} | compiled: ok {xs:[-0]}
same | T4 set Array <- input @ [NaN] | step: ok {xs:[NaN]} | compiled: ok {xs:[NaN]}
DIFF | T5 ok := a == b @ Some(NUL)+extra | step: refused the next state is not a value of its Schema at a | compiled: refused {ok:false,why:{_tag:"Unreadable",stage:"State",at:[{_tag:"Field",name:"a"}],kind:"an object of a kind no copy rebuilds"}}
DIFF | T5 ok := a == b @ Some('\uD800') vs Some('\uFFFD') | step: ok {a:Some("\ud800"),b:Some("�"),ok:true} | compiled: refused {ok:false,why:{_tag:"Unreadable",stage:"State",at:[{_tag:"Field",name:"a"}],kind:"an object of a kind no copy rebuilds"}}
DIFF | T5 ok := a == b @ non-enumerable | step: refused the next state is not a value of its Schema at a.* | compiled: refused {ok:false,why:{_tag:"Invalid",origin:{_tag:"Selection",place:[]},at:[{_tag:"Field",name:"a"},{_tag:"Key",key:"h"}]}}
DIFF | T5 ok := a == b @ Map | step: ok {a:Map{},b:Map{},ok:true} | compiled: ok {a:Map{},b:Map{},ok:false}
DIFF | T5 ok := a == b @ None vs null | step: ok {a:None,b:null,ok:true} | compiled: refused {ok:false,why:{_tag:"Unreadable",stage:"State",at:[{_tag:"Field",name:"a"}],kind:"an object of a kind no copy rebuilds"}}
```

### Probe 4 (`zz-xr-4`): `Transition.step` (Effect `Option`) vs `Compile.transition` (the same values in the plain held form)

`same`/`DIFF` compares outcome (ok with its state, or refused); refusal wording differs by design between the two (a message vs a `Why`).

```
same | T1 set Option <- NullOr @ None <- 1 | step: ok {n:0,o:Some(1)} | compiled: ok {n:0,o:Some(1)}
same | T1 set Option <- NullOr @ Some(1) <- null | step: ok {n:0,o:None} | compiled: ok {n:0,o:None}
same | T1 set Option <- NullOr @ bare 1 (undeclared) <- null | step: ok {n:0,o:None} | compiled: ok {n:0,o:None}
DIFF | T1 set Option <- NullOr @ Some+extra <- 2 | step: refused Refused: the next state is not a value of its Schema at o | compiled: ok {n:0,o:Some(2)}
same | T1 set Option <- NullOr @ missing o <- 2 | step: ok {n:0,o:Some(2)} | compiled: ok {n:0,o:Some(2)}
same | T1 set Option <- NullOr @ None <- -0 | step: ok {n:0,o:Some(0)} | compiled: ok {n:0,o:Some(0)}
same | T1 set Option <- NullOr @ None <- NaN | step: ok {n:0,o:Some(NaN)} | compiled: ok {n:0,o:Some(NaN)}
same | T1b untouched held @ o Some+extra | step: refused Refused: the next state is not a value of its Schema at o | compiled: refused {_tag:"Invalid",at:[{_tag:"Field",name:"o"}],origin:{_tag:"Write",target:["n"]}}
same | T1b untouched held @ o bare 1 | step: refused Refused: the next state is not a value of its Schema at o | compiled: refused {_tag:"Invalid",at:[{_tag:"Field",name:"o"}],origin:{_tag:"Write",target:["n"]}}
same | T1b untouched held @ o Some(NaN) | step: ok {n:5,o:Some(NaN)} | compiled: ok {n:5,o:Some(NaN)}
same | T1b untouched held @ o Some(-0) | step: ok {n:5,o:Some(-0)} | compiled: ok {n:5,o:Some(-0)}
same | T1b untouched held @ extra state key NUL | step: ok {n:5,o:None,z:"a\u0000"} | compiled: ok {n:5,o:None,z:"a\u0000"}
same | T1b untouched held @ n = -0 <- -0 | step: ok {n:0,o:None} | compiled: ok {n:0,o:None}
same | T3 child write x.b, x NullOr @ x null | step: refused Refused: "x.b" is under "x", which holds no value: write the whole value | compiled: refused {_tag:"Unwritable",detail:"is under \"x\", which holds no value: write the whole value",target:["x","b"]}
same | T3 child write x.b, x NullOr @ x None | step: refused Refused: "x.b" is inside the Option at "x": write the whole value | compiled: refused {_tag:"Invalid",at:[{_tag:"Field",name:"x"}],origin:{_tag:"Write",target:["x","b"]}}
same | T3 child write x.b, x NullOr @ x missing | step: refused Refused: "x.b" is under "x", which holds no value: write the whole value | compiled: refused {_tag:"Unwritable",detail:"is under \"x\", which holds no value: write the whole value",target:["x","b"]}
same | T3 child write x.b, x NullOr @ x undefined | step: refused Refused: "x.b" is under "x", which holds no value: write the whole value | compiled: refused {_tag:"Unwritable",detail:"is under \"x\", which holds no value: write the whole value",target:["x","b"]}
same | T3 child write x.b, x NullOr @ x present | step: ok {x:{b:1,c:0}} | compiled: ok {x:{b:1,c:0}}
same | T3 child write x.b, x NullOr @ x Some(present) | step: refused Refused: "x.b" is inside the Option at "x": write the whole value | compiled: refused {_tag:"Invalid",at:[{_tag:"Field",name:"x"}],origin:{_tag:"Write",target:["x","b"]}}
same | T3 child write x.b, x Option @ x null | step: refused Refused: "x.b" is under "x", which holds no value: write the whole value | compiled: refused {_tag:"Unwritable",detail:"is under \"x\", which holds no value: write the whole value",target:["x","b"]}
same | T3 child write x.b, x Option @ x None | step: refused Refused: "x.b" is inside the Option at "x": write the whole value | compiled: refused {_tag:"Unwritable",detail:"is inside the Option at \"x\": write the whole value",target:["x","b"]}
same | T3 child write x.b, x Option @ x missing | step: refused Refused: "x.b" is under "x", which holds no value: write the whole value | compiled: refused {_tag:"Unwritable",detail:"is under \"x\", which holds no value: write the whole value",target:["x","b"]}
same | T3 child write x.b, x Option @ x undefined | step: refused Refused: "x.b" is under "x", which holds no value: write the whole value | compiled: refused {_tag:"Unwritable",detail:"is under \"x\", which holds no value: write the whole value",target:["x","b"]}
same | T3 child write x.b, x Option @ x present | step: refused Refused: the next state is not a value of its Schema at x | compiled: refused {_tag:"Invalid",at:[{_tag:"Field",name:"x"}],origin:{_tag:"Write",target:["x","b"]}}
same | T3 child write x.b, x Option @ x Some(present) | step: refused Refused: "x.b" is inside the Option at "x": write the whole value | compiled: refused {_tag:"Unwritable",detail:"is inside the Option at \"x\": write the whole value",target:["x","b"]}
same | T3 child write x.b, x optional @ x null | step: refused Refused: "x.b" is under "x", which holds no value: write the whole value | compiled: refused {_tag:"Unwritable",detail:"is under \"x\", which holds no value: write the whole value",target:["x","b"]}
same | T3 child write x.b, x optional @ x None | step: refused Refused: "x.b" is inside the Option at "x": write the whole value | compiled: refused {_tag:"Invalid",at:[{_tag:"Field",name:"x"}],origin:{_tag:"Write",target:["x","b"]}}
same | T3 child write x.b, x optional @ x missing | step: refused Refused: "x.b" is under "x", which holds no value: write the whole value | compiled: refused {_tag:"Unwritable",detail:"is under \"x\", which holds no value: write the whole value",target:["x","b"]}
same | T3 child write x.b, x optional @ x undefined | step: refused Refused: "x.b" is under "x", which holds no value: write the whole value | compiled: refused {_tag:"Unwritable",detail:"is under \"x\", which holds no value: write the whole value",target:["x","b"]}
same | T3 child write x.b, x optional @ x present | step: ok {x:{b:1,c:0}} | compiled: ok {x:{b:1,c:0}}
same | T3 child write x.b, x optional @ x Some(present) | step: refused Refused: "x.b" is inside the Option at "x": write the whole value | compiled: refused {_tag:"Invalid",at:[{_tag:"Field",name:"x"}],origin:{_tag:"Write",target:["x","b"]}}
same | T3 child write x.b, x UndefinedOr @ x null | step: refused Refused: "x.b" is under "x", which holds no value: write the whole value | compiled: refused {_tag:"Unwritable",detail:"is under \"x\", which holds no value: write the whole value",target:["x","b"]}
same | T3 child write x.b, x UndefinedOr @ x None | step: refused Refused: "x.b" is inside the Option at "x": write the whole value | compiled: refused {_tag:"Invalid",at:[{_tag:"Field",name:"x"}],origin:{_tag:"Write",target:["x","b"]}}
same | T3 child write x.b, x UndefinedOr @ x missing | step: refused Refused: "x.b" is under "x", which holds no value: write the whole value | compiled: refused {_tag:"Unwritable",detail:"is under \"x\", which holds no value: write the whole value",target:["x","b"]}
same | T3 child write x.b, x UndefinedOr @ x undefined | step: refused Refused: "x.b" is under "x", which holds no value: write the whole value | compiled: refused {_tag:"Unwritable",detail:"is under \"x\", which holds no value: write the whole value",target:["x","b"]}
same | T3 child write x.b, x UndefinedOr @ x present | step: ok {x:{b:1,c:0}} | compiled: ok {x:{b:1,c:0}}
same | T3 child write x.b, x UndefinedOr @ x Some(present) | step: refused Refused: "x.b" is inside the Option at "x": write the whole value | compiled: refused {_tag:"Invalid",at:[{_tag:"Field",name:"x"}],origin:{_tag:"Write",target:["x","b"]}}
```

### Probe 5 (`zz-xr-5`): Match subjects, text and order operators, SQL equality, sets, at undeclared runtime shapes

Rows for `countDistinct`, `Sets.union` and `Sets.has` are `LowerUnsupportedError` at `Compile.expr` ("the fold countDistinct has no lowering", "the operator set.union / arr.has has no lowering"): named, documented, not findings, and they leave canonicalisation in those operators unreachable by this pair.

```
same | Match t {a,\uFFFD} @ "a" | eval: ok 1 | compiled: ok 1
same | Match t {a,\uFFFD} @ lone surrogate | eval: ok 2 | compiled: ok 2
same | Match t {a,\uFFFD} @ NUL | eval: refused unportable | compiled: refused unportable
DIFF | Match t {a,\uFFFD} @ Some("a") (undeclared) | eval: ok 1 | compiled: refused unmatched
DIFF | Match t {a,\uFFFD} @ None (undeclared) | eval: ok null | compiled: refused unmatched
same | Match t {a,\uFFFD} @ missing | eval: ok null | compiled: ok null
same | Str.len(t) @ "a" | eval: ok 1 | compiled: ok 1
same | Str.len(t) @ lone surrogate | eval: ok 1 | compiled: ok 1
same | Str.len(t) @ NUL | eval: refused unportable | compiled: refused unportable
DIFF | Str.len(t) @ Some("a") (undeclared) | eval: ok 1 | compiled: refused ill-typed
DIFF | Str.len(t) @ None (undeclared) | eval: ok null | compiled: refused ill-typed
same | Str.len(t) @ missing | eval: ok null | compiled: ok null
same | Str.lt(t,"b") @ "a" | eval: ok true | compiled: ok true
same | Str.lt(t,"b") @ lone surrogate | eval: ok false | compiled: ok false
same | Str.lt(t,"b") @ NUL | eval: refused unportable | compiled: refused unportable
DIFF | Str.lt(t,"b") @ Some("a") (undeclared) | eval: ok true | compiled: refused ill-typed
DIFF | Str.lt(t,"b") @ None (undeclared) | eval: ok null | compiled: refused ill-typed
same | Str.lt(t,"b") @ missing | eval: ok null | compiled: ok null
same | Eq.equals(t,"a") @ "a" | eval: ok true | compiled: ok true
same | Eq.equals(t,"a") @ lone surrogate | eval: ok false | compiled: ok false
same | Eq.equals(t,"a") @ NUL | eval: refused unportable | compiled: refused unportable
DIFF | Eq.equals(t,"a") @ Some("a") (undeclared) | eval: ok true | compiled: ok false
DIFF | Eq.equals(t,"a") @ None (undeclared) | eval: ok null | compiled: ok false
same | Eq.equals(t,"a") @ missing | eval: ok null | compiled: ok null
same | Eq.among(t,["a"]) @ "a" | eval: ok true | compiled: ok true
same | Eq.among(t,["a"]) @ lone surrogate | eval: ok false | compiled: ok false
same | Eq.among(t,["a"]) @ NUL | eval: refused unportable | compiled: refused unportable
DIFF | Eq.among(t,["a"]) @ Some("a") (undeclared) | eval: ok true | compiled: ok false
DIFF | Eq.among(t,["a"]) @ None (undeclared) | eval: ok null | compiled: ok false
same | Eq.among(t,["a"]) @ missing | eval: ok null | compiled: ok null
```

### Probe 6 (`zz-xr-6`): read-once (rule 35), a getter whose second reading differs and a proxy list

```
getter | Eq.is(a,a) | eval: ok false reads=2 | compiled: ok false reads=2
getter | a+a | eval: ok 3 reads=2 | compiled: ok 3 reads=2
getter | when(a>0, a, b) | eval: ok 2 reads=2 | compiled: ok 2 reads=2
proxy list | count(xs, x in xs) | eval: ok 3 {"get":45,"has":14,"ownKeys":0,"desc":5} | compiled: ok 3 {"get":41,"has":0,"ownKeys":0,"desc":6}
getter state | b := a+a | step: refused the next state is not a value of its Schema at a reads=0 | compiled: refused {"_tag":"Invalid","origin":{"_tag":"Selection","place":[]},"at":[{"_tag":"Field","name":"a"}]} reads=0
```

### Probe 7 (`zz-xr-7`): Option shapes at an `Option` place, through all four entry points

```
P7 | plain Some | expr eval: refused ill-typed | expr compiled: ok 2 | step: refused the next state is not a value of its Schema at n | compiled step: ok {"o":{"_tag":"Some","value":1},"n":1}
P7 | plain None | expr eval: refused ill-typed | expr compiled: ok 1 | step: refused the next state is not a value of its Schema at n | compiled step: ok {"o":{"_tag":"None"},"n":0}
P7 | JSON Some with _id | expr eval: refused ill-typed | expr compiled: ok 2 | step: refused the next state is not a value of its Schema at n | compiled step: refused {"_tag":"Invalid","origin":{"_tag":"Write","target":["n"]},"at":[{"_tag":"Field","name":"o"}]}
P7 | JSON None with _id | expr eval: refused ill-typed | expr compiled: ok 1 | step: refused the next state is not a value of its Schema at n | compiled step: ok {"o":{"_id":"Option","_tag":"None"},"n":0}
P7 | plain Some + extra | expr eval: refused ill-typed | expr compiled: refused ill-typed | step: refused the next state is not a value of its Schema at n | compiled step: refused {"_tag":"Invalid","origin":{"_tag":"Write","target":["n"]},"at":[{"_tag":"Field","name":"n"}]}
P7 | plain Some, value missing | expr eval: refused ill-typed | expr compiled: refused ill-typed | step: refused the next state is not a value of its Schema at n | compiled step: refused {"_tag":"Invalid","origin":{"_tag":"Write","target":["n"]},"at":[{"_tag":"Field","name":"n"}]}
P7 | Effect Some | expr eval: ok 2 | expr compiled: ok 2 | step: ok {"o":{"_id":"Option","_tag":"Some","value":1},"n":1} | compiled step: refused {"_tag":"Unreadable","stage":"State","at":[{"_tag":"Field","name":"o"}],"kind":"an object of a kind no copy rebuilds"}
P7 | Effect Some + extra | expr eval: ok 2 | expr compiled: refused ill-typed | step: refused the next state is not a value of its Schema at o | compiled step: refused {"_tag":"Unreadable","stage":"State","at":[{"_tag":"Field","name":"o"}],"kind":"an object of a kind no copy rebuilds"}
P7 | {value:1} no tag | expr eval: refused ill-typed | expr compiled: refused ill-typed | step: refused the next state is not a value of its Schema at n | compiled step: refused {"_tag":"Invalid","origin":{"_tag":"Write","target":["n"]},"at":[{"_tag":"Field","name":"n"}]}
```

## Findings

Severity follows the brief: High = a wrong answer or a skipped check (the compiled reader answers where evaluation refuses, or gives another value); Medium = a refusal without its name, or an unbounded read; Low = the rest. Every probe line quoted below is in the log above and its source is in the appendix.

### H1. An Effect `Option` with an extra own key (or an accessor `value`) skips the compiled NUL/NaN screen and reads as the Option object

- **Probe.** `zz-xr-1`: `Eq.is(a, b)` over `Schema.Any` with `a = Object.assign(Option.some('a\u0000b'), { extra: 1 })` → eval `refused unportable`, compiled `ok true` (vs itself) / `ok false` (vs `Some('x')`); `Option.some(NaN)` + extra → eval `non-finite`, compiled `ok false`; a `Some` whose `value` is a getter returning NUL text → eval `unportable`, compiled `ok false`; `Eq.in(1, [Some(NUL)+extra])` → eval `unportable`, compiled `ok false`. `zz-xr-2`: path `o` at `Schema.Option(Schema.Number)` holding `Some(1)+extra` → eval `ok 1`, compiled `ok {Option object}`; `o + 1` → eval `ok 2`, compiled `refused ill-typed`.
- **Cause.** `loweredOption.heldBy` (`loweredOption.ts:20`, today's `6542a0bc9`) answers `undefined` unless `value` is the only own key and a data property; `loweredBase.holdsNul` and `equalityRefusal` (`loweredBase.ts:352`, `:382`) then treat the `Some` as a `None` and screen nothing. The emitted `isOpt` helper (`compileScope.ts:97`) counts own keys the same way, so the path read does not unwrap. Evaluation recognises it with Effect's `Option.isOption`/`isSome` and reads `.value` (`nodeText.ts:364`, `:397`).
- **Breaks.** Rule 1 (an answer where the reference refuses; the screen is a skipped check), rule 3 (the refusal decides before null/false), rule 32 (one concept, Option recognition, answered differently by the two readers). `6542a0bc9` made the *lowered* side's three recognisers one, but the one it kept disagrees with the reference's.
- **Class.** Option recognition (row 267 H, "a value `Schema.is` admits whose runtime shape its Schema does not declare": `Schema.Any` admits it). Same fault could live wherever `heldBy`/`isOpt` are read: `loweredCopy.ts:168`, `loweredObservedTable.ts:168-199`.

### H2. Equality inside an Effect `Option` skips text identity on the compiled side, so the compiled answer depends on the form the value arrives in

- **Probe.** `zz-xr-1`: `Eq.is(Some('\uD800'), Some('�'))` → eval `ok true`, compiled `ok false`. `zz-xr-4` T5: the same values as plain held Options through `Compile.transition` → `ok true`, agreeing with `Transition.step`. So `Compile.expr` with an Effect `Some` and `Compile.transition` with a plain one give opposite answers for one logical value.
- **Cause.** `loweredBase.same` hands any value with Effect's `Equal` method to that method (`loweredBase.ts:458-461`), which compares the payload text unnormalised; evaluation's `sameValue` (`ops/eq.ts:18`) maps both sides through `Node.textIdentity` first, which rebuilds the `Some` with well-formed text (`nodeText.ts:289-297`).
- **Breaks.** Rule 1; rule 32 (two equality kernels: row 267 C decided the one `same`/`equalityRefusal` "called by `evalNode`, the compiled reader…" and that is not yet true, see the census). The same gap applies to any other Effect `Equal` value holding text (`Data` structs, `HashSet`), not probed.
- **Class.** Equality/canonicalisation (`#788`, `#789`, `#819` class).

### H3. Equality over values outside plain data gives opposite booleans: `Map`, typed arrays, class instances, symbol keys, non-enumerable keys

- **Probe.** `zz-xr-1`, `Eq.is` over `Schema.Any`: `Map{a:1}` vs `Map{a:1}` eval `true`, compiled `false`; `Uint8Array[1]` twice eval `true`, compiled `false`; `new P(1)` twice eval `true`, compiled `false`; `new P(1)` vs `{x:1}` eval `true`, compiled `false`; `{x:1,[Symbol]:2}` vs `{x:1}` eval `false`, compiled `true`; a record with a non-enumerable key (holding `2`, `NaN` or NUL text) vs `{x:1}` eval `false`, compiled `true`. `zz-xr-4` T5: `Map` and the symbol-key case repeat through `Compile.transition` vs `Transition.step` (the step copies a `Map`; it refuses a class instance by name, as the compiled step does).
- **Cause.** Evaluation compares with Effect's `Equal.equals` (structural over `Map`, typed arrays, class instances, and all own keys); `loweredBase.same` compares plain records by `Object.keys` (`platform.ts:31` `ownNames`) and anything else not plain as unequal (`loweredBase.ts:462`).
- **Also inside evaluation.** Evaluation's own NaN/NUL screen walks `Object.keys` (`nodeText.ts:408-410`) while its equality sees non-enumerable and symbol keys: a record with a hidden `NaN` is compared (and found unequal) without the `non-finite` refusal the same `NaN` in an enumerable key gets. Two answers to "which keys does equality read" inside the reference.
- **Breaks.** Rule 1; rule 32. Admitted wherever a Schema place is `Any`/`Unknown`, or a `Schema.declare` admits a `Map`.
- **Class.** Equality/canonicalisation; row 267 C ("a record reads as its declared fields") would remove the key cases but not `Map` or class instances.

### H4. At a place whose Schema does not declare an `Option`, evaluation unwraps an Effect `Option` by its runtime shape and the compiled reader does not, so they answer different values

- **Probe.** `zz-xr-1` (`Schema.Any`, top level): `Option.none()` vs `null` eval `true`, compiled `false`; `Option.some(1)` vs `1` eval `true`, compiled `false` (also through steps, `zz-xr-4` T5). `zz-xr-2`: `Opt.isNone(r)` at `Schema.Struct({})` holding `Option.none()` eval `true`, compiled `false`; `a.b` at `Schema.optional(Struct)` holding `Option.some({b:1})` eval `1`, compiled `null`. `zz-xr-5` (`Schema.String` place): `Eq.equals(t,'a')` at `Some('a')` eval `true`, compiled `false`; at `None` eval `null`, compiled `false`; `Eq.among` the same.
- **Cause.** Evaluation's `readSegments` → `readHeld` → `readable` unwraps any `Option.isOption` value at every segment and leaf (`ops/eval.ts:46`, `nodeText.ts:237`, the runtime-driven kernel row 267 A names). The compiled reader unwraps only at the segments the Schema declares `Option` (`compileNode.ts:515-521`), then compares the Option object as a value.
- **Breaks.** Rule 1 (different values); rule 30 (one held-value boundary, "none unwraps by a value's runtime shape where its Schema is present") is broken by the **reference**, and the compiled reader answers where rule 30 / row 267 B says both should refuse by name. Fix direction is row 267 A/B (both refuse), not making the compiled reader copy evaluation.
- **Class.** `#793` (runtime shape as authority; row 267 B). The refusal-side cases of the same class are M1 below.

### M1. Same class as H4, the compiled reader refuses without the representation's name where evaluation answers

`zz-xr-2`: `Arr.count`/`Arr.any` at `Schema.Array` holding `Option.none()` / `Option.some([1])` → eval `ok null` / `ok 1`, compiled `refused ill-typed`. `zz-xr-5`: `Str.len`, `Str.lt` at a `String` place holding `Some('a')`/`None` → eval answers, compiled `ill-typed`; `Expr.match` → compiled `refused unmatched`; `Ord.lt(a, 2)` at `Any` holding `Some(1)` → eval `true`, compiled `ill-typed`, holding `Some(NaN)` → eval `non-finite`, compiled `ill-typed` (the reason differs too). Rule 1 permits a refusal, but row 267 B asks for a refusal that names the shape mismatch; `ill-typed`/`unmatched` do not. Medium.

### M2. `Compile.transition` refuses every Effect `Option` in its state, which its own input type admits

`zz-xr-3`/`zz-xr-7`: a state `{ o: Option.some(1), n: 0 }` → `Transition.step` `ok`, `Compile.transition` `refused Unreadable … "an object of a kind no copy rebuilds"` (`loweredCopy.ts:165-171`, deliberate: "a page holds a plain one"). But `Compile.Held` maps an `Option` to `PlainOption`, whose doc says "An Effect `Option<A>` is assignable to it as well" (`compileHeld.ts:11-14`), so the call type-checks; and `Compile.expr` reads the same Effect `Option` correctly. A value the type accepts and the runtime refuses, and two compiled entry points disagreeing on the input form. The refusal is named, so Medium; the fix is in the type (or the copy), not the reference.

### M3. The compiled side has several plain-Option recognisers that disagree with each other

`zz-xr-7`, `Schema.Option(Number)` place: `{_id:'Option', _tag:'Some', value:1}` → `Compile.expr` reads `1` (`isOpt` allows an `_id` key, `compileScope.ts:103-120`), `Compile.transition` refuses `Invalid at o` (the check's `plainOption` takes exactly `_tag` and `value`, `loweredPlaces.ts:40-60`); yet `{_id:'Option', _tag:'None'}` is kept by the step as valid state. Recognisers found (census below): `isOpt` emitted helper, `loweredPlaces.plainOption`, `loweredRows.isPlainOpt`, `loweredObservedTable.isPlainOption`/`isJsonEffectOption`, plus `loweredOption.isEffectOption`. Rule 32. Medium (a refusal of a shape its sibling reader answers; no wrong value found).

### M4. Neither expression reader reads a caller value once (rule 35)

`zz-xr-6`: with a field getter whose second reading differs, `Eq.is(a, a)` → `ok false` from **both** readers (equality not reflexive), `a + a` → `3` from both, `when(a > 0, a, b)` reads twice in both; a proxied 3-element list under `Arr.count(xs, x => Eq.in(x, xs))` takes 45 traps in evaluation and 41 in the compiled reader. Steps are fine: both refuse a getter in state without running it (`reads=0`). Not a disagreement between the pair, but both `Expr.evalResult` and `Compile.expr` answer from an uncopied caller value, which rule 35 calls a defect unless census-listed. Medium (unbounded read).

### L1. Refusal reasons that differ where both refuse

`Ord.lt` over `Some(NaN)` (M1). `zz-xr-4` T5 `Some(NUL)+extra` (Effect for the step, plain for the compiled step): the step refuses the state against its Schema, the compiled step refuses `unportable` in `eq.is` (forms differ by contract, so the order is not comparable). Low.

### Not findings (checked and agreeing)

- Absent ancestors of every absence form under a child write (`NullOr`, `Option`, `optional`, `UndefinedOr`; null, `None`, missing, `undefined`): `zz-xr-4` T3, outcomes agree (the `Why` tag differs: `Unwritable` vs `Invalid` where the ancestor's held form contradicts its Schema).
- Whole writes of null under each absence form (`zz-xr-4` T6), Option writes from a nullable input including `-0` and `NaN` (T1), untouched held places (T1b).
- Collections: `Set` at an `Array` place, holes, an array-like, `[-0]`, `[NaN]`, safe-range ends, a partial list under `Option` (`zz-xr-2` D, F); a row expression reading the list it folds (`Arr.any(xs, x => Eq.in(x, xs))`, `zz-xr-2` E; step T7).
- Text: NUL under a null condition and in an untaken branch, lone surrogates in `Str.len`, `Str.contains`, `Eq.is`, `Str.lt`, `Match` (`zz-xr-2` I, `zz-xr-5`).
- Names the target uses: `value`, `constructor`, `toString`, a dotted field beside the nested one (`zz-xr-2` H).
- Records with undeclared keys under `Struct` places compared (`zz-xr-2` G): both compare the extra keys (neither reads "the declared fields only" as row 267 C decides, but they agree).
- `Arr.sum`, `Arr.countDistinct`, `Sets.union`, `Sets.has`: `Compile.expr` throws `LowerUnsupportedError` at compile time, named; so canonicalisation in those operators is unreachable through this pair.

## Census (rule 36), with the searches

Run in `packages/metakit` at `a819b27f7`.

**Equality and canonicalisation.** `grep -rln "Equal\.equals" src` → 16 files: `keptDelta`, `keptGroup`, `keptOperators`, `keptSort`, `keyedList`, `migrationAst`, `nodeKey`, `operationSchema`, `ops/eq`, `ops/sameAnswer`, `ops/traits`, `pairsOutcome`, `setHeld`, `writeHoldRun`, `writeHolds`, `writeHoldsOf`. `grep -rln "textIdentity(" src` → 10: `abstract/matches`, `abstract/opsDecide`, `fnGuardPlan`, `ops/eq`, `ops/eval`, `ops/traits`, `setHeld`, `transitionWrites`, `writeHolds`, `writeHoldsCodec`. Lowered `same` users (`grep -ln "\bsame\b"` over importers of `./loweredBase.js`): `loweredCopy`, `loweredOps`, `loweredPlaces`, `loweredWritten`, `loweredWrittenCheck`. Set canonicalisation: `grep -rn "const canonicalSet\w* ="` → `loweredBase.ts:324` (`canonicalSet`) and `nodeText.ts:215` (`canonicalSetFrom`). **Two implementations** for the pair: evaluation's `ops/eq.ts` `sameValue` (`textIdentity` + Effect `Equal.equals`) and the compiled `loweredBase.same`/`canonicalSet`. Row 267 C names one kernel (`loweredBase.same`) "called by `evalNode`"; `grep -rn "loweredBase" src/ops` finds no importer, so the decision is not yet built. H2 and H3 are its consequences.

**Absence read.** Definitions: `grep -rn "export const \(readHeld\|readHeldValue\|readSegments\|absenceOf\|holdOptionAst\|unwrapSome\)\b"` → `nodeText.ts:237` `readHeld` (runtime-driven), `heldForms.ts:427` `readHeldValue` (declared form; callers: `domain/fixed.ts`, `heldForms.ts` only), `ops/eval.ts:46` `readSegments`, `pathSchema.ts:323` `holdOptionAst`, `absence.ts:41` `absenceOf` (57 files call it), `loweredObservedTable.ts:198` `unwrapSome`; plus `loweredBase.ts:485,498` `at`/`read` and the emitted `unwrapOpt` (`compileScope.ts:153`), `loweredRows.ts:291` `unwrapOpt`, and a local `readHeld` in `compileMigration.ts:96`. `grep -rln "readHeld("` → 22 files, evaluation's reader among them (`ops/eval`, `ops/arrAt`, `ops/arrOps`, `ops/recGet`, `ops/partial*`, `path`, the history and temporal modules). **Two implementations** for the pair: evaluation reads by runtime shape, the compiled reader by declared form. H4 and M1.

**Option recognition.** Evaluation side: `grep -rn "Option.isOption" src` → 30 sites across 22 files (`nodeText` ×5, `compileHeld`, `compileNode` ×3, `absence`, `nodeOps`, `heldForms`, `hostWire` ×4, `journal*`, `historyEncode`, `guardExplainRedact`, `conformanceValues`, `operationDerived`, `ops/folds`, `ops/foreignCall`). Lowered side: `grep -rn "isEffectOption\|heldBy\|carries("` → `loweredOption.ts` (the leaf `6542a0bc9` made), used by `loweredBase.ts:352,382`, `loweredCopy.ts:168`, `loweredObserved.ts:131,226`, `loweredObservedTable.ts:168-199,279,414`; plain-form recognisers: `compileScope.ts:97` `isOpt`, `loweredPlaces.ts:40` `plainOption`, `loweredRows.ts:265` `isPlainOpt`, `loweredObservedTable.ts:171,185` `isJsonEffectOption`, `isPlainOption`. **Two implementations** for an Effect `Option` (Effect's guard vs `isEffectOption`+`heldBy`), which disagree on a `Some` with an extra key or an accessor (H1); and **at least four** for the plain form inside the compiled side, which disagree on an `_id` key (M3).

**Text NUL screening.** Definitions: `grep -rn "const \(holdsNul\|hasNul\|valueHoldsNul\|equalityRefusal\|refusedForEquality\|refusedForSet\|screenEquality\)\b"` → `nodeText.ts:359,379,422,430` (evaluation), `loweredBase.ts:171,348,373,429` (compiled), plus `domain/text.ts:16` and `propertyChecks.ts:71` (scalar-only). `grep -rln "u0000'" src` → 27 files hold their own NUL test. **Two implementations** for the pair; they differ in Option descent (H1) and agree on `Object.keys` (both miss non-enumerable and symbol keys, H3).

**What reads each caller value, how often (rule 35).** `Expr.evalResult` and `Compile.expr` read the caller's environment in place, once per path occurrence (M4: two readings of a getter for `Eq.is(a, a)`; 41-45 proxy traps for a 3-element list folded against itself). `Transition.step` and `Compile.transition` copy state and input first (`stateCopy.ts`, `loweredCopy.ts`) and refuse an accessor without running it (`zz-xr-6`, `reads=0`). The census lists neither expression reader as reading by a copy or as safe to reread.

## What this review did not cover

- `Compile.machine` / `machineClient`, `Compile.migration`, the prepared path, `CompileOptions` variations.
- Keyed lists (`Keyed`, `KeyedTable`) in the compiled path, observed and written tables (`loweredObserved*`, `loweredWritten*`), compiled `find`/`keep`/`patch` (`#805`'s area) and `Rows` folds.
- Effect values other than `Option` (`DateTime`, `BigDecimal`, `Redacted`, `Data` structs, `HashSet`) beyond the two `Date` rows; cyclic values.
- Residualize-then-evaluate, `Abstract` and the judge (other pairs).
- A generated, seeded sweep: every probe here is a hand-drawn shape table, so the counts are not rule 24's per-shape counts. Shapes found here that the standing differential law (item 67 phase 0) should draw: an Effect `Some` with an extra own key or an accessor `value`; a `Map`, typed array or class instance at an `Any` place; non-enumerable and symbol keys; an Effect `Option` at a place that does not declare one; a JSON-encoded Option with `_id`; a getter whose readings differ.

## Appendix: probe sources

Each file was `packages/metakit/test/zz-xr-<n>.test.ts`, run from the repo root with `npx vitest run <file> --silent=false`; all were deleted after the run.

### zz-xr-1.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 1: equality and its refusal screen, eval vs compiled, on values in shapes the Schema (Any) admits.
import { Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import { Eq, Expr, Path } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const S = Schema.Struct({ a: Schema.Any, b: Schema.Any })
const p = Path.from(S)
const isGoal = Eq.is(p.a as Expr.Expr<{ a: unknown; b: unknown }, unknown>, p.b as Expr.Expr<{ a: unknown; b: unknown }, unknown>)
const inGoal = Eq.in(p.a as Expr.Expr<{ a: unknown; b: unknown }, unknown>, p.b as unknown as ReadonlyArray<unknown>)
const cIs = Compile.expr(isGoal)
const cIn = Compile.expr(inGoal)

const show = (r: unknown): string => {
  if (Result.isResult(r)) {
    return Result.isSuccess(r) ? `ok ${JSON.stringify(r.success)}` : `refused ${(r.failure as { reason: string }).reason}`
  }
  const c = r as { ok: boolean; value?: unknown; refusal?: { reason: string } }
  return c.ok ? `ok ${JSON.stringify(c.value)}` : `refused ${c.refusal!.reason}`
}

const run = (label: string, a: unknown, b: unknown, which: 'is' | 'in' = 'is') => {
  const env = { a, b }
  let ev: string
  let cp: string
  try { ev = show(Expr.evalResult(which === 'is' ? isGoal : inGoal, env)) } catch (e) { ev = `THREW ${String(e).slice(0, 80)}` }
  try { cp = show((which === 'is' ? cIs : cIn)(env)) } catch (e) { cp = `THREW ${String(e).slice(0, 80)}` }
  console.log(`${ev === cp ? 'same' : 'DIFF'} | ${label} | eval: ${ev} | compiled: ${cp}`)
}

const nonEnum = (base: object, key: string, value: unknown) => {
  Object.defineProperty(base, key, { value, enumerable: false, writable: true, configurable: true })
  return base
}

it('probe 1', () => {
  // Option recognition: a Some with an extra own key
  const someNulExtra = Object.assign(Option.some('a\u0000b'), { extra: 1 })
  run('Some(NUL) with extra own key vs same', someNulExtra, someNulExtra)
  run('Some(NUL) with extra own key vs Some(x)', someNulExtra, Option.some('x'))
  const someNaNExtra = Object.assign(Option.some(NaN), { extra: 1 })
  run('Some(NaN) with extra own key vs Some(1)', someNaNExtra, Option.some(1))
  // a Some whose value is an accessor
  const getterSome = Option.some('x') as unknown as Record<string, unknown>
  const g = Object.create(Object.getPrototypeOf(getterSome))
  Object.defineProperty(g, 'value', { get: () => 'a\u0000b', enumerable: true })
  run('Some with getter value(NUL) vs Some(x)', g, Option.some('x'))
  // non-enumerable keys
  run('record with non-enumerable NaN vs {x:1}', nonEnum({ x: 1 }, 'h', NaN), { x: 1 })
  run('record with non-enumerable key vs plain', nonEnum({ x: 1 }, 'h', 2), { x: 1 })
  run('record with non-enumerable NUL vs plain', nonEnum({ x: 1 }, 'h', 'a\u0000'), { x: 1 })
  // undefined-valued key vs missing key
  run('{x:1,y:undefined} vs {x:1}', { x: 1, y: undefined }, { x: 1 })
  run('{x:1,y:null} vs {x:1}', { x: 1, y: null }, { x: 1 })
  run('{x:undefined} vs {y:undefined}', { x: undefined }, { y: undefined })
  // -0 nested
  run('{x:-0} vs {x:0}', { x: -0 }, { x: 0 })
  run('[-0] vs [0]', [-0], [0])
  // lone surrogate in key and value
  run("{'\\uD800':1} vs {'\\uFFFD':1}", { '\uD800': 1 }, { '�': 1 })
  run("['\\uD800'] vs ['\\uFFFD']", ['\uD800'], ['�'])
  run("Some('\\uD800') vs Some('\\uFFFD')", Option.some('\uD800'), Option.some('�'))
  // NUL in a key
  run('{"a\\0":1} vs same', { 'a\u0000': 1 }, { 'a\u0000': 1 })
  // Sets, Maps, Dates
  run('Set{1,2} vs [1,2]', new Set([1, 2]), [1, 2])
  run('Set{2,1} vs Set{1,2}', new Set([2, 1]), new Set([1, 2]))
  run('{s:Set{1,2}} vs {s:[1,2]}', { s: new Set([1, 2]) }, { s: [1, 2] })
  run('Set{NaN} vs Set{}', new Set([NaN]), new Set())
  run('Set{-0,0} vs [0]', new Set([-0, 0]), [0])
  run('Map{a:1} vs Map{a:1}', new Map([['a', 1]]), new Map([['a', 1]]))
  run('Map{a:NaN} vs Map{}', new Map([['a', NaN]]), new Map())
  run('Date(0) vs Date(0)', new Date(0), new Date(0))
  run('Date(NaN) vs Date(NaN)', new Date(NaN), new Date(NaN))
  run('Uint8Array[1] vs Uint8Array[1]', new Uint8Array([1]), new Uint8Array([1]))
  // class instances
  class P { constructor(readonly x: number) {} }
  run('class P(1) vs class P(1)', new P(1), new P(1))
  run('class P(NaN) vs class P(1)', new P(NaN), new P(1))
  run('class P(1) vs {x:1}', new P(1), { x: 1 })
  // null prototype
  const np = Object.assign(Object.create(null), { x: 1 })
  const np2 = Object.assign(Object.create(null), { x: 1 })
  run('nullproto{x:1} vs nullproto{x:1}', np, np2)
  run('nullproto{x:1} vs {x:1}', np, { x: 1 })
  run('nullproto{x:NaN} vs {x:1}', Object.assign(Object.create(null), { x: NaN }), { x: 1 })
  // sparse arrays
  const sparse: Array<unknown> = []
  sparse.length = 1
  run('[hole] vs [null]', sparse, [null])
  run('[hole] vs [undefined]', sparse, [undefined])
  run('{x:[hole]} vs {x:[null]}', { x: sparse }, { x: [null] })
  // symbol keys
  run('{x:1,[sym]:2} vs {x:1}', { x: 1, [Symbol('s')]: 2 }, { x: 1 })
  // Option vs plain null at depth
  run('{x:None} vs {x:null}', { x: Option.none() }, { x: null })
  run('{x:Some(1)} vs {x:1}', { x: Option.some(1) }, { x: 1 })
  run('None vs null', Option.none(), null)
  run('Some(1) vs 1', Option.some(1), 1)
  // eq.in shapes
  run('in: 1 in [hole,1]', 1, [, 1], 'in')
  run('in: {x:-0} in [{x:0}]', { x: -0 }, [{ x: 0 }], 'in')
  run('in: 1 in Set{1}', 1, new Set([1]), 'in')
  run('in: null in [hole]', null, sparse, 'in')
  run('in: 1 in [{nonEnumNaN}]', 1, [nonEnum({}, 'h', NaN)], 'in')
  run('in: 1 in [Some(NUL)+extra]', 1, [someNulExtra], 'in')
})
```

### zz-xr-2.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 2: Schema-declared reads (absence forms, admitted-but-undeclared shapes, collections), eval vs compiled.
import { Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import { Arr, Eq, Expr, Num, Opt, Ord, Path, Str } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const show = (r: unknown): string => {
  if (Result.isResult(r)) {
    return Result.isSuccess(r)
      ? `ok ${JSON.stringify(r.success)}`
      : `refused ${(r.failure as { reason: string }).reason}`
  }
  const c = r as { ok: boolean; value?: unknown; refusal?: { reason: string } }
  return c.ok ? `ok ${JSON.stringify(c.value)}` : `refused ${c.refusal!.reason}`
}

const run = (label: string, goal: Expr.Expr<any, unknown>, envs: ReadonlyArray<[string, unknown]>) => {
  let compiled: ((env: unknown) => unknown) | undefined
  let compileError = ''
  try { compiled = Compile.expr(goal) as (env: unknown) => unknown } catch (e) { compileError = `COMPILE THREW ${String(e).slice(0, 100)}` }
  for (const [name, env] of envs) {
    let ev: string
    let cp: string
    try { ev = show(Expr.evalResult(goal, env as never)) } catch (e) { ev = `THREW ${String(e).slice(0, 80)}` }
    if (compiled === undefined) cp = compileError
    else try { cp = show(compiled(env)) } catch (e) { cp = `THREW ${String(e).slice(0, 80)}` }
    console.log(`${ev === cp ? 'same' : 'DIFF'} | ${label} @ ${name} | eval: ${ev} | compiled: ${cp}`)
  }
}

const someExtra = (v: unknown) => Object.assign(Option.some(v), { extra: 1 })

it('probe 2', () => {
  // A. Option place
  const A = Path.from(Schema.Struct({ o: Schema.Option(Schema.Number) }))
  const aEnvs: Array<[string, unknown]> = [
    ['None', { o: Option.none() }],
    ['Some(1)', { o: Option.some(1) }],
    ['bare 1', { o: 1 }],
    ['null', { o: null }],
    ['missing', {}],
    ['undefined', { o: undefined }],
    ['Some(1)+extra', { o: someExtra(1) }],
    ['Some(NaN)', { o: Option.some(NaN) }],
    ['Some(-0)', { o: Option.some(-0) }],
    ['Some(Some(1))', { o: Option.some(Option.some(1)) }],
    ['Some("x")', { o: Option.some('x') }],
  ]
  run('A path o', A.o, aEnvs)
  run('A isNone(o)', Opt.isNone(A.o), aEnvs)
  run('A o+1', Num.add(Opt.getOrElse(A.o, 0), 1), aEnvs)
  run('A Eq.is(o,o)', Eq.is(A.o, A.o), aEnvs)

  // B. Struct({}) place holding an Option
  const B = Path.from(Schema.Struct({ r: Schema.Struct({}) }))
  const bEnvs: Array<[string, unknown]> = [
    ['{}', { r: {} }],
    ['None', { r: Option.none() }],
    ['Some({})', { r: Option.some({}) }],
    ['{x:NaN} extra', { r: { x: NaN } }],
    ['{x:"a\\0"} extra', { r: { x: 'a\u0000' } }],
  ]
  run('B Eq.is(r,r)', Eq.is(B.r, B.r), bEnvs)
  run('B isNone(r)', Opt.isNone(B.r as never), bEnvs)

  // C. absent ancestors
  const Inner = Schema.Struct({ b: Schema.Number })
  const C1 = Path.from(Schema.Struct({ a: Schema.optional(Inner) }))
  run('C optional a.b', C1.a.b, [
    ['a missing', {}],
    ['a undefined', { a: undefined }],
    ['a {}', { a: {} }],
    ['a null (undeclared)', { a: null }],
    ['a None (undeclared)', { a: Option.none() }],
    ['a Some({b:1}) (undeclared)', { a: Option.some({ b: 1 }) }],
    ['a {b:1}', { a: { b: 1 } }],
  ])
  const C2 = Path.from(Schema.Struct({ a: Schema.NullOr(Inner) }))
  run('C NullOr a.b', C2.a.b, [
    ['a null', { a: null }],
    ['a missing (undeclared)', {}],
    ['a None (undeclared)', { a: Option.none() }],
    ['a {b:1}', { a: { b: 1 } }],
  ])
  const C3 = Path.from(Schema.Struct({ a: Schema.Option(Inner) }))
  run('C Option a.b', C3.a.b, [
    ['None', { a: Option.none() }],
    ['Some({b:1})', { a: Option.some({ b: 1 }) }],
    ['Some({}) partial', { a: Option.some({}) }],
    ['bare {b:1} (undeclared)', { a: { b: 1 } }],
    ['null (undeclared)', { a: null }],
    ['missing', {}],
  ])
  run('C Option isNone(a.b)', Opt.isNone(C3.a.b), [
    ['None', { a: Option.none() }],
    ['Some({}) partial', { a: Option.some({}) }],
    ['bare {b:1} (undeclared)', { a: { b: 1 } }],
  ])
  const C4 = Path.from(Schema.Struct({ a: Schema.UndefinedOr(Inner) }))
  run('C UndefinedOr a.b', C4.a.b, [
    ['undefined', { a: undefined }],
    ['missing (undeclared)', {}],
    ['null (undeclared)', { a: null }],
  ])
  // deep Option-of-Option-of-struct
  const C5 = Path.from(Schema.Struct({ a: Schema.Option(Schema.Struct({ c: Schema.Option(Inner) })) }))
  run('C Option.Option a.c.b', C5.a.c.b, [
    ['Some({c:None})', { a: Option.some({ c: Option.none() }) }],
    ['Some({c:Some({b:2})})', { a: Option.some({ c: Option.some({ b: 2 }) }) }],
    ['Some({}) partial', { a: Option.some({}) }],
    ['Some({c:{b:2}}) bare inner', { a: Option.some({ c: { b: 2 } }) }],
  ])

  // D. collections in another form than declared
  const D = Path.from(Schema.Struct({ xs: Schema.Array(Schema.Number) }))
  const sparse: Array<number> = [1]
  sparse[2] = 3
  const dEnvs: Array<[string, unknown]> = [
    ['[1,2]', { xs: [1, 2] }],
    ['Set{1,2}', { xs: new Set([1, 2]) }],
    ['[1,hole,3]', { xs: sparse }],
    ['arraylike', { xs: { 0: 1, length: 1 } }],
    ['[1,null]', { xs: [1, null] }],
    ['[NaN]', { xs: [NaN] }],
    ['[-0]', { xs: [-0] }],
    ['[MAX_SAFE, 1]', { xs: [Number.MAX_SAFE_INTEGER, 1] }],
    ['None', { xs: Option.none() }],
    ['Some([1])', { xs: Option.some([1]) }],
  ]
  run('D count', Arr.count(D.xs, () => true), dEnvs)
  run('D sum', Arr.sum(D.xs, x => x), dEnvs)
  run('D any >1', Arr.any(D.xs, x => Ord.gt(x, 1)), dEnvs)
  run('D Eq.is(xs,[1,2])', Eq.is(D.xs, Expr.lit([1, 2])), dEnvs)
  // row expression reading the list it folds
  run('E sum of count(xs)', Arr.sum(D.xs, () => Arr.count(D.xs, () => true)), dEnvs)
  run('E any x in xs', Arr.any(D.xs, x => Eq.in(x, D.xs)), dEnvs)

  // Option(Array) partial
  const F = Path.from(Schema.Struct({ xs: Schema.Option(Schema.Array(Schema.Number)) }))
  run('F count Option(Array)', Arr.count(F.xs, () => true), [
    ['None', { xs: Option.none() }],
    ['Some([1,2])', { xs: Option.some([1, 2]) }],
    ['Some([1,hole])', { xs: Option.some([1, , 2]) }],
    ['Some(Set{1})', { xs: Option.some(new Set([1])) }],
    ['bare [1]', { xs: [1] }],
  ])

  // G. struct records with undeclared keys compared
  const G = Path.from(Schema.Struct({ r: Schema.Struct({ x: Schema.Number }), s: Schema.Struct({ x: Schema.Number }) }))
  run('G Eq.is(r,s)', Eq.is(G.r, G.s), [
    ['equal', { r: { x: 1 }, s: { x: 1 } }],
    ['r extra key', { r: { x: 1, y: 2 }, s: { x: 1 } }],
    ['r extra NaN key', { r: { x: 1, y: NaN }, s: { x: 1 } }],
    ['r extra NUL key', { r: { x: 1, y: 'a\u0000' }, s: { x: 1 } }],
    ['r None', { r: Option.none(), s: { x: 1 } }],
  ])

  // H. names the target uses itself
  const H = Path.from(Schema.Struct({ value: Schema.Number, constructor: Schema.Number, 'a.b': Schema.Number, a: Schema.Struct({ b: Schema.Number }) }))
  run('H value+constructor', Num.add(H.value, H.constructor), [
    ['both', { value: 1, constructor: 2, 'a.b': 3, a: { b: 4 } }],
    ['constructor missing', { value: 1, 'a.b': 3, a: { b: 4 } }],
  ])
  run("H 'a.b' vs a.b", Num.sub(H['a.b'], H.a.b), [
    ['both', { value: 1, constructor: 2, 'a.b': 3, a: { b: 4 } }],
    ["'a.b' missing", { value: 1, constructor: 2, a: { b: 4 } }],
  ])
  const H2 = Path.from(Schema.Struct({ toString: Schema.NullOr(Schema.Number) }))
  run('H toString isNone', Opt.isNone(H2.toString), [
    ['missing', {}],
    ['null', { toString: null }],
  ])

  // I. NUL/surrogate text, in unread branches
  const I = Path.from(Schema.Struct({ s: Schema.String, c: Schema.NullOr(Schema.Boolean) }))
  const iEnvs: Array<[string, unknown]> = [
    ['NUL, c null', { s: 'a\u0000b', c: null }],
    ['NUL, c false', { s: 'a\u0000b', c: false }],
    ['lone surrogate, c true', { s: '\uD800', c: true }],
    ['ok, c true', { s: 'ab', c: true }],
  ]
  run('I when(c, len(s), 0)', Expr.when(I.c, { then: Str.len(I.s), else: Expr.lit(0) }), iEnvs)
  run('I contains(s, "\\uFFFD")', Str.contains(I.s, '�'), iEnvs)
  run('I Eq.is(s,"\\uFFFD")', Eq.is(I.s, '�'), iEnvs)
  run('I Ord.lt(s,"b")', Str.lt(I.s, 'b'), iEnvs)
  // safe range
  const N = Path.from(Schema.Struct({ n: Schema.Number }))
  run('N n+1', Num.add(N.n, 1), [
    ['MAX_SAFE', { n: Number.MAX_SAFE_INTEGER }],
    ['MAX_SAFE+2', { n: Number.MAX_SAFE_INTEGER + 2 }],
    ['-MAX_SAFE', { n: -Number.MAX_SAFE_INTEGER }],
    ['-0', { n: -0 }],
    ['NaN', { n: NaN }],
    ['Infinity', { n: Infinity }],
    ['string "1"', { n: '1' }],
  ])
  run('N n*-0 eq 0', Eq.is(Num.mul(N.n, -0), 0), [['1', { n: 1 }], ['-1', { n: -1 }]])
})
```

### zz-xr-3.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 3: Transition.step vs Compile.transition on held forms under writes.
import { Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import { Eq, Opt, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

export const exact = (v: unknown, seen = new Set<object>()): string => {
  if (v === undefined) return 'undefined'
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v)
  if (typeof v === 'string') return JSON.stringify(v)
  if (typeof v !== 'object' || v === null) return String(v)
  if (seen.has(v)) return '<cycle>'
  seen.add(v)
  if (Option.isOption(v)) {
    const extra = Reflect.ownKeys(v).filter(k => k !== 'value').map(String)
    return Option.isSome(v) ? `Some(${exact(v.value, seen)})${extra.length ? `+${extra.join(',')}` : ''}` : 'None'
  }
  if (v instanceof Set) return `Set{${[...v].map(x => exact(x, seen)).join(',')}}`
  if (Array.isArray(v)) {
    const out: Array<string> = []
    for (let i = 0; i < v.length; i++) out.push(i in v ? exact(v[i], seen) : '<hole>')
    return `[${out.join(',')}]`
  }
  const proto = Object.getPrototypeOf(v)
  const tag = proto === Object.prototype ? '' : proto === null ? 'nullproto' : (proto.constructor?.name ?? '?')
  const parts = Reflect.ownKeys(v).map(k => {
    const d = Object.getOwnPropertyDescriptor(v, k)!
    return `${d.enumerable ? '' : '~'}${String(k)}:${'value' in d ? exact(d.value, seen) : '<accessor>'}`
  })
  return `${tag}{${parts.join(',')}}`
}

const showStep = (r: unknown): string => {
  if (Result.isResult(r)) {
    if (Result.isFailure(r)) return `refused ${(r.failure as { reason?: string; _tag?: string }).reason ?? (r.failure as { _tag?: string })._tag}`
    const s = r.success as { state: unknown }
    return `ok ${exact(s.state)}`
  }
  const c = r as { ok: boolean; state?: unknown; refusal?: { reason: string } }
  return c.ok ? `ok ${exact(c.state)}` : `refused ${c.refusal?.reason ?? exact(c)}`
}

const run = (label: string, t: Transition.Transition<any, any, any, any>, cases: ReadonlyArray<[string, unknown, unknown]>) => {
  let compiled: ((s: unknown, i: unknown) => unknown) | undefined
  let err = ''
  try { compiled = Compile.transition(t) as never } catch (e) { err = `COMPILE THREW ${String(e).slice(0, 100)}` }
  for (const [name, state, input] of cases) {
    let ev: string
    let cp: string
    try { ev = showStep(Transition.step(t, state as never, input as never)) } catch (e) { ev = `THREW ${String(e).slice(0, 100)}` }
    if (compiled === undefined) cp = err
    else try { cp = showStep(compiled(state, input)) } catch (e) { cp = `THREW ${String(e).slice(0, 100)}` }
    console.log(`${ev === cp ? 'same' : 'DIFF'} | ${label} @ ${name} | step: ${ev} | compiled: ${cp}`)
  }
}

const someExtra = (v: unknown) => Object.assign(Option.some(v), { extra: 1 })

it('probe 3', () => {
  const NIn = Schema.Struct({ v: Schema.NullOr(Schema.Number) })
  // Option place written from a nullable input
  const T1 = Transition.make({
    state: Schema.Struct({ o: Schema.Option(Schema.Number), n: Schema.Number }),
    input: NIn,
    apply: ({ state, input }) => [Transition.set(state.o, input.v)],
  })
  run('T1 set Option <- NullOr', T1, [
    ['None <- 1', { o: Option.none(), n: 0 }, { v: 1 }],
    ['Some(1) <- null', { o: Option.some(1), n: 0 }, { v: null }],
    ['bare 1 (undeclared) <- null', { o: 1, n: 0 }, { v: null }],
    ['Some+extra <- 2', { o: someExtra(1), n: 0 }, { v: 2 }],
    ['missing o <- 2', { n: 0 }, { v: 2 }],
  ])
  // other fields held untouched: does the step keep held forms it does not write?
  const T1b = Transition.make({
    state: Schema.Struct({ o: Schema.Option(Schema.Number), n: Schema.Number }),
    input: NIn,
    apply: ({ state, input }) => [Transition.set(state.n, Opt.getOrElse(input.v, 0))],
  })
  run('T1b untouched held', T1b, [
    ['o Some+extra', { o: someExtra(1), n: 0 }, { v: 5 }],
    ['o bare 1', { o: 1, n: 0 }, { v: 5 }],
    ['o Some(NaN)', { o: Option.some(NaN), n: 0 }, { v: 5 }],
    ['extra state key', { o: Option.none(), n: 0, z: 'a\u0000' }, { v: 5 }],
  ])
  // optional and UndefinedOr places written null
  const T2 = Transition.make({
    state: Schema.Struct({ a: Schema.optional(Schema.Number), u: Schema.UndefinedOr(Schema.Number), k: Schema.optionalKey(Schema.Number) }),
    input: NIn,
    apply: ({ state, input }) => [Transition.set(state.a, input.v), Transition.set(state.u, input.v), Transition.set(state.k, input.v)],
  })
  run('T2 set optional/UndefinedOr/optionalKey <- v', T2, [
    ['<- null', { a: 1, u: 1, k: 1 }, { v: null }],
    ['<- 2 from missing', { u: undefined }, { v: 2 }],
  ])
  // child write beneath an absent ancestor
  const Inner = Schema.Struct({ b: Schema.Number, c: Schema.Number })
  const T3 = Transition.make({
    state: Schema.Struct({ x: Schema.NullOr(Inner), y: Schema.Option(Inner), z: Schema.optional(Inner) }),
    input: Schema.Struct({ v: Schema.Number }),
    apply: ({ state, input }) => [Transition.set(state.x.b, input.v), Transition.set(state.y.b, input.v), Transition.set(state.z.b, input.v)],
  })
  run('T3 child write under absent ancestor', T3, [
    ['all absent', { x: null, y: Option.none() }, { v: 1 }],
    ['all present', { x: { b: 0, c: 0 }, y: Option.some({ b: 0, c: 0 }), z: { b: 0, c: 0 } }, { v: 1 }],
    ['x present y bare (undeclared)', { x: { b: 0, c: 0 }, y: { b: 0, c: 0 } }, { v: 1 }],
    ['y Some+extra', { x: { b: 0, c: 0 }, y: someExtra({ b: 0, c: 0 }) }, { v: 1 }],
  ])
  // Array place written from an input that holds a Set / a hole
  const T4 = Transition.make({
    state: Schema.Struct({ xs: Schema.Array(Schema.Number) }),
    input: Schema.Struct({ ys: Schema.Array(Schema.Number) }),
    apply: ({ state, input }) => [Transition.set(state.xs, input.ys)],
  })
  const sparse: Array<number> = []
  sparse[1] = 2
  run('T4 set Array <- input', T4, [
    ['[1,2]', { xs: [] }, { ys: [1, 2] }],
    ['[hole,2]', { xs: [] }, { ys: sparse }],
    ['[-0]', { xs: [] }, { ys: [-0] }],
    ['[NaN]', { xs: [] }, { ys: [NaN] }],
  ])
  // a guard-like condition reading an admitted Option with extra key / non-enumerable state
  const T5 = Transition.make({
    state: Schema.Struct({ a: Schema.Any, b: Schema.Any, ok: Schema.Boolean }),
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.ok, Eq.is(state.a, state.b))],
  })
  const nonEnum = Object.defineProperty({ x: 1 }, 'h', { value: NaN, enumerable: false })
  run('T5 ok := a == b', T5, [
    ['Some(NUL)+extra', { a: someExtra('a\u0000'), b: Option.some('x'), ok: false }, {}],
    ["Some('\\uD800') vs Some('\\uFFFD')", { a: Option.some('\uD800'), b: Option.some('�'), ok: false }, {}],
    ['non-enumerable', { a: nonEnum, b: { x: 1 }, ok: false }, {}],
    ['Map', { a: new Map([[1, 1]]), b: new Map([[1, 1]]), ok: false }, {}],
    ['None vs null', { a: Option.none(), b: null, ok: false }, {}],
  ])
})
```

### zz-xr-4.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 4: Transition.step (Effect Options) vs Compile.transition (the plain held form), same cases as probe 3 plus more.
import { Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import { Arr, Eq, Expr, Opt, Ord, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const toPlain = (v: unknown): unknown => {
  if (Option.isOption(v)) {
    const extra = Object.fromEntries(Reflect.ownKeys(v).filter(k => k !== 'value' && typeof k === 'string').map(k => [k, (v as never)[k]]))
    return Option.isSome(v) ? { _tag: 'Some', value: toPlain(v.value), ...extra } : { _tag: 'None', ...extra }
  }
  if (Array.isArray(v)) {
    const out: Array<unknown> = new Array(v.length)
    for (let i = 0; i < v.length; i++) if (i in v) out[i] = toPlain(v[i])
    return out
  }
  if (v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const out: Record<string | symbol, unknown> = {}
    for (const k of Reflect.ownKeys(v)) {
      const d = Object.getOwnPropertyDescriptor(v, k)!
      Object.defineProperty(out, k, { ...d, value: 'value' in d ? toPlain(d.value) : undefined })
    }
    return out
  }
  return v
}

const exact = (v: unknown, seen = new Set<object>()): string => {
  if (v === undefined) return 'undefined'
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v)
  if (typeof v === 'string') return JSON.stringify(v)
  if (typeof v !== 'object' || v === null) return String(v)
  if (seen.has(v)) return '<cycle>'
  seen.add(v)
  const tagged = v as { _tag?: unknown; value?: unknown }
  const isPlainOpt = Object.getPrototypeOf(v) === Object.prototype && (tagged._tag === 'None' || tagged._tag === 'Some')
  if (Option.isOption(v) || isPlainOpt) {
    const extra = Reflect.ownKeys(v).filter(k => k !== 'value' && k !== '_tag').map(String)
    return tagged._tag === 'Some' ? `Some(${exact(tagged.value, seen)})${extra.length ? `+${extra.join(',')}` : ''}` : `None${extra.length ? `+${extra.join(',')}` : ''}`
  }
  if (v instanceof Set) return `Set{${[...v].map(x => exact(x, seen)).join(',')}}`
  if (v instanceof Map) return `Map{${[...v].map(([k, x]) => `${exact(k, seen)}=>${exact(x, seen)}`).join(',')}}`
  if (Array.isArray(v)) {
    const out: Array<string> = []
    for (let i = 0; i < v.length; i++) out.push(i in v ? exact(v[i], seen) : '<hole>')
    return `[${out.join(',')}]`
  }
  const proto = Object.getPrototypeOf(v)
  const tag = proto === Object.prototype ? '' : proto === null ? 'nullproto' : (proto.constructor?.name ?? '?')
  const parts = Reflect.ownKeys(v).sort((a, b) => String(a).localeCompare(String(b))).map(k => {
    const d = Object.getOwnPropertyDescriptor(v, k)!
    return `${d.enumerable ? '' : '~'}${String(k)}:${'value' in d ? exact(d.value, seen) : '<accessor>'}`
  })
  return `${tag}{${parts.join(',')}}`
}

const showStep = (r: unknown): string => {
  if (Result.isResult(r)) {
    if (Result.isFailure(r)) {
      const f = r.failure as { message?: string; reason?: string; _tag?: string }
      return `refused ${f._tag ?? ''}: ${(f.message ?? f.reason ?? '').slice(0, 90)}`
    }
    return `ok ${exact((r.success as { state: unknown }).state)}`
  }
  const c = r as { ok: boolean; state?: unknown; why?: unknown; refusal?: unknown }
  return c.ok ? `ok ${exact(c.state)}` : `refused ${exact(c.why ?? c.refusal).slice(0, 160)}`
}

const outcome = (s: string) => (s.startsWith('ok') ? s : 'refused')

const run = (label: string, t: Transition.Transition<any, any, any, any>, cases: ReadonlyArray<[string, unknown, unknown]>) => {
  let compiled: ((s: unknown, i: unknown) => unknown) | undefined
  let err = ''
  try { compiled = Compile.transition(t) as never } catch (e) { err = `COMPILE THREW ${String(e).slice(0, 100)}` }
  for (const [name, state, input] of cases) {
    let ev: string
    let cp: string
    try { ev = showStep(Transition.step(t, state as never, input as never)) } catch (e) { ev = `THREW ${String(e).slice(0, 100)}` }
    if (compiled === undefined) cp = err
    else try { cp = showStep(compiled(toPlain(state), toPlain(input))) } catch (e) { cp = `THREW ${String(e).slice(0, 100)}` }
    console.log(`${outcome(ev) === outcome(cp) ? 'same' : 'DIFF'} | ${label} @ ${name} | step: ${ev} | compiled: ${cp}`)
  }
}

const someExtra = (v: unknown) => Object.assign(Option.some(v), { extra: 1 })

it('probe 4', () => {
  const NIn = Schema.Struct({ v: Schema.NullOr(Schema.Number) })
  const T1 = Transition.make({
    state: Schema.Struct({ o: Schema.Option(Schema.Number), n: Schema.Number }),
    input: NIn,
    apply: ({ state, input }) => [Transition.set(state.o, input.v)],
  })
  run('T1 set Option <- NullOr', T1, [
    ['None <- 1', { o: Option.none(), n: 0 }, { v: 1 }],
    ['Some(1) <- null', { o: Option.some(1), n: 0 }, { v: null }],
    ['bare 1 (undeclared) <- null', { o: 1, n: 0 }, { v: null }],
    ['Some+extra <- 2', { o: someExtra(1), n: 0 }, { v: 2 }],
    ['missing o <- 2', { n: 0 }, { v: 2 }],
    ['None <- -0', { o: Option.none(), n: 0 }, { v: -0 }],
    ['None <- NaN', { o: Option.none(), n: 0 }, { v: NaN }],
  ])
  const T1b = Transition.make({
    state: Schema.Struct({ o: Schema.Option(Schema.Number), n: Schema.Number }),
    input: NIn,
    apply: ({ state, input }) => [Transition.set(state.n, Opt.getOrElse(input.v, 0))],
  })
  run('T1b untouched held', T1b, [
    ['o Some+extra', { o: someExtra(1), n: 0 }, { v: 5 }],
    ['o bare 1', { o: 1, n: 0 }, { v: 5 }],
    ['o Some(NaN)', { o: Option.some(NaN), n: 0 }, { v: 5 }],
    ['o Some(-0)', { o: Option.some(-0), n: 0 }, { v: 5 }],
    ['extra state key NUL', { o: Option.none(), n: 0, z: 'a\u0000' }, { v: 5 }],
    ['n = -0 <- -0', { o: Option.none(), n: 0 }, { v: -0 }],
  ])
  const Inner = Schema.Struct({ b: Schema.Number, c: Schema.Number })
  for (const [name, field] of [
    ['NullOr', Schema.NullOr(Inner)],
    ['Option', Schema.Option(Inner)],
    ['optional', Schema.optional(Inner)],
    ['UndefinedOr', Schema.UndefinedOr(Inner)],
  ] as const) {
    const T3 = Transition.make({
      state: Schema.Struct({ x: field as Schema.Top }),
      input: Schema.Struct({ v: Schema.Number }),
      apply: ({ state, input }) => [Transition.set((state as any).x.b, input.v)],
    })
    run(`T3 child write x.b, x ${name}`, T3, [
      ['x null', { x: null }, { v: 1 }],
      ['x None', { x: Option.none() }, { v: 1 }],
      ['x missing', {}, { v: 1 }],
      ['x undefined', { x: undefined }, { v: 1 }],
      ['x present', { x: { b: 0, c: 0 } }, { v: 1 }],
      ['x Some(present)', { x: Option.some({ b: 0, c: 0 }) }, { v: 1 }],
    ])
  }
  // whole write of a struct under each absence form with null
  for (const [name, field] of [
    ['NullOr', Schema.NullOr(Inner)],
    ['Option', Schema.Option(Inner)],
    ['optional', Schema.optional(Inner)],
    ['optionalKey', Schema.optionalKey(Inner)],
    ['UndefinedOr', Schema.UndefinedOr(Inner)],
  ] as const) {
    const T6 = Transition.make({
      state: Schema.Struct({ x: field as Schema.Top, n: Schema.Number }),
      input: Schema.Struct({ v: Schema.NullOr(Schema.Number) }),
      apply: ({ state, input }) => [
        Transition.set((state as any).x, Expr.when(Opt.isNone(input.v), { then: Expr.lit(null), else: Expr.lit({ b: 1, c: 2 }) }) as never),
      ],
    })
    run(`T6 whole write x <- null|{b,c}, x ${name}`, T6, [
      ['present <- null', { x: { b: 0, c: 0 }, n: 0 }, { v: null }],
      ['present <- value', { x: { b: 0, c: 0 }, n: 0 }, { v: 1 }],
    ])
  }
  // Map / class equality inside a step
  const T5 = Transition.make({
    state: Schema.Struct({ a: Schema.Any, b: Schema.Any, ok: Schema.NullOr(Schema.Boolean) }),
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.ok, Eq.is(state.a, state.b))],
  })
  class P { constructor(readonly x: number) {} }
  run('T5 ok := a == b', T5, [
    ["Some('\\uD800') vs Some('\\uFFFD')", { a: Option.some('\uD800'), b: Option.some('�'), ok: false }, {}],
    ['Some(NUL)+extra vs Some(x)', { a: someExtra('a\u0000'), b: Option.some('x'), ok: false }, {}],
    ['Map', { a: new Map([[1, 1]]), b: new Map([[1, 1]]), ok: false }, {}],
    ['class', { a: new P(1), b: new P(1), ok: false }, {}],
    ['None vs null', { a: Option.none(), b: null, ok: false }, {}],
    ['Some(1) vs 1', { a: Option.some(1), b: 1, ok: false }, {}],
    ['symbol key', { a: { x: 1, [Symbol('s')]: 2 }, b: { x: 1 }, ok: false }, {}],
  ])
  // guard on a list the step folds and writes
  const T7 = Transition.make({
    state: Schema.Struct({ xs: Schema.Array(Schema.Number), n: Schema.Number }),
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, Arr.count(state.xs, x => Eq.in(x, state.xs)))],
  })
  run('T7 n := count(xs, x in xs)', T7, [
    ['[1,2]', { xs: [1, 2], n: 0 }, {}],
    ['[NaN]', { xs: [NaN], n: 0 }, {}],
    ['[-0,0]', { xs: [-0, 0], n: 0 }, {}],
    ['[]', { xs: [], n: 0 }, {}],
  ])
  // when-guard on a null condition with an awkward unread branch
  const T8 = Transition.make({
    state: Schema.Struct({ c: Schema.NullOr(Schema.Boolean), s: Schema.String, n: Schema.Number }),
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, Expr.when(state.c, { then: Expr.lit(1), else: Expr.lit(2) }) as never)],
  })
  run('T8 n := when(c,1,2)', T8, [
    ['c null, s NUL', { c: null, s: 'a\u0000', n: 0 }, {}],
    ['c true', { c: true, s: 'a', n: 0 }, {}],
  ])
  const T9 = Transition.make({
    state: Schema.Struct({ c: Schema.NullOr(Schema.Boolean), n: Schema.Number }),
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, Ord.gt(state.n, 0) as never)],
  })
  run('T9 ill-typed write n := bool', T9, [['n 1', { c: null, n: 1 }, {}]])
})
```

### zz-xr-5.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 5: Match subjects, countDistinct and set canonicalisation, SQL equality, orders, over values in undeclared runtime shapes.
import { Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import { Arr, Eq, Expr, Ord, Path, Sets, Str, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const exact = (v: unknown): string => {
  if (v === undefined) return 'undefined'
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v)
  if (typeof v === 'string') return JSON.stringify(v)
  if (Option.isOption(v)) return Option.isSome(v) ? `Some(${exact(v.value)})` : 'None'
  if (Array.isArray(v)) return `[${v.map(exact).join(',')}]`
  if (v !== null && typeof v === 'object') return `{${Object.entries(v).map(([k, x]) => `${k}:${exact(x)}`).join(',')}}`
  return String(v)
}
const show = (r: unknown): string => {
  if (Result.isResult(r)) return Result.isSuccess(r) ? `ok ${exact(r.success)}` : `refused ${(r.failure as { reason: string }).reason}`
  const c = r as { ok: boolean; value?: unknown; refusal?: { reason: string } }
  return c.ok ? `ok ${exact(c.value)}` : `refused ${c.refusal!.reason}`
}
const run = (label: string, goal: Expr.Expr<any, unknown>, envs: ReadonlyArray<[string, unknown]>) => {
  let compiled: ((env: unknown) => unknown) | undefined
  let err = ''
  try { compiled = Compile.expr(goal) as never } catch (e) { err = `COMPILE THREW ${String(e).slice(0, 100)}` }
  for (const [name, env] of envs) {
    let ev: string
    let cp: string
    try { ev = show(Expr.evalResult(goal, env as never)) } catch (e) { ev = `THREW ${String(e).slice(0, 80)}` }
    if (compiled === undefined) cp = err
    else try { cp = show(compiled(env)) } catch (e) { cp = `THREW ${String(e).slice(0, 80)}` }
    console.log(`${ev === cp ? 'same' : 'DIFF'} | ${label} @ ${name} | eval: ${ev} | compiled: ${cp}`)
  }
}

it('probe 5', () => {
  const M = Path.from(Schema.Struct({ t: Schema.String }))
  const mEnvs: Array<[string, unknown]> = [
    ['"a"', { t: 'a' }],
    ['lone surrogate', { t: '\uD800' }],
    ['NUL', { t: 'a\u0000' }],
    ['Some("a") (undeclared)', { t: Option.some('a') }],
    ['None (undeclared)', { t: Option.none() }],
    ['missing', {}],
  ]
  run('Match t {a,\\uFFFD}', Expr.match(M.t as never, { a: 1, '�': 2 } as never), mEnvs)
  run('Str.len(t)', Str.len(M.t), mEnvs)
  run('Str.lt(t,"b")', Str.lt(M.t, 'b'), mEnvs)
  run('Eq.equals(t,"a")', Eq.equals(M.t, 'a'), mEnvs)
  run('Eq.among(t,["a"])', Eq.among(M.t, ['a']), mEnvs)

  const A = Path.from(Schema.Struct({ xs: Schema.Array(Schema.Any) }))
  const aEnvs: Array<[string, unknown]> = [
    ['[1,1,2]', { xs: [1, 1, 2] }],
    ['[-0,0]', { xs: [-0, 0] }],
    ["['\\uD800','\\uFFFD']", { xs: ['\uD800', '�'] }],
    ['[Some(1),1]', { xs: [Option.some(1), 1] }],
    ['[None,null,1]', { xs: [Option.none(), null, 1] }],
    ['[{a:1},{a:1}]', { xs: [{ a: 1 }, { a: 1 }] }],
    ['[Some(\\uD800),Some(\\uFFFD)]', { xs: [Option.some('\uD800'), Option.some('�')] }],
    ['[Map,Map]', { xs: [new Map([[1, 1]]), new Map([[1, 1]])] }],
  ]
  run('countDistinct(xs, x=>x)', Arr.countDistinct(A.xs, x => x as never), aEnvs)
  run('Sets.union(xs,[])', Sets.union(A.xs as never, Expr.lit([]) as never) as never, aEnvs)
  run('Sets.has(xs, 1)', Sets.has(A.xs as never, 1 as never), aEnvs)
  run('Arr.any(xs, x == 1)', Arr.any(A.xs, x => Eq.is(x, 1)), aEnvs)

  const O = Path.from(Schema.Struct({ a: Schema.Any }))
  run('Ord.lt(a, 2)', Ord.lt(O.a as never, 2), [
    ['1', { a: 1 }],
    ['Some(1)', { a: Option.some(1) }],
    ['None', { a: Option.none() }],
    ['{x:1}', { a: { x: 1 } }],
    ['Some(NaN)', { a: Option.some(NaN) }],
    ['Some(1)+extra', { a: Object.assign(Option.some(1), { extra: 1 }) }],
  ])
  run('Str.len(a)', Str.len(O.a as never), [
    ['Some("ab")', { a: Option.some('ab') }],
    ['Some("ab")+extra', { a: Object.assign(Option.some('ab'), { extra: 1 }) }],
  ])

  // the step that refused Some+extra in T1 although the place is overwritten (probe 4)
  const T1 = Transition.make({
    state: Schema.Struct({ o: Schema.Option(Schema.Number), n: Schema.Number }),
    input: Schema.Struct({ v: Schema.NullOr(Schema.Number) }),
    apply: ({ state, input }) => [Transition.set(state.o, input.v)],
  })
  const someExtra = Object.assign(Option.some(1), { extra: 1 })
  for (const [name, o] of [
    ['Effect Some+extra', someExtra],
    ['plain Some+extra', { _tag: 'Some', value: 1, extra: 1 }],
    ['bare string (ill-typed)', 'x'],
  ] as const) {
    const st = Transition.step(T1, { o, n: 0 } as never, { v: 2 })
    let cp: unknown
    try { cp = Compile.transition(T1)({ o, n: 0 } as never, { v: 2 }) } catch (e) { cp = String(e) }
    console.log(`T1 overwrite @ ${name} | step: ${Result.isSuccess(st) ? `ok ${exact((st.success as { state: unknown }).state)}` : `refused ${(st.failure as { message?: string }).message}`} | compiled: ${JSON.stringify(cp)}`)
  }
})
```

### zz-xr-6.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 6: read-once (rule 35). How often each reader reads a caller value: a getter and a proxy counting reads.
import { Result, Schema } from 'effect'
import { it } from 'vitest'
import { Arr, Eq, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const counted = () => {
  const log = { get: 0, has: 0, ownKeys: 0, desc: 0 }
  let flip = 0
  const env = {}
  Object.defineProperty(env, 'a', { enumerable: true, configurable: true, get: () => { log.get++; flip++; return flip === 1 ? 1 : 2 } })
  Object.defineProperty(env, 'b', { enumerable: true, configurable: true, value: 1 })
  return { env, log }
}
const proxied = (target: object) => {
  const log = { get: 0, has: 0, ownKeys: 0, desc: 0 }
  const p = new Proxy(target, {
    get: (t, k, r) => { log.get++; return Reflect.get(t, k, r) },
    has: (t, k) => { log.has++; return Reflect.has(t, k) },
    ownKeys: t => { log.ownKeys++; return Reflect.ownKeys(t) },
    getOwnPropertyDescriptor: (t, k) => { log.desc++; return Reflect.getOwnPropertyDescriptor(t, k) },
  })
  return { p, log }
}
const show = (r: unknown): string => {
  if (Result.isResult(r)) return Result.isSuccess(r) ? `ok ${JSON.stringify(r.success)}` : `refused ${(r.failure as { reason?: string; message?: string }).reason ?? (r.failure as { message?: string }).message}`
  const c = r as { ok: boolean; value?: unknown; state?: unknown; refusal?: { reason: string }; why?: unknown }
  return c.ok ? `ok ${JSON.stringify(c.value ?? c.state)}` : `refused ${c.refusal?.reason ?? JSON.stringify(c.why)}`
}

it('probe 6', () => {
  const P = Path.from(Schema.Struct({ a: Schema.Number, b: Schema.Number }))
  const goals: Array<[string, Expr.Expr<any, unknown>]> = [
    ['Eq.is(a,a)', Eq.is(P.a, P.a)],
    ['a+a', Num.add(P.a, P.a)],
    ['when(a>0, a, b)', Expr.when(Ord.gt(P.a, 0), { then: P.a, else: P.b })],
  ]
  for (const [label, goal] of goals) {
    const e1 = counted()
    const ev = show(Expr.evalResult(goal, e1.env as never))
    const e2 = counted()
    const cp = show((Compile.expr(goal) as (x: unknown) => unknown)(e2.env))
    console.log(`getter | ${label} | eval: ${ev} reads=${e1.log.get} | compiled: ${cp} reads=${e2.log.get}`)
  }
  const L = Path.from(Schema.Struct({ xs: Schema.Array(Schema.Number) }))
  const fold = Arr.count(L.xs, x => Eq.in(x, L.xs))
  {
    const a = proxied([1, 2, 3])
    const ev = show(Expr.evalResult(fold, { xs: a.p } as never))
    const b = proxied([1, 2, 3])
    const cp = show((Compile.expr(fold) as (x: unknown) => unknown)({ xs: b.p }))
    console.log(`proxy list | count(xs, x in xs) | eval: ${ev} ${JSON.stringify(a.log)} | compiled: ${cp} ${JSON.stringify(b.log)}`)
  }
  // a step: does either reader run a getter in the state or input?
  const T = Transition.make({
    state: Schema.Struct({ a: Schema.Number, b: Schema.Number }),
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.b, Num.add(state.a, state.a))],
  })
  {
    const s1 = counted()
    const ev = show(Transition.step(T, s1.env as never, {}))
    const s2 = counted()
    const cp = show(Compile.transition(T)(s2.env as never, {}))
    console.log(`getter state | b := a+a | step: ${ev} reads=${s1.log.get} | compiled: ${cp} reads=${s2.log.get}`)
  }
})
```

### zz-xr-7.test.ts

```ts
// @vitest-environment node
// Cross-reader probe 7: the compiled side's several Option recognisers against each other and against eval, on JSON-ish Option shapes.
import { Option, Result, Schema } from 'effect'
import { it } from 'vitest'
import { Num, Opt, Path, Transition, Expr } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const show = (r: unknown): string => {
  if (Result.isResult(r)) return Result.isSuccess(r) ? `ok ${JSON.stringify((r.success as { state?: unknown }).state ?? r.success)}` : `refused ${((r.failure as { reason?: string; message?: string }).reason ?? (r.failure as { message?: string }).message ?? '').slice(0, 80)}`
  const c = r as { ok: boolean; value?: unknown; state?: unknown; refusal?: { reason: string }; why?: unknown }
  return c.ok ? `ok ${JSON.stringify(c.value === undefined ? c.state : c.value)}` : `refused ${c.refusal?.reason ?? JSON.stringify(c.why).slice(0, 120)}`
}

it('probe 7', () => {
  const S = Schema.Struct({ o: Schema.Option(Schema.Number), n: Schema.Number })
  const P = Path.from(S)
  const read = Num.add(Opt.getOrElse(P.o, 0), 1)
  const cRead = Compile.expr(read) as (x: unknown) => unknown
  const T = Transition.make({ state: S, input: Schema.Struct({}), apply: ({ state }) => [Transition.set(state.n, Opt.getOrElse(state.o, 0))] })
  const cT = Compile.transition(T) as (s: unknown, i: unknown) => unknown
  const shapes: Array<[string, unknown]> = [
    ['plain Some', { _tag: 'Some', value: 1 }],
    ['plain None', { _tag: 'None' }],
    ['JSON Some with _id', { _id: 'Option', _tag: 'Some', value: 1 }],
    ['JSON None with _id', { _id: 'Option', _tag: 'None' }],
    ['plain Some + extra', { _tag: 'Some', value: 1, extra: 1 }],
    ['plain Some, value missing', { _tag: 'Some' }],
    ['Effect Some', Option.some(1)],
    ['Effect Some + extra', Object.assign(Option.some(1), { extra: 1 })],
    ['{value:1} no tag', { value: 1 }],
  ]
  for (const [name, o] of shapes) {
    const env = { o, n: 0 }
    let ev = ''
    let cp = ''
    let st = ''
    let ct = ''
    try { ev = show(Expr.evalResult(read, env as never)) } catch (e) { ev = `THREW ${String(e).slice(0, 60)}` }
    try { cp = show(cRead(env)) } catch (e) { cp = `THREW ${String(e).slice(0, 60)}` }
    try { st = show(Transition.step(T, env as never, {})) } catch (e) { st = `THREW ${String(e).slice(0, 60)}` }
    try { ct = show(cT(env, {})) } catch (e) { ct = `THREW ${String(e).slice(0, 60)}` }
    console.log(`P7 | ${name} | expr eval: ${ev} | expr compiled: ${cp} | step: ${st} | compiled step: ${ct}`)
  }
})
```

