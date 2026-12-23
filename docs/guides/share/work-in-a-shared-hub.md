# Work in a shared hub

Do this to edit the same models with other people. The host shares a hub from their computer; guests use Articula in a browser.

> [!note] Picture: articula-work-in-a-shared-hub-text
> **Shows:** a model that two people edit, with both carets.
> **State:** the hub `Furuta Lab` shared; Mei and Ada have the same model open in the **Text** view; seen by Mei.
> **Crop:** the Text view.
> **Alt:** The text of a model with the caret of another person and their name.
> **Caption:** Mei sees where Ada types.

## Steps

1. The host runs `paperboat share <hub folder>`.
2. The host adds `--run-code` only if guests may run code. It is any code on the host's computer, as the host's user.
3. The host gives the guests the address and code that the command shows. From another computer a guest first forwards the share's port over SSH ([Share a hub](pb:paperboat/guides/hubs/share)).
4. A guest signs in and opens a model.

## What you see

Everyone sees the others' cursors and selections, and edits arrive as they are typed. There is no save conflict: each file has one live text.

## Variations

- **Without `--run-code`:** guests edit and look. Simulate, Check, the flat model, generating and exporting are refused.
- **Undo** is your own: the text and the diagram each keep your own history.
- **Sign out** in the hub window.

## If it doesn't work

- "only the host can do that": installing, settings, other folders and hubs, and other apps stay with the host.
- "only the host changes the hub's packages": a guest writes nothing in `packages/`, in a folder `hub.toml` names, or in a hub inside the hub.
- If two people press {kbd}`Enter` on the same line at the same moment, their lines can mix.

## See also

- [Hubs (Paperboat)](pb:paperboat/concepts/hubs)
- [[concepts/workspaces|Folders and hubs]]
