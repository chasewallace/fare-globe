if (process.env.DUMP) { const out = { note: 'Antipode base map v2 labels. at=[lon,lat]. tiers by area km2: 1>=2.0M, 2>=500k, 3>=120k, 4>=25k, 5>=3k', countries: countryC.map(c => ({ name: c.nm, key: c.key, at: c.at.map(v => +v.toFixed(2)), tier: c.tier, areaKm2: Math.round(c.area) })), marine: marineC.map(m => ({ name: m.nm, at: m.at.map(v => +v.toFixed(2)), neMinLabel: m.ml, ocean: m.ocean })), capitals: capC.map(c => ({ name: c.nm, at: c.at.map(v => +v.toFixed(3)), country: c.sov, pop: c.pop })) }; fs.writeFileSync('map-options/final/labels.json', JSON.stringify(out)); process.exit(0); }

const CROP_PILLS = proj => [
  { country: 'Portugal', at: [-8, 39.7], dx: -4, dy: 4 }, { country: 'Spain', at: [-3.7, 40.2], dx: 74, dy: 52 }, { country: 'France', at: [2.4, 46.7], dx: -20, dy: 8 }, { country: 'Italy', at: [12.6, 42.6], dx: 20, dy: 30 },
  { country: 'United Kingdom', at: [-1.8, 53.3], label: 'UK', dx: 30, dy: -46 }, { country: 'Netherlands', at: [5.3, 52.2], dx: 40, dy: -2 }, { country: 'Ireland', at: [-8, 53.2], dx: -40, dy: -8 },
];
const jobs = [];
for (const o of ['A','B','C']) {
  homeBlock(o, 'map-options/fare-globe-map-' + o + '-home', { cx: 196.5, cy: 270, R: 165, rot: [52, -33] }, null);
  jobs.push('fare-globe-map-' + o + '-home');
  homeBlock(o, 'map-options/fare-globe-map-' + o + '-europe-zoom', { cx: 196.5, cy: 262, R: 495, rot: [-11, -47], tex: o+'-base-8192.jpg', shd: o==='A'?null:o+'-shade-8192.png' }, CROP_PILLS);
  jobs.push('fare-globe-map-' + o + '-europe-zoom');
}
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--font-render-hinting=none'], headless: true, protocolTimeout: 600000 });
for (const n of jobs) {
  if (only && !only.includes(n)) continue;
  const page = await browser.newPage();
  await page.setViewport({ width: 393, height: 852, deviceScaleFactor: 3 });
  await page.goto('file://' + process.cwd() + '/map-options/' + n + '.html');
  await page.waitForSelector('body[data-ready="1"]', { timeout: 300000 });
  await page.evaluate(() => document.fonts.ready);
  const c = await page.evaluate(() => window.__counts);
  console.log(n, JSON.stringify(c));
  await page.screenshot({ path: 'map-options/' + n + '.png' });
  await page.close();
}
await browser.close();
