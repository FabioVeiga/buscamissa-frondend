import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relatorioCsv, relatorioMarkdown } from './relatorio-demanda.mjs';

const item = (chave, extra) => ({ chave, cliques: 3, impressoes: 40, ...extra });
const R = {
  janela: { inicio: '2026-11-01', fim: '2026-11-20' },
  criterios: { minCliques: 1, minCliquesCidade: 20, minCliquesEntrada: 2, maxDemanda: 600 },
  cidades: 3000, teto: 10, obrigatorias: 7, vagas: 3, piso: 2, citacao: 1, protegidas: 5,
  selecao: Array.from({ length: 10 }, (_, i) => item(`sp/c/${i}`)),
  entradas: [item('sp/c/1', { camada: 'demanda' }), item('sp/c/2', { camada: 'piso', cliques: 0 })],
  saidas: [item('sp/c/x', { motivo: 'sem-clique', cliques: 0 })],
  mantidasSemClique: [],
  cobertura: { antes: 0.24, depois: 0.52 },
  projecao: { arquivos: 4650, segundos: 196, mb: 170.2 },
};

test('markdown explica vagas, entradas por camada, saídas por motivo e entradas sem clique', () => {
  const md = relatorioMarkdown(R, { aproximada: true, data: '2026-11-21' });
  for (const t of ['10 − 7 = **3**', 'demanda: 1', 'piso: 1', 'sem-clique: 1', '24,0%', '52,0%', '4650', '170,2 MB', 'Entradas sem clique: 1', 'PRÉVIA']) {
    assert.ok(md.includes(t), `faltou "${t}" em:\n${md}`);
  }
  assert.ok(!relatorioMarkdown(R, { aproximada: false, data: '2026-11-21' }).includes('PRÉVIA'));
});

test('csv: uma linha por página com endereço, números e motivo', () => {
  assert.equal(relatorioCsv(R.saidas, 'motivo'), 'caminho,cliques,impressoes,motivo\n/paroquia/sp/c/x,0,40,sem-clique\n');
});
