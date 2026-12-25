# Contributing

Start with [ARCHITECTURE.md](ARCHITECTURE.md), the map of the code. Building and running are in the
[README](README.md).

## Before you open a pull request

Run what CI runs:

```sh
npm run typecheck
npm run docs:export -- --check   # docs/export/ and said.hpp match the code
npm run build && npm test
npm run build:server && npm run test:server
malachite hub site docs <out> --check && node scripts/docs-offline.ts <out>   # the docs hub (Malachite 0.18.0)
```

Tests that need what your machine lacks skip and say why: the browser tests need the built server and page and
Chrome (`CHROME`); the `[omc]` tests need `paperboatd` (the `paperboat-cli` package); the `[station]` tests need
Simplicial's SDK (`Paperboat_DIR`) with CMake and Ninja. [ARCHITECTURE.md › Tests](ARCHITECTURE.md#tests) says
which test is which, and [scripts/README.md](scripts/README.md) what each script does and when CI runs it.

A change users can see updates the matching page in [`docs/`](docs/) in the same pull request. After changing a
command, setting, message or help id, run `npm run docs:export` and commit what it writes.

## Releases

Pushing a tag `v<version>`, with `<version>` as in `package.json`, publishes the release that
`paperboat app install articula` downloads (Linux x86_64).

## Docs fixes after a release

The site's default docs come from the `release` branch: the latest release tag, plus docs fixes for it. A fix for
the released version is a pull request against `release`, and lands on `main` too. Docs for what is on `main` but
not released stay on `main`, and no code goes on `release`. At each release, `release` moves to the new tag. The
routine: [Release branches](https://github.com/paperboatlab/paperboatlab.github.io#release-branches-docs-fixes-after-a-release).
