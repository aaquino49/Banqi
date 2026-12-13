import { test } from "vitest";
import {
  newGame,
  applyMove,
  legalMoves,
  publicView,
} from "../src/engine/game.js";
test("10,000 random games preserve piece counts, secrecy and terminate", () => {
  for (let i = 0; i < 10000; i++) {
    let g = newGame();
    for (let t = 0; !g.result; t++) {
      if (t > 3500) throw Error("nontermination");
      const moves = legalMoves(g);
      g = applyMove(g, g.turn, moves[Math.floor(Math.random() * moves.length)]);
      const ids = new Set<number>();
      for (const p of g.board) if (p) ids.add(p.id);
      if (ids.size + g.captured.red.length + g.captured.black.length !== 32)
        throw Error("piece count");
      if (i < 100)
        for (const p of publicView(g, g.turn).board)
          if (p && !p.faceUp && Object.keys(p).length !== 1)
            throw Error("leak");
    }
  }
}, 300000);
