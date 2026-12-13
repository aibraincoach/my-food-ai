// Dec12 seven-day spark_search aggregate: n=150, p95=18496.95ms.
// Planner rule: ceil(max(2*p95,10s)) and three more seconds in the browser.
export const SEARCH_SERVER_TIMEOUT_MS=37_000;
export const SEARCH_CLIENT_TIMEOUT_MS=SEARCH_SERVER_TIMEOUT_MS+3_000;
