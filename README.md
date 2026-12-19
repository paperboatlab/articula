> [!NOTE]
> Versions before 1.0.0 are pre-release software and may change.

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/banner-dark.webp">
    <img src=".github/readme/banner-light.webp" width="382" alt="Paperboat Articula">
  </picture>
</h1>

Articula is an acausal modelling app: an OpenModelica editor with a library browser, a diagram, the model's text, a
model check, and Simulate. It is part of [Paperboat](https://github.com/paperboatlab/paperboat).

To install and use it, read the docs: <https://paperboatlab.org/apps/articula/>.

## Build

Needs Node 22.18 or later, CMake, Ninja and a C++20 compiler.

```sh
npm ci && npm run build      # the page, into dist/
npm run build:server         # the server, into server/build/
```

## Run

```sh
bin/articula ~/models                          # or, installed: paperboat app install articula --from .
```

omc runs through `paperboatd` (the `paperboat-cli` package, or `PAPERBOATD=/path/to/paperboatd`) with podman or
docker.

## Test

```sh
npm run typecheck && npm test
npm run test:server
```

Tests that need omc, Chrome or Simplicial's SDK skip without them; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Next

- [User docs](https://paperboatlab.org/apps/articula/) (sources in [`docs/`](docs/), a Malachite hub read in Malachite reader)
- [ARCHITECTURE.md](ARCHITECTURE.md): the map of the code
- [CONTRIBUTING.md](CONTRIBUTING.md): checks, releases, docs fixes
- [@paperboatlab/ui](https://github.com/paperboatlab/paperboat-ui): the UI kit the page is built on

## Licence

GNU General Public License version 3 (see [LICENSE](LICENSE)).
