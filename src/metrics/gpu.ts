import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  classifyCard,
  detectGpuCards,
  pickPrimaryCard,
  readCardInfo,
  type GpuCardInfo,
  type GpuVendor,
} from "../lib/gpuVendor.js";
import {
  hwmonDirsForDevice,
  readGpuProductName,
  readHwmonName,
  readHwmonPower,
  readHwmonTemperatures,
  readSysfsNumber,
  readSysfsText,
} from "../lib/sysfs.js";
import type { GpuConfig } from "../config.js";
import type { GpuMetrics } from "../types.js";

const ROCM_SMI_ARGS = ["--json", "--showuse", "--showmeminfo", "vram", "--showtemp", "--showpower"];

/**
 * nvidia-smi has no JSON mode; CSV without units is its machine-readable form.
 * Field order: index, name, utilization %, VRAM used MiB, VRAM total MiB,
 * temperature °C, power W. One row per card.
 */
const NVIDIA_SMI_QUERY = "index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw";
const NVIDIA_SMI_ARGS = ["--query-gpu", NVIDIA_SMI_QUERY, "--format=csv,noheader,nounits"];

/** hwmon directory names the kernel gives each vendor's sensor group; "" never matches. */
const HWMON_NAMES: Record<GpuVendor, string> = {
  amd: "amdgpu",
  nvidia: "nvidia",
  intel: "intel",
  unknown: "",
};

const asNumber = (value: unknown): number | null => {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
};

function runTool(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 10_000 }, (error, stdout) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(stdout);
    });
  });
}

/** smi tools report "[Not Supported]" or "N/A" for fields a card cannot provide. */
const smiField = (value: string | undefined): number | null => {
  if (value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed === "[Not Supported]" || trimmed === "N/A") {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
};

const emptyCard = (index: number): GpuMetrics => ({
  index,
  drmName: null,
  source: "sysfs",
  vendor: "amd",
  model: null,
  busyPercent: null,
  vramTotalBytes: null,
  vramUsedBytes: null,
  temperaturesC: {},
  powerWatts: null,
});

/**
 * Parses `nvidia-smi --format=csv,noheader,nounits` output, one card per row.
 * Memory arrives in MiB, temperature in °C, power in watts. Rows where nothing
 * answers are skipped; the leading index field keeps each card's identity.
 */
export function parseNvidiaSmiRows(output: string): GpuMetrics[] {
  const cards: GpuMetrics[] = [];
  for (const line of output.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const fields = trimmed.split(",").map((field) => field.trim());
    if (fields.length < 7) {
      continue;
    }

    const reportedIndex = smiField(fields[0]);
    const index = reportedIndex === null ? cards.length : reportedIndex;
    const busyPercent = smiField(fields[2]);
    const vramUsedMiB = smiField(fields[3]);
    const vramTotalMiB = smiField(fields[4]);
    if (busyPercent === null && vramTotalMiB === null) {
      continue;
    }

    const metrics = emptyCard(index);
    metrics.source = "nvidia-smi";
    metrics.vendor = "nvidia";
    const name = fields[1]!;
    metrics.model = name === "[Not Supported]" || name === "N/A" ? null : name;
    metrics.busyPercent = busyPercent;
    metrics.vramUsedBytes = vramUsedMiB === null ? null : vramUsedMiB * 1_048_576;
    metrics.vramTotalBytes = vramTotalMiB === null ? null : vramTotalMiB * 1_048_576;
    const temperature = smiField(fields[5]);
    if (temperature !== null) {
      metrics.temperaturesC["core"] = temperature;
    }
    metrics.powerWatts = smiField(fields[6]);
    cards.push(metrics);
  }
  return cards.sort((a, b) => a.index - b.index);
}

/**
 * Parses `rocm-smi --json` output. The top-level keys name the cards ("0",
 * "1", ...) and every entry is parsed, so multi-GPU AMD boxes report fully.
 */
export function parseRocmSmiCards(output: string): GpuMetrics[] {
  const parsed = JSON.parse(output) as Record<string, unknown>;
  const cards: GpuMetrics[] = [];
  for (const [key, rawCard] of Object.entries(parsed)) {
    if (typeof rawCard !== "object" || rawCard === null) {
      continue;
    }
    const keyIndex = Number(key.match(/\d+/)?.[0]);
    const index = Number.isFinite(keyIndex) ? keyIndex : cards.length;
    const metrics = emptyCard(index);
    metrics.source = "rocm-smi";
    metrics.vendor = "amd";

    for (const [rawKey, rawValue] of Object.entries(rawCard as Record<string, unknown>)) {
      const value = asNumber(rawValue);
      if (value === null) {
        continue;
      }
      if (/GPU use \(%\)/.test(rawKey)) {
        metrics.busyPercent = value;
      } else if (/VRAM Total Memory \(B\)/.test(rawKey)) {
        metrics.vramTotalBytes = value;
      } else if (/VRAM Total Used Memory \(B\)/.test(rawKey)) {
        metrics.vramUsedBytes = value;
      } else if (/Temperature/.test(rawKey)) {
        metrics.temperaturesC[rawKey] = value;
      } else if (/Power/.test(rawKey)) {
        metrics.powerWatts = value;
      }
    }

    if (metrics.busyPercent === null && metrics.vramTotalBytes === null) {
      continue;
    }
    cards.push(metrics);
  }
  return cards.sort((a, b) => a.index - b.index);
}

interface CardMeta {
  hwmonDir: string | null;
  model: string | null;
  /** DRM device name (card0, ...); the smi tools do not report it themselves. */
  drmName: string | null;
}

export class GpuSampler {
  private cards: GpuCardInfo[] | null = null;
  private readonly meta = new Map<string, CardMeta>();

  constructor(private readonly config: GpuConfig) {}

  /** Vendor of the highest-priority card, detected once; drives smi fallback cadence. */
  vendor(): GpuVendor | null {
    const primary = pickPrimaryCard(this.resolveCards());
    return primary === null ? null : classifyCard(primary);
  }

  /**
   * Every card the config selects. A configured card_path pins exactly one
   * card (escape hatch for exotic setups); otherwise all detected cards are
   * kept, with integrated graphics only shown when nothing discrete exists.
   */
  private resolveCards(): GpuCardInfo[] {
    if (this.cards !== null) {
      return this.cards;
    }

    let cards: GpuCardInfo[];
    if (this.config.cardPath !== "") {
      const configured = this.config.cardPath.endsWith("/device")
        ? this.config.cardPath
        : path.join(this.config.cardPath, "device");
      cards = this.isUsableCardDir(configured) ? [readCardInfo(configured)!] : [];
    } else {
      let candidates = detectGpuCards();
      if (this.config.expectPciDevice !== null) {
        const matching = candidates.filter((candidate) => candidate.pciDeviceId === this.config.expectPciDevice);
        if (matching.length > 0) {
          candidates = matching;
        }
      }
      const discrete = candidates.filter((candidate) => {
        const vendor = classifyCard(candidate);
        return vendor === "amd" || vendor === "nvidia";
      });
      cards = discrete.length > 0 ? discrete : candidates;
    }

    this.cards = cards;
    return cards;
  }

  /** A configured directory counts when it exposes VRAM nodes or a readable PCI identity. */
  private isUsableCardDir(deviceDir: string): boolean {
    return (
      existsSync(path.join(deviceDir, "mem_info_vram_total")) ||
      readSysfsText(path.join(deviceDir, "device")) !== null
    );
  }

  private metaFor(card: GpuCardInfo): CardMeta {
    const cached = this.meta.get(card.deviceDir);
    if (cached !== undefined) {
      return cached;
    }
    const entry: CardMeta = {
      hwmonDir: this.resolveHwmon(card),
      model: this.describeDevice(card),
      drmName: path.basename(path.dirname(card.deviceDir)),
    };
    this.meta.set(card.deviceDir, entry);
    return entry;
  }

  private resolveHwmon(card: GpuCardInfo): string | null {
    const dirs = hwmonDirsForDevice(card.deviceDir);
    const wanted = HWMON_NAMES[classifyCard(card)];
    return dirs.find((dir) => readHwmonName(dir) === wanted) ?? dirs[0] ?? null;
  }

  private describeDevice(card: GpuCardInfo): string | null {
    const productName = readGpuProductName(card.deviceDir);
    if (productName !== null) {
      return productName;
    }
    return card.pciDeviceId === null ? "unknown GPU" : `GPU ${card.pciDeviceId}`;
  }

  /** The VRAM sysfs nodes exist for amdgpu only; other vendors degrade to their smi tool. */
  private readSysfsCard(card: GpuCardInfo, index: number): GpuMetrics | null {
    if (classifyCard(card) !== "amd") {
      return null;
    }
    const deviceDir = card.deviceDir;

    const busyPercent = readSysfsNumber(path.join(deviceDir, "gpu_busy_percent"));
    const vramTotalBytes = readSysfsNumber(path.join(deviceDir, "mem_info_vram_total"));
    const vramUsedBytes = readSysfsNumber(path.join(deviceDir, "mem_info_vram_used"));
    if (busyPercent === null && vramTotalBytes === null) {
      return null;
    }

    const meta = this.metaFor(card);
    return {
      ...emptyCard(index),
      source: "sysfs",
      drmName: meta.drmName,
      model: meta.model,
      busyPercent,
      vramTotalBytes,
      vramUsedBytes,
      temperaturesC: meta.hwmonDir === null ? {} : readHwmonTemperatures(meta.hwmonDir),
      powerWatts: meta.hwmonDir === null ? null : readHwmonPower(meta.hwmonDir),
    };
  }

  /** Startup identity read: the same path periodic sampling takes, tools included. */
  async readIdentity(): Promise<GpuMetrics[]> {
    return this.read(true);
  }

  /**
   * Reads every selected card. AMD prefers per-card sysfs and falls back to
   * rocm-smi for the cards sysfs cannot answer; NVIDIA always comes from
   * nvidia-smi. Result is sorted by card index.
   */
  async read(useFallback: boolean): Promise<GpuMetrics[]> {
    const cards = this.resolveCards();
    if (cards.length === 0) {
      return [];
    }

    const results: GpuMetrics[] = [];
    let missingAmd = 0;
    cards.forEach((card, position) => {
      if (classifyCard(card) !== "amd") {
        return;
      }
      const metrics = this.readSysfsCard(card, position);
      if (metrics === null) {
        missingAmd += 1;
      } else {
        results.push(metrics);
      }
    });

    if (missingAmd > 0 && useFallback && this.config.rocmSmiFallback) {
      try {
        const output = await runTool("rocm-smi", ROCM_SMI_ARGS);
        const amdCards = cards.filter((card) => classifyCard(card) === "amd");
        for (const metrics of parseRocmSmiCards(output)) {
          const card = amdCards[metrics.index];
          if (card !== undefined) {
            const meta = this.metaFor(card);
            metrics.model = meta.model;
            metrics.drmName = meta.drmName;
          }
          results.push(metrics);
        }
      } catch {
        /* leave the unreadable cards absent */
      }
    }

    const hasNvidia = cards.some((card) => classifyCard(card) === "nvidia");
    if (hasNvidia && useFallback && this.config.nvidiaSmiFallback) {
      try {
        const output = await runTool("nvidia-smi", NVIDIA_SMI_ARGS);
        const nvidiaCards = cards.filter((card) => classifyCard(card) === "nvidia");
        for (const metrics of parseNvidiaSmiRows(output)) {
          const card = nvidiaCards[metrics.index];
          if (card !== undefined) {
            metrics.drmName = this.metaFor(card).drmName;
          }
          results.push(metrics);
        }
      } catch {
        /* leave the unreadable cards absent */
      }
    }

    return results.sort((a, b) => a.index - b.index);
  }
}