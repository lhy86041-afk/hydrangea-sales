# tools/ocr-build — 重新打包识别引擎

`assets/vendor/ocr/ocr.bundle.js`（10.6MB）是下面这个入口用 esbuild 打出来的 IIFE，
里面只有 `@gutenye/ocr-browser` 和 `onnxruntime-web`，模型与字库由 `assets/js/ocr.js` 单独下载。

## 重打包

```powershell
# 在任意临时目录
npm i @gutenye/ocr-browser@1.4.9 onnxruntime-web@1.17.3 esbuild
# 把本目录的 entry.mjs / build.mjs 复制过去，保持相对路径 build/entry.mjs
node build.mjs
# 产物覆盖仓库里的 assets/vendor/ocr/ocr.bundle.js
```

注意：

- `ort.env.wasm.wasmPaths` 必须是 `assets/vendor/ort/`，和仓库里的 wasm 位置一致。
- 换版本后要同步改 `assets/js/ocr.js` 里 `ASSETS` 的 `size`，否则缓存完整性校验（下不完整会重下）会一直判定文件不对。
- 打包产物不要手动改，改了下次重打包会丢。
