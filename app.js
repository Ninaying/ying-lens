(function () {
  "use strict";

  var CONFIG = window.YING_LENS_CONFIG || {};
  var DEMO = window.YING_LENS_DEMO || { period: null, catalog: [] };
  var API = String(CONFIG.APPS_SCRIPT_URL || "").trim();
  var isDemo = !API;

  var state = {
    period: null,
    catalog: [],
    catalogByCode: {},
    dmPages: [],
    rows: [],
    submitting: false
  };

  var els = {};

  function $(id) { return document.getElementById(id); }

  function money(n) {
    var v = Number(n) || 0;
    return "$" + v.toLocaleString("zh-TW");
  }

  function formatCutoff(value) {
    var raw = String(value == null ? "" : value).trim();
    if (!raw) return "—";
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
    if (/^\d+(\.\d+)?$/.test(raw)) {
      var serial = Number(raw);
      if (serial > 20000 && serial < 80000) {
        var utc = Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000;
        var d = new Date(utc);
        var y = d.getUTCFullYear();
        var m = String(d.getUTCMonth() + 1).padStart(2, "0");
        var day = String(d.getUTCDate()).padStart(2, "0");
        return y + "-" + m + "-" + day;
      }
    }
    return raw;
  }

  function formatTaipei(date) {
    try {
      return new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Asia/Taipei",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
      }).format(date).replace("T", " ");
    } catch (e) {
      var t = new Date(date.getTime() + 8 * 60 * 60 * 1000);
      return t.toISOString().slice(0, 19).replace("T", " ");
    }
  }

  function qs(name) {
    return new URLSearchParams(window.location.search).get(name);
  }

  function show(el, on) {
    if (!el) return;
    el.hidden = !on;
  }

  function setBanner(text) {
    els.banner.textContent = text || "";
    show(els.banner, !!text);
  }

  function setPageError(text) {
    els.pageError.textContent = text || "";
    show(els.pageError, !!text);
  }

  function setFormMsg(text, kind) {
    els.formMsg.textContent = text || "";
    els.formMsg.className = "form-msg" + (kind ? " is-" + kind : "");
    show(els.formMsg, !!text);
  }

  function driveFileId(url) {
    var m = String(url || "").match(/\/d\/([a-zA-Z0-9_-]+)/);
    return m ? m[1] : "";
  }

  function driveEmbedUrl(url) {
    var id = driveFileId(url);
    return id ? "https://drive.google.com/file/d/" + id + "/preview" : "";
  }

  function powerOptions() {
    var opts = [{ value: "0", label: "0（平光）" }];
    for (var n = 100; n <= 1000; n += 25) {
      opts.push({ value: "-" + n, label: "-" + n });
    }
    opts.push({ value: "__custom__", label: "自填度數" });
    return opts;
  }

  function fillPowerSelect(select) {
    select.innerHTML = "";
    powerOptions().forEach(function (opt) {
      var o = document.createElement("option");
      o.value = opt.value;
      o.textContent = opt.label;
      select.appendChild(o);
    });
  }

  function apiGet(params) {
    var url = API + (API.indexOf("?") >= 0 ? "&" : "?") + new URLSearchParams(params).toString();
    return fetch(url, { method: "GET" }).then(function (res) {
      if (!res.ok) throw new Error("讀取失敗（" + res.status + "）");
      return res.json();
    }).catch(function () {
      return jsonpGet(params);
    });
  }

  function jsonpGet(params) {
    return new Promise(function (resolve, reject) {
      var cb = "yingLensCb" + Date.now() + Math.floor(Math.random() * 1000);
      var script = document.createElement("script");
      var timer = setTimeout(function () {
        cleanup();
        reject(new Error("連線逾時，請稍後再試"));
      }, 15000);
      function cleanup() {
        clearTimeout(timer);
        delete window[cb];
        if (script.parentNode) script.parentNode.removeChild(script);
      }
      window[cb] = function (data) {
        cleanup();
        resolve(data);
      };
      var q = new URLSearchParams(params);
      q.set("callback", cb);
      script.src = API + (API.indexOf("?") >= 0 ? "&" : "?") + q.toString();
      script.onerror = function () {
        cleanup();
        reject(new Error("無法連上訂購系統"));
      };
      document.body.appendChild(script);
    });
  }

  function apiPost(payload) {
    return fetch(API, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    }).then(function (res) {
      if (!res.ok) throw new Error("送出失敗（" + res.status + "）");
      return res.json();
    });
  }

  function loadManifest() {
    return fetch("dm/manifest.json", { cache: "no-store" })
      .then(function (res) { return res.ok ? res.json() : {}; })
      .catch(function () { return {}; });
  }

  function loadPeriod(periodCode) {
    if (isDemo) {
      var demoPeriod = DEMO.period || {};
      if (periodCode && periodCode !== demoPeriod.periodCode) {
        return Promise.reject(new Error("預覽模式目前只提供 " + demoPeriod.periodCode + " 這一期。"));
      }
      return Promise.resolve({
        ok: true,
        demo: true,
        period: demoPeriod,
        catalog: DEMO.catalog || []
      });
    }
    var params = { action: "period" };
    if (periodCode) params.p = periodCode;
    return apiGet(params);
  }

  function indexCatalog(list) {
    state.catalog = list || [];
    state.catalogByCode = {};
    state.catalog.forEach(function (item) {
      state.catalogByCode[String(item.code)] = item;
    });
  }

  function renderHeader() {
    var p = state.period || {};
    els.periodTitle.textContent = p.title || "隱形眼鏡團購";
    els.periodCode.textContent = p.periodCode || "—";
    els.periodStatus.textContent = p.status || "—";
    els.periodStatus.setAttribute("data-status", p.status || "");
    els.periodCutoff.textContent = "截止日：" + formatCutoff(p.cutoff);
    if (p.promo) {
      els.periodPromo.textContent = p.promo;
      show(els.periodPromo, true);
    } else {
      show(els.periodPromo, false);
    }
    document.title = (p.title || "隱形眼鏡團購") + "｜下單";
    var open = p.status === "開放中";
    els.submitBtn.disabled = !open;
    if (!open) setFormMsg("本期目前為「" + (p.status || "未開放") + "」，無法送出新訂單。", "error");
  }

  function renderDm(manifest) {
    var code = state.period && state.period.periodCode;
    var pages = (manifest && code && manifest[code]) || [];
    state.dmPages = pages;
    els.dmPages.innerHTML = "";
    show(els.dmFallback, false);
    show(els.dmEmpty, false);
    show(els.dmPdfLink, false);

    var pdfUrl = (state.period && state.period.pdfUrl) || "";
    if (pdfUrl) {
      els.dmPdfLink.href = pdfUrl;
      show(els.dmPdfLink, true);
    }

    if (pages.length) {
      pages.forEach(function (src, idx) {
        var img = document.createElement("img");
        img.src = src;
        img.alt = "DM 第 " + (idx + 1) + " 頁";
        img.loading = idx === 0 ? "eager" : "lazy";
        img.dataset.page = String(idx + 1);
        img.addEventListener("load", updatePageIndicator);
        els.dmPages.appendChild(img);
      });
      updatePageIndicator();
      setDmZoom(1);
      return;
    }

    var embed = (state.period && state.period.pdfEmbedUrl) || driveEmbedUrl(pdfUrl);
    if (embed) {
      els.dmIframe.src = embed;
      show(els.dmFallback, true);
      els.dmIndicator.textContent = "PDF 預覽";
      return;
    }

    show(els.dmEmpty, true);
    els.dmIndicator.textContent = "無 DM";
  }

  function updatePageIndicator() {
    if (!state.dmPages.length) return;
    var imgs = els.dmPages.querySelectorAll("img");
    var box = els.dmScroll.getBoundingClientRect();
    var marker = box.top + Math.min(48, box.height * 0.25);
    var current = 1;
    imgs.forEach(function (img, idx) {
      var r = img.getBoundingClientRect();
      if (r.height > 8 && r.top <= marker) current = idx + 1;
    });
    els.dmIndicator.textContent = "第 " + current + " / " + state.dmPages.length + " 頁";
  }

  function openZoom(src, page) {
    els.zoomImage.src = src;
    els.zoomCaption.textContent = "第 " + page + " 頁（可雙指縮放）";
    show(els.zoomLayer, true);
    document.body.style.overflow = "hidden";
  }

  function closeZoom() {
    show(els.zoomLayer, false);
    els.zoomImage.removeAttribute("src");
    document.body.style.overflow = "";
  }

  function addRow(prefill) {
    var node = els.rowTemplate.content.firstElementChild.cloneNode(true);
    var row = {
      el: node,
      code: "",
      item: null,
      power: "0",
      colorOrAstigmatism: "",
      qty: 1
    };
    fillPowerSelect(node.querySelector(".power-select"));
    bindRow(row);
    els.orderRows.appendChild(node);
    state.rows.push(row);
    refreshRowIndexes();
    if (prefill) applyItem(row, prefill);
    updateTotals();
    return row;
  }

  function refreshRowIndexes() {
    state.rows.forEach(function (row, idx) {
      row.el.querySelector(".row-index").textContent = "品項 " + (idx + 1);
      var removeBtn = row.el.querySelector(".btn-remove");
      removeBtn.hidden = state.rows.length === 1;
    });
  }

  function bindRow(row) {
    var el = row.el;
    var input = el.querySelector(".code-input");
    var list = el.querySelector(".combo-list");
    var powerSelect = el.querySelector(".power-select");
    var powerCustom = el.querySelector(".power-custom");
    var qtyInput = el.querySelector(".qty-input");

    input.addEventListener("input", function () {
      renderCombo(row, input.value);
    });
    input.addEventListener("focus", function () {
      renderCombo(row, input.value);
    });
    input.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") show(list, false);
    });
    var colorInput = el.querySelector(".color-input");
    colorInput.addEventListener("input", function () {
      row.colorOrAstigmatism = colorInput.value.trim();
    });

    powerSelect.addEventListener("change", function () {
      var custom = powerSelect.value === "__custom__";
      show(powerCustom, custom);
      row.power = custom ? powerCustom.value.trim() : powerSelect.value;
    });
    powerCustom.addEventListener("input", function () {
      row.power = powerCustom.value.trim();
    });

    qtyInput.addEventListener("input", function () {
      row.qty = clampQty(qtyInput.value);
      qtyInput.value = String(row.qty);
      updateTotals();
    });
    el.querySelectorAll(".step-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        row.qty = clampQty(row.qty + Number(btn.getAttribute("data-step")));
        qtyInput.value = String(row.qty);
        updateTotals();
      });
    });
    el.querySelector(".btn-remove").addEventListener("click", function () {
      if (state.rows.length === 1) return;
      state.rows = state.rows.filter(function (r) { return r !== row; });
      el.remove();
      refreshRowIndexes();
      updateTotals();
    });
  }

  function clampQty(v) {
    var n = parseInt(v, 10);
    if (!n || n < 1) n = 1;
    if (n > 99) n = 99;
    return n;
  }

  function renderCombo(row, query) {
    var list = row.el.querySelector(".combo-list");
    var q = String(query || "").trim().toLowerCase();
    var matches = state.catalog.filter(function (item) {
      if (!q) return true;
      return String(item.code).toLowerCase().indexOf(q) >= 0 ||
        String(item.name).toLowerCase().indexOf(q) >= 0 ||
        String(item.category).toLowerCase().indexOf(q) >= 0;
    }).slice(0, 40);

    list.innerHTML = "";
    if (!matches.length) {
      var empty = document.createElement("li");
      empty.className = "combo-empty";
      empty.textContent = "找不到符合的代號或品名";
      list.appendChild(empty);
    } else {
      matches.forEach(function (item) {
        var li = document.createElement("li");
        var btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = item.code + "｜" + item.name + "｜" + money(item.price);
        btn.addEventListener("mousedown", function (ev) {
          ev.preventDefault();
          applyItem(row, item);
          show(list, false);
        });
        li.appendChild(btn);
        list.appendChild(li);
      });
    }
    show(list, true);
  }

  function applyItem(row, item) {
    row.item = item;
    row.code = item.code;
    row.el.querySelector(".code-input").value = item.code + "｜" + item.name;
    row.el.querySelector(".code-value").value = item.code;
    row.el.querySelector(".auto-category").textContent = item.category;
    row.el.querySelector(".auto-name").textContent = item.name;
    row.el.querySelector(".auto-price").textContent = money(item.price);
    var note = row.el.querySelector(".auto-note");
    if (item.note) {
      note.textContent = item.note;
      show(note, true);
    } else {
      show(note, false);
    }
    var isCare = item.category === "保養品";
    var powerField = row.el.querySelector(".power-field");
    var colorField = row.el.querySelector(".color-field");
    var colorInput = row.el.querySelector(".color-input");
    show(powerField, !isCare);
    show(colorField, !isCare);
    if (isCare) {
      row.power = "";
      row.colorOrAstigmatism = "";
      if (colorInput) colorInput.value = "";
    } else if (!row.power) {
      row.power = "0";
    }
    updateTotals();
  }

  function rowSubtotal(row) {
    if (!row.item) return 0;
    return (Number(row.item.price) || 0) * (Number(row.qty) || 0);
  }

  function updateTotals() {
    var lens = 0;
    var care = 0;
    state.rows.forEach(function (row) {
      var sub = rowSubtotal(row);
      row.el.querySelector(".row-subtotal strong").textContent = money(sub);
      if (!row.item) return;
      if (row.item.category === "保養品") care += sub;
      else lens += sub;
    });
    els.sumLens.textContent = money(lens);
    els.sumCare.textContent = money(care);
    els.sumAll.textContent = money(lens + care);
  }

  function collectOrder() {
    var nickname = els.nickname.value.trim();
    if (!nickname) throw new Error("請先填寫暱稱。");
    if (!state.period || state.period.status !== "開放中") {
      throw new Error("本期目前無法下單。");
    }
    var items = [];
    state.rows.forEach(function (row, idx) {
      if (!row.item) throw new Error("第 " + (idx + 1) + " 列尚未選擇品項。");
      var power = "";
      var colorOrAstigmatism = "";
      if (row.item.category !== "保養品") {
        var select = row.el.querySelector(".power-select");
        var custom = row.el.querySelector(".power-custom");
        power = select.value === "__custom__" ? custom.value.trim() : select.value;
        if (!power) throw new Error("第 " + (idx + 1) + " 列請選擇或填寫度數。");
        colorOrAstigmatism = row.el.querySelector(".color-input").value.trim();
      }
      items.push({
        code: row.item.code,
        power: power,
        colorOrAstigmatism: colorOrAstigmatism,
        qty: clampQty(row.qty)
      });
    });
    if (!items.length) throw new Error("請至少新增一筆品項。");
    return {
      action: "order",
      period: state.period.periodCode,
      nickname: nickname,
      note: els.friendNote.value.trim(),
      items: items
    };
  }

  function demoStoreKey(period, nickname) {
    return "ying-lens-demo:" + period + ":" + nickname;
  }

  function saveDemoOrder(payload) {
    var catalog = state.catalogByCode;
    var now = new Date();
    var stamp = formatTaipei(now);
    var orderId = "DEMO-" + stamp.slice(0, 10).replace(/-/g, "") + "-" + String(now.getTime()).slice(-3);
    var lines = payload.items.map(function (item) {
      var cat = catalog[item.code];
      return {
        orderId: orderId,
        orderedAt: stamp,
        periodCode: payload.period,
        category: cat.category,
        code: cat.code,
        name: cat.name,
        power: item.power || "",
        colorOrAstigmatism: item.colorOrAstigmatism || "",
        qty: item.qty,
        unitPrice: cat.price,
        subtotal: cat.price * item.qty,
        note: payload.note || "",
        received: "未收貨"
      };
    });
    var key = demoStoreKey(payload.period, payload.nickname);
    var prev = [];
    try { prev = JSON.parse(sessionStorage.getItem(key) || "[]"); } catch (e) { prev = []; }
    sessionStorage.setItem(key, JSON.stringify(prev.concat(lines)));
    var lens = 0, care = 0;
    prev.concat(lines).forEach(function (line) {
      if (line.category === "保養品") care += line.subtotal;
      else lens += line.subtotal;
    });
    return {
      ok: true,
      demo: true,
      orderId: orderId,
      message: "預覽模式已記下這筆訂單（只存在此瀏覽器，不會寫入試算表）。",
      lookup: {
        nickname: payload.nickname,
        periodCode: payload.period,
        paymentStatus: "未付款",
        pickupStatus: "未收貨",
        lensSubtotal: lens,
        careSubtotal: care,
        subtotal: lens + care,
        orders: prev.concat(lines)
      }
    };
  }

  function submitOrder(ev) {
    ev.preventDefault();
    if (state.submitting) return;
    setFormMsg("");
    show(els.submitConfirm, false);
    var payload;
    try { payload = collectOrder(); }
    catch (err) { setFormMsg(err.message, "error"); return; }

    state.submitting = true;
    els.submitBtn.disabled = true;
    els.submitBtn.textContent = "送出中…";

    var job = isDemo ? Promise.resolve(saveDemoOrder(payload)) : apiPost(payload);
    job.then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || "送出失敗，請稍後再試。");
      setFormMsg((res.message || "訂單已送出。") + (res.orderId ? " 訂單編號：" + res.orderId : ""), "ok");
      renderSubmitConfirm(payload, res);
      els.friendNote.value = "";
      state.rows.forEach(function (row) { row.el.remove(); });
      state.rows = [];
      addRow();
    }).catch(function (err) {
      setFormMsg(err.message || "送出失敗，請稍後再試。", "error");
    }).then(function () {
      state.submitting = false;
      els.submitBtn.disabled = !(state.period && state.period.status === "開放中");
      els.submitBtn.textContent = "送出訂單";
    });
  }

  function colorText(line) {
    return String((line && (line.colorOrAstigmatism || line.color)) || "").trim();
  }

  function renderSubmitConfirm(payload, res) {
    var box = els.submitConfirm;
    box.innerHTML = "";
    var title = document.createElement("h3");
    title.textContent = "本次送出明細";
    box.appendChild(title);
    (payload.items || []).forEach(function (item) {
      var cat = state.catalogByCode[item.code] || {};
      var article = document.createElement("article");
      article.className = "lookup-item";
      var strong = document.createElement("strong");
      strong.textContent = (item.code || "") + "｜" + (cat.name || "");
      article.appendChild(strong);
      var meta = document.createElement("span");
      var bits = ["類別：" + (cat.category || "—")];
      if (item.power) bits.push("度數：" + item.power);
      meta.textContent = bits.join("　");
      article.appendChild(meta);
      var color = colorText(item);
      if (color) {
        var colorLine = document.createElement("span");
        colorLine.textContent = "彩拋色號／散光度數：" + color;
        article.appendChild(colorLine);
      }
      var qty = document.createElement("span");
      qty.textContent = "數量：" + item.qty + "　單價：" + money(cat.price) + "　小計：" + money((Number(cat.price) || 0) * item.qty);
      article.appendChild(qty);
      box.appendChild(article);
    });
    if (res && res.orderId) {
      var idLine = document.createElement("p");
      idLine.className = "lookup-empty";
      idLine.textContent = "訂單編號：" + res.orderId;
      box.appendChild(idLine);
    }
    show(box, true);
  }

  function renderLookup(data) {
    var box = els.lookupResult;
    box.innerHTML = "";
    show(box, true);
    if (!data || !data.orders || !data.orders.length) {
      box.innerHTML = '<p class="lookup-empty">查無此暱稱在本期的訂單。請確認暱稱是否與下單時完全相同。</p>';
      return;
    }
    var summary = document.createElement("div");
    summary.className = "lookup-card lookup-summary";
    summary.innerHTML =
      "<div><span>暱稱</span><strong></strong></div>" +
      "<div><span>付款狀態</span><strong></strong></div>" +
      "<div><span>取貨狀態</span><strong></strong></div>" +
      "<div><span>隱眼小計</span><strong></strong></div>" +
      "<div><span>保養品小計</span><strong></strong></div>" +
      "<div class=\"lookup-grand\"><span>合計</span><strong></strong></div>" +
      "<p class=\"price-note\">※ 實際多少錢 Nina 會另外說</p>";
    var strongs = summary.querySelectorAll("strong");
    strongs[0].textContent = data.nickname;
    strongs[1].textContent = data.paymentStatus || "未付款";
    strongs[2].textContent = data.pickupStatus || "未收貨";
    strongs[3].textContent = money(data.lensSubtotal);
    strongs[4].textContent = money(data.careSubtotal);
    strongs[5].textContent = money(data.subtotal);
    box.appendChild(summary);

    data.orders.forEach(function (line) {
      var item = document.createElement("article");
      item.className = "lookup-item";
      item.innerHTML = "<strong></strong><span class='lookup-meta'></span><span class='lookup-color' hidden></span><span class='lookup-qty'></span><span class='lookup-time'></span>";
      item.querySelector("strong").textContent = (line.code || "") + "｜" + (line.name || "");
      var meta = "類別：" + (line.category || "—");
      if (line.power) meta += "　度數：" + line.power;
      item.querySelector(".lookup-meta").textContent = meta;
      var color = colorText(line);
      var colorEl = item.querySelector(".lookup-color");
      if (color) {
        colorEl.hidden = false;
        colorEl.textContent = "彩拋色號／散光度數：" + color;
      }
      item.querySelector(".lookup-qty").textContent = "數量：" + line.qty + "　單價：" + money(line.unitPrice) + "　小計：" + money(line.subtotal);
      item.querySelector(".lookup-time").textContent = "下單時間：" + (line.orderedAt || "—") + "　取貨：" + (line.received || "未收貨");
      box.appendChild(item);
    });
  }

  function lookupOrders(ev) {
    ev.preventDefault();
    var nickname = els.lookupNickname.value.trim();
    if (!nickname) {
      els.lookupResult.innerHTML = '<p class="lookup-empty">請輸入暱稱。</p>';
      show(els.lookupResult, true);
      return;
    }
    var period = state.period && state.period.periodCode;
    if (isDemo) {
      var stored = [];
      try { stored = JSON.parse(sessionStorage.getItem(demoStoreKey(period, nickname)) || "[]"); } catch (e) { stored = []; }
      var lens = 0, care = 0, receivedAll = stored.length > 0, anyReceived = false;
      stored.forEach(function (line) {
        if (line.category === "保養品") care += line.subtotal;
        else lens += line.subtotal;
        if (line.received === "已收貨") anyReceived = true;
        else receivedAll = false;
      });
      renderLookup({
        nickname: nickname,
        paymentStatus: stored.length ? "未付款" : "",
        pickupStatus: !stored.length ? "" : (receivedAll ? "已收貨" : (anyReceived ? "部分收貨" : "未收貨")),
        lensSubtotal: lens,
        careSubtotal: care,
        subtotal: lens + care,
        orders: stored
      });
      return;
    }
    els.lookupResult.innerHTML = '<p class="lookup-empty">查詢中…</p>';
    show(els.lookupResult, true);
    apiGet({ action: "lookup", p: period, nickname: nickname }).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || "查詢失敗");
      renderLookup(res);
    }).catch(function (err) {
      els.lookupResult.innerHTML = '<p class="lookup-empty"></p>';
      els.lookupResult.querySelector("p").textContent = err.message || "查詢失敗，請稍後再試。";
    });
  }

  function switchTab(which) {
    var order = which === "order";
    els.tabOrder.classList.toggle("is-active", order);
    els.tabLookup.classList.toggle("is-active", !order);
    els.tabOrder.setAttribute("aria-selected", order ? "true" : "false");
    els.tabLookup.setAttribute("aria-selected", order ? "false" : "true");
    show(els.panelOrder, order);
    show(els.panelLookup, !order);
  }

  function setDmExpanded(expanded) {
    document.body.classList.toggle("dm-expanded", !!expanded);
    els.dmToggle.textContent = expanded ? "收合 DM" : "展開 DM";
    document.body.style.overflow = expanded ? "hidden" : "";
  }

  function bindUi() {
    els.tabOrder.addEventListener("click", function () { switchTab("order"); });
    els.tabLookup.addEventListener("click", function () { switchTab("lookup"); });
    els.addRow.addEventListener("click", function () { addRow(); });
    els.orderForm.addEventListener("submit", submitOrder);
    els.lookupForm.addEventListener("submit", lookupOrders);
    els.dmToggle.addEventListener("click", function () {
      setDmExpanded(!document.body.classList.contains("dm-expanded"));
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && document.body.classList.contains("dm-expanded")) {
        setDmExpanded(false);
      }
    });
    els.dmScroll.addEventListener("scroll", updatePageIndicator, { passive: true });
    els.zoomClose.addEventListener("click", closeZoom);
    els.zoomLayer.addEventListener("click", function (ev) {
      if (ev.target === els.zoomLayer || ev.target === els.zoomStage) closeZoom();
    });
    document.addEventListener("click", function (ev) {
      if (!ev.target.closest(".combo-field")) {
        document.querySelectorAll(".combo-list").forEach(function (list) { show(list, false); });
      }
    });
    els.dmZoomOut.addEventListener("click", function () {
      setDmZoom(dmZoom.scale - 0.25);
    });
    els.dmZoomIn.addEventListener("click", function () {
      setDmZoom(dmZoom.scale + 0.25);
    });
    els.dmZoomReset.addEventListener("click", function () {
      setDmZoom(1);
    });
    setupDmGestures();
    setupOverlayPinch();
    updateDmZoomUi();
  }

  var dmZoom = { scale: 1, min: 1, max: 3.5 };
  var dmGesture = {
    pinch: null,
    lastTapAt: 0,
    lastTapX: 0,
    lastTapY: 0,
    tapTimer: 0,
    moved: false,
    suppressClickUntil: 0
  };

  function clampDmZoom(value) {
    return Math.min(dmZoom.max, Math.max(dmZoom.min, value));
  }

  function updateDmZoomUi() {
    var pct = Math.round(dmZoom.scale * 100) + "%";
    if (els.dmZoomLabel) els.dmZoomLabel.textContent = pct;
    if (els.dmZoomOut) els.dmZoomOut.disabled = dmZoom.scale <= dmZoom.min + 0.001;
    if (els.dmZoomIn) els.dmZoomIn.disabled = dmZoom.scale >= dmZoom.max - 0.001;
  }

  function setDmZoom(nextScale, focalClient) {
    var scroller = els.dmScroll;
    if (!scroller || !els.dmPages) return;
    var prev = dmZoom.scale || 1;
    var scale = clampDmZoom(nextScale);
    var rect = scroller.getBoundingClientRect();
    var fx = focalClient ? (focalClient.x - rect.left) : rect.width / 2;
    var fy = focalClient ? (focalClient.y - rect.top) : rect.height / 2;
    var contentX = scroller.scrollLeft + fx;
    var contentY = scroller.scrollTop + fy;
    dmZoom.scale = scale;
    els.dmPages.style.width = (scale * 100) + "%";
    var ratio = prev ? scale / prev : 1;
    scroller.scrollLeft = Math.max(0, contentX * ratio - fx);
    scroller.scrollTop = Math.max(0, contentY * ratio - fy);
    if (scale <= 1.001) scroller.scrollLeft = 0;
    updateDmZoomUi();
  }

  function touchDistance(touches) {
    var dx = touches[0].clientX - touches[1].clientX;
    var dy = touches[0].clientY - touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function touchMidpoint(touches) {
    return {
      x: (touches[0].clientX + touches[1].clientX) / 2,
      y: (touches[0].clientY + touches[1].clientY) / 2
    };
  }

  function setupDmGestures() {
    var scroller = els.dmScroll;
    scroller.addEventListener("touchstart", function (ev) {
      dmGesture.moved = false;
      if (ev.touches.length === 2) {
        if (dmGesture.tapTimer) {
          clearTimeout(dmGesture.tapTimer);
          dmGesture.tapTimer = 0;
        }
        dmGesture.pinch = {
          dist: touchDistance(ev.touches),
          scale: dmZoom.scale
        };
        dmGesture.suppressClickUntil = Date.now() + 400;
      }
    }, { passive: false });

    scroller.addEventListener("touchmove", function (ev) {
      if (ev.touches.length === 1) dmGesture.moved = true;
      if (ev.touches.length === 2 && dmGesture.pinch && dmGesture.pinch.dist) {
        ev.preventDefault();
        var next = dmGesture.pinch.scale * (touchDistance(ev.touches) / dmGesture.pinch.dist);
        setDmZoom(next, touchMidpoint(ev.touches));
      }
    }, { passive: false });

    scroller.addEventListener("touchend", function (ev) {
      if (ev.touches.length < 2) dmGesture.pinch = null;
      if (ev.touches.length !== 0 || dmGesture.moved) return;
      if (Date.now() < dmGesture.suppressClickUntil && ev.changedTouches.length !== 1) return;
      var touch = ev.changedTouches[0];
      if (!touch) return;
      var now = Date.now();
      var dx = touch.clientX - dmGesture.lastTapX;
      var dy = touch.clientY - dmGesture.lastTapY;
      var isDouble = now - dmGesture.lastTapAt < 280 && (dx * dx + dy * dy) < 625;
      if (isDouble) {
        if (dmGesture.tapTimer) {
          clearTimeout(dmGesture.tapTimer);
          dmGesture.tapTimer = 0;
        }
        dmGesture.lastTapAt = 0;
        dmGesture.suppressClickUntil = now + 400;
        setDmZoom(dmZoom.scale > 1.05 ? 1 : 2, { x: touch.clientX, y: touch.clientY });
        return;
      }
      dmGesture.lastTapAt = now;
      dmGesture.lastTapX = touch.clientX;
      dmGesture.lastTapY = touch.clientY;
    }, { passive: true });

    scroller.addEventListener("dblclick", function (ev) {
      ev.preventDefault();
      dmGesture.suppressClickUntil = Date.now() + 400;
      setDmZoom(dmZoom.scale > 1.05 ? 1 : 2, { x: ev.clientX, y: ev.clientY });
    });
  }

  function setupOverlayPinch() {
    var stage = els.zoomStage;
    var pinch = null;
    var scale = 1;
    stage.addEventListener("touchstart", function (ev) {
      if (ev.touches.length === 2) {
        pinch = { dist: touchDistance(ev.touches), scale: scale };
      }
    }, { passive: false });
    stage.addEventListener("touchmove", function (ev) {
      if (ev.touches.length === 2 && pinch && pinch.dist) {
        ev.preventDefault();
        scale = Math.min(3.5, Math.max(1, pinch.scale * (touchDistance(ev.touches) / pinch.dist)));
        els.zoomImage.style.width = (scale * 100) + "%";
      }
    }, { passive: false });
    stage.addEventListener("touchend", function (ev) {
      if (ev.touches.length < 2) pinch = null;
    }, { passive: true });
  }

  function cacheEls() {
    els.banner = $("banner");
    els.pageError = $("page-error");
    els.periodTitle = $("period-title");
    els.periodCode = $("period-code");
    els.periodStatus = $("period-status");
    els.periodCutoff = $("period-cutoff");
    els.periodPromo = $("period-promo");
    els.tabOrder = $("tab-order");
    els.tabLookup = $("tab-lookup");
    els.panelOrder = $("panel-order");
    els.panelLookup = $("panel-lookup");
    els.dmScroll = $("dm-scroll");
    els.dmPages = $("dm-pages");
    els.dmFallback = $("dm-fallback");
    els.dmIframe = $("dm-iframe");
    els.dmEmpty = $("dm-empty");
    els.dmPdfLink = $("dm-pdf-link");
    els.dmIndicator = $("dm-page-indicator");
    els.dmToggle = $("dm-toggle");
    els.dmZoomOut = $("dm-zoom-out");
    els.dmZoomIn = $("dm-zoom-in");
    els.dmZoomReset = $("dm-zoom-reset");
    els.dmZoomLabel = $("dm-zoom-label");
    els.orderForm = $("order-form");
    els.nickname = $("nickname");
    els.orderRows = $("order-rows");
    els.addRow = $("add-row");
    els.friendNote = $("friend-note");
    els.sumLens = $("sum-lens");
    els.sumCare = $("sum-care");
    els.sumAll = $("sum-all");
    els.submitBtn = $("submit-btn");
    els.formMsg = $("form-msg");
    els.submitConfirm = $("submit-confirm");
    els.lookupForm = $("lookup-form");
    els.lookupNickname = $("lookup-nickname");
    els.lookupResult = $("lookup-result");
    els.rowTemplate = $("row-template");
    els.zoomLayer = $("zoom-layer");
    els.zoomStage = $("zoom-stage");
    els.zoomImage = $("zoom-image");
    els.zoomCaption = $("zoom-caption");
    els.zoomClose = $("zoom-close");
  }

  function init() {
    cacheEls();
    bindUi();
    addRow();
    if (isDemo) {
      setBanner("目前為預覽模式：可瀏覽 2026-12 真實 DM 與價目。完成 Apps Script 設定並填入 config.js 後，訂單才會寫入 Google 試算表。");
    }
    var requested = (qs("p") || "").trim();
    Promise.all([loadManifest(), loadPeriod(requested)]).then(function (pair) {
      var manifest = pair[0];
      var res = pair[1];
      if (!res || !res.ok) throw new Error((res && res.error) || "無法載入本期資料。");
      state.period = res.period;
      indexCatalog(res.catalog || []);
      renderHeader();
      renderDm(manifest);
      if (!state.catalog.length) setPageError("本期價目表是空的，請先在 Google 試算表補上價目。");
    }).catch(function (err) {
      els.periodTitle.textContent = "無法載入團購資料";
      setPageError(err.message || "載入失敗");
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
