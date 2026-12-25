// Refuse npm test until the disposable app answers /api/health (see docs/testing.md).
const origin = process.env.APP_URL?.trim();
if (!origin) {
  console.error('Test app health check failed: APP_URL is not set.');
  process.exit(1);
}
let host;
try {
  host = new URL(origin).hostname;
} catch {
  console.error('Test app health check failed: APP_URL is invalid.');
  process.exit(1);
}
if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) {
  console.error('Test app health check failed: APP_URL must be loopback for disposable tests.');
  process.exit(1);
}

const waitSec = Number(process.env.TEST_APP_HEALTH_WAIT_SEC ?? '90');
if (!Number.isFinite(waitSec) || waitSec < 1 || waitSec > 600) {
  console.error('Test app health check failed: TEST_APP_HEALTH_WAIT_SEC must be between 1 and 600.');
  process.exit(1);
}
const intervalMs = Number(process.env.TEST_APP_HEALTH_INTERVAL_MS ?? '1000');
const healthUrl = new URL('/api/health', origin);
const deadline = Date.now() + waitSec * 1000;

async function healthy() {
  const response = await fetch(healthUrl, { signal: AbortSignal.timeout(3000), redirect: 'error' });
  return response.ok;
}

while (Date.now() < deadline) {
  try {
    if (await healthy()) process.exit(0);
  } catch {
    // keep waiting until deadline
  }
  await new Promise((resolve) => setTimeout(resolve, intervalMs));
}

console.error(
  `Test app health check failed: ${healthUrl.origin}/api/health did not return HTTP 2xx within ${waitSec}s. Refusing to run tests. Build with "node scripts/test-app.mjs build" and start with "node scripts/test-app.mjs start" before npm test.`,
);
process.exit(1);