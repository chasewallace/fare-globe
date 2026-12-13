
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { geoPath, geoIdentity, geoEquirectangular } from 'd3-geo';
import { feature } from 'topojson-client';
const W=+process.env.W||8192, H=W/2;
const D='data/';
const proj = geoIdentity().reflectY(true).scale(W/360).translate([W/2,H/2]);
const P = geoPath(proj);
const land10 = JSON.parse(fs.readFileSync('../node_modules/world-atlas/land-10m.json','utf8'));
const landF = feature(land10, land10.objects.land);
const gj = n => JSON.parse(fs.readFileSync(D+n+'.geojson','utf8'));
const jobs = {};
const geoms = landF.features ? landF.features.map(f => f.geometry) : [landF.geometry]; const polys = geoms.flatMap(g => g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]);
const normal = [], unw = [];
for (const p of polys) { const r0 = p[0]; let jump = false; for (let k = 1; k < r0.length; k++) if (Math.abs(r0[k][0] - r0[k - 1][0]) > 180) jump = true; if (jump && Math.min(...r0.map(c => c[1])) > -80) unw.push(p.map(r => r.map(([x, y]) => [x < -100 ? x + 360 : x, y]))); else normal.push(p); }
const P1 = geoPath(geoIdentity().reflectY(true).scale(W / 360).translate([W / 2 - W, H / 2]));
jobs.land = [[P({ type: 'MultiPolygon', coordinates: normal }), '#fff'], [P({ type: 'MultiPolygon', coordinates: unw }), '#fff'], [P1({ type: 'MultiPolygon', coordinates: unw }), '#fff']];
jobs.lakes = [[P(gj('ne_10m_lakes')),'#fff']];
jobs.glacier = [[P(gj('ne_10m_glaciated_areas')),'#fff']];
const bands=['L_0','K_200','J_1000','I_2000','H_3000','G_4000','F_5000','E_6000','D_7000','C_8000','B_9000','A_10000'];
jobs.bathy = bands.map((b,i)=>[P(gj('ne_10m_bathymetry_'+b)), 'rgb('+(20+i*18)+','+(20+i*18)+','+(20+i*18)+')']);
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: true, protocolTimeout: 600000 });
const page = await browser.newPage();
for (const [name, layers] of Object.entries(jobs)) {
  if (process.env.ONLY && process.env.ONLY!==name) continue;
  const bg = name==='bathy' ? '#000' : '#000';
  const dataUrl = await page.evaluate((layers, W, H, bg) => {
    const c = document.createElement('canvas'); c.width=W; c.height=H; const x=c.getContext('2d');
    x.fillStyle=bg; x.fillRect(0,0,W,H);
    for (const [d,col] of layers){ x.fillStyle=col; x.fill(new Path2D(d),'evenodd'); }
    return c.toDataURL('image/png');
  }, layers, W, H, bg);
  fs.writeFileSync('data/'+name+'-'+W+'.png', Buffer.from(dataUrl.split(',')[1],'base64'));
  console.log(name, 'ok');
}
await browser.close();
