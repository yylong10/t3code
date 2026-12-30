import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

const identifier = /^[a-z0-9_.-]+$/iu;

export class GiteeApiError extends Schema.TaggedError<GiteeApiError>()("GiteeApiError", {
  cause: Schema.optional(Schema.Defect()),
  status: Schema.NullOr(Schema.Int),
  message: Schema.String,
}) {}

export const makeGiteeApi = Effect.gen(function* () {
  const client = yield* HttpClient.HttpClient;
  return function request(input: {
    readonly token: Redacted.Redacted<string>;
    readonly owner: string;
    readonly repository: string;
    readonly resource: "pulls" | "issues" | "statuses" | "user" | "repository" | "collaborators";
    readonly segments?: readonly (string | number)[];
    readonly query?: Readonly<Record<string, string>>;
    readonly method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
    readonly body?: unknown;
    readonly emptyResponse?: boolean;
  }) {
    return Effect.gen(function* () {
      const segments =
        input.resource === "user"
          ? ["user"]
          : [
              "repos",
              input.owner,
              input.repository,
              ...(input.resource === "repository" ? [] : [input.resource]),
              ...(input.segments ?? []),
            ];
      if (
        segments.some((segment) => {
          const value = String(segment);
          return !identifier.test(value) || value === "." || value === "..";
        })
      ) {
        return yield* new GiteeApiError({
          status: null,
          message: "Invalid Gitee repository or resource.",
        });
      }
      const url = new URL(
        "https://gitee.com/api/v5/" +
          segments.map((segment) => encodeURIComponent(String(segment))).join("/"),
      );
      if (input.query) {
        for (const [name, value] of Object.entries(input.query)) {
          if (name !== "access_token") url.searchParams.set(name, value);
        }
      }
      const request = HttpClientRequest.make(input.method ?? "GET")(url).pipe(
        HttpClientRequest.bearerToken(input.token),
        HttpClientRequest.acceptJson,
      );
      const prepared =
        input.body === undefined
          ? request
          : yield* HttpClientRequest.bodyJson(request, input.body).pipe(
              Effect.mapError(
                (cause) =>
                  new GiteeApiError({
                    cause,
                    status: null,
                    message: "Invalid Gitee request body.",
                  }),
              ),
            );
      const response = yield* client
        .execute(prepared)
        .pipe(
          Effect.mapError(
            (cause) =>
              new GiteeApiError({ cause, status: null, message: "Could not contact Gitee." }),
          ),
        );
      if (response.status < 200 || response.status >= 300) {
        return yield* new GiteeApiError({
          status: response.status,
          message: "Gitee rejected the request.",
        });
      }
      if (input.emptyResponse || response.status === 204) return null;
      return yield* response.json.pipe(
        Effect.mapError(
          (cause) =>
            new GiteeApiError({
              cause,
              status: response.status,
              message: "Invalid Gitee response.",
            }),
        ),
      );
    }).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeoutOrElse({
        duration: "15 seconds",
        orElse: () =>
          Effect.fail(new GiteeApiError({ status: null, message: "Gitee request timed out." })),
      }),
      Effect.scoped,
    );
  };
});

export const GiteePullRequest = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  body: Schema.NullOr(Schema.String),
  state: Schema.Literals(["open", "closed", "merged"]),
  html_url: Schema.String,
  head: Schema.Struct({ ref: Schema.String, sha: Schema.String }),
  base: Schema.Struct({ ref: Schema.String }),
});
