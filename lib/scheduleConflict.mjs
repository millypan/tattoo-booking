const DEFAULT_DURATION_MINUTES = {
  諮詢: 120,
  看圖: 120,
  NT: 240,
  刺青: 240,
  補色: 120,
  現場比圖: 60,
  "諮＋刺": 240,
};

export function scheduleTypeFromCategory(category) {
  if (category?.startsWith("NT") || category?.startsWith("諮＋刺") || category?.startsWith("諮詢加刺青")) return "諮＋刺";
  if (category?.startsWith("看圖")) return "看圖";
  if (category?.startsWith("刺青")) return "刺青";
  if (category?.startsWith("諮詢")) return "諮詢";
  if (category === "現場討論") return "諮詢";
  if (category === "補色" || category === "現場比圖") return category;
  return null;
}

export function cancellationScheduleStatus(cancellationType) {
  if (cancellationType === "當日未到") return "當日未到";
  if (cancellationType === "遲到視同取消") return "遲到取消";
  return "已取消";
}

export function scheduleCategoryAfterPayment(nature, bookingType) {
  if (nature === "討論押金1000") return "諮詢｜已付押金";
  if (nature === "定金-總價一半" && bookingType === "認領圖") return "刺青｜已付定金";
  return null;
}

export function minimalScheduleTitle(timeLabel, type, status = "預定") {
  if (!timeLabel || !type) return "";
  const label = ["諮＋刺", "NT"].includes(type) ? "NT" : type;
  return status === "預定" ? `${timeLabel} ${label}` : `${timeLabel} ${label}｜${status}`;
}

export function scheduleInterval({ start, end, type }) {
  const startMs = new Date(start).getTime();
  if (!Number.isFinite(startMs) || !type) return null;
  const explicitEndMs = end ? new Date(end).getTime() : NaN;
  const fallbackMinutes = DEFAULT_DURATION_MINUTES[type] || 60;
  const endMs = Number.isFinite(explicitEndMs) && explicitEndMs > startMs
    ? explicitEndMs
    : startMs + fallbackMinutes * 60_000;
  return { startMs, endMs };
}

export function intervalsOverlap(a, b) {
  return Boolean(a && b && a.startMs < b.endMs && b.startMs < a.endMs);
}

export { DEFAULT_DURATION_MINUTES };

// The order's payment stage must not change the type of its earlier visit.
export function workScheduleForBooking(booking, existingConsultation = null) {
  const p = booking.properties || {};
  const work = p['工作行程時間']?.date;
  const consultation = p['諮詢時間']?.date;
  const tattoo = p['刺青時間']?.date;
  const review = p['看圖時間']?.date;
  const category = p['行程分類']?.select?.name;
  const type = scheduleTypeFromCategory(category);
  // NT is one combined visit. A second work-date field must not create a
  // second NT; an explicit earlier consultation remains a separate visit.
  if (type === '看圖' && review?.start) {
    if (consultation?.start) return { ...consultation, category: '諮詢' };
    if (work?.start && Date.parse(work.start) !== Date.parse(review.start)) return { ...work, category: '諮詢' };
    return null;
  }
  if (type === '諮＋刺' && tattoo?.start) {
    if (consultation?.start && Date.parse(consultation.start) !== Date.parse(tattoo.start)) {
      return { ...consultation, category: '諮詢' };
    }
    return { ...tattoo, category: 'NT' };
  }
  if (type === '刺青') {
    if (consultation?.start) return { ...consultation, category: '諮詢' };
    if (tattoo?.start && work?.start && Date.parse(tattoo.start) !== Date.parse(work.start)) {
      // Legacy custom orders keep their first consultation in 工作行程時間.
      // A claim's former tattoo date is not evidence of a consultation.
      if (p['類型']?.select?.name === '客製圖' && Date.parse(work.start) < Date.parse(tattoo.start)) {
        return { ...work, category: '諮詢' };
      }
      return null;
    }
    const prior = existingConsultation?.properties?.['時間']?.date;
    if (!tattoo?.start && prior?.start && Date.parse(prior.start) === Date.parse(work?.start)) {
      return { ...prior, category: '諮詢' };
    }
  }
  if (work?.start && type) return { ...work, category };
  if (consultation?.start) return { ...consultation, category: '諮詢' };
  return null;
}


export function bookingVisits(booking) {
  const p = booking.properties || {};
  if (booking.archived || booking.in_trash || ['取消', '完成'].includes(p['狀態']?.select?.name)
    || p['行程分類']?.select?.name?.startsWith('取消')) return [];
  const events = [];
  const plan = workScheduleForBooking(booking);
  if (plan) events.push({ start: plan.start, type: scheduleTypeFromCategory(plan.category) });
  const consultation = p['諮詢時間']?.date?.start;
  if (consultation) events.push({ start: consultation, type: '諮詢' });
  const review = p['看圖時間']?.date?.start;
  if (review) events.push({ start: review, type: '看圖' });
  const tattoo = p['刺青時間']?.date?.start;
  if (tattoo) events.push({ start: tattoo, type: '刺青' });
  const seen = new Set();
  return events.filter(event => {
    if (!event.start?.includes('T') || !Number.isFinite(Date.parse(event.start))) return false;
    const key = Date.parse(event.start);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(event => ({ ...event, bookingId: booking.id, timestamp: Date.parse(event.start) }));
}

export function appointmentConflictGroups(bookings) {
  const byTime = new Map();
  for (const booking of bookings) for (const visit of bookingVisits(booking)) {
    const group = byTime.get(visit.timestamp) || [];
    group.push(visit);
    byTime.set(visit.timestamp, group);
  }
  return [...byTime.values()].filter(group => new Set(group.map(v => v.bookingId.replaceAll('-', ''))).size > 1);
}
