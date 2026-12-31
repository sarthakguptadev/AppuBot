import { z } from 'zod';
import { Id, Timestamp } from './entities';

/**
 * The Vault (Settings › Vault): logins, cards, contact info and API keys every bot can use without seeing the secrets.
 * Passwords, card numbers and security codes are typed into an app window by AppuBot itself (`agent.vault.fill`, via
 * computer use); API keys go to a private file the bot reads (`agent.vault.key`). Secrets are kept encrypted on this
 * computer and never go on the wire, except to the owner's own editor on request (`vault.reveal`).
 */

export const VaultKind = z.enum(['login', 'card', 'contact', 'apiKey']);
export type VaultKind = z.infer<typeof VaultKind>;

/** The secret fields each kind may hold. */
export const VaultSecretField = z.enum(['password', 'number', 'cvc', 'key']);
export type VaultSecretField = z.infer<typeof VaultSecretField>;
export const VAULT_SECRETS: Record<VaultKind, VaultSecretField[]> = {
  login: ['password'],
  card: ['number', 'cvc'],
  contact: [],
  apiKey: ['key'],
};

/** Contact info: not secret, so a bot may read it (to fill a form, write an address). */
export const VaultContactSchema = z.object({
  fullName: z.string().max(120).default(''),
  email: z.string().max(200).default(''),
  phone: z.string().max(60).default(''),
  company: z.string().max(120).default(''),
  address1: z.string().max(200).default(''),
  address2: z.string().max(200).default(''),
  city: z.string().max(120).default(''),
  region: z.string().max(120).default(''),
  postalCode: z.string().max(30).default(''),
  country: z.string().max(120).default(''),
});
export type VaultContact = z.infer<typeof VaultContactSchema>;

/** What's not secret about an item: what the lists show and what a bot may know. */
export const VaultItemFieldsSchema = z.object({
  name: z.string().trim().min(1).max(80),
  /** login: the site or app it's for ("github.com", "Zoho Books") */
  site: z.string().max(200).optional(),
  /** login */
  username: z.string().max(200).optional(),
  /** card */
  cardholder: z.string().max(120).optional(),
  /** card: MM/YY */
  expiry: z.string().max(7).optional(),
  /** contact */
  contact: VaultContactSchema.optional(),
  /** apiKey: the environment variable it goes in (`OPENAI_API_KEY`) */
  envName: z.string().max(80).optional(),
  /** anything else the user wants bots to know about it */
  notes: z.string().max(1000).optional(),
});

export const VaultItemSchema = VaultItemFieldsSchema.extend({
  id: Id,
  kind: VaultKind,
  /** a login kept in a password manager (`PasswordManagerId`), not in the Vault itself: which one and which of its vaults */
  from: z.string().optional(),
  /** a password manager's login that has a one-time code (`agent.vault.fill` field `otp`) */
  otp: z.boolean().optional(),
  /** which secret fields are saved */
  secrets: z.array(VaultSecretField),
  /** card: its last four digits; apiKey: its last four characters (enough to tell keys apart) */
  hint: z.string().optional(),
  /** card: Visa, Mastercard… from its number */
  brand: z.string().optional(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type VaultItem = z.infer<typeof VaultItemSchema>;

/** how many items one `vault.saveMany` takes (a password file is sent in runs of this many) */
export const VAULT_SAVE_MANY_MAX = 200;

/** `[A-Z_][A-Z0-9_]*`: an environment variable name. */
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** the variables AI providers', coding agents' and speech services' keys go in; one that other services' keys go in too (`GOOGLE_API_KEY`: Maps, Sheets) isn't here */
const AI_KEY_NAMES: ReadonlySet<string> = new Set([
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY', 'AZURE_OPENAI_API_KEY', 'CODEX_API_KEY',
  'GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'XAI_API_KEY', 'GROK_API_KEY', 'OPENROUTER_API_KEY', 'OPENCODE_API_KEY', 'OPENCODE_ZEN_API_KEY', 'OPENCODE_GO_API_KEY',
  'DEEPSEEK_API_KEY', 'MISTRAL_API_KEY', 'GROQ_API_KEY', 'CEREBRAS_API_KEY', 'COHERE_API_KEY', 'PERPLEXITY_API_KEY', 'LLAMA_API_KEY',
  'TOGETHER_API_KEY', 'TOGETHERAI_API_KEY', 'FIREWORKS_API_KEY', 'DEEPINFRA_API_KEY', 'BASETEN_API_KEY', 'NVIDIA_API_KEY', 'AI_GATEWAY_API_KEY', 'AWS_BEARER_TOKEN_BEDROCK',
  'MOONSHOT_API_KEY', 'KIMI_API_KEY', 'ZAI_API_KEY', 'ZHIPU_API_KEY', 'ZHIPUAI_API_KEY', 'MINIMAX_API_KEY', 'DASHSCOPE_API_KEY', 'OLLAMA_API_KEY', 'MORPH_API_KEY',
  'CURSOR_API_KEY', 'COPILOT_GITHUB_TOKEN', 'ELEVENLABS_API_KEY', 'CARTESIA_API_KEY', 'DEEPGRAM_API_KEY',
]);
/** Whether an API key's variable is one AI runs on (a model provider's, a coding agent's, a speech service's), not another service's. */
export const isAiKeyName = (envName: string | undefined): boolean => !!envName && AI_KEY_NAMES.has(envName.trim().toUpperCase());

/** A card's brand from its number (first digits), for the list. */
export function cardBrand(number: string): string | undefined {
  const n = number.replace(/\D/g, '');
  if (/^4/.test(n)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(n)) return 'Mastercard';
  if (/^3[47]/.test(n)) return 'American Express';
  if (/^6(011|5)/.test(n)) return 'Discover';
  if (/^(60|65|81|82|508|353|356)/.test(n)) return 'RuPay';
  if (/^35/.test(n)) return 'JCB';
  if (/^3(0[0-5]|[68])/.test(n)) return 'Diners Club';
  return undefined;
}

/**
 * Password managers the person connects (Settings › Vault): 1Password with a service account token, Bitwarden with
 * the session key its CLI prints (`bw unlock --raw`). Each bot may use the vaults picked for it (`Bot.passwordVaults`);
 * their logins show up in `agent.vault.list` and are typed by `agent.vault.fill` as the Vault's own are. The token
 * stays on the computer, sealed like the Vault's secrets.
 */
export const PasswordManagerId = z.enum(['onepassword', 'bitwarden']);
export type PasswordManagerId = z.infer<typeof PasswordManagerId>;
export const PASSWORD_MANAGER_NAMES: Record<PasswordManagerId, string> = { onepassword: '1Password', bitwarden: 'Bitwarden' };

export const PasswordManagerVaultSchema = z.object({
  /** `<manager>:<its vault id>` (`passwordVaultRef`): what `Bot.passwordVaults` lists */
  ref: z.string(),
  name: z.string(),
});
export type PasswordManagerVault = z.infer<typeof PasswordManagerVaultSchema>;

export const PasswordManagerStateSchema = z.object({
  id: PasswordManagerId,
  connected: z.boolean(),
  /** who it is signed in as, when the manager says */
  account: z.string().optional(),
  vaults: z.array(PasswordManagerVaultSchema).default([]),
  /** connected, but it can't be read right now (locked, the token revoked, offline): in words */
  error: z.string().optional(),
});
export type PasswordManagerState = z.infer<typeof PasswordManagerStateSchema>;

/** A password manager's vault as `Bot.passwordVaults` names it. */
export const passwordVaultRef = (manager: PasswordManagerId, vaultId: string): string => `${manager}:${vaultId}`;

/** A vault ref's (or a password manager login id's, `<manager>:<vault>:<item>`) parts; undefined when it is neither. */
export function parsePasswordRef(ref: string): { manager: PasswordManagerId; vaultId: string; itemId?: string } | undefined {
  const [manager, vaultId, itemId, ...rest] = ref.split(':');
  if (rest.length || !vaultId || !PasswordManagerId.safeParse(manager).success) return undefined;
  return { manager: manager as PasswordManagerId, vaultId, ...(itemId ? { itemId } : {}) };
}
