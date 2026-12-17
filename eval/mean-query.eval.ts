// Regenerates src/offscreen/meanQuery.json: per model, the mean of its query
// vectors over a bank of generic things people type into a tab switcher.
// centredScores subtracts it from every query to remove the direction all of
// them share. Rerun after adding a model or changing its query prefix:
//
//   npx vitest run --config vitest.eval.config.ts eval/mean-query.eval.ts
//
// The bank was written without reference to eval/dataset.json. The result is
// robust to it: either half of the bank, or 30 probes, score within a point.

import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODELS } from '../src/offscreen/models';
import { getEmbedder } from './harness';

export const PROBES = [
    'temperatura hoy', 'tiempo mañana', 'mapa', 'traductor', 'horario de buses', 'email', 'bank', 'banco',
    'login', 'iniciar sesión', 'settings', 'configuración', 'precio', 'price', 'comprar zapatillas',
    'hotel', 'vuelos baratos', 'restaurant', 'restaurantes cerca', 'pizza', 'cine', 'película',
    'serie', 'podcast', 'canción', 'libro', 'book review', 'wikipedia', 'historia', 'history',
    'science', 'ciencia', 'salud', 'health', 'doctor', 'gym', 'running', 'fútbol', 'tennis',
    'resultados', 'elecciones', 'política', 'economía', 'stock market', 'crypto', 'dólar',
    'trabajo remoto', 'job offer', 'curriculum', 'resume', 'linkedin profile', 'slides',
    'presentación', 'spreadsheet', 'documento', 'pdf', 'tutorial', 'how to', 'cómo hacer',
    'error', 'install', 'download', 'api', 'python', 'javascript', 'database', 'server',
    'deploy', 'login page', 'dashboard', 'chat', 'whatsapp web', 'amigos', 'familia',
    'cumpleaños', 'regalo', 'casa', 'arriendo', 'auto', 'viaje', 'playa', 'montaña',
    'reservas', 'universidad', 'curso', 'examen', 'tarea', 'notas', 'ideas', 'todo list',
];

it('writes src/offscreen/meanQuery.json', async () => {
    const out: Record<string, number[]> = {};

    for (const model of Object.values(MODELS)) {
        const vectors = await getEmbedder(model.id).embed(PROBES.map((p) => model.queryPrefix + p));
        const mean = new Array<number>(vectors[0].length).fill(0);
        for (const v of vectors) for (let j = 0; j < mean.length; j++) mean[j] += v[j] / vectors.length;
        out[model.id] = mean.map((x) => Number(x.toFixed(6)));
    }

    const file = join(__dirname, '../src/offscreen/meanQuery.json');
    writeFileSync(file, JSON.stringify(out) + '\n');
    console.log(`Wrote ${Object.keys(out).length} mean query vectors to ${file}`);
});
