import type { RoomSummary } from "../server/app.js";

function savedRooms() {
  const last = localStorage.getItem("last");
  return Object.keys(localStorage)
    .filter((key) => /^seat:[A-Z2-9]{6}$/.test(key))
    .map((key) => key.slice(5))
    .sort((a, b) => Number(b === last) - Number(a === last));
}

export function setupRooms(
  current: string | undefined,
  panel: (title: string, body: string) => void,
) {
  const games = document.getElementById("games")!;
  const resume = document.getElementById("resume")!;
  function refresh() {
    games.hidden = !current;
    resume.hidden = !savedRooms().length;
  }
  refresh();
  window.addEventListener("pageshow", refresh);
  window.addEventListener("storage", refresh);
  games.onclick = resume.onclick = () => {
    panel(
      "My games",
      `
     <div class="room-controls">
     <a class="primary" href="/?new" target="_blank" rel="noopener" title="Start a game in a new tab">New game ↗</a>
     <button id="join-another">Join with code</button>
     </div>
     <p>Start a new game in another tab to invite a different opponent.</p>
     <div id="rooms"></div>`,
    );
    document.getElementById("join-another")!.onclick = () =>
      document.getElementById("join")!.click();
    const list = document.getElementById("rooms")!;
    const rooms = savedRooms();
    for (const code of rooms) {
      const row = document.createElement("div");
      row.className = "room";
      row.innerHTML = `<a href="/r/${code}"><strong>${code}</strong>${current === code ? " · Current" : ""}<small>Checking…</small></a>`;
      if (current === code)
        row.querySelector("a")!.onclick = (e) => {
          e.preventDefault();
          list.closest("dialog")?.close();
        };
      list.append(row);
    }
    void loadRooms(list, rooms);
  };
}

async function loadRooms(list: HTMLElement, rooms: string[]) {
  // Keep batches inside the server's 2 KB request limit.
  for (let start = 0; start < rooms.length && list.isConnected; start += 16) {
    const batch = rooms.slice(start, start + 16);
    let data: RoomSummary[];
    try {
      const response = await fetch("/api/rooms/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          batch.map((code) => ({
            code,
            seatToken: localStorage.getItem("seat:" + code),
          })),
        ),
      });
      if (!response.ok) throw Error();
      data = await response.json();
    } catch {
      batch.forEach(
        (_, i) =>
          (list.children[start + i].querySelector("small")!.textContent =
            "Status unavailable"),
      );
      continue;
    }
    batch.forEach((code, i) => {
      const row = list.children[start + i];
      const summary = data.find((s) => s.code === code);
      const info = row.querySelector("small")!;
      if (!summary) {
        info.textContent = "Room unavailable";
        return;
      }
      info.textContent =
        summary.status === "waiting"
          ? "Waiting for opponent"
          : summary.status === "finished"
            ? "Game over"
            : summary.yourTurn
              ? "Your turn"
              : "Opponent’s turn";
      if (summary.yourTurn) info.className = "your-turn";
      if (summary.lastMessage > Number(localStorage.getItem("read:" + code))) {
        const dot = document.createElement("span");
        dot.className = "room-dot";
        dot.setAttribute("role", "img");
        dot.setAttribute("aria-label", "Unread messages");
        info.append(dot);
      }
      if (summary.status === "waiting") {
        const copy = document.createElement("button");
        copy.textContent = "Copy invite";
        copy.onclick = async () => {
          const url = location.origin + "/r/" + code;
          try {
            await navigator.clipboard.writeText(url);
            copy.textContent = "Copied";
          } catch {
            const link = document.createElement("input");
            link.readOnly = true;
            link.value = url;
            link.setAttribute("aria-label", "Invite link");
            copy.replaceWith(link);
            link.select();
          }
        };
        row.append(copy);
      }
    });
  }
}
