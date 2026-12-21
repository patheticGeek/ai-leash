import type { StateCreator } from "zustand";
import { LS_KEYS } from "../lib/localStorageKeys";
import type { AppStore } from "./index";
import { localStorageJson } from "./localStorageJson";

// Which of the nav panel's groups are folded — see `NavPanel.tsx`. Project
// groups default to open, so only the folded ones are stored (a project added
// later starts open); Done defaults to folded, so only "open" is stored.
interface StoredNavPanelGroups {
  collapsedProjects: string[];
  isDoneOpen: boolean;
}

function loadNavPanelGroups(): StoredNavPanelGroups {
  const parsed = localStorageJson.read<Partial<StoredNavPanelGroups> | null>(
    LS_KEYS.navPanelGroups,
    null,
  );
  return {
    collapsedProjects: Array.isArray(parsed?.collapsedProjects)
      ? parsed.collapsedProjects.filter((p) => typeof p === "string")
      : [],
    isDoneOpen: parsed?.isDoneOpen === true,
  };
}

export interface NavPanelSlice {
  // Project roots whose nav panel group is folded.
  navPanelCollapsedProjects: string[];
  // Whether the Done group at the bottom of the nav panel is open.
  navPanelDoneOpen: boolean;
  setNavPanelProjectCollapsed: (
    projectRoot: string,
    collapsed: boolean,
  ) => void;
  setNavPanelDoneOpen: (open: boolean) => void;
}

export const navPanelSlice: StateCreator<AppStore, [], [], NavPanelSlice> = (
  set,
  get,
) => {
  const initial = loadNavPanelGroups();
  const persist = () =>
    localStorageJson.write(LS_KEYS.navPanelGroups, {
      collapsedProjects: get().navPanelCollapsedProjects,
      isDoneOpen: get().navPanelDoneOpen,
    } satisfies StoredNavPanelGroups);

  return {
    navPanelCollapsedProjects: initial.collapsedProjects,
    navPanelDoneOpen: initial.isDoneOpen,

    setNavPanelProjectCollapsed: (projectRoot, collapsed) => {
      const others = get().navPanelCollapsedProjects.filter(
        (p) => p !== projectRoot,
      );
      set({
        navPanelCollapsedProjects: collapsed
          ? [...others, projectRoot]
          : others,
      });
      persist();
    },

    setNavPanelDoneOpen: (open) => {
      set({ navPanelDoneOpen: open });
      persist();
    },
  };
};
