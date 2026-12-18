# SPDX-License-Identifier: Apache-2.0
"""Estimate project criticality from GitHub or score saved metrics offline."""

import argparse
import json
import math
import os
import re
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit, parse_qs
from urllib.request import Request, urlopen

# Weight and upper bound from OpenSSF criticality_score v2.0.4.
RULES = {
    "created_since": (1, 120),
    "updated_since": (1, 120),
    "contributor_count": (2, 5000),
    "org_count": (1, 10),
    "commit_frequency": (1, 1000),
    "recent_release_count": (0.5, 26),
    "updated_issues_count": (0.5, 5000),
    "closed_issues_count": (0.5, 5000),
    "issue_comment_frequency": (1, 15),
    "github_mention_count": (2, 500000),
}


def criticality_score(metrics):
    total = 0
    for key, (weight, limit) in RULES.items():
        value = metrics.get(key)
        if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
            raise ValueError(f"{key} must be a finite nonnegative number")
        normalized = math.log1p(min(value, limit)) / math.log1p(limit)
        if key == "updated_since":
            normalized = 1 - normalized
        total += weight * normalized
    return total / sum(weight for weight, _ in RULES.values())


def repository(value):
    name = value.removeprefix("https://github.com/").rstrip("/").removesuffix(".git")
    if not re.fullmatch(r"[\w-]+/[\w.-]+", name, re.ASCII) or name.split("/")[-1] in (
        ".",
        "..",
    ):
        raise ValueError("expected OWNER/REPO or https://github.com/OWNER/REPO")
    return name


def get(url):
    if urlsplit(url).scheme != "https" or urlsplit(url).netloc != "api.github.com":
        raise ValueError("unexpected GitHub pagination URL")
    request = Request(url, headers={"Accept": "application/vnd.github+json"})
    if token := os.getenv("GITHUB_TOKEN"):
        request.add_unredirected_header("Authorization", f"Bearer {token}")
    try:
        with urlopen(request, timeout=30) as response:
            if response.status == 204:
                return [], {}
            links = dict(
                (rel, target)
                for target, rel in re.findall(
                    r'<([^>]+)>; rel="(\w+)"', response.headers.get("Link", "")
                )
            )
            return json.load(response), links
    except HTTPError as exc:
        message = exc.read().decode(errors="replace")
        try:
            message = json.loads(message)["message"]
        except (ValueError, KeyError, TypeError):
            message = exc.reason
        if exc.code in (403, 429):
            message += " Check access and rate limits or set GITHUB_TOKEN."
        raise ValueError(
            f"GitHub HTTP {exc.code} on {urlsplit(url).path}: {message}"
        ) from exc


def endpoint(path, **params):
    return "https://api.github.com/" + path + "?" + urlencode(params)


def pages(url):
    while url:
        rows, links = get(url)
        yield rows
        url = links.get("next")


def count(path, **params):
    # A cursor may supply next without last. Follow it instead of assuming zero.
    rows, links = get(endpoint(path, per_page=100, **params))
    if "last" in links:
        last = parse_qs(urlsplit(links["last"]).query).get("page")
        if last and last[0].isdigit():
            return (int(last[0]) - 1) * 100 + len(get(links["last"])[0])
    return len(rows) + sum(len(page) for page in pages(links.get("next")))


def contributors(base):
    try:
        people = next(pages(endpoint(base + "/contributors", per_page=100)))
        n = len(people) if len(people) < 100 else count(base + "/contributors")
    except ValueError as exc:
        if "list is too large" in str(exc):
            return 5000, 10
        raise
    orgs = set()
    for person in people[:15]:
        login = person.get("login", "")
        if login and not login.endswith("[bot]"):
            user, _ = get(endpoint("users/" + login))
            company = user.get("company")
            if company:
                orgs.add(re.sub(r"inc\.|llc|[@ ]", "", company.lower()).rstrip(","))
    return min(n, 5000), len(orgs)


def collect(name):
    now = datetime.now(timezone.utc).replace(microsecond=0)

    def since(days):
        return (now - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")

    def age(date):
        return max(0, (now - datetime.fromisoformat(date.replace("Z", "+00:00"))).days)

    repo, _ = get(endpoint("repos/" + repository(name)))
    name = repo["full_name"]
    base = "repos/" + name
    commits, links = get(endpoint(base + "/commits", per_page=1))
    if not commits:
        raise ValueError("repository has no commits")
    latest = commits[0]["commit"]["author"]["date"]
    oldest = get(links["last"])[0] if "last" in links else commits
    days = max(age(repo["created_at"]), age(oldest[-1]["commit"]["committer"]["date"]))
    weekly = count(base + "/commits", since=since(365)) / 52
    releases = sum(
        r["created_at"] >= since(365)
        for page in pages(endpoint(base + "/releases", per_page=100))
        for r in page
        if not r["draft"]
    )
    if not releases and days:
        releases = count(base + "/tags") * 365 // days
    updated = count(base + "/issues", state="all", since=since(90))
    closed = count(base + "/issues", state="closed", since=since(90))
    comments = count(base + "/issues/comments", since=since(90)) if updated else 0
    search, _ = get(endpoint("search/commits", q=f'"{name}"', per_page=1))
    if search.get("incomplete_results"):
        raise ValueError("GitHub commit search was incomplete. Try again later.")
    people, orgs = contributors(base)
    return {
        "repository": name,
        "collected_at": since(0),
        "metrics": {
            "created_since": days // 30,
            "updated_since": age(latest) // 30,
            "contributor_count": people,
            "org_count": orgs,
            "commit_frequency": round(weekly, 2),
            "recent_release_count": releases,
            "updated_issues_count": updated,
            "closed_issues_count": closed,
            "issue_comment_frequency": round(comments / updated, 2) if updated else 0,
            "github_mention_count": search["total_count"],
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument(
        "repo", nargs="?", metavar="OWNER/REPO", help="GitHub name or HTTPS URL"
    )
    source.add_argument("--input", metavar="FILE", help="read JSON snapshot offline")
    parser.add_argument(
        "--json", action="store_true", help="include input metrics as JSON"
    )
    args = parser.parse_args()
    try:
        if args.input:
            with open(args.input, encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict) or not isinstance(data.get("metrics"), dict):
                raise ValueError("expected a JSON object with a metrics object")
        else:
            data = collect(args.repo)
        score = criticality_score(data["metrics"])
    except (ValueError, OSError, KeyError, OverflowError) as exc:
        parser.error(str(exc))
    if args.json:
        print(json.dumps({**data, "score": round(score, 5)}, indent=2))
    else:
        print(f"{score:.5f}")


if __name__ == "__main__":
    main()
