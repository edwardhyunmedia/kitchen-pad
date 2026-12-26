import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_RECIPES, mergeSeeds, timerState, startRun, pauseRun, runElapsed } from '../coffee/logic.js';
import { isNight } from '../shared/night-logic.js';
import { monthCells, getEvents, dueAlerts } from '../shared/calendar.js';
import { getWeather, parse, isFresh } from '../shared/weather.js';
import { getAlbum } from '../shared/album.js';
import { setStorage, save, load } from '../shared/store.js';
import { WIDGET_SIZES, nextSize } from '../shared/layout.js';

for (const recipe of mergeSeeds(DEFAULT_RECIPES, []).recipes) {
  test(recipe.name + ' — every second, step boundary, pause and resume', () => {
    const timeline = recipe.steps.flatMap((step, index) =>
      Array.from({ length: step.sec }, (_, i) => ({ stepIndex: index, stepRemaining: step.sec - i })));
    for (const [second, expected] of timeline.entries()) {
      const start = startRun(null, recipe.id, 0);
      const pause = pauseRun(start, second * 1000);
      const resume = startRun(pause, recipe.id, 600000);
      assert.equal(runElapsed(pause, 600000), second);
      assert.deepEqual(timerState(recipe, runElapsed(resume, 600999)), {
        ...expected, totalRemaining: timeline.length - second, done: false,
      });
    }
    assert.equal(timerState(recipe, timeline.length).done, true);
  });
}

for (const [id, sizes] of Object.entries(WIDGET_SIZES)) {
  test(id + ' — size cycle from every supported starting position', () => {
    for (const start of sizes) {
      let size = start;
      const seen = new Set();
      for (let i = 0; i < sizes.length; i++) {
        size = nextSize(id, { [id]: size });
        seen.add(size);
      }
      assert.deepEqual(seen, new Set(sizes));
      assert.equal(size, start);
    }
  });
}

for (const year of [2000, 2027, 2028, 2100]) {
  test('calendar — all months of ' + year, () => {
    for (let month = 0; month < 12; month++) {
      const cells = monthCells(year, month);
      assert.equal(cells[0].date.getDay(), 0);
      assert.equal(cells.at(-1).date.getDay(), 6);
      assert.equal(cells.filter(c => !c.out).length, new Date(year, month + 1, 0).getDate());
      for (const [i, cell] of cells.entries()) {
        const day = new Date(cells[0].date);
        day.setDate(day.getDate() + i);
        assert.deepEqual(cell.date, day);
      }
    }
  });
}

for (const [from, to, duration] of [['22:30','06:15',465], ['00:00','06:00',360], ['12:01','12:02',1],
  ['23:59','00:00',1], ['12:00','12:00',0], ['25:00','02:00',0], ['00:60','05:00',0]]) {
  test('night — full day ' + from + ' to ' + to, () => {
    let count = 0;
    for (let minute = 0; minute < 1440; minute++) {
      if (isNight(new Date(2028, 1, 29, 0, minute), from, to)) count++;
    }
    assert.equal(count, duration);
  });
}

test('calendar — exact notification boundaries and acknowledgment', () => {
  const start = new Date(2028, 2, 1);
  for (const min of [1, 5, 10, 30, 60]) {
    const events = [{ id: 'event', start }];
    for (const delta of [-min * 60000 - 1, -min * 60000, 0, 300000, 300001]) {
      const now = new Date(+start + delta);
      const due = dueAlerts(events, now, min, {});
      assert.equal(due.length, Number(delta >= -min * 60000 && delta <= 300000));
      if (due.length) assert.deepEqual(dueAlerts(events, now, min, { [due[0].ackKey]: true }), []);
    }
  }
});

const forecast = { current: { temperature_2m: 0 }, daily: { temperature_2m_max: [1], temperature_2m_min: [-1] } };
test('weather — valid zero, incomplete temperatures and clock rollback', () => {
  assert.equal(parse(forecast, 1).temp, 0);
  for (const temp of [null, undefined, 'bad', Infinity]) {
    assert.equal(parse({ ...forecast, current: { temperature_2m: temp } }, 1), null);
    assert.equal(parse({ ...forecast, daily: { ...forecast.daily, temperature_2m_min: [temp] } }, 1), null);
  }
  assert.equal(isFresh({ at: 100 }, 99), false);
});

for (const [name, fetchData, data, empty, cache] of [
  ['weather', getWeather, forecast, null, 'weather.cache'],
  ['calendar', getEvents, { events: [{ title: 'old', start: '2028-02-29' }] }, [], 'cal.cache'],
  ['album', getAlbum, { photos: [{ url: 'https://example.icloud-content.com/test' }] }, { photos: [] }, 'album.cache'],
]) {
  for (const failure of [false, true]) {
    test(name + ' — disabling while waiting for ' + (failure ? 'network error' : 'response'), async t => {
      const store = new Map();
      setStorage({ getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) });
      t.after(() => setStorage(null));
      const request = Promise.withResolvers();
      const fetch = t.mock.method(globalThis, 'fetch', () => request.promise);
      assert.deepEqual(await fetchData(), empty);
      assert.equal(fetch.mock.callCount(), 0);
      save('settings', { weather: true, album: true, calUrl: 'https://script.google.com/macros/test' });
      const pending = fetchData();
      assert.equal(fetch.mock.callCount(), 1);
      save('settings', {});
      if (failure) request.reject(Error('offline'));
      else request.resolve(Response.json(data));
      assert.deepEqual(await pending, empty);
      assert.equal(load(cache, null), null);
    });
  }
}
