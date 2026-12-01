// Written by `UPDATE_GOLDEN=1` (c7-golden.test.ts); read `golden.ts` before changing it.
import type { Golden } from './golden.js'

export const goldenHashes: Readonly<Record<string, Golden>> = {
  'schema Int': {
    hash: 'sha256:a46e12580ec611a6a0a01ac0e15c82c1af04856539cfce03247886b9d2171342',
  },
  'schema String': {
    hash: 'sha256:57ac8004f1ca4f5d0ef45f4dfc3b1fd5c1adf292a72bddb1f293339ce52d0a2b',
  },
  'schema Counter': {
    hash: 'sha256:6541666a341517fe0081f6d42fcf031296e8aef69f1e1b44cf11ad24a891e520',
  },
  'schema Account': {
    hash: 'sha256:e9758801773dfe3ff87aa3c13a84c6be3e18a048bdff6523f793533c02fb959f',
  },
  'schema Message': {
    hash: 'sha256:27965b0faebe25d5f92f2fedd80d9a0fb57b8460f5d628884c8615afb5996ed9',
  },
  'schema Bounded': {
    hash: 'sha256:f5d331332330801cf8ab25663b8d6fcebfa01e2fbb627a1d8d9bd2d8bebc678c',
  },
  'expr literal': {
    hash: 'sha256:b14ee4ab959b728ec3872234ea589d33d3ac8fb6071e8fab2aab39e9d4b46650',
  },
  'expr path': {
    hash: 'sha256:0fa86f09d9f59dd265da542375f046f06fead6169167188f4b67bdf8017259d0',
  },
  'expr arithmetic': {
    hash: 'sha256:64b4698cd7629b9253a012d676488a9c869de22af7f44e93168657eeea19beda',
  },
  'expr conjunction': {
    hash: 'sha256:8f5b81ad1c2f328375f86202d753e54f7953df3b4367be7693f344cc976ed5bf',
  },
  'expr null and text': {
    hash: 'sha256:dbd7261df2d2217c4f4fa99d85e1dbe605bafaf0328633025d336d6582c3087c',
  },
  'expr conditional': {
    hash: 'sha256:6ee87ffc1dea2edc6c4505e97c9797fc343d8a250842d2fc6d4ef412bb6bbb55',
  },
  'expr match': {
    hash: 'sha256:12f60af8f4057ab78aca212106e9d1c43e03ec4890675b781015271051363f89',
  },
  'expr derived call': {
    hash: 'sha256:308e323629ca0f9be53e5dd66f5006c1a545f89dd373f50ad7f2ee1a37f42dce',
  },
  'expr nested derived call': {
    hash: 'sha256:071593dd6f91a053938abaa1a5414796d77e48295056ee32f6f2629de0e5cc10',
  },
  'operation tax': {
    executable: 'sha256:f8326001f8adc1270c8c7231a454ea2a17a5b9f9ee914b61113ba7fc9f49e4aa',
    contract: 'sha256:22964c0ae0cd957e96af107690cf1b988885ac608644f92b83756e399fba6b23',
  },
  'operation total': {
    executable: 'sha256:006af8710e6b175e73d7fdb064a7d7288a88abd3b0f87ba50e3600ebb0dbdd3f',
    contract: 'sha256:c146de1a90389167e0055894f52df98fb299986a593c52c93b290de25f2850f4',
  },
  'operation scale': {
    executable: 'sha256:f8326001f8adc1270c8c7231a454ea2a17a5b9f9ee914b61113ba7fc9f49e4aa',
    contract: 'sha256:c1b1452a066e61e0f533bf567a93af3336f106d6a841ffd6477b177b9d92cf32',
  },
  'operation headroom': {
    executable: 'sha256:23adfc81f4171178b2d26e5c01903d144e64fa1f1cfc303301ab8ed1332c90c0',
    contract: 'sha256:26ac549ad64a2290baddbdd42180729ba6419468c08db6032bb339a2a7552b11',
  },
  'fn clamp': {
    executable: 'sha256:a8b6145e383354c68dea0e4942e9a692044553bf8035d3d726aaa3148d25e34e',
    contract: 'sha256:b6e4ae0f58e94b9dd22b737511d906903c0310c83fece9e4e9448d120cf8c77d',
  },
  'fn affine': {
    executable: 'sha256:edbce338a6eea563e9b27b05827a98308fd58e9a26850483afea921bfd9be314',
    contract: 'sha256:b5bb5f9bd1f6da90d9703d0f5b22be5c966a72ba06547e3f4742f56462b6825d',
  },
  'fn greeting': {
    executable: 'sha256:693054189cf331d5148ee312e0a9392135302f648d55a64e442248f99cf4a8c6',
    contract: 'sha256:4b254bafe4b36c7326688720f0122984993c294bb13d91ac1a90f37848778cf2',
  },
  'fn via total': {
    executable: 'sha256:479799f68a0abccabe78a635d7cce051144eb5e3da85794a4daecc4d3e0c2b5a',
    contract: 'sha256:51c92d996aa6d483a3c46e051b7a9fef2772b97d759d4752e9af84731bf65f9f',
  },
  'fn scale definition': {
    executable: 'sha256:4d6d63a2977554a61cfafa7d4fc5f341ea6e79fe9b498396bf3f332d8e1852a3',
    contract: 'sha256:7276b2681f0ef07743bd6a739fa469c37cb62b57b9171fa801aded16fb7311bf',
  },
  'transition bump': {
    executable: 'sha256:31fe194c7bd554a0c406599e5cfe18a0ed7b4b1a3f8ea50b65e07c75eb802cad',
    contract: 'sha256:57b919a7e43b78a6616f5d89890f81038098974cb8f0ea3af21751771c354c21',
  },
  'transition bump grows': {
    executable: 'sha256:31fe194c7bd554a0c406599e5cfe18a0ed7b4b1a3f8ea50b65e07c75eb802cad',
    contract: 'sha256:1e610a4d51f21d5f50fbcdabf0f0c190daf4e5f9595f423007f42b8475958bb2',
  },
  'transition reset': {
    executable: 'sha256:8e715d159f6455074c16c81d91246bc13c3a5c022d039462c72b2bdc9615491d',
    contract: 'sha256:0d1f3c3935b844577f81c978ec36e4e7e77a34d6bf4af173714c86830bec02e6',
  },
  'transition taxed': {
    executable: 'sha256:73d46f23ff49ee83e1cd3ad66fb37b69e280e8d85e82b6d8764ce479b4be17f7',
    contract: 'sha256:8cceceb037f8ad9f97dee3052bda5313e3eb5d2a9da36d0ccc291806442c920b',
  },
  'transition update': {
    executable: 'sha256:2c0f66aef00c9fde46df7fc371a691036d1a2f2b07d4366d72e434364ea246fe',
    contract: 'sha256:193e54976c44608a5d0a4fd817f0ab2a31506f2503aa618bc4696b9c69827f28',
  },
  'transition freeze': {
    executable: 'sha256:eb09f2833a2fcbde57a2a656a2c24f2365d06dd3a8bd82c5ac9a63b205bd98a1',
    contract: 'sha256:e184258e8304236f9221effd2dfa53f5d6d2b010160d34840ea75c6eb51b46d9',
  },
  'transition deposit': {
    executable: 'sha256:fa2622498927451bc1cb0f95fea849ab39809cd3f1b427980fe613d8c262ead5',
    contract: 'sha256:2bb8ca1b866b48a9ba26a63ef6e3bcfc4bbfbee818cf26d3d048ee8eb44845d2',
  },
  'machine counter': {
    executable: 'sha256:e45e5f974451fda84b1434ba84daff83101e93d229969c13db54341bd8b9bf02',
    contract: 'sha256:e9ba6102cd3ba4295e66d6f822e1bad6a60d79698235ea8638aaab2b06126f3f',
  },
  'machine counter started': {
    executable: 'sha256:e45e5f974451fda84b1434ba84daff83101e93d229969c13db54341bd8b9bf02',
    contract: 'sha256:a674b674463f3b61336bcd34ea76b91e518e67ba64c635e65a3762dd61d82936',
  },
  'machine ledger': {
    executable: 'sha256:3de89aeec2638b2326e719836c7e13363898c4b117af47c40c7914c353c410a9',
    contract: 'sha256:7d369ba96b9975235c77ec3731a820d4532d4ac34b884ff298a1dd122f4d87bd',
  },
  'machine board': {
    executable: 'sha256:5fa8e6b027fbbf9720317b3723b0c81a04a0ad0dd66e30618446186314ffefe8',
    contract: 'sha256:4d9e70be68fcd830df65da725ba57447b6f3d0935036a68a770df964118c593a',
  },
}
