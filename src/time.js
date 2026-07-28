const formatterCache = new Map();

function formatterFor(timeZone) {
  if (!formatterCache.has(timeZone)) {
    formatterCache.set(
      timeZone,
      new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23"
      })
    );
  }
  return formatterCache.get(timeZone);
}

export function partsInTimeZone(date, timeZone) {
  const parts = {};
  for (const part of formatterFor(timeZone).formatToParts(date)) {
    if (part.type !== "literal") {
      parts[part.type] = part.value;
    }
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second)
  };
}

export function timeZoneOffsetMs(date, timeZone) {
  const p = partsInTimeZone(date, timeZone);
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUTC - Math.floor(date.getTime() / 1000) * 1000;
}

export function parseLocalTimeInZone(value, timeZone) {
  const raw = String(value || "").trim();
  if (!raw) {
    return null;
  }

  // If the source includes an explicit offset or trailing Z, the built-in parser
  // already represents the absolute instant correctly.
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(raw)) {
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const match = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?$/
  );
  if (!match) {
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const [, year, month, day, hour = "00", minute = "00", second = "00", fraction = ""] = match;
  const millisecond = Number((fraction + "000").slice(0, 3));
  const localAsUTC = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    millisecond
  );

  // First guess with the offset at the naive UTC instant, then correct once for
  // DST boundary cases. BCLC drawDate is Pacific local time.
  let date = new Date(localAsUTC - timeZoneOffsetMs(new Date(localAsUTC), timeZone));
  date = new Date(localAsUTC - timeZoneOffsetMs(date, timeZone));
  return Number.isNaN(date.getTime()) ? null : date;
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

export function formatISOInTimeZone(date, timeZone) {
  const p = partsInTimeZone(date, timeZone);
  const offsetMs = timeZoneOffsetMs(date, timeZone);
  const sign = offsetMs >= 0 ? "+" : "-";
  const absMinutes = Math.abs(Math.round(offsetMs / 60000));
  const offset = `${sign}${pad2(Math.floor(absMinutes / 60))}:${pad2(absMinutes % 60)}`;
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}${offset}`;
}

export function timeZoneAbbreviation(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "short"
  }).formatToParts(date);
  return parts.find((part) => part.type === "timeZoneName")?.value || "";
}

export function isDaylightSavingTime(date, timeZone) {
  const localYear = partsInTimeZone(date, timeZone).year;
  const janOffset = timeZoneOffsetMs(new Date(Date.UTC(localYear, 0, 1, 12, 0, 0)), timeZone);
  const julOffset = timeZoneOffsetMs(new Date(Date.UTC(localYear, 6, 1, 12, 0, 0)), timeZone);
  const standardOffset = Math.min(janOffset, julOffset);
  return timeZoneOffsetMs(date, timeZone) > standardOffset;
}
