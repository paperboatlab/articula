# Set up OpenModelica

Do this once on each computer. Without OpenModelica, Articula cannot check, simulate or export.

> [!note] Picture: articula-set-up-openmodelica-runtime-key
> **Shows:** the list that the OpenModelica key opens.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open; OpenModelica runs in a container; its key in the bar pressed.
> **Crop:** the right end of the bar and the list below it.
> **Alt:** A list with OpenModelica, its version and how it runs.
> **Caption:** The key in the bar shows the version of OpenModelica and where it runs.

Paperboat runs OpenModelica as its `omc` runtime, in a container with podman or docker. Articula can also use an `omc` installed on your computer and on your `PATH`.

## Steps

1. Install podman or docker.
2. Install Articula from Paperboat, which downloads the `omc` runtime too. `paperboat runtime pull omc` downloads it by hand.
3. Check the key at the top of the window. It shows **OpenModelica** and its version.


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
