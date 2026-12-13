
// ======================= ANTIPODE UI (spec 18) =======================
import { geoRotation } from 'd3-geo';
const ANT = [103.0, -38.9], TOTAL_KM = 20012, RE = 6371;
const kmTo = p => Math.round(geoDistance(p, ANT) * RE);
const fmt = n => n.toLocaleString('en-US');
const ARR = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="flex:none"><path d="M2.4 7.6L7.6 2.4M3.4 2.4h4.2v4.2"/></svg>';
const RING = (s = 10, w = 1.8, c = '#fff') => '<svg width="' + s + '" height="' + s + '" viewBox="0 0 10 10" style="flex:none"><circle cx="5" cy="5" r="3.7" fill="none" stroke="' + c + '" stroke-width="' + w * 10 / s + '"/></svg>';
const ANTCSS = String.raw`
.btnP,.btnS{display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap;color:#fff}
.btnP{background:#0A66E8}.btnS{background:rgba(118,118,128,.24)}
.btnP.s,.btnS.s{height:28px;padding:0 11px;border-radius:14px;font:600 13px/18px Inter}
.btnP.l,.btnS.l{height:44px;border-radius:12px;font:600 17px/22px Inter}.btnS.l{font-weight:500}
.chip{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:5px;background:rgba(118,118,128,.24);font:500 11px/14px Inter;color:#fff;white-space:nowrap}
.chip.m{height:22px;border-radius:6px;font:500 12px/16px Inter;padding:0 8px}
.flag{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:5px;box-shadow:inset 0 0 0 1px rgba(191,90,242,.7);font:600 11px/14px Inter;color:#BF5AF2;white-space:nowrap}
.prov{font:400 13px/18px Inter;color:rgba(235,235,245,.62);white-space:nowrap}
.km{font:400 12px/16px Inter;color:rgba(235,235,245,.62);white-space:nowrap}
.pin{position:absolute;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;border:2.5px solid #fff;background:rgba(8,14,24,.55);box-shadow:0 0 0 1px rgba(0,0,0,.5),inset 0 0 0 1px rgba(0,0,0,.35);z-index:3}
.pinl{position:absolute;height:24px;padding:0 10px;border-radius:12px;background:rgba(28,28,30,.88);box-shadow:inset 0 0 0 .5px rgba(255,255,255,.18);font:500 12px/24px Inter;white-space:nowrap;z-index:3}
.echip{position:absolute;display:flex;align-items:center;gap:6px;height:28px;padding:0 10px 0 8px;border-radius:14px;background:rgba(28,28,30,.88);box-shadow:inset 0 0 0 .5px rgba(255,255,255,.18);font:500 12px/16px Inter;white-space:nowrap;transform:translate(-50%,-50%);z-index:4}
.num{position:absolute;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;background:#fff;color:#000;font:600 10px/16px Inter;text-align:center;z-index:3}
.legend .cap,.legend .ax,.legend .nf{text-shadow:0 0 3px rgba(0,0,0,.95),0 0 8px rgba(0,0,0,.8)}.legend .cap,.legend .ax,.legend .nf{color:rgba(235,235,245,.82)}.legend{z-index:2}.legend::before{content:'';position:absolute;left:-24px;right:-40px;top:-14px;bottom:-12px;z-index:-1;background:radial-gradient(closest-side at 50% 50%,rgba(0,0,0,.62) 0,rgba(0,0,0,.5) 45%,rgba(0,0,0,0) 100%)}.mock{position:absolute;left:20px;top:94px;font:500 11px/14px Inter;color:rgba(235,235,245,.72);z-index:5}
.cap{font:600 13px/18px Inter;color:rgba(235,235,245,.62)}
.railn{position:absolute;left:3px;top:0;bottom:0;width:0}
.ring14{position:absolute;left:-2px;width:14px;height:14px;border-radius:7px;background:#000;border:2px solid #fff}
`;

// lifted arc in view space, visible unless hidden behind the globe
function liftArc(cfg, a, b, { h = .14, bulge = 0, n = 120 } = {}) {
  const rotf = geoRotation(cfg.rot), it = geoInterpolate(a, b), d = geoDistance(a, b);
  const P = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, [lo, la] = rotf(it(t)), l = lo * Math.PI / 180, f = la * Math.PI / 180;
    const x = Math.cos(f) * Math.sin(l), y = Math.sin(f), z = Math.cos(f) * Math.cos(l);
    const k = 1 + h * d * Math.sin(Math.PI * t);
    P.push({ x: x * k, y: y * k, z, vis: z > 0.01 });
  }
  const sc = P.map(p => [cfg.cx + cfg.R * p.x, cfg.cy - cfg.R * p.y]);
  const ca = rotf(a), cb = rotf(b);
  const pa = sc[0], pb = sc[n]; let nx = -(pb[1] - pa[1]), ny = pb[0] - pa[0]; const L = Math.hypot(nx, ny) || 1; nx /= L; ny /= L;
  const runs = []; let cur = [];
  P.forEach((p, i) => { if (p.vis) cur.push([sc[i][0] + nx * bulge * L * Math.sin(Math.PI * i / n), sc[i][1] + ny * bulge * L * Math.sin(Math.PI * i / n)]); else if (cur.length) { runs.push(cur); cur = []; } });
  if (cur.length) runs.push(cur);
  return { d: runs.map(r => 'M' + r.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L')).join(''), runs };
}
// where a point sits in the view: x,y in [-1,1] unit disc coords, z>0 = front
function view(cfg, p) { const [lo, la] = geoRotation(cfg.rot)(p), l = lo * Math.PI / 180, f = la * Math.PI / 180; return { x: Math.cos(f) * Math.sin(l), y: Math.sin(f), z: Math.cos(f) * Math.cos(l) }; }
const scr = (cfg, v) => [cfg.cx + cfg.R * v.x, cfg.cy - cfg.R * v.y];
const pinHTML = (cfg, { label = false, lblDx = 14, lblDy = -12, left = false } = {}) => {
  const v = view(cfg, ANT), [x, y] = scr(cfg, v);
  return '<div class="pin" style="left:' + x.toFixed(1) + 'px;top:' + y.toFixed(1) + 'px"></div>' + (label ? '<div class="pinl" style="left:' + (left ? (x - lblDx - 96) : (x + lblDx)).toFixed(1) + 'px;top:' + (y + lblDy).toFixed(1) + 'px">Your antipode</div>' : '');
};
const EXT = (label, kind = 's', cls = 'btnP') => '<span class="' + cls + ' ' + kind + '">' + label + ARR + '</span>';
const closeBtn = '<div style="margin-left:auto;width:30px;height:30px;border-radius:15px;background:rgba(118,118,128,.24);display:flex;align-items:center;justify-content:center">' + ICON.x + '</div>';
const progress = frac => '<span style="display:inline-block;position:relative;width:72px;height:2px;border-radius:1px;background:rgba(235,235,245,.2);margin-left:10px"><span style="position:absolute;left:0;top:0;bottom:0;width:' + (frac * 100).toFixed(1) + '%;border-radius:1px;background:rgba(255,255,255,.72)"></span><span style="position:absolute;right:-3px;top:-3px;width:8px;height:8px;border-radius:50%;box-sizing:border-box;border:1.5px solid #fff;background:#1c1c1e"></span></span>';
const kmLine = (km, top, withBar = true) => '<div class="row" style="top:' + top + 'px;height:18px"><span class="sb" style="font-weight:500">' + fmt(km) + ' km to go</span>' + (withBar ? progress(1 - km / TOTAL_KM) : '') + '</div>';
const mockCap = '<div class="mock">Mock data</div>';
const nodeRow = (top, t, s) => '<div class="row" style="top:' + top + 'px;height:30px;padding-left:36px"><div class="ring14" style="top:8px"></div><div style="display:flex;align-items:baseline;gap:8px;width:100%"><div class="nm">' + t + '</div><div class="sb" style="margin-left:auto">' + s + '</div></div></div>';
const staleOutline = (proj, names) => names.map(n => '<path d="' + geoPath(proj)(byName.get(n)) + '" fill="none" stroke="#000" stroke-opacity=".35" stroke-width="2.6" stroke-linejoin="round"/><path d="' + geoPath(proj)(byName.get(n)) + '" fill="none" stroke="#EBEBF5" stroke-opacity=".9" stroke-width="1.5" stroke-dasharray="5 3" stroke-linejoin="round" stroke-linecap="butt"/>').join('');
const dotC = p => BINS[bin(p)];

// ============ SCREEN A: stitched two-ticket fare card on the globe
{
  const cfg = { cx: 200, cy: 238, R: 134, rot: [-80, 22] };
  const proj = geoOrthographic().scale(cfg.R).translate([cfg.cx, cfg.cy]).rotate(cfg.rot).clipAngle(90);
  const DXB = [55.36, 25.25], DPS = [115.17, -8.75];
  const a1 = liftArc(cfg, DC, DXB, { h: .12, bulge: -.05 }), a2 = liftArc(cfg, DXB, DPS, { h: .16, bulge: .05 });
  const [hx, hy] = proj(DXB), [px, py] = proj(DPS);
  const node = (x, y, big) => '<circle cx="' + x + '" cy="' + y + '" r="' + (big ? 6 : 5.5) + '" fill="#fff" stroke="rgba(0,0,0,.55)" stroke-width="2"/>';
  const svg = '<svg class="g" width="393" height="852">' + world(proj, { dim: .34, hi: ['United Arab Emirates', 'Indonesia'] }) +
    staleOutline(proj, ['India']) + under(a1.d) + under(a2.d) + '<path d="' + a1.d + '" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="' + a2.d + '" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' + node(hx, hy, 1) + node(px, py) + '</svg>';
  const o = OV.a || {};
  const mid2 = a2.runs[0][Math.floor(a2.runs[0].length * .72)], mid1 = a1.runs[0][Math.floor(a1.runs[0].length * .6)];
  const pills = '<div class="pill edge" style="left:' + (hx + (o.hx || 30)) + 'px;top:' + (hy + (o.hy || 36)) + 'px"><span>Dubai · hub</span></div>' +
    '<div class="pill sel" style="left:' + (px + (o.px || -34)) + 'px;top:' + (py + (o.py || 28)) + 'px"><i></i><span>Bali</span><b>$1,432</b></div>' +
    '<div class="num" style="left:' + mid1[0] + 'px;top:' + mid1[1] + 'px">1</div><div class="num" style="left:' + mid2[0] + 'px;top:' + mid2[1] + 'px">2</div>' +
    '<div class="pill edge" style="left:' + (o.ox || 58) + 'px;top:' + (o.oy || 142) + 'px">↖&nbsp;Washington</div>';
  const km = kmTo(DPS);
  const edge = (top, codes, prov, price) => '<div class="row" style="top:' + top + 'px;height:66px;padding-left:36px;align-items:flex-start"><div class="railn" style="border-left:2px solid rgba(235,235,245,.55)"></div><div style="padding-top:5px"><div style="font:600 15px/20px Inter">' + codes + '</div><div class="prov">' + prov + '</div></div><div style="margin-left:auto;text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:3px"><div style="font:600 20px/24px Inter">' + price + '</div>' + EXT('Check live') + '</div></div>';
  const sheet = '<div class="sheet" style="top:364px;height:488px"><div class="grab"></div>' +
    '<div class="row" style="top:22px;align-items:flex-start"><div><div style="font:700 28px/34px Inter;letter-spacing:-.01em">Bali</div><div class="sb">Indonesia · Round trip · Mar 6–20</div></div>' + closeBtn + '</div>' +
    kmLine(km, 82) +
    nodeRow(108, 'Washington · IAD', 'Mar 6') + edge(138, 'IAD ⇄ DXB', '2h ago · US · Kiwi · RT', '$1,144') +
    nodeRow(204, 'Dubai · DXB', 'Hub') + edge(234, 'DXB ⇄ DPS', '6h ago · AE · Emirates · RT', '$288') + nodeRow(300, 'Bali · DPS', 'Mar 20') +
    '<div class="row" style="top:340px;height:58px;align-items:flex-start"><div><div class="sb" style="font-size:15px;line-height:20px">Total · indicative</div><div style="margin-top:6px"><span class="chip m">2 separate tickets</span></div></div><div style="margin-left:auto;text-align:right"><div style="font:700 34px/40px Inter">$1,432</div><div class="sb">$1,144 + $288</div></div></div>' +
    '<div class="row" style="top:410px"><span class="btnS l" style="width:100%">Compare' + ARR.replace('width="10" height="10"', 'width="12" height="12"') + '</span></div></div>';
  page('antipode-a-stitched-card', cfg, svg + pinHTML(cfg, { label: true, lblDx: 14, lblDy: -12 }) + pills + '<div class="scrim"></div><div class="title">Antipode</div>' + mockCap + buttons + sheet, '');
  console.log('A', 'DXB', [hx, hy].map(Math.round), 'DPS', [px, py].map(Math.round), 'pin', scr(cfg, view(cfg, ANT)).map(Math.round), 'km', km, 'IAD view', view(cfg, DC));
}

// ============ SCREEN B: the Antipode Ladder (full detent, top 108)
const LAD = [
  { n: 'Montréal', c: [-73.7, 45.5], p: 97, t: 'RT', m: 'Jan', ap: 'IAD', tag: 'cheapest' },
  { n: 'Reykjavik', c: [-22.6, 64.0], p: 289, t: 'RT', m: 'Mar', ap: 'IAD' },
  { n: 'Istanbul', c: [28.8, 41.3], p: 688, t: 'RT', m: 'Feb', ap: 'IAD', flag: 1 },
  { n: 'Dubai', c: [55.36, 25.25], p: 774, t: 'RT', m: 'Nov', ap: 'IAD' },
  { n: 'Singapore', c: [103.99, 1.36], p: 1086, t: 'RT', m: 'Feb', ap: 'BWI' },
  { n: 'Bali', c: [115.17, -8.75], p: 1432, t: 'RT', m: 'Mar', ap: 'IAD', two: 1 },
  { n: 'Adelaide', c: [138.53, -34.94], p: 1596, t: 'OW', m: 'Jan', ap: 'IAD', tag: 'closest' },
].map(r => ({ ...r, km: kmTo(r.c) }));
{
  const cfg = { cx: 196.5, cy: 300, R: 215, rot: [-75, 20] };
  const proj = geoOrthographic().scale(cfg.R).translate([cfg.cx, cfg.cy]).rotate(cfg.rot).clipAngle(90);
  const svg = '<svg class="g" width="393" height="852">' + world(proj, { base: .4 }) + '</svg>';
  const T = 108, X = 26; // rail x (page)
  let y = 222, body = '';
  const rail = (t, h) => '<div style="position:absolute;left:' + (X - 1) + 'px;top:' + t + 'px;width:1.5px;height:' + h + 'px;background:rgba(235,235,245,.28)"></div>';
  const rows = [];
  // start
  rows.push({ top: y, h: 32, kind: 'start' }); y += 32;
  LAD.forEach((r, i) => { rows.push({ top: y, h: 56, kind: 'rung', r }); y += 56; if (i < LAD.length - 1) { rows.push({ top: y, h: 20, kind: 'step', a: r, b: LAD[i + 1] }); y += 20; } });
  rows.push({ top: y, h: 40, kind: 'end' }); y += 40;
  body += rail(222 + 16, y - 222 - 36);
  for (const it of rows) {
    const top = it.top;
    if (it.kind === 'start') body += '<div style="position:absolute;left:' + (X - 5.5) + 'px;top:' + (top + 10) + 'px;width:11px;height:11px;border-radius:50%;background:#0A84FF;border:2px solid #fff;box-sizing:content-box;margin:-2px 0 0 -2px"></div><div class="row" style="top:' + top + 'px;height:32px;left:56px"><div class="sb" style="font:500 15px/20px Inter;color:rgba(235,235,245,.82)">Washington</div><div class="km" style="margin-left:auto;font-size:13px;line-height:18px">' + fmt(TOTAL_KM) + ' km to go</div></div>';
    if (it.kind === 'step') body += '<div class="row" style="top:' + top + 'px;height:20px;left:56px"><div style="font:400 12px/16px Inter;color:rgba(235,235,245,.62)">+$' + fmt(it.b.p - it.a.p) + ' · ' + fmt(it.a.km - it.b.km) + ' km closer</div></div>';
    if (it.kind === 'end') body += '<div style="position:absolute;left:' + (X - 8) + 'px;top:' + (top + 4) + 'px;width:16px;height:16px;border-radius:50%;border:2.5px solid #fff;background:rgba(8,14,24,.7);box-sizing:border-box"></div><div class="row" style="top:' + top + 'px;height:24px;left:56px"><div style="font:600 15px/20px Inter">Your antipode</div><div class="km" style="margin-left:auto;font-size:13px;line-height:18px">38.9°S 103.0°E</div></div>';
    if (it.kind === 'rung') {
      const r = it.r;
      const micro = r.tag === 'cheapest' ? '<span style="font:600 11px/14px Inter;letter-spacing:.04em;color:#30D158">CHEAPEST</span> · ' : r.tag === 'closest' ? '<span style="font:600 11px/14px Inter;letter-spacing:.04em;color:#fff">CLOSEST</span> · ' : '';
      const chips = (r.two ? '<span class="chip" style="margin-left:8px">2 tickets</span>' : '') + (r.flag ? '<span class="flag" style="margin-left:8px">Unusually cheap</span>' : '');
      body += '<div style="position:absolute;left:' + (X - 5) + 'px;top:' + (top + 23) + 'px;width:10px;height:10px;border-radius:50%;background:' + dotC(r.p) + ';box-shadow:0 0 0 3px #1c1c1e"></div>' +
        '<div class="row" style="top:' + top + 'px;height:56px;left:56px"><div><div class="nm">' + r.n + '</div><div class="sb" style="display:flex;align-items:center;height:18px">' + micro + r.ap + ' · ' + r.t + ' · ' + r.m + chips + '</div></div><div style="margin-left:auto;text-align:right"><div style="font:600 20px/24px Inter">$' + fmt(r.p) + '</div><div class="km">' + fmt(r.km) + ' km to go</div></div></div>';
    }
  }
  const sheet = '<div class="sheet" style="top:' + T + 'px;height:' + (852 - T) + 'px"><div class="grab"></div>' +
    '<div class="row" style="top:22px;align-items:flex-start"><div><div style="font:700 28px/34px Inter;letter-spacing:-.01em">Antipode Ladder</div><div class="sb">The cheapest fare for each step closer</div></div>' + closeBtn + '</div>' +
    '<div class="row" style="top:80px;height:24px"><div style="font:600 15px/20px Inter">7 of 14 steps</div><span style="margin-left:6px;color:rgba(235,235,245,.5);display:flex">' + ICON.chev.replace('<svg ', '<svg style="transform:rotate(90deg)" ') + '</span><div class="sb" style="margin-left:auto">Indicative · as of 2h ago</div></div>' +
    '<div style="position:absolute;left:0;top:-' + T + 'px;width:393px;height:852px">' + body + '</div></div>';
  page('antipode-b-ladder', cfg, svg + '<div class="scrim"></div><div class="title">Antipode</div>' + mockCap + sheet);
  console.log('B', LAD.map(r => r.n + ' ' + r.km).join(' | '), 'end y', y);
}

// ============ SCREEN C: Perth, no fare
{
  const PER = [115.86, -31.95];
  const cfg = { cx: 196.5, cy: 196, R: 290, rot: [-112, 36] };
  const proj = geoOrthographic().scale(cfg.R).translate([cfg.cx, cfg.cy]).rotate(cfg.rot).clipAngle(90);
  const [qx, qy] = proj(PER), [ax_, ay_] = scr(cfg, view(cfg, ANT));
  const gl = liftArc(cfg, PER, ANT, { h: 0, n: 40 });
  const svg = '<svg class="g" width="393" height="852">' + world(proj, { base: .46 }) + '<path d="' + gl.d + '" fill="none" stroke="rgba(0,0,0,.5)" stroke-width="3.6" stroke-linecap="round" stroke-dasharray="1 7"/><path d="' + gl.d + '" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-dasharray="1 7"/><circle cx="' + qx + '" cy="' + qy + '" r="5" fill="#fff" stroke="rgba(0,0,0,.55)" stroke-width="2"/></svg>';
  const o = OV.c2 || {};
  const pills = '<div class="pill sel" style="left:' + (qx + (o.px || 8)) + 'px;top:' + (qy + (o.py || -30)) + 'px"><i style="background:#8E8E93"></i><span>Perth</span><b>No fare</b></div>' +
    '<div class="pill edge" style="left:' + ((qx + ax_) / 2 + (o.mx || 38)) + 'px;top:' + ((qy + ay_) / 2 + (o.my || 8)) + 'px"><span>1,408 km</span></div>';
  const near = [{ n: 'Adelaide', p: 1596, t: 'OW', m: 'Jan', ap: 'IAD', c: [138.53, -34.94] }, { n: 'Bali', p: 1432, t: 'RT', m: 'Mar', ap: 'IAD', c: [115.17, -8.75], two: 1 }, { n: 'Melbourne', p: 1480, t: 'RT', m: 'Jan', ap: 'BWI', c: [144.84, -37.67] }].map(r => ({ ...r, km: kmTo(r.c) })).sort((a, b) => a.km - b.km);
  const rowsH = near.map((r, i) => '<div class="row" style="top:' + (204 + i * 56) + 'px;height:56px"><div><div class="nm">' + r.n + '</div><div class="sb" style="display:flex;align-items:center;height:18px">' + r.ap + ' · ' + r.t + ' · ' + r.m + (r.two ? '<span class="chip" style="margin-left:8px">2 tickets</span>' : '') + '</div></div><div style="margin-left:auto;text-align:right"><div style="display:flex;align-items:center;justify-content:flex-end;font:600 20px/24px Inter"><span class="dot" style="background:' + dotC(r.p) + ';margin:0 10px 0 0"></span>$' + fmt(r.p) + '</div><div class="km">' + fmt(r.km) + ' km to go</div></div></div>').join('');
  const sheet = '<div class="sheet" style="top:384px;height:468px"><div class="grab"></div>' +
    '<div class="row" style="top:22px;align-items:flex-start"><div><div style="font:700 28px/34px Inter;letter-spacing:-.01em">Perth</div><div class="sb">Australia · 1,408 km from the antipode</div></div>' + closeBtn + '</div>' +
    '<div class="row" style="top:82px;height:24px"><span class="dot" style="background:#8E8E93;margin-right:10px"></span><span style="font:600 17px/22px Inter">No fare seen yet</span></div>' +
    '<div class="row" style="top:110px;height:36px;align-items:flex-start"><div style="font:400 15px/20px Inter;color:rgba(235,235,245,.62)">Nothing from DCA, IAD or BWI has turned up for Perth.</div></div>' +
    '<div class="row" style="top:170px;height:20px"><div class="cap">Closest priced</div></div>' + rowsH +
    '<div class="row" style="top:376px;height:24px;color:#0A84FF;font:500 15px/20px Inter;gap:6px">See the Ladder<span style="display:flex;transform:scale(.8)">' + ICON.chev + '</span></div></div>';
  page('antipode-c-perth-nofare', cfg, svg + pinHTML(cfg, { label: true, left: true, lblDx: 14, lblDy: 6 }) + pills + '<div class="scrim"></div><div class="title">Antipode</div>' + mockCap + buttons + sheet);
  console.log('C', 'PER', [qx, qy].map(Math.round), 'pin', [ax_, ay_].map(Math.round), near.map(r => r.n + ' ' + r.km).join(' | '));
}

// ============ SCREEN D (extra): home with km-to-go rows and the far-side edge chip
{
  const cfg = { cx: 196.5, cy: 270, R: 165, rot: [52, -33] };
  const proj = geoOrthographic().scale(cfg.R).translate([cfg.cx, cfg.cy]).rotate(cfg.rot).clipAngle(90);
  const v = view(cfg, ANT); const ang = Math.atan2(-v.y, v.x);
  const o = OV.d || {};
  const ex = Math.min(393 - 8 - 56, cfg.cx + Math.cos(ang) * (cfg.R - 6) + (o.ex || 0)), ey = cfg.cy + Math.sin(ang) * (cfg.R - 6) + (o.ey || 0);
  const deg = ang * 180 / Math.PI;
  const echip = '<div class="echip" style="left:' + ex.toFixed(1) + 'px;top:' + ey.toFixed(1) + 'px">' + RING(11, 1.6) + '<span>Antipode</span><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="transform:rotate(' + deg.toFixed(0) + 'deg)"><path d="M2 6h8M6.5 2.5L10 6l-3.5 3.5"/></svg></div>';
  const D0 = [['Canada', 97, 'IAD · Jan 9–14', [-79.4, 43.7]], ['Dominican Rep.', 148, 'BWI · Jan 23–30', [-68.4, 18.6]], ['Mexico', 231, 'DCA · Feb 6–12', [-99.1, 19.4]], ['Colombia', 264, 'IAD · Feb 13–20', [-74.1, 4.7]]];
  const D = D0.slice(0, 3);
  const list = D.map((r, i) => '<div class="row" style="top:' + (218 + i * 56) + 'px;height:56px"><div class="rk">' + (i + 1) + '</div><div><div class="nm">' + r[0] + '</div><div class="sb">' + r[2] + '</div></div><div style="margin-left:auto;text-align:right"><div style="display:flex;align-items:center;justify-content:flex-end;font:600 20px/24px Inter"><span class="dot" style="background:' + dotC(r[1]) + ';margin:0 10px 0 0"></span>$' + r[1] + '</div><div class="km">' + fmt(kmTo(r[3])) + ' km to go</div></div></div>').join('');
  const pills = [{ country: 'Canada', at: [-80, 51] }, { country: 'Mexico', at: [-101.5, 23.5], dx: 38 }, { country: 'Colombia', at: [-73.5, 3.9] }, { country: 'Dominican Rep.', at: [-70.3, 18.9] }].map(o2 => pill(proj, 0, o2)).join('');
  const pinned = '<div class="row" style="top:146px;height:56px"><div style="width:22px"></div><div><div class="nm">Lisbon</div><div class="sb" style="display:flex;align-items:center;height:18px"><span class="flag" style="margin-right:8px">Rare find · check live</span>IAD · Mar</div></div><div style="margin-left:auto;text-align:right"><div style="display:flex;align-items:center;justify-content:flex-end;font:600 20px/24px Inter"><span class="dot" style="background:#A4D63C;margin:0 10px 0 0"></span>$412</div><div class="km">' + fmt(kmTo([-9.1, 38.7])) + ' km to go</div></div></div><div style="position:absolute;left:20px;right:0;top:210px;height:.5px;background:rgba(255,255,255,.14)"></div>';
  const sheet = '<div class="sheet" style="top:452px"><div class="grab"></div><div style="position:absolute;left:16px;right:16px;top:20px"><div class="seg"><div class="on">Anywhere</div><div>Country</div><div>Dates</div></div></div>' +
    '<div class="row" style="top:66px;height:24px"><div style="font:600 15px/20px Inter">From DCA · IAD · BWI</div><span style="margin-left:6px;color:rgba(235,235,245,.5);display:flex">' + ICON.chev.replace('<svg ', '<svg style="transform:rotate(90deg)" ') + '</span><div class="sb" style="margin-left:auto">Indicative · as of 2h ago</div></div>' +
    '<div class="row" style="top:96px;height:44px"><div style="display:flex;margin-right:12px">' + RING(16, 2) + '</div><div style="font:600 17px/22px Inter">Antipode Ladder</div><div class="sb" style="margin-left:auto;display:flex;align-items:center;gap:6px">Closest priced · 3,168 km<span style="display:flex;transform:scale(.8)">' + ICON.chev + '</span></div></div>' + pinned + list + '</div>';
  const svg = '<svg class="g" width="393" height="852">' + world(proj) + staleOutline(proj, ['Brazil']) + dcDot(proj) + '</svg>';
  page('antipode-d-home-edge-chip', cfg, svg + pills + echip + '<div class="scrim"></div><div class="title">Antipode</div>' + legend().replace('No fare</div></div>','No fare</div><div class="nf" style="margin-top:4px"><i style="background:none;border:1px dashed #EBEBF5;width:10px;height:6px;border-radius:2px;box-sizing:border-box;opacity:.9"></i>Fare over 7 days old</div></div>') + buttons + sheet);
  console.log('D chip', [ex, ey].map(Math.round), 'ang', deg.toFixed(0), v);
}
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--font-render-hinting=none'], headless: true });
for (const n of ['antipode-a-stitched-card', 'antipode-b-ladder', 'antipode-c-perth-nofare', 'antipode-d-home-edge-chip']) {
  const pg = await browser.newPage();
  await pg.setViewport({ width: 393, height: 852, deviceScaleFactor: 3 });
  await pg.goto('file://' + process.cwd() + '/' + n + '.html');
  await pg.waitForSelector('body[data-ready="1"]', { timeout: 120000 });
  await pg.evaluate(() => document.fonts.ready);
  await pg.screenshot({ path: n + '.png' });
  await pg.close();
}
await browser.close();
