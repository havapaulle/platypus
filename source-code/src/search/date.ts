import { type DateWindowVO, type Day, PreflightError } from './types.js';

export function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day) || day.startsWith('0000')) return false;
  const time = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(day);
}

export function shiftDay(day: Day, deltaDays: number): Day | null {
  if (!validDay(day)) return null;
  const shifted = new Date(Date.parse(`${day}T00:00:00Z`) + deltaDays * 86_400_000);
  if (!Number.isFinite(shifted.getTime())) return null;
  const year = shifted.getUTCFullYear();
  if (year < 1 || year > 9999) return null;
  const iso = shifted.toISOString().slice(0, 10);
  return validDay(iso) ? iso : null;
}

export function mdy(day: Day): string {
  return `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}`;
}

export function parseDateWindow(
  input: { after?: string; before?: string; between?: string },
  today = new Date().toISOString().slice(0, 10),
): DateWindowVO {
  const { after, before, between } = input;
  if (between !== undefined && (after !== undefined || before !== undefined)) {
    throw new PreflightError('--between 不能与 --after / --before 混用');
  }
  if (between !== undefined) {
    const parts = between.split(',');
    if (parts.length !== 2) {
      throw new PreflightError('--between 必须为 YYYY-MM-DD,YYYY-MM-DD 格式');
    }
    const lower = parts[0]?.trim() ?? '';
    const upper = parts[1]?.trim() ?? '';
    if (!validDay(lower) || !validDay(upper)) {
      throw new PreflightError('--between 需要有效日期 YYYY-MM-DD,YYYY-MM-DD');
    }
    if (lower > upper) {
      throw new PreflightError('--between 开始日期不能晚于结束日期');
    }
    return { source: 'between', lower, upper, today };
  }
  if (after === undefined && before === undefined) {
    return { source: 'none', today };
  }
  if (after !== undefined && !validDay(after)) {
    throw new PreflightError('--after 需要有效日期 YYYY-MM-DD');
  }
  if (before !== undefined && !validDay(before)) {
    throw new PreflightError('--before 需要有效日期 YYYY-MM-DD');
  }
  if (after !== undefined && before !== undefined && after > before) {
    throw new PreflightError('--after 不能晚于 --before');
  }
  return { source: 'bounds', lower: after, upper: before, today };
}

export function utcDay(value: string | null): Day | undefined {
  if (
    !value ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$/iu.test(
      value,
    ) ||
    !validDay(value.slice(0, 10))
  ) {
    return undefined;
  }
  const time = Date.parse(value);
  if (Number.isFinite(time)) return new Date(time).toISOString().slice(0, 10);
  return undefined;
}

export function calendarDay(value: string | null): Day | undefined {
  if (!value) return undefined;
  const utc = utcDay(value);
  if (utc) return utc;
  if (/^\d{4}-\d\d-\d\d$/u.test(value) && validDay(value)) return value;
  if (
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/iu.test(value) &&
    validDay(value.slice(0, 10))
  ) {
    return value.slice(0, 10);
  }
  return undefined;
}
