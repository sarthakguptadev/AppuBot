import { ProviderDriverKind, ProviderInstanceId } from "@appubot/protocol";
import { describe, expect, it } from "vitest";

import {
  adjacentModelPickerProvider,
  buildModelPickerList,
  hasProviderSetup,
  lockedModelPickerInstanceTooltip,
  modelPickerEmptyLabel,
  resolveModelPickerActivation,
  resolveModelPickerActiveModel,
  resolveModelPickerInitialState,
  resolveModelPickerSelect,
  resolveModelPickerSelectedModel,
  shouldIncludeModelPickerOption,
  shouldOfferModelPickerSetup,
  toggleModelPickerSection,
  type ModelPickerInput,
  type ModelPickerList,
  type ModelPickerViewState,
} from "./ModelPickerContent";
import {
  modelPickerLegacySectionKey,
  modelPickerModelKey,
  modelPickerSubProviderSectionKey,
} from "./modelPickerKeys";
import type { ModelEsque } from "./providerIconUtils";
import { providerInstanceEntriesFor, type ProviderInstanceEntry } from "./providerInstances";
import type { ServerProvider, ServerProviderInstanceModel } from "./serverProvider";

const CODEX = ProviderInstanceId.make("codex");
const CLAUDE = ProviderInstanceId.make("claude-code");
const CLAUDE_WORK = ProviderInstanceId.make("claude-code@work");
const OPENCODE = ProviderInstanceId.make("opencode");
const CURSOR = ProviderInstanceId.make("cursor");
const COPILOT = ProviderInstanceId.make("copilot");
const ANTIGRAVITY = ProviderInstanceId.make("antigravity");
const CLAUDE_KIND = ProviderDriverKind.make("claudeAgent");

function provider(
  input: Partial<ServerProvider> & { instanceId: string; driver: string },
): ServerProvider {
  return {
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    models: [],
    ...input,
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: ProviderDriverKind.make(input.driver),
  };
}

function model(
  slug: string,
  name: string,
  extra: Partial<ServerProviderInstanceModel> = {},
): ServerProviderInstanceModel {
  return { slug, name, isCustom: false, capabilities: null, ...extra };
}

const SIGNED_OUT = {
  status: "error",
  auth: { status: "unauthenticated" },
  setup: { canAuthenticate: true, canInstall: false },
  message: "Sign in to Cursor",
} as const;

const providers: ReadonlyArray<ServerProvider> = [
  provider({
    instanceId: "codex",
    driver: "codex",
    models: [
      model("gpt-new", "GPT New", { badge: "new" }),
      model("gpt-mini", "GPT Mini", { aliases: ["mini"] }),
      model("gpt-old", "GPT Old", { isLegacy: true }),
      model("gpt-nano", "GPT Nano"),
    ],
  }),
  // A profile listed ahead of its built-in: the rail still puts the built-in first.
  provider({
    instanceId: "claude-code@work",
    driver: "claudeAgent",
    displayName: "Claude Code · work",
    continuation: { groupKey: "claude:work" },
    models: [model("opus", "Claude Opus")],
  }),
  provider({
    instanceId: "claude-code",
    driver: "claudeAgent",
    displayName: "Claude Code",
    continuation: { groupKey: "claude:home" },
    models: [
      model("opus", "Claude Opus"),
      model("sonnet", "Claude Sonnet"),
      model("haiku-3", "Claude Haiku 3", { isLegacy: true }),
    ],
  }),
  provider({
    instanceId: "opencode",
    driver: "opencode",
    subProviders: [{ name: "OpenRouter" }, { name: "Anthropic", unavailableReason: "Signed out" }],
    models: [
      model("big-pickle", "Big Pickle"),
      model("or/kimi", "Kimi K3", { subProvider: "OpenRouter" }),
      model("or/glm", "GLM 5", { subProvider: "OpenRouter" }),
    ],
  }),
  provider({ instanceId: "cursor", driver: "cursor", ...SIGNED_OUT }),
  provider({
    instanceId: "copilot",
    driver: "copilot",
    enabled: false,
    status: "disabled",
    models: [model("gpt-copilot", "GPT Copilot")],
  }),
];

const entries = providerInstanceEntriesFor(providers);
const optionsOf = (instanceEntries: ReadonlyArray<ProviderInstanceEntry>) =>
  new Map<ProviderInstanceId, ReadonlyArray<ModelEsque>>(
    instanceEntries.map((entry) => [entry.instanceId, entry.models]),
  );
const entryOf = (instanceId: ProviderInstanceId, from = entries) =>
  from.find((entry) => entry.instanceId === instanceId)!;
const entryFor = (input: Partial<ServerProvider> & { instanceId: string; driver: string }) =>
  providerInstanceEntriesFor([provider(input)])[0]!;

type PickerInput = ModelPickerInput & ModelPickerViewState;

function picker(overrides: Partial<PickerInput> = {}): PickerInput {
  return {
    activeInstanceId: CODEX,
    model: "gpt-mini",
    lockedProvider: null,
    instanceEntries: entries,
    modelOptionsByInstance: optionsOf(entries),
    favorites: [],
    canOpenProviderSetup: false,
    searchQuery: "",
    selectedInstanceId: CODEX,
    expandedLegacyInstances: new Set(),
    expandedSubProviderKeys: new Set(),
    ...overrides,
  };
}

/** The list as it reads top to bottom: a model as agent/slug, the fold as (older), a backend heading as [name]. */
function shown(list: Pick<ModelPickerList, "rows">): string[] {
  return list.rows.map((row) =>
    row.kind === "model"
      ? row.model.instanceId + "/" + row.model.slug
      : row.kind === "legacy"
        ? "(older)"
        : "[" + row.name + "]",
  );
}

function modelRows(list: Pick<ModelPickerList, "rows">) {
  return list.rows.flatMap((row) => (row.kind === "model" ? [row] : []));
}

const favorite = (provider: ProviderInstanceId, slug: string) => ({ provider, model: slug });

describe("resolveModelPickerSelectedModel", () => {
  const options: ReadonlyArray<ModelEsque> = [
    { slug: "antigravity-default", name: "Default" },
    { slug: "gemini-flash", name: "Gemini Flash", isDefault: true },
    { slug: "gemini-pro", name: "Gemini Pro", aliases: ["antigravity-default"] },
  ];
  const antigravity = ProviderDriverKind.make("antigravity");

  it("finds the model in use by its slug", () => {
    expect(
      resolveModelPickerSelectedModel({ driverKind: antigravity, model: "gemini-flash", options })
        ?.slug,
    ).toBe("gemini-flash");
    expect(
      resolveModelPickerSelectedModel({ driverKind: antigravity, model: "gone", options }),
    ).toBeUndefined();
    expect(
      resolveModelPickerSelectedModel({
        driverKind: ProviderDriverKind.make("codex"),
        model: "antigravity-default",
        options,
      })?.slug,
    ).toBe("antigravity-default");
  });

  it("reads Antigravity's default marker as the model that carries it as an alias, else as the catalog's default, never as one that cannot run", () => {
    const resolve = (from: ReadonlyArray<ModelEsque>) =>
      resolveModelPickerSelectedModel({
        driverKind: antigravity,
        model: "antigravity-default",
        options: from,
      })?.slug;

    expect(resolve(options)).toBe("gemini-pro");
    expect(resolve(options.filter((option) => option.slug !== "gemini-pro"))).toBe("gemini-flash");
    expect(
      resolve(
        options.map((option) =>
          option.slug === "gemini-pro" ? { ...option, isUnavailable: true } : option,
        ),
      ),
    ).toBe("gemini-flash");
    expect(resolve([options[0]!])).toBeUndefined();
  });
});

describe("shouldIncludeModelPickerOption", () => {
  const include = (entry: ProviderInstanceEntry, option: ModelEsque, activeModel = "composer-2") =>
    shouldIncludeModelPickerOption({
      entry,
      option,
      activeInstanceId: CURSOR,
      activeModel,
    });
  const missing: ModelEsque = { slug: "composer-2", name: "Composer 2", isUnavailable: true };

  it("lists every model of an agent that can run", () => {
    expect(include(entryOf(CODEX), { slug: "gpt-new", name: "GPT New" })).toBe(true);
    expect(include(entryOf(CODEX), missing)).toBe(true);
  });

  it("never lists Antigravity's default marker as a row", () => {
    const antigravity = entryFor({ instanceId: "antigravity", driver: "antigravity" });
    expect(include(antigravity, { slug: "antigravity-default", name: "Default" })).toBe(false);
    expect(include(antigravity, { slug: "gemini-pro", name: "Gemini Pro" })).toBe(true);
  });

  it("keeps only the model in use, marked unavailable, for an agent that cannot run and reads its models at run time", () => {
    const cursor = entryOf(CURSOR);
    expect(include(cursor, missing)).toBe(true);
    expect(include(cursor, { slug: "auto", name: "Auto" })).toBe(false);
    expect(include(cursor, { slug: "composer-2", name: "Composer 2" })).toBe(false);
    expect(include(cursor, missing, "auto")).toBe(false);
    // Another agent's tab, a fixed catalog, and a switched-off agent keep nothing.
    expect(include(entryFor({ instanceId: "pi", driver: "pi", ...SIGNED_OUT }), missing)).toBe(false);
    expect(
      shouldIncludeModelPickerOption({
        entry: entryFor({ instanceId: "claude-code", driver: "claudeAgent", ...SIGNED_OUT }),
        option: missing,
        activeInstanceId: CLAUDE,
        activeModel: "composer-2",
      }),
    ).toBe(false);
    expect(
      include(entryFor({ instanceId: "cursor", driver: "cursor", ...SIGNED_OUT, enabled: false }), missing),
    ).toBe(false);
  });
});

describe("shouldOfferModelPickerSetup", () => {
  const pickable: ReadonlyArray<ModelEsque> = [{ slug: "auto", name: "Auto" }];
  const cursor = (input: Partial<ServerProvider> = {}) =>
    entryFor({ instanceId: "cursor", driver: "cursor", ...input });
  const canSignIn = { setup: { canAuthenticate: true, canInstall: false } };

  it("says an agent has setup when the app can install it or sign it in", () => {
    expect(hasProviderSetup(cursor(canSignIn).snapshot)).toBe(true);
    expect(
      hasProviderSetup(cursor({ setup: { canAuthenticate: false, canInstall: true } }).snapshot),
    ).toBe(true);
    expect(
      hasProviderSetup(cursor({ setup: { canAuthenticate: false, canInstall: false } }).snapshot),
    ).toBe(false);
    expect(hasProviderSetup(cursor().snapshot)).toBe(false);
    expect(
      hasProviderSetup(entryFor({ instanceId: "antigravity", driver: "antigravity" }).snapshot),
    ).toBe(true);
  });

  it("offers setup for a switched-on agent that cannot run, is signed out, is not installed, or lists nothing to pick", () => {
    expect(shouldOfferModelPickerSetup(cursor(SIGNED_OUT), pickable)).toBe(true);
    expect(
      shouldOfferModelPickerSetup(
        cursor({ ...canSignIn, auth: { status: "unauthenticated" } }),
        pickable,
      ),
    ).toBe(true);
    expect(shouldOfferModelPickerSetup(cursor({ ...canSignIn, installed: false }), pickable)).toBe(
      true,
    );
    expect(shouldOfferModelPickerSetup(cursor(canSignIn), [])).toBe(true);
    expect(
      shouldOfferModelPickerSetup(cursor(canSignIn), [{ ...pickable[0]!, isUnavailable: true }]),
    ).toBe(true);
  });

  it("offers no setup for an agent that runs and lists models, one switched off, or one the app cannot set up", () => {
    expect(shouldOfferModelPickerSetup(cursor(canSignIn), pickable)).toBe(false);
    expect(shouldOfferModelPickerSetup(cursor({ ...SIGNED_OUT, enabled: false }), pickable)).toBe(
      false,
    );
    expect(shouldOfferModelPickerSetup(cursor({ ...SIGNED_OUT, status: "disabled" }), pickable)).toBe(
      false,
    );
    expect(
      shouldOfferModelPickerSetup(
        cursor({ ...SIGNED_OUT, setup: { canAuthenticate: false, canInstall: false } }),
        pickable,
      ),
    ).toBe(false);
  });
});

describe("adjacentModelPickerProvider", () => {
  const rail = [entryOf(CODEX), entryOf(CURSOR), entryOf(CLAUDE)];
  const step = (
    selectedInstanceId: ProviderInstanceId | "favorites",
    direction: 1 | -1,
    sets: {
      disabled?: ReadonlySet<ProviderInstanceId>;
      reachable?: ReadonlySet<ProviderInstanceId>;
    } = {},
  ) =>
    adjacentModelPickerProvider({
      entries: rail,
      selectedInstanceId,
      direction,
      disabledInstanceIds: sets.disabled,
      selectableUnavailableInstanceIds: sets.reachable,
    });

  it("steps through Favorites and the agents that can run, wrapping at both ends", () => {
    expect(step("favorites", 1)).toBe(CODEX);
    expect(step(CODEX, 1)).toBe(CLAUDE);
    expect(step(CLAUDE, 1)).toBe("favorites");
    expect(step("favorites", -1)).toBe(CLAUDE);
    expect(step(CODEX, -1)).toBe("favorites");
  });

  it("stops at an agent that cannot run while its tab is reachable", () => {
    expect(step(CODEX, 1, { reachable: new Set([CURSOR]) })).toBe(CURSOR);
    expect(step(CLAUDE, -1, { reachable: new Set([CURSOR]) })).toBe(CURSOR);
  });

  it("passes over agents a started chat cannot move to", () => {
    expect(step(CODEX, 1, { disabled: new Set([CLAUDE]) })).toBe("favorites");
    expect(step(CODEX, 1, { disabled: new Set([CURSOR]), reachable: new Set([CURSOR]) })).toBe(
      CLAUDE,
    );
  });

  it("starts from an end when the open tab is not one it can stop at", () => {
    expect(step(CURSOR, 1)).toBe("favorites");
    expect(step(CURSOR, -1)).toBe(CLAUDE);
  });
});

describe("resolveModelPickerInitialState", () => {
  const cursorWithModels = new Map(optionsOf(entries)).set(CURSOR, [
    { slug: "composer-2", name: "Composer 2", isUnavailable: true },
    { slug: "auto", name: "Auto" },
  ]);

  it("opens on the agent in use, with nothing unfolded, when no favourite can be picked", () => {
    expect(resolveModelPickerInitialState(picker())).toEqual({
      selectedInstanceId: CODEX,
      expandedLegacyInstances: new Set(),
      expandedSubProviderKeys: new Set(),
    });
    // A favourite the catalog no longer lists, and one of an agent that cannot run.
    expect(
      resolveModelPickerInitialState(
        picker({
          modelOptionsByInstance: cursorWithModels,
          favorites: [favorite(CODEX, "gone"), favorite(CURSOR, "auto")],
        }),
      ).selectedInstanceId,
    ).toBe(CODEX);
  });

  it("opens on the active provider when every favorite belongs to a disabled provider", () => {
    const pair = providerInstanceEntriesFor(
      ["Codex", "Claude"].map((name) =>
        provider({
          instanceId: name.toLowerCase(),
          driver: name.toLowerCase(),
          enabled: name === "Codex",
          version: null,
          models: [model(name.toLowerCase(), name + " model")],
        }),
      ),
    );
    const [codex, claude] = pair;
    const input = picker({
      activeInstanceId: codex!.instanceId,
      model: "codex",
      instanceEntries: pair,
      modelOptionsByInstance: optionsOf(pair),
      favorites: [favorite(claude!.instanceId, "claude")],
    });

    const opened = resolveModelPickerInitialState(input);
    expect(opened.selectedInstanceId).toBe(codex!.instanceId);
    expect(shown(buildModelPickerList({ ...input, ...opened }))).toEqual(["codex/codex"]);
  });

  it("opens on Favorites when one of them can be picked", () => {
    expect(
      resolveModelPickerInitialState(picker({ favorites: [favorite(CLAUDE, "opus")] }))
        .selectedInstanceId,
    ).toBe("favorites");
  });

  it("opens a started chat on its own agent, whatever is starred", () => {
    expect(
      resolveModelPickerInitialState(
        picker({
          lockedProvider: ProviderDriverKind.make("codex"),
          favorites: [favorite(CLAUDE, "opus")],
        }),
      ).selectedInstanceId,
    ).toBe(CODEX);
  });

  it("opens on the agent in use when it keeps a model it can no longer run", () => {
    expect(
      resolveModelPickerInitialState(
        picker({
          activeInstanceId: CURSOR,
          model: "composer-2",
          modelOptionsByInstance: cursorWithModels,
          favorites: [favorite(CLAUDE, "opus")],
        }),
      ).selectedInstanceId,
    ).toBe(CURSOR);
  });

  it("opens on the agent in use when it needs setup and the picker can send the person there", () => {
    const needsSetup = picker({
      activeInstanceId: CURSOR,
      model: "auto",
      favorites: [favorite(CLAUDE, "opus")],
    });
    expect(
      resolveModelPickerInitialState({ ...needsSetup, canOpenProviderSetup: true })
        .selectedInstanceId,
    ).toBe(CURSOR);
    expect(resolveModelPickerInitialState(needsSetup).selectedInstanceId).toBe("favorites");
  });

  it("unfolds the older models when the model in use is one of them and is not starred", () => {
    expect(
      resolveModelPickerInitialState(picker({ model: "gpt-old" })).expandedLegacyInstances,
    ).toEqual(new Set([CODEX]));
    expect(
      resolveModelPickerInitialState(
        picker({ model: "gpt-old", favorites: [favorite(CODEX, "gpt-old")] }),
      ).expandedLegacyInstances,
    ).toEqual(new Set());
  });

  it("unfolds the backend of the model in use", () => {
    expect(
      resolveModelPickerInitialState(picker({ activeInstanceId: OPENCODE, model: "or/kimi" }))
        .expandedSubProviderKeys,
    ).toEqual(new Set([modelPickerSubProviderSectionKey(OPENCODE, "OpenRouter")]));
    expect(
      resolveModelPickerInitialState(picker({ activeInstanceId: OPENCODE, model: "big-pickle" }))
        .expandedSubProviderKeys,
    ).toEqual(new Set());
  });
});

describe("toggleModelPickerSection", () => {
  it("flips one section and leaves the given set as it was", () => {
    const expanded: ReadonlySet<string> = new Set(["a"]);
    expect(toggleModelPickerSection(expanded, "b")).toEqual(new Set(["a", "b"]));
    expect(toggleModelPickerSection(expanded, "a")).toEqual(new Set());
    expect(expanded).toEqual(new Set(["a"]));
  });
});

describe("resolveModelPickerSelect", () => {
  it("writes the catalog's slug for a pick by slug, name or alias", () => {
    expect(resolveModelPickerSelect(picker(), "gpt-mini", CODEX)).toBe("gpt-mini");
    expect(resolveModelPickerSelect(picker(), "gpt mini", CODEX)).toBe("gpt-mini");
    expect(resolveModelPickerSelect(picker(), "mini", CODEX)).toBe("gpt-mini");
  });

  it("writes nothing for a model that cannot be picked here, is not listed, or belongs to an agent the picker does not know", () => {
    expect(
      resolveModelPickerSelect(
        picker({
          getModelDisabledReason: (instanceId, slug) =>
            instanceId === CODEX && slug === "gpt-mini" ? "In use by another chat" : null,
        }),
        "gpt-mini",
        CODEX,
      ),
    ).toBeNull();
    expect(resolveModelPickerSelect(picker(), "gone", CODEX)).toBeNull();
    expect(resolveModelPickerSelect(picker(), "gpt-mini", ProviderInstanceId.make("pi"))).toBeNull();
    expect(
      resolveModelPickerSelect(
        picker({ instanceEntries: entries.filter((entry) => entry.instanceId !== CODEX) }),
        "gpt-mini",
        CODEX,
      ),
    ).toBeNull();
  });
});

describe("buildModelPickerList", () => {
  it("lists an agent's starred models first and the rest in catalog order, with its older models folded under a trailing row", () => {
    const folded = buildModelPickerList(picker({ favorites: [favorite(CODEX, "gpt-nano")] }));

    expect(shown(folded)).toEqual(["codex/gpt-nano", "codex/gpt-new", "codex/gpt-mini", "(older)"]);
    expect(folded.rows[3]).toEqual({
      kind: "legacy",
      key: modelPickerLegacySectionKey(CODEX),
      instanceId: CODEX,
      isExpanded: false,
    });

    const unfolded = buildModelPickerList(
      picker({
        favorites: [favorite(CODEX, "gpt-nano")],
        expandedLegacyInstances: new Set([CODEX]),
      }),
    );
    expect(shown(unfolded)).toEqual([
      "codex/gpt-nano",
      "codex/gpt-new",
      "codex/gpt-mini",
      "codex/gpt-old",
      "(older)",
    ]);
    expect(unfolded.rows[4]).toMatchObject({ kind: "legacy", isExpanded: true });
  });

  it("keeps a starred older model above the fold, and shows no fold with nothing under it", () => {
    expect(shown(buildModelPickerList(picker({ favorites: [favorite(CODEX, "gpt-old")] })))).toEqual([
      "codex/gpt-old",
      "codex/gpt-new",
      "codex/gpt-mini",
      "codex/gpt-nano",
    ]);
  });

  it("marks on a row the model in use, a star, a new model, and the instance it belongs to", () => {
    const list = buildModelPickerList(picker({ favorites: [favorite(CODEX, "gpt-nano")] }));

    expect(
      modelRows(list).map((row) => [
        row.model.slug,
        row.isSelected,
        row.isFavorite,
        row.showNewBadge,
        row.jumpIndex,
      ]),
    ).toEqual([
      ["gpt-nano", false, true, false, 0],
      ["gpt-new", false, false, true, 1],
      ["gpt-mini", true, false, false, 2],
    ]);
    expect(modelRows(list)[0]).toEqual({
      kind: "model",
      key: modelPickerModelKey(CODEX, "gpt-nano"),
      model: {
        slug: "gpt-nano",
        name: "GPT Nano",
        instanceId: CODEX,
        driverKind: "codex",
        instanceDisplayName: "Codex",
      },
      isFavorite: true,
      isSelected: false,
      favoriteStarOnHover: false,
      showInstanceBadge: false,
      showNewBadge: false,
      unavailable: false,
      jumpIndex: 0,
      disabledReason: null,
    });
    expect(list.activeModelKey).toBe(modelPickerModelKey(CODEX, "gpt-mini"));
  });

  it("badges the rows of instances that share a kind of agent, and carries what the row needs to draw them", () => {
    const list = buildModelPickerList(
      picker({ activeInstanceId: CLAUDE_WORK, model: "opus", selectedInstanceId: CLAUDE_WORK }),
    );

    expect(modelRows(list)).toHaveLength(1);
    expect(modelRows(list)[0]).toMatchObject({
      model: {
        slug: "opus",
        instanceId: CLAUDE_WORK,
        driverKind: "claudeAgent",
        instanceDisplayName: "Claude Code · work",
        continuationGroupKey: "claude:work",
      },
      isSelected: true,
      showInstanceBadge: true,
    });
    expect(list.badgedInstanceIds).toEqual(new Set([CLAUDE, CLAUDE_WORK]));
  });

  it("lists on Favorites the starred models of every agent in the agents' order, flat, with the star shown only under the pointer", () => {
    const list = buildModelPickerList(
      picker({
        selectedInstanceId: "favorites",
        favorites: [
          favorite(CLAUDE_WORK, "opus"),
          favorite(CLAUDE, "haiku-3"),
          favorite(CODEX, "gpt-old"),
        ],
      }),
    );

    expect(shown(list)).toEqual(["codex/gpt-old", "claude-code/haiku-3", "claude-code@work/opus"]);
    expect(list.legacySection).toBeNull();
    expect(modelRows(list).every((row) => row.isFavorite && row.favoriteStarOnHover)).toBe(true);
    expect(modelRows(list).map((row) => row.showInstanceBadge)).toEqual([false, true, true]);
  });

  it("searches every agent's models at once, starred matches first, with no fold, no sections and no rail", () => {
    const list = buildModelPickerList(
      picker({ searchQuery: " opus ", favorites: [favorite(CLAUDE_WORK, "opus")] }),
    );

    expect(shown(list)).toEqual(["claude-code@work/opus", "claude-code/opus"]);
    expect(list).toMatchObject({ isSearching: true, showSidebar: false, legacySection: null });
    expect(modelRows(list).every((row) => !row.favoriteStarOnHover)).toBe(true);

    const older = buildModelPickerList(picker({ searchQuery: "gpt old" }));
    expect(shown(older)).toEqual(["codex/gpt-old"]);
    const backend = buildModelPickerList(
      picker({ searchQuery: "kimi", selectedInstanceId: OPENCODE }),
    );
    expect(shown(backend)).toEqual(["opencode/or/kimi"]);
    expect(backend.subProviderSections).toBeNull();
  });

  it("lists a signed-out agent's models, marked and with no jump key, only when asked to", () => {
    const withModels = providerInstanceEntriesFor([
      ...providers.filter((p) => p.instanceId !== CURSOR),
      provider({ instanceId: "cursor", driver: "cursor", ...SIGNED_OUT, models: [model("composer", "Composer"), model("gpt-cursor", "GPT Cursor")] }),
    ]);
    const base = { instanceEntries: withModels, modelOptionsByInstance: optionsOf(withModels) };

    expect(shown(buildModelPickerList(picker({ ...base, selectedInstanceId: CURSOR })))).toEqual([]);
    expect(shown(buildModelPickerList(picker({ ...base, searchQuery: "composer" })))).toEqual([]);

    const tab = buildModelPickerList(picker({ ...base, selectedInstanceId: CURSOR, canOpenProviderSetup: true, listSignedOutModels: true }));
    expect(shown(tab)).toEqual(["cursor/composer", "cursor/gpt-cursor"]);
    expect(modelRows(tab).map((row) => [row.signedOut, row.jumpIndex])).toEqual([[true, null], [true, null]]);
    expect(tab.selectableUnavailableInstanceIds?.has(CURSOR)).toBe(true);

    const search = buildModelPickerList(picker({ ...base, searchQuery: "gpt", listSignedOutModels: true }));
    const cursorRow = modelRows(search).find((row) => row.model.instanceId === CURSOR);
    expect(cursorRow).toMatchObject({ signedOut: true, jumpIndex: null });
    expect(modelRows(search).filter((row) => row.model.instanceId === CODEX).every((row) => row.signedOut === undefined)).toBe(true);
    // a switched-off agent stays out, signed out or not
    expect(modelRows(search).some((row) => row.model.instanceId === COPILOT)).toBe(false);
  });

  it("gives the jump keys to the first nine rows that can be picked, passing over models disabled here", () => {
    const many = providerInstanceEntriesFor([
      provider({
        instanceId: "codex",
        driver: "codex",
        models: Array.from({ length: 11 }, (_, index) => model("m" + (index + 1), "M" + (index + 1))),
      }),
    ]);
    const list = buildModelPickerList(
      picker({
        instanceEntries: many,
        modelOptionsByInstance: optionsOf(many),
        model: "m1",
        getModelDisabledReason: (_instanceId, slug) => (slug === "m2" ? "In use by another chat" : null),
      }),
    );

    expect(modelRows(list).map((row) => row.jumpIndex)).toEqual([
      0,
      null,
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      null,
    ]);
    expect(modelRows(list)[1]?.disabledReason).toBe("In use by another chat");
    expect(list.modelJumpModelKeys).toHaveLength(9);
    expect(list.modelJumpModelKeys[1]).toBe(modelPickerModelKey(CODEX, "m3"));
  });

  it("lists a model reported twice by one provider once, with contiguous jump shortcuts", () => {
    const instanceId = ProviderInstanceId.make("claude");
    const single = providerInstanceEntriesFor([
      provider({ instanceId: "claude", driver: "claudeAgent", version: null }),
    ]);
    const options = new Map<ProviderInstanceId, ReadonlyArray<ModelEsque>>([
      [
        instanceId,
        ["a", "b", "c", "c", "d", "d"].map((slug) => ({
          slug,
          name: "Model " + slug.toUpperCase(),
        })),
      ],
    ]);
    const list = buildModelPickerList(
      picker({
        activeInstanceId: instanceId,
        model: "a",
        selectedInstanceId: instanceId,
        instanceEntries: single,
        modelOptionsByInstance: options,
      }),
    );

    // The jump key's digit is one more than the row's index.
    expect(
      modelRows(list).map((row) => [row.model.name, String((row.jumpIndex ?? -1) + 1)]),
    ).toEqual([
      ["Model A", "1"],
      ["Model B", "2"],
      ["Model C", "3"],
      ["Model D", "4"],
    ]);
  });

  it("keeps each registry agent's own image on its rows when a model of another registry agent is added", () => {
    const icon = "https://cdn.agentclientprotocol.com/registry/icons/picker-explicit.svg";
    const registry = providerInstanceEntriesFor([
      provider({
        instanceId: "first",
        driver: "acpRegistry",
        displayName: "First agent",
        acpRegistryAgentId: "picker-first",
        iconUrl: icon,
        models: [model("first", "First model")],
      }),
      provider({
        instanceId: "second",
        driver: "acpRegistry",
        displayName: "Second agent",
        acpRegistryAgentId: "picker-by-id",
        models: [model("second", "Second model")],
      }),
    ]);
    const [first, second] = registry;
    const list = buildModelPickerList(
      picker({
        activeInstanceId: first!.instanceId,
        model: "first",
        selectedInstanceId: "favorites",
        instanceEntries: registry,
        modelOptionsByInstance: optionsOf(registry),
        favorites: [favorite(first!.instanceId, "first"), favorite(second!.instanceId, "second")],
        selectedModels: [
          { instanceId: first!.instanceId, model: "first" },
          { instanceId: second!.instanceId, model: "second" },
        ],
      }),
    );

    expect(
      modelRows(list).map((row) => [
        row.model.name,
        row.isSelected,
        row.model.acpRegistryIconUrl,
        row.model.acpRegistryAgentId,
        row.showInstanceBadge,
      ]),
    ).toEqual([
      ["First model", true, icon, "picker-first", false],
      ["Second model", true, undefined, "picker-by-id", false],
    ]);
  });

  it("gives no jump key to models hidden under a fold", () => {
    const list = buildModelPickerList(picker());
    expect(list.modelJumpModelKeys).toEqual(
      ["gpt-new", "gpt-mini", "gpt-nano"].map((slug) => modelPickerModelKey(CODEX, slug)),
    );
  });

  it("lists an agent's backends as headings after the models outside any, each folded until opened, a signed-out one kept with its reason", () => {
    const folded = buildModelPickerList(
      picker({ activeInstanceId: OPENCODE, model: "big-pickle", selectedInstanceId: OPENCODE }),
    );

    expect(shown(folded)).toEqual(["opencode/big-pickle", "[OpenRouter]", "[Anthropic]"]);
    expect(folded.rows.slice(1)).toEqual([
      {
        kind: "subProvider",
        key: modelPickerSubProviderSectionKey(OPENCODE, "OpenRouter"),
        name: "OpenRouter",
        unavailableReason: undefined,
        modelCount: 2,
        isExpanded: false,
      },
      {
        kind: "subProvider",
        key: modelPickerSubProviderSectionKey(OPENCODE, "Anthropic"),
        name: "Anthropic",
        unavailableReason: "Signed out",
        modelCount: 0,
        isExpanded: false,
      },
    ]);

    const unfolded = buildModelPickerList(
      picker({
        activeInstanceId: OPENCODE,
        model: "big-pickle",
        selectedInstanceId: OPENCODE,
        expandedSubProviderKeys: new Set([modelPickerSubProviderSectionKey(OPENCODE, "OpenRouter")]),
      }),
    );
    expect(shown(unfolded)).toEqual([
      "opencode/big-pickle",
      "[OpenRouter]",
      "opencode/or/kimi",
      "opencode/or/glm",
      "[Anthropic]",
    ]);
    expect(modelRows(unfolded).map((row) => row.jumpIndex)).toEqual([0, 1, 2]);
    expect(modelRows(folded).map((row) => row.jumpIndex)).toEqual([0]);
  });

  it("lists a backend's starred model flat on Favorites", () => {
    const list = buildModelPickerList(
      picker({ selectedInstanceId: "favorites", favorites: [favorite(OPENCODE, "or/glm")] }),
    );
    expect(shown(list)).toEqual(["opencode/or/glm"]);
    expect(list.subProviderSections).toBeNull();
  });

  it("shows on the rail the agents that are switched on, each built-in ahead of its profiles", () => {
    const list = buildModelPickerList(picker());

    expect(list.sidebarInstanceEntries.map((entry) => entry.instanceId)).toEqual([
      CODEX,
      CLAUDE,
      CLAUDE_WORK,
      OPENCODE,
      CURSOR,
    ]);
    expect(list).toMatchObject({
      showSidebar: true,
      isLocked: false,
      lockedDisabledInstanceIds: undefined,
      selectableUnavailableInstanceIds: undefined,
    });
    expect(list.flatModels.some((item) => item.instanceId === COPILOT)).toBe(false);
  });

  it("keeps a started chat to its kind of agent: only those models, with the other agents last on the rail and disabled", () => {
    const locked = picker({
      activeInstanceId: CLAUDE,
      model: "opus",
      selectedInstanceId: CLAUDE,
      lockedProvider: CLAUDE_KIND,
      favorites: [favorite(CODEX, "gpt-new"), favorite(CLAUDE, "sonnet")],
    });
    const list = buildModelPickerList(locked);

    expect(list.isLocked).toBe(true);
    expect(list.sidebarInstanceEntries.map((entry) => entry.instanceId)).toEqual([
      CLAUDE,
      CLAUDE_WORK,
      CODEX,
      OPENCODE,
      CURSOR,
    ]);
    expect(list.lockedDisabledInstanceIds).toEqual(new Set([CODEX, OPENCODE, CURSOR, COPILOT]));
    expect(shown(list)).toEqual(["claude-code/sonnet", "claude-code/opus", "(older)"]);
    expect(shown(buildModelPickerList({ ...locked, selectedInstanceId: "favorites" }))).toEqual([
      "claude-code/sonnet",
    ]);
    expect(shown(buildModelPickerList({ ...locked, searchQuery: "gpt new" }))).toEqual([]);
    expect(shown(buildModelPickerList({ ...locked, searchQuery: "opus" }))).toEqual([
      "claude-code/opus",
      "claude-code@work/opus",
    ]);
  });

  it("keeps a started chat to the instances that can continue it, where its agent says which", () => {
    const locked = picker({
      activeInstanceId: CLAUDE,
      model: "opus",
      selectedInstanceId: CLAUDE,
      lockedProvider: CLAUDE_KIND,
      lockedContinuationGroupKey: "claude:home",
    });
    const list = buildModelPickerList(locked);

    expect(list.lockedDisabledInstanceIds).toEqual(
      new Set([CLAUDE_WORK, CODEX, OPENCODE, CURSOR, COPILOT]),
    );
    expect(list.sidebarInstanceEntries.map((entry) => entry.instanceId)).toEqual([
      CLAUDE,
      CODEX,
      CLAUDE_WORK,
      OPENCODE,
      CURSOR,
    ]);
    expect(shown(buildModelPickerList({ ...locked, searchQuery: "opus" }))).toEqual([
      "claude-code/opus",
    ]);
  });

  it("keeps the model in use on its tab, marked unavailable, when its agent cannot run now, and leaves that tab reachable", () => {
    const modelOptionsByInstance = new Map(optionsOf(entries)).set(CURSOR, [
      { slug: "composer-2", name: "Composer 2", isUnavailable: true },
      { slug: "auto", name: "Auto" },
    ]);
    const list = buildModelPickerList(
      picker({
        activeInstanceId: CURSOR,
        model: "composer-2",
        selectedInstanceId: CURSOR,
        modelOptionsByInstance,
      }),
    );

    expect(shown(list)).toEqual(["cursor/composer-2"]);
    expect(modelRows(list)[0]).toMatchObject({ unavailable: true, isSelected: true });
    expect(list.selectableUnavailableInstanceIds).toEqual(new Set([CURSOR]));

    // With another agent in use, the one that cannot run lists nothing and cannot be opened.
    const elsewhere = buildModelPickerList(picker({ modelOptionsByInstance }));
    expect(elsewhere.flatModels.some((item) => item.instanceId === CURSOR)).toBe(false);
    expect(elsewhere.selectableUnavailableInstanceIds).toBeUndefined();
  });

  it("offers an agent's setup on its own tab and on an empty Favorites, only where the picker can open it", () => {
    const setup = (overrides: Partial<PickerInput>) =>
      buildModelPickerList(picker({ canOpenProviderSetup: true, ...overrides }));
    const ids = (list: ModelPickerList) => list.providerSetupEntries.map((entry) => entry.instanceId);

    expect(ids(setup({ selectedInstanceId: CURSOR }))).toEqual([CURSOR]);
    expect(setup({ selectedInstanceId: CURSOR }).selectableUnavailableInstanceIds).toEqual(
      new Set([CURSOR]),
    );
    expect(ids(setup({ selectedInstanceId: CODEX }))).toEqual([]);
    expect(ids(setup({ selectedInstanceId: "favorites" }))).toEqual([CURSOR]);
    expect(
      ids(setup({ selectedInstanceId: "favorites", favorites: [favorite(CODEX, "gpt-new")] })),
    ).toEqual([]);
    expect(ids(setup({ selectedInstanceId: CURSOR, searchQuery: "auto" }))).toEqual([]);
    expect(
      ids(setup({ selectedInstanceId: CURSOR, lockedProvider: CLAUDE_KIND })),
    ).toEqual([]);
    expect(ids(buildModelPickerList(picker({ selectedInstanceId: CURSOR })))).toEqual([]);
  });

  it("checks each of several picks instead of the model in use", () => {
    const list = buildModelPickerList(
      picker({
        selectedModels: [
          { instanceId: CODEX, model: "gpt-new" },
          { instanceId: CLAUDE, model: "opus" },
        ],
      }),
    );

    expect(modelRows(list).map((row) => [row.model.slug, row.isSelected])).toEqual([
      ["gpt-new", true],
      ["gpt-mini", false],
      ["gpt-nano", false],
    ]);
    expect(list.selectedModelKeySet).toEqual(
      new Set([modelPickerModelKey(CODEX, "gpt-new"), modelPickerModelKey(CLAUDE, "opus")]),
    );
  });

  it("checks the model Antigravity's default marker stands for, and shows no row for the marker", () => {
    const antigravity = providerInstanceEntriesFor([
      provider({
        instanceId: "antigravity",
        driver: "antigravity",
        models: [
          model("antigravity-default", "Default"),
          model("gemini-flash", "Gemini Flash"),
          model("gemini-pro", "Gemini Pro", { aliases: ["antigravity-default"] }),
        ],
      }),
    ]);
    const input = picker({
      instanceEntries: antigravity,
      modelOptionsByInstance: optionsOf(antigravity),
      activeInstanceId: ANTIGRAVITY,
      model: "antigravity-default",
      selectedInstanceId: ANTIGRAVITY,
    });
    const list = buildModelPickerList(input);

    expect(modelRows(list).map((row) => [row.model.slug, row.isSelected])).toEqual([
      ["gemini-flash", false],
      ["gemini-pro", true],
    ]);
    expect(resolveModelPickerActiveModel(input)).toMatchObject({
      activeModelSlug: "gemini-pro",
      activeModelKey: modelPickerModelKey(ANTIGRAVITY, "gemini-pro"),
    });

    // With no model standing for the marker, nothing is checked.
    const bare = new Map([[ANTIGRAVITY, [{ slug: "gemini-flash", name: "Gemini Flash" }]]]);
    expect(
      resolveModelPickerActiveModel({ ...input, modelOptionsByInstance: bare }),
    ).toMatchObject({ activeModelSlug: "", activeModelKey: null });
    expect(
      modelRows(buildModelPickerList({ ...input, modelOptionsByInstance: bare })).map(
        (row) => row.isSelected,
      ),
    ).toEqual([false]);
  });

  it("sizes the panel for its tallest tab, counting a fold and each backend heading as a row", () => {
    const small = providerInstanceEntriesFor([
      provider({
        instanceId: "codex",
        driver: "codex",
        models: [model("a", "A"), model("b", "B"), model("c", "C", { isLegacy: true })],
      }),
      provider({ instanceId: "claude-code", driver: "claudeAgent", models: [model("x", "X")] }),
    ]);
    const input = picker({
      instanceEntries: small,
      modelOptionsByInstance: optionsOf(small),
      model: "a",
      favorites: [favorite(CLAUDE, "x")],
    });

    // Codex: two models and the fold, three rows of 8 with two separators of 0.5.
    expect(buildModelPickerList(input).tallestTabUnits).toBe(25);
    expect(
      buildModelPickerList({ ...input, lockedProvider: CLAUDE_KIND }).tallestTabUnits,
    ).toBe(8);
    // OpenCode: three models and two backend headings.
    expect(
      buildModelPickerList(
        picker({ lockedProvider: ProviderDriverKind.make("opencode") }),
      ).tallestTabUnits,
    ).toBe(8 * 5 + 0.5 * 4);
  });

  it("keys every model, every agent's fold and every backend heading, whichever tab is open", () => {
    const list = buildModelPickerList(picker({ selectedInstanceId: "favorites" }));

    expect(list.allItemKeys).toEqual([
      ...["gpt-new", "gpt-mini", "gpt-old", "gpt-nano"].map((slug) => modelPickerModelKey(CODEX, slug)),
      ...["opus", "sonnet", "haiku-3"].map((slug) => modelPickerModelKey(CLAUDE, slug)),
      modelPickerModelKey(CLAUDE_WORK, "opus"),
      ...["big-pickle", "or/kimi", "or/glm"].map((slug) => modelPickerModelKey(OPENCODE, slug)),
      modelPickerLegacySectionKey(CODEX),
      modelPickerLegacySectionKey(CLAUDE),
      modelPickerSubProviderSectionKey(OPENCODE, "OpenRouter"),
      modelPickerSubProviderSectionKey(OPENCODE, "Anthropic"),
    ]);
    expect(list.rows).toEqual([]);
  });
});

describe("resolveModelPickerActivation", () => {
  const list = buildModelPickerList(
    picker({ activeInstanceId: OPENCODE, model: "big-pickle", selectedInstanceId: OPENCODE }),
  );

  it("folds or unfolds a section, and picks a model", () => {
    expect(resolveModelPickerActivation(list, modelPickerLegacySectionKey(CODEX))).toEqual({
      kind: "legacy",
      instanceId: CODEX,
    });
    const sectionKey = modelPickerSubProviderSectionKey(OPENCODE, "OpenRouter");
    expect(resolveModelPickerActivation(list, sectionKey)).toEqual({
      kind: "subProvider",
      key: sectionKey,
    });
    expect(resolveModelPickerActivation(list, modelPickerModelKey(OPENCODE, "or/kimi"))).toEqual({
      kind: "model",
      instanceId: OPENCODE,
      slug: "or/kimi",
    });
  });

  it("does nothing for a key that is not a row of the open list", () => {
    expect(resolveModelPickerActivation(list, "nonsense")).toBeNull();
    expect(
      resolveModelPickerActivation(
        buildModelPickerList(picker()),
        modelPickerSubProviderSectionKey(OPENCODE, "OpenRouter"),
      ),
    ).toBeNull();
  });
});

describe("modelPickerEmptyLabel", () => {
  it("says an empty Favorites has no favourites yet, and any other empty list that no models were found", () => {
    expect(modelPickerEmptyLabel({ selectedInstanceId: "favorites", isSearching: false })).toBe(
      "No favorites yet",
    );
    expect(modelPickerEmptyLabel({ selectedInstanceId: "favorites", isSearching: true })).toBe(
      "No models found",
    );
    expect(modelPickerEmptyLabel({ selectedInstanceId: CODEX, isSearching: false })).toBe(
      "No models found",
    );
  });

  it("says the agent's models are still being read while they are", () => {
    expect(
      modelPickerEmptyLabel({ selectedInstanceId: CODEX, isSearching: false, scanning: true }),
    ).toBe("Searching project models...");
    expect(
      modelPickerEmptyLabel({ selectedInstanceId: "favorites", isSearching: false, scanning: true }),
    ).toBe("No favorites yet");
  });

  it("words it through the app's translator", () => {
    expect(
      modelPickerEmptyLabel(
        { selectedInstanceId: CODEX, isSearching: true },
        (message) => "<" + message + ">",
      ),
    ).toBe("<No models found>");
  });
});

describe("lockedModelPickerInstanceTooltip", () => {
  it("says a started chat cannot move to the agent, naming it, through the app's translator", () => {
    expect(lockedModelPickerInstanceTooltip(entryOf(CODEX))).toBe(
      "Codex is unavailable in this thread. Start a new thread to switch providers.",
    );
    expect(
      lockedModelPickerInstanceTooltip(entryOf(CLAUDE_WORK), (message) =>
        message.replace("is unavailable in this thread.", "kann hier nicht laufen."),
      ),
    ).toBe("Claude Code · work kann hier nicht laufen. Start a new thread to switch providers.");
  });
});
