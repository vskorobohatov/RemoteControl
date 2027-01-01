import { EmptyState } from "@shared/ui/Actions";
import { classnames } from "@shared/ui/controls";
import { Facts, type Fact } from "@shared/ui/Facts";
import { Panel, PanelHeader } from "@shared/ui/Panel";
import { formatBytes, formatClock, formatLoad, formatNumber, formatPercent } from "@shared/lib/format";
import { CoreBars } from "./CoreBars";
import { Gauge } from "./Gauge";
import { Sparkline } from "./Sparkline";
import styles from "./MetricsPanel.module.scss";
import type { MetricsSnapshot } from "@server/types";

interface MetricsPanelProps {
  series: MetricsSnapshot[];
  /* "grid" lays the panels side by side for the dedicated Monitor page; "stack" keeps
     them in one narrow column. */
  layout?: "stack" | "grid";
  animate?: boolean;
}

export function MetricsPanel({ series, layout = "stack", animate }: MetricsPanelProps) {
  const latest = series.at(-1);
  const cpuSeries = series.map((point) => point.cpu.totalPercent);
  const gpuSeries = series.map((point) => point.gpu.busyPercent ?? 0);

  if (latest === undefined) {
    return (
      <Panel animate={animate}>
        <PanelHeader title="Telemetry" />
        <EmptyState variant="inline">waiting for the first sample…</EmptyState>
      </Panel>
    );
  }

  const { cpu, memory, gpu } = latest;
  /* A machine with no GPU metrics shows no GPU panel at all - CPU-only work gets a
     clean two-panel layout instead of an empty card. */
  const showGpu = gpu.present;

  return (
    <div
      className={classnames(
        styles.stack,
        layout === "grid" && styles.stackGrid,
        layout === "grid" && !showGpu && styles.stackGridNoGpu,
      )}
    >
      <Panel animate={animate}>
        <PanelHeader title="CPU" meta={formatClock(latest.t)} />
        <Readout value={formatPercent(cpu.totalPercent)} unit="total load" tone="primary" />
        <Sparkline values={cpuSeries} ceiling={100} tone="primary" />
        <CoreBars values={cpu.perCorePercent} />
        <Facts
          items={[
            { label: "load 1/5/15", value: formatLoad(cpu.loadAvg) },
            { label: "core temp", value: cpu.temperatureC === null ? "—" : `${cpu.temperatureC.toFixed(1)} °C` },
          ]}
        />
      </Panel>

      <Panel animate={animate}>
        <PanelHeader title="Memory" meta={`${formatBytes(memory.availableBytes)} free`} />
        <Gauge label="RAM" used={memory.usedBytes} total={memory.totalBytes} format={formatBytes} />
        <Gauge label="Swap" used={memory.swapUsedBytes} total={memory.swapTotalBytes} format={formatBytes} />
      </Panel>

      {showGpu && (
        <Panel animate={animate}>
          <PanelHeader title="GPU" meta={gpu.model ?? gpu.source} />
          <Readout value={formatPercent(gpu.busyPercent)} unit="busy" tone="accent" />
          <Sparkline values={gpuSeries} ceiling={100} tone="accent" />
          <Gauge label="VRAM" used={gpu.vramUsedBytes} total={gpu.vramTotalBytes} format={formatBytes} />
          <Facts
            items={[
              { label: "power", value: gpu.powerWatts === null ? "—" : `${formatNumber(gpu.powerWatts, 1)} W` },
              ...temperatureFacts(gpu.temperaturesC),
            ]}
          />
        </Panel>
      )}
    </div>
  );
}

function Readout({ value, unit, tone }: { value: string; unit: string; tone: "primary" | "accent" }) {
  return (
    <div className={styles.readout}>
      <span className={classnames(styles.readoutValue, tone === "accent" ? styles.readoutAccent : styles.readoutPrimary)}>
        {value}
      </span>
      <span className={styles.readoutUnit}>{unit}</span>
    </div>
  );
}

/** One fact per hwmon sensor (edge, junction, mem, ...), in driver order. */
function temperatureFacts(temps: Record<string, number>): Fact[] {
  const entries = Object.entries(temps);
  if (entries.length === 0) {
    return [{ label: "temps", value: "—" }];
  }
  return entries.map(([label, value]) => ({
    label: shortTempLabel(label),
    value: `${value.toFixed(1)} °C`,
  }));
}

/** rocm-smi reports verbose keys like "GPU Junction Temperature (°C)"; hwmon labels are already short. */
function shortTempLabel(label: string): string {
  return label
    .replace(/^GPU\s+/i, "")
    .replace(/\s*\(°C\)$/i, "")
    .trim()
    .toLowerCase();
}
