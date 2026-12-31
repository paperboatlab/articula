# What the server reads and writes

Articula's server works on your files with your own rights. This page says which files it touches, how it writes one, and what a guest of a shared hub can reach. The rules are in `server/src/files.cpp` and `server/src/shared.cpp`.

## What it reads

Articula reads the files in the open folder or hub, and those of the libraries that it has loaded. A library can't be changed.

It follows a path to its end before it opens the file. One that leads out of these places, with `..`, as an absolute path or through a link in the folder, is refused with *… is outside the workspace …*.

OpenModelica sees less, because it runs in a container. It gets the open folder, a work folder, the packages of the folder and your libraries. The last two are there to read only.

## What it writes

| What | Where it goes |
| --- | --- |
| What you save, and new classes, pictures and data | Into the open folder or hub |
| What you delete in **Files** | Into the trash of the folder or hub: [[reference/formats#what-articula-keeps-for-itself\|File formats]] |
| **Save as** | Into the open folder, or to another place that you choose in the system's own dialog. There it must be a `.mo` file, and no link, and it can't lie in a library or in Paperboat's own folders. Articula then opens that folder. A browser has no such dialog and downloads the model |
| An export | In a hub, into the hub. In a folder, also to any other place that you type or choose. A file that is there already is replaced only when you say so |
| What Articula remembers | Into Paperboat's folder: the recent models, the settings, and which code you have allowed |
| The curves of the last runs | Into Paperboat's folder, under `cache/articula/runs/`, never into yours. They go when you open another folder or Articula ends. Together they take at most 2 GiB and half of the free disk |
| A pinned run | Into the open folder under `.articula/runs/`, or into the hub under `.paperboat/articula/runs/`, as one results file (`.pbr`) |
| A Board | Into the open folder under `.articula/boards/`, or into the hub under `.paperboat/articula/boards/` |
| What a run or an export needs on the way | Into the folder for temporary files, with names that begin with `articula`. The folder of an export is open to you alone, and goes when the export ends |

Nothing is written into an example, wherever it lies.

## How a file is written

- **As a whole.** The new text goes into a second file beside the old one. When it is safely on the disk, it takes the place of the old one. If something goes wrong on the way, such as a full disk, the old file is still there as it was, and a message says *cannot write …* with the reason.
- **Only where it changed.** A change on the diagram is made in the text of the class. All other bytes of the file stay, with your comments, the order and the ends of the lines.
- **Not over the work of others.** If another program has changed the file since Articula read it, a change on the diagram or the icon is made in the file as it is by then, so both are kept. When both changed the same thing, and always when you typed in the text, Articula asks you which one stays.
- **One at a time.** In a shared hub, Articula and the front of the hub may write the same model. So each of them holds it from reading to writing, with a file `.<name>.writing` beside the model. It is there for a few thousandths of a second. One that a crash has left is taken away after 5 seconds.
- **Not against its rights.** A file or folder that is read-only stays untouched.

## In a shared hub

The guests of a [[guides/share/work-in-a-shared-hub|shared hub]] work through the host's server, so it is stricter with them:

- A guest reads and writes files of the hub only. Hidden files, such as those in `.paperboat`, and files behind a link are left out.
- The packages of the hub, and a hub that lies inside it, are changed by the host only. The host's computer installs them.
- A guest sees each path from the folder of the hub, and the host's home folder as `~`. So no path shows the name of the host's account.
- A guest's questions to OpenModelica can only read. What a guest draws goes into the text of the file.
- A run needs the host's permission, because it starts a program on the host's computer.

## See also

- **Topics:** [[guides/organise/open-and-save|Open and save models]], [[guides/share/work-in-a-shared-hub|Work in a shared hub]]
- **Concepts:** [[concepts/workspaces|Folders and hubs]], [[concepts/openmodelica|OpenModelica and Articula]]
- **Reference:** [[reference/formats|File formats]]
- **For developers:** [[technical/architecture|Architecture]]
