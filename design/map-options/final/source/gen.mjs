
import fs from 'node:fs';
let lib = fs.readFileSync('lib.mjs','utf8').replace('export { };','');
lib = lib.replace("import { geoOrthographic, geoPath, geoInterpolate, geoDistance, geoCentroid } from 'd3-geo';","import { geoOrthographic, geoPath, geoInterpolate, geoDistance, geoCentroid, geoArea } from 'd3-geo';")
         .replace("import { feature } from 'topojson-client';","import { feature, mesh } from 'topojson-client';");
lib = lib.replace(/\\\/script>/g, '/script>');
const st = fs.readFileSync('states.mjs','utf8');
const i1 = st.indexOf('// ============ STATE 1: HOME'), i2 = st.indexOf('// ============ STATE 2');
const pre = st.slice(0,i1), body = st.slice(i1,i2), bi = body.indexOf('\n{\n');
const rowsDef = body.slice(0,bi); let b = body.slice(bi);
b = b.replace("const cfg = { cx: 196.5, cy: 270, R: 165, rot: [52, -33] };","const cfg = {...CFG0};");
b = b.replace("const pills = [","let pills = [");
b = b.replace(/const svg = '<svg class="g"[^\n]*\n/, "if (PILLS) pills = PILLS(proj);\n  const svg = mapLayers(proj, cfg, OPTS[OPT]);\n  const lab = labelsSvg(proj, cfg, pills.map(o=>o.country), OUT);\n");
b = b.replace("page('fare-globe-apple-1-home', cfg, svg + ","pageX(OUT, cfg, {...OPTS[OPT], tex: cfg.tex, shd: cfg.shd}, svg + lab + ");
b = b.replace(/Fare Globe<\/div>/g,'Antipode</div>');
if(!b.includes('mapLayers')||!b.includes('pageX(')) throw new Error('patch failed');
let my = fs.readFileSync('map-options/mymap.mjs','utf8');
const drv = fs.readFileSync('map-options/driver.mjs','utf8');
fs.writeFileSync('_mo_build.mjs', lib + '\n' + pre + '\n' + my + '\nfunction homeBlock(OPT, OUT, CFG0, PILLS) {\n' + rowsDef + '\n' + b + '\n}\n' + drv);
console.log('generated');
