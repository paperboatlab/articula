# Set up OpenModelica

Do this once on each computer. Without OpenModelica, Articula cannot check, simulate or export.

Paperboat runs OpenModelica as its `omc` runtime, in a container with podman or docker. Articula can also use an `omc` installed on your computer and on your `PATH`.

## Steps

1. Install podman or docker.
2. Install Articula from Paperboat, which downloads the `omc` runtime too. `paperboat runtime pull omc` downloads it by hand.
3. Check the key at the top of the window. It shows **OpenModelica** and its version.

> [!note] Screenshot placeholder: articula-set-up-openmodelica-runtime-key
> **Shows:** the top bar with the OpenModelica key.
> **State:** OpenModelica up, no work running.
> **Label:** 1 the OpenModelica key with its version; 2 the Console key.
> **Crop:** the top bar. Light and dark.

## What you see

{menu}`Settings > Articula` shows the version of `omc` and how it runs.

## Variations

- **On a Mac:** OpenModelica has no Mac release. Install podman from podman.io, or OpenModelica's Mac pre-release from openmodelica.org/download/download-mac with Xcode's command line tools (`xcode-select --install`), and link `OMEdit.app/Contents/MacOS/omc` into `/usr/local/bin`. With podman, Paperboat starts podman's machine when it is stopped; `paperboat runtime machine init` makes one.
- **Other containers on a Mac:** podman machine and Colima are tested. Docker Desktop is not.
- **Versions and removal:** {menu}`Model > Manage runtimes…` opens the Launcher's runtimes.

## If it doesn't work

- See [[troubleshooting|Troubleshooting]] and the **Log** tab of the Console ({kbd}`` Ctrl ` ``).

## See also

- [Manage runtimes (Paperboat)](pb:paperboat/guides/launcher/runtimes)
- [[concepts/openmodelica|OpenModelica and Articula]]
