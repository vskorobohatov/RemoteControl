/**
 * Public address a service is reachable at: the origin of `server.public_url`, the shared `/apps`
 * prefix and the service id. The prefix keeps the dashboard's own routes (`/`, `/monitor`, ...) from
 * ever colliding with a service id, and it is the layout the nginx template routes
 * (`location /apps/<id>/`). Returns `null` when no usable public URL is configured, so a card simply
 * shows no link.
 */
export const SERVICE_PATH_PREFIX = "apps";

export function serviceAccessLink(publicUrl: string | null, id: string): string | null {
  if (publicUrl === null) {
    return null;
  }

  const trimmed = publicUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let origin: string;
  try {
    origin = new URL(trimmed).origin;
  } catch {
    return null;
  }

  /* Non-http origins (file:, blob:, ...) report "null" and are useless as an access link. */
  if (origin === "null" || origin.length === 0) {
    return null;
  }

  return `${origin.replace(/\/+$/, "")}/${SERVICE_PATH_PREFIX}/${id}`;
}
