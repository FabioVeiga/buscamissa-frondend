/**
 * Uso: npm run comparar:ano-novo -- auditoria.csv [--anterior csv-da-vez-passada.csv]
 *        [--lista arquivo-ou-url] [--saida pasta]
 * Só leitura: não publica, não grava no banco e não chama a API. A lista padrão é o
 * natal-lista.json que está no ar. Sai com código 1 se faltar algum horário.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { comparar, lerCsv } from './lib/comparar-ano-novo.mjs';

const { values: op, positionals: [csv] } = parseArgs({
  allowPositionals: true,
  options: {
    anterior: { type: 'string' },
    lista: { type: 'string', default: 'https://buscamissa.com.br/natal-lista.json' },
    saida: { type: 'string' },
  },
});
if (!csv) {
  console.error('Informe o CSV da auditoria. Ex.: npm run comparar:ano-novo -- ~/Documents/ano_novo.csv');
  process.exit(2);
}

async function lerLista(origem) {
  if (!/^https?:/.test(origem)) return JSON.parse(readFileSync(origem, 'utf-8'));
  const res = await fetch(origem);
  if (!res.ok) throw new Error(`${origem} respondeu ${res.status}`);
  return res.json();
}

const ler = (arquivo) => lerCsv(readFileSync(arquivo, 'utf-8'));
const lista = await lerLista(op.lista);
const r = comparar(ler(csv), lista, op.anterior ? ler(op.anterior) : null);

const saida = resolve(op.saida ?? join(dirname(resolve(csv)), 'comparacao-ano-novo'));
mkdirSync(saida, { recursive: true });
const campo = (v) => (/[",\r\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
function gravar(nome, itens) {
  const cab = [...new Set(itens.flatMap((i) => Object.keys(i)))];
  const linhas = [cab, ...itens.map((i) => cab.map((c) => i[c] ?? ''))];
  writeFileSync(join(saida, `${nome}.csv`), `${linhas.map((l) => l.map(campo).join(',')).join('\n')}\n`);
}

console.log(`Lista gerada em ${lista.geradoEm}. CSV: ${r.totalCsv} linhas; lista: ${r.totalLista} horários.`);
for (const [rotulo, nome, itens] of [
  ['Horários faltantes', 'horarios_faltantes', r.horariosFaltantes],
  ['Igrejas faltantes', 'igrejas_faltantes', r.igrejasFaltantes],
  ['Igrejas novas (contra o CSV anterior)', 'igrejas_novas', r.igrejasNovas],
  ['Na lista e fora do CSV', 'fora_do_csv', r.foraDoCsv],
  ['Horários duplicados', 'duplicados', r.duplicados],
  ['Linhas sem página pública', 'sem_pagina_publica', r.semPaginaPublica],
]) {
  if (itens) gravar(nome, itens);
  console.log(`${rotulo}: ${itens ? itens.length : 'informe --anterior'}`);
}
console.log(`Detalhes em ${saida}`);
process.exitCode = r.horariosFaltantes.length ? 1 : 0;
