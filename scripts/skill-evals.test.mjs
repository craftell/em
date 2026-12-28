import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

// Two branches can each add a case with the same next id, and Git merges both without a conflict. That is how main got two cases with id 58.
test('every emviz skill eval has its own id', async () => {
  const { evals } = JSON.parse(await readFile(new URL('../skills/emviz/evals/evals.json', import.meta.url), 'utf8'));
  const ids = evals.map(({ id }) => id);
  const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
  assert.deepEqual(repeated, [], 'Give each repeated id in skills/emviz/evals/evals.json an unused number');
});
