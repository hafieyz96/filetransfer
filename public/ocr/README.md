# Fail OCR (PaddleOCR, Apache-2.0)

Dimuat turun oleh telefon untuk baca tulisan pada gambar session (label boleh muncul bila-bila). Jangan edit dengan tangan.

| Fail | Sumber |
|---|---|
| `paddle.js` | `@paddleocr/paddleocr-js` 0.4.2, digabung dengan esbuild |
| `assets/worker-entry-*.js` | `@paddleocr/paddleocr-js` 0.4.2 (`dist/assets`) |
| `ort/*` | `onnxruntime-web` 1.24.3 (mesti sama versi dengan worker), MIT |
| `models/*.tar` | https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/ |

Bina semula `paddle.js` (`entry.mjs`: `export { PaddleOCR } from '@paddleocr/paddleocr-js';`, `stub.mjs`: `export default {};`):

```bash
esbuild entry.mjs --bundle --format=esm --platform=browser --minify --legal-comments=eof --outfile=paddle.js \
  --external:fs --external:path --external:crypto --alias:@techstark/opencv-js=./stub.mjs --alias:onnxruntime-web=./stub.mjs
```
