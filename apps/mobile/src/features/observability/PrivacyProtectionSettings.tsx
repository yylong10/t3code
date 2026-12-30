import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";
import {
  privacyDescription,
  privacyItems,
  privacyOff,
  privacyTitle,
} from "@t3tools/shared/privacyCopy";
import { officialT3ServicesAllowed, optionalDataCollectionAllowed } from "@t3tools/shared/privacy";
import { AppText as Text } from "../../components/ui/AppText";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";

export function PrivacyProtectionSettings() {
  const m = useMessages();
  const gt = useGT();
  return (
    <View className="gap-3">
      <Text>{m(privacyDescription)}</Text>
      <SettingsSection title={m(privacyTitle)}>
        <SettingsSwitchRow
          label={gt`T3 account and T3 Connect`}
          value={officialT3ServicesAllowed}
          disabled
          onValueChange={() => {}}
        />
        {privacyItems.map((item) => (
          <SettingsSwitchRow
            key={item.id}
            label={m(item.title)}
            subtitle={m(item.description)}
            value={optionalDataCollectionAllowed}
            disabled
            onValueChange={() => {}}
          />
        ))}
      </SettingsSection>
      <Text>{m(privacyOff)}</Text>
    </View>
  );
}
