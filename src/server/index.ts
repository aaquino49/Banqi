import pg from "pg";
import { createApp } from "./app.js";
const local = process.argv.includes("--local");
if (!local && !process.env.DATABASE_URL)
  throw Error("Set DATABASE_URL or use npm run dev for local play");
const db = local
  ? new (await import("@electric-sql/pglite")).PGlite("./.local-db")
  : new pg.Pool({ connectionString: process.env.DATABASE_URL });
const { http, io, drain } = await createApp(db);
const port = Number(process.env.PORT || 3000);
http.listen(port, local ? "127.0.0.1" : "0.0.0.0", () =>
  console.log("Banqi listening on port " + port),
);
async function stop() {
  io.emit("restarting");
  await io.close();
  await drain();
  if (db instanceof pg.Pool) await db.end();
  else await db.close();
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
