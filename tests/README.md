# tests — 回归脚本

都是 Node + playwright-core 驱动本机 Edge 的脚本，跑之前先起一个静态服务器：

```powershell
cd <仓库根目录>
python -m http.server 8765
```

然后另开一个窗口：

```powershell
npm i -D playwright-core          # 只需要一次
node tests/parse-cases.js         # 送货单解析的 4 个构造用例（不需要下载引擎，最快）
node tests/delivery-rows.js       # 真图逐行基准：图一 11 行 50 扎、图二 2 行 22 扎
node tests/declared-total.js      # 识别合计 vs 送货单底部「数量：X扎」
```

说明：

- `delivery-rows.js` 里写死了两张基准送货单的本地路径（`ONLY=<图片路径>` 可只跑一张，`DBG=1` 打印左右两列的识别文本），换机器要改路径。
- 三个脚本都会先 `sessionStorage.setItem('hs-entered','1')`，否则 `board.html` 会按入口规则跳回封面。
- 改过 `assets/js/ocr.js` 的送货单解析后，至少跑 `parse-cases.js` + `delivery-rows.js`；改过 `parse.js` 的颜色词/色系后，跑一遍页面上的「四个色系合计 = 总合计」自检即可。
