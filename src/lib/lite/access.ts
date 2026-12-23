/**
 * Guard de acceso a QxFlow Reservas Lite.
 * Lite nunca usa la base de datos de producción: solo datos ficticios en memoria/localStorage.
 */

export interface LiteDemoAccessInput {
  nodeEnv?: string;
  vercelEnv?: string;
  publicVercelEnv?: string;
  liteDemoFlag?: string;
  deploymentMode?: string;
}

export function resolveLiteDemoAccess({
  nodeEnv,
  vercelEnv,
  publicVercelEnv,
  liteDemoFlag,
  deploymentMode,
}: LiteDemoAccessInput): boolean {
  if (liteDemoFlag === "1") return true;
  if (deploymentMode === "isolated-demo") return true;

  const productionVercel = vercelEnv === "production" || publicVercelEnv === "production";
  if (productionVercel) return false;

  if (nodeEnv === "development" || nodeEnv === "test") return true;
  if (vercelEnv === "preview" || publicVercelEnv === "preview") return true;
  return false;
}

export function isLiteDemoEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return resolveLiteDemoAccess({
    nodeEnv: env.NODE_ENV,
    vercelEnv: env.VERCEL_ENV,
    publicVercelEnv: env.NEXT_PUBLIC_VERCEL_ENV,
    liteDemoFlag: env.NEXT_PUBLIC_QXFLOW_LITE_DEMO,
    deploymentMode: env.NEXT_PUBLIC_DEPLOYMENT_MODE,
  });
}
