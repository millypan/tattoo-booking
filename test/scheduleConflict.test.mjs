import assert from "node:assert/strict";
import test from "node:test";
import {
  cancellationScheduleStatus,
  intervalsOverlap,
  minimalScheduleTitle,
  scheduleInterval,
  scheduleTypeFromCategory,
} from "../lib/scheduleConflict.mjs";

test("11:00 consultation and 13:00 tattoo can coexist", () => {
  const consultation = scheduleInterval({ start: "2026-08-26T11:00:00+08:00", type: "諮詢" });
  const tattoo = scheduleInterval({ start: "2026-08-26T13:00:00+08:00", type: "刺青" });
  assert.equal(intervalsOverlap(consultation, tattoo), false);
});

test("11:00 tattoo closes both 11:00 consultation and 13:00 tattoo slots", () => {
  const manualTattoo = scheduleInterval({ start: "2026-08-26T11:00:00+08:00", type: "刺青" });
  const consultation = scheduleInterval({ start: "2026-08-26T11:00:00+08:00", type: "諮詢" });
  const afternoonTattoo = scheduleInterval({ start: "2026-08-26T13:00:00+08:00", type: "刺青" });
  assert.equal(intervalsOverlap(manualTattoo, consultation), true);
  assert.equal(intervalsOverlap(manualTattoo, afternoonTattoo), true);
});

test("explicit end time overrides the default duration", () => {
  const shortTattoo = scheduleInterval({
    start: "2026-08-26T11:00:00+08:00",
    end: "2026-08-26T12:30:00+08:00",
    type: "刺青",
  });
  const afternoonTattoo = scheduleInterval({ start: "2026-08-26T13:00:00+08:00", type: "刺青" });
  assert.equal(intervalsOverlap(shortTattoo, afternoonTattoo), false);
});

test("booking categories map to their schedule types", () => {
  assert.equal(scheduleTypeFromCategory("諮詢｜已付押金"), "諮詢");
  assert.equal(scheduleTypeFromCategory("刺青｜已付定金"), "刺青");
  assert.equal(scheduleTypeFromCategory("諮＋刺（NT）｜已收押金"), "諮＋刺");
});

test("cancellation types map to minimal calendar statuses", () => {
  assert.equal(cancellationScheduleStatus("事前取消"), "已取消");
  assert.equal(cancellationScheduleStatus("當日未到"), "當日未到");
  assert.equal(cancellationScheduleStatus("遲到視同取消"), "遲到取消");
  assert.equal(cancellationScheduleStatus(null), "已取消");
});

test("cancelled schedules retain their time and add a visible status", () => {
  assert.equal(minimalScheduleTitle("13:00", "諮詢"), "13:00 諮詢");
  assert.equal(minimalScheduleTitle("13:00", "諮詢", "已取消"), "13:00 諮詢｜已取消");
  assert.equal(minimalScheduleTitle("11:00", "刺青", "當日未到"), "11:00 刺青｜當日未到");
  assert.equal(minimalScheduleTitle("15:30", "刺青", "遲到取消"), "15:30 刺青｜遲到取消");
});


const { workScheduleForBooking } = await import('../lib/scheduleConflict.mjs');
function customPlan(extra = {}) { return { properties: {
  '類型': { select: { name: '客製圖' } },
  '行程分類': { select: { name: '刺青已付全額' } },
  '工作行程時間': { date: { start: '2026-11-29T18:00:00+08:00' } },
  '刺青時間': { date: { start: '2026-12-07T11:00:00+08:00' } }, ...extra,
} }; }
test('legacy custom consultation stays at its earlier visit after tattoo is scheduled', () => {
  assert.deepEqual(workScheduleForBooking(customPlan()), { start: '2026-11-29T18:00:00+08:00', category: '諮詢' });
});
test('explicit consultation survives tattoo rescheduling and replacing the displayed work date', () => {
  const item = customPlan({ '諮詢時間': { date: { start: '2026-11-29T18:00:00+08:00' } }, '工作行程時間': { date: { start: '2026-12-07T11:00:00+08:00' } } });
  assert.equal(workScheduleForBooking(item).start, '2026-11-29T18:00:00+08:00');
  item.properties['刺青時間'].date.start = '2026-12-20T11:00:00+08:00';
  assert.equal(workScheduleForBooking(item).start, '2026-11-29T18:00:00+08:00');
});
test('a claim tattoo reschedule is not inferred as a consultation', () => {
  assert.equal(workScheduleForBooking(customPlan({ '類型': { select: { name: '認領圖' } } })), null);
});
test('same-day consultation and tattoo retain separate times', () => {
  assert.equal(workScheduleForBooking(customPlan({ '刺青時間': { date: { start: '2026-11-29T20:00:00+08:00' } } })).category, '諮詢');
});
test('payment stage change before tattoo time keeps an existing consultation', () => {
  const prior = { properties: { '時間': { date: { start: '2026-11-29T18:00:00+08:00' } } } };
  assert.equal(workScheduleForBooking(customPlan({ '刺青時間': { date: null } }), prior).category, '諮詢');
});


const { bookingVisits, appointmentConflictGroups } = await import('../lib/scheduleConflict.mjs');
function scheduled(id, start, extra = {}) { return { id, properties: {
  '工作行程時間': { date: { start } }, '行程分類': { select: { name: '刺青已付全額' } }, ...extra,
} }; }
test('different orders at the same instant conflict regardless of category or timezone notation', () => {
  const a = scheduled('a', '2026-12-16T11:00:00+08:00');
  const b = scheduled('b', '2026-12-16T03:00:00Z', { '行程分類': { select: { name: '諮詢｜已付押金' } } });
  assert.equal(appointmentConflictGroups([a, b]).length, 1);
});
test('cancelled orders do not occupy a time and an order cannot conflict with itself', () => {
  const start = '2026-12-16T11:00:00+08:00';
  const a = scheduled('a', start, { '刺青時間': { date: { start } } });
  assert.equal(bookingVisits(a).length, 1);
  assert.deepEqual(appointmentConflictGroups([a, scheduled('b', start, { '狀態': { select: { name: '取消' } } })]), []);
});
test('date-only placeholders and different starts are not identical appointment times', () => {
  assert.equal(bookingVisits(scheduled('a', '2026-12-16')).length, 0);
  assert.deepEqual(appointmentConflictGroups([scheduled('a', '2026-12-16T11:00:00+08:00'), scheduled('b', '2026-12-16T13:00:00+08:00')]), []);
});


test('NT spellings share one combined visit type and a short calendar title', () => {
  for (const value of ['NT', 'NT｜已付全額', '諮＋刺（NT）｜已收押金', '諮詢加刺青']) {
    assert.equal(scheduleTypeFromCategory(value), '諮＋刺');
  }
  assert.equal(minimalScheduleTitle('11:00', '諮＋刺'), '11:00 NT');
});
test('drawing review has its own label and uses consultation duration', () => {
  assert.equal(scheduleTypeFromCategory('看圖'), '看圖');
  assert.equal(minimalScheduleTitle('11:00', '看圖'), '11:00 看圖');
  const interval = scheduleInterval({ start: '2026-12-01T11:00:00+08:00', type: '看圖' });
  assert.equal(interval.endMs - interval.startMs, 120 * 60000);
});


test('NT uses tattoo time once even if the work field contains a different time', () => {
  const item = customPlan({ '行程分類': { select: { name: 'NT' } } });
  assert.deepEqual(workScheduleForBooking(item), { start: '2026-12-07T11:00:00+08:00', category: 'NT' });
  assert.equal(bookingVisits(item).length, 1);
  assert.equal(bookingVisits(item)[0].start, '2026-12-07T11:00:00+08:00');
});
test('NT with only tattoo time creates one visit; a genuine earlier consultation is retained', () => {
  const item = customPlan({ '行程分類': { select: { name: 'NT' } }, '工作行程時間': { date: null } });
  assert.equal(bookingVisits(item).length, 1);
  item.properties['諮詢時間'] = { date: { start: '2026-11-29T18:00:00+08:00' } };
  assert.equal(bookingVisits(item).length, 2);
  assert.equal(workScheduleForBooking(item).category, '諮詢');
});


test('drawing review is a separate visit before any tattoo time is scheduled', () => {
  const item = customPlan({ '行程分類': { select: { name: '看圖' } },
    '看圖時間': { date: { start: '2026-12-10T15:00:00+08:00' } }, '刺青時間': { date: null } });
  assert.equal(workScheduleForBooking(item).category, '諮詢');
  assert.deepEqual(bookingVisits(item).map(v => v.type), ['諮詢', '看圖']);
});
test('consultation, drawing review and later tattoo retain three independent dates', () => {
  const item = customPlan({ '諮詢時間': { date: { start: '2026-11-29T18:00:00+08:00' } },
    '看圖時間': { date: { start: '2026-12-03T15:00:00+08:00' } } });
  assert.equal(bookingVisits(item).length, 3);
});
