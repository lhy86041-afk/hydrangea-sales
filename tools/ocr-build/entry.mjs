import Ocr from "@gutenye/ocr-browser";
import * as ort from "onnxruntime-web";

ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = true;
ort.env.wasm.wasmPaths = "assets/vendor/ort/";
ort.env.logLevel = "error";

window.PPOcr = { Ocr, ort };
