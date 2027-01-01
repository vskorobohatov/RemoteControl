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
 * Field order: name, utilization %, VRAM used MiB, VRAM total MiB, temperature °C, power W.
 */
const NVIDIA_SMI_QUERY = "name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw";
const NVIDIA_SMI_ARGS = ["--query-gpu", NVIDIA_SMI_QUERY, "--format=csv,noheader,nounits"];

/** hwmon directory names the kernel gives each vendor's sensor group; "" never matches. */
const HWMON_NAMES: Record<GpuVendor, string> = {
  amd: "amdgpu",
  nvidia: "nvidia",
  intel: "intel",
  unknown: "",
};

const emptyMetrics = (): GpuMetrics => ({
  present: false,
  source: "none",
  vendor: null,
  model: null,
  busyPercent: null,
  vramTotalBytes: null,
  vramUsedBytes: null,
  temperaturesC: {},
  powerWatts: null,
});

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

/**
 * Parses one `nvidia-smi --format=csv,noheader,nounits` row. Memory arrives in MiB,
 * temperature in °C, power in watts. With several cards the first row wins - detection
 * already narrowed the machine to one card.
 */
export function parseNvidiaSmiOutput(output: string): GpuMetrics | null {
  const row = output
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (row === undefined) {
    return null;
  }
  const fields = row.split(",").map((field) => field.trim());
  if (fields.length < 6) {
    return null;
  }

  const busyPercent = smiField(fields[1]);
  const vramUsedMiB = smiField(fields[2]);
  const vramTotalMiB = smiField(fields[3]);
  if (busyPercent === null && vramTotalMiB === null) {
    return null;
  }

  const metrics = emptyMetrics();
  const name = fields[0]!;
  metrics.present = true;
  metrics.source = "nvidia-smi";
  metrics.vendor = "nvidia";
  metrics.model = name === "[Not Supported]" || name === "N/A" ? null : name;
  metrics.busyPercent = busyPercent;
  metrics.vramUsedBytes = vramUsedMiB === null ? null : vramUsedMiB * 1_048_576;
  metrics.vramTotalBytes = vramTotalMiB === null ? null : vramTotalMiB * 1_048_576;
  const temperature = smiField(fields[4]);
  if (temperature !== null) {
    metrics.temperaturesC["core"] = temperature;
  }
  metrics.powerWatts = smiField(fields[5]);
  return metrics;
}

export class GpuSampler {
  private card: GpuCardInfo | null | undefined;
  private hwmonDir: string | null | undefined;
  private model: string | null | undefined;

  constructor(private readonly config: GpuConfig) {}

  /** Vendor of the primary card, detected once from the DRM device tree. */
  vendor(): GpuVendor | null {
    const card = this.resolveCard();
    return card === null ? null : classifyCard(card);
  }

  private resolveCard(): GpuCardInfo | null {
    if (this.card !== undefined) {
      return this.card;
    }

    let card: GpuCardInfo | null = null;
    if (this.config.cardPath !== "") {
      const configured = this.config.cardPath.endsWith("/device")
        ? this.config.cardPath
        : path.join(this.config.cardPath, "device");
      if (this.isUsableCardDir(configured)) {
        card = readCardInfo(configured);
      }
    } else {
      let candidates = detectGpuCards();
      if (this.config.expectPciDevice !== null) {
        const matching = candidates.filter((candidate) => candidate.pciDeviceId === this.config.expectPciDevice);
        if (matching.length > 0) {
          candidates = matching;
        }
      }
      card = pickPrimaryCard(candidates);
    }

    this.card = card;
    this.hwmonDir = card === null ? null : this.resolveHwmon(card);
    this.model = card === null ? null : this.describeDevice(card);
    return card;
  }

  /** A configured directory counts when it exposes VRAM nodes or a readable PCI identity. */
  private isUsableCardDir(deviceDir: string): boolean {
    return (
      existsSync(path.join(deviceDir, "mem_info_vram_total")) ||
      readSysfsText(path.join(deviceDir, "device")) !== null
    );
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
  readSysfs(): GpuMetrics | null {
    const card = this.resolveCard();
    if (card === null || classifyCard(card) !== "amd") {
      return null;
    }
    const deviceDir = card.deviceDir;

    const busyPercent = readSysfsNumber(path.join(deviceDir, "gpu_busy_percent"));
    const vramTotalBytes = readSysfsNumber(path.join(deviceDir, "mem_info_vram_total"));
    const vramUsedBytes = readSysfsNumber(path.join(deviceDir, "mem_info_vram_used"));
    if (busyPercent === null && vramTotalBytes === null) {
      return null;
    }

    const hwmonDir = this.hwmonDir ?? null;
    return {
      present: true,
      source: "sysfs",
      vendor: "amd",
      model: this.model ?? null,
      busyPercent,
      vramTotalBytes,
      vramUsedBytes,
      temperaturesC: hwmonDir === null ? {} : readHwmonTemperatures(hwmonDir),
      powerWatts: hwmonDir === null ? null : readHwmonPower(hwmonDir),
    };
  }

  async readRocmSmi(): Promise<GpuMetrics | null> {
    try {
      const output = await runTool("rocm-smi", ROCM_SMI_ARGS);
      const parsed = JSON.parse(output) as Record<string, Record<string, unknown>>;
      const card = Object.values(parsed).find((entry) => typeof entry === "object" && entry !== null);
      if (!card) {
        return null;
      }

      const metrics = emptyMetrics();
      for (const [key, rawValue] of Object.entries(card)) {
        const value = asNumber(rawValue);
        if (value === null) {
          continue;
        }
        if (/GPU use \(%\)/.test(key)) {
          metrics.busyPercent = value;
        } else if (/VRAM Total Memory \(B\)/.test(key)) {
          metrics.vramTotalBytes = value;
        } else if (/VRAM Total Used Memory \(B\)/.test(key)) {
          metrics.vramUsedBytes = value;
        } else if (/Temperature/.test(key)) {
          metrics.temperaturesC[key] = value;
        } else if (/Power/.test(key)) {
          metrics.powerWatts = value;
        }
      }

      if (metrics.busyPercent === null && metrics.vramTotalBytes === null) {
        return null;
      }

      metrics.present = true;
      metrics.source = "rocm-smi";
      metrics.vendor = "amd";
      metrics.model = this.model ?? null;
      return metrics;
    } catch {
      return null;
    }
  }

  async readNvidiaSmi(): Promise<GpuMetrics | null> {
    try {
      const output = await runTool("nvidia-smi", NVIDIA_SMI_ARGS);
      return parseNvidiaSmiOutput(output);
    } catch {
      return null;
    }
  }

  /** Startup identity read: sysfs when available, otherwise whichever vendor tool answers. */
  async readIdentity(): Promise<GpuMetrics> {
    const sysfs = this.readSysfs();
    if (sysfs !== null) {
      return sysfs;
    }
    const vendor = this.vendor();
    const fromSmi = vendor === "nvidia" ? await this.readNvidiaSmi() : await this.readRocmSmi();
    return fromSmi ?? emptyMetrics();
  }

  async read(useFallback: boolean): Promise<GpuMetrics> {
    const vendor = this.vendor();
    if (vendor === "amd") {
      const sysfs = this.readSysfs();
      if (sysfs !== null) {
        return sysfs;
      }
      if (useFallback && this.config.rocmSmiFallback) {
        const fromRocm = await this.readRocmSmi();
        if (fromRocm !== null) {
          return fromRocm;
        }
      }
      return emptyMetrics();
    }
    if (vendor === "nvidia" && useFallback && this.config.nvidiaSmiFallback) {
      const fromNvidia = await this.readNvidiaSmi();
      if (fromNvidia !== null) {
        return fromNvidia;
      }
    }
    return emptyMetrics();
  }
}