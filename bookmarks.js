const folderTreeEl = document.getElementById("folder-tree");
const listEl = document.getElementById("list");
const searchEl = document.getElementById("search");
const currentTitleEl = document.getElementById("current-title");
const itemCountEl = document.getElementById("item-count");

let flatBookmarks = []; // { id, title, url, path }
let activeFolderId = null;

function faviconUrl(pageUrl) {
  const url = new URL(chrome.runtime.getURL("_favicon/"));
  url.searchParams.set("pageUrl", pageUrl);
  url.searchParams.set("size", "32");
  return url.toString();
}

function countDirectBookmarks(node) {
  return (node.children || []).filter((c) => c.url).length;
}

function buildFolderTree(node, container, path) {
  const children = (node.children || []).filter((c) => !c.url);
  if (children.length === 0) return;

  for (const folder of children) {
    const row = document.createElement("div");
    row.className = "folder-row";
    row.dataset.folderId = folder.id;

    const hasSubfolders = (folder.children || []).some((c) => !c.url);

    const twisty = document.createElement("span");
    twisty.className = "twisty" + (hasSubfolders ? " expanded" : "");
    twisty.textContent = hasSubfolders ? "▶" : "";
    row.appendChild(twisty);

    const icon = document.createElement("span");
    icon.className = "folder-icon";
    icon.textContent = "\u{1F4C1}";
    row.appendChild(icon);

    const name = document.createElement("span");
    name.className = "folder-name";
    name.textContent = folder.title || "(無題のフォルダ)";
    row.appendChild(name);

    const count = document.createElement("span");
    count.className = "folder-count";
    const directCount = countDirectBookmarks(folder);
    if (directCount > 0) count.textContent = directCount;
    row.appendChild(count);

    const childContainer = document.createElement("div");
    childContainer.className = "folder-children";

    row.addEventListener("click", (e) => {
      if (e.target === twisty && hasSubfolders) {
        const collapsed = childContainer.classList.toggle("collapsed");
        twisty.classList.toggle("expanded", !collapsed);
        return;
      }
      selectFolder(folder, [...path, folder.title].join(" / "));
    });

    const wrapper = document.createElement("div");
    wrapper.className = "folder-node";
    wrapper.appendChild(row);
    wrapper.appendChild(childContainer);
    container.appendChild(wrapper);

    buildFolderTree(folder, childContainer, [...path, folder.title]);
  }
}

function selectFolder(folder, pathLabel) {
  activeFolderId = folder.id;
  document.querySelectorAll(".folder-row").forEach((el) => {
    el.classList.toggle("active", el.dataset.folderId === String(folder.id));
  });
  searchEl.value = "";
  currentTitleEl.textContent = pathLabel;
  const bookmarks = (folder.children || []).filter((c) => c.url);
  renderList(bookmarks.map((b) => ({ id: b.id, title: b.title, url: b.url })));
}

function renderList(items, showPath) {
  listEl.innerHTML = "";
  itemCountEl.textContent = items.length > 0 ? `${items.length} 件` : "";

  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "ブックマークがありません";
    listEl.appendChild(empty);
    return;
  }

  for (const item of items) {
    const row = document.createElement("a");
    row.className = "bookmark-row";
    row.href = item.url;
    row.title = item.url;

    const favicon = document.createElement("img");
    favicon.className = "favicon";
    favicon.src = faviconUrl(item.url);
    row.appendChild(favicon);

    const info = document.createElement("div");
    info.className = "info";

    const title = document.createElement("div");
    title.className = "title";
    title.textContent = item.title || item.url;
    info.appendChild(title);

    const url = document.createElement("div");
    url.className = "url";
    url.textContent = item.url;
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

    listEl.appendChild(row);
  }
}

function flattenBookmarks(node, path, out) {
  for (const child of node.children || []) {
    if (child.url) {
      out.push({ id: child.id, title: child.title, url: child.url, path: path.join(" / ") });
    } else {
      flattenBookmarks(child, [...path, child.title], out);
    }
  }
}

function runSearch(query) {
  const q = query.trim().toLowerCase();
  document.querySelectorAll(".folder-row").forEach((el) => el.classList.remove("active"));

  if (q === "") {
    currentTitleEl.textContent = "";
    listEl.innerHTML = "";
    itemCountEl.textContent = "";
    return;
  }

  currentTitleEl.textContent = `検索: 「${query}」`;
  const results = flatBookmarks.filter(
    (b) => b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q)
  );
  renderList(results, true);
}

searchEl.addEventListener("input", () => runSearch(searchEl.value));

chrome.bookmarks.getTree((tree) => {
  const root = tree[0];
  buildFolderTree(root, folderTreeEl, []);
  flattenBookmarks(root, [], flatBookmarks);

  const firstFolder = (root.children || []).find((c) => !c.url);
  if (firstFolder) {
    selectFolder(firstFolder, firstFolder.title);
  }
});
