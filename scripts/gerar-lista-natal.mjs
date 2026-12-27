/**
 * Prebuild: gera public/natal-lista.json a partir de `.prerender-cache/paroquias.json`
 * (já baixado nesta etapa; nenhuma requisição a mais). O arquivo é sempre gravado, mesmo
 * vazio, para o número de arquivos do dist não variar (ver ARQUIVOS_FIXOS).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { montarListaNatal } from './lib/lista-natal.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRADA = join(ROOT, '.prerender-cache', 'paroquias.json');
const SAIDA = join(ROOT, 'public', 'natal-lista.json');

const paroquias = existsSync(ENTRADA) ? JSON.parse(readFileSync(ENTRADA, 'utf-8')) : [];
const lista = montarListaNatal(Array.isArray(paroquias) ? paroquias : []);
mkdirSync(dirname(SAIDA), { recursive: true });
const json = JSON.stringify(lista);
writeFileSync(SAIDA, json);
console.log(`[lista-natal] ${lista.dias.map((d) => `${d.data}: ${d.total} igrejas`).join(', ') || 'nenhuma Missa de Ano-Novo cadastrada'} (${(json.length / 1024).toFixed(0)} KB).`);
