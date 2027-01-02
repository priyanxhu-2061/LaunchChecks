# LaunchChecks

A Claude Code plugin that checks whether an app is ready to launch. Give it a GitHub link. It finds the frontends and backends, tests them, and writes a report you can send to a client, with proof for every result.

## Install

In Claude Code:

```
/plugin marketplace add priyanxhu-2061/LaunchChecks
/plugin install launchchecks@launchchecks
```

You need Node 20 or newer and git. Browser checks also need Playwright (`npm install -g playwright`, then `npx playwright install chromium`).

## Use

```
/launchchecks:check https://github.com/owner/repo
/launchchecks:review https://github.com/owner/repo
/launchchecks:retest
```

`check` and `review` work on a GitHub link or a local folder. `review` only reads the code and never runs it; `check` includes the same review. `retest` repeats the last check after fixes and shows what is fixed, still failing and new.

Results go to `launchchecks-output/`: `report.html`, `report.md`, the raw results and an evidence file for each check. If the app was tested, every check passes, none were skipped and the code review found no serious problem, you also get a `badge.svg`.

## What it checks

- **Code:** secret keys, committed `.env` files, secrets exposed to the browser, unlocked dependencies and syntax errors. These checks only read files.
- **Each frontend and backend:** install, lint, type checks, build, tests and known vulnerabilities in dependencies.
- **The app in a browser:** broken pages, script crashes, missing files, phone layout, basic accessibility and screenshots.
- **What people do in it:** Claude tests sign-in, access rules and the main features. Online stores get an [extra list](skills/check/references/online-store.md) covering checkout, prices, coupons, stock and refunds.

## Code review

Claude reads the code and answers 34 topics that AI-written apps often miss. `launchchecks topics` lists them with what counts as a problem.

| Group | Topics |
| --- | --- |
| Database | indexes, N+1 queries, atomic transactions, locking, race conditions, strict schema, reversible migrations, connection pooling, pagination, query limits |
| Access and security | other people's records (BOLA/IDOR), row-level security, token storage, token refresh and revocation, role checks, rate limiting, input validation, webhook signatures, CORS, secrets in code, CSRF, security headers, audit trail |
| When something goes wrong | error handling, time limits, retries, idempotency keys, working when a service is down, error monitoring |
| Upkeep and speed | useful logs, automated tests, clear structure, caching, cache invalidation |

Each answer is "problem", "looks handled", "not needed" or "could not tell", with the file and line. LaunchChecks confirms that the file and line exist, and hides quoted text that could be a secret.

A review is weaker proof than a test, so the report shows it in its own section:

- It never counts as a passed check, and the guarantee does not cover it.
- A serious problem changes the verdict to "Not ready yet". Other problems are only listed.
- After fixes, a problem is "no longer seen", not "fixed".

**One reviewer or four.** Above 150 code files, four agents work at the same time, one for each group. We planted 13 problems in a copy of a real open-source app with 1,331 code files, and reviewed it twice each way:

| | One Claude | Four agents |
| --- | --- | --- |
| Planted problems found | 12 and 13 | 12 and 13 |
| Places named in all | 62 and 57 | 79 and 82 |
| Time | 206 s and 181 s | 143 s and 160 s |
| Cost | $4.34 and $5.35 | $5.47 and $5.68 |

We did not check every extra place, so some can be wrong. A small app of three files took about a minute and $0.44. There, agents only added cost. The limit of 150 files is our estimate between these two sizes.

## Languages

It recognises about 45 languages. It has built-in commands for these:

JavaScript and TypeScript (npm, pnpm, Yarn, Bun, Deno), Python, Go, Rust, Java and Kotlin (Maven, Gradle), C# and .NET, PHP, Ruby, Elixir, Dart and Flutter, Swift, Scala, Haskell, Clojure, OCaml, Zig, Solidity, C and C++ (CMake).

For anything else, Claude looks for the project's own build and test commands. The language's tools must be installed on your computer. If they are missing, the check is reported as "not checked", never as passed.

## Your name and guarantee

Copy `launchchecks.config.example.json` to `launchchecks.config.json` in the folder you work from, and fill it in. With a business name and `"guarantee": true`, reports promise a free retest or a refund of the fee if a passed check missed a problem it covers. That is a promise from you to your client, so get the wording checked before you sell reports. It is off until you set it.

No report says an app is fully secure or free of bugs, because no test can prove that.

## Safety

- Testing a repo runs its code on your computer, and that code can reach your files. Claude asks first. For code you do not trust, use a cloud session or a container.
- API keys in your environment variables are not passed to the tested app.
- Live sites are refused unless you confirm that you have the owner's permission.
- Recognised keys are hidden in evidence and reports. Read a report before you send it, because other private data can still appear in logs and screenshots.

## Development

`npm test` runs the tests. There are no dependencies to install.

## License

[MIT](LICENSE)
