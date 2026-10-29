/**
 * Live spike for T-154 playback control (DB-free).
 *
 * Needs only JELLYFIN_URL / JELLYFIN_API_KEY / JELLYFIN_USER_ID.
 * No Prisma, no device_id, no MEDIA module gate.
 *
 * Usage:
 *   1. Start something playing on the OLED (Jellyfin for webOS).
 *   2. npm run media:control-spike
 *   3. For each probe: get to the TV, press Enter, watch, then pass/fail/skip.
 *
 * HTTP 204 alone is not a pass — watch the picture.
 *
 * Shipped enum (after 2026-10-27 spike): pause, resume, next_episode, stop.
 * Deferred probes (optional): seek / chapters — use ready delay; need chapter markers.
 */
import * as readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { isDomainError } from "../src/domain/error";
import { getItem, getJellyfinConfig } from "../src/domain/media/client";
import {
  MEDIA_CONTROL_ACTIONS,
  SEEK_BACK_SECONDS,
  SEEK_FORWARD_SECONDS,
  TICKS_PER_SECOND,
  clampSeekTicks,
  pickChapterSeekTicks,
  resolveControlCommand,
  sessionLooksAlive,
  sessionPositionTicks,
  type MediaControlAction,
} from "../src/domain/media/control";
import {
  listSessions,
  matchWebosControllableSessions,
  sendPlaystateCommand,
} from "../src/domain/media/sessions";
import type { JellyfinChapter, JellyfinSession } from "../src/domain/media/types";
import { isRecord, toInt } from "../src/domain/media/util";

type Verdict = "pass" | "fail" | "skip";

/** Not in shipped enum — re-spike only. */
const DEFERRED_PROBES = [
  "seek_back_10",
  "seek_forward_30",
  "previous_chapter",
  "next_chapter",
] as const;
type DeferredProbe = (typeof DEFERRED_PROBES)[number];

function chaptersOf(item: unknown): JellyfinChapter[] {
  if (!isRecord(item)) return [];
  const raw = item.Chapters;
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord) as JellyfinChapter[];
}

function printSession(session: JellyfinSession, now: Date) {
  const np = session.NowPlayingItem;
  const play = session.PlayState;
  console.log("--- session ---");
  console.log(`  Id: ${session.Id ?? "(none)"}`);
  console.log(`  Client: ${session.Client ?? "(none)"}`);
  console.log(`  LastActivityDate: ${session.LastActivityDate ?? "(none)"}`);
  console.log(`  LastPlaybackCheckIn: ${session.LastPlaybackCheckIn ?? "(none)"}`);
  console.log(`  sessionLooksAlive: ${sessionLooksAlive(session, now)}`);
  console.log(
    `  NowPlaying: ${isRecord(np) ? `${np.Name ?? "?"} (${np.Id ?? "?"}, type=${np.Type ?? "?"})` : "(none)"}`,
  );
  if (isRecord(play)) {
    console.log(
      `  PlayState: PositionTicks=${play.PositionTicks ?? "?"} IsPaused=${play.IsPaused ?? "?"}`,
    );
  } else {
    console.log("  PlayState: (none)");
  }
  console.log(`  NowPlaying Chapters (session payload): ${chaptersOf(np).length}`);
}

async function askVerdict(rl: readline.Interface, prompt: string): Promise<Verdict> {
  while (true) {
    const raw = (await rl.question(`${prompt} [pass/fail/skip]: `)).trim().toLowerCase();
    if (raw === "pass" || raw === "fail" || raw === "skip") return raw;
    console.log("  type pass, fail, or skip");
  }
}

const WALK_TO_TV_MS = 5_000;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Enter = leave the desk; then a countdown so you can reach the TV before the send. */
async function readyAtTv(rl: readline.Interface, label: string): Promise<void> {
  console.log(
    `\n>>> Press Enter when you are ready to walk to the TV for: ${label}`,
  );
  console.log(`    (command sends after ${WALK_TO_TV_MS / 1000}s — be watching by then)`);
  await rl.question("");
  const seconds = Math.ceil(WALK_TO_TV_MS / 1000);
  for (let i = seconds; i >= 1; i--) {
    process.stdout.write(`\r    sending in ${i}…   `);
    await sleep(1000);
  }
  process.stdout.write("\r    sending now.        \n");
}

async function sendAndJudge(
  rl: readline.Interface,
  label: string,
  command: string,
  http: string,
  noteHint = "",
): Promise<{ action: string; command: string; http: string; verdict: Verdict; note: string }> {
  console.log(`  command: ${command}`);
  console.log(`  HTTP/send: ${http}`);
  console.log("  >>> WATCH THE TV — HTTP alone is not a pass <<<");
  const verdict = await askVerdict(rl, `  ${label}`);
  const note = (await rl.question(`  observation (one line)${noteHint}: `)).trim();
  return { action: label, command, http, verdict, note };
}

async function probeShipped(
  rl: readline.Interface,
  config: NonNullable<ReturnType<typeof getJellyfinConfig>>,
  session: JellyfinSession,
  action: MediaControlAction,
  label?: string,
): Promise<{ action: string; command: string; http: string; verdict: Verdict; note: string }> {
  const name = label ?? action;
  await readyAtTv(rl, name);
  const sessionId = String(session.Id ?? "").trim();
  const resolved = resolveControlCommand(action, {
    positionTicks: sessionPositionTicks(session),
    chapters: [],
  });
  if (isDomainError(resolved)) {
    console.log(`  resolve: ${resolved.message}`);
    return sendAndJudge(rl, name, "(none)", "n/a");
  }
  const sent = await sendPlaystateCommand(
    config,
    sessionId,
    resolved.command,
    resolved.seekPositionTicks,
  );
  const http = isDomainError(sent) ? `error:${sent.code}` : "ok(non-error)";
  return sendAndJudge(
    rl,
    name,
    resolved.command,
    isDomainError(sent) ? sent.message : http,
  );
}

async function probeDeferred(
  rl: readline.Interface,
  config: NonNullable<ReturnType<typeof getJellyfinConfig>>,
  session: JellyfinSession,
  probe: DeferredProbe,
): Promise<{ action: string; command: string; http: string; verdict: Verdict; note: string }> {
  await readyAtTv(rl, probe);
  const sessionId = String(session.Id ?? "").trim();
  const positionTicks = sessionPositionTicks(session);
  let chapters = chaptersOf(session.NowPlayingItem);
  let runTimeTicks = isRecord(session.NowPlayingItem)
    ? toInt(session.NowPlayingItem.RunTimeTicks)
    : null;
  const itemId = isRecord(session.NowPlayingItem)
    ? String(session.NowPlayingItem.Id ?? "").trim()
    : "";

  if (probe === "previous_chapter" || probe === "next_chapter") {
    if (itemId) {
      const item = await getItem(config, itemId);
      if (!isDomainError(item) && item) {
        const fromItem = chaptersOf(item);
        if (fromItem.length > 0) chapters = fromItem;
        const rt = toInt(item.RunTimeTicks);
        if (rt != null) runTimeTicks = rt;
        console.log(`  getItem Chapters: ${fromItem.length}; RunTimeTicks=${rt ?? "?"}`);
      }
    }
  }

  let command: string;
  let seekPositionTicks: number | undefined;
  if (probe === "seek_back_10") {
    command = "Rewind";
  } else if (probe === "seek_forward_30") {
    command = "FastForward";
  } else if (probe === "previous_chapter" || probe === "next_chapter") {
    const ticks = pickChapterSeekTicks(
      chapters,
      positionTicks,
      probe === "previous_chapter" ? "previous" : "next",
    );
    if (ticks === null) {
      return sendAndJudge(rl, probe, "(none)", "n/a", " — no chapter marker?");
    }
    command = "Seek";
    seekPositionTicks = ticks;
  } else {
    const _x: never = probe;
    return sendAndJudge(rl, String(_x), "(none)", "n/a");
  }

  console.log(
    `  resolve → ${command}` +
      (seekPositionTicks !== undefined ? ` seekPositionTicks=${seekPositionTicks}` : ""),
  );
  const sent = await sendPlaystateCommand(config, sessionId, command, seekPositionTicks);
  const http = isDomainError(sent) ? `error:${sent.code}` : "ok(non-error)";
  const row = await sendAndJudge(
    rl,
    probe,
    command,
    isDomainError(sent) ? sent.message : http,
  );

  if (
    (probe === "seek_back_10" || probe === "seek_forward_30") &&
    row.verdict === "fail"
  ) {
    console.log(`\n  Retry ${probe} via Seek fallback…`);
    await readyAtTv(rl, `${probe} (Seek fallback)`);
    const refreshed = await refreshSession(config);
    const sess = refreshed ?? session;
    const pos = sessionPositionTicks(sess);
    const delta =
      probe === "seek_back_10"
        ? -SEEK_BACK_SECONDS * TICKS_PER_SECOND
        : SEEK_FORWARD_SECONDS * TICKS_PER_SECOND;
    const seekTicks = clampSeekTicks(pos + delta, runTimeTicks);
    const seekSent = await sendPlaystateCommand(
      config,
      String(sess.Id ?? "").trim(),
      "Seek",
      seekTicks,
    );
    const seekHttp = isDomainError(seekSent) ? `error:${seekSent.code}` : "ok(non-error)";
    return sendAndJudge(
      rl,
      `${probe} (Seek fallback)`,
      `Seek@${seekTicks}`,
      isDomainError(seekSent) ? seekSent.message : seekHttp,
    );
  }
  return row;
}

async function refreshSession(
  config: NonNullable<ReturnType<typeof getJellyfinConfig>>,
): Promise<JellyfinSession | null> {
  const listed = await listSessions(config);
  if (isDomainError(listed)) {
    console.error(`listSessions failed: ${listed.message}`);
    return null;
  }
  const matched = matchWebosControllableSessions(listed);
  if (matched.length === 0) {
    console.error("No controllable Jellyfin-for-webOS session.");
    return null;
  }
  if (matched.length > 1) {
    console.error(`Multiple webOS sessions (${matched.length}); close extras.`);
    return null;
  }
  return matched[0];
}

async function main() {
  const config = getJellyfinConfig();
  if (!config) {
    console.error("Missing JELLYFIN_URL / JELLYFIN_API_KEY / JELLYFIN_USER_ID");
    process.exit(1);
  }

  const rl = readline.createInterface({ input, output });
  const results: {
    action: string;
    command: string;
    http: string;
    verdict: Verdict;
    note: string;
  }[] = [];

  try {
    console.log("T-154 media.control spike (DB-free)\n");
    console.log(`Shipped actions: ${MEDIA_CONTROL_ACTIONS.join(", ")}`);
    console.log(`Deferred (optional): ${DEFERRED_PROBES.join(", ")}\n`);

    let session = await refreshSession(config);
    if (!session) process.exit(1);
    printSession(session, new Date());

    console.log("\n=== Shipped controls (watch the TV) ===\n");
    for (const action of MEDIA_CONTROL_ACTIONS) {
      session = (await refreshSession(config)) ?? session;
      printSession(session, new Date());
      results.push(await probeShipped(rl, config, session, action));
    }

    const doDeferred = (
      await rl.question("\nAlso probe deferred seek/chapter? [y/N]: ")
    )
      .trim()
      .toLowerCase();
    if (doDeferred === "y" || doDeferred === "yes") {
      console.log("\n=== Deferred probes (need ready delay + chapter film) ===\n");
      for (const probe of DEFERRED_PROBES) {
        session = (await refreshSession(config)) ?? session;
        printSession(session, new Date());
        results.push(await probeDeferred(rl, config, session, probe));
      }
    }

    console.log("\n=== Sleeping TV ===");
    console.log(
      "Film playing → put TV to sleep → return here. Looking for: no false ok;",
    );
    console.log(
      "session gone OR sessionLooksAlive false OR Pause ignored. Never wake.",
    );
    const doSleep = (await rl.question("Run sleep-TV probe? [y/N]: ")).trim().toLowerCase();
    if (doSleep === "y" || doSleep === "yes") {
      await readyAtTv(rl, "sleep_tv_pause (TV should already be asleep)");
      session = await refreshSession(config);
      if (!session) {
        results.push({
          action: "sleep_tv_pause",
          command: "Pause",
          http: "n/a",
          verdict: "pass",
          note: "No controllable session after sleep (idle path)",
        });
      } else {
        printSession(session, new Date());
        const alive = sessionLooksAlive(session, new Date());
        console.log(
          `  Gate would ${alive ? "ALLOW (false ok risk)" : "BLOCK as tv_asleep"} before Pause`,
        );
        results.push(
          await probeShipped(rl, config, session, "pause", "sleep_tv_pause"),
        );
        const noteExtra = (
          await rl.question(
            "  Which gate worked? (freshness / ssap / session-gone / other): ",
          )
        ).trim();
        results[results.length - 1].note += noteExtra ? ` | gate=${noteExtra}` : "";
      }
    }

    console.log("\n=== Next episode dual setup ===");
    const doDual = (
      await rl.question("Re-check next_episode after media.play + TV UI? [y/N]: ")
    )
      .trim()
      .toLowerCase();
    if (doDual === "y" || doDual === "yes") {
      console.log("Start an episode via Homebase media.play, then continue.");
      await readyAtTv(rl, "next_episode (after media.play)");
      session = (await refreshSession(config)) ?? session;
      if (session) {
        results.push(
          await probeShipped(rl, config, session, "next_episode", "next_episode (after media.play)"),
        );
      }
      console.log("Start a series from the TV Jellyfin UI queue, then continue.");
      await readyAtTv(rl, "next_episode (TV UI queue)");
      session = (await refreshSession(config)) ?? session;
      if (session) {
        results.push(
          await probeShipped(rl, config, session, "next_episode", "next_episode (TV UI queue)"),
        );
      }
    }

    console.log("\n=== Spike table (paste into T-154 Notes) ===\n");
    console.log("| action | command | http | verdict | observation |");
    console.log("|---|---|---|---|---|");
    for (const row of results) {
      console.log(
        `| ${row.action} | ${row.command} | ${row.http} | ${row.verdict} | ${row.note.replace(/\|/g, "/")} |`,
      );
    }
    const passers = [
      ...new Set(
        results
          .filter(
            (r) =>
              r.verdict === "pass" &&
              !r.action.includes("(") &&
              r.action !== "sleep_tv_pause",
          )
          .map((r) => r.action),
      ),
    ];
    console.log("\nPassers:", passers.join(", ") || "(none)");
    console.log("Keep contract planned until NAS deploy; enum = passers only.");
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
