import { test } from 'node:test';
import assert from 'node:assert/strict';
import { destinosAceitos } from './destinos-redirect-detalhes.mjs';

const SAGRADA = '/paroquia/sp/sao-paulo/paroquia-sagrada-familia';

test('CEP reatribuído: só o destino histórico vale, com ou sem paróquia no cache', () => {
  assert.deepEqual(destinosAceitos('02856110', ['/paroquia/sp/sao-paulo/outra']), [SAGRADA]);
  assert.deepEqual(destinosAceitos('02856110', undefined), [SAGRADA]);
});

test('demais CEPs seguem o cache', () => {
  assert.deepEqual(destinosAceitos('02755000', ['/a']), ['/a']);
  assert.equal(destinosAceitos('02755000', undefined), null);
});
