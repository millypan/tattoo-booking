import assert from 'node:assert/strict';
import test from 'node:test';
process.env.NOTION_TOKEN = 'test-token';
process.env.BOOKINGS_DB = 'bookings';
process.env.SLOTS_DB = 'slots';
const { createNotionRequestQueue, syncBookingMinimalSchedules, syncMissingMinimalSchedules, syncTattooTimes } = await import('../lib/notion.js');
const date = '2026-11-02T11:00:00+08:00';
function booking(extra = {}) {
  return { id: 'target', parent: { database_id: 'bookings' }, properties: {
    '工作行程時間': { date: { start: date } }, '行程分類': { select: { name: '補色' } },
    '狀態': { select: { name: '時間已確認' } }, ...extra,
  } };
}
function mock(t, target, existing = null, related = null, slot = null) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname.replace('/v1', '');
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ path, method: options.method, body });
    let result;
    if (path === '/pages/target' && options.method === 'GET') result = target;
    else if (related && path === `/pages/${related.id}` && options.method === 'GET') result = related;
    else if (path === '/databases/bookings') result = { properties: { '極簡排程': { relation: { database_id: 'minimal' } } } };
    else if (path === '/databases/bookings/query') result = { results: [target] };
    else if (path === '/databases/slots/query') result = { results: slot ? [slot] : [] };
    else if (path === '/databases/minimal/query') result = { results: existing ? [existing] : [] };
    else if (path.startsWith('/pages') && ['POST', 'PATCH'].includes(options.method)) result = { id: 'written', ...body };
    else throw new Error('Unexpected ' + options.method + ' ' + path);
    return { ok: true, json: async () => result };
  };
  t.after(() => { globalThis.fetch = original; });
  return calls;
}
const writes = calls => calls.filter(c => c.path.startsWith('/pages') && c.method !== 'GET');

test('webhook handles only the changed booking, without a global booking scan', async t => {
  const item = booking({ '類型': { select: { name: '客製圖' } }, '刺青時間': { date: { start: date } } });
  const calls = mock(t, item);
  await syncBookingMinimalSchedules(item.id);
  assert.equal(calls.some(c => c.path === '/databases/bookings/query'), false);
  assert.ok(writes(calls).length > 0);
  for (const c of writes(calls).filter(c => c.body.properties['關聯預約'])) assert.deepEqual(c.body.properties['關聯預約'].relation, [{ id: 'target' }]);
});

test('backup repairs an existing touch-up time instead of only filling empty relations', async t => {
  const item = booking();
  const calls = mock(t, item, { id: 'minimal-target', properties: { '時間': { date: { start: '2026-11-02T09:00:00+08:00' } } } });
  assert.equal(await syncMissingMinimalSchedules({ reconcile: true }), 1);
  const write = writes(calls).find(c => c.path === '/pages/minimal-target');
  assert.equal(write.body.properties['時間'].date.start, date);
  assert.equal(write.body.properties['排程'].title[0].text.content, '11:00 補色');
  const filter = calls.find(c => c.path === '/databases/bookings/query').body.filter;
  assert.equal(filter.and.some(c => c.property === '極簡排程'), false);
});

test('matching instants and manually cancelled schedules cause no writes', async t => {
  for (const properties of [
    { '時間': { date: { start: '2026-11-02T03:00:00Z' } } },
    { '時間': { date: { start: '2026-11-02T01:00:00Z' } }, '狀態': { select: { name: '已取消' } } },
  ]) {
    const calls = mock(t, booking(), { id: 'minimal-target', properties });
    assert.equal(await syncMissingMinimalSchedules({ reconcile: true }), 0);
    assert.deepEqual(writes(calls), []);
  }
});

test('consultation remains separate after category advances to fully paid tattoo', async t => {
  const tattoo = '2026-11-07T11:00:00+08:00';
  const item = booking({ '行程分類': { select: { name: '刺青已付全額' } }, '類型': { select: { name: '客製圖' } }, '刺青時間': { date: { start: tattoo } } });
  const calls = mock(t, item);
  await syncBookingMinimalSchedules(item.id);
  const schedules = writes(calls).filter(c => c.body.properties['時間']);
  assert.ok(schedules.some(c => c.body.properties['類型'].select.name === '諮詢' && c.body.properties['時間'].date.start === date));
  assert.ok(schedules.some(c => c.body.properties['類型'].select.name === '刺青' && c.body.properties['時間'].date.start === tattoo));
  assert.ok(writes(calls).some(c => c.path === '/pages/target' && c.body.properties['諮詢時間'].date.start === date));
});

test('targeted tattoo sync ignores completed, cancelled, archived and ineligible bookings', async t => {
  const calls = mock(t, booking());
  for (const item of [booking(), { ...booking(), archived: true }, booking({ '狀態': { select: { name: '完成' } } }), booking({ '狀態': { select: { name: '取消' } } })]) await syncTattooTimes(item);
  assert.deepEqual(calls, []);
});

test('scheduled tattoo sync retains the full booking query', async t => {
  const calls = mock(t, booking());
  await syncTattooTimes();
  assert.ok(calls.some(c => c.path === '/databases/bookings/query'));
  const filter = calls.find(c => c.path === '/databases/bookings/query').body.filter;
  assert.equal(filter.and.some(c => c.property === '類型'), false);
});

test('claim bookings with a tattoo time use the same targeted sync path', async t => {
  const item = booking({ '類型': { select: { name: '認領圖' } }, '刺青時間': { date: { start: date } } });
  const calls = mock(t, item);
  await syncTattooTimes(item);
  assert.ok(writes(calls).some(c => c.body.properties?.['類型']?.select?.name === '刺青'));
});

test('an incomplete linked schedule is repaired instead of duplicated', async t => {
  const related = { id: 'incomplete', properties: { '時間': { date: { start: date } }, '類型': { select: null } } };
  const item = booking({
    '類型': { select: { name: '認領圖' } },
    '刺青時間': { date: { start: date } },
    '極簡排程': { relation: [{ id: related.id }] },
  });
  const calls = mock(t, item, null, related);
  await syncTattooTimes(item);
  assert.ok(writes(calls).some(c => c.path === '/pages/incomplete' && c.method === 'PATCH'));
  assert.equal(writes(calls).some(c => c.path === '/pages' && c.method === 'POST' && c.body.parent?.database_id === 'minimal'), false);
});


test('rate limit honors Retry-After before retrying', async t => {
  let clock = 0, calls = 0;
  t.mock.method(globalThis, 'fetch', async () => ++calls === 1
    ? { ok: false, status: 429, headers: new Headers({ 'Retry-After': '7' }), json: async () => ({ code: 'rate_limited' }) }
    : { ok: true, json: async () => ({ ok: true }) });
  const request = createNotionRequestQueue({ now: () => clock, sleep: async ms => { clock += ms; } });
  assert.deepEqual(await request('/pages/x', {}, 'PATCH'), { ok: true });
  assert.equal(calls, 2);
  assert.ok(clock >= 7000);
});

test('concurrent requests are spaced and a permanent error does not stall the queue', async t => {
  let clock = 0;
  const starts = [];
  t.mock.method(globalThis, 'fetch', async () => {
    starts.push(clock);
    return starts.length === 1
      ? { ok: false, status: 400, json: async () => ({ message: 'Invalid request' }) }
      : { ok: true, json: async () => ({ ok: true }) };
  });
  const request = createNotionRequestQueue({ now: () => clock, sleep: async ms => { clock += ms; } });
  const results = await Promise.allSettled([request('/one'), request('/two'), request('/three')]);
  assert.deepEqual(results.map(r => r.status), ['rejected', 'fulfilled', 'fulfilled']);
  assert.deepEqual(starts, [0, 400, 800]);
});

test('ambiguous writes and blocked connections are not retried', async t => {
  for (const [status, body] of [[503, { message: 'saved but response failed' }], [429, { code: 'rate_limited', additional_data: { rate_limit_reason: 'public_api_request_blocked' } }]]) {
    let calls = 0;
    const original = globalThis.fetch;
    globalThis.fetch = async () => { calls++; return { ok: false, status, json: async () => body }; };
    try { await assert.rejects(createNotionRequestQueue()('/pages', {}, 'POST')); }
    finally { globalThis.fetch = original; }
    assert.equal(calls, 1);
  }
});

test('backup reschedules onsite discussions', async t => {
  const item = booking({ '行程分類': { select: { name: '現場討論' } } });
  const calls = mock(t, item, { id: 'discussion', properties: { '時間': { date: { start: '2026-11-01T11:00:00+08:00' } } } });
  assert.equal(await syncMissingMinimalSchedules({ reconcile: true }), 1);
  assert.ok(writes(calls).some(c => c.path === '/pages/discussion' && c.body.properties['類型'].select.name === '諮詢'));
});


test('unchanged tattoo schedule and reserved slot generate no writes', async t => {
  const item = booking({ '刺青時間': { date: { start: date } } });
  const existing = { id: 'unchanged', properties: {
    '時間': { date: { start: date } }, '類型': { select: { name: '刺青' } },
    '狀態': { select: { name: '預定' } }, '關聯預約': { relation: [{ id: 'target' }] },
  } };
  const slot = { id: 'reserved', properties: {
    '日期時間': { date: { start: date } }, '類型': { select: { name: '刺青' } },
    '狀態': { select: { name: '已預約' } }, '時段': { select: { name: '11:00' } },
    '關聯預約': { relation: [{ id: 'target' }] },
  } };
  const calls = mock(t, item, existing, null, slot);
  const result = await syncTattooTimes(item);
  assert.deepEqual(writes(calls), []);
  assert.deepEqual(result, { slotsCreated: 0, slotsUpdated: 0, minimalCreated: 0, minimalUpdated: 0 });
});


test('backup restores a historical consultation even when tattoo relation exists', async t => {
  const item = booking({
    '行程分類': { select: { name: '刺青已付全額' } }, '類型': { select: { name: '客製圖' } },
    '刺青時間': { date: { start: '2026-12-07T11:00:00+08:00' } },
    '極簡排程': { relation: [{ id: 'tattoo' }] },
  });
  const calls = mock(t, item);
  assert.equal(await syncMissingMinimalSchedules({ reconcile: true }), 1);
  assert.ok(writes(calls).some(c => c.body.properties['時間']?.date.start === date && c.body.properties['類型'].select.name === '諮詢'));
  const filter = calls.find(c => c.path === '/databases/bookings/query').body.filter;
  assert.equal(JSON.stringify(filter).includes('on_or_after'), false);
});
