
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { geoEquirectangular, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
const land = JSON.parse(fs.readFileSync('node_modules/world-atlas/land-50m.json','utf8'));
const landF = feature(land, land.objects.land);
const W=4096,H=2048;
const proj = geoEquirectangular().scale(W/(2*Math.PI)).translate([W/2,H/2]);
const d = geoPath(proj)(landF);
const bm = fs.readFileSync('bluemarble-4096.jpg').toString('base64');
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: true });
const page = await browser.newPage();
const mask = await page.evaluate(async (d, W, H) => {
  const c = document.createElement('canvas'); c.width=W; c.height=H; const x=c.getContext('2d');
  x.fillStyle='#000'; x.fillRect(0,0,W,H); x.fillStyle='#fff'; x.fill(new Path2D(d));
  return c.toDataURL('image/png');
}, d, W, H);
fs.writeFileSync('land-mask-4096.png', Buffer.from(mask.split(',')[1],'base64'));
await browser.close();
console.log('ok');
