const TYPE_LABELS = {
  Text: "付箋",
  FreeText: "テキスト",
  Line: "線",
  Square: "四角",
  Circle: "円",
  Polygon: "多角形",
  PolyLine: "折れ線",
  Highlight: "ハイライト",
  Underline: "下線",
  Squiggly: "波線",
  StrikeOut: "取り消し線",
  Stamp: "スタンプ",
  Caret: "挿入",
  Ink: "手書き",
  FileAttachment: "添付ファイル",
  Sound: "音声",
  Redact: "墨消し",
};

export function typeLabel(subtype) {
  return TYPE_LABELS[subtype] ?? subtype;
}

/** PDF の日付（D:YYYYMMDDHHmmSS）を表示用の文字列にする。時差の部分は無視する。 */
export function formatPdfDate(value) {
  const m = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(value ?? "");
  if (!m) return "";
  const [, y, mo = "01", d = "01", h, mi] = m;
  const date = `${y}/${mo}/${d}`;
  return h ? `${date} ${h}:${mi ?? "00"}` : date;
}

function toComment(a, pageNumber) {
  return {
    id: a.id,
    pageNumber,
    subtype: a.subtype,
    author: a.titleObj?.str ?? "",
    body: a.contentsObj?.str ?? "",
    date: a.modificationDate ?? a.creationDate ?? "",
    rect: a.rect,
    inReplyTo: a.inReplyTo ?? null,
    replyType: a.replyType ?? null,
    replies: [],
  };
}

/**
 * pdfDocument の全ページからコメントを集め、返信を親の下へつなぐ。
 * 戻り値はページ順・位置順に並べた親コメントの配列。
 */
export async function collectComments(pdfDocument) {
  const all = [];
  for (let n = 1; n <= pdfDocument.numPages; n++) {
    const page = await pdfDocument.getPage(n);
    const annots = await page.getAnnotations();
    for (const a of annots) {
      if (!(a.subtype in TYPE_LABELS)) continue;
      if (a.replyType === "Group") continue;
      all.push(toComment(a, n));
    }
  }
  return buildThreads(all);
}

export function buildThreads(comments) {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const roots = [];
  for (const c of comments) {
    const parent = c.inReplyTo ? byId.get(c.inReplyTo) : null;
    if (parent && parent !== c) parent.replies.push(c);
    else roots.push(c);
  }
  const byDate = (a, b) => a.date.localeCompare(b.date);
  const flatten = (c) => {
    const out = [];
    const walk = (node) => {
      for (const r of node.replies.sort(byDate)) {
        out.push(r);
        walk(r);
      }
    };
    walk(c);
    c.replies = out;
    return c;
  };
  return roots
    .map(flatten)
    .sort((a, b) => a.pageNumber - b.pageNumber || (b.rect?.[3] ?? 0) - (a.rect?.[3] ?? 0));
}

export function countComments(threads) {
  return threads.reduce((n, t) => n + 1 + t.replies.length, 0);
}
