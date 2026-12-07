import {
  droppedFiles,
  fileName,
  isSameFile,
  onLaunchFiles,
  pickFiles,
  readPdf,
  setWindowTitle,
} from "./backend.js";
import { collectComments, countComments, formatPdfDate, typeLabel } from "./comments.js";

const APP_NAME = "Karui PDF";
const VIEWER_URL = "pdfjs/web/viewer.html?file=";
const HIDE_IN_VIEWER = [
  "#downloadButton",
  "#secondaryDownload",
  "#secondaryOpenFile",
  "#viewsManagerAddFileButton",
  "#editorModeButtons",
  "#editorModeSeparator",
].join(",");

const $ = (id) => document.getElementById(id);
const tabsEl = $("tabs");
const viewersEl = $("viewers");
const emptyEl = $("empty");
const commentsEl = $("comments");
const commentListEl = $("commentList");
const commentCountEl = $("commentCount");
const commentsBtn = $("commentsBtn");
const themeBtn = $("themeBtn");
const toastEl = $("toast");

const tabs = [];
let activeTab = null;
const waitingViewers = new Map();

// ---- 設定（明るさ・コメント欄）----

const prefs = {
  get theme() {
    return localStorage.getItem("karui.theme") === "dark" ? "dark" : "light";
  },
  set theme(v) {
    localStorage.setItem("karui.theme", v);
  },
  get showComments() {
    return localStorage.getItem("karui.comments") !== "off";
  },
  set showComments(v) {
    localStorage.setItem("karui.comments", v ? "on" : "off");
  },
};

function applyTheme() {
  const theme = prefs.theme;
  document.documentElement.dataset.theme = theme;
  themeBtn.textContent = theme === "dark" ? "ライト" : "ダーク";
  for (const tab of tabs) {
    tab.iframe.contentDocument?.documentElement.style.setProperty("color-scheme", theme);
  }
}

function applyCommentsVisibility() {
  const show = prefs.showComments;
  commentsEl.hidden = !show;
  commentsBtn.setAttribute("aria-pressed", String(show));
}

// ---- トースト ----

let toastTimer = 0;
function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("is-shown");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("is-shown"), 3500);
}

// ---- PDF.js の閲覧画面 ----

// viewer.html は読み込み時に親の document へ webviewerloaded を送る。ここで既定の設定を入れる。
document.addEventListener("webviewerloaded", (e) => {
  const win = e.detail?.source;
  const resolve = win && waitingViewers.get(win);
  if (!resolve) return;
  waitingViewers.delete(win);
  const opts = win.PDFViewerApplicationOptions;
  opts.set("disablePreferences", true);
  opts.set("defaultUrl", "");
  opts.set("annotationEditorMode", -1);
  opts.set("enableScripting", false);
  opts.set("isEvalSupported", false);
  opts.set("viewerCssTheme", prefs.theme === "dark" ? 2 : 1);
  win.PDFViewerApplication.initializedPromise.then(() => resolve(win));
});

function createViewer() {
  const iframe = document.createElement("iframe");
  iframe.title = "PDF";
  iframe.src = VIEWER_URL;
  viewersEl.append(iframe);
  const ready = new Promise((resolve) => waitingViewers.set(iframe.contentWindow, resolve));
  return { iframe, ready };
}

function decorateViewer(win) {
  const doc = win.document;
  // viewer.html の CSP（style-src 'self'）は書き込んだ <style> を止めるので、同じ場所のファイルとして読ませる
  const link = doc.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL("viewer-extra.css", location.href).href;
  doc.head.append(link);
  // viewer.css の指定に負けないよう、要素へ直接書く
  for (const el of doc.querySelectorAll(HIDE_IN_VIEWER)) {
    el.style.setProperty("display", "none", "important");
  }
  doc.documentElement.style.setProperty("color-scheme", prefs.theme);
  win.addEventListener("keydown", onKeydown, true);
  // PDF.js は落とされたファイルを自分のタブで開いてしまうので、先に受け取って新しいタブで開く
  win.addEventListener("dragover", onDragOver, true);
  win.addEventListener("drop", onDrop, true);
}

// ---- タブ ----

function renderTab(tab) {
  const wrap = document.createElement("div");
  wrap.className = "tab";
  const label = document.createElement("button");
  label.type = "button";
  label.className = "tab-label";
  label.setAttribute("role", "tab");
  label.textContent = tab.name;
  label.title = tab.name;
  label.addEventListener("click", () => activate(tab));
  label.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      cycleTab(e.key === "ArrowRight" ? 1 : -1, true);
    }
  });
  const close = document.createElement("button");
  close.type = "button";
  close.className = "tab-close";
  close.tabIndex = -1;
  close.textContent = "×";
  close.setAttribute("aria-label", `${tab.name} を閉じる`);
  close.title = "閉じる";
  close.addEventListener("click", () => closeTab(tab));
  wrap.append(label, close);
  tabsEl.append(wrap);
  return wrap;
}

function activate(tab, focusTab = false) {
  activeTab = tab;
  for (const t of tabs) {
    const on = t === tab;
    t.tabEl.classList.toggle("is-active", on);
    t.tabEl.querySelector(".tab-label").setAttribute("aria-selected", String(on));
    t.iframe.classList.toggle("is-active", on);
  }
  emptyEl.hidden = Boolean(tab);
  setWindowTitle(tab ? `${tab.name} — ${APP_NAME}` : APP_NAME);
  if (tab) {
    tab.tabEl.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focusTab) tab.tabEl.querySelector(".tab-label").focus();
  }
  renderComments();
}

function cycleTab(step, focusTab = false) {
  if (tabs.length < 2 || !activeTab) return;
  const i = tabs.indexOf(activeTab);
  activate(tabs[(i + step + tabs.length) % tabs.length], focusTab);
}

function closeTab(tab) {
  const i = tabs.indexOf(tab);
  if (i < 0) return;
  tabs.splice(i, 1);
  tab.app?.close();
  tab.iframe.remove();
  tab.tabEl.remove();
  if (activeTab === tab) activate(tabs[Math.min(i, tabs.length - 1)] ?? null);
}

async function findTab(item) {
  for (const t of tabs) {
    if (await isSameFile(t.item, item)) return t;
  }
  return null;
}

async function openFile(item) {
  const existing = await findTab(item);
  if (existing) {
    activate(existing);
    return;
  }
  const name = fileName(item);
  if (!/\.pdf$/i.test(name)) {
    toast(`PDF ではないため開けません: ${name}`);
    return;
  }
  let data;
  try {
    data = await readPdf(item);
  } catch (err) {
    console.error(err);
    toast(`開けませんでした: ${name}`);
    return;
  }
  const { iframe, ready } = createViewer();
  const tab = { item, name, iframe, tabEl: null, app: null, threads: null };
  tab.tabEl = renderTab(tab);
  tabs.push(tab);
  activate(tab);

  const win = await ready;
  if (!tabs.includes(tab)) return;
  decorateViewer(win);
  tab.app = win.PDFViewerApplication;
  await tab.app.open({ data, filename: name });
  if (!tabs.includes(tab) || !tab.app.pdfDocument) return;
  try {
    tab.threads = await collectComments(tab.app.pdfDocument);
  } catch (err) {
    console.error(err);
    tab.threads = [];
  }
  if (activeTab === tab) renderComments();
}

async function openFiles(items) {
  for (const item of items) await openFile(item);
}

function onDragOver(e) {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  e.stopPropagation();
  e.dataTransfer.dropEffect = "copy";
}

async function onDrop(e) {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  e.stopPropagation();
  await openFiles(await droppedFiles(e.dataTransfer));
}

// ---- コメント一覧 ----

function commentButton(c, isReply) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = isReply ? "comment is-reply" : "comment";
  const meta = document.createElement("div");
  meta.className = "comment-meta";
  const type = document.createElement("span");
  type.className = "comment-type";
  type.textContent = isReply ? "返信" : typeLabel(c.subtype);
  const author = document.createElement("span");
  author.className = "comment-author";
  author.textContent = c.author || "名前なし";
  const date = document.createElement("span");
  date.textContent = formatPdfDate(c.date);
  meta.append(type, author, date);
  const body = document.createElement("div");
  body.className = c.body ? "comment-body" : "comment-body is-blank";
  body.textContent = c.body || "（本文なし）";
  btn.append(meta, body);
  btn.addEventListener("click", () => jumpTo(c));
  return btn;
}

function renderComments() {
  commentListEl.replaceChildren();
  commentCountEl.textContent = "";
  const tab = activeTab;
  if (!tab) return;
  if (!tab.threads) {
    commentListEl.append(note("読み込み中…"));
    return;
  }
  const total = countComments(tab.threads);
  commentCountEl.textContent = `${total}件`;
  if (total === 0) {
    commentListEl.append(note("この PDF にコメントはありません"));
    return;
  }
  let page = 0;
  for (const t of tab.threads) {
    if (t.pageNumber !== page) {
      page = t.pageNumber;
      const h = document.createElement("h3");
      h.className = "comment-page";
      h.textContent = `${page}ページ`;
      commentListEl.append(h);
    }
    commentListEl.append(commentButton(t, false));
    for (const r of t.replies) commentListEl.append(commentButton(r, true));
  }
}

function note(text) {
  const p = document.createElement("p");
  p.className = "comment-empty";
  p.textContent = text;
  return p;
}

function jumpTo(c) {
  const tab = activeTab;
  if (!tab?.app) return;
  const [x1 = 0, , , y2 = 0] = c.rect ?? [];
  tab.app.pdfLinkService.goToXY(c.pageNumber, Math.max(0, x1 - 40), y2 + 40);
  flashAnnotation(tab, c.id);
}

function flashAnnotation(tab, id, tries = 0) {
  const doc = tab.iframe.contentDocument;
  const el = doc?.querySelector(`.annotationLayer [data-annotation-id="${CSS.escape(id)}"]`);
  if (!el) {
    if (tries < 20) setTimeout(() => flashAnnotation(tab, id, tries + 1), 100);
    return;
  }
  el.classList.add("karui-flash");
  setTimeout(() => el.classList.remove("karui-flash"), 1600);
}

// ---- キー操作 ----

function onKeydown(e) {
  if (!(e.ctrlKey || e.metaKey)) return;
  const key = e.key.toLowerCase();
  let handled = true;
  if (key === "o" && !e.shiftKey) openDialog();
  else if (key === "w" && !e.shiftKey) activeTab && closeTab(activeTab);
  else if (key === "tab") cycleTab(e.shiftKey ? -1 : 1);
  else if (key === "m" && e.shiftKey) toggleComments();
  else handled = false;
  if (handled) {
    e.preventDefault();
    e.stopPropagation();
  }
}

async function openDialog() {
  try {
    await openFiles(await pickFiles());
  } catch (err) {
    console.error(err);
    toast("ファイルを選べませんでした");
  }
}

function toggleComments() {
  prefs.showComments = !prefs.showComments;
  applyCommentsVisibility();
}

// ---- 起動 ----

$("openBtn").addEventListener("click", openDialog);
commentsBtn.addEventListener("click", toggleComments);
themeBtn.addEventListener("click", () => {
  prefs.theme = prefs.theme === "dark" ? "light" : "dark";
  applyTheme();
});
window.addEventListener("keydown", onKeydown, true);
window.addEventListener("dragover", onDragOver, true);
window.addEventListener("drop", onDrop, true);

applyTheme();
applyCommentsVisibility();
activate(null);
onLaunchFiles(openFiles);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((err) => console.error(err));
}
