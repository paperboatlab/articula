# Keyboard shortcuts

Every key of Articula. The window lists its commands with their keys too: press {kbd}`Ctrl /` outside the text, or choose {menu}`Help > Keyboard shortcuts`.

On a Mac, {kbd}`Cmd` takes the place of {kbd}`Ctrl`, and {kbd}`Option` that of {kbd}`Alt`. Only the key of the Console keeps {kbd}`Ctrl` there.

## Commands with a key

```reference keys
```

## On the diagram

| Keys | What they do |
| --- | --- |
| {kbd}`/` | Adds a part by its name. With a wire selected, the part goes into the wire |
| {kbd}`R`, {kbd}`Shift R` | Turns the selected parts to the right, or to the left |
| {kbd}`F` | Flips them left to right |
| {kbd}`Alt F` or {kbd}`Shift F` | Flips them top to bottom |
| {kbd}`Ctrl D` | Makes a copy with the same values |
| {kbd}`Delete` or {kbd}`Backspace` | Removes the parts with their wires, the selected wire, or the selected drawing |
| {kbd}`Esc` | Ends the selection, or gives up the drag of a wire |
| {kbd}`?` | Lists what the mouse and the keys do on a diagram |

With the mouse:

| Gesture | What it does |
| --- | --- |
| Click a part | Selects it, and opens its values beside it |
| {kbd}`Ctrl` and a click | Selects one more part, or takes it out of the selection |
| {kbd}`Shift`, and drag over the empty diagram | Selects everything in the box |
| Double-click a part | Opens the dialog with all its parameters |
| Double-click a text that is drawn on the diagram | Opens it for typing. {kbd}`Enter` keeps the new words, {kbd}`Esc` goes back to the old ones |
| Click a wire | Selects it. Drag a small square on it to move that stretch |
| Drag from one connector to another | Joins the two with a wire |
| {kbd}`Ctrl` and drag from a wire, or drag from it with the right button | Pulls a branch out of the wire |
| Drag a wire just beside a connector where it ends | Moves that end to another connector. Let go on the empty diagram, and the wire is removed |
| Drag the empty diagram, turn the wheel | Moves the view, and zooms |

## In the text

| Keys | What they do |
| --- | --- |
| {kbd}`Ctrl F` | Opens the search, which also replaces |
| {kbd}`F3`, {kbd}`Shift F3` | Goes to the next match, or the one before |
| {kbd}`Ctrl /` | Turns the lines into comments, or back |
| {kbd}`Tab`, {kbd}`Shift Tab` | Moves the lines in, or out |
| {kbd}`Ctrl D` | Selects the word |
| {kbd}`Alt L` | Selects the line |
| {kbd}`Alt Up`, {kbd}`Alt Down` | Moves the line up, or down |
| {kbd}`Shift Alt Up`, {kbd}`Shift Alt Down` | Copies the line above, or below |
| {kbd}`Ctrl Shift K` | Deletes the line |
| {kbd}`Ctrl Alt G` | Goes to the line whose number you type |
| {kbd}`Ctrl Home`, {kbd}`Ctrl End` | Goes to the first line, or the last |
| {kbd}`Esc` | Closes the search |

With the [[reference/settings#editor|keys of Vim or Helix]], the text takes theirs. The commands of Articula go before them: {kbd}`Ctrl R` simulates, and {kbd}`Ctrl B` folds the panel at the left. To redo, press {kbd}`Ctrl Shift Z`.

## In the icon

| Keys | What they do |
| --- | --- |
| {kbd}`Ctrl` or {kbd}`Shift` and a click | Selects one more shape |
| {kbd}`Ctrl D` | Copies the selected shapes |
| {kbd}`Delete` or {kbd}`Backspace` | Removes them |
| {kbd}`Alt Up`, {kbd}`Alt Down` | In **Layers**: moves the shape towards the front, or the back |
| {kbd}`Esc` | Ends the selection, and puts the drawing tool away |

## In a plot

Click the plot first.

| Keys | What they do |
| --- | --- |
| {kbd}`C` | Shows two upright lines to measure between, or hides them |
| {kbd}`Z` | Zooms to the box that you drag next |
| {kbd}`G` | Shows or hides the grid |
| {kbd}`A` or {kbd}`Home` | Goes back to the whole curve |
| {kbd}`Esc` | Leaves the zoom, or lets a marked point go |

## In the 3D view

| Keys | What they do |
| --- | --- |
| {kbd}`Space` | Stops the motion, or starts it |
| {kbd}`F` | Shows the whole motion again, as at first. Click the view before that |

## In Files and in the Library

**Files** has the same keys in every Paperboat app: [the tree of files](pb:paperboat/reference/shortcuts#the-tree-of-files). In the Library, {kbd}`Tab` goes to the cards, {kbd}`Enter` places the part of the card, and {kbd}`Esc` clears the search field.

## One key in several places

A few keys do what fits the place where you are.

| Key | Where | What it does |
| --- | --- | --- |
| {kbd}`Ctrl /` | In the text | Turns lines into comments, or back |
| | Elsewhere | Shows the list of keys |
| {kbd}`F1` | With a part, a class in the Library or a name in the text | Opens [[reference/interface#help\|Help]] with what the author wrote about the class |
| | Elsewhere | Opens this guide at the section about the panel or dialog you are in |
| {kbd}`Ctrl Z` | On the diagram, in the icon, in the text | Takes back your last change there |
| | In **Files** | Takes back the last move, new name or deletion |
| {kbd}`Ctrl D` | On the diagram, in the icon | Copies the part or the shape |
| | In the text | Selects the word |
| {kbd}`Ctrl C` | While a model runs, with nothing selected | Stops the run |
| | Elsewhere | Copies what is selected |

## Tips

- In a browser, {kbd}`Ctrl W`, {kbd}`Ctrl N` and a few others belong to the browser. A Paperboat window has them all.
- In an example, the keys that select, search and copy work. A key that would change the model says that it is read-only.
- The commands for screenshots have no key. Press {kbd}`Ctrl K` and type `screenshot`.

## See also

- **Topics:** [[guides/write/draw-a-diagram|Draw a diagram]], [[guides/write/edit-as-text|Write a model as text]]
- **Reference:** [[reference/commands|Commands]], [Keyboard shortcuts of every app](pb:paperboat/reference/shortcuts)
