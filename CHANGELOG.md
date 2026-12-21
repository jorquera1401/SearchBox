# Changelog

## 1.3.0 — 2026-12-17

### Search
- **Recent tabs first.** With an empty query the palette lists tabs most-recently-used first, and the current tab last, so opening it and pressing Enter returns to the previous tab.
- **Typo- and accent-tolerant keywords.**
  - "githbu" finds GitHub, and "facturacion" finds "Facturación".
  - Multi-word queries match in any order.
- **Semantic search retuned on an offline evaluation** (`eval/`). Robust F1 went from 36.9 to 74.5 on held-out queries.
  - **Unrelated queries.** These no longer show a handful of wrong tabs.
  - **Generic tabs.** Tabs such as a social feed no longer top every search.
  - **Fewer than 12 tabs open.** The model only orders the keyword matches.
  - **Re-embedding.** Tabs are re-embedded once after the update, because the text format changed. The model is not downloaded again.

### Fixes
- **Keyboard on some sites.** Typing in the palette works on sites with keyboard shortcuts, such as GitHub, where keys were swallowed by the page. Closing the palette hands focus back to the page.
- **Welcome page.** It shows the right shortcut on Windows and Linux. Its script had been blocked by the extension's CSP.
- **Palette font.** The palette uses the system font on every site. A mistyped `:host` selector had dropped its style reset.

### Other
- **Ko-fi support link.** It appears on the welcome page and in the palette footer. Nothing loads from ko-fi.com until the link is clicked.
- **No remotely hosted code.** The ONNX Runtime and transformers.js code paths that could load code from a CDN or by URL are stripped at build time. They never ran, but the Web Store rejected the first 1.3.0 submission over them. The package now ships only the WebAssembly binary, about 16 MB smaller unpacked.
- **Build and security.**
  - Built with Node 26 LTS, vite 8 and @crxjs/vite-plugin 3.
  - npm audit findings went from 20 to 4 moderate (build-time only).
  - Same permissions as 1.2.0.

## 1.2.0
- Local semantic search with `multilingual-e5-small` running in an offscreen document, with Chrome's built-in AI as a fallback.
- AI on/off toggle and model download progress in the palette.
