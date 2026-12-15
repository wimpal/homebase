import { ModuleId, NotificationType } from "@prisma/client";
import cron from "node-cron";
import { prisma } from "@/core/db";
import { isModuleEnabled } from "@/core/modules/settings";
import { notify, purgeOldNotifications } from "@/core/notifications/service";
import {
  adjustSunsetLinkedAutomations,
  evaluateLightAutomations,
} from "@/domain/automations";
import { syncCalendarFeeds } from "@/domain/calendar/sync-all";
import { adjustSunsetLinkedCinemaCutoff } from "@/domain/protocols";
import { isDomainError } from "@/domain/error";
import { isLowStock, totalQuantity } from "@/domain/inventory/low-stock";
import { markProductNeeded, resolvePrimaryListId } from "@/domain/shopping";
import { addDays, isBefore, subMinutes } from "date-fns";

/** Local YYYY-MM-DD for once-per-day dedupe keys (worker container TZ). */
function localDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function startScheduler() {
  cron.schedule("*/15 * * * *", () => {
    void checkLowStock();
  });
  cron.schedule("0 8 * * *", () => {
    void checkExpiringProducts();
  });
  cron.schedule("0 7 * * *", () => {
    void checkPlantWatering();
  });
  cron.schedule("*/5 * * * *", () => {
    void checkChoreDeadlines();
  });
  cron.schedule("*/5 * * * *", () => {
    void checkCalendarReminders();
  });
  cron.schedule("*/5 * * * *", () => {
    void checkDeliveryAlerts();
  });
  // T-139: refresh ICS calendar subscriptions hourly (module-gated inside).
  cron.schedule("0 * * * *", () => {
    void runCalendarFeedSync();
  });
  cron.schedule("15 3 * * *", () => {
    void runNotificationRetention();
  });
  // T-087: rewrite sunset-linked Automation clocks before evening fire.
  cron.schedule("0 4 * * *", () => {
    void runSunsetAdjust();
  });
  cron.schedule("* * * * *", () => {
    void checkLightAutomations();
  });
  console.log("[scheduler] Background jobs started");
  // Catch-up after missed 04:00 / worker restart (idempotent per local day).
  void runSunsetAdjust();
}

async function runSunsetAdjust() {
  try {
    const summary = await adjustSunsetLinkedAutomations();
    if (
      summary.considered > 0 ||
      summary.rewritten > 0 ||
      summary.failed > 0
    ) {
      console.log(
        `[scheduler] sunset-adjust: considered=${summary.considered} rewritten=${summary.rewritten} skipped=${summary.skipped} failed=${summary.failed}`,
      );
    }
  } catch (err) {
    console.error(
      "[scheduler] sunset-adjust failed:",
      err instanceof Error ? err.message : err,
    );
  }

  try {
    const cinema = await adjustSunsetLinkedCinemaCutoff();
    if (
      cinema.considered > 0 ||
      cinema.rewritten > 0 ||
      cinema.failed > 0
    ) {
      console.log(
        `[scheduler] cinema-sunset-adjust: considered=${cinema.considered} rewritten=${cinema.rewritten} skipped=${cinema.skipped} failed=${cinema.failed}`,
      );
    }
  } catch (err) {
    console.error(
      "[scheduler] cinema-sunset-adjust failed:",
      err instanceof Error ? err.message : err,
    );
  }
}

async function runNotificationRetention() {
  try {
    const result = await purgeOldNotifications();
    if (result.readPurged > 0 || result.stalePurged > 0) {
      console.log(
        `[scheduler] notification retention: read=${result.readPurged} stale=${result.stalePurged}`,
      );
    }
  } catch (err) {
    console.error(
      "[scheduler] notification retention failed:",
      err instanceof Error ? err.message : err,
    );
  }
}

async function checkLightAutomations() {
  try {
    const summary = await evaluateLightAutomations();
    if (summary.matched > 0 || summary.claimed > 0) {
      console.log(
        `[scheduler] automations: matched=${summary.matched} claimed=${summary.claimed} applied=${summary.applied} failed=${summary.failed}`,
      );
    }
  } catch (err) {
    console.error(
      "[scheduler] automations failed:",
      err instanceof Error ? err.message : err,
    );
  }
}

async function checkLowStock() {
  const households = await prisma.household.findMany();
  for (const household of households) {
    if (!(await isModuleEnabled(household.id, ModuleId.INVENTORY))) continue;

    const shoppingOn = await isModuleEnabled(household.id, ModuleId.SHOPPING);

    const products = await prisma.product.findMany({
      where: { householdId: household.id },
      include: { stockItems: true },
    });

    for (const product of products) {
      // Shopping-only products (no stock rows) have no on-hand count.
      if (!isLowStock(product)) continue;
      const totalQty = totalQuantity(product);

      await notify({
        householdId: household.id,
        type: NotificationType.LOW_STOCK,
        title: `Low stock: ${product.name}`,
        message: `${product.name} has ${totalQty} left (threshold: ${product.lowStockAt})`,
        link: "/inventory",
        dedupeKey: `low-stock:${product.id}`,
      });

      if (!shoppingOn || !product.autoAddWhenLowStock) continue;

      const listId = await resolvePrimaryListId(household.id);
      if (isDomainError(listId)) continue;

      // Already needed: leave quantity, store and tags as the user set them.
      const needed = await prisma.shoppingItem.findFirst({
        where: { shoppingListId: listId, productId: product.id, checked: false },
        select: { id: true },
      });
      if (needed) continue;

      await markProductNeeded(household.id, {
        productId: product.id,
        shopping_list_id: listId,
        autoAdded: true,
      });
    }
  }
}

async function checkExpiringProducts() {
  const households = await prisma.household.findMany();
  const soon = addDays(new Date(), 3);

  for (const household of households) {
    if (!(await isModuleEnabled(household.id, ModuleId.INVENTORY))) continue;

    const items = await prisma.stockItem.findMany({
      where: {
        householdId: household.id,
        expiryDate: { lte: soon, gte: new Date() },
      },
      include: { product: true },
    });

    for (const item of items) {
      const recipes = await prisma.recipe.findMany({
        where: {
          householdId: household.id,
          ingredients: {
            some: { productId: item.productId },
          },
        },
        take: 2,
      });

      const recipeHint =
        recipes.length > 0
          ? ` Try: ${recipes.map((r) => r.title).join(", ")}`
          : "";

      await notify({
        householdId: household.id,
        type: NotificationType.EXPIRY,
        title: `Expiring: ${item.product.name}`,
        message: `${item.product.name} expires on ${item.expiryDate?.toLocaleDateString()}.${recipeHint}`,
        link: "/inventory",
        dedupeKey: `expiry:${item.id}`,
      });
    }
  }
}

async function checkPlantWatering() {
  const plants = await prisma.plant.findMany({
    where: {
      OR: [{ nextWatering: { lte: new Date() } }, { nextWatering: null }],
    },
  });

  const day = localDateKey();
  for (const plant of plants) {
    await notify({
      householdId: plant.householdId,
      type: NotificationType.REMINDER,
      title: `Water ${plant.name}`,
      message: `${plant.name} needs watering today.`,
      link: "/plants",
      dedupeKey: `plant:${plant.id}:water:${day}`,
    });
  }
}

async function checkChoreDeadlines() {
  const chores = await prisma.chore.findMany({
    where: {
      deadline: { lte: addDays(new Date(), 1), gte: new Date() },
    },
  });

  const day = localDateKey();
  for (const chore of chores) {
    await notify({
      householdId: chore.householdId,
      type: NotificationType.TASK,
      title: `Chore due: ${chore.title}`,
      message: `Deadline: ${chore.deadline?.toLocaleString()}`,
      link: "/tasks",
      dedupeKey: `chore:${chore.id}:due:${day}`,
    });
  }
}

async function checkCalendarReminders() {
  const events = await prisma.calendarEvent.findMany({
    where: { startAt: { gte: new Date() } },
  });

  const now = new Date();
  for (const event of events) {
    const reminderAt = subMinutes(event.startAt, event.reminderMinutes);
    if (isBefore(reminderAt, now) && isBefore(now, event.startAt)) {
      const items =
        event.itemsNeeded.length > 0
          ? ` Items needed: ${event.itemsNeeded.join(", ")}`
          : "";

      await notify({
        householdId: event.householdId,
        type: NotificationType.REMINDER,
        title: `Upcoming: ${event.title}`,
        message: `Starts at ${event.startAt.toLocaleString()}.${items}`,
        link: "/calendar",
        dedupeKey: `calendar:${event.id}`,
      });
    }
  }
}

async function checkDeliveryAlerts() {
  const deliveries = await prisma.deliveryPackage.findMany({
    where: {
      status: { in: ["PENDING", "IN_TRANSIT", "OUT_FOR_DELIVERY"] },
      earliestTime: { not: null },
    },
  });

  const now = new Date();
  for (const delivery of deliveries) {
    if (!delivery.earliestTime) continue;
    const alertTime = subMinutes(delivery.earliestTime, 5);
    if (isBefore(alertTime, now) && isBefore(now, delivery.earliestTime)) {
      await notify({
        householdId: delivery.householdId,
        type: NotificationType.DELIVERY,
        title: "Delivery arriving soon",
        message: `${delivery.description || "Package"} expected around ${delivery.earliestTime.toLocaleTimeString()}`,
        link: "/delivery",
        dedupeKey: `delivery:${delivery.id}:${delivery.earliestTime.toISOString()}`,
      });
    }
  }
}

async function runCalendarFeedSync() {
  try {
    const summary = await syncCalendarFeeds();
    if (summary.feeds > 0) {
      console.log(
        `[scheduler] calendar sync: feeds=${summary.feeds} synced=${summary.synced} failed=${summary.failed}`,
      );
    }
  } catch (err) {
    console.error(
      "[scheduler] calendar sync failed:",
      err instanceof Error ? err.message : err,
    );
  }
}

export async function updatePlantWateringSchedule(
  plantId: string,
  householdId: string,
) {
  const plant = await prisma.plant.findFirst({
    where: { id: plantId, householdId },
  });
  if (!plant) return;

  await prisma.plant.updateMany({
    where: { id: plantId, householdId },
    data: {
      lastWatered: new Date(),
      nextWatering: addDays(new Date(), plant.wateringDays),
    },
  });
}

export function getAverageChoreDuration(
  completions: { durationMin: number | null }[],
) {
  const withDuration = completions.filter((c) => c.durationMin != null);
  if (withDuration.length === 0) return null;
  const total = withDuration.reduce((s, c) => s + (c.durationMin || 0), 0);
  return Math.round(total / withDuration.length);
}
