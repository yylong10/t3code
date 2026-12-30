import * as NodeServices from "@effect/platform-node/NodeServices";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach, vi } from "vite-plus/test";

import { makeGiteeDriver } from "./giteeDriver.ts";

const target = { cwd: ".", host: "gitee.com", repository: "owner/project", number: 7 };
const timestamp = "2026-12-10T08:00:00+08:00";
const pull = {
  number: 7,
  title: "Example",
  body: null,
  state: "open",
  html_url: "https://gitee.com/owner/project/pulls/7",
  head: { ref: "feature", sha: "reviewed", repo: { full_name: "owner/project" } },
  base: { ref: "master" },
  user: { login: "author" },
  assignees: [{ login: "reviewer" }],
  created_at: timestamp,
  updated_at: timestamp,
};
const layer = Layer.mergeAll(
  NodeServices.layer,
  TestSourceControlHost.layer({
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      sourceControlHosts: { gitee: { token: "settings-token" } },
    },
  }),
);
const make = makeGiteeDriver.pipe(
  Effect.provideService(HostProcess.Environment, { GITEE_TOKEN: "test-token" }),
);
afterEach(() => vi.unstubAllGlobals());

it.effect("reads Gitee PRs and uses native approval and merge endpoints", () => {
  let state = "open";
  const writes: Array<{ path: string; method: string; body: unknown }> = [];
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://gitee.com");
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer settings-token");
    assert.isFalse(url.searchParams.has("access_token"));
    if (init.method !== "GET") {
      writes.push({
        path: url.pathname,
        method: init.method!,
        body: init.body == null ? null : JSON.parse(String(init.body)),
      });
      if (init.method === "PATCH") state = JSON.parse(String(init.body)).state;
      return new Response(null, { status: 204 });
    }
    if (url.pathname.endsWith("/user")) return Response.json({ login: "reviewer" });
    if (url.pathname.endsWith("/project")) return Response.json({ permissions: { push: true } });
    if (url.pathname.endsWith("/files"))
      return Response.json([
        {
          filename: "a.txt",
          patch: {
            diff: "@@ -1 +1 @@\n-old\n+new",
            old_path: "a.txt",
            new_path: "a.txt",
            new_file: false,
            renamed_file: false,
            deleted_file: false,
            too_large: false,
          },
        },
      ]);
    if (url.pathname.endsWith("/collaborators"))
      return Response.json([{ login: "author" }, { login: "reviewer" }]);
    if (url.pathname.endsWith("/pulls")) return Response.json([pull]);
    return Response.json({ ...pull, state });
  });
  return Effect.gen(function* () {
    const { pullRequests, discovery, sourceControl } = yield* make;
    assert.equal(discovery.type, "api");
    assert.equal(
      sourceControl.repositoryNameFromRemoteUrl?.("git@gitee.com:owner/project.git"),
      target.repository,
    );
    const listed = yield* pullRequests.listChangeRequests({
      ...target,
      state: "all",
      involvement: "all",
      viewer: "reviewer",
      limit: 20,
    });
    assert.equal(listed.items[0]?.number, 7);
    const detail = yield* pullRequests.getChangeRequest(target);
    assert.include(detail.viewerPermissions.verdicts, "approve");
    assert.equal(detail.createdAt, "2026-12-10T00:00:00.000Z");
    const diff = yield* pullRequests.getDiff(target);
    assert.include(diff.patch, "+new");
    const stale = yield* Effect.result(
      pullRequests.runAction({ ...target, action: "merge", expectedHeadSha: "stale" }),
    );
    assert.equal(stale._tag, "Failure");
    assert.deepEqual(writes, []);
    yield* pullRequests.submitReview({
      ...target,
      expectedHeadSha: "reviewed",
      verdict: "approve",
      body: "",
      comments: [],
    });
    yield* pullRequests.runAction({
      ...target,
      action: "merge",
      mergeMethod: "squash",
      expectedHeadSha: "reviewed",
    });
    const candidates = yield* pullRequests.listReviewerCandidates(target);
    assert.deepEqual(
      candidates.candidates.map(({ login, isRequested }) => ({ login, isRequested })),
      [{ login: "reviewer", isRequested: true }],
    );
    const reviewers = [{ id: "reviewer", kind: "user" as const }];
    yield* pullRequests.setReviewerRequest({ ...target, reviewers, requested: true });
    yield* pullRequests.setReviewerRequest({ ...target, reviewers, requested: false });
    yield* pullRequests.comment({ ...target, body: "Please check the edge case." });
    yield* pullRequests.runAction({ ...target, action: "close" });
    assert.equal((yield* pullRequests.getChangeRequest(target)).state, "closed");
    yield* pullRequests.runAction({ ...target, action: "reopen" });
    assert.equal((yield* pullRequests.getChangeRequest(target)).state, "open");
    assert.deepEqual(writes, [
      {
        path: "/api/v5/repos/owner/project/pulls/7/review",
        method: "POST",
        body: { force: false },
      },
      {
        path: "/api/v5/repos/owner/project/pulls/7/merge",
        method: "PUT",
        body: { merge_method: "squash" },
      },
      {
        path: "/api/v5/repos/owner/project/pulls/7/assignees",
        method: "POST",
        body: { assignees: "reviewer" },
      },
      { path: "/api/v5/repos/owner/project/pulls/7/assignees", method: "DELETE", body: null },
      {
        path: "/api/v5/repos/owner/project/pulls/7/comments",
        method: "POST",
        body: { body: "Please check the edge case." },
      },
      { path: "/api/v5/repos/owner/project/pulls/7", method: "PATCH", body: { state: "closed" } },
      { path: "/api/v5/repos/owner/project/pulls/7", method: "PATCH", body: { state: "open" } },
    ]);
  }).pipe(Effect.provide(layer));
});

it.effect("refuses to send credentials to other hosts", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  return Effect.gen(function* () {
    const { pullRequests } = yield* make;
    const result = yield* Effect.result(
      pullRequests.getChangeRequestSummary!({ ...target, host: "example.com" }),
    );
    assert.equal(result._tag, "Failure");
    assert.equal(fetch.mock.calls.length, 0);
  }).pipe(Effect.provide(layer));
});

it.effect("denies merge and approval for a read-only account before sending writes", () => {
  const fetch = vi.fn((input: string | URL, init: RequestInit) => {
    const path = new URL(input).pathname;
    assert.equal(init.method, "GET");
    if (path.endsWith("/user")) return Promise.resolve(Response.json({ login: "reader" }));
    if (path.endsWith("/project"))
      return Promise.resolve(Response.json({ permissions: { push: false } }));
    return Promise.resolve(Response.json(pull));
  });
  vi.stubGlobal("fetch", fetch);
  return Effect.gen(function* () {
    const { pullRequests } = yield* make;
    const detail = yield* pullRequests.getChangeRequest(target);
    assert.deepEqual(detail.viewerPermissions.actions, []);
    assert.deepEqual(detail.viewerPermissions.verdicts, ["comment"]);
    const merge = yield* Effect.result(pullRequests.runAction({ ...target, action: "merge" }));
    const review = yield* Effect.result(
      pullRequests.submitReview({ ...target, verdict: "approve", body: "", comments: [] }),
    );
    if (merge._tag !== "Failure" || review._tag !== "Failure")
      assert.fail("Expected both operations to fail");
    assert.equal(merge.failure.reason, "forbidden");
    assert.equal(review.failure.reason, "forbidden");
  }).pipe(Effect.provide(layer));
});
