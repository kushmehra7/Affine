const { execFileSync } = require('node:child_process');

const { buildSchema } = require('graphql');

const { version } = require('./package.json');

/**
 * The web app talks to AFFiNE's unmodified server, so the types and operations
 * here are made from the schema of that release and not from the one in
 * `packages/backend`, which has our own additions for development.
 *
 * The version follows this package's, which AFFiNE raises with each release.
 * Set `AFFINE_SCHEMA_REF` to try another tag or commit.
 */
const ref = process.env.AFFINE_SCHEMA_REF || `v${version}`;

function readOfficialSchema() {
  try {
    return execFileSync(
      'git',
      ['show', `${ref}:packages/backend/server/src/schema.gql`],
      { cwd: __dirname, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
    );
  } catch (error) {
    throw new Error(
      `Cannot read the schema of AFFiNE ${ref} from git. In a shallow clone, fetch the tag first: git fetch --depth 1 https://github.com/toeverything/AFFiNE.git tag ${ref}`,
      { cause: error }
    );
  }
}

/** Also the loader that `codegen.yml` names. */
module.exports = () => buildSchema(readOfficialSchema());
module.exports.ref = ref;
module.exports.readOfficialSchema = readOfficialSchema;
