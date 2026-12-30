import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  groupAntigravityUsageWindows,
  remainingPercent,
} from "@t3tools/shared/usageLimits";
import { T, useGT, useLocale } from "gt-react";
import { ProviderDriverKind } from "@t3tools/contracts";
import { ArrowUpRightIcon, GaugeIcon } from "lucide-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { environmentPresentations } from "../../state/presentation";
import { providerClients } from "../settings/providerDriverMeta";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebarMobile } from "../ui/sidebar";

export function SidebarUsageSummary() {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const accounts = collectLimitAccounts(presentations).filter(
    (account) => account.limits.windows.length,
  );
  const sources = collectHttpQuotaSources(presentations);

  return (
    <section aria-label={gt`Usage`} className="min-w-0 border-t border-sidebar-border/70 px-2 pt-2">
      <Link
        to="/usage"
        onClick={() => {
          if (isMobile) setOpenMobile(false);
        }}
        className="flex items-center justify-between gap-2 rounded-sm text-xs font-medium text-sidebar-foreground hover:underline"
      >
        <T>Usage</T>
        <ArrowUpRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
      </Link>
      {accounts.length === 0 && sources.length === 0 ? null : (
        <div className="mt-1.5 max-h-[min(18rem,35vh)] space-y-1.5 overflow-y-auto overscroll-contain">
          {accounts.map((account) => {
            const name =
              account.displayName ?? providerClients.get(account.driver)?.label ?? account.driver;
            return (
              <div key={account.key} className="space-y-0.5">
                <UsageProviderHeading name={name} driverKind={account.driver} />
                {account.driver === "antigravity" ? (
                  <div className="space-y-1 pl-4">
                    {groupAntigravityUsageWindows(account.limits.windows).map((group) => (
                      <div key={group.label} className="space-y-0.5">
                        <div className="text-3xs text-muted-foreground">
                          {group.label === "Other" ? gt`Other` : group.label}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {group.windows.map((window) => (
                            <QuotaCell
                              key={window.id}
                              label={
                                group.label === "Other"
                                  ? window.label
                                  : window.kind === "session"
                                    ? gt`5-hour quota`
                                    : gt`Weekly quota`
                              }
                              remaining={remainingPercent(window)}
                              resetsAt={window.resetsAt}
                              missingResetText="–"
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-1.5 pl-4">
                    {["session", "weekly"].flatMap((kind) => {
                      const window = account.limits.windows
                        .filter((entry) => entry.kind === kind)
                        .toSorted((a, b) => remainingPercent(a) - remainingPercent(b))[0];
                      return window
                        ? [
                            <QuotaCell
                              key={kind}
                              label={window.label}
                              remaining={remainingPercent(window)}
                              resetsAt={window.resetsAt}
                            />,
                          ]
                        : [];
                    })}
                    {account.limits.windows.every(
                      (window) => window.kind !== "session" && window.kind !== "weekly",
                    )
                      ? account.limits.windows
                          .toSorted((a, b) => remainingPercent(a) - remainingPercent(b))
                          .slice(0, 1)
                          .map((window) => (
                            <QuotaCell
                              key={window.id}
                              label={window.label}
                              remaining={remainingPercent(window)}
                              resetsAt={window.resetsAt}
                            />
                          ))
                      : null}
                  </div>
                )}
              </div>
            );
          })}
          {sources.map((source) => {
            const isDeepSeek = source.quotaAccounts?.some(
              (account) => account.providerInstanceId === "dsh",
            );
            const name = isDeepSeek ? "DeepSeek (DSH)" : source.label;
            return (
              <div key={source.key} className="space-y-0.5">
                <UsageProviderHeading
                  name={name}
                  driverKind={isDeepSeek ? ProviderDriverKind.make("acpRegistry") : undefined}
                />
                <div className="space-y-0.5 pl-4">
                  {source.quotaAccounts
                    ?.filter(
                      (account) =>
                        account.providerInstanceId !== "dsh" ||
                        !/^赠送余额 · [A-Z]{3} 0(?:\.0+)?$/.test(account.label),
                    )
                    .slice(0, isDeepSeek ? 3 : 2)
                    .map((account) => {
                      if (!account.windows.length) {
                        const label =
                          account.providerInstanceId === "dsh"
                            ? account.label.replace(
                                /^本月消费（全账户 · 北京时间）(?= · )/,
                                "本月消费",
                              )
                            : account.label;
                        return (
                          <QuotaValue
                            key={account.id}
                            label={label}
                            formatMoney={account.providerInstanceId === "dsh"}
                          />
                        );
                      }
                      return (
                        <div key={account.id}>
                          <div className="truncate text-2xs text-muted-foreground">
                            {account.label}
                          </div>
                          {account.windows
                            .toSorted((a, b) => remainingPercent(a) - remainingPercent(b))
                            .slice(0, 1)
                            .map((window) => (
                              <QuotaRow
                                key={window.id}
                                label={window.label}
                                remaining={remainingPercent(window)}
                                resetsAt={window.resetsAt}
                              />
                            ))}
                        </div>
                      );
                    })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function UsageProviderHeading({
  name,
  driverKind,
}: {
  readonly name: string;
  readonly driverKind?: ProviderDriverKind | undefined;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1 text-xs font-medium">
      {driverKind ? (
        <ProviderInstanceIcon
          driverKind={driverKind}
          displayName={name}
          iconClassName="size-3 shrink-0"
        />
      ) : (
        <GaugeIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      )}
      <SharedTooltipTrigger render={<span className="truncate" />} label={name}>
        {name}
      </SharedTooltipTrigger>
    </div>
  );
}

const sidebarMoney = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function QuotaValue({
  label,
  formatMoney,
}: {
  readonly label: string;
  readonly formatMoney: boolean;
}) {
  const separator = label.lastIndexOf(" · ");
  const value = separator < 0 ? "" : label.slice(separator + 3);
  const money = formatMoney ? /^(CNY|USD) (-?[0-9,]+(?:\.[0-9]+)?)$/.exec(value) : null;
  const amount = money ? Number(money[2]?.replaceAll(",", "")) : Number.NaN;
  const displayValue =
    money && Number.isFinite(amount) ? money[1] + " " + sidebarMoney.format(amount) : value;
  const displayLabel = separator < 0 ? label : label.slice(0, separator);
  return (
    <SharedTooltipTrigger
      render={
        <div className="flex min-w-0 items-baseline justify-between gap-1 text-2xs text-muted-foreground" />
      }
      label={separator < 0 ? displayLabel : displayLabel + " · " + displayValue}
    >
      <span className="min-w-0 truncate">{displayLabel}</span>
      {separator >= 0 && <span className="shrink-0 tabular-nums">{displayValue}</span>}
    </SharedTooltipTrigger>
  );
}

interface QuotaProps {
  readonly label: string;
  readonly remaining: number;
  readonly resetsAt?: string | undefined;
  readonly missingResetText?: string | undefined;
}

function QuotaResetTime({ resetsAt }: Pick<QuotaProps, "resetsAt">) {
  const gt = useGT();
  const locale = useLocale();
  const now = Date.parse(useNowMinute() + ":00.000Z");
  const epoch = resetsAt ? Date.parse(resetsAt) : Number.NaN;
  if (!Number.isFinite(epoch)) return null;

  const minutes = Math.max(0, Math.round((epoch - now) / 60_000));
  const [amount, unit] =
    minutes >= 1440
      ? ([Math.floor(minutes / 1440), "day"] as const)
      : minutes >= 60
        ? ([Math.floor(minutes / 60), "hour"] as const)
        : ([minutes, "minute"] as const);
  const relative =
    minutes === 0 ? gt`Reset due` : new Intl.RelativeTimeFormat(locale).format(amount, unit);
  const time = new Intl.DateTimeFormat(locale, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(epoch);
  return (
    <SharedTooltipTrigger
      render={
        <time dateTime={resetsAt} className="block truncate tabular-nums text-muted-foreground" />
      }
      label={gt`Resets at ${{ time }}`}
    >
      {relative}
    </SharedTooltipTrigger>
  );
}

function QuotaRow({ label, remaining, resetsAt }: QuotaProps) {
  const gt = useGT();
  return (
    <div className="space-y-0.5 pl-4 text-2xs text-muted-foreground">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <div aria-hidden className="h-1 w-9 shrink-0 overflow-hidden rounded-full bg-muted">
          <div
            className={
              remaining <= 20
                ? "h-full rounded-full bg-warning"
                : "h-full rounded-full bg-primary/55"
            }
            style={{ width: remaining + "%" }}
          />
        </div>
        <span className="shrink-0 tabular-nums">{gt`${{ remaining }}% left`}</span>
      </div>
      <QuotaResetTime resetsAt={resetsAt} />
    </div>
  );
}

function QuotaCell({ label, remaining, resetsAt, missingResetText }: QuotaProps) {
  const gt = useGT();
  return (
    <div className="min-w-0 space-y-0.5 text-2xs text-muted-foreground">
      <div className="flex items-center justify-between gap-1">
        <span className="truncate">{label}</span>
        <span aria-label={gt`${{ remaining }}% left`} className="shrink-0 tabular-nums">
          {remaining}%
        </span>
      </div>
      <div aria-hidden className="h-1 overflow-hidden rounded-full bg-muted">
        <div
          className={
            remaining <= 20 ? "h-full rounded-full bg-warning" : "h-full rounded-full bg-primary/55"
          }
          style={{ width: remaining + "%" }}
        />
      </div>
      {resetsAt ? (
        <QuotaResetTime resetsAt={resetsAt} />
      ) : missingResetText ? (
        <div>{missingResetText}</div>
      ) : null}
    </div>
  );
}
