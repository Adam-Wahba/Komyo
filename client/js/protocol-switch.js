// Haya (Protocol 2): the Protocol button (WebSocket <-> HTTP polling) and the Server stats button.
// Code written by Haya, moved here from index.html. The transport itself is client/polling.js.

// Haya (Protocol 2): switch between WebSocket and HTTP polling without logging out.
// The transport reconnects, and the "connect" handler below logs in again by itself.
const protocolButton = document.getElementById("protocolButton");
function updateProtocolButton() {
  protocolButton.textContent = socket.mode === "polling" ? "Protocol: Polling" : "Protocol: WebSocket";
}
protocolButton.addEventListener("click", () => {
  socket.switchTo(socket.mode === "polling" ? "websocket" : "polling");
  updateProtocolButton();
});
updateProtocolButton();

// Haya: open the live server stats page in a new tab.
document.getElementById("statsButton").addEventListener("click", () => window.open("/stats.html", "_blank"));
