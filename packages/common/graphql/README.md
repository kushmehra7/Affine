# `GraphQL` client

Auto generated `GraphQL` client for affine.pro

`yarn build` generates `src/schema.ts` and `src/graphql/index.ts` from the `.gql`
files and the schema of AFFiNE's official release, read from its git tag (see
`official-schema.cjs`). The schema in `packages/backend` has additions for our
development backend and is not used.

`tests/official-schema.spec.ts` checks everything the apps can send against that
same official schema:

```sh
yarn vitest run packages/common/graphql/tests/official-schema.spec.ts
```
