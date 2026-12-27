import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparar, lerCsv } from './comparar-ano-novo.mjs';

const CAB = 'data,horario,dia_semana,nome_missa,observacao,missa_id,igreja_id,igreja,uf,cidade,cidade_slug,bairro,slug,ativo,deletado_em';
const linha = ({ data = '2026-12-31', hora = '18:00', obs = '', id = 1, igreja = 'São José', uf = 'SP', cidade = 'sao-paulo', slug = 'sao-jose', ativo = 1, deletado = '' } = {}) =>
  `${data},${hora},4,Véspera de Ano-Novo,${obs},9,${id},${igreja},${uf},São Paulo,${cidade},Sé,${slug},${ativo},${deletado}`;
const csv = (...linhas) => lerCsv([CAB, ...linhas].join('\r\n') + '\r\n');

const lista = (...igrejas) => ({
  geradoEm: '2026-12-27T00:00:00Z', ano: 2026,
  dias: [{ data: '2026-12-31', total: igrejas.length, ufs: [{ uf: 'SP', total: igrejas.length, cidades: [{ nome: 'São Paulo', igrejas }] }] }],
});
const igreja = (slug = 'sao-jose', horarios = [{ hora: '18:00', nota: '' }]) =>
  ({ nome: slug, link: `/paroquia/sp/sao-paulo/${slug}`, bairro: 'Sé', horarios });

test('lê campo entre aspas com vírgula, aspas e quebra de linha, e ignora o BOM', () => {
  const [r] = lerCsv('\uFEFFa,b\n"x, ""y""\nz",2\n');
  assert.deepEqual(r, { a: 'x, "y"\nz', b: '2' });
});

test('CSV e lista iguais: nada a apontar', () => {
  const r = comparar(csv(linha()), lista(igreja()));
  assert.deepEqual(
    [r.horariosFaltantes, r.igrejasFaltantes, r.foraDoCsv, r.duplicados, r.semPaginaPublica].map((x) => x.length),
    [0, 0, 0, 0, 0]);
});

test('horário novo em igreja que já está na lista é horário faltante, não igreja faltante', () => {
  const r = comparar(csv(linha(), linha({ hora: '20:00' })), lista(igreja()));
  assert.deepEqual(r.horariosFaltantes.map((l) => l.horario), ['20:00']);
  assert.equal(r.igrejasFaltantes.length, 0);
});

test('igreja do CSV sem nenhum horário na lista é igreja faltante', () => {
  const r = comparar(csv(linha(), linha({ id: 2, slug: 'outra' })), lista(igreja()));
  assert.deepEqual(r.igrejasFaltantes.map((l) => l.igreja_id), ['2']);
  assert.equal(r.horariosFaltantes.length, 1);
});

test('mesmo horário com observação diferente conta como faltante', () => {
  const r = comparar(csv(linha({ obs: 'Na capela' })), lista(igreja()));
  assert.equal(r.horariosFaltantes.length, 1);
});

test('aponta o que está na lista e não está no CSV', () => {
  const r = comparar(csv(linha()), lista(igreja(), igreja('fantasma')));
  assert.deepEqual(r.foraDoCsv.map((x) => x.link), ['/paroquia/sp/sao-paulo/fantasma']);
});

test('aponta horário repetido no CSV (mesma igreja, data e hora)', () => {
  const r = comparar(csv(linha(), linha()), lista(igreja()));
  assert.deepEqual(r.duplicados.map((d) => [d.origem, d.igreja_id, d.vezes]), [['csv', '1', 2]]);
});

test('aponta horário repetido na lista', () => {
  const h = { hora: '18:00', nota: '' };
  const r = comparar(csv(linha()), lista(igreja('sao-jose', [h, h])));
  assert.deepEqual(r.duplicados.map((d) => [d.origem, d.vezes]), [['lista', 2]]);
});

test('inativa, apagada ou sem slug vão para "sem página pública", não para faltantes', () => {
  const r = comparar(
    csv(linha({ id: 2, slug: 'a', ativo: 0 }), linha({ id: 3, slug: 'b', deletado: '2026-12-01' }), linha({ id: 4, slug: '' }), linha({ id: 5, cidade: 'NULL' })),
    lista());
  assert.deepEqual(r.semPaginaPublica.map((l) => [l.igreja_id, l.motivo]),
    [['2', 'inativa'], ['3', 'apagada'], ['4', 'sem slug'], ['5', 'sem cidade']]);
  assert.equal(r.horariosFaltantes.length, 0);
});

test('com o CSV anterior, aponta as igrejas novas', () => {
  const r = comparar(csv(linha(), linha({ id: 2, slug: 'outra' })), lista(igreja()), csv(linha()));
  assert.deepEqual(r.igrejasNovas.map((l) => l.igreja_id), ['2']);
});

test('recusa CSV sem as colunas do SELECT da auditoria', () => {
  assert.throws(() => comparar(lerCsv('a,b\n1,2\n'), lista()), /colunas/);
});
