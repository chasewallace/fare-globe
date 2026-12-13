
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
const names = ['antipode-a-stitched-card','antipode-b-ladder','antipode-c-perth-nofare','antipode-d-home-edge-chip'];
const lum = c => { const f = v => { v/=255; return v<=.03928? v/12.92 : Math.pow((v+.055)/1.055,2.4); }; return .2126*f(c[0])+.7152*f(c[1])+.0722*f(c[2]); };
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: true });
for (const n of names) {
  const pg = await browser.newPage(); await pg.setViewport({ width: 393, height: 852, deviceScaleFactor: 2 });
  await pg.goto('file://' + process.cwd() + '/' + n + '.html'); await pg.waitForSelector('body[data-ready="1"]'); await pg.evaluate(() => document.fonts.ready);
  const items = await pg.evaluate(() => {
    const out = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let t; while (t = w.nextNode()) { const s = t.textContent.trim(); if (!s) continue; const el = t.parentElement; if (el.closest('script,style')) continue;
      const r = document.createRange(); r.selectNodeContents(t); const b = r.getBoundingClientRect(); const cs = getComputedStyle(el);
      out.push({ s, x: b.x, y: b.y, w: b.width, h: b.height, color: cs.color, fs: parseFloat(cs.fontSize), fw: cs.fontWeight }); }
    return out; });
  await pg.addStyleTag({ content: '*{color:transparent!important} svg *{stroke-opacity:1}' });
  const shot = (await pg.screenshot({ encoding: 'base64' }));
  const px = await pg.evaluate(async (b64) => { const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0); return { w: c.width, data: Array.from(x.getImageData(0, 0, c.width, c.height).data) }; }, shot);
  let bad = 0;
  for (const it of items) {
    const m = it.color.match(/[\d.]+/g).map(Number); const [r,g,b] = m; const a = m[3] ?? 1;
    const x0 = Math.max(0, Math.floor(it.x*2)), x1 = Math.min(px.w-1, Math.ceil((it.x+it.w)*2)), y0 = Math.max(0, Math.floor(it.y*2)), y1 = Math.min(1703, Math.ceil((it.y+it.h)*2));
    const ratios = [];
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { const o = (y*px.w+x)*4; const bg = [px.data[o], px.data[o+1], px.data[o+2]]; const fg = [r*a+bg[0]*(1-a), g*a+bg[1]*(1-a), b*a+bg[2]*(1-a)]; const L1 = lum(fg), L2 = lum(bg); ratios.push((Math.max(L1,L2)+.05)/(Math.min(L1,L2)+.05)); }
    ratios.sort((p,q)=>p-q); const p5 = ratios[Math.floor(ratios.length*.05)] ?? 0; const need = (it.fs >= 18.66 || (it.fs>=14 && it.fw>=700)) ? 3 : 4.5;
    if (p5 < need) { bad++; console.log('  LOW', n, JSON.stringify(it.s), 'p5=' + p5.toFixed(2), 'need', need); }
    if (it.x < 0 || it.x + it.w > 393 || it.y + it.h > 852) console.log('  CLIP', n, it.s);
  }
  // overlaps between text boxes
  for (let i = 0; i < items.length; i++) for (let j = i+1; j < items.length; j++) { const a = items[i], b = items[j]; const ox = Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x), oy = Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y); if (ox > 1 && oy > 3) console.log('  OVERLAP', n, JSON.stringify(a.s), JSON.stringify(b.s)); }
  console.log(n, 'texts', items.length, 'lowContrast', bad);
  await pg.close();
}
await browser.close();

