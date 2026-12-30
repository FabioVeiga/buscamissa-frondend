/**
 * Gera, no mesmo ciclo, os DOIS arquivos de dados do prerender de paróquias e o relatório
 * da troca. MANUAL, fora do build. Regras em `lib/demanda-paroquias.mjs`; passo a passo em
 * `docs/prerender-paroquias-criterio.md`.
 *
 *   node scripts/atualizar-demanda-paroquias.mjs \
 *     --gsc paroquias.csv --gsc-cidades cidades.csv \
 *     --sitemap sitemap.xml --sitemap-url https://buscamissa.com.br/sitemap.xml \
 *     --data 2026-12-30 --saida ../lista-nova \
 *     [--cache .prerender-cache | --sitemap-api api.xml --cache-antigo paroquias.json] \
 *     [--dist dist/busca-missa/browser] \
 *     [--min-cliques 1] [--min-cliques-cidade 20] [--min-cliques-entrada 2] [--max-demanda 600]
 *
 * `--gsc`: CSV com cabeçalho `periodo,caminho,impressoes,cliques`; `periodo` é
 *   `AAAA-MM-DD:AAAA-MM-DD`, com pelo menos dois períodos separados.
 * `--gsc-cidades`: CSV com cabeçalho `caminho,cliques`, da mesma janela.
 * `--data`: dia do sitemap publicado. Não há relógio no processo: as mesmas entradas
 *   geram os mesmos arquivos, byte a byte.
 * `--saida`: pasta NOVA, sempre explícita. A lista em uso (`scripts/data/`) só muda quando
 *   alguém copia os dois JSON para lá e commita.
 * `--sitemap-api` + `--cache-antigo`: prévia sem a base do dia (ver `baseAproximada`).
 * `--dist`: último dist gerado; confere os arquivos fixos e projeta os MB.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { baseAproximada, gerarListas } from './lib/demanda-paroquias.mjs';
import { medirDist } from './lib/orcamento-arquivos.mjs';
import { chaveDeCidade, chaveDeParoquia } from './lib/protecao-prerender.mjs';
import { relatorioCsv, relatorioMarkdown } from './lib/relatorio-demanda.mjs';
import { ARQUIVO_PROTECAO, contarCidades } from './lib/selecionar-paroquias-prerender.mjs';

const texto = { type: 'string' };
const OBRIGATORIOS = ['gsc', 'gsc-cidades', 'sitemap', 'sitemap-url', 'data', 'saida'];

const lerJson = (arquivo) => JSON.parse(readFileSync(arquivo, 'utf-8'));
const locs = (arquivo) => [...readFileSync(arquivo, 'utf-8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

function lerCsv(arquivo, colunas) {
  const [cabecalho, ...linhas] = readFileSync(arquivo, 'utf-8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const nomes = cabecalho.replace(/"/g, '').split(',').map((c) => c.trim());
  for (const c of colunas) if (!nomes.includes(c)) throw new Error(`coluna "${c}" ausente em ${arquivo}`);
  return linhas.map((l) => Object.fromEntries(l.replace(/"/g, '').split(',').map((v, i) => [nomes[i], v.trim()])));
}

function lerBase(args, atuais) {
  if (!args['sitemap-api']) {
    return {
      lista: lerJson(join(args.cache, 'paroquias.json')),
      cidades: contarCidades(lerJson(join(args.cache, 'cidades.json'))),
      aproximada: false,
    };
  }
  if (!args['cache-antigo']) throw new Error('--sitemap-api exige --cache-antigo (de onde vem a qualidade).');
  const urls = locs(args['sitemap-api']);
  const lista = baseAproximada({
    cacheAntigo: lerJson(args['cache-antigo']),
    chavesApi: urls.map(chaveDeParoquia).filter(Boolean),
    atuais: atuais.map(chaveDeParoquia).filter(Boolean),
    cidadesPisoAnterior: lerJson(ARQUIVO_PROTECAO).cidadesComDemanda,
  });
  return { lista, cidades: new Set(urls.map(chaveDeCidade).filter(Boolean)).size, aproximada: true };
}

function criterio(args, nome) {
  if (args[nome] === undefined) return undefined;
  const n = Number(args[nome]);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${nome}=${args[nome]} inválido (inteiro a partir de 1).`);
  return n;
}

function main() {
  const { values: args } = parseArgs({
    options: Object.fromEntries(
      [...OBRIGATORIOS, 'sitemap-api', 'cache-antigo', 'dist', 'min-cliques', 'min-cliques-cidade', 'min-cliques-entrada', 'max-demanda']
        .map((n) => [n, texto])
        .concat([['cache', { type: 'string', default: '.prerender-cache' }]]),
    ),
  });
  const faltam = OBRIGATORIOS.filter((n) => !args[n]);
  if (faltam.length) throw new Error(`faltam ${faltam.map((n) => `--${n}`).join(', ')} (uso no topo do script).`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.data)) throw new Error('--data deve ser AAAA-MM-DD.');
  if (existsSync(args.saida) && readdirSync(args.saida).length) throw new Error(`--saida ${args.saida} já tem arquivos; use uma pasta nova.`);

  const atuais = locs(args.sitemap);
  const base = lerBase(args, atuais);
  const criterios = Object.fromEntries(
    Object.entries({
      minCliques: criterio(args, 'min-cliques'),
      minCliquesCidade: criterio(args, 'min-cliques-cidade'),
      minCliquesEntrada: criterio(args, 'min-cliques-entrada'),
      maxDemanda: criterio(args, 'max-demanda'),
    }).filter(([, v]) => v !== undefined),
  );
  const { protecao, demanda, relatorio } = gerarListas({
    ...base,
    gsc: lerCsv(args.gsc, ['periodo', 'caminho', 'impressoes', 'cliques']),
    gscCidades: lerCsv(args['gsc-cidades'], ['caminho', 'cliques']),
    atuais,
    data: args.data,
    sitemapUrl: args['sitemap-url'],
    medicao: args.dist ? medirDist(args.dist) : null,
    criterios,
  });

  mkdirSync(args.saida, { recursive: true });
  const gravar = (nome, conteudo) => writeFileSync(join(args.saida, nome), conteudo);
  gravar('prerender-protecao.json', `${JSON.stringify(protecao, null, 2)}\n`);
  gravar('paroquias-demanda.json', `${JSON.stringify(demanda, null, 2)}\n`);
  gravar('entradas.csv', relatorioCsv(relatorio.entradas, 'camada'));
  gravar('saidas.csv', relatorioCsv(relatorio.saidas, 'motivo'));
  gravar('mantidas-sem-clique.csv', relatorioCsv(relatorio.mantidasSemClique, 'camada'));
  const md = relatorioMarkdown(relatorio, { aproximada: base.aproximada, data: args.data });
  gravar('relatorio.md', md);
  console.log(md);
}

try {
  main();
} catch (err) {
  console.error(`❌ ${err?.message ?? err}`);
  process.exit(1);
}
