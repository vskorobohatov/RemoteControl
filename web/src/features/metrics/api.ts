import type { MetricsSnapshot } from "@server/types";
import { request } from "@shared/api/client";

export const HISTORY_WINDOWS_MINUTES = [1, 5, 15, 30, 60] as const;
export type HistoryWindowMinutes = (typeof HISTORY_WINDOWS_MINUTES)[number];

export interface HistoryResponse {
  windowMinutes: number;
  sampleIntervalMs: number;
  points: MetricsSnapshot[];
}

export function fetchHistory(windowMinutes: number): Promise<HistoryResponse> {
  return request<HistoryResponse>(`/api/metrics/history?window=${windowMinutes}`);
}
