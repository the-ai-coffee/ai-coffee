// Chat rendering. Player and LLM text only ever reaches the page through
// textContent on elements built with createElement: never innerHTML.

const el = (doc, tag, className, text) => {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const timeOf = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
};

/** A server-rendered table ({ label?, columns, rows, total }) as a <table>. */
export function tableNode(table, doc = document) {
  const node = el(doc, "table", "msg__table");
  const shown = table.rows.length;
  const cut = table.total > shown;
  const caption = node.createCaption();
  caption.textContent = cut
    ? `${shown} ligne${shown > 1 ? "s" : ""} sur ${table.total} · demandez à l’agent de filtrer ou de trier`
    : (table.label ?? "");
  const head = el(doc, "thead");
  const headRow = el(doc, "tr");
  for (const c of table.columns) {
    const th = el(doc, "th", "", String(c));
    th.setAttribute("scope", "col");
    headRow.append(th);
  }
  head.append(headRow);
  const body = el(doc, "tbody");
  for (const row of table.rows) {
    const tr = el(doc, "tr");
    for (const cell of row) tr.append(el(doc, "td", "", String(cell)));
    body.append(tr);
  }
  node.append(head, body);
  return node;
}

/**
 * One chat bubble. `names` maps agent ids to display names.
 * Kinds: user (a player), agent / fallback (the agent), hint (the hosts).
 */
export function messageNode(message, doc = document, names = {}) {
  const kind = message.kind === "fallback" ? "agent" : message.kind;
  const node = el(doc, "article", `msg msg--${kind}`);
  const author =
    kind === "user" ? (message.by ?? "?") : kind === "hint" ? (message.by ?? "Animateurs") : (names[message.agent] ?? message.agent);
  const header = el(doc, "header", "msg__head");
  header.append(el(doc, "span", "msg__author", author), el(doc, "time", "msg__time", timeOf(message.at)));
  node.append(header, el(doc, "p", "msg__text", message.text ?? ""));
  if (message.table) node.append(tableNode(message.table, doc));
  return node;
}
