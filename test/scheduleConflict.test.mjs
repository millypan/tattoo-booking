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
