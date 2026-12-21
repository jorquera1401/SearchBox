// Fuzzy false positives on generic words that are not dataset queries: which
// common words, typed in full, pull in a tab through a one-edit match?

import { it } from 'vitest';
import { loadDataset } from '../harness';
import { BASELINE_LEX, lexicalSearch, type LexicalOptions } from './lexical-lib';

const WORDS = `casa mapa maps data user home page test plan news mail chat code docs blog shop game film song book card cart
hotel vuelo pago banco clima lluvia golf boda yoga mesa sala taza vino pelo gato perro auto moto tren ruta
mano pies cara ropa mapa nota lista tarea venta compra precio oferta envio pedido cuenta perfil ajustes
login logout search store cloud email phone video audio photo image music movie sport team match score
live free help info about contact price order track login sign share save edit view open close next back
deploy build issue bug fix merge branch commit review report sheet slide drive form table chart model
token cache index route event state store hook query fetch error debug panel modal button input
semana mes año hoy ayer noche tarde día trabajo correo agenda reunion proyecto cliente factura boleta
viaje playa hotel cine teatro concierto partido liga copa gol equipo jugador entrenador carrera maraton`.split(/\s+/).filter(Boolean);

it('fuzzy stress', () => {
    const dataset = loadDataset();
    const tabs = dataset.tabs.map((t) => ({ id: t.id, windowId: 1, title: t.title, url: t.url }));
    for (const [minLen, multi, host] of [[4, 4, false], [5, 4, true]] as const) {
        const lex: LexicalOptions = { ...BASELINE_LEX, fuzzyMinLen: minLen, fuzzyMinLenMultiword: multi, fuzzyHostOnly: host, fuzzyOnlyIfNoExact: true };
        let words = 0;
        let tabsHit = 0;
        const lines: string[] = [];
        for (const w of [...new Set(WORDS)]) {
            const fz = lexicalSearch(tabs, w, lex).filter((m) => !m.literal);
            if (fz.length === 0) continue;
            words++;
            tabsHit += fz.length;
            lines.push(`  "${w}" -> ${fz.map((m) => m.tab.title.slice(0, 40)).join(' / ')}`);
        }
        console.log(`fuzzyMinLen ${minLen} multi ${multi} hostOnly ${host}: ${words}/${new Set(WORDS).size} words gain fuzzy-only tabs (${tabsHit} tabs)\n${lines.join('\n')}`);
    }
});
