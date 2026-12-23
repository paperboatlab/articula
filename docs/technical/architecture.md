# Architecture

Articula is a C++ server and a React page.

- The **server** owns the open folder or hub, holds one `omc` session and answers the page's requests. It also runs from the command line.
- The **page** talks only to the server, over `articula/0`: JSON messages on a WebSocket on the local computer.
- The server never starts `omc` itself. It leases a session from `paperboatd`, Paperboat's daemon, and maps host paths to the session's folders and back.

```mermaid
flowchart LR
  P["page"] -- "articula/0, WebSocket" --> S["server"]
  S -- "paperboat runtime" --> O["omc"]
```

The map of the code is in [ARCHITECTURE.md](https://github.com/paperboatlab/articula/blob/main/ARCHITECTURE.md), and how to build and test is in the [README](https://github.com/paperboatlab/articula/blob/main/README.md).

## See also

- [[technical/files|What the server reads and writes]]
- [[concepts/openmodelica|OpenModelica and Articula]]
