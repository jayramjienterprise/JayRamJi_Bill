import { AppError } from '../middleware/errorHandler';

export type DatePreset =
  | 'TODAY'
  | 'YESTERDAY'
  | 'THIS_WEEK'
  | 'LAST_WEEK'
  | 'THIS_MONTH'
  | 'LAST_MONTH'
  | 'THIS_QUARTER'
  | 'LAST_QUARTER'
  | 'THIS_FINANCIAL_YEAR'
  | 'LAST_FINANCIAL_YEAR'
  | 'THIS_YEAR'
  | 'CUSTOM'
  | 'ALL_TIME';

export type AnalyticsGroupBy = 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface ResolvedDateRange {
  startDate: Date;
  endDate: Date; // Inclusive last millisecond for $lte compatibility
  endExclusiveDate: Date; // Exclusive UTC boundary for [$gte, $lt) queries
  preset: DatePreset;
  previousStartDate?: Date;
  previousEndDate?: Date;
  previousEndExclusiveDate?: Date;
  groupBy: AnalyticsGroupBy;
  fromIst: string;
  toIst: string;
  isAllTime: boolean;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatIstYmd(utcDate: Date): string {
  const shifted = new Date(utcDate.getTime() + IST_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

export function getIstYmdParts(utcDate: Date): { year: number; month: number; day: number; dayOfWeek: number } {
  const shifted = new Date(utcDate.getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    dayOfWeek: shifted.getUTCDay(),
  };
}

export function istMidnightToUtc(year: number, month1Based: number, day: number): Date {
  return new Date(Date.UTC(year, month1Based - 1, day, 0, 0, 0, 0) - IST_OFFSET_MS);
}

export function parseStrictYmd(raw: string, label: string): { year: number; month: number; day: number } {
  const trimmed = String(raw || '').trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new AppError(`Invalid ${label} date format (expected YYYY-MM-DD)`, 400, 'INVALID_DATE_RANGE');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new AppError(`Invalid ${label} calendar date: ${trimmed}`, 400, 'INVALID_DATE_RANGE');
  }
  return { year, month, day };
}

function addMonthsIst(year: number, month1Based: number, deltaMonths: number): { year: number; month: number } {
  const total = year * 12 + (month1Based - 1) + deltaMonths;
  const newYear = Math.floor(total / 12);
  const newMonth = ((total % 12) + 12) % 12 + 1;
  return { year: newYear, month: newMonth };
}

const VALID_PRESETS = new Set<DatePreset>([
  'TODAY',
  'YESTERDAY',
  'THIS_WEEK',
  'LAST_WEEK',
  'THIS_MONTH',
  'LAST_MONTH',
  'THIS_QUARTER',
  'LAST_QUARTER',
  'THIS_FINANCIAL_YEAR',
  'LAST_FINANCIAL_YEAR',
  'THIS_YEAR',
  'CUSTOM',
  'ALL_TIME',
]);

const VALID_GROUP_BY = new Set<AnalyticsGroupBy>(['hour', 'day', 'week', 'month', 'quarter', 'year']);

/**
 * Resolves a date preset or explicit YYYY-MM-DD range in Asia/Kolkata (IST, UTC+05:30)
 * into exact UTC boundaries [startDate, endExclusiveDate) alongside inclusive endDate
 * and equivalent preceding period boundaries.
 */
export function resolveDateRange(params: {
  preset?: string;
  from?: string;
  to?: string;
  groupBy?: string;
  now?: Date;
}): ResolvedDateRange {
  const now = params.now || new Date();
  const istNow = getIstYmdParts(now);

  const startOfTodayUtc = istMidnightToUtc(istNow.year, istNow.month, istNow.day);
  const endExclusiveTodayUtc = new Date(startOfTodayUtc.getTime() + DAY_MS);

  let preset: DatePreset = 'THIS_MONTH';
  if (params.preset) {
    const upper = params.preset.trim().toUpperCase() as DatePreset;
    if (!VALID_PRESETS.has(upper)) {
      throw new AppError(`Unsupported date filter preset: ${params.preset}`, 400, 'INVALID_DATE_RANGE');
    }
    preset = upper;
  }

  let startDate: Date;
  let endExclusiveDate: Date;
  let previousStartDate: Date | undefined;
  let previousEndExclusiveDate: Date | undefined;
  let defaultGroupBy: AnalyticsGroupBy = 'day';
  let isAllTime = false;

  const hasExplicitFrom = Boolean(params.from && params.from.trim() !== '');
  const hasExplicitTo = Boolean(params.to && params.to.trim() !== '');

  if (hasExplicitFrom || hasExplicitTo || preset === 'CUSTOM') {
    if (preset === 'CUSTOM' && !hasExplicitFrom && !hasExplicitTo) {
      throw new AppError('Custom date range requires at least one of "from" or "to"', 400, 'INVALID_DATE_RANGE');
    }
    preset = 'CUSTOM';
    if (hasExplicitFrom) {
      const f = parseStrictYmd(params.from!, 'from');
      startDate = istMidnightToUtc(f.year, f.month, f.day);
    } else {
      startDate = istMidnightToUtc(2020, 1, 1);
    }

    if (hasExplicitTo) {
      const t = parseStrictYmd(params.to!, 'to');
      endExclusiveDate = new Date(istMidnightToUtc(t.year, t.month, t.day).getTime() + DAY_MS);
    } else {
      endExclusiveDate = endExclusiveTodayUtc;
    }

    if (startDate.getTime() >= endExclusiveDate.getTime()) {
      throw new AppError('"from" date cannot be after "to" date', 400, 'INVALID_DATE_RANGE');
    }

    const durationMs = endExclusiveDate.getTime() - startDate.getTime();
    previousEndExclusiveDate = new Date(startDate.getTime());
    previousStartDate = new Date(startDate.getTime() - durationMs);
  } else {
    switch (preset) {
      case 'TODAY': {
        startDate = startOfTodayUtc;
        endExclusiveDate = endExclusiveTodayUtc;
        previousStartDate = new Date(startDate.getTime() - DAY_MS);
        previousEndExclusiveDate = startDate;
        defaultGroupBy = 'day';
        break;
      }
      case 'YESTERDAY': {
        startDate = new Date(startOfTodayUtc.getTime() - DAY_MS);
        endExclusiveDate = startOfTodayUtc;
        previousStartDate = new Date(startDate.getTime() - DAY_MS);
        previousEndExclusiveDate = startDate;
        defaultGroupBy = 'day';
        break;
      }
      case 'THIS_WEEK': {
        const offsetToMonday = istNow.dayOfWeek === 0 ? 6 : istNow.dayOfWeek - 1;
        startDate = new Date(startOfTodayUtc.getTime() - offsetToMonday * DAY_MS);
        endExclusiveDate = endExclusiveTodayUtc;
        previousStartDate = new Date(startDate.getTime() - 7 * DAY_MS);
        previousEndExclusiveDate = startDate;
        defaultGroupBy = 'day';
        break;
      }
      case 'LAST_WEEK': {
        const offsetToMonday = istNow.dayOfWeek === 0 ? 6 : istNow.dayOfWeek - 1;
        endExclusiveDate = new Date(startOfTodayUtc.getTime() - offsetToMonday * DAY_MS);
        startDate = new Date(endExclusiveDate.getTime() - 7 * DAY_MS);
        previousStartDate = new Date(startDate.getTime() - 7 * DAY_MS);
        previousEndExclusiveDate = startDate;
        defaultGroupBy = 'day';
        break;
      }
      case 'THIS_MONTH': {
        startDate = istMidnightToUtc(istNow.year, istNow.month, 1);
        endExclusiveDate = endExclusiveTodayUtc;
        const prevM = addMonthsIst(istNow.year, istNow.month, -1);
        previousStartDate = istMidnightToUtc(prevM.year, prevM.month, 1);
        previousEndExclusiveDate = startDate;
        defaultGroupBy = 'day';
        break;
      }
      case 'LAST_MONTH': {
        const lm = addMonthsIst(istNow.year, istNow.month, -1);
        startDate = istMidnightToUtc(lm.year, lm.month, 1);
        endExclusiveDate = istMidnightToUtc(istNow.year, istNow.month, 1);
        const pm = addMonthsIst(istNow.year, istNow.month, -2);
        previousStartDate = istMidnightToUtc(pm.year, pm.month, 1);
        previousEndExclusiveDate = startDate;
        defaultGroupBy = 'day';
        break;
      }
      case 'THIS_QUARTER': {
        const qStartMonth = Math.floor((istNow.month - 1) / 3) * 3 + 1;
        startDate = istMidnightToUtc(istNow.year, qStartMonth, 1);
        endExclusiveDate = endExclusiveTodayUtc;
        const pq = addMonthsIst(istNow.year, qStartMonth, -3);
        previousStartDate = istMidnightToUtc(pq.year, pq.month, 1);
        previousEndExclusiveDate = startDate;
        defaultGroupBy = 'week';
        break;
      }
      case 'LAST_QUARTER': {
        const qStartMonth = Math.floor((istNow.month - 1) / 3) * 3 + 1;
        endExclusiveDate = istMidnightToUtc(istNow.year, qStartMonth, 1);
        const lq = addMonthsIst(istNow.year, qStartMonth, -3);
        startDate = istMidnightToUtc(lq.year, lq.month, 1);
        const pq = addMonthsIst(lq.year, lq.month, -3);
        previousStartDate = istMidnightToUtc(pq.year, pq.month, 1);
        previousEndExclusiveDate = startDate;
        defaultGroupBy = 'week';
        break;
      }
      case 'THIS_FINANCIAL_YEAR': {
        const fyStartYear = istNow.month >= 4 ? istNow.year : istNow.year - 1;
        startDate = istMidnightToUtc(fyStartYear, 4, 1);
        endExclusiveDate = endExclusiveTodayUtc;
        previousStartDate = istMidnightToUtc(fyStartYear - 1, 4, 1);
        previousEndExclusiveDate = startDate;
        defaultGroupBy = 'month';
        break;
      }
      case 'LAST_FINANCIAL_YEAR': {
        const fyStartYear = (istNow.month >= 4 ? istNow.year : istNow.year - 1) - 1;
        startDate = istMidnightToUtc(fyStartYear, 4, 1);
        endExclusiveDate = istMidnightToUtc(fyStartYear + 1, 4, 1);
        previousStartDate = istMidnightToUtc(fyStartYear - 1, 4, 1);
        previousEndExclusiveDate = startDate;
        defaultGroupBy = 'month';
        break;
      }
      case 'THIS_YEAR': {
        startDate = istMidnightToUtc(istNow.year, 1, 1);
        endExclusiveDate = endExclusiveTodayUtc;
        previousStartDate = istMidnightToUtc(istNow.year - 1, 1, 1);
        previousEndExclusiveDate = startDate;
        defaultGroupBy = 'month';
        break;
      }
      case 'ALL_TIME': {
        isAllTime = true;
        startDate = istMidnightToUtc(2000, 1, 1);
        endExclusiveDate = new Date(
          Math.max(endExclusiveTodayUtc.getTime(), istMidnightToUtc(istNow.year + 2, 1, 1).getTime())
        );
        defaultGroupBy = 'month';
        break;
      }
      default: {
        startDate = istMidnightToUtc(istNow.year, istNow.month, 1);
        endExclusiveDate = endExclusiveTodayUtc;
        defaultGroupBy = 'day';
        break;
      }
    }
  }

  let groupBy: AnalyticsGroupBy = defaultGroupBy;
  if (params.groupBy) {
    const norm = params.groupBy.trim().toLowerCase() as AnalyticsGroupBy;
    if (!VALID_GROUP_BY.has(norm)) {
      throw new AppError(`Unsupported groupBy granularity: ${params.groupBy}`, 400, 'INVALID_GROUP_BY');
    }
    groupBy = norm;
  } else {
    const diffDays = Math.ceil((endExclusiveDate.getTime() - startDate.getTime()) / DAY_MS);
    if (diffDays <= 31) groupBy = 'day';
    else if (diffDays <= 95) groupBy = 'week';
    else if (diffDays <= 730) groupBy = 'month';
    else groupBy = 'year';
  }

  const endDate = new Date(endExclusiveDate.getTime() - 1);
  const previousEndDate = previousEndExclusiveDate
    ? new Date(previousEndExclusiveDate.getTime() - 1)
    : undefined;

  return {
    startDate,
    endDate,
    endExclusiveDate,
    preset,
    previousStartDate,
    previousEndDate,
    previousEndExclusiveDate,
    groupBy,
    fromIst: formatIstYmd(startDate),
    toIst: formatIstYmd(endDate),
    isAllTime,
  };
}

/**
 * Generates ordered IST bucket keys & display labels covering [startDate, endExclusiveDate)
 * so time-series charts contain zero-value buckets instead of missing gaps.
 */
export function buildEmptyIstBuckets(
  startDate: Date,
  endExclusiveDate: Date,
  groupBy: AnalyticsGroupBy,
  maxBuckets = 120
): Array<{ period: string; dateLabel: string }> {
  const buckets: Array<{ period: string; dateLabel: string }> = [];
  const endIncl = new Date(endExclusiveDate.getTime() - 1);
  if (startDate.getTime() > endIncl.getTime()) return buckets;

  if (groupBy === 'day' || groupBy === 'hour') {
    const effectiveMax = Math.min(maxBuckets, 93);
    let cursor = startDate;
    while (cursor.getTime() <= endIncl.getTime() && buckets.length < effectiveMax) {
      const ymd = formatIstYmd(cursor);
      const { year, month, day } = getIstYmdParts(cursor);
      buckets.push({ period: ymd, dateLabel: `${pad2(day)}/${pad2(month)}` });
      cursor = istMidnightToUtc(year, month, day + 1);
    }
    return buckets;
  }

  if (groupBy === 'week') {
    const seen = new Set<string>();
    let cursor = startDate;
    while (cursor.getTime() <= endIncl.getTime() && buckets.length < maxBuckets) {
      const { year, month, day } = getIstYmdParts(cursor);
      const isoKey = getIsoWeekKey(year, month, day);
      if (!seen.has(isoKey)) {
        seen.add(isoKey);
        buckets.push({ period: isoKey, dateLabel: isoKey });
      }
      cursor = istMidnightToUtc(year, month, day + 1);
    }
    return buckets;
  }

  if (groupBy === 'month') {
    const startParts = getIstYmdParts(startDate);
    const endParts = getIstYmdParts(endIncl);
    let y = startParts.year;
    let m = startParts.month;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    while ((y < endParts.year || (y === endParts.year && m <= endParts.month)) && buckets.length < maxBuckets) {
      const period = `${y}-${pad2(m)}`;
      buckets.push({ period, dateLabel: `${months[m - 1]} ${y}` });
      const next = addMonthsIst(y, m, 1);
      y = next.year;
      m = next.month;
    }
    return buckets;
  }

  if (groupBy === 'quarter') {
    const startParts = getIstYmdParts(startDate);
    const endParts = getIstYmdParts(endIncl);
    let y = startParts.year;
    let qStartM = Math.floor((startParts.month - 1) / 3) * 3 + 1;
    const endQ = Math.floor((endParts.month - 1) / 3) + 1;
    while (buckets.length < maxBuckets) {
      const q = Math.floor((qStartM - 1) / 3) + 1;
      if (y > endParts.year || (y === endParts.year && q > endQ)) break;
      buckets.push({ period: `${y}-Q${q}`, dateLabel: `Q${q} ${y}` });
      const next = addMonthsIst(y, qStartM, 3);
      y = next.year;
      qStartM = next.month;
    }
    return buckets;
  }

  const startParts = getIstYmdParts(startDate);
  const endParts = getIstYmdParts(endIncl);
  for (let y = startParts.year; y <= endParts.year && buckets.length < maxBuckets; y++) {
    buckets.push({ period: String(y), dateLabel: String(y) });
  }
  return buckets;
}

function getIsoWeekKey(year: number, month1Based: number, day: number): string {
  const dt = new Date(Date.UTC(year, month1Based - 1, day));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const isoYear = dt.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
  return `${isoYear}-W${pad2(weekNo)}`;
}
