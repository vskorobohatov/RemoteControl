import { listHwmonByName, readHwmonTemperatures } from "../lib/sysfs.js";
import {
  parseCpuTopology,
  parseLoadAvg,
  parseProcStat,
  readProcCpuinfo,
  readProcLoadAvg,
  readProcStat,
  usagePercent,
  type CpuSocketTopology,
  type CpuStatSnapshot,
} from "../lib/procfs.js";
import type { MetricsConfig } from "../config.js";
import type { CpuMetrics, CpuSocketMetrics } from "../types.js";

interface SocketRange {
  id: number;
  /** Half-open [start, end) range of indices into the per-core arrays. */
  start: number;
  end: number;
}

export class CpuSampler {
  private previous: CpuStatSnapshot | null = null;
  private topology: CpuSocketTopology[] | null = null;

  constructor(private readonly config: MetricsConfig["cpu"]) {}

  /** The physical-id map never changes at runtime; parse it once. */
  private resolveTopology(): CpuSocketTopology[] {
    if (this.topology === null) {
      try {
        this.topology = parseCpuTopology(readProcCpuinfo());
      } catch {
        this.topology = [];
      }
    }
    return this.topology;
  }

  /**
   * Contiguous core ranges per socket. Sockets without a topology entry (ARM,
   * unreadable cpuinfo) collapse into one range covering every core.
   */
  private socketRanges(coreCount: number): SocketRange[] {
    const topology = this.resolveTopology();
    if (topology.length === 0) {
      return coreCount > 0 ? [{ id: 0, start: 0, end: coreCount }] : [];
    }
    let start = 0;
    return topology.map((socket) => {
      const end = Math.max(start, Math.min(coreCount, start + socket.logicalCores));
      const range: SocketRange = { id: socket.id, start, end };
      start = end;
      return range;
    });
  }

  /** Tick-weighted utilisation of one core range between two /proc/stat samples. */
  private socketPercent(
    previous: CpuStatSnapshot | null,
    current: CpuStatSnapshot,
    range: SocketRange,
  ): number {
    if (previous === null || previous.perCore.length !== current.perCore.length) {
      return 0;
    }
    let busy = 0;
    let total = 0;
    for (let index = range.start; index < range.end; index += 1) {
      busy += current.perCore[index]!.busy - previous.perCore[index]!.busy;
      total += current.perCore[index]!.total - previous.perCore[index]!.total;
    }
    if (total <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(100, (busy / total) * 100));
  }

  /**
   * One package temperature per socket. Sensors are matched to sockets by
   * enumeration order - the kernel gives no explicit socket binding for
   * k10temp/coretemp - so a machine with fewer sensors than sockets reports
   * null for the rest.
   */
  private readSocketTemperatures(socketCount: number): (number | null)[] {
    const labels = [this.config.hwmonLabel, "k10temp", "coretemp"].filter(
      (label, index, all) => label !== "" && all.indexOf(label) === index,
    );
    let dirs: string[] = [];
    for (const label of labels) {
      dirs = listHwmonByName(label);
      if (dirs.length > 0) {
        break;
      }
    }
    return Array.from({ length: socketCount }, (_unused, socketIndex) => {
      const dir = dirs[socketIndex];
      return dir === undefined ? null : packageTemperature(dir);
    });
  }

  read(): CpuMetrics {
    const current = parseProcStat(readProcStat());
    const previous = this.previous;
    this.previous = current;

    const totalPercent = previous === null ? 0 : usagePercent(previous.aggregate, current.aggregate);
    const perCorePercent =
      previous === null || previous.perCore.length !== current.perCore.length
        ? current.perCore.map(() => 0)
        : current.perCore.map((core, index) => usagePercent(previous.perCore[index]!, core));

    const ranges = this.socketRanges(current.perCore.length);
    const temperatures = this.readSocketTemperatures(ranges.length);
    const sockets: CpuSocketMetrics[] = ranges.map((range, socketIndex) => ({
      id: range.id,
      logicalCores: range.end - range.start,
      coreStart: range.start,
      coreEnd: range.end,
      totalPercent: round1(this.socketPercent(previous, current, range)),
      temperatureC: temperatures[socketIndex] ?? null,
    }));

    return {
      totalPercent: round1(totalPercent),
      perCorePercent: perCorePercent.map((value) => round1(value)),
      sockets,
      loadAvg: parseLoadAvg(readProcLoadAvg()),
    };
  }
}

/** Preferred package sensor first (Tctl/Tdie), otherwise the hottest reading. */
function packageTemperature(dir: string): number | null {
  const temperatures = readHwmonTemperatures(dir);
  const preferred = temperatures["Tctl"] ?? temperatures["Tdie"];
  if (preferred !== undefined) {
    return preferred;
  }
  const values = Object.values(temperatures);
  if (values.length === 0) {
    return null;
  }
  return Math.max(...values);
}

const round1 = (value: number): number => Math.round(value * 10) / 10;
