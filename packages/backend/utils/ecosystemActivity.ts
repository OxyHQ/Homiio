import { startEcosystemTraffic } from '@oxy.so/core/server';

type ActivityOptions = Omit<Parameters<typeof startEcosystemTraffic>[0], 'env' | 'deployedOnly'>;

/** Homiio runs in one AWS region; the only place a task can be without being told. */
const DEPLOYMENT_REGION = 'us-west-2';

/**
 * Starts the ecosystem activity publisher for a deployed process.
 *
 * It publishes exactly where the process can attest its own workload identity
 * (an ECS task) and nowhere else, so no `OXY_ECOSYSTEM_ACTIVITY_ENABLED` has to
 * be set on a task definition and a checkout with an AWS region exported never
 * starts publishing by accident. The region is whatever the platform put in
 * `AWS_REGION` / `AWS_DEFAULT_REGION`, else the one region Homiio is deployed in.
 */
export function startDeployedActivity(
  options: ActivityOptions,
): ReturnType<typeof startEcosystemTraffic> {
  return startEcosystemTraffic({
    ...options,
    deployedOnly: true,
    env: {
      ...process.env,
      AWS_REGION: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || DEPLOYMENT_REGION,
    },
  });
}
