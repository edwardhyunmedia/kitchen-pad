// Playwright + Chrome: node --test tests/tablet.cjs
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { join, extname } = require('node:path');

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.woff2': 'font/woff2', '.webp': 'image/webp', '.txt': 'text/plain', '.bin': 'application/octet-stream' };
const server = createServer(async (req, res) => {
  let path = new URL(req.url, 'http://localhost').pathname;
  if (path.endsWith('/')) path += 'index.html';
  try {
    const type = types[extname(path)];
    if (!type) return res.writeHead(404).end();
    const data = await readFile(join(__dirname, '..', path));
    res.writeHead(200, { 'Content-Type': type }).end(data);
  } catch { res.writeHead(404).end(); }
});
let browser, base;
before(async () => {
  browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/';
});
after(async () => { server.close(); await browser?.close(); });

function scenario(name, run, time = '2028-02-29T12:00:00+09:00') {
  test(name, { timeout: 20000 }, async t => {
    const context = await browser.newContext({ baseURL: base, hasTouch: true,
      viewport: { width: 533, height: 853 }, timezoneId: 'Asia/Seoul' });
    t.after(() => context.close());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(4000);
    await page.clock.install({ time: new Date(time) });
    await page.goto('shared/style.css');
    await page.addInitScript(() => {
      window.fully = {
        brightness: 185,
        getScreenBrightness() { return this.brightness; },
        setScreenBrightness(value) { this.brightness = value; },
      };
      const nativeFetch = window.fetch;
      window.fetch = (url, opts) => new URL(url, location.href).origin === location.origin
        ? nativeFetch(url, opts) : Promise.reject(Error('offline'));
    });
    await run(page);
    assert.deepEqual(errors, []);
  });
}

const read = (page, key) => page.evaluate(k => JSON.parse(localStorage.getItem('kp.' + k)), key);
const seed = (page, data) => page.evaluate(values => {
  for (const [key, value] of Object.entries(values)) localStorage.setItem('kp.' + key, JSON.stringify(value));
}, data);
const meds = times => ({ people: [{ id: 'p', name: 'A', meds: [{ id: 'm', name: 'B', times }] }] });

for (const id of ['big', 'photo', 'album', 'ana', 'mini', 'flow', 'cal', 'mod']) {
  scenario('face persists after reload: ' + id, async page => {
    await page.goto('?pick');
    await page.tap('#pstrip [data-face="' + id + '"]');
    await page.tap('#tg-date');
    await page.tap('#pick-done');
    await page.reload();
    await page.waitForSelector('#face-layer > *');
    const { face } = await read(page, 'settings');
    assert.equal(face.id, id);
    assert.equal(face.showDate, false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 533);
  });
}

scenario('home → embedded apps → home, repeated', async page => {
  await page.goto('/');
  await page.touchscreen.tap(250, 380);
  for (const id of ['meds', 'coffee', 'cal', 'settings', 'coffee']) {
    await page.tap('[data-id="app:' + id + '"]');
    await page.frameLocator('#appframe').locator('#back, #home-btn').tap();
    await page.waitForSelector('#appview.open', { state: 'detached' });
  }
});

scenario('offline cold paths and unrelated caches', async page => {
  await page.evaluate(() => caches.open('another-app').then(() => true));
  await page.goto('/');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert.ok(await page.evaluate(() => caches.has('another-app')));
  await page.context().setOffline(true);
  for (const path of ['calendar/', 'weather/', 'coffee/', 'meds/', 'settings/', '/']) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(path === '/' ? '#grid > *' : '#back, #home-btn');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 533);
  }
});

scenario('timer start, pause, resume, finish, restart and reset', async page => {
  await page.goto('coffee/');
  await page.locator('.ctile').first().tap();
  await page.tap('#info-start');
  await page.tap('#t-play');
  await page.clock.fastForward(3000);
  await page.tap('#t-play');
  const paused = await read(page, 'coffee.run');
  assert.equal(paused.since, null);
  assert.ok(paused.acc >= 3000);
  await page.clock.fastForward(5000);
  assert.deepEqual(await read(page, 'coffee.run'), paused);
  await page.tap('#t-play');
  await page.clock.fastForward(600000);
  await page.waitForSelector('.tm.done');
  assert.equal((await read(page, 'coffee.run')).since, null);
  await page.tap('#t-play');
  assert.equal((await read(page, 'coffee.run')).acc, 0);
  await page.tap('#t-reset');
  assert.equal(await read(page, 'coffee.run'), null);
  await page.tap('#t-close');
});

scenario('triple tap delete cannot remove adjacent recipe', async page => {
  await page.goto('coffee/');
  await page.tap('#open-edit');
  const count = await page.locator('[data-delrecipe]').count();
  for (let i = 0; i < 3; i++) await page.tap('[data-delrecipe="0"]');
  assert.equal(await page.locator('[data-delrecipe]').count(), count - 1);
});

scenario('removing final step cannot silently delete recipe', async page => {
  await page.goto('coffee/');
  await page.tap('#open-edit');
  await page.tap('[data-addrecipe]');
  const index = await page.locator('[data-delrecipe]').count() - 1;
  const step = page.locator('[data-delstep="' + index + '.0"]');
  if (await step.isEnabled()) await step.tap();
  await page.tap('#edit-done');
  assert.equal(await page.locator('.ctile').count(), index + 1);
});

scenario('photo upload, reload, restore default', async page => {
  await page.goto('coffee/');
  await page.tap('#open-edit');
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
  await page.setInputFiles('[data-photo="0"]', { name: 'test.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.waitForSelector('#edit-body img[src^="blob:"]', { state: 'attached' });
  await page.tap('#edit-done');
  await page.reload();
  await page.waitForSelector('#recipes img[src^="blob:"]');
  await page.tap('#open-edit');
  await page.tap('[data-unphoto="0"]');
  await page.waitForSelector('#recipes img[src^="blob:"]', { state: 'detached' });
});

scenario('medication history rolls over leap day while visible', async page => {
  await seed(page, { 'meds.config': meds(['23:59']) });
  await page.goto('meds/');
  await page.tap('.mtile2');
  await page.tap('#tab-hist');
  const counts = page.locator('#hist .cnt');
  assert.equal(await counts.first().innerText(), '1/1');
  await page.clock.fastForward(130000);
  assert.deepEqual((await counts.allInnerTexts()).slice(0, 2), ['0/1', '1/1']);
}, '2028-02-29T23:58:00+09:00');

scenario('snooze across year end, reload, record against original date', async page => {
  await seed(page, { 'meds.config': meds(['23:55']) });
  await page.goto('/');
  await page.tap('.a-later');
  await page.clock.fastForward(580000);
  assert.equal(await page.locator('.alarm.open').count(), 0);
  await page.clock.fastForward(40000);
  await page.reload();
  await page.tap('.a-stop');
  assert.deepEqual(Object.keys(await read(page, 'meds.log')), ['2027-12-31|p|m|23:55']);
}, '2027-12-31T23:55:00+09:00');

scenario('night brightness control off and on during night', async page => {
  await page.goto('settings/');
  const brightness = () => page.evaluate(() => fully.brightness);
  assert.equal(await brightness(), 90);
  await page.tap('#night-dim');
  assert.equal(await brightness(), 185);
  await page.tap('#night-dim');
  assert.equal(await brightness(), 90);
  await page.clock.fastForward(125000);
  assert.equal(await brightness(), 12);
  await page.touchscreen.tap(240, 350);
  assert.equal(await brightness(), 90);
  await page.clock.fastForward(3600000);
  assert.equal(await brightness(), 185);
}, '2028-02-29T05:20:00+09:00');

scenario('coffee widget → home → timer → pause → reload → resume → background finish', async page => {
  await page.goto('/');
  await page.touchscreen.tap(250, 380);
  await page.locator('#grid [data-play]').first().tap();
  const frame = page.frameLocator('#appframe');
  const live = page.locator('#coffee-live');
  await frame.locator('#t-home').tap();
  await live.tap();
  await frame.locator('#t-play').tap();
  await frame.locator('#t-home').tap();
  await live.waitFor();
  assert.match(await live.innerText(), /일시정지/);
  await page.reload();
  await live.tap();
  await frame.locator('#t-play').tap();
  await frame.locator('#t-home').tap();
  await live.waitFor();
  await page.clock.fastForward(600000);
  assert.equal((await read(page, 'coffee.run')).since, null);
  assert.equal(await live.isVisible(), false);
});

scenario('calendar month buttons keep the agenda in the visible month', async page => {
  await page.goto('calendar/?d=2028-01-31');
  for (const date of ['2월 29일', '3월 29일']) {
    await page.tap('#next');
    assert.ok((await page.innerText('#agenda h2')).startsWith(date));
    assert.equal(await page.locator('.day.sel:not(.out)').count(), 1);
  }
  await page.tap('#prev');
  assert.equal(await page.innerText('.day.sel'), '29');
});

scenario('failed weather refresh preserves last update timestamp', async page => {
  const at = await page.evaluate(() => Date.now() - 300000);
  await seed(page, { settings: { weather: true }, 'weather.cache': { at, temp: 7, max: 9, min: 2, code: 1 } });
  await page.goto('weather/');
  await page.tap('#reload');
  assert.equal((await read(page, 'weather.cache')).at, at);
  assert.match(await page.innerText('.upd'), /5분 전/);
});

scenario('switching calendar account invalidates previously cached reminders and photos', async page => {
  const calUrl = 'https://script.google.com/macros/first';
  await seed(page, { settings: { calUrl }, 'cal.snooze': { old: { until: 1 } },
    'album.cache': { at: 1, photos: [] }, 'cal.cache': { at: 1, data: { events: [] } } });
  await page.goto('settings/#cal=' + encodeURIComponent('https://script.google.com/macros/second'));
  assert.deepEqual(await read(page, 'cal.snooze'), {});
  assert.equal(await read(page, 'album.cache'), null);
  assert.equal(await read(page, 'cal.cache'), null);
});

scenario('first touch only wakes dimmed screen, second touch activates control', async page => {
  await page.goto('meds/');
  await page.clock.fastForward(125000);
  assert.equal(await page.evaluate(() => fully.brightness), 12);
  const button = await page.locator('#open-settings').boundingBox();
  const tap = () => page.touchscreen.tap(button.x + button.width / 2, button.y + button.height / 2);
  await tap();
  assert.equal(await page.locator('#settings.open').count(), 0);
  await tap();
  await page.waitForSelector('#settings.open');
}, '2028-02-29T01:00:00+09:00');

scenario('18 simultaneous alarms scroll without hiding either action', async page => {
  const config = meds(['12:00']);
  config.people[0].meds = Array.from({ length: 18 }, (_, id) => ({ id, name: 'Test ' + id, times: ['12:00'] }));
  await seed(page, { 'meds.config': config });
  await page.goto('/');
  await page.waitForSelector('.alarm.open');
  assert.equal(await page.locator('.alarm li').count(), 18);
  assert.ok(await page.locator('.a-mid').evaluate(el => el.scrollHeight > el.clientHeight));
  for (const selector of ['.a-stop', '.a-later']) {
    const rect = await page.locator(selector).boundingBox();
    assert.ok(rect.y >= 0 && rect.y + rect.height <= 853);
  }
  await page.tap('.a-stop');
  assert.equal(Object.keys(await read(page, 'meds.log')).length, 18);
});

for (const [app, edit, field, done, key] of [
  ['meds', '#open-settings', '[data-pname="0"]', '#close-settings', 'meds.config'],
  ['coffee', '#open-edit', '[data-f="0.name"]', '#edit-done', 'coffee.recipes'],
]) {
  scenario(app + ' — keep unsaved edits through inactivity and save after wake', async page => {
    await seed(page, { settings: { idleSec: 5 } });
    await page.goto('/');
    await page.touchscreen.tap(250, 380);
    await page.tap('[data-id="app:' + app + '"]');
    const frame = page.frameLocator('#appframe');
    await frame.locator(edit).tap();
    await frame.locator(field).fill('수정 중');
    await page.clock.fastForward(65000);
    await page.clock.fastForward(1000);
    assert.equal(await frame.locator(field).inputValue(), '수정 중');
    await frame.locator(done).tap();
    const saved = await read(page, key);
    assert.equal((saved.people || saved)[0].name, '수정 중');
  });
}

scenario('photo face updates immediately after choosing and removing a local image', async page => {
  await seed(page, { settings: { face: { id: 'photo' } } });
  await page.goto('/');
  await page.touchscreen.tap(250, 380);
  await page.tap('[data-id="app:settings"]');
  const frame = page.frameLocator('#appframe');
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
  await frame.locator('#home-btn svg').waitFor();
  await frame.locator('#del-photo:disabled').waitFor();
  await frame.locator('#file2').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await frame.locator('#del-photo:enabled').waitFor();
  await page.waitForSelector('#slides.on .sl.on', { state: 'attached' });
  page.once('dialog', dialog => dialog.accept());
  await frame.locator('#del-photo').tap();
  await page.waitForSelector('#slides.on', { state: 'detached' });
});

scenario('unreadable photo keeps recipe editor usable', async page => {
  await page.goto('coffee/');
  await page.tap('#open-edit');
  const message = page.waitForEvent('dialog').then(async dialog => {
    await dialog.dismiss();
    return dialog.message();
  });
  await page.setInputFiles('[data-photo="0"]', { name: 'corrupt.png', mimeType: 'image/png', buffer: Buffer.from('invalid') });
  assert.match(await message, /저장하지 못했어요/);
  await page.tap('#edit-done');
  assert.ok(await page.locator('.ctile').count());
});

scenario('delayed calendar response keeps medication alarm in front', async page => {
  await seed(page, { settings: { calUrl: 'https://script.google.com/macros/test' }, 'meds.config': meds(['12:01']) });
  await page.addInitScript(() => {
    const original = window.fetch;
    window.fetch = (url, options) => String(url).startsWith('https://script.google.com/')
      ? new Promise(resolve => setTimeout(() => resolve(Response.json({
        events: [{ title: 'Meeting', start: new Date(Date.now() + 60000) }],
      })), 35000))
      : original(url, options);
  });
  await page.goto('/');
  await page.clock.fastForward(5000);
  await page.clock.fastForward(20000);
  await page.clock.fastForward(20000);
  assert.match(await page.innerText('.alarm.open ul'), /A B/);
  await page.tap('.a-stop');
  await page.clock.fastForward(60000);
  assert.match(await page.innerText('.alarm.open ul'), /Meeting/);
}, '2028-02-29T12:00:45+09:00');

scenario('slow album image loads once and a superseded image cannot replace it', async page => {
  await page.goto('meds/');
  const result = await page.evaluate(async () => {
    const { createSlides } = await import('/shared/slides.js');
    const root = document.createElement('div');
    root.innerHTML = '<div class="sl"></div><div class="sl"></div>';
    const requests = [];
    window.Image = class {
      naturalWidth = 640;
      naturalHeight = 480;
      set src(value) { requests.push(this); }
    };
    const slides = createSlides(root);
    for (let i = 0; i < 10; i++) slides.show('blob:first');
    requests[0].onload();
    const first = slides.current;
    slides.show('blob:second');
    slides.show('blob:first');
    requests.at(-1).onload();
    return [first, slides.current, requests.length];
  });
  assert.deepEqual(result, ['blob:first', 'blob:first', 2]);
});

async function countChimes(page) {
  await page.addInitScript(() => {
    window.chimes = 0;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when) {
      // Each two-tone chime starts with 880 Hz.
      if (this.frequency.value === 880) window.chimes++;
      return start.call(this, when);
    };
  });
}

scenario('alarm rings three times and keeps the popup until acknowledged', async page => {
  await countChimes(page);
  await seed(page, { 'meds.config': meds(['12:00']) });
  await page.goto('/');
  await page.waitForSelector('.alarm.open');
  await page.clock.runFor(7500);
  await page.clock.fastForward(20000);
  assert.equal(await page.evaluate(() => window.chimes), 3);
  await page.tap('.a-stop');
  assert.equal(await page.locator('.alarm.open').count(), 0);
});

scenario('alarm list grows after two chimes without restarting the count', async page => {
  await countChimes(page);
  await seed(page, { 'meds.config': meds(['11:59', '12:00']) });
  await page.goto('/');
  await page.waitForSelector('.alarm.open');
  await page.clock.runFor(2200);
  assert.equal(await page.evaluate(() => window.chimes), 2);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await page.locator('.alarm li').count(), 2);
  await page.clock.runFor(7000);
  assert.equal(await page.evaluate(() => window.chimes), 3);
  await page.tap('.a-later');
  await page.clock.fastForward(610000);
  await page.clock.runFor(5000);
  assert.equal(await page.evaluate(() => window.chimes), 6);
}, '2028-02-29T11:59:58+09:00');
