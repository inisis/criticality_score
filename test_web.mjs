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
  const commit = {author:{date},committer:{date}};
  t.mock.method(globalThis,"fetch", async url => {
    const path = url.pathname.split("/").pop();
    let data = [];
    const headers = {};
    if(path==="repo") data={full_name:"org/repo",created_at:date};
    if(path==="commits") data=url.pathname.startsWith("/search")?{total_count:1}:[{commit}];
    if(path==="issues"){
      data=[{}];
      if(url.searchParams.get("state")==="all")
        headers.Link='<https://api.github.com/repos/org/repo/issues?after=abc>; rel="next"';
    }
    if(path==="comments") data=[{},{}];
    return Response.json(data,{headers});
  });
  const {metrics} = await collect("org/repo",()=>{});
  assert.equal(metrics.updated_issues_count,2);
  assert.equal(metrics.closed_issues_count,1);
  assert.equal(metrics.issue_comment_frequency,1);
});
