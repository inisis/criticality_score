import { collect, breakdown, repository } from "./score.js?v=3";
const $ = (s) => document.querySelector(s);
const canvas = $("canvas"),
  ctx = canvas.getContext("2d");
let snapshot, controller;

function draw(data, rows, source) {
  const { repository: name, score, collected_at: date } = data;
  const gradient = ctx.createLinearGradient(0, 0, 1600, 900);
  ["#80e5ff", "#b99aff", "#ffabd8", "#ffda9e"].forEach((c, i) =>
    gradient.addColorStop(i / 3, c),
  );
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1600, 900);
  const bg = ctx.createRadialGradient(1280, 420, 70, 1140, 380, 1000);
  bg.addColorStop(0, "#33204b");
  bg.addColorStop(1, "#10111c");
  ctx.fillStyle = bg;
  ctx.fillRect(4, 4, 1592, 892);
  function text(
    value,
    x,
    y,
    size,
    color = "#faf8ff",
    weight = 600,
    width = 1400,
  ) {
    ctx.fillStyle = color;
    ctx.font = weight + " " + size + "px system-ui,sans-serif";
    ctx.fillText(value, x, y, width);
  }
  const muted = "#bebad6";
  text("◈   CRITICALITY SCORE", 84, 100, 32, gradient);
  ctx.textAlign = "right";
  text(source + "   /   " + date.slice(0, 10), 1516, 100, 29, muted);
  ctx.textAlign = "left";
  text(name, 80, 260, 68, undefined, 700, 845);
  text(score.toFixed(5), 68, 478, 171, gradient, 750, 804);
  text("out of 1.00   ·   OpenSSF model estimate", 86, 550, 37, muted, 400);
  ctx.save();
  ctx.translate(1230, 392);
  for (let i = 0; i < 120; i++) {
    ctx.rotate((Math.PI * 2) / 120);
    ctx.fillStyle = i < Math.round(score * 120) ? gradient : "#ffffff26";
    ctx.fillRect(-3, -248, 6, i % 10 === 0 ? 62 : 38);
  }
  ctx.restore();
  ctx.textAlign = "center";
  text((score * 100).toFixed(1) + "%", 1230, 410, 75);
  text("OF MAXIMUM", 1230, 467, 24, muted);
  ctx.textAlign = "left";
  ctx.fillStyle = "#ffffff30";
  ctx.fillRect(84, 680, 1432, 2);
  rows.slice(0, 3).forEach((row, i) => {
    const x = 84 + i * 487;
    text(row.label, x, 753, 32, muted, 500, 450);
    text("+" + row.points.toFixed(5) + " pts", x, 824, 43, gradient);
  });
  canvas.setAttribute(
    "aria-label",
    name +
      " criticality score " +
      score.toFixed(5) +
      " out of 1. " +
      source +
      " " +
      date,
  );
}

function render(data, source) {
  const name = repository(data.repository || "");
  if (!/^\d{4}-\d\d-\d\d/.test(data.collected_at))
    throw Error("Snapshot requires a collection date.");
  const rows = breakdown(data.metrics || {});
  const score = Number(rows.reduce((sum, r) => sum + r.points, 0).toFixed(5));
  snapshot = {
    repository: name,
    collected_at: data.collected_at,
    metrics: data.metrics,
    score,
  };
  draw(snapshot, rows, source);
  $("#rows").replaceChildren();
  for (const r of rows) {
    const el = document.createElement("div");
    el.className = "row";
    el.innerHTML =
      '<div class="metric">' +
      r.label +
      '<div class="unit">' +
      r.unit +
      '</div></div><div class="value">' +
      r.value.toLocaleString("en-US") +
      '</div><div class="track"><div class="fill"></div></div><div class="points">+' +
      r.points.toFixed(5) +
      "</div>";
    el.querySelector(".fill").style.width =
      (r.points / rows[0].points) * 100 + "%";
    $("#rows").append(el);
  }
  $("#result").hidden = false;
  if (source !== "EXAMPLE") $("form input").value = name;
}

function status(message, error = false) {
  $("#status").textContent = message;
  $("#status").className = error ? "error" : "";
}
async function savedResult(input, signal) {
  const key = repository(input).toLowerCase();
  let local;
  try {
    local = JSON.parse(localStorage.getItem("score:" + key));
    if (
      local &&
      (repository(local.repository).toLowerCase() !== key ||
        !Date.parse(local.collected_at))
    )
      local = null;
    if (local) breakdown(local.metrics);
  } catch {
    local = null;
  }
  const file = {
    "numpy/numpy": "numpy.json",
    "inisis/onnxslim": "onnxslim.json",
  }[key];
  if (file) {
    try {
      const bundled = await (await fetch(file + "?v=3", { signal })).json();
      if (
        !local ||
        Date.parse(bundled.collected_at) > Date.parse(local.collected_at)
      )
        return bundled;
    } catch {}
  }
  return local;
}

async function run(load, source) {
  controller?.abort();
  const input = $("form input").value;
  const active = (controller = new AbortController());
  const refresh = source === "REFRESH";
  $("#result").hidden = !refresh;
  $("#refresh").hidden = true;
  $("#run").textContent = "Cancel";
  status("Loading…");
  try {
    let data;
    if (source === "LOOKUP") {
      data = await savedResult(input, active.signal);
      source = data ? "SNAPSHOT" : "LIVE";
    }
    if (controller !== active || active.signal.aborted) return;
    if (refresh) source = "LIVE";
    if (!data) data = await load(active.signal);
    if (controller !== active || active.signal.aborted) return;
    render(data, source);
    if (source === "LIVE") {
      try {
        localStorage.setItem(
          "score:" + repository(input).toLowerCase(),
          JSON.stringify(snapshot),
        );
      } catch {}
    }
    status(
      (source === "LIVE" ? "Live score" : "Saved score") +
        " · " +
        snapshot.collected_at.slice(0, 10) +
        " · " +
        snapshot.score.toFixed(5),
    );
  } catch (err) {
    if (controller !== active) return;
    if (refresh)
      status(
        "Refresh unavailable. Keeping the displayed score from " +
          snapshot.collected_at.slice(0, 10) +
          ". " +
          (active.signal.aborted ? "" : err.message),
      );
    else
      status(
        err.message +
          (err.fallback ? " Use Open JSON to import a CLI result." : ""),
        true,
      );
  } finally {
    if (controller === active) {
      controller = null;
      $("#refresh").hidden = $("#result").hidden || source === "EXAMPLE";
      $("#run").textContent = "Calculate score ↗";
      if (active.signal.aborted) status("Calculation canceled.");
    }
  }
}
function lookup(input, refresh = false) {
  $("form input").value = input;
  run(
    (signal) => collect(input, status, signal),
    refresh ? "REFRESH" : "LOOKUP",
  );
}
$("form").onsubmit = (e) => {
  e.preventDefault();
  if (controller) return controller.abort();
  lookup($("form input").value);
};
$("#refresh").onclick = () => lookup(snapshot.repository, true);
function example() {
  run(async () => await (await fetch("onnxslim.json")).json(), "EXAMPLE");
}
$("#example").onclick = example;
$("#load").onclick = () => $("#file").click();
$("#file").onchange = (e) => {
  const file = e.target.files[0];
  if (file) run(async () => JSON.parse(await file.text()), "SNAPSHOT");
  e.target.value = "";
};
function save(blob, extension) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download =
    snapshot.repository.replace("/", "-") + "-criticality." + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
$("#json").onclick = () =>
  save(
    new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" }),
    "json",
  );
$("#png").onclick = () => canvas.toBlob((blob) => save(blob, "png"));
function show(on) {
  document.body.classList.toggle("show", on);
  $("#present").textContent = on ? "Exit presentation" : "⛶  Present";
}
$("#present").onclick = () => {
  const on = !document.body.classList.contains("show");
  show(on);
  if (on) document.documentElement.requestFullscreen?.().catch(() => {});
  else if (document.fullscreenElement) document.exitFullscreen();
};
document.onfullscreenchange = () => {
  if (!document.fullscreenElement) show(false);
};
document.onkeydown = (e) => {
  if (e.key === "Escape") show(false);
};
const requested = new URLSearchParams(location.search).get("repo");
if (requested) lookup(requested);
else example();
