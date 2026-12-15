type BackgroundJobEnvironment = {
  NODE_ENV?: string;
  MGL_LOCAL_DEV?: string;
  MGL_LOCAL_BACKGROUND_JOBS?: string;
};

/** Local content processing and workforce mail require explicit opt-in. */
export function shouldStartBackgroundJobs(environment: BackgroundJobEnvironment): boolean {
  return environment.NODE_ENV === "production" ||
    environment.MGL_LOCAL_DEV !== "true" ||
    environment.MGL_LOCAL_BACKGROUND_JOBS === "true";
}
