# Settings

{menu}`File > Settings…` ({kbd}`Ctrl ,`). Settings are kept in `settings.json`, in `$PAPERBOAT_HOME` or else `~/.local/share/paperboat`, shared by the Paperboat apps. `paperboat settings set` changes them from a terminal.

```reference settings
```

## Pages of the dialog

| Page | What is on it |
| --- | --- |
| General | Theme, size and how other apps' files open. The same in every app: [Settings (Paperboat)](pb:paperboat/reference/settings) |
| Articula | OpenModelica: the version of `omc` and how it runs, **Libraries…**; **Simulation setup…**; **Export station…** |
| Editor | The text editor: keys (Standard, Vim, Helix), theme, font, sizes, tabs, wrapping, completion and preview tabs. Shared with the other apps: [Settings (Paperboat)](pb:paperboat/reference/settings) |
| Hub | Only in a hub: name, folder, **Switch hub…** (with the Launcher) and **Close hub**. The hub's own settings are set in Malachite |
| Shortcuts | The keys |

## Old settings file

Editor settings once kept in `articula.toml` are moved into `settings.json` once. The old file is not read again.

## Environment variables

| Name | Meaning |
| --- | --- |
| `PAPERBOAT_HOME` | Paperboat's folder |
| `ARTICULA_WORKSPACE` | Where a new model goes with no folder open |
| `PAPERBOAT_BIN` | The `paperboat` command to run |

## See also

- [[reference/shortcuts|Shortcuts]]
