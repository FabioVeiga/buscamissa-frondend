import { readdirSync, readFileSync, statSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  MAX_PAROQUIAS_PRERENDER,
  CEPS_COM_CITACAO_EXTERNA,
  ARQUIVO_REGISTRO,
  conferirRegistro,
  contarCidades,
  criterioAtivo,
  calcularSelecao,
  registroDaSelecao,
  validarRegistro,
} from './lib/selecionar-paroquias-prerender.mjs';
import { tetoParoquias } from './lib/orcamento-arquivos.mjs';
import { destinosAceitos } from './lib/destinos-redirect-detalhes.mjs';

/**
 * Guard-rail do prerender (Auditoria2 / Fases 2, 2.5 e 3). Roda no postbuild, depois
 * do prerender das cidades (/missas), das paróquias (/paroquia) e da HOME (raiz + /home).
 *
 * Se a API estiver com problema durante o build, o componente assa o SEU estado de
 * erro ("Não foi possível / Tentar novamente") no HTML estático — e o `ng build`
 * sai 0 mesmo assim. Sem esta trava, o site publicaria páginas de erro para o
 * Google indexar. Aqui contamos quantas páginas ficaram em estado de erro e
 * ABORTAMOS o build (exit 1) se QUALQUER seção passar do limiar.
 *
 * Não falha quando ZERO páginas foram prerenderizadas numa seção: isso é o fallback
 * seguro (API fora → getPrerenderParams vazio → segue CSR), não um erro a barrar.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// Marcador do estado de erro dos componentes (botão "Tentar novamente").
const MARCADOR_ERRO = 'Tentar novamente';
// Limiar tolerado de páginas de erro (falhas transientes pontuais acontecem).
const LIMIAR = 0.02; // 2%

// Seções prerenderizadas com estado de erro auditável (city, details e home).
// A home mora na raiz `''` (browser/index.html) e é verificada à parte, por não
// ficar numa subpasta. `home/index.html` hoje é só a página de redirect para `/`.
// 'missas' cobre também os hubs de Estado (/missas/{uf}, Fase 3). Os `missa-{dia}`
// são as landings/hubs/folhas da árvore de intenção (Fase 3), uma pasta por dia.
const DIAS_INTENCAO = ['domingo', 'segunda-feira', 'terca-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sabado'];

/**
 * Hubs de descoberta. Só `/cidades` chega a assar o marcador de erro — `/estados`
 * degrada para a lista estática de UFs e `/dias` não consome API. Entram os três
 * mesmo assim porque a checagem é barata e porque a página que HOJE não tem estado
 * de erro pode ganhar um amanhã, e ninguém lembraria de voltar aqui. O risco real
 * dos três é a PÁGINA SUMIR, coberto pela checagem de presença mais abaixo.
 */
const HUBS = ['cidades', 'estados', 'dias'];

const SECOES = ['missas', 'paroquia', ...HUBS, ...DIAS_INTENCAO.map((d) => `missa-${d}`)];

/** Acha dist/<app>/browser, varrendo os apps sob dist/. */
function acharBrowserDir(base) {
  if (!existsSync(base)) return null;
  for (const app of readdirSync(base)) {
    const p = join(base, app, 'browser');
    if (existsSync(p) && statSync(p).isDirectory()) return p;
  }
  return null;
}

/** Acha dist/<app>/browser/<secao>, varrendo os apps sob dist/. */
function acharPastaSecao(base, secao) {
  const browser = acharBrowserDir(base);
  if (!browser) return null;
  const p = join(browser, secao);
  return existsSync(p) && statSync(p).isDirectory() ? p : null;
}

function listarIndexHtml(dir) {
  const out = [];
  for (const nome of readdirSync(dir)) {
    const full = join(dir, nome);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...listarIndexHtml(full));
    else if (nome === 'index.html') out.push(full);
  }
  return out;
}

const distBase = join(ROOT, 'dist');
let algumFalhou = false;
let algoVerificado = false;

for (const secao of SECOES) {
  const dir = acharPastaSecao(distBase, secao);
  if (!dir) {
    console.log(`[guard-rail] nenhuma página de "${secao}" prerenderizada — nada a verificar (segue CSR).`);
    continue;
  }

  algoVerificado = true;
  const arquivos = listarIndexHtml(dir);
  const total = arquivos.length;
  let comErro = 0;
  const exemplos = [];
  for (const f of arquivos) {
    if (readFileSync(f, 'utf-8').includes(MARCADOR_ERRO)) {
      comErro++;
      if (exemplos.length < 10) exemplos.push(f.replace(dir, secao).replace('/index.html', ''));
    }
  }

  const ratio = total ? comErro / total : 0;
  const pct = (ratio * 100).toFixed(1);
  console.log(`[guard-rail] "${secao}" prerenderizadas: ${total} | em estado de erro: ${comErro} (${pct}%) | limiar: ${(LIMIAR * 100).toFixed(0)}%`);

  if (ratio > LIMIAR) {
    algumFalhou = true;
    console.error(`\n❌ [guard-rail] ${comErro}/${total} páginas de "${secao}" (${pct}%) foram assadas em ESTADO DE ERRO — acima do limiar de ${(LIMIAR * 100).toFixed(0)}%.`);
    console.error(`   Causa provável: rate limit (429) da API durante o prerender. Verifique o endpoint bulk (/v2/seo/cidades ou /v2/seo/paroquias) e o interceptor de prerender.`);
    console.error('   Exemplos:');
    for (const e of exemplos) console.error(`     - ${e}`);
  }
}

// Raiz `''` (browser/index.html): pode ser o shell CSR (pré-Fase 3) ou a home
// prerenderizada. Em qualquer caso, não pode conter o marcador de erro.
const browserDir = acharBrowserDir(distBase);
if (browserDir) {
  const raiz = join(browserDir, 'index.html');
  if (existsSync(raiz)) {
    algoVerificado = true;
    if (readFileSync(raiz, 'utf-8').includes(MARCADOR_ERRO)) {
      algumFalhou = true;
      console.error(`\n❌ [guard-rail] a raiz (index.html) foi assada em ESTADO DE ERRO.`);
    } else {
      console.log('[guard-rail] raiz (index.html): OK.');
    }
  }
}

// ── HOME na raiz: canonical `/` e `/home` só como redirect ─────────────────
//
// Até 10/2026 a home vivia em /home com canonical /home, e o Google ignorou isso:
// consolidou tudo em `/`. O código passou a dizer o mesmo. O acordo tem três
// metades e cada uma regride calada: a raiz voltar a declarar /home (ou perder a
// canonical), `home/index.html` voltar a ser uma cópia da home em 200, ou a regra
// 301 sumir da config. Qualquer uma reabre a duplicata `/` × `/home`.
if (browserDir) {
  const falhas = [];
  const raiz = join(browserDir, 'index.html');
  const htmlRaiz = existsSync(raiz) ? readFileSync(raiz, 'utf-8') : '';
  if (!htmlRaiz) {
    falhas.push('raiz (index.html) ausente do dist');
  } else {
    const canonical = htmlRaiz.match(/rel="canonical"\s+href="([^"]*)"/)?.[1] ?? '';
    const titulo = htmlRaiz.match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
    if (canonical !== 'https://buscamissa.com.br/') {
      falhas.push(`canonical da raiz é "${canonical}" (esperado "https://buscamissa.com.br/")`);
    }
    if (!titulo || titulo === 'BuscaMissa | Encontre ou cadastre missas') {
      falhas.push(`<title> da raiz ausente ou genérico do shell: "${titulo}"`);
    }
    if (!/<h1[\s>]/.test(htmlRaiz)) falhas.push('<h1> ausente na raiz');
  }

  // O prerender da rota `home` (redirectTo) assa uma página de meta refresh. Se
  // alguém trocar o redirect por um componente, aqui nasce de novo a 2ª cópia.
  const arqHome = join(browserDir, 'home', 'index.html');
  if (existsSync(arqHome) && !/http-equiv="refresh"\s+content="0;\s*url=\/"/.test(readFileSync(arqHome, 'utf-8'))) {
    falhas.push('home/index.html não é a página de redirect para "/" — seria uma 2ª cópia da home em 200');
  }

  // Config lida do DIST, como no bloco de /detalhes: prova que a regra chegou ao
  // artefato publicado. Sem `statusCode: 301` explícito o SWA emite 302.
  const caminhoConfig = join(browserDir, 'staticwebapp.config.json');
  const regraHome = existsSync(caminhoConfig)
    ? (JSON.parse(readFileSync(caminhoConfig, 'utf8')).routes ?? []).find((r) => r.route === '/home')
    : undefined;
  if (!regraHome || regraHome.redirect !== '/' || regraHome.statusCode !== 301) {
    falhas.push(`regra "/home" → "/" (301) ausente ou divergente na config do dist: ${JSON.stringify(regraHome ?? null)}`);
  }

  algoVerificado = true;
  if (falhas.length === 0) {
    console.log('[home] raiz com canonical "/", /home em redirect e 301 na config: OK.');
  } else {
    algumFalhou = true;
    console.error('\n❌ [home] a identidade da home divergiu:');
    for (const f of falhas) console.error(`     - ${f}`);
    console.error('   `/` e `/home` voltariam a competir como duas cópias da mesma página.');
  }
}

// ── Guard-rail de PRESENÇA dos hubs ────────────────────────────────────────
//
// `/cidades`, `/estados` e `/dias` são UMA página cada, então cobertura proporcional
// não diz nada sobre elas — ou existe, ou não existe. E a ausência é silenciosa: ao
// contrário de `/missas/*` e `/paroquia/*`, estas rotas continuam no
// `navigationFallback`, então uma página faltante NÃO vira 404 chamativo. O proxy
// responde 200 com o HTML da HOME, e o Google recebe `/cidades` como mais uma cópia
// da home com canonical=/home — o mesmo estrago de 2026-08-13, sem nenhum sinal
// vermelho no build.
//
// São também as três páginas que concentram a linkagem interna para os hubs de
// estado e para as landings de dia: perder uma corta a trilha de crawl inteira.
for (const hub of HUBS) {
  const dir = acharPastaSecao(distBase, hub);
  const arquivo = dir ? join(dir, 'index.html') : null;
  if (arquivo && existsSync(arquivo)) {
    console.log(`[presença] "/${hub}": OK.`);
    continue;
  }
  algumFalhou = true;
  console.error(`\n❌ [presença] "/${hub}" NÃO foi prerenderizada — index.html ausente do dist.`);
  console.error('   A rota segue no navigationFallback, então isso não vira 404: o proxy devolve');
  console.error('   200 com o HTML da HOME e o Google indexa uma duplicata com canonical=/home.');
  console.error('   Verifique se a rota continua no app.routes.ts e se o prerender a alcançou.');
}

// ── Landing de INTENÇÃO: `/missa-agora` ────────────────────────────────────
//
// Primeira landing de intenção prerenderizada (ver app.routes.server.ts). A
// verificação aqui é NOMINAL e mais estrita que a dos hubs, por dois motivos:
//
//  1. A rota é UMA página só — cobertura proporcional não diz nada sobre ela.
//  2. O que a torna valiosa é o CONTEÚDO assado, não a existência do arquivo. Ela
//     tem um histórico de fragilidade específico: um `setInterval` sem guard no
//     componente impedia o Angular de estabilizar e derrubava o prerender. Se
//     alguém reintroduzir um timer sem guard, o sintoma NÃO é um erro chamativo —
//     é a página voltar a cair no navigationFallback e o Google receber de novo o
//     `index.csr.html` de ~5,7 KB, com title genérico e sem canonical.
//
// Por isso conferimos o miolo de SEO campo a campo, e não só a presença do arquivo.
const MISSA_AGORA_MINIMO_PALAVRAS = 120;
const dirMissaAgora = acharPastaSecao(distBase, 'missa-agora');
const arqMissaAgora = dirMissaAgora ? join(dirMissaAgora, 'index.html') : null;

if (!arqMissaAgora || !existsSync(arqMissaAgora)) {
  algumFalhou = true;
  console.error('\n❌ [intenção] "/missa-agora" NÃO foi prerenderizada — index.html ausente do dist.');
  console.error('   A rota segue no navigationFallback: isso não vira 404, o Google recebe o shell');
  console.error('   CSR (~5,7 KB, title genérico, sem canonical, sem h1) e a landing perde o valor.');
  console.error('   Verifique o RenderMode.Prerender em src/app/app.routes.server.ts e se algum');
  console.error('   timer sem guard de browser voltou ao missa-agora.component.ts.');
} else {
  const html = readFileSync(arqMissaAgora, 'utf-8');

  // Texto visível: tira script/style antes de contar, senão o gtag/Clarity inline
  // do index.html sozinho já passaria de qualquer limiar.
  const corpo = html.includes('<body') ? html.slice(html.indexOf('<body')) : html;
  const texto = corpo
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const palavras = texto ? texto.split(' ').length : 0;

  const titulo = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
  const canonical = html.match(/rel="canonical"\s+href="([^"]*)"/)?.[1] ?? '';
  const temH1 = /<h1[\s>]/.test(html);

  const falhas = [];
  // Title genérico = o shell venceu. É o sinal mais barato de regressão.
  if (!titulo || titulo === 'BuscaMissa | Encontre ou cadastre missas') {
    falhas.push(`<title> ausente ou genérico do shell: "${titulo}"`);
  }
  if (canonical !== 'https://buscamissa.com.br/missa-agora') {
    falhas.push(`canonical errado ou ausente: "${canonical}"`);
  }
  if (!temH1) falhas.push('<h1> ausente');
  if (palavras < MISSA_AGORA_MINIMO_PALAVRAS) {
    falhas.push(`só ${palavras} palavras de texto visível (mínimo ${MISSA_AGORA_MINIMO_PALAVRAS})`);
  }

  algoVerificado = true;
  if (falhas.length === 0) {
    console.log(`[intenção] "/missa-agora": OK — title, canonical, h1 e ${palavras} palavras.`);
  } else {
    algumFalhou = true;
    console.error('\n❌ [intenção] "/missa-agora" foi gerada, mas sem o conteúdo que a torna útil:');
    for (const f of falhas) console.error(`     - ${f}`);
    console.error('   Uma landing de intenção sem title/canonical/h1 próprios não se distingue do');
    console.error('   shell CSR para o Google — o arquivo existir não basta.');
  }
}

// ── Missas especiais: `/missas-especiais/natal` ─────────────────────────────
//
// Está no sitemap (gerar-sitemap.mjs), então precisa existir no dist com SEO próprio.
// Os dados carregam no navegador; o prerender é só a casca (h1, datas, texto fixo).
{
  const dirEspeciais = acharPastaSecao(distBase, 'missas-especiais');
  const arq = dirEspeciais ? join(dirEspeciais, 'natal', 'index.html') : null;
  if (!arq || !existsSync(arq)) {
    algumFalhou = true;
    console.error('\n❌ [especiais] "/missas-especiais/natal" NÃO foi prerenderizada — index.html ausente do dist.');
    console.error('   Ela está no sitemap: verifique o RenderMode.Prerender em src/app/app.routes.server.ts.');
  } else {
    const html = readFileSync(arq, 'utf-8');
    const titulo = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
    const canonical = html.match(/rel="canonical"\s+href="([^"]*)"/)?.[1] ?? '';
    const falhas = [];
    if (!titulo || titulo === 'BuscaMissa | Encontre ou cadastre missas') falhas.push(`<title> ausente ou genérico: "${titulo}"`);
    if (canonical !== 'https://buscamissa.com.br/missas-especiais/natal') falhas.push(`canonical errado ou ausente: "${canonical}"`);
    if (!/<h1[\s>]/.test(html)) falhas.push('<h1> ausente');
    // Com Missas de Natal no cadastro, a lista tem de estar no HTML, com links.
    const listaArq = join(process.cwd(), 'public', 'natal-lista.json');
    const lista = existsSync(listaArq) ? JSON.parse(readFileSync(listaArq, 'utf-8')) : null;
    for (const dia of lista?.dias ?? []) {
      const link = dia.ufs[0].cidades[0].igrejas[0].link;
      if (!html.includes(`href="${link}"`)) falhas.push(`lista de ${dia.data} ausente do HTML (sem link ${link})`);
    }
    // O Google lê só os primeiros 2 MB do HTML. Aviso, não falha: não vale barrar o deploy.
    const bytes = Buffer.byteLength(html);
    if (bytes > 2 * 1024 * 1024) console.warn(`⚠ [especiais] HTML com ${bytes} bytes, acima dos 2 MB que o Google lê.`);
    algoVerificado = true;
    if (falhas.length === 0) {
      console.log('[especiais] "/missas-especiais/natal": OK — title, canonical e h1.');
    } else {
      algumFalhou = true;
      console.error('\n❌ [especiais] "/missas-especiais/natal" foi gerada sem o SEO esperado:');
      for (const f of falhas) console.error(`     - ${f}`);
    }
  }
}

// `/estados` degrada para uma lista ESTÁTICA das 27 UFs quando a API falha (ver
// `aplicarFallbackEstatico` em estados.component.ts). Isso não aciona o marcador de
// erro — a página parece perfeita — mas assa links para UFs que podem não ter hub
// `/missas/{uf}` no dist, e sem os totais de cada estado. Comparar a contagem de
// links com o que o cache prometeu é o que distingue "lista real" de "fallback".
const estadosDoCache = lerCache('estados.json');
const dirEstados = acharPastaSecao(distBase, 'estados');
if (estadosDoCache && dirEstados) {
  const html = readFileSync(join(dirEstados, 'index.html'), 'utf-8');
  const links = new Set([...html.matchAll(/href="\/missas\/([a-z]{2})"/g)].map((m) => m[1]));
  const esperadas = new Set(estadosDoCache.filter((e) => e?.uf).map((e) => e.uf.toLowerCase()));
  console.log(`[estados] UFs linkadas: ${links.size} | esperadas pelo cache: ${esperadas.size}`);
  if (links.size !== esperadas.size) {
    algumFalhou = true;
    console.error(`\n❌ [estados] a página linka ${links.size} UFs, mas o cache prometeu ${esperadas.size}.`);
    console.error('   Sintoma típico do fallback estático das 27 UFs: a página assa bonita, sem');
    console.error('   marcador de erro, mas com links para estados que não têm hub no dist.');
  }
}

// ── Guard-rail de COBERTURA ────────────────────────────────────────────────
//
// O guard-rail acima só pega páginas assadas EM ERRO. Ele deixa passar o modo de
// falha que de fato chegou à produção: uma seção com ZERO páginas. Em 2026-08-13
// as 988 páginas `/missas/{uf}/{cidade}` estavam TODAS ausentes do dist de prod —
// `getPrerenderParams` caiu no fallback vazio de `/v2/seo/routes` e o build saiu 0.
// Como o proxy responde 200 com o HTML da HOME para qualquer rota não prerenderizada,
// o Google recebeu 988 cópias da home com canonical=/home.
//
// Aqui comparamos o que foi ASSADO com o que o prebuild PROMETEU (.prerender-cache).
// É auto-calibrado: não há número mágico para desatualizar.
//
// CACHE AUSENTE É FALHA DURA, não "checagem pulada". Essa era a segunda metade do
// mesmo buraco: `/paroquia/*` e `/missas/*` saíram do `navigationFallback`, então
// página não prerenderizada = 404 numa URL REAL. E o cache some exatamente quando a
// API falha — ou seja, o guard se desligava justo no cenário em que o estrago
// acontece. Sem o cache não há como afirmar que a cobertura está correta, e "não sei"
// tem que barrar o deploy, não liberá-lo.
const COBERTURA_MINIMA = 0.9;

// Critério do postbuild, calculado uma vez. Configuração inválida (valor desconhecido na
// variável, v8 sem arquivo de proteção válido) encerra aqui com a mensagem do erro, em
// vez de estourar com stack trace no meio da verificação de cobertura.
let criterioPostbuild;
try {
  criterioPostbuild = criterioAtivo(ROOT);
} catch (err) {
  console.error(`\n❌ [criterio] configuração do prerender de paróquias inválida: ${err.message}`);
  process.exit(1);
}

/** Espelha exatamente o universo de app.routes.server.ts (paroquiasDoDisco/cidadesDoDisco). */
const esperadoPorSecao = {
  missas: () => {
    const cidades = lerCache('cidades.json');
    const estados = lerCache('estados.json');
    // Os DOIS são obrigatórios: cidades.json alimenta /missas/{uf}/{cidade} e
    // estados.json alimenta /missas/{uf}. Faltando um, metade da seção some do dist
    // e vira 404. Antes bastava um dos dois existir para a checagem rodar.
    if (!cidades || !estados) return null;
    // A pasta "missas" acumula os dois níveis: /missas/{uf} e /missas/{uf}/{cidade}.
    return cidades.filter((c) => c?.uf && c?.cidadeSlug).length
      + estados.filter((e) => e?.uf).length;
  },
  // Paróquias ELEGÍVEIS (com horário), limitadas pelo mesmo teto — importado de
  // selecionar-paroquias-prerender.mjs, não mais copiado à mão. Contamos só a
  // CONTAGEM, não repetimos o algoritmo de seleção: o teto é determinístico, então
  // basta `min(elegíveis, teto)` para saber quantas páginas deveriam existir — e
  // assim não há um segundo lugar com o critério de ranking, que poderia divergir em
  // silêncio do original.
  // No critério V8 o teto é o do orçamento de arquivos (depende do nº de cidades), não
  // a constante: contar contra 1.900 deixaria passar até 10% de paróquias faltando.
  paroquia: () => {
    const lista = lerCache('paroquias.json');
    if (!lista) return null;
    const elegiveis = lista.filter(
      (p) => p?.uf && p?.cidadeSlug && p?.slug && (p?.igreja?.missas?.length ?? 0) > 0,
    ).length;
    if (criterioPostbuild !== 'v8') return Math.min(elegiveis, MAX_PAROQUIAS_PRERENDER);
    const cidades = lerCache('cidades.json');
    if (!cidades) return null;
    return Math.min(elegiveis, tetoParoquias({ cidades: contarCidades(cidades) }));
  },
};

function lerCache(arquivo) {
  const caminho = join(ROOT, '.prerender-cache', arquivo);
  if (!existsSync(caminho)) return null;
  try {
    return JSON.parse(readFileSync(caminho, 'utf-8'));
  } catch {
    return null;
  }
}

// Consistência entre etapas: o sitemap (prebuild) registrou critério e seleção; aqui
// recalculamos com o ambiente do postbuild. Divergência = HTML e sitemap gerados com
// critérios diferentes (variável só em uma etapa, arquivo trocado no meio do build).
if (lerCache('paroquias.json')) {
  let erros;
  try {
    // O registro é o que os workers de prerender usaram (paroquiasDoDisco): estrutura,
    // versão, integridade e origem conferidas antes de comparar com o recálculo.
    const arquivoRegistro = join(ROOT, ARQUIVO_REGISTRO);
    const { dados: registro, erro } = existsSync(arquivoRegistro)
      ? validarRegistro(readFileSync(arquivoRegistro, 'utf-8'), readFileSync(join(ROOT, '.prerender-cache', 'paroquias.json'), 'utf-8'))
      : { dados: null };
    erros = erro
      ? [`registro inválido: ${erro}`]
      : conferirRegistro(registro, registroDaSelecao(criterioPostbuild, calcularSelecao(ROOT)));
  } catch (err) {
    erros = [err.message];
  }
  if (erros.length) {
    algumFalhou = true;
    console.error(`\n❌ [criterio] seleção de paróquias inconsistente entre prebuild e postbuild (${ARQUIVO_REGISTRO}):`);
    for (const e of erros) console.error(`   - ${e}`);
  } else {
    console.log(`[criterio] seleção de paróquias igual no prebuild e no postbuild (${criterioPostbuild}).`);
  }
}

for (const [secao, contar] of Object.entries(esperadoPorSecao)) {
  const esperado = contar();

  // Cache ausente/ilegível: não dá para verificar cobertura, e estas seções estão
  // fora do navigationFallback. Barra o deploy.
  if (esperado === null) {
    algumFalhou = true;
    console.error(`\n❌ [cobertura] "${secao}": cache do prebuild AUSENTE ou ilegível em .prerender-cache/.`);
    console.error('   Sem ele não há como afirmar que as páginas desta seção foram geradas — e como');
    console.error('   ela está fora do navigationFallback, cada página faltante é 404 numa URL real.');
    console.error('   Rode o prebuild (scripts/baixar-bulk-prerender.mjs) antes do build.');
    continue;
  }

  // Zero prometido também barra: nenhum ambiente real tem zero cidade ou zero
  // paróquia, então isso é sintoma de cache corrompido, não estado legítimo.
  if (esperado === 0) {
    algumFalhou = true;
    console.error(`\n❌ [cobertura] "${secao}": o cache do prebuild prometeu ZERO páginas.`);
    console.error('   Nenhum ambiente real tem essa seção vazia — cache corrompido ou API degradada.');
    continue;
  }

  const dir = acharPastaSecao(distBase, secao);
  const gerado = dir ? listarIndexHtml(dir).length : 0;
  const ratio = gerado / esperado;
  console.log(
    `[cobertura] "${secao}": ${gerado}/${esperado} páginas (${(ratio * 100).toFixed(1)}%) | mínimo: ${(COBERTURA_MINIMA * 100).toFixed(0)}%`,
  );

  if (ratio < COBERTURA_MINIMA) {
    algumFalhou = true;
    console.error(
      `\n❌ [cobertura] "${secao}" prerenderizou ${gerado} de ${esperado} páginas esperadas.`,
    );
    console.error('   Cada página faltante vira 200 com o HTML da HOME no proxy (duplicata para o Google).');
    console.error('   Verifique o getPrerenderParams da seção em src/app/app.routes.server.ts');
    console.error('   e se o prebuild (baixar-bulk-prerender.mjs) baixou o bulk correspondente.');
  }
}

// --- Paróquias com citação externa (ficha do Google Business Profile) ---------
//
// A checagem de cobertura acima é ESTATÍSTICA: aceita 90% e não olha QUAIS páginas
// saíram. Para estas 16 isso não basta. Elas entram no prerender por um motivo que o
// ranking de qualidade não enxerga — a ficha do Maps da paróquia aponta para
// `buscamissa.com.br/detalhes/{CEP}`, e o destino canônico precisa existir em HTML.
// 14 das 16 NÃO passavam pelo ranking (conf 0 ou 2 com poucas missas), então basta
// alguém mexer no critério de seleção para elas caírem fora outra vez, em silêncio.
//
// Aqui a exigência é nominal e binária: as 16 existem, ou o build para.
//
// CEPS_COM_CITACAO_EXTERNA agora vem de selecionar-paroquias-prerender.mjs — antes
// era copiado à mão aqui e a proteção contra divergência era de MÃO ÚNICA: um CEP
// removido lá derrubava o build (protegido), mas um CEP novo adicionado lá e
// esquecido aqui não falhava (só ficava desprotegido). Com o import, as duas listas
// são a mesma lista — não há mais direção em que possam divergir.

const paroquiasCache = lerCache('paroquias.json');
if (paroquiasCache && browserDir) {
  const normalizarCep = (cep) => String(cep ?? '').replace(/\D/g, '');
  const faltando = [];
  const naoResolvidos = [];
  /** cep → rotas canônicas resolvidas ('/paroquia/uf/cidade/slug'), para o check de redirect. */
  const rotasPorCep = new Map();

  for (const cep of CEPS_COM_CITACAO_EXTERNA) {
    // Replica EXATAMENTE a elegibilidade de calcularSelecao (uf + cidadeSlug + slug +
    // ≥1 missa). Sem o critério de missa, uma paróquia protegida que perde o último
    // horário viraria "destino sem HTML" e abortaria o build — quando na verdade o
    // prerender a excluiu de propósito, porque a página não teria o conteúdo que
    // promete. Esse estado é legítimo e vira aviso em `naoResolvidos`, não falha.
    const alvos = paroquiasCache.filter(
      (p) =>
        p?.uf &&
        p?.cidadeSlug &&
        p?.slug &&
        (p?.igreja?.missas?.length ?? 0) > 0 &&
        normalizarCep(p?.igreja?.endereco?.cep) === cep,
    );
    if (alvos.length === 0) {
      naoResolvidos.push(cep);
      continue;
    }
    for (const p of alvos) {
      const rota = `paroquia/${p.uf.toLowerCase()}/${p.cidadeSlug}/${p.slug}`;
      rotasPorCep.set(cep, [...(rotasPorCep.get(cep) ?? []), `/${rota}`]);
      if (!existsSync(join(browserDir, rota, 'index.html'))) faltando.push(`${cep} → /${rota}`);
    }
  }

  algoVerificado = true;
  // Conta por CEP DISTINTO: um CEP com mais de uma paróquia (7,1% da base colide,
  // nenhum destes 16 hoje) empurra várias rotas para `faltando`, e subtrair o
  // comprimento da lista faria o número mentir — podendo até ficar negativo.
  const cepsComFalha = new Set(faltando.map((f) => f.split(' → ')[0])).size;
  console.log(
    `[citação externa] ${CEPS_COM_CITACAO_EXTERNA.length - cepsComFalha - naoResolvidos.length}/${CEPS_COM_CITACAO_EXTERNA.length} destinos canônicos prerenderizados.`,
  );

  // CEP que sumiu do cache: a paróquia foi removida, teve o CEP corrigido, ou ficou
  // sem missa (e aí é inelegível por design). Não barra o build — mas precisa ser
  // visto, porque a ficha do Maps continua apontando para a URL correspondente.
  if (naoResolvidos.length > 0) {
    console.warn(`⚠️  [citação externa] ${naoResolvidos.length} CEP(s) sem paróquia elegível no cache: ${naoResolvidos.join(', ')}`);
    console.warn('   A ficha do Google Maps dessas paróquias segue apontando para /detalhes/{cep}.');
    console.warn('   Confirme se a paróquia saiu da base ou apenas ficou sem horário cadastrado.');
  }

  if (faltando.length > 0) {
    algumFalhou = true;
    console.error(`\n❌ [citação externa] ${faltando.length} destino(s) canônico(s) SEM HTML:`);
    for (const f of faltando) console.error(`     ${f}`);
    console.error('   Estas paróquias têm a ficha do Google Maps apontando para o BuscaMissa e');
    console.error('   rankeiam em posição ~3. Sem o HTML, o tráfego cai no shell CSR sem canonical.');
    console.error('   Verifique CEPS_COM_CITACAO_EXTERNA em src/app/app.routes.server.ts.');
  }

  // ── 301 de /detalhes/{cep} → destino canônico ───────────────────────────────
  //
  // As 16 regras vivem à mão em src/staticwebapp.config.json, e é de propósito: um
  // 301 fica cacheado no browser de forma quase permanente, então gerar a lista em
  // build — com um fetch que pode degradar, como degradou em 12/08 — daria ao build
  // autoridade para publicar redirect errado E permanente. O preço da lista estática
  // é sair de sincronia em silêncio quando alguém renomeia um slug, e é exatamente
  // esse buraco que este bloco fecha.
  //
  // Lemos a config do DIST, não do src: assim o guard prova de quebra que o arquivo
  // chegou ao artefato que vai ser publicado.
  const caminhoConfig = join(browserDir, 'staticwebapp.config.json');
  if (!existsSync(caminhoConfig)) {
    algumFalhou = true;
    console.error('\n❌ [redirect 301] staticwebapp.config.json não está no dist.');
    console.error('   Sem ele o SWA perde routes, navigationFallback e globalHeaders de uma vez.');
    console.error('   Verifique o bloco "assets" de angular.json.');
  } else {
    const config = JSON.parse(readFileSync(caminhoConfig, 'utf8'));
    const PREFIXO = '/detalhes/';
    const regras = (config.routes ?? []).filter((r) => String(r.route ?? '').startsWith(PREFIXO));
    const cepDaRegra = (r) => String(r.route).slice(PREFIXO.length);

    const esperados = new Set(CEPS_COM_CITACAO_EXTERNA);
    const declarados = new Set(regras.map(cepDaRegra));
    const ausentes = [...esperados].filter((c) => !declarados.has(c));
    const sobrando = [...declarados].filter((c) => !esperados.has(c));
    const semStatus301 = regras.filter((r) => r.statusCode !== 301);
    const destinoErrado = [];

    for (const r of regras) {
      const rotas = destinosAceitos(cepDaRegra(r), rotasPorCep.get(cepDaRegra(r)));
      // CEP sem paróquia elegível já virou aviso acima. Aqui não há verdade contra a
      // qual comparar o destino, então não inventamos uma falha.
      if (!rotas) continue;
      if (!rotas.includes(r.redirect)) {
        destinoErrado.push(`${r.route} → ${r.redirect} (esperado: ${rotas.join(' ou ')})`);
      }
    }

    algoVerificado = true;
    console.log(`[redirect 301] ${regras.length}/${CEPS_COM_CITACAO_EXTERNA.length} regras no artefato final.`);

    if (ausentes.length || sobrando.length || semStatus301.length || destinoErrado.length) {
      algumFalhou = true;
      console.error('\n❌ [redirect 301] regras de /detalhes divergentes em staticwebapp.config.json:');
      for (const c of ausentes) console.error(`     FALTA a regra de /detalhes/${c}`);
      for (const c of sobrando) console.error(`     SOBRA /detalhes/${c} — não está em CEPS_COM_CITACAO_EXTERNA`);
      for (const r of semStatus301) console.error(`     ${r.route} tem statusCode ${r.statusCode ?? '(ausente → vira 302)'}, e precisa ser 301`);
      for (const d of destinoErrado) console.error(`     DESTINO ERRADO: ${d}`);
      console.error('   Um 301 é cacheado pelo browser de forma quase permanente: destino errado');
      console.error('   aqui é caro de desfazer depois. Corrija src/staticwebapp.config.json.');
    }
  }
}

// ── Guard-rail de CONTEÚDO TEMPORAL RELATIVO ───────────────────────────────
//
// O prerender assa arquivo estático que fica no ar de 1 a 4 dias (não há rebuild
// agendado). Qualquer rótulo calculado contra `Date.now()` no build nasce com prazo
// de validade e envelhece calado. Já aconteceu em produção: em 2026-09-09 o Google
// exibia "Próxima missa 18h30 Terça, terça-feira, 8 de setembro" para uma paróquia
// de Brasília (data do build anterior, vencida) e "19h30 Hoje Começa em 2h30" para
// duas cidades — um contador regressivo dentro do índice de busca.
//
// POR QUE NÃO É UM grep POR "Hoje"/"Amanhã" NO HTML INTEIRO
// --------------------------------------------------------
// Seria frágil nos dois sentidos. Falso positivo: "Hoje" e "Amanhã" são rótulos
// LEGÍTIMOS dos botões de filtro da página de cidade, que devem continuar no HTML.
// Falso negativo: um rótulo novo ("Daqui a pouco") passaria batido.
//
// Então o guard mira ELEMENTOS, identificados pela classe que os componentes
// emitem, e verifica o conteúdo de cada um:
//
//   .city-card__dia        (city-card)          → só nome de dia, nunca relativo
//   .city-card__dia--hoje  (city-card)          → a classe modificadora só existe
//                                                 quando o rótulo virou "Hoje"
//   .scoreboard-day        (details-scoreboard) → só nome de dia
//   .scoreboard-data       (details-scoreboard) → só o dia por extenso, sem "N de mês"
//   .city-card__countdown  (city-card)          → não pode existir no prerender
//   .countdown-chip        (countdown-chip)     → não pode existir no prerender
//   .hoje-pill             (details-horarios)   → não pode existir no prerender
//
// Se um componente novo introduzir outro rótulo relativo, ele precisa entrar aqui.
// É deliberado: a lista é o contrato explícito do que pode ser assado.
const SECOES_TEMPORAIS = ['missas', 'paroquia'];

/** Conteúdo dos elementos que carregam a classe informada. */
function conteudoPorClasse(html, classe) {
  const re = new RegExp(
    `<[a-z]+[^>]*class="[^"]*${classe.replace(/[-]/g, '\\-')}[^"]*"[^>]*>([\\s\\S]*?)<\\/[a-z]+>`,
    'gi'
  );
  const out = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    out.push(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  }
  return out;
}

/** O elemento existe no HTML? (para os que não podem ser prerenderizados) */
function temClasse(html, classe) {
  return new RegExp(`class="[^"]*${classe.replace(/[-]/g, '\\-')}[^"]*"`, 'i').test(html);
}

const RELATIVO = /\b(hoje|amanhã)\b/i;
// Forma exata do toLocaleDateString('pt-BR', { weekday, day, month }): o dia por
// extenso é estável e pode ficar; ", 10 de setembro" é a parte que vence.
const DATA_ABSOLUTA = /,\s*\d{1,2}\s+de\s+[a-zç]+/i;

const REGRAS_CONTEUDO = [
  { classe: 'city-card__dia', proibido: RELATIVO, o_que: 'rótulo relativo no dia do card' },
  { classe: 'scoreboard-day', proibido: RELATIVO, o_que: 'rótulo relativo no dia da paróquia' },
  { classe: 'scoreboard-data', proibido: DATA_ABSOLUTA, o_que: 'data absoluta que vence' },
];
const REGRAS_PRESENCA = [
  { classe: 'city-card__dia--hoje', o_que: 'destaque "hoje" resolvido no build' },
  { classe: 'city-card__countdown', o_que: 'contador regressivo do card' },
  { classe: 'countdown-chip', o_que: 'chip de contagem regressiva' },
  { classe: 'hoje-pill', o_que: 'pílula HOJE da grade semanal' },
];

const achadosTemporais = [];
let htmlsVerificados = 0;

for (const secao of SECOES_TEMPORAIS) {
  const dir = acharPastaSecao(distBase, secao);
  if (!dir) continue;
  for (const f of listarIndexHtml(dir)) {
    const html = readFileSync(f, 'utf-8');
    htmlsVerificados++;
    const url = f.replace(dir, secao).replace('/index.html', '');

    for (const r of REGRAS_CONTEUDO) {
      for (const texto of conteudoPorClasse(html, r.classe)) {
        if (r.proibido.test(texto)) {
          if (achadosTemporais.length < 10) {
            achadosTemporais.push(`${url} → .${r.classe} = "${texto}" (${r.o_que})`);
          }
        }
      }
    }
    for (const r of REGRAS_PRESENCA) {
      if (temClasse(html, r.classe)) {
        if (achadosTemporais.length < 10) {
          achadosTemporais.push(`${url} → .${r.classe} presente (${r.o_que})`);
        }
      }
    }
  }
}

if (htmlsVerificados) {
  algoVerificado = true;
  console.log(
    `[temporal] ${htmlsVerificados} página(s) de cidade/paróquia verificadas | rótulos relativos congelados: ${achadosTemporais.length}`
  );
}

if (achadosTemporais.length) {
  algumFalhou = true;
  console.error('\n❌ [temporal] conteúdo relativo ao instante do BUILD no HTML prerenderizado:');
  for (const a of achadosTemporais) console.error(`     ${a}`);
  console.error('   Esse texto congela no arquivo e envelhece até o próximo deploy — já foi');
  console.error('   indexado assim pelo Google. Calcule o rótulo relativo só no browser');
  console.error('   (isPlatformBrowser), mantendo o MESMO elemento no template.');
  console.error('   Ver getDiaLabel/getProximaMissaData em src/app/shared/utils/mass-time.utils.ts.');
}

if (algumFalhou) {
  console.error('\n   Build abortado para não publicar páginas de erro indexáveis.\n');
  process.exit(1);
}

if (algoVerificado) console.log('✓ [guard-rail] prerender saudável.');
else console.log('[guard-rail] nada prerenderizado — nada a verificar.');
