// Network log panel (Adam): every frame in/out, loss slider, sent/resent/lost, Avg RTT, Avg delivered.

// ---------- Network log panel ----------
const logPanel = document.getElementById("logPanel");

function renderLog() {
  const rtts = netStats.rtts;
  let average = 0;
  rtts.forEach((value) => { average = average + value; });
  average = rtts.length ? Math.round(average / rtts.length) : null;
  let delivered = 0;
  netStats.delivered.forEach((value) => { delivered = delivered + value; });
  delivered = netStats.delivered.length ? Math.round(delivered / netStats.delivered.length) : null;
  document.getElementById("logStats").textContent =
    "Sent " + netStats.sent + " · Resent " + netStats.resent + " · Lost " + netStats.lost +
    " · Avg RTT " + (average === null ? "–" : average + " ms") +
    " · Avg delivered " + (delivered === null ? "–" : delivered + " ms");
  const list = document.getElementById("logList");
  const atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 8;
  list.replaceChildren();
  logLines.forEach((line) => {
    const row = document.createElement("div");
    row.className = "log-line" + (line.lost ? " lost" : "") + (line.error ? " error" : "");
    const time = document.createElement("span");
    time.className = "t";
    time.textContent = new Date(line.time).toLocaleTimeString([], { hour12: false });
    const direction = document.createElement("span");
    direction.className = "d";
    direction.textContent = line.direction === "out" ? "↑" : "↓";
    const type = document.createElement("span");
    type.className = "ty";
    type.textContent = line.type;
    const json = document.createElement("span");
    json.className = "j";
    if (line.lost) {
      const tag = document.createElement("span");
      tag.className = "lost-tag";
      tag.textContent = "LOST ";
      json.append(tag);
    }
    json.append(line.text);
    json.title = line.text;
    row.append(time, direction, type, json);
    list.append(row);
  });
  if (atBottom) list.scrollTop = list.scrollHeight;
}

document.getElementById("logButton").addEventListener("click", () => {
  logPanel.hidden = !logPanel.hidden;
  if (!logPanel.hidden) { renderLog(); document.getElementById("logList").scrollTop = 1e9; }
});
document.getElementById("logClose").addEventListener("click", () => { logPanel.hidden = true; });
document.getElementById("flightToggle").addEventListener("click", (event) => {
  const lane = document.getElementById("flight");
  lane.hidden = !lane.hidden;
  event.currentTarget.setAttribute("aria-pressed", String(!lane.hidden));
});
document.getElementById("lossSlider").addEventListener("input", (event) => {
  lossPercent = Number(event.target.value);
  document.getElementById("lossValue").textContent = lossPercent + "%";
});
document.getElementById("replyCancel").addEventListener("click", cancelReply);
document.getElementById("editCancel").addEventListener("click", cancelEdit);
