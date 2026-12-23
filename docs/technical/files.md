# What the server reads and writes

The limits the server keeps on files.

## Writing

- A save writes inside the open folder or hub only.
- **Save as** may go outside only when the path came from the system's Save dialog of a Paperboat window, ends in `.mo`, is not inside a loaded library or Paperboat's own folder or install, and is not a symlink that points elsewhere. The folder then switches to it.
- A save changes the class's own text and keeps every other byte of the file.

## Reading

A file is read from the open folder or hub, or from a loaded library, where it is read-only. Nothing else is reached: not `..`, not another absolute path, not a symlink out of those places.

## Shared hubs

In a shared hub a guest reads and writes only hub files, none hidden and none through a link, and never the hub's packages or a hub inside it. A guest sees paths from the hub's root, and the host's home as `~`.

## See also

- [[guides/share/work-in-a-shared-hub|Work in a shared hub]]
