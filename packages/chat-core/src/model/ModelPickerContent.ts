/**
 * What the model picker lists: which models a tab shows and in what order, the favourites, the search across every
 * agent, the older models folded under "Show more", an agent's backends as sections, the model a missing agent or
 * catalog still keeps visible, and which agents the rail offers. The apps keep the open tab, the search text and
 * the unfolded sections, and draw what `buildModelPickerList` returns.
 */
import {
  type ProviderDriverKind,
  type ProviderInstanceId,
  resolveSelectableModel,
} from "@appubot/protocol";

import { fillMessage, identityMessage, type MessageResolver } from "./messages";
import { ANTIGRAVITY_DEFAULT_MODEL, MODEL_PICKER_JUMP_COUNT } from "./modelDefaults";
import { providerModelKey, sortProviderModelItems } from "./modelOrdering";
import {
  modelPickerLegacySectionKey,
  modelPickerModelKey,
  modelPickerSubProviderSectionKey,
  parseModelPickerLegacySectionKey,
  parseModelPickerModelKey,
} from "./modelPickerKeys";
import { rankModelPickerSearch } from "./modelSearch";
import type { ModelEsque } from "./providerIconUtils";
import {
  isProviderInstancePickerReady,
  isProviderInstancePickerVisible,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "./providerInstances";
import { hasRuntimeModelCatalog } from "./providerModels";
import { groupModelsBySubProvider } from "./providerSubProviders";
import type { ServerProvider } from "./serverProvider";

/** The rail's tabs: an instance, or the favourites of all of them. */
export type ModelPickerTab = ProviderInstanceId | "favorites";

export type ModelPickerItem = {
  slug: string;
  name: string;
  shortName?: string;
  subProvider?: string;
  badge?: "new";
  instanceId: ProviderInstanceId;
  driverKind: ProviderDriverKind;
  instanceDisplayName: string;
  instanceAccentColor?: string | undefined;
  acpRegistryAgentId?: string | undefined;
  acpRegistryIconUrl?: string | undefined;
  continuationGroupKey?: string | undefined;
  isLegacy?: boolean | undefined;
  isUnavailable?: boolean | undefined;
  /** Its agent is signed out: the model is listed, marked, and picks nothing until the agent signs in. */
  isSignedOut?: boolean | undefined;
};

/** A starred model: the instance it belongs to and its slug. */
export interface ModelPickerFavorite {
  readonly provider: ProviderInstanceId;
  readonly model: string;
}

export function resolveModelPickerSelectedModel(input: {
  driverKind: ProviderDriverKind | undefined;
  model: string;
  options: ReadonlyArray<ModelEsque>;
}) {
  if (input.driverKind === "antigravity" && input.model === ANTIGRAVITY_DEFAULT_MODEL) {
    const availableModels = input.options.filter(
      (option) => option.slug !== ANTIGRAVITY_DEFAULT_MODEL && !option.isUnavailable,
    );
    return (
      availableModels.find((option) => option.aliases?.includes(ANTIGRAVITY_DEFAULT_MODEL)) ??
      availableModels.find((option) => option.isDefault)
    );
  }
  return input.options.find((option) => option.slug === input.model);
}

export function shouldIncludeModelPickerOption(input: {
  readonly entry: ProviderInstanceEntry;
  readonly option: ModelEsque;
  readonly activeInstanceId: ProviderInstanceId;
  readonly activeModel: string;
}): boolean {
  if (input.entry.driverKind === "antigravity" && input.option.slug === ANTIGRAVITY_DEFAULT_MODEL) {
    return false;
  }
  if (isProviderInstancePickerReady(input.entry)) return true;
  return (
    input.entry.enabled &&
    hasRuntimeModelCatalog(input.entry.driverKind) &&
    input.entry.instanceId === input.activeInstanceId &&
    input.option.slug === input.activeModel &&
    input.option.isUnavailable === true
  );
}

/** Installed and switched on, but signed out: its models are listed (marked) where the picker lists them. */
export function isSignedOutInstance(entry: ProviderInstanceEntry): boolean {
  return (
    entry.enabled &&
    entry.installed &&
    entry.snapshot.auth.status === "unauthenticated" &&
    !isProviderInstancePickerReady(entry)
  );
}

/** The agent has something the person can do about it from the app: install it, or sign in. */
export function hasProviderSetup(status: ServerProvider): boolean {
  return (
    status.driver === "antigravity" ||
    status.setup?.canAuthenticate === true ||
    status.setup?.canInstall === true
  );
}

export function shouldOfferModelPickerSetup(
  entry: ProviderInstanceEntry,
  options: ReadonlyArray<ModelEsque>,
): boolean {
  return (
    entry.enabled &&
    entry.status !== "disabled" &&
    hasProviderSetup(entry.snapshot) &&
    (!isProviderInstancePickerReady(entry) ||
      !entry.installed ||
      entry.snapshot.auth.status === "unauthenticated" ||
      !options.some((option) => !option.isUnavailable))
  );
}

export function adjacentModelPickerProvider(input: {
  entries: ReadonlyArray<ProviderInstanceEntry>;
  selectedInstanceId: ModelPickerTab;
  direction: 1 | -1;
  disabledInstanceIds: ReadonlySet<ProviderInstanceId> | undefined;
  selectableUnavailableInstanceIds: ReadonlySet<ProviderInstanceId> | undefined;
}) {
  const providers: Array<ModelPickerTab> = [
    "favorites",
    ...input.entries
      .filter(
        (entry) =>
          !input.disabledInstanceIds?.has(entry.instanceId) &&
          (isProviderInstancePickerReady(entry) ||
            input.selectableUnavailableInstanceIds?.has(entry.instanceId)),
      )
      .map((entry) => entry.instanceId),
  ];
  const index = providers.indexOf(input.selectedInstanceId);
  return providers[
    index < 0
      ? input.direction === 1
        ? 0
        : providers.length - 1
      : (index + input.direction + providers.length) % providers.length
  ]!;
}

// Row heights in spacing units, for the apps that size the panel to its tallest tab.
export const MODEL_PICKER_ROW_UNITS = 8;
export const MODEL_PICKER_ROW_SEPARATOR_UNITS = 0.5;

/** What the picker is opened with. */
export interface ModelPickerInput {
  /** The instance and model in use. */
  readonly activeInstanceId: ProviderInstanceId;
  readonly model: string;
  /** Several picks at once (a send to more than one model): they are the checked rows instead of `model`. */
  readonly selectedModels?: ReadonlyArray<{ instanceId: ProviderInstanceId; model: string }>;
  /** A started chat stays with its kind of agent: only instances of it (and of its continuation group) can be picked. */
  readonly lockedProvider: ProviderDriverKind | null;
  readonly lockedContinuationGroupKey?: string | null;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  readonly favorites: ReadonlyArray<ModelPickerFavorite>;
  /** The picker can send the person to an agent's setup, so an agent that needs it stays reachable. */
  readonly canOpenProviderSetup: boolean;
  /** Why a model cannot be picked here, when it cannot. */
  readonly getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null;
  /** A signed-out agent's models are listed, marked `isSignedOut` (and never a jump key's), instead of left out. */
  readonly listSignedOutModels?: boolean;
}

/** What the open picker keeps between renders. */
export interface ModelPickerViewState {
  readonly searchQuery: string;
  readonly selectedInstanceId: ModelPickerTab;
  readonly expandedLegacyInstances: ReadonlySet<ProviderInstanceId>;
  readonly expandedSubProviderKeys: ReadonlySet<string>;
}

/** The model in use as the picker shows it: its row's key, and whether its agent is reachable though it cannot run. */
export function resolveModelPickerActiveModel(input: ModelPickerInput) {
  const { modelOptionsByInstance, instanceEntries } = input;
  const activeEntry = input.instanceEntries.find(
    (entry) => entry.instanceId === input.activeInstanceId,
  );
  const activeModel = resolveModelPickerSelectedModel({
    driverKind: activeEntry?.driverKind,
    model: input.model,
    options: modelOptionsByInstance.get(input.activeInstanceId) ?? [],
  });
  const activeModelSlug =
    activeModel?.slug ?? (input.model === ANTIGRAVITY_DEFAULT_MODEL ? "" : input.model);
  const activeModelKey = activeModelSlug
    ? modelPickerModelKey(input.activeInstanceId, activeModelSlug)
    : null;
  const selectedModelKeys = input.selectedModels?.map((selection) => {
    const entry = instanceEntries.find((entry) => entry.instanceId === selection.instanceId);
    const model = resolveModelPickerSelectedModel({
      driverKind: entry?.driverKind,
      model: selection.model,
      options: modelOptionsByInstance.get(selection.instanceId) ?? [],
    });
    return modelPickerModelKey(selection.instanceId, model?.slug ?? selection.model);
  });
  const selectedModelKeySet = new Set(
    selectedModelKeys ?? (activeModelKey ? [activeModelKey] : []),
  );
  const activeInstanceHasSelectableUnavailableModel =
    activeEntry !== undefined &&
    (modelOptionsByInstance.get(input.activeInstanceId) ?? []).some((option) =>
      shouldIncludeModelPickerOption({
        entry: activeEntry,
        option,
        activeInstanceId: input.activeInstanceId,
        activeModel: activeModelSlug,
      }),
    ) &&
    !isProviderInstancePickerReady(activeEntry);
  const activeInstanceNeedsSetup =
    input.canOpenProviderSetup &&
    activeEntry !== undefined &&
    shouldOfferModelPickerSetup(
      activeEntry,
      modelOptionsByInstance.get(input.activeInstanceId) ?? [],
    );
  return {
    activeEntry,
    activeModel,
    activeModelSlug,
    activeModelKey,
    selectedModelKeys,
    selectedModelKeySet,
    activeInstanceHasSelectableUnavailableModel,
    activeInstanceNeedsSetup,
  };
}

/**
 * How the picker opens: on the favourites when one of them can be picked, else on the instance in use, with the
 * section that holds the model in use already unfolded.
 */
export function resolveModelPickerInitialState(
  input: ModelPickerInput,
): Omit<ModelPickerViewState, "searchQuery"> {
  const { modelOptionsByInstance, instanceEntries, favorites } = input;
  const {
    activeModel,
    activeModelSlug,
    activeInstanceHasSelectableUnavailableModel,
    activeInstanceNeedsSetup,
  } = resolveModelPickerActiveModel(input);
  const selectedInstanceId = ((): ModelPickerTab => {
    if (
      input.lockedProvider !== null ||
      activeInstanceHasSelectableUnavailableModel ||
      activeInstanceNeedsSetup
    ) {
      return input.activeInstanceId;
    }
    const hasPickableFavorite = favorites.some((favorite) => {
      const entry = instanceEntries.find((entry) => entry.instanceId === favorite.provider);
      return (
        entry !== undefined &&
        (modelOptionsByInstance.get(favorite.provider) ?? []).some(
          (option) =>
            option.slug === favorite.model &&
            shouldIncludeModelPickerOption({
              entry,
              option,
              activeInstanceId: input.activeInstanceId,
              activeModel: activeModelSlug,
            }),
        )
      );
    });
    return hasPickableFavorite ? "favorites" : input.activeInstanceId;
  })();
  const favoritesSet = new Set(favorites.map((fav) => providerModelKey(fav.provider, fav.model)));
  return {
    selectedInstanceId,
    expandedLegacyInstances: new Set<ProviderInstanceId>(
      activeModel?.isLegacy &&
        !favoritesSet.has(providerModelKey(input.activeInstanceId, activeModelSlug))
        ? [input.activeInstanceId]
        : [],
    ),
    // The thread's backend opens expanded, so its models show without a click.
    expandedSubProviderKeys: new Set<string>(
      activeModel?.subProvider
        ? [modelPickerSubProviderSectionKey(input.activeInstanceId, activeModel.subProvider)]
        : [],
    ),
  };
}

/** A set with one member flipped, for the unfolded sections. */
export function toggleModelPickerSection<T>(expanded: ReadonlySet<T>, key: T): Set<T> {
  const next = new Set(expanded);
  if (!next.delete(key)) next.add(key);
  return next;
}

/** The slug a pick of `modelSlug` on `instanceId` writes, or null when it cannot be picked. */
export function resolveModelPickerSelect(
  input: Pick<ModelPickerInput, "instanceEntries" | "modelOptionsByInstance" | "getModelDisabledReason">,
  modelSlug: string,
  instanceId: ProviderInstanceId,
): string | null {
  if (input.getModelDisabledReason?.(instanceId, modelSlug)) {
    return null;
  }
  const options = input.modelOptionsByInstance.get(instanceId);
  if (!options) {
    return null;
  }
  const entry = input.instanceEntries.find((candidate) => candidate.instanceId === instanceId);
  if (!entry) {
    return null;
  }
  const resolvedModel = resolveSelectableModel(entry.driverKind, modelSlug, options);
  if (!resolvedModel) return null;
  return resolvedModel;
}

export type ModelPickerRow =
  | {
      kind: "model";
      key: string;
      model: ModelPickerItem;
      isFavorite: boolean;
      isSelected: boolean;
      /** In Favourites every row is starred, so the star shows only under the pointer. */
      favoriteStarOnHover: boolean;
      showInstanceBadge: boolean;
      showNewBadge: boolean;
      unavailable: boolean;
      /** Its agent is signed out (`listSignedOutModels`): shown marked, and picking it is the agent's sign-in. */
      signedOut?: true;
      /** 0…8 for the rows a jump key reaches, else null. */
      jumpIndex: number | null;
      disabledReason: string | null;
    }
  | { kind: "legacy"; key: string; instanceId: ProviderInstanceId; isExpanded: boolean }
  | {
      kind: "subProvider";
      key: string;
      name: string;
      unavailableReason: string | undefined;
      modelCount: number;
      isExpanded: boolean;
    };

export function buildModelPickerList(input: ModelPickerInput & ModelPickerViewState) {
  const {
    modelOptionsByInstance,
    instanceEntries,
    getModelDisabledReason,
    searchQuery,
    selectedInstanceId,
    expandedLegacyInstances,
    expandedSubProviderKeys,
  } = input;
  const {
    activeModelSlug,
    activeModelKey,
    selectedModelKeys,
    selectedModelKeySet,
    activeInstanceHasSelectableUnavailableModel,
  } = resolveModelPickerActiveModel(input);
  const favoritesSet = new Set(
    input.favorites.map((fav) => providerModelKey(fav.provider, fav.model)),
  );
  const lockedProvider = input.lockedProvider;
  const lockedContinuationGroupKey = input.lockedContinuationGroupKey;
  const canOpenProviderSetup = input.canOpenProviderSetup;

  const entryByInstanceId = new Map(instanceEntries.map((entry) => [entry.instanceId, entry]));
  const matchesLockedProvider = (
    entry: Pick<ProviderInstanceEntry, "driverKind" | "continuationGroupKey">,
  ): boolean => {
    if (lockedProvider === null) return true;
    if (entry.driverKind !== lockedProvider) return false;
    if (!lockedContinuationGroupKey) return true;
    return entry.continuationGroupKey === lockedContinuationGroupKey;
  };

  const selectableUnavailableInstanceIds = (() => {
    const instanceIds = new Set<ProviderInstanceId>();
    if (activeInstanceHasSelectableUnavailableModel) {
      instanceIds.add(input.activeInstanceId);
    }
    if (canOpenProviderSetup) {
      for (const entry of instanceEntries) {
        if (
          shouldOfferModelPickerSetup(entry, modelOptionsByInstance.get(entry.instanceId) ?? [])
        ) {
          instanceIds.add(entry.instanceId);
        }
      }
    }
    return instanceIds.size > 0 ? instanceIds : undefined;
  })();

  const flatModels = (() => {
    const out: ModelPickerItem[] = [];
    const seenKeys = new Set<string>();
    for (const [instanceId, models] of modelOptionsByInstance) {
      const entry = entryByInstanceId.get(instanceId);
      if (!entry) {
        continue;
      }
      const signedOut = input.listSignedOutModels === true && isSignedOutInstance(entry);
      for (const model of models) {
        const key = modelPickerModelKey(instanceId, model.slug);
        if (
          seenKeys.has(key) ||
          (!signedOut &&
            !shouldIncludeModelPickerOption({
              entry,
              option: model,
              activeInstanceId: input.activeInstanceId,
              activeModel: activeModelSlug,
            }))
        ) {
          continue;
        }
        seenKeys.add(key);
        out.push({
          slug: model.slug,
          name: model.name,
          ...(model.shortName ? { shortName: model.shortName } : {}),
          ...(model.subProvider ? { subProvider: model.subProvider } : {}),
          ...(model.badge ? { badge: model.badge } : {}),
          ...(model.isLegacy ? { isLegacy: true } : {}),
          ...(model.isUnavailable ? { isUnavailable: true } : {}),
          ...(signedOut ? { isSignedOut: true } : {}),
          instanceId,
          driverKind: entry.driverKind,
          instanceDisplayName: entry.displayName,
          ...(entry.accentColor ? { instanceAccentColor: entry.accentColor } : {}),
          ...(entry.acpRegistryAgentId ? { acpRegistryAgentId: entry.acpRegistryAgentId } : {}),
          ...(entry.acpRegistryIconUrl ? { acpRegistryIconUrl: entry.acpRegistryIconUrl } : {}),
          ...(entry.continuationGroupKey
            ? { continuationGroupKey: entry.continuationGroupKey }
            : {}),
        });
      }
    }
    return out;
  })();

  const subProvidersByInstance = new Map(
    instanceEntries.flatMap((entry) =>
      entry.snapshot.subProviders?.length
        ? [[entry.instanceId, entry.snapshot.subProviders] as const]
        : [],
    ),
  );
  const isLocked = lockedProvider !== null;
  const isSearching = searchQuery.trim().length > 0;
  // Fit the tallest tab so switching tabs never resizes the popup and moves the rail under the cursor.
  const tallestTabUnits = (() => {
    const unitsByTab = new Map<ModelPickerTab, number>();
    const addRow = (tab: ModelPickerTab) => {
      const previous = unitsByTab.get(tab);
      unitsByTab.set(
        tab,
        previous === undefined
          ? MODEL_PICKER_ROW_UNITS
          : previous + MODEL_PICKER_ROW_SEPARATOR_UNITS + MODEL_PICKER_ROW_UNITS,
      );
    };
    const tabsWithLegacyRow = new Set<ProviderInstanceId>();
    for (const model of flatModels) {
      if (!matchesLockedProvider(model)) continue;
      const isFavorite = favoritesSet.has(providerModelKey(model.instanceId, model.slug));
      if (isFavorite) addRow("favorites");
      if (model.isLegacy && !isFavorite) {
        tabsWithLegacyRow.add(model.instanceId);
      } else {
        addRow(model.instanceId);
      }
    }
    for (const instanceId of tabsWithLegacyRow) addRow(instanceId);
    for (const [instanceId, subProviders] of subProvidersByInstance) {
      for (const _subProvider of subProviders) addRow(instanceId);
    }
    return Math.max(0, ...unitsByTab.values());
  })();
  const lockedDisabledInstanceIds = (() => {
    if (!isLocked) {
      return undefined;
    }
    const disabled = new Set<ProviderInstanceId>();
    for (const entry of instanceEntries) {
      if (!matchesLockedProvider(entry)) {
        disabled.add(entry.instanceId);
      }
    }
    return disabled;
  })();
  const sidebarInstanceEntries = (() => {
    const enabledEntries = instanceEntries.filter(isProviderInstancePickerVisible);
    if (!isLocked) {
      return enabledEntries;
    }
    const available: ProviderInstanceEntry[] = [];
    const disabled: ProviderInstanceEntry[] = [];
    for (const entry of enabledEntries) {
      if (matchesLockedProvider(entry)) {
        available.push(entry);
      } else {
        disabled.push(entry);
      }
    }
    return [...available, ...disabled];
  })();
  const showSidebar = !isSearching && sidebarInstanceEntries.length > 0;
  const instanceOrder = instanceEntries.map((entry) => entry.instanceId);

  const filteredModels = (() => {
    let result = flatModels;

    if (searchQuery.trim()) {
      const candidates =
        lockedProvider !== null ? result.filter((m) => matchesLockedProvider(m)) : result;
      return rankModelPickerSearch(candidates, searchQuery, (model) => ({
        name: model.name,
        slug: model.slug,
        ...(model.shortName ? { shortName: model.shortName } : {}),
        ...(model.subProvider ? { subProvider: model.subProvider } : {}),
        driverKind: model.driverKind,
        providerDisplayName: model.instanceDisplayName,
        isFavorite: favoritesSet.has(providerModelKey(model.instanceId, model.slug)),
      }));
    }

    if (lockedProvider !== null) {
      result = result.filter((m) => matchesLockedProvider(m));
      if (selectedInstanceId === "favorites") {
        result = result.filter((m) => favoritesSet.has(providerModelKey(m.instanceId, m.slug)));
      } else {
        result = result.filter((m) => m.instanceId === selectedInstanceId);
      }
    } else if (selectedInstanceId === "favorites") {
      result = result.filter((m) => favoritesSet.has(providerModelKey(m.instanceId, m.slug)));
    } else {
      result = result.filter((m) => m.instanceId === selectedInstanceId);
    }

    return sortProviderModelItems(result, {
      favoriteModelKeys: favoritesSet,
      groupFavorites: selectedInstanceId !== "favorites",
      instanceOrder: selectedInstanceId === "favorites" ? instanceOrder : [],
    });
  })();

  const legacySection = (() => {
    if (isSearching || selectedInstanceId === "favorites") {
      return null;
    }
    const currentModels: ModelPickerItem[] = [];
    const legacyModels: ModelPickerItem[] = [];
    for (const model of filteredModels) {
      const isLegacy =
        model.isLegacy && !favoritesSet.has(providerModelKey(model.instanceId, model.slug));
      (isLegacy ? legacyModels : currentModels).push(model);
    }
    if (legacyModels.length === 0) {
      return null;
    }
    return {
      key: modelPickerLegacySectionKey(selectedInstanceId),
      currentModels,
      legacyModels,
      isExpanded: expandedLegacyInstances.has(selectedInstanceId),
    };
  })();

  // An agent whose models run on several backends lists each
  // backend as a collapsible heading. Search and Favorites stay flat.
  const subProviderSections = (() => {
    const subProviders =
      isSearching || selectedInstanceId === "favorites"
        ? undefined
        : subProvidersByInstance.get(selectedInstanceId);
    if (!subProviders || selectedInstanceId === "favorites") return null;
    const { ungrouped, groups } = groupModelsBySubProvider(
      filteredModels,
      subProviders,
      (model) => model.subProvider,
    );
    return {
      ungrouped,
      sections: groups.map(({ subProvider, models }) => {
        const key = modelPickerSubProviderSectionKey(selectedInstanceId, subProvider.name);
        return {
          key,
          name: subProvider.name,
          unavailableReason: subProvider.unavailableReason,
          models,
          isExpanded: expandedSubProviderKeys.has(key),
        };
      }),
    };
  })();
  const subProviderSectionByKey = new Map(
    subProviderSections?.sections.map((section) => [section.key, section] as const),
  );

  const visibleModels = (() => {
    if (subProviderSections) {
      return [
        ...subProviderSections.ungrouped,
        ...subProviderSections.sections.flatMap((section) =>
          section.isExpanded ? section.models : [],
        ),
      ];
    }
    if (!legacySection) {
      return filteredModels;
    }
    return [
      ...legacySection.currentModels,
      ...(legacySection.isExpanded ? legacySection.legacyModels : []),
    ];
  })();

  const selectedEntry =
    selectedInstanceId === "favorites" ? undefined : entryByInstanceId.get(selectedInstanceId);
  const providerSetupEntries =
    !isSearching && canOpenProviderSetup
      ? instanceEntries.filter(
          (entry) =>
            matchesLockedProvider(entry) &&
            shouldOfferModelPickerSetup(
              entry,
              modelOptionsByInstance.get(entry.instanceId) ?? [],
            ) &&
            (selectedEntry
              ? entry.instanceId === selectedEntry.instanceId
              : filteredModels.length === 0),
        )
      : [];

  const modelJumpModelKeys = visibleModels
    .filter((model) => !model.isSignedOut && !getModelDisabledReason?.(model.instanceId, model.slug))
    .slice(0, MODEL_PICKER_JUMP_COUNT)
    .map((model) => modelPickerModelKey(model.instanceId, model.slug));
  const allItemKeys = ((): string[] => [
    ...flatModels.map((model) => modelPickerModelKey(model.instanceId, model.slug)),
    ...new Set(
      flatModels
        .filter((model) => model.isLegacy)
        .map((model) => modelPickerLegacySectionKey(model.instanceId)),
    ),
    ...[...subProvidersByInstance].flatMap(([instanceId, subProviders]) =>
      subProviders.map((subProvider) =>
        modelPickerSubProviderSectionKey(instanceId, subProvider.name),
      ),
    ),
  ])();
  const filteredItemKeys = ((): string[] => {
    const keyOf = (model: ModelPickerItem) => modelPickerModelKey(model.instanceId, model.slug);
    if (subProviderSections) {
      return [
        ...subProviderSections.ungrouped.map(keyOf),
        ...subProviderSections.sections.flatMap((section) => [
          section.key,
          ...(section.isExpanded ? section.models.map(keyOf) : []),
        ]),
      ];
    }
    const modelKeys = visibleModels.map(keyOf);
    // The toggle trails the list, so expanding it reveals older models above it.
    return legacySection ? [...modelKeys, legacySection.key] : modelKeys;
  })();
  const filteredModelByKey = ((): ReadonlyMap<string, ModelPickerItem> =>
    new Map(
      visibleModels.map(
        (model) => [modelPickerModelKey(model.instanceId, model.slug), model] as const,
      ),
    ))();

  const badgedInstanceIds = new Set(
    instanceEntries
      .filter((entry) => shouldShowInstanceBadge(entry, instanceEntries))
      .map((entry) => entry.instanceId),
  );

  const rows = filteredItemKeys.flatMap((modelKey): ModelPickerRow[] => {
    if (legacySection?.key === modelKey) {
      return [
        {
          kind: "legacy",
          key: modelKey,
          instanceId: selectedInstanceId,
          isExpanded: legacySection.isExpanded,
        },
      ];
    }
    const subProviderSection = subProviderSectionByKey.get(modelKey);
    if (subProviderSection) {
      return [
        {
          kind: "subProvider",
          key: modelKey,
          name: subProviderSection.name,
          unavailableReason: subProviderSection.unavailableReason,
          modelCount: subProviderSection.models.length,
          isExpanded: subProviderSection.isExpanded,
        },
      ];
    }
    const model = filteredModelByKey.get(modelKey);
    if (!model) {
      return [];
    }
    const jumpIndex = modelJumpModelKeys.indexOf(modelKey);
    return [
      {
        kind: "model",
        key: modelKey,
        model,
        isFavorite: favoritesSet.has(providerModelKey(model.instanceId, model.slug)),
        isSelected:
          selectedModelKeys !== undefined
            ? selectedModelKeySet.has(modelKey)
            : modelKey === activeModelKey,
        favoriteStarOnHover: selectedInstanceId === "favorites" && !isSearching,
        showInstanceBadge: badgedInstanceIds.has(model.instanceId),
        showNewBadge: model.badge === "new",
        unavailable: model.isUnavailable === true,
        ...(model.isSignedOut ? { signedOut: true as const } : {}),
        jumpIndex: jumpIndex >= 0 ? jumpIndex : null,
        disabledReason: getModelDisabledReason?.(model.instanceId, model.slug) ?? null,
      },
    ];
  });

  return {
    activeModelKey,
    selectedModelKeySet,
    favoritesSet,
    flatModels,
    isLocked,
    isSearching,
    tallestTabUnits,
    lockedDisabledInstanceIds,
    selectableUnavailableInstanceIds,
    sidebarInstanceEntries,
    showSidebar,
    filteredModels,
    legacySection,
    subProviderSections,
    visibleModels,
    providerSetupEntries,
    modelJumpModelKeys,
    allItemKeys,
    filteredItemKeys,
    filteredModelByKey,
    badgedInstanceIds,
    rows,
  };
}

export type ModelPickerList = ReturnType<typeof buildModelPickerList>;

/** What activating a row does: fold or unfold a section, or pick a model. */
export function resolveModelPickerActivation(
  list: Pick<ModelPickerList, "subProviderSections">,
  modelKey: string,
):
  | { kind: "legacy"; instanceId: ProviderInstanceId }
  | { kind: "subProvider"; key: string }
  | { kind: "model"; instanceId: ProviderInstanceId; slug: string }
  | null {
  const legacyInstanceId = parseModelPickerLegacySectionKey(modelKey);
  if (legacyInstanceId) {
    return { kind: "legacy", instanceId: legacyInstanceId };
  }
  if (list.subProviderSections?.sections.some((section) => section.key === modelKey)) {
    return { kind: "subProvider", key: modelKey };
  }
  const model = parseModelPickerModelKey(modelKey);
  if (model) {
    return { kind: "model", instanceId: model.instanceId, slug: model.slug };
  }
  return null;
}

/** What the list says when it is empty. */
export function modelPickerEmptyLabel(
  input: {
    selectedInstanceId: ModelPickerTab;
    isSearching: boolean;
    /** The open agent's models are still being read. */
    scanning?: boolean;
  },
  resolve: MessageResolver = identityMessage,
): string {
  return input.selectedInstanceId === "favorites" && !input.isSearching
    ? resolve("No favorites yet")
    : input.scanning
      ? resolve("Searching project models...")
      : resolve("No models found");
}

/** The rail's word for an instance a started chat cannot move to. */
export function lockedModelPickerInstanceTooltip(
  entry: Pick<ProviderInstanceEntry, "displayName">,
  resolve: MessageResolver = identityMessage,
): string {
  return fillMessage(
    resolve("{provider} is unavailable in this thread. Start a new thread to switch providers."),
    { provider: entry.displayName },
  );
}
