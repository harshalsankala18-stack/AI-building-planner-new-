// Verify saved comparison receipts against actual Pascal wall-local coordinates.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const esbuild = require('../node_modules/.pnpm/esbuild@0.21.5/node_modules/esbuild');
const bundle = esbuild.buildSync({
  entryPoints: ['packages/interop/src/pascal/canonical-to-pascal.ts'],
  bundle: true, platform:'node', format:'cjs', write:false,logLevel:'error',
}).outputFiles[0].text;
const mod={exports:{}};
new Function('require','module','exports',bundle)(require,mod,mod.exports);
const dir=path.resolve(process.argv[2]);
let total=0,failed=0, max=0;
for(const file of fs.readdirSync(dir).filter(f=>/-[1-4]\.json$/.test(f))){
  const b=JSON.parse(fs.readFileSync(path.join(dir,file))).building;
  const doors=b.floors.flatMap(f=>f.doors.filter(d=>d.category==='kitchen_hinged'));
  if(!doors.length) continue;
  const {scene}=mod.exports.canonicalToPascal(b);
  const seen=new Map(Object.values(scene.nodes).filter(n=>n.type==='door').map(n=>[n.metadata?.canonicalId,n]));
  let worst=0,miss=0;
  for(const d of doors){
    total++;
    const node=seen.get(d.id),wall=scene.nodes[node?.parentId];
    if(!node||!wall||node.width!==d.width/1000){miss++;failed++;continue;}
    const dx=wall.end[0]-wall.start[0],dy=wall.end[1]-wall.start[1];
    const t=node.position[0]/Math.hypot(dx,dy);
    const error=Math.hypot((wall.start[0]+t*dx)*1000-d.position.x,(wall.start[1]+t*dy)*1000-d.position.y);
    if(!(error <= 0.001)) {if(!failed) console.log(d.id, wall.start, wall.end, d.position);failed++;}
    worst=Math.max(error,worst);
  }
  max=Math.max(max,worst);
  console.log(file,doors.length,miss,worst);
}
console.log({total,failed,max});
if(!total||failed)process.exitCode=1;
