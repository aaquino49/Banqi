import type { Socket } from "socket.io-client";
import type { ChatMessage, View } from "../server/app.js";
import type { Seat } from "../engine/game.js";

export function setupChat(socket: Socket, code: string) {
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
    pending = false;
  const readKey = "read:" + code;
  let latest = 0;
  function updateUnread() {
    const reading = panel.matches(":popover-open") && !document.hidden;
    const seen = Number(localStorage.getItem(readKey));
    if (reading && latest > seen) localStorage.setItem(readKey, String(latest));
    unread.hidden = reading || latest <= seen;
  }
  document.addEventListener("visibilitychange", updateUnread);
  window.addEventListener("storage", (event) => {
    if (event.key === readKey) updateUnread();
  });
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
    if (!own) latest = Math.max(latest, message.time);
    if (panel.matches(":popover-open")) log.scrollTop = log.scrollHeight;
    updateUnread();
  }
  panel.addEventListener("toggle", () => {
    if (!panel.matches(":popover-open")) return;
    updateUnread();
    log.scrollTop = log.scrollHeight;
    input.focus();
  });
  socket.on("room:joined", (data) => {
    seat = data.seat;
    latest = 0;
    unread.hidden = true;
    log.replaceChildren();
    data.messages?.forEach(append);
  });
  socket.on("game:state", (view: View) => {
    if (view.waiting) {
      panel.hidePopover();
      log.replaceChildren();
      input.value = "";
      latest = 0;
      unread.hidden = true;
    }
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
