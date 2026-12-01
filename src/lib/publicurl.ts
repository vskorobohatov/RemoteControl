/**
 * Public address a service is reachable at: the origin of `server.public_url` plus the service id,
 * which is the layout the nginx template routes (`location /<id>/`). Returns `null` when no usable
 * public URL is configured, so a card simply shows no link.
 */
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

  return `${origin.replace(/\/+$/, "")}/${id}`;
}
