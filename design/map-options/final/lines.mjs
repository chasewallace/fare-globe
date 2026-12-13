import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { geoPath, geoEquirectangular } from 'd3-geo';
import { feature, mesh } from 'topojson-client';
const W=8192,H=4096;
const P=geoPath(geoEquirectangular().scale(W/(2*Math.PI)).translate([W/2,H/2]));
const C=JSON.parse(fs.readFileSync('../node_modules/world-atlas/countries-10m.json','utf8'));
const L=JSON.parse(fs.readFileSync('../node_modules/world-atlas/land-10m.json','utf8'));
const riv=JSON.parse(fs.readFileSync('data/ne_10m_rivers_lake_centerlines.geojson','utf8'));
const lak=JSON.parse(fs.readFileSync('data/ne_10m_lakes.geojson','utf8'));
const borders=P(mesh(C,C.objects.countries,(a,b)=>a!==b));
const coast=P(mesh(L,L.objects.land));
let rv=''; for(const f of riv.features) if(f.properties.scalerank<=5){const d=P(f); if(d) rv+=d;}
let lk=''; for(const f of lak.features) if(f.properties.scalerank<=5){const d=P({type:'Feature',geometry:{type:f.geometry.type,coordinates:f.geometry.type==='Polygon'?f.geometry.coordinates.map(r=>r.slice().reverse()):f.geometry.coordinates.map(p=>p.map(r=>r.slice().reverse()))}}); if(d) lk+=d;}
const browser=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox'],headless:true,protocolTimeout:600000});
const page=await browser.newPage();
const url=await page.evaluate((b,c,r,l,W,H)=>{const cv=document.createElement('canvas');cv.width=W;cv.height=H;const x=cv.getContext('2d');x.lineJoin='round';x.lineCap='round';
 x.strokeStyle='rgba(130,175,235,.34)';x.lineWidth=1.6;x.stroke(new Path2D(r));
 x.strokeStyle='rgba(255,255,255,.34)';x.lineWidth=1.1;x.stroke(new Path2D(b));
 x.strokeStyle='rgba(6,12,22,.55)';x.lineWidth=1.3;x.stroke(new Path2D(c));
 x.strokeStyle='rgba(6,12,22,.45)';x.lineWidth=1;x.stroke(new Path2D(l));
 return cv.toDataURL('image/png');},borders,coast,rv,lk,W,H);
fs.writeFileSync('data/lines-8192.png',Buffer.from(url.split(',')[1],'base64'));
await browser.close(); console.log('lines ok');
