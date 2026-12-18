# Criticality Score for GitHub

Estimate how much the open source ecosystem depends on a project. Give the
calculator a GitHub repository and it prints a score from **0 to 1**. A higher
score suggests greater influence. The score does not measure software quality
or security.

This independent Python implementation follows the [OpenSSF Criticality Score](https://github.com/ossf/criticality_score)
default model. It runs on **Python 3.9+** with the standard library. Public
repositories work without a GitHub token while API quota is available.

## Interactive scorecard

[Open the GitHub Pages calculator](https://inisis.github.io/criticality_score/). Enter a public repository or open a saved JSON snapshot. Use **Present** for a fullscreen scorecard, **Save PNG** for slides, or **Save JSON** to replay the result in Python.

The browser calls GitHub directly without credentials. It uses GitHub search totals for issue activity when available, so indexing delays may cause small differences from the CLI. Saved results load first. Choose **Refresh live** to request updated data without losing the displayed score. NumPy and OnnxSlim include dated fallback snapshots. If you hit the public API limit, use the authenticated CLI below and import its JSON output. To preview locally, run `python3 -m http.server 8000 --directory docs` and visit `http://localhost:8000/`.

## Score a repository

```sh
git clone https://github.com/inisis/criticality_score.git
cd criticality_score
python3 criticality_score.py inisis/OnnxSlim
```

Replace `inisis/OnnxSlim` with any GitHub.com `OWNER/REPO` or repository URL.
For a breakdown, use `--json`. Save the output to reproduce the same score
later, even if the repository changes.

```sh
python3 criticality_score.py https://github.com/psf/requests --json > snapshot.json
python3 criticality_score.py --input snapshot.json
```

For repeated runs or repositories that require access, set `GITHUB_TOKEN`.
If you already use GitHub CLI, you can scope it to one command.

```sh
GITHUB_TOKEN="$(gh auth token)" python3 criticality_score.py psf/requests
```

## Reproduce a result offline

```sh
python3 criticality_score.py --input examples/onnxslim.json
# 0.49414
```

The [example snapshot](examples/onnxslim.json) records OnnxSlim on December 18,
2026. To score a project hosted elsewhere, supply the same ten numeric fields
under `metrics`. Offline scoring ignores any previous `score` and makes no API calls.

## How the score works

The calculator uses the [OpenSSF v2.0.4 weights and limits](https://github.com/ossf/criticality_score/blob/v2.0.4/internal/scorer/default_config.yml).
Each value is capped at its limit and scaled logarithmically. The calculator
reverses the inactivity signal, then takes the weighted average.

| Metric | What the calculator counts | Weight | Limit |
| --- | --- | ---: | ---: |
| Project age | 30-day periods since repository creation or earlier commit history | 1 | 120 |
| Inactivity | 30-day periods since the default branch tip was authored | 1 | 120 |
| Contributors | GitHub contributors | 2 | 5,000 |
| Organizations | Distinct companies listed by the top 15 contributors, excluding bots | 1 | 10 |
| Commit frequency | Default branch commits in 365 days divided by 52 | 1 | 1,000 |
| Releases | Releases created in 365 days, falling back to annualized tag count | 0.5 | 26 |
| Updated issues | Issues and pull requests updated in 90 days | 0.5 | 5,000 |
| Closed issues | Currently closed items among those updated in 90 days | 0.5 | 5,000 |
| Comment frequency | Issue comments updated in 90 days per updated item | 1 | 15 |
| GitHub mentions | Commit search matches for the quoted repository name | 2 | 500,000 |

Live scores are estimates. GitHub search indexing, permissions, and differences
between REST and upstream GraphQL queries can affect results. Large repositories
may require many requests. If GitHub rejects a request, check your access or
rate limit before retrying.

## Origins and license

This project grew out of an investigation into [OnnxSlim](https://github.com/inisis/OnnxSlim).
The OpenSSF v2.0.4 collector reported zero updated issues even though GitHub
returned 69. GitHub supplied a next page without a last page, so the collector
could not infer the total. This implementation follows the next links when
the last page is missing. [OpenSSF PR #842](https://github.com/ossf/criticality_score/pull/842)
documents the same problem upstream.

The scoring model comes from Rob Pike’s [Quantifying Criticality](https://github.com/ossf/criticality_score/blob/main/Quantifying_criticality_algorithm.pdf)
and the OpenSSF Criticality Score authors. This project is independently
maintained and uses the same [Apache License 2.0](LICENSE) as upstream.
