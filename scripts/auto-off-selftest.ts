/**
 * Self-test for isAutoOffDay (no Dirigera / DB).
 * Usage: npx tsx scripts/auto-off-selftest.ts
 */
import { isAutoOffDay } from "../src/domain/automations/active-window";

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
}

const everyDay = [1, 2, 3, 4, 5, 6, 7];
const fridaySaturday = [5, 6];

// On 21:00, off 01:00 → next morning.
assert(isAutoOffDay("21:00", "01:00", everyDay, 3), "every day: Wed 01:00 fires");
assert(isAutoOffDay("21:00", "01:00", fridaySaturday, 6), "Fri on → Sat 01:00 off");
assert(isAutoOffDay("21:00", "01:00", fridaySaturday, 7), "Sat on → Sun 01:00 off");
assert(!isAutoOffDay("21:00", "01:00", fridaySaturday, 5), "Thu not on → no Fri 01:00 off");
assert(isAutoOffDay("21:00", "01:00", [7], 1), "Sun on → Mon 01:00 off (week wrap)");
assert(!isAutoOffDay("21:00", "01:00", [1], 1), "Mon on → no Mon 01:00 off");

// On 18:00, off 23:00 → same day.
assert(isAutoOffDay("18:00", "23:00", fridaySaturday, 5), "same-day off on Fri");
assert(!isAutoOffDay("18:00", "23:00", fridaySaturday, 7), "same-day: no Sun off");

console.log("auto-off selftest: OK");
