import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const HWMON_ROOT = "/sys/class/hwmon";

export function readSysfsText(filePath: string): string | null {
  try {
    return readFileSync(filePath, "utf8").trim();
  } catch {
    return null;
  }
}

export function readSysfsNumber(filePath: string): number | null {
  const raw = readSysfsText(filePath);
  if (raw === null) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function listEntries(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

export interface HwmonDevice {
  dir: string;
  name: string;
}

export function listHwmonDevices(root: string = HWMON_ROOT): HwmonDevice[] {
  const devices: HwmonDevice[] = [];
  for (const entry of listEntries(root)) {
    const dir = path.join(root, entry);
    const name = readSysfsText(path.join(dir, "name"));
    if (name !== null) {
      devices.push({ dir, name });
    }
  }
  return devices;
}

/**
 * Every hwmon directory reporting the given sensor name, in enumeration order.
 * Multi-socket machines expose one k10temp/coretemp device per socket; the
 * enumeration order is the only socket hint the kernel gives us.
 */
export function listHwmonByName(name: string, root: string = HWMON_ROOT): string[] {
  return listHwmonDevices(root)
    .filter((device) => device.name === name)
    .map((device) => device.dir);
}

/** Temperatures in degrees C, keyed by the hwmon label (Tctl, edge, junction, mem, ...). */
export function readHwmonTemperatures(dir: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const entry of listEntries(dir)) {
    const match = entry.match(/^temp(\d+)_input$/);
    if (!match) {
      continue;
    }
    const value = readSysfsNumber(path.join(dir, entry));
    if (value === null) {
      continue;
    }
    const index = match[1]!;
    const label = readSysfsText(path.join(dir, `temp${index}_label`)) ?? `temp${index}`;
    result[label] = value / 1000;
  }
  return result;
}

/** Package power in watts; amdgpu exposes power1_average, other drivers power1_input. */
export function readHwmonPower(dir: string): number | null {
  for (const suffix of ["average", "input"] as const) {
    for (const entry of listEntries(dir)) {
      if (!new RegExp(`^power\\d+_${suffix}$`).test(entry)) {
        continue;
      }
      const value = readSysfsNumber(path.join(dir, entry));
      if (value !== null) {
        return value / 1_000_000;
      }
    }
  }
  return null;
}

export function readHwmonName(dir: string): string | null {
  return readSysfsText(path.join(dir, "name"));
}

export function readGpuProductName(deviceDir: string): string | null {
  return readSysfsText(path.join(deviceDir, "product_name"));
}

export function hwmonDirsForDevice(deviceDir: string): string[] {
  const hwmonRoot = path.join(deviceDir, "hwmon");
  return listEntries(hwmonRoot)
    .filter((entry) => /^hwmon\d+$/.test(entry))
    .map((entry) => path.join(hwmonRoot, entry));
}
