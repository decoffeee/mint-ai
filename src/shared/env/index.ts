/**
 * Environment variable access with the project rename in mind.
 *
 * The project standardized on the name **mint-ai**, so config vars are moving
 * from the legacy `VAGENT_*` prefix to `MINT_*`. `envVar("PORT")` reads
 * `MINT_PORT` first and falls back to `VAGENT_PORT`, so existing deployments
 * keep working while the new names take precedence. Callers keep their own
 * defaults and coercion (Number(...), ?? fallback, etc.).
 */
export function envVar(name: string): string | undefined {
  return process.env[`MINT_${name}`] ?? process.env[`VAGENT_${name}`];
}
