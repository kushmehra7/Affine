import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildSchema, Kind, parse, validate, visit } from 'graphql';
import { describe, expect, test } from 'vitest';

import * as generated from '../src/graphql';
import * as types from '../src/schema';

/**
 * The web app runs against AFFiNE's unmodified server. One unknown field makes
 * that server refuse the whole request, so everything the app can send is
 * checked here against the schema of the release (see official-schema.cjs).
 *
 *   yarn vitest run packages/common/graphql/tests/official-schema.spec.ts
 */
const { ref, readOfficialSchema } = createRequire(import.meta.url)(
  '../official-schema.cjs'
) as { ref: string; readOfficialSchema: () => string };

const schema = buildSchema(readOfficialSchema());
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const problems = (source: string) =>
  validate(schema, parse(source)).map(error => error.message);

type Operation = { id: string; op: string; query: string };
const operations = Object.values(generated).filter(
  (value): value is Operation => typeof value === 'object' && 'query' in value
);

const SKIPPED = new Set(['node_modules', 'dist', 'lib', 'build', 'target']);
function* sources(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name)) yield* sources(path);
    } else if (/\.(tsx?|[cm]?js|swift|kt)$/.test(entry.name)) {
      yield path;
    }
  }
}

/** GraphQL written by hand, or generated for the native apps. */
const INLINE =
  /(["'`])\s*((?:query|mutation|subscription)\b(?:\s+\w+)?\s*(?:\([^)]*\))?\s*\{[\s\S]*?\})\s*\1/g;
const FRAGMENT = /"(fragment \w+ on \w+ \{[\s\S]*?\})"/g;
const inlineOperations = (code: string) =>
  [...code.matchAll(INLINE)].map(([, , source]) => source);

describe(`GraphQL sent to AFFiNE ${ref}`, () => {
  test('there are operations to check', () => {
    expect(operations.length).toBeGreaterThan(100);
  });

  test.each(operations.map(({ id, query }) => [id, query]))(
    '%s is known to the server',
    (_, query) => {
      expect(problems(query)).toEqual([]);
    }
  );

  test('no source file sends anything else that is unknown', () => {
    const files = [
      ...sources(join(root, 'packages/frontend')),
      ...sources(join(root, 'packages/common/nbstore/src')),
    ].map(path => ({ path, code: readFileSync(path, 'utf8') }));
    const fragments = new Map(
      files.flatMap(({ code }) =>
        [...code.matchAll(FRAGMENT)].map(
          ([, source]) => [/fragment (\w+)/.exec(source)![1], source] as const
        )
      )
    );
    const complete = (source: string) => {
      const used = new Set<string>();
      const add = (text: string) =>
        visit(parse(text), {
          [Kind.FRAGMENT_SPREAD]: ({ name }) => {
            const found = fragments.get(name.value);
            if (!found || used.has(found)) return;
            used.add(found);
            add(found);
          },
        });
      add(source);
      return [source, ...used].join('\n');
    };
    const found = files.flatMap(({ path, code }) =>
      inlineOperations(code).map(source => ({
        file: relative(root, path),
        problems: problems(complete(source)),
      }))
    );
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter(({ problems }) => problems.length)).toEqual([]);
  });

  test('enums have only values the server knows', () => {
    const unknown = Object.entries(types).flatMap(([name, values]) => {
      const type = schema.getType(name);
      const known =
        type && 'getValues' in type
          ? type.getValues().map(({ name }) => name)
          : [];
      return Object.keys(values)
        .filter(value => !known.includes(value))
        .map(value => `${name}.${value}`);
    });
    expect(unknown).toEqual([]);
  });

  test('an operation of our development backend would be noticed', () => {
    const source =
      '`query myModuleAccess { myModuleAccess(workspaceId: "w") }`';
    expect(inlineOperations(source)).toHaveLength(1);
    expect(problems(inlineOperations(source)[0])).not.toEqual([]);
  });
});
