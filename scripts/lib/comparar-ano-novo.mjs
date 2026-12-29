/**
 * Confere o CSV do SELECT de auditoria (uma linha por Missa de 31/12 e 1º/01) contra a
 * lista estática (natal-lista.json). Só lê os dois; não consulta a API nem o banco.
 */
const COLUNAS = ['data', 'horario', 'observacao', 'igreja_id', 'igreja', 'uf', 'cidade_slug', 'slug', 'ativo', 'deletado_em'];

/** CSV com aspas (vírgula, aspas e quebra de linha dentro do campo) → objetos por cabeçalho. */
export function lerCsv(texto) {
  const linhas = [[]];
  let campo = '';
  let aspas = false;
  const s = texto.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (aspas) {
      if (c !== '"') campo += c;
      else if (s[i + 1] === '"') { campo += '"'; i++; }
      else aspas = false;
    } else if (c === '"') aspas = true;
    else if (c === ',') { linhas.at(-1).push(campo); campo = ''; }
    else if (c === '\n') { linhas.at(-1).push(campo); campo = ''; linhas.push([]); }
    else if (c !== '\r') campo += c;
  }
  if (campo || linhas.at(-1).length) linhas.at(-1).push(campo);
  const [cab = [], ...resto] = linhas.filter((l) => l.length);
  return resto.map((l) => Object.fromEntries(cab.map((nome, i) => [nome, l[i] ?? ''])));
}

const limpo = (v) => { const t = String(v ?? '').trim(); return t === 'NULL' ? '' : t; };

function motivoSemPagina(l) {
  if (!['1', 'true'].includes(limpo(l.ativo).toLowerCase())) return 'inativa';
  if (limpo(l.deletado_em)) return 'apagada';
  if (!limpo(l.slug)) return 'sem slug';
  if (!limpo(l.cidade_slug)) return 'sem cidade';
  if (!limpo(l.uf)) return 'sem UF';
  if (!limpo(l.igreja)) return 'sem nome';
  return '';
}

/** Mesmo endereço que scripts/lib/lista-natal.mjs monta. */
const linkDe = (l) => `/paroquia/${limpo(l.uf).toLowerCase()}/${limpo(l.cidade_slug)}/${limpo(l.slug)}`;
const chave = (link, data, hora, nota) => [link, data, hora, nota].join('|');
const chaveDaLinha = (l) => chave(linkDe(l), limpo(l.data).slice(0, 10), limpo(l.horario).slice(0, 5), limpo(l.observacao));

function exigirColunas(linhas) {
  const faltam = COLUNAS.filter((c) => !(c in (linhas[0] ?? {})));
  if (faltam.length) throw new Error(`CSV sem as colunas: ${faltam.join(', ')} (vazio ou de outro SELECT).`);
}

export function comparar(linhas, lista, anteriores = null) {
  exigirColunas(linhas);
  const datas = [`${lista.ano}-12-31`, `${lista.ano + 1}-01-01`];
  const daTemporada = linhas.filter((l) => datas.includes(limpo(l.data).slice(0, 10)));
  const semPaginaPublica = [];
  const elegiveis = [];
  for (const l of daTemporada) {
    const motivo = motivoSemPagina(l);
    if (motivo) semPaginaPublica.push({ ...l, motivo });
    else elegiveis.push(l);
  }

  const naLista = new Map();
  for (const dia of lista.dias) {
    for (const u of dia.ufs) {
      for (const c of u.cidades) {
        for (const ig of c.igrejas) {
          for (const h of ig.horarios) {
            const k = chave(ig.link, dia.data, h.hora, h.nota);
            const item = naLista.get(k)
              ?? naLista.set(k, { link: ig.link, igreja: ig.nome, data: dia.data, horario: h.hora, observacao: h.nota, vezes: 0 }).get(k);
            item.vezes++;
          }
        }
      }
    }
  }

  const linksNaLista = new Set([...naLista.values()].map((x) => x.link));
  const noCsv = new Map();
  for (const l of elegiveis) {
    const k = chaveDaLinha(l);
    noCsv.set(k, [...(noCsv.get(k) ?? []), l]);
  }
  const umaPorIgreja = (ls) => [...new Map(ls.map((l) => [l.igreja_id, l])).values()];

  let igrejasNovas = null;
  if (anteriores) {
    exigirColunas(anteriores);
    const antes = new Set(anteriores.map((l) => l.igreja_id));
    igrejasNovas = umaPorIgreja(elegiveis.filter((l) => !antes.has(l.igreja_id)));
  }

  return {
    totalCsv: daTemporada.length,
    totalLista: naLista.size,
    horariosFaltantes: [...noCsv].filter(([k]) => !naLista.has(k)).map(([, ls]) => ls[0]),
    igrejasFaltantes: umaPorIgreja(elegiveis.filter((l) => !linksNaLista.has(linkDe(l)))),
    igrejasNovas,
    foraDoCsv: [...naLista].filter(([k]) => !noCsv.has(k)).map(([, x]) => x),
    duplicados: [
      ...[...noCsv.values()].filter((ls) => ls.length > 1).map((ls) => ({ origem: 'csv', ...ls[0], vezes: ls.length })),
      ...[...naLista.values()].filter((x) => x.vezes > 1).map((x) => ({ origem: 'lista', ...x })),
    ],
    semPaginaPublica,
  };
}
