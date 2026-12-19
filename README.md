# 绣球花材 · 销量总览

一个纯静态的「销售统计截图 → 数据总账」网页。手机上打开，把各账号的「销售统计」截图传进去，页面自动识别每一行的**颜色 + 等级 + 数量**，按账号、按颜色、按色系汇总成一份总账，用来判断库存花材够不够。

无需服务器、无需登录、数据不上传：识别在你的浏览器里完成，结果只存在本机浏览器缓存。

## 页面结构

```
index.html            封面页：花艺静物背景 + 花瓣光斑 + 落英粒子 + 标题 + 「查看销售总览」按钮
board.html            数据页：上传截图 → 识别 → 汇总看板
assets/css/base.css   全局变量与通用样式
assets/css/landing.css 封面样式
assets/css/board.css  数据页样式
assets/js/cosmos.js   封面粒子/星座/流星动效（可关，自动降级）
assets/js/parse.js    颜色/等级词表与汇总计算
assets/js/ocr.js      截图识别流程（裁列 → 检测 → 逐行读数）
assets/js/demo-data.js 示例数据
assets/js/board.js    数据页交互与渲染
assets/vendor/ocr/    识别引擎与模型（PP-OCRv4，约 35MB，仅首次加载）
```

## 怎么用

1. 打开 `board.html`（首页点按钮进入）。
2. 依次选择 4 个账号的销售统计截图；槽位里的账号名可以改名。
3. 点「开始识别」。首次会下载约 35MB 的识别引擎，慢一次，之后走浏览器缓存。
4. 识别完自动跳到「分账号明细」。这块是上下两块固定框：上面是原图，下面是可改的明细表，两边都在自己的框里滚动、且始终同屏。表格的行序和原图完全一致，**滚表格时原图会跟着滑到同一行，并在图上用粉色色带标出那一行**；点任意格子也会跳过去。
5. 接着是汇总：
   - **总销量 + 四个色系**：蓝色 / 粉色 / 杂色 / 白色各卖多少扎（浅蓝深蓝海蓝天蓝归蓝色；浅粉深粉海粉天粉归粉色；浅紫、紫、海蓝紫、海粉紫归杂色）；
   - **总榜 · 按颜色**：按 13 色词库聚合、按销量从高到低排，点颜色那一行展开这个颜色的 A / B / C 各卖多少。
6. 个别数字识别不准时，表格里那一格会**标黄**，点进去改成正确数字，总额和汇总立即重算。
7. 「导出 CSV」可下载明细 + 汇总 + 色系合计，方便发微信或进 Excel。识别完成后上传区会自动收成一行，要换图点「重新上传」。

## 本地预览

识别引擎通过 `fetch` 加载 wasm 和模型，用 `file://` 直接双击打开会被浏览器跨域拦住，需要起一个本地静态服务器：

```bash
python -m http.server 8765
# 然后访问 http://127.0.0.1:8765/index.html
```

## 部署到 GitHub Pages

仓库根目录就是站点根目录，`index.html` 已就位，`.nojekyll` 已添加（避免 Jekyll 处理静态路径）。

```bash
git init
git add .
git commit -m "绣球花材销售看板"
git branch -M main
git remote add origin https://github.com/<用户名>/<仓库名>.git
git push -u origin main
```

推送后在仓库 **Settings → Pages** 里把 Source 设为 `Deploy from a branch` / `main` / `/ (root)`，等 1 分钟左右，访问：

```
https://<用户名>.github.io/<仓库名>/
```

手机浏览器（Safari / Chrome / 微信内置浏览器 / 夸克等）都可直接打开，建议「添加到主屏幕」当小组件用。

## 想改的地方

- **封面文案**：`index.html` 里的 `hero__eyebrow`、`hero__title`、`hero__sub`、按钮文字 `cta__label`。
- **封面背景**：`assets/css/landing.css` 顶部的 `.nebula--a/b/c` 渐变色，或把 `index.html` 的 `<canvas id="cosmos">` 换成一张图片。
- **颜色词表**：`assets/js/parse.js` 里的 `COLORS`，当前是官方 13 色：浅粉色 / 深粉色 / 海粉色 / 天粉色 / 海粉紫 / 浅蓝色 / 深蓝色 / 海蓝色 / 天蓝色 / 海蓝紫 / 浅紫色 / 紫色 / 白色，等级只有 A / B / C。识别结果必须落进这 39 种组合，落不进来的会标成「未识别」让你手选——要加新颜色，在这里加词即可。
