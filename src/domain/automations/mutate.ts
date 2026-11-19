import { prisma } from "@/core/db";
import { DomainError, isDomainError, type DomainResult } from "@/domain/error";
import { mapAutomation } from "./map";
import type { AutomationWriteInput, LightAutomationDto } from "./types";
import { validateAutomationWrite } from "./validate";

export async function createAutomation(
  householdId: string,
  input: AutomationWriteInput,
): Promise<DomainResult<LightAutomationDto>> {
  const validated = await validateAutomationWrite(input);
  if (isDomainError(validated)) {
    return validated;
  }

  const row = await prisma.lightAutomation.create({
    data: {
      householdId,
      name: validated.name,
      enabled: validated.enabled,
      triggerKind: validated.triggerKind,
      timeLocal: validated.timeLocal,
      daysOfWeek: validated.daysOfWeek,
      offTimeLocal: validated.offTimeLocal,
      timezone: validated.timezone,
      activeFromLocal: validated.activeFromLocal,
      activeUntilLocal: validated.activeUntilLocal,
      sensorDirigeraDeviceId: validated.sensorDirigeraDeviceId,
      sensorEdgeAttribute: validated.sensorEdgeAttribute,
      sensorEdgePolarity: validated.sensorEdgePolarity,
      buttonDirigeraDeviceId: validated.buttonDirigeraDeviceId,
      buttonIdentity: validated.buttonIdentity,
      on: validated.on,
      toggle: validated.toggle,
      brightness: validated.brightness,
      colorTempKelvin: validated.colorTempKelvin,
      sunsetLinkEnabled: validated.sunsetLinkEnabled,
      minutesBeforeSunset: validated.minutesBeforeSunset,
      targets: {
        create: validated.targetDeviceIds.map((dirigeraDeviceId) => ({
          dirigeraDeviceId,
        })),
      },
    },
    include: { targets: true },
  });

  return mapAutomation(row);
}

export async function updateAutomation(
  householdId: string,
  id: string,
  input: AutomationWriteInput,
): Promise<DomainResult<LightAutomationDto>> {
  const existing = await prisma.lightAutomation.findFirst({
    where: { id, householdId },
    select: {
      id: true,
      enabled: true,
      buttonDirigeraDeviceId: true,
      buttonIdentity: true,
      triggerKind: true,
    },
  });
  if (!existing) {
    return DomainError.notFound(`No automation with id ${id}.`);
  }

  const validated = await validateAutomationWrite({
    ...input,
    enabled: input.enabled ?? existing.enabled,
  });
  if (isDomainError(validated)) {
    return validated;
  }

  const buttonBindingChanged =
    validated.triggerKind === "BUTTON" &&
    (existing.triggerKind !== "BUTTON" ||
      existing.buttonDirigeraDeviceId !== validated.buttonDirigeraDeviceId ||
      existing.buttonIdentity !== validated.buttonIdentity);

  const row = await prisma.$transaction(async (tx) => {
    await tx.lightAutomationTarget.deleteMany({ where: { automationId: id } });
    const updated = await tx.lightAutomation.updateMany({
      where: { id, householdId },
      data: {
        name: validated.name,
        enabled: validated.enabled,
        triggerKind: validated.triggerKind,
        timeLocal: validated.timeLocal,
        daysOfWeek: validated.daysOfWeek,
        offTimeLocal: validated.offTimeLocal,
        timezone: validated.timezone,
        activeFromLocal: validated.activeFromLocal,
        activeUntilLocal: validated.activeUntilLocal,
        sensorDirigeraDeviceId: validated.sensorDirigeraDeviceId,
        sensorEdgeAttribute: validated.sensorEdgeAttribute,
        sensorEdgePolarity: validated.sensorEdgePolarity,
        buttonDirigeraDeviceId: validated.buttonDirigeraDeviceId,
        buttonIdentity: validated.buttonIdentity,
        on: validated.on,
        toggle: validated.toggle,
        // Always clear session on edit (sensor/action changes must not keep stale state).
        toggleSession: null,
        brightness: validated.brightness,
        colorTempKelvin: validated.colorTempKelvin,
        sunsetLinkEnabled: validated.sunsetLinkEnabled,
        minutesBeforeSunset: validated.minutesBeforeSunset,
        // Clear adjust status when link is turned off.
        ...(validated.sunsetLinkEnabled
          ? {}
          : {
              sunsetLastAdjustAt: null,
              sunsetLastAdjustResult: null,
            }),
        // Clear cooldown when button binding changes so first press is not suppressed.
        ...(buttonBindingChanged
          ? { lastRunAt: null, lastRunResult: null }
          : {}),
      },
    });
    if (updated.count === 0) {
      return null;
    }
    await tx.lightAutomationTarget.createMany({
      data: validated.targetDeviceIds.map((dirigeraDeviceId) => ({
        automationId: id,
        dirigeraDeviceId,
      })),
    });
    return tx.lightAutomation.findFirst({
      where: { id, householdId },
      include: { targets: true },
    });
  });

  if (!row) {
    return DomainError.notFound(`No automation with id ${id}.`);
  }

  return mapAutomation(row);
}

export async function setAutomationEnabled(
  householdId: string,
  id: string,
  enabled: boolean,
): Promise<DomainResult<LightAutomationDto>> {
  const updated = await prisma.lightAutomation.updateMany({
    where: { id, householdId },
    data: enabled
      ? { enabled: true }
      : { enabled: false, toggleSession: null },
  });
  if (updated.count === 0) {
    return DomainError.notFound(`No automation with id ${id}.`);
  }

  const row = await prisma.lightAutomation.findFirst({
    where: { id, householdId },
    include: { targets: true },
  });
  if (!row) {
    return DomainError.notFound(`No automation with id ${id}.`);
  }
  return mapAutomation(row);
}

export async function deleteAutomation(
  householdId: string,
  id: string,
): Promise<DomainResult<{ id: string }>> {
  const deleted = await prisma.lightAutomation.deleteMany({
    where: { id, householdId },
  });
  if (deleted.count === 0) {
    return DomainError.notFound(`No automation with id ${id}.`);
  }

  return { id };
}
