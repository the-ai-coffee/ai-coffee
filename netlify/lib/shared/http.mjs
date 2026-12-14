import { createHash, timingSafeEqual } from "node:crypto";

// HTTP plumbing shared by the quiz and GameDay APIs.

export class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

// Parses a JSON object body; anything else is a 400 invalid_json.
export async function readBody(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    throw new HttpError(400, "invalid_json");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "invalid_json");
  return body;
}

// Compare digests so the comparison is constant-time whatever the lengths.
export function sameSecret(given, expected) {
  const digest = (v) => createHash("sha256").update(String(v)).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

// Checks `Authorization: Bearer <key>` against the configured key.
export function requireBearer(req, key) {
  if (!key) throw new HttpError(503, "host_key_not_configured");
  const header = req.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!given || !sameSecret(given, key)) throw new HttpError(401, "unauthorized");
}
