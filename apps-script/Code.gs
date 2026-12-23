/**
 * 隱形眼鏡團購後端
 * 試算表：隱眼團購管理表
 * 部署：執行身分「我」、存取權「所有人」
 *
 * 注意：
 * - 期別代碼一律以文字儲存，避免 2026-12 被試算表轉成日期。
 * - 查詢只回傳該暱稱自己的訂單，絕不回傳瑩MEMO、折數、實收金額、當期總支付或其他買家資料。
 */

var SPREADSHEET_ID = '19WGNGFjWGHGFpyu4d3e62AoLKiDBcAzCEQWIpvxLzro';
var TZ = 'Asia/Taipei';

var SHEET_PERIOD = '期數設定';
var SHEET_PRICE = '價目表';
var SHEET_ORDER = '訂單明細';
var SHEET_CHECKOUT = '結帳總表';
var SHEET_VENDOR = '廠商版彙總';

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    var action = String(p.action || 'period');
    var result;
    if (action === 'lookup') {
      result = lookupOrders_(p.p, p.nickname);
    } else {
      result = getPeriodPayload_(p.p);
    }
    return output_(result, p.callback);
  } catch (err) {
    return output_({ ok: false, error: String(err && err.message ? err.message : err) }, e && e.parameter && e.parameter.callback);
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var body = JSON.parse(raw);
    var result = placeOrder_(body);
    return output_(result);
  } catch (err) {
    return output_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('團購工具')
    .addItem('匯出當期廠商版 Excel', 'exportVendorExcel')
    .addToUi();
}

function exportVendorExcel() {
  var ss = getSpreadsheet_();
  var vendor = ss.getSheetByName(SHEET_VENDOR);
  if (!vendor) {
    SpreadsheetApp.getUi().alert('找不到「廠商版彙總」工作表。');
    return;
  }

  var period = periodKey_(vendor.getRange('B1').getValue());
  if (!period) {
    SpreadsheetApp.getUi().alert('請先在「廠商版彙總」的 B1 選擇期別。');
    return;
  }

  SpreadsheetApp.flush();
  var lastRow = Math.max(vendor.getLastRow(), 3);
  var values = vendor.getRange(3, 1, lastRow - 2, 5).getValues();
  var rows = [['代號', '款式', '彩拋色號／散光度數', '度數', '總數量']];
  for (var i = 1; i < values.length; i++) {
    var code = String(values[i][0] || '').trim();
    var name = String(values[i][1] || '').trim();
    var color = values[i][2];
    var power = values[i][3];
    var qty = values[i][4];
    if (!code && !name) continue;
    if (code === '該期尚無訂單' || name === '該期尚無訂單') continue;
    rows.push([
      code,
      name,
      color === '' || color === null ? '' : String(color),
      power === '' || power === null ? '' : String(power),
      qty === '' || qty === null ? 0 : qty
    ]);
  }

  var tmp = SpreadsheetApp.create('廠商版彙總_' + period + '_暫存');
  var tmpSheet = tmp.getSheets()[0];
  tmpSheet.setName('廠商版彙總');
  tmpSheet.getRange(1, 1, rows.length, 5).setValues(rows);
  tmpSheet.getRange(1, 1, 1, 5).setFontWeight('bold');
  tmpSheet.autoResizeColumns(1, 5);
  SpreadsheetApp.flush();

  var exportUrl = 'https://docs.google.com/spreadsheets/d/' + tmp.getId() + '/export?format=xlsx';
  var blob = UrlFetchApp.fetch(exportUrl, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }
  }).getBlob().setName('廠商版彙總_' + period + '.xlsx');

  var folder = getSpreadsheetFolder_(ss);
  var file = folder.createFile(blob);
  DriveApp.getFileById(tmp.getId()).setTrashed(true);

  var html = HtmlService.createHtmlOutput(
    '<div style="font-family:sans-serif;line-height:1.6;padding:8px 4px;">' +
      '<p>已匯出 <strong>' + escapeHtml_(period) + '</strong> 廠商版 Excel。</p>' +
      '<p>檔案只含代號、款式、彩拋色號／散光度數、度數、總數量，不含任何買家姓名。</p>' +
      '<p><a href="' + file.getUrl() + '" target="_blank">在雲端硬碟開啟</a></p>' +
      '<p><a href="https://drive.google.com/uc?export=download&id=' + file.getId() + '" target="_blank">下載 .xlsx</a></p>' +
    '</div>'
  ).setWidth(420).setHeight(220);
  SpreadsheetApp.getUi().showModalDialog(html, '匯出完成');
}

function getPeriodPayload_(requested) {
  var ss = getSpreadsheet_();
  var periods = readPeriods_(ss);
  var period = null;
  var want = periodKey_(requested);

  if (want) {
    period = findPeriod_(periods, want);
    if (!period) return { ok: false, error: '找不到這一期團購。' };
    if (period.status === '草稿') return { ok: false, error: '這一期尚未開放。' };
  } else {
    period = latestOpenPeriod_(periods);
    if (!period) return { ok: false, error: '目前沒有開放中的團購。' };
  }

  return {
    ok: true,
    period: publicPeriod_(period),
    catalog: readCatalog_(ss, period.periodCode)
  };
}

function lookupOrders_(periodCode, nickname) {
  var nick = String(nickname || '').trim();
  var period = periodKey_(periodCode);
  if (!period) return { ok: false, error: '缺少期別代碼。' };
  if (!nick) return { ok: false, error: '請輸入暱稱。' };

  var ss = getSpreadsheet_();
  var periods = readPeriods_(ss);
  var meta = findPeriod_(periods, period);
  if (!meta || meta.status === '草稿') return { ok: false, error: '找不到這一期團購。' };

  var orderSheet = ss.getSheetByName(SHEET_ORDER);
  var lastRow = orderSheet.getLastRow();
  var orders = [];
  var lens = 0;
  var care = 0;
  var receivedCount = 0;

  if (lastRow >= 2) {
    var values = orderSheet.getRange(2, 1, lastRow - 1, 15).getValues();
    for (var i = 0; i < values.length; i++) {
      var row = values[i];
      if (periodKey_(row[2]) !== period) continue;
      if (String(row[3] || '').trim() !== nick) continue;
      var category = String(row[4] || '').trim();
      var qty = Number(row[9]) || 0;
      var price = Number(row[10]) || 0;
      var subtotal = Number(row[11]);
      if (!isFinite(subtotal)) subtotal = qty * price;
      var received = formatReceived_(row[14]);
      if (received === '已收貨') receivedCount++;
      if (category === '保養品') care += subtotal;
      else lens += subtotal;
      orders.push({
        orderId: String(row[0] || ''),
        orderedAt: formatDateTime_(row[1]),
        periodCode: period,
        category: category,
        code: String(row[5] || ''),
        name: String(row[6] || ''),
        colorOrAstigmatism: String(row[7] || '').trim(),
        power: String(row[8] || ''),
        qty: qty,
        unitPrice: price,
        subtotal: subtotal,
        note: String(row[12] || ''),
        received: received
      });
    }
  }

  var paymentStatus = '未付款';
  var checkout = findCheckoutRow_(ss, period, nick);
  if (checkout) {
    paymentStatus = String(checkout.paid || '').trim() || '未付款';
  }

  var pickupStatus = '未收貨';
  if (orders.length && receivedCount === orders.length) pickupStatus = '已收貨';
  else if (receivedCount > 0) pickupStatus = '部分收貨';

  return {
    ok: true,
    nickname: nick,
    periodCode: period,
    paymentStatus: paymentStatus,
    pickupStatus: pickupStatus,
    lensSubtotal: lens,
    careSubtotal: care,
    subtotal: lens + care,
    orders: orders
  };
}

function placeOrder_(body) {
  var periodCode = periodKey_(body && body.period);
  var nickname = String((body && body.nickname) || '').trim();
  var note = String((body && body.note) || '').trim();
  var items = (body && body.items) || [];

  if (!periodCode) throw new Error('缺少期別代碼。');
  if (!nickname) throw new Error('請填寫暱稱。');
  if (nickname.length > 40) throw new Error('暱稱過長。');
  if (!items.length) throw new Error('請至少選擇一筆品項。');
  if (items.length > 40) throw new Error('一次最多 40 筆品項。');

  var ss = getSpreadsheet_();
  var meta = findPeriod_(readPeriods_(ss), periodCode);
  if (!meta) throw new Error('找不到這一期團購。');
  if (meta.status !== '開放中') throw new Error('本期目前為「' + meta.status + '」，無法下單。');

  var catalog = catalogMap_(readCatalog_(ss, periodCode));
  var normalized = [];
  for (var i = 0; i < items.length; i++) {
    var code = String(items[i].code || '').trim();
    var qty = parseInt(items[i].qty, 10);
    var power = String(items[i].power || '').trim();
    var colorOrAstigmatism = String(items[i].colorOrAstigmatism || '').trim();
    var product = catalog[code];
    if (!product) throw new Error('找不到代號「' + code + '」。');
    if (!qty || qty < 1 || qty > 99) throw new Error('「' + code + '」數量不正確。');
    if (product.category !== '保養品' && !power) throw new Error('「' + code + '」請填寫度數。');
    if (product.category === '保養品') {
      power = '';
      colorOrAstigmatism = '';
    }
    if (colorOrAstigmatism.length > 80) throw new Error('「' + code + '」彩拋色號／散光度數過長。');
    normalized.push({
      category: product.category,
      code: product.code,
      name: product.name,
      colorOrAstigmatism: colorOrAstigmatism,
      power: power,
      qty: qty,
      price: product.price
    });
  }

  var orderSheet = ss.getSheetByName(SHEET_ORDER);
  var orderId = nextOrderId_(orderSheet);
  var orderedAt = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
  var startRow = Math.max(orderSheet.getLastRow() + 1, 2);

  for (var j = 0; j < normalized.length; j++) {
    var r = startRow + j;
    var item = normalized[j];
    orderSheet.getRange(r, 1, 1, 11).setValues([[
      orderId,
      orderedAt,
      periodCode,
      nickname,
      item.category,
      item.code,
      item.name,
      item.colorOrAstigmatism,
      item.power,
      item.qty,
      item.price
    ]]);
    orderSheet.getRange(r, 3).setNumberFormat('@').setValue(periodCode);
    orderSheet.getRange(r, 12).setFormula('=IF(J' + r + '="","",J' + r + '*K' + r + ')');
    orderSheet.getRange(r, 13).setValue(note);
    orderSheet.getRange(r, 14).setValue('');
    orderSheet.getRange(r, 15).setValue(false);
  }

  ensureCheckoutRow_(ss, periodCode, nickname);
  SpreadsheetApp.flush();

  return {
    ok: true,
    orderId: orderId,
    message: '訂單已送出，瑩會再跟你確認付款與取貨。'
  };
}

function ensureCheckoutRow_(ss, periodCode, nickname) {
  var sheet = ss.getSheetByName(SHEET_CHECKOUT);
  if (findCheckoutRow_(ss, periodCode, nickname)) return;

  var last = Math.max(sheet.getLastRow(), 3);
  var r = last + 1;
  if (r < 4) r = 4;

  sheet.getRange(r, 1).setNumberFormat('@').setValue(periodCode);
  sheet.getRange(r, 2).setValue(nickname);
  sheet.getRange(r, 3).setFormula(
    '=SUMIFS(\'' + SHEET_ORDER + '\'!$L:$L,\'' + SHEET_ORDER + '\'!C:C,A' + r + ',\'' + SHEET_ORDER + '\'!D:D,B' + r + ',\'' + SHEET_ORDER + '\'!E:E,"隱眼")'
  );
  sheet.getRange(r, 4).setFormula(
    '=SUMIFS(\'' + SHEET_ORDER + '\'!$L:$L,\'' + SHEET_ORDER + '\'!C:C,A' + r + ',\'' + SHEET_ORDER + '\'!D:D,B' + r + ',\'' + SHEET_ORDER + '\'!E:E,"保養品")'
  );
  sheet.getRange(r, 5).setValue(1);
  sheet.getRange(r, 6).setFormula('=IF(B' + r + '="","",ROUND((C' + r + '+D' + r + ')*IF(E' + r + '="",1,E' + r + '),0))');
  sheet.getRange(r, 7).setValue('');
  sheet.getRange(r, 8).setValue('未付');
  sheet.getRange(r, 9).setValue('未付款');
}

function findCheckoutRow_(ss, periodCode, nickname) {
  var sheet = ss.getSheetByName(SHEET_CHECKOUT);
  var last = sheet.getLastRow();
  if (last < 4) return null;
  var values = sheet.getRange(4, 1, last - 3, 12).getValues();
  for (var i = 0; i < values.length; i++) {
    if (periodKey_(values[i][0]) === periodCode && String(values[i][1] || '').trim() === nickname) {
      return {
        row: 4 + i,
        paid: values[i][8]
      };
    }
  }
  return null;
}

function readPeriods_(ss) {
  var sheet = ss.getSheetByName(SHEET_PERIOD);
  var last = sheet.getLastRow();
  var list = [];
  if (last < 2) return list;
  var values = sheet.getRange(2, 1, last - 1, 7).getValues();
  for (var i = 0; i < values.length; i++) {
    var code = periodKey_(values[i][0]);
    if (!code) continue;
    list.push({
      periodCode: code,
      title: String(values[i][1] || ''),
      status: String(values[i][2] || '').trim(),
      cutoff: formatDateOnly_(values[i][3]),
      pdfUrl: String(values[i][4] || '').trim(),
      promo: String(values[i][5] || '')
    });
  }
  return list;
}

function readCatalog_(ss, periodCode) {
  var sheet = ss.getSheetByName(SHEET_PRICE);
  var last = sheet.getLastRow();
  var list = [];
  if (last < 2) return list;
  var values = sheet.getRange(2, 1, last - 1, 6).getValues();
  for (var i = 0; i < values.length; i++) {
    if (periodKey_(values[i][0]) !== periodCode) continue;
    var code = String(values[i][2] || '').trim();
    if (!code) continue;
    list.push({
      periodCode: periodCode,
      category: String(values[i][1] || '').trim(),
      code: code,
      name: String(values[i][3] || ''),
      price: Number(values[i][4]) || 0,
      note: String(values[i][5] || '')
    });
  }
  return list;
}

function catalogMap_(list) {
  var map = {};
  for (var i = 0; i < list.length; i++) map[list[i].code] = list[i];
  return map;
}

function findPeriod_(list, code) {
  for (var i = 0; i < list.length; i++) {
    if (list[i].periodCode === code) return list[i];
  }
  return null;
}

function latestOpenPeriod_(list) {
  var open = [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].status === '開放中') open.push(list[i]);
  }
  if (!open.length) return null;
  open.sort(function (a, b) {
    if (a.periodCode === b.periodCode) return 0;
    return a.periodCode < b.periodCode ? 1 : -1;
  });
  return open[0];
}

function publicPeriod_(period) {
  return {
    periodCode: period.periodCode,
    title: period.title,
    status: period.status,
    cutoff: period.cutoff,
    pdfUrl: period.pdfUrl,
    pdfEmbedUrl: driveEmbedUrl_(period.pdfUrl),
    promo: period.promo
  };
}

function nextOrderId_(sheet) {
  var today = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd');
  var prefix = 'ORD-' + today + '-';
  var max = 0;
  var last = sheet.getLastRow();
  if (last >= 2) {
    var ids = sheet.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      var id = String(ids[i][0] || '');
      if (id.indexOf(prefix) !== 0) continue;
      var n = parseInt(id.slice(prefix.length), 10);
      if (n > max) max = n;
    }
  }
  var next = max + 1;
  var serial = next < 10 ? '00' + next : (next < 100 ? '0' + next : String(next));
  return prefix + serial;
}

function periodKey_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, TZ, 'yyyy-MM');
  }
  var s = String(value == null ? '' : value).trim();
  if (s.charAt(0) === "'") s = s.slice(1);
  return s;
}

function formatDateOnly_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, TZ, 'yyyy-MM-dd');
  }
  if (typeof value === 'number' && isFinite(value) && value > 20000 && value < 80000) {
    var ms = Date.UTC(1899, 11, 30) + Math.round(value) * 86400000;
    return Utilities.formatDate(new Date(ms), 'UTC', 'yyyy-MM-dd');
  }
  return String(value || '').trim();
}

function formatDateTime_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, TZ, 'yyyy-MM-dd HH:mm:ss');
  }
  return String(value || '').trim();
}

function formatReceived_(value) {
  if (value === true) return '已收貨';
  var s = String(value == null ? '' : value).trim();
  if (!s || s.toUpperCase() === 'FALSE' || s === '未收貨') return '未收貨';
  if (s.toUpperCase() === 'TRUE' || s === '已收貨') return '已收貨';
  return s;
}

function driveEmbedUrl_(url) {
  var m = String(url || '').match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (m) return 'https://drive.google.com/file/d/' + m[1] + '/preview';
  m = String(url || '').match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m ? 'https://drive.google.com/file/d/' + m[1] + '/preview' : '';
}

function getSpreadsheet_() {
  try {
    var active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) return active;
  } catch (err) {}
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

function getSpreadsheetFolder_(ss) {
  var file = DriveApp.getFileById(ss.getId());
  var parents = file.getParents();
  return parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
}

function output_(obj, callback) {
  var json = JSON.stringify(obj);
  if (callback && /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(callback))) {
    return ContentService.createTextOutput(String(callback) + '(' + json + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function escapeHtml_(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
