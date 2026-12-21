// A minimal DOM for rendering tests: just enough of document/Element to
// build nodes, plus a counter that fails the test if innerHTML is ever set.
export function fakeDocument() {
  const doc = { innerHTMLWrites: 0 };
  class El {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.attributes = {};
      this.className = "";
      this._text = "";
      this.caption = null;
    }
    get textContent() {
      return this._text + this.children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this._text = String(v);
      this.children = [];
    }
    set innerHTML(_) {
      doc.innerHTMLWrites++;
    }
    append(...nodes) {
      for (const n of nodes) this.children.push(typeof n === "string" ? Object.assign(new El("#text"), { _text: n }) : n);
    }
    appendChild(n) {
      this.append(n);
      return n;
    }
    setAttribute(k, v) {
      this.attributes[k] = String(v);
    }
    createCaption() {
      this.caption = new El("caption");
      this.children.unshift(this.caption);
      return this.caption;
    }
    querySelectorAll(tag) {
      const out = [];
      const walk = (n) => n.children.forEach((c) => (c.tagName === tag.toUpperCase() && out.push(c), walk(c)));
      walk(this);
      return out;
    }
  }
  doc.createElement = (tag) => new El(tag);
  return doc;
}
