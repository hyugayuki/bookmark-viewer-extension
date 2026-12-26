const folderTreeEl = document.getElementById("folder-tree");
const listEl = document.getElementById("list");
const searchEl = document.getElementById("search");
const currentTitleEl = document.getElementById("current-title");
const itemCountEl = document.getElementById("item-count");
const searchStatusEl = document.getElementById("search-status");

let flatBookmarks = []; // { id, title, url, path }
let activeFolderId = null;
let searchStatusTimer = null;

function faviconUrl(pageUrl) {
  const url = new URL(chrome.runtime.getURL("_favicon/"));
  url.searchParams.set("pageUrl", pageUrl);
  url.searchParams.set("size", "32");
  return url.toString();
}

// ドメインからの機械的な変換では不自然になるサイトの表示名（www. は除いて照合）
const SITE_NAMES = {
  "mail.google.com": "Gmail",
  "github.com": "GitHub",
  "gist.github.com": "GitHub Gist",
  "youtube.com": "YouTube",
  "music.youtube.com": "YouTube Music",
  "app.getpocket.com": "Pocket",
  "getpocket.com": "Pocket",
  "twitter.com": "X (Twitter)",
  "x.com": "X (Twitter)",
  "mstdn.guru": "Mastodon (mstdn.guru)",
};

// サイト名に含めても意味のないサブドメイン
const GENERIC_SUBDOMAINS = new Set(["www", "app", "web", "m"]);
// co.jp や com.au のような 2 階層 TLD の 1 階層目
const SECOND_LEVEL_LABELS = new Set([
  "ac", "co", "com", "ed", "edu", "go", "gov", "gr", "lg", "ne", "net", "or", "org",
]);

function parseWebUrl(url) {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) ? parsed : null;
  } catch {
    return null;
  }
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// 例: www.dropbox.com → "Dropbox"、drive.google.com → "Google Drive"
function siteName(parsed) {
  const host = parsed.hostname.replace(/^www\./, "");
  if (Object.hasOwn(SITE_NAMES, host)) return SITE_NAMES[host];

  const labels = host.split(".");
  const isIpAddress = host.startsWith("[") || /^[\d.]+$/.test(host);
  if (labels.length < 2 || isIpAddress) return parsed.host;

  const tld = labels.pop();
  if (labels.length > 1 && tld.length === 2 && SECOND_LEVEL_LABELS.has(labels.at(-1))) {
    labels.pop();
  }
  const domain = labels.pop();
  const subdomains = labels.filter((l) => !GENERIC_SUBDOMAINS.has(l));
  return [domain, ...subdomains.reverse()].map(capitalize).join(" ");
}

// タイトルが未設定、または URL そのものの場合はサイト名で補う
function displayTitle(item) {
  const title = (item.title || "").trim();
  if (title && title !== item.url && !/^https?:\/\/\S+$/i.test(title)) return title;
  const parsed = parseWebUrl(item.url);
  return parsed ? siteName(parsed) : title || item.url;
}

function urlRest(parsed) {
  const rest = parsed.pathname + parsed.search + parsed.hash;
  if (rest === "/") return "";
  try {
    return decodeURI(rest);
  } catch {
    return rest;
  }
}

// ダークモード向けの白い favicon（GitHub など）は白い台座では見えないため判別する。
// 白地にロゴが載った favicon はロゴ部分の色で見分けられるので対象外。
function isWhiteOnlyIcon(img) {
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  let visible = 0;
  let white = 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    visible += alpha;
    if (Math.min(data[i], data[i + 1], data[i + 2]) >= 220) white += alpha;
  }
  return visible > 0 && white / visible > 0.95;
}

function countDirectBookmarks(node) {
  return (node.children || []).filter((c) => c.url).length;
}

function subfoldersOf(node) {
  return (node.children || []).filter((c) => !c.url);
}

function folderTitle(folder) {
  return folder.title || "(無題のフォルダ)";
}

function countLabel(folderCount, bookmarkCount) {
  const parts = [];
  if (folderCount > 0) parts.push(`フォルダ ${folderCount} 個`);
  if (bookmarkCount > 0) parts.push(`${bookmarkCount} 件`);
  return parts.join("・");
}

function isExpandable(node) {
  return node.hasAttribute("aria-expanded");
}

function isExpanded(node) {
  return node.getAttribute("aria-expanded") === "true";
}

function setExpanded(node, expanded) {
  node.setAttribute("aria-expanded", String(expanded));
  node.querySelector(".twisty").classList.toggle("expanded", expanded);
  node.querySelector(".folder-children").classList.toggle("collapsed", !expanded);
  // Tab の停止位置が閉じたフォルダの中に隠れないよう、閉じたフォルダ自身へ移す
  const tabStop = node.querySelector('.folder-node[tabindex="0"]');
  if (!expanded && tabStop) {
    const hadFocus = tabStop === document.activeElement;
    setTreeTabStop(node);
    if (hadFocus) node.focus();
  }
}

// ツリー全体で Tab の停止位置は 1 つだけにし、内部は矢印キーで移動する
function setTreeTabStop(node) {
  folderTreeEl.querySelectorAll('.folder-node[tabindex="0"]').forEach((el) => {
    el.tabIndex = -1;
  });
  node.tabIndex = 0;
}

function onTreeKeydown(e) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const node = e.target.closest(".folder-node");
  if (!node) return;

  const visible = [...folderTreeEl.querySelectorAll(".folder-node")].filter(
    (el) => !el.parentElement.closest(".collapsed")
  );
  const index = visible.indexOf(node);
  let next = null;

  switch (e.key) {
    case "ArrowDown":
      next = visible[index + 1];
      break;
    case "ArrowUp":
      next = visible[index - 1];
      break;
    case "Home":
      next = visible[0];
      break;
    case "End":
      next = visible.at(-1);
      break;
    case "ArrowRight":
      if (isExpandable(node)) {
        if (isExpanded(node)) next = visible[index + 1];
        else setExpanded(node, true);
      }
      break;
    case "ArrowLeft":
      if (isExpandable(node) && isExpanded(node)) setExpanded(node, false);
      else next = node.parentElement.closest(".folder-node");
      break;
    case "Enter":
    case " ":
      if (!e.repeat) node.querySelector(".folder-row").click();
      break;
    default:
      return;
  }

  e.preventDefault();
  next?.focus();
}

function buildFolderTree(node, container, path) {
  const children = subfoldersOf(node);
  if (children.length === 0) return;

  for (const folder of children) {
    const row = document.createElement("div");
    row.className = "folder-row";
    row.dataset.folderId = folder.id;

    const hasSubfolders = subfoldersOf(folder).length > 0;

    const twisty = document.createElement("span");
    twisty.className = "twisty" + (hasSubfolders ? " expandable expanded" : "");
    row.appendChild(twisty);

    const icon = document.createElement("span");
    icon.className = "folder-icon";
    row.appendChild(icon);

    const name = document.createElement("span");
    name.className = "folder-name";
    name.textContent = folderTitle(folder);
    row.appendChild(name);

    const count = document.createElement("span");
    count.className = "folder-count";
    const directCount = countDirectBookmarks(folder);
    if (directCount > 0) count.textContent = directCount;
    row.appendChild(count);

    const childContainer = document.createElement("div");
    childContainer.className = "folder-children";
    childContainer.setAttribute("role", "group");

    const wrapper = document.createElement("div");
    wrapper.className = "folder-node";
    wrapper.setAttribute("role", "treeitem");
    wrapper.setAttribute("aria-selected", "false");
    wrapper.setAttribute(
      "aria-label",
      directCount > 0 ? `${name.textContent}、${directCount} 件` : name.textContent
    );
    if (hasSubfolders) wrapper.setAttribute("aria-expanded", "true");
    wrapper.tabIndex = -1;

    row.addEventListener("click", (e) => {
      if (e.target === twisty && hasSubfolders) {
        setExpanded(wrapper, !isExpanded(wrapper));
        return;
      }
      selectFolder(folder, [...path, folderTitle(folder)].join(" / "));
    });

    wrapper.appendChild(row);
    wrapper.appendChild(childContainer);
    container.appendChild(wrapper);

    buildFolderTree(folder, childContainer, [...path, folderTitle(folder)]);
  }
}

function selectFolder(folder, pathLabel) {
  activeFolderId = folder.id;
  document.querySelectorAll(".folder-row").forEach((el) => {
    const active = el.dataset.folderId === String(folder.id);
    el.classList.toggle("active", active);
    el.parentElement.setAttribute("aria-selected", String(active));
    if (active) setTreeTabStop(el.parentElement);
  });
  announceSearch("");
  searchEl.value = "";
  currentTitleEl.textContent = pathLabel;
  const bookmarks = (folder.children || []).filter((c) => c.url);
  renderList(
    bookmarks.map((b) => ({ id: b.id, title: b.title, url: b.url })),
    false,
    subfoldersOf(folder)
  );
}

// 一覧側からフォルダを開く。サイドバーの行のクリックと同じ処理に委ねる
function openFolder(folder) {
  const row = [...folderTreeEl.querySelectorAll(".folder-row")].find(
    (el) => el.dataset.folderId === String(folder.id)
  );
  let ancestor = row.parentElement.parentElement.closest(".folder-node");
  while (ancestor) {
    if (!isExpanded(ancestor)) setExpanded(ancestor, true);
    ancestor = ancestor.parentElement.closest(".folder-node");
  }
  row.click();
  row.scrollIntoView({ block: "nearest" });
  listEl.scrollTop = 0;
  // 押したボタンは再描画で消えるため、フォーカスを見出しへ移す
  currentTitleEl.focus();
}

function createFolderItem(folder) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "bookmark-row";

  const tile = document.createElement("span");
  tile.className = "folder-tile";
  const icon = document.createElement("span");
  icon.className = "folder-icon";
  tile.appendChild(icon);
  row.appendChild(tile);

  const info = document.createElement("span");
  info.className = "info";
  const title = document.createElement("span");
  title.className = "title";
  title.textContent = folderTitle(folder);
  const detail = document.createElement("span");
  detail.className = "url";
  detail.textContent =
    countLabel(subfoldersOf(folder).length, countDirectBookmarks(folder)) || "空のフォルダ";
  info.append(title, detail);
  row.appendChild(info);

  row.addEventListener("click", () => openFolder(folder));
  return row;
}

function renderList(items, showPath, folders = []) {
  listEl.innerHTML = "";
  itemCountEl.textContent = countLabel(folders.length, items.length);

  if (items.length === 0 && folders.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "ブックマークがありません";
    listEl.appendChild(empty);
    return;
  }

  const list = document.createElement("ul");
  list.className = "bookmark-list";

  for (const folder of folders) {
    const li = document.createElement("li");
    li.appendChild(createFolderItem(folder));
    list.appendChild(li);
  }

  for (const item of items) {
    const li = document.createElement("li");
    const row = document.createElement("a");
    row.className = "bookmark-row";
    row.href = item.url;
    row.title = item.url;

    const favicon = document.createElement("img");
    favicon.className = "favicon";
    favicon.alt = "";
    favicon.addEventListener("load", () => {
      favicon.classList.toggle("on-dark", isWhiteOnlyIcon(favicon));
    });
    favicon.src = faviconUrl(item.url);
    row.appendChild(favicon);

    const info = document.createElement("div");
    info.className = "info";

    const title = document.createElement("div");
    title.className = "title";
    title.textContent = displayTitle(item);
    info.appendChild(title);

    const url = document.createElement("div");
    url.className = "url";
    const parsed = parseWebUrl(item.url);
    if (parsed) {
      const host = document.createElement("span");
      host.className = "url-host";
      host.textContent = parsed.host.replace(/^www\./, "");
      const rest = document.createElement("span");
      rest.className = "url-rest";
      rest.textContent = urlRest(parsed);
      url.append(host, rest);
    } else {
      url.textContent = item.url;
    }
    info.appendChild(url);

    row.appendChild(info);

    if (showPath && item.path) {
      const path = document.createElement("div");
      path.className = "path";
      path.textContent = item.path;
      row.appendChild(path);
    }

    row.addEventListener("click", (e) => {
      e.preventDefault();
      chrome.tabs.create({ url: item.url });
    });

    li.appendChild(row);
    list.appendChild(li);
  }
  listEl.appendChild(list);
}

function flattenBookmarks(node, path, out) {
  for (const child of node.children || []) {
    if (child.url) {
      out.push({ id: child.id, title: child.title, url: child.url, path: path.join(" / ") });
    } else {
      flattenBookmarks(child, [...path, folderTitle(child)], out);
    }
  }
}

// 入力のたびに読み上げられないよう、入力が落ち着いてから通知する
function announceSearch(message) {
  clearTimeout(searchStatusTimer);
  searchStatusTimer = setTimeout(() => {
    searchStatusEl.textContent = message;
  }, 500);
}

function runSearch(query) {
  const q = query.trim().toLowerCase();
  document.querySelectorAll(".folder-row").forEach((el) => {
    el.classList.remove("active");
    el.parentElement.setAttribute("aria-selected", "false");
  });

  if (q === "") {
    currentTitleEl.textContent = "";
    listEl.innerHTML = "";
    itemCountEl.textContent = "";
    announceSearch("");
    return;
  }

  currentTitleEl.textContent = `検索: 「${query}」`;
  const results = flatBookmarks.filter(
    (b) =>
      b.title.toLowerCase().includes(q) ||
      b.url.toLowerCase().includes(q) ||
      displayTitle(b).toLowerCase().includes(q)
  );
  renderList(results, true);
  announceSearch(results.length > 0 ? `${results.length} 件見つかりました` : "ブックマークがありません");
}

folderTreeEl.addEventListener("keydown", onTreeKeydown);
folderTreeEl.addEventListener("focusin", (e) => setTreeTabStop(e.target.closest(".folder-node")));
searchEl.addEventListener("input", () => runSearch(searchEl.value));

chrome.bookmarks.getTree((tree) => {
  const root = tree[0];
  buildFolderTree(root, folderTreeEl, []);
  flattenBookmarks(root, [], flatBookmarks);

  const firstFolder = (root.children || []).find((c) => !c.url);
  if (firstFolder) {
    selectFolder(firstFolder, folderTitle(firstFolder));
  }
});
