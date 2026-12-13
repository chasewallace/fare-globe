
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
let s = fs.readFileSync('fare-globe-apple-1-home.html', 'utf8');
const mini = (mode) => {
  // render a tiny globe thumbnail via canvas in page: use CSS background of the texture? simpler: use pre-rendered crops
  return '';
};
const thumbStd = fs.readFileSync('thumb-standard.png').toString('base64');
const thumbSat = fs.readFileSync('thumb-satellite.png').toString('base64');
const check = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="#0A84FF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 9.5l3.5 3.5 7.5-8"/></svg>';
const item = (t, img, on) => '<div class="litem"><div class="lthumb' + (on ? ' on' : '') + '" style="background-image:url(data:image/png;base64,' + img + ')"></div><div class="lname">' + t + '</div>' + (on ? '<div class="lcheck">' + check + '</div>' : '') + '</div>';
const pop = '<div class="pop"><div class="popttl">Map</div>' + item('Standard', thumbStd, true) + item('Satellite', thumbSat, false) + '</div>';
const css = '.pop{position:absolute;right:16px;top:115px;width:232px;border-radius:14px;background:rgba(44,44,46,.94);border:.5px solid rgba(255,255,255,.14);padding:12px 12px 14px;z-index:12;box-shadow:0 12px 40px rgba(0,0,0,.45)}' +
 '.popttl{font:600 13px/18px Inter;color:rgba(235,235,245,.62);margin:0 2px 10px}.litem{display:inline-block;width:98px;vertical-align:top;text-align:center;position:relative}.litem+.litem{margin-left:10px}' +
 '.lthumb{width:98px;height:66px;border-radius:10px;background-size:cover;background-position:center;border:2px solid transparent;box-sizing:border-box}.lthumb.on{border-color:#0A84FF}' +
 '.lname{font:500 13px/18px Inter;margin-top:6px}.lcheck{position:absolute;right:6px;top:6px;width:22px;height:22px;border-radius:11px;background:rgba(28,28,30,.9);display:flex;align-items:center;justify-content:center}';
s = s.replace('</style>', css + '</style>');
s = s.replace('<div class="home">', pop + '<div class="home">');
// active layers button
s = s.replace('<div class="btn" style="top:63px">', '<div class="btn" style="top:63px;background:rgba(10,132,255,.9)">');
fs.writeFileSync('fare-globe-apple-4-layers.html', s);
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: true });
const p = await b.newPage();
await p.setViewport({ width: 393, height: 852, deviceScaleFactor: 3 });
await p.goto('file://' + process.cwd() + '/fare-globe-apple-4-layers.html');
await p.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
await p.evaluate(() => document.fonts.ready);
await p.screenshot({ path: 'fare-globe-apple-4-layers.png' });
await b.close();
