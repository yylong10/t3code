import { makeProviderSettingsSchema, SettingsSecretValue } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  UNKNOWN_SOURCE_CONTROL_CLIENT,
  buildCommitUrl,
  defineSourceControl,
  isChangeRequestInProjectRepository,
  isChangeRequestOnProjectHost,
  parseChangeRequestPath,
  parseCommitPath,
  parseIssuePath,
} from "@t3tools/source-control-core/shared/definition";

const host = "gitee.com";
const kind = "gitee" as typeof UNKNOWN_SOURCE_CONTROL_CLIENT.kind;
const isGitee = (url: URL) => url.protocol === "https:" && url.host === host;
const parsePullRequest = (url: URL) =>
  isGitee(url) ? parseChangeRequestPath(url, /^\/([^/]+\/[^/]+)\/pulls\/(\d+)\/?$/u) : null;

export const giteeSettings = makeProviderSettingsSchema({
  token: SettingsSecretValue.pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
    Schema.annotateKey({
      title: "Gitee token",
      description: "Personal access token for pull requests on gitee.com.",
      providerSettingsForm: { control: "password" },
    }),
  ),
});

export const giteeDefinition = defineSourceControl({
  ...UNKNOWN_SOURCE_CONTROL_CLIENT,
  kind,
  label: "Gitee",
  pickerLabel: "Gitee",
  publicHost: host,
  settings: giteeSettings,
  repositoryPathHint: "owner/repo",
  changeRequest: {
    shortLabel: "PR",
    shortLabelWithArticle: "a PR",
    singular: "pull request",
    plural: "pull requests",
  },
  recognizeRemote: ({ hostname }) =>
    hostname === host ? { kind, name: "Gitee", baseUrl: "https://gitee.com" } : null,
  changeRequestUrl: ({ host: requestedHost, repository, number }) =>
    requestedHost === host ? `https://gitee.com/${repository}/pulls/${number}` : null,
  parseChangeRequestUrl: parsePullRequest,
  changeRequestActions: new Set(["merge", "close", "reopen"]),
  authorProfileUrl: ({ login }) => `https://gitee.com/${encodeURIComponent(login)}`,
  isChangeRequestReference: (value) => {
    const url = URL.parse(value);
    return url !== null && parsePullRequest(url) !== null;
  },
  parseIssueUrl: (url) =>
    isGitee(url) ? parseIssuePath(url, /^\/([^/]+\/[^/]+)\/issues\/([a-z0-9]+)\/?$/iu) : null,
  commitUrl: (input) => buildCommitUrl(input, "commit"),
  parseCommitUrl: (url) =>
    isGitee(url) ? parseCommitPath(url, /^\/([^/]+\/[^/]+)\/commit\/([0-9a-f]+)\/?$/iu) : null,
  isChangeRequestInRepository: (identity, link) =>
    isChangeRequestInProjectRepository(host, identity, link),
  canReadChangeRequestOnHost: (identity, link) =>
    isChangeRequestOnProjectHost(host, identity, link),
});
