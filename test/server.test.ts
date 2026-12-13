import { test, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { io, type Socket } from "socket.io-client";
import { createApp } from "../src/server/app.js";
import type { AddressInfo } from "node:net";
import { once } from "node:events";

test("private room, turn validation, restart, rematch and archive", async () => {
  const db = new PGlite();
  const clients: Socket[] = [];
  let app = await createApp(db);
  async function listen() {
    app.http.listen(0, "127.0.0.1");
    await once(app.http, "listening");
    return "http://127.0.0.1:" + (app.http.address() as AddressInfo).port;
  }
  let url = await listen();
  function client() {
    const c = io(url, {
      forceNew: true,
      reconnection: false,
      transports: ["websocket"],
    });
    clients.push(c);
    return c;
  }
  const receive = (c: Socket, event = "game:state") =>
    new Promise<any>((resolve) => c.once(event, resolve));
  try {
    expect((await fetch(url + "/health")).status).toBe(200);
    const { code, seatToken } = await (
      await fetch(url + "/api/rooms", { method: "POST" })
    ).json();
    const host = client(),
      guest = client(),
      extra = client();
    host.emit("room:join", { code, seatToken });
    expect((await receive(host)).waiting).toBe(true);
    const joined = receive(guest, "room:joined"),
      started = receive(host);
    guest.emit("room:join", { code });
    const guestToken = (await joined).seatToken;
    expect((await started).legal).toHaveLength(32);
    extra.emit("room:join", { code });
    expect((await receive(extra, "game:error")).code).toBe("ROOM_FULL");
    const flip = { move: { type: "flip", at: 0 }, turnIndex: 0, round: 1 };
    guest.emit("game:move", flip);
    expect((await receive(guest, "game:error")).code).toBe("NOT_YOUR_TURN");
    host.emit("game:move", flip);
    const state = await receive(guest);
    expect(state.board[0].faceUp).toBe(true);
    expect(state.board[1]).toEqual({ faceUp: false });
    guest.emit("game:move", flip);
    expect((await receive(guest, "game:error")).code).toBe("STALE_TURN");
    guest.emit("game:move", { ...flip, turnIndex: 1 });
    expect((await receive(guest, "game:error")).code).toBe("ILLEGAL_MOVE");
    await app.io.close();
    app = await createApp(db);
    url = await listen();
    const a = client(),
      b = client();
    b.emit("room:join", { code, seatToken: guestToken });
    const restored = await receive(b);
    expect(restored.board).toEqual(state.board);
    expect(restored.seat).toBe(1);
    a.emit("room:join", { code, seatToken });
    await receive(a);
    b.emit("game:resign", { round: 1 });
    expect((await receive(a)).result.winner).toBe(0);
    expect((await db.query("select * from games")).rows).toHaveLength(1);
    a.emit("game:rematch", { round: 1 });
    await receive(a);
    b.emit("game:rematch", { round: 1 });
    expect(await receive(a)).toMatchObject({ round: 2, turn: 1, turnIndex: 0 });
  } finally {
    clients.forEach((c) => c.close());
    await app.io.close();
    await db.close();
  }
}, 30000);
