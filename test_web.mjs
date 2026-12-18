import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { breakdown, collect, repository } from "./docs/score.js";

test("browser and CLI snapshots agree", () => {
  const fixture = JSON.parse(readFileSync("examples/onnxslim.json"));
  assert.deepEqual(JSON.parse(readFileSync("docs/onnxslim.json")), fixture);
  const rows = breakdown(fixture.metrics);
  assert.equal(rows.reduce((s, r) => s + r.points, 0).toFixed(5), "0.49414");
  assert.throws(() => repository("https://example.com/repo"));
});

test("count issue pages when GitHub only returns a next cursor", async (t) => {
  const date = new Date().toISOString();
  const commit = { author: { date }, committer: { date } };
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = url.pathname.split("/").pop();
    let data = [];
    const headers = {};
    if (path === "repo") data = { full_name: "org/repo", created_at: date };
    if (path === "commits")
      data = url.pathname.startsWith("/search")
        ? { total_count: 1 }
        : [{ commit }];
    if (path === "issues") {
      data = [{}];
      if (url.searchParams.get("state") === "all")
        headers.Link =
          '<https://api.github.com/repos/org/repo/issues?after=abc>; rel="next"';
    }
    if (path === "comments") data = [{}, {}];
    return Response.json(data, { headers });
  });
  const { metrics } = await collect("org/repo", () => {});
  assert.equal(metrics.updated_issues_count, 2);
  assert.equal(metrics.closed_issues_count, 1);
  assert.equal(metrics.issue_comment_frequency, 1);
});

test("rate limits expose a local retry time", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { message: "API rate limit exceeded" },
      {
        status: 403,
        headers: {
          "X-RateLimit-Remaining": "0",
          "X-RateLimit-Reset": "1893456000",
        },
      },
    ),
  );
  await assert.rejects(
    collect("numpy/numpy", () => {}),
    /Retry after/,
  );
});

test("large projects use two issue totals and handle contributor limits", async (t) => {
  const date = new Date().toISOString();
  const commit = { author: { date }, committer: { date } };
  let searches = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = url.pathname;
    if (path === "/repos/numpy/numpy")
      return Response.json({ full_name: "numpy/numpy", created_at: date });
    if (path === "/search/issues") {
      searches++;
      return Response.json({
        total_count: url.searchParams.get("q").includes("is:closed")
          ? 1120
          : 1500,
      });
    }
    if (path === "/search/commits") return Response.json({ total_count: 12 });
    if (path.endsWith("/commits")) return Response.json([{ commit }]);
    if (path.endsWith("/contributors"))
      return Response.json(
        {
          message:
            "The contributors list is too large to list contributors for this repository via the API.",
        },
        { status: 403 },
      );
    assert.ok(!path.endsWith("/issues"));
    return Response.json([]);
  });
  const { metrics } = await collect("numpy/numpy", () => {});
  assert.equal(searches, 2);
  assert.equal(metrics.updated_issues_count, 1500);
  assert.equal(metrics.closed_issues_count, 1120);
  assert.equal(metrics.contributor_count, 5000);
  assert.equal(metrics.org_count, 10);
});
