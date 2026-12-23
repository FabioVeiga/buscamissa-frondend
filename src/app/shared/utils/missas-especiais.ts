/**
 * Eventos de Missas especiais (Natal, Ano-Novo; depois Páscoa, Corpus Christi...).
 * O vínculo missa ↔ evento é pela DATA: missa de data específica (TipoRecorrencia 3)
 * numa das datas do evento. Nada no banco identifica o evento.
 *
 * Tudo no relógio do navegador: o prerender fica no ar por dias.
 */
import { Mass } from '../../core/interfaces/church.interface';
import { TIPO_RECORRENCIA } from './recorrencia-missa';

export interface DataEvento {
  /** "MM-DD" */
  chave: string;
  rotuloCurto: string; // "24/12"
  titulo: string; // "Véspera de Natal"
}

export interface EventoEspecial {
  slug: string;
  titulo: string;
  tituloFaixa: string;
  datas: DataEvento[];
  /** Janela em que a faixa da Home aparece: "MM-DD" inclusive. Pode virar o ano. */
  ativoDe: string;
  ativoAte: string;
}

export const EVENTO_NATAL: EventoEspecial = {
  slug: 'natal',
  titulo: 'Missas de Natal e Ano-Novo',
  tituloFaixa: 'Missas de Natal e Ano-Novo',
  datas: [
    { chave: '12-24', rotuloCurto: '24/12', titulo: 'Véspera de Natal' },
    { chave: '12-25', rotuloCurto: '25/12', titulo: 'Natal do Senhor' },
    { chave: '12-31', rotuloCurto: '31/12', titulo: 'Véspera de Ano-Novo' },
    { chave: '01-01', rotuloCurto: '01/01', titulo: 'Santa Maria, Mãe de Deus' },
  ],
  ativoDe: '12-01',
  ativoAte: '01-01',
};

export const EVENTOS_ESPECIAIS: EventoEspecial[] = [EVENTO_NATAL];

const pad = (n: number) => String(n).padStart(2, '0');
const mmdd = (d: Date) => `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isoLocal = (d: Date) => `${d.getFullYear()}-${mmdd(d)}`;

/** Ano da temporada do evento que vira o ano: em janeiro, a temporada começou no ano anterior. */
function anoTemporada(evento: EventoEspecial, agora: Date): number {
  const viraAno = evento.ativoDe > evento.ativoAte;
  return viraAno && mmdd(agora) <= evento.ativoAte ? agora.getFullYear() - 1 : agora.getFullYear();
}

/** Data ISO (yyyy-MM-dd) de uma data do evento na temporada corrente. */
export function dataIsoDoEvento(evento: EventoEspecial, chave: string, agora: Date): string {
  const ano = anoTemporada(evento, agora);
  const viraAno = evento.ativoDe > evento.ativoAte;
  const doAnoSeguinte = viraAno && chave <= evento.ativoAte;
  return `${doAnoSeguinte ? ano + 1 : ano}-${chave}`;
}

/** A faixa/destaque do evento deve aparecer agora? */
export function eventoAtivo(evento: EventoEspecial, agora: Date): boolean {
  const hoje = mmdd(agora);
  return evento.ativoDe <= evento.ativoAte
    ? hoje >= evento.ativoDe && hoje <= evento.ativoAte
    : hoje >= evento.ativoDe || hoje <= evento.ativoAte;
}

/**
 * A data ainda pode ser consultada? A API aceita de ontem até hoje + 30 dias;
 * data já passada (antes de hoje) não tem por que ser mostrada.
 */
export function dataConsultavel(iso: string, agora: Date): boolean {
  const hoje = isoLocal(agora);
  const limite = new Date(agora);
  limite.setDate(limite.getDate() + 30);
  return iso >= hoje && iso <= isoLocal(limite);
}

/**
 * Situação de uma data do evento: já passou, consultável agora, ou futura além do
 * limite de consulta da API (hoje + 30 dias). Futura não é "encerrada".
 */
export type SituacaoData = 'passada' | 'disponivel' | 'futura';

export function situacaoData(iso: string, agora: Date): SituacaoData {
  if (iso < isoLocal(agora)) return 'passada';
  return dataConsultavel(iso, agora) ? 'disponivel' : 'futura';
}

/** Primeira data do evento ainda consultável (ou a primeira, se nenhuma for). */
export function dataPadrao(evento: EventoEspecial, agora: Date): DataEvento {
  return evento.datas.find(d => dataConsultavel(dataIsoDoEvento(evento, d.chave, agora), agora)) ?? evento.datas[0];
}

/** Só as missas de data específica naquela data, por horário. Regulares nunca entram. */
export function missasEspeciaisNaData(missas: Mass[] | null | undefined, iso: string): Mass[] {
  return (missas ?? [])
    .filter(m => m.tipoRecorrencia === TIPO_RECORRENCIA.DataEspecifica && (m.data ?? '').slice(0, 10) === iso)
    .sort((a, b) => (a.horario ?? '').localeCompare(b.horario ?? ''));
}

/**
 * O que a pessoa digita → trecho como está no cadastro, que quase sempre traz o nome por extenso
 * e raramente a palavra "Igreja": "Igreja N. Sra. Aparecida" → "Nossa Senhora Aparecida".
 * Mantém acentos e apóstrofos: a API compara o trecho literal (só ignora acento e maiúscula).
 */
export function termoBuscaNome(digitado: string): string {
  return digitado
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^igreja (?:matriz )?(?:d[aeo] )?(?=\S)/i, '')
    .replace(/(^| )(?:(?:n|nsa|nossa)[. ]*(?:s|sra|senhora)|nsa)(?:[. ]+|$)/gi, '$1Nossa Senhora ')
    .replace(/(^| )sto(?:[. ]+|$)/gi, '$1Santo ')
    .replace(/(^| )sta(?:[. ]+|$)/gi, '$1Santa ')
    .replace(/(^| )s[. ]+(?=[bcdfgjlmnpqrstvxz])/gi, '$1São ')
    .trim();
}
