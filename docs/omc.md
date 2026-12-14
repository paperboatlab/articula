---
help: ["articula.dialog.load-library", "articula.dialog.libraries"]
---

# OpenModelica (omc)

omc is Paperboat's `omc` runtime: the pinned `openmodelica/openmodelica` image, run by `paperboatd` (started on demand, as the `paperboat` CLI starts it) with no network. Articula holds one session per workspace; the workspace is mounted for omc to read and save, simulations build in the session's own work folder, and libraries are yours, installed once for every workspace (Paperboat's user scope for omc), which every session reads.

- `paperboat runtime list` shows the runtime and where it can run; `paperboat runtime pull omc` pulls the image (`paperboat app install articula` does).
- `paperboat runtime ps` lists the running sessions; the Launcher's Runtimes page shows them too.
- `paperboat package list|add|remove omc <library>` manages the libraries, yours in every folder: the network is allowed for that step only.

In Articula, the runtimes key in the bar shows omc's state; its Libraries… opens the library list: your libraries, in every workspace, as the window's tag, the key's footer and Settings say (`paperboat package list omc`), each installed with `paperboat package add omc <name>@<version>`, and Upgrade all adds each one's newest release from the OpenModelica index (the picker offers it first; a build of one to come, such as 4.2.0-dev, and a branch, such as master, come after). A library that came with a package (`paperboat addon list modelica-library` names its owner) changes only with that package: Switch to refuses it, naming the package (`paperboat package update <package>`), and Upgrade all leaves it as it is. A workspace's libraries from before (in its own package volume) still load first in it; the newest version of each is installed for you once, and one that can't be is not tried again. {menu}`Model > Manage runtimes…` opens the Launcher on {menu}`Runtimes > omc` (`paperboat launcher --page runtimes --runtime omc`). A session that fails starts again with the next call, loading again what the last one had; so does one whose answer can't be read (an omc the system's out-of-memory killer ended).
