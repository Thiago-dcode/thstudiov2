export function toIsoDate(value?: Date | string | null): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function utcDayKey(value?: Date | string | null): string | null {
  const iso = toIsoDate(value);
  return iso ? iso.slice(0, 10) : null;
}

export function formatEditorialDate(
  value: Date | string | null | undefined,
  locale: string,
): { iso: string; label: string } | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const label = new Intl.DateTimeFormat(locale, {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
  return { iso: date.toISOString(), label };
}
