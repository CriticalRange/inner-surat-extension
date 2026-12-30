(function () {
  const captured = [];

  function rememberJquery(value) {
    if (!value || (typeof value !== "function" && typeof value !== "object")) return;
    if (!value.fn || captured.indexOf(value) !== -1) return;
    captured.push(value);
  }

  function watchGlobal(name) {
    let current;
    try {
      current = window[name];
    } catch (err) {
      return;
    }
    rememberJquery(current);
    try {
      const desc = Object.getOwnPropertyDescriptor(window, name);
      if (desc && desc.configurable === false) return;
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: !desc || desc.enumerable !== false,
        get: function () {
          return current;
        },
        set: function (value) {
          current = value;
          rememberJquery(value);
        }
      });
    } catch (err) {
      rememberJquery(current);
    }
  }

  watchGlobal("jQuery");
  watchGlobal("$");
  watchGlobal("jquery");

  function fold(text) {
    return String(text || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLocaleLowerCase("tr-TR")
      .replace(/ı/g, "i")
      .replace(/İ/g, "i")
      .replace(/ş/g, "s")
      .replace(/ğ/g, "g")
      .replace(/ç/g, "c")
      .replace(/ö/g, "o")
      .replace(/ü/g, "u")
      .replace(/[^a-z0-9]/g, "");
  }

  const WANTED = ["websipariskodu", "websiparisno", "sipariskodu"];

  function matches(name) {
    if (!name || name.length > 48) return false;
    return WANTED.some((key) => name === key || name.indexOf(key) !== -1);
  }

  function textOf(value) {
    if (value == null) return "";
    if (typeof value === "number") return String(value);
    if (typeof value === "object") {
      if (typeof value.display === "string" || typeof value.display === "number") return textOf(value.display);
      if (typeof value["@data-order"] === "string") return textOf(value["@data-order"]);
      if (typeof value.value === "string" || typeof value.value === "number") return textOf(value.value);
      if (typeof value._ === "string" || typeof value._ === "number") return textOf(value._);
      return "";
    }
    const html = String(value);
    if (html.indexOf("<") === -1) return html.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const holder = document.createElement("div");
    holder.innerHTML = html;
    return (holder.textContent || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  }

  function scanWindowForJquery() {
    let names = [];
    try {
      names = Object.getOwnPropertyNames(window);
    } catch (err) {
      return;
    }
    for (let i = 0; i < names.length; i++) {
      if (!/jquery|datatable/i.test(names[i]) && names[i] !== "$") continue;
      try {
        rememberJquery(window[names[i]]);
      } catch (err) {
        /* getter */
      }
    }
  }

  function settingsList() {
    scanWindowForJquery();
    const lists = [];
    const sources = captured.slice();
    [window.jQuery, window.$, window.jquery, window.DataTable, window.dataTable].forEach((item) => {
      if (item && sources.indexOf(item) === -1) sources.push(item);
    });
    sources.forEach((jq) => {
      try {
        if (jq && jq.fn && jq.fn.dataTable && jq.fn.dataTable.settings) lists.push(jq.fn.dataTable.settings);
        if (jq && jq.fn && jq.fn.dataTableSettings) lists.push(jq.fn.dataTableSettings);
        if (jq && jq.settings && jq.ext && typeof jq.settings.length === "number") lists.push(jq.settings);
      } catch (err) {
        /* ignore */
      }
    });
    const out = [];
    const seen = new Set();
    lists.forEach((list) => {
      for (let i = 0; i < list.length; i++) {
        if (!list[i] || seen.has(list[i])) continue;
        seen.add(list[i]);
        out.push(list[i]);
      }
    });
    return out;
  }

  function columnField(col) {
    if (!col) return "";
    if (typeof col.mData === "string") return col.mData;
    if (typeof col.mDataProp === "string") return col.mDataProp;
    if (typeof col.data === "string") return col.data;
    if (typeof col.name === "string") return col.name;
    if (typeof col.sName === "string") return col.sName;
    return "";
  }

  function columnIndex(settings) {
    const cols = settings.aoColumns || [];
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i] || {};
      const header = col.nTh ? col.nTh.textContent : "";
      const name = fold(header + " " + (col.sTitle || "") + " " + columnField(col));
      if (matches(name)) return i;
    }
    return -1;
  }

  function codeFromData(data) {
    if (!data || typeof data !== "object") return "";
    if (Array.isArray(data)) {
      for (let i = 0; i < data.length; i++) {
        const item = data[i];
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const nested = codeFromData(item);
        if (nested) return nested;
      }
      return "";
    }
    const keys = Object.keys(data);
    // Prefer the exact Sürat field before broader aliases such as SiparisNo.
    for (let i = 0; i < keys.length; i++) {
      if (fold(keys[i]) !== "websipariskodu") continue;
      const text = textOf(data[keys[i]]);
      if (text) return text;
    }
    for (let i = 0; i < keys.length; i++) {
      const key = fold(keys[i]);
      if (key !== "websipariskodu" && key !== "websiparisno" && key !== "sipariskodu") continue;
      const text = textOf(data[keys[i]]);
      if (text) return text;
    }
    return "";
  }

  function valueFrom(settings, data, colIndex) {
    if (data == null || colIndex < 0) return "";
    if (Array.isArray(data) || typeof data[colIndex] === "string" || typeof data[colIndex] === "number") {
      const direct = textOf(data[colIndex]);
      if (direct) return direct;
    }
    const key = columnField((settings.aoColumns || [])[colIndex]);
    if (key && data[key] != null) return textOf(data[key]);
    return "";
  }

  function cellValue(cell) {
    if (!cell) return "";
    const bits = [cell.textContent];
    ["title", "data-order", "data-search", "data-filter", "data-value"].forEach((attr) => {
      const value = cell.getAttribute && cell.getAttribute(attr);
      if (value) bits.push(value);
    });
    if (cell.querySelectorAll) {
      cell.querySelectorAll("input, textarea, select").forEach((el) => {
        if (el.value) bits.push(el.value);
      });
    }
    return textOf(bits.filter(Boolean).join(" "));
  }

  function bodyRows(table) {
    if (!table || !table.tBodies) return [];
    const rows = [];
    [...table.tBodies].forEach((tbody) => {
      [...tbody.rows].forEach((row) => {
        if (row.classList.contains("child") || row.id === "tableHeaderRow") return;
        rows.push(row);
      });
    });
    return rows;
  }

  function tablesNear(table) {
    const list = [];
    const add = (item) => {
      if (item && item.tagName === "TABLE" && list.indexOf(item) === -1) list.push(item);
    };
    add(table);
    add(document.getElementById("dataTable"));
    const wrapper =
      (table && table.closest && table.closest(".dataTables_wrapper, .dt-container, .dataTables_scroll, .DTFC_ScrollWrapper")) ||
      document.getElementById("dataTable_wrapper") ||
      document.querySelector(".dataTables_wrapper, .dt-container");
    if (wrapper) wrapper.querySelectorAll("table").forEach(add);
    document
      .querySelectorAll(
        ".dataTables_scrollBody table, .dt-scroll-body table, .DTFC_LeftBodyWrapper table, .DTFC_RightBodyWrapper table, .dtfc-fixed-left table, .dtfc-fixed-right table"
      )
      .forEach(add);
    return list;
  }

  function copyCode(sourceRows, tables, expected) {
    tables.forEach((table) => {
      const width = tableWidth(table);
      if (expected && width && Math.abs(width - expected) > 1) return;
      bodyRows(table).forEach((row, index) => {
        const code = sourceRows[index] && sourceRows[index].getAttribute("data-sk-websiparis");
        if (code) row.setAttribute("data-sk-websiparis", code);
      });
    });
  }

  function stampSettings(settings) {
    const colIndex = columnIndex(settings);
    const ao = settings.aoData || [];
    for (let i = 0; i < ao.length; i++) {
      const row = ao[i];
      if (!row) continue;
      const fromKey = codeFromData(row._aData);
      const fromCol = colIndex >= 0 ? valueFrom(settings, row._aData, colIndex) : "";
      const fromCell = colIndex >= 0 && row.anCells ? cellValue(row.anCells[colIndex]) : "";
      const code = fromKey || fromCol || fromCell;
      if (row.nTr) {
        if (code && !matches(fold(code))) row.nTr.setAttribute("data-sk-websiparis", code);
        else row.nTr.removeAttribute("data-sk-websiparis");
      }
    }
    const wrapper = settings.nTableWrapper || (settings.nTable && settings.nTable.closest(".dataTables_wrapper, .dt-container"));
    if (!wrapper) return;
    const sourceRows = bodyRows(settings.nTable);
    copyCode(sourceRows, tablesNear(settings.nTable).filter((table) => table !== settings.nTable), tableWidth(settings.nTable));
  }

  function hookDataTables(settings) {
    const callbacks = settings && settings.aoDrawCallback;
    if (!callbacks || settings.__skOrderDrawHook) return;
    settings.__skOrderDrawHook = true;
    const callback = function () {
      setTimeout(stamp, 0);
    };
    const api = settings.oInstance;
    if (api && api.fnSettings && api.fnSettings() === settings && api.on) {
      try { api.on("draw", callback); return; } catch (err) { /* use legacy callback list */ }
    }
    callbacks.push({ fn: callback, sName: "SKOrderCodeStamp" });
  }

  function labelOf(el) {
    if (!el) return "";
    let direct = "";
    for (let node = el.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 3) direct += node.nodeValue;
    }
    direct = direct.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    if (direct.length > 80) return "";
    if (direct) return direct;
    const titled = [el.getAttribute && el.getAttribute("title"), el.getAttribute && el.getAttribute("aria-label"), el.getAttribute && el.getAttribute("data-title"), el.getAttribute && el.getAttribute("data-field")]
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (titled && titled.length <= 80) return titled;
    if (el.children && el.children.length === 1) {
      const inner = labelOf(el.children[0]);
      if (inner) return inner;
    }
    const role = el.getAttribute && el.getAttribute("role");
    if (el.tagName === "TH" || el.tagName === "TD" || role === "columnheader") {
      const all = (el.textContent || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
      if (all && all.length <= 80) return all;
    }
    return "";
  }

  function columnPosition(el) {
    const cell = el.closest ? el.closest("th, td") || el : el;
    let index = cell.cellIndex;
    if (index == null || index < 0) {
      const row = cell.parentElement;
      index = row ? [...row.children].indexOf(cell) : -1;
    }
    if (index == null || index < 0) return null;
    return { index: index, table: cell.closest ? cell.closest("table") : null };
  }

  function nameRank(name) {
    if (name === "websipariskodu" || name === "websiparisno") return 0;
    if (name.indexOf("websipariskodu") !== -1 || name.indexOf("websiparisno") !== -1) return 1;
    return 2;
  }

  function orderHits() {
    const hits = [];
    document.querySelectorAll("th, td, [role='columnheader']").forEach((el) => {
      const name = fold(labelOf(el));
      if (!matches(name)) return;
      const pos = columnPosition(el);
      if (!pos) return;
      pos.name = name;
      hits.push(pos);
    });
    hits.sort((a, b) => nameRank(a.name) - nameRank(b.name) || rankTable(a.table) - rankTable(b.table));
    return hits;
  }

  function rankTable(table) {
    if (!table) return 2;
    if (table.id === "dataTable") return 0;
    if (table.closest && table.closest("#dataTable_wrapper, .dataTables_wrapper, .dataTables_scroll, .dt-scroll, .dt-container")) return 0;
    return 1;
  }

  function tableWidth(table) {
    if (!table || !table.rows) return 0;
    let width = 0;
    [...table.rows].forEach((row) => {
      if (row.cells) width = Math.max(width, row.cells.length);
    });
    return width;
  }

  function usableCode(cell) {
    const text = cellValue(cell);
    if (!text || matches(fold(text))) return "";
    return text;
  }

  function stampColumn(index, headerTable) {
    const tables = tablesNear(headerTable);
    const expected = tableWidth(headerTable);
    let source = [];
    tables.forEach((table) => {
      if (source.length) return;
      const width = tableWidth(table);
      if (width <= index) return;
      if (expected && Math.abs(width - expected) > 1) return;
      const rows = bodyRows(table);
      if (!rows.some((row) => row.cells && row.cells.length > index && usableCode(row.cells[index]))) return;
      source = rows;
    });
    source.forEach((row) => {
      if (!row.cells || row.cells.length <= index) return;
      const code = usableCode(row.cells[index]);
      if (code) row.setAttribute("data-sk-websiparis", code);
    });
    if (source.length) copyCode(source, tables, expected);
    return source.length;
  }

  function digitCode(text) {
    const groups = String(text || "").match(/\d+/g) || [];
    const checks = groups.filter((digits) => digits.length >= 6);
    const joined = groups.join("");
    if (joined.length >= 6) checks.push(joined);
    for (let i = 0; i < checks.length; i++) {
      if (checks[i].indexOf("87") === 0) return checks[i];
      if (checks[i].length === 16 && checks[i].indexOf("727") === 0) return checks[i];
      if (checks[i].length === 14 && checks[i].indexOf("629") === 0) return checks[i];
      if (checks[i].length === 12 && checks[i].indexOf("2") === 0 && String(text).trim() === checks[i]) return checks[i];
    }
    return "";
  }

  function stampWidestRows(tables) {
    let source = [];
    let width = 0;
    tables.forEach((table) => {
      const rows = bodyRows(table);
      const w = rows.reduce((max, row) => Math.max(max, row.cells ? row.cells.length : 0), 0);
      if (w > width) {
        width = w;
        source = rows;
      }
    });
    source.forEach((row) => {
      if (row.getAttribute("data-sk-websiparis")) return;
      let code = "";
      [...row.cells].forEach((cell) => {
        if (code) return;
        code = digitCode(cellValue(cell));
      });
      if (code) row.setAttribute("data-sk-websiparis", code);
    });
    if (source.length) copyCode(source, tables, width);
  }

  function stampFromDocument() {
    const hits = orderHits();
    const exact = hits.some((hit) => nameRank(hit.name) === 0);
    let column = -1;
    hits.forEach((hit) => {
      if (column >= 0) return;
      if (exact && nameRank(hit.name) > 0) return;
      const stamped = stampColumn(hit.index, hit.table);
      if (stamped) column = hit.index;
    });
    if (column < 0 && hits.length) column = hits[0].index;
    return { column: column };
  }

  function columnNames(settings) {
    const cols = settings.aoColumns || [];
    const names = [];
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i] || {};
      const header = col.nTh ? col.nTh.textContent : "";
      const name = fold(header + " " + (col.sTitle || "") + " " + columnField(col));
      if (name) names.push(i + ":" + name.slice(0, 32));
    }
    return names;
  }

  function headerSample() {
    const names = [];
    const nodes = document.querySelectorAll(
      "thead th, thead td, tr#tableHeaderRow th, tr#tableHeaderRow td, .dataTables_scrollHead th, .dataTables_scrollHead td, .dt-scroll-head th, .dt-scroll-head td, [role='columnheader']"
    );
    nodes.forEach((el) => {
      if (names.length >= 24) return;
      const name = fold(labelOf(el)).slice(0, 28);
      if (!name || names.indexOf(name) !== -1) return;
      names.push(name);
    });
    return names;
  }

  function writeStatus(status) {
    const root = document.documentElement;
    if (!root) return;
    root.setAttribute("data-sk-hook", "1");
    root.setAttribute("data-sk-stamp-error", status.error || "");
    root.setAttribute("data-sk-columns", (status.columns || []).join("|").slice(0, 900));
    root.setAttribute("data-sk-stamped", String(status.stamped || 0));
  }

  let lastReported = "";

  function markLivePagination() {
    document.querySelectorAll("[data-sk-live-paginate]").forEach((el) => {
      el.removeAttribute("data-sk-live-paginate");
    });
    const seen = new Set();
    settingsList().forEach((settings) => {
      if (!settings || seen.has(settings)) return;
      seen.add(settings);
      const table = settings.nTable;
      if (table && table.id && table.id !== "dataTable") return;
      const nodes = settings.aanFeatures && settings.aanFeatures.p;
      if (!nodes || !nodes.length) return;
      const node = nodes[nodes.length - 1];
      if (node && node.setAttribute) node.setAttribute("data-sk-live-paginate", "1");
    });
  }

  function stamp() {
    const status = { columns: [], error: "", stamped: 0 };
    try {
      markLivePagination();
      const seen = new Set();
      settingsList().forEach((settings) => {
        if (!settings || seen.has(settings)) return;
        seen.add(settings);
        hookDataTables(settings);
        status.columns = status.columns.concat(columnNames(settings));
        stampSettings(settings);
      });
      const dom = seen.size ? { column: -1 } : stampFromDocument();
      if (dom.column >= 0) status.columns.push("kolon " + dom.column);
      if (!status.columns.length) status.columns = headerSample();
      status.stamped = document.querySelectorAll("[data-sk-websiparis]").length;
      if (!status.stamped) {
        const hasRows = [...seen].some((settings) => (settings.aoData || []).length > 0);
        if (hasRows) status.error = "sipariş kodu bulunamadı";
      }
    } catch (err) {
      status.error = (err && (err.stack || err.message)) || String(err);
      console.error("SK sipariş", err);
    }
    writeStatus(status);
    const line = status.error ? status.error + "|" + (status.columns || []).join(",") : "";
    if (!line || line === lastReported) return;
    lastReported = line;
    console.log("SK sipariş", status.error, status.columns);
  }

  // Alıcı adresi dış kaynaklıdır; HTML yalnız etkisiz belgede ayrıştırılır.
  function plainText(value) {
    if (typeof value === "string" && /<[a-z\/!]/i.test(value)) {
      const doc = new DOMParser().parseFromString(value, "text/html");
      return (doc.body.textContent || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    }
    if (typeof value === "string") return value.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    if (value && typeof value === "object") {
      const inner = [value.display, value.value, value._].find((item) => typeof item === "string" || typeof item === "number");
      return inner == null ? "" : plainText(String(inner));
    }
    return typeof value === "number" ? String(value) : "";
  }

  function rowValues(settings, row) {
    const values = {};
    const add = (name, value) => {
      const key = fold(name);
      if (!key || values[key]) return;
      const text = plainText(value);
      if (text) values[key] = text;
    };
    const data = row._aData;
    if (data && typeof data === "object" && !Array.isArray(data)) {
      Object.keys(data).forEach((key) => add(key, data[key]));
    }
    (settings.aoColumns || []).forEach((col, index) => {
      if (!col) return;
      const field = columnField(col);
      let value = data ? data[Array.isArray(data) ? index : field] : "";
      if (!plainText(value) && row.anCells && row.anCells[index]) value = row.anCells[index].textContent;
      add(col.nTh ? col.nTh.textContent : "", value);
      add(col.sTitle || "", value);
      add(field, value);
    });
    return values;
  }

  // İstenen tek satırın verisini içerik betiğine aktarır; öznitelik hemen okunup silinir.
  function readRow(event) {
    const tr = event.target;
    if (!tr || tr.tagName !== "TR") return;
    try {
      const takip = tr.getAttribute("data-sk-row-takip") || "";
      let exact = null;
      const sameTakip = [];
      settingsList().forEach((settings) => {
        (settings.aoData || []).forEach((row) => {
          if (!row || exact) return;
          if (row.nTr === tr) {
            exact = rowValues(settings, row);
          } else if (takip && settings.nTable && settings.nTable.id === "dataTable") {
            const values = rowValues(settings, row);
            const own = String(values.takipno || values.kargotakipno || "").replace(/\D/g, "");
            if (own === takip) sameTakip.push(values);
          }
        });
      });
      const values = exact || (sameTakip.length === 1 ? sameTakip[0] : null);
      if (values) tr.setAttribute("data-sk-row", JSON.stringify(values));
    } catch (err) {
      /* içerik betiği tablo hücrelerinden okur */
    }
  }

  function markHook() {
    if (!document.documentElement) return;
    document.documentElement.setAttribute("data-sk-hook", "1");
  }

  if (document.documentElement) markHook();
  else document.addEventListener("DOMContentLoaded", markHook);
  document.addEventListener("sk-stamp-orders", stamp);
  document.addEventListener("sk-read-row", readRow);
})();
