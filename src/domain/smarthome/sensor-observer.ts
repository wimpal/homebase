/**
 * Dirigera WebSocket observer for SENSOR_EDGE + BUTTON automations (T-068 / T-076).
 * Seed-gated for sensors, generation-scoped, no boot replay.
 * Single listener — do not start a second startListeningForUpdates.
 */
import type { DirigeraClient, Event } from "dirigera";
import { isDomainError } from "@/domain/error";
import {
  clearButtonDebounceState,
  handleButtonPress,
} from "@/domain/automations/button";
import {
  clearSensorDebounceState,
  handleSensorEdge,
} from "@/domain/automations/sensor";
import {
  getDirigeraClient,
  isDirigeraConfigured,
  isEdgeSensorDevice,
  listDirigeraEdgeSensors,
} from "@/domain/smarthome";

type EdgeAttr = "isOpen" | "isDetected";

type ObserverState = {
  ready: boolean;
  /** Generation of the active listener callback; stale gens are ignored. */
  generation: number;
  edgeValues: Map<string, boolean | null>;
  edgeAttrs: Map<string, EdgeAttr>;
  stopping: boolean;
};

const state: ObserverState = {
  ready: false,
  generation: 0,
  edgeValues: new Map(),
  edgeAttrs: new Map(),
  stopping: false,
};

let started = false;
let clientRef: DirigeraClient | null = null;

function readEdgeValue(
  attributes: { isOpen?: boolean; isDetected?: boolean } | undefined,
  attr: EdgeAttr,
): boolean | null {
  if (!attributes) return null;
  const raw = attr === "isOpen" ? attributes.isOpen : attributes.isDetected;
  return typeof raw === "boolean" ? raw : null;
}

async function seedEdgeMap(): Promise<boolean> {
  const sensors = await listDirigeraEdgeSensors();
  if (isDomainError(sensors)) {
    console.error(`[sensor-observer] seed failed: ${sensors.message}`);
    return false;
  }

  state.edgeValues.clear();
  state.edgeAttrs.clear();
  for (const sensor of sensors) {
    state.edgeAttrs.set(sensor.id, sensor.edgeAttribute);
    state.edgeValues.set(sensor.id, sensor.edgeValue);
  }
  console.log(`[sensor-observer] seeded ${sensors.length} edge sensor(s)`);
  return true;
}

/** sensorId → hub value that disagreed with the observer on the last check. */
const driftSeen = new Map<string, boolean>();

/**
 * Compare hub sensor state with what the listener last saw. A mismatch that
 * persists across two checks (~60s apart, same hub value) means the socket
 * stopped delivering events. One-check mismatches are ignored: an event may
 * still be in flight.
 */
async function detectMissedEvents(): Promise<boolean> {
  const sensors = await listDirigeraEdgeSensors();
  if (isDomainError(sensors)) return false;

  let missed = false;
  const nextDrift = new Map<string, boolean>();
  for (const sensor of sensors) {
    const hub = sensor.edgeValue;
    if (hub === null) continue;
    const seen = state.edgeValues.get(sensor.id);
    if (typeof seen !== "boolean" || seen === hub) continue;
    if (driftSeen.get(sensor.id) === hub) missed = true;
    nextDrift.set(sensor.id, hub);
  }
  driftSeen.clear();
  for (const [id, v] of nextDrift) driftSeen.set(id, v);
  return missed;
}

function handleRemotePress(listenGeneration: number, updateEvent: Event): void {
  if (
    state.stopping ||
    !state.ready ||
    listenGeneration !== state.generation
  ) {
    return;
  }
  if (updateEvent.type !== "remotePressEvent") return;

  const data = updateEvent.data as {
    id?: string;
    clickPattern?: string;
  };
  const deviceId = typeof data.id === "string" ? data.id : "";
  const identity =
    typeof data.clickPattern === "string" ? data.clickPattern.trim() : "";
  if (!deviceId || !identity) return;

  const receivedAt = new Date();
  void handleButtonPress({ deviceId, identity, receivedAt })
    .then((summary) => {
      if (
        summary.rulesMatched > 0 ||
        summary.claimed > 0 ||
        summary.applied > 0
      ) {
        console.log(
          `[sensor-observer] button device=${deviceId.slice(0, 8)}… ` +
            `identity=${identity} matched=${summary.rulesMatched} ` +
            `claimed=${summary.claimed} applied=${summary.applied} ` +
            `skipped=${summary.skipped} failed=${summary.failed}`,
        );
      }
    })
    .catch((err) => {
      console.error(
        "[sensor-observer] handleButtonPress failed:",
        err instanceof Error ? err.message : err,
      );
    });
}

function handleSensorStateChanged(
  listenGeneration: number,
  updateEvent: Event,
): void {
  if (
    state.stopping ||
    !state.ready ||
    listenGeneration !== state.generation
  ) {
    return;
  }
  if (updateEvent.type !== "deviceStateChanged") return;
  if (!isEdgeSensorDevice(updateEvent.data)) return;

  const sensorId = updateEvent.data.id;
  const attr = state.edgeAttrs.get(sensorId);
  if (!attr) {
    const inferred: EdgeAttr =
      updateEvent.data.deviceType === "openCloseSensor"
        ? "isOpen"
        : "isDetected";
    state.edgeAttrs.set(sensorId, inferred);
    state.edgeValues.set(
      sensorId,
      readEdgeValue(updateEvent.data.attributes, inferred),
    );
    return;
  }

  const next = readEdgeValue(updateEvent.data.attributes, attr);
  if (next === null) return;

  const prev = state.edgeValues.get(sensorId);
  state.edgeValues.set(sensorId, next);

  let polarity: "rising" | "falling" | null = null;
  if (prev === false && next === true) polarity = "rising";
  else if (prev === true && next === false) polarity = "falling";
  if (!polarity) return;

  const receivedAt = new Date();
  void handleSensorEdge({
    sensorId,
    attribute: attr,
    polarity,
    receivedAt,
  })
    .then((summary) => {
      if (
        summary.rulesMatched > 0 ||
        summary.claimed > 0 ||
        summary.applied > 0
      ) {
        console.log(
          `[sensor-observer] ${polarity} sensor=${sensorId.slice(0, 8)}… ` +
            `matched=${summary.rulesMatched} claimed=${summary.claimed} ` +
            `applied=${summary.applied} skipped=${summary.skipped} failed=${summary.failed}`,
        );
      }
    })
    .catch((err) => {
      console.error(
        "[sensor-observer] handleSensorEdge failed:",
        err instanceof Error ? err.message : err,
      );
    });
}

function handleEvent(listenGeneration: number, updateEvent: Event): void {
  if (updateEvent.type === "remotePressEvent") {
    handleRemotePress(listenGeneration, updateEvent);
    return;
  }
  if (updateEvent.type === "deviceStateChanged") {
    handleSensorStateChanged(listenGeneration, updateEvent);
  }
}

function beginListening(client: DirigeraClient): void {
  state.generation += 1;
  const listenGeneration = state.generation;
  client.startListeningForUpdates((event) => {
    handleEvent(listenGeneration, event);
  });
  state.ready = true;
  console.log(
    `[sensor-observer] listening generation=${listenGeneration}`,
  );
}

function stopListening(client: DirigeraClient): void {
  state.ready = false;
  try {
    client.stopListeningForUpdates();
  } catch {
    // already closed
  }
}

/**
 * Start the singleton Dirigera sensor/button observer. Idempotent.
 */
export async function startSensorObserver(): Promise<void> {
  if (started) return;
  started = true;
  state.stopping = false;

  if (!isDirigeraConfigured()) {
    console.log("[sensor-observer] Dirigera not configured — skipped");
    return;
  }

  const client = await getDirigeraClient();
  if (!client) {
    console.log("[sensor-observer] no client — skipped");
    return;
  }
  clientRef = client;

  const ok = await seedEdgeMap();
  if (!ok) {
    console.error(
      "[sensor-observer] initial seed failed — will retry on interval",
    );
  } else {
    beginListening(client);
  }

  const recover = async (c: DirigeraClient): Promise<void> => {
    const seeded = await seedEdgeMap();
    if (!seeded) return;
    clearSensorDebounceState();
    clearButtonDebounceState();
    driftSeen.clear();
    stopListening(c);
    beginListening(c);
    console.log(
      `[sensor-observer] recovered generation=${state.generation}`,
    );
  };

  const recoverTimer = setInterval(() => {
    if (state.stopping || !clientRef) return;
    void (async () => {
      const c = clientRef!;
      if (state.ready) {
        try {
          await c.home();
        } catch {
          console.error(
            "[sensor-observer] hub health failed — suppressing + restart listen",
          );
          stopListening(c);
          return;
        }
        // HTTP up does not prove the WebSocket still delivers events
        // (half-open socket: library pings but never checks replies).
        if (await detectMissedEvents()) {
          console.error(
            "[sensor-observer] hub sensor state drifted from observer — events missed, restarting listen",
          );
          await recover(c);
        }
        return;
      }

      await recover(c);
    })();
  }, 60_000);

  const cleanup = () => {
    if (state.stopping) return;
    state.stopping = true;
    state.ready = false;
    clearInterval(recoverTimer);
    if (clientRef) stopListening(clientRef);
    console.log("[sensor-observer] stopped");
  };

  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);
}
