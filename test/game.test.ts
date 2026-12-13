import { expect, test } from "vitest";
import {
  newGame,
  legalMoves,
  applyMove,
  position,
  kinds,
  type Kind,
  type Piece,
  type Game,
} from "../src/engine/game.js";
function setup() {
  const g = newGame();
  g.board.fill(null);
  g.players = ["red", "black"];
  return g;
}
function place(
  g: Game,
  id: number,
  kind: Kind,
  color: Piece["color"] = "black",
  faceUp = true,
) {
  g.board[id] = { id, kind, color, faceUp };
}
const capture = (from: number, to: number) => ({
  type: "capture" as const,
  from,
  to,
});
const move = (from: number, to: number) => ({
  type: "move" as const,
  from,
  to,
});
const flip = (at: number) => ({ type: "flip" as const, at });
const valid: Record<Kind, Kind[]> = {
  soldier: ["soldier", "general"],
  cannon: [],
  horse: ["soldier", "cannon", "horse"],
  chariot: kinds.slice(0, 4),
  elephant: kinds.slice(0, 5),
  advisor: kinds.slice(0, 6),
  general: kinds.slice(1),
};
for (const a of kinds)
  for (const b of kinds)
    test(a + " vs " + b, () => {
      const g = setup();
      place(g, 0, a, "red");
      place(g, 1, b);
      expect(legalMoves(g).some((m) => m.type === "capture")).toBe(
        valid[a].includes(b),
      );
      expect(legalMoves(g)).not.toContainEqual(move(0, 1));
    });
test("cannon requires exactly one screen of either color or visibility", () => {
  const g = setup();
  place(g, 0, "cannon", "red");
  place(g, 24, "general");
  expect(legalMoves(g)).not.toContainEqual(capture(0, 24));
  for (const c of ["red", "black"] as const)
    for (const up of [true, false]) {
      place(g, 16, "horse", c, up);
      expect(legalMoves(g)).toContainEqual(capture(0, 24));
    }
  place(g, 8, "soldier");
  expect(legalMoves(g)).not.toContainEqual(capture(0, 24));
});
test("hidden targets, wrapping and diagonal moves are illegal", () => {
  const g = setup();
  place(g, 7, "advisor", "red");
  place(g, 6, "horse", "black", false);
  expect(legalMoves(g)).toEqual([flip(6), move(7, 15)]);
});
test("opening flip binds both seats and clears counters without mutating previous state", () => {
  for (const s of [0, 1] as const) {
    const g = newGame(undefined, s);
    g.noProgress = 20;
    g.counts.old = 2;
    const next = applyMove(g, s, flip(1));
    expect(next.players[s]).toBe(g.board[1]!.color);
    expect(next.players[1 - s]).not.toBe(next.players[s]);
    expect(next.counts.old).toBeUndefined();
    expect(next.noProgress).toBe(0);
    expect(g.board[1]!.faceUp).toBe(false);
  }
});
test("blocked soldier loses despite surviving", () => {
  const g = setup();
  place(g, 0, "soldier");
  place(g, 1, "horse", "red");
  place(g, 9, "horse", "red");
  expect(applyMove(g, 0, move(9, 8)).result).toEqual({
    winner: 0,
    reason: "no-moves",
  });
});
test("chain is optional, locked to one piece, and ends on final capture", () => {
  const g = setup();
  g.settings = { ...g.settings, chainCaptures: true };
  g.noProgress = 8;
  place(g, 0, "soldier", "red");
  place(g, 1, "general");
  place(g, 2, "soldier");
  const next = applyMove(g, 0, capture(0, 1));
  expect(next.noProgress).toBe(0);
  expect(legalMoves(next)).toEqual([{ type: "end" }, capture(1, 2)]);
  expect(applyMove(next, 0, { type: "end" }).turn).toBe(1);
  expect(applyMove(next, 0, capture(1, 2)).result?.winner).toBe(0);
});
test("quiet turn limit and threefold draw, or blocking the third occurrence", () => {
  let g = setup();
  place(g, 0, "horse", "red");
  place(g, 31, "horse");
  g.counts[position(g)] = 1;
  expect(
    applyMove({ ...g, noProgress: 49 }, 0, move(0, 1)).result?.reason,
  ).toBe("draw-no-progress");
  const cycle = [move(0, 1), move(31, 30), move(1, 0), move(30, 31)];
  for (let i = 0; i < 7; i++) g = applyMove(g, g.turn, cycle[i % 4]);
  expect(
    legalMoves({ ...g, settings: { ...g.settings, repetition: "strict" } }),
  ).not.toContainEqual(cycle[3]);
  expect(applyMove(g, 1, cycle[3]).result?.reason).toBe("draw-repetition");
});
