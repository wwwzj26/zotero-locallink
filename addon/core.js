/* Zotero LocalLink, reference extraction and offline matching. */
(function (global) {
  "use strict";

  const normalize = value => String(value || "").normalize("NFKC").normalize("NFD")
    .replace(/\p{M}|\u00ad/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const titleKey = value => normalize(value).replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu, "");
  const DOIRX = /(?<![\p{L}\p{N}])10\.\d{4,9}\s*\/\s*[-._;()/:+%\p{L}\p{N}]+/giu;
  function doiKeys(value) {
    let input = String(value || "").normalize("NFKC").replace(/\u00ad/g, "");
    try { input = decodeURIComponent(input); } catch {}
    // Join DOIs broken at separators, keeping the punctuation as part of the identifier.
    input = input.replace(/(\b10\.)[^\S\r\n]*\r?\n[^\S\r\n]*(?=\d{4,9}\s*\/)/g, "$1")
      .replace(/(10\.\d{4,9}\/(?:[-._;()/:+%\p{L}\p{N}]*[-._/])?)[^\S\r\n]*\r?\n[^\S\r\n]*(?=[-._;()/:+%\p{L}\p{N}]+[^\S\r\n]*(?:\r?\n|$))/giu, "$1");
    const keys = new Set();
    for (const match of input.matchAll(DOIRX)) {
      let key = match[0].replace(/\s/g, "").toLowerCase().replace(/[.,;:]+$/, "");
      while (key.endsWith(")") && (key.match(/\)/g) || []).length > (key.match(/\(/g) || []).length) {
        key = key.slice(0, -1);
      }
      if (key) keys.add(key);
    }
    return [...keys];
  }
  const years = value => [...new Set([...String(value || "").matchAll(/\b(18\d{2}|19\d{2}|20\d{2}|21\d{2})[a-z]?\b/gi)].map(m => m[1]))];
  const START = /^(?:(?:\d+(?:\.\d+)*[.)]?|[IVX]+\.)\s*)?(?:references|bibliography|works cited|literature cited|references cited|reference list|参考文献|參考文獻|引用文献|引用文獻)\s*[:：.]?$/i;
  const END = /^(?:\d+(?:\.\d+)*\.?\s+)?(?:(?:appendix|appendices)(?:\s+[A-Z\d](?:[.\d]*)(?=$|[\s.:]))?(?:(?:\s*[:.]\s*|\s+[–—-]\s+).*)?|(?:supplement(?:ary|al)?(?: materials?| information)?|acknowledg(?:e)?ments?|about the authors|author biographies|author contributions|conflict(?:s)? of interest|funding(?: statement)?|disclosure statement|data availability(?: statement)?)(?:\s*[:.]\s*.*)?|(?:附录|附錄|致谢|致謝|补充材料)(?:[\s:：A-Z\d].*)?)$/i;
  const NUMBER = /^(?:\[\s*\d{1,4}\s*\]|［\s*\d{1,4}\s*］|\(\s*\d{1,4}\s*\)|\d{1,3}(?:[.)](?!\d)|、))\s*/;
  const STANDALONE = /^(?:\d{1,4}|[ivxlcdm]{1,6})$/i;
  const AUTHOR = /^(?:\p{Lu}[\p{L}'’\-]+(?:\s+[\p{L}'’\-]+){0,3},\s*(?:\p{Lu}\b|\p{Lu}\.)|(?:\p{Lu}(?:\.?-\p{Lu})?\.?\s*){1,4}\s*\p{Lu}[\p{L}'’\-]+\s*,|\p{Lu}[\p{L}'’\-]+(?:\s+[\p{L}'’\-]+){0,2}\s+et\s+al\.|\p{Script=Han}{2,5}(?:[,，、。．]|等(?=[\s,，、。．.]|$)))/u;
  const AUTHOR_YEAR = /^.{2,145}?(?:\(\s*(?:(?:18|19|20|21)\d{2}[a-z]?|n\s*\.\s*d\s*\.|in press)\s*\)|[,.]\s*(?:18|19|20|21)\d{2}[a-z]?[.,:])/iu;
  const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  const fold = values => values.reduce((a, b) => a ? union(a, b) : b, null);
  const stripped = value => value.replace(NUMBER, "").trimStart();
  const isHeading = (rx, value) => rx.test(value.normalize("NFKC").trim());

  function textLines(page, content, index) {
    const [left, , right] = page.view;
    const width = right - left;
    const runs = [];
    let line = null;
    for (const item of content.items) {
      const t = item.transform;
      if (typeof item.str !== "string" || !t || !item.width || !item.str.trim()) {
        if (line && item.hasEOL) line = null;
        continue;
      }
      const [a, b, c, d, x, y] = t;
      const size = Math.hypot(c, d) || Math.hypot(a, b) || 9;
      if (Math.abs(b) > Math.abs(a) * 0.35) continue;
      const style = content.styles[item.fontName] || {};
      const rect = [x, y + (style.descent ?? -0.22) * size, x + item.width, y + (style.ascent ?? 0.86) * size];
      const join = line && Math.abs(line.y - y) < Math.max(2.5, size * 0.42)
        && x >= line.rect[0] - 2 && x - line.rect[2] < Math.max(12, size * 2);
      if (join) {
        if (x - line.rect[2] > size * 0.13 && !/\s$/.test(line.text) && !/^\s/.test(item.str)) line.text += " ";
        line.text += item.str;
        line.rect = union(line.rect, rect);
      } else {
        line = { text: item.str, y, rect, page: index, size, order: runs.length };
        runs.push(line);
      }
      if (item.hasEOL) line = null;
    }
    const lines = runs.map(row => ({ ...row, text: row.text.normalize("NFKC").trim() }))
      .filter(row => row.text);
    const middle = left + width / 2;
    const onLeft = row => row.rect[0] < middle - width * 0.08 && row.rect[2] < middle + width * 0.015;
    const onRight = row => row.rect[0] > middle - width * 0.015;
    const twoColumns = lines.filter(onLeft).length >= 4 && lines.filter(onRight).length >= 4
      && lines.filter(row => !onLeft(row) && !onRight(row)).length < lines.length * 0.35;
    const topDown = (a, b) => Math.abs(a.y - b.y) > 2 ? b.y - a.y : a.rect[0] - b.rect[0];
    const joinNearby = rows => {
      const result = [];
      for (const row of rows) {
        const previous = result.at(-1);
        if (previous && Math.abs(row.y - previous.y) < 2.3 && row.rect[0] >= previous.rect[0]
          && row.rect[0] - previous.rect[2] < Math.max(12, row.size * 2.1)) {
          previous.text += (row.rect[0] - previous.rect[2] > row.size * 0.12 ? " " : "") + row.text;
          previous.rect = union(previous.rect, row.rect);
        } else result.push({ ...row });
      }
      return result.filter(row => !STANDALONE.test(row.text));
    };
    if (!twoColumns) return joinNearby(lines.sort(topDown));
    const ordered = [];
    let remaining = lines.sort(topDown);
    for (const heading of remaining.filter(row => !onLeft(row) && !onRight(row) && isHeading(START, row.text))) {
      const above = remaining.filter(row => row.y > heading.y + 2);
      ordered.push(...joinNearby([...above.filter(row => !onRight(row)), ...above.filter(onRight)]), heading);
      remaining = remaining.filter(row => row !== heading && !above.includes(row));
    }
    return ordered.concat(joinNearby([...remaining.filter(row => !onRight(row)), ...remaining.filter(onRight)]));
  }

  function splitReferences(lines) {
    const numbered = lines.filter(row => NUMBER.test(row.text)).length >= 2
      || !!lines[0] && NUMBER.test(lines[0].text);
    const refs = [];
    let chunk = [];
    function flush() {
      if (!chunk.length) return;
      const raw = chunk.map(row => row.text).join("\n");
      const joined = raw.replace(/[-\u00ad]\s*\n\s*(?=[\p{Ll}\d])/gu, "").replace(/\s*\n\s*/g, " ");
      const dual = raw.replace(/\s*\n\s*/g, " ");
      const dois = doiKeys(raw);
      const publicationYears = years(joined);
      if (joined.length >= 14 && (publicationYears.length || dois.length || NUMBER.test(joined)
        || AUTHOR_YEAR.test(joined))) {
        refs.push({
          raw: joined, alternative: dual === joined ? undefined : dual,
          dois, years: publicationYears, positions: chunk.map(row => [row.page, ...row.rect])
        });
      }
      chunk = [];
    }
    for (const row of lines) {
      const text = row.text;
      const prior = chunk.at(-1);
      const probable = AUTHOR.test(text) || AUTHOR_YEAR.test(text);
      const newColumn = prior && prior.rect[0] + 110 < row.rect[0] && row.y > prior.y + 50;
      const smallIndent = chunk.length && row.rect[0] <= chunk[0].rect[0] + 5;
      const newAuthor = probable && (smallIndent || newColumn || row.page !== prior?.page);
      const gap = prior && row.page === prior.page && row.y < prior.y - Math.max(22, row.size * 2.4)
        && years(chunk.map(piece => piece.text).join(" ")).length && probable;
      if (chunk.length && (NUMBER.test(text) || !numbered && (newAuthor || gap))) flush();
      chunk.push(row);
    }
    flush();
    return refs;
  }

  async function extractPDF(pdf, onPage = () => {}, keepGoing = () => true) {
    const pages = [];
    let earliest = pdf.numPages;
    let anyText = false;
    for (let i = pdf.numPages - 1; i >= 0; i--) {
      if (!keepGoing()) throw new Error("已取消解析");
      const page = await pdf.getPage(i + 1);
      const lines = textLines(page, await page.getTextContent(), i);
      const heading = lines.findIndex(row => isHeading(START, row.text));
      if (heading === -1 && earliest < pdf.numPages) break;
      pages.unshift(lines);
      anyText ||= lines.length > 0;
      onPage(i, pdf.numPages);
      if (heading >= 0) {
        earliest = i;
        if (heading > 0) break;
      }
    }
    if (earliest === pdf.numPages) return { status: anyText ? "no-references" : "ocr-required", refs: [] };
    const lines = pages.flat();
    const heading = lines.findIndex(row => isHeading(START, row.text));
    const repeatTop = new Map();
    for (const rows of pages) {
      const row = rows[0];
      if (row && !NUMBER.test(row.text)) repeatTop.set(normalize(row.text), (repeatTop.get(normalize(row.text)) || 0) + 1);
    }
    const section = [];
    for (const row of lines.slice(heading + 1)) {
      if (isHeading(END, row.text) && !NUMBER.test(row.text)) break;
      if (isHeading(START, row.text)) continue;
      if ((repeatTop.get(normalize(row.text)) || 0) > 1 && pages[row.page - earliest]?.[0] === row) continue;
      section.push(row);
    }
    const refs = splitReferences(section);
    return { status: refs.length ? "parsed" : "no-references", refs };
  }

  const commonWords = new Set(["the", "and", "for", "with", "from", "into", "using", "based", "study", "proceedings"]);
  function wordKeys(value) {
    const result = [];
    for (const word of titleKey(value).split(" ")) {
      if (/\p{Script=Han}{2,}/u.test(word)) {
        for (const run of word.matchAll(/\p{Script=Han}{2,}/gu)) {
          for (let i = 1; i < run[0].length; i++) result.push(run[0].slice(i - 1, i + 1));
        }
      } else if (word.length >= 3 && !commonWords.has(word) && !/^\d+$/.test(word)) result.push(word);
    }
    return result;
  }
  const keyParts = (record, libraryID) => [
    ...(record.dois || []).map(doi => `${libraryID}|d|${doi}`),
    ...[...new Set(wordKeys(record.title || ""))].map(word => `${libraryID}|t|${word}`)
  ];
  function refKeys(ref, libraryID) {
    return [...new Set([
      ...(ref.dois || []).map(doi => `${libraryID}|d|${doi}`),
      ...wordKeys([ref.raw, ref.alternative].filter(Boolean).join(" ")).map(word => `${libraryID}|t|${word}`)
    ])];
  }
  function add(map, key, value) {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(value);
  }
  function drop(map, key, value) {
    const set = map.get(key);
    set?.delete(value);
    if (set?.size === 0) map.delete(key);
  }
  function levenshtein(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 0; i < a.length; i++) {
      const row = [i + 1];
      for (let j = 0; j < b.length; j++) row.push(Math.min(row[j] + 1, prev[j + 1] + 1, prev[j] + Number(a[i] !== b[j])));
      prev = row;
    }
    return prev[b.length];
  }
  function titleCandidate(raw) {
    const value = stripped(raw);
    const quoted = value.match(/[“"‘]([^”"’]{7,260})[”"’]/u);
    if (quoted) return titleKey(quoted[1]);
    const after = value.match(/^.{2,145}?(?:\(\s*(?:(?:18|19|20|21)\d{2}[a-z]?|n\s*\.\s*d\s*\.|in press)\s*\)\s*[.。]?|(?:18|19|20|21)\d{2}[a-z]?\.\s+)\s*(.{7,260})/iu);
    const chinese = value.match(/^[^。．.]{2,50}[。．.]\s*(.{4,180}?)\s*\[[JMCDBR]\]/iu);
    if (chinese) return titleKey(chinese[1]);
    if (after) return titleKey(after[1].split(/\s*\[|[.。]\s+(?=[\p{Lu}\p{Script=Han}])/u)[0]);
    return "";
  }
  function exactEvidence(ref, itemTitle) {
    const key = titleKey(itemTitle);
    if (key.length < 16 && !/^\p{Script=Han}{5,}$/u.test(key)) return false;
    // Without a recognised citation form, accept a bounded field with independent metadata.
    return [ref.raw, ref.alternative].filter(Boolean).some(raw =>
      stripped(raw).split(/(?<=[.!?])\s+|[,，。；;“”"]+/u).some(part => titleKey(part) === key));
  }
  function firstAuthor(raw) {
    const value = stripped(raw);
    const han = value.match(/^([\p{Script=Han}]{2,5})(?=\s*(?:[,，、.。]|等))/u);
    const ieee = value.match(/^(?:\p{Lu}(?:\.?-\p{Lu})?\.\s*){1,6}([\p{L}'’\-]+(?:\s+[\p{L}'’\-]+){0,3}?)(?=\s*(?:[,，."]|[“‘]|\band\b|&|$))/u);
    const apa = value.match(/^([\p{L}'’\-]+(?:\s+[\p{L}'’\-]+){0,3})\s*[,，]\s*(?=\p{Lu})/u);
    const etAl = value.match(/^([\p{L}'’\-]+(?:\s+[\p{L}'’\-]+){0,2})\s+et\s+al\./iu);
    const vancouver = value.match(/^([\p{L}'’\-]+(?:\s+[\p{Ll}'’\-]+){0,3})\s+(?:\p{Lu}[-.]?){1,4}\s*(?=[,.;])/u);
    return normalize((han || ieee || apa || etAl || vancouver)?.[1]);
  }
  function referenceYears(raw) {
    const value = stripped(raw);
    const date = value.match(/^.{2,145}?\(\s*((?:18|19|20|21)\d{2})[a-z]?\s*\)/i);
    if (date) return [date[1]];
    return years(value.replace(/(?:https?:\/\/|www\.)\S+/gi, "").replace(DOIRX, ""));
  }
  function authorMatch(expected, cited) {
    if (!expected || !cited) return "unknown";
    if (/^\p{Script=Han}+$/u.test(expected) && /^\p{Script=Han}+$/u.test(cited)
      && (expected.length === 1 || cited.length === 1)) {
      return expected[0] === cited[0] ? "unknown" : "different";
    }
    return expected === cited ? "same" : "different";
  }
  const numericParts = title => title.match(/\b\d+\b/g)?.join(" ") || "";

  class Index {
    constructor(strictness = "strict") {
      this.strictness = strictness;
      this.items = new Map(); this.byKey = new Map(); this.docs = new Map();
      this.refs = new Map(); this.referenceKeys = new Map(); this.unmatched = new Set();
      this.outgoing = new Map(); this.incoming = new Map();
      this.citations = new Map(); this.citationVersion = 0;
      this.citationChanges = new Map();
    }
    putItem(id, record, rematchAll = true) {
      const old = this.items.get(id);
      if (old && record && JSON.stringify(old) === JSON.stringify(record)) return false;
      const keys = new Set();
      if (old) for (const key of keyParts(old, old.libraryID)) { drop(this.byKey, key, id); keys.add(key); }
      if (record) {
        this.items.set(id, record);
        for (const key of keyParts(record, record.libraryID)) { add(this.byKey, key, id); keys.add(key); }
      } else this.items.delete(id);
      const affected = new Set();
      if (rematchAll) for (const key of keys) for (const refID of this.referenceKeys.get(key) || []) affected.add(refID);
      for (const refID of this.incoming.get(id) || []) affected.add(refID);
      for (const refID of affected) this.rematch(refID);
      return !!old || !!record;
    }
    removeDocument(id) {
      const old = this.docs.get(id);
      if (!old) return;
      old.refs.forEach((_, i) => {
        const refID = `${id}:${i}`;
        const stored = this.refs.get(refID);
        for (const key of stored.keys) drop(this.referenceKeys, key, refID);
        this.unlink(refID, stored);
        this.refs.delete(refID);
        this.unmatched.delete(refID);
      });
      this.docs.delete(id);
    }
    putDocument(id, document) {
      this.removeDocument(id);
      this.docs.set(id, document);
      document.refs.forEach((ref, i) => {
        const refID = `${id}:${i}`;
        const keys = refKeys(ref, document.libraryID);
        this.refs.set(refID, { ref, source: document.source, keys, match: null });
        for (const key of keys) add(this.referenceKeys, key, refID);
        this.rematch(refID);
      });
    }
    unlink(id, entry) {
      if (!entry.match?.id) return;
      const target = entry.match.id;
      drop(this.outgoing, entry.source, id);
      drop(this.incoming, target, id);
      const targets = this.citations.get(entry.source);
      const count = targets.get(target);
      if (count > 1) targets.set(target, count - 1);
      else {
        targets.delete(target);
        if (!targets.size) this.citations.delete(entry.source);
        this.citationChanges.set(entry.source, ++this.citationVersion);
      }
    }
    rematch(id) {
      const entry = this.refs.get(id);
      if (!entry) return;
      const match = this.match(entry);
      const changed = entry.match?.id !== match.id;
      if (changed) this.unlink(id, entry);
      entry.match = match;
      if (match.id) {
        this.unmatched.delete(id);
        if (!changed) return;
        add(this.outgoing, entry.source, id);
        add(this.incoming, match.id, id);
        if (!this.citations.has(entry.source)) this.citations.set(entry.source, new Map());
        const targets = this.citations.get(entry.source);
        if (!targets.has(match.id)) this.citationChanges.set(entry.source, ++this.citationVersion);
        targets.set(match.id, (targets.get(match.id) || 0) + 1);
      } else this.unmatched.add(id);
    }
    match({ ref, source, keys }) {
      if (ref.dois.length > 1) return { reason: "同一条参考文献含多个 DOI" };
      const doiMatches = new Set();
      for (const key of keys.filter(key => key.includes("|d|"))) {
        for (const id of this.byKey.get(key) || []) doiMatches.add(id);
      }
      if (doiMatches.size) {
        if (doiMatches.size !== 1) return { reason: "DOI 对应多个条目" };
        const id = [...doiMatches][0];
        return id === source ? { reason: "排除自引条目" } : { id, method: "DOI", score: 1 };
      }
      const counts = new Map();
      for (const key of keys.filter(key => key.includes("|t|"))) {
        for (const id of this.byKey.get(key) || []) counts.set(id, (counts.get(id) || 0) + 1);
      }
      const exact = [];
      const fuzzy = [];
      const parsedTitle = titleCandidate(ref.raw);
      const parsedAlternative = ref.alternative ? titleCandidate(ref.alternative) : "";
      const citedAuthor = firstAuthor(ref.raw);
      const citedYears = referenceYears(ref.raw);
      for (const [id, count] of counts) {
        const item = this.items.get(id);
        if (ref.dois.length && item.dois.length && !item.dois.some(doi => ref.dois.includes(doi))) continue;
        const author = authorMatch(normalize(item.author), citedAuthor);
        if (author === "different") continue;
        const authorOK = author === "same";
        const yearOK = item.years.some(year => citedYears.includes(year));
        const nearYear = authorOK && item.years.some(year => citedYears.some(cited => Math.abs(Number(year) - Number(cited)) === 1));
        const title = titleKey(item.title);
        const exactTitle = title && (title === parsedTitle || title === parsedAlternative);
        if (exactTitle || !parsedTitle && exactEvidence(ref, item.title) && authorOK && yearOK) {
          if (item.years.length && citedYears.length && !yearOK && (!exactTitle || !nearYear)) continue;
          if (!authorOK && !yearOK && title.length < 16) continue;
          exact.push({ id, method: "完整标题", score: authorOK && yearOK ? 0.98 : 0.96 });
          continue;
        }
        if (!authorOK || !yearOK || parsedTitle.length < 18 || count < 2) continue;
        if (numericParts(title) !== numericParts(parsedTitle)) continue;
        const ratio = Math.min(title.length, parsedTitle.length) / Math.max(title.length, parsedTitle.length);
        const threshold = this.strictness === "balanced" ? 0.88 : 0.94;
        if (ratio < threshold) continue;
        const score = 1 - levenshtein(title, parsedTitle) / Math.max(title.length, parsedTitle.length);
        if (score >= threshold) fuzzy.push({ id, method: "相似标题＋作者＋年份", score });
      }
      if (exact.length > 1) return { reason: "存在多个相同标题条目" };
      const sorted = fuzzy.sort((a, b) => b.score - a.score);
      if (!exact.length && sorted[1] && sorted[0].score - sorted[1].score < 0.06) return { reason: "相似候选无法区分" };
      const found = exact[0] || sorted[0];
      return found?.id === source ? { reason: "排除自引条目" } : found || { reason: "未找到置信度足够的库内条目" };
    }
    links(id, direction) {
      const entries = this[direction].get(id) || [];
      const result = new Map();
      for (const key of entries) {
        const entry = this.refs.get(key);
        const target = direction === "outgoing" ? entry.match.id : entry.source;
        if (!result.has(target)) result.set(target, { id: target, refs: [] });
        result.get(target).refs.push({ ...entry.match, quote: entry.ref.raw });
      }
      return [...result.values()];
    }
  }

  const api = { normalize, titleKey, doiKeys, years, textLines, splitReferences, extractPDF, Index, fold };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else global.LocalLinkCore = api;
})(globalThis);
