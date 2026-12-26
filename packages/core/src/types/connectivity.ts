// Settings > Connectivity's data. Only the desktop's own window gets it from
// the host (`@ai-leash/core/host-local`). What the phone and the desktop say to
// each other is `@ai-leash/core/remote`.
export type {
  Connectivity,
  PairedPhone,
  PairRequest,
  UpdateConnectivityParams,
} from "./generated/hostLocal.ts";
