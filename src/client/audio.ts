type Cue =
  | "tap"
  | "flip"
  | "move"
  | "capture"
  | "end"
  | "ready"
  | "win"
  | "loss"
  | "draw";
let context: AudioContext | undefined;
let enabled = localStorage.getItem("sound") !== "off";
const toggle = document.getElementById("sound")!;
function sync() {
  toggle.setAttribute("aria-pressed", String(enabled));
  toggle.title = enabled ? "Mute sounds" : "Enable sounds";
}
sync();
function unlock() {
  if (!enabled || !window.AudioContext) return;
  try {
    context ??= new AudioContext();
    if (context.state === "suspended") void context.resume().catch(() => {});
  } catch {
    /* Sound is optional on devices without audio output. */
  }
}
document.addEventListener("pointerdown", unlock);
document.addEventListener("keydown", unlock);
document.addEventListener(
  "click",
  (event) => {
    if (
      (event.target as Element).closest("button:not(#sound), a") &&
      !(event.target as Element).closest("#board")
    )
      cue("tap");
  },
  true,
);
toggle.onclick = () => {
  enabled = !enabled;
  localStorage.setItem("sound", enabled ? "on" : "off");
  sync();
  if (enabled) {
    unlock();
    cue("ready");
  } else {
    void context?.close();
    context = undefined;
  }
};
const melodies = {
  ready: [440, 659],
  win: [392, 494, 587, 784],
  loss: [392, 330, 247],
  draw: [392, 440, 392],
  end: [392],
};
export function cue(name: Cue) {
  const ctx = context;
  if (!enabled || !ctx || ctx.state !== "running") return;
  const now = ctx.currentTime;
  function tone(freq: number, delay: number, length: number, level: number) {
    const start = now + delay,
      osc = ctx!.createOscillator(),
      gain = ctx!.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    osc.connect(gain).connect(ctx!.destination);
    osc.start(start);
    osc.stop(start + length);
  }
  // Short, inharmonic resonances give the pieces a wooden attack.
  function knock(f: number, t: number, volume: number) {
    tone(f, t, 0.14, volume);
    tone(f * 2.72, t, 0.082, volume * 0.42);
    tone(f * 4.18, t, 0.043, volume * 0.27);
  }
  switch (name) {
    case "tap":
      return knock(580, 0, 0.055);
    case "move":
      return knock(410, 0, 0.16);
    case "flip":
      knock(640, 0, 0.09);
      return knock(465, 0.1, 0.14);
    case "capture":
      knock(525, 0, 0.15);
      knock(280, 0.075, 0.21);
      return tone(880, 0.09, 0.56, 0.045);
    default:
      melodies[name].forEach((f, i) => {
        tone(f, i * 0.155, 0.95, 0.085);
        tone(f * 2.01, i * 0.155, 0.46, 0.022);
      });
  }
}
