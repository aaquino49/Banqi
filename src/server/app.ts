import express from "express";
import { createServer } from "node:http";
import { randomBytes, randomInt, createHash } from "node:crypto";
import { resolve } from "node:path";
import { Server } from "socket.io";
import {
  defaults,
  newGame,
  other,
  publicView,
  applyMove,
  type Seat,
  type Game,
} from "../engine/game.js";

type DB = { query: (sql: string, values?: any[]) => Promise<{ rows: any[] }> };
export type ChatMessage = { seat: Seat; text: string; time: number };
export type RoomSummary = {
  code: string;
  status: "waiting" | "playing" | "finished";
  yourTurn: boolean;
  lastMessage: number;
};
type Room = {
  code: string;
  tokens: [string, string | null];
  game: Game;
  round: number;
  version: number;
};
const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const token = () => randomBytes(16).toString("hex");
const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export async function createApp(db: DB) {
  await db.query(
    "CREATE TABLE IF NOT EXISTS rooms(code text PRIMARY KEY, data jsonb NOT NULL, last_activity timestamptz DEFAULT now())",
  );
  await db.query(
    "CREATE TABLE IF NOT EXISTS games(code text REFERENCES rooms(code), round int, state jsonb NOT NULL, ended_at timestamptz DEFAULT now(),PRIMARY KEY(code,round))",
  );
  const app = express(),
    http = createServer(app),
    io = new Server(http, { maxHttpBufferSize: 4096 });
  const live = new Map<string, Room>();
  // Chat is temporary and never enters saved game state or move history.
  const chats = new Map<string, ChatMessage[]>();
  const hours = Number(process.env.ROOM_IDLE_HOURS ?? 48);
  if (!Number.isFinite(hours) || hours <= 0)
    throw Error("Invalid ROOM_IDLE_HOURS");
  const queues = new Map<string, Promise<void>>();
  async function serial(code: string, fn: () => Promise<void>) {
    const task = (queues.get(code) ?? Promise.resolve()).then(fn);
    const settled = task.catch(() => {});
    queues.set(code, settled);
    try {
      await task;
    } finally {
      if (queues.get(code) === settled) queues.delete(code);
    }
  }
  const present = (code: string, s: Seat) =>
    !!io.sockets.adapter.rooms.get(code + s)?.size;
  // The host opens round one with a flip. From move two onward the guest
  // has played and must keep their seat even when offline.
  const canReopen = (r: Room) =>
    !!r.tokens[1] &&
    !present(r.code, 1) &&
    r.round === 1 &&
    !r.game.result &&
    r.game.log.length <= 1;
  function send(r: Room) {
    for (const s of [0, 1] as const) {
      const waiting = !r.tokens[1];
      const view = publicView(r.game, s);
      io.to(r.code + s).emit("game:state", {
        ...view,
        waiting,
        reopenVersion: s === 0 && canReopen(r) ? r.version : null,
        round: r.round,
        connected: present(r.code, other(s)),
        legal: waiting ? [] : view.legal,
      });
    }
  }
  async function save(r: Room, archive = false) {
    const prev = r.version++;
    const sql =
      "UPDATE rooms SET data=$1,last_activity=now() WHERE code=$2 AND (data->>'version')::int=$3 RETURNING code";
    const result = archive
      ? await db.query(
          "WITH updated AS (" +
            sql +
            ") INSERT INTO games(code,round,state) SELECT code,$4,$5 FROM updated RETURNING code",
          [r, r.code, prev, r.round, r.game],
        )
      : await db.query(sql, [r, r.code, prev]);
    if (!result.rows.length) {
      live.delete(r.code);
      throw Error("STALE_ROOM");
    }
    live.set(r.code, r);
  }
  const cleanup = setInterval(() => {
    for (const code of live.keys())
      if (!present(code, 0) && !present(code, 1) && !queues.has(code)) {
        live.delete(code);
        chats.delete(code);
      }
    db.query(
      "DELETE FROM rooms WHERE last_activity<now()-$1 * interval '1 hour' AND code <> ALL($2::text[]) AND NOT EXISTS(SELECT 1 FROM games WHERE games.code=rooms.code)",
      [hours, [...live.keys()]],
    ).catch(() => console.error("Room cleanup failed"));
  }, 3600000);
  cleanup.unref();
  http.on("close", () => clearInterval(cleanup));
  app.use(
    express.json({ limit: "2kb" }),
    express.static(resolve("dist/public")),
  );
  app.get("/health", (_, res) => {
    res.sendStatus(200);
  });
  app.get("/r/:code", (_, res) =>
    res.sendFile(resolve("dist/public/index.html")),
  );
  // Look up existing seats without joining a room or changing online presence.
  app.post("/api/rooms/status", async (req, res) => {
    const seats = req.body;
    if (
      !Array.isArray(seats) ||
      seats.length > 16 ||
      !seats.every(
        (s) =>
          typeof s?.code === "string" &&
          /^[A-Z2-9]{6}$/.test(s.code) &&
          typeof s.seatToken === "string" &&
          /^[a-f0-9]{32}$/.test(s.seatToken),
      )
    ) {
      res.sendStatus(400);
      return;
    }
    const keys = new Map(seats.map((s) => [s.code, hash(s.seatToken)]));
    const { rows } = await db.query(
      "SELECT data FROM rooms WHERE code = ANY($1::text[])",
      [[...keys.keys()]],
    );
    const summaries: RoomSummary[] = [];
    for (const { data } of rows) {
      const r: Room = data;
      const seat = r.tokens.indexOf(keys.get(r.code)!);
      if (seat < 0) continue;
      const status = !r.tokens[1]
        ? "waiting"
        : r.game.result
          ? "finished"
          : "playing";
      summaries.push({
        code: r.code,
        status,
        yourTurn: status === "playing" && r.game.turn === seat,
        lastMessage:
          chats.get(r.code)?.findLast((m) => m.seat !== seat)?.time ?? 0,
      });
    }
    res.set("Cache-Control", "no-store").json(summaries);
  });
  app.post("/api/rooms", async (req, res) => {
    const { chainCaptures, noProgressLimit, repetition } = {
      ...defaults,
      ...req.body?.settings,
    };
    if (
      typeof chainCaptures !== "boolean" ||
      ![null, 30, 50, 100].includes(noProgressLimit) ||
      !["draw", "strict"].includes(repetition)
    ) {
      res.sendStatus(400);
      return;
    }
    const seatToken = token();
    for (let i = 0; i < 4; i++) {
      const code = Array.from(
        { length: 6 },
        () => alphabet[randomInt(alphabet.length)],
      ).join("");
      const r: Room = {
        code,
        tokens: [hash(seatToken), null],
        round: 1,
        version: 0,
        game: newGame({ chainCaptures, noProgressLimit, repetition }),
      };
      if (
        (
          await db.query(
            "INSERT INTO rooms(code,data) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING code",
            [code, r],
          )
        ).rows.length
      ) {
        res.set("Cache-Control", "no-store").json({ code, seatToken });
        return;
      }
    }
    res.sendStatus(503);
  });
  app.use(((err, req, res, next) => {
    res.sendStatus(500);
  }) as express.ErrorRequestHandler);
  io.on("connection", (socket) => {
    let code = "",
      seat: Seat,
      joining = false;
    function fail(message: string) {
      socket.emit("game:error", { code: message, message });
    }
    socket.on("room:join", async (data) => {
      if (
        joining ||
        code ||
        typeof data?.code !== "string" ||
        !/^[A-Z2-9]{6}$/.test(data.code)
      )
        return fail("INVALID_ROOM");
      joining = true;
      try {
        await serial(data.code, async () => {
          const r: Room = structuredClone(
            live.get(data.code) ??
              (
                await db.query("SELECT data FROM rooms WHERE code=$1", [
                  data.code,
                ])
              ).rows[0]?.data,
          );
          if (!r) return fail("ROOM_NOT_FOUND");
          const key = data.seatToken;
          let raw = key;
          if (key != null) {
            const index =
              typeof key === "string" ? r.tokens.indexOf(hash(key)) : -1;
            if (index < 0) return fail("INVALID_TOKEN");
            seat = index as Seat;
          } else {
            // Only an explicit join may reserve a seat. Retrying the same
            // claim after a lost response must recover that reservation.
            raw = data.claimToken;
            if (typeof raw !== "string" || !/^[a-f0-9]{32}$/.test(raw))
              return fail("JOIN_REQUIRED");
            if (r.tokens[1] && r.tokens[1] !== hash(raw))
              return fail(canReopen(r) ? "GUEST_OFFLINE" : "ROOM_FULL");
            seat = 1;
            r.tokens[1] = hash(raw);
          }
          if (!socket.connected) return;
          await save(r);
          code = r.code;
          socket.join(code + seat);
          socket.emit("room:joined", {
            seat,
            seatToken: raw,
            settings: r.game.settings,
            messages: chats.get(code) ?? [],
          });
          send(r);
        });
      } catch {
        fail("STORAGE_ERROR");
      } finally {
        joining = false;
      }
    });
    socket.on("disconnect", () => {
      const r = live.get(code);
      if (r) send(r);
    });
    socket.on("chat:send", (input: unknown, reply: unknown) => {
      if (typeof reply !== "function") return;
      if (!code || !live.get(code)?.tokens[1])
        return reply("Join a two-player room first.");
      if (typeof input !== "string" || !input.trim() || input.length > 300)
        return reply("Enter a message of up to 300 characters.");
      const messages = chats.get(code) ?? [];
      const time = Date.now();
      if (
        messages.filter((m) => m.seat === seat && time - m.time < 5000)
          .length >= 5
      )
        return reply("Please wait a few seconds before sending again.");
      const message = { seat, text: input.trim(), time };
      messages.push(message);
      if (messages.length > 50) messages.shift();
      chats.set(code, messages);
      io.to([code + "0", code + "1"]).emit("chat:message", message);
      reply(null);
    });
    for (const event of [
      "move",
      "resign",
      "offerDraw",
      "respondDraw",
      "rematch",
      "reopen",
    ]) {
      socket.on("game:" + event, async (data) => {
        if (!code) return fail("JOIN_FIRST");
        try {
          await serial(code, async () => {
            const r = structuredClone(live.get(code));
            if (!r || !r.tokens[1]) return fail("WAITING");
            const g = r.game;
            if (data?.round !== r.round) return fail("STALE_GAME");
            if (event === "reopen") {
              if (seat !== 0 || data.version !== r.version || !canReopen(r))
                return fail("CANNOT_REOPEN");
              r.tokens[1] = null;
              delete g.offer;
              await save(r);
              chats.delete(code);
              send(r);
              return;
            }
            if (event === "rematch") {
              if (!g.result || g.again.includes(seat))
                return fail("INVALID_REMATCH");
              g.again.push(seat);
              if (g.again.length === 2) {
                r.round++;
                r.game = newGame(
                  g.settings,
                  other(g.result.winner ?? g.opener),
                );
              }
            } else {
              if (g.result) return fail("GAME_OVER");
              if (event === "move") {
                if (data.turnIndex !== g.log.length) return fail("STALE_TURN");
                r.game = applyMove(g, seat, data.move);
              } else if (event === "resign")
                g.result = { winner: other(seat), reason: "resign" };
              else if (event === "offerDraw") {
                if (g.offer !== undefined) return fail("DRAW_PENDING");
                g.offer = seat;
              } else {
                if (g.offer !== other(seat) || typeof data.accept !== "boolean")
                  return fail("NO_OFFER");
                delete g.offer;
                if (data.accept)
                  g.result = { winner: null, reason: "draw-agreed" };
              }
            }
            await save(r, event !== "rematch" && !!r.game.result);
            send(r);
          });
        } catch (e) {
          fail(
            e instanceof Error &&
              ["ILLEGAL_MOVE", "NOT_YOUR_TURN", "STALE_ROOM"].includes(
                e.message,
              )
              ? e.message
              : "STORAGE_ERROR",
          );
        }
      });
    }
  });
  return { http, io, drain: () => Promise.all(queues.values()) };
}
export type View = ReturnType<typeof publicView> & {
  waiting: boolean;
  reopenVersion: number | null;
  connected: boolean;
  round: number;
};
