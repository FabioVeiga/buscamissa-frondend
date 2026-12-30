import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseAproximada, gerarListas, lerPeriodo } from './demanda-paroquias.mjs';
import { MAX_FILES, FOLGA_ARQUIVOS, ARQUIVOS_FIXOS, tetoParoquias } from './orcamento-arquivos.mjs';
import { CEPS_COM_CITACAO_EXTERNA, chaveParoquia, ErroCapacidadePrerender, selecionarParoquiasV8 } from './selecionar-paroquias-prerender.mjs';

const par = (cidade, slug, { confianca = 1, missas = 1, cep = '00000000' } = {}) => ({
  uf: 'sp',
  cidadeSlug: cidade,
  slug,
  igreja: { statusConfianca: confianca, missas: Array.from({ length: missas }, () => ({})), alteracao: '2026-01-01', endereco: { cep } },
});
const P1 = '2026-11-01:2026-11-10';
const P2 = '2026-11-11:2026-11-20';
/** { slug: [cliques P1, cliques P2] }; impressões = 10 × cliques + 1. */
const gsc = (mapa, cidade = 'c') =>
  Object.entries(mapa).flatMap(([slug, cliques]) =>
    cliques.map((c, i) => ({ periodo: [P1, P2][i], caminho: `/paroquia/sp/${cidade}/${slug}`, impressoes: c === null ? 0 : c * 10 + 1, cliques: c ?? 0 })),
  );
/** Número de cidades que deixa exatamente `teto` vagas de paróquia. */
const cidadesParaTeto = (teto) => MAX_FILES - FOLGA_ARQUIVOS - ARQUIVOS_FIXOS - teto;

// "c" é cidade com demanda (piso = "piso"); "citada" é citação; "x" não tem demanda de cidade.
const LISTA = [
  par('c', 'piso', { confianca: 3 }),
  par('c', 'citada', { cep: CEPS_COM_CITACAO_EXTERNA[0] }),
  ...['a', 'b', 'd', 'e', 'f'].map((s) => par('c', s)),
  par('c', 'sem-horario', { missas: 0 }),
  par('x', 'unica', { confianca: 3 }),
];
const base = (extra = {}) => ({
  lista: LISTA,
  cidades: cidadesParaTeto(6),
  gsc: gsc({ a: [5, 5], b: [0, 1], d: [0, 0], e: [9, 9], f: [3, 3] }),
  gscCidades: [{ caminho: '/missas/sp/c', cliques: 25 }, { caminho: '/missas/sp/x', cliques: 19 }],
  atuais: ['piso', 'a', 'b', 'd'].map((s) => `https://site/paroquia/sp/c/${s}`),
  data: '2026-11-21',
  sitemapUrl: 'https://site/sitemap.xml',
  ...extra,
});
const slugs = (itens) => itens.map((x) => (x.chave ?? x).split('/')[2]);

test('regressão (dez/2026): mais cidades que o teto antigo de 1.900 não zera as vagas', () => {
  // 2.657 cidades com paróquia: o modelo antigo fazia 1.900 − 2.657 e gravava 0 vagas.
  const lista = Array.from({ length: 2657 }, (_, i) => par(`cidade-${i}`, 'p'));
  const r = gerarListas(base({
    lista,
    cidades: 3048,
    atuais: ['https://site/paroquia/sp/cidade-1/p'],
    gsc: [{ periodo: P1, caminho: '/paroquia/sp/cidade-1/p', impressoes: 9, cliques: 1 }, { periodo: P2, caminho: '/paroquia/sp/cidade-1/p', impressoes: 9, cliques: 1 }],
    gscCidades: [{ caminho: '/missas/sp/cidade-2', cliques: 20 }],
  }));
  assert.equal(r.relatorio.teto, 1208);
  assert.equal(r.relatorio.obrigatorias, 2);
  assert.equal(r.relatorio.vagas, 1206);
});

test('as vagas são o teto do build menos as obrigatórias que o seletor V8 garante', () => {
  const { relatorio } = gerarListas(base());
  // piso, citada, a e b (protegidas); d não tem clique.
  assert.equal(relatorio.teto, tetoParoquias({ cidades: cidadesParaTeto(6) }));
  assert.deepEqual([relatorio.teto, relatorio.obrigatorias, relatorio.vagas], [6, 4, 2]);
});

test('a prévia é exatamente o que o seletor do build escolhe com os dois arquivos', () => {
  const r = gerarListas(base());
  const build = selecionarParoquiasV8(LISTA, { protecao: r.protecao, demanda: r.demanda.resto.map((x) => x.chave), teto: 6 });
  assert.deepEqual(r.relatorio.selecao.map((s) => s.chave), build.map((s) => `${s.uf}/${s.cidade}/${s.slug}`));
  assert.deepEqual(slugs(r.relatorio.entradas), ['citada', 'e', 'f']);
  assert.deepEqual(slugs(r.relatorio.saidas), ['d']);
});

test('página atual com um clique nunca sai; se as obrigatórias não cabem, falha em vez de cortar', () => {
  const r = gerarListas(base({ cidades: cidadesParaTeto(4) }));
  assert.equal(r.relatorio.vagas, 0);
  for (const s of ['a', 'b']) assert.ok(slugs(r.relatorio.selecao).includes(s));
  assert.throws(() => gerarListas(base({ cidades: cidadesParaTeto(3) })), ErroCapacidadePrerender);
});

test('entrada por demanda exige 2 cliques e impressão em todos os períodos', () => {
  const r = gerarListas(base({ gsc: gsc({ a: [1, 1], b: [1, 0], d: [0, 1], e: [null, 50], f: [1, 0] }) }));
  assert.deepEqual(slugs(r.demanda.resto), [], 'e só apareceu num período; f tem 1 clique');
  const s = gerarListas(base({ gsc: gsc({ a: [1, 1], b: [1, 0], f: [1, 1] }) }));
  assert.deepEqual(slugs(s.demanda.resto), ['f']);
});

test('clique constante vence pico de um período só, com o mesmo total', () => {
  const r = gerarListas(base({ gsc: gsc({ a: [1, 1], b: [1, 1], e: [0, 20], f: [10, 10] }) }));
  assert.deepEqual(slugs(r.demanda.resto), ['f', 'e']);
});

test('toda entrada e toda página atual sem clique que fica dizem por qual camada', () => {
  const { relatorio } = gerarListas(base({ atuais: ['piso', 'a', 'b'].map((s) => `https://site/paroquia/sp/c/${s}`) }));
  assert.deepEqual(relatorio.entradas.map((e) => [e.chave.split('/')[2], e.camada]), [['citada', 'citacao'], ['e', 'demanda'], ['f', 'demanda']]);
  assert.deepEqual(relatorio.mantidasSemClique.map((e) => [e.chave.split('/')[2], e.camada]), [['piso', 'piso']]);
});

test('páginas repetidas, inexistentes e sem horário não entram na demanda', () => {
  const r = gerarListas(base({ gsc: [...gsc({ e: [4, 4], fantasma: [90, 90], 'sem-horario': [90, 90] }), ...gsc({ e: [1, 1] })] }));
  assert.deepEqual(r.demanda.resto.map((x) => [x.chave, x.cliques]), [['sp/c/e', 10]]);
  const todas = r.relatorio.selecao.map((s) => s.chave);
  assert.equal(new Set(todas).size, todas.length);
  assert.ok(todas.every((c) => LISTA.some((p) => chaveParoquia(p) === c && p.igreja.missas.length)));
});

test('repetir a geração, ou trocar a ordem das linhas do Search Console, gera os mesmos arquivos, byte a byte', () => {
  const a = base();
  const b = { ...a, gsc: [...a.gsc].reverse(), atuais: [...a.atuais].reverse(), gscCidades: [...a.gscCidades].reverse() };
  assert.equal(JSON.stringify(gerarListas(a)), JSON.stringify(gerarListas(b)));
});

test('medição do dist: mais fixos do que o orçamento reserva, ou MB acima do limite, falha', () => {
  const ok = { fixos: ARQUIVOS_FIXOS, bytesFixos: 1e6, bytesPorCidade: 100, bytesPorParoquia: 100 };
  const { projecao } = gerarListas(base({ medicao: ok })).relatorio;
  assert.equal(projecao.arquivos, MAX_FILES - FOLGA_ARQUIVOS);
  assert.ok(projecao.mb > 0);
  assert.throws(() => gerarListas(base({ medicao: { ...ok, fixos: ARQUIVOS_FIXOS + 1 } })), /ARQUIVOS_FIXOS/);
  assert.throws(() => gerarListas(base({ medicao: { ...ok, bytesPorCidade: 1e6 } })), /MB/);
});

test('exige dois períodos válidos e separados', () => {
  assert.equal(lerPeriodo(P1).dias, 10);
  assert.throws(() => lerPeriodo('2026-11-10:2026-11-01'), /período/);
  assert.throws(() => gerarListas(base({ gsc: gsc({ a: [1] }) })), /dois períodos/);
  const cruzado = [{ periodo: P1, caminho: '/paroquia/sp/c/a', impressoes: 1, cliques: 1 }, { periodo: '2026-11-05:2026-11-20', caminho: '/paroquia/sp/c/a', impressoes: 1, cliques: 1 }];
  assert.throws(() => gerarListas(base({ gsc: cruzado })), /sobrepostos/);
});

test('base aproximada: usa quem está na API hoje e respeita o piso que já está no ar', () => {
  const antiga = [par('c', 'velha-melhor', { confianca: 3 }), par('c', 'no-ar'), par('c', 'saiu-da-api')];
  const lista = baseAproximada({
    cacheAntigo: antiga,
    chavesApi: ['sp/c/velha-melhor', 'sp/c/no-ar', 'sp/c/nova'],
    atuais: ['sp/c/no-ar'],
    cidadesPisoAnterior: ['sp/c'],
  });
  assert.deepEqual(lista.map(chaveParoquia), ['sp/c/no-ar', 'sp/c/nova', 'sp/c/velha-melhor']);
  const protecao = { cidadesComDemanda: ['sp/c'], atuais: [], protegidas: [] };
  assert.equal(selecionarParoquiasV8(lista, { protecao, teto: 1 })[0].slug, 'no-ar');
});

test('empate de qualidade no piso segue a ordem da base, como no build', () => {
  const lista = [par('c', 'z-primeira'), par('c', 'a-segunda')];
  const r = gerarListas(base({ lista, atuais: ['https://site/paroquia/sp/c/z-primeira', 'https://site/paroquia/sp/c/a-segunda'] }));
  assert.equal(r.relatorio.selecao.find((s) => s.camada === 'piso').chave, 'sp/c/z-primeira');
});

test('mais de 2% das páginas atuais fora da base: recusa, como o build', () => {
  assert.throws(() => gerarListas(base({ atuais: ['a', 'sumiu'].map((s) => `https://site/paroquia/sp/c/${s}`) })), /fora da base/);
});

test('com minCliques 2, quem tem 1 clique e sai aparece no relatório com o motivo', () => {
  const r = gerarListas(base({ criterios: { minCliques: 2 }, cidades: cidadesParaTeto(5) }));
  assert.deepEqual(r.relatorio.saidas.map((x) => [x.chave.split('/')[2], x.motivo]), [['b', 'poucos-cliques'], ['d', 'sem-clique']]);
});
