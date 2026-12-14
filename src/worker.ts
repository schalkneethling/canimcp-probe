import { createProbe } from "./probe.ts";
import { createInMemoryStore } from "./store.ts";

// The Worker entry. It exports only the handler, because workerd treats every
// named export of the entry module as a handler too. Rows live in this
// isolate's memory until issue #7 adds D1.
export default createProbe({ store: createInMemoryStore() }) satisfies ExportedHandler<Env>;
