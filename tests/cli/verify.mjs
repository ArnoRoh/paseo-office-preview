import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { z } from 'zod';

const version = '4.6.7';
const cli = import.meta.dirname;
const project = path.resolve(cli, '../..');
const json = file => JSON.parse(readFileSync(file, 'utf8'));

export function verifyDependencies() {
  const pkg = json(path.join(cli, 'package.json'));
  assert.equal(pkg.dependencies.zod, version);
  assert.equal(pkg.overrides.zod, '$zod');
  assert.equal(pkg.dependencies['@getpaseo/cli'], '0.21.1');
  for (const [root, lock] of [[project, 'npm-shrinkwrap.json'], [cli, 'package-lock.json']]) {
    const { packages } = json(path.join(root, lock));
    const expected = path.join(root, 'node_modules/zod/package.json');
    assert.deepEqual(Object.keys(packages).filter(p => p.endsWith('/zod')), ['node_modules/zod']);
    assert.equal(packages['node_modules/zod'].version, version);
    assert.equal(json(expected).version, version);
    for (const [dir, entry] of Object.entries(packages)) {
      if (root === cli && dir) {
        assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//);
        assert.match(entry.integrity, /^sha512-/);
      }
      const file = path.join(root, dir, 'package.json');
      if (!existsSync(file) && entry.optional) continue;
      if (entry.dependencies?.zod || entry.peerDependencies?.zod) {
        assert.equal(createRequire(file).resolve('zod/package.json'), expected, dir);
      }
    }
  }
  assert.deepEqual(z.core.version, { major: 4, minor: 6, patch: 7 });
  console.log('Both locks and all Zod consumers resolve 4.6.7.');
}

// The official server evaluator must supply this exact runtime to the bundle.
export function checkSchemas(contracts) {
  for (const { contract } of contracts.values()) {
    for (const schema of [contract.input, contract.output]) {
      assert.equal(schema._zod.version, z.core.version, contract.name);
    }
  }
}
