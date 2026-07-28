import {
  formatISOInTimeZone,
  isDaylightSavingTime,
  parseLocalTimeInZone,
  partsInTimeZone,
  timeZoneAbbreviation
} from "./time.js";
import { DEFAULT_BCLC_TIME_ZONE, DEFAULT_OUTPUT_TIME_ZONE } from "./bclc.js";

export const DEFAULT_MAINTENANCE_START = "04:00";
export const DEFAULT_MAINTENANCE_END = "04:30";
export const DEFAULT_DRAW_INTERVAL_MS = 210000;

export function buildBCLCScheduleStatus({
  now = new Date(),
  latest = null,
  bclcTimeZone = DEFAULT_BCLC_TIME_ZONE,
  outputTimeZone = DEFAULT_OUTPUT_TIME_ZONE,
  maintenanceStart = DEFAULT_MAINTENANCE_START,
  maintenanceEnd = DEFAULT_MAINTENANCE_END,
  staleAfterMs = DEFAULT_DRAW_INTERVAL_MS * 2
} = {}) {
  const window = maintenanceWindowFor(now, {
    bclcTimeZone,
    outputTimeZone,
    maintenanceStart,
    maintenanceEnd
  });

  const latestAt = latest ? parseLatestOpenedAt(latest) : null;
  const latestAgeMs = latestAt ? now.getTime() - latestAt.getTime() : null;
  const stale = latestAgeMs != null && latestAgeMs > staleAfterMs;

  let status = "active";
  let reason = "";
  if (window.isMaintenance) {
    status = "maintenance";
    reason = "scheduled_bclc_maintenance";
  } else if (!latest) {
    status = "no_data";
    reason = "no_latest_draw";
  } else if (stale) {
    status = "stale";
    reason = "latest_draw_stale";
  }

  return {
    status,
    statusText: statusText(status),
    paused: status !== "active",
    reason,
    now: now.toISOString(),
    outputNow: formatISOInTimeZone(now, outputTimeZone),
    latestAgeMs,
    staleAfterMs,
    bclc: {
      timeZone: bclcTimeZone,
      now: formatISOInTimeZone(now, bclcTimeZone),
      abbreviation: timeZoneAbbreviation(now, bclcTimeZone),
      isDaylightSavingTime: isDaylightSavingTime(now, bclcTimeZone),
      season: isDaylightSavingTime(now, bclcTimeZone) ? "夏令时" : "冬令时/标准时"
    },
    maintenance: window
  };
}

export function maintenanceWindowFor(
  now = new Date(),
  {
    bclcTimeZone = DEFAULT_BCLC_TIME_ZONE,
    outputTimeZone = DEFAULT_OUTPUT_TIME_ZONE,
    maintenanceStart = DEFAULT_MAINTENANCE_START,
    maintenanceEnd = DEFAULT_MAINTENANCE_END
  } = {}
) {
  const startClock = parseClock(maintenanceStart);
  const endClock = parseClock(maintenanceEnd);
  const local = partsInTimeZone(now, bclcTimeZone);
  const start = zonedLocalDateTime(local, startClock, bclcTimeZone, 0);
  let end = zonedLocalDateTime(local, endClock, bclcTimeZone, 0);
  if (end.getTime() <= start.getTime()) {
    end = zonedLocalDateTime(local, endClock, bclcTimeZone, 1);
  }
  const isMaintenance = now.getTime() >= start.getTime() && now.getTime() < end.getTime();
  const nextStart = now.getTime() < start.getTime()
    ? start
    : zonedLocalDateTime(local, startClock, bclcTimeZone, 1);

  return {
    isMaintenance,
    startClock: maintenanceStart,
    endClock: maintenanceEnd,
    timeZone: bclcTimeZone,
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    startAtBCLC: formatISOInTimeZone(start, bclcTimeZone),
    endAtBCLC: formatISOInTimeZone(end, bclcTimeZone),
    startAtOutput: formatISOInTimeZone(start, outputTimeZone),
    endAtOutput: formatISOInTimeZone(end, outputTimeZone),
    nextStartAt: nextStart.toISOString(),
    nextStartAtBCLC: formatISOInTimeZone(nextStart, bclcTimeZone),
    nextStartAtOutput: formatISOInTimeZone(nextStart, outputTimeZone)
  };
}

function zonedLocalDateTime(localParts, clock, timeZone, addDays = 0) {
  const date = new Date(Date.UTC(localParts.year, localParts.month - 1, localParts.day + addDays, 12, 0, 0));
  const p = partsInTimeZone(date, timeZone);
  const text = `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(clock.hour)}:${pad2(clock.minute)}:00`;
  return parseLocalTimeInZone(text, timeZone);
}

function parseClock(value) {
  const match = String(value || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) {
    throw new Error(`invalid_clock_${value}`);
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new Error(`invalid_clock_${value}`);
  }
  return { hour, minute };
}

function parseLatestOpenedAt(latest) {
  const raw = latest.openedAtUtc || latest.openedAt || latest.drawAt || "";
  if (!raw) {
    return null;
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function statusText(status) {
  switch (status) {
    case "active":
      return "正常采集中";
    case "maintenance":
      return "维护暂停";
    case "stale":
      return "开奖源超时暂停";
    case "no_data":
      return "暂无开奖数据";
    default:
      return status;
  }
}

function pad2(value) {
  return String(value).padStart(2, "0");
}
