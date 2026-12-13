
// ===================== map-options additions =====================
const MO = 'map-options/';
const b64 = f => fs.readFileSync(MO + f).toString('base64');
const jg = n => JSON.parse(fs.readFileSync(MO + 'data/' + n + '.geojson', 'utf8'));
const C10 = JSON.parse(fs.readFileSync('node_modules/world-atlas/countries-10m.json', 'utf8'));
const feats10 = feature(C10, C10.objects.countries).features;
for (const f of feats10) { const g = f.geometry; if (g.type === 'MultiPolygon') g.coordinates = g.coordinates.filter(p => geoArea({ type: 'Polygon', coordinates: p }) < 2); }
const borders10 = mesh(C10, C10.objects.countries, (a, b) => a !== b);
const L10 = JSON.parse(fs.readFileSync('node_modules/world-atlas/land-10m.json', 'utf8'));
const land10 = feature(L10, L10.objects.land);
const lakesG = jg('ne_10m_lakes'), riversG = jg('ne_10m_rivers_lake_centerlines'), neC = jg('ne_10m_admin_0_countries'), marine = jg('ne_10m_geography_marine_polys'), places = jg('ne_10m_populated_places_simple');

const OPTS = {
  A: { base: 'A-base-4096.jpg', shade: null, lake: '#1B2A3E', coast: 'rgba(0,0,0,.42)', coastW: .7, riverA: .30, p: { baseShade: true, halo: true } },
  B: { base: 'B-base-4096.jpg', shade: 'B-shade-4096.png', lake: '#223850', coast: 'rgba(6,12,22,.55)', coastW: .6, riverA: .34, p: { baseShade: true, halo: true, hl: .55, dk: .95 } },
  C: { base: 'C-base-4096.jpg', shade: 'C-shade-4096.png', lake: '#223850', coast: 'rgba(6,12,22,.55)', coastW: .6, riverA: .34, p: { baseShade: false, halo: false, hl: .45, dk: .8, terminator: .40, limb: .36, limbPow: 2.0, rim: .55, rimPow: 5, ring: true } },
};

// ---- vector layers
function mapLayers(proj, cfg, O) {
  const Z = cfg.R / 165, path = geoPath(proj).digits(1);
  let s = '<svg class="g" width="393" height="852">';
  for (const f of feats10) {
    const d = path(f); if (!d) continue;
    const p = fare(f.properties.name); const fill = p == null ? GREY : BINS[bin(p)];
    s += '<path d="' + d + '" fill="' + fill + '" fill-opacity="' + (p == null ? .34 : .58) + '"/>';
  }
  const lr = Z >= 3 ? 9 : Z >= 2 ? 6 : 3;
  let ld = ''; for (const f of lakesG.features) if (f.properties.scalerank <= lr) { const d = path(f); if (d) ld += d; }
  s += '<path d="' + ld + '" fill="' + O.lake + '" stroke="' + O.coast + '" stroke-width=".5"/>';
  const rr = Z >= 3 ? 7 : Z >= 2 ? 5 : 3;
  let rd = ''; for (const f of riversG.features) if (f.properties.scalerank <= rr) { const d = path(f); if (d) rd += d; }
  s += '<path d="' + rd + '" fill="none" stroke="rgba(130,175,235,' + O.riverA + ')" stroke-width="' + (Z >= 2 ? .8 : .6) + '" stroke-linecap="round"/>';
  s += '<path d="' + path(borders10) + '" fill="none" stroke="rgba(255,255,255,.34)" stroke-width=".5" stroke-linejoin="round"/>';
  s += '<path d="' + path(land10) + '" fill="none" stroke="' + O.coast + '" stroke-width="' + O.coastW + '" stroke-linejoin="round"/>';
  return s + '</svg>';
}

// ---- label candidates
const KM2 = 6371 * 6371;
function ringsOf(g) { return g.type === 'Polygon' ? [g.coordinates] : g.coordinates; }
function visualCenter(geom) {
  let best = null, ba = -1;
  for (const poly of ringsOf(geom)) { const xs = poly[0].map(p => p[0]), ys = poly[0].map(p => p[1]); const a = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)); if (a > ba) { ba = a; best = poly; } }
  const ring = best[0], xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const inside = (x, y) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  const step = Math.max(1, Math.floor(ring.length / 220)); const verts = ring.filter((_, i) => i % step === 0);
  let bp = [(x0 + x1) / 2, (y0 + y1) / 2], bd = -1;
  for (let i = 1; i < 28; i++) for (let j = 1; j < 28; j++) { const x = x0 + (x1 - x0) * i / 28, y = y0 + (y1 - y0) * j / 28; if (!inside(x, y)) continue; let md = 1e9; for (const v of verts) { const d = (v[0] - x) ** 2 + (v[1] - y) ** 2; if (d < md) md = d; } if (md > bd) { bd = md; bp = [x, y]; } }
  return bp;
}
const OCEAN_AT = { 'North Atlantic Ocean': [-42, 31], 'South Atlantic Ocean': [-14, -24], 'North Pacific Ocean': [-150, 32], 'South Pacific Ocean': [-125, -28], 'Indian Ocean': [80, -20], 'Arctic Ocean': [-20, 84], 'Southern Ocean': [30, -62] };
const SEA_AT = { 'Caribbean Sea': [-75.5, 15], 'Gulf of Mexico': [-90.5, 25.2], 'Mediterranean Sea': [17, 34.6], 'Labrador Sea': [-53, 57], 'Baltic Sea': [19.5, 58.4], 'North Sea': [3.2, 56.2], 'Norwegian Sea': [3, 66], 'Bay of Biscay': [-4.6, 45.4], 'Black Sea': [34.5, 43.3], 'Adriatic Sea': [15.2, 43.2], 'Tyrrhenian Sea': [12, 39.7], 'Aegean Sea': [25, 38.8], 'Ionian Sea': [18.7, 37.8], 'Irish Sea': [-5.1, 53.7], 'Greenland Sea': [-6, 74], 'Ligurian Sea': [8.7, 43.6], 'English Channel': [-2, 50] };
const tc = s => s.toLowerCase().replace(/(^|[ -])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());
const marineC = [];
for (const f of marine.features) {
  const p = f.properties; if (!p.name || p.featurecla === 'generic') continue;
  if (['reef', 'river', 'lagoon', 'inlet', 'fjord', 'sound', 'channel', 'strait'].includes(p.featurecla) && p.min_label > 6) continue;
  const nm = p.featurecla === 'ocean' ? tc(p.name) : (p.name_en || p.name);
  const at = OCEAN_AT[nm] || SEA_AT[nm] || visualCenter(f.geometry);
  marineC.push({ nm, at, ml: p.min_label, ocean: p.featurecla === 'ocean', area: geoArea(f) * KM2 });
}
const countryC = neC.features.map(f => {
  const p = f.properties; const a = geoArea(f) * KM2;
  const tier = a >= 2.0e6 ? 1 : a >= 5e5 ? 2 : a >= 1.2e5 ? 3 : a >= 2.5e4 ? 4 : 5;
  const short = { 'United States of America': 'United States', 'Dem. Rep. Congo': 'DR Congo', 'Central African Rep.': 'Central African Rep.', 'Bosnia and Herz.': 'Bosnia & Herz.', 'Czechia': 'Czechia' };
  return { nm: short[p.NAME] || p.NAME, key: p.NAME, at: [p.LABEL_X, p.LABEL_Y], tier, area: a };
}).filter(c => c.tier <= 5 && c.area > 3000);
const capC = places.features.filter(f => f.properties.featurecla === 'Admin-0 capital' && f.properties.name !== 'Washington, D.C.').map(f => {
  const p = f.properties; return { nm: p.name, at: [p.longitude, p.latitude], iso: p.iso_a2, pop: p.pop_max, sov: p.adm0name };
});
const zForMin = ml => ml <= 2 ? 1 : ml <= 5 ? 1.8 : ml <= 6 ? 2.8 : 4;
const TZ = [0, 1, 1, 1.8, 2.8, 4], TS = [0, 13, 12, 11, 10, 9.5], TW = [0, 600, 600, 600, 500, 500], TL = [0, .16, .14, .12, .10, .08];
const esc = s => s.replace(/&/g, '&amp;');
const COUNTS = {};
function labelsSvg(proj, cfg, pillNames, name) {
  const Z = cfg.R / 165, cen = [-cfg.rot[0], -cfg.rot[1]];
  const nzOf = at => Math.cos(geoDistance(at, cen));
  const out = []; const cnt = { country: 0, ocean: 0, sea: 0, cap: 0, capname: 0 };
  const op = nz => nz < .26 ? 0 : nz < .46 ? ((nz - .26) / .2) : 1;
  const nameSet = new Set(pillNames);
  for (const c of countryC) {
    if (Z < TZ[c.tier] || nameSet.has(c.key)) continue; const nz = nzOf(c.at); if (op(nz) <= 0) continue; const q = proj(c.at); if (!q) continue;
    out.push({ k: 'country', p: 90 - c.tier * 6 + Math.log10(c.area), o: op(nz), s: '<text class="lb c" x="' + q[0].toFixed(1) + '" y="' + q[1].toFixed(1) + '" style="font-size:' + TS[c.tier] + 'px;font-weight:' + TW[c.tier] + ';letter-spacing:' + TL[c.tier] + 'em">' + esc(c.nm) + '</text>' });
  }
  for (const m of marineC) {
    if (Z < zForMin(m.ml)) continue; const nz = nzOf(m.at); if (op(nz) <= 0) continue; const q = proj(m.at); if (!q) continue;
    const big = m.ocean ? 14 : m.ml <= 2 ? 12 : 10.5;
    out.push({ k: m.ocean ? 'ocean' : 'sea', p: m.ocean ? 70 : 60 - m.ml, o: op(nz), s: '<text class="lb o" x="' + q[0].toFixed(1) + '" y="' + q[1].toFixed(1) + '" style="font-size:' + big + 'px;letter-spacing:' + (m.ocean ? .08 : .04) + 'em">' + esc(m.nm) + '</text>' });
  }
  const tierOf = new Map(countryC.map(c => [c.key, c.tier]));
  for (const c of capC) {
    const t = tierOf.get(c.sov) || 4; const zd = t <= 3 ? 1.5 : 2.5, zn = t <= 3 ? 2.5 : 3.2;
    if (Z < zd) continue; const nz = nzOf(c.at); if (op(nz) <= 0) continue; const q = proj(c.at); if (!q) continue;
    const nm = Z >= zn; const x = q[0].toFixed(1), y = q[1].toFixed(1);
    out.push({ k: nm ? 'capname' : 'cap', p: nm ? 50 + Math.log10(c.pop + 1) : 40 + Math.log10(c.pop + 1) * .1, o: op(nz), s: '<circle class="cd" cx="' + x + '" cy="' + y + '" r="2.3"/>' + (nm ? '<text class="lb k" x="' + (q[0] + 5.5).toFixed(1) + '" y="' + y + '">' + esc(c.nm) + '</text>' : '') });
  }
  return '<svg class="g lab" width="393" height="852">' + dcDot(proj) + out.map(o => '<g class="lbg" data-k="' + o.k + '" data-p="' + o.p.toFixed(3) + '" style="opacity:' + o.o.toFixed(2) + '">' + o.s + '</g>').join('') + '</svg>';
}
const LCSS = String.raw`
canvas#light{position:absolute;left:0;top:0;width:393px;height:852px;pointer-events:none}
svg.lab{pointer-events:none}
.lb{font-family:Inter,sans-serif;paint-order:stroke fill;stroke:rgba(5,9,15,.78);stroke-width:2.8px;stroke-linejoin:round;dominant-baseline:central;text-anchor:middle;-webkit-font-smoothing:antialiased}
.lb.c{fill:rgba(255,255,255,.86);font-variant-caps:all-small-caps;font-feature-settings:"c2sc" 1,"smcp" 1,"tnum" 0}
.lb.o{fill:#93B8E6;font-style:italic;font-weight:400;stroke:rgba(5,9,15,.62)}
.lb.k{fill:rgba(255,255,255,.9);font-size:10.5px;font-weight:500;text-anchor:start;stroke-width:2.6px}
.cd{fill:rgba(255,255,255,.95);stroke:rgba(0,0,0,.65);stroke-width:1px}
`;

function globeScript2(cfg, O) {
  return '<script src="../node_modules/d3-array/dist/d3-array.min.js"><\/script><script src="../node_modules/d3-geo/dist/d3-geo.min.js"><\/script><script>' +
    'window.CFG=' + JSON.stringify({ ...cfg, opt: O.p }) + ';window.TEX="data:image/jpeg;base64,' + b64(cfg.tex || O.base) + '";window.SH=' + (O.shade ? '"data:image/png;base64,' + b64(cfg.shd || O.shade) + '"' : 'null') + ';' + String.raw`
window.__globeDone=(async()=>{
const {cx,cy,R,rot,opt}=CFG,S=3;
async function load(src){const im=new Image();im.src=src;await im.decode();const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const x=c.getContext('2d');x.drawImage(im,0,0);return {d:x.getImageData(0,0,c.width,c.height).data,w:c.width,h:c.height};}
const B=await load(TEX), Sh=SH?await load(SH):null;
const proj=d3.geoOrthographic().scale(R).translate([cx,cy]).rotate(rot).clipAngle(90);
const cv=document.getElementById('globe'); cv.width=393*S; cv.height=852*S; const ctx=cv.getContext('2d');
const lv=document.getElementById('light'); lv.width=393*S; lv.height=852*S; const lctx=lv.getContext('2d');
ctx.fillStyle='#000'; ctx.fillRect(0,0,cv.width,cv.height);
if(opt.halo){const g=ctx.createRadialGradient(cx*S,cy*S,R*S*0.985,cx*S,cy*S,R*S*1.045);
g.addColorStop(0,'rgba(120,170,255,0.50)'); g.addColorStop(0.35,'rgba(110,160,255,0.20)'); g.addColorStop(1,'rgba(90,140,255,0)');
ctx.fillStyle=g; ctx.beginPath(); ctx.arc(cx*S,cy*S,R*S*1.05,0,Math.PI*2); ctx.fill();}
const ax=Math.floor((cx-R-2)*S), ay=Math.floor((cy-R-2)*S), ax2=ax+Math.ceil((2*R+4)*S), ay2=ay+Math.ceil((2*R+4)*S);
const x0=Math.max(0,ax), y0=Math.max(0,ay), bw=Math.min(cv.width,ax2)-x0, bh=Math.min(cv.height,ay2)-y0;
const out=ctx.createImageData(bw,bh), D=out.data, lout=lctx.createImageData(bw,bh), LD=lout.data;
const L=[-0.42,-0.5,0.76], ll=Math.hypot(...L); L[0]/=ll;L[1]/=ll;L[2]/=ll;
const Ls=[-0.62,-0.30,0.72], l2=Math.hypot(...Ls); Ls[0]/=l2;Ls[1]/=l2;Ls[2]/=l2;
const sm=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
function samp(T,u,v,c){const tw=T.w,th=T.h;u=((u%tw)+tw)%tw;v=Math.min(th-1.001,Math.max(0,v));const ux=Math.floor(u),vy=Math.floor(v),fu=u-ux,fv=v-vy,ux2=(ux+1)%tw;const i=(a,b)=>(b*tw+a)*4+c;const d=T.d;return (d[i(ux,vy)]*(1-fu)+d[i(ux2,vy)]*fu)*(1-fv)+(d[i(ux,vy+1)]*(1-fu)+d[i(ux2,vy+1)]*fu)*fv;}
for(let j=0;j<bh;j++)for(let i=0;i<bw;i++){
  const x=(x0+i+.5)/S, y=(y0+j+.5)/S, dx=x-cx, dy=y-cy, d=Math.hypot(dx,dy);
  if(d>R+.5) continue;
  const p=proj.invert([x,y]); if(!p) continue;
  const u=(p[0]+180)/360*B.w-.5, v=(90-p[1])/180*B.h-.5;
  let r=samp(B,u,v,0), g=samp(B,u,v,1), b=samp(B,u,v,2);
  const nx=dx/R, ny=dy/R, nz=Math.sqrt(Math.max(0,1-nx*nx-ny*ny));
  const dif=Math.max(0,nx*L[0]+ny*L[1]+nz*L[2]);
  if(opt.baseShade){ let k=0.92+0.08*dif; k*=0.88+0.12*Math.pow(nz,0.6); const rim=Math.pow(1-nz,3.0)*0.30; r=r*k*(1-rim)+90*rim; g=g*k*(1-rim)+140*rim; b=b*k*(1-rim)+235*rim; }
  const ea=Math.max(0,Math.min(1,R-d+.5)), o=(j*bw+i)*4;
  D[o]=Math.min(255,r); D[o+1]=Math.min(255,g); D[o+2]=Math.min(255,b); D[o+3]=255*ea;
  let ar=0,ag=0,ab=0,aa=0;
  const over=(sr,sg,sb,sa)=>{ if(sa<=0) return; const na=sa+aa*(1-sa); ar=(sr*sa+ar*aa*(1-sa))/na; ag=(sg*sa+ag*aa*(1-sa))/na; ab=(sb*sa+ab*aa*(1-sa))/na; aa=na; };
  if(Sh){ const kk=(samp(Sh,u,v,0)/255-.5)*1.2; if(kk>0) over(255,255,255,Math.min(1,kk*opt.hl)); else over(0,0,0,Math.min(1,-kk*opt.dk)); }
  if(opt.terminator){ const dt=nx*Ls[0]+ny*Ls[1]+nz*Ls[2]; over(3,7,18,opt.terminator*sm(.22,-.30,dt)); }
  if(opt.limb) over(0,0,0,opt.limb*Math.pow(1-nz,opt.limbPow));
  if(opt.rim) over(120,170,250,opt.rim*Math.pow(1-nz,opt.rimPow));
  LD[o]=ar; LD[o+1]=ag; LD[o+2]=ab; LD[o+3]=255*aa*ea;
}
const tmp=document.createElement('canvas'); tmp.width=bw; tmp.height=bh; tmp.getContext('2d').putImageData(out,0,0); ctx.drawImage(tmp,x0,y0);
const t2=document.createElement('canvas'); t2.width=bw; t2.height=bh; t2.getContext('2d').putImageData(lout,0,0); lctx.drawImage(t2,x0,y0);
if(opt.ring){ lctx.strokeStyle='rgba(150,195,255,.55)'; lctx.lineWidth=1.1*S; lctx.beginPath(); lctx.arc(cx*S,cy*S,(R-.4)*S,0,Math.PI*2); lctx.stroke(); }
})();
window.__labelsDone=(async()=>{
 await document.fonts.ready; await window.__globeDone;
 const rects=[]; const pad=(r,p)=>({l:r.left-p,r:r.right+p,t:r.top-p,b:r.bottom+p});
 document.querySelectorAll('.pill').forEach(e=>rects.push(pad(e.getBoundingClientRect(),6)));
 document.querySelectorAll('.legend,.title,.btn,.island').forEach(e=>rects.push(pad(e.getBoundingClientRect(),4)));
 const sheet=document.querySelector('.sheet'); if(sheet){const r=sheet.getBoundingClientRect(); rects.push({l:0,r:393,t:r.top-6,b:900});}
 const dc=document.querySelector('svg.lab circle[r="5.5"]'); if(dc){const r=dc.getBoundingClientRect(); rects.push(pad(r,10));}
 rects.push({l:-100,r:8,t:0,b:900},{l:385,r:500,t:0,b:900});
 const hit=(a,b)=>!(a.r<b.l||a.l>b.r||a.b<b.t||a.t>b.b);
 const els=[...document.querySelectorAll('.lbg')].sort((a,b)=>b.dataset.p-a.dataset.p);
 const cnt={}, hid={}; const BUD={country:24,ocean:3,sea:8,capname:10,cap:14}; const OFFS=[[0,0],[0,-22],[0,22],[-34,0],[34,0],[-34,-22],[34,-22],[-34,22],[34,22],[0,-44],[0,44],[-60,0],[60,0]];
 for(const e of els){ const k=e.dataset.k; if((cnt[k]||0)>=(BUD[k]||99)){e.remove();hid[k]=(hid[k]||0)+1;continue;} let r0=e.getBoundingClientRect(); if(r0.width===0){e.remove();continue;} const offs=(k==='ocean'||k==='sea')?OFFS:[[0,0]]; let ok=false; for(const [dx,dy] of offs){ if(dx||dy) e.setAttribute('transform','translate('+dx+','+dy+')'); const q=pad(e.getBoundingClientRect(),k==='cap'?1.5:3.5); if(!rects.some(o=>hit(q,o))){rects.push(q);cnt[k]=(cnt[k]||0)+1;ok=true;break;} } if(!ok){e.remove();hid[k]=(hid[k]||0)+1;} }
 window.__counts={shown:cnt,hidden:hid};
 document.body.setAttribute('data-ready','1');
})();
<\/script>`;
}
function pageX(name, cfg, O, inner) {
  inner = inner.replace('</svg>', '</svg><canvas id="light"></canvas>');
  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=393,initial-scale=1"><style>' + CSS + LCSS + '</style></head><body><canvas id="globe"></canvas>' + inner + statusBar() + '<div class="home"></div>' + globeScript2(cfg, O) + '</body></html>';
  fs.writeFileSync(name + '.html', html.split('<\\/script>').join('<\/script>'));
}
