// Vitest setup: no test may reach the network. Code under test that needs HTTP
// takes an injected fetch; anything falling through to the global one is a bug.
globalThis.fetch = (async (input: unknown) => {
  throw new Error(`Network access is disabled in tests (attempted fetch: ${String(input)})`);
}) as typeof fetch;
