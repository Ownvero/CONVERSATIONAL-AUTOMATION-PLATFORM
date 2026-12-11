// Keep PDF parsing off the request thread. Accept byte arrays only. No
// passwords, scripts, external links, fonts, URLs, form or image rendering.
import { workerData, parentPort } from 'node:worker_threads'
import { PDFParse } from 'pdf-parse'

let parser
try {
  parser = new PDFParse({
    data: workerData,
    verbosity: 0,
    disableFontFace: true,
    useWorkerFetch: false,
    useSystemFonts: false,
    useWasm: false,
    isEvalSupported: false,
    enableXfa: false,
    disableRange: true,
    disableStream: true,
    disableAutoFetch: true,
    maxImageSize: 0,
    stopAtErrors: true,
  })
  const result = await parser.getText({ first: 100, pageJoiner: '\n', parseHyperlinks: false })
  if (result.total > 100 || result.text.length > 250000) parentPort.postMessage({ sizeError: true })
  else parentPort.postMessage({ text: result.text })
} catch {
  parentPort.postMessage({})
} finally {
  await parser?.destroy().catch(() => {})
}
