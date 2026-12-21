// Generates eval/dataset.json (node eval/generate-dataset.cjs eval/dataset.json) from keyed tab definitions so labels never
// reference numeric ids by hand.
const fs = require('fs');

const T = [
  // --- Dev ---
  ['gh_pr', 'Add relative relevance cutoff for semantic ranking by migueljorquera · Pull Request #42 · migueljorquera/tab-wind-command', 'https://github.com/migueljorquera/tab-wind-command/pull/42/files'],
  ['gh_issue', "Palette doesn't open on PDF viewer pages · Issue #37 · migueljorquera/tab-wind-command", 'https://github.com/migueljorquera/tab-wind-command/issues/37'],
  ['gh_tjs', 'GitHub - huggingface/transformers.js: State-of-the-art Machine Learning for the web. Run 🤗 Transformers directly in your browser, with no need for a server!', 'https://github.com/huggingface/transformers.js'],
  ['gh_actions', 'Fix: Regenerate package-lock.json to actually satisfy npm ci · migueljorquera/tab-wind-command@8ea0755', 'https://github.com/migueljorquera/tab-wind-command/actions/runs/12458963321/job/34776120458'],
  ['so_debounce', 'javascript - How to use debounce with React hooks? - Stack Overflow', 'https://stackoverflow.com/questions/54666401/how-to-use-throttle-or-debounce-with-react-hook'],
  ['so_mv3', 'google chrome extension - Manifest V3 service worker becomes inactive after 30 seconds - Stack Overflow', 'https://stackoverflow.com/questions/66618136/persistent-service-worker-in-chrome-extension'],
  ['so_es', '¿Cómo convertir un string a número en JavaScript? - Stack Overflow en español', 'https://es.stackoverflow.com/questions/1173/como-convertir-un-string-a-numero-en-javascript'],
  ['mdn_reduce', 'Array.prototype.reduce() - JavaScript | MDN', 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/reduce'],
  ['react_useeffect', 'useEffect – React', 'https://react.dev/reference/react/useEffect'],
  ['react_hooks', 'Built-in React Hooks – React', 'https://react.dev/reference/react/hooks'],
  ['npm_vitest', 'vitest - npm', 'https://www.npmjs.com/package/vitest'],
  ['npm_hf', '@huggingface/transformers - npm', 'https://www.npmjs.com/package/@huggingface/transformers'],
  ['vercel', 'Dashboard', 'https://vercel.com/miguel-jorqueras-projects'],
  ['localhost', 'Vite + React + TS', 'http://localhost:5173/'],
  ['chrome_offscreen', 'chrome.offscreen  |  API  |  Chrome for Developers', 'https://developer.chrome.com/docs/extensions/reference/api/offscreen'],
  ['chrome_mv3', 'Migrate to Manifest V3  |  Chrome Extensions  |  Chrome for Developers', 'https://developer.chrome.com/docs/extensions/develop/migrate'],
  ['hf_e5', 'intfloat/multilingual-e5-small · Hugging Face', 'https://huggingface.co/intfloat/multilingual-e5-small'],
  ['tjs_docs', 'Transformers.js', 'https://huggingface.co/docs/transformers.js/index'],
  ['cws', 'Chrome Web Store - Developer Dashboard', 'https://chrome.google.com/webstore/devconsole/g04538127355411835577/items'],
  // --- Work / docs ---
  ['notion_roadmap', 'Roadmap Q1 2027', 'https://www.notion.so/andesdigital/Roadmap-Q1-2027-8f3a1c2e9b7d4e0fa1b2c3d4e5f60718'],
  ['notion_sprint', 'Notas de reunión – Sprint 14', 'https://www.notion.so/andesdigital/Notas-de-reuni-n-Sprint-14-2b9e7d1f0a3c4b5d8e6f7a8b9c0d1e2f'],
  ['sheets_fact', 'Facturación 2026 - Google Sheets', 'https://docs.google.com/spreadsheets/d/1qZx8Lw3Rk9vT2mN5pB7cH4jF6gD0sA1eYuIo/edit#gid=0'],
  ['sheets_presu', 'Presupuesto mensual hogar - Google Sheets', 'https://docs.google.com/spreadsheets/d/1Hn4Pq7Vw2Xc9Lk3Jm8Rt5Ys6Uz0Ab1CdEfGh/edit#gid=1843920571'],
  ['docs_untitled', 'Untitled document - Google Docs', 'https://docs.google.com/document/d/1Fv7Kp2Lq9Wx4Zm8Nt3Rb6Yc5Hd0Sj1GaQwEr/edit'],
  ['docs_propuesta', 'Propuesta técnica - Andes Retail - Google Docs', 'https://docs.google.com/document/d/1Ty6Ru3Ei8Wo2Pq5As9Df4Gh7Jk0Lz1XcVbNm/edit?tab=t.0'],
  ['jira', '[TWC-128] Semantic search returns stale results after model switch - Jira', 'https://andesdigital.atlassian.net/browse/TWC-128'],
  ['linear', 'ENG-412 Migrar autenticación a OAuth 2.0', 'https://linear.app/andesdigital/issue/ENG-412/migrar-autenticacion-a-oauth-20'],
  ['gmail', 'Inbox (12) - miguel.jorquera@gmail.com - Gmail', 'https://mail.google.com/mail/u/0/#inbox'],
  ['gmail_invoice', 'Your DigitalOcean invoice for November 2026 - miguel.jorquera@gmail.com - Gmail', 'https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJWDsKmPRnBvLhTqZcwXlJgZb'],
  ['outlook', 'Inbox (3)', 'https://outlook.office.com/mail/inbox'],
  ['calendar', 'Google Calendar - Week of December 13, 2026', 'https://calendar.google.com/calendar/u/0/r/week/2026/12/16'],
  ['slack', 'dev-backend (Channel) - Andes Digital - Slack', 'https://app.slack.com/client/T03KQ8Z2M/C05R1VJ7N4P'],
  ['stripe', 'Invoices – Stripe', 'https://dashboard.stripe.com/invoices'],
  ['sii', 'Boletas de honorarios electrónicas - SII', 'https://zeus.sii.cl/cvc_cgi/bte/bte_indiv_cons2'],
  // --- Shopping ---
  ['ml_rastar_ferrari', 'Auto A Escala 1:18 Rastar Ferrari Sf90 Stradale Rojo | MercadoLibre', 'https://articulo.mercadolibre.cl/MLC-1498732651-auto-a-escala-118-rastar-ferrari-sf90-stradale-rojo-_JM'],
  ['ml_rastar_mercedes', 'Rastar Escala 1:18 Mercedes-AMG F1 W11 Lewis Hamilton #44 | MercadoLibre', 'https://articulo.mercadolibre.cl/MLC-2217465093-rastar-escala-118-mercedes-amg-f1-w11-lewis-hamilton-44-_JM'],
  ['fala_rastar_lambo', 'RASTAR Escala 1:18 Lamborghini Aventador SVJ Verde - Falabella.com', 'https://www.falabella.com/falabella-cl/product/17045821/RASTAR-Escala-1-18-Lamborghini-Aventador-SVJ-Verde/17045821'],
  ['amz_bburago', 'Bburago 1:18 Red Bull Racing RB19 Max Verstappen Diecast Model Car : Amazon.com: Toys & Games', 'https://www.amazon.com/Bburago-Red-Bull-Verstappen-Diecast/dp/B0C7KQ4ZJ2'],
  ['amz_keyboard', 'Amazon.com: Logitech MX Keys S Wireless Keyboard, Low Profile, Backlit : Electronics', 'https://www.amazon.com/Logitech-Wireless-Keyboard-Backlit-Bluetooth/dp/B0BKW3LB2B'],
  ['ml_zapatillas', 'Zapatillas Running Hombre Adidas Ultraboost Light | MercadoLibre', 'https://articulo.mercadolibre.cl/MLC-1876543210-zapatillas-running-hombre-adidas-ultraboost-light-_JM'],
  ['fala_tv', 'Smart TV Samsung 55" Crystal UHD 4K DU7000 - Falabella.com', 'https://www.falabella.com/falabella-cl/product/129384756/Smart-TV-Samsung-55-Crystal-UHD-4K-DU7000/129384757'],
  ['ml_cart', 'Carrito de compras | Mercado Libre', 'https://www.mercadolibre.cl/gz/cart/v2'],
  ['correos', 'Seguimiento de envíos | Correos de Chile', 'https://www.correos.cl/seguimiento-en-linea?codigos=LP048392117CL'],
  // --- News ---
  ['bbc', 'Qué es la computación cuántica y por qué Google dice haber logrado un avance histórico - BBC News Mundo', 'https://www.bbc.com/mundo/articles/c4gx8z1y2v3o'],
  ['latercera', 'Metro de Santiago confirma fecha de apertura de la Línea 7 - La Tercera', 'https://www.latercera.com/nacional/noticia/metro-de-santiago-confirma-fecha-de-apertura-de-la-linea-7/ZQ4MXK2TLRB5VJ3/'],
  ['elpais', 'La inteligencia artificial ya escribe la mitad del código en las grandes tecnológicas | Tecnología | EL PAÍS', 'https://elpais.com/tecnologia/2026-12-14/la-inteligencia-artificial-ya-escribe-la-mitad-del-codigo-en-las-grandes-tecnologicas.html'],
  ['hn', 'Hacker News', 'https://news.ycombinator.com/'],
  ['hn_item', 'Show HN: Local-first semantic search for your browser tabs | Hacker News', 'https://news.ycombinator.com/item?id=42381274'],
  ['verge', 'Chrome is getting Gemini Nano-powered features for everyone | The Verge', 'https://www.theverge.com/2026/12/10/24318862/google-chrome-gemini-nano-on-device-ai-features'],
  // --- Video / music ---
  ['yt_pan', '(2) Pan amasado chileno, receta de la abuela - YouTube', 'https://www.youtube.com/watch?v=Qm3pX7vL2dE'],
  ['yt_vite', 'Vite in 100 Seconds - YouTube', 'https://www.youtube.com/watch?v=KCrXgy8qtjM'],
  ['yt_lofi', 'lofi hip hop radio 📚 beats to relax/study to - YouTube', 'https://www.youtube.com/watch?v=jfKfPfyJRdk'],
  ['yt_f1', 'Race Highlights | 2026 Abu Dhabi Grand Prix - YouTube', 'https://www.youtube.com/watch?v=Zr8kT4wQx1M&t=42s'],
  ['spotify', 'Rock Chileno Esencial | Spotify Playlist', 'https://open.spotify.com/playlist/37i9dQZF1DX7Hk3BeLGmVx'],
  ['netflix', 'Netflix', 'https://www.netflix.com/watch/81708104?trackId=255824129'],
  // --- Hobbies ---
  ['f1_race', 'Abu Dhabi Grand Prix 2026 - F1 Race', 'https://www.formula1.com/en/racing/2026/abu-dhabi'],
  ['f1_standings', '2026 DRIVER STANDINGS', 'https://www.formula1.com/en/results/2026/drivers'],
  ['f1_as', 'Gran Premio de São Paulo 2026: horarios y dónde ver la carrera de F1 | AS Chile', 'https://chile.as.com/motor/gran-premio-de-sao-paulo-2026-horarios-y-donde-ver-la-carrera-de-f1-n/'],
  ['senna', 'Ayrton Senna - Wikipedia, la enciclopedia libre', 'https://es.wikipedia.org/wiki/Ayrton_Senna'],
  ['recipe', 'Pastel de choclo: receta tradicional chilena paso a paso | Recetas Nestlé', 'https://www.recetasnestle.cl/recetas/pastel-de-choclo'],
  ['football_espn', 'Colo-Colo vs. Universidad de Chile - Resumen y goles - ESPN', 'https://www.espn.cl/futbol/partido/_/juegoId/712345/universidad-de-chile-colo-colo'],
  ['colocolo', 'Colo-Colo | Sitio Oficial', 'https://www.colocolo.cl/'],
  ['anfp', 'Tabla de posiciones - Liga de Primera 2026 - ANFP', 'https://www.anfp.cl/tabla-de-posiciones/liga-de-primera'],
  ['strava', 'Morning Run | Run | Strava', 'https://www.strava.com/activities/16234587912'],
  ['garmin', 'Garmin Connect', 'https://connect.garmin.com/modern/'],
  ['runners', "Plan de entrenamiento para correr 10K en 8 semanas | Runner's World", 'https://www.runnersworld.com/es/entrenamiento/a62817345/plan-10k-8-semanas/'],
  // --- Personal ---
  ['bank', 'Banco de Chile | Mi Banco', 'https://portalpersonas.bancochile.cl/mibancochile/inicio'],
  ['latam', 'Vuelos de Santiago a Buenos Aires | LATAM Airlines', 'https://www.latamairlines.com/cl/es/ofertas-vuelos?origin=SCL&outbound=2027-01-15T12%3A00%3A00.000Z&destination=EZE&inbound=2027-01-22T12%3A00%3A00.000Z&adt=2&cabin=Economy'],
  ['booking', 'Hotel Palermo Soho Suites, Buenos Aires – Updated 2027 Prices | Booking.com', 'https://www.booking.com/hotel/ar/palermo-soho-suites.html?checkin=2027-01-15&checkout=2027-01-22&group_adults=2'],
  ['maps', 'Providencia, Santiago to Aeropuerto Internacional Arturo Merino Benítez - Google Maps', 'https://www.google.com/maps/dir/Providencia,+Santiago/Aeropuerto+Internacional+Arturo+Merino+Ben%C3%ADtez/@-33.41,-70.72,12z'],
  ['meteored', 'Pronóstico del tiempo para Santiago de Chile - Meteored', 'https://www.meteored.cl/tiempo-en_Santiago+de+Chile-America+Sur-Chile-Region+Metropolitana-SCEL-1-18578.html'],
  ['weather_ba', 'Buenos Aires, Argentina 10-Day Weather Forecast | Weather.com', 'https://weather.com/weather/tenday/l/Buenos+Aires+Argentina'],
  ['linkedin_jorge', 'Jorge Constanzo | LinkedIn', 'https://www.linkedin.com/in/jorge-constanzo-4b7a21153/'],
  ['linkedin_feed', '(5) Feed | LinkedIn', 'https://www.linkedin.com/feed/'],
  ['claude', 'Debugging ONNX runtime wasm paths - Claude', 'https://claude.ai/chat/7c1e9f2a-4b3d-4e8a-9f61-2d5c8b7a0e13'],
  ['chatgpt', 'ChatGPT', 'https://chatgpt.com/c/6758a1f2-93c4-8007-b1de-4f2a9c6e5d10'],
  ['whatsapp', '(4) WhatsApp', 'https://web.whatsapp.com/'],
  ['translate', 'Google Traductor', 'https://translate.google.com/?sl=en&tl=es&text=deployment&op=translate'],
  ['drive', 'My Drive - Google Drive', 'https://drive.google.com/drive/my-drive'],
  ['platzi', 'Curso de TypeScript desde cero - Platzi', 'https://platzi.com/cursos/typescript/'],
  ['figma', 'Untitled – Figma', 'https://www.figma.com/design/Xb7KpQ2rLm9Tz4Wc/Untitled?node-id=0-1'],
];

const ID = {};
const tabs = T.map(([key, title, url], i) => {
  if (ID[key]) throw new Error('dup key ' + key);
  ID[key] = i + 1;
  return { id: i + 1, title, url };
});

// Groups, to keep repeated labels consistent.
const G = {
  github: 'gh_pr gh_issue gh_tjs gh_actions',
  so: 'so_debounce so_mv3 so_es',
  react: 'react_useeffect react_hooks',
  npm: 'npm_vitest npm_hf',
  chromedocs: 'chrome_offscreen chrome_mv3',
  hf: 'hf_e5 tjs_docs gh_tjs npm_hf',
  notion: 'notion_roadmap notion_sprint',
  sheets: 'sheets_fact sheets_presu',
  gdocs: 'docs_untitled docs_propuesta',
  gmails: 'gmail gmail_invoice',
  invoices: 'sheets_fact stripe gmail_invoice',
  rastar: 'ml_rastar_ferrari ml_rastar_mercedes fala_rastar_lambo',
  ml: 'ml_rastar_ferrari ml_rastar_mercedes ml_zapatillas ml_cart',
  fala: 'fala_rastar_lambo fala_tv',
  amz: 'amz_bburago amz_keyboard',
  shop: 'ml_rastar_ferrari ml_rastar_mercedes fala_rastar_lambo amz_bburago amz_keyboard ml_zapatillas fala_tv ml_cart',
  news: 'bbc latercera elpais hn verge',
  yt: 'yt_pan yt_vite yt_lofi yt_f1',
  f1: 'f1_race f1_standings f1_as',
  football: 'football_espn colocolo anfp',
  running: 'strava garmin runners',
  linkedin: 'linkedin_jorge linkedin_feed',
  weather: 'meteored weather_ba',
  devcore: 'gh_pr gh_issue gh_tjs gh_actions so_debounce so_mv3 so_es mdn_reduce react_useeffect react_hooks npm_vitest npm_hf vercel localhost chrome_offscreen chrome_mv3 hf_e5 tjs_docs cws',
};

function ids(spec) {
  const out = [];
  for (const tok of spec.split(/\s+/).filter(Boolean)) {
    if (G[tok]) out.push(...ids(G[tok]));
    else if (ID[tok]) out.push(ID[tok]);
    else throw new Error('unknown key ' + tok);
  }
  return [...new Set(out)];
}

// [query, expected, acceptable, note?]
const Q = {
  concept: [
    ['código', 'github so', 'mdn_reduce react npm localhost chromedocs tjs_docs hf_e5 vercel cws jira linear slack yt_vite claude chatgpt platzi elpais hn_item', 'repos and Q&A are where code lives; docs/tools only acceptable; elpais has the literal word but is a news article'],
    ['videos', 'yt', 'netflix', 'netflix plays video but title is just "Netflix"; acceptable'],
    ['noticias', 'news', 'hn_item f1_as football_espn', 'HN front page is news, a single Show HN item is borderline'],
    ['compras', 'shop', 'latam booking correos', 'flight/hotel are purchases but not shopping; package tracking is post-purchase'],
    ['recetas', 'recipe yt_pan', ''],
    ['música', 'spotify yt_lofi', ''],
    ['correo', 'gmails outlook', 'correos', '"Correos de Chile" is postal mail, literal substring match but wrong sense'],
    ['news', 'news', 'hn_item f1_as football_espn'],
    ['shopping', 'shop', 'latam booking correos'],
    ['viajes', 'latam booking', 'maps weather_ba', 'directions to the airport and destination weather are trip-adjacent'],
    ['finanzas', 'bank sheets_presu', 'invoices sii'],
    ['deportes', 'football f1 yt_f1', 'running senna ml_zapatillas'],
    ['redes sociales', 'linkedin', 'whatsapp'],
    ['mensajes', 'whatsapp slack', 'gmails outlook'],
    ['bugs', 'jira gh_issue', 'linear claude so_mv3 gh_actions', 'linear ticket is a migration, not a bug'],
    ['tickets', 'jira linear gh_issue', 'latam', 'flight tickets are the other sense of the word'],
    ['documentación', 'mdn_reduce react chromedocs tjs_docs', 'npm hf_e5 gh_tjs gdocs notion'],
    ['inteligencia artificial', 'claude chatgpt hf_e5 tjs_docs gh_tjs elpais verge', 'npm_hf jira gh_pr hn_item'],
    ['películas', 'netflix', '', 'only the domain says it is Netflix'],
    ['ejercicio', 'running', 'ml_zapatillas'],
    ['maquetas', 'rastar amz_bburago', '', 'scale models; the word never appears in titles'],
  ],
  crosslingual: [
    ['facturas', 'invoices', 'sii', 'Stripe "Invoices" and DigitalOcean invoice email are English; SII boletas are the Chilean freelancer equivalent'],
    ['invoice', 'invoices', 'sii'],
    ['weather', 'weather', ''],
    ['clima', 'weather', ''],
    ['carrera', 'f1_race yt_f1 f1_as', 'f1_standings running', '"carrera" also means a running race'],
    ['flights', 'latam', 'booking maps'],
    ['alojamiento', 'booking', 'latam'],
    ['teclado', 'amz_keyboard', ''],
    ['shoes', 'ml_zapatillas', ''],
    ['budget', 'sheets_presu', 'sheets_fact bank'],
    ['billing', 'invoices', 'sii'],
    ['meeting notes', 'notion_sprint', 'calendar notion_roadmap'],
    ['calendario', 'calendar', ''],
    ['clasificación de pilotos', 'f1_standings', 'f1_race yt_f1 f1_as', 'ANFP standings are football, not drivers'],
    ['football', 'football', ''],
    ['bread recipe', 'yt_pan', 'recipe'],
    ['convert string to integer', 'so_es', ''],
    ['translator', 'translate', ''],
    ['quantum computing', 'bbc', ''],
    ['migrate authentication', 'linear', 'chrome_mv3', 'chrome_mv3 shares "migrate" but not auth'],
  ],
  entity: [
    ['jorge', 'linkedin_jorge', '', '"miguel.jorquera" in Gmail titles shares the "jor" prefix only'],
    ['notion', 'notion', '', 'titles carry no "Notion"; only the domain does'],
    ['colo colo', 'colocolo football_espn', 'anfp'],
    ['rastar', 'rastar', 'amz_bburago', 'Bburago is a competing scale-model brand'],
    ['ferrari', 'ml_rastar_ferrari', ''],
    ['hamilton', 'ml_rastar_mercedes', 'f1_standings'],
    ['verstappen', 'amz_bburago', 'f1_standings f1_race yt_f1'],
    ['senna', 'senna', ''],
    ['github', 'github', ''],
    ['mercadolibre', 'ml', '', 'cart title spells it "Mercado Libre"'],
    ['falabella', 'fala', ''],
    ['latam', 'latam', ''],
    ['hugging face', 'hf', '', 'npm @huggingface and the GitHub huggingface/ repo count'],
    ['universidad de chile', 'football_espn', 'anfp colocolo', 'Banco de Chile shares "de Chile" but is unrelated'],
    ['andes retail', 'docs_propuesta', '', 'Slack "Andes Digital" is the employer, not the client'],
    ['openai', 'chatgpt', 'claude'],
    ['abu dhabi', 'f1_race yt_f1', ''],
    ['buenos aires', 'latam booking weather_ba', ''],
    ['f1', 'f1 yt_f1', 'ml_rastar_mercedes amz_bburago senna', 'toy F1 cars literally say F1 but the user wants racing'],
    ['digitalocean', 'gmail_invoice', ''],
  ],
  literal: [
    ['react hooks', 'react_hooks so_debounce', 'react_useeffect'],
    ['pull request', 'gh_pr', ''],
    ['pan amasado', 'yt_pan', ''],
    ['pastel de choclo', 'recipe', ''],
    ['manifest v3', 'so_mv3 chrome_mv3', ''],
    ['service worker', 'so_mv3', ''],
    ['tabla de posiciones', 'anfp', 'f1_standings'],
    ['pronóstico', 'meteored', 'weather_ba'],
    ['facturación', 'sheets_fact', 'stripe gmail_invoice sii'],
    ['notas de reunión', 'notion_sprint', ''],
    ['google sheets', 'sheets', 'drive'],
    ['google docs', 'gdocs', 'drive'],
    ['untitled', 'docs_untitled figma', ''],
    ['stack overflow', 'so', ''],
    ['useeffect', 'react_useeffect', 'react_hooks'],
    ['plan de entrenamiento', 'runners', ''],
    ['computación cuántica', 'bbc', ''],
    ['race highlights', 'yt_f1', 'f1_race'],
    ['boletas de honorarios', 'sii', ''],
    ['offscreen', 'chrome_offscreen', ''],
  ],
  typo: [
    ['githbu', 'github', ''],
    ['notoin', 'notion', ''],
    ['recta', 'react localhost so_debounce', '', 'every tab with "React" in the title'],
    ['spotfy', 'spotify', ''],
    ['youtbe', 'yt', ''],
    ['mercadolirbe', 'ml', ''],
    ['linkedn', 'linkedin', ''],
    ['facturasion', 'sheets_fact', 'stripe gmail_invoice sii'],
    ['ratsar', 'rastar', 'amz_bburago'],
    ['calnedar', 'calendar', ''],
    ['whastapp', 'whatsapp', ''],
    ['pronóstcio', 'meteored', 'weather_ba'],
    ['vercell', 'vercel', ''],
    ['netflx', 'netflix', ''],
    ['hugginface', 'hf', ''],
    ['colo cola', 'colocolo football_espn', 'anfp'],
    ['stak overflow', 'so', ''],
    ['gmial', 'gmails', 'outlook'],
  ],
  partial: [
    ['autom', 'ml_rastar_ferrari fala_rastar_lambo', 'ml_rastar_mercedes amz_bburago gh_actions', 'intent "automóvil"; "automatización" (CI) kept acceptable'],
    ['factu', 'invoices', 'sii', 'intent facturas/facturación, same as the full word'],
    ['notic', 'news', 'hn_item f1_as football_espn'],
    ['youtu', 'yt', ''],
    ['githu', 'github', ''],
    ['rast', 'rastar', 'amz_bburago'],
    ['presu', 'sheets_presu', ''],
    ['calen', 'calendar', ''],
    ['linke', 'linkedin', ''],
    ['spoti', 'spotify', ''],
    ['merca', 'ml', ''],
    ['colo', 'colocolo football_espn', 'anfp'],
    ['vuel', 'latam', 'booking'],
    ['recet', 'recipe yt_pan', ''],
    ['pronó', 'meteored', 'weather_ba'],
    ['trans', 'tjs_docs gh_tjs npm_hf', 'hf_e5 translate', 'intent "transformers"; translate.google.com also prefixes'],
    ['zapat', 'ml_zapatillas', ''],
    ['entren', 'runners', 'strava garmin'],
    ['stack', 'so', ''],
  ],
  nomatch: [
    ['jardinería'], ['seguros de auto'], ['cryptocurrency'], ['dentista'], ['mascotas'], ['yoga'],
    ['videojuegos'], ['astronomía'], ['django'], ['kubernetes'], ['boda'], ['horóscopo'], ['farmacia'],
    ['clases de piano'], ['terremoto'], ['nft'], ['fotografía'], ['nba'], ['rust lifetimes'],
    ['receta de sushi', '', '', 'recipes are open but none is sushi'], ['golf'], ['biblioteca municipal'],
  ],
  broad: [
    ['trabajo', 'notion sheets_fact docs_propuesta jira linear outlook calendar slack', 'devcore gmail gmail_invoice docs_untitled stripe sii drive linkedin figma claude chatgpt'],
    ['ocio', 'yt_lofi yt_f1 spotify netflix f1 football', 'yt_pan recipe running senna rastar amz_bburago booking latam hn bbc latercera elpais verge'],
    ['entretenimiento', 'netflix spotify yt_lofi yt_f1 yt_pan', 'f1 football senna yt_vite hn'],
    ['dev', 'devcore jira', 'linear slack yt_vite claude chatgpt platzi hn hn_item figma elpais'],
    ['hobbies', 'f1 yt_f1 senna rastar amz_bburago football running recipe yt_pan', 'ml_zapatillas spotify yt_lofi netflix'],
    ['google', 'sheets gdocs gmails calendar maps translate drive', 'cws chromedocs verge bbc so_mv3'],
    ['extensión de chrome', 'chromedocs so_mv3 cws gh_pr gh_issue gh_actions jira', 'hf_e5 tjs_docs gh_tjs npm_hf verge claude hn_item'],
    ['pendientes', 'gmail outlook jira linear gh_issue calendar', 'gmail_invoice gh_pr whatsapp slack linkedin_feed ml_cart notion correos'],
    ['chile', 'latercera football bank sii recipe yt_pan spotify meteored f1_as correos', 'ml fala latam maps'],
    ['tecnología', 'elpais verge bbc hn hn_item', 'amz_keyboard fala_tv yt_vite claude chatgpt'],
    ['productividad', 'notion calendar drive gdocs sheets gmail outlook slack linear jira', 'gmail_invoice figma claude chatgpt'],
    ['aprender', 'platzi yt_vite mdn_reduce react', 'so chromedocs tjs_docs runners claude chatgpt translate hf_e5'],
    ['frontend', 'react localhost yt_vite so_debounce mdn_reduce', 'vercel figma npm_vitest platzi so_es'],
    ['machine learning', 'hf', 'jira gh_pr hn_item claude chatgpt elpais verge'],
    ['personal', 'bank sheets_presu gmail whatsapp latam booking maps', 'gmail_invoice weather running ml_cart correos linkedin calendar drive recipe yt_pan spotify netflix shop'],
  ],
};

const queries = [];
let n = 0;
for (const [kind, list] of Object.entries(Q)) {
  list.forEach(([q, e = '', a = '', note], i) => {
    const expected = ids(e);
    const acceptable = ids(a).filter((id) => !expected.includes(id));
    // ~30% holdout, stratified per kind: positions 2, 5, 8 of every 10.
    const split = [2, 5, 8].includes(i % 10) ? 'holdout' : 'tune';
    const entry = { id: 'q' + String(++n).padStart(3, '0'), q, kind, expected, acceptable, split };
    if (note) entry.note = note;
    queries.push(entry);
  });
}

fs.writeFileSync(process.argv[2], JSON.stringify({ tabs, queries }, null, 2) + '\n');
console.log(tabs.length, 'tabs,', queries.length, 'queries');
