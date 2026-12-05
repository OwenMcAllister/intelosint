# Data scraper

How the Intelosint dataset was collected. This folder holds the collector, the checks that gated every batch, the
SQLite schema of the collection database, the export into the app's Supabase tables, and the probe scripts that were
used to choose a route for each platform.

It is a record of the method, not a copy of the data. The collected database, the raw pages, the cached avatars, the
request logs and the full roster of subjects are not in this repository.

## What was collected

Public profile metadata for a fixed roster of subjects, and the links between their accounts. A declared link is
stored with the page it was read from and a snippet copied from that page, so the edge can be traced to its source.
Links computed from the data (same handle, same display name, same avatar, same website) are marked as heuristic.

At the last validated run (2026-12-04) the collection database held 128 subjects, 450 profile rows, 815 links and
725 posts:

| Cohort | Subjects | How their accounts are linked |
|---|---|---|
| `public_figure` | 35 | Links the person declares on a page they control: a bio URL, a Twitch About panel, a Linktree item, a website footer. |
| `cyber_attributed` | 31 | Aliases and handles that a government page prints for a person it has charged, convicted, sanctioned or listed as wanted. |
| `cyber_group` | 57 | The group's own cross-links, or a government page that names the group. Members are out of scope. |
| `cyber_reformed` | 5 | Self-declared links, as for public figures, plus the official record when one exists. |

`loop/push_supabase.py` loads only the three cyber cohorts into the app's database.

## Method

1. **Roster first.** `targets.yaml` lists every subject, every handle and URL the collector starts from, and the
   links it is expected to find. The collector does not search for people or handles. It fetches the pages of roster
   entries and what those pages need: the avatar image, an archive copy of the same page, a redirect hop. It does not
   fetch the profile a link points to unless that profile is in the roster. `targets.example.yaml` shows the format
   with two entries.
2. **Routes.** Twitch, YouTube and Telegram have an official API route, used when a free key is present in `.env`.
   Every platform has a credential-free route: a logged-out page fetch or the endpoint the logged-out web client
   calls (for X, the guest GraphQL call with the web client's public bearer). `docs/DATA-STANDARD.md` section 3 has
   the route table.
3. **Terms of service.** Several of the credential-free routes are ones the platform's terms restrict for automated
   use, among them X, Instagram, TikTok and Twitch's GraphQL endpoint, and linktr.ee's robots.txt disallows crawling.
   The project used them for a one-time, low-volume class collection under the network rules below. Page routes send
   a browser User-Agent, and API routes send one that names the project.
4. **Network rules.** GET and HEAD requests, plus POST to three allow-listed API hosts (Twitch GraphQL, Twitch OAuth,
   Google OAuth). No logins, no account cookies, no proxies, no CAPTCHA solving. At least 1.1 seconds between
   requests to one host and one fetch per URL per run. A page fetched in the last 7 days is read from cache, and a
   Linktree page is fetched once and always read from cache afterwards. A 401, 403, 429 or a login redirect ends that
   host for the run. When an official page blocks the collector, the Wayback Machine copy listed in the roster is
   read instead. Every request, including cache hits, is written to a per-run log (`docs/DATA-STANDARD.md`
   section 4).
5. **Provenance.** Each fetched profile row keeps its source URL, fetch method, fetch time, HTTP status and the path
   of the gzipped response it was parsed from. Each declared link keeps the evidence URL, a verbatim snippet and the
   raw file that contains it.
6. **Stricter rules for the cyber cohorts** (`docs/DATA-STANDARD.md` section 8).
   - Links come from an official primary source or the subject's own page. Nobody is identified behind a pseudonym by
     inference. Two accounts carry an attribution note written by the project instead of a saved source page, and
     the export labels them as listed by us, not as proven.
   - Legal status is one of a fixed set of labels (`convicted`, `pleaded_guilty`, `indicted`, `sanctioned`, `wanted`,
     `pardoned`, `none`) chosen from the wording of the record, with a one-sentence summary and the source URL. The
     collector copies it from the roster unchanged, and the validator rejects a batch whose stored label differs
     from the roster.
   - Aliases are stored as leaf nodes and are never searched for or fetched. The roster holds no forums, onion
     services, leak, paste or dox sites.
   - For attributed individuals and groups, post text and outbound links are not stored. Avatars of cyber-cohort
     accounts are not downloaded.
   - No database field holds a date of birth, address, passport number, family member or victim name. An evidence
     snippet quotes the sentence of the record as printed, so some snippets carry the age or town that the record
     states.
7. **Every batch is checked before it is kept.** Collection ran as a repeating cycle of two roles. The collector
   role committed batches to a working branch. The validator role ran `loop/validate.py` on each candidate commit,
   and `loop/record_verdict.py` merged an accepted one into `main`. The checks are: database integrity, provenance
   of every fetched profile, handle and display name present in the raw response, link evidence present in the raw
   file, an audit of the request log (pacing, duplicate URLs, methods, login-wall URLs), and a fresh fetch of a
   sample of profiles. A batch was rejected as a whole when a protected file had changed, the database failed
   integrity, a profile did not match its raw response, a link was not backed by its raw file, or the request log
   broke a rule.
8. **Score.** `loop/score.py` computes `0.6 × coverage + 0.4 × edge recall`. Coverage is the weighted share of
   required fields present per profile (X, Instagram, Twitch and Telegram weigh 1.0, other platforms 0.5). Edge
   recall is the share of expected links found, with half credit for a link whose evidence check fails. The last
   validated score was 0.9825.

## Finding threat actors

Subjects added after the first cyber cohort came from pages on government and law-enforcement domains, such as
justice.gov, fbi.gov, treasury.gov, cisa.gov, europol.europa.eu and nationalcrimeagency.gov.uk. The rules for a
candidate were:

- An individual publicly charged, convicted, sanctioned or listed as wanted for computer crime, or a group that a
  government page names. Adults only, with the phrase of the record that shows it.
- For individuals, the record prints an online alias or handle. No alias, no candidate.
- The record is about the subject, not a passing mention in a page about someone else.
- No dates of birth, addresses, photos, passport numbers, family members or victim names are taken from the record.

`scout/check_candidate.py` checks the mechanical parts against the saved text of the record: the source domain, the
status wording, the adult evidence, the printed alias and how often the subject is named. The remaining rules were
applied when the candidate was written and by manual review. `loop/promote_candidates.py` adds a candidate to the
roster only after the checker passes. A manual review of the first intake removed 49 of 75 candidates, and the
checker was tightened afterwards.

## Layout

| Path | What |
|---|---|
| `collector/` | The collector package (Python 3.12). `collector/platforms/` has one module per platform. `collector/http.py` does the pacing, cache, raw storage and request log. |
| `collector/intelosint.py` | Export from SQLite into this app's Supabase tables (`threat_actors`, `personas`, `pgp_keys`, `persona_pgp_keys`, `persona_links`, `messages`). |
| `loop/validate.py`, `loop/score.py`, `loop/record_verdict.py` | The batch checks, the scorer, and the script that records a verdict and merges an accepted batch. |
| `loop/validate_intelosint.py` | Loads the export into a throwaway Postgres 15 container and compares it with SQLite: the mapping rules, repeated loads, the teardown files and key collisions. |
| `loop/push_supabase.py` | Cron job that validates the export and loads the threat-actor file into the live database. |
| `loop/apply_enrichment.py` | Loads reviewed extras: a stated motivation with its quote, PGP keys a profile publishes, missing YouTube post dates, roster notes. |
| `loop/find_relations.py` | Records where one actor's name or alias appears in another actor's official record. These are co-mentions, not stated relationships. |
| `loop/add_targets.py`, `loop/promote_candidates.py`, `loop/remove_subject.py`, `loop/idle_check.py` | Roster maintenance and the idle stop check. |
| `scout/check_candidate.py` | The gate for a new threat-actor candidate. |
| `db/schema.sql`, `db/migrations/` | The SQLite schema of the collection database and its upgrades. |
| `db/intelosint/` | The reconstruction of the deployed app schema that the export validator loads into. |
| `docs/DATA-STANDARD.md` | Definition of done for a profile and a link, the route table, the network rules, the cyber cohort rules and the export mapping (section 9). |
| `docs/CREDENTIALS.md`, `.env.example` | The optional free API keys and where they go. |
| `research/verified-scripts/` | The fetch and parse scripts that were run against the live sites when the routes were chosen. The collector's parsers started from these. |
| `targets.example.yaml` | Two roster entries that show the format. |

## Run

Run from this folder, inside a git checkout (a run records the commit it was made with). Without keys in `.env` the
collector uses the credential-free routes.

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp targets.example.yaml targets.yaml
.venv/bin/python -m collector init-db                    # creates data/personas.sqlite
.venv/bin/python -m collector run --platform telegram    # one platform, all targets
.venv/bin/python -m collector run --all
.venv/bin/python -m collector export                     # writes export/graph.json
.venv/bin/python loop/score.py -v                        # coverage, edge recall, score
```

Export for the app:

```bash
.venv/bin/python -m collector export-intelosint          # writes dist/intelosint/
.venv/bin/python loop/validate_intelosint.py
```

`dist/intelosint/01_threat_actors.sql` holds the cyber cohorts and `02_public_figures.sql` holds the public figures.
Each file is one transaction, and loading the same file twice writes nothing. The export validator needs docker with
the image `postgres:15-alpine` already present (it is never pulled), and it passes only on the full collected
database with its raw pages and enrichment files. On the example roster it reports failures.

## Notes

- Not included: the collected data, the full roster, the platform feasibility report that
  `docs/DATA-STANDARD.md` cites as `research/platform-feasibility-2026-11-30.md`, and the role instructions under
  `docs/loop/` that the scripts mention.
- `docs/DATA-STANDARD.md` was written in the separate collection repository. "The teammate" is the owner of this
  app, and "the README" in section 9 is the generated `dist/intelosint/README.md`. Its statements that nothing was
  run against the live project, and the same statements in the text `collector/intelosint.py` generates, predate
  `loop/push_supabase.py`, which has since loaded the threat-actor file into the live database.
- The scripts in `loop/` and `scout/` are the ones that ran on the collection host, with the name of the working
  branch shortened. They read and write a shared state folder outside the repository (work list, verdict log, score
  history, locks, STOP file), which is not included. `validate.py` and `record_verdict.py` take `--main` and
  `--state`, and `idle_check.py` takes the state folder as its argument. `push_supabase.py`,
  `promote_candidates.py`, `remove_subject.py` and `scout/check_candidate.py` hold the host's paths as constants
  near the top of the file. On the host, `check_candidate.py` sat in the state folder next to the candidate files.
- `loop/push_supabase.py` reads `SUPABASE_URL` and `SUPABASE_DB_PASSWORD` from `.env`.
- The scripts in `research/verified-scripts/` are kept as they were run, including the local browser paths.
- `data/`, `export/`, `dist/`, `.env` and `targets.yaml` are ignored by git in this folder.
