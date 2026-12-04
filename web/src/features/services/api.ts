import type { LogPage, ServiceActionResponse, ServiceKeysResponse, ServiceState } from "@server/types";
import { json, request } from "@shared/api/client";

export interface ServicesResponse {
  services: ServiceState[];
}

export function fetchServices(): Promise<ServicesResponse> {
  return request<ServicesResponse>("/api/services");
}

/* `values` names a value for each field the service declares; omitting one lets the server
   reuse the value of the last start, then the configured default. */
export function startService(id: string, values: Record<string, string>): Promise<ServiceActionResponse> {
  return request<ServiceActionResponse>(
    `/api/services/${encodeURIComponent(id)}/start`,
    json("POST", Object.keys(values).length === 0 ? {} : { values }),
  );
}

export function stopService(id: string): Promise<ServiceActionResponse> {
  return request<ServiceActionResponse>(`/api/services/${encodeURIComponent(id)}/stop`, { method: "POST" });
}

/* Keeps the chosen values of the non-secret fields for the next start, without starting. */
export function putServiceOptions(id: string, values: Record<string, string>): Promise<ServiceActionResponse> {
  return request<ServiceActionResponse>(`/api/services/${encodeURIComponent(id)}/options`, json("POST", { values }));
}

/* Writes (or with an empty value, clears) one declared secret without starting anything.
   A running service keeps the environment it was spawned with; the next start reads this. */
export function putServiceSecret(id: string, fieldKey: string, value: string): Promise<ServiceActionResponse> {
  return request<ServiceActionResponse>(`/api/services/${encodeURIComponent(id)}/secret`, json("PUT", { fieldKey, value }));
}

export function fetchLog(id: string, bytes: number): Promise<LogPage> {
  return request<LogPage>(`/api/services/${encodeURIComponent(id)}/log?bytes=${bytes}`);
}

/* The secrets this server remembers, one per declared secret field that a previous start
   filled: the card prefills its inputs with them so an operator does not paste the same value again. */
export function fetchKeys(): Promise<ServiceKeysResponse> {
  return request<ServiceKeysResponse>("/api/keys");
}
