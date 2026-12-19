const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { address, profile, check } = require("./core");
test("address", () => {
  assert.equal(address("https://example.org"), "https://example.org/");
  for (const u of [
    "file:///a",
    "https://a:b@example.org",
    "javascript:alert(1)",
  ])
    assert.throws(() => address(u));
});
test("profiles", () => {
  assert.notEqual(profile("A").id, profile("A").id);
  assert.throws(() => profile("  "));
});
test("batch status", async () => {
  for (const status of [200, 302, 401, 403, 429]) {
    const result = await check(
      { fetch: async () => new Response("", { status }) },
      "https://example.org",
    );
    assert.equal(result.pause, [401, 403].includes(status));
    assert.equal(result.ok, status === 200);
    assert.equal(result.stop, [403, 429].includes(status));
  }
});
