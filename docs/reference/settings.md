# Settings

{menu}`File > Settings…` ({kbd}`Ctrl ,`) opens the settings. A change takes effect at once, in every open window, and there is nothing to save.

| Page | What it has |
| --- | --- |
| **General** | The theme, the size of everything in the window, and how other apps open |
| **Articula** | OpenModelica and the libraries, and the way to two dialogs for the open model |
| **Editor** | How the text of a model looks, and how typing works |
| **Hub** | The hub that you work in |
| **Shortcuts** | Every command that has a key |

All Paperboat apps share what you choose on **General** and **Editor**: the theme that you set in Articula is also the theme of Julix. The page **General** is explained in [Settings in every app](pb:paperboat/reference/settings). **Hub** is there only while a hub is open. What a guest in a [[guides/share/work-in-a-shared-hub|shared hub]] chooses stays in their own browser, and changes nothing for the host.

## Editor

| Setting | Choices | At first |
| --- | --- | --- |
| **Theme** | Follow the app, Fleet, Paperboat, or one of your own | Fleet |
| **Font** | IBM Plex Mono, System mono, Serif | IBM Plex Mono |
| **Size** | 11, 12, 12.5, 13, 14, 15 or 16 px | 12.5 px |
| **Line height** | 20, 22, 24, 26 or 28 px | 20 px |
| **Keys** | Standard, Vim, Helix | Standard |
| **Tab size** | 2, 4 or 8 spaces | 4 |
| **Wrap lines** | On, off | Off |
| **Autocomplete** | On, off | On |
| **Close brackets** | On, off | On |
| **Lint** | On, off | On |
| **Preview tabs** | On, off | On |

**Theme** is about the colours of the text. The theme of the window is on **General**.

With the **Keys** of Vim or Helix, the mode and the `:` line show below the text, and `:w` saves. The commands of Articula [[reference/shortcuts#in-the-text|keep their keys]].

**Autocomplete** and **Lint** are for the other apps. Articula completes no names, and it always marks what OpenModelica can't read in a model.

With **Preview tabs**, all models that you only look at share one tab in italics. Turn it off, and each of them opens in a tab that stays.

## Articula

This page shows what Articula works with, and leads to what you set for a model.

| Row | What it has |
| --- | --- |
| **omc** | The version of OpenModelica, whether it runs, and where: in Podman, in Docker or on this computer |
| **Libraries** | **Libraries…** opens the [[guides/organise/manage-libraries\|Modelica libraries]] that you have |
| **Solver** | **Simulation setup…** opens the [[reference/simulation-settings\|settings of a run]]. Every model has its own, so open one first |
| **Station** | **Export station…** makes a [[guides/share/export-a-station\|station for Simplicial]] from the open model |

*Stopped: the next call starts a new session* means that OpenModelica has ended. The next check or run starts it again, and the model stays as it is.

```reference settings
```

## Hub

| Row | What it does |
| --- | --- |
| **Name**, **Folder** | Say which hub is open, and where it is |
| **Switch hub** | **Switch hub…** opens the list of your hubs. Articula asks about changes that aren't saved |
| **Close hub** | Goes back to the Start page. The hub and its files stay |

What belongs to the hub itself, such as how long it keeps old versions, you set in Malachite: [Change a hub's settings](pb:paperboat/guides/hubs/settings).

## In a terminal

`paperboat settings set` changes settings without a window. This gives the text larger letters, and breaks long lines at the edge of the window:

```sh
paperboat settings set '{"editor.fontSize": 14, "editor.wrap": true}'
```

It prints every setting that you have changed:

```text
{
  "editor.fontSize": 14,
  "editor.wrap": true,
  "moved.articula.toml": true,
  "rev": 9,
  "version": 1
}
```

The other lines belong to Paperboat. `moved.articula.toml` says that Articula has taken over the settings of a file `articula.toml`, if there was one, and doesn't read it again. With `null` as its value, a setting goes back to what it was at first. The Paperboat guide has the [name of each setting](pb:paperboat/reference/settings#editor).

These variables of the environment change where Articula looks:

| Name | What it says |
| --- | --- |
| `PAPERBOAT_HOME` | Paperboat's folder, with the settings and what is installed. Without it, `~/.local/share/paperboat` |
| `ARTICULA_WORKSPACE` | The folder for a new model while no folder is open. Without it, `Documents/paperboat/articula` |
| `PAPERBOAT_BIN` | The `paperboat` command that Articula runs |

## What the window remembers

The browser keeps how you left the window, so another browser starts without it:

- which panels are folded, and how wide they are,
- the plots of each model, and its [[reference/simulation-settings#keep-in-the-model|simulation setup]], if it isn't kept in the model,
- which folders are open in **Files**, and whether it shows only Modelica files,
- what you exported and imported last, and what you used lately in the search.

Plots and setups are kept by the name of the model. Two models called `Tank` in two folders share them.

Open tabs and the results of a run aren't kept. [[guides/share/export-results|Export results]] shows how to save a run.

## See also

- **Topics:** [[guides/run/set-up-openmodelica|Set up OpenModelica]], [[guides/run/set-up-a-simulation|Set up a simulation]]
- **Reference:** [[reference/shortcuts|Keyboard shortcuts]], [[reference/simulation-settings|Simulation settings]], [Settings in every app](pb:paperboat/reference/settings)
