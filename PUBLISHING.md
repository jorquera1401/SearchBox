# Guía de Publicación en Chrome Web Store

¡Tu extensión está lista! Sigue estos pasos para publicarla.

## 1. Preparación

- **Manifest**: Versión mayor que la publicada y descripción limpia. Para actualizar una extensión ya publicada, ver la Sección 8.
- **Privacidad**: `PRIVACY.md` está actualizado con la descarga del modelo.
- **Paquete**: Genera `dist.zip` desde cero antes de cada envío:

```bash
npm run build
rm -f dist.zip && cd dist && zip -rq ../dist.zip . -x ".vite/*" && cd ..
```

El `.zip` pesa unos **3.3 MB** (13 MB descomprimido). Casi todo es el binario WASM de ONNX Runtime, que debe viajar dentro de la extensión (ver Sección 7).

## 2. Cuenta de Desarrollador

1. Ve al [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/developer/dashboard).
2. Si es tu primera vez, deberás pagar una **tarifa única de registro de $5 USD**.

## 3. Subir el Paquete

1. Haz clic en el botón azul **"NUEVO ELEMENTO"** (New Item).
2. Arrastra y suelta el archivo `dist.zip`.

## 4. Ficha de la Tienda (Store Listing)

Completa los campos obligatorios:

- **Descripción**: Explica qué hace la extensión. Menciona que la búsqueda semántica corre **localmente en el dispositivo**, sin enviar tus pestañas a ningún servidor.
- **Categoría**: "Productividad" o "Herramientas de búsqueda".
- **Idioma**: Español (o el que prefieras como principal).
- **Icono**: Sube `store-assets/store-icon-128.png` (PNG de 128x128).
- **Tiles promocionales**: `store-assets/store-promo-small-440x280.png` y `store-promo-marquee-1400x560.png`.
- **Capturas de pantalla**: 1280x800px. Las de `store-assets/` ya muestran el toggle de IA y la barra de progreso de descarga.

Todo el arte de marca se regenera con `npm run assets` desde `scripts/generate-assets.mjs`. Vive fuera de `public/` a propósito: ese directorio se copia entero dentro de la extensión, y enviar tiles promocionales a cada usuario es peso muerto.

## 5. Privacidad (Privacy)

1. **Política de Privacidad**: Copia y pega el contenido completo de `PRIVACY.md`.
2. **Uso de Datos**: Marca que **NO** recolectas datos de usuario. Es cierto: los títulos y URLs nunca salen del dispositivo.
3. **Permisos**: Te pedirá justificación para cada uno.

| Permiso | Justificación |
|---|---|
| `tabs` | Needed to index and search through open tabs. |
| `scripting` | Needed to inject the search command palette (modal) into the current page. |
| `storage` | Needed to store the user's AI on/off preference and the locally computed tab embeddings. No personal data is stored. |
| `offscreen` | Needed to run the local embedding model in a single shared context. Without it the model would load once per open tab. |
| `host_permissions` (`<all_urls>`) | Required to ensure the command palette works on any URL the user visits. |

## 6. Revisión y Publicación

1. Haz clic en **"Enviar para revisión"** (Submit for Review).
2. Google revisará la extensión (suele tardar 1-2 días laborables).
3. ¡Recibirás un correo cuando esté publicada!

---

## 7. Nota sobre IA y código remoto

Este es el punto que más mira la revisión. Describe el funcionamiento con precisión:

- **Camino principal**: la extensión descarga, la primera vez que el usuario activa la IA, los **pesos de un modelo público de embeddings** (`Xenova/multilingual-e5-small`, ~129 MB) desde el CDN de HuggingFace. Esa descarga es idéntica para todos los usuarios y **no contiene ningún dato del usuario**. Los pesos quedan cacheados y toda la inferencia ocurre en el dispositivo.
- **Fallback**: si el modelo no puede cargarse, se usa la **Chrome Built-in AI API (`window.LanguageModel`)**, también on-device.

**Sobre la política de código remoto (Remote Hosted Code):** la extensión **no la incumple**. Lo que se descarga son ficheros de pesos `.onnx`, que son **datos**, no código ejecutable. Todo el código —incluido el runtime WASM de ONNX Runtime— viaja dentro del paquete y se ejecuta desde `chrome-extension://`. Por eso el `.zip` pesa 3.3 MB en lugar de unos pocos KB: empaquetar ese runtime es precisamente lo que mantiene la extensión conforme.

**Ojo: la revisión mira el código, no lo que se ejecuta.** La 1.3.0 fue rechazada (Blue Argon) por líneas de ONNX Runtime y transformers.js que nunca se ejecutaban: una URL de jsdelivr usada como valor por defecto y un `import()` por URL. El plugin `strip-remote-code` de `vite.config.ts` las elimina, y hace fallar el build si vuelven a aparecer. Antes de subir, `grep -c cdn.jsdelivr dist/assets/*.js` debe dar 0 en todos los archivos.

Si el revisor pregunta por la conexión de red, la respuesta corta es: *"One-time download of public model weights (data, not code) from the HuggingFace CDN. No user data is transmitted."*

---

## 8. Publicar una actualización

La tienda rechaza un paquete cuya versión no sea mayor que la publicada.

1. **Rama de release** desde `develop` (ver `CONTRIBUTING.md`):
   ```bash
   git switch develop && git pull && git switch -c release/X.Y.Z
   ```
2. **Subir la versión** en los tres lugares: `npm version X.Y.Z --no-git-tag-version` cambia `package.json` y `package-lock.json`, y `manifest.json` se edita a mano. Anotar los cambios en `CHANGELOG.md`.
3. **Compilar y empaquetar** con la versión de Node del proyecto:
   ```bash
   nvm use && npm ci && npm test && npm run typecheck
   npm run build
   rm -f dist.zip && cd dist && zip -rq ../dist.zip . -x ".vite/*" && cd ..
   ```
   Cargar `dist/` descomprimido en `chrome://extensions` y probarlo antes de subirlo.
4. **En el Developer Dashboard**, abrir el elemento ya publicado (no "Nuevo elemento"):
   - En **Paquete** (*Package*), elegir **Subir paquete nuevo** (*Upload new package*) y subir `dist.zip`.
   - Si cambió el texto de la ficha, actualizar la **Ficha de la tienda** (*Store listing*) con `store-assets/store-description-es.md` y, para el inglés, `store-description-en.md`.
   - Si no cambiaron los permisos, la sección de privacidad no necesita cambios.
   - Hacer clic en **Enviar para revisión** (*Submit for review*).
5. **Cerrar la release**:
   - Mergear el PR de `release/X.Y.Z` a `master`.
   - Crear el tag `vX.Y.Z` sobre `master`.
   - Volver a mergear `master` en `develop`, para que el cambio de versión también quede ahí.
