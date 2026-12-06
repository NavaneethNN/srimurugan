import assert from "node:assert/strict";
import { test } from "node:test";
import { jsonWithEtag, parseOrderListQuery } from "../src/lib/foodOrderQueue";

test("order list query defaults to the pending queue, 50 per page", () => {
  assert.deepEqual(parseOrderListQuery(new URLSearchParams()), { status: "pending", cursor: null, limit: 50 });
  assert.deepEqual(parseOrderListQuery(new URLSearchParams("status=active&limit=100&cursor=7")), { status: "active", cursor: 7, limit: 100 });
});

test("order list query rejects unknown filters, bad cursors and oversized pages", () => {
  for (const query of ["status=paid", "cursor=0", "cursor=abc", "limit=0", "limit=101", "limit=2.5"]) {
    assert.equal(parseOrderListQuery(new URLSearchParams(query)), null, query);
  }
});

test("an unchanged payload answers 304 with no body when the client sends its ETag", async () => {
  const payload = { orders: [{ id: 1, status: "pending" }], nextCursor: null };
  const first = jsonWithEtag(new Request("http://x/"), payload);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await first.json(), payload);
  const etag = first.headers.get("ETag")!;
  assert.match(etag, /^W\/".+"$/);

  const unchanged = jsonWithEtag(new Request("http://x/", { headers: { "If-None-Match": etag } }), payload);
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), "");

  const changed = jsonWithEtag(new Request("http://x/", { headers: { "If-None-Match": etag } }), { ...payload, orders: [{ id: 1, status: "preparing" }] });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get("ETag"), etag);
});
