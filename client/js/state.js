// Shared state of the chat page (Adam). Every other file in client/js reads and changes these.

const conversations = new Map();
const knownIds = new Set();
const onlineUsers = new Set();   // names the server says are online
const unread = {};               // name -> number of unread messages
const typingTimers = {};         // name -> timer that hides "typing…" after 3 s
const waitingForAck = {};        // id -> { message, tries, timer, errorShown }
const messageStatus = {};        // id -> "sending" / "sent" / "delivered" / "seen" / "not sent"
const lastSeenSent = {};         // id -> true once we've told the server we saw that message
let newLine = null;              // { name, count }: where to draw the "N new messages" line
const rttInfo = {};              // id -> { firstSent, tries, server (ms or null), delivered (ms) }
const reactions = {};            // id -> { name: emoji }
const ACK_TIMEOUT = 3000;
const MAX_TRIES = 5;
const TYPING_EVERY = 2000;       // send "typing" at most once every 2 s
const TYPING_SHOW = 3000;        // hide "typing…" 3 s after the last one
const REACTION_CHOICES = ["❤️", "😂", "👍", "😮", "😢"];

const contacts = new Set();      // chat list keys: a username, or "group:<name>" for a group
let myName = "";
let currentContact = "";
let credentials = null;
let authAction = "login";   // "login" or "register"
let connected = false;
let errorTimer = null;
let lastTypingSent = 0;
let selectedId = null;      // the bubble that was tapped (shows reactions / Reply / timing)
let replyTarget = null;     // { id, from, text } of the message being replied to
let editTarget = null;      // our own message being edited, or null

let deviceId = localStorage.getItem("komyo-device-id");
if (!deviceId) {
  deviceId = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  localStorage.setItem("komyo-device-id", deviceId);
}

const authView = document.getElementById("authView");
const chatView = document.getElementById("chatView");
const authNotice = document.getElementById("authNotice");
const authSubmit = document.getElementById("authSubmit");
const contactList = document.getElementById("contactList");
const messagesView = document.getElementById("messages");
const messageInput = document.getElementById("messageText");
const sendButton = document.querySelector("#composer button[type=submit]");
const photoButton = document.getElementById("photoButton");
const errorBar = document.getElementById("errorBar");
