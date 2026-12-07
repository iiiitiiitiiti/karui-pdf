// 開くファイルは FileSystemFileHandle（Chrome のファイル選択・「アプリで開く」・ドロップ）か File（それ以外のブラウザ）で受け取る。

const PDF_TYPES = [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }];

export function fileName(item) {
  return item.name;
}

export async function readPdf(item) {
  const file = typeof item.getFile === "function" ? await item.getFile() : item;
  return new Uint8Array(await file.arrayBuffer());
}

/** 2つの項目が同じファイルを指すか。handle 同士は isSameEntry、File は名前・大きさ・更新日時で比べる。 */
export async function isSameFile(a, b) {
  if (a === b) return true;
  if (typeof a.isSameEntry === "function" && typeof b.isSameEntry === "function") {
    return a.isSameEntry(b);
  }
  if (a instanceof File && b instanceof File) {
    return a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
  }
  return false;
}

export async function pickFiles() {
  if (typeof window.showOpenFilePicker === "function") {
    try {
      return await window.showOpenFilePicker({ multiple: true, types: PDF_TYPES });
    } catch (err) {
      if (err.name === "AbortError") return [];
      throw err;
    }
  }
  return pickWithInput();
}

function pickWithInput() {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".pdf,application/pdf";
    input.multiple = true;
    input.addEventListener("change", () => resolve([...input.files]));
    input.addEventListener("cancel", () => resolve([]));
    input.click();
  });
}

/** ドロップされた項目を handle（取れなければ File）の配列にする。 */
export async function droppedFiles(dataTransfer) {
  const items = [...dataTransfer.items].filter((i) => i.kind === "file");
  const out = await Promise.all(
    items.map(async (i) => {
      if (typeof i.getAsFileSystemHandle === "function") {
        const h = await i.getAsFileSystemHandle();
        if (h?.kind === "file") return h;
      }
      return i.getAsFile();
    }),
  );
  return out.filter(Boolean);
}

/** 「アプリで開く」（PDF のダブルクリック）で届いたファイルを handler へ渡す。 */
export function onLaunchFiles(handler) {
  if (!("launchQueue" in window)) return;
  window.launchQueue.setConsumer((params) => {
    if (params.files?.length) handler(params.files);
  });
}

export function setWindowTitle(title) {
  document.title = title;
}
