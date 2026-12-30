import { useAtomValue } from "@effect/atom-react";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { ProviderDriverKind, type EnvironmentId } from "@t3tools/contracts";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  groupAntigravityUsageWindows,
  remainingPercent,
} from "@t3tools/shared/usageLimits";
import { Image } from "expo-image";
import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useNowMinuteMs } from "../../lib/clock";
import { deepSeekIcon } from "./deepSeekIcon";
import { environmentPresentations } from "../../state/presentation";

export function UsageQuickSummary({
  collapsed = false,
  selectedEnvironmentIds,
}: {
  readonly collapsed?: boolean;
  readonly selectedEnvironmentIds?: ReadonlySet<EnvironmentId> | null;
}) {
  const gt = useGT();
  const title = gt`Usage overview`;
  const [open, setOpen] = useState(!collapsed);
  const now = useNowMinuteMs(open);
  const all = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const presentations = selectedEnvironmentIds
    ? new Map([...all].filter(([id]) => selectedEnvironmentIds.has(id)))
    : all;
  const accounts = collectLimitAccounts(presentations).filter(
    ({ limits }) => limits.windows.length > 0,
  );
  const sources = collectHttpQuotaSources(presentations);
  if (!accounts.length && !sources.length) return null;

  return (
    <View className="gap-2 rounded-xl border border-border-subtle px-3 py-2">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        className="min-h-10 flex-row items-center justify-between"
        onPress={() => setOpen(!open)}
      >
        <Text className="text-sm font-t3-medium">{title}</Text>
        <SymbolView name={open ? "chevron.up" : "chevron.down"} size={14} />
      </Pressable>
      {open ? (
        <View className="gap-3 pb-1">
          {accounts.map((account) => (
            <View key={account.key} className="gap-1.5">
              <View className="flex-row items-center gap-2">
                <ProviderIcon provider={account.driver} size={15} />
                <Text className="text-sm font-t3-medium" numberOfLines={1}>
                  {account.displayName ??
                    providerClients.get(account.driver)?.label ??
                    account.driver}
                </Text>
              </View>
              <View className="gap-2 pl-[23px]">
                {(account.driver === "antigravity"
                  ? groupAntigravityUsageWindows(account.limits.windows)
                  : [{ label: "", windows: account.limits.windows.slice(0, 2) }]
                ).map((group) => (
                  <View key={group.label} className="gap-1">
                    {group.label ? (
                      <Text className="text-xs text-muted-foreground">
                        {group.label === "Other" ? gt`Other` : group.label}
                      </Text>
                    ) : null}
                    {Array.from({ length: Math.ceil(group.windows.length / 2) }, (_, row) => {
                      const windows = group.windows.slice(row * 2, row * 2 + 2);
                      return (
                        <View key={windows[0]?.id} className="flex-row gap-3">
                          {windows.map((window) => (
                            <Meter
                              key={window.id}
                              label={
                                group.label && group.label !== "Other"
                                  ? window.kind === "session"
                                    ? gt`5-hour quota`
                                    : gt`Weekly quota`
                                  : window.label
                              }
                              remaining={remainingPercent(window)}
                              resetsAt={window.resetsAt}
                              now={now}
                              missingResetText={group.label ? "–" : undefined}
                            />
                          ))}
                        </View>
                      );
                    })}
                  </View>
                ))}
              </View>
            </View>
          ))}
          {sources.map((source) => {
            const isDeepSeek = source.quotaAccounts?.some(
              (account) => account.providerInstanceId === "dsh",
            );
            return (
              <View key={source.key} className="gap-1.5">
                <View className="flex-row items-center gap-2">
                  {isDeepSeek ? (
                    <Image
                      source={{ uri: deepSeekIcon }}
                      contentFit="contain"
                      style={{ width: 15, height: 15 }}
                    />
                  ) : null}
                  <Text className="text-sm font-t3-medium">
                    {isDeepSeek
                      ? (providerClients.get(ProviderDriverKind.make("dsh"))?.label ?? source.label)
                      : source.label}
                  </Text>
                </View>
                {source.quotaAccounts
                  ?.filter(
                    (account) =>
                      account.providerInstanceId !== "dsh" ||
                      !/^赠送余额 · (CNY|USD) 0(?:\.0+)?$/.test(account.label),
                  )
                  .map((account) =>
                    account.providerInstanceId === "dsh" && account.windows.length === 0 ? (
                      <DeepSeekAmount key={account.id} label={account.label} />
                    ) : (
                      <View key={account.id} className="gap-1">
                        <Text className="text-xs text-foreground-muted">{account.label}</Text>
                        <View className="flex-row flex-wrap gap-2">
                          {account.windows.map((window) => (
                            <Meter
                              key={window.id}
                              label={window.label}
                              remaining={remainingPercent(window)}
                              resetsAt={window.resetsAt}
                              now={now}
                            />
                          ))}
                        </View>
                      </View>
                    ),
                  )}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const money = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function DeepSeekAmount({ label }: { readonly label: string }) {
  const split = label.lastIndexOf(" · ");
  const title = label
    .slice(0, split < 0 ? label.length : split)
    .replace(/^本月消费（全账户 · 北京时间）$/, "本月消费");
  const value = split < 0 ? "" : label.slice(split + 3);
  const match = /^(CNY|USD) (-?[0-9,]+(?:\.[0-9]+)?)$/.exec(value);
  const amount = match ? Number(match[2]?.replaceAll(",", "")) : Number.NaN;
  return (
    <View className="flex-row items-center justify-between gap-2 pl-[23px]">
      <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
        {title}
      </Text>
      <Text className="shrink-0 text-xs tabular-nums">
        {match && Number.isFinite(amount) ? match[1] + " " + money.format(amount) : value}
      </Text>
    </View>
  );
}

function Meter({
  label,
  remaining,
  resetsAt,
  now,
  missingResetText,
}: {
  readonly label: string;
  readonly remaining: number;
  readonly resetsAt?: string | undefined;
  readonly now: number;
  readonly missingResetText?: string | undefined;
}) {
  const gt = useGT();
  const locale = useLocale();
  const minutes = resetsAt
    ? Math.max(0, Math.round((Date.parse(resetsAt) - now) / 60_000))
    : Number.NaN;
  const [amount, unit] =
    minutes >= 1440
      ? ([Math.floor(minutes / 1440), "day"] as const)
      : minutes >= 60
        ? ([Math.floor(minutes / 60), "hour"] as const)
        : ([minutes, "minute"] as const);
  const isChinese = locale.toLowerCase().startsWith("zh");
  const shownLabel =
    isChinese && label === "Session"
      ? "会话额度"
      : isChinese && label === "Weekly"
        ? "周额度"
        : label;
  const reset = !Number.isFinite(minutes)
    ? (missingResetText ?? null)
    : minutes === 0
      ? isChinese
        ? "待重置"
        : gt`Reset due`
      : isChinese
        ? amount + (unit === "day" ? " 天后" : unit === "hour" ? " 小时后" : " 分钟后")
        : typeof Intl.RelativeTimeFormat === "function"
          ? new Intl.RelativeTimeFormat(locale).format(amount, unit)
          : unit === "day"
            ? gt`in ${{ amount }} d`
            : unit === "hour"
              ? gt`in ${{ amount }} h`
              : gt`in ${{ amount }} min`;
  return (
    <View className="min-w-0 flex-1 gap-1">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
          {shownLabel}
        </Text>
        <Text className="text-xs tabular-nums">{remaining}%</Text>
      </View>
      <View className="h-1 overflow-hidden rounded-full bg-border-subtle">
        <View
          className={
            remaining <= 20
              ? "h-full rounded-full bg-warning-foreground"
              : "h-full rounded-full bg-foreground-muted"
          }
          style={{ width: `${remaining}%` }}
        />
      </View>
      {reset === null ? null : <Text className="text-xs text-foreground-muted">{reset}</Text>}
    </View>
  );
}
