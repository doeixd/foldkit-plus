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
    hash: 'sha256:e49a4cb3d903ff1f852617f6c04a7719b51fb436f542749cdec366b88471a7f5',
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
    executable: 'sha256:1ce83619b0ca5f5723d67023e2db0b0926558747cba86b36fae4f27b7098f8d0',
    contract: 'sha256:5a962ba409655231ff1f0225821c0962c26c04bd25fb76543bca584bf38ac68e',
  },
  'transition bump grows': {
    executable: 'sha256:1ce83619b0ca5f5723d67023e2db0b0926558747cba86b36fae4f27b7098f8d0',
    contract: 'sha256:9ddde40d1d0be71d52f3ffc15179730cd2f3e947de6df36c464a061698218312',
  },
  'transition reset': {
    executable: 'sha256:38c08f33d8582538f4828f0d2b0ad722ff4a6bad52c226900f30f1c33b0d0a6d',
    contract: 'sha256:b14293a273d627cc5f22cb4d6dadbd0f63ee8d5997539444c6a7b8ac34e08f84',
  },
  'transition taxed': {
    executable: 'sha256:d21ce56b2ed430a274146df599a66bf182650189d4bc34b7e3e32109400ca723',
    contract: 'sha256:4bf575d27e97a5f823f6d8cafec74718529ffd255ae189724b60991ce70b95a4',
  },
  'transition update': {
    executable: 'sha256:ab5a3653eac3edbdf045965aa3e2dd7eb8575a900449cf2ea81e078553b0c6ab',
    contract: 'sha256:97c8f0a2954211645106b13fbb9ff4ad5566b463465b726b9c16692270089221',
  },
  'transition freeze': {
    executable: 'sha256:0cb9d498e19fa879a302d7bd811a573ccdd5f1c92301fd495838787a28a05f37',
    contract: 'sha256:fd6f3e8f78ef8428e9d400536931eddea547aab97c29ee9aae58557bb1c2cb54',
  },
  'transition deposit': {
    executable: 'sha256:4d78bd43cbdfc57ce8a63df2459afc881d04c2be0d2d46ab19fbca1d3c7ee62f',
    contract: 'sha256:b3b3899a47ae2f101835e8b53cd15cc94f3b325305fe26c188dd83971e44c257',
  },
  'machine counter': {
    executable: 'sha256:c38260c6de15717f9fdc7ddcf50055239886a388c678a9b5d2331ee4d6b1cb5d',
    contract: 'sha256:1487f52273a49c7a97c60401c6dd487fa0d6739f4742215d2d597e326d646b8b',
  },
  'machine counter started': {
    executable: 'sha256:c38260c6de15717f9fdc7ddcf50055239886a388c678a9b5d2331ee4d6b1cb5d',
    contract: 'sha256:7c98c4c0e8b727db010701f4a938db8152955a0000f150c1c1bd5c1fc5459ab4',
  },
  'machine ledger': {
    executable: 'sha256:30ff76dbfb156ee155f3f1d9d369065ac7c4255aa83e5d5c86b3a3f0e9f50530',
    contract: 'sha256:23a62f9726a0a180767d20127d69ca94a13f2690211b2350ab521e2c498e2ed6',
  },
  'machine board': {
    executable: 'sha256:e5381da9f70067fc6cac79b5ba39ba489bf62a9cd240b5675ee100c308adc5ce',
    contract: 'sha256:872637e27f68ef6b78efae3ade135821ba3cc84e820000dd8cfb2a140310d7d3',
  },
}
