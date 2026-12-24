import { getConfidenceLevel } from '../../../../shared/utils/mass-time.utils';
import {
  chaveData,
  descrever,
  ehDataEspecifica,
  ehSemanal,
  formatarHora,
} from '../../../../shared/utils/recorrencia-missa';

const DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/**
 * Todos os horários de uma igreja em uma linha, para a lista compacta de São Paulo:
 * "Dom 7h, 9h30 · Sáb 17h · 1ª sexta-feira do mês, 15h · 25/12 10h".
 *
 * A lista não tem o selo do cartão, então o aviso de horário não validado vai no texto,
 * pela mesma regra do selo (getConfidenceLevel).
 */
export function resumirHorarios(missas: any[] | null | undefined, agora: Date = new Date()): string {
  const hoje = chaveData(agora);
  const validas = (missas ?? [])
    .filter((m) => !ehDataEspecifica(m) || (m.data ?? '').slice(0, 10) >= hoje)
    .sort((a, b) => (a.horario ?? '').localeCompare(b.horario ?? ''));

  const porDia = new Map<number, string[]>();
  for (const m of validas.filter(ehSemanal)) {
    porDia.set(m.diaSemana, [...(porDia.get(m.diaSemana) ?? []), formatarHora(m.horario)]);
  }
  const semanais = [...porDia.keys()]
    .sort((a, b) => a - b)
    .map((dia) => `${DIAS_CURTOS[dia]} ${porDia.get(dia)!.join(', ')}`);

  const mensais = validas.filter((m) => !ehSemanal(m) && !ehDataEspecifica(m)).map((m) => descrever(m));

  const especiais = validas
    .filter(ehDataEspecifica)
    .sort((a, b) => a.data.localeCompare(b.data))
    .map((m) => `${m.data.slice(8, 10)}/${m.data.slice(5, 7)} ${formatarHora(m.horario)}`);

  const texto = [...semanais, ...mensais, ...especiais].join(' · ');
  if (!texto) return '';

  const semSelo = validas.filter((m) => getConfidenceLevel(m) === 'unverified').length;
  if (!semSelo) return texto;
  return `${texto} (${semSelo === validas.length ? 'não validado' : 'parte não validada'})`;
}
