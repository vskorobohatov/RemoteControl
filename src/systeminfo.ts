import os from "node:os";
import { parseCpuModel, parseCpuTopology, readProcCpuinfo, readUptimeSeconds } from "./lib/procfs.js";
import { GpuSampler } from "./metrics/gpu.js";
import { readMemoryMetrics } from "./metrics/memory.js";
import type { SystemInfo } from "./types.js";

export async function collectSystemInfo(
  gpuSampler: GpuSampler,
  appVersion: string,
  startedAt: number,
): Promise<SystemInfo> {
  const gpus = await gpuSampler.readIdentity();
  let cpuinfo = "";
  try {
    cpuinfo = readProcCpuinfo();
  } catch {
    cpuinfo = "";
  }
  const socketCount = parseCpuTopology(cpuinfo).length;

  return {
    hostname: os.hostname(),
    kernel: os.release(),
    arch: `${os.arch()}-${os.platform()}`,
    appVersion,
    startedAt,
    uptimeSeconds: readUptimeSeconds(),
    cpuModel: parseCpuModel(cpuinfo),
    logicalCores: os.cpus().length,
    cpuSocketCount: socketCount > 0 ? socketCount : 1,
    memoryTotalBytes: readMemoryMetrics().totalBytes,
    gpus: gpus.map((gpu) => ({ model: gpu.model, vramTotalBytes: gpu.vramTotalBytes })),
  };
}
