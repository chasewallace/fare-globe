
import fs from 'node:fs';
import { geoOrthographic, geoPath, geoInterpolate, geoDistance, geoCentroid } from 'd3-geo';
import { feature } from 'topojson-client';
import puppeteer from 'puppeteer-core';

const W = 393, H = 852;
const ctry = JSON.parse(fs.readFileSync('node_modules/world-atlas/countries-50m.json', 'utf8'));
const feats = feature(ctry, ctry.objects.countries).features;

// ---- mock fares (example only). null = no current fare
const P = {Canada:97,'Dominican Rep.':148,Bahamas:129,Jamaica:218,Mexico:231,Colombia:264,Iceland:289,Guatemala:301,'Costa Rica':312,Panama:326,Belize:334,Honduras:352,'El Salvador':348,Nicaragua:366,'United Kingdom':378,Ireland:342,Portugal:412,Ecuador:402,Peru:498,Spain:448,France:468,Italy:498,Germany:512,Netherlands:436,Belgium:462,Switzerland:548,Austria:528,Denmark:498,Norway:524,Sweden:534,Finland:572,Poland:612,Czechia:566,Hungary:588,Greece:642,Turkey:688,Croatia:604,Romania:644,Bulgaria:662,Brazil:612,Chile:688,Argentina:712,Uruguay:780,Paraguay:810,Bolivia:756,Morocco:586,Egypt:698,Tunisia:644,Algeria:812,Ghana:912,Nigeria:1010,Senegal:872,'South Africa':998,Kenya:1088,Ethiopia:1124,Israel:742,Jordan:802,'United Arab Emirates':774,Qatar:752,India:988,Japan:889,'South Korea':912,China:964,Thailand:1012,Vietnam:1064,Philippines:1148,Indonesia:1198,Australia:1342,'New Zealand':1488,Haiti:402,'Trinidad and Tobago':468,Barbados:488,'Puerto Rico':148,Greenland:640,Estonia:622,Latvia:634,Lithuania:628,Serbia:674,Albania:702,Malta:612,Cyprus:732};
const NODATA = new Set(['United States of America','Cuba','Venezuela','Russia','Belarus','North Korea','Iran','Syria','Afghanistan','Yemen','Somalia','Libya','Eritrea','Turkmenistan','W. Sahara','Myanmar','S. Sudan','Sudan','Central African Rep.','Mali','Niger','Burkina Faso','Chad','Dem. Rep. Congo','Antarctica','Fr. S. Antarctic Lands']);
function hash(s) { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
function fare(name) { if (NODATA.has(name)) return null; if (P[name] != null) return P[name]; return 760 + (hash(name) % 700); }
const BINS = ['#30D158', '#A4D63C', '#FFD60A', '#FF9F0A', '#FF453A'];
const bin = p => p <= 300 ? 0 : p <= 500 ? 1 : p <= 800 ? 2 : p <= 1100 ? 3 : 4;
const GREY = '#8E8E93';
const byName = new Map(feats.map(f => [f.properties.name, f]));

const MODE = process.env.MODE || 'standard';
const BM = fs.readFileSync(MODE === 'satellite' ? 'bluemarble-4096.jpg' : 'standard-4096.jpg').toString('base64');
const LAND50 = JSON.parse(fs.readFileSync('node_modules/world-atlas/land-50m.json', 'utf8'));
const LANDF = feature(LAND50, LAND50.objects.land);

function arcPts(proj, c, a, b, { h = 0.14, bulge = 0, n = 72 } = {}) {
  const it = geoInterpolate(a, b), d = geoDistance(a, b), out = [];
  const pa = proj(a), pb = proj(b); let nx = -(pb[1] - pa[1]), ny = pb[0] - pa[0]; const L = Math.hypot(nx, ny) || 1; nx /= L; ny /= L;
  const chord = L;
  for (let i = 0; i <= n; i++) {
    const t = i / n, p = proj(it(t)), k = 1 + h * d * Math.sin(Math.PI * t), o = bulge * chord * Math.sin(Math.PI * t);
    out.push([c[0] + (p[0] - c[0]) * k + nx * o, c[1] + (p[1] - c[1]) * k + ny * o]);
  }
  return out;
}
const arcD = pts => 'M' + pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L');

const ICON = {
  x: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#EBEBF5" stroke-opacity=".7" stroke-width="2" stroke-linecap="round"><path d="M3 3l8 8M11 3l-8 8"/></svg>',
  chev: '<svg width="8" height="13" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 1.5l5 5-5 5"/></svg>',
  layers: '<svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="M11 3l8 4.2-8 4.2-8-4.2z"/><path d="M3 11l8 4.2 8-4.2"/><path d="M3 14.8l8 4.2 8-4.2"/></svg>',
  loc: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"><path d="M17.5 2.5L2.8 8.6l6 2.6 2.6 6z"/></svg>',
  plane: '<svg width="16" height="16" viewBox="0 0 24 24" fill="#fff"><path d="M21 15.5v-1.7l-8-5V4.2c0-.9-.7-1.7-1.5-1.7S10 3.3 10 4.2v3.6l-8 5v1.7l8-2.4v3.7l-2 1.5v1.5l3.5-1 3.5 1v-1.5l-2-1.5v-3.7z"/></svg>',
  bus: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="12" height="9.5" rx="2"/><path d="M2 7h12M4 11.5V14M12 11.5V14"/><circle cx="5" cy="9.2" r=".5" fill="currentColor"/><circle cx="11" cy="9.2" r=".5" fill="currentColor"/></svg>',
  search: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#EBEBF5" stroke-opacity=".6" stroke-width="1.8" stroke-linecap="round"><circle cx="7" cy="7" r="4.6"/><path d="M10.5 10.5L14 14"/></svg>',
};
const statusBar = () => '<div class="status"><span class="time">9:41</span><div class="island"></div><span class="sicons">' +
 '<svg width="18" height="12" viewBox="0 0 18 12" fill="#fff"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>' +
 '<svg width="16" height="12" viewBox="0 0 16 12" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"><path d="M1.5 4.2a9.5 9.5 0 0 1 13 0"/><path d="M4 7a6 6 0 0 1 8 0"/><circle cx="8" cy="10" r="1" fill="#fff" stroke="none"/></svg>' +
 '<svg width="27" height="13" viewBox="0 0 27 13" fill="none"><rect x=".5" y=".5" width="23" height="12" rx="3.5" stroke="#fff" opacity=".4"/><rect x="2" y="2" width="20" height="9" rx="2" fill="#fff"/><path d="M25 4.5v4c.8-.3 1.5-1.1 1.5-2s-.7-1.7-1.5-2z" fill="#fff" opacity=".5"/></svg></span></div>';

const CSS = String.raw`
*{box-sizing:border-box;margin:0;padding:0}html,body{width:393px;height:852px;overflow:hidden;background:#000}
body{position:relative;color:#fff;font-family:"SF Pro Text","SF Pro",Inter,-apple-system,sans-serif;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;font-feature-settings:"tnum" 1,"cv11" 1}
canvas#globe{position:absolute;left:0;top:0;width:393px;height:852px}svg.g{position:absolute;left:0;top:0}
.status{position:absolute;left:0;top:0;width:393px;height:59px;z-index:9}.time{position:absolute;left:34px;top:19px;font:600 16px/22px Inter,sans-serif}
.island{position:absolute;left:133.5px;top:11px;width:126px;height:37px;border-radius:19px;background:#000}.sicons{position:absolute;right:28px;top:21px;display:flex;gap:6px;align-items:center}
.home{position:absolute;left:129.5px;bottom:8px;width:134px;height:5px;border-radius:3px;background:#fff;z-index:20}
.scrim{position:absolute;left:0;top:0;width:393px;height:150px;background:linear-gradient(rgba(0,0,0,.55),rgba(0,0,0,0));pointer-events:none}.title{position:absolute;left:20px;top:66px;font:600 20px/24px Inter;letter-spacing:-.01em}
.btn{position:absolute;right:16px;width:44px;height:44px;border-radius:22px;background:rgba(44,44,46,.82);display:flex;align-items:center;justify-content:center;border:.5px solid rgba(255,255,255,.12)}
.legend{position:absolute;left:20px;top:100px}.legend .cap{font:500 11px/14px Inter;color:rgba(235,235,245,.72)}.legend .bar{display:flex;gap:2px;margin-top:6px}.legend .bar i{display:block;width:18px;height:6px;border-radius:3px}
.legend .ax{display:flex;justify-content:space-between;width:98px;margin-top:4px;font:500 10px/12px Inter;color:rgba(235,235,245,.72)}.legend .nf{display:flex;align-items:center;gap:6px;margin-top:6px;font:500 10px/12px Inter;color:rgba(235,235,245,.72)}.legend .nf i{display:block;width:10px;height:6px;border-radius:3px;background:#8E8E93;opacity:.8}
.pill.edge{box-shadow:inset 0 0 0 .5px rgba(255,255,255,.18)}.pill{position:absolute;display:flex;align-items:center;gap:6px;height:24px;padding:0 9px 0 7px;border-radius:12px;background:rgba(28,28,30,.88);font:500 12px/16px Inter;white-space:nowrap;transform:translate(-50%,-50%)}
.pill i{display:block;width:8px;height:8px;border-radius:50%}.pill b{font-weight:600}
.pill.deal{height:30px;padding:0 12px 0 10px;border-radius:15px;background:#7A3FC9;font-size:13px}.pill.deal i{background:#fff}.pill.deal b{font-size:14px}
.pill.sel{height:28px;border-radius:14px;background:#0A66E8;font-size:13px;padding:0 11px 0 9px}.pill.sel i{background:#fff}.pill.sel b{font-size:14px}
.pill.ground{background:rgba(28,28,30,.88);color:#fff;gap:5px}
.sheet{position:absolute;left:0;right:0;bottom:0;border-radius:12px 12px 0 0;background:rgba(28,28,30,.86);backdrop-filter:blur(30px) saturate(1.4);border-top:.5px solid rgba(255,255,255,.14);z-index:10}
.grab{position:absolute;left:50%;top:6px;width:36px;height:5px;margin-left:-18px;border-radius:3px;background:rgba(235,235,245,.3)}
.seg{display:flex;height:32px;padding:2px;border-radius:9px;background:rgba(118,118,128,.24);gap:0}.seg div{flex:1;display:flex;align-items:center;justify-content:center;font:500 13px/18px Inter;border-radius:7px;color:#fff}.seg div.on{background:#636366;font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.3)}
.sec{color:rgba(235,235,245,.62)}.row{position:absolute;left:20px;right:20px;display:flex;align-items:center}
.rk{width:22px;font:500 15px/20px Inter;color:rgba(235,235,245,.6)}.nm{font:600 17px/22px Inter}.sb{font:400 13px/18px Inter;color:rgba(235,235,245,.62)}.pr{margin-left:auto;text-align:right;font:600 20px/24px Inter}.dealtag{font:600 11px/14px Inter;color:#BF5AF2;letter-spacing:.04em}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:10px;flex:none}
`;

function globeScript(cfg) {
  return '<script src="node_modules/d3-array/dist/d3-array.min.js"></script><script src="node_modules/d3-geo/dist/d3-geo.min.js"></script><script>' +
  'window.CFG=' + JSON.stringify({ ...cfg, mode: MODE }) + ';window.TEX="data:image/jpeg;base64,' + BM + '";' +
  String.raw`
(async()=>{
const {cx,cy,R,rot,lift,mode}=CFG, S=3;
const img=new Image(); img.src=TEX; await img.decode();
const t=document.createElement('canvas'); t.width=img.width; t.height=img.height; const tc=t.getContext('2d'); tc.drawImage(img,0,0);
const T=tc.getImageData(0,0,t.width,t.height).data, tw=t.width, th=t.height;
const proj=d3.geoOrthographic().scale(R).translate([cx,cy]).rotate(rot).clipAngle(90);
const cv=document.getElementById('globe'); cv.width=393*S; cv.height=852*S; const ctx=cv.getContext('2d');
ctx.fillStyle='#000'; ctx.fillRect(0,0,cv.width,cv.height);
// atmosphere: thin edge only
const g=ctx.createRadialGradient(cx*S,cy*S,R*S*0.985,cx*S,cy*S,R*S*1.045);
g.addColorStop(0,'rgba(120,170,255,0.50)'); g.addColorStop(0.35,'rgba(110,160,255,0.20)'); g.addColorStop(1,'rgba(90,140,255,0)');
ctx.fillStyle=g; ctx.beginPath(); ctx.arc(cx*S,cy*S,R*S*1.05,0,Math.PI*2); ctx.fill();
const ax=Math.floor((cx-R-2)*S), ay=Math.floor((cy-R-2)*S), ax2=ax+Math.ceil((2*R+4)*S), ay2=ay+Math.ceil((2*R+4)*S); const x0=Math.max(0,ax), y0=Math.max(0,ay), bw=Math.min(cv.width,ax2)-x0, bh=Math.min(cv.height,ay2)-y0;
const out=ctx.createImageData(bw,bh), D=out.data;
const L=[-0.42,-0.5,0.76], ll=Math.hypot(...L); L[0]/=ll;L[1]/=ll;L[2]/=ll;
for(let j=0;j<bh;j++)for(let i=0;i<bw;i++){
  const x=(x0+i+.5)/S, y=(y0+j+.5)/S, dx=x-cx, dy=y-cy, d=Math.hypot(dx,dy);
  if(d>R+.5) continue;
  const p=proj.invert([x,y]); if(!p) continue;
  let u=(p[0]+180)/360*tw, v=(90-p[1])/180*th; u=((u%tw)+tw)%tw; v=Math.min(th-1.001,Math.max(0,v));
  const ux=Math.floor(u), vy=Math.floor(v), fu=u-ux, fv=v-vy, ux2=(ux+1)%tw;
  const idx=(a,b)=>(b*tw+a)*4; let r=0,gg=0,b=0;
  for(let c=0;c<3;c++){const a=T[idx(ux,vy)+c],bb=T[idx(ux2,vy)+c],cc=T[idx(ux,vy+1)+c],dd=T[idx(ux2,vy+1)+c]; const val=(a*(1-fu)+bb*fu)*(1-fv)+(cc*(1-fu)+dd*fu)*fv; if(c==0)r=val; else if(c==1)gg=val; else b=val;}
  if(mode==='satellite'){ const m=Math.max(0,Math.min(1,((b-Math.max(r,gg))-18)/20))*Math.max(0,Math.min(1,(110-(r+gg))/40)); const e=(b-70); const orr=Math.max(0,16+e*0.3), og=Math.max(0,52+e*0.8), ob=Math.max(0,114+e*1.2); r=r*(1-m)+orr*m; gg=gg*(1-m)+og*m; b=b*(1-m)+ob*m; }
  const nx=dx/R, ny=dy/R, nz=Math.sqrt(Math.max(0,1-nx*nx-ny*ny));
  const dif=Math.max(0,nx*L[0]+ny*L[1]+nz*L[2]);
  let k, rim;
  if(mode==='satellite'){ k=0.7+0.42*Math.pow(dif,0.9); k*=0.8+0.2*Math.pow(nz,0.45); rim=Math.pow(1-nz,2.6)*0.55; }
  else { k=0.92+0.08*dif; k*=0.88+0.12*Math.pow(nz,0.6); rim=Math.pow(1-nz,3.0)*0.30; }
  r=r*k*(1-rim)+90*rim; gg=gg*k*(1-rim)+140*rim; b=b*k*(1-rim)+235*rim;
  const o=(j*bw+i)*4; D[o]=Math.min(255,r); D[o+1]=Math.min(255,gg); D[o+2]=Math.min(255,b); D[o+3]=255*Math.max(0,Math.min(1,R-d+.5));
}
const tmp=document.createElement('canvas'); tmp.width=bw; tmp.height=bh; tmp.getContext('2d').putImageData(out,0,0);
ctx.drawImage(tmp,x0,y0);
document.body.setAttribute('data-ready','1');
})();
</script>`;
}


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
  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=393,initial-scale=1"><style>' + CSS + ANTCSS + extraCss + '</style></head><body><canvas id="globe"></canvas>' + inner + statusBar() + '<div class="home"></div>' + globeScript(cfg) + '</body></html>';
  fs.writeFileSync(name + '.html', html);
}
const dcDot = (proj) => { const [x, y] = proj(DC); return '<circle cx="' + x + '" cy="' + y + '" r="9" fill="#0A84FF" fill-opacity=".25"/><circle cx="' + x + '" cy="' + y + '" r="5.5" fill="#0A84FF" stroke="#fff" stroke-width="2"/>'; };
const under = d => '<path d="' + d + '" fill="none" stroke="rgba(0,0,0,.45)" stroke-width="4.2" stroke-linecap="round"/>';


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
