---
help: ["articula.dialog.settings"]
---

# Settings

{menu}`File > Settings…` ({kbd}`Ctrl ,`) opens one window, the same in every Paperboat app, with its pages on the left. A change applies at once; there is no Save.

- **General**: the theme, Light, Dark or System (follows your system), and the interface scale, Compact (75 %), Default or Large (125 %), which sizes text, icons and keys alike. They are the settings every Paperboat app shares: they live in `settings.json` in Paperboat's folder (`$PAPERBOAT_HOME`, else `~/.local/share/paperboat`), every app starts in them, and a change in one is written there. {menu}`View > Theme` picks the theme too.
- **Articula**: OpenModelica (omc's version and how it runs; **Libraries…**, your Modelica libraries, in every workspace), Simulation (**Simulation setup…**, kept per model or in the model) and Export (**Export station…**).
- **Editor**: the text editor's look (theme, font, size, line height), typing (tab size, wrap lines, autocomplete, close brackets, lint), **Preview tabs** (under Tabs, on by default: a model you only look at shows in one italic tab that the next one replaces) and **Keys**: Standard, Vim or Helix. In Vim and Helix, `:w` saves the model's `.mo` (in an example it says the example is read-only), and Articula's own shortcuts ({kbd}`Ctrl B`, {kbd}`Ctrl R`, {kbd}`Ctrl K`…) still go first. They live in the user config file `articula.toml`: `~/.config/paperboat/` (`$XDG_CONFIG_HOME`) on Linux and macOS, `%APPDATA%\paperboat\` on Windows. The first run writes it with every key commented.
- **Hub**, while Articula works in a hub: its name and folder, **Switch hub…** and **Close hub**. The hub's own settings (its author, history, what it leaves out) are set in Malachite.
- **Shortcuts**: every key of Articula's commands, by menu. {menu}`Help > Keyboard shortcuts` ({kbd}`Ctrl /`) opens Settings on this page.
