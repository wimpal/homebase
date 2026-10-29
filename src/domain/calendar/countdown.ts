/**
 * Event countdown for the dashboard (T-100): days-until for upcoming
 * calendar occurrences over a 14-day household-local window (including today).
 * Reuses `getCalendarAgenda` — no Holiday store, no birthdays/chores.
 */

import { prisma } from "@/core/db";
import { DomainError, isDomainError } from "@/domain/error";
import {
  addDaysKey,
  columnToDateKey,
  dateKeyInTimeZone,
  dateKeyToColumn,
  todayKey,
} from "@/lib/dates";
import { getCalendarAgenda } from "./agenda";
import type { CalendarAgendaItem } from "./types";

/** Inclusive end offset from today (`today` … `today + 14`). */
export const EVENT_COUNTDOWN_WINDOW_DAYS = 14;
/** Soft cap on dashboard rows. */
export const EVENT_COUNTDOWN_SOFT_CAP = 10;

export type EventCountdownItem = {
  id: string;
  title: string;
  /** ISO instant of the occurrence start. */
  start: string;
  /** Whole local calendar days from today to the start day (`0` = today). */
  daysUntil: number;
  source: "event" | "feed";
  calendarName?: string;
  allDay: boolean;
};

export type EventCountdown = {
  today: string;
  range: { start: string; end: string };
  items: EventCountdownItem[];
  /** True when a feed in the agenda window is showing a sync error. */
  stale?: boolean;
};

const MS_PER_DAY = 86_400_000;

/** ISO-at-end suffix used when building feed `externalKey` (`uid:iso`). */
const EXTERNAL_KEY_ISO_SUFFIX = /:(\d{4}-\d{2}-\d{2}T[\d:.]+Z)$/;

/**
 * Stable series identity for recurrence collapse. Prefer UID when the
 * externalKey is `uid:iso`; otherwise treat the whole key as unique.
 */
export function feedSeriesKey(
  subscriptionId: string,
  externalKey: string,
): string {
  // With-UID keys are `uid:iso` (iso always trails). No-UID fallbacks are
  // `iso:title` and do not end in `:iso`, so they stay unique per occurrence.
  const match = EXTERNAL_KEY_ISO_SUFFIX.exec(externalKey);
  if (match && match.index > 0) {
    return `${subscriptionId}:${externalKey.slice(0, match.index)}`;
  }
  return `${subscriptionId}:${externalKey}`;
}

function occurrenceStartKey(
  item: CalendarAgendaItem,
  timeZone: string,
): string {
  const instant = new Date(item.start);
  if (Number.isNaN(instant.getTime())) return "";
  if (item.all_day) return columnToDateKey(instant);
  return dateKeyInTimeZone(instant, timeZone);
}

function daysBetweenKeys(fromKey: string, toKey: string): number {
  return Math.round(
    (dateKeyToColumn(toKey).getTime() - dateKeyToColumn(fromKey).getTime()) /
      MS_PER_DAY,
  );
}

export type CountdownMapOptions = {
  today: string;
  end: string;
  timeZone: string;
  softCap?: number;
  /** Feed occurrence id → series key; missing ids are treated as unique. */
  feedSeriesById?: ReadonlyMap<string, string>;
};

/**
 * Pure mapper: agenda items → sorted countdown rows (start-day only,
 * one row per feed series, soft-capped).
 */
export function mapAgendaToCountdownItems(
  events: readonly CalendarAgendaItem[],
  options: CountdownMapOptions,
): EventCountdownItem[] {
  const softCap = options.softCap ?? EVENT_COUNTDOWN_SOFT_CAP;
  const feedSeriesById = options.feedSeriesById;
  const bestBySeries = new Map<string, EventCountdownItem>();

  for (const item of events) {
    const startKey = occurrenceStartKey(item, options.timeZone);
    if (!startKey || startKey < options.today || startKey > options.end) {
      continue;
    }
    const daysUntil = daysBetweenKeys(options.today, startKey);
    if (daysUntil < 0 || daysUntil > EVENT_COUNTDOWN_WINDOW_DAYS) continue;

    const row: EventCountdownItem = {
      id: item.id,
      title: item.title,
      start: item.start,
      daysUntil,
      source: item.source,
      ...(item.calendar_name ? { calendarName: item.calendar_name } : {}),
      allDay: item.all_day,
    };

    const series =
      item.source === "feed"
        ? (feedSeriesById?.get(item.id) ?? `feed:${item.id}`)
        : `event:${item.id}`;

    const existing = bestBySeries.get(series);
    if (!existing) {
      bestBySeries.set(series, row);
      continue;
    }
    const earlier =
      row.daysUntil < existing.daysUntil ||
      (row.daysUntil === existing.daysUntil &&
        (Date.parse(row.start) < Date.parse(existing.start) ||
          (Date.parse(row.start) === Date.parse(existing.start) &&
            row.id < existing.id)));
    if (earlier) bestBySeries.set(series, row);
  }

  return [...bestBySeries.values()]
    .sort(
      (a, b) =>
        a.daysUntil - b.daysUntil ||
        Date.parse(a.start) - Date.parse(b.start) ||
        a.title.localeCompare(b.title) ||
        a.source.localeCompare(b.source) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, softCap);
}

export async function getEventCountdown(
  householdId: string,
  now: Date = new Date(),
): Promise<EventCountdown | DomainError> {
  const household = await prisma.household.findUnique({
    where: { id: householdId },
    select: { timezone: true },
  });
  if (!household) {
    return DomainError.notFound("Household not found.", "household_not_found");
  }
  const timeZone = household.timezone || "Europe/Amsterdam";
  const today = todayKey(timeZone, now);
  const end = addDaysKey(today, EVENT_COUNTDOWN_WINDOW_DAYS);

  const agenda = await getCalendarAgenda(householdId, { start: today, end });
  if (isDomainError(agenda)) return agenda;

  const feedIds = agenda.events
    .filter((event) => event.source === "feed")
    .map((event) => event.id);

  let feedSeriesById: Map<string, string> | undefined;
  if (feedIds.length > 0) {
    const rows = await prisma.calendarFeedOccurrence.findMany({
      where: { id: { in: feedIds } },
      select: { id: true, subscriptionId: true, externalKey: true },
    });
    feedSeriesById = new Map(
      rows.map((row) => [
        row.id,
        feedSeriesKey(row.subscriptionId, row.externalKey),
      ]),
    );
  }

  return {
    today,
    range: agenda.range,
    items: mapAgendaToCountdownItems(agenda.events, {
      today,
      end,
      timeZone,
      feedSeriesById,
    }),
    ...(agenda.stale ? { stale: true } : {}),
  };
}
