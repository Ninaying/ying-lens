# 隱形眼鏡團購

這是給朋友從 LINE 打開的靜態下單頁，搭配 Google 試算表「隱眼團購管理表」使用。

- 前台：GitHub Pages（本倉庫根目錄的 HTML / CSS / JS）
- 後台：`apps-script/Code.gs`
- 本期 DM 圖：`dm/2026-12/`

完整設定步驟請看 [SETUP.md](SETUP.md)。

## 你現在可以先看什麼

1. 把這個分支合併進 `main` 之後，到 GitHub 開啟 Pages：`Settings → Pages → Branch: main / root`。
2. 打開網站時若 `config.js` 裡的 `APPS_SCRIPT_URL` 還是空白，會進入預覽模式，仍可看到 2026-12 的真實 DM 圖與價目。
3. 指定期別：`?p=2026-12`。沒有 `?p=` 時，會開啟最新一筆「開放中」的期數。

## 隱私

- 頁面已設定 `noindex, nofollow`，`robots.txt` 也禁止搜尋引擎收錄。
- 倉庫裡不會存放任何訂單或個人資料。
- 查詢功能只顯示該暱稱自己的品項、小計、付款與取貨狀態，不會顯示瑩MEMO 或折數。
