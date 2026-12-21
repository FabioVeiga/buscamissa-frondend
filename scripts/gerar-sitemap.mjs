/**
 * Gera public/sitemap.xml ESTÁTICO no prebuild — contorno temporário enquanto o
 * proxy Node em frente ao domínio canônico (buscamissa.com.br, fora destes repos)
 * não repassa corretamente /sitemap.xml para a API (bug de infra separado, fora do
 * nosso alcance nesta sessão: o domínio resolve direto pra uma VM cujo código não
 * está versionado em nenhum repo acessível).
 *
 * Histórico: até 2026-07-25 o site gerava esse arquivo no build (ver commit
 * 2d89b5d "remove geração do sitemap estático — agora é dinâmico"); a ideia era o
 * proxy buscar a versão fresca direto da API a cada request. Como isso não está
 * funcionando (GSC reportando 404 em buscamissa.com.br/sitemap.xml, mesmo com a
 * API respondendo 200), este script busca o XML JÁ PRONTO do endpoint /sitemap.xml
 * da API (fonte única — sem duplicar a lógica de montagem/anti-thin/prioridades
 * que já vive no SitemapController) e grava como arquivo estático no dist.
 *
 * Trade-off: frescor = do último deploy, não em tempo real (paróquia nova só
 * aparece no próximo build/deploy). Aceitável como contorno; reverter quando o
 * proxy for corrigido (ver memória `topologia-proxy-node-buscamissa`).
 *
 * Best-effort: se a API estiver fora, NÃO grava o arquivo e segue o build
 * (exit 0) — melhor não ter sitemap novo do que travar o deploy por causa disso.
 *
 * --- Filtro de cobertura real (2026-09-07) -----------------------------------
 *
 * O `SitemapController` inclui TODA paróquia com pelo menos 1 missa (anti-thin) —
 * mas só um SUBCONJUNTO delas é de fato prerenderizado no frontend, sob o teto
 * `MAX_PAROQUIAS_PRERENDER` (ver `scripts/lib/selecionar-paroquias-prerender.mjs`).
 * O backend não conhece esse teto nem o ranking de qualidade que decide quem entra.
 *
 * Medido em produção em 2026-09-07: 3.910 paróquias com missa no sitemap, das quais
 * só 1.899 tinham HTML prerenderizado — 2.011 URLs `/paroquia/...` submetidas ao
 * Google sem arquivo por trás, caindo no `navigationFallback` (shell CSR em 200,
 * sem canonical). Cidades e estados NÃO têm esse problema (sem teto equivalente).
 *
 * Corrigir no backend duplicaria o algoritmo de seleção em C# — duas implementações
 * do mesmo ranking, em linguagens diferentes, que teriam que ficar sincronizadas
 * para sempre. Em vez disso, `filtrarParoquiasSemHtml` remove do XML já buscado as
 * entradas `/paroquia/{uf}/{cidade}/{slug}` que NÃO estão no mesmo conjunto que
 * `app.routes.server.ts` vai prerenderizar — reaproveitando a MESMA função,
 * importada do módulo compartilhado. As demais categorias (home, hubs, estado,
 * cidade, intenção) passam intocadas.
 */
import { writeFileSync, mkdirSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { normalizarBaseUrl } from './lib/seo-routes.mjs';
import {
  ARQUIVO_DEMANDA,
  ARQUIVO_PROTECAO,
  ARQUIVO_REGISTRO,
  avaliarJanelas,
  gravarRegistroCriterio,
  lerDemanda,
  lerJanelaDemanda,
  lerProtecao,
  calcularSelecao,
  VARIAVEL_CRITERIO,
} from './lib/selecionar-paroquias-prerender.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const TIMEOUT_MS = 30_000;

// Argumento: "staging" ou "prod" (default: prod) — mesmo contrato dos outros scripts.
const ENV = process.argv[2] ?? 'prod';

function lerApiUrl() {
  if (process.env.API_URL) return normalizarBaseUrl(process.env.API_URL);
  const envFile = ENV === 'staging'
    ? join(ROOT, 'src/environments/environment.staging.ts')
    : join(ROOT, 'src/environments/environment.production.ts');
  const conteudo = readFileSync(envFile, 'utf-8');
  const match = conteudo.match(/apiURL\s*:\s*["']([^"']+)["']/);
  if (!match) throw new Error(`apiURL não encontrado em ${envFile}`);
  return normalizarBaseUrl(match[1]);
}

/** Extrai `{uf, cidade, slug}` de um `<loc>` que aponta para `/paroquia/...`, senão null. */
function paroquiaDaLoc(loc) {
  const m = loc.match(/\/paroquia\/([^/]+)\/([^/]+)\/([^/]+)\/?$/);
  if (!m) return null;
  return { uf: m[1].toLowerCase(), cidade: m[2].toLowerCase(), slug: m[3].toLowerCase() };
}

/**
 * Remove do XML as entradas `/paroquia/...` que não terão HTML prerenderizado.
 *
 * O sitemap não tem `<url>` aninhado (schema não permite), então cada bloco
 * `<url>...</url>` é delimitado com segurança por essa regex — sem precisar de um
 * parser XML completo para um filtro deste tamanho.
 *
 * Se o cache do prebuild não existir (`calcularSelecao()` retorna null — não deveria
 * acontecer em staging/prod, onde `baixar-bulk-prerender.mjs` roda antes deste script
 * no `prebuild`), NÃO filtra: melhor publicar o sitemap sem o filtro extra do que
 * arriscar remover tudo por engano.
 */
function filtrarParoquiasSemHtml(xml, selecionadas) {
  if (selecionadas === null) {
    return { xml, removidas: 0, semCache: true };
  }
  const permitidas = new Set(selecionadas.map((p) => `${p.uf}/${p.cidade}/${p.slug}`));

  let removidas = 0;
  const xmlFiltrado = xml.replace(/ {2}<url>[\s\S]*?<\/url>\n/g, (bloco) => {
    const loc = bloco.match(/<loc>([^<]+)<\/loc>/)?.[1] ?? '';
    const p = paroquiaDaLoc(loc);
    if (!p) return bloco; // não é URL de paróquia — mantém.
    const chave = `${p.uf}/${p.cidade}/${p.slug}`;
    if (permitidas.has(chave)) return bloco;
    removidas++;
    return '';
  });

  return { xml: xmlFiltrado, removidas, semCache: false };
}

/**
 * Landings de INTENÇÃO que existem só no frontend e o `SitemapController` não conhece.
 *
 * `/missa-agora` é uma rota fixa do Angular, prerenderizada em todo build
 * (app.routes.server.ts) — o backend não tem como saber disso, porque a decisão de
 * prerender vive inteiramente aqui. É o mesmo motivo pelo qual o filtro de paróquias
 * acima também mora no frontend.
 *
 * Por que ela entra no sitemap: é a primeira landing de intenção assada, e intenção
 * converte 1,69× melhor que busca por nome de igreja (medido no Search Console,
 * 3 meses). Sem estar no sitemap, dependeria só de link interno para ser descoberta.
 *
 * Por que é seguro adicionar sem checar o dist: este script roda no PREBUILD, quando o
 * dist ainda não existe. A garantia vem do postbuild — `verificar-prerender.mjs` tem um
 * guard nominal que ABORTA o build se `/missa-agora` não for gerada, ou se vier sem
 * title/canonical/h1/conteúdo. Ou seja: ou a página está boa no artefato, ou não há
 * artefato para publicar. O sitemap nunca chega a anunciar uma URL que não existe.
 *
 * `lastmod` é omitido de propósito: o conteúdo é gerado em tempo real no cliente, então
 * não há uma data de alteração honesta a declarar. Prioridade 0.8 = nível dos hubs de
 * descoberta (`/cidades`, `/estados`, `/dias`), abaixo dos hubs geográficos (0.9).
 */
function adicionarLandingsDeIntencao(xml, baseUrl) {
  // Landings estáticas (prerenderizadas) que a API do sitemap não conhece.
  const landings = [
    { path: '/missa-agora', changefreq: 'daily', priority: '0.8' },
    { path: '/missas-especiais/natal', changefreq: 'daily', priority: '0.7' },
  ];
  if (!xml.includes('</urlset>')) return { xml, adicionadas: 0 };

  let adicionadas = 0;
  for (const l of landings) {
    const loc = `${baseUrl}${l.path}`;
    if (xml.includes(`<loc>${loc}</loc>`)) continue;
    const bloco =
      `  <url>\n` +
      `    <loc>${loc}</loc>\n` +
      `    <changefreq>${l.changefreq}</changefreq>\n` +
      `    <priority>${l.priority}</priority>\n` +
      `  </url>\n`;
    xml = xml.replace('</urlset>', `${bloco}</urlset>`);
    adicionadas++;
  }
  return { xml, adicionadas };
}

async function main() {
  // Seleção calculada UMA vez, antes da busca do sitemap: um erro de critério (v8 sem
  // proteção válida, proteção divergente da base) derruba o prebuild aqui, com uma única
  // mensagem, em vez de ser capturado como "falha ao buscar o sitemap" e reaparecer
  // depois no registro. O filtro e o registro usam esta mesma seleção.
  const selecionadas = calcularSelecao(ROOT);
  const base = lerApiUrl();
  const url = `${base}/sitemap.xml`;
  const inicio = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    const xmlBruto = await res.text();
    if (!xmlBruto.includes('<urlset')) throw new Error('resposta não parece um sitemap XML válido');

    const totalBruto = (xmlBruto.match(/<loc>/g) ?? []).length;
    const { xml: xmlFiltrado, removidas, semCache } = filtrarParoquiasSemHtml(xmlBruto, selecionadas);

    // Base do XML (não hardcoded): staging e prod usam hosts diferentes, e o
    // SitemapController já resolveu isso via FrontendBaseUrl. Reaproveitamos a mesma.
    const baseUrl = (xmlFiltrado.match(/<loc>(https?:\/\/[^/]+)/)?.[1] ?? '').replace(/\/$/, '');
    const { xml, adicionadas } = baseUrl
      ? adicionarLandingsDeIntencao(xmlFiltrado, baseUrl)
      : { xml: xmlFiltrado, adicionadas: 0 };

    mkdirSync(join(ROOT, 'public'), { recursive: true });
    writeFileSync(join(ROOT, 'public', 'sitemap.xml'), xml, 'utf-8');

    const total = (xml.match(/<loc>/g) ?? []).length;
    console.log(`[sitemap-estatico] ${totalBruto} URLs de ${url} → public/sitemap.xml (${Date.now() - inicio}ms).`);
    if (semCache) {
      console.warn('[sitemap-estatico] cache .prerender-cache/paroquias.json ausente — filtro de cobertura de paróquias NÃO aplicado.');
    } else {
      console.log(`[sitemap-estatico] filtro de cobertura: ${removidas} URL(s) de paróquia sem HTML removida(s), ${total} restantes.`);
    }
    if (adicionadas) console.log(`[sitemap-estatico] ${adicionadas} landing(s) estática(s) adicionada(s) (missa-agora, missas-especiais/natal).`);
  } catch (err) {
    console.warn(`[sitemap-estatico] falha ao buscar ${url} (${err?.message ?? err}) — build segue sem regenerar o sitemap.`);
  } finally {
    clearTimeout(timer);
  }
  // Fora do try: o registro do critério não depende do sitemap da API, e um erro de
  // critério (v8 sem proteção válida) deve derrubar o prebuild, não virar aviso.
  registrarCriterio(selecionadas);
}

/** Grava o registro do prebuild e loga critério e janelas (ver gravarRegistroCriterio). */
function registrarCriterio(selecionadas) {
  const registro = gravarRegistroCriterio(ROOT, process.env, selecionadas);
  if (!registro) return;
  const { criterio } = registro;
  const demanda = lerDemanda(ROOT);
  console.log(
    criterio === 'v8'
      ? `[prerender-paroquias] critério: V8 (${ARQUIVO_PROTECAO} + ${ARQUIVO_DEMANDA}, teto dinâmico, ${registro.paroquias} paróquias).`
      : criterio === 'demanda'
        ? `[prerender-paroquias] critério do resto: DEMANDA (${ARQUIVO_DEMANDA}, ${demanda.length} paróquias).`
        : `[prerender-paroquias] critério do resto: QUALIDADE (sem ${ARQUIVO_DEMANDA} ou ${VARIAVEL_CRITERIO}=qualidade).`,
  );
  console.log(`[prerender-paroquias] registro do critério → ${ARQUIVO_REGISTRO}.`);
  const janelaDemanda = lerJanelaDemanda(ROOT);
  const protecao = criterio === 'v8' ? lerProtecao(ROOT) : null;
  if (janelaDemanda) console.log(`[prerender-paroquias] janela da demanda: ${janelaDemanda.inicio} a ${janelaDemanda.fim}.`);
  if (protecao) {
    const { sitemap, searchConsole } = protecao.fontes;
    console.log(`[prerender-paroquias] proteção: Search Console ${searchConsole.inicio} a ${searchConsole.fim}; sitemap ${sitemap.url} de ${sitemap.data}.`);
  }
  const avisos = avaliarJanelas({
    demanda: janelaDemanda,
    protecao: protecao?.fontes.searchConsole,
    hoje: new Date().toISOString().slice(0, 10),
  });
  for (const aviso of avisos) console.warn(`⚠ [prerender-paroquias] ${aviso}.`);
}

// Erro fora da busca do sitemap (critério, proteção, registro): uma mensagem e exit 1,
// sem stack trace — a busca do sitemap continua tolerante a falha, tratada dentro de main.
main().catch((err) => {
  console.error(`\n❌ ${err?.message ?? err}`);
  process.exit(1);
});
