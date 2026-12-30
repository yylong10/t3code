import { useMessages } from "gt-react";
import {
  privacyDescription,
  privacyItems,
  privacyOff,
  privacyTitle,
} from "@t3tools/shared/privacyCopy";
import { optionalDataCollectionAllowed } from "@t3tools/shared/privacy";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { Switch } from "../ui/switch";

export function PrivacyProtectionSettings() {
  const m = useMessages();
  return (
    <SettingsSection
      id="privacy-protection"
      title={m(privacyTitle)}
      description={m(privacyDescription)}
    >
      {privacyItems.map((item) => (
        <SettingsRow
          key={item.id}
          title={m(item.title)}
          description={m(item.description)}
          control={
            <div className="flex items-center justify-end gap-2">
              <span className="text-end text-xs text-muted-foreground">{m(privacyOff)}</span>
              <Switch aria-label={m(item.title)} checked={optionalDataCollectionAllowed} disabled />
            </div>
          }
        />
      ))}
    </SettingsSection>
  );
}
