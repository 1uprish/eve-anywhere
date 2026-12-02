// Where the pairing key can arrive. Clients differ, so the key has four
// carriers; one resolver, fail closed. Nothing else in the face reads auth.

const BEARER = /^Bearer\s+(.+)$/i

/** `/x/<key>/...` — the form browser connectors can carry (no header field). */
function pathKey(pathname) {
  const match = String(pathname || "").match(/^\/x\/([^/]+)(?:\/|$)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function extractKey({ url = "", authorization = "", query = {} }) {
  const [pathname, search = ""] = String(url).split("?");
  const fromPath = pathKey(pathname);
  if (fromPath) return fromPath;

  const match = String(authorization || "").match(BEARER);
  if (match) return match[1].trim();

  const params = new URLSearchParams(search);
  const fromQuery = query.k || query.key || params.get("k") || params.get("key");
  return typeof fromQuery === "string" && fromQuery.trim() ? fromQuery.trim() : null;
}
