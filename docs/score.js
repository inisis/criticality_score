// SPDX-License-Identifier: Apache-2.0
// Same field order, weights and bounds as criticality_score.py.
export const rules = [
  ["created_since", "Project age", 1, 120, "30-day months"],
  ["updated_since", "Commit recency", 1, 120, "months since last commit"],
  ["contributor_count", "Contributors", 2, 5000, "GitHub accounts"],
  ["org_count", "Organizations", 1, 10, "among top 15 contributors"],
  ["commit_frequency", "Weekly commits", 1, 1000, "365-day average"],
  ["recent_release_count", "Releases", 0.5, 26, "last year or annualized tags"],
  [
    "updated_issues_count",
    "Updated issues",
    0.5,
    5000,
    "90 days, including PRs",
  ],
  [
    "closed_issues_count",
    "Closed issues",
    0.5,
    5000,
    "closed among updated items",
  ],
  [
    "issue_comment_frequency",
    "Comments per issue",
    1,
    15,
    "90 days, including PRs",
  ],
  [
    "github_mention_count",
    "GitHub mentions",
    2,
    500000,
    "commit search matches",
  ],
];

export function breakdown(metrics) {
  const weights = rules.reduce((sum, r) => sum + r[2], 0);
  return rules
    .map(([key, label, weight, limit, unit]) => {
      const value = metrics[key];
      if (!Number.isFinite(value) || value < 0)
        throw Error("Missing or invalid metric: " + key);
      const scaled = Math.log1p(Math.min(value, limit)) / Math.log1p(limit);
      const points =
        (weight * (key === "updated_since" ? 1 - scaled : scaled)) / weights;
      return { label, value, weight, unit, points };
    })
    .sort((a, b) => b.points - a.points);
}

export function repository(input) {
  const name = input
    .trim()
    .replace(/^https:\/\/github\.com\//i, "")
    .replace(/\/$/, "")
    .replace(/\.git$/, "");
  if (!/^[\w-]+\/[\w.-]+$/.test(name) || /\/\.{1,2}$/.test(name))
    throw Error("Enter owner/repository or a GitHub repository URL.");
  return name;
}

export async function collect(input, progress, signal) {
  const api = "https://api.github.com/";
  const now = Date.now();
  const since = (d) =>
    new Date(now - d * 86400000).toISOString().split(".")[0] + "Z";
  const age = (date) =>
    Math.max(0, Math.floor((now - Date.parse(date)) / 86400000));
  const round = (x) => Math.round(x * 100) / 100;
  async function get(path) {
    const url = new URL(path, api);
    if (url.origin !== api.slice(0, -1))
      throw Error("Invalid GitHub pagination link.");
    const res = await fetch(url, { signal, credentials: "omit" });
    if (res.status === 204) return { data: [] };
    if ([403, 429].includes(res.status)) {
      const { message = "" } = await res.json().catch(() => ({}));
      if (
        url.pathname.endsWith("/contributors") &&
        /list is too large/i.test(message)
      )
        return { data: [], tooLarge: true };
      const exhausted = res.headers.get("X-RateLimit-Remaining") === "0";
      const reset = Number(res.headers.get("X-RateLimit-Reset"));
      const retry = Number(res.headers.get("Retry-After"));
      const when = retry
        ? Date.now() + retry * 1000
        : exhausted && reset * 1000;
      const limited =
        exhausted || retry || res.status === 429 || /rate limit/i.test(message);
      const reason = limited
        ? "GitHub API rate limit reached."
        : "GitHub denied access to " + url.pathname + ".";
      throw Object.assign(
        Error(
          reason +
            (when
              ? " Retry after " + new Date(when).toLocaleTimeString() + "."
              : ""),
        ),
        { fallback: true },
      );
    }
    if (res.status === 404)
      throw Error(
        "Repository or resource unavailable. Check the name and public visibility.",
      );
    if (res.status === 409) throw Error("This repository has no commits yet.");
    if (!res.ok)
      throw Error("GitHub request failed (" + res.status + "). Please retry.");
    const page = { data: await res.json() };
    for (const [, link, key] of (res.headers.get("Link") || "").matchAll(
      /<([^>]+)>; rel="(next|last)"/g,
    ))
      page[key] = link;
    return page;
  }
  progress("Reading repository history…");
  const { data: repo } = await get("repos/" + repository(input));
  const name = repository(repo.full_name);
  const base = "repos/" + name + "/";
  const list = (path, opts = {}) =>
    get(base + path + "?" + new URLSearchParams({ per_page: 100, ...opts }));
  async function count(page) {
    const last =
      page.last && Number(new URL(page.last).searchParams.get("page"));
    if (last) return (last - 1) * 100 + (await get(page.last)).data.length;
    let n = page.data.length;
    while (page.next) {
      page = await get(page.next);
      n += page.data.length;
    }
    return n;
  }
  const tip = await list("commits", { per_page: 1 });
  if (!tip.data.length) throw Error("No commits to score.");
  const first = tip.last ? await get(tip.last) : tip;
  const days = Math.max(
    age(repo.created_at),
    age(first.data[0].commit.committer.date),
  );
  const weekly =
    (await count(await list("commits", { since: since(365) }))) / 52;
  progress("Counting releases and issue activity…");
  let releases = 0;
  for (
    let page = await list("releases");
    page;
    page = page.next ? await get(page.next) : null
  ) {
    releases += page.data.filter(
      (r) => !r.draft && r.created_at >= since(365),
    ).length;
  }
  if (!releases && days)
    releases = Math.floor(((await count(await list("tags"))) * 365) / days);
  const recent = { since: since(90) };
  // GitHub issue lists may provide only a cursor. Search gives a total
  // across issues and pull requests without downloading both lists.
  async function issueCount(state) {
    const query =
      "repo:" +
      name +
      " updated:>=" +
      recent.since +
      (state === "closed" ? " is:closed" : "");
    const { data } = await get(
      "search/issues?per_page=1&q=" + encodeURIComponent(query),
    );
    if (!data.incomplete_results && Number.isInteger(data.total_count))
      return data.total_count;
    return count(await list("issues", { ...recent, state }));
  }
  const updated = await issueCount("all");
  const closed = updated ? await issueCount("closed") : 0;
  const comments = updated
    ? await count(await list("issues/comments", recent))
    : 0;
  progress("Checking commit mentions and contributors…");
  const { data: search } = await get(
    "search/commits?per_page=1&q=" + encodeURIComponent('"' + name + '"'),
  );
  if (search.incomplete_results)
    throw Error("GitHub returned incomplete search results. Retry later.");
  const people = await list("contributors");
  const contributors = people.tooLarge
    ? 5000
    : Math.min(5000, await count(people));
  const orgs = new Set();
  for (const { login } of people.data.slice(0, 15)) {
    if (!login || login.endsWith("[bot]")) continue;
    const { data: user } = await get("users/" + encodeURIComponent(login));
    if (user.company)
      orgs.add(
        user.company
          .toLowerCase()
          .replace(/inc\.|llc|[@ ]/g, "")
          .replace(/,+$/, ""),
      );
  }
  return {
    repository: name,
    collected_at: since(0),
    metrics: {
      created_since: Math.floor(days / 30),
      updated_since: Math.floor(age(tip.data[0].commit.author.date) / 30),
      contributor_count: contributors,
      org_count: people.tooLarge ? 10 : orgs.size,
      commit_frequency: round(weekly),
      recent_release_count: releases,
      updated_issues_count: updated,
      closed_issues_count: closed,
      issue_comment_frequency: updated ? round(comments / updated) : 0,
      github_mention_count: search.total_count,
    },
  };
}
