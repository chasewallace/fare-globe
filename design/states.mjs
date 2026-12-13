
const OV = fs.existsSync('overrides.json') ? JSON.parse(fs.readFileSync('overrides.json', 'utf8')) : {};
const DC = [-77.04, 38.9], LIS = [-9.14, 38.72], BA = [-58.38, -34.6], SCL = [-70.65, -33.45];

const STD = (process.env.MODE || 'standard') !== 'satellite';
const COAST = STD ? LANDF : null;
function world(proj, { sel = null, base = STD ? .58 : .44, dim = null, hi = [] } = {}) {
  const path = geoPath(proj);
  let s = '';
  for (const f of feats) {
    const d = path(f); if (!d) continue;
    const nm = f.properties.name, p = fare(nm);
    const fill = p == null ? GREY : BINS[bin(p)];
    let op = p == null ? .34 : base;
    if (dim != null) op = hi.includes(nm) ? .62 : dim;
    if (sel === nm) op = .82;
    s += '<path d="' + d + '" fill="' + fill + '" fill-opacity="' + op + '" stroke="' + (sel === nm ? '#0A84FF' : (STD ? 'rgba(255,255,255,.34)' : 'rgba(255,255,255,.30)')) + '" stroke-width="' + (sel === nm ? 2 : .5) + '" stroke-linejoin="round"/>';
  }
  if (COAST) s += '<path d="' + path(COAST) + '" fill="none" stroke="rgba(0,0,0,.42)" stroke-width=".7" stroke-linejoin="round"/>';
  return s;
}
function pill(proj, c, o) {
  const f = byName.get(o.country), p = fare(o.country);
  const [x, y] = proj(o.at); const cls = o.cls || '';
  const col = p == null ? GREY : BINS[bin(p)];
  const nm = o.label || o.country;
  return '<div class="pill ' + (STD && !cls ? 'edge ' : '') + cls + '" style="left:' + (x + (o.dx || 0)).toFixed(1) + 'px;top:' + (y + (o.dy || 0)).toFixed(1) + 'px"><i style="background:' + col + '"></i><span>' + nm + '</span><b>$' + p + '</b></div>';
}
function legend() {
  return '<div class="legend"><div class="cap">Cheapest fare · Indicative</div><div class="bar">' + BINS.map(c => '<i style="background:' + c + ';opacity:.9"></i>').join('') + '</div><div class="ax"><span>$100</span><span>$1,100+</span></div><div class="nf"><i></i>No fare</div></div>';
}
const buttons = '<div class="btn" style="top:63px">' + ICON.layers + '</div><div class="btn" style="top:115px">' + ICON.loc + '</div>';

function page(name, cfg, inner, extraCss = '') {
  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=393,initial-scale=1"><style>' + CSS + extraCss + '</style></head><body><canvas id="globe"></canvas>' + inner + statusBar() + '<div class="home"></div>' + globeScript(cfg) + '</body></html>';
  fs.writeFileSync(name + '.html', html);
}
const dcDot = (proj) => { const [x, y] = proj(DC); return '<circle cx="' + x + '" cy="' + y + '" r="9" fill="#0A84FF" fill-opacity=".25"/><circle cx="' + x + '" cy="' + y + '" r="5.5" fill="#0A84FF" stroke="#fff" stroke-width="2"/>'; };
const under = d => '<path d="' + d + '" fill="none" stroke="rgba(0,0,0,.45)" stroke-width="4.2" stroke-linecap="round"/>';

// ============ STATE 1: HOME
const rows = [
  ['Canada', 97, 'IAD · Jan 9–14'], ['Dominican Rep.', 148, 'BWI · Jan 23–30'], ['Mexico', 231, 'DCA · Feb 6–12'], ['Colombia', 264, 'IAD · Feb 13–20'], ['Iceland', 289, 'IAD · Mar 6–13', 1]];
{
  const cfg = { cx: 196.5, cy: 270, R: 165, rot: [52, -33] };
  const proj = geoOrthographic().scale(cfg.R).translate([cfg.cx, cfg.cy]).rotate(cfg.rot).clipAngle(90);
  const pills = [
    { country: 'Canada', at: [-80, 51] }, { country: 'Dominican Rep.', at: [-70.3, 18.9], label: 'Dominican Rep.' }, { country: 'Mexico', at: [-101.5, 23.5] },
    { country: 'Colombia', at: [-73.5, 3.9] }, { country: 'Iceland', at: [-18.8, 64.9], cls: 'deal', dx: 24, dy: -40 }, { country: 'United Kingdom', at: [-2.2, 53.2], label: 'UK' }, { country: 'Portugal', at: [-8, 39.7] },
  ].map(o => ({ ...o, ...(OV['h_' + o.country] || {}) }));
  const svg = '<svg class="g" width="393" height="852">' + world(proj) + dcDot(proj) + '</svg>';
  const list = rows.map((r, i) => { const [n, p, s, deal] = r; return '<div class="row" style="top:' + (100 + i * 56) + 'px;height:56px"><div class="rk">' + (i + 1) + '</div><div><div class="nm">' + n + '</div><div class="sb">' + (deal ? '<span class="dealtag">DEAL</span> · ' : '') + s + '</div></div><div class="pr" style="width:78px;display:flex;justify-content:space-between;align-items:center"><span class="dot" style="background:' + BINS[bin(p)] + ';margin:0"></span><span>$' + p + '</span></div></div>'; }).join('');
  const sheet = '<div class="sheet" style="top:452px"><div class="grab"></div><div style="position:absolute;left:16px;right:16px;top:20px"><div class="seg"><div class="on">Anywhere</div><div>Country</div><div>Dates</div></div></div>' +
   '<div class="row" style="top:66px;height:24px"><div style="font:600 15px/20px Inter">From DCA · IAD · BWI</div><span style="margin-left:6px;color:rgba(235,235,245,.5);display:flex">' + ICON.chev.replace('<svg ', '<svg style="transform:rotate(90deg)" ') + '</span><div class="sb" style="margin-left:auto">Indicative · as of 2h ago</div></div>' + list + '</div>';
  page('fare-globe-apple-1-home', cfg, svg + pills.map(o => pill(proj, 0, o)).join('') + '<div class="scrim"></div><div class="title">Fare Globe</div>' + legend() + buttons + sheet);
  console.log('home', pills.map(o => o.country + ' ' + proj(o.at).map(Math.round)).join(' | '), 'DC', proj(DC).map(Math.round));
}

// ============ STATE 2: COUNTRY CARD (Portugal)
{
  const cfg = { cx: 196.5, cy: 228, R: 200, rot: [36, -41] };
  const proj = geoOrthographic().scale(cfg.R).translate([cfg.cx, cfg.cy]).rotate(cfg.rot).clipAngle(90);
  const pts = arcPts(proj, [cfg.cx, cfg.cy], DC, LIS, { h: .16, bulge: -.2 });
  const arc = arcD(pts);
  const pills = [
    { country: 'Portugal', at: [-8, 39.7], cls: 'sel', dy: -30 }, { country: 'Iceland', at: [-18.8, 64.9], cls: 'deal', dx: 56, dy: -40 }, { country: 'Canada', at: [-80, 51] },
  ].map(o => ({ ...o, ...(OV['d_' + o.country] || {}) }));
  const svg = '<svg class="g" width="393" height="852">' + world(proj, { sel: 'Portugal', base: STD ? .52 : .42 }) + under(arc) + '<path d="' + arc + '" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>' + dcDot(proj) + '</svg>';
  const facts = [['Capital', 'Lisbon'], ['Currency', 'Euro (€)'], ['Languages', 'Portuguese'], ['Population', '10.4 million']].map((f, i) => '<div class="row" style="top:' + (330 + i * 24) + 'px;height:24px"><div class="sb" style="width:96px;font-size:15px">' + f[0] + '</div><div style="font:400 15px/20px Inter">' + f[1] + '</div></div>').join('');
  const sheet = '<div class="sheet" style="top:356px"><div class="grab"></div>' +
   '<div class="row" style="top:24px;align-items:flex-start"><div><div style="font:700 28px/34px Inter;letter-spacing:-.01em">Portugal</div><div class="sb" style="margin-top:0">Europe</div></div><div style="margin-left:auto;width:30px;height:30px;border-radius:15px;background:rgba(118,118,128,.24);display:flex;align-items:center;justify-content:center">' + ICON.x + '</div></div>' +
   '<div class="row" style="top:92px;height:40px"><div style="font:600 34px/40px Inter">IAD</div><div style="flex:1;height:20px;margin:0 14px;display:flex;align-items:center"><div style="flex:1;height:1px;background:rgba(235,235,245,.3)"></div><div style="margin:0 8px;display:flex;opacity:.9;transform:rotate(90deg)">' + ICON.plane + '</div><div style="flex:1;height:1px;background:rgba(235,235,245,.3)"></div></div><div style="font:600 34px/40px Inter">LIS</div></div>' +
   '<div class="row sb" style="top:134px;height:18px;justify-content:space-between"><span>Washington Dulles</span><span>Lisbon</span></div>' +
   '<div class="row" style="top:162px;align-items:flex-start"><div><div style="font:600 17px/22px Inter">Mar 6 – 13</div><div class="sb">7 nights</div><div class="sb" style="margin-top:2px">Indicative · as of 2h ago</div></div><div style="margin-left:auto;text-align:right"><div style="font:700 34px/40px Inter">$412</div><div class="sb" style="display:flex;align-items:center;justify-content:flex-end"><span class="dot" style="background:' + BINS[bin(412)] + ';margin-right:6px"></span>Under $500</div></div></div>' +
   '<div class="row" style="top:250px"><div style="font:600 13px/18px Inter;color:rgba(235,235,245,.62)">About Portugal</div></div>' +
   '<div class="row" style="top:272px;align-items:flex-start"><div style="font:400 15px/20px Inter;color:rgba(235,235,245,.82);width:100%">Europe’s westernmost mainland: tiled hills and trams in Lisbon, port cellars in Porto.</div></div>' + facts +
   '<div class="row" style="top:436px;color:#0A84FF;font:500 15px/20px Inter;gap:6px">More facts<span style="display:flex;transform:scale(.8)">' + ICON.chev + '</span></div></div>';
  page('fare-globe-apple-2-country', cfg, svg + pills.map(o => pill(proj, 0, o)).join('') + '<div class="scrim"></div><div class="title">Fare Globe</div>' + buttons + sheet);
  console.log('detail', pills.map(o => o.country + ' ' + proj(o.at).map(Math.round)).join(' | '), 'DC', proj(DC).map(Math.round), 'LIS', proj(LIS).map(Math.round));
}

// ============ STATE 3: OPEN-JAW COMBO (IAD -> EZE, bus EZE..SCL, SCL -> IAD)
{
  const mid = [(BA[0] + SCL[0]) / 2, (BA[1] + SCL[1]) / 2];
  const cfg = { cx: 196.5, cy: 232, R: 500, rot: [-mid[0], -mid[1]] };
  const proj = geoOrthographic().scale(cfg.R).translate([cfg.cx, cfg.cy]).rotate(cfg.rot).clipAngle(90);
  const c = [cfg.cx, cfg.cy];
  const a1 = arcD(arcPts(proj, c, DC, BA, { h: .10, bulge: -.07 })), a2 = arcD(arcPts(proj, c, SCL, DC, { h: .10, bulge: .07 }));
  const gpath = geoPath(proj)({ type: 'LineString', coordinates: [BA, SCL].flatMap((p, i, a) => i ? [] : Array.from({ length: 41 }, (_, k) => geoInterpolate(a[0], a[1])(k / 40))) });
  const [bx, by] = proj(BA), [sx, sy] = proj(SCL);
  const node = (x, y) => '<circle cx="' + x + '" cy="' + y + '" r="6" fill="#fff" stroke="rgba(0,0,0,.55)" stroke-width="2"/>';
  const svg = '<svg class="g" width="393" height="852">' + world(proj, { dim: .2, hi: ['Argentina', 'Chile'] }) + under(a1) + under(a2) +
    '<path d="' + a1 + '" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/>' +
    '<path d="' + a2 + '" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-dasharray="7 6"/>' +
    '<path d="' + gpath + '" fill="none" stroke="rgba(0,0,0,.5)" stroke-width="6" stroke-linecap="round" stroke-dasharray="0 9"/>' +
    '<path d="' + gpath + '" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-dasharray="0 9"/>' + node(bx, by) + node(sx, sy) + '</svg>';
  const cp = (x, y, t, cls = '') => '<div class="pill ' + cls + '" style="left:' + x + 'px;top:' + y + 'px"><span>' + t + '</span></div>';
  const o = OV.c || {};
  const pills = cp(bx + 52 + (o.bax || 0), by + 12 + (o.bay || 0), 'Buenos Aires') + cp(sx - 40 + (o.sx || 0), sy - 14 + (o.sy || 0), 'Santiago') +
    '<div class="pill ground" style="left:' + ((bx + sx) / 2 + (o.gx || 0)) + 'px;top:' + ((by + sy) / 2 + 30 + (o.gy || 0)) + 'px">' + ICON.bus + '<span>Bus · 1,140 km</span></div>' +
    '<div class="pill" style="left:196px;top:112px">↑&nbsp;Washington · IAD</div>';
  const seg = (top, solid, l, r) => '<div class="row" style="top:' + top + 'px;height:36px;padding-left:36px"><div style="position:absolute;left:3px;top:0;bottom:0;width:0;border-left:' + (solid ? '2px solid rgba(235,235,245,.55)' : '2px dotted rgba(235,235,245,.55)') + '"></div><div class="sb" style="display:flex;align-items:center;gap:6px;font-size:15px">' + l + '</div><div class="pr" style="font-size:17px;line-height:22px">' + r + '</div></div>';
  const nd = (top, t, s) => '<div class="row" style="top:' + top + 'px;height:36px;padding-left:36px"><div style="position:absolute;left:-2px;top:11px;width:14px;height:14px;border-radius:7px;background:#000;border:2px solid #fff"></div><div style="display:flex;align-items:baseline;gap:8px;width:100%"><div class="nm">' + t + '</div><div class="sb" style="margin-left:auto">' + s + '</div></div></div>';
  const sheet = '<div class="sheet" style="top:384px"><div class="grab"></div>' +
   '<div class="row" style="top:24px;align-items:flex-start"><div><div style="font:700 28px/34px Inter;letter-spacing:-.01em">Argentina + Chile</div><div class="sb">Open-jaw · 2 flights</div></div><div style="margin-left:auto;width:30px;height:30px;border-radius:15px;background:rgba(118,118,128,.24);display:flex;align-items:center;justify-content:center">' + ICON.x + '</div></div>' +
   nd(88, 'Washington · IAD', 'Mar 6') + seg(124, 1, 'Flight 1', '$612') + nd(160, 'Buenos Aires · EZE', 'Mar 7') +
   seg(196, 0, ICON.bus + '<span>Bus · 1,140 km</span>', '<span class="sb" style="font-size:13px;font-weight:400">Unpriced</span>') + nd(232, 'Santiago · SCL', 'Mar 17') +
   seg(268, 1, 'Flight 2', '$588') + nd(304, 'Washington · IAD', 'Mar 17') +
   '<div class="row" style="top:354px;align-items:flex-end"><div><div class="sb" style="font-size:15px">Total of 2 flights</div><div class="sb" style="font-size:12px;margin-top:2px">Indicative · as of 2h ago</div></div><div style="margin-left:auto;font:700 34px/40px Inter">$1,200</div></div>' +
   '<div class="row" style="top:414px;color:#0A84FF;font:500 15px/20px Inter;gap:6px">Leg details<span style="display:flex;transform:scale(.8)">' + ICON.chev + '</span></div></div>';
  page('fare-globe-apple-3-combo', cfg, svg + pills + '<div class="scrim"></div><div class="title">Fare Globe</div>' + buttons + sheet);
  console.log('combo BA', bx | 0, by | 0, 'SCL', sx | 0, sy | 0, 'DC', proj(DC).map(Math.round));
}

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--font-render-hinting=none'], headless: true });
for (const n of ['fare-globe-apple-1-home', 'fare-globe-apple-2-country', 'fare-globe-apple-3-combo']) {
  const page = await browser.newPage();
  await page.setViewport({ width: 393, height: 852, deviceScaleFactor: 3 });
  await page.goto('file://' + process.cwd() + '/' + n + '.html');
  await page.waitForSelector('body[data-ready="1"]', { timeout: 120000 });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: n + '.png' });
  await page.close();
}
await browser.close();
