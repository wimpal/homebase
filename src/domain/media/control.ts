import { DomainError, isDomainError } from "@/domain/error";
import { getNetworkDevice } from "@/domain/network";
import { type JellyfinConfig } from "./client";
import { assertMediaReady } from "./gate";
import {
  listSessions,
  matchWebosControllableSessions,
  sendPlaystateCommand,
} from "./sessions";
import type { JellyfinChapter, JellyfinSession } from "./types";
import { isRecord, toInt } from "./util";

export const TICKS_PER_SECOND = 10_000_000;
export const SEEK_BACK_SECONDS = 10;
export const SEEK_FORWARD_SECONDS = 30;

/**
 * Provisional sleeping-TV gate. Spike sleep row was skipped (unknown — verify);
 * still blocks stale LastActivityDate / LastPlaybackCheckIn when present.
 */
export const SESSION_FRESHNESS_MS = 120_000;

/**
 * Spike-proven actions only (2026-10-27). Deferred until re-spike with ready delay
 * / chapter-marked film: seek_back_10, seek_forward_30, previous_chapter, next_chapter.
 */
export const MEDIA_CONTROL_ACTIONS = [
  "pause",
  "resume",
  "next_episode",
  "stop",
] as const;

export type MediaControlAction = (typeof MEDIA_CONTROL_ACTIONS)[number];

export function isMediaControlAction(value: string): value is MediaControlAction {
  return (MEDIA_CONTROL_ACTIONS as readonly string[]).includes(value);
}

export interface ControlCommandContext {
  positionTicks: number;
  runTimeTicks?: number | null;
  chapters: JellyfinChapter[];
}

export type ResolvedControlCommand = {
  command: string;
  seekPositionTicks?: number;
};

export interface MediaControlResult {
  status: "ok";
  device_id: string;
  device_name: string;
  action: MediaControlAction;
  title: string | null;
}

/** Kept for a future seek/chapter re-spike; not in the shipped action enum. */
export function pickChapterSeekTicks(
  chapters: JellyfinChapter[],
  positionTicks: number,
  direction: "previous" | "next",
): number | null {
  const marks = chapters
    .map((ch) => toInt(ch.StartPositionTicks))
    .filter((t): t is number => t !== null && t >= 0)
    .sort((a, b) => a - b);
  if (marks.length === 0) return null;
  if (direction === "previous") {
    let best: number | null = null;
    for (const mark of marks) {
      if (mark < positionTicks) best = mark;
      else break;
    }
    return best;
  }
  for (const mark of marks) {
    if (mark > positionTicks) return mark;
  }
  return null;
}

export function clampSeekTicks(
  ticks: number,
  runTimeTicks?: number | null,
): number {
  let next = Math.max(0, Math.trunc(ticks));
  if (runTimeTicks != null && runTimeTicks > 0) {
    next = Math.min(next, Math.trunc(runTimeTicks));
  }
  return next;
}

/** Pure resolver — spike-safe (no Prisma / no HTTP). */
export function resolveControlCommand(
  action: MediaControlAction,
  _ctx: ControlCommandContext,
): ResolvedControlCommand | DomainError {
  switch (action) {
    case "pause":
      return { command: "Pause" };
    case "resume":
      return { command: "Unpause" };
    case "stop":
      return { command: "Stop" };
    case "next_episode":
      return { command: "NextTrack" };
    default: {
      const _exhaustive: never = action;
      return DomainError.invalidInput(`Unknown action: ${_exhaustive}`, "invalid_action");
    }
  }
}

/**
 * Freshness gate for sleeping-TV linger. Uses the newest of LastActivityDate and
 * LastPlaybackCheckIn. Missing both → treat as alive (NowPlaying still required).
 * Sleep-TV spike row: unknown — verify.
 */
export function sessionLooksAlive(
  session: JellyfinSession,
  now: Date = new Date(),
  windowMs: number = SESSION_FRESHNESS_MS,
): boolean {
  let latest = 0;
  for (const raw of [session.LastActivityDate, session.LastPlaybackCheckIn]) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const t = Date.parse(raw);
    if (!Number.isNaN(t)) latest = Math.max(latest, t);
  }
  if (latest === 0) return true;
  return now.getTime() - latest <= windowMs;
}

export function nowPlayingItemId(session: JellyfinSession): string | null {
  const item = session.NowPlayingItem;
  if (!isRecord(item)) return null;
  const id = String(item.Id ?? "").trim();
  return id || null;
}

export function sessionPositionTicks(session: JellyfinSession): number {
  const playState = session.PlayState;
  if (!isRecord(playState)) return 0;
  return toInt(playState.PositionTicks) ?? 0;
}

/** MCP path: MEDIA gate + device naming + unique webOS session + playstate. Never wakes. */
export async function controlPlaybackOnTv(
  householdId: string,
  input: { deviceId: string; action: MediaControlAction },
): Promise<MediaControlResult | DomainError> {
  const config = await assertMediaReady(householdId);
  if (isDomainError(config)) return config;

  const device = await getNetworkDevice(householdId, input.deviceId);
  if (isDomainError(device)) return device;
  if (device.retired_at) {
    return DomainError.invalidInput(
      "Cannot control a retired device.",
      "device_retired",
    );
  }
  if (!device.tv_capable) {
    return DomainError.invalidInput(
      "TV is not paired for SSAP control.",
      "ssap_unpaired",
    );
  }

  return controlPlaybackOnSession(config, {
    deviceId: device.id,
    deviceName: device.name,
    action: input.action,
  });
}

/** Spike-safe core: Jellyfin env only (no Prisma). */
export async function controlPlaybackOnSession(
  config: JellyfinConfig,
  input: {
    deviceId: string;
    deviceName: string;
    action: MediaControlAction;
    now?: Date;
  },
): Promise<MediaControlResult | DomainError> {
  const listed = await listSessions(config);
  if (isDomainError(listed)) return listed;
  const matched = matchWebosControllableSessions(listed);
  if (matched.length === 0) {
    return DomainError.unavailable("Nothing is playing.", "nothing_playing");
  }
  if (matched.length > 1) {
    return DomainError.conflict(
      "More than one Jellyfin session is open on a TV; close the extra one and try again.",
      "multiple_tv_sessions",
    );
  }
  const session = matched[0];
  if (!sessionLooksAlive(session, input.now ?? new Date())) {
    return DomainError.unavailable(
      "The TV looks asleep; nothing is playing.",
      "tv_asleep",
    );
  }
  const itemId = nowPlayingItemId(session);
  if (!itemId) {
    return DomainError.unavailable("Nothing is playing.", "nothing_playing");
  }
  const sessionId = String(session.Id ?? "").trim();
  if (!sessionId) {
    return DomainError.unavailable("Nothing is playing.", "nothing_playing");
  }

  const titleFromSession = isRecord(session.NowPlayingItem)
    ? String(session.NowPlayingItem.Name ?? "").trim() || null
    : null;

  const resolved = resolveControlCommand(input.action, {
    positionTicks: sessionPositionTicks(session),
    chapters: [],
  });
  if (isDomainError(resolved)) return resolved;

  const sent = await sendPlaystateCommand(
    config,
    sessionId,
    resolved.command,
    resolved.seekPositionTicks,
  );
  if (isDomainError(sent)) return sent;

  return {
    status: "ok",
    device_id: input.deviceId,
    device_name: input.deviceName,
    action: input.action,
    title: titleFromSession,
  };
}
