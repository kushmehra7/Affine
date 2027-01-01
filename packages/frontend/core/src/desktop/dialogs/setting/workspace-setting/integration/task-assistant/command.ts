/** Used by `docs/task-mcp.md` and the `/signoff` skill too. */
export const TOKEN_VARIABLE = 'AFFINE_TASKS_TOKEN';

/**
 * The single quotes keep the variable's name in Claude Code's settings instead
 * of the token, in PowerShell as well as in bash and zsh.
 */
export const claudeCommand = (url: string) =>
  `claude mcp add --transport http --scope user affine-tasks ${url} --header 'Authorization: Bearer \${${TOKEN_VARIABLE}}'`;
