import type { Socket } from "socket.io-client";
import type { ChatMessage, View } from "../server/app.js";
import type { Seat } from "../engine/game.js";

export function setupChat(socket: Socket) {
  const toggle = document.getElementById("open-chat")!;
  const panel = document.getElementById("chat")!;
  const unread = document.getElementById("unread")!;
  const log = document.getElementById("messages")!;
  const status = document.getElementById("chat-status")!;
  const form = document.getElementById("compose") as HTMLFormElement;
  const input = document.getElementById("message") as HTMLInputElement;
  const send = form.querySelector("button")!;
  let seat: Seat,
    ready = false,
    pending = false,
    count = 0,
    lastSeen = 0;
  let connected = false;
  function sync(error?: string) {
    send.disabled = !ready || pending || !input.value.trim();
    status.textContent =
      error ||
      (!ready
        ? "Reconnecting…"
        : !connected
          ? "Opponent offline · Chat history is temporary."
          : "Only you and your opponent · Last 50 messages");
  }
  function append(message: ChatMessage) {
    const own = message.seat === seat;
    const row = document.createElement("div");
    row.className = own ? "mine" : "theirs";
    const author = document.createElement("small");
    author.textContent =
      (own ? "You" : "Opponent") +
      " · " +
      new Date(message.time).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      });
    const body = document.createElement("div");
    body.textContent = message.text;
    body.dir = "auto";
    row.append(author, body);
    log.append(row);
    if (log.childElementCount > 50) log.firstElementChild!.remove();
    if (panel.matches(":popover-open")) {
      log.scrollTop = log.scrollHeight;
      lastSeen = message.time;
    } else if (!own && message.time > lastSeen) {
      unread.hidden = false;
      unread.textContent = String(++count);
    }
  }
  panel.addEventListener("toggle", () => {
    if (!panel.matches(":popover-open")) return;
    count = 0;
    unread.hidden = true;
    lastSeen = Date.now();
    log.scrollTop = log.scrollHeight;
    input.focus();
  });
  socket.on("room:joined", (data) => {
    seat = data.seat;
    count = 0;
    unread.hidden = true;
    log.replaceChildren();
    data.messages?.forEach(append);
  });
  socket.on("game:state", (view: View) => {
    toggle.hidden = view.waiting;
    ready = !view.waiting;
    connected = view.connected;
    sync();
  });
  socket.on("disconnect", () => {
    ready = false;
    sync();
  });
  socket.on("chat:message", append);
  input.oninput = () => sync();
  form.onsubmit = (e) => {
    e.preventDefault();
    if (send.disabled || !socket.connected) return;
    const draft = input.value;
    pending = true;
    sync();
    socket
      .timeout(5000)
      .emit("chat:send", draft, (err: Error | null, error: string | null) => {
        pending = false;
        if (!err && !error && input.value === draft) input.value = "";
        sync(
          err
            ? "Delivery unconfirmed. Check the chat before retrying."
            : (error ?? undefined),
        );
      });
    input.focus();
  };
}
