# Messages

Every message that Articula shows, what it means, and what to do. The fastest way here is from the message itself: press **Learn more** on it.

Most messages are notifications at the lower right of the window. A notification leaves after five seconds, or after ten when something failed or when it has a button. It stays as long as the pointer is on it, and **Notifications** in the bar keeps them all, with their buttons.

What OpenModelica says about a model isn't in this list, because its words depend on your model. It shows at the text, in the notch and under {menu}`Model > Messages`: [[guides/run/check-a-model|Check a model]] and [[guides/run/fix-a-stopped-run|Fix a stopped run]] explain it.

Below its words, each entry says what kind it is:

| Kind | What it says |
| --- | --- |
| Information | Something is going on. You have nothing to do |
| Done | It worked |
| Warning | It worked in part, or in another way than you may expect |
| Error | It didn't work. The entry says why, and what helps |

Names in braces, such as `{name}`, stand for what the message fills in. Two words come back in many entries: *omc* is OpenModelica's program, and the *workspace* is the folder or hub that you have open.

These are the messages behind most questions:

| About | Messages |
| --- | --- |
| OpenModelica | [It stopped](messages.md#articula.msg.omc-stopped), [it stopped during a run](messages.md#articula.msg.omc-gone), [it restarts for the next call](messages.md#articula.msg.omc-restarts). When it doesn't start: [[guides/run/set-up-openmodelica\|Set up OpenModelica]] |
| Libraries | [The Modelica Standard Library wasn't installed](messages.md#articula.msg.msl-not-installed), [a library couldn't be loaded](messages.md#articula.msg.library-not-loaded) |
| Your files | [Couldn't save](messages.md#articula.msg.not-saved), [changed on disk](messages.md#articula.msg.changed-on-disk), [the file isn't there any more](messages.md#articula.msg.file-removed), [the text has an error](messages.md#articula.msg.does-not-parse), [the example is read-only](messages.md#articula.msg.example-read-only). When a file opens as text only: [[guides/write/edit-as-text#open-a-file-with-a-mistake\|Open a file with a mistake]] |
| Runs | [Simulating failed](messages.md#articula.msg.simulate-failed), [the run stopped](messages.md#articula.msg.run-stopped), [it ran without some values](messages.md#articula.msg.values-unused) |
| Exports | [Export failed](messages.md#articula.msg.export-failed), [the station isn't packed](messages.md#articula.msg.station-not-packed), [Simplicial isn't installed](messages.md#articula.msg.simplicial-missing) |
| Code in a folder | [It would run this folder's code](messages.md#articula.msg.code-not-run) |
| Shared hubs | [Only the host can do that](messages.md#articula.msg.host-only), [running code isn't allowed](messages.md#articula.msg.needs-run), [somebody is simulating](messages.md#articula.msg.run-busy) |

## All messages

```reference messages
```

## See also

- **Topics:** [[guides/run/check-a-model|Check a model]], [[guides/run/fix-a-stopped-run|Fix a stopped run]]
- **Reference:** [[troubleshooting|Troubleshooting]], [[reference/interface|Interface]]
