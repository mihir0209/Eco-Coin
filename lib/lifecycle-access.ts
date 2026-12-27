type LifecycleEnvironment = {
  NODE_ENV?: string;
  ECOCOIN_LIFECYCLE_POC?: string;
  VERCEL?: string;
  VERCEL_ENV?: string;
};

export const LIFECYCLE_AUTHORITY = "127.0.0.1:3210";

export function canAccessLifecycleWorkbench(
  environment: LifecycleEnvironment,
  authority: string | null,
): boolean {
  return environment.NODE_ENV === "development" &&
    environment.ECOCOIN_LIFECYCLE_POC === "1" &&
    environment.VERCEL === undefined &&
    environment.VERCEL_ENV === undefined &&
    authority === LIFECYCLE_AUTHORITY;
}
