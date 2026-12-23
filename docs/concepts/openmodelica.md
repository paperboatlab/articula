# OpenModelica and Articula

OpenModelica's compiler, `omc`, reads, checks, flattens, simulates and exports your models. Articula is the editor around it, and keeps one `omc` session for each open folder or hub.

## Why

One compiler gives the same answers in the editor, in a run and in an export.

## In practice

- `omc` sees the open folder or hub, and the libraries you installed. A model opened from elsewhere makes Articula switch to its folder.
- If `omc` stops, the next call starts a new session and loads again what was there.
- A call to `omc` is limited to 5 minutes, and a linearisation to 10.
- Checking and reading a model can make `omc` evaluate code. Articula asks `omc` to check, flatten and describe a folder's code only when it declares no external function and uses nothing that runs or writes on your computer. Otherwise it says so, and **Simulate** or **Export**, which you ask for, runs it. Open only folders you trust before you do.

## See also

- [[guides/run/set-up-openmodelica|Set up OpenModelica]]
- [Runtimes and containers (Paperboat)](pb:paperboat/concepts/runtimes)
