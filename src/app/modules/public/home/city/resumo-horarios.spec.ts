import { resumirHorarios } from './resumo-horarios';

describe('resumirHorarios (lista compacta de São Paulo)', () => {
  const HOJE = new Date(2026, 11, 24, 12, 0);
  const validada = { statusConfianca: 2 };
  const semanal = (diaSemana: number, horario: string, extra: object = validada) => ({ diaSemana, horario, ...extra });

  it('agrupa por dia, de domingo a sábado, em ordem de horário', () => {
    const missas = [semanal(6, '17:00:00'), semanal(0, '18:00:00'), semanal(0, '07:00:00'), semanal(0, '09:30:00')];
    expect(resumirHorarios(missas, HOJE)).toBe('Dom 7h, 9h30, 18h · Sáb 17h');
  });

  it('missa mensal diz a semana do mês, sem parecer semanal', () => {
    const missas = [semanal(5, '15:00:00', { ...validada, tipoRecorrencia: 1, semanasDoMes: 1 })];
    expect(resumirHorarios(missas, HOJE)).toBe('1ª sexta-feira do mês, 15h');
  });

  it('data específica: só as de hoje em diante, com dia e mês', () => {
    const data = (d: string, horario: string) => ({ horario, tipoRecorrencia: 3, data: d, ...validada });
    const missas = [data('2027-01-01', '10:00:00'), data('2026-12-23', '19:00:00'), data('2026-12-24', '19:00:00')];
    expect(resumirHorarios(missas, HOJE)).toBe('24/12 19h · 01/01 10h');
  });

  it('avisa quando nenhum, ou só parte, dos horários é validado', () => {
    const semSelo = { statusConfianca: 0, fontePrincipal: 0 };
    expect(resumirHorarios([semanal(0, '08:00', semSelo)], HOJE)).toBe('Dom 8h (não validado)');
    expect(resumirHorarios([semanal(0, '08:00', semSelo), semanal(1, '19:00')], HOJE))
      .toBe('Dom 8h · Seg 19h (parte não validada)');
  });

  it('sem missa para mostrar, devolve vazio', () => {
    expect(resumirHorarios([], HOJE)).toBe('');
    expect(resumirHorarios(undefined, HOJE)).toBe('');
  });
});
