import { io } from "socket.io-client";
import type { View } from "../server/app.js";
import type { Move, Kind } from "../engine/game.js";
import { cue } from "./audio.js";
import { setupRooms } from "./rooms.js";
import { setupChat } from "./chat.js";
const el = (id: string) => document.getElementById(id)!;
// Keep the saved game and wire identifiers compatible with existing rooms.
const kinds: Kind[] = [
  "general",
  "advisor",
  "elephant",
  "chariot",
  "horse",
  "cannon",
  "soldier",
];
const pieceName = (kind: Kind) => (kind === "advisor" ? "guard" : kind);
const rank = (kind: Kind) => kinds.length - kinds.indexOf(kind);
const captures: Record<Kind, string> = {
  general: "Takes ranks 2–7",
  advisor: "Takes ranks 1–6",
  elephant: "Takes ranks 1–5",
  chariot: "Takes ranks 1–4",
  horse: "Takes ranks 1–3",
  cannon: "Any rank by jumping one piece",
  soldier: "Takes ranks 1 and 7 only",
};

const dialog = document.querySelector("dialog")!;
const code = location.pathname.split("/")[2]?.toUpperCase();
let timeout: number;
function toast(text: string) {
  clearTimeout(timeout);
  el("toast").hidden = false;
  el("toast").textContent = text;
  timeout = window.setTimeout(() => (el("toast").hidden = true), 3500);
}
function panel(title: string, body: string) {
  el("panel").innerHTML = '<h2 id="heading">' + title + "</h2>" + body;
  dialog.showModal();
}
el("close").onclick = () => dialog.close();
el("help").onclick = () =>
  panel(
    "How to play",
    `
<p>The host flips first. That piece sets the host’s color. Take turns flipping any hidden piece or moving one of your own.</p>
<p>Move one square horizontally or vertically. To capture, move onto a revealed enemy. A larger number means a stronger piece. Cannons and soldiers have special rules.</p>
<strong>Strongest to weakest</strong>
<ol class="ranks" reversed>${kinds.map((k) => `<li><b>${pieceName(k)}</b> <span>${captures[k]}</span></li>`).join("")}</ol>
<p>Dots show where you can move. Rings mark captures. English piece names appear by default. You can hide or show them during play.</p>
<p><b>Soldiers</b> take only soldiers and generals. Generals cannot take soldiers.</p>
<p><b>Cannons</b> capture any rank by jumping exactly one piece in a straight line. The screen can be hidden or revealed.</p>
<p>Win by leaving your opponent without a legal turn. Losing a general doesn’t end the game. The loser opens the next game. After a draw, the opening player alternates.</p>`,
  );
el("new").onclick = () => {
  panel(
    "New game",
    `<form id="settings"><label>Chain captures<input type="checkbox" name="chain"></label>
 <label>Draw after quiet turns<select name="limit"><option>30</option><option selected>50</option><option>100</option><option value="">Off</option></select></label>
 <label>Repetition<select name="repeat"><option value="draw">Threefold draw</option><option value="strict">Block third occurrence</option></select></label>
 <p>Quiet turns have no flip or capture. With chains on, you can keep capturing with the same piece.</p>
 <button class="primary">Create room →</button><p role="alert"></p></form>`,
  );
  const form = el("settings") as HTMLFormElement;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const button = form.querySelector("button")!;
    button.disabled = true;
    try {
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settings: {
            chainCaptures: f.has("chain"),
            noProgressLimit: Number(f.get("limit")) || null,
            repetition: f.get("repeat"),
          },
        }),
      });
      if (!response.ok) throw Error();
      const room = await response.json();
      localStorage.setItem("seat:" + room.code, room.seatToken);
      location.assign("/r/" + room.code);
    } catch {
      button.disabled = false;
      form.querySelector("[role]")!.textContent =
        "Could not create a room. Check your connection and browser storage.";
    }
  };
};
el("join").onclick = () => {
  panel(
    "Join a room",
    '<form id="enter"><input required pattern="[A-Za-z2-9]{6}" autocomplete="off" autocapitalize="characters" placeholder="6-character room code" aria-label="Room code" maxlength="6" autofocus><button class="primary">Join game →</button></form>',
  );
  el("enter").onsubmit = (e) => {
    e.preventDefault();
    location.assign("/r/" + dialog.querySelector("input")!.value.toUpperCase());
  };
};
setupRooms(code, panel);
if (!code) {
  el("home").hidden = false;
  if (location.search === "?new") {
    history.replaceState(null, "", "/");
    el("new").click();
  }
} else play();
function play() {
  document.body.classList.add("playing");
  el("game").hidden = false;
  const socket = io({ autoConnect: false });
  const seatKey = "seat:" + code;
  const pendingKey = "pending:" + code;
  let view: View | undefined,
    selected = -1,
    english = localStorage.getItem("english") !== "false";
  setupChat(socket, code);
  document.title = code + " · Banqi";
  const chars = { red: "帥仕相俥傌炮兵", black: "將士象車馬砲卒" };
  function invite(message: string, label = "Join game") {
    el("game").classList.add("invitation");
    el("notice").textContent = "Room " + code;
    el("actions").replaceChildren();
    el("actions").inert = false;
    const hint = document.createElement("p");
    hint.textContent = message;
    el("actions").append(hint);
    act(
      label,
      () => {
        try {
          if (
            !localStorage.getItem(seatKey) &&
            !localStorage.getItem(pendingKey)
          ) {
            const bytes = crypto.getRandomValues(new Uint8Array(16));
            localStorage.setItem(
              pendingKey,
              Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join(
                "",
              ),
            );
          }
          el("actions").replaceChildren();
          el("notice").textContent = "Joining…";
          socket.connect();
        } catch {
          hint.textContent =
            "Allow browser storage to save your seat, then try again.";
        }
      },
      true,
    );
  }
  socket.on("connect", () => {
    const seatToken = localStorage.getItem(seatKey);
    socket.emit(
      "room:join",
      seatToken
        ? { code, seatToken }
        : { code, claimToken: localStorage.getItem(pendingKey) },
    );
  });
  socket.on("room:joined", ({ seatToken }) => {
    localStorage.setItem(seatKey, seatToken);
    localStorage.removeItem(pendingKey);
    localStorage.setItem("last", code);
    el("game").classList.remove("invitation");
  });
  socket.on("game:error", ({ message }) => {
    const msg = message.replaceAll("_", " ").toLowerCase();
    if (view && message !== "INVALID_TOKEN") return toast(msg);
    socket.disconnect();
    if (message === "INVALID_TOKEN") {
      localStorage.removeItem(seatKey);
      location.reload();
      return;
    }
    const reasons: Record<string, string> = {
      GUEST_OFFLINE:
        "The guest seat is reserved but offline. Use the browser you joined with, or ask the host to select Reopen seat, then try again.",
      ROOM_FULL:
        "Both seats are reserved, even if a player is offline. Return in the browser you joined with or ask the host for a new room.",
      ROOM_NOT_FOUND:
        "This room could not be found. Check the code or ask for a new invitation.",
      STORAGE_ERROR: "The server could not load this room. Please try again.",
    };
    invite(reasons[message] ?? msg, "Try again");
  });
  function offline() {
    el("notice").textContent = "Connection lost · Reconnecting…";
    el("board").inert = true;
    el("actions").inert = true;
  }
  socket.on("disconnect", offline);
  socket.on("connect_error", offline);
  socket.on("restarting", offline);
  if (localStorage.getItem(seatKey)) socket.connect();
  else
    invite(
      "Join in the browser you plan to play in. Your seat will be saved here.",
    );
  socket.on("game:state", (v: View) => {
    const changed = view?.turnIndex !== v.turnIndex || view.round !== v.round;
    if (view) {
      if (v.round !== view.round || (view.waiting && !v.waiting)) cue("ready");
      else if (v.result && !view.result)
        cue(
          v.result.winner === null
            ? "draw"
            : v.result.winner === v.seat
              ? "win"
              : "loss",
        );
      else if (changed && v.last) cue(v.last.type);
    }
    if (changed || v.result) selected = -1;
    el("board").inert = false;
    el("actions").inert = false;
    view = v;
    render(v, changed && !!v.last);
  });
  function emit(name: string, data = {}) {
    if (socket.connected)
      socket.emit("game:" + name, {
        ...data,
        round: view!.round,
        turnIndex: view!.turnIndex,
      });
  }
  function act(label: string, fn: () => void, primary = false) {
    const b = document.createElement("button");
    b.textContent = label;
    b.onclick = fn;
    if (primary) b.className = "primary";
    el("actions").append(b);
  }
  function render(v: View, animate = false) {
    const mine = v.seat === v.turn,
      other = 1 - v.seat,
      result = v.result;
    const color = v.players[v.seat],
      limit = v.settings.noProgressLimit;
    el("bar").innerHTML =
      "<span>Room <b>" +
      code +
      "</b> · Game " +
      v.round +
      "</span><span>" +
      (color
        ? "You · " + color + "　Opponent · " + v.players[other]
        : "Colors assigned on first flip") +
      "</span>";
    const reasons = {
      "draw-agreed": "by agreement",
      "draw-repetition": "threefold repetition",
      "draw-no-progress": "quiet turn limit",
      "no-moves": "no legal moves",
      resign: "resignation",
    };
    el("notice").textContent = v.waiting
      ? "Waiting for opponent…"
      : result
        ? (result.winner === null
            ? "Draw"
            : result.winner === v.seat
              ? "You won"
              : "Opponent won") +
          " · " +
          reasons[result.reason]
        : (mine
            ? v.chain !== null
              ? "Capture again or end turn"
              : color
                ? "Your turn"
                : "Your turn · Flip any piece"
            : "Opponent’s turn") +
          (!v.connected ? " · Opponent disconnected" : "") +
          (limit && v.noProgress >= limit - 10
            ? " · Quiet turns " + v.noProgress + "/" + limit
            : "");
    el("notice").classList.toggle("active", mine && !v.waiting && !result);
    const board = el("board");
    const focusIndex = Array.from(board.children).indexOf(
      document.activeElement!,
    );
    board.replaceChildren();
    const from = v.chain ?? selected;
    const targets = v.legal.filter((m) => "from" in m && m.from === from);
    v.board.forEach((p, i) => {
      const button = document.createElement("button"),
        last = v.last;
      const target = targets.find((m) => "to" in m && m.to === i);
      const flipped = last?.type === "flip" && last.at === i;
      button.className = [
        i === from ? "selected" : "",
        target?.type,
        flipped || (last && "to" in last && (last.to === i || last.from === i))
          ? "last"
          : "",
        animate && flipped ? "flip" : "",
        animate && last && "to" in last && last.to === i ? "drop" : "",
      ].join(" ");
      button.style.setProperty(
        "--cell",
        String((i % 8) * 4 + 3 - Math.floor(i / 8)),
      );
      button.setAttribute(
        "aria-label",
        i +
          1 +
          " " +
          (!p
            ? "empty"
            : p.faceUp
              ? p.color + " " + pieceName(p.kind) + ", rank " + rank(p.kind)
              : "hidden"),
      );
      if (p) {
        const glyph = p.faceUp ? chars[p.color][kinds.indexOf(p.kind)] : "";
        button.innerHTML =
          '<svg viewBox="0 0 100 100" class="' +
          (p.faceUp ? p.color : "back") +
          '"><circle cx="50" cy="50" r="46"/><circle cx="50" cy="50" r="43" fill="none" stroke="currentColor" stroke-width=".8"/><circle cx="50" cy="50" r="39" fill="none" stroke="currentColor" stroke-width="2"/>' +
          (p.faceUp
            ? '<text x="50" y="' +
              (english ? 58 : 67) +
              '" font-size="' +
              (english ? 46 : 54) +
              '">' +
              glyph +
              "</text>" +
              (english
                ? '<text x="50" y="76" font-family="Arial" font-size="13">' +
                  pieceName(p.kind) +
                  "</text>"
                : "") +
              `<g class="rank"><circle cx="89" cy="11" r="11"/><text x="89" y="17" font-size="17">${rank(p.kind)}</text></g>`
            : '<path fill="none" stroke="currentColor" stroke-width="2" d="M50 20 80 50 50 80 20 50Z M30 30H70V70H30Z M50 37 63 50 50 63 37 50Z M41 41H59V59H41Z"/>') +
          "</svg>";
      }
      const move: Move | undefined =
        target ?? v.legal.find((m) => m.type === "flip" && m.at === i);
      const movable = v.legal.some((m) => "from" in m && m.from === i);
      button.disabled = !move && !movable && selected === -1;
      if (target)
        button.setAttribute(
          "aria-label",
          target.type + " " + button.getAttribute("aria-label"),
        );
      button.onclick = () => {
        if (move) return emit("move", { move });
        cue("tap");
        selected = i !== from && movable ? i : -1;
        render(v);
      };
      board.append(button);
    });
    if (focusIndex >= 0)
      (board.children[focusIndex] as HTMLButtonElement).focus({
        preventScroll: true,
      });
    el("tray").hidden = !color;
    el("tray").innerHTML = (["red", "black"] as const)
      .map(
        (c) =>
          '<span class="' +
          c +
          '">' +
          c +
          " lost · " +
          (v.captured[c]
            .slice()
            .sort((a, b) => kinds.indexOf(a) - kinds.indexOf(b))
            .map(
              (k) =>
                `<span class="lost" title="${pieceName(k)} · rank ${rank(k)}">${chars[c][kinds.indexOf(k)]}<sup>${rank(k)}</sup></span>`,
            )
            .join("") || "—") +
          "</span>",
      )
      .join("");
    el("actions").replaceChildren();
    if (v.waiting) {
      const link = document.createElement("input");
      link.readOnly = true;
      link.value = location.origin + "/r/" + code;
      link.setAttribute("aria-label", "Invite link");
      el("actions").append(link);
      act(
        "Copy invite link",
        async () => {
          try {
            await navigator.clipboard.writeText(link.value);
            toast("Invite link copied");
          } catch {
            link.select();
            toast("Select and copy the invite link");
          }
        },
        true,
      );
    } else if (result) {
      if (v.again.includes(v.seat))
        el("actions").textContent = "Waiting for rematch…";
      else
        act(
          v.again.length ? "Accept rematch" : "Rematch",
          () => emit("rematch"),
          true,
        );
    } else {
      if (v.reopenVersion != null) {
        act(
          "Reopen seat",
          () => {
            panel(
              "Reopen guest seat?",
              '<p>The offline guest hasn’t played yet. This releases their seat and clears the room chat. The same invite link will work again.</p><div class="confirm"><button id="cancel">Cancel</button><button class="primary" id="reopen">Reopen seat</button></div>',
            );
            el("cancel").onclick = () => dialog.close();
            el("reopen").onclick = () => {
              dialog.close();
              if (view === v) emit("reopen", { version: v.reopenVersion });
              else toast("The room changed. Check the guest status.");
            };
          },
          true,
        );
      }
      if (mine && v.chain !== null)
        act("End turn", () => emit("move", { move: { type: "end" } }), true);
      if (v.offer === other) {
        act("Accept draw", () => emit("respondDraw", { accept: true }), true);
        act("Decline", () => emit("respondDraw", { accept: false }));
      } else if (v.offer === undefined)
        act("Offer draw", () => emit("offerDraw"));
      else el("actions").append("Draw offered");
      act("Resign", () => {
        panel(
          "Resign game?",
          '<p>Your opponent will win this game.</p><div class="confirm"><button id="cancel">Keep playing</button><button class="primary" id="resign">Resign</button></div>',
        );
        el("cancel").onclick = () => dialog.close();
        el("resign").onclick = () => {
          dialog.close();
          if (view === v) emit("resign");
          else toast("Game updated. Please review the board.");
        };
      });
    }
    if (!v.waiting)
      act(english ? "Hide English" : "Show English", () => {
        english = !english;
        localStorage.setItem("english", String(english));
        render(v);
      });
  }
}
