import { randomInt } from "node:crypto";
export type Seat = 0 | 1;
export type Color = "red" | "black";
export const kinds = [
  "soldier",
  "cannon",
  "horse",
  "chariot",
  "elephant",
  "advisor",
  "general",
] as const;
export type Kind = (typeof kinds)[number];
export type Piece = { id: number; kind: Kind; color: Color; faceUp: boolean };
export type Move =
  | { type: "flip"; at: number }
  | { type: "move" | "capture"; from: number; to: number }
  | { type: "end" };
export type Settings = {
  chainCaptures: boolean;
  noProgressLimit: number | null;
  repetition: "draw" | "strict";
};
export const defaults: Settings = {
  chainCaptures: false,
  noProgressLimit: 50,
  repetition: "draw",
};
export type Result = {
  winner: Seat | null;
  reason:
    | "resign"
    | "no-moves"
    | "draw-agreed"
    | "draw-no-progress"
    | "draw-repetition";
};
export type Game = {
  board: (Piece | null)[];
  players: [Color | null, Color | null];
  turn: Seat;
  opener: Seat;
  settings: Settings;
  captured: Record<Color, Kind[]>;
  noProgress: number;
  counts: Record<string, number>;
  chain: number | null;
  log: Move[];
  result?: Result;
  offer?: Seat;
  again: Seat[];
};
export function other(s: Seat): Seat {
  return s === 0 ? 1 : 0;
}
export function newGame(settings = defaults, opener: Seat = 0): Game {
  const board: Piece[] = [];
  for (const color of ["red", "black"] as const)
    kinds.forEach((kind, i) => {
      for (let n = 0; n < [5, 2, 2, 2, 2, 2, 1][i]; n++)
        board.push({ id: board.length, kind, color, faceUp: false });
    });
  for (let i = 31; i > 0; i--) {
    const j = randomInt(i + 1);
    [board[i], board[j]] = [board[j], board[i]];
  }
  return {
    board,
    players: [null, null],
    turn: opener,
    opener,
    settings,
    captured: { red: [], black: [] },
    noProgress: 0,
    counts: {},
    chain: null,
    log: [],
    again: [],
  };
}
export function position(g: Game) {
  return (
    g.turn +
    g.board
      .map((p) =>
        !p ? "." : !p.faceUp ? "?" : p.color[0] + kinds.indexOf(p.kind),
      )
      .join("")
  );
}
function beats(a: Kind, b: Kind) {
  if (a === "soldier") return b === "general" || b === "soldier";
  return (
    !(a === "general" && b === "soldier") &&
    kinds.indexOf(a) >= kinds.indexOf(b)
  );
}
function* ray(from: number, d: number) {
  for (let i = from + d; i >= 0 && i < 32; i += d) {
    if (Math.abs(d) === 1 && Math.floor(i / 8) !== Math.floor(from / 8)) break;
    yield i;
  }
}
export function legalMoves(g: Game, seat = g.turn) {
  const moves: Move[] = [];
  if (g.result || seat !== g.turn) return moves;
  if (g.chain !== null) moves.push({ type: "end" });
  g.board.forEach((p, from) => {
    if (!p || (g.chain !== null && g.chain !== from)) return;
    if (!p.faceUp) {
      moves.push({ type: "flip", at: from });
      return;
    }
    if (p.color !== g.players[seat]) return;
    for (const d of [-8, 8, -1, 1]) {
      let screen = false;
      for (const to of ray(from, d)) {
        const q = g.board[to];
        if (!q && to === from + d && g.chain === null) {
          const m = { type: "move", from, to } as const;
          if (
            g.settings.repetition === "draw" ||
            (g.counts[position(afterSlide(g, m))] ?? 0) < 2
          )
            moves.push(m);
        }
        if (p.kind === "cannon") {
          if (!q) continue;
          if (!screen) {
            screen = true;
            continue;
          }
        }
        if (
          q?.faceUp &&
          q.color !== p.color &&
          (screen || beats(p.kind, q.kind))
        )
          moves.push({ type: "capture", from, to });
        break;
      }
    }
  });
  return moves;
}
function afterSlide(g: Game, m: { from: number; to: number }) {
  const board = g.board.slice();
  board[m.to] = board[m.from];
  board[m.from] = null;
  return { ...g, board, turn: other(g.turn) };
}
export function applyMove(g: Game, s: Seat, input: Move): Game {
  if (s !== g.turn) throw Error("NOT_YOUR_TURN");
  const m = legalMoves(g, s).find(
    (x) =>
      x.type === input?.type &&
      (x.type === "end" ||
        (x.type === "flip"
          ? input.type === "flip" && x.at === input.at
          : "from" in input && input.from === x.from && input.to === x.to)),
  );
  if (!m) throw Error("ILLEGAL_MOVE");
  const next: Game = {
    ...g,
    board: g.board.slice(),
    log: [...g.log, m],
    chain: null,
  };
  if (m.type === "flip") {
    const p = g.board[m.at]!;
    next.board[m.at] = { ...p, faceUp: true };
    if (!g.players[s])
      next.players =
        (s === 0) === (p.color === "red") ? ["red", "black"] : ["black", "red"];
    next.noProgress = 0;
    next.counts = {};
  } else if (m.type !== "end") {
    next.board = afterSlide(g, m).board;
    if (m.type === "capture") {
      const q = g.board[m.to]!;
      next.captured = {
        ...g.captured,
        [q.color]: [...g.captured[q.color], q.kind],
      };
      next.noProgress = 0;
      next.counts = {};
      if (g.settings.chainCaptures) {
        next.chain = m.to;
        if (legalMoves(next).length > 1) return next;
        next.chain = null;
      }
    } else next.noProgress++;
  }
  next.turn = other(s);
  const key = position(next);
  const times = (next.counts[key] ?? 0) + 1;
  next.counts = { ...next.counts, [key]: times };
  if (!legalMoves(next).length) next.result = { winner: s, reason: "no-moves" };
  else if (
    g.settings.noProgressLimit &&
    next.noProgress >= g.settings.noProgressLimit
  )
    next.result = { winner: null, reason: "draw-no-progress" };
  else if (times >= 3)
    next.result = { winner: null, reason: "draw-repetition" };
  return next;
}
export function publicView(g: Game, seat: Seat) {
  const {
    players,
    turn,
    captured,
    noProgress,
    chain,
    result,
    offer,
    again,
    settings,
  } = g;
  return {
    players,
    turn,
    captured,
    noProgress,
    chain,
    result,
    offer,
    again,
    settings,
    seat,
    board: g.board.map((p) =>
      !p
        ? null
        : p.faceUp
          ? { faceUp: true as const, color: p.color, kind: p.kind }
          : { faceUp: false as const },
    ),
    legal: legalMoves(g, seat),
    last: g.log.at(-1),
    turnIndex: g.log.length,
  };
}
