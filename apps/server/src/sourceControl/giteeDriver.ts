import {
  NonNegativeInt,
  requireSettingsSecretLiteral,
  SourceControlProviderError,
  SourceControlProviderKind,
  type ChangeRequest,
  type PullRequestActor,
  type PullRequestViewerPermissions,
} from "@t3tools/contracts";
import { defineSourceControlDriver } from "@t3tools/source-control-core/server/driver";
import { providerAuth } from "@t3tools/source-control-core/server/discovery";
import {
  PullRequestProviderError,
  type ProviderChangeRequest,
  type PullRequestProviderApi,
} from "@t3tools/source-control-core/server/PullRequestProvider";
import { SourceControlHost } from "@t3tools/source-control-core/server/SourceControlHost";
import {
  SourceControlProvider,
  repositoryPathFromRemoteUrl,
  sourceControlRefFromInput,
  sourceBranch,
} from "@t3tools/source-control-core/server/SourceControlProvider";
import { readSourceControlHostSettings } from "@t3tools/source-control-core/shared/definition";
import { giteeSettings } from "@t3tools/source-control-definitions/registry";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { FetchHttpClient } from "effect/http";

import { GiteeApiError, GiteePullRequest, makeGiteeApi } from "./giteeApi.ts";
import { sourceControlDefinitions } from "./sourceControlDefinitions.ts";

const kind = SourceControlProviderKind.make("gitee");
const host = "gitee.com";
const definition = sourceControlDefinitions.definitions.find((item) => item.kind === kind)!;
const authHint =
  "Save a personal access token under Gitee in T3 Code Settings, or set GITEE_TOKEN on the server.";
const User = Schema.Struct({
  login: Schema.String,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  avatar_url: Schema.optional(Schema.NullOr(Schema.String)),
});
const Repository = Schema.Struct({
  full_name: Schema.optional(Schema.NullOr(Schema.String)),
  default_branch: Schema.optional(Schema.NullOr(Schema.String)),
  owner: Schema.optional(Schema.NullOr(User)),
  permissions: Schema.optional(
    Schema.Struct({
      push: Schema.optional(Schema.Boolean),
      admin: Schema.optional(Schema.Boolean),
    }),
  ),
});
const Pull = Schema.Struct({
  ...GiteePullRequest.fields,
  head: Schema.Struct({
    ...GiteePullRequest.fields.head.fields,
    repo: Schema.optional(Schema.NullOr(Repository)),
  }),
  user: Schema.optional(Schema.NullOr(User)),
  created_at: Schema.String,
  updated_at: Schema.String,
  closed_at: Schema.optional(Schema.NullOr(Schema.String)),
  merged_at: Schema.optional(Schema.NullOr(Schema.String)),
  mergeable: Schema.optional(Schema.NullOr(Schema.Boolean)),
  draft: Schema.optional(Schema.Boolean),
  labels: Schema.optional(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        color: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
  additions: Schema.optional(NonNegativeInt),
  deletions: Schema.optional(NonNegativeInt),
  changed_files: Schema.optional(NonNegativeInt),
  assignees: Schema.optional(Schema.Array(User)),
});
const Comment = Schema.Struct({
  id: Schema.Int,
  body: Schema.NullOr(Schema.String),
  user: Schema.optional(Schema.NullOr(User)),
  created_at: Schema.String,
  updated_at: Schema.optional(Schema.NullOr(Schema.String)),
  path: Schema.optional(Schema.NullOr(Schema.String)),
});
const Commit = Schema.Struct({
  sha: Schema.String,
  commit: Schema.Struct({
    message: Schema.String,
    committer: Schema.Struct({ date: Schema.String }),
  }),
  author: Schema.optional(Schema.NullOr(User)),
});
const File = Schema.Struct({
  filename: Schema.String,
  patch: Schema.optional(
    Schema.NullOr(
      Schema.Union([
        Schema.String,
        Schema.Struct({
          diff: Schema.optional(Schema.NullOr(Schema.String)),
          old_path: Schema.String,
          new_path: Schema.String,
          new_file: Schema.Boolean,
          renamed_file: Schema.Boolean,
          deleted_file: Schema.Boolean,
          too_large: Schema.Boolean,
        }),
      ]),
    ),
  ),
});
const actor = (user: typeof User.Type | null | undefined): PullRequestActor | null =>
  user?.login
    ? { login: user.login, name: user.name ?? null, avatarUrl: user.avatar_url ?? null }
    : null;
const iso = (value: string) =>
  DateTime.make(value).pipe(
    Option.map(DateTime.formatIso),
    Option.getOrElse(() => value),
  );
const repositoryName = (url: string) =>
  /^(?:https?:\/\/(?:[^/@]+@)?gitee\.com\/|ssh:\/\/(?:[^/@]+@)?gitee\.com\/|(?:[^@/:]+@)?gitee\.com:)/iu.test(
    url,
  )
    ? repositoryPathFromRemoteUrl(url)
    : null;

const capabilities = {
  diff: true,
  comment: true,
  search: false,
  actions: ["merge", "close", "reopen"],
  mergeMethods: ["merge", "squash", "rebase"],
  review: { inlineComment: false, reply: false, resolve: false, verdicts: ["comment", "approve"] },
  reviewers: { request: true, listCandidates: true },
  edit: { changeRequest: true, comment: false },
} as const satisfies PullRequestProviderApi["capabilities"];

export const makeGiteeDriver = Effect.gen(function* () {
  const api = yield* makeGiteeApi.pipe(Effect.provide(FetchHttpClient.layer));
  const env = yield* HostProcess.Environment;
  const { git, settings } = yield* SourceControlHost;
  const fs = yield* FileSystem.FileSystem;
  type Request = Omit<Parameters<typeof api>[0], "token" | "owner" | "repository">;
  type Target = { readonly host?: string; readonly repository: string };
  type PullTarget = Target & { readonly number: number };

  const failure = (operation: string, status: number | null, detail: string) =>
    new PullRequestProviderError({
      provider: kind,
      operation,
      reason:
        status === 401
          ? "unauthenticated"
          : status === 403
            ? "forbidden"
            : status === 404
              ? "not-found"
              : status === 429
                ? "rate-limited"
                : "failed",
      detail,
    });

  const request = Effect.fn("Gitee.request")(function* (
    operation: string,
    target: Target,
    options: Request,
  ) {
    if (target.host !== undefined && target.host !== host)
      return yield* failure(operation, null, "Only gitee.com is supported.");
    const configured = yield* settings
      .getWithSecrets(kind)
      .pipe(Effect.mapError(() => failure(operation, null, "Could not read Gitee settings.")));
    const saved = readSourceControlHostSettings(giteeSettings, configured.sourceControlHosts[kind]);
    const literal = yield* requireSettingsSecretLiteral(
      saved.token,
      configured.secretProviders,
    ).pipe(
      Effect.mapError(() =>
        failure(operation, 401, "The configured Gitee secret could not be resolved."),
      ),
    );
    const token = literal?.trim() || env.GITEE_TOKEN?.trim();
    if (!token) return yield* failure(operation, 401, authHint);
    const [owner, repository, extra] = target.repository.split("/");
    if (options.resource !== "user" && (!owner || !repository || extra !== undefined))
      return yield* failure(operation, null, "Expected a Gitee repository named owner/repo.");
    return yield* api({
      ...options,
      owner: owner ?? "",
      repository: repository ?? "",
      token: Redacted.make(token),
    }).pipe(
      Effect.mapError((error: GiteeApiError) =>
        failure(
          operation,
          error.status,
          error.status === null ? error.message : `Gitee returned HTTP ${error.status}.`,
        ),
      ),
    );
  });

  const read = <S extends Schema.Codec<unknown, unknown, never, never>>(
    operation: string,
    target: Target,
    options: Request,
    schema: S,
  ) =>
    request(operation, target, options).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(schema)),
      Effect.catchTags({
        SchemaError: () =>
          Effect.fail(failure(operation, null, "Gitee returned an unexpected response.")),
      }),
    );
  const pull = (target: PullTarget) =>
    read("read PR", target, { resource: "pulls", segments: [target.number] }, Pull);
  const repo = (target: Target) =>
    read("read repository", target, { resource: "repository" }, Repository);
  const viewer = (target: { readonly host?: string }) =>
    read("read account", { ...target, repository: "" }, { resource: "user" }, User).pipe(
      Effect.map((user) => user.login),
    );
  const mutate = (operation: string, target: PullTarget, options: Omit<Request, "resource">) =>
    request(operation, target, { resource: "pulls", emptyResponse: true, ...options }).pipe(
      Effect.asVoid,
    );
  const list = (
    target: Target,
    state: typeof Pull.Type.state | "all",
    page: number,
    perPage: number,
    filters: Readonly<Record<string, string>> = {},
  ) =>
    read(
      "list PRs",
      target,
      {
        resource: "pulls",
        query: {
          ...filters,
          state,
          sort: "updated",
          direction: "desc",
          page: String(page),
          per_page: String(perPage),
        },
      },
      Schema.Array(Pull),
    );
  const row = (target: Target, item: typeof Pull.Type): ProviderChangeRequest => ({
    number: item.number,
    title: item.title,
    url: `https://gitee.com/${target.repository}/pulls/${item.number}`,
    author: actor(item.user),
    headBranch: item.head.ref,
    baseBranch: item.base.ref,
    headRepositoryNameWithOwner: item.head.repo?.full_name ?? null,
    state: item.merged_at ? "merged" : item.state,
    isDraft: item.draft ?? false,
    mergeability: item.mergeable == null ? "unknown" : item.mergeable ? "mergeable" : "conflicting",
    additions: item.additions ?? 0,
    deletions: item.deletions ?? 0,
    createdAt: iso(item.created_at),
    updatedAt: iso(item.updated_at),
    closedAt: item.closed_at ?? null,
    mergedAt: item.merged_at ?? null,
    reviewRequestLogins: item.assignees?.map((user) => user.login) ?? [],
    labels: item.labels?.map(({ name, color }) => ({ name, color: color ?? null })) ?? [],
  });
  const permissions = (
    item: typeof Pull.Type,
    login: string,
    repository: typeof Repository.Type,
  ): PullRequestViewerPermissions => {
    const maintainer =
      repository.permissions?.push === true ||
      repository.permissions?.admin === true ||
      repository.owner?.login === login;
    const author = item.user?.login === login;
    const reviewer = item.assignees?.some((user) => user.login === login) === true;
    return {
      actions:
        item.state === "open"
          ? [
              ...(maintainer ? ["merge" as const] : []),
              ...(maintainer || author ? ["close" as const] : []),
            ]
          : item.state === "closed" && !item.merged_at && (maintainer || author)
            ? ["reopen"]
            : [],
      comment: true,
      resolve: false,
      verdicts:
        item.state === "open" && !author && (reviewer || maintainer)
          ? ["comment", "approve"]
          : ["comment"],
      requestReviewers: item.state === "open" && (maintainer || author),
      editChangeRequest: maintainer || author,
    };
  };
  const withPermissions = (target: PullTarget) =>
    Effect.all([pull(target), viewer(target), repo(target)], { concurrency: "unbounded" }).pipe(
      Effect.map(([item, login, repository]) => ({
        item,
        permissions: permissions(item, login, repository),
      })),
    );
  const unsupported = () =>
    Effect.fail(failure("PR action", null, "This operation is unavailable on Gitee."));
  const comment = (target: PullTarget & { readonly body: string }) =>
    mutate("post comment", target, {
      segments: [target.number, "comments"],
      method: "POST",
      body: { body: target.body },
    });
  const checkHead = (target: PullTarget, item: typeof Pull.Type, expected: string | undefined) =>
    expected === undefined || expected === item.head.sha
      ? Effect.void
      : Effect.fail(
          failure(
            "check PR head",
            null,
            "The PR head changed. Refresh the diff and review it again.",
          ),
        );

  const pullRequests: PullRequestProviderApi = {
    kind,
    capabilities,
    getViewer: viewer,
    servesHost: (name) => name === host,
    readsPublicHostWithoutCheckout: true,
    unavailableRequirement: { missing: authHint, unauthenticated: authHint },
    listChangeRequests: Effect.fn("Gitee.listChangeRequests")(function* (target) {
      const size = 50;
      const limit = Math.min(100, Math.max(1, target.limit));
      const offset = target.cursor?.delivered ?? 0;
      const filters: Record<string, string> = {};
      if (target.involvement === "authored") filters.author = target.viewer;
      if (target.involvement === "reviewing") filters.assignee = target.viewer;
      const items: Array<typeof Pull.Type> = [];
      let page = Math.floor(offset / size) + 1;
      let start = offset % size;
      let continues = false;
      while (items.length < limit) {
        const batch = yield* list(target, target.state, page, size, filters);
        const remaining = limit - items.length;
        items.push(...batch.slice(start, start + remaining));
        continues = batch.length === size || batch.length > start + remaining;
        if (items.length === limit || batch.length < size) break;
        page++;
        start = 0;
      }
      return {
        items: items.map((item) => row(target, item)),
        truncated: false,
        continues,
        cursorAdvance: items.length,
      };
    }),
    getChangeRequest: (target) =>
      withPermissions(target).pipe(
        Effect.map(({ item, permissions }) => ({
          ...row(target, item),
          headSha: item.head.sha,
          body: item.body ?? "",
          changedFiles: item.changed_files ?? 0,
          mergedAt: item.merged_at ?? null,
          closedAt: item.closed_at ?? null,
          reviewers: item.assignees?.flatMap((user) => actor(user) ?? []) ?? [],
          checks: [],
          mergeCapabilities: { merge: true, rebase: true, squash: true },
          viewerPermissions: permissions,
        })),
      ),
    getChangeRequestSummary: (target) =>
      pull(target).pipe(
        Effect.map((item) => ({
          ...row(target, item),
          changedFiles: item.changed_files,
          headSha: item.head.sha,
        })),
      ),
    getViewerPermissions: (target) =>
      withPermissions(target).pipe(Effect.map((result) => result.permissions)),
    getChangeRequestActivity: Effect.fn("Gitee.getChangeRequestActivity")(function* (target) {
      const [comments, commits] = yield* Effect.all(
        [
          read(
            "read comments",
            target,
            {
              resource: "pulls",
              segments: [target.number, "comments"],
              query: { per_page: "100" },
            },
            Schema.Array(Comment),
          ),
          read(
            "read commits",
            target,
            {
              resource: "pulls",
              segments: [target.number, "commits"],
              query: { per_page: "100" },
            },
            Schema.Array(Commit),
          ),
        ],
        { concurrency: "unbounded" },
      );
      return {
        comments: comments.map((item) => ({
          id: String(item.id),
          kind: item.path ? ("review-comment" as const) : ("issue-comment" as const),
          author: actor(item.user),
          body: item.body ?? "",
          createdAt: iso(item.created_at),
          editedAt: item.updated_at ? iso(item.updated_at) : null,
          url: null,
          path: item.path ?? null,
          reviewState: null,
        })),
        commentCount: comments.length,
        commentsTruncated: comments.length >= 100,
        reviewThreads: [],
        commits: commits.map((item) => ({
          oid: item.sha,
          messageHeadline: item.commit.message.split("\n")[0] ?? "",
          committedDate: iso(item.commit.committer.date),
          authors: actor(item.author) ? [actor(item.author)!] : [],
        })),
      };
    }),
    getDiff: (target) => {
      if (target.commit || target.cursor) return unsupported();
      return read(
        "read diff",
        target,
        { resource: "pulls", segments: [target.number, "files"] },
        Schema.Array(File),
      ).pipe(
        Effect.map((files) => ({
          patch: files
            .filter((file) => !target.path || file.filename === target.path)
            .flatMap((file) => {
              const patch = file.patch;
              if (!patch) return [];
              const diff = typeof patch === "string" ? patch : (patch.diff ?? "");
              if (diff.startsWith("diff --git ")) return [diff];
              if (!diff && (typeof patch === "string" || !patch.renamed_file)) return [];
              const oldPath = typeof patch === "string" ? file.filename : patch.old_path;
              const newPath = typeof patch === "string" ? file.filename : patch.new_path;
              const quote = (path: string) => JSON.stringify(path);
              const oldRef = quote("a/" + oldPath);
              const newRef = quote("b/" + newPath);
              const headers = [`diff --git ${oldRef} ${newRef}`];
              if (typeof patch !== "string" && patch.renamed_file) {
                headers.push(`rename from ${quote(oldPath)}`, `rename to ${quote(newPath)}`);
              }
              if (diff && !diff.startsWith("--- ")) {
                headers.push(
                  `--- ${typeof patch !== "string" && patch.new_file ? "/dev/null" : oldRef}`,
                );
                headers.push(
                  `+++ ${typeof patch !== "string" && patch.deleted_file ? "/dev/null" : newRef}`,
                );
              }
              return [[...headers, diff].join("\n")];
            })
            .join("\n"),
          truncated:
            files.length >= 300 ||
            files.some(({ patch }) => !patch || (typeof patch !== "string" && patch.too_large)),
          nextCursor: null,
        })),
      );
    },
    comment,
    submitReview: Effect.fn("Gitee.submitReview")(function* (target) {
      if (target.comments.length || target.verdict === "request-changes")
        return yield* unsupported();
      if (target.verdict === "comment") return yield* comment(target);
      const { item, permissions } = yield* withPermissions(target);
      if (!permissions.verdicts.includes("approve"))
        return yield* failure("approve PR", 403, "Gitee review permission is required.");
      yield* checkHead(target, item, target.expectedHeadSha);
      // Gitee approval has no body. Send the optional message before approving so an approval
      // cannot succeed and then be reported as a failure due to a comment error.
      if (target.body.trim()) yield* comment(target);
      yield* mutate("approve PR", target, {
        segments: [target.number, "review"],
        method: "POST",
        body: { force: false },
      });
    }),
    runAction: Effect.fn("Gitee.runAction")(function* (target) {
      if (!capabilities.actions.some((action) => action === target.action))
        return yield* unsupported();
      const { item, permissions } = yield* withPermissions(target);
      if (!permissions.actions.includes(target.action))
        return yield* failure(target.action, 403, "Gitee PR permission is required.");
      if (target.action === "merge") {
        yield* checkHead(target, item, target.expectedHeadSha);
        const method = target.mergeMethod ?? "merge";
        if (!capabilities.mergeMethods.some((candidate) => candidate === method))
          return yield* unsupported();
        return yield* mutate("merge PR", target, {
          segments: [target.number, "merge"],
          method: "PUT",
          body: { merge_method: method },
        });
      }
      return yield* mutate(target.action, target, {
        segments: [target.number],
        method: "PATCH",
        body: { state: target.action === "close" ? "closed" : "open" },
      });
    }),
    updateChangeRequest: Effect.fn("Gitee.updateChangeRequest")(function* (target) {
      const { permissions } = yield* withPermissions(target);
      if (!permissions.editChangeRequest)
        return yield* failure("edit PR", 403, "Gitee PR edit permission is required.");
      yield* mutate("edit PR", target, {
        segments: [target.number],
        method: "PATCH",
        body: { title: target.title, body: target.body },
      });
    }),
    listReviewerCandidates: Effect.fn("Gitee.listReviewerCandidates")(function* (target) {
      const [item, users] = yield* Effect.all(
        [
          pull(target),
          read(
            "list collaborators",
            target,
            {
              resource: "collaborators",
              query: { per_page: "100" },
            },
            Schema.Array(User),
          ),
        ],
        { concurrency: "unbounded" },
      );
      const query = target.query?.trim().toLowerCase() ?? "";
      return {
        truncated: users.length === 100,
        candidates: users.flatMap((user) => {
          const candidate = actor(user);
          if (
            !candidate ||
            candidate.login === item.user?.login ||
            ![candidate.login, candidate.name ?? ""].some((value) =>
              value.toLowerCase().includes(query),
            )
          )
            return [];
          return [
            {
              ...candidate,
              id: candidate.login,
              kind: "user" as const,
              isRequested:
                item.assignees?.some((reviewer) => reviewer.login === candidate.login) ?? false,
            },
          ];
        }),
      };
    }),
    setReviewerRequest: Effect.fn("Gitee.setReviewerRequest")(function* (target) {
      const { permissions } = yield* withPermissions(target);
      if (!permissions.requestReviewers)
        return yield* failure("assign reviewers", 403, "Gitee PR edit permission is required.");
      if (
        target.reviewers.some(
          (reviewer) => reviewer.kind !== "user" || !/^[\w.-]+$/u.test(reviewer.id),
        )
      )
        return yield* unsupported();
      const assignees = target.reviewers.map((reviewer) => reviewer.id).join(",");
      if (!assignees) return;
      yield* mutate("assign reviewers", target, {
        segments: [target.number, "assignees"],
        method: target.requested ? "POST" : "DELETE",
        ...(target.requested ? { body: { assignees } } : { query: { assignees } }),
      });
    }),
    replyToThread: unsupported,
    setReaction: unsupported,
    setThreadResolution: unsupported,
  };

  const sourceError = (cwd: string, operation: string, detail: string) =>
    new SourceControlProviderError({ provider: kind, cwd, operation, detail });
  const asSource = <A>(cwd: string, work: Effect.Effect<A, PullRequestProviderError>) =>
    work.pipe(Effect.mapError((error) => sourceError(cwd, error.operation, error.detail)));
  const getTarget = Effect.fn("Gitee.getTarget")(function* (input: {
    readonly cwd: string;
    readonly repository?: string;
    readonly context?: { readonly remoteUrl: string };
  }) {
    if (input.repository) return { repository: input.repository };
    const remote =
      input.context?.remoteUrl ??
      (yield* git.resolvePrimaryRemoteName(input.cwd).pipe(
        Effect.flatMap((name) => git.readConfigValue(input.cwd, `remote.${name}.url`)),
        Effect.orElseSucceed(() => null),
      ));
    const repository = remote ? repositoryName(remote) : null;
    if (repository === null)
      return yield* sourceError(input.cwd, "resolve repository", "No gitee.com remote was found.");
    return { repository };
  });
  const changeRequest = (target: Target, item: typeof Pull.Type): ChangeRequest => {
    const mapped = row(target, item);
    const headRepo = item.head.repo?.full_name;
    return {
      provider: kind,
      number: mapped.number,
      title: mapped.title,
      url: mapped.url,
      baseRefName: mapped.baseBranch,
      headRefName: mapped.headBranch,
      headSha: item.head.sha,
      state: mapped.state,
      updatedAt: DateTime.make(item.updated_at),
      closedAt: mapped.closedAt ?? null,
      mergedAt: mapped.mergedAt ?? null,
      ...(headRepo
        ? {
            headRepositoryNameWithOwner: headRepo,
            headRepositoryOwnerLogin: headRepo.split("/")[0]!,
            isCrossRepository: headRepo.toLowerCase() !== target.repository.toLowerCase(),
          }
        : {}),
    };
  };
  const sourceControl: SourceControlProvider["Service"] = SourceControlProvider.of({
    kind,
    repositoryNameFromRemoteUrl: repositoryName,
    getChangeRequest: Effect.fn("Gitee.getChangeRequest")(function* (input) {
      const url = URL.parse(input.reference);
      const link = url ? definition.parseChangeRequestUrl(url) : null;
      const number = link?.number ?? Number(/^#?(\d+)$/u.exec(input.reference)?.[1]);
      if (!Number.isSafeInteger(number) || number <= 0)
        return yield* sourceError(
          input.cwd,
          "read PR",
          "Expected a PR number or gitee.com PR URL.",
        );
      const target = link ? { repository: link.repository } : yield* getTarget(input);
      return changeRequest(target, yield* asSource(input.cwd, pull({ ...target, number })));
    }),
    listChangeRequests: Effect.fn("Gitee.listChangeRequests")(function* (input) {
      const target = yield* getTarget(input);
      const branch = sourceBranch(input);
      const source = sourceControlRefFromInput(input);
      const result: ChangeRequest[] = [];
      for (let page = 1; result.length < (input.limit ?? 20); page++) {
        const items = yield* asSource(input.cwd, list(target, input.state, page, 50));
        for (const item of items) {
          if (item.head.ref !== branch) continue;
          const mapped = changeRequest(target, item);
          if (
            source?.repository &&
            mapped.headRepositoryNameWithOwner?.toLowerCase() !== source.repository.toLowerCase()
          )
            continue;
          if (
            source?.owner &&
            mapped.headRepositoryOwnerLogin?.toLowerCase() !== source.owner.toLowerCase()
          )
            continue;
          result.push(mapped);
        }
        if (items.length < 50) break;
      }
      return result.slice(0, input.limit ?? 20);
    }),
    createChangeRequest: Effect.fn("Gitee.createChangeRequest")(function* (input) {
      const target = yield* getTarget({
        ...input,
        ...(input.target?.repository ? { repository: input.target.repository } : {}),
      });
      const source = sourceControlRefFromInput(input);
      const branch = sourceBranch(input);
      const owner = source?.owner ?? source?.repository?.split("/")[0];
      const body = yield* fs
        .readFileString(input.bodyFile)
        .pipe(
          Effect.mapError(() =>
            sourceError(input.cwd, "create PR", "Could not read the PR description."),
          ),
        );
      yield* asSource(
        input.cwd,
        request("create PR", target, {
          resource: "pulls",
          method: "POST",
          emptyResponse: true,
          body: {
            title: input.title,
            body,
            head: owner ? `${owner}:${branch}` : branch,
            base: input.target?.refName ?? input.baseRefName,
          },
        }),
      );
    }),
    getRepositoryCloneUrls: Effect.fn("Gitee.getRepositoryCloneUrls")(function* (input) {
      const target = yield* getTarget(input);
      yield* asSource(input.cwd, repo({ ...target, ...(input.host ? { host: input.host } : {}) }));
      return {
        nameWithOwner: target.repository,
        url: `https://gitee.com/${target.repository}.git`,
        sshUrl: `git@gitee.com:${target.repository}.git`,
      };
    }),
    getDefaultBranch: Effect.fn("Gitee.getDefaultBranch")(function* (input) {
      const target = yield* getTarget(input);
      return (yield* asSource(input.cwd, repo(target))).default_branch ?? null;
    }),
    createRepository: Effect.fn("Gitee.createRepository")((input) =>
      Effect.fail(
        sourceError(input.cwd, "create repository", "Create Gitee repositories on gitee.com."),
      ),
    ),
    checkoutChangeRequest: Effect.fn("Gitee.checkoutChangeRequest")(function* (input) {
      const change = yield* sourceControl.getChangeRequest(input);
      const repository = change.headRepositoryNameWithOwner;
      if (
        !repository ||
        !/^[\w.-]+\/[\w.-]+$/u.test(repository) ||
        repository.split("/").some((part) => part === "." || part === "..")
      )
        return yield* sourceError(
          input.cwd,
          "checkout PR",
          "Gitee did not identify a valid source repository.",
        );
      const localBranch = `pr-${change.number}/${change.headRefName}`;
      yield* Effect.gen(function* () {
        const remoteName = yield* git.ensureRemote({
          cwd: input.cwd,
          preferredName: "gitee",
          url: `https://gitee.com/${repository}.git`,
        });
        const remoteBranch = { cwd: input.cwd, remoteName, remoteBranch: change.headRefName };
        const existing = yield* git.listLocalBranchNames(input.cwd);
        if (!existing.includes(localBranch))
          yield* git.fetchRemoteBranch({ ...remoteBranch, localBranch });
        else yield* git.fetchRemoteTrackingBranch(remoteBranch);
        if (input.force)
          yield* git.execute({
            cwd: input.cwd,
            operation: "Gitee.checkoutPR",
            args: [
              "checkout",
              "--no-track",
              "-B",
              localBranch,
              `refs/remotes/${remoteName}/${change.headRefName}`,
              "--",
            ],
          });
        yield* git.setBranchUpstream({ ...remoteBranch, branch: localBranch });
        yield* Effect.scoped(git.switchRef({ cwd: input.cwd, refName: localBranch }));
      }).pipe(
        Effect.mapError(() =>
          sourceError(input.cwd, "checkout PR", "Could not check out the Gitee source branch."),
        ),
      );
    }),
  });
  return {
    sourceControl,
    pullRequests,
    discovery: {
      type: "api" as const,
      kind,
      label: "Gitee",
      installHint: authHint,
      probeAuth: viewer({ host }).pipe(
        Effect.map((account) => providerAuth({ status: "authenticated", host, account })),
        Effect.catch((error) =>
          Effect.succeed(
            providerAuth({
              status: error.reason === "unauthenticated" ? "unauthenticated" : "unknown",
              host,
              detail: error.detail,
            }),
          ),
        ),
      ),
    },
  };
});

export const driver = defineSourceControlDriver({ kind, definition, make: makeGiteeDriver });
