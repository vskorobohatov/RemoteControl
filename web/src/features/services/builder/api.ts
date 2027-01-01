import type { StoredDefinition } from "./draft";
import { json, request } from "@shared/api/client";

export function validateDraftOnServer(draft: unknown): Promise<{ service: StoredDefinition }> {
  return request<{ service: StoredDefinition }>("/api/services/draft", json("POST", draft));
}

export function fetchDefinition(id: string): Promise<StoredDefinition> {
  return request<StoredDefinition>(`/api/services/definition/${encodeURIComponent(id)}`);
}

export function saveDefinition(id: string, draft: unknown): Promise<{ message: string }> {
  return request<{ message: string }>(`/api/services/definition/${encodeURIComponent(id)}`, json("PUT", draft));
}

/* The stored definition as the YAML the file on disk holds, for carrying it to another host. */
export function exportDefinition(id: string): Promise<{ yaml: string }> {
  return request<{ yaml: string }>(`/api/services/definition/${encodeURIComponent(id)}/export`);
}

/* A YAML file parsed and checked with the boot schema; the form takes the definition from here. */
export function importConfig(yaml: string): Promise<{ service: StoredDefinition }> {
  return request<{ service: StoredDefinition }>("/api/services/import", json("POST", { yaml }));
}
