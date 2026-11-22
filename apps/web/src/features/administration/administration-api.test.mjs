import assert from 'node:assert/strict';
import { test } from 'node:test';
import { saveConfiguration } from './administration-api.ts';

test('guardar configuración propaga el conflicto y admite una confirmación sin cuerpo', async (t) => {
  let response = Response.json(
    { message: 'Revisión desactualizada.' },
    { status: 409 },
  );
  t.mock.method(globalThis, 'fetch', async (path) =>
    path.endsWith('/csrf') ? Response.json({ csrfToken: 'prueba' }) : response,
  );
  const save = () =>
    saveConfiguration(
      '/categories/id',
      'PATCH',
      { revision: 1 },
      new AbortController().signal,
    );
  await assert.rejects(save, {
    status: 409,
    message: 'Revisión desactualizada.',
  });
  response = new Response(null, { status: 204 });
  await save();
});
