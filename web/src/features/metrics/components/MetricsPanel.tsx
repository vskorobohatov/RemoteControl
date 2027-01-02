import { EmptyState } from "@shared/ui/Actions";
import { classnames } from "@shared/ui/controls";
import { Facts, type Fact } from "@shared/ui/Facts";
import { Panel, PanelHeader } from "@shared/ui/Panel";
import { formatBytes, formatClock, formatLoad, formatNumber, formatPercent } from "@shared/lib/format";
import { CoreTiles } from "./CoreTiles";
import { Gauge } from "./Gauge";
import { Sparkline } from "./Sparkline";
import styles from "./MetricsPanel.module.scss";
import type { CpuSocketMetrics, GpuMetrics, MetricsSnapshot } from "@server/types";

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

  if (latest === undefined) {
    return (
      <Panel animate={animate}>
        <PanelHeader title="Telemetry" />
        <EmptyState variant="inline">waiting for the first sample…</EmptyState>
      </Panel>
    );
  }

  const { cpu, memory, gpus } = latest;
  const multiSocket = cpu.sockets.length > 1;

  return (
    <div className={classnames(styles.stack, layout === "grid" && styles.stackGrid)}>
      <Panel animate={animate}>
        <PanelHeader title="CPU" meta={formatClock(latest.t)} />
        <Readout value={formatPercent(cpu.totalPercent)} unit="total load" tone="primary" />
        <Sparkline values={cpuSeries} ceiling={100} tone="primary" />
        {multiSocket ? (
          <Facts
            items={[
              { label: "load 1/5/15", value: formatLoad(cpu.loadAvg) },
              { label: "sockets", value: String(cpu.sockets.length) },
            ]}
          />
        ) : (
          <>
            <CoreTiles values={cpu.perCorePercent} />
            <Facts
              items={[
                { label: "load 1/5/15", value: formatLoad(cpu.loadAvg) },
                {
                  label: "core temp",
                  value:
                    cpu.sockets[0]?.temperatureC == null
                      ? "—"
                      : `${cpu.sockets[0].temperatureC.toFixed(1)} °C`,
                },
              ]}
            />
          </>
        )}
      </Panel>

      {multiSocket &&
        cpu.sockets.map((socket) => (
          <SocketPanel key={socket.id} socket={socket} series={series} animate={animate} />
        ))}

      <Panel animate={animate}>
        <PanelHeader title="Memory" meta={`${formatBytes(memory.availableBytes)} free`} />
        <Gauge label="RAM" used={memory.usedBytes} total={memory.totalBytes} format={formatBytes} />
        <Gauge label="Swap" used={memory.swapUsedBytes} total={memory.swapTotalBytes} format={formatBytes} />
      </Panel>

      {gpus.map((gpu) => (
        <GpuPanel key={gpu.index} gpu={gpu} series={series} animate={animate} />
      ))}
    </div>
  );
}

/** One socket: its own load line, core tiles and package temperature. */
function SocketPanel({
  socket,
  series,
  animate,
}: {
  socket: CpuSocketMetrics;
  series: MetricsSnapshot[];
  animate?: boolean;
}) {
  const loadSeries = series.map((point) => {
    const entry = point.cpu.sockets.find((candidate) => candidate.id === socket.id);
    return entry?.totalPercent ?? 0;
  });
  const latest = series.at(-1);
  const coreValues = latest === undefined ? [] : latest.cpu.perCorePercent.slice(socket.coreStart, socket.coreEnd);

  return (
    <Panel animate={animate}>
      <PanelHeader title={`socket ${socket.id}`} meta={`${socket.logicalCores} threads`} />
      <Readout value={formatPercent(socket.totalPercent)} unit="load" tone="primary" />
      <Sparkline values={loadSeries} ceiling={100} tone="primary" />
      <CoreTiles values={coreValues} />
      <Facts
        items={[
          {
            label: "temp",
            value: socket.temperatureC === null ? "—" : `${socket.temperatureC.toFixed(1)} °C`,
          },
        ]}
      />
    </Panel>
  );
}

/** One card: busy line, VRAM gauge and this card's own sensors. */
function GpuPanel({ gpu, series, animate }: { gpu: GpuMetrics; series: MetricsSnapshot[]; animate?: boolean }) {
  const busySeries = series.map((point) => {
    const card = point.gpus.find((entry) => entry.index === gpu.index);
    return card?.busyPercent ?? 0;
  });

  return (
    <Panel animate={animate}>
      <PanelHeader title={`gpu ${gpu.index}`} meta={gpu.model ?? gpu.drmName ?? gpu.source} />
      <Readout value={formatPercent(gpu.busyPercent)} unit="busy" tone="accent" />
      <Sparkline values={busySeries} ceiling={100} tone="accent" />
      <Gauge label="VRAM" used={gpu.vramUsedBytes} total={gpu.vramTotalBytes} format={formatBytes} />
      <Facts
        items={[
          { label: "power", value: gpu.powerWatts === null ? "—" : `${formatNumber(gpu.powerWatts, 1)} W` },
          ...temperatureFacts(gpu.temperaturesC),
        ]}
      />
    </Panel>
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
