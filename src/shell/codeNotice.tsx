// The open folder's code that runs or writes on this computer: omc is not asked to evaluate it until it is allowed
// (server/src/guard.cpp). One line above the diagram, the kit's strip, for the folder and not each model: where the code
// is, to look at, and one key to allow it. A guest of a shared hub who may run code has it too, for as long as the hub is
// shared; one who may not has no such key. The same line says when a file with
// unsaved changes was changed or deleted outside, which nothing evaluates either until the person has chosen.
import { Banner, Key } from "@paperboatlab/ui";
import { type JSX, useCallback, useEffect, useRef, useState } from "react";
import type { OmcClient } from "../omc/omc.ts";

/** What the server's `code` op says: whether evaluating is refused, what allowing would allow, and where the code is:
 *  `file` as the folder names it, `path` to open it at `line` ("" where it can't be opened), `inside` the folder or not. */
export type HeldCode = {
  held: boolean;
  key: string;
  file: string;
  path: string;
  line: number;
  inside: boolean;
  class: string;
  changed: boolean;
  shared: boolean;
  /** Whether who asks may run code at all: false for a guest of a hub whose host didn't allow it, who has nothing to
   *  allow. */
  may_run: boolean;
  /** `file` changed outside while omc holds changes of it that nobody saved, or was deleted (`gone`). */
  unsaved: boolean;
  gone: boolean;
};

/** A class's own name, the last of its path: `'a.b'` is one name. */
const lastName = (cls: string) => cls.match(/(?:'(?:\\.|[^'\\])*'|[^.'])*$/)?.[0] ?? cls;

export function CodeNotice({
  code,
  onShow,
  onAllow,
  onOpenAgain,
}: {
  code: HeldCode;
  onShow: () => void;
  onAllow: () => void;
  onOpenAgain: () => void;
}) {
  const name = lastName(code.class);
  const where = name && code.file ? "both" : name || code.file;
  // a guest who may not run code is told so; everyone else decides here
  const theirs = !code.shared || code.may_run;
  const place = code.shared ? "hub" : "folder";
  const at =
    where === "both" ? (
      <>
        <code>{name}</code> in <code>{code.file}</code>
      </>
    ) : (
      where && <code>{where}</code>
    );
  return (
    <Banner
      label="This folder's code"
      className="code-notice"
      keys={
        <>
          {code.path && !code.unsaved && (
            <Key size="sm" onClick={onShow}>
              Show code
            </Key>
          )}
          {code.path && code.unsaved && !code.gone && (
            <Key size="sm" title="Read the file, without your unsaved changes" onClick={onOpenAgain}>
              Open again
            </Key>
          )}
          {code.key && theirs && (
            <Key
              size="sm"
              kind="primary"
              title={`Allow this code, as it is now, ${code.shared ? "for as long as the hub is shared" : "on this computer"}`}
              onClick={onAllow}
            >
              Allow
            </Key>
          )}
        </>
      }
    >
      {code.unsaved ? (
        <>
          <b>
            <code>{code.file}</code> {code.gone ? "was deleted" : "changed"} outside Articula:
          </b>{" "}
          {code.gone
            ? "Save as writes it, with your changes, where you choose."
            : "Save keeps your changes, Open again takes the file's."}
        </>
      ) : !theirs ? (
        <>
          <b>This hub has code that can run a program.</b> {at}
          {at && ". "}The host hasn't let you run code in this hub. Ask the host to allow it.
        </>
      ) : !code.key ? (
        <>
          <b>Articula couldn't check this {place}'s code.</b> It isn't evaluated.
        </>
      ) : code.changed ? (
        <>
          <b>The code you allowed has changed.</b> {at}
          {at && (code.shared ? "." : ", changed outside Articula.")}
        </>
      ) : (
        <>
          <b>This {place} has code that can run a program.</b> {at}
          {at && ". "}Until you allow it, the diagram is drawn without the values it computes.
        </>
      )}
    </Banner>
  );
}

/** The notice for the folder `folder`, while the server holds its code back; `show`: open where the code is; `reread`:
 *  once allowed, the model is read again; `openAgain`: read a file afresh. It comes with the first refusal and goes once
 *  the code is allowed, by its key or by a run, or what was unsaved is saved or given up. */
export function useCodeNotice(
  omc: OmcClient,
  folder: string | undefined,
  show: (code: HeldCode) => void,
  reread: () => void,
  fail: (e: Error) => void,
  openAgain: (path: string) => Promise<unknown>,
): JSX.Element | null {
  const [code, setCode] = useState<HeldCode | null>(null);
  const shown = useRef(false);
  shown.current = code !== null;
  const asking = useRef(false);
  const again = useRef(false);
  const look = useCallback(() => {
    // many reads are refused at once: one asks, and once more if another came meanwhile
    if (asking.current) {
      again.current = true;
      return;
    }
    asking.current = true;
    void omc
      .op<HeldCode>("code")
      .then(
        (now) => setCode(now.held || now.unsaved ? now : null),
        () => {}, // the refusal was said already
      )
      .finally(() => {
        asking.current = false;
        if (again.current) {
          again.current = false;
          look();
        }
      });
  }, [omc]);
  useEffect(() => omc.onCode((refused) => void ((refused || shown.current) && look())), [omc, look]);
  // another folder, another word
  useEffect(() => setCode(null), [folder]);

  if (!code) return null;
  const allow = () => {
    void omc.op("allow_code", { key: code.key }).then(
      () => {
        setCode(null);
        reread();
      },
      (e: Error) => {
        fail(e);
        look(); // what is there now
      },
    );
  };
  return (
    <CodeNotice
      code={code}
      onShow={() => show(code)}
      onAllow={allow}
      onOpenAgain={() => void openAgain(code.path).catch(fail)}
    />
  );
}
