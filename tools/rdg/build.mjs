import fs from 'node:fs';import path from 'node:path';import {build} from 'esbuild';
const out=path.resolve(process.argv[2]||'tools/rdg/dist');fs.mkdirSync(out,{recursive:true});const root=process.cwd();
const bundle=async entry=>(await build({entryPoints:[entry],bundle:true,format:'iife',platform:'browser',target:'chrome80',minify:true,write:false,legalComments:'inline'})).outputFiles[0].text;
const worker=await bundle('tools/rdg/worker.js'),app=await bundle('tools/rdg/main.js'),escape=s=>s.replace(/<\/script/gi,'<\\/script');
const licenses=fs.readFileSync('LICENSE','utf8')+'\n\nfflate 0.8.2:\n'+fs.readFileSync('node_modules/fflate/LICENSE','utf8');const css=fs.readFileSync('style.css','utf8')+'\n'+fs.readFileSync('tools/rdg/rdg.css','utf8');
const html=fs.readFileSync('tools/rdg/index.html','utf8').replace('/* CSS_SLOT */',()=>css).replace('/* WORKER_SLOT */',()=>escape('globalThis.__RDG_WORKER='+JSON.stringify(worker)+';')).replace('/* JS_SLOT */',()=>escape(app));
const file=path.join(out,'RDG-Packer-1.0.html');fs.writeFileSync(file,html.replace(/<!doctype html>/i,'<!doctype html>\n<!--\n'+licenses.replace(/-->/g,'-- >')+'\n-->'));console.log(file,fs.statSync(file).size);

const web=path.join(out,'web');fs.mkdirSync(web,{recursive:true});fs.writeFileSync(path.join(web,'worker.js'),worker);fs.writeFileSync(path.join(web,'app.js'),app);fs.writeFileSync(path.join(web,'style.css'),css);
const native=fs.readFileSync('tools/rdg/index.html','utf8').replace('<style>/* CSS_SLOT */</style>','<link rel="stylesheet" href="style.css">').replace('<script>/* WORKER_SLOT */</script>','').replace('<script>/* JS_SLOT */</script>','<script src="app.js"></script>');fs.writeFileSync(path.join(web,'index.html'),native);fs.writeFileSync(path.join(web,'LICENSES.txt'),licenses);
