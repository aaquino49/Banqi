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
    const chat = (c: Socket, text: unknown) =>
      c.timeout(2500).emitWithAck("chat:send", text);
    expect(await chat(extra, "hello")).toMatch(/Join/);
    for (const invalid of ["  ", "x".repeat(301), { seat: 1, text: "spoof" }])
      expect(await chat(host, invalid)).toMatch(/message/);
    const otherRoom = await (
      await fetch(url + "/api/rooms", { method: "POST" })
    ).json();
    extra.emit("room:join", otherRoom);
    await receive(extra);
    const summaries = async (seats: unknown[]) =>
      (
        await fetch(url + "/api/rooms/status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(seats),
        })
      ).json();
    expect(await summaries([{ code, seatToken: otherRoom.seatToken }])).toEqual(
      [],
    );
    expect(await summaries([{ code, seatToken }, otherRoom])).toEqual(
      expect.arrayContaining([
        { code, status: "playing", yourTurn: true, lastMessage: 0 },
        {
          code: otherRoom.code,
          status: "waiting",
          yourTurn: false,
          lastMessage: 0,
        },
      ]),
    );
    const secondGuest = client();
    secondGuest.emit("room:join", { code: otherRoom.code });
    await receive(secondGuest);
    const leaked: unknown[] = [];
    extra.on("chat:message", (message) => leaked.push(message));
    const fromHost = receive(guest, "chat:message");
    const echo = receive(host, "chat:message");
    expect(await chat(host, "  Hello <b>friend</b>  ")).toBeNull();
    expect(await fromHost).toMatchObject({
      seat: 0,
      text: "Hello <b>friend</b>",
    });
    expect(await echo).toEqual(await fromHost);
    const fromGuest = receive(host, "chat:message");
    expect(await chat(guest, "Good luck!")).toBeNull();
    expect(await fromGuest).toMatchObject({ seat: 1, text: "Good luck!" });
    const reconnect = client();
    reconnect.emit("room:join", { code, seatToken: guestToken });
    expect((await receive(reconnect, "room:joined")).messages).toEqual([
      await fromHost,
      await fromGuest,
    ]);
    for (let i = 0; i < 4; i++) expect(await chat(host, "test")).toBeNull();
    expect(await chat(host, "too fast")).toMatch(/wait/);
    expect(leaked).toEqual([]);
    const flip = { move: { type: "flip", at: 0 }, turnIndex: 0, round: 1 };
    guest.emit("game:move", flip);
    expect((await receive(guest, "game:error")).code).toBe("NOT_YOUR_TURN");
    host.emit("game:move", flip);
    const state = await receive(guest);
    expect(state.board[0].faceUp).toBe(true);
    expect(await summaries([{ code, seatToken }, otherRoom])).toEqual(
      expect.arrayContaining([
        {
          code,
          status: "playing",
          yourTurn: false,
          lastMessage: (await fromGuest).time,
        },
        {
          code: otherRoom.code,
          status: "playing",
          yourTurn: true,
          lastMessage: 0,
        },
      ]),
    );
    extra.emit("game:move", { ...flip, move: { type: "flip", at: 1 } });
    const secondState = await receive(secondGuest);
    expect(secondState.board[0]).toEqual({ faceUp: false });
    expect(secondState.board[1].faceUp).toBe(true);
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
    const afterRestart = receive(b, "room:joined");
    const restored = await receive(b);
    expect((await afterRestart).messages).toEqual([]);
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
