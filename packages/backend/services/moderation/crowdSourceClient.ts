/**
 * Homiio's one CrowdSource client: moderation delivery, and reputation through
 * `client.reputation`.
 *
 * ## Homiio holds no CrowdSource key
 *
 * The client presents the Oxy service token this process already mints — by
 * attesting its ECS task role with a registered environment (Oxy ADR 0049) — and
 * CrowdSource resolves the tenant from the Oxy application that token names.
 * Nothing is issued by hand, stored in a parameter store or rotated by a person,
 * and `applicationId` appears nowhere: the client asks CrowdSource which tenant
 * the token names, once, and remembers the answer.
 *
 * The delivery loop owns `CROWDSOURCE_ENABLED`; intake always stores its durable
 * outbox row. Authentication failures remain retryable delivery failures; no
 * application key can substitute for the workload.
 */

import { crowdSourceForOxyService, type CrowdSource } from '@crowdsource.you/core';
import config from '../../config';
import { logger } from '../../middlewares/logging';
import { oxyService } from '../oxy';

let client: CrowdSource | undefined;

/** The shared workload client, built on first use. */
export function getCrowdSourceClient(): CrowdSource {
  if (client) return client;
  const built = crowdSourceForOxyService({
    oxy: oxyService,
    ...(config.crowdSource.baseUrl === undefined ? {} : { baseUrl: config.crowdSource.baseUrl }),
    logger: {
      info: (message, context) => logger.info(message, context),
      error: (message, context) => logger.error(message, context),
    },
  });
  client = built;
  // The SDK remembers a FAILED tenant lookup for the life of the client, so
  // keeping that client would turn one outage into failures until a restart.
  void Promise.resolve(built.applicationId).catch(() => {
    if (client === built) resetCrowdSourceClient();
  });
  return built;
}

/** Drop the shared client; the next call builds another. */
export function resetCrowdSourceClient(): void {
  client?.dispose();
  client = undefined;
}
