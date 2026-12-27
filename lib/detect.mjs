// Works out which languages, projects, frontends and backends a folder holds,
// and which commands would check each one. Only reads files; runs nothing.
import fs from 'node:fs';
import path from 'node:path';

const SKIP = new Set(['.git', 'node_modules', 'vendor', 'dist', 'build', 'target', '.venv', 'venv', '__pycache__',
  '.next', '.nuxt', '.svelte-kit', 'coverage', 'Pods', '.gradle', 'obj', 'deps', '_build', '.dart_tool', 'launchchecks-output']);
const MAX_FILES = 50000;

export const LANGUAGES = {
  js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript',
  vue: 'Vue', svelte: 'Svelte', astro: 'Astro', html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'CSS', sass: 'CSS', less: 'CSS',
  py: 'Python', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', kts: 'Kotlin', scala: 'Scala', groovy: 'Groovy', clj: 'Clojure',
  cs: 'C#', fs: 'F#', vb: 'Visual Basic', php: 'PHP', rb: 'Ruby', ex: 'Elixir', exs: 'Elixir', erl: 'Erlang', dart: 'Dart', swift: 'Swift',
  m: 'Objective-C/MATLAB', c: 'C', h: 'C/C++ header', cc: 'C++', cpp: 'C++', cxx: 'C++', hpp: 'C++', zig: 'Zig', nim: 'Nim', hs: 'Haskell',
  ml: 'OCaml', lua: 'Lua', pl: 'Perl', pm: 'Perl', r: 'R', jl: 'Julia', sh: 'Shell', bash: 'Shell', ps1: 'PowerShell', sql: 'SQL', sol: 'Solidity',
  cr: 'Crystal', d: 'D', f90: 'Fortran', cob: 'COBOL', tf: 'Terraform',
};

export function walk(root) {
  const files = [];
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    let entries;
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      // Symlinks are neither, so a repo cannot point the scan outside itself.
      if (e.isDirectory()) { if (!SKIP.has(e.name)) stack.push(p); }
      else if (e.isFile()) {
        if (files.length >= MAX_FILES) return { files, truncated: true };
        files.push(p);
      }
    }
  }
  return { files: files.sort(), truncated: false };
}

const read = (root, rel) => { try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch { return ''; } };
const json = (text) => { try { return JSON.parse(text) || {}; } catch { return null; } };
const q = (s) => `"${s}"`;

const JS_BOTH = { next: 'Next.js', nuxt: 'Nuxt', '@sveltejs/kit': 'SvelteKit', '@remix-run/react': 'Remix' };
const JS_FRONT = { '@angular/core': 'Angular', astro: 'Astro', react: 'React', vue: 'Vue', svelte: 'Svelte', 'solid-js': 'Solid', preact: 'Preact', vite: 'Vite' };
const JS_BACK = { '@nestjs/core': 'NestJS', express: 'Express', fastify: 'Fastify', koa: 'Koa', '@hapi/hapi': 'hapi', hono: 'Hono' };

// Backend frameworks found by name in the manifest text of other ecosystems.
const BACKENDS = [
  [/\bdjango\b/i, 'Django'], [/\bflask\b/i, 'Flask'], [/\bfastapi\b/i, 'FastAPI'],
  [/gin-gonic\/gin/, 'Gin'], [/labstack\/echo/, 'Echo'], [/gofiber\/fiber/, 'Fiber'], [/go-chi\/chi/, 'chi'],
  [/^\s*actix-web\b/m, 'Actix Web'], [/^\s*axum\b/m, 'Axum'], [/^\s*rocket\b/m, 'Rocket'],
  [/spring-boot|springframework\.boot/, 'Spring Boot'], [/\bquarkus\b/, 'Quarkus'], [/\bktor\b/, 'Ktor'],
  [/laravel\/framework/, 'Laravel'], [/symfony\/framework-bundle/, 'Symfony'], [/slim\/slim/, 'Slim'],
  [/gem ['"]rails['"]/, 'Rails'], [/gem ['"]sinatra['"]/, 'Sinatra'], [/:phoenix\b/, 'Phoenix'],
  [/Microsoft\.NET\.Sdk\.Web/, 'ASP.NET Core'], [/vapor\/vapor/, 'Vapor'], [/playframework/, 'Play'],
];

function simple(ecosystem, tool, steps) {
  return () => ({ ecosystem, steps: steps.map(([kind, cmd, t]) => ({ kind, cmd, tool: t || tool })) });
}
const wrapper = (ctx, unix) => ctx.has(unix) && process.platform !== 'win32';

// Manifest filename (or pattern) -> how to check that project.
const ECOSYSTEMS = [
  ['go.mod', simple('Go', 'go', [['install', 'go mod download'], ['build', 'go build ./...'], ['lint', 'go vet ./...'], ['test', 'go test ./...'], ['audit', 'govulncheck ./...', 'govulncheck']])],
  ['Cargo.toml', simple('Rust', 'cargo', [['build', 'cargo build'], ['test', 'cargo test'], ['audit', 'cargo audit', 'cargo-audit']])],
  ['pom.xml', (ctx) => {
    const w = wrapper(ctx, 'mvnw'); const mvn = w ? 'sh ./mvnw' : 'mvn';
    return { ecosystem: 'Java (Maven)', steps: [{ kind: 'build', cmd: `${mvn} -B -q -DskipTests package`, tool: w ? 'java' : 'mvn' }, { kind: 'test', cmd: `${mvn} -B test`, tool: w ? 'java' : 'mvn' }] };
  }],
  [/^(build|settings)\.gradle(\.kts)?$/, (ctx) => {
    const w = wrapper(ctx, 'gradlew'); const g = w ? 'sh ./gradlew' : 'gradle';
    return { ecosystem: 'Java/Kotlin (Gradle)', steps: [{ kind: 'build', cmd: `${g} assemble`, tool: w ? 'java' : 'gradle' }, { kind: 'test', cmd: `${g} test`, tool: w ? 'java' : 'gradle' }] };
  }],
  [/\.sln$|\.(cs|fs|vb)proj$/, simple('.NET', 'dotnet', [['install', 'dotnet restore'], ['build', 'dotnet build --no-restore'], ['test', 'dotnet test --no-restore']])],
  ['composer.json', (ctx) => ({ ecosystem: 'PHP', steps: [
    { kind: 'install', cmd: 'composer install --no-interaction --no-progress', tool: 'composer' },
    ...(ctx.has('artisan') ? [{ kind: 'test', cmd: 'php artisan test', tool: 'php' }]
      : ctx.has('phpunit.xml') || ctx.has('phpunit.xml.dist') ? [{ kind: 'test', cmd: 'php vendor/bin/phpunit', tool: 'php' }] : []),
    { kind: 'audit', cmd: 'composer audit', tool: 'composer' }] })],
  ['Gemfile', (ctx) => ({ ecosystem: 'Ruby', steps: [
    { kind: 'install', cmd: 'bundle install', tool: 'bundle' },
    ...(ctx.has('bin/rails') ? [{ kind: 'test', cmd: 'bundle exec rails test', tool: 'bundle' }] : []),
    ...(ctx.under('spec/') ? [{ kind: 'test', name: 'rspec', cmd: 'bundle exec rspec', tool: 'bundle' }] : []),
    { kind: 'audit', cmd: 'bundle-audit check --update', tool: 'bundle-audit' }] })],
  ['mix.exs', simple('Elixir', 'mix', [['install', 'mix deps.get'], ['build', 'mix compile'], ['test', 'mix test']])],
  ['pubspec.yaml', (ctx) => {
    const t = /^\s*flutter:/m.test(ctx.text) ? 'flutter' : 'dart';
    return { ecosystem: t === 'flutter' ? 'Flutter' : 'Dart', role: t === 'flutter' ? 'frontend' : undefined,
      steps: [{ kind: 'install', cmd: `${t} pub get`, tool: t }, { kind: 'lint', cmd: `${t} analyze`, tool: t }, ...(ctx.under('test/') ? [{ kind: 'test', cmd: `${t} test`, tool: t }] : [])] };
  }],
  ['Package.swift', simple('Swift', 'swift', [['build', 'swift build'], ['test', 'swift test']])],
  ['build.sbt', simple('Scala', 'sbt', [['build', 'sbt compile'], ['test', 'sbt test']])],
  ['stack.yaml', simple('Haskell', 'stack', [['build', 'stack build'], ['test', 'stack test']])],
  ['build.zig', simple('Zig', 'zig', [['build', 'zig build']])],
  ['project.clj', simple('Clojure', 'lein', [['build', 'lein check'], ['test', 'lein test']])],
  ['dune-project', simple('OCaml', 'dune', [['build', 'dune build'], ['test', 'dune test']])],
  ['foundry.toml', simple('Solidity', 'forge', [['build', 'forge build'], ['test', 'forge test']])],
  [/^deno\.jsonc?$/, simple('Deno', 'deno', [['lint', 'deno lint'], ['test', 'deno test']])],
  ['CMakeLists.txt', simple('C/C++ (CMake)', 'cmake', [['build', 'cmake -S . -B build && cmake --build build'], ['test', 'ctest --test-dir build --output-on-failure --no-tests=error', 'ctest']])],
];

function jsProject(ctx, workspaceRoots) {
  const pkg = json(ctx.text);
  if (!pkg) return { ecosystem: 'JavaScript/TypeScript', problem: 'package.json is not valid JSON', steps: [] };
  const ws = workspaceRoots.find((w) => w.dir !== ctx.dir && (w.dir === '' || ctx.dir.startsWith(`${w.dir}/`)));
  const lockAt = (dir) => {
    const has = (f) => ctx.all.has(dir ? `${dir}/${f}` : f);
    if (has('pnpm-lock.yaml')) return ['pnpm', 'pnpm install --frozen-lockfile'];
    if (has('yarn.lock')) return ['yarn', has('.yarnrc.yml') ? 'yarn install --immutable' : 'yarn install --frozen-lockfile'];
    if (has('bun.lockb') || has('bun.lock')) return ['bun', 'bun install --frozen-lockfile'];
    if (has('package-lock.json') || has('npm-shrinkwrap.json')) return ['npm', 'npm ci'];
    return ['npm', 'npm install --no-package-lock', true];
  };
  const [pm, install, noLock] = lockAt(ws ? ws.dir : ctx.dir);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const find = (map) => Object.keys(map).filter((k) => k in deps).map((k) => map[k]);
  const both = find(JS_BOTH), front = find(JS_FRONT), back = find(JS_BACK);
  const role = both.length || (front.length && back.length) ? 'full stack' : front.length ? 'frontend' : back.length ? 'backend' : 'other';
  const scripts = pkg.scripts || {};
  const steps = [];
  if (!ws) steps.push({ kind: 'install', cmd: install, tool: pm });
  const add = (kind, names) => {
    const name = names.find((n) => scripts[n]);
    if (name && !/no test specified/.test(scripts[name])) steps.push({ kind, cmd: `${pm} run ${name}`, tool: pm });
  };
  add('lint', ['lint']);
  add('types', ['typecheck', 'type-check', 'check-types', 'check:types']);
  add('build', ['build']);
  add('test', ['test', 'test:unit', 'test:ci']);
  if (pm === 'npm' && !ws && !noLock) steps.push({ kind: 'audit', cmd: 'npm audit --omit=dev --json', tool: 'npm' });
  return {
    ecosystem: 'JavaScript/TypeScript', role, frameworks: [...both, ...front, ...back], steps,
    needsInstallFrom: ws ? ws.dir : undefined,
    noLockfile: Boolean(noLock) && !ws && Object.keys(deps).length > 0,
    start: scripts.start ? `${pm} run start` : scripts.dev ? `${pm} run dev` : undefined,
  };
}

function pyProject(ctx) {
  const py = process.platform === 'win32' ? '{venv}\\Scripts\\python.exe' : '{venv}/bin/python';
  const sys = process.platform === 'win32' ? 'python' : 'python3';
  const deps = ctx.has('requirements.txt') ? '-r requirements.txt' : ctx.has('pyproject.toml') || ctx.has('setup.py') ? '.' : '';
  const tests = ctx.files.some((f) => /(^|\/)(test_[^/]+|[^/]+_test|tests)\.py$/.test(f));
  const steps = [{ kind: 'install', cmd: `${sys} -m venv ${q('{venv}')} && ${q(py)} -m pip install -q ${deps ? `${deps} ` : ''}pytest`, tool: sys }];
  if (ctx.has('manage.py')) {
    steps.push({ kind: 'lint', cmd: `${q(py)} manage.py check`, tool: sys });
    if (tests) steps.push({ kind: 'test', cmd: `${q(py)} manage.py test`, tool: sys });
  } else if (tests) steps.push({ kind: 'test', cmd: `${q(py)} -m pytest -q`, tool: sys });
  steps.push({ kind: 'audit', cmd: `pip-audit ${ctx.has('requirements.txt') ? '-r requirements.txt' : '.'}`, tool: 'pip-audit' });
  return { ecosystem: 'Python', steps };
}

const PY_MANIFESTS = ['requirements.txt', 'pyproject.toml', 'setup.py', 'Pipfile', 'manage.py'];

export function detect(root) {
  const { files, truncated } = walk(root);
  const all = new Set(files);
  const counts = {};
  const byDir = new Map();
  for (const f of files) {
    const ext = path.extname(f).slice(1).toLowerCase();
    if (LANGUAGES[ext]) counts[LANGUAGES[ext]] = (counts[LANGUAGES[ext]] || 0) + 1;
    const dir = path.posix.dirname(f) === '.' ? '' : path.posix.dirname(f);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(path.posix.basename(f));
  }
  const workspaceRoots = [...byDir].filter(([dir, names]) => names.includes('package.json')
    && (names.includes('pnpm-workspace.yaml') || json(read(root, dir ? `${dir}/package.json` : 'package.json'))?.workspaces))
    .map(([dir]) => ({ dir }));

  const projects = [];
  const covers = (eco, dir) => projects.some((p) => p.ecosystem === eco && (p.dir === '' || p.dir === dir || dir.startsWith(`${p.dir}/`)));
  for (const [dir, names] of [...byDir].sort((a, b) => a[0].split('/').length - b[0].split('/').length || a[0].localeCompare(b[0]))) {
    const full = (n) => (dir ? `${dir}/${n}` : n);
    const make = (text) => ({ dir, text, all, files: dir ? files.filter((f) => f.startsWith(`${dir}/`)) : files, has: (n) => all.has(full(n)), under: (p) => files.some((f) => f.startsWith(full(p))) });
    const push = (found, manifest) => {
      const where = dir || 'root';
      const slug = `${where}-${found.ecosystem}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
      const frameworks = found.frameworks || BACKENDS.filter(([re]) => re.test(found.text || '')).map(([, n]) => n);
      projects.push({
        id: slug, dir, manifest: full(manifest), ecosystem: found.ecosystem,
        role: found.role || (frameworks.length ? 'backend' : 'other'), frameworks,
        problem: found.problem, noLockfile: found.noLockfile, needsInstallFrom: found.needsInstallFrom, start: found.start,
        steps: found.steps.map((s) => ({ id: `${slug}:${s.name || s.kind}`, ...s })),
      });
    };
    if (names.includes('package.json')) push(jsProject(make(read(root, full('package.json'))), workspaceRoots), 'package.json');
    const pyFile = PY_MANIFESTS.find((n) => names.includes(n));
    if (pyFile && !covers('Python', dir)) {
      const text = PY_MANIFESTS.filter((n) => names.includes(n)).map((n) => read(root, full(n))).join('\n');
      push({ ...pyProject(make(text)), text }, pyFile);
    }
    for (const [match, build] of ECOSYSTEMS) {
      const name = names.find((n) => (typeof match === 'string' ? n === match : match.test(n)));
      if (!name) continue;
      const text = read(root, full(name));
      const found = build(make(text));
      // Nested modules of one build are covered by the outermost one; Go modules stand alone.
      if (found.ecosystem !== 'Go' && covers(found.ecosystem, dir)) continue;
      push({ ...found, text }, name);
    }
    if (names.includes('index.html') && !projects.some((p) => p.dir === '' || p.dir === dir || dir.startsWith(`${p.dir}/`))) {
      push({ ecosystem: 'Static website', role: 'frontend', frameworks: [], steps: [] }, 'index.html');
    }
  }
  const langs = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, files: n }));
  return { languages: langs, projects, docker: files.filter((f) => /(^|\/)(Dockerfile|compose\.ya?ml|docker-compose\.ya?ml)$/.test(f)), fileCount: files.length, truncated };
}
