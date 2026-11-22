import { resolve } from 'node:path';
import { createLocalExecutor } from './services/linters/executor';
import { createRunnerServer } from './services/linters/runner-server';

/**
 * Entry point of the linter-runner container (Dockerfile target
 * `linter-runner`). It holds the installed tools and has no network route
 * except the internal one the worker uses to reach it. It never touches the
 * database, Redis, GitHub or a model provider, and it receives no secrets.
 */
const port = Number(process.env.LINTER_RUNNER_PORT || 8080);
const configDir = process.env.LINTER_CONFIG_DIR || resolve(__dirname, '../linters/configs');
const token = process.env.LINTER_RUNNER_TOKEN || undefined;
const concurrency = Math.max(1, Math.min(8, Number(process.env.LINTER_RUNNER_CONCURRENCY) || 2));

const server = createRunnerServer({
  executor: createLocalExecutor({ configDir, prlimit: process.env.LINTER_PRLIMIT !== 'false', tmpRoot: process.env.LINTER_TMP_DIR || undefined }),
  token, concurrency,
});
server.requestTimeout = 330_000;
server.listen(port, '0.0.0.0', () => {
  console.log(`Linter runner listening on ${port}${token ? '' : ' (no LINTER_RUNNER_TOKEN set: relying on the internal network only)'}`);
});
