import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anoDoNatal, montarListaNatal } from './lista-natal.mjs';

const agora = new Date('2026-12-23T12:00:00Z');
const especial = (data, horario, observacao = null) => ({ tipoRecorrencia: 3, data, horario, observacao });
const paroquia = (slug, missas, extra = {}) => ({
  uf: 'sp', cidadeSlug: 'sao-paulo', slug,
  igreja: { nome: `Paróquia ${slug}`, missas, endereco: { localidade: 'São Paulo', bairro: 'Sé' } }, ...extra,
});

test('só entra missa de data específica em 24 ou 25/12 do ano corrente', () => {
  const lista = montarListaNatal([
    paroquia('regular', [{ tipoRecorrencia: 1, diaSemana: 4, horario: '19:00:00' }]),
    paroquia('ano-passado', [especial('2025-12-24', '19:00:00')]),
    paroquia('ano-novo', [especial('2026-12-31', '19:00:00')]),
    paroquia('natal', [especial('2026-12-24', '20:00:00'), especial('2026-12-25', '08:00:00')]),
  ], agora);
  assert.deepEqual(lista.dias.map((d) => [d.data, d.total]), [['2026-12-24', 1], ['2026-12-25', 1]]);
  assert.equal(lista.dias[0].ufs[0].cidades[0].igrejas[0].link, '/paroquia/sp/sao-paulo/natal');
});

test('horários em ordem, repetidos saem uma vez, observação preservada', () => {
  const [dia] = montarListaNatal([paroquia('a', [
    especial('2026-12-24', '20:00:00'),
    especial('2026-12-24', '07:00:00', 'Na capela'),
    especial('2026-12-24', '20:00:00'),
  ])], agora).dias;
  assert.deepEqual(dia.ufs[0].cidades[0].igrejas[0].horarios, [
    { hora: '07:00', nota: 'Na capela' }, { hora: '20:00', nota: '' },
  ]);
});

test('sem dados não há dia; em janeiro vale o Natal anterior', () => {
  assert.deepEqual(montarListaNatal([], agora).dias, []);
  assert.equal(anoDoNatal(new Date('2027-01-01T12:00:00Z')), 2026);
});
