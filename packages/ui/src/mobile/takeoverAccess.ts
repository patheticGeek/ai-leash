import type { MobileAccess } from "./MobileSettingsScreen";

export type TakeoverAccess = "lockScreen" | "overOtherApps";

/** What the distraction killer needs and Android doesn't allow yet. */
export const missingForTakeover = (access: MobileAccess): TakeoverAccess[] =>
  (["lockScreen", "overOtherApps"] as const).filter((key) => !access[key]);
