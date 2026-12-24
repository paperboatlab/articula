# Open an example

Articula comes with finished models, from a single equation to a motor with its controller. Open one to see how something is built, or copy it and start from there.

[[tutorials/index#examples|Tutorials and examples]] shows them with a picture of each.

## Open and run

1. Press {kbd}`Ctrl K` and type `open example`.
2. Choose **Open example: 02 Mass-spring-damper**. It opens in a window of its own, and your folder stays as it was.
3. In that window, click `MassSpringDamper` in **Files**.
4. Press {kbd}`Ctrl R`.

> [!note] Picture: articula-open-examples-search
> **Shows:** the examples in Search.
> **State:** the package `paperboat-examples` installed; a folder open; {kbd}`Ctrl K` and `open example` typed.
> **Crop:** the search.
> **Place:** Also in `reference/interface.md`, section *Search*, after its first paragraph.
> **Alt:** Search with a list of examples.
> **Caption:** Type the name of an example, or a word of it.

The mass starts 10 cm from its rest position and swings about it, a little less each time, until it stands still after some ten seconds.

An example is read-only. You can look at everything, check it and run it, also with other parameter values.

## Copy it to change it

Press the key at the right of the line *This example is read-only. Copy it to make changes.* It says **Copy to** and the folder you came from, or **Copy to a folder…** when none was open. The copy opens in another window, in a folder with the example's name, and is yours to change.

## Get more examples

Packages of other people bring examples too. {kbd}`Ctrl K` lists those you don't have under **Examples in packages to install**. When you choose one, Articula shows what its package adds, and **Install and open** gets it.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| No examples in the list | They are in the package `paperboat-examples`. Install it on the **Packages** page of the Launcher, or with `paperboat package install paperboat-examples`. |
| The copy is refused | The folder already has something with the example's name. Copy to another folder, or rename the one that is there. |
| You exported something and can't find it | Nothing is written into an example. Its exports go to `paperboat/articula/exports` in your documents folder. |

## See also

- **Tutorials:** [[tutorials/index|Tutorials and examples]]
- **Topics:** [[guides/run/change-parameters|Run again with other values]], [[guides/organise/open-and-save|Open and save models]]
- **Paperboat:** [Open an example](pb:paperboat/guides/packages/examples)
