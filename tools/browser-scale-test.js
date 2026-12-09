// Malak (scalability metric): the phone test, done with real browser pages instead of phones.
//
// tools/scalability-test.js measures the SERVER with bare Socket.IO clients. This script measures
// what a user sees: it opens 1, 2, 3 and 4 browser pages running the real chat page (client/),
// and in each round does exactly the steps of the phone test (docs/CONNECTIONS_AND_GROUP_CHAT.md):
//   1. every page registers / logs in its own user (bscale_1 ... bscale_4),
//   2. page 1 creates a NEW group "Browser N-<run>" with the other N-1 users ticked,
//   3. page 1 sends 20 messages in it through the message box,
//   4. the numbers are read from page 1's Network log: "Avg RTT" (until the server's ack, ✓)
//      and "Avg delivered" (until every other member acked, ✓✓).
// Each round uses fresh pages, so the Network log averages start from zero (like reloading a phone).
//
// Limit: the pages run on the same computer as the server, so there is no Wi-Fi hop. Real phones
// add the Wi-Fi delay on top of these numbers.
//
// Usage (server running in another terminal; needs: npm install, then npx playwright install chromium):
//   node tools/browser-scale-test.js
//   node tools/browser-scale-test.js --url http://localhost:3000 --pages 1,2,3,4 --messages 20 --gap 500
const { chromium } = require("playwright");

function option(name, fallback) {
  const index = process.argv.indexOf("--" + name);
  return index === -1 ? fallback : process.argv[index + 1];
}

const URL = option("url", "http://localhost:3000");
const COUNTS = option("pages", "1,2,3,4").split(",").map(Number).filter((n) => n >= 1);
const MESSAGES = Number(option("messages", 20));
const GAP = Number(option("gap", 500));          // ms between two messages
const PASSWORD = "browser-scale-test";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// One "phone": its own browser context (own storage), sized like a laptop window so the
// sidebar (New group, Network log) is visible next to the chat.
async function openPage(browser, username) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await context.newPage();
  await page.goto(URL);
  // Register. A new user is logged in straight away (after the short login animation);
  // an existing one gets "already registered", and then we log in instead.
  await page.click("#switchMode");
  await page.fill("#username", username);
  await page.fill("#password", PASSWORD);
  await page.fill("#confirm", PASSWORD);
  await page.click("#authSubmit");
  const outcome = await Promise.race([
    page.waitForSelector("#chatView:not([hidden])", { timeout: 20000 }).then(() => "in"),
    page.waitForFunction(() => /already/i.test(document.getElementById("authNotice").textContent), null, { timeout: 20000 }).then(() => "exists"),
  ]);
  if (outcome === "exists") {
    await page.click("#switchMode");
    await page.fill("#password", PASSWORD);
    await page.click("#authSubmit");
    await page.waitForSelector("#chatView:not([hidden])", { timeout: 20000 });
  }
  return { context, page };
}

// Reads "Avg RTT 12 ms · Avg delivered 15 ms" from the Network log header.
function readStats(text) {
  const number = (label) => {
    const match = text.match(new RegExp(label + " (\\d+) ms"));
    return match ? Number(match[1]) : null;
  };
  return { rtt: number("Avg RTT"), delivered: number("Avg delivered") };
}

async function round(browser, n, runId) {
  const phones = [];
  for (let i = 1; i <= n; i++) phones.push(await openPage(browser, "bscale_" + i));
  await wait(1000);   // let everyone's "joined" arrive, so page 1 lists them as people to add
  const sender = phones[0].page;
  const group = `Browser ${n}-${runId}`;

  // Create the group with the other pages' users ticked, like on a phone.
  await sender.click("#newGroupButton");
  await sender.fill("#groupName", group);
  for (let i = 2; i <= n; i++) await sender.check(`#memberList input[value="bscale_${i}"]`);
  await sender.click("#groupCreate");
  await sender.waitForSelector("#groupPanel[hidden]", { state: "attached", timeout: 5000 });
  await wait(500);

  for (let k = 1; k <= MESSAGES; k++) {
    await sender.fill("#messageText", "browser scale " + k);
    await sender.press("#messageText", "Enter");
    await wait(GAP);
  }
  await wait(1500);   // last acks

  await sender.click("#logButton");
  await sender.waitForSelector("#logPanel:not([hidden])");
  const stats = readStats(await sender.textContent("#logStats"));
  for (const phone of phones) await phone.context.close();
  await wait(500);
  return { n, ...stats };
}

(async () => {
  const browser = await chromium.launch();
  const runId = Date.now().toString(36);
  console.log(`Browser scalability test against ${URL}: ${MESSAGES} group messages per round, one every ${GAP} ms\n`);
  console.log("pages | Avg RTT (ms) | Avg delivered to all (ms)");
  console.log("------|--------------|--------------------------");
  for (const n of COUNTS) {
    const r = await round(browser, n, runId);
    const delivered = n === 1 ? "no other members" : r.delivered;
    console.log(`${String(n).padStart(5)} | ${String(r.rtt).padStart(12)} | ${delivered}`);
  }
  await browser.close();
})().catch((error) => {
  console.error("Test failed:", error.message);
  process.exit(1);
});
