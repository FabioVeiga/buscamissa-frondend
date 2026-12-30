/**
 * Agenda de Missas especiais: cada CELEBRAÇÃO (igreja + data + hora) é um item, em ordem
 * cronológica. Funções puras; quem busca os dados é a página.
 */
import { linkParoquia } from '../../../shared/utils/church-link.utils';
import { normalizarTexto } from '../../../shared/utils/busca.utils';
import { missasEspeciaisNaData } from '../../../shared/utils/missas-especiais';
import { ListaNatal } from './natal-lista';

export interface Celebracao {
  data: string; // "AAAA-MM-DD"
  hora: string; // "HH:mm", ou "" quando o cadastro não tem hora válida
  igreja: string;
  link: string;
  bairro: string;
  cidade: string;
  uf: string;
  /** Nome da missa ("Missa do Galo"), quando cadastrado. */
  titulo: string;
  nota: string;
  km: number | null;
}

/** Fuso dos estados fora do horário de Brasília. */
const FUSO_UF: Record<string, string> = {
  AC: 'America/Rio_Branco', AM: 'America/Manaus', RO: 'America/Porto_Velho',
  RR: 'America/Boa_Vista', MT: 'America/Cuiaba', MS: 'America/Campo_Grande',
};

const formatadores = new Map<string, Intl.DateTimeFormat>();

/** "AAAA-MM-DDTHH:mm" no relógio de parede do estado, seja qual for o fuso do aparelho. */
export function agoraNaUf(uf: string | null | undefined, agora: Date): string {
  const timeZone = FUSO_UF[(uf ?? '').toUpperCase()] ?? 'America/Sao_Paulo';
  let f = formatadores.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    formatadores.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(agora).map(x => [x.type, x.value]));
  return `${p['year']}-${p['month']}-${p['day']}T${p['hour']}:${p['minute']}`;
}

/** O mesmo relógio como Date local, para as regras de temporada (missas-especiais.ts). */
export function relogioDaUf(uf: string | null | undefined, agora: Date): Date {
  return new Date(`${agoraNaUf(uf, agora)}:00`);
}

/**
 * Tira o que já começou, na hora local de cada igreja. Celebração sem hora fica
 * até o fim do dia: não dá para afirmar que passou.
 */
export function soFuturas(celebracoes: Celebracao[], agora: Date): Celebracao[] {
  const relogios = new Map<string, string>();
  return celebracoes.filter(c => {
    let r = relogios.get(c.uf);
    if (!r) relogios.set(c.uf, r = agoraNaUf(c.uf, agora));
    return `${c.data}T${c.hora || '23:59'}` >= r;
  });
}

const collator = new Intl.Collator('pt-BR');

/** Data, depois hora (sem hora no fim do dia), depois nome da igreja. */
export function ordenar(celebracoes: Celebracao[]): Celebracao[] {
  const chave = (c: Celebracao) => `${c.data}T${c.hora || '99:99'}`;
  return [...celebracoes].sort((a, b) => {
    const ka = chave(a), kb = chave(b);
    return ka < kb ? -1 : ka > kb ? 1 : collator.compare(a.igreja, b.igreja) || (a.link < b.link ? -1 : a.link > b.link ? 1 : 0);
  });
}

const horaValida = (h: unknown): string => {
  const hora = String(h ?? '').slice(0, 5);
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(hora) ? hora : '';
};

function semRepetir(celebracoes: Celebracao[]): Celebracao[] {
  const vistas = new Map(celebracoes.map(c => [`${c.link}|${c.igreja}|${c.data}|${c.hora}|${c.nota}`, c]));
  return [...vistas.values()];
}

/** Celebrações das igrejas devolvidas pela API nas datas pedidas. Missa regular nunca entra. */
export function celebracoesDaApi(igrejas: any[], datas: string[], km: (ig: any) => number | null = () => null): Celebracao[] {
  return semRepetir(igrejas.flatMap(ig => datas.flatMap(data => missasEspeciaisNaData(ig.missas, data).map(m => ({
    data,
    hora: horaValida(m.horario),
    igreja: String(ig.nome ?? '').trim(),
    link: linkParoquia(ig).join('/'),
    bairro: ig.endereco?.bairro?.trim() ?? '',
    cidade: ig.endereco?.localidade?.trim() ?? '',
    uf: String(ig.endereco?.uf ?? '').toUpperCase(),
    titulo: m.nome?.trim() ?? '',
    nota: m.observacao?.trim() ?? '',
    km: km(ig),
  })))));
}

/** Celebrações da lista pronta da página (retrato do último build). */
export function celebracoesDaLista(lista: ListaNatal): Celebracao[] {
  return semRepetir(lista.dias.flatMap(d => d.ufs.flatMap(u => u.cidades.flatMap(c => c.igrejas.flatMap(ig =>
    ig.horarios.map(h => ({
      data: d.data, hora: horaValida(h.hora), igreja: ig.nome, link: ig.link, bairro: ig.bairro,
      cidade: c.nome, uf: u.uf, titulo: '', nota: h.nota, km: null,
    })))))));
}

/** A lista pronta sem o que já passou, com os totais refeitos. */
export function listaSoFutura(lista: ListaNatal, agora: Date): ListaNatal {
  const total = (xs: { total: number }[]) => xs.reduce((n, x) => n + x.total, 0);
  return {
    ...lista,
    dias: lista.dias.map(d => {
      const ufs = d.ufs.map(u => {
        const relogio = agoraNaUf(u.uf, agora);
        const cidades = u.cidades.map(c => ({
          ...c,
          igrejas: c.igrejas
            .map(ig => ({ ...ig, horarios: ig.horarios.filter(h => `${d.data}T${h.hora}` >= relogio) }))
            .filter(ig => ig.horarios.length),
        })).filter(c => c.igrejas.length);
        return { ...u, cidades, total: cidades.reduce((n, c) => n + c.igrejas.length, 0) };
      }).filter(u => u.total);
      return { ...d, ufs, total: total(ufs) };
    }).filter(d => d.total),
  };
}

export interface Opcao { label: string; value: string; }

/** Valores distintos (sem diferenciar acento e maiúscula), em ordem alfabética. */
export function opcoes(valores: string[]): Opcao[] {
  const unicos = new Map<string, string>();
  for (const v of valores) {
    const chave = normalizarTexto(v);
    if (chave && !unicos.has(chave)) unicos.set(chave, v.trim());
  }
  return [...unicos.values()].map(v => ({ label: v, value: v })).sort((a, b) => collator.compare(a.label, b.label));
}

export interface HoraDaAgenda { hora: string; itens: Celebracao[]; }
export interface DiaDaAgenda { data: string; total: number; horas: HoraDaAgenda[]; }

/** Uma página já ordenada, agrupada por data e hora. `totais` conta o dia inteiro, não só a página. */
export function agrupar(pagina: Celebracao[], totais: Map<string, number>): DiaDaAgenda[] {
  const dias: DiaDaAgenda[] = [];
  for (const c of pagina) {
    let dia = dias[dias.length - 1];
    if (dia?.data !== c.data) dias.push(dia = { data: c.data, total: totais.get(c.data) ?? 0, horas: [] });
    let hora = dia.horas[dia.horas.length - 1];
    if (hora?.hora !== c.hora) dia.horas.push(hora = { hora: c.hora, itens: [] });
    hora.itens.push(c);
  }
  return dias;
}
