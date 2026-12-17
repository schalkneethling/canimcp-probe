import { createD1Store } from "./d1-store.ts";
import { createProbe } from "./probe.ts";
import { isRetentionDays, purgeExpired, retentionDaysOf } from "./retention.ts";

const probe = createProbe({ storeFor: (env) => createD1Store(env.DB) });

// The Worker entry. It exports only the handlers, because workerd treats every
// named export of the entry module as a handler too.
export default {
  fetch: probe.fetch,
  // The daily retention purge (the cron in wrangler.jsonc). It uses the time
  // the run was scheduled for, so a late start does not move the cutoff.
  async scheduled(controller, env) {
    // The setting's value is not logged, only that it was not usable.
    if (!isRetentionDays(env.RETENTION_DAYS)) {
      console.warn(JSON.stringify({ retentionDaysFallback: retentionDaysOf(env.RETENTION_DAYS) }));
    }
    await purgeExpired(
      createD1Store(env.DB),
      new Date(controller.scheduledTime),
      retentionDaysOf(env.RETENTION_DAYS),
    );
  },
} satisfies ExportedHandler<Env>;
