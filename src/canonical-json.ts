/**
 * JSON with object keys sorted at every depth, so two values that differ only
 * in key order serialise identically. Arrays keep their order, because order
 * is part of an array's meaning.
 *
 * The walk keeps its own stack instead of recursing, because capabilities
 * nested thousands deep still fit under the 8 KiB cap, and a recursive walk
 * (or JSON.stringify with a replacer) overflows the call stack on them.
 */
export function canonicalJson(root: unknown): string {
  type Frame = { entries: [key: string | null, value: unknown][]; next: number; close: string };
  const out: string[] = [];
  const stack: Frame[] = [];
  const open = (value: unknown) => {
    if (Array.isArray(value)) {
      out.push("[");
      stack.push({ entries: value.map((item) => [null, item]), next: 0, close: "]" });
    } else if (typeof value === "object" && value !== null) {
      out.push("{");
      const entries = Object.entries(value).sort(([left], [right]) =>
        left < right ? -1 : left > right ? 1 : 0,
      );
      stack.push({ entries, next: 0, close: "}" });
    } else {
      out.push(JSON.stringify(value) ?? "null");
    }
  };

  open(root);
  for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
    const entry = frame.entries[frame.next];
    if (entry === undefined) {
      out.push(frame.close);
      stack.pop();
      continue;
    }
    if (frame.next > 0) out.push(",");
    frame.next += 1;
    const [key, value] = entry;
    if (key !== null) out.push(`${JSON.stringify(key)}:`);
    open(value);
  }
  return out.join("");
}
