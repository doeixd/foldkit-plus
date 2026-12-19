// Written by `UPDATE_GOLDEN=1` (c7-golden.test.ts); read `golden.ts` before changing it.
import type { Golden } from './golden.js'

export const goldenHashes: Readonly<Record<string, Golden>> = {
  'schema Int': {
    hash: 'sha256:5dc82304629a3dad76b48cbdee23ec388a0b862615c21fbe560deecbe75ba9ed',
  },
  'schema String': {
    hash: 'sha256:0d02981495b00b6ab1302eaf05232024a1643d53ae5ed4a0dfac7d0e8aa1f3ad',
  },
  'schema Counter': {
    hash: 'sha256:01dc5c8260115b042f4b1c915a5a2fa03d84986314b03156a896af85dbbef97b',
  },
  'schema Account': {
    hash: 'sha256:56a053e5e057076e6ccc60b052290f51fe4ba0911ce94fd093a743e47d939040',
  },
  'schema Message': {
    hash: 'sha256:f9683a69c1068d08c11a7e9993705739c7e60bb722046a26690b34f94125c9db',
  },
  'schema Bounded': {
    hash: 'sha256:2c94a3dfe6650b184bc8b506a00035c5e6d30e84afff9638ca3e3b63a0b2961e',
  },
  'expr literal': {
    hash: 'sha256:1d5109e5330ea9fd581820302874c03acb264ae21aa01306b1cdf23f4f20c087',
  },
  'expr path': {
    hash: 'sha256:f6ec31a94f2c9a68f3233b82e8dacd1dba49c6e3cb1d40cc7d51ed64bac15a6e',
  },
  'expr arithmetic': {
    hash: 'sha256:cf0c3b2b25a9b5a35fc58a955c13bfa251ad88d08a7ee1f0b88ca55a795e69a1',
  },
  'expr conjunction': {
    hash: 'sha256:9c840bb2e1cd1cc9011a016355524e6f0a2b2c3a1890d93a25939b7ccacec55c',
  },
  'expr null and text': {
    hash: 'sha256:db80ed397e0ad32f7909962da36b76c16e3556b61f93c904e3427b553b91ac07',
  },
  'expr conditional': {
    hash: 'sha256:715a368b967d9d8d4e57ebe583ab192da0423c3efbcc22a9f7d412a8b0de171c',
  },
  'expr match': {
    hash: 'sha256:dd40f3db6a717d066c39eab6fecab16a6cecf3131a9b8809090afdf4d491c032',
  },
  'expr derived call': {
    hash: 'sha256:ac694fbb6a883e826aba9a4fc0f96a0b5b04bd3e38e32cc712eac4f0bd40f25a',
  },
  'expr nested derived call': {
    hash: 'sha256:eac891f9af5c22c925d13aca0bce42f1f27726996a79d615ac6f81db49d55e87',
  },
  'operation tax': {
    executable: 'sha256:9760a6d040e0e36cfb3f9aea39e64f337b710432d8eddcd61628a046777677e0',
    contract: 'sha256:a9cf78d99edb0d28419e47ee6d0227b5abb09834af2a6ef58268add5b76ce56f',
  },
  'operation total': {
    executable: 'sha256:94c228db0a96d0bc362c215a01dd9779f127837b70a48bb07841bf95ea8ce311',
    contract: 'sha256:a9e2ad629e44f09e310417d36316d85d7e340676a826535d5ec66d114acf6346',
  },
  'operation scale': {
    executable: 'sha256:9760a6d040e0e36cfb3f9aea39e64f337b710432d8eddcd61628a046777677e0',
    contract: 'sha256:59fd614d978d15247e4f6a1133643b9c33570616763c6d918aebff38c8407d65',
  },
  'operation headroom': {
    executable: 'sha256:0971c9eeac6503c2626e36379f529852dc79123d955f30f64a6891262572f170',
    contract: 'sha256:ad307304d7b18d88659fd3e6c2ea1ceea0be9e2b5b0e66313ec8d9663da99a97',
  },
  'fn clamp': {
    executable: 'sha256:6d124040a3715d0efb4823a15b2a69d21ea8c1f0cf67c8a91c42bc1575323eae',
    contract: 'sha256:ad9ea37195410b25bfeddf705de74044ed987d8f7343f17035a57d207415cb61',
  },
  'fn affine': {
    executable: 'sha256:18301d38ed900a403e264457168d9405e81de832b4d53bb0cfb3fdf575b0bdf4',
    contract: 'sha256:a07a17b973dbc8f804943456200c3bbcb89185378e28f88c7139058e81210797',
  },
  'fn greeting': {
    executable: 'sha256:5ca02b0fcd4f0a2b1355fc59beb0ac87f12b5941ee5fa734051c5e0b529bc7ee',
    contract: 'sha256:1de8756878b7eeb97519ea1d31cb855ed08a881d0832878ac6785fcfcf359ed0',
  },
  'fn via total': {
    executable: 'sha256:39ef6ac97e21c2b93f6a202eb086d4cd318291a4a2e21bc3ea1df8fb60a65709',
    contract: 'sha256:575380ad24e59d09c193257df840b3934d600b77db9abfee4abff4a715ba7e11',
  },
  'fn scale definition': {
    executable: 'sha256:4336cb8d3d7fb82fc958f1b9335f34ed006aff3fe4ce7c658c6d0f6b62473ed5',
    contract: 'sha256:7d698c8356ffe499defe66dfaa34f8ff3c611c7f23aa72f75c2044f5a1160e2f',
  },
  'transition bump': {
    executable: 'sha256:ca9be43f3e5929ce37bdf74f1f52be3e245d11d1c307066462e0b130a9e01e6d',
    contract: 'sha256:8c4a410d12c3234c4a9870b52c982a0a0eca54f1c5fe10afe4a322256a0bbfb1',
  },
  'transition bump grows': {
    executable: 'sha256:ca9be43f3e5929ce37bdf74f1f52be3e245d11d1c307066462e0b130a9e01e6d',
    contract: 'sha256:e727e673ffd1841193ac179bb16b1f76d99f0d1189ffdcd9a5557f9e05165ae8',
  },
  'transition reset': {
    executable: 'sha256:6e4716dbdd1a2cbccd7e43a1783aab346d857fd91041a8e95268ebe4736e9971',
    contract: 'sha256:4e9f3f89ed93962f1fe84cc4196a049425d1081af46953f71fc7b7ed3e7bdddd',
  },
  'transition taxed': {
    executable: 'sha256:4e5990c9308f56ecee30164ca67b5d3621a3a4845fb39c40ee48f7c63905ee84',
    contract: 'sha256:b53a0058c34100f7ffcadcad11470a1750fef4fa4a076d256d21d603c2f451f1',
  },
  'transition update': {
    executable: 'sha256:57f4cc8056a7f7bca085af41645317e98ece077333f8c4571375f118afa1d037',
    contract: 'sha256:a9f7f20d2f186a361a04c846ece1fdbaa65b9cc5c553d1b8c58ea37e93fd8fc2',
  },
  'transition freeze': {
    executable: 'sha256:5518ae5c1bcbd460c9bafe410afddf2b025d0de9eac65cddb7a98395e06984e3',
    contract: 'sha256:ac83fcc97026bd0a9394ebb8da1fbb266414719006cb8bcdee06e766ef8dd74d',
  },
  'transition deposit': {
    executable: 'sha256:7ab133303637e44f06aae693f994b1ce2c90db78f17f1a16353cf9144f938263',
    contract: 'sha256:c764f856bfeb8fb027ce09e9a962a8792d1afd39c4faa44e6d2dffd33e55d457',
  },
  'machine counter': {
    executable: 'sha256:012bba1dd27132bf24ee03f6cb225e09948c1bf65103c7dcb5dd497b6830a805',
    contract: 'sha256:b7365f9bab53383afc60ac40f83de8b1147a04595e328ff1f37e83e368d5fab2',
  },
  'machine counter started': {
    executable: 'sha256:012bba1dd27132bf24ee03f6cb225e09948c1bf65103c7dcb5dd497b6830a805',
    contract: 'sha256:ade3908cdcc18966461d93d83630944196eef26c777918406517ce2df4c4ee6e',
  },
  'machine ledger': {
    executable: 'sha256:d95aa720201dc07dec20a3aef13220e78d500c0c55a7d93705843c909b9cd721',
    contract: 'sha256:d67433fcf8adb02d5e4c980fe520182cef94147dc758a5b34234dbb78e5b4b96',
  },
  'machine board': {
    executable: 'sha256:d14efc113463cb7480ac063ebfea6f7e79271dd25e62981dd8d46dcc3f0b6de4',
    contract: 'sha256:98a77ea4864d05d931a6bb1368fbf477171b059dd6c0534c7a069f96f490f5a3',
  },
}
