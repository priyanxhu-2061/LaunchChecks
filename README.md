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
/launchchecks:retest
```

`check` works on a GitHub link or a local folder. `retest` repeats the last check after fixes and shows what is fixed, still failing and new.

Results go to `launchchecks-output/`: `report.html`, `report.md`, the raw results and an evidence file for each check. If every check passes and none were skipped, you also get a `badge.svg`.

## What it checks

- **Code:** secret keys, committed `.env` files, secrets exposed to the browser, unlocked dependencies and syntax errors. These checks only read files.
- **Each frontend and backend:** install, lint, type checks, build, tests and known vulnerabilities in dependencies.
- **The app in a browser:** broken pages, script crashes, missing files, phone layout, basic accessibility and screenshots.
- **What people do in it:** Claude tests sign-in, access rules and the main features. Online stores get an [extra list](skills/check/references/online-store.md) covering checkout, prices, coupons, stock and refunds.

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

## Contributors

- [@priyanxhu-2061](https://github.com/priyanxhu-2061), creator
- Built with Claude Code
