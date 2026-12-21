// Team chat state, one conversation per agent, kept apart from the DOM so it
// can be tested. A player's question shows at once as a local bubble; the
// server echoes the clientId the browser sent with it, so whichever copy of
// the stored question arrives first (the message route's answer or a poll
// made while the agent is still writing) takes the local bubble's place
// instead of showing beside it.

/** A random id for one sent question. */
export function newClientId(cryptoApi = globalThis.crypto) {
  if (typeof cryptoApi?.randomUUID === "function") return cryptoApi.randomUUID();
  // randomUUID needs a secure context; getRandomValues does not
  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === "function") cryptoApi.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function createConversations() {
  const byAgent = new Map(); // agent → Map(id → message)
  const pending = new Map(); // clientId → { agent, id } of its local bubble

  const conv = (agent) => {
    let c = byAgent.get(agent);
    if (!c) byAgent.set(agent, (c = new Map()));
    return c;
  };

  /** Removes a local bubble; returns its id, or null when it was already gone. */
  const dropPending = (clientId) => {
    const local = pending.get(clientId);
    if (!local) return null;
    pending.delete(clientId);
    return byAgent.get(local.agent)?.delete(local.id) ? local.id : null;
  };

  return {
    /** The agent's messages, in id order. */
    list(agent) {
      return [...(byAgent.get(agent)?.values() ?? [])].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
    },
    size(agent) {
      return byAgent.get(agent)?.size ?? 0;
    },
    clear() {
      byAgent.clear();
      pending.clear();
    },
    /** Shows the player's question before the server stores it. */
    addPending(message, clientId) {
      conv(message.agent).set(message.id, message);
      pending.set(clientId, { agent: message.agent, id: message.id });
    },
    dropPending,
    /**
     * Adds server messages. `added` lists the agent of each message not seen
     * before (for unread counts), except the player's own questions;
     * `dropped` the local bubbles those questions replaced.
     */
    absorb(messages) {
      const added = [];
      const dropped = [];
      for (const m of messages) {
        const own = m.clientId ? pending.has(m.clientId) : false;
        if (own) {
          const id = dropPending(m.clientId);
          if (id) dropped.push(id);
        }
        const c = conv(m.agent);
        if (!c.has(m.id) && !own) added.push(m.agent);
        c.set(m.id, m);
      }
      return { added, dropped };
    },
  };
}
