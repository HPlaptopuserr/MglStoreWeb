import assert from "node:assert/strict";
import test from "node:test";
import { shouldStartBackgroundJobs } from "./background-jobs";

test("local development does not start content processing or workforce mail without opt-in", () => {
  assert.equal(shouldStartBackgroundJobs({ NODE_ENV: "development", MGL_LOCAL_DEV: "true" }), false);
  assert.equal(shouldStartBackgroundJobs({ MGL_LOCAL_DEV: "true", MGL_LOCAL_BACKGROUND_JOBS: "false" }), false);
  assert.equal(shouldStartBackgroundJobs({ MGL_LOCAL_DEV: "true", MGL_LOCAL_BACKGROUND_JOBS: "true" }), true);
});

test("production content and mail workers remain enabled even with an accidental local flag", () => {
  assert.equal(shouldStartBackgroundJobs({ NODE_ENV: "production", MGL_LOCAL_DEV: "true" }), true);
  assert.equal(shouldStartBackgroundJobs({ NODE_ENV: "production", MGL_LOCAL_DEV: "true", MGL_LOCAL_BACKGROUND_JOBS: "false" }), true);
  assert.equal(shouldStartBackgroundJobs({}), true);
});
