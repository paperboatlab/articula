// The Boards of the open folder or hub on Articula's server, which keeps each as a text and knows nothing of what is on it
// (server/src/boards.hpp): the kit's `BoardTexts` over the server's ops. cards.ts says what a Board of Articula's holds.
import type { BoardFileText, BoardTexts, TextRefusal } from "@paperboatlab/ui/board";
import { type BoardProblem, isBoardFile } from "@paperboatlab/ui/board/file";
import type { OmcClient } from "../omc/omc.ts";

/** The server's refusals as the kit's Boards read them: with a status the change is said and taken back, with none it is
 *  kept and sent again. */
const STATUS: Record<string, number> = {
  "articula.msg.bad-request": 400,
  "articula.msg.board-name": 400,
  "articula.msg.host-only": 403,
  "articula.msg.board-unread": 403,
  "articula.msg.cannot-write": 403,
  "articula.msg.board-unknown": 404,
  "articula.msg.board-pin-unknown": 404,
  "articula.msg.no-folder-open": 404,
  "articula.msg.board-pin-invalid": 409,
};
const idOf = (refusal: unknown) => (refusal as { id?: string } | null)?.id ?? "";

/** What the server answers in place of a change that was made on another text than the one there. */
type Moved = { conflict?: TextRefusal["conflict"] };
type Listed = {
  files: BoardFileText[];
  bad: BoardProblem[];
  failing: BoardProblem[];
  dir: string;
  scratch: boolean;
};

export function boardTexts(omc: Pick<OmcClient, "once" | "onBoards" | "away">): BoardTexts {
  async function ask<T>(op: string, args: { board?: string; [arg: string]: unknown } = {}): Promise<T> {
    let answer: T & Moved;
    try {
      answer = await omc.once<T & Moved>(op, args);
    } catch (e) {
      const status = STATUS[idOf(e)];
      throw status ? Object.assign(e as Error, { status }) : e;
    }
    if (!answer.conflict) return answer;
    throw Object.assign(new Error(`${args.board} was changed meanwhile`), { status: 409, conflict: answer.conflict });
  }
  return {
    async list() {
      const { files, bad, ...rest } = await ask<Listed>("boards");
      // a name in two spellings (an accent apart from its letter) would be two Boards here and one on a Mac
      const [good, other] = [files.filter((f) => isBoardFile(f.file)), files.filter((f) => !isBoardFile(f.file))];
      const named = other.map(({ file }) => ({ file, error: "the file's name can't be a Board's" }));
      return { ...rest, files: good, bad: [...bad, ...named] };
    },
    put: (board, text, rev, fresh) => ask("board_put", { board, text, rev, fresh }),
    rename: (board, to, text, rev) => ask("board_rename", { board, to, text, rev }),
    remove: (board) => ask("board_remove", { board }),
    pin: async (board, card) => (await ask<{ pin: unknown }>("board_pin", { board, card })).pin,
    keepPin: (board, card, pin) => ask("board_keep_pin", { board, card, pin }),
    forgetPin: (board, card) => ask("board_forget_pin", { board, card }),
    listen: (news) => omc.onBoards(news),
    away: (refusal) => (refusal === undefined ? omc.away : idOf(refusal) === "articula.msg.other-hub"),
  };
}
