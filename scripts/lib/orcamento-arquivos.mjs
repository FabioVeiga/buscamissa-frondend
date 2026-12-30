/**
 * Orçamento de ARQUIVOS do dist — fonte única para o guard do postbuild
 * (`verificar-dist-size.mjs`) e para o teto dinâmico de paróquias do prerender
 * (`selecionar-paroquias-prerender.mjs`). Antes o MAX_FILES morava só no guard e a
 * seleção usava um teto fixo de 1.900 paróquias: cada cidade nova somava um arquivo e o
 * build estourava sem que a seleção soubesse.
 *
 * Depende só de `node:fs`/`node:path` porque também roda dentro do bundle server
 * (`app.routes.server.ts` → `paroquiasDoDisco`).
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Rede de segurança do guard (ver o histórico em `verificar-dist-size.mjs`). Com a folga
 * de 150, o dist esperado vai até 4.850 arquivos (~122 s estimados, teto de 200 s). Só
 * sobe com medição nova do tempo real de distribuição nos logs do Actions.
 *
 * Histórico:
 *   - 4.200 — até 16/12/2026.
 *   - 4.550 — 16/12/2026: com 2.622 cidades sobravam 1.040 vagas para 1.107 paróquias
 *             obrigatórias e o build parou (run 44507723406, tentativa 2). Medição usada:
 *             4.050 arquivos → 107 s reais em 19/11 (mesma run, tentativa 1), contra
 *             ~151 s estimados. Alívio temporário: ~280 cidades a mais já consomem as
 *             vagas que sobram acima das obrigatórias.
 *   - 4.650 — 24/12/2026: com 2.867 cidades sobravam 1.139 vagas para 1.156 paróquias
 *             obrigatórias e o build parou (run 51575366414, tentativa 5). Medição usada:
 *             4.400 arquivos → 92 s reais (mesma run, tentativa 4), contra ~177 s
 *             estimados. Cerca de 80 cidades a mais consomem a sobra.
 *   - 4.700 — 27/12/2026: com 2.953 cidades sobravam 1.153 vagas para 1.170 paróquias
 *             obrigatórias e o build parou (run 51629340911, tentativa 19). Medição usada:
 *             4.500 arquivos → 92 s reais (mesma run, tentativa 18), contra ~185 s
 *             estimados. Cerca de 30 cidades a mais consomem a sobra, e a estimativa de
 *             tempo já não deixa subir: o próximo passo é rever o modelo ou a hospedagem.
 *   - 4.800 — 28/12/2026: com 3.025 cidades sobravam 1.131 vagas para 1.169 paróquias
 *             obrigatórias e o build parou (run 52182115989, tentativa 2). Medição usada:
 *             4.500 arquivos → 92 s reais (27/12). Cerca de 60 cidades a mais consomem a
 *             sobra; o próximo passo é rever o modelo de tempo ou a hospedagem.
 *   - 5.000 — 30/12/2026: com 3.091 cidades sobravam 1.165 vagas para 1.174 paróquias
 *             obrigatórias e o build parou (run 52836995581, tentativa 2). Medição usada:
 *             4.650 arquivos → 107 s reais (mesma run, tentativa 1), contra ~196 s
 *             estimados; o modelo de tempo passou a ancorar nessa medição.
 */
export const MAX_FILES = 5000;

/** Tamanho máximo do dist aceito pelo guard (ver o histórico em `verificar-dist-size.mjs`). */
export const LIMITE_MB = 220;

/**
 * Tempo estimado de distribuição no Azure. Ancorado na medição de 30/12/2026 (4.650
 * arquivos → 107 s, a maior das medições recentes) e extrapolado pela inclinação observada, em vez de multiplicar
 * a contagem crua — o deploy tem um custo fixo que a multiplicação simples ignoraria.
 */
export const SEGUNDOS_POR_ARQUIVO = 0.074;
export const ARQUIVOS_ANCORA = 4650;
export const SEGUNDOS_ANCORA = 107;
export function estimarDistribuicao(arquivos) {
  return SEGUNDOS_ANCORA + (arquivos - ARQUIVOS_ANCORA) * SEGUNDOS_POR_ARQUIVO;
}

/**
 * Margem que o teto dinâmico de paróquias reserva abaixo de MAX_FILES. Absorve o
 * crescimento de cidades entre o prebuild e o próximo ciclo de demanda e a variação de
 * arquivos não-HTML (chunks) entre builds.
 */
export const FOLGA_ARQUIVOS = 150;

/**
 * Arquivos do dist que não são página de cidade nem de paróquia: assets (JS, CSS,
 * fontes, imagens), páginas estáticas, /missas/{uf}, a árvore /missa-{dia}[/{uf}] e o
 * 404. É uma medição, não uma derivação: os chunks JS dependem do código, e os hubs
 * `/missas/{uf}` e `/missa-{dia}/{uf}` dependem dos dados. O guard do postbuild mede o
 * valor real a cada build (`medirFixos`) e o mostra quando a margem falha.
 *
 * Histórico:
 *   - 383 — build de produção de 26/10/2026 (run 40231569289):
 *           3.923 = 1.900 paróquias + 1.640 cidades + 383 fixos.
 *   - 384 — build de produção do PR #275 em 03/11/2026 (run 41640941772):
 *           4.051 = 1.734 paróquias + 1.933 cidades + 384 fixos
 *           (237 rotas fixas + 147 arquivos que não são rota). Mesmos dados e mesmas
 *           3.904 rotas do build anterior (run 41558988041, 383 fixos); a unidade a
 *           mais é um chunk JS: o #257 passou a importar `city/city.constants.ts` em
 *           `intencao.component.ts`, e o esbuild separou o módulo, agora usado por dois
 *           chunks lazy, num chunk próprio (51 → 52 chunks lazy).
 *   - 386 — build de produção do PR #287 em 08/11/2026 (run 42525794520):
 *           4.052 = 1.661 paróquias + 2.005 cidades + 386 fixos
 *           (237 rotas fixas + 149 arquivos que não são rota). As rotas e os chunks JS
 *           não mudaram; as 2 unidades a mais são `prerender-shared-*.css` (18 → 20): o
 *           redesenho da página de paróquia criou novas combinações de blocos de estilo,
 *           e o dedupe-prerender-css emite um arquivo por combinação.
 *   - 387 — build de produção do PR #303 em 11/11/2026 (run 43015961609):
 *           4.051 = 1.476 paróquias + 2.188 cidades + 387 fixos. A unidade a mais é
 *           um chunk JS: `cep-redirect.component.ts` passou a importar o
 *           `NotFoundComponent`, que também é carregado lazy pela rota `**`, e o
 *           esbuild separou o módulo num chunk próprio (margem real 149 < 150).
 *   - 388 — build de produção do PR #321 em 12/11/2026 (run 43278687681):
 *           4.051 = 1.475 paróquias + 2.188 cidades + 388 fixos. Mesmas rotas do
 *           build anterior (3.900 prerenderizadas); a unidade a mais é um chunk JS:
 *           o commit 66e1128 ("Usar minha localização" em /cidades) passou a injetar
 *           o `GeolocationService` em `cidades.component.ts`, e o esbuild separou o
 *           serviço, agora usado pelos chunks lazy da home e de /cidades, num chunk
 *           próprio (margem real 149 < 150).
 *   - 393 — build de produção do PR #342 em 21/12/2026 (run 50870209605):
 *           4.405 = 1.286 paróquias + 2.726 cidades + 393 fixos. As 5 unidades a mais
 *           vêm da página /missas-especiais/natal (PR #340): o HTML prerenderizado
 *           da rota e os chunks lazy do componente (margem real 145 < 150).
 *   - 394 — 23/12/2026: public/natal-lista.json (lista de Natal, sempre gravada).
 */
export const ARQUIVOS_FIXOS = 394;

/**
 * Exceção à folga mínima: `PRERENDER_ACEITAR_MARGEM=<n>` aceita UMA margem real entre
 * `n` e a folga, com `0 ≤ n < FOLGA_ARQUIVOS`. Serve para não travar uma correção
 * urgente quando os fixos cresceram; o log registra a exceção e a margem observada.
 */
export const VARIAVEL_EXCECAO_MARGEM = 'PRERENDER_ACEITAR_MARGEM';

/**
 * Decide se a margem real (MAX_FILES − arquivos do dist) passa. Abaixo da folga falha,
 * salvo exceção válida; acima de MAX_FILES falha sempre (o guard trata à parte).
 */
export function avaliarMargem({ arquivos, env = process.env, maxArquivos = MAX_FILES, folga = FOLGA_ARQUIVOS }) {
  const margem = maxArquivos - arquivos;
  if (margem >= folga) return { ok: true, margem };
  const bruto = env[VARIAVEL_EXCECAO_MARGEM];
  if (bruto === undefined || bruto === '') {
    return { ok: false, margem, motivo: `margem real de ${margem} arquivos abaixo da folga de ${folga}` };
  }
  const minimo = Number(bruto);
  if (!Number.isInteger(minimo) || minimo < 0 || minimo >= folga) {
    return { ok: false, margem, motivo: `${VARIAVEL_EXCECAO_MARGEM}="${bruto}" inválido (inteiro entre 0 e ${folga - 1})` };
  }
  if (margem < minimo) {
    return { ok: false, margem, motivo: `margem real de ${margem} abaixo até da exceção ${VARIAVEL_EXCECAO_MARGEM}=${minimo}` };
  }
  return { ok: true, margem, excecao: minimo };
}

/** Contagem recursiva de arquivos e bytes de um diretório — a regra do guard. */
export function medirDiretorio(dir) {
  let bytes = 0;
  let arquivos = 0;
  for (const nome of readdirSync(dir)) {
    const full = join(dir, nome);
    const st = statSync(full);
    if (st.isDirectory()) {
      const sub = medirDiretorio(full);
      bytes += sub.bytes;
      arquivos += sub.arquivos;
    } else {
      bytes += st.size;
      arquivos++;
    }
  }
  return { bytes, arquivos };
}

/**
 * Fixos REAIS de um dist já gerado: tudo o que não é `missas/{uf}/{cidade}/index.html`
 * nem `paroquia/{uf}/{cidade}/{slug}/index.html`. O hub `/missas/{uf}` é fixo. É o
 * número a comparar com ARQUIVOS_FIXOS quando a margem real diverge da projetada.
 */
export function medirFixos(dir) {
  const { arquivos, cidades, paroquias, fixos } = medirDist(dir);
  return { arquivos, cidades, paroquias, fixos };
}

/**
 * `medirFixos` mais os bytes: total, dos fixos e a média por página de cidade e de
 * paróquia. É com isso que o gerador de demanda projeta o tamanho do próximo dist.
 */
export function medirDist(dir) {
  const { arquivos, bytes } = medirDiretorio(dir);
  const cidades = medirPaginas(join(dir, 'missas'), 2);
  const paroquias = medirPaginas(join(dir, 'paroquia'), 3);
  return {
    arquivos,
    bytes,
    cidades: cidades.paginas,
    paroquias: paroquias.paginas,
    fixos: arquivos - cidades.paginas - paroquias.paginas,
    bytesFixos: bytes - cidades.bytes - paroquias.bytes,
    bytesPorCidade: cidades.paginas ? cidades.bytes / cidades.paginas : 0,
    bytesPorParoquia: paroquias.paginas ? paroquias.bytes / paroquias.paginas : 0,
  };
}

/** `index.html` exatamente `niveis` diretórios abaixo de `base` (zero se não existir). */
function medirPaginas(base, niveis) {
  let entradas;
  try {
    entradas = readdirSync(base, { withFileTypes: true });
  } catch {
    return { paginas: 0, bytes: 0 };
  }
  if (niveis === 0) {
    const tem = entradas.some((e) => e.isFile() && e.name === 'index.html');
    return tem ? { paginas: 1, bytes: statSync(join(base, 'index.html')).size } : { paginas: 0, bytes: 0 };
  }
  const total = { paginas: 0, bytes: 0 };
  for (const e of entradas) {
    if (!e.isDirectory()) continue;
    const sub = medirPaginas(join(base, e.name), niveis - 1);
    total.paginas += sub.paginas;
    total.bytes += sub.bytes;
  }
  return total;
}

/** Arquivos que o dist terá: uma página por cidade e por paróquia, mais os fixos. */
export function projetarArquivos({ cidades, paroquias, fixos = ARQUIVOS_FIXOS }) {
  return fixos + cidades + paroquias;
}

/**
 * Quantas páginas de paróquia cabem mantendo a folga. Pode dar zero ou negativo: quem
 * chama decide falhar (a seleção não esconde falta de espaço).
 */
export function tetoParoquias({
  cidades,
  maxArquivos = MAX_FILES,
  folga = FOLGA_ARQUIVOS,
  fixos = ARQUIVOS_FIXOS,
}) {
  return maxArquivos - folga - fixos - cidades;
}

/**
 * Margem real que a reversão de produção (critério `demanda`/`qualidade`, teto fixo)
 * deixaria, a partir do último build V8 medido: troca as paróquias V8 pelas do teto
 * fixo e mantém o resto do dist. Com elegíveis acima do teto fixo, a reversão gera
 * exatamente `paroquiasReversao` páginas. Serve para escolher a exceção de margem NA
 * HORA da reversão: o valor cai a cada cidade nova na base.
 */
export function margemNaReversao({ arquivosV8, paroquiasV8, paroquiasReversao, maxArquivos = MAX_FILES }) {
  return maxArquivos - arquivosV8 - (paroquiasReversao - paroquiasV8);
}
