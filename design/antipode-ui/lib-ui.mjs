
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
  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=393,initial-scale=1"><style>' + CSS + extraCss + '</style></head><body><canvas id="globe"></canvas>' + inner + statusBar() + '<div class="home"></div>' + globeScript(cfg) + '</body></html>';
  fs.writeFileSync(name + '.html', html);
}
const dcDot = (proj) => { const [x, y] = proj(DC); return '<circle cx="' + x + '" cy="' + y + '" r="9" fill="#0A84FF" fill-opacity=".25"/><circle cx="' + x + '" cy="' + y + '" r="5.5" fill="#0A84FF" stroke="#fff" stroke-width="2"/>'; };
const under = d => '<path d="' + d + '" fill="none" stroke="rgba(0,0,0,.45)" stroke-width="4.2" stroke-linecap="round"/>';

