# Architecture

How Articula is built, for people who work on it. The rest of this guide says what it does. What every file of the code is for is in [ARCHITECTURE.md](https://github.com/paperboatlab/articula/blob/main/ARCHITECTURE.md) in the repository.

## The parts

Articula is two programs, a web page and a small server on the same computer. The server gives the page your files and passes its questions on to OpenModelica:

![[diagrams/architecture-1.diagram.svg]]

*The window talks only to the server. For OpenModelica, the server asks Paperboat's service `paperboatd` for a session, and then sends its questions there.*

| Part | What it does | Where |
| --- | --- | --- |
| Window | Draws the diagram, the text, the plots and the dialogs | `src/`, in TypeScript with React |
| Server | Reads and writes the folder, asks OpenModelica, starts the runs and makes the exports. The commands `articula check` and `articula export` are the same program | `server/`, in C++ |
| Paperboat's service | Starts OpenModelica in a container | `paperboatd`, in [Paperboat](https://github.com/paperboatlab/paperboat) |
| OpenModelica | Holds the models, checks them and builds the programs that run | Its compiler, `omc` |
| Front of a shared hub | Signs the guests in, and joins what several people type into one text | `share/`, in TypeScript on Node |

The menus, the tree of files, the text editor and the dialogs are the same in every app. They come from Paperboat's own library, [paperboat-ui](https://github.com/paperboatlab/paperboat-ui).

The window and the server exchange messages in JSON over a WebSocket. Each request has a number, which comes back with the answer, and the name of an operation, such as `open`, `save` or `simulate`. The operation `omc` carries one question in OpenModelica's own language.

## What happens when you connect two parts

1. The window turns the new wire into a call, such as `addConnection(R1.n, C1.p, …)`, and sends it to the server.
2. The server looks whether the function is on its list, and passes the call on to OpenModelica, which adds the wire to the model in its memory.
3. The window asks for the model again and draws it as OpenModelica now has it. So it never shows something that OpenModelica doesn't know.
4. Soon after, it asks for a check. The equations and unknowns in the notch and the marks on the parts come from the answer.
5. When you save, the server makes the same change in the text of the file and leaves the rest of it alone.

Undo works the same way: the window compares the model before and after a step, and sends the calls that lead back.

## What happens when you press Simulate

1. The window sends the name of the model, the setup and the signals at its inputs.
2. The server has OpenModelica translate and compile the model. When only values have changed since the last run, it takes the program that is there.
3. The program runs in the container and writes its result into the work folder. The server passes on what it says meanwhile. When the page that asked for the run is gone, the server stops it, except in a shared hub, where others watch it.
4. The server reads from it the variables that the window asks for, and the window draws the curves. When the run has stopped early, the server reads from the program's log what went wrong and in which line.

[[concepts/runs|Runs]] tells the same from the side of the model.

## Rules the code keeps

| Rule | What follows from it |
| --- | --- |
| OpenModelica holds the model | Articula has no second description of a model. What a file says is what OpenModelica reads in it, and the file opens in any other Modelica program. |
| The window asks only the server | It knows nothing of containers, and is the same page in a browser and in Paperboat. |
| Only listed calls | A question from the window is one call of a function on a list, `allowed()` in `server/src/omc.cpp`. None of them starts a program. |
| OpenModelica starts through `paperboatd` only | Articula has no process or container of its own to look after. |
| OpenModelica sees four folders | The open folder, a work folder, the packages of the folder and your libraries. It can't write the last two. |
| One server, one folder | A model from another folder switches the window to that folder, and OpenModelica starts with that one. |
| An example isn't changed | Every operation that writes refuses a file of an example. |
| Only this computer is let in | The server listens on 127.0.0.1 and turns away a page of another site. On Linux and macOS it also asks the system whose program is at the other end of a connection, and answers only the programs of the user it runs as, and on Linux root's too. [[guides/share/work-in-a-shared-hub\|Sharing]] is the one exception, and it goes through the front. |
| A page belongs to one start of the server | The server takes a new id each time and refuses a request with another one. So a page left open can't write through a later server. |
| Icons of a library are its own | They are drawn from the library's text in Articula's colours, and none is drawn by hand. |
| Settings belong to all apps | The server changes them only through `paperboat settings set`. Hubs it only reads. |

## Build it and change it

You need Node 22.18 or newer, CMake, Ninja and a compiler for C++20. Clone the [repository](https://github.com/paperboatlab/articula), and then:

```sh
npm ci
npm run build
npm run build:server
bin/articula ~/models
```

The last line prints an address to open in a browser. To check and run models, it also needs `paperboatd`, which comes with Paperboat, and Podman or Docker.

`npm run check` checks the form and the types of your change in a few seconds. `npm test` runs the tests of the window and `npm run test:server` those of the server, both in a sandbox: they get a Paperboat of their own, and touch none of your models. A test that needs OpenModelica, Chrome or Simplicial's C++ library is skipped when it isn't there, and says so. To run some of the server's tests, name them:

```sh
scripts/sandbox.sh -- server/build/articula_tests "[modelica]"
```

After a change to a command, a key, a setting, a panel or a message, run `npm run docs:export` too: [[technical/index#write-the-guide|Inside Articula]] explains why. ARCHITECTURE.md has a list of where to make the usual changes.

## See also

- **Concepts:** [[concepts/openmodelica|OpenModelica and Articula]], [[concepts/runs|Runs]], [[concepts/models-and-text|Models and text]]
- **For developers:** [[technical/files|What the server reads and writes]], [[technical/station-generator|The station generator]], [Write an app](pb:paperboat/develop/writing-an-app)
