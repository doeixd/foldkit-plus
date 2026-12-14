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
    hash: 'sha256:bb004d6255386170f3cc018ffb5bea08c9b810e36c44c8cd4e87c2f12cd72301',
  },
  'expr arithmetic': {
    hash: 'sha256:d6b6ddad0f51e9baf464ca53d86c023da8b9da0fd72e00a3eee0d0b22f6b23bc',
  },
  'expr conjunction': {
    hash: 'sha256:04acb8e7e47baa995b7228e517c3e9ae6ec544352021ca81b27e331597bd43ef',
  },
  'expr null and text': {
    hash: 'sha256:5a4ce4f97e86d43c1097b5e8110e02b8ad8bfabb411b80174ce7faa39e9370fa',
  },
  'expr conditional': {
    hash: 'sha256:34fcf54783cf1e651b8f28cf8db7349382bc60874b51d9649ad015eece7947d4',
  },
  'expr match': {
    hash: 'sha256:a30327cc091ba60f05e169c7e6232723d1b597c79aa0b18d5a65bc65154c1564',
  },
  'expr derived call': {
    hash: 'sha256:96be107e8f1bece74f2937d685cc0d9f6d73bfa0d7167c40c9a66c507a1bc374',
  },
  'expr nested derived call': {
    hash: 'sha256:5365675203356cf6e8095d79a389904d5ea12a2b718671062e2c21c518382a7f',
  },
  'operation tax': {
    executable: 'sha256:5190e25219aead8a4c6549711dd5684c1928e8b3d4e8ac899266e1f38ebbfa5a',
    contract: 'sha256:4b2aa1ade724c484675631fe8974a758af22f3aa94693525c29a6c695aeecbe5',
  },
  'operation total': {
    executable: 'sha256:987257f203a13f587059f864722f9c1693f7245668568802d3966a5031819dd8',
    contract: 'sha256:312e060200999b138b309b655410925f83a5a792e25667f62eb6c527be9457a0',
  },
  'operation scale': {
    executable: 'sha256:5190e25219aead8a4c6549711dd5684c1928e8b3d4e8ac899266e1f38ebbfa5a',
    contract: 'sha256:cc242dd579c8312d0ec728e50fd858941f4e442a22f338d01ab5e5d7c120cef4',
  },
  'operation headroom': {
    executable: 'sha256:4469a186256ad9f472210f6f4d255fdd731e97347d612a66a5a3b873e06d8c9f',
    contract: 'sha256:d9bcd5caecdf22e6e9d727dd7a0e6e244d65bd0225431771b0b813965fea35d6',
  },
  'fn clamp': {
    executable: 'sha256:9da9dd044aa06e3095064e775e445a321ccbedbac0a58f32b24e8c6c672a240b',
    contract: 'sha256:5cd4b554e07e05904842b6aa251a1f87e9a9165863b084552586a28cdb84dcb3',
  },
  'fn affine': {
    executable: 'sha256:29e477a8d2b431de6f5cf4cde0bfd340474bfefce8c25ca07d8bac70eda9e79b',
    contract: 'sha256:28918f7dfa7185946e7c9d265821db7da638dffad95c865dee59fe1c93eafd74',
  },
  'fn greeting': {
    executable: 'sha256:836432522efa1dd791a67775e9dba4962542b50e43150056afb7f1b3d86ab210',
    contract: 'sha256:8a959a9017a36c08b33a9b558be386f17e3fb61c1273668b9d5a87ffca868a66',
  },
  'fn via total': {
    executable: 'sha256:996ff8a6307c694d83d546e8f853209c6423faa1fe99d2ca7e8c3a8c48ad0e3b',
    contract: 'sha256:c90a9df90a21a4fb8df71849079a0aafbae60ac47d60de0b3a7311ff6d2041b4',
  },
  'fn scale definition': {
    executable: 'sha256:09f6f0922c3d2454fb8aa38969a593efbd22b0cfff54caa85953edd23f5a55b7',
    contract: 'sha256:93c731cb21b6887f5ffec4692d5d32a236d7b997461eb933e9fda4b233232f64',
  },
  'transition bump': {
    executable: 'sha256:84e6315b33631b6782085dc20c3e225ed816683d59626d415be58088ea9011d5',
    contract: 'sha256:15b242a22abc184590caf9d70004703554657266fb8dbbbf5f4e6f9f77a27876',
  },
  'transition bump grows': {
    executable: 'sha256:84e6315b33631b6782085dc20c3e225ed816683d59626d415be58088ea9011d5',
    contract: 'sha256:d0970debcc6236fcdbd0825c5715553e6a73f9ef38bb8f1da1d6b01259c1cb53',
  },
  'transition reset': {
    executable: 'sha256:6e4716dbdd1a2cbccd7e43a1783aab346d857fd91041a8e95268ebe4736e9971',
    contract: 'sha256:4e9f3f89ed93962f1fe84cc4196a049425d1081af46953f71fc7b7ed3e7bdddd',
  },
  'transition taxed': {
    executable: 'sha256:01bc33351a8733995c298e943f64250b8f4417486c4001dffd49ccddcf6ac06b',
    contract: 'sha256:eb6ab0ea731cd38c4d7898bf10f454c6ffc1242a1587876f5ff551632722dd58',
  },
  'transition update': {
    executable: 'sha256:4e3e1d5b3cddf72f499db43afd342d32080c74ac39868613a05440877d68491a',
    contract: 'sha256:5ebf379d1877d3b2e4b2e8e2c881cc4d828d8cb2d759f02b274878881f9dc651',
  },
  'transition freeze': {
    executable: 'sha256:e96ab0fd90c8d7b6505e055a5b041e50c4d873f59cac63f50bed6a3440818d7a',
    contract: 'sha256:8794708f9c2f6dd43e552bd8eef0d79b64d201cffcdee6d08336fe65ee18707a',
  },
  'transition deposit': {
    executable: 'sha256:172286a7345620db65c34474ffdf29edfe7fed9ec4babde41ca544cce097041b',
    contract: 'sha256:f68793e80e1c25bc96b1027d727e7d5c6a880324aedfdf3f9ec00d75435d6672',
  },
  'machine counter': {
    executable: 'sha256:aa0b29da56bd2b8933149e56def9d5ae435d78fbb9cdd16fc236f2227c67cdcd',
    contract: 'sha256:632487eb6b9098609d43fa5e8f64edc624ddc1ec9f0349c4235129f6062bc4f9',
  },
  'machine counter started': {
    executable: 'sha256:aa0b29da56bd2b8933149e56def9d5ae435d78fbb9cdd16fc236f2227c67cdcd',
    contract: 'sha256:c7354810916b75a951ab8522dac3b251dbd24d1fb9cabdfece37e039df8928b4',
  },
  'machine ledger': {
    executable: 'sha256:2e0f30338a7c7334eec3610d3d12c986e7fed4a82ec58efe7c2914e0af884c2d',
    contract: 'sha256:8aaa70b3a347649736db5934992cc3a5cf3448a40fa893a228a4f2beb61793c9',
  },
  'machine board': {
    executable: 'sha256:db07dfa0bbdc5e4a53f993c2a37e05c8a9ea28b07f26566e41edf96795d57426',
    contract: 'sha256:520b8b560fa5a5c633bdda5265a64a45052ad0730085deff73792f642eca6fed',
  },
}
