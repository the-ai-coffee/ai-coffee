// Browser client for /api/gameday/*. Same contract as quiz/lib/api.js: every
// failure is an ApiError; network failures and timeouts get status 0.

const BASE = "/api/gameday";

export class ApiError extends Error {
  constructor(status, code, extra = {}) {
    super(`${status} ${code}`);
    this.status = status;
    this.code = code;
    Object.assign(this, extra); // e.g. retryInMs on slow_down
  }
}

// An agent reply waits for the LLM: the server's 28 s budget plus blob I/O.
export const MESSAGE_TIMEOUT_MS = 36000;
export const DEFAULT_TIMEOUT_MS = 10000;

async function request(path, { method = "GET", body, key, timeout = DEFAULT_TIMEOUT_MS } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (key) headers.authorization = `Bearer ${key}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    let res;
    try {
      res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal });
    } catch {
      throw new ApiError(0, controller.signal.aborted ? "timeout" : "network");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const { error, ...extra } = data;
      throw new ApiError(res.status, error ?? "network", extra);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

const qs = (g, params = {}) => {
  const parts = [`g=${encodeURIComponent(g)}`];
  for (const [k, v] of Object.entries(params)) if (v) parts.push(`${k}=${encodeURIComponent(v)}`);
  return `?${parts.join("&")}`;
};

export const api = {
  game: (g) => request(`/game${qs(g)}`),
  join: (g, prenom) => request(`/join${qs(g)}`, { method: "POST", body: { prenom } }),
  teamState: (g, pid, since) => request(`/team-state${qs(g, { pid, since })}`),
  // clientId: echoed on the stored question, so the sender's local bubble can be matched
  message: (g, pid, agent, text, intro = false, clientId) =>
    request(`/message${qs(g)}`, { method: "POST", body: { pid, agent, text, intro, ...(clientId ? { clientId } : {}) }, timeout: MESSAGE_TIMEOUT_MS }),
  answer: (g, pid, stepId, value) => request(`/answer${qs(g)}`, { method: "POST", body: { pid, stepId, value } }),
  advance: (g, pid, chapter) => request(`/advance${qs(g)}`, { method: "POST", body: { pid, chapter } }),
  hint: (g, pid, stepId) => request(`/hint${qs(g)}`, { method: "POST", body: { pid, stepId } }),
  screenState: (g) => request(`/screen-state${qs(g)}`),
  hostState: (g, key, conversation = {}) => request(`/host-state${qs(g, conversation)}`, { key }),
  host: (g, key, action, extra = {}) => request(`/host${qs(g)}`, { method: "POST", key, body: { action, ...extra } }),
  exportGame: (g, key) => request(`/export${qs(g)}`, { key }),
};
