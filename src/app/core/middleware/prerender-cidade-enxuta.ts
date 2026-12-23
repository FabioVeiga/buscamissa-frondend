/**
 * Igrejas da página de CIDADE sem o que ela não lê — só no prerender (A2, 03/11/2026).
 *
 * O `ng-state` de `/missas/sp/sao-paulo` tinha 1,72 MB de 3,32 MB, acima do limite de
 * 2 MB que o Googlebot lê por URL. O mesmo objeto alimenta o render do servidor e o
 * TransferState (ver PrerenderCidadeInterceptor), então o HTML e a hidratação continuam
 * iguais: só sai o que nenhum componente da cidade lê. A API não muda, e a navegação no
 * browser (fora do prerender) segue recebendo a resposta completa.
 *
 * Lista de REMOÇÃO, não de permissão: um campo novo que a cidade passe a usar nunca é
 * cortado por engano. Os removidos são lidos só no detalhe da paróquia, na home ou no
 * /missa-agora — e o detalhe busca o próprio endpoint, sem reaproveitar este objeto.
 */

/** Campos da igreja que a página de cidade não lê. */
export const CAMPOS_IGREJA_FORA_DA_CIDADE = [
  'redesSociais',
  'contato',
  'paroco',
  'circunscricao',
  'reportarProblema',
  'sessoes',
  'alteracao',
] as const;

/**
 * Campos da missa que a página de cidade não lê. O selo usa `statusConfianca`,
 * `ultimaValidacao` e `fontePrincipal`, que FICAM; estes são textos e notas
 * derivados que só o detalhe, a home e o /missa-agora mostram.
 *
 * `descricaoRecorrencia` (16/12/2026): só o detalhe da paróquia a lê; a cidade calcula a
 * recorrência por `tipoRecorrencia`, `semanasDoMes` e `diaDoMes`, que FICAM. Somava
 * 110 KB em /missas/sp/sao-paulo, que chegou a 1.815.585 B e parou o build.
 */
export const CAMPOS_MISSA_FORA_DA_CIDADE = [
  'descricaoConfianca',
  'fonteLabel',
  'nivelConfianca',
  'scoreConfianca',
  'descricaoRecorrencia',
  // A cidade não lê o id da missa (35 KB em São Paulo).
  'id',
  // A cidade não mostra a observação da missa; o detalhe da paróquia busca o próprio endpoint.
  'observacao',
] as const;

/**
 * Flags da missa cujo `false` é o padrão: com `semNulos`, saem quando `false`. A página
 * só as lê por truthiness (ausente = `false`). `substituiMissasDoDia` veio com a data
 * específica (API #133, 11/11/2026): sozinho somava 77 KB (29 B × 2.663 missas) ao HTML
 * de /missas/sp/sao-paulo e levou a página a 1,86 MB, acima do limite de 1,8 MB.
 */
export const CAMPOS_MISSA_FALSE_PADRAO = ['substituiMissasDoDia'] as const;

/**
 * Do `endereco`, a página de cidade lê só estes (bairro no card; coordenadas na
 * distância, no "Como chegar" e no mapa; uf e cidadeSlug no link da paróquia). Aqui é
 * lista de PERMISSÃO: o objeto é pequeno e todo o uso está mapeado.
 */
export const CAMPOS_ENDERECO_DA_CIDADE = ['bairro', 'latitude', 'longitude', 'uf', 'cidadeSlug'] as const;

/**
 * Missa de data única que já passou: a cidade não a mostra, e elas só se acumulariam.
 * A folga de um dia cobre o build em UTC e o visitante em fuso atrás.
 */
function dataJaPassou(data: unknown): boolean {
  if (typeof data !== 'string') return false;
  return data.slice(0, 10) < new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
}

type Objeto = Record<string, unknown>;

const ehObjeto = (v: unknown): v is Objeto => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Cópia rasa sem os campos removidos e, se `semNulos`, sem as chaves de valor `null`.
 * Arrays (inclusive vazias) e objetos aninhados ficam: o código da cidade usa
 * `.length` e acesso encadeado neles.
 */
function enxugarObjeto(o: Objeto, remover: readonly string[], semNulos: boolean): Objeto {
  const saida: Objeto = {};
  for (const [chave, valor] of Object.entries(o)) {
    if (remover.includes(chave)) continue;
    if (semNulos && valor === null) continue;
    saida[chave] = valor;
  }
  return saida;
}

function enderecoDaCidade(endereco: Objeto, semNulos: boolean): Objeto {
  const saida: Objeto = {};
  for (const chave of CAMPOS_ENDERECO_DA_CIDADE) {
    if (!(chave in endereco)) continue;
    if (semNulos && endereco[chave] === null) continue;
    saida[chave] = endereco[chave];
  }
  return saida;
}

/**
 * Igrejas para o prerender da página de cidade. Não altera a entrada (o bulk em
 * memória é compartilhado entre as rotas do build).
 *
 * `endereco` fica só com CAMPOS_ENDERECO_DA_CIDADE. `semNulos` tira as chaves `null`
 * da igreja, de `endereco` e de cada missa. A página
 * trata `null` e ausente do mesmo jeito (`!= null`, `??`, truthiness; o único `!==
 * undefined`, em mass-time.utils, cai em `false` nos dois casos) — o spec de paridade
 * (`prerender-cidade-enxuta.spec.ts`) compara o DOM renderizado nos três formatos.
 */
export function enxugarIgrejasCidade(igrejas: unknown, { semNulos = true }: { semNulos?: boolean } = {}): unknown {
  if (!Array.isArray(igrejas)) return igrejas;
  return igrejas.map((igreja) => {
    if (!ehObjeto(igreja)) return igreja;
    const saida = enxugarObjeto(igreja, CAMPOS_IGREJA_FORA_DA_CIDADE, semNulos);
    if (ehObjeto(saida['endereco'])) saida['endereco'] = enderecoDaCidade(saida['endereco'], semNulos);
    if (Array.isArray(saida['missas'])) {
      saida['missas'] = saida['missas'].filter((m) => !(ehObjeto(m) && dataJaPassou(m['data']))).map((m) => {
        if (!ehObjeto(m)) return m;
        const missa = enxugarObjeto(m, CAMPOS_MISSA_FORA_DA_CIDADE, semNulos);
        if (semNulos) {
          for (const chave of CAMPOS_MISSA_FALSE_PADRAO) if (missa[chave] === false) delete missa[chave];
          // A página mostra só o dia da validação: os microssegundos somavam 17 KB em São Paulo.
          const validacao = missa['ultimaValidacao'];
          if (typeof validacao === 'string') missa['ultimaValidacao'] = validacao.replace(/\.\d+/, '');
        }
        return missa;
      });
    }
    return saida;
  });
}
