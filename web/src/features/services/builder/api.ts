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
