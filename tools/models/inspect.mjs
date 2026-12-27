// Prints what is inside a downloaded model: nodes, meshes, materials, pictures.
//   node tools/models/inspect.mjs <file.glb ...>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const r = (v) => v.map((x) => +x.toFixed(3)).join(' ');

for (const file of process.argv.slice(2)) {
  const root = (await io.read(file)).getRoot();
  console.log(`\n== ${file.split('/').pop()}`);
  for (const s of root.listScenes()) {
    const b = getBounds(s);
    console.log('scene', r(b.min), '|', r(b.max));
  }
  const walk = (n, depth) => {
    const m = n.getMesh();
    const prims = m?.listPrimitives().map((p) => {
      const count = (p.getIndices() ?? p.getAttribute('POSITION')).getCount();
      return `${Math.floor(count / 3)}t:${p.getMaterial()?.getName()}`;
    });
    if (m) {
      const b = getBounds(n);
      console.log(`${'  '.repeat(depth)}${n.getName()} [${prims.join(', ')}] ${r(b.min)} | ${r(b.max)}${n.getSkin() ? ' SKIN' : ''}`);
    }
    n.listChildren().forEach((c) => walk(c, depth + 1));
  };
  for (const s of root.listScenes()) s.listChildren().forEach((n) => walk(n, 0));
  const tex = (x) => (x ? `${x.getName() || x.getURI() || 'tex'}(${x.getSize()?.join('x')})` : '-');
  for (const m of root.listMaterials()) {
    console.log(
      'mat', m.getName(), '| base', r(m.getBaseColorFactor()), tex(m.getBaseColorTexture()),
      '| m', m.getMetallicFactor(), 'r', m.getRoughnessFactor(), tex(m.getMetallicRoughnessTexture()),
      '| n', tex(m.getNormalTexture()), '| e', r(m.getEmissiveFactor()), tex(m.getEmissiveTexture()),
      m.getAlphaMode(), m.getDoubleSided() ? '2s' : '',
      m.listExtensions().map((e) => e.extensionName).join(),
    );
  }
  for (const s of root.listSkins()) {
    console.log('skin', s.listJoints().length, s.listJoints().map((j) => j.getName()).join(' '));
  }
  for (const a of root.listAnimations()) {
    const end = Math.max(...a.listSamplers().map((q) => q.getInput().getMax([])[0]));
    console.log('anim', a.getName(), a.listChannels().length, 'channels', end.toFixed(2), 's');
  }
}
