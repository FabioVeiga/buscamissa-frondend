/**
 * Monta os DOIS arquivos de dados do prerender de paróquias (critério V8) a partir do
 * Search Console: `prerender-protecao.json` (o que não pode sair) e
 * `paroquias-demanda.json` (a fila das vagas que sobram). Funções puras; o CLI é
 * `scripts/atualizar-demanda-paroquias.mjs`.
 *
 * As vagas saem das MESMAS funções que o build usa: teto de `tetoParoquias` (orçamento
 * de arquivos menos as cidades) e obrigatórias de `camadasObrigatoriasV8`. Até dez/2026
 * a conta era própria — teto fixo de 1.900 menos uma paróquia por cidade — e, passando
 * de 1.884 cidades com paróquia, dava negativo e era gravada como 0 vagas, sem aviso.
 *
 * Regras:
 *  - página que já tem HTML e recebeu ≥ `minCliques` cliques fica (protegida);
 *  - cidade com ≥ `minCliquesCidade` cliques reserva a melhor paróquia (piso);
 *  - as vagas vão para quem está fora, com ≥ `minCliquesEntrada` cliques e impressão em
 *    TODOS os períodos, pela `nota` (clique constante vale mais que pico de festa).
 */
import { ARQUIVOS_FIXOS, estimarDistribuicao, LIMITE_MB, projetarArquivos, tetoParoquias } from './orcamento-arquivos.mjs';
import { chaveDeParoquia, montarProtecao } from './protecao-prerender.mjs';
import {
  camadasObrigatoriasV8,
  CAPITAIS,
  chaveParoquia,
  conferirDescartes,
  elegiveisParaPrerender,
  selecionarParoquiasV8,
} from './selecionar-paroquias-prerender.mjs';

export const CRITERIOS_PADRAO = Object.freeze({
  /** Cliques na janela para uma página que já tem HTML ser protegida. */
  minCliques: 1,
  /** Cliques na página da cidade para ela reservar uma paróquia. */
  minCliquesCidade: 20,
  /** Cliques na janela para uma página de fora disputar vaga. */
  minCliquesEntrada: 2,
  /** Tamanho máximo da fila gravada. Baixar limita as trocas de um ciclo. */
  maxDemanda: 600,
});

const DIA_MS = 24 * 60 * 60 * 1000;
const RE_PERIODO = /^(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/;
const comparar = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** 'AAAA-MM-DD:AAAA-MM-DD' (pontas incluídas) → { inicio, fim, dias }. */
export function lerPeriodo(texto) {
  const m = RE_PERIODO.exec(texto ?? '');
  const dias = m ? Math.round((Date.parse(m[2]) - Date.parse(m[1])) / DIA_MS) + 1 : NaN;
  if (!(dias > 0)) throw new Error(`[demanda-paroquias] período inválido: "${texto}" (use AAAA-MM-DD:AAAA-MM-DD).`);
  return { inicio: m[1], fim: m[2], dias };
}

function lerPeriodos(gsc) {
  const textos = [...new Set(gsc.map((l) => l.periodo))].sort();
  const periodos = textos.map((texto) => ({ texto, ...lerPeriodo(texto) }));
  if (periodos.length < 2) throw new Error('[demanda-paroquias] o CSV precisa de pelo menos dois períodos.');
  periodos.forEach((p, i) => {
    if (i && p.inicio <= periodos[i - 1].fim) {
      throw new Error(`[demanda-paroquias] períodos sobrepostos: ${periodos[i - 1].texto} e ${p.texto}.`);
    }
  });
  return periodos;
}

/** Soma por página; caminhos repetidos (um por dispositivo, por exemplo) são somados. */
function agregar(gsc, periodos) {
  const indice = new Map(periodos.map((p, i) => [p.texto, i]));
  const agg = new Map();
  for (const l of gsc) {
    const chave = chaveDeParoquia(l.caminho);
    if (!chave) continue;
    if (!agg.has(chave)) agg.set(chave, periodos.map(() => ({ impressoes: 0, cliques: 0 })));
    const a = agg.get(chave)[indice.get(l.periodo)];
    a.impressoes += Number(l.impressoes) || 0;
    a.cliques += Number(l.cliques) || 0;
  }
  return agg;
}

/**
 * @param lista     base do prebuild (`paroquias.json`)
 * @param cidades   número de páginas de cidade que o build vai gerar
 * @param gsc       linhas { periodo, caminho, impressoes, cliques }
 * @param gscCidades linhas { caminho, cliques }
 * @param atuais    URLs do sitemap publicado
 * @param data      dia do sitemap e da geração (sem relógio: mesma entrada, mesma saída)
 * @param medicao   `medirDist` do último dist, opcional
 * @returns {{ protecao, demanda, relatorio }}
 */
export function gerarListas({ lista, cidades, gsc, gscCidades, atuais, data, sitemapUrl, medicao = null, criterios = {} }) {
  const c = { ...CRITERIOS_PADRAO, ...criterios };
  const periodos = lerPeriodos(gsc);
  const janela = { inicio: periodos[0].inicio, fim: periodos[periodos.length - 1].fim };
  const agg = agregar(gsc, periodos);
  const soma = (chave, campo) => (agg.get(chave) ?? []).reduce((t, p) => t + p[campo], 0);
  const cliques = (chave) => soma(chave, 'cliques');
  const impressoes = (chave) => soma(chave, 'impressoes');

  const protecao = montarProtecao({
    atuais,
    gscParoquias: gsc,
    gscCidades,
    hoje: data,
    fontes: { sitemap: { url: sitemapUrl, data }, searchConsole: { ...janela, metrica: 'cliques por página' } },
    minCliques: c.minCliques,
    minCliquesCidade: c.minCliquesCidade,
  });

  // Na ordem da base: é ela que desempata a qualidade no build.
  const elegiveis = elegiveisParaPrerender(lista);
  const descartes = conferirDescartes(elegiveis, protecao);
  if (descartes.excedeu) {
    const { protegidas, atuais: foraDaBase } = descartes.descartadas;
    throw new Error(
      `[demanda-paroquias] ${foraDaBase.length} atuais e ${protegidas.length} protegidas fora da base (limite ${descartes.limite * 100}%): ` +
        'o sitemap e a base não são do mesmo dia, e o build recusaria os arquivos.',
    );
  }
  const teto = tetoParoquias({ cidades });
  const { piso, porCitacao, obrigatorias } = camadasObrigatoriasV8(elegiveis, protecao);

  const dias = periodos.reduce((t, p) => t + p.dias, 0);
  // Metade pelo total de cliques, metade pelo PIOR período projetado para a janela toda.
  const nota = (chave) =>
    0.5 * cliques(chave) + 0.5 * dias * Math.min(...agg.get(chave).map((p, i) => p.cliques / periodos[i].dias));
  const jaTemHtml = new Set(protecao.atuais);
  const garantidas = new Set(obrigatorias.map(chaveParoquia));
  const resto = elegiveis
    .map(chaveParoquia)
    .filter((k) => !jaTemHtml.has(k) && !garantidas.has(k) && cliques(k) >= c.minCliquesEntrada)
    .filter((k) => agg.get(k).every((p) => p.impressoes > 0))
    .sort((a, b) => nota(b) - nota(a) || impressoes(b) - impressoes(a) || comparar(a, b))
    .slice(0, c.maxDemanda)
    .map((chave) => ({ chave, impressoes: impressoes(chave), cliques: cliques(chave), desde: data }));

  // Lança ErroCapacidadePrerender se as obrigatórias não couberem: nada é cortado calado.
  const selecao = selecionarParoquiasV8(elegiveis, { protecao, demanda: resto.map((r) => r.chave), teto }).map(
    (s) => `${s.uf.toLowerCase()}/${s.cidade}/${s.slug}`,
  );
  const vagas = teto - obrigatorias.length;

  const camadas = [
    ['piso', new Set(piso.map(chaveParoquia))],
    ['citacao', new Set(porCitacao.map(chaveParoquia))],
    ['protegida', new Set(protecao.protegidas.map((p) => p.chave))],
    ['demanda', new Set(resto.map((r) => r.chave))],
    ['permanencia', jaTemHtml],
  ];
  const item = (chave) => ({ chave, cliques: cliques(chave), impressoes: impressoes(chave) });
  const comCamada = (chave) => ({ ...item(chave), camada: camadas.find(([, s]) => s.has(chave))?.[0] ?? 'qualidade' });
  const escolhidas = new Set(selecao);
  const existe = new Set(elegiveis.map(chaveParoquia));
  const totalCliques = [...agg.keys()].reduce((t, k) => t + cliques(k), 0);
  const cobertura = (chaves) => (totalCliques ? chaves.reduce((t, k) => t + cliques(k), 0) / totalCliques : 0);

  const relatorio = {
    janela,
    periodos: periodos.map((p) => p.texto),
    criterios: c,
    cidades,
    teto,
    obrigatorias: obrigatorias.length,
    vagas,
    piso: piso.length,
    citacao: porCitacao.length,
    protegidas: protecao.protegidas.length,
    selecao: selecao.map(comCamada),
    entradas: selecao.filter((k) => !jaTemHtml.has(k)).map(comCamada),
    saidas: protecao.atuais
      .filter((k) => !escolhidas.has(k))
      .map((k) => ({ ...item(k), motivo: !existe.has(k) ? 'fora-da-base' : cliques(k) ? 'poucos-cliques' : 'sem-clique' })),
    mantidasSemClique: selecao.filter((k) => jaTemHtml.has(k) && cliques(k) === 0).map(comCamada),
    cobertura: { antes: cobertura(protecao.atuais), depois: cobertura(selecao) },
    projecao: projetar({ cidades, paroquias: selecao.length, medicao }),
  };
  const demanda = {
    versao: 1,
    geradoEm: data,
    fonte: 'Google Search Console — cliques por página /paroquia/, com peso para clique constante',
    janela,
    criterios: { minCliquesEntrada: c.minCliquesEntrada, maxDemanda: c.maxDemanda, periodos: relatorio.periodos },
    vagas,
    resto,
  };
  return { protecao, demanda, relatorio };
}

/** Arquivos, tempo e MB do próximo dist. Falha antes do build no que o build recusaria. */
function projetar({ cidades, paroquias, medicao }) {
  if (medicao && medicao.fixos > ARQUIVOS_FIXOS) {
    throw new Error(
      `[demanda-paroquias] o dist medido tem ${medicao.fixos} arquivos fixos e o orçamento reserva ${ARQUIVOS_FIXOS}: ` +
        'atualize ARQUIVOS_FIXOS em lib/orcamento-arquivos.mjs antes, senão o build falha por margem.',
    );
  }
  const arquivos = projetarArquivos({ cidades, paroquias });
  const segundos = Math.round(estimarDistribuicao(arquivos));
  if (!medicao) return { arquivos, segundos, mb: null };
  const bytes = medicao.bytesFixos + cidades * medicao.bytesPorCidade + paroquias * medicao.bytesPorParoquia;
  const mb = Number((bytes / 1024 / 1024).toFixed(1));
  if (mb > LIMITE_MB) throw new Error(`[demanda-paroquias] dist projetado em ${mb} MB passa do limite de ${LIMITE_MB} MB.`);
  return { arquivos, segundos, mb };
}

/**
 * Base para PRÉVIA quando o `paroquias.json` do dia não está disponível (o bulk exige a
 * chave de build): quem existe hoje vem do sitemap público da API (só lista paróquia com
 * horário) e a qualidade, de um cache antigo. Nas cidades que já tinham piso, a escolhida
 * pelo build é uma das que estão no ar, então as `atuais` delas passam à frente — sem
 * isto a qualidade velha inventaria trocas. Aproximada: a lista exata só sai no build.
 */
export function baseAproximada({ cacheAntigo, chavesApi, atuais, cidadesPisoAnterior }) {
  const antigas = new Map(cacheAntigo.map((p) => [chaveParoquia(p), p]));
  const noAr = new Set(atuais);
  const comPiso = new Set([...CAPITAIS, ...cidadesPisoAnterior]);
  return [...new Set(chavesApi)].sort(comparar).map((chave) => {
    const [uf, cidadeSlug, slug] = chave.split('/');
    const igreja = antigas.get(chave)?.igreja ?? {};
    const preferida = noAr.has(chave) && comPiso.has(`${uf}/${cidadeSlug}`);
    return {
      uf,
      cidadeSlug,
      slug,
      igreja: {
        ...igreja,
        statusConfianca: (igreja.statusConfianca ?? 0) + (preferida ? 100 : 0),
        missas: igreja.missas?.length ? igreja.missas : [{}],
      },
    };
  });
}
