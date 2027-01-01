import { existsSync, readdirSync, readlinkSync } from "node:fs";
import path from "node:path";
import { readSysfsText } from "./sysfs.js";

const DRM_ROOT = "/sys/class/drm";

export type GpuVendor = "amd" | "nvidia" | "intel" | "unknown";

export interface GpuCardInfo {
  /** The card's PCI device directory, i.e. /sys/class/drm/cardX/device. */
  deviceDir: string;
  /** Basename of the device's `driver` symlink target: amdgpu, nvidia, i915, ... */
  driver: string | null;
  /** PCI vendor ID file contents, e.g. "0x1002" for AMD, "0x10de" for NVIDIA. */
  vendorId: string | null;
  /** PCI device ID file contents, e.g. "0x744c". */
  pciDeviceId: string | null;
}

const DRIVER_VENDORS: Record<string, GpuVendor> = {
  amdgpu: "amd",
  nvidia: "nvidia",
  i915: "intel",
};

const VENDOR_IDS: Record<string, GpuVendor> = {
  "0x1002": "amd",
  "0x10de": "nvidia",
  "0x8086": "intel",
};

/** The driver symlink decides; the PCI vendor ID is the fallback when it is missing. */
export function classifyCard(card: GpuCardInfo): GpuVendor {
  if (card.driver !== null && DRIVER_VENDORS[card.driver] !== undefined) {
    return DRIVER_VENDORS[card.driver]!;
  }
  if (card.vendorId !== null && VENDOR_IDS[card.vendorId.toLowerCase()] !== undefined) {
    return VENDOR_IDS[card.vendorId.toLowerCase()]!;
  }
  return "unknown";
}

export function readCardInfo(deviceDir: string): GpuCardInfo | null {
  if (!existsSync(deviceDir)) {
    return null;
  }
  let driver: string | null = null;
  try {
    driver = path.basename(readlinkSync(path.join(deviceDir, "driver")));
  } catch {
    driver = null;
  }
  return {
    deviceDir,
    driver,
    vendorId: readSysfsText(path.join(deviceDir, "vendor")),
    pciDeviceId: readSysfsText(path.join(deviceDir, "device")),
  };
}

/** Every DRM card directory that resolves to a PCI device, sorted by card number. */
export function detectGpuCards(drmRoot: string = DRM_ROOT): GpuCardInfo[] {
  let entries: string[];
  try {
    entries = readdirSync(drmRoot);
  } catch {
    return [];
  }
  const cards: GpuCardInfo[] = [];
  for (const entry of entries.sort()) {
    if (!/^card\d+$/.test(entry)) {
      continue;
    }
    const card = readCardInfo(path.join(drmRoot, entry, "device"));
    if (card !== null) {
      cards.push(card);
    }
  }
  return cards;
}

/** Discrete cards rank above integrated ones, so an iGPU never hides the real GPU. */
const CARD_PRIORITY: Record<GpuVendor, number> = { nvidia: 0, amd: 0, intel: 1, unknown: 2 };

export function pickPrimaryCard(cards: readonly GpuCardInfo[]): GpuCardInfo | null {
  let best: GpuCardInfo | null = null;
  for (const card of cards) {
    if (best === null || CARD_PRIORITY[classifyCard(card)] < CARD_PRIORITY[classifyCard(best)]) {
      best = card;
    }
  }
  return best;
}